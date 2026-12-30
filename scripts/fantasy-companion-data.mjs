export const COMPANION = "swade-fantasy-companion";
export const SETTING = "swade-better-setting";
export const EFFECTS = "swade-better-effects";
export const FANTASY = "fantasyCompanion";

export const slug = value => String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export const itemKey = item => slug(item?.system?.swid || item?.name);
export function powerBook(item) {
  if (item?.type !== "power") return;
  const library = item.flags?.[SETTING]?.powerLibrary?.book;
  if (library === "core" || library === "fantasy") return library;
  for (const uuid of [item.uuid, item._stats?.compendiumSource, item._source?._stats?.compendiumSource, item.flags?.core?.sourceId]) {
    if (typeof uuid !== "string") continue;
    if (uuid.startsWith("Compendium.swade-fantasy-companion.swade-fc-powers.")) return "fantasy";
    if (uuid.startsWith("Compendium.swade-core-rules.swade-powers.")) return "core";
  }
}
export function companionItem(item, pack) {
  if (!item) return false;
  const prefix = `Compendium.${COMPANION}.${pack ? `${pack}.` : "swade-fc-"}`;
  const sources = [item.uuid, item._stats?.compendiumSource, item._source?._stats?.compendiumSource, item.flags?.core?.sourceId,
    item.flags?.[SETTING]?.powerLibrary?.originalUuid];
  return sources.some(source => typeof source === "string" && source.startsWith(prefix));
}

export const findRule = (actor, type, key) => actor?.itemTypes?.[type]?.find(item => itemKey(item) === key);
export const activeFantasyEffects = actor => Array.from(actor?.effects ?? []).filter(effect =>
  effect.active && effect.flags?.[SETTING]?.[FANTASY]?.key);

export function smiteWeaponFlags(item) {
  if (item?.type !== "weapon") return [];
  return activeFantasyEffects(item.actor).flatMap(effect => {
    const rule = effect.flags[SETTING][FANTASY];
    return rule.key === "smite" && rule.subject === item.id ? rule.weaponFlags ?? [] : [];
  });
}

export function fantasyEffect(item, key, {duration, changes = [], tags = [], ...rule} = {}) {
  return {name: item.name, img: item.img, type: "base", duration, transfer: false, disabled: false,
    system: {changes, removeEffect: true}, flags: {[SETTING]: {[FANTASY]: {key, ...rule}}, [EFFECTS]: {tags}}};
}

export function addModifier(result, label, value) {
  if (!value || result.applied.some(entry => entry.label === label)) return;
  result.value += value;
  result.applied.push({label, value});
}

const change = (key, value) => ({key, type: "override", phase: "initial", value});
const add = (key, value) => ({key, type: "add", phase: "initial", value});
export const rounds = value => ({value, units: "rounds", expiry: "turnEnd"});
export const hours = value => ({value, units: "hours"});

// These effects use the Companion's success/raise rules. Explicit item automation takes priority.
export function powerEffect(item, {raised = false, option, target, subject, modifiers = {}, duration = rounds(5), smite} = {}) {
  const key = itemKey(item);
  const tags = [key];
  let statuses;
  let data;
  switch (key) {
    case "smite": {
      const weapon = target?.items?.get(subject);
      if (!weapon || weapon.type !== "weapon") return null;
      const greater = !!modifiers["greater-smite"];
      const changes = [];
      if (smite?.isHeavy ?? greater) changes.push(change(`@Weapon{${weapon.id}}[system.isHeavyWeapon]`, true));
      if (smite?.armorPierce) changes.push(add(`@Weapon{${weapon.id}}[system.ap]`, smite.armorPierce));
      data = {subject: weapon.id, value: smite?.damageModifier ?? 2 + (raised ? 2 : 0) + (greater ? 2 : 0), nativeDamage: false, changes};
      break;
    }
    case "boostlower-trait": {
      // The choice comes from another client. Rebuild the change key from the
      // recipient's own documents. Never accept an effect path from the dialog.
      const attribute = ["agility", "smarts", "spirit", "strength", "vigor"].includes(subject);
      const trait = attribute ? target?.system?.attributes?.[subject] : target?.items?.get(subject);
      if (!trait || (!attribute && trait.type !== "skill")) return null;
      const prefix = attribute ? `system.attributes.${subject}.die` : `@Skill{${trait.id}}[system.die`;
      const path = prop => prefix + "." + prop + (attribute ? "" : "]");
      const sides = Number((attribute ? trait : trait.system).die?.sides);
      if (!Number.isFinite(sides)) return null;
      const lowering = option === "lower";
      const previous = activeFantasyEffects(target).find(effect => {
        const rule = effect.flags[SETTING][FANTASY];
        return rule.key === key && rule.subject === subject && rule.lowering === lowering;
      });
      const base = sides - (previous?.flags[SETTING][FANTASY].delta ?? 0);
      const steps = raised ? 4 : 2;
      const delta = lowering ? -Math.min(steps, Math.max(0, base - 4)) : steps;
      const greater = !!modifiers["greater-boost-lower-trait"];
      const changes = [add(path("sides"), delta)];
      if (lowering && greater) changes.push(add(path("modifier"), -2));
      tags.push(lowering ? "lower-trait" : "boost-trait");
      data = {subject, delta, lowering, greater, raised, changes, strong: lowering && !!modifiers.strong,
        ...(lowering && {duration: {value: null, units: "rounds"}})};
      break;
    }
    case "protection":
      data = {changes: [add(raised ? "system.stats.toughness.value" : "system.stats.toughness.armor", 2)]};
      break;
    case "fly":
      data = {changes: [change("system.pace.base", "fly"), change("system.pace.fly", (raised ? 24 : 12) * (option === "swift" ? 2 : 1))]};
      break;
    case "burrow": {
      const pace = Number(target?.system?.pace?.ground ?? target?.system?.pace?.value ?? 6);
      data = {changes: [change("system.pace.burrow", raised ? pace : Math.ceil(pace / 2))]};
      break;
    }
    case "wall-walker":
      data = {fullPace: raised};
      break;
    case "darksight":
      data = {duration: hours(1), illumination: option === "greater" || raised ? 6 : 4, invisibility: option === "greater" ? 4 : 0};
      break;
    case "deflection":
      if (!raised && !["melee", "ranged"].includes(option)) return null;
      data = {against: raised ? "both" : option, value: -2};
      break;
    case "invisibility":
      data = {value: raised ? -6 : -4, ...(option === "minutes" && {duration: {value: 5, units: "minutes"}})};
      break;
    case "environmental-protection":
      data = {duration: hours(raised ? 8 : 1)};
      break;
    case "farsight":
      data = {rangeReduction: option === "greater" ? 1 : raised ? .5 : 0};
      break;
    case "blind":
      data = {duration: {value: null, units: "rounds"}, value: raised ? -4 : -2, strong: option === "strong"};
      break;
    case "relief":
      if (option === "recover") return {key, recover: true};
      data = {duration: hours(1), changes: [add("system.woundsOrFatigue.ignored", raised ? 2 : 1)]};
      break;
    case "slothspeed": {
      const speed = option === "speed";
      tags.push(speed ? "speed" : "sloth");
      const changes = [{key: "system.pace", phase: "initial", type: "multiply", value: speed ? 2 : .5}];
      if (speed && modifiers.quickness) changes.push(add("sbe.map", -2));
      if (speed && raised) changes.push(change("sbe.suppress", "running"));
      data = {duration: speed ? rounds(5) : {value: null, units: "rounds"},
        changes,
        speed, raised, strong: !speed && !!modifiers.strong, quickness: speed && !!modifiers.quickness, dash: speed && !!modifiers.dash};
      break;
    }
    case "stun":
      return {key, reference: "status:stunned", retainDuration: true};
    case "entangle":
      statuses = [raised ? "bound" : "entangled"];
      data = {duration: {value: null, units: "rounds"}};
      break;
    case "confusion":
      statuses = raised ? ["distracted", "vulnerable"] : [option === "vulnerable" ? "vulnerable" : "distracted"];
      data = {duration: {value: 1, units: "turns", expiry: "turnEnd"}, expiresWithRecipient: true};
      break;
    case "beast-friend":
    case "disguise":
    case "speak-language":
      data = {duration: {value: key === "beast-friend" && option === "duration" ? 30 : 10, units: "minutes"}};
      break;
    case "mind-link":
      data = {duration: {value: 30, units: "minutes"}};
      break;
    case "intangibility":
    case "scrying":
      data = {};
      break;
    default:
      return null;
  }
  const effect = fantasyEffect(item, key, {duration, tags, ...data});
  if (statuses) effect.statuses = statuses;
  return {key, retainDuration: Object.hasOwn(data, "duration"), data: effect};
}

export const powerKeys = new Set(["protection", "fly", "darksight", "deflection", "invisibility",
  "environmental-protection", "farsight", "blind", "relief", "burrow", "wall-walker"]);
export const libraryEffectKeys = new Set(["entangle", "confusion", "beast-friend", "disguise", "speak-language", "mind-link", "intangibility", "scrying", "stun", "slothspeed", "smite", "boostlower-trait"]);

export const powerOptions = {
  fly: {name: "SwiftFlight", options: [["swift", "SwiftFlight", 5]]},
  darksight: {name: "GreaterDarksight", options: [["greater", "GreaterDarksight", 2]]},
  farsight: {name: "GreaterFarsight", options: [["greater", "GreaterFarsight", 2]]},
  blind: {name: "Strong", options: [["strong", "Strong", 1]]},
  invisibility: {name: "Duration", options: [["minutes", "DurationMinutes", 2]]},
  deflection: {name: "Deflection", options: [["melee", "Melee", 0], ["ranged", "Ranged", 0]]}
};

export const additionalRecipientCosts = new Map([
  ["teleport", 1], ["invisibility", 3], ["wall-walker", 1], ["smite", 1], ["darksight", 1],
  ["burrow", 1], ["intangibility", 3], ["speak-language", 1], ["environmental-protection", 1],
  ["relief", 1], ["empathy", 1], ["farsight", 1], ["warriors-gift", 1], ["protection", 1],
  ["mind-link", 1], ["fly", 2], ["puppet", 2], ["disguise", 1],
  ["deflection", 1], ["arcane-protection", 1], ["detectconceal-arcana", 1], ["plane-shift", 1]
]);

export function weaponDamageRules(context, actor, weapon, companion) {
  if (context.rollType !== "damage" || weapon?.type !== "weapon" || !actor) return;
  const rules = context.attackerRules ??= [];
  // The regular bonus and its upgrade replace one another. Evaluate their
  // condition inside Better Effects for each target, including mixed groups.
  const assassin = findRule(actor, "edge", "assassin");
  const trait = slug(context.skill?.name || weapon.system?.actions?.trait || "");
  const sneak = companion && (!trait || /^(fighting|shooting|athletics|athletics-throwing)$/.test(trait))
    && findRule(actor, "edge", "sneak-attack");
  const edge = sneak || assassin;
  if (edge && !rules.some(r => r.selector === "outgoing-damage" &&
    (r.label === edge.name || (assassin && r.label === assassin.name) || ["assassin", "sneak-attack"].includes(slug(r.label))))) {
    rules.push({label: edge.name, selector: "outgoing-damage", type: "add", value: sneak ? "1d6x" : 2,
      predicate: {op: "any", children: [
        {op: "flag", source: "target", flag: "vulnerable"},
        {op: "flag", source: "roll", flag: "the-drop"},
        ...(context.targetUuids?.length > 1 ? [] : [{op: "flag", source: "roll", flag: "target-is-vulnerable"}])
      ]}});
  }
  const smite = activeFantasyEffects(actor).find(effect => {
    const data = effect.flags[SETTING][FANTASY];
    return data.key === "smite" && data.subject === weapon.id;
  });
  if (smite) {
    const {value: bonus, nativeDamage} = smite.flags[SETTING][FANTASY];
    if (!nativeDamage && !rules.some(r => r.selector === "outgoing-damage" && r.label === smite.name)) {
      rules.push({label: smite.name, selector: "outgoing-damage", type: "add", value: bonus});
    }
    context.magicalDamageBonus = bonus;
  }
}

export function shieldSize(item) {
  return Number(item.system?.parry) >= 2 ? "medium" : Number(item.system?.parry) === 1 ? "light" : null;
}

export function armorInterference(actor, major) {
  return [...(actor.itemTypes?.armor ?? []), ...(actor.itemTypes?.shield ?? [])].some(item => {
    if (!item.isReadied) return false;
    if (item.type === "shield") return shieldSize(item) === "medium";
    const protection = Number(item.system.armor);
    return protection >= 3 || major && protection >= 2;
  });
}

export function doubleShotUses(actor) {
  return findRule(actor, "edge", "improved-double-shot") ? 2 : findRule(actor, "edge", "double-shot") ? 1 : 0;
}
