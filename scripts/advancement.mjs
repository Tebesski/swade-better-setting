import {MODULE_ID, normalizeName} from "./skills.mjs";
import {getPack} from "./library.mjs";
import {SkillPicker} from "./picker.mjs";
import {openNPCFeatureDraft} from "./creation.mjs";
import {openItemBrowser} from "./item-browser.mjs";
import {loadItemCatalog} from "./item-browser-catalog.mjs";
import {excludedSettingItems} from "./setting-availability.mjs";
import {advancementLabel as l} from "./advancement-settings.mjs";
import {fitsGrant, formatTraitDie, fromStep, rankAt, skillKey, traitStep} from "./advancement-rules.mjs";
import {actorItemData, applyAdvance, completedAdvances, createItem, nativeAdvances, newDraft, powerAllowed,
  prepareAdvance, queueAdvancement, readAdvancement, resolveChoice, resolveDraftChoice, writeAdvancement} from "./advancement-plan.mjs";

const panels = new WeakMap();
const E = value => foundry.utils.escapeHTML(String(value ?? ""));
const report = error => ui.notifications.error(error.message, {console: true});
const button = (code, caption, data = "", icon = "", disabled = false) => `<button type="button" data-adv="${code}" ${data} ${disabled ? "disabled" : ""}>${icon ? `<i class="fa-solid fa-${icon}" inert></i> ` : ""}${E(caption)}</button>`;
const info = text => `<i class="fa-solid fa-circle-info sbs-adv-info" tabindex="0" role="img" aria-label="${E(text)}" data-tooltip-text="${E(text)}"></i>`;
const badgeImages = new Map();
function badge(count, label = l("Incomplete", {count})) {
  if (count <= 0) return "";
  let image = badgeImages.get(count);
  if (!image) {
    const artwork = document.createElement("canvas");
    artwork.width = artwork.height = 120;
    const ctx = artwork.getContext("2d");
    const center = artwork.width / 2;
    ctx.fillStyle = "#963f30";
    ctx.beginPath();
    ctx.arc(center, center, center, 0, 2 * Math.PI);
    ctx.fill();

    const text = String(count);
    ctx.font = `700 ${Math.min(63, 150 / text.length)}px Arial, sans-serif`;
    const ink = ctx.measureText(text);
    ctx.fillStyle = "#fff";
    ctx.fillText(text, center + (ink.actualBoundingBoxLeft - ink.actualBoundingBoxRight) / 2,
      center + (ink.actualBoundingBoxAscent - ink.actualBoundingBoxDescent) / 2);
    image = artwork.toDataURL();
    if (badgeImages.size >= 128) badgeImages.delete(badgeImages.keys().next().value);
    badgeImages.set(count, image);
  }
  return `<img class="sbs-adv-badge" src="${image}" alt="${E(label)}">`;
}
const section = (key, title, body, count = 0, open = false) =>
  `<details class="sbs-adv-section" data-adv-detail="${E(key)}" ${open ? "open" : ""}><summary><span>${E(title)}</span>${badge(count)}</summary><div class="sbs-adv-body">${body}</div></details>`;
const die = value => value > 12 ? `d12+${(value - 12) / 2}` : value ? `d${value}` : "—";
const rankLabel = rank => game.i18n.localize(CONFIG.SWADE.ranks[rank]);

function traitControl(row, kind, initial) {
  const attribute = kind === "skill" && CONFIG.SWADE.attributes[row.attribute];
  const label = E(row.name + (attribute ? ` (${game.i18n.localize(attribute.long)})` : ""));
  const data = `data-key="${E(row.key)}" data-kind="${kind}"`;
  const low = kind === "attribute" ? 4 : row.base;
  const canLower = initial ? row.value > low : row.value > row.before;
  const canRaise = row.value < row.max && (initial || row.value === row.before);
  return `<div class="sbs-adv-trait"><span>${label}${kind === "attribute" ? info(l(`Attribute_${row.key}`)) : ""}</span>
    <span class="sbs-adv-die">${button("lower", "−", `${data} aria-label="${E(l("Lower", {name: row.name}))}"`, "", !canLower)}
    <output>${formatTraitDie(row.displayDie)}</output>${button("raise", "+", `${data} aria-label="${E(l("Raise", {name: row.name}))}"`, "", !canRaise)}</span></div>`;
}

function pickRow(pick) {
  return `<li>${button("preview", pick.item?.name ?? l("Unavailable"), `data-uuid="${E(pick.uuid)}" data-type="${pick.type}"`)}
    ${pick.item?.system.requirements?.some(requirement => requirement.type === "other") ? info(l("NarrativeRequirement")) : ""}
    ${pick.type === "hindrance" && pick.item?.system.severity === "either" ? `<label><input type="checkbox"
      data-adv-field="major" data-uuid="${E(pick.uuid)}" data-slot="${E(pick.slot)}" ${pick.major ? "checked" : ""}> ${E(l("Major"))}</label>` : ""}
    ${pick.fixed ? "" : button("removePick", l("Remove"), `data-uuid="${E(pick.uuid)}" data-slot="${E(pick.slot)}"`)}</li>`;
}

function picksSection(picks) {
  return `<ul class="sbs-adv-picks unmarked-list">${picks.map(pickRow).join("")}</ul>`;
}

function startingPowers(picks) {
  return picks.filter(pick => pick.background).map(pick => {
    const remaining = pick.powerLimit - pick.known.length;
    const data = `data-edge="${E(pick.uuid)}" data-slot="${E(pick.slot)}"`;
    const powers = pick.known.map((power, index) => `<li>${E(power?.name ?? l("Unavailable"))}
      ${button("removePower", l("Remove"), `${data} data-uuid="${E(pick.powers[index])}"`)}</li>`).join("");
    return section(`powers-${pick.uuid}`, l("PowersFor", {name: pick.item.name, count: pick.powerLimit}),
      `<ul class="sbs-adv-picks unmarked-list">${powers}</ul>${button("choosePower", l("ChoosePower"), data, "plus", remaining <= 0)}`,
      Math.max(0, remaining), true);
  }).join("");
}

function grantSections(grants) {
  if (!grants.length) return "";
  const rows = grants.map(grant => {
    const caption = l(`Kind_${grant.type}`) + (grant.categories ? ` · ${grant.categories}` : "");
    return `<div class="sbs-adv-grant"><b>${E(caption)}</b>${grant.pick ? picksSection([grant.pick])
      : button("chooseGrant", l("Choose"), `data-slot="${E(grant.slot)}"`, "plus")}</div>`;
  });
  return section("grants", l("Grants"), rows.join(""), grants.filter(grant => !grant.pick).length, true);
}

function initialDraft(actor, plan) {
  const {attributes, traits, budget, rules, picks} = plan;
  const paid = picks.filter(pick => !pick.slot);
  const attr = Math.max(0, rules.attributes - budget.attributeUsed), skills = Math.max(0, rules.skills - budget.skillUsed);
  const ancestry = actor.ancestry;
  const points = (hint, bought) => `<p class="sbs-adv-points"><strong>${E(l("HindrancePoints", {count: budget.remaining}))}</strong>
    ${E(l(hint))}${bought && budget.remaining >= 0 ? ` · ${E(bought)}` : ""}</p>`;
  const hindranceCounter = (marker = "") => `<div class="sbs-adv-starting-budget">
    <strong>${E(l("HindrancePoints", {count: budget.remaining}))}</strong>
    <span>${E(l("HindranceUse", {earned: budget.points, cap: rules.hindrances, spent: budget.hindranceUsed}))}</span>${marker}</div>`;
  const overspent = budget.remaining < 0
    ? `<p class="sbs-adv-budget-warning">${E(l("HindranceOverspent"))}${badge(-budget.remaining, l("OverspentHindrancePoints", {count: -budget.remaining}))}</p>`
    : "";
  return `<div class="sbs-adv-ancestry">
    <span>${E(l("Ancestry"))}</span>
    ${button("ancestries", ancestry?.name ?? l("ChooseAncestry"), 'aria-haspopup="true" aria-expanded="false"', "chevron-down")}${badge(ancestry ? 0 : 1)}
    ${ancestry ? button("embeddedPreview", l("Info"), `data-id="${E(ancestry.id)}"`, "circle-info") : ""}
    <div class="sbs-adv-ancestry-menu" hidden></div></div>
    ${hindranceCounter(badge(budget.remaining, l("UnspentHindrancePoints", {count: budget.remaining})))}${overspent}
    ${section("attributes", l("Attributes"), `${points("HindranceBuyAttribute", budget.extraAttributes && l("ExtraAttributeSteps", {count: budget.extraAttributes}))}
      <p>${E(l("PointUse", {used: budget.attributeUsed, total: rules.attributes}))}</p><div class="sbs-adv-traits">${attributes.map(row => traitControl(row, "attribute", true)).join("")}</div>`, attr, true)}
    ${section("skills", l("Skills"), `${points("HindranceBuySkill", budget.extraSkills && l("ExtraSkillPoints", {count: budget.extraSkills}))}
      <p>${E(l("PointUse", {used: budget.skillUsed, total: rules.skills}))} ${info(l("SkillCostHint"))}</p><div class="sbs-adv-traits">${traits.map(row => traitControl(row, "skill", true)).join("")}</div>
      ${button("chooseSkill", l("ChooseSkill"), "", "plus")}`, skills)}
    ${section("edges", l("Edges"), points("HindranceBuyEdge", budget.paidEdges && l("BoughtEdges", {count: budget.paidEdges})) +
      picksSection(paid.filter(pick => pick.type === "edge")) + button("chooseEdge", l("BuyEdge"), "", "plus"))}
    ${section("hindrances", l("Hindrances"), `${hindranceCounter()}<ul class="sbs-adv-hindrance-rules">
      <li>${E(l("HindranceSelectHint", {cap: rules.hindrances}))}</li>
      <li>${E(l("HindranceTwoPointHint"))}</li>
      <li>${E(l("HindranceOnePointHint"))}</li></ul>
      ${picksSection(paid.filter(pick => pick.type === "hindrance"))}
      ${button("chooseHindrance", l("ChooseHindrance"), "", "plus")}`)}
    ${grantSections(plan.grants)}${startingPowers(picks)}`;
}

function edgeWarningsMarkup(warnings) {
  return warnings.map(({name, groups}) => `<div class="sbs-adv-edge-warning">
    <strong>${E(l("Requirements", {name}))}</strong><ul>${groups.map(group =>
      `<li>${group.map(E).join(` ${E(game.i18n.localize("SWADE.Requirements.Or"))} `)}</li>`).join("")}</ul></div>`).join("");
}

async function confirmAdvance(plan) {
  const {budget, rules, edgeWarnings} = plan;
  const warnings = [];
  if (plan.initial) {
    if (budget.points < rules.hindrances) warnings.push(l("HindranceLimitWarning", {earned: budget.points, cap: rules.hindrances}));
    if (budget.attributeUsed < rules.attributes || budget.skillUsed < rules.skills || budget.remaining > 0) warnings.push(l("UnspentConfirm"));
  }
  if (edgeWarnings.length) warnings.push(l("EdgeRequirementConfirm"));
  return !warnings.length || foundry.applications.api.DialogV2.confirm({window: {title: l("Apply")},
    content: warnings.map(warning => `<p>${E(warning)}</p>`).join("") + edgeWarningsMarkup(edgeWarnings), rejectClose: false});
}

function subsequentDraft(actor, plan, draft) {
  const modes = ["edge", "attribute", "skills", "hindrance", ...(game.user.isGM ? ["bank"] : [])];
  const choices = modes.map(mode => `<option value="${mode}" ${draft.mode === mode ? "selected" : ""}>${E(l(`Mode_${mode}`))}</option>`).join("");
  let body = "";
  if (draft.mode === "edge") body = picksSection(plan.picks.filter(pick => !pick.slot)) + button("chooseEdge", l("ChooseEdge"), "", "plus");
  if (draft.mode === "attribute") body = `<p class="hint">${E(l("AttributeHint"))}</p><div class="sbs-adv-traits">${plan.attributes.map(row => traitControl(row, "attribute", false)).join("")}</div>`;
  if (draft.mode === "skills") body = `<p class="hint">${E(l("SkillAdvanceHint"))}</p><div class="sbs-adv-traits">${plan.traits.map(row => traitControl(row, "skill", false)).join("")}</div>${button("chooseSkill", l("ChooseSkill"), "", "plus")}`;
  if (draft.mode === "hindrance") {
    const options = actor.itemTypes.hindrance.map(item => `<option value="${E(item.id)}" ${draft.hindrance === item.id ? "selected" : ""}>${E(item.name)}${item.system.isMajor ? ` (${E(l("Major"))})` : ""}</option>`).join("");
    body = `<label>${E(l("Hindrance"))} <select data-adv-field="hindrance"><option value="">${E(l("Choose"))}</option>${options}</select></label>
      ${plan.remove?.system.isMajor && plan.remove.system.severity === "either" ? `<label><input type="checkbox" data-adv-field="reduce" ${draft.hindranceChoice !== "remove" ? "checked" : ""}> ${E(l("ReduceHindrance"))}</label>` : ""}
      <p class="hint">${E(l("HindranceAdvanceHint"))}</p>`;
  }
  if (draft.mode === "bank") body = `<p class="hint">${E(l("HindranceAdvanceHint"))}</p>`;
  return `<label class="sbs-adv-mode">${E(l("AdvanceChoice"))}<select data-adv-field="mode">${choices}</select></label>${body}
    ${grantSections(plan.grants)}${startingPowers(plan.picks)}`;
}

function historyMarkup(state, actor) {
  const initial = state.initial;
  const blocks = [];
  if (initial?.existing || !initial && completedAdvances(actor)) {
    blocks.push(section("initial-history", l("Initial"), `<p>${E(l("ExistingBuild"))}</p>`));
  } else if (initial) {
    const data = [[l("Ancestry"), initial.ancestry], [l("Attributes"), initial.attributes.join(", ")],
      [l("Skills"), initial.skills.join(", ")], [l("EdgesHindrances"), initial.picks.join(", ")]];
    blocks.push(section("initial-history", l("Initial"), `<dl>${data.filter(([, value]) => value).map(([label, value]) =>
      `<dt>${E(label)}</dt><dd>${E(value)}</dd>`).join("")}</dl>`));
  }
  const tracked = new Map(state.history.map(entry => [entry.id, entry]));
  for (const entry of nativeAdvances(actor)) {
    const custom = tracked.get(entry.id);
    const notes = custom?.notes ?? new DOMParser().parseFromString(entry.notes || "", "text/html").body.textContent.trim();
    const title = l("AdvanceTitle", {number: entry.sort, rank: rankLabel(rankAt(entry.sort))});
    blocks.push(section(entry.id, entry.planned ? l("Planned", {advance: title}) : title,
      `<p>${E(notes || l("PreviousAdvance"))}</p>${custom?.picks.length ? `<p>${E(custom.picks.join(", "))}</p>` : ""}`));
  }
  return blocks.join("");
}

function refreshBadge(panel, count) {
  for (const link of panel.root.closest(".swade.sheet")?.querySelectorAll('[data-tab="advances"]:is(a,button), [data-action="displayAdvances"]') ?? []) {
    link.querySelector(".sbs-adv-badge")?.remove();
    if (count) link.insertAdjacentHTML("beforeend", badge(count));
  }
}

async function drawPanel(panel) {
  const version = ++panel.version;
  const {actor, root} = panel;
  const state = readAdvancement(actor);
  const plan = state.draft ? await prepareAdvance(actor, state) : null;
  if (panel.version !== version || !root.isConnected) return;
  panel.plan = plan;
  const details = [...root.querySelectorAll("[data-adv-detail]")];
  const accordion = new Map(details.map(node => [node.dataset.advDetail, node.open]));
  const scroll = panel.host.scrollTop;
  const focus = root.contains(root.ownerDocument.activeElement) ? root.ownerDocument.activeElement : null;
  const focusAction = focus?.dataset.adv;
  const focusKey = focus?.dataset.key;
  let missing = 0;
  let form = "";
  if (plan) {
    const {budget, rules, issues} = plan;
    const unspent = plan.initial
      ? Math.max(0, rules.attributes - budget.attributeUsed) + Math.max(0, rules.skills - budget.skillUsed)
      : 0;
    const ancestryPending = plan.initial && !actor.ancestry;
    const overspent = budget?.remaining < 0;
    missing = issues.length + unspent + Number(ancestryPending) + Number(overspent);
    const body = plan.initial ? initialDraft(actor, plan) : subsequentDraft(actor, plan, state.draft);
    const messages = issues.length ? `<ul class="sbs-adv-issues">${issues.map(issue => `<li>${E(issue)}</li>`).join("")}</ul>` : "";
    form = section(`draft-${state.draft.id}`, plan.initial ? l("Initial") : l("AdvanceTitle", {number: plan.number, rank: rankLabel(plan.rank)}),
      `${body}${messages}${edgeWarningsMarkup(plan.edgeWarnings)}<div class="sbs-adv-actions sbs-adv-footer">${button("apply", l("Apply"), "", "check", !!issues.length || overspent)}
      ${plan.initial ? button("keep", l("KeepExisting")) : button("discard", l("Discard"))}</div>`, missing, true);
  }
  root.innerHTML = historyMarkup(state, actor) + form +
    (!plan ? button("add", l("AddAdvance"), "", "plus") : "");
  for (const node of root.querySelectorAll("[data-adv-detail]")) if (accordion.has(node.dataset.advDetail)) node.open = accordion.get(node.dataset.advDetail);
  const nextFocus = focusAction && [...root.querySelectorAll("[data-adv]")].find(node => node.dataset.adv === focusAction && node.dataset.key === focusKey);
  nextFocus?.focus({preventScroll: true});
  panel.host.scrollTop = scroll;
  refreshBadge(panel, missing);
}

function changeDraft(panel, expected, edit) {
  return queueAdvancement(panel.actor, async () => {
    const state = readAdvancement(panel.actor);
    if (!state.draft || state.draft.id !== expected) throw new Error(l("DraftChanged"));
    await edit(state.draft);
    if (state.draft.customItems) {
      const references = new Set([...state.draft.skills.map(skill => skill.uuid),
        ...state.draft.picks.flatMap(pick => [pick.uuid, ...(pick.powers ?? [])])]);
      state.draft.customItems = state.draft.customItems.filter(entry => references.has(entry.uuid));
    }
    await writeAdvancement(panel.actor, state, {render: false});
    await drawPanel(panel);
  });
}

async function loadAncestries(panel, trigger) {
  const menu = panel.root.querySelector(".sbs-adv-ancestry-menu");
  menu.hidden = !menu.hidden;
  trigger.setAttribute("aria-expanded", String(!menu.hidden));
  if (menu.hidden || menu.childElementCount) return;
  menu.innerHTML = `<p role="status">${E(l("Loading"))}</p>`;
  const {rows} = await loadItemCatalog("ancestry", {world: l("World"), active: () => menu.isConnected,
    onError: (pack, error) => console.warn(MODULE_ID, pack.title, error)});
  if (!menu.isConnected) return;
  const excluded = excludedSettingItems();
  const choices = rows.filter(row => game.user.isGM || !excluded.has(row.uuid)).sort((a, b) => a.name.localeCompare(b.name));
  menu.innerHTML = `<input type="search" aria-label="${E(l("Search"))}" placeholder="${E(l("Search"))}">
    ${button("createAncestry", l("CreateAncestry"), "", "plus")}
    <ul class="unmarked-list">${choices.map(row => {
      const data = `data-uuid="${E(row.uuid)}" data-type="ancestry"`;
      return `<li class="${excluded.has(row.uuid) ? "sbs-setting-excluded" : ""}" data-name="${E(normalizeName(row.name))}">
        ${button("setAncestry", row.name, data, "", excluded.has(row.uuid))}<small>${E(row.sourceName)}</small>
        ${button("preview", l("Info"), data, "circle-info")}</li>`;
    }).join("") || `<li>${E(l("NoMatches"))}</li>`}</ul>`;
  const query = menu.querySelector("input");
  query.addEventListener("input", () => {
    const value = normalizeName(query.value);
    for (const row of menu.querySelectorAll("[data-name]")) row.hidden = !row.dataset.name.includes(value);
  });
  if (!menu.hidden) query.focus({preventScroll: true});
}

async function setAncestry(actor, source) {
  if (!source) throw new Error(l("Unavailable"));
  const current = actor.ancestry;
  if (current && normalizeName(current.name) === normalizeName(source.name)) return;
  if (current && !await foundry.applications.api.DialogV2.confirm({window: {title: l("Ancestry")},
    content: `<p>${E(l("ReplaceAncestry", {old: current.name, next: source.name}))}</p>`, rejectClose: false})) return;
  const previous = current ? [current, ...actor.items.filter(item => item.grantedBy?.id === current.id)].map(item => item.toObject()) : [];
  if (current) await current.delete({render: false});
  try {
    await createItem(actor, actorItemData(source));
    await actor.update({"system.details.species.name": source.name}, {render: false});
  } catch (error) {
    const replacement = actor.ancestry;
    if (replacement && replacement.id !== current?.id) await replacement.delete({render: false});
    const missing = previous.filter(item => !actor.items.has(item._id));
    if (missing.length) await actor.createEmbeddedDocuments("Item", missing, {keepId: true, render: false});
    throw error;
  }
}

function draftPick(panel, draft, uuid, slot) {
  const matches = pick => pick.uuid === uuid && (pick.slot ?? "") === (slot ?? "");
  const existing = draft.picks.find(matches);
  if (existing) return existing;
  const fixed = panel.plan.picks.find(pick => pick.fixed && matches(pick));
  if (!fixed) return null;
  const pick = {uuid, slot, type: fixed.type, major: fixed.major, powers: []};
  draft.picks.push(pick);
  return pick;
}

async function chooseItem(panel, kind, {grant, edge, slot} = {}) {
  const {actor} = panel;
  const pending = readAdvancement(actor).draft;
  if (!pending) return;
  const select = (draft, item, uuid) => {
    if (kind === "power") {
      const pick = draftPick(panel, draft, edge, slot);
      const cap = panel.plan.picks.find(entry => entry.uuid === edge && (entry.slot ?? "") === (slot ?? ""))?.powerLimit ?? 0;
      if (!pick || (pick.powers?.length ?? 0) >= cap || !powerAllowed(item, panel.plan.rank)) throw new Error(l("PowerLimit"));
      if (!pick.powers?.includes(uuid)) pick.powers = [...(pick.powers ?? []), uuid];
      return;
    }
    if (grant && !fitsGrant(item, grant)) throw new Error(l("Unavailable"));
    if (!draft.initial && !grant && draft.mode !== "edge") throw new Error(l("DraftChanged"));
    const grantSlot = grant?.slot ?? "";
    if (grantSlot || !draft.initial) draft.picks = draft.picks.filter(pick => grantSlot ? pick.slot !== grantSlot : pick.slot);
    if (!draft.picks.some(pick => pick.uuid === uuid && pick.slot === grantSlot)) draft.picks.push({
      uuid, type: kind, slot: grantSlot, major: !!item.system.isMajor, powers: []
    });
  };
  const browser = await openItemBrowser(actor, kind, {selectionOnly: true,
    filterRow: grant ? row => fitsGrant({type: row.facets.type, facets: row.facets}, grant)
      : kind === "power" ? row => powerAllowed(row, panel.plan.rank) : undefined,
    onSelect: async item => {
      await changeDraft(panel, pending.id, draft => select(draft, item, item.uuid));
      await browser.close();
    },
    onCreate: () => createDraftChoice(panel, pending.id, kind, select, () => browser.close())
  });
}

function createDraftChoice(panel, id, kind, select, onAdded) {
  return openNPCFeatureDraft(kind, async source => {
    await changeDraft(panel, id, draft => {
      const uuid = `draft:${foundry.utils.randomID()}`;
      if (kind === "skill") source.system.isCoreSkill = false;
      const item = new CONFIG.Item.documentClass(source);
      select(draft, item, uuid);
      draft.customItems ??= [];
      draft.customItems.push({uuid, source});
    });
    await onAdded?.();
  }, undefined, {addLabel: l("AddToAdvance")});
}

async function handleClick(panel, control) {
  const {actor, plan} = panel, {adv, key, kind, uuid, type, slot, edge, id} = control.dataset;
  const state = readAdvancement(actor), draft = state.draft;
  if (adv === "preview") {
    const item = await resolveDraftChoice(draft, uuid, type, {preview: true});
    if (item && uuid.startsWith("draft:")) return openNPCFeatureDraft(type, source => changeDraft(panel, draft.id, pending => {
      const entry = pending.customItems?.find(entry => entry.uuid === uuid);
      if (!entry) throw new Error(l("Unavailable"));
      entry.source = source;
    }), item.toObject());
    return item?.sheet?.render({force: true});
  }
  if (adv === "embeddedPreview") return actor.items.get(id)?.sheet?.render({force: true});
  if (!actor.isOwner || control.disabled) return;
  if (adv === "ancestries") return loadAncestries(panel, control);
  if (adv === "createAncestry") return openNPCFeatureDraft("ancestry", source => queueAdvancement(actor, async () => {
    if (!readAdvancement(actor).draft?.initial) throw new Error(l("DraftChanged"));
    await setAncestry(actor, new CONFIG.Item.documentClass(source)); await drawPanel(panel);
  }), undefined, {addLabel: l("AddToAdvance")});
  if (adv === "setAncestry") return queueAdvancement(actor, async () => {
    if (!readAdvancement(actor).draft?.initial) return;
    await setAncestry(actor, await resolveChoice(uuid, "ancestry")); await drawPanel(panel);
  });
  if (adv === "chooseEdge") return chooseItem(panel, "edge");
  if (adv === "chooseHindrance") return chooseItem(panel, "hindrance");
  if (adv === "chooseGrant") {
    const grant = plan.grants.find(entry => entry.slot === slot);
    if (grant) return chooseItem(panel, grant.type, {grant});
  }
  if (adv === "choosePower") return chooseItem(panel, "power", {edge, slot});
  if (adv === "chooseSkill") {
    const select = (pending, item, uuid) => {
      const key = skillKey(item);
      const current = panel.plan.traits.find(trait => trait.key === key);
      if (current?.value) return;
      if (!pending.initial && pending.mode !== "skills") throw new Error(l("DraftChanged"));
      pending.skills = pending.skills.filter(trait => trait.key !== key);
      pending.skills.push({key, uuid, value: 4, before: 0});
    };
    return new SkillPicker({
      onCreate: () => createDraftChoice(panel, draft.id, "skill", select),
      onSelect: async (_name, choice) => {
        const item = getPack()?.get(choice.key);
        if (!item) throw new Error(l("Unavailable"));
        await changeDraft(panel, draft.id, pending => select(pending, item, item.uuid));
      }
    }).render({force: true});
  }
  if (["add", "apply", "discard", "keep"].includes(adv)) return queueAdvancement(actor, async () => {
    const current = readAdvancement(actor);
    if (adv === "add" && !current.draft) current.draft = newDraft(foundry.utils.randomID());
    if (adv === "keep" && current.draft?.initial) {
      if (!await foundry.applications.api.DialogV2.confirm({window: {title: l("KeepExisting")}, content: `<p>${E(l("KeepExistingHint"))}</p>`, rejectClose: false})) return;
      current.initial = {existing: true};
      current.draft = null;
    }
    if (adv === "discard" && !current.draft?.initial) current.draft = null;
    if (adv === "apply") {
      if (current.draft?.id !== draft?.id) return;
      await applyAdvance(actor, current, confirmAdvance);
    } else await writeAdvancement(actor, current, {render: false});
    await drawPanel(panel);
  });
  if (!draft) return;
  return changeDraft(panel, draft.id, pending => {
    if (adv === "removePick") pending.picks = pending.picks.filter(pick => pick.uuid !== uuid || (pick.slot ?? "") !== (slot ?? ""));
    if (adv === "removePower") {
      const pick = draftPick(panel, pending, edge, slot);
      if (pick) pick.powers = pick.powers.filter(power => power !== uuid);
    }
    if (["raise", "lower"].includes(adv)) {
      const row = (kind === "attribute" ? panel.plan.attributes : panel.plan.traits).find(row => row.key === key);
      if (!row) return;
      const delta = adv === "raise" ? 1 : -1;
      const next = fromStep(traitStep(row.value) + delta);
      const floor = pending.initial ? kind === "attribute" ? 4 : row.base : row.before;
      if (next < floor || next > row.max || (!pending.initial && traitStep(next) > traitStep(row.before) + 1)) return;
      if (kind === "attribute") {
        if (!pending.initial) {
          pending.attributes = Object.fromEntries(panel.plan.attributes.map(attribute => [attribute.key, attribute.before]));
          pending.attributeBaselines = {...pending.attributes};
        }
        pending.attributes ??= {};
        pending.attributeBaselines ??= {};
        pending.attributes[key] = next;
        pending.attributeBaselines[key] = row.before;
      } else {
        pending.skills = pending.skills.filter(trait => trait.key !== key);
        if (next !== row.before || pending.initial) pending.skills.push({key, uuid: row.uuid, value: next, before: row.before});
      }
    }
  });
}

async function handleChange(panel, input) {
  const {actor} = panel;
  const draft = readAdvancement(actor).draft;
  if (!draft || !actor.isOwner) return;
  return changeDraft(panel, draft.id, pending => {
    const field = input.dataset.advField;
    if (field === "mode") {
      pending.mode = input.value; pending.attributes = null; pending.attributeBaselines = {}; pending.skills = [];
      pending.picks = pending.picks.filter(pick => pick.slot);
    } else if (field === "major") {
      const pick = draftPick(panel, pending, input.dataset.uuid, input.dataset.slot);
      if (pick) pick.major = input.checked;
    } else if (field === "hindrance") {
      pending.hindrance = input.value; pending.hindranceChoice = "reduce";
    } else if (field === "reduce") pending.hindranceChoice = input.checked ? "reduce" : "remove";
  });
}

export function installCharacterAdvancement() {
  Hooks.on("renderApplicationV2", (app, html) => {
    const root = html?.querySelector ? html : app.element;
    const actor = app.actor;
    if (app.document?.documentName === "Item" && app.document.type === "ancestry" && app.isEditable) {
      const properties = root?.querySelector('section[data-tab="properties"]');
      if (properties && !properties.querySelector(".sbs-ancestry-caps")) {
        const caps = app.document.flags?.[MODULE_ID]?.advancementLimits ?? {};
        const labels = Object.entries(CONFIG.SWADE.attributes).map(([key, value]) => [key, game.i18n.localize(value.long)]);
        labels.push(["skills", l("Skills")]);
        const controls = labels.map(([key, name]) => {
          const options = [0, 8, 10, 12, 14, 16, 18, 20].map(sides =>
            `<option value="${sides}" ${Number(caps[key] ?? 0) === sides ? "selected" : ""}>${E(sides ? die(sides) : l("DefaultMaximum"))}</option>`).join("");
          return `<label class="form-group"><span>${E(name)}</span><select name="flags.${MODULE_ID}.advancementLimits.${key}" data-dtype="Number">${options}</select></label>`;
        }).join("");
        properties.insertAdjacentHTML("beforeend", `<details class="sbs-ancestry-caps"><summary>${E(l("AncestryMaximums"))}</summary>${controls}</details>`);
      }
    }
    if (actor?.type !== "character" || !actor.isOwner) return;
    const host = root?.querySelector('section.advances[data-group="about"][data-tab="advances"]');
    if (!host || !app.isEditable) return;
    if (host.querySelector(".sbs-advancement")) {
      const panel = panels.get(app);
      if (panel) void drawPanel(panel).catch(report);
      return;
    }
    const panelRoot = host.ownerDocument.createElement("div");
    panelRoot.className = "sbs-advancement";
    host.replaceChildren(panelRoot);
    const old = panels.get(app);
    const panel = {actor, root: panelRoot, host, version: 0};
    panels.set(app, panel);
    if (old) old.version++;
    panelRoot.addEventListener("click", event => {
      const control = event.target.closest("button[data-adv]");
      if (!control) return;
      event.preventDefault(); void handleClick(panel, control).catch(report);
    });
    panelRoot.addEventListener("change", event => {
      if (event.target.dataset.advField) void handleChange(panel, event.target).catch(report);
    });
    void drawPanel(panel).catch(report);
  });
}
