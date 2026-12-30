import {MODULE_ID, normalizeName} from "./skills.mjs";
import {librarySkill} from "./library.mjs";
import {SkillPicker} from "./picker.mjs";
import {installAncestryGrantCompatibility, renderAncestryProperties} from "./ancestry-advancement.mjs";
import {openAncestryGrant} from "./ancestry-grants.mjs";
import {openNPCFeatureDraft} from "./creation.mjs";
import {openItemBrowser} from "./item-browser.mjs";
import {loadItemCatalog} from "./item-browser-catalog.mjs";
import {excludedSettingItems} from "./setting-availability.mjs";
import {advancementLabel as l} from "./advancement-settings.mjs";
import {fitsGrant, formatTraitDie, fromStep, isTraitAward, projectTraitDie, rankAt, skillKey, traitStep, traitStepCost, withinAdvancementDieLimit} from "./advancement-rules.mjs";
import {actorItemData, advanceHistory, applyAdvance, createItem, newDraft, powerAllowed,
  prepareAdvance, queueAdvancement, readAdvancement, recoverAdvance, removeAdvance, resolveChoice, resolveDraftChoice, writeAdvancement,
  writeAdvancementDraft} from "./advancement-plan.mjs";
import {advanceItemReferences, advancementUndo, captureAdvance, initialHistoryId} from "./advancement-history.mjs";
import {chosenAncestrySkillDie, nativeAncestryGrants} from "./ancestry-grant-data.mjs";

const panels = new WeakMap();
const E = value => foundry.utils.escapeHTML(String(value ?? ""));
const report = error => ui.notifications.error(error.message, {console: true});
const itemIcon = img => img ? `<img class="sbs-adv-item-icon" src="${E(img)}" alt="">` : "";
const button = (code, caption, data = "", icon = "", disabled = false, img) => `<button type="button" data-adv="${code}" ${data} ${disabled ? "disabled" : ""}>${itemIcon(img)}${icon ? `<i class="fa-solid fa-${icon}" inert></i> ` : ""}${E(caption)}</button>`;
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
const rankLabel = rank => game.i18n.localize(CONFIG.SWADE.ranks[rank]);

function traitControl(row, kind, initial) {
  const attribute = kind === "skill" && CONFIG.SWADE.attributes[row.attribute];
  const label = E(row.name + (attribute ? ` (${game.i18n.localize(attribute.long)})` : ""));
  const data = `data-key="${E(row.key)}" data-kind="${kind}"`;
  const canLower = initial ? row.value > row.base : row.value > row.before;
  const next = fromStep(traitStep(row.value) + 1);
  const canRaise = (withinAdvancementDieLimit(row, next) || next <= row.anyOneMax) && (initial || row.value === row.before);
  const cost = row.cost ? info(l(kind === "skill" && row.cost.mode !== "fixed" ? "SkillStepCosts" : "TraitStepCosts",
    {cost: traitStepCost(1, row.cost), above: traitStepCost(2, row.cost)})) : "";
  const skill = kind === "skill" && `data-adv-skill="${E(row.key)}"`;
  return `<div class="sbs-adv-trait" ${skill || ""}><span>${label}${kind === "attribute" ? info(l(`Attribute_${row.key}`)) : ""}${cost}</span>
    <span class="sbs-adv-die">${button("lower", "−", `${data} aria-label="${E(l("Lower", {name: row.name}))}"`, "", !canLower)}
    <output>${formatTraitDie(row.displayDie)}</output>${button("raise", "+", `${data} aria-label="${E(l("Raise", {name: row.name}))}"`, "", !canRaise)}</span></div>`;
}

function ancestrySkillHint(plan) {
  if (plan.ancestrySkillLimit <= 12) return "";
  const die = formatTraitDie(projectTraitDie(plan.ancestrySkillLimit, {sides: 0}, {sides: 0}));
  const name = plan.ancestrySkillChoice?.name;
  return `<p class="hint">${E(l(name ? "AnyOneSkillChosen" : "AnyOneSkillAvailable", {die, name}))}</p>`;
}

function pickRow(pick) {
  return `<li>${button("preview", pick.item?.name ?? l("Unavailable"), `data-uuid="${E(pick.uuid)}" data-type="${E(pick.type)}"`, "", false, pick.item?.img)}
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
    const powers = pick.known.map((power, index) => `<li><span class="sbs-adv-item-label">${itemIcon(power?.img)}${E(power?.name ?? l("Unavailable"))}</span>
      ${button("removePower", l("Remove"), `${data} data-uuid="${E(pick.powers[index])}"`)}</li>`).join("");
    return section(`powers-${pick.uuid}`, l("PowersFor", {name: pick.item.name, count: pick.powerLimit}),
      `<ul class="sbs-adv-picks unmarked-list">${powers}</ul>${button("choosePower", l("ChoosePower"), data, "plus", remaining <= 0)}`,
      Math.max(0, remaining), true);
  }).join("");
}

function boostText(boost) {
  return l("AwardBoostResult", boost);
}

function grantSections(plan) {
  const {grants, attributes, traits} = plan;
  if (!grants.length) return "";
  const rows = grants.map(grant => {
    const caption = l(`Kind_${grant.type}`) + (grant.categories ? ` · ${grant.categories}` : "")
      + (grant.type === "power" ? ` · ${l("MaximumPowerRank")}: ${grant.rank == null ? l("AnyRank") : rankLabel(grant.rank)}` : "");
    const backgrounds = grant.backgrounds ?? [];
    const background = !backgrounds.length ? "" : grant.pick || backgrounds.length === 1
      ? `<small>${E(grant.pick?.award?.name ?? backgrounds[0].name)}</small>`
      : `<select aria-label="${E(l("ArcaneBackground"))}" data-award-background>${backgrounds.map(entry =>
        `<option value="${E(entry.key)}">${E(entry.name)}</option>`).join("")}</select>`;
    const data = `data-slot="${E(grant.slot)}"`;
    let choice = grant.pick ? picksSection([grant.pick]) : button("chooseGrant", l("Choose"), data, "plus");
    if (isTraitAward(grant.type)) {
      const fixed = grant.target || grant.skill;
      const attribute = grant.type === "attributeBoost";
      const options = attribute ? attributes : traits;
      const selected = grant.boost?.key ?? "";
      const name = grant.boost?.name ?? grant.skill?.name ?? attributes.find(row => row.key === grant.target)?.name;
      const display = grant.boost ? `${itemIcon(grant.boost.img)}${E(boostText(grant.boost))}` : E(name);
      const matches = options.some(row => row.key === selected);
      choice = (display ? `<span class="sbs-adv-item-label">${display}</span>` : "") + (fixed ? "" : `<div class="sbs-adv-actions">
        <select aria-label="${E(l(`Kind_${grant.type}`))}" data-adv-field="awardBoost" ${data}>
          <option value="">${E(l("Choose"))}</option>
          ${selected && !matches ? `<option value="${E(selected)}" selected>${E(name)}</option>` : ""}
          ${options.map(row => `<option value="${E(row.key)}" ${row.key === selected ? "selected" : ""}>${E(row.name)}</option>`).join("")}
        </select>${attribute ? "" : button("chooseBoostSkill", l("ChooseSkill"), data, "list")}</div>`);
    }
    return `<div class="sbs-adv-grant"><b>${E(caption)}</b>${background}${choice}${gmNoteMarkup(grant.note)}</div>`;
  });
  return section("grants", l("Grants"), rows.join(""), grants.filter(grant => !grant.pick && !grant.boost).length, true);
}

function ancestryGrantsMarkup(ancestry, {active, choices, picks, limits}) {
  const native = ancestry ? nativeAncestryGrants(ancestry._source) : [];
  if (!active.length && !choices.length && !native.length) return "";
  const dieLabel = sides => formatTraitDie(projectTraitDie(sides, {sides: 0}, {sides: 0}));
  const startingSkill = (name, sides, key) => {
    const die = dieLabel(sides);
    const max = limits.skillLimits.find(limit => limit.key === key)?.max ?? limits.skills;
    return max > 12 ? l("StartingSkillAndCap", {name, die, max: dieLabel(max)}) : l("StartingDieSummary", {name, die});
  };
  const describe = grant => {
    if (grant.type === "item") return grant.source?.name ?? l("DropGrantedItem");
    if (grant.type === "chooseEdge" || grant.type === "chooseSkill") return l(grant.type === "chooseEdge" ? "GrantChooseEdge" : "GrantChooseSkill");
    const attribute = CONFIG.SWADE.attributes[grant.target]?.long;
    const name = attribute ? game.i18n.localize(attribute) : grant.target === "skill" ? grant.skill?.name ?? l("ChooseSkill")
      : l(grant.target === "anyOneSkill" ? "AnyOneSkill" : "DefaultSkillLimit");
    if (grant.type === "cost") return l(grant.mode === "fixed" ? "FixedCostSummary" : "AdjustedCostSummary",
      {name, amount: grant.mode === "adjust" && grant.amount > 0 ? `+${grant.amount}` : grant.amount});
    const die = dieLabel(grant.sides);
    if (grant.type === "skill") return startingSkill(grant.skill?.name ?? l("ChooseSkill"), grant.sides, grant.skill?.key);
    if (grant.type === "attribute") return l("StartingDieSummary", {name, die});
    return l("AncestryCapSummary", {name, die});
  };
  const selectedGrants = new Set(choices.flatMap(choice => choice.options.flatMap(option => option.grants)));
  const direct = active.filter(grant => !selectedGrants.has(grant));
  const list = grants => grants.length ? `<ul class="sbs-adv-ancestry-grants unmarked-list">${grants.map(grant => {
    const text = describe(grant);
    const pick = picks.get(grant.id);
    const label = pick && grant.type === "chooseSkill" ? startingSkill(pick.name, chosenAncestrySkillDie(grant, pick), skillKey(pick)) : pick?.name ?? text;
    const data = `data-grant="${E(grant.id)}"`;
    const feature = grant.type === "item" ? grant : grant.skill;
    if (picks.has(grant.id) && !pick) return `<li>${button("ancestryPick", label, data, "list")}</li>`;
    const view = pick || feature?.uuid || feature?.source;
    const img = pick?.img ?? feature?.source?.img;
    return `<li>${view ? button("ancestryFeature", label, `class="sbs-adv-history-item" ${data}`, "", false, img)
      : `<span class="sbs-adv-item-label">${itemIcon(img)}${E(label)}</span>`}
      ${pick ? button("ancestryPick", "", `${data} aria-label="${E(l("Choose"))}" data-tooltip="${E(l("Choose"))}"`, "list") : ""}</li>`;
  }).join("")}</ul>` : "";
  const selectors = choices.map(choice => `<fieldset><legend>${E(choice.name || l("GrantChoice"))}</legend>
    ${choice.options.map((option, index) => `${button("ancestryOption", option.name || l("AncestryOption", {number: index + 1}),
      `class="sbs-ancestry-option" data-choice="${E(choice.id)}" data-option="${E(option.id)}" aria-pressed="${choice.selected === option.id}"`)}
      ${list(option.grants)}`).join("")}
    </fieldset>`).join("");
  const nativeItems = native.length ? `<ul class="sbs-adv-ancestry-grants unmarked-list">${native.map((grant, index) => {
    const item = ancestry.actor?.items.find(item => item.grantedBy?.id === ancestry.id && item._stats?.compendiumSource === grant.uuid);
    const indexed = item ?? foundry.utils.fromUuidSync(grant.uuid, {strict: false});
    return `<li>${button("ancestryFeature", grant.mutation?.name ?? indexed?.name ?? grant.name ?? grant.uuid,
      `class="sbs-adv-history-item" data-native-grant="${index}"`, "", false, grant.mutation?.img ?? indexed?.img ?? grant.img)}</li>`;
  }).join("")}</ul>` : "";
  return section("ancestry-grants", l("AncestryGrants"), nativeItems + list(direct) + selectors, choices.filter(choice => !choice.selected).length, true);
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
    ${ancestry ? button("embeddedPreview", "", `class="sbs-adv-ancestry-info" data-id="${E(ancestry.id)}" aria-label="${E(l("Info"))}"`, "circle-info") : ""}
    <div class="sbs-adv-ancestry-menu" hidden></div></div>
    ${hindranceCounter(badge(budget.remaining, l("UnspentHindrancePoints", {count: budget.remaining})))}${overspent}
    ${ancestryGrantsMarkup(ancestry, plan.ancestryGrants)}
    ${section("attributes", l("Attributes"), `${points("HindranceBuyAttribute", budget.extraAttributes && l("ExtraAttributeSteps", {count: budget.extraAttributes}))}
      <p>${E(l("PointUse", {used: budget.attributeUsed, total: rules.attributes}))}</p><div class="sbs-adv-traits">${attributes.map(row => traitControl(row, "attribute", true)).join("")}</div>`, attr, true)}
    ${section("skills", l("Skills"), `${points("HindranceBuySkill", budget.extraSkills && l("ExtraSkillPoints", {count: budget.extraSkills}))}${ancestrySkillHint(plan)}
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
    ${grantSections(plan)}${startingPowers(picks)}`;
}

function warningMarkup(issues, edgeWarnings) {
  const cases = issues.map(issue => `<div><strong>${E(issue)}</strong></div>`);
  const or = ` ${E(game.i18n.localize("SWADE.Requirements.Or"))} `;
  for (const {name, groups} of edgeWarnings) {
    const requirements = groups.map(group => group.map(E).join(or));
    const details = requirements.length > 1 ? `<ul>${requirements.map(text => `<li>${text}</li>`).join("")}</ul>`
      : `<p>${requirements[0] ?? ""}</p>`;
    cases.push(`<div><strong>${E(l("Requirements", {name}))}</strong>${details}</div>`);
  }
  return cases.length ? `<div class="sbs-adv-warnings">${cases.join("")}</div>` : "";
}

const hindrancePointsWarning = budget => budget?.remaining > 0 ? l("UnspentHindrancePoints", {count: budget.remaining}) : null;

async function confirmAdvance(plan) {
  const warnings = warningMarkup(plan.attention.issues, plan.attention.edgeWarnings);
  return !warnings || foundry.applications.api.DialogV2.confirm({window: {title: l("Apply")},
    content: `<p>${E(l("ApplyWithWarnings"))}</p>${warnings}`, defaultYes: false, rejectClose: false});
}

function subsequentDraft(actor, plan, draft) {
  const modes = ["edge", "attribute", "skills", "hindrance", ...(game.user.isGM ? ["bank"] : [])];
  const choices = modes.map(mode => `<option value="${mode}" ${draft.mode === mode ? "selected" : ""}>${E(l(`Mode_${mode}`))}</option>`).join("");
  let body = "";
  if (draft.mode === "edge") body = picksSection(plan.picks.filter(pick => !pick.slot)) + button("chooseEdge", l("ChooseEdge"), "", "plus");
  if (draft.mode === "attribute") body = `<p class="hint">${E(l("AttributeHint"))}</p><div class="sbs-adv-traits">${plan.attributes.map(row => traitControl(row, "attribute", false)).join("")}</div>`;
  if (draft.mode === "skills") body = `<p class="hint">${E(l("SkillAdvanceHint"))}</p>${ancestrySkillHint(plan)}<div class="sbs-adv-traits">${plan.traits.map(row => traitControl(row, "skill", false)).join("")}</div>${button("chooseSkill", l("ChooseSkill"), "", "plus")}`;
  if (draft.mode === "hindrance") {
    const options = actor.itemTypes.hindrance.map(item => `<option value="${E(item.id)}" ${draft.hindrance === item.id ? "selected" : ""}>${E(item.name)}${item.system.isMajor ? ` (${E(l("Major"))})` : ""}</option>`).join("");
    body = `<label>${E(l("Hindrance"))} <select data-adv-field="hindrance"><option value="">${E(l("Choose"))}</option>${options}</select></label>
      ${plan.remove?.system.isMajor && plan.remove.system.severity === "either" ? `<label><input type="checkbox" data-adv-field="reduce" ${draft.hindranceChoice !== "remove" ? "checked" : ""}> ${E(l("ReduceHindrance"))}</label>` : ""}
      <p class="hint">${E(l("HindranceAdvanceHint"))}</p>`;
  }
  if (draft.mode === "bank") body = `<p class="hint">${E(l("HindranceAdvanceHint"))}</p>`;
  return `<label class="sbs-adv-mode">${E(l("AdvanceChoice"))}<select data-adv-field="mode">${choices}</select></label>${body}
    ${grantSections(plan)}${startingPowers(plan.picks)}`;
}

function historyItems(actor, record) {
  return record?.items ? record.items.map(item => ({...item, img: actor.items.get(item.id)?.img ?? item.img}))
    : advanceItemReferences(actor, record?.picks ?? []);
}

function historyItem(item) {
  const name = item.major === undefined ? item.name : l("HistoryHindrance", {
    name: item.name.replace(/ \((?:major|minor)\)$/i, ""), severity: l(item.major ? "Major" : "Minor")});
  return item.id ? `<button type="button" class="sbs-adv-history-item" data-adv="embeddedPreview" data-id="${E(item.id)}"
    ${item.effect ? 'data-kind="effect"' : ""}>${itemIcon(item.img)}<span>${E(name)}</span></button>` : E(name);
}

function historyItemGroups(items, initial) {
  const groups = [["edge", initial || items.filter(item => item.type === "edge").length > 1 ? "Edges" : "Kind_edge"],
    ["hindrance", initial || items.filter(item => item.type === "hindrance").length > 1 ? "Hindrances" : "Hindrance"],
    ["power", "Powers"], [undefined, "RecordedItems"]];
  return groups.map(([type, label]) => [l(label), items.filter(item => item.type === type).map(historyItem).join(", ")]);
}

function gmNoteMarkup(note) {
  return note ? `<p class="sbs-adv-gm-note"><em>${E(l("GMNoteText", {note}))}</em></p>` : "";
}

function historyControls(id, note, draft = false) {
  const data = `data-id="${E(id)}"`;
  return gmNoteMarkup(note) + (game.user.isGM || !draft ? `<div class="sbs-adv-actions sbs-adv-history-controls">
    ${game.user.isGM ? button(draft ? "draftNote" : "gmNote", l(note ? "EditGMNote" : "AddGMNote"), data, "pen") : ""}
    ${draft ? "" : button("removeAdvance", l("RemoveAdvance"), data, "trash")}
    </div>` : "");
}

const historyDisplay = entry => entry && [entry.id, entry.mode, entry.notes, entry.ancestry, entry.ancestryOptions,
  entry.attributes, entry.skills, entry.gmNote, entry.items, entry.picks, entry.existing, entry.changes, entry.reducedHindrance, entry.attention, entry.awards];

function historyChanges(record, actor) {
  if (record?.changes) return record.changes;
  return (record?.undo ?? []).flatMap(undo => {
    const die = sides => formatTraitDie(projectTraitDie(sides, {sides: 0}, {sides: 0}));
    const attributes = undo.fields.flatMap(({path, before, after}) => {
      const key = /^system\.attributes\.([^.]+)\.die\.sides$/.exec(path)?.[1];
      const attribute = CONFIG.SWADE.attributes[key];
      return attribute ? [{kind: "attribute", name: game.i18n.localize(attribute.long), before: die(before), after: die(after)}] : [];
    });
    const skills = undo.items.flatMap(({_id, changes}) => {
      const skill = actor.items.get(_id);
      const change = changes.find(change => change.path === "system.die.sides");
      return skill && change ? [{kind: "skill", name: skill.name, before: die(change.before), after: die(change.after)}] : [];
    });
    const trained = undo.Item.added.map(id => actor.items.get(id)).filter(item => item?.type === "skill")
      .map(item => ({kind: "skill", name: item.name, before: null, after: ""}));
    return [...attributes, ...skills, ...trained];
  });
}

function historyMarkup(state, actor, native) {
  const initial = state.initial, blocks = [];
  const controls = (id, tracked) => {
    const attention = tracked?.attention;
    const warnings = attention ? warningMarkup(attention.issues, attention.edgeWarnings) : "";
    const awards = tracked?.awards?.length ? `<div class="sbs-adv-applied-awards"><strong>${E(l("Grants"))}</strong>
      ${tracked.awards.map(({name, note, boost}) => `<div>${itemIcon(boost?.img)}${E(boost ? boostText(boost) : name)}${gmNoteMarkup(note)}</div>`).join("")}</div>` : "";
    return awards + (warnings ? `<section><strong>${E(l("AttentionAtApply"))}</strong>${warnings}</section>` : "")
      + historyControls(id, state.gmNotes?.[id] ?? tracked?.gmNote);
  };
  if (initial || native.length) {
    const items = historyItems(actor, initial);
    const shown = new Set(items.map(item => item.id));
    const added = field => new Set((initial?.undo ?? []).flatMap(record => record[field]?.added ?? []));
    const otherItems = [...added("Item")].map(id => actor.items.get(id)).filter(item => item
      && !shown.has(item.id) && !["ancestry", "skill"].includes(item.type));
    const effects = [...added("ActiveEffect")].map(id => actor.effects.get(id)).filter(Boolean);
    const otherGrants = [...otherItems.map(historyItem),
      ...effects.map(effect => historyItem({id: effect.id, name: effect.name, img: effect.img, effect: true}))].join(", ");
    const data = [[l("Ancestry"), E(initial?.ancestry)], [l("AncestryGrants"), E(initial?.ancestryOptions?.join(", "))],
      [l("Attributes"), E(initial?.attributes?.join(", "))], [l("Skills"), E(initial?.skills?.join(", "))],
      ...historyItemGroups(items, true), [l("RecordedItems"), otherGrants]];
    const body = !initial || initial.existing ? `<p>${E(l("ExistingBuild"))}</p>`
      : `<dl>${data.filter(([, value]) => value).map(([label, value]) => `<dt>${E(label)}</dt><dd>${value}</dd>`).join("")}</dl>`;
    blocks.push(section(initialHistoryId, l("Initial"), body + controls(initialHistoryId, initial)));
  }
  const tracked = new Map(state.history.map(entry => [entry.id, entry]));
  const parser = new DOMParser();
  for (const entry of native) {
    const custom = tracked.get(entry.id);
    const notes = custom?.notes ?? parser.parseFromString(entry.notes || "", "text/html").body.textContent.trim();
    const title = l("AdvanceTitle", {number: entry.sort, rank: rankLabel(rankAt(entry.sort))});
    const items = historyItems(actor, custom);
    const hasEdge = items.some(item => item.type === "edge");
    if (notes && Number(entry.type) === 0 && !custom?.items) {
      const index = items.findIndex(item => item.name === notes);
      const [reference] = advanceItemReferences(actor, [notes]);
      if (custom?.mode === "edge" || reference.type === "edge") {
        const edge = {...reference, type: "edge"};
        if (index < 0) items.unshift(edge);
        else items[index] = edge;
      }
    }
    const lines = historyItemGroups(items, false).filter(([, value]) => value)
      .map(([label, value]) => `<p><strong>${E(label)}:</strong> ${value}</p>`);
    const changes = historyChanges(custom, actor);
    lines.unshift(...changes.map(({kind, name, before, after}) => {
      const label = kind === "attribute" ? "AttributeRaised" : before ? "SkillRaised" : "SkillLearned";
      return `<p><strong>${E(l(label))}:</strong> ${E(name)} ${E(before ? `${before} -> ${after}` : after)}</p>`;
    }));
    if (notes && !changes.length && !(custom?.mode === "edge" && hasEdge) && !items.some(item => item.name === notes)) {
      const label = Number(entry.type) === 3 ? "AttributeRaised" : custom?.reducedHindrance === true ? "HindranceReduced"
        : custom?.reducedHindrance === false ? "HindranceRemoved" : null;
      lines.unshift(`<p>${label ? `<strong>${E(l(label))}:</strong> ` : ""}${E(notes)}</p>`);
    }
    if (!lines.length) lines.push(`<p>${E(l("PreviousAdvance"))}</p>`);
    blocks.push(section(entry.id, entry.planned ? l("Planned", {advance: title}) : title,
      lines.join("") + controls(entry.id, custom)));
  }
  return blocks.join("");
}

function refreshBadge(panel, count) {
  for (const link of panel.root.closest(".swade.sheet")?.querySelectorAll('[data-tab="advances"]:is(a,button), [data-action="displayAdvances"]') ?? []) {
    const current = link.querySelector(".sbs-adv-badge");
    const text = l("Incomplete", {count});
    if (count && current?.alt === text) continue;
    current?.remove();
    if (count) link.insertAdjacentHTML("beforeend", badge(count, text));
  }
}

async function drawPanel(panel) {
  panel = panels.get(panel.app) ?? panel;
  if (!panel.root.isConnected) return;
  const version = ++panel.version;
  const {actor, root} = panel;
  const state = readAdvancement(actor, {clone: false});
  const plan = state.draft ? await prepareAdvance(actor, state) : null;
  if (panel.version !== version || !root.isConnected) return;
  panel.plan = plan;
  let missing = 0;
  let form = "";
  if (plan) {
    const {budget, rules, issues} = plan;
    const unspent = plan.initial
      ? Math.max(0, rules.attributes - budget.attributeUsed) + Math.max(0, rules.skills - budget.skillUsed)
      : 0;
    const overspent = budget?.remaining < 0;
    const hindranceWarning = hindrancePointsWarning(budget);
    missing = issues.length + unspent + Number(overspent) + Number(!!hindranceWarning);
    const body = plan.initial ? initialDraft(actor, plan) : subsequentDraft(actor, plan, state.draft);
    const messages = warningMarkup(hindranceWarning ? [...issues, hindranceWarning] : issues, plan.edgeWarnings);
    form = section(`draft-${state.draft.id}`, plan.initial ? l("Initial") : l("AdvanceTitle", {number: plan.number, rank: rankLabel(plan.rank)}),
      `${body}${messages}<div class="sbs-adv-actions sbs-adv-footer">${button("apply", l("Apply"), "", "check")}
      ${plan.initial ? button("keep", l("KeepExisting")) : button("discard", l("Discard"))}</div>
      ${historyControls(state.draft.id, state.draft.gmNote, true)}`, missing, true);
  }
  if (!plan) form = button("add", l("AddAdvance"), "", "plus");
  refreshBadge(panel, missing);
  const native = advanceHistory(actor);
  const historyKey = JSON.stringify([historyDisplay(state.initial), state.history.map(historyDisplay), state.gmNotes, native, game.i18n.lang, game.user.isGM]);
  if (panel.form === form && panel.historyKey === historyKey) return;
  const accordion = new Map([...root.querySelectorAll("[data-adv-detail]")].map(node => [node.dataset.advDetail, node.open]));
  const scroll = panel.host.scrollTop;
  const focus = root.contains(root.ownerDocument.activeElement) ? root.ownerDocument.activeElement : null;
  if (panel.historyKey !== historyKey) {
    panel.history.innerHTML = historyMarkup(state, actor, native);
    panel.historyKey = historyKey;
  }
  if (panel.form !== form) {
    if (ui.context === panel.skillMenu) void panel.skillMenu.close({animate: false});
    panel.formRoot.innerHTML = form;
    panel.form = form;
  }
  for (const node of root.querySelectorAll("[data-adv-detail]")) if (accordion.has(node.dataset.advDetail)) node.open = accordion.get(node.dataset.advDetail);
  if (focus && !focus.isConnected) {
    const entries = Object.entries(focus.dataset);
    const nextFocus = [...root.querySelectorAll("[data-adv], [data-adv-field]")].find(node =>
      entries.length && entries.every(([key, value]) => node.dataset[key] === value));
    nextFocus?.focus({preventScroll: true});
  }
  panel.host.scrollTop = scroll;
}

function changeDraft(panel, expected, edit) {
  return queueAdvancement(panel.actor, async () => {
    const {draft: saved} = readAdvancement(panel.actor, {clone: false});
    if (!saved || saved.id !== expected) throw new Error(l("DraftChanged"));
    const draft = structuredClone(saved);
    if (await edit(draft) === false) return;
    if (draft.customItems) {
      const references = new Set([...draft.skills.map(skill => skill.uuid),
        ...draft.picks.flatMap(pick => [pick.uuid, ...(pick.powers ?? [])]),
        ...Object.values(draft.ancestryGrants?.picks ?? {})]);
      draft.customItems = draft.customItems.filter(entry => references.has(entry.uuid));
    }
    await writeAdvancementDraft(panel.actor, draft);
    await drawPanel(panel);
  });
}

function installAdvancerSkillMenu(panel) {
  const rowFor = target => panel.plan?.traits.find(row => row.key === target.dataset.advSkill);
  const canRemove = row => !!row?.uuid && !row.item && !row.uuid.startsWith("ancestry-grant-");
  const document = panel.root.ownerDocument;
  const dismiss = event => {
    if (ui.context !== menu) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void menu.close({animate: false});
  };
  const menu = new foundry.applications.ux.ContextMenu.implementation(panel.root, "[data-adv-skill]", [
    {label: l("View"), icon: "fa-solid fa-eye", onClick: (_event, target) => {
      const row = rowFor(target);
      const item = row?.item ?? row?.source;
      if (row?.uuid?.startsWith("draft:")) return handleClick(panel, {dataset: {adv: "preview", uuid: row.uuid, type: "skill"}}).catch(report);
      return item?.sheet?.render({force: true});
    }},
    {label: l("Remove"), icon: "fa-solid fa-trash", visible: target => panel.actor.isOwner && canRemove(rowFor(target)),
      onClick: (_event, target) => {
        const row = rowFor(target);
        const {draft} = readAdvancement(panel.actor, {clone: false});
        if (!draft || !canRemove(row)) return;
        return changeDraft(panel, draft.id, pending => {
          pending.skills = pending.skills.filter(skill => skill.key !== row.key);
          if (pending.ancestrySkillChoice?.key === row.key) pending.ancestrySkillChoice = null;
        }).catch(report);
      }}
  ], {fixed: true, jQuery: false,
    onOpen: () => document.addEventListener("contextmenu", dismiss, {capture: true}),
    onClose: () => document.removeEventListener("contextmenu", dismiss, true)});
  panel.skillMenu = menu;
}

async function loadAncestries(panel, trigger) {
  const menu = panel.root.querySelector(".sbs-adv-ancestry-menu");
  menu.hidden = !menu.hidden;
  trigger.setAttribute("aria-expanded", String(!menu.hidden));
  if (menu.hidden || menu.childElementCount) return;
  menu.innerHTML = `<p role="status">${E(l("Loading"))}</p>`;
  let failed = false;
  let rows;
  try {
    ({rows} = await loadItemCatalog("ancestry", {world: l("World"), active: () => menu.isConnected,
      onError: (pack, error) => { failed = true; console.warn(MODULE_ID, pack.title, error); }}));
  } catch (error) {
    menu.replaceChildren();
    throw error;
  }
  if (!menu.isConnected) return;
  const excluded = excludedSettingItems();
  const choices = rows.filter(row => game.user.isGM || !excluded.has(row.uuid)).sort((a, b) => a.name.localeCompare(b.name))
    .map(row => ({...row, searchName: normalizeName(row.name)}));
  menu.innerHTML = `<input type="search" aria-label="${E(l("Search"))}" placeholder="${E(l("Search"))}">
    ${button("createAncestry", l("CreateAncestry"), "", "plus")}
    ${failed ? `<p role="status">${E(l("CatalogError"))}</p>` : ""}
    <ul class="unmarked-list"></ul><button type="button" data-more-ancestries hidden>${E(l("More"))}</button>`;
  const query = menu.querySelector("input");
  const list = menu.querySelector("ul");
  const more = menu.querySelector("[data-more-ancestries]");
  const pageSize = 50;
  let matches = choices, shown = 0;
  const renderPage = () => {
    const page = matches.slice(shown, shown + pageSize);
    list.insertAdjacentHTML("beforeend", page.map(row => {
      const data = `data-uuid="${E(row.uuid)}" data-type="ancestry"`;
      return `<li class="${excluded.has(row.uuid) ? "sbs-setting-excluded" : ""}">
        ${button("setAncestry", row.name, data, "", excluded.has(row.uuid))}<small>${E(row.sourceName)}</small>
        ${button("preview", l("Info"), data, "circle-info")}</li>`;
    }).join("") || `<li>${E(l("NoMatches"))}</li>`);
    shown += page.length;
    more.hidden = shown >= matches.length;
  };
  more.addEventListener("click", renderPage);
  query.addEventListener("input", () => {
    const value = normalizeName(query.value);
    matches = value ? choices.filter(row => row.searchName.includes(value)) : choices;
    shown = 0;
    list.replaceChildren();
    renderPage();
  });
  renderPage();
  if (!menu.hidden) query.focus({preventScroll: true});
}

async function setAncestry(actor, source) {
  if (!source) throw new Error(l("Unavailable"));
  const current = actor.ancestry;
  if (current && normalizeName(current.name) === normalizeName(source.name)) return;
  if (current && !await foundry.applications.api.DialogV2.confirm({window: {title: l("Ancestry")},
    content: `<p>${E(l("ReplaceAncestry", {old: current.name, next: source.name}))}</p>`, rejectClose: false})) return;
  const before = captureAdvance(actor);
  try {
    if (current) await current.delete({render: false});
    await createItem(actor, actorItemData(source));
    await actor.update({"system.details.species.name": source.name}, {render: false});
    const {draft} = readAdvancement(actor, {clone: false});
    const undo = advancementUndo(before, captureAdvance(actor));
    await writeAdvancementDraft(actor, {...draft, ancestryEdits: [...(draft.ancestryEdits ?? []), undo]});
  } catch (error) {
    await recoverAdvance(actor, before);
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

async function chooseItem(panel, kind, {grant, edge, slot, awardBackground} = {}) {
  const {actor} = panel;
  const pending = readAdvancement(actor, {clone: false}).draft;
  if (!pending) return;
  const select = (draft, item, uuid) => {
    if (kind === "power" && !grant) {
      const pick = draftPick(panel, draft, edge, slot);
      const cap = panel.plan.picks.find(entry => entry.uuid === edge && (entry.slot ?? "") === (slot ?? ""))?.powerLimit ?? 0;
      if (!pick || (pick.powers?.length ?? 0) >= cap || !powerAllowed(item, panel.plan.rank)) throw new Error(l("PowerLimit"));
      if (!pick.powers?.includes(uuid)) pick.powers = [...(pick.powers ?? []), uuid];
      return;
    }
    if (grant && !fitsGrant(item, grant)) throw new Error(l("Unavailable"));
    if (kind === "power" && grant) {
      const current = panel.plan.grants.find(entry => entry.slot === grant.slot);
      if (!current?.backgrounds.some(entry => entry.key === awardBackground) || !powerAllowed(item, current.rank)) throw new Error(l("Unavailable"));
    }
    if (!draft.initial && !grant && draft.mode !== "edge") throw new Error(l("DraftChanged"));
    const grantSlot = grant?.slot ?? "";
    if (grantSlot || !draft.initial) draft.picks = draft.picks.filter(pick => grantSlot ? pick.slot !== grantSlot : pick.slot);
    if (!draft.picks.some(pick => pick.uuid === uuid && pick.slot === grantSlot)) draft.picks.push({
      uuid, type: kind, slot: grantSlot, major: !!item.system.isMajor, powers: [], ...(awardBackground ? {awardBackground} : {})
    });
  };
  const maxRank = kind === "power" && grant ? grant.rank : ["edge", "power"].includes(kind) ? panel.plan.rank : undefined;
  const browser = await openItemBrowser(actor, kind, {selectionOnly: true, maxRank,
    filterRow: grant ? row => fitsGrant({type: row.facets.type, facets: row.facets}, grant) : undefined,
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

async function editGMNote(panel, id, draftNote) {
  if (!game.user.isGM) return;
  const {actor} = panel;
  const state = readAdvancement(actor, {clone: false});
  const initial = id === initialHistoryId;
  const entry = initial ? state.initial : state.history.find(record => record.id === id);
  const note = draftNote ? state.draft?.gmNote : state.gmNotes?.[id] ?? entry?.gmNote;
  const result = await foundry.applications.api.DialogV2.wait({
    window: {title: l("GMNote")},
    content: `<label class="sbs-adv-note-field">${E(l("GMNote"))}<textarea name="gmNote" rows="4">${E(note)}</textarea></label>`,
    buttons: [{action: "save", label: l("Save"), default: true,
      callback: (_event, target) => target.form.elements.gmNote.value.trim()}],
    rejectClose: false
  });
  if (typeof result !== "string") return;
  if (draftNote) return changeDraft(panel, id, pending => { pending.gmNote = result; });
  return queueAdvancement(actor, async () => {
    const current = readAdvancement(actor);
    const history = advanceHistory(actor);
    if (initial ? !current.initial && !history.length : !history.some(record => record.id === id)) throw new Error(l("DraftChanged"));
    current.gmNotes ??= {};
    current.gmNotes[id] = result;
    await writeAdvancement(actor, current, {render: false});
    await drawPanel(panel);
  });
}

function confirmRemoval(removal, state) {
  const messages = [l("RemoveAdvanceHint")];
  if (removal.later) messages.push(l("RemoveLaterAdvances", {count: removal.later}));
  if (state.draft && !state.draft.initial) messages.push(l("RemoveDiscardsDraft"));
  return foundry.applications.api.DialogV2.confirm({window: {title: l("RemoveAdvance")},
    content: messages.map(message => `<p>${E(message)}</p>`).join(""), defaultYes: false, rejectClose: false});
}

async function handleClick(panel, control) {
  const {actor, plan} = panel, {adv, key, kind, uuid, type, slot, edge, id} = control.dataset;
  const {draft} = readAdvancement(actor, {clone: false});
  if (adv === "preview") {
    const item = await resolveDraftChoice(draft, uuid, type, {preview: true});
    if (item && uuid.startsWith("draft:")) return openNPCFeatureDraft(type, source => changeDraft(panel, draft.id, pending => {
      const entry = pending.customItems?.find(entry => entry.uuid === uuid);
      if (!entry) throw new Error(l("Unavailable"));
      entry.source = source;
    }), item.toObject());
    return item?.sheet?.render({force: true});
  }
  if (adv === "embeddedPreview") {
    const item = (kind === "effect" ? actor.effects : actor.items).get(id);
    if (!item) return ui.notifications.warn(l("HistoryItemUnavailable"));
    return item.sheet?.render({force: true});
  }
  if (adv === "ancestryFeature") {
    const ancestry = actor.ancestry;
    if (!ancestry || !plan) return;
    if (control.dataset.nativeGrant !== undefined) {
      const grant = nativeAncestryGrants(ancestry._source)[Number(control.dataset.nativeGrant)];
      const owned = grant && actor.items.find(item => item.grantedBy?.id === ancestry.id && item._stats?.compendiumSource === grant.uuid);
      return owned ? owned.sheet.render({force: true}) : openAncestryGrant({native: grant}, ancestry);
    }
    const grantId = control.dataset.grant;
    const pick = plan.ancestryGrants.picks.get(grantId);
    if (pick) {
      const saved = draft?.ancestryGrants?.picks?.[grantId];
      if (saved?.startsWith("draft:")) return handleClick(panel, {dataset: {adv: "preview", uuid: saved, type: pick.type}});
      return pick.sheet.render({force: true});
    }
    const grant = plan.ancestryGrants.active.find(row => row.id === grantId) ?? plan.ancestryGrants.choices
      .flatMap(choice => choice.options.flatMap(option => option.grants)).find(row => row.id === grantId);
    const feature = grant?.type === "item" ? grant : grant?.skill && {...grant.skill, documentName: "Item"};
    return openAncestryGrant(feature, ancestry);
  }
  if (!actor.isOwner || control.disabled) return;
  if (adv === "gmNote" || adv === "draftNote") return editGMNote(panel, id, adv === "draftNote");
  if (adv === "removeAdvance") return queueAdvancement(actor, async () => {
    await removeAdvance(actor, id, confirmRemoval);
    await drawPanel(panel);
  });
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
    if (grant) return chooseItem(panel, grant.type, {grant, awardBackground:
      control.closest(".sbs-adv-grant").querySelector("[data-award-background]")?.value ?? grant.backgrounds?.[0]?.key});
  }
  if (adv === "choosePower") return chooseItem(panel, "power", {edge, slot});
  if (adv === "chooseBoostSkill" && draft) return new SkillPicker({onSelect: async (_name, choice) => {
    const item = await librarySkill(choice.key);
    if (!item) throw new Error(l("Unavailable"));
    await changeDraft(panel, draft.id, pending => {
      if (!panel.plan.grants.some(grant => grant.slot === slot && grant.type === "skillBoost" && !grant.skill)) throw new Error(l("DraftChanged"));
      (pending.boosts ??= {})[slot] = {key: skillKey(item), uuid: item.uuid};
    });
  }}).render({force: true});
  if (adv === "ancestryPick") {
    const grantId = control.dataset.grant;
    const grant = plan.ancestryGrants.active.find(grant => grant.id === grantId);
    if (!draft?.initial || !grant) return;
    const save = (pending, uuid) => {
      if (!panel.plan.ancestryGrants.picks.has(grantId) || pending.ancestryGrants?.ancestry !== actor.ancestry?.id) throw new Error(l("DraftChanged"));
      pending.ancestryGrants.picks ??= {};
      pending.ancestryGrants.picks[grantId] = uuid;
      pending.picks = pending.picks.filter(pick => pick.slot !== `ancestry-grant-${grantId}`);
    };
    if (grant.type === "chooseEdge") {
      const browser = await openItemBrowser(actor, "edge", {selectionOnly: true, maxRank: panel.plan.rank,
        onSelect: async item => {
          await changeDraft(panel, draft.id, pending => save(pending, item.uuid));
          await browser.close();
        }});
      return;
    }
    const picker = new SkillPicker({onCreate: () => createDraftChoice(panel, draft.id, "skill",
      (pending, _item, uuid) => save(pending, uuid), () => picker.close()),
      onSelect: async (_name, {key}) => {
        const item = await librarySkill(key);
        if (!item) throw new Error(l("Unavailable"));
        await changeDraft(panel, draft.id, pending => save(pending, item.uuid));
        await picker.close();
      }});
    return picker.render({force: true});
  }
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
        const item = await librarySkill(choice.key);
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
      current.initial = {existing: true, undo: (current.draft.ancestryEdits ?? []).toReversed()};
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
  return changeDraft(panel, draft.id, async pending => {
    if (adv === "ancestryOption") {
      const ancestry = actor.ancestry?.id;
      if (!pending.initial || !ancestry) return false;
      if (pending.ancestryGrants?.ancestry !== ancestry) pending.ancestryGrants = {ancestry, selected: {}};
      pending.ancestryGrants.selected[control.dataset.choice] = control.dataset.option;
    }
    if (adv === "removePick") pending.picks = pending.picks.filter(pick => pick.uuid !== uuid || (pick.slot ?? "") !== (slot ?? ""));
    if (adv === "removePower") {
      const pick = draftPick(panel, pending, edge, slot);
      if (pick) pick.powers = pick.powers.filter(power => power !== uuid);
    }
    if (["raise", "lower"].includes(adv)) {
      const row = (kind === "attribute" ? panel.plan.attributes : panel.plan.traits).find(row => row.key === key);
      if (!row) return false;
      const delta = adv === "raise" ? 1 : -1;
      const next = fromStep(traitStep(row.value) + delta);
      const floor = pending.initial ? row.base : row.before;
      const claim = adv === "raise" && !panel.plan.ancestrySkillChoice && next > row.max && next <= row.anyOneMax;
      if (next < floor || (!withinAdvancementDieLimit(row, next) && !claim)
        || (!pending.initial && traitStep(next) > traitStep(row.before) + 1)) return false;
      if (adv === "raise" && next > row.max) {
        const die = formatTraitDie(projectTraitDie(next, row.baseDie, row.liveDie));
        const warning = l(claim ? "ConfirmAnyOneSkill" : "ConfirmDieIncrease", {name: row.name, die});
        if (!await foundry.applications.api.DialogV2.confirm({
          window: {title: l("Raise", {name: row.name})}, content: `<p>${E(warning)}</p>`, rejectClose: false
        })) return false;
        if (claim) pending.ancestrySkillChoice = {ancestry: actor.ancestry.id, key, name: row.name};
      }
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
        if (pending.ancestrySkillChoice?.key === key && next <= row.normalMax) pending.ancestrySkillChoice = null;
        pending.skills = pending.skills.filter(trait => trait.key !== key);
        if (next !== row.before || pending.initial) pending.skills.push({key, uuid: row.uuid, value: next, before: row.before});
      }
    }
  });
}

async function handleChange(panel, input) {
  const {actor} = panel;
  const draft = readAdvancement(actor, {clone: false}).draft;
  if (!draft || !actor.isOwner) return;
  return changeDraft(panel, draft.id, pending => {
    const field = input.dataset.advField;
    if (field === "awardBoost") {
      const {slot} = input.dataset;
      const grant = panel.plan.grants.find(grant => grant.slot === slot);
      if (!grant || !isTraitAward(grant.type) || grant.skill || grant.target) return false;
      const rows = grant.type === "attributeBoost" ? panel.plan.attributes : panel.plan.traits;
      const row = rows.find(row => row.key === input.value);
      if (!row && input.value) return false;
      (pending.boosts ??= {})[slot] = row ? {key: row.key, uuid: row.uuid} : null;
    }
    if (field === "mode") {
      pending.mode = input.value; pending.attributes = null; pending.attributeBaselines = {}; pending.skills = [];
      pending.ancestrySkillChoice = null;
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
  installAncestryGrantCompatibility();
  Hooks.on("renderApplicationV2", (app, html) => {
    const root = html?.querySelector ? html : app.element;
    const actor = app.actor;
    if (app.document?.documentName === "Item" && app.document.type === "ancestry") {
      renderAncestryProperties(app.document, root?.querySelector('section[data-tab="properties"]'), app.isEditable);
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
    const history = host.ownerDocument.createElement("div");
    const formRoot = host.ownerDocument.createElement("div");
    history.className = formRoot.className = "sbs-adv-section-group";
    panelRoot.append(history, formRoot);
    const panel = {app, actor, root: panelRoot, host, history, formRoot, version: 0};
    panels.set(app, panel);
    if (old) {
      old.version++;
      if (ui.context === old.skillMenu) void old.skillMenu.close({animate: false});
    }
    installAdvancerSkillMenu(panel);
    panelRoot.addEventListener("click", event => {
      const control = event.target.closest("button[data-adv]");
      if (!control) return;
      event.preventDefault(); void handleClick(panel, control).catch(report);
    });
    panelRoot.addEventListener("change", event => {
      if (!event.target.dataset.advField) return;
      event.stopPropagation();
      void handleChange(panel, event.target).catch(report);
    });
    void drawPanel(panel).catch(report);
  });
}
