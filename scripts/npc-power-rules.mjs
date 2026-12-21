import {t} from "./i18n.mjs";
import {applyDamageAdjustment, damagePlan, damageState} from "./damage-dice.mjs";

// Shared SWIDs across the printed lists. See docs/SWADE-Power-Balance-Audit.md.
// Recognition alone never awards CR. "review" requires an encounter-specific decision.
export const POWER_RULES = Object.freeze({
  "arcane-protection": ["Defense", "ward"],
  "banish": ["Control", "review"],
  "barrier": ["Defense", "review"],
  "beast-friend": ["Summoning", "review"],
  "blast": ["Damage", "direct"],
  "blessing": ["Support", "review"],
  "blind": ["Control", "blind"],
  "bolt": ["Damage", "direct"],
  "boostlower-trait": ["Support", "boost"],
  "burrow": ["Utility", "review"],
  "burst": ["Damage", "direct"],
  "confusion": ["Control", "confusion"],
  "conjure-item": ["Utility", "review"],
  "contagion": ["Control", "review"],
  "create-demiplane": ["Utility", "review"],
  "curse": ["Control", "review"],
  "damage-field": ["Damage", "field"],
  "darksight": ["Utility", "review"],
  "deflection": ["Defense", "deflection"],
  "destroy-undead": ["Damage", "undead"],
  "detectconceal-arcana": ["Utility", "review"],
  "disguise": ["Utility", "review"],
  "dispel": ["Control", "review"],
  "divination": ["Utility", "review"],
  "drain-power-points": ["Control", "review"],
  "elemental-manipulation": ["Damage", "direct"],
  "empathy": ["Utility", "review"],
  "entangle": ["Control", "review"],
  "environmental-protection": ["Defense", "review"],
  "farsight": ["Utility", "review"],
  "fear": ["Control", "review"],
  "fly": ["Utility", "review"],
  "growthshrink": ["Support", "review"],
  "havoc": ["Control", "review"],
  "healing": ["Healing", "healing"],
  "illusion": ["Control", "review"],
  "intangibility": ["Defense", "review"],
  "invisibility": ["Defense", "invisibility"],
  "lightdarkness": ["Control", "review"],
  "locate": ["Utility", "review"],
  "lockunlock": ["Utility", "review"],
  "magic-jar": ["Control", "review"],
  "make-whole": ["Utility", "review"],
  "mind-link": ["Support", "review"],
  "mind-reading": ["Utility", "review"],
  "mind-wipe": ["Control", "review"],
  "monsters-gift": ["Support", "review"],
  "monstrous-shape-change": ["Support", "review"],
  "mystic-intervention": ["Support", "review"],
  "object-reading": ["Utility", "review"],
  "permanency": ["Support", "review"],
  "planar-binding": ["Summoning", "review"],
  "plane-shift": ["Utility", "review"],
  "protection": ["Defense", "protection"],
  "puppet": ["Control", "review"],
  "relief": ["Healing", "review"],
  "resurrection": ["Healing", "review"],
  "sanctuary": ["Defense", "review"],
  "scrying": ["Utility", "review"],
  "shape-change": ["Support", "review"],
  "slothspeed": ["Control", "review"],
  "slumber": ["Control", "review"],
  "smite": ["Support", "smite"],
  "soundsilence": ["Control", "review"],
  "speak-language": ["Utility", "review"],
  "stun": ["Control", "stun"],
  "summon-ally": ["Summoning", "review"],
  "summon-animal": ["Summoning", "review"],
  "summon-monster": ["Summoning", "review"],
  "summon-natures-ally": ["Summoning", "review"],
  "summon-undead": ["Summoning", "review"],
  "telekinesis": ["Control", "review"],
  "teleport": ["Utility", "review"],
  "time-stop": ["Control", "review"],
  "wall-walker": ["Utility", "review"],
  "warriors-gift": ["Support", "review"],
  "wish": ["Utility", "review"],
  "zombie": ["Summoning", "review"]
});

const aliases = new Map(Object.entries({
  "light-darkness": "lightdarkness", light: "lightdarkness", "planar-travel": "plane-shift", timestop: "time-stop",
  "major-lower-trait-smarts": "boostlower-trait", "boost-lower-trait": "boostlower-trait",
  "growth-shrink": "growthshrink", "sloth-speed": "slothspeed", "lock-unlock": "lockunlock",
  "detect-conceal-arcana": "detectconceal-arcana", "sound-silence": "soundsilence"
}));
const keyOf = value => String(value ?? "").toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export function powerId(item) {
  const id = keyOf(item.system?.swid);
  const key = id && id !== "power" ? id : keyOf(item.name);
  return aliases.get(key) ?? key;
}

export function powerBook(item) {
  const library = item.flags?.["swade-better-setting"]?.powerLibrary;
  const source = [library?.book, library?.originalUuid, item.system?.source, item._stats?.compendiumSource,
    item.flags?.core?.sourceId, item.pack, item.parent?._stats?.compendiumSource, item.parent?.pack].join(" ");
  if (/swpf|pathfinder/i.test(source)) return "pathfinder";
  if (/\bfantasy\b|swade-fc-powers/i.test(source)) return "fantasy";
  if (/\bcore\b|swade 5\.4/i.test(source)) return "core";
  return "";
}

const direct = new Set(["bolt", "blast", "burst"]);
const epic = new Set(["greater-bolt", "greater-blast", "greater-burst", "greater-damage-field",
  "greater-smite", "greater-arcane-protection", "greater-boost-lower-trait", "greater-confusion", "rate-of-fire", "power"]);
const active = change => change && change.enabled !== false && !change.disabled;
const condition = change => [change.requiredFlags, change.excludedFlags].some(v => String(v ?? "").trim());
const onPlacement = change => !change.triggers?.length || change.triggers.includes("onPlace");
const optionLabel = (key, data) => t("swade-better-setting.PowerOptions." + key, data);
const diceChange = change => ["addDamageDice", "increaseDieType"].includes(change.type);
const readAmount = (value, max) => Math.max(0, Math.min(max, Math.trunc(Number(value) || 0)));
const changedFormula = (base, changes) => {
  const state = damageState(base);
  for (const change of changes) applyDamageAdjustment(state, change, "", readAmount);
  return damagePlan(state).formula;
};

function published(id, book, mastery) {
  const options = [];
  const add = (key, cost) => options.push({key, cost, label: optionLabel(key)});
  if (direct.has(id) || id === "damage-field") {
    add("damage", 2);
    if (mastery) add("greater-" + id, id === "blast" && book === "pathfinder" ? 3 : 4);
  }
  if (id === "bolt" && mastery) add("rate-of-fire", 2);
  if (id === "elemental-manipulation" && book === "fantasy" && mastery) add("power", 3);
  if (id === "blind") add("strong", 1);
  if (id === "destroy-undead") add("extra-power-point", 1);
  if (mastery && ["smite", "arcane-protection", "confusion"].includes(id)) add("greater-" + id, 2);
  if (mastery && id === "boostlower-trait") add("greater-boost-lower-trait", 2);
  return options;
}

// Better Templates mirrors Better Powers options. Match by ID before looking at
// changes, so replacing an area roll and adding dice to the item never stack.
function modifierGroups(item, modifiers, template, id, book, mastery, review) {
  const groups = new Map(), seen = new Set();
  const add = (group, option) => {
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(option);
    seen.add(option.key);
  };
  const allowed = published(id, book, mastery);
  const supplied = new Map();
  for (const group of [...(modifiers ?? []), ...(template?.modifiers ?? [])].filter(active)) {
    const groupId = group.id || group.name;
    if (!supplied.has(groupId)) supplied.set(groupId, new Map());
    const entries = supplied.get(groupId);
    for (const [i, opt] of (group.options ?? []).entries()) {
      const optionId = opt.id || i;
      if (!entries.has(optionId)) entries.set(optionId, {group, opt, changes: []});
      const entry = entries.get(optionId);
      if (!active(opt)) { entry.disabled = true; continue; }
      // Match mirrored changes one-to-one. Two +d6 changes within a single
      // option both count even if their formulas are identical.
      const mirrored = entry.changes.slice();
      for (const change of opt.changes ?? []) {
        if (!active(change)) { entry.hasDisabled = true; continue; }
        const index = mirrored.findIndex(c => c.type === change.type && (c.id && c.id === change.id ||
          JSON.stringify(c.system) === JSON.stringify(change.system) && c.requiredFlags === change.requiredFlags && c.excludedFlags === change.excludedFlags));
        if (index < 0) entry.changes.push(change);
        else mirrored.splice(index, 1);
      }
    }
  }
  const family = key => key === "damage" || key === "greater-" + id && direct.has(id) || key === "greater-damage-field" ? "damage-tier" : key;
  for (const [groupId, entries] of supplied) for (const {group, opt, changes, disabled, hasDisabled} of entries.values()) {
    const key = opt.id === "greater" && groupId === "damage" ? "greater-" + id
      : [keyOf(opt.label), keyOf(groupId), keyOf(group.name), keyOf(opt.id)]
        .find(k => k && (epic.has(k) || allowed.some(o => o.key === k) || ["armor-piercing", "heavy-weapon"].includes(k))) || groupId;
    seen.add(key);
    if (disabled || hasDisabled && !changes.length || book && epic.has(key) && !mastery) continue;
    const cost = Number(opt.cost ?? 0);
    const label = [group.name, opt.label].filter(Boolean).join(" / ");
    // The hit model enforces this one target restriction directly.
    const gated = c => condition(c) && !(id === "destroy-undead" && c.type === "rollDamage" &&
      String(c.requiredFlags).trim() === "undead" && !String(c.excludedFlags ?? "").trim());
    if (!Number.isFinite(cost) || [group, opt, ...changes].some(gated)) { review.add(group.name || label); continue; }
    const printed = book && allowed.some(o => o.key === key);
    const adjustments = changes.filter(diceChange);
    const replacement = changes.find(c => c.type === "rollDamage" && c.system?.formula && onPlacement(c));
    const duration = changes.find(c => c.type === "adjustDuration" && c.system?.scope === "power" &&
      ["add", "subtract", "override"].includes(c.system.operation) && ["current", "round", "rounds"].includes(c.system.unit || "current") &&
      Number.isSafeInteger(Number(c.system.amount)) && Number(c.system.amount) >= 0);
    const ap = key === "armor-piercing" && cost >= 1 && cost <= 3 ? cost * 2 : 0;
    const heavy = key === "heavy-weapon";
    if (changes.some(c => !diceChange(c) && c !== replacement && c !== duration && c.type !== "chatMessage") ||
      !printed && !adjustments.length && !replacement && !duration && !ap && !heavy) review.add(group.name || label);
    if (!printed && !adjustments.length && !replacement && !duration && !ap && !heavy) continue;
    add(printed ? family(key) : groupId, {key, cost, label, adjustments, replacement, duration, ap, heavy, printed});
  }
  if (book) {
    // An explicitly authored local option list supersedes missing printed tiers.
    const authored = Array.isArray(item.flags?.["swade-better-powers"]?.powerModifiers);
    for (const option of allowed) if (!authored && !seen.has(option.key)) add(family(option.key), {...option, printed: true});
    if (direct.has(id) || id === "elemental-manipulation") {
      if (!seen.has("armor-piercing")) for (const n of [1, 2, 3]) add("ap", {key: "ap", label: optionLabel("ap", {value: 2*n}), cost: n, ap: 2*n});
      if (!seen.has("heavy-weapon")) add("heavy", {key: "heavy", label: optionLabel("heavy-weapon"), cost: 2, heavy: true});
    }
  }
  return groups;
}

function applyOption(base, option, id) {
  const {key, replacement, adjustments, duration, printed} = option;
  const row = {...base, cost: base.cost + option.cost, labels: [...base.labels, option.label]};
  if (option.ap) row.ap += option.ap;
  if (option.heavy) row.heavyWeapon = true;
  if (duration) {
    const {operation, amount} = duration.system;
    const value = Number(amount);
    row.duration = Math.max(1, operation === "override" ? value : row.duration + (operation === "subtract" ? -value : value));
  }
  if (printed) {
    if (key.startsWith("greater-")) row.greater = true;
    if (row.greater && (direct.has(id) || id === "damage-field")) row.heavyWeapon = true;
    if (key === "rate-of-fire") row.shots = 2;
    if (key === "strong") row.strong = true;
    if (key === "power" && id === "elemental-manipulation") row.raise = "1d6";
  }
  if (replacement) {
    row.damage = replacement.system.formula;
    row.ap = Number(replacement.system.ap ?? row.ap);
    row.heavyWeapon ||= !!replacement.system.isHeavyWeapon;
  } else if (adjustments?.length) row.damage = changedFormula(row.damage, adjustments);
  else if (printed) {
    if (id === "damage-field" && ["damage", "greater-damage-field"].includes(key)) row.damage = row.greater ? "3d6" : "2d6";
    else if (direct.has(id) && (key === "damage" || key === "greater-" + id)) row.damage += row.greater ? " + 2d6" : " + 1d6";
    else if (key === "extra-power-point") row.damage = "3d6";
    else if (key === "power") row.damage = "2d6";
  }
  return row;
}

export const MAX_VARIANTS = 48;
export function powerVariants(item, {modifiers, edges = new Set()} = {}) {
  const id = powerId(item), book = powerBook(item), system = item.system;
  const flags = item.flags?.["swade-better-powers"];
  const automation = item.flags?.["swade-better-templates"]?.automation;
  const template = automation?.enabled ? automation : null;
  const review = new Set();
  const mastery = book !== "core" && [...edges].some(e => /^(?:arcane|divine|epic)(?:-power)?-mastery(?:-|$)/.test(keyOf(e)));
  const method = POWER_RULES[id]?.[1] ?? "review";
  const restricted = book === "pathfinder" && system.innate && /^(minor|major)\s/i.test(item.name);
  if (restricted) review.add(item.name);
  const groups = modifierGroups(item, modifiers ?? flags?.powerModifiers, template, id, restricted ? "" : book, mastery, review);
  const rolls = (template?.behaviors ?? []).filter(c => active(c) && c.type === "rollDamage");
  const onPlace = rolls.find(c => !condition(c) && onPlacement(c));
  if (rolls.length > Number(!!onPlace) && method !== "undead") review.add(item.name);
  const raises = flags?.powerRaises ?? template?.raises ?? [];
  const changes = raises.find(r => r.level === 1 && active(r))?.changes?.filter(active) ?? [];
  const additions = changes.filter(c => diceChange(c) && !condition(c));
  if (raises.some(r => r.level > 1) || changes.length !== additions.length) review.add(item.name);
  let damage = String(system.damage || onPlace?.system?.formula || "").trim();
  if (book && !damage) {
    if (direct.has(id) || method === "undead") damage = "2d6";
    if (method === "field" || id === "elemental-manipulation") damage = "2d4";
  }
  const duration = Number.parseInt(system.duration, 10);
  const base = {labels: [], cost: Number(system.ppModifiers?.cost ?? system.pp) || 0,
    duration: duration > 0 ? duration : 5, shots: 1, damage,
    heavyWeapon: !!(system.isHeavyWeapon || onPlace?.system?.isHeavyWeapon),
    ap: Number(system.ap || onPlace?.system?.ap) || 0, area: ["blast", "burst", "damage-field", "destroy-undead"].includes(id) || !!onPlace,
    raise: method === "field" || method === "undead" ? "0" : id === "elemental-manipulation" ? "1d4" : null};
  let plans = [base], limited = false;
  for (const options of groups.values()) {
    const previous = plans.slice();
    for (const option of options) {
      for (const plan of previous) {
        if (option.heavy && plan.heavyWeapon) continue;
        if (plans.length >= MAX_VARIANTS) { limited = true; break; }
        plans.push(applyOption(plan, option, id));
      }
    }
  }
  for (const plan of plans) {
    plan.cost = Math.max(0, plan.cost);
    if (additions.length && plan.damage) plan.raisedFormula = changedFormula(plan.damage, additions);
  }
  return {id, book, method, plans, review: [...review], limited};
}
