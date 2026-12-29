import {a, t} from "./i18n.mjs";
import {MODULE_ID} from "./skills.mjs";
import {boundedRead} from "./bestiary-catalog.mjs";
import {wrapMethod} from "./integrations.mjs";
import {DEFAULT_RULES, ITEM_TYPES, MATERIAL_GROUPS, QUALITY, objectDamage, objectLimits, objectStats} from "./object-integrity.mjs";

const PACK = "world.better-setting-materials";
const KEY = "breakingThings";
const field = name => `${KEY}-${name}`;
const l = (key, data) => t(`${MODULE_ID}.BreakingThings.${key}`, data);
const escaped = (key, data) => a(`${MODULE_ID}.BreakingThings.${key}`, data);
const slug = value => String(value ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 70).replace(/-+$/g, "");
const read = key => game.settings.get(MODULE_ID, field(key));
const path = `flags.${MODULE_ID}.${KEY}`;
const materialPath = `flags.${MODULE_ID}.material`;
const isGear = item => item?.documentName === "Item" && ITEM_TYPES.has(item.type);
const supportsItem = item => enabled && isGear(item);
const dataOf = item => item?.flags?.[MODULE_ID]?.[KEY];
const applicationId = entry => typeof entry === "string" ? entry : entry?.id;
const objectDamageApplication = (item, id) => id && dataOf(item)?.applied?.find(entry => applicationId(entry) === id);
const report = error => ui.notifications.error(error.message, {console: true});
let enabled = false;
let rules = DEFAULT_RULES;
let qualities = QUALITY;
let materialIndex = new Map();
let seed;
let indexRequest;
const prepared = new WeakMap();
const pendingDamage = new WeakMap();
const openPickers = new WeakMap();
const effects = () => game.modules.get("swade-better-effects")?.api;

function refreshActors() {
  if (!game.ready) return;
  const tokens = game.scenes.viewed?.tokens ?? [];
  for (const actor of new Set([...game.actors, ...Array.from(tokens, token => token.actor)])) {
    if (!actor?.items?.some(item => dataOf(item)?.material)) continue;
    actor.reset();
    actor.render(false);
  }
  for (const app of foundry.applications.instances.values()) {
    if (app.rendered && isGear(app.document)) void app.render(false).catch(report);
  }
}

function refreshSettings() {
  enabled = read("enabled");
  rules = Object.fromEntries(Object.entries(DEFAULT_RULES).map(([key, fallback]) => {
    const value = read(key);
    const minimum = ["minimumIntegrity", "damagePerRaise"].includes(key) ? 1 : 0;
    return [key, typeof fallback === "boolean" ? value : !Number.isFinite(value) ? fallback
      : key.endsWith("Fraction") ? Math.min(1, Math.max(0.01, value)) : Math.max(minimum, Math.floor(value))];
  }));
  qualities = Object.fromEntries(Object.entries(QUALITY).map(([key, fallback]) => {
    const value = read(key);
    return [key, Number.isFinite(value) ? Math.trunc(value) : fallback];
  }));
  refreshActors();
  if (enabled && game.ready) void loadMaterials().catch(report);
}

export function registerBreakingThings() {
  const add = (key, value, type) => game.settings.register(MODULE_ID, field(key), {
    name: `${MODULE_ID}.BreakingThings.${key}`, scope: "world", config: true, type, default: value,
    onChange: refreshSettings
  });
  add("enabled", false, Boolean);
  for (const [key, value] of Object.entries(DEFAULT_RULES)) add(key, value, typeof value === "boolean" ? Boolean : Number);
  for (const [key, value] of Object.entries(QUALITY)) add(key, value, Number);
  game.settings.register(MODULE_ID, "materialCompendiumSeeded", {scope: "world", type: Boolean, config: false, default: false});
  class MaterialsMenu extends foundry.applications.api.ApplicationV2 {
    render() { return pickMaterial().catch(report); }
  }
  game.settings.registerMenu(MODULE_ID, "materials", {name: l("Compendium"), label: l("OpenMaterials"),
    icon: "fa-solid fa-cubes", restricted: false, type: MaterialsMenu});
  Hooks.on("renderSettingsConfig", (_app, html) => {
    const root = html?.querySelector ? html : html?.[0];
    if (!root || root.querySelector(".sbs-breaking-settings")) return;
    const names = ["enabled", ...Object.keys(DEFAULT_RULES), ...Object.keys(QUALITY)];
    const rows = names.map(key => root.querySelector(`[name="${MODULE_ID}.${field(key)}"]`)?.closest(".form-group"));
    const toggle = rows[0]?.querySelector("input");
    if (!toggle) return;
    const details = root.ownerDocument.createElement("details");
    details.className = "sbs-breaking-settings";
    const summary = root.ownerDocument.createElement("summary");
    summary.textContent = l("Title");
    for (const [index, row] of rows.entries()) {
      const input = row?.querySelector('input[type="number"]');
      if (!input) continue;
      const key = names[index];
      if (key.endsWith("Fraction")) Object.assign(input, {min: "0.01", max: "1", step: "any"});
      else if (!Object.hasOwn(QUALITY, key)) input.min = ["minimumIntegrity", "damagePerRaise"].includes(key) ? "1" : "0";
    }
    rows[0].before(details);
    details.append(summary, ...rows.filter(Boolean));
    const menu = root.querySelector(`[data-key="${MODULE_ID}.materials"]`)?.closest(".form-group");
    const compendium = root.querySelector(`[data-key="${MODULE_ID}.skillCompendium"]`)?.closest(".form-group");
    const visibility = () => {
      for (const row of rows.slice(1)) if (row) row.hidden = !toggle.checked;
      if (menu && toggle.checked && compendium) compendium.after(menu);
      else if (menu) details.append(menu);
    };
    toggle.addEventListener("change", visibility);
    visibility();
  });
}

async function seedMaterials() {
  let pack = game.packs.get(PACK);
  if (!game.users.activeGM?.isSelf || game.settings.get(MODULE_ID, "materialCompendiumSeeded")) return pack;
  if (!pack) {
    pack = await foundry.documents.collections.CompendiumCollection.createCompendium({
      name: PACK.split(".")[1], label: l("Compendium"), type: "JournalEntry", package: "world",
      ownership: {PLAYER: "OBSERVER", TRUSTED: "OBSERVER", ASSISTANT: "OWNER"}
    });
    await pack.configure({locked: false});
  }
  if (pack.documentName !== "JournalEntry" || pack.locked) throw new Error(l("UnlockMaterials"));
  const existing = new Set((await boundedRead(() => pack.getIndex())).map(entry => slug(entry.name)));
  const sources = MATERIAL_GROUPS.flatMap(([hardness, integrity, names]) =>
    names.filter(name => !existing.has(slug(name))).map(name => materialSource(name, hardness, integrity)));
  if (sources.length) await CONFIG.JournalEntry.documentClass.createDocuments(sources, {pack: PACK});
  await game.settings.set(MODULE_ID, "materialCompendiumSeeded", true);
  return pack;
}

function materialSource(name, hardness, integrity) {
  return {name, flags: {[MODULE_ID]: {material: {hardness, integrity}}}};
}

function materialData(doc) {
  const material = doc?.flags?.[MODULE_ID]?.material;
  if (!slug(doc?.name) || !Number.isSafeInteger(material?.hardness) || material.hardness < 0 ||
      !Number.isSafeInteger(material.integrity) || material.integrity < 1) return null;
  return {id: doc.id ?? doc._id, name: doc.name, hardness: material.hardness, integrity: material.integrity};
}

async function loadMaterials() {
  seed ??= seedMaterials().finally(() => { seed = undefined; });
  await seed;
  return refreshMaterialIndex();
}

function refreshMaterialIndex(pack = game.packs.get(PACK)) {
  if (!pack?.visible || pack.documentName !== "JournalEntry") return Promise.resolve([]);
  indexRequest ??= boundedRead(() => pack.getIndex({fields: [materialPath]}))
    .then(index => {
      const next = new Map(index.map(materialData).filter(Boolean).map(material => [material.id, material]));
      const changed = next.size !== materialIndex.size || [...next].some(([id, entry]) => {
        const old = materialIndex.get(id);
        return !old || entry.name !== old.name || entry.hardness !== old.hardness || entry.integrity !== old.integrity;
      });
      materialIndex = next;
      if (changed && enabled) refreshActors();
      return [...next.values()].sort((left, right) => left.name.localeCompare(right.name));
    }).finally(() => { indexRequest = undefined; });
  return indexRequest;
}

function objectMaterial(item) {
  if (!supportsItem(item)) return null;
  const saved = dataOf(item)?.material;
  if (!saved) return null;
  const material = materialIndex.get(saved.id) ?? saved;
  if (!Number.isSafeInteger(material.integrity) || !Number.isSafeInteger(material.hardness)) return null;
  return material;
}

export function getObjectStats(item) {
  const material = objectMaterial(item);
  if (!material) return null;
  const data = dataOf(item);
  const quality = data.quality ?? "standard";
  const limits = objectLimits(material, quality, rules, qualities);
  const adjusted = effects()?.resolveObjectStats?.(item, limits) ?? limits;
  return {...objectStats(material, quality, data.loss, rules, qualities, adjusted), material, quality};
}

export async function setCurrentIntegrity(item, current) {
  return queueObjectDamage(item, async () => {
    const stats = getObjectStats(item);
    if (!item.isOwner || !stats || !Number.isSafeInteger(current) || current < 0 || current > stats.max || current === stats.current) return;
    const update = {[`${path}.loss`]: stats.max - current};
    // A manual repair doesn't say which hits it repaired. Retain their IDs to prevent reapplying them.
    if (current > stats.current && dataOf(item).applied?.length) update[`${path}.applied`] = dataOf(item).applied.map(applicationId);
    await item.update(update);
  });
}

// Better Called Shots supplies a damage total after its normal damage rules.
export function assessObjectDamage(item, total, {hardness, blocked = false} = {}) {
  const stats = getObjectStats(item);
  if (!stats) return null;
  return damageOutcome(stats, total, hardness, blocked);
}

function damageOutcome(stats, total, hardness, blocked) {
  const outcome = blocked ? {success: false, raises: 0, loss: 0} : objectDamage(total, hardness, rules);
  return {...stats, ...outcome, loss: Math.min(stats.current, outcome.loss)};
}

export function previewObjectDamage(item, total, {token, flags, context, heavy, heavyWeapon} = {}) {
  const stats = getObjectStats(item);
  if (!stats || !Number.isFinite(total)) return null;
  const api = effects();
  token = token?.document ?? token;
  const rollFlags = api?.normalizeFlags(flags ?? []) ?? String(flags ?? "").toLowerCase().split(",").map(flag => flag.trim()).filter(Boolean);
  const roll = flags === undefined && context?.roll ? context.roll
    : api ? api.normalizeFlags([...rollFlags, ...api.inferredDamageFlags(rollFlags)]) : rollFlags;
  const damageContext = {...context, roll, rollType: "damage", ...(token && {targetUuids: [token.uuid]})};
  damageContext.targetItemId = item.id;
  const values = api?.damageRulesForTarget
    ? api.resolveDamage({damage: total, toughness: stats.hardness, skipUnrolled: true,
        ...api.damageRulesForTarget(damageContext, item.actor, token, {item})})
    : {damage: total, applied: []};
  const requiresHeavy = heavy ?? (item.system?.isHeavyArmor ?? item.flags?.["swade-better-called-shots"]?.shot?.heavy === true);
  const heavyBlocked = requiresHeavy && !(heavyWeapon ?? roll.includes("heavy-weapon"));
  const outcome = damageOutcome(stats, values.damage, stats.hardness, heavyBlocked || values.immune);
  const after = objectStats(stats.material, stats.quality, stats.loss + outcome.loss, rules, qualities, stats);
  return {...outcome, total: values.damage, flags: roll,
    heavyBlocked, immune: values.immunity, after};
}

function queueObjectDamage(item, run) {
  if (!item?.isOwner) return Promise.resolve(null);
  const job = (pendingDamage.get(item) ?? Promise.resolve()).catch(() => {}).then(run);
  pendingDamage.set(item, job);
  return job.finally(() => { if (pendingDamage.get(item) === job) pendingDamage.delete(item); });
}

export function applyObjectDamage(item, total, {id, hardness, blocked, resolution} = {}) {
  return queueObjectDamage(item, async () => {
    if (!item.isOwner || objectDamageApplication(item, id)) return null;
    const data = dataOf(item);
    const outcome = resolution ? previewObjectDamage(item, total, resolution) : assessObjectDamage(item, total, {hardness, blocked});
    if (!outcome?.loss) return null;
    const update = {[`${path}.loss`]: Math.max(0, Number(data.loss) || 0) + outcome.loss};
    if (id) update[`${path}.applied`] = [...(data.applied ?? []), {id, loss: outcome.loss}];
    await item.update(update);
    return outcome;
  });
}

export function revertObjectDamage(item, id) {
  return queueObjectDamage(item, async () => {
    const entry = objectDamageApplication(item, id);
    if (!item.isOwner || !getObjectStats(item) || !Number.isSafeInteger(entry?.loss) || entry.loss < 1) return null;
    const data = dataOf(item);
    const loss = Number(data.loss);
    if (!Number.isSafeInteger(loss) || loss < entry.loss) return null;
    await item.update({[`${path}.loss`]: loss - entry.loss,
      [`${path}.applied`]: data.applied.filter(record => applicationId(record) !== id)});
    return entry.loss;
  });
}

async function editMaterial(material) {
  const pack = game.packs.get(PACK);
  if (!game.user.isGM || !pack || pack.locked) return;
  const esc = foundry.utils.escapeHTML;
  const result = await foundry.applications.api.DialogV2.prompt({
    classes: ["sbs-setting-dialog"], window: {title: l(material ? "EditMaterial" : "NewMaterial")},
    content: `<div class="standard-form"><label>${escaped("MaterialName")}<input name="name" required maxlength="70" value="${esc(material?.name ?? "")}"></label>
      <label>${escaped("Hardness")}<input name="hardness" type="number" min="0" step="1" required value="${material?.hardness ?? 4}"></label>
      <label>${escaped("Integrity")}<input name="integrity" type="number" min="1" step="1" required value="${material?.integrity ?? 2}"></label></div>`,
    rejectClose: false, ok: {label: l("Save"), callback: (_event, button) => {
      const form = button.form;
      if (!form.reportValidity()) return;
      const name = form.elements.name.value.trim();
      if (!slug(name) || [...materialIndex.values()].some(entry => entry.id !== material?.id && slug(entry.name) === slug(name))) {
        ui.notifications.warn(l("UniqueMaterial"));
        return;
      }
      return materialSource(name, form.elements.hardness.valueAsNumber, form.elements.integrity.valueAsNumber);
    }}
  });
  if (!result) return;
  if (material) await (await pack.getDocument(material.id))?.update(result);
  else await CONFIG.JournalEntry.documentClass.create(result, {pack: PACK});
}

async function pickMaterial(item, sheet) {
  if (item && openPickers.has(item)) return openPickers.get(item).bringToFront();
  let materials = await loadMaterials();
  if (item && openPickers.has(item)) return openPickers.get(item).bringToFront();
  const pack = game.packs.get(PACK);
  const canEdit = game.user.isGM && pack && !pack.locked;
  const dialog = new foundry.applications.api.DialogV2({
    classes: ["sbs-setting-dialog", "sbs-material-picker"], window: {title: l(item ? "PickMaterial" : "Compendium"), icon: "fa-solid fa-cubes"},
    position: {width: 475}, content: `<input type="search" placeholder="${escaped("Search")}" aria-label="${escaped("Search")}">
      ${item ? '<div class="sbs-material-clear"></div>' : ""}
      <div class="sbs-material-options"><table aria-label="${escaped("Compendium")}">
        <thead><tr></tr></thead><tbody></tbody></table></div>
      <small class="sbs-material-sort-hint">${escaped("SortHint")}</small>
      ${canEdit ? `<button type="button" data-new>${escaped("NewMaterial")}</button>` : ""}`,
    buttons: [{action: "close", label: game.i18n.localize("Close")}]
  });
  if (item) openPickers.set(item, dialog);
  const close = () => dialog.close();
  dialog.addEventListener("close", () => {
    if (item) openPickers.delete(item);
    sheet?.removeEventListener("close", close);
  }, {once: true});
  try { await dialog.render({force: true}); }
  catch (error) { if (item) openPickers.delete(item); throw error; }
  sheet?.addEventListener("close", close, {once: true});
  const search = dialog.element.querySelector('[type="search"]');
  const list = dialog.element.querySelector(".sbs-material-options");
  const header = list.querySelector("thead tr");
  const body = list.querySelector("tbody");
  const doc = list.ownerDocument;
  let order = [{key: "hardness", direction: 1}];
  let selecting = false;
  const headings = new Map();
  for (const [key, label] of [["name", "Material"], ["hardness", "Hardness"], ["integrity", "Integrity"]]) {
    const heading = doc.createElement("th");
    heading.scope = "col";
    header.append(heading);
    const button = doc.createElement("button");
    button.type = "button";
    const indicator = doc.createElement("small");
    indicator.className = "sbs-material-sort-order";
    indicator.ariaHidden = "true";
    button.append(doc.createTextNode(l(label)), indicator);
    heading.append(button);
    headings.set(key, {heading, button, indicator, label});
    button.addEventListener("click", event => {
      const existing = order.find(entry => entry.key === key);
      if (!event.shiftKey) order = [{key, direction: existing && order[0] === existing ? -existing.direction : 1}];
      else if (existing) existing.direction *= -1;
      else order.push({key, direction: 1});
      renderHeader();
      renderChoices();
    });
  }
  if (canEdit) {
    const heading = doc.createElement("th");
    heading.scope = "col";
    heading.ariaLabel = l("EditMaterial");
    header.append(heading);
  }
  function renderHeader() {
    for (const [key, {heading, button, indicator, label}] of headings) {
      const index = order.findIndex(entry => entry.key === key);
      const direction = order[index]?.direction === -1 ? "descending" : "ascending";
      indicator.textContent = index < 0 ? "" : `${direction === "ascending" ? "↑" : "↓"}${order.length > 1 ? index + 1 : ""}`;
      if (index === 0) heading.setAttribute("aria-sort", direction);
      else heading.removeAttribute("aria-sort");
      button.ariaLabel = index < 0 ? l(label) : l("SortOrder", {
        label: l(label), direction: l(direction), priority: index + 1
      });
    }
  }
  function materialLabel(entry) {
    const title = doc.createElement(item ? "label" : "span");
    if (item) {
      const radio = doc.createElement("input");
      radio.type = "radio";
      radio.name = "material";
      radio.checked = entry?.id === dataOf(item)?.material?.id;
      radio.disabled = !item.isOwner || selecting;
      radio.addEventListener("click", async () => {
        if (!item.isOwner || !enabled || selecting) return;
        selecting = true;
        try {
          dialog.element.querySelectorAll('input[name="material"]').forEach(input => { input.disabled = true; });
          await item.update(entry ? {[`${path}.material`]: entry} : {[`${path}.-=material`]: null});
          await close();
        } catch (error) {
          report(error);
          selecting = false;
          renderChoices();
        }
      });
      title.append(radio);
    }
    title.append(doc.createTextNode(entry?.name ?? l("NoMaterial")));
    return title;
  }
  function renderChoices() {
    body.replaceChildren();
    const query = search.value.trim().toLowerCase();
    const visible = materials.filter(entry => entry.name.toLowerCase().includes(query)).sort((left, right) => {
      for (const {key, direction} of order) {
        const difference = key === "name" ? left.name.localeCompare(right.name) : left[key] - right[key];
        if (difference) return direction * difference;
      }
      return left.name.localeCompare(right.name);
    });
    dialog.element.querySelector(".sbs-material-clear")?.replaceChildren(materialLabel(null));
    for (const entry of visible) {
      const row = body.insertRow();
      row.insertCell().append(materialLabel(entry));
      row.insertCell().textContent = entry.hardness;
      row.insertCell().textContent = entry.integrity;
      if (canEdit) {
        const edit = doc.createElement("button");
        edit.type = "button";
        edit.className = "icon fa-solid fa-pen";
        edit.ariaLabel = edit.title = l("EditMaterial");
        edit.addEventListener("click", () => void editAndRefresh(entry));
        row.insertCell().append(edit);
      }
    }
    if (!visible.length) {
      const empty = body.insertRow().insertCell();
      empty.colSpan = header.cells.length;
      empty.textContent = l("NoMaterialsFound");
    }
  }
  async function editAndRefresh(entry) {
    try { await editMaterial(entry); materials = await refreshMaterialIndex(); renderChoices(); }
    catch (error) { report(error); }
  }
  search.addEventListener("input", renderChoices);
  dialog.element.querySelector("[data-new]")?.addEventListener("click", () => void editAndRefresh());
  renderHeader();
  renderChoices();
  search.focus();
  return dialog;
}

function control(doc, label, input) {
  const row = doc.createElement("div");
  row.className = "form-group";
  const title = doc.createElement("strong");
  title.textContent = label;
  const fields = doc.createElement("span");
  fields.className = "form-fields";
  if (input.matches("input, select, textarea")) input.ariaLabel = label;
  fields.append(input);
  row.append(title, fields);
  return row;
}

function renderProperties(app, root) {
  const item = app.document;
  if (!enabled || !isGear(item)) return;
  const properties = root?.querySelector?.('[data-tab="properties"].tab');
  if (!properties || properties.querySelector(".sbs-object-stats")) return;
  const doc = properties.ownerDocument;
  const stats = getObjectStats(item);
  const editable = app.isEditable && item.isOwner;
  const button = doc.createElement("button");
  button.type = "button";
  button.className = "icon fa-solid fa-cubes sbs-material-button";
  button.ariaLabel = button.title = l("PickMaterial");
  button.addEventListener("click", () => void pickMaterial(item, app).catch(report));
  const group = doc.createElement("fieldset");
  group.className = "sbs-object-stats";
  const legend = doc.createElement("legend");
  legend.textContent = l("Title");
  group.append(legend);

  const material = doc.createElement(editable ? "button" : "span");
  material.textContent = stats?.material.name ?? l("NoMaterial");
  if (editable) {
    material.type = "button";
    material.className = "sbs-material-link";
    material.addEventListener("click", () => void pickMaterial(item, app).catch(report));
  }
  const materialRow = control(doc, l("Material"), material);
  group.append(materialRow);
  // Sound Flags is mounted by Grid Inventory in a render microtask.
  queueMicrotask(() => {
    if (!group.isConnected) return;
    const neighbour = properties.querySelector(".sgi-sound-flag-picker") ?? properties.querySelector(".sbe-tags-field .fa-droplet");
    if (neighbour) neighbour.after(button);
  });

  const quality = doc.createElement("select");
  quality.disabled = !editable;
  for (const key of Object.keys(QUALITY)) quality.add(new Option(l(key), key));
  quality.value = dataOf(item)?.quality ?? "standard";
  quality.addEventListener("change", event => {
    event.stopPropagation();
    void item.update({[`${path}.quality`]: quality.value}).catch(report);
  });
  group.append(control(doc, l("Quality"), quality));
  if (stats) {
    const status = doc.createElement("span");
    status.textContent = l(stats.condition);
    status.dataset.objectCondition = stats.condition;
    const hardness = doc.createElement("span");
    hardness.textContent = stats.hardness;
    const current = doc.createElement("input");
    Object.assign(current, {type: "number", min: "0", max: String(stats.max), step: "1", value: String(stats.current), disabled: !editable});
    current.addEventListener("change", event => {
      event.stopPropagation();
      if (current.reportValidity()) void setCurrentIntegrity(item, current.valueAsNumber).catch(report);
    });
    const integrity = control(doc, l("Integrity"), current);
    integrity.lastElementChild.append(doc.createTextNode(" / " + stats.max));
    group.append(control(doc, l("Hardness"), hardness), integrity, control(doc, l("Condition"), status));
    if (editable) {
      const damage = doc.createElement("button");
      damage.type = "button";
      damage.textContent = l("ObjectDamage");
      damage.disabled = stats.condition === "broken";
      damage.addEventListener("click", () => void openDamageDialog({item}).catch(report));
      group.append(damage);
    }
  }
  properties.append(group);
}

export async function openDamageDialog({item, token, total, resolution = {}, id, onApplied, canApply = true} = {}) {
  if (!enabled) return ui.notifications.warn(l("RuleDisabled"));
  const selected = canvas?.tokens?.controlled ?? [];
  if (!item && selected.length !== 1) return ui.notifications.warn(l("SelectToken"));
  token ??= item ? item.actor?.token : selected[0].document;
  const actor = item?.actor ?? token?.actor;
  const eligible = candidate => !!getObjectStats(candidate) && (candidate.isOwner || !!id);
  const choices = (item ? [item] : Array.from(actor?.items ?? [])).filter(eligible);
  if (!choices.length) return ui.notifications.warn(l("NoDamageItems"));
  choices.sort((left, right) => left.name.localeCompare(right.name));
  const esc = foundry.utils.escapeHTML;
  const flagsId = `object-damage-flags-${foundry.utils.randomID()}`;
  const dialog = new foundry.applications.api.DialogV2({
    classes: ["sbs-setting-dialog", "sbs-object-damage"], position: {width: 450},
    window: {title: l("ObjectDamage")},
    content: `<div class="standard-form">
      <label>${escaped("TargetItem")}<select name="item"${item ? " disabled" : ""}>
        ${choices.map((choice, index) => `<option value="${index}">${esc(choice.name)}</option>`).join("")}
      </select></label>
      <label class="sbs-object-damage-amount">${escaped("Damage")}<input name="damage" type="number" min="0" step="1"
        value="${Number.isFinite(total) ? Math.max(0, Math.floor(total)) : ""}" required autofocus></label>
      <div class="form-group"><label for="${flagsId}">${escaped("DamageFlags")}</label>
        <div class="form-fields"><input id="${flagsId}" name="flags" type="text" value="${esc((resolution.context?.roll ?? []).join(", "))}" placeholder="${escaped("DamageFlagsHint")}">
        ${effects()?.pickDamageType ? `<button type="button" class="icon fa-solid fa-droplet" data-pick-type
          aria-label="${a("SBE.DamageTypes.Pick")}" data-tooltip="${a("SBE.DamageTypes.Pick")}"></button>` : ""}</div></div>
      <div class="sbs-object-damage-preview" aria-live="polite"></div>
    </div>`,
    buttons: [{action: "apply", label: l("Apply"), icon: "fa-solid fa-check", default: true,
      callback: async () => {
        const request = readDamage();
        if (!request || !canApply || !request.item?.isOwner) return;
        try {
          const result = await applyObjectDamage(request.item, request.total, {id, resolution: request.resolution});
          ui.notifications.info(result ? l("LostIntegrity", {name: request.item.name, loss: result.loss}) : l("HardnessHeld"));
          if (result) await onApplied?.(result);
        } catch (error) { report(error); }
      }}, {action: "cancel", label: game.i18n.localize("Cancel")}]
  });
  await dialog.render({force: true});
  const root = dialog.element;
  const picker = root.querySelector('[name="item"]');
  const amount = root.querySelector('[name="damage"]');
  const flags = root.querySelector('[name="flags"]');
  const preview = root.querySelector(".sbs-object-damage-preview");
  const apply = root.querySelector('[data-action="apply"]');
  const doc = root.ownerDocument;
  const currentItem = () => {
    const original = choices[Number(picker.value)];
    return actor ? (token?.actor ?? actor).items.get(original?.id) : original;
  };
  function readDamage() {
    if (!amount.validity.valid || !Number.isSafeInteger(amount.valueAsNumber)) return null;
    return {item: currentItem(), total: amount.valueAsNumber, resolution: {...resolution, token, flags: flags.value}};
  }
  function line(key, value, condition, next) {
    const row = doc.createElement("div");
    const title = doc.createElement("strong");
    const text = doc.createElement("span");
    title.textContent = l(key);
    text.textContent = value;
    if (condition) text.dataset.objectCondition = condition;
    const values = doc.createElement("span");
    values.append(text);
    if (next) {
      const after = doc.createElement("span");
      after.textContent = next.value;
      if (next.condition) after.dataset.objectCondition = next.condition;
      values.append(" → ", after);
    }
    row.append(title, values);
    preview.append(row);
  }
  function renderPreview() {
    const target = currentItem();
    const stats = getObjectStats(target);
    const request = readDamage();
    const estimate = request && previewObjectDamage(target, request.total, request.resolution);
    apply.disabled = !estimate?.loss || !target?.isOwner || !canApply || !!objectDamageApplication(target, id);
    preview.replaceChildren();
    if (!stats) return;
    const after = estimate?.after;
    line("Integrity", `${stats.current} / ${stats.max}`, null, after && {value: `${after.current} / ${after.max}`});
    line("Condition", l(stats.condition), stats.condition, after && {value: l(after.condition), condition: after.condition});
  }
  const refresh = () => { try { renderPreview(); } catch (error) { apply.disabled = true; report(error); } };
  root.addEventListener("input", refresh);
  root.addEventListener("change", refresh);
  root.querySelector("[data-pick-type]")?.addEventListener("click", () => void effects().pickDamageType(flags, {sheet: dialog}).catch(report));
  const hooks = ["updateItem", "deleteItem", "createActiveEffect", "updateActiveEffect", "deleteActiveEffect"].map(event =>
    [event, Hooks.on(event, document => {
      const target = choices[Number(picker.value)];
      if (document.uuid === target?.uuid || document.parent?.uuid === target?.uuid) refresh();
    })]);
  dialog.addEventListener("close", () => { for (const [event, id] of hooks) Hooks.off(event, id); }, {once: true});
  refresh();
  return dialog;
}

function prepareArmorAndShields(actor) {
  if (!enabled) return;
  const apply = (item, key, offset, broken) => {
    const system = item.system;
    const previous = prepared.get(system) ?? {};
    const original = previous[key] && previous[key].value === system[key] ? previous[key].original : system[key];
    if (!Number.isFinite(original) && typeof original !== "boolean") return;
    const value = typeof original === "boolean" ? original && !broken
      : broken ? 0 : original > 0 ? Math.max(0, original - offset) : original;
    system[key] = value;
    previous[key] = {original, value};
    prepared.set(system, previous);
  };
  for (const type of ["armor", "shield", "weapon"]) for (const item of actor.itemTypes[type] ?? []) {
    const stats = getObjectStats(item);
    if (!stats) continue;
    const broken = stats.condition === "broken";
    if (type === "armor") apply(item, "armor", stats.penalty, broken);
    if (type === "armor" && broken) apply(item, "isHeavyArmor", 0, true);
    if (type === "shield") apply(item, "parry", stats.penalty, broken);
    if (type === "shield" && broken) apply(item, "cover", 0, true);
    if (type === "weapon" && broken) {
      apply(item, "parry", 0, true);
      apply(item, "trademark", 0, true);
    }
  }
}

function brokenWeapon(item) {
  if (!["weapon", "shield"].includes(item?.type) || getObjectStats(item)?.condition !== "broken") return false;
  ui.notifications.warn(l("BrokenWeapon", {name: item.name}));
  return true;
}

export const breakingThingsAPI = Object.freeze({supportsItem, getObjectStats, setCurrentIntegrity, assessObjectDamage, applyObjectDamage, objectDamageApplication, revertObjectDamage, previewObjectDamage, openDamageDialog,
  rollRules: item => getObjectStats(item) ? {noAcing: rules.noAcing, noRaiseDamage: rules.noRaiseDamage} : null});

export function installBreakingThings() {
  refreshSettings();
  Hooks.on("updateCompendium", pack => {
    if (pack.collection === PACK) void refreshMaterialIndex(pack).catch(report);
  });
  Hooks.once("ready", () => { if (enabled) void loadMaterials().catch(report); });
  Hooks.on("renderApplicationV2", (app, root) => {
    renderProperties(app, root);
    // Native sheet inputs edit base values, even while the actor uses a reduced value.
    const adjustments = prepared.get(app.document?.system);
    for (const [key, change] of Object.entries(adjustments ?? {})) {
      const input = root?.querySelector?.(`input[name="system.${key}"]`);
      if (input?.type === "checkbox") input.checked = change.original;
      else if (input) input.value = change.original;
    }
  });
  Hooks.on("swadeBetterEffectsAutomaticFlags", (item, flags) => {
    const name = objectMaterial(item)?.name;
    if (name) flags.push("material-" + slug(name));
  });
  Hooks.on("swadeActorPrepareDerivedData", prepareArmorAndShields);
  const attack = (_actor, _trait, _roll, modifiers, options) => {
    const item = options?.item;
    if (!item || options?.attack === false || options?.isAttack === false) return;
    if (brokenWeapon(item)) return false;
    if (item.type !== "weapon") return;
    const stats = getObjectStats(item);
    if (stats?.penalty) modifiers.push({label: `${item.name} · ${l(stats.condition)}`, value: -stats.penalty});
  };
  Hooks.on("swadePreRollSkill", attack);
  Hooks.on("swadePreRollAttribute", attack);
  wrapMethod(CONFIG.Item.documentClass.prototype, "rollDamage", function (original, ...args) {
    return brokenWeapon(this) ? Promise.resolve(null) : original(...args);
  });
}
