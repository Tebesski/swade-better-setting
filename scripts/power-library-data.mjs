import {additionalRecipientCosts, itemKey, slug} from "./fantasy-companion-data.mjs";
import {t} from "./i18n.mjs";
import {powerArt} from "./power-library-icons.mjs";

export const SETTING = "swade-better-setting";
export const POWERS = "swade-better-powers";
export const TEMPLATES = "swade-better-templates";
const EFFECTS = "swade-better-effects";
export const powerKey = item => ({"light-darkness": "lightdarkness"})[itemKey(item)] ?? itemKey(item);
const label = (key, data) => t(`${SETTING}.PowerLibrary.${key}`, data);
const areaKey = "area-of-effect";
const names = {"area-effect": areaKey};
const shapes = {small: "Small", medium: "Medium", large: "Large", stream: "Stream"};
const areaOptions = {
  banish: [["small"], ["medium"], ["large"]], blast: [["small"], ["large"]], blind: [["medium"], ["large"]],
  confusion: [["small"], ["large"]], "damage-field": [["medium"]], "detectconceal-arcana": [["medium"], ["large"]],
  dispel: [["small"], ["medium"], ["large"]], entangle: [["medium"], ["large", "stream"]],
  fear: [["small", "medium"], ["large"]], havoc: [["large"]], healing: [["medium"], ["large"]],
  sanctuary: [["medium"], ["large"]], slothspeed: [["medium"], ["large"]], slumber: [["medium"], ["large"]], stun: [["medium"], ["large"]]
};
const inheritedChoices = {
  "greater-darksight": ["fc-darksight", "greater"], "greater-farsight": ["fc-farsight", "greater"],
  "swift-flight": ["fc-fly", "swift"]
};
const durationChanges = {
  "beast-friend": [30, "minutes"], empathy: [5, "minutes"], growthshrink: [5, "minutes"],
  illusion: [5, "minutes"], intangibility: [5, "minutes"], invisibility: [5, "minutes"], "shape-change": [5, "minutes"]
};

function change(id, type, system, extra = {}) {
  return {id, type, enabled: true, system, ...extra};
}

const powerDamage = (id, formula) => change(id, "addDamageDice", {formula});
const duration = (amount, unit) => change("cast-duration", "adjustDuration", {scope: "power", operation: "override", amount, unit});
const damage = (formula, {heavy = false, trigger = "onPlace", excludedFlags = "", requiredFlags = "", turnEndSource = "affected", replaces} = {}) =>
  change(replaces ? `${replaces}-variant` : "damage", "rollDamage", {formula, isHeavyWeapon: heavy, ap: 0, rollMode: "publicroll"},
    {triggers: trigger ? [trigger] : [], target: "all", turnEndSource, excludedFlags, requiredFlags, ...(replaces && {replaces})});
const oppose = (trait, tn = "@casting-trait") => change("resistance", "opposedRoll", {trait, tn: String(tn)}, {triggers: ["onPlace"], target: "all"});
const reshape = replacements => change("shape", "changeTemplate", {replacements});

function optionChanges(key, modifier) {
  if (modifier === "duration" && durationChanges[key]) return [duration(...durationChanges[key])];
  if (["bolt", "blast", "burst"].includes(key)) {
    if (modifier === "damage") return [powerDamage("damage", "1d6x")];
    if (modifier === `greater-${key}`) return [powerDamage("greater-damage", "2d6x")];
  }
  if (key === "elemental-manipulation" && modifier === "power") {
    return [change("elemental-damage", "increaseDieType", {scope: "base", steps: "1", flatOverflow: false})];
  }
  return [];
}

function publishedModifiers(doc, key) {
  const description = doc.system.description ?? "";
  if (!description || !/modifiers/i.test(description) || typeof DOMParser === "undefined") return [];
  const root = new DOMParser().parseFromString(description, "text/html").body;
  for (const heading of root.querySelectorAll("strong, b, h2, h3, h4, h5")) {
    if (!/^modifiers\s*:?$/i.test(heading.textContent.trim())) continue;
    const block = /^modifiers\s*:?$/i.test(heading.parentElement.textContent.trim()) && heading.parentElement.nextElementSibling?.matches("ul, ol")
      ? heading.parentElement : heading;
    const list = block.nextElementSibling;
    if (!list?.matches("ul, ol")) continue;
    const entries = [...list.children];
    const modifiers = entries.flatMap(entry => {
      const header = entry.querySelector(":scope > strong, :scope > b, :scope > p:first-child > strong:first-child, :scope > p:first-child > b:first-child");
      const match = header?.matches("strong, b") && header.textContent.trim().match(/^(.+?)\s+\((.+)\)\s*:?$/);
      if (!match) return [];
      const [, name, price] = match;
      const id = names[slug(name)] ?? slug(name);
      const amounts = price.split("/").map(value => value.trim());
      const copy = entry.cloneNode(true);
      copy.querySelector("strong, b").remove();
      const detail = copy.innerHTML.trim();
      if (key === "summon-ally" && ["combat-edge", "increased-trait"].includes(id)) {
        return [{id, name, description: detail, options: Array.from({length: id === "combat-edge" ? 3 : 10}, (_, i) => ({
          id: String(i + 1), label: label(id === "combat-edge" ? "Edges" : "Traits", {count: i + 1}), cost: i + 1
        }))}];
      }
      // Its publisher data gives two different prices. Leave it in the printed rules.
      if (key === "boostlower-trait" && id === "additional-recipients") return [];
      const perTarget = id === "additional-recipients" && additionalRecipientCosts.get(key);
      const linear = perTarget || (key === "zombie" && id === "additional-zombies" ? 1 : 0)
        || Number(price.match(/^\+?(\d+)\s*(?:per |\/)(?:target|pound|zombie)$/i)?.[1]);
      if (linear) {
        const count = id === "enduring" ? "Pounds" : id === "armed-armored" || id === "skeletal" || id === "additional-zombies" ? "Zombies" : "Recipients";
        return [{id: perTarget ? "fc-additional-recipients" : id, name, description: detail,
          options: Array.from({length: 10}, (_, i) => ({id: String(i + 1), label: label(count, {count: i + 1}), cost: (i + 1) * linear}))}];
      }
      if (!amounts.every(value => /^[+-]?\d+$/.test(value))) return [];
      const inherited = inheritedChoices[id] ?? (id === "strong" && key === "blind" ? ["fc-blind", "strong"]
        : id === "duration" && key === "beast-friend" ? ["fc-beast-friend", "duration"]
        : id === "duration" && key === "invisibility" ? ["fc-invisibility", "minutes"] : null);
      const sizes = id === areaKey || id === "mass-healing" ? areaOptions[key] : undefined;
      const options = amounts.flatMap((price, i) => (sizes?.[i] ?? [null]).map(size => ({
        id: size ?? inherited?.[1] ?? (amounts.length === 1 ? "base" : `option-${i + 1}`),
        label: size ? label(shapes[size]) : amounts.length > 1 ? pricedLabel(key, id, i) : "",
        cost: Number(price), changes: optionChanges(key, id)
      })));
      return [{id: inherited?.[0] ?? id, name, description: detail, options}];
    });
    // Better Powers replaces this section with its formatted modifier data. The original
    // rules stay in the document for worlds without Better Powers and for source editing.
    if (modifiers.length && modifiers.length === entries.length && /^modifiers\s*:?$/i.test(block.textContent.trim())) {
      const summary = root.ownerDocument.createElement("div");
      summary.className = "sbs-power-modifier-summary";
      block.before(summary);
      summary.append(block, list);
      doc.system.description = root.innerHTML;
    }
    return modifiers;
  }
  return [];
}

function pricedLabel(key, id, index) {
  if (key === "barrier" && ["damage", "deadly"].includes(id)) return label(index === 0 ? "Immaterial" : "Solid");
  return label("Variant", {count: index + 1});
}

function choice(id, name, options) {
  return {id, name: label(name), options: options.map(([value, name, cost = 0]) => ({id: value, label: label(name), cost}))};
}

function assignModifiers(doc, key) {
  const rules = publishedModifiers(doc, key);
  const options = {
    confusion: () => choice("fc-confusion", "Confusion", [["distracted", "Distracted"], ["vulnerable", "Vulnerable"]]),
    deflection: () => choice("fc-deflection", "Deflection", [["melee", "Melee"], ["ranged", "Ranged"]]),
    relief: () => choice("fc-relief", "Relief", [["numb", "Numb"], ["recover", "Recover"]]),
    slothspeed: () => choice("fc-slothspeed", "MovementMode", [["sloth", "Sloth"], ["speed", "Speed"]]),
    "boostlower-trait": () => choice("fc-boostlower-trait", "TraitMode", [["boost", "Boost"], ["lower", "Lower"]]),
    lightdarkness: () => choice("illumination", "Illumination", [["light", "Light"], ["darkness", "Darkness"]]),
    "summon-ally": () => choice("servant", "SummonedAlly", [["attendant", "Attendant"], ["bodyguard", "Bodyguard", 2],
      ["sentinel", "Sentinel", 4], ["mirror-self", "MirrorSelf", 6]]),
    "destroy-undead": () => choice("extra-power-point", "DestroyUndead", [["extra", "ExtraPowerPoint", 1]])
  }[key]?.();
  if (options) rules.unshift(options);
  // Damage and Greater Damage are alternative settings of the same roll.
  if (["blast", "bolt", "burst", "damage-field"].includes(key)) {
    const normal = rules.find(({id}) => id === "damage");
    const greater = rules.find(({id}) => id === `greater-${key}`);
    if (normal && greater) {
      normal.options[0].id = "damage";
      const [option] = greater.options;
      normal.options.push({...option, id: "greater", label: greater.name});
      normal.description += `<p><strong>${greater.name}</strong> ${greater.description}</p>`;
      rules.splice(rules.indexOf(greater), 1);
    }
  }
  return rules;
}

function templateModifiers(rules, areaBases, additions) {
  return rules.flatMap(modifier => {
    const options = modifier.options.map(option => {
      const changes = additions[modifier.id]?.[option.id] ?? [];
      const area = [areaKey, "mass-healing"].includes(modifier.id) && shapes[option.id];
      const replace = area && areaBases.length ? [reshape(Object.fromEntries(areaBases.map(base => [base, option.id])))] : [];
      return {...option, changes: [...replace, ...changes]};
    });
    return options.some(option => option.changes.length) ? [{...modifier, options}] : [];
  });
}

const placementOnly = {enabled: true, amount: 1, unit: "rounds", removeOnPlacement: true};
const timed = (amount, unit = "rounds") => ({enabled: true, amount, unit});
export const optionalAreas = new Set(["banish", "blind", "entangle", "fear", "slumber", "stun"]);

function templateProfile(doc, key, rules) {
  let shapes = [], behaviors = [], raises = [], areaBases = [], additions = {}, attachable = false, expiration = placementOnly;
  let max;
  const raised = (...changes) => { raises = [{id: "raise", level: 1, mode: "extend", changes}]; };
  if (key === "blast" || key === "burst") {
    shapes = key === "blast" ? areaBases = ["medium"] : ["cone", "stream"];
    max = key === "blast" ? "@smarts*2" : undefined;
    behaviors = [damage("2d6x")];
    additions.damage = {damage: [damage("3d6x", {replaces: "damage"})], greater: [damage("4d6x", {heavy: true, replaces: "damage"})]};
    raised(powerDamage("raised-damage", "1d6x"));
  } else if (key === "damage-field") {
    shapes = areaBases = ["small"];
    max = "@smarts";
    expiration = timed(5);
    attachable = true;
    // The end-of-turn hook below the compendium integration uses the warded token,
    // which can be an ally. The generic region trigger uses the caster's turn.
    const field = (formula, options = {}) => damage(formula, {trigger: null, ...options});
    behaviors = [field("2d4x")];
    const increased = [field("2d6x", {replaces: "damage"})];
    additions.damage = {base: increased, damage: increased, greater: [field("3d6x", {heavy: true, replaces: "damage"})]};
  } else if (key === "destroy-undead") {
    shapes = ["large"];
    max = 0;
    behaviors = [damage("2d6x", {requiredFlags: "undead"})];
    additions["extra-power-point"] = {extra: [damage("3d6x", {requiredFlags: "undead", replaces: "damage"})]};
  } else if (key === "confusion") {
    shapes = areaBases = ["medium"];
    max = "@smarts";
    // Keep condition choices in the native status action. The area supplies the targets.
  } else if (key === "lightdarkness") {
    shapes = ["large"];
    max = "@smarts";
    expiration = timed(10, "minutes");
    const light = change("illumination", "attachLight", {light: {config: {dim: 3, bright: 3, alpha: 0.4, color: "#fff0cd"}}});
    const dark = (modifier, id) => change(id, "adjustDarkness", {mode: 0, modifier}, {replaces: "illumination"});
    behaviors = [light];
    additions.illumination = {darkness: [dark(.8, "darkness")]};
  } else if (key === "havoc") {
    shapes = ["medium", "cone", "stream"];
    areaBases = ["medium"];
    behaviors = [oppose("strength", 4)];
    raised({...oppose("strength", 6), replaces: "resistance"});
  } else if (optionalAreas.has(key)) {
    shapes = [...new Set(areaOptions[key].flat())];
    max = "@smarts";
    if (key === "banish") behaviors = [oppose("spirit")];
    if (["fear", "slumber", "stun"].includes(key)) {
      const trait = key === "stun" ? "vigor" : "spirit";
      behaviors = [oppose(trait, 4)];
      raised({...oppose(trait, 6), replaces: "resistance"});
    }
  }
  if (!shapes.length) return;
  doc.flags[TEMPLATES] = {...doc.flags[TEMPLATES], automation: {version: 1, enabled: true, shapes, behaviors, raises, attachable, expiration,
    selectTokensOnPlacement: false, ...(max !== undefined && {placementRange: {enabled: true, max}}),
    modifiers: templateModifiers(rules, areaBases, additions)}};
}

export function prepareLibraryPower(doc, {book, originalUuid}) {
  const key = powerKey(doc);
  doc.img = powerArt(key);
  doc.flags ??= {};
  doc.flags[SETTING] = {...doc.flags[SETTING], powerLibrary: {book, originalUuid}};
  doc.flags[EFFECTS] = {...doc.flags[EFFECTS], tags: [...new Set([...(doc.flags[EFFECTS]?.tags ?? []), "power", key])].filter(Boolean)};
  // The source lists a variable cost under its servant table and stores 0 PP.
  if (book === "fantasy" && key === "summon-ally") doc.system.pp = 1;
  const modifiers = assignModifiers(doc, key);
  if (modifiers.length) doc.flags[POWERS] = {...doc.flags[POWERS], powerModifiers: modifiers};
  if (key === "bolt") (doc.flags[POWERS] ??= {}).powerRaises = [{id: "raise", level: 1, changes: [powerDamage("raised-damage", "1d6x")]}];
  if (key === "blind") {
    const actions = doc.system.actions ??= {};
    actions.additional = {...actions.additional,
      sbsBlindVigor: {name: label("ShakeOff"), type: "resist", override: "Vigor"},
      sbsBlindStrong: {name: label("StrongShakeOff"), type: "resist", override: "Vigor", modifier: "-2"}};
  }
  templateProfile(doc, key, modifiers);
  return doc;
}

// Older library copies and directly imported book powers need the same defaults.
// Project only the fields used by the parsers. Never mutate a live Item or retain
// a document after it leaves Foundry's cache.
const projections = new WeakMap();
export function bookPowerDefaults(item) {
  const key = powerKey(item);
  const description = item.system?.description ?? "";
  const language = globalThis.game?.i18n?.lang;
  const cached = projections.get(item);
  if (cached && cached.key === key && cached.description === description && cached.language === language) return cached;
  const doc = {system: {description}, flags: {}};
  const modifiers = assignModifiers(doc, key);
  templateProfile(doc, key, modifiers);
  const projection = {key, description, language, modifiers, automation: doc.flags[TEMPLATES]?.automation};
  projections.set(item, projection);
  return projection;
}
