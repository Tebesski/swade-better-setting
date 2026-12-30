import {t} from "./i18n.mjs";
import {MODULE_ID, normalizeName} from "./skills.mjs";
import {loadItemCatalog} from "./item-browser-catalog.mjs";
import {availabilityKey, excludedSettingItems} from "./setting-availability.mjs";
import {awardSchedules, creationDefaults, skillKey} from "./advancement-rules.mjs";
import {initializeLibrary, librarySkill} from "./library.mjs";
import {ChoicePicker, SkillPicker} from "./picker.mjs";
import {sourceFilterNames} from "./compendium-sources.mjs";

export const advancementLabel = (key, data) => t(`${MODULE_ID}.Advancement.${key}`, data);
const l = advancementLabel;
export const advancementRules = () => game.settings.get(MODULE_ID, "advancementRules");

function element(tag, text, attributes = {}) {
  const node = document.createElement(tag);
  node.textContent = text;
  return Object.assign(node, attributes);
}

function option(value, name = value, selected = false) {
  return element("option", name, {value, selected});
}

function action(name, run) {
  const button = element("button", name, {type: "button"});
  button.addEventListener("click", run);
  return button;
}

async function openAvailability() {
  const kinds = [...new Set(["ancestry", "edge", "hindrance", "power", "skill", "gear", "ability", "action", "effect",
    ...Object.keys(CONFIG.Item.typeLabels).filter(type => !["weapon", "armor", "shield", "consumable", "swade-grid-inventory.container",
      "swade-better-money.money", "swade-better-effects.effect"].includes(type))])];
  const content = element("div", "", {className: "sbs-availability"});
  const tabs = element("nav", "", {className: "sbs-availability-tabs"});
  const filters = element("div", "", {className: "sbs-adv-actions"});
  const query = element("input", "", {type: "search", placeholder: l("Search")});
  const source = element("select", "");
  query.setAttribute("aria-label", l("Search")); source.setAttribute("aria-label", l("Source"));
  const list = element("div", "", {className: "sbs-availability-list"});
  const pending = new Map(), cache = new Map();
  let kind, rows = [], loading = false, failed = false, shown = 0, request = 0, dialog;
  const excluded = excludedSettingItems();
  const matches = () => {
    const key = normalizeName(query.value), pack = source.value;
    return rows.filter(row => (!pack || row.source === pack) && row.searchName.includes(key));
  };
  const checked = uuid => pending.get(uuid) ?? !excluded.has(uuid);
  const draw = () => {
    const filtered = matches();
    list.replaceChildren();
    if (loading || failed || !filtered.length) list.append(element("p", l(loading ? "Loading" : failed ? "CatalogError" : "NoMatches")));
    if (loading) return;
    for (const row of filtered.slice(0, shown)) {
      const checkbox = element("input", "", {type: "checkbox", checked: checked(row.uuid)});
      checkbox.addEventListener("change", () => pending.set(row.uuid, checkbox.checked));
      const label = element("label", "");
      label.append(checkbox, element("span", row.name), element("small", row.sourceName));
      list.append(label);
    }
    if (filtered.length > shown) list.append(action(l("More"), () => { shown += 100; draw(); }));
    all.disabled = !filtered.length;
  };
  const all = action(l("ToggleMatches"), () => {
    const filtered = matches(), enable = filtered.some(row => !checked(row.uuid));
    for (const row of filtered) pending.set(row.uuid, enable);
    draw();
  });
  filters.append(query, source, all); content.append(tabs, filters, list);
  const refresh = () => { shown = 100; list.scrollTop = 0; draw(); };
  query.addEventListener("input", refresh); source.addEventListener("change", refresh);
  const load = async next => {
    const job = ++request; kind = next; rows = []; failed = false; loading = true;
    for (const tab of tabs.children) tab.setAttribute("aria-pressed", String(tab.dataset.kind === kind));
    query.value = ""; source.replaceChildren(option("", l("AllSources"))); draw();
    try {
      const cached = cache.get(next);
      if (cached) ({rows, failed} = cached);
      else {
        if (next === "skill") await initializeLibrary();
        let partial = false;
        const result = await loadItemCatalog(next, {world: l("World"), conditions: l("Conditions"),
          active: () => job === request && dialog?.rendered, onError: () => { partial = true; }});
        if (job !== request || !dialog?.rendered) return;
        rows = result.rows.sort((a, b) => a.name.localeCompare(b.name))
          .map(row => ({...row, searchName: normalizeName(row.name)}));
        failed = partial;
        if (!failed) cache.set(next, {rows, failed});
      }
      const names = sourceFilterNames(new Map(rows.map(row => [row.source, row.sourceName])), game);
      for (const [key, name] of names) source.append(option(key, name));
    } catch (error) { if (job === request) { failed = true; console.warn(MODULE_ID, error); } }
    finally { if (job === request) { loading = false; refresh(); } }
  };
  for (const type of kinds) {
    const name = type === "gear" ? l("Gear") : type === "effect" ? l("Effects")
      : game.i18n.localize(CONFIG.Item.typeLabels[type] ?? type);
    const tab = action(name, () => void load(type)); tab.dataset.kind = type; tabs.append(tab);
  }
  dialog = new foundry.applications.api.DialogV2({window: {title: l("Availability")},
    position: {width: 720, height: Math.min(680, window.innerHeight - 64)},
    classes: ["sbs-setting-dialog", "sbs-adv-menu"], content: "<div data-adv-menu></div>",
    buttons: [{action: "save", label: l("Save"), callback: async () => {
      const current = excludedSettingItems();
      for (const [uuid, enabled] of pending) enabled ? current.delete(uuid) : current.add(uuid);
      await game.settings.set(MODULE_ID, availabilityKey, [...current]);
    }}, {action: "cancel", label: l("Cancel")}]});
  await dialog.render({force: true});
  dialog.element.querySelector("[data-adv-menu]").replaceWith(content);
  void load(kinds[0]);
}

async function openRules() {
  const rules = structuredClone(advancementRules());
  const content = element("div", "", {className: "sbs-advance-rules"});
  const row = (label, input) => {
    const wrapper = element("label", "", {className: "form-group"});
    wrapper.append(element("span", label), input); return wrapper;
  };
  const number = (value, max) => element("input", "", {type: "number", value, min: 0, max, step: 1});
  const limits = {attributes: 100, skills: 100, hindrances: 100};
  const inputs = Object.fromEntries(Object.entries(limits).map(([key, max]) => [key, number(rules[key], max)]));
  for (const [key, input] of Object.entries(inputs)) content.append(row(l(`Rule_${key}`), input));
  const grants = element("div", "", {className: "sbs-adv-grants"});
  content.append(element("h3", l("Grants")), grants);
  const editors = [];
  const addGrant = (grant = {when: "initial", type: "edge", count: 1, categories: ""}) => {
    const box = element("fieldset", "");
    const when = element("select", ""), type = element("select", "");
    for (const value of awardSchedules) when.append(option(value, l(`When_${value}`), value === grant.when));
    for (const value of ["edge", "hindrance", "power", "attributeBoost", "skillBoost"]) type.append(option(value, l(`Kind_${value}`), value === grant.type));
    const nth = number(grant.nth ?? 1, Number.MAX_SAFE_INTEGER);
    nth.min = 1;
    const nthRow = row(l("AdvanceNumber"), nth);
    const maxRank = element("select", "");
    maxRank.append(option("actor", l("ActorRank")), option("any", l("AnyRank")));
    for (const [index, rank] of CONFIG.SWADE.ranks.entries()) maxRank.append(option(String(index), game.i18n.localize(rank)));
    maxRank.value = String(grant.maxRank ?? "actor");
    if (!maxRank.value) maxRank.value = "actor";
    const rankRow = row(l("MaximumPowerRank"), maxRank);
    const target = element("select", "");
    target.append(option("", l("AnyAttribute")));
    for (const [key, attr] of Object.entries(CONFIG.SWADE.attributes)) target.append(option(key, game.i18n.localize(attr.long)));
    target.value = grant.target ?? "";
    const targetRow = row(l("Attributes"), target);
    const skillControls = element("div", "", {className: "sbs-adv-actions"});
    const skillRow = row(l("Skills"), skillControls);
    const note = element("textarea", "", {value: grant.note ?? "", rows: 2});
    const count = number(grant.count, 20);
    const categories = element("input", "", {type: "text", value: grant.categories ?? "", placeholder: l("CategoriesExample")});
    const fixed = element("input", "", {type: "text", value: grant.uuid ?? "", placeholder: l("OptionalItemUuid")});
    const editor = {box, id: grant.id ?? foundry.utils.randomID(), when, type, count, categories, fixed, nth, maxRank, target, note, skill: grant.skill};
    const chooseSkill = action(editor.skill?.name ?? l("AnySkill"), () => new SkillPicker({onSelect: async (_name, {key}) => {
      const item = await librarySkill(key);
      if (!item || !box.isConnected) return;
      editor.skill = {uuid: item.uuid, key: skillKey(item), name: item.name};
      chooseSkill.textContent = item.name;
      clearSkill.hidden = false;
    }}).render({force: true}));
    const clearSkill = action(l("AnySkill"), () => {
      editor.skill = null;
      chooseSkill.textContent = l("AnySkill");
      clearSkill.hidden = true;
    });
    clearSkill.hidden = !editor.skill;
    skillControls.append(chooseSkill, clearSkill);
    const fixedRow = row(l("FixedGrant"), fixed);
    fixedRow.append(action(l("Choose"), async () => {
      const selection = type.value;
      const {rows} = await loadItemCatalog(selection, {world: l("World"), active: () => box.isConnected,
        onError: (pack, error) => console.warn(MODULE_ID, pack.title, error)});
      if (!box.isConnected || type.value !== selection) return;
      const excluded = excludedSettingItems();
      await new ChoicePicker({window: {title: l("FixedGrant")}, pageSize: 50,
        choices: rows.filter(row => !excluded.has(row.uuid)).sort((a, b) => a.name.localeCompare(b.name))
          .map(row => ({key: row.uuid, name: row.name, img: row.img, detail: row.sourceName})),
        onSelect: uuid => { fixed.value = uuid; }}).render({force: true});
    }));
    const categoryRow = row(l("Categories"), categories);
    const visibility = () => {
      nthRow.hidden = !["everyNth", "onceNth"].includes(when.value);
      categoryRow.hidden = type.value !== "edge";
      fixedRow.hidden = !["edge", "hindrance"].includes(type.value);
      rankRow.hidden = type.value !== "power";
      targetRow.hidden = type.value !== "attributeBoost";
      skillRow.hidden = type.value !== "skillBoost";
    };
    when.addEventListener("change", visibility);
    type.addEventListener("change", () => { fixed.value = ""; visibility(); }); visibility();
    box.append(row(l("When"), when), nthRow, row(l("Type"), type), row(l("Count"), count), rankRow, targetRow, skillRow, categoryRow, fixedRow, row(l("GMNote"), note),
      action(l("Remove"), () => { box.remove(); editors.splice(editors.findIndex(editor => editor.box === box), 1); }));
    editors.push(editor); grants.append(box);
  };
  rules.grants.forEach(addGrant);
  content.append(action(l("AddGrant"), () => addGrant()));
  const value = input => Math.trunc(Math.max(0, Math.min(Number(input.max), input.valueAsNumber || 0)));
  const dialog = new foundry.applications.api.DialogV2({window: {title: l("Rules")},
    position: {width: 520, height: Math.min(620, window.innerHeight - 64)},
    classes: ["sbs-setting-dialog", "sbs-adv-menu"], content: "<div data-adv-menu></div>",
    buttons: [{action: "save", label: l("Save"), callback: () => game.settings.set(MODULE_ID, "advancementRules", {
      ...Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, value(input)])),
      grants: editors.filter(editor => value(editor.count)).map(({id, when, type, count, categories, fixed, nth, maxRank, target, skill, note}) => {
        const uuid = ["edge", "hindrance"].includes(type.value) ? fixed.value.trim() : "";
        return {id, when: when.value, type: type.value, count: uuid ? 1 : value(count), uuid,
          categories: type.value === "edge" && !uuid ? categories.value.trim() : "",
          ...(["everyNth", "onceNth"].includes(when.value) ? {nth: Math.max(1, value(nth))} : {}),
          ...(type.value === "power" ? {maxRank: maxRank.value} : {}),
          ...(type.value === "attributeBoost" && target.value ? {target: target.value} : {}),
          ...(type.value === "skillBoost" && skill ? {skill} : {}),
          ...(note.value.trim() ? {note: note.value.trim()} : {})};
      })
    })}, {action: "cancel", label: l("Cancel")}]});
  await dialog.render({force: true});
  dialog.element.querySelector("[data-adv-menu]").replaceWith(content);
  return dialog;
}

export function registerAdvancementSettings() {
  game.settings.register(MODULE_ID, availabilityKey, {scope: "world", config: false, type: Array, default: []});
  game.settings.register(MODULE_ID, "advancementRules", {scope: "world", config: false, type: Object, default: creationDefaults});
  class AvailabilityMenu extends foundry.applications.api.ApplicationV2 { render() { return openAvailability(); } }
  class AdvancementMenu extends foundry.applications.api.ApplicationV2 { render() { return openRules(); } }
  for (const [key, Type, icon] of [["Availability", AvailabilityMenu, "fa-list-check"], ["Rules", AdvancementMenu, "fa-chart-line"]]) {
    game.settings.registerMenu(MODULE_ID, `advancement${key}`, {name: l(key), label: l("Open"), icon: `fa-solid ${icon}`, type: Type, restricted: true});
  }
}
