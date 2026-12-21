import {addSystemFormulaData, groupPowerRangeTraits, visitFormulaSchema, visitFormulaValues} from "./formula-path-data.mjs";
import {t} from "./i18n.mjs";
import {getPack} from "./library.mjs";
import {MODULE_ID, seedSkills} from "./skills.mjs";

const l = (key, data) => t(`${MODULE_ID}.Paths.${key}`, data);
const shortcut = "openPathsCompendium";
const favoritesKey = "formulaPathFavorites";
const editable = "input:is([type=text], [type=search], [type=tel], [type=url], :not([type])), textarea";
const pageSize = 80;
const kinds = ["Attributes", "NativeValues", "Skills", "ActorData"];
const attributeAliases = new Map(["agility", "smarts", "spirit", "strength", "vigor"]
  .map(key => [`@attribute.${key}`, `@${key.slice(0, 3)}`]));

function canInsert(field) {
  return field?.isConnected && field.matches(editable) && !field.matches(":disabled, [readonly]");
}

function getActor(origin) {
  const app = foundry.applications.instances.get(origin?.closest(".application")?.id);
  const document = app?.document;
  return (document?.documentName === "Actor" ? document : document?.actor ?? app?.ctx?.actor)
    ?? globalThis.canvas?.tokens?.controlled[0]?.actor ?? game.user.character;
}

function words(path) {
  return path.split(".").slice(1).map(part => {
    const name = part.replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll(/[-_]/g, " ");
    return name.charAt(0).toLocaleUpperCase() + name.slice(1);
  }).join(" › ");
}

function entriesFor(actor, skills) {
  const entries = new Map();
  const aliases = new Map(attributeAliases);
  function add(path, name, kind, alias = "") {
    if (!/^[-\w]+(?:\.[-\w]+)*$/.test(path) || entries.has(path) || aliases.has("@" + path)) return;
    entries.set(path, {path: "@" + path, name, kind, alias});
  }
  for (const [key, labels] of Object.entries(CONFIG.SWADE.attributes)) {
    const short = key.slice(0, 3);
    const name = t(labels.long);
    add(short, name, "Attributes", "@attribute." + key);
  }
  for (const [path, key] of Object.entries({wounds: "Wounds", fatigue: "Fatigue", pace: "Pace", size: "Size", topspeed: "TopSpeed"})) {
    add(path, l(key), "NativeValues");
  }
  for (const skill of [...(actor?.itemTypes?.skill ?? []).toReversed(), ...skills]) {
    const short = skill.name.slugify({strict: true});
    const full = skill.system?.swid ? "skill." + skill.system.swid : "";
    if (entries.get(short)?.kind === "Skills") continue;
    if (!short || entries.has(short) || ["attribute", "skill", "system"].includes(short)) {
      add(full, skill.name, "Skills");
      continue;
    }
    add(short, skill.name, "Skills", full ? "@" + full : "");
    if (full && entries.has(short) && !aliases.has("@" + full) && !entries.has(full)) {
      aliases.set("@" + full, "@" + short);
    }
  }
  const models = new Set([...Object.values(CONFIG.Actor.dataModels), actor?.system?.constructor]);
  for (const model of models) visitFormulaSchema(model?.schema?.fields, foundry.data.fields, (path, label) => {
    const name = words(path);
    const translation = label && game.i18n.localize(label);
    add(path, translation && translation !== label ? `${translation} · ${name}` : name, "ActorData");
  });
  add("system.powerPoints.general.value", l("CurrentPowerPoints"), "ActorData");
  add("system.powerPoints.general.max", l("MaxPowerPoints"), "ActorData");
  const data = actor?.getRollData?.(false);
  visitFormulaValues(data, path => add(path, path, "NativeValues"));
  visitFormulaValues(data?.system, path => add("system." + path, words("system." + path), "ActorData"));
  const rows = Array.from(entries.values(), entry => ({
    ...entry, search: `${entry.name} ${entry.path} ${entry.alias} ${l(entry.kind)}`.toLocaleLowerCase()
  }));
  return {rows, aliases};
}

function insertPath(target, path) {
  const {field, start, end} = target;
  if (!canInsert(field)) return false;
  field.focus();
  field.setSelectionRange(start, end);
  // Insert as a native edit so undo works and Foundry sees the change on blur.
  if (!field.ownerDocument.execCommand?.("insertText", false, path)) {
    field.setRangeText(path, start, end, "end");
    const Event = field.ownerDocument.defaultView.Event;
    field.dispatchEvent(new Event("input", {bubbles: true}));
    field.dispatchEvent(new Event("change", {bubbles: true}));
  }
  return true;
}

let dialog;
export async function openPathsCompendium({origin, insert = false} = {}) {
  const target = insert && canInsert(origin)
    ? {field: origin, start: origin.selectionStart, end: origin.selectionEnd} : null;
  if (dialog) {
    if (!target || !dialog.rendered) return dialog.rendered ? dialog.bringToFront() : dialog;
    await dialog.close();
  }
  const actor = getActor(origin);
  const doc = origin?.ownerDocument ?? document;
  const body = doc.createElement("div");
  body.className = "sbs-paths";
  const search = doc.createElement("input");
  search.type = "search";
  search.placeholder = l("Search");
  search.setAttribute("aria-label", l("Search"));
  search.autofocus = true;
  const list = doc.createElement("div");
  list.className = "sbs-path-results";
  body.append(search, list);

  let catalog = entriesFor(actor, seedSkills());
  let savedFavorites = game.settings.get(MODULE_ID, favoritesKey);
  const favoritePaths = () => new Set(savedFavorites.map(path => catalog.aliases.get(path) ?? path));
  let limit = pageSize;
  let savingFavorites = false;
  let choosing = false;
  function draw({resetScroll = true} = {}) {
    const favorites = favoritePaths();
    const query = search.value.trim().toLocaleLowerCase().split(/\s+/);
    const filtered = catalog.rows.filter(entry => query.every(term => entry.search.includes(term)));
    filtered.sort((a, b) => Number(favorites.has(b.path)) - Number(favorites.has(a.path))
      || kinds.indexOf(a.kind) - kinds.indexOf(b.kind)
      || a.name.localeCompare(b.name) || a.path.length - b.path.length || a.path.localeCompare(b.path));
    const rows = doc.createDocumentFragment();
    for (const entry of filtered.slice(0, limit)) {
      const row = doc.createElement("div");
      row.className = "sbs-row";
      const choose = doc.createElement("button");
      choose.type = "button";
      choose.className = "sbs-choice";
      choose.dataset.path = entry.path;
      const label = doc.createElement("span");
      label.textContent = entry.name;
      const path = doc.createElement("code");
      const segments = entry.path.split(".");
      for (const [index, segment] of segments.entries()) {
        if (index) path.append(".", doc.createElement("wbr"));
        path.append(segment);
      }
      choose.append(label, path);
      choose.title = l(entry.kind);
      const star = doc.createElement("a");
      star.setAttribute("role", "button");
      star.tabIndex = 0;
      star.className = "sbs-star";
      star.dataset.star = entry.path;
      const starred = favorites.has(entry.path);
      star.setAttribute("aria-label", l(starred ? "Unstar" : "Star", {path: entry.path}));
      star.title = l(starred ? "Unstar" : "Star", {path: entry.path});
      star.setAttribute("aria-pressed", String(starred));
      const icon = doc.createElement("i");
      icon.className = `fa-${starred ? "solid" : "regular"} fa-star`;
      icon.inert = true;
      star.append(icon);
      row.append(choose, star);
      rows.append(row);
    }
    if (!filtered.length) {
      const empty = doc.createElement("p");
      empty.textContent = l("Empty");
      rows.append(empty);
    } else if (filtered.length > limit) {
      const more = doc.createElement("button");
      more.type = "button";
      more.dataset.more = "";
      more.textContent = l("More");
      rows.append(more);
    }
    list.replaceChildren(rows);
    if (resetScroll) list.scrollTop = 0;
  }
  search.addEventListener("input", () => {
    limit = pageSize;
    draw();
  });
  list.addEventListener("click", async event => {
    const button = event.target.closest("[data-path], [data-star], [data-more]");
    if (!button) return;
    const {path, star, more} = button.dataset;
    if (star && savingFavorites || path && choosing) return;
    try {
      if (star) {
        savingFavorites = true;
        const next = favoritePaths();
        if (!next.delete(star)) next.add(star);
        await game.settings.set(MODULE_ID, favoritesKey, Array.from(next));
        savedFavorites = Array.from(next);
        draw();
        list.querySelector(`[data-star="${star}"]`)?.focus({preventScroll: true});
      } else if (path) {
        choosing = true;
        if (target && canInsert(target.field)) {
          await picker.close();
          if (insertPath(target, path)) return;
        }
        await game.clipboard.copyPlainText(path);
        ui.notifications.info(l("Copied", {path}));
      } else if (more !== undefined) {
        limit += pageSize;
        draw({resetScroll: false});
      }
    } catch (error) {
      ui.notifications.error(error.message);
    } finally {
      if (path) choosing = false;
      if (star) savingFavorites = false;
    }
  });
  list.addEventListener("keydown", event => {
    if (!event.target.matches("[data-star]") || !["Enter", " "].includes(event.key)) return;
    event.preventDefault();
    event.target.click();
  });
  body.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.target !== search) return;
    event.preventDefault();
    event.stopPropagation();
    list.querySelector("[data-path]")?.click();
  });
  const source = foundry.applications.instances.get(origin?.closest(".application")?.id);
  const picker = dialog = new foundry.applications.api.DialogV2({
    classes: ["sbs-setting-dialog", "sbs-paths-compendium"],
    position: {width: 460}, window: {title: l("Title"), icon: "fa-solid fa-code", windowId: source?.window.windowId},
    buttons: [{action: "close", label: l("Close")}], rejectClose: false
  });
  picker.addEventListener("close", () => { if (dialog === picker) dialog = undefined; }, {once: true});
  draw();
  try { await picker.render({force: true}); }
  catch (error) {
    if (dialog === picker) dialog = undefined;
    throw error;
  }
  picker.element.querySelector(".dialog-form").prepend(body);
  const host = picker.element.ownerDocument.defaultView;
  const {width, height} = picker.element.getBoundingClientRect();
  picker.setPosition({
    left: Math.max(0, (host.innerWidth - width) / 2),
    top: Math.max(0, (host.innerHeight - height) / 2)
  });
  search.focus({preventScroll: true});
  const pack = getPack();
  if (pack?.visible) void pack.getIndex({fields: ["type", "system.swid"]}).then(index => {
    if (dialog !== picker) return;
    catalog = entriesFor(actor, index.filter(entry => entry.type === "skill"));
    draw({resetScroll: false});
  }).catch(error => console.warn(`${MODULE_ID} | Paths Compendium`, error));
  return picker;
}

export function registerPathsCompendium() {
  const open = options => { void openPathsCompendium(options).catch(error => ui.notifications.error(error.message)); };
  class PathsMenu extends foundry.applications.api.ApplicationV2 {
    render() { return openPathsCompendium(); }
  }
  game.settings.register(MODULE_ID, favoritesKey, {scope: "user", config: false, type: Array, default: []});
  game.settings.registerMenu(MODULE_ID, "pathsCompendium", {
    name: l("Title"), label: l("Open"), icon: "fa-solid fa-code", type: PathsMenu, restricted: false
  });
  const {KeyboardManager} = foundry.helpers.interaction;
  game.keybindings.register(MODULE_ID, shortcut, {
    name: l("Title"), editable: [{key: "KeyV", modifiers: [KeyboardManager.MODIFIER_KEYS.ALT]}],
    onDown: ({event}) => {
      open({origin: event?.target});
      return true;
    }
  });
  function onFieldShortcut(event) {
    if (!game.ready || event.defaultPrevented || event.repeat || event.isComposing || !canInsert(event.target)) return;
    const context = KeyboardManager.getKeyboardEventContext(event, false);
    const key = KeyboardManager.isUniversalMode && /^[a-z]$/i.test(context.logicalKey)
      ? "Key" + context.logicalKey.toUpperCase() : context.key;
    const matches = game.keybindings.get(MODULE_ID, shortcut).some(binding =>
      binding.key === key && (binding.modifiers?.length ?? 0) === context.modifiers.length
      && context.modifiers.every(modifier => binding.modifiers.includes(modifier)));
    if (!matches) return;
    // Foundry skips registered keybindings in text fields.
    event.preventDefault();
    event.stopPropagation();
    open({origin: event.target, insert: !event.target.closest(".sbs-paths")});
  }
  window.addEventListener("keydown", onFieldShortcut, {capture: true});
  Hooks.on("openDetachedWindow", (_id, popup) => popup.addEventListener("keydown", onFieldShortcut, {capture: true}));
}

export function installFormulaPaths() {
  const prototype = CONFIG.Actor.documentClass.prototype;
  const getRollData = prototype.getRollData;
  prototype.getRollData = function (...args) {
    return addSystemFormulaData(getRollData.apply(this, args), this.system);
  };
  const power = CONFIG.Item.dataModels.power?.prototype;
  const prepareRange = power?.prepareFormulaFields;
  if (!prepareRange) return;
  power.prepareFormulaFields = function (...args) {
    const source = this.range;
    const grouped = groupPowerRangeTraits(source);
    if (grouped === source) return prepareRange.apply(this, args);
    this.range = grouped;
    try {
      return prepareRange.apply(this, args);
    } finally {
      // Keep free-text ranges and the user's original formula as written.
      if (this.range === grouped) this.range = source;
    }
  };
}
