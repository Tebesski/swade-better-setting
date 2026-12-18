export const COMPANION = "swade-fantasy-companion";
export const SETTING = "swade-better-setting";
export const EFFECTS = "swade-better-effects";
export const FANTASY = "fantasyCompanion";

export const slug = value => String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export const itemKey = item => slug(item?.system?.swid || item?.name);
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
export function powerEffect(item, {raised = false, option, target, duration = rounds(5)} = {}) {
  const key = itemKey(item);
  const tags = [key];
  let statuses;
  let data;
  switch (key) {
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
      if (item.flags?.[SETTING]?.powerLibrary && option !== "numb") return null;
      data = {duration: hours(1), changes: [add("system.woundsOrFatigue.ignored", raised ? 2 : 1)]};
      break;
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
export const libraryEffectKeys = new Set(["entangle", "confusion", "beast-friend", "disguise", "speak-language", "mind-link", "intangibility", "scrying"]);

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
