import {normalizeName} from "./skills.mjs";
import {rankRequirement} from "./advancement-rules.mjs";

export const EFFECT_TEMPLATE = "swade-better-effects.effect";
const EFFECTS = "swade-better-effects";
const GRID = "swade-grid-inventory";
export const GEAR_TYPES = ["weapon", "armor", "shield", "gear", "consumable", GRID + ".container", "swade-better-money.money"];

export function parseBulkBound(value) {
  const text = value.trim().toUpperCase();
  if (text === "L" || text === "0.1") return 0.1;
  if (!/^\d+$/.test(text)) return null;
  const bound = Number(text);
  return Number.isSafeInteger(bound) ? bound : null;
}
const STATS = {
  edge: ["category", "requirements"],
  hindrance: ["severity", "major"],
  ability: ["subtype"],
  gear: ["category", "price", "weight", "locations", "isHeavyArmor", "isNaturalArmor", "minStr", "damage", "isHeavyWeapon",
    "range", "rangeType", "ap", "parry", "rof", "reloadType"],
  power: ["rank", "range", "duration", "damage", "ap", "pp", "templates"],
  action: ["actions.trait", "actions.additional"]
};
export function browserIndexFields(kind) {
  return ["type", `flags.${EFFECTS}.tags`, `flags.${EFFECTS}.excludedTags`,
    ...(kind === "gear" ? [`flags.${GRID}.item.bulk.value`, `flags.${GRID}.naturalWeapon`, "flags.swade-better-money.purchaseTier"] : []),
    ...(kind === "power" ? ["flags.swade-better-templates.automation.shapes", "flags.swade-better-templates.templates"] : []),
    ...(kind === "effect" ? ["effects._id", "effects.name", "effects.img", "effects.type", "effects.statuses", `effects.flags.${EFFECTS}.tags`,
      `flags.${EFFECTS}.scratch`, "flags.swade-better-templates.scratch"] : []),
    ...(STATS[kind] ?? []).map(field => "system." + field)];
}

export const typeMatches = (record, kind) => kind === "gear" ? GEAR_TYPES.includes(record.type)
  : kind === "ability" ? record.type === kind && (!record.system?.subtype || record.system.subtype === "special")
    : record.type === kind;
const number = (value, fallback = null) => value == null || String(value).trim() === "" || !Number.isFinite(Number(value))
  ? fallback : Number(value);
const yn = value => value ? "yes" : "no";
const list = value => Array.isArray(value) ? value : value instanceof Set ? [...value] : typeof value === "string" ? value.split(",") : [];
const flagKey = value => normalizeName(value).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const values = value => Object.entries(value ?? {}).filter(([, enabled]) => enabled).map(([key]) => key);

function tierFor(record, price, tiers) {
  const assigned = record.flags?.["swade-better-money"]?.purchaseTier;
  if (assigned != null) return assigned;
  if (!price) return "";
  let closest, covering;
  for (const tier of tiers) {
    const distance = Math.abs(price - tier.mean);
    if (!closest || distance < closest.distance) closest = {id: tier.id, distance};
    if (price >= tier.min && price <= tier.max && (!covering || distance < covering.distance)) covering = {id: tier.id, distance};
  }
  return covering?.id ?? closest?.id ?? "";
}

function browseBulk(record, weightUnit) {
  const value = record.flags?.[GRID]?.item?.bulk?.value;
  if (record.type === "weapon" && record.flags?.[GRID]?.naturalWeapon || ["—", "-"].includes(value)) return 0;
  if (/^l$/i.test(value ?? "")) return 0.1;
  const pounds = Math.max(0, number(record.system?.weight, 0)) * (weightUnit === "metric" ? 2.20462262185 : 1);
  return number(value, pounds < 0.1 ? 0 : pounds < 5 ? 0.1 : Math.ceil(pounds / 10));
}

export function itemFacets(record, kind, {tiers = [], bulkValue, weightUnit, reachFromFlags, rankNames = [],
  normalizeFlags = tags => tags.map(flagKey).filter(Boolean)} = {}) {
  const system = record.system ?? {};
  const flags = record.flags?.[EFFECTS] ?? {};
  const blocked = new Set(normalizeFlags(list(flags.excludedTags)));
  const tags = normalizeFlags([...list(flags.tags), ...list(record.statuses)]).filter(flag => !blocked.has(flag));
  const facets = {flag: tags, type: record.type};
  if (kind === "edge") {
    const requirements = system.requirements;
    const ranks = typeof requirements?.value === "string" ? requirements.value.split(",")
      : Object.values(requirements ?? {}).filter(requirement => requirement?.type === "rank").map(requirement => requirement.value);
    const highest = ranks.reduce((rank, value) => Math.max(rank, rankRequirement(value, rankNames)), -1);
    Object.assign(facets, {category: system.category, edgeRank: highest < 0 ? null : highest});
  }
  if (kind === "hindrance") facets.severity = system.severity ?? (system.major ? "major" : "minor");
  if (kind === "action") facets.trait = [...new Set([system.actions?.trait, ...Object.values(system.actions?.additional ?? {})
    .map(action => action?.override)].map(value => value?.trim()).filter(Boolean))];
  if (kind === "power") Object.assign(facets, {
    rank: normalizeName(system.rank), powerRank: rankRequirement(system.rank, rankNames),
    range: system.range, duration: system.duration, damage: system.damage,
    ap: number(system.ap, 0), pp: number(system.pp, 0),
    template: [...new Set([...values(system.templates), ...values(record.flags?.["swade-better-templates"]?.templates),
      ...list(record.flags?.["swade-better-templates"]?.automation?.shapes)])]
  });
  if (kind === "gear") {
    const price = number(system.price, 0), grid = record.flags?.[GRID] ?? {};
    const weapon = record.type === "weapon", armor = record.type === "armor";
    Object.assign(facets, {category: system.category, price, tier: tierFor(record, price, tiers),
      bulk: bulkValue?.(record) ?? browseBulk(record, weightUnit)});
    if (weapon || armor || record.type === "shield") {
      const minimum = normalizeName(system.minStr).replace(/\s+/g, "");
      facets.minStr = /^\d/.test(minimum) ? `d${minimum}` : minimum || "none";
    }
    if (armor) Object.assign(facets, {location: values(system.locations), heavyArmor: yn(system.isHeavyArmor), natural: yn(system.isNaturalArmor)});
    const reach = weapon && Number(system.rangeType) !== 1 ? reachFromFlags?.(tags) : null;
    const range = reach == null ? system.range : [system.range, `Reach ${reach}`].filter(Boolean);
    if (weapon) Object.assign(facets, {damage: system.damage, range, ap: number(system.ap, 0),
      rangeType: String(system.rangeType ?? 2), rof: number(system.rof, 1), parry: number(system.parry, 0),
      reload: system.reloadType ?? "none", heavyWeapon: yn(system.isHeavyWeapon), natural: yn(grid.naturalWeapon || tags.includes("natural-weapon"))});
  }
  return facets;
}

export function matchesItemFacet(facets, field, filter) {
  const value = facets[field.key];
  if (field.key === "edgeRank" || field.key === "powerRank") return value == null || value <= Number(filter);
  if (field.mode === "number" || field.mode === "bulk") {
    return value != null && (filter.min == null || value >= filter.min) && (filter.max == null || value <= filter.max);
  }
  const entries = (Array.isArray(value) ? value : [value]).map(normalizeName);
  if (field.mode === "text") return entries.some(entry => entry.replace(/\s/g, "").includes(filter.replace(/\s/g, "")));
  if (field.mode === "flags") return filter.every(flag => entries.includes(flag));
  return entries.includes(filter);
}
