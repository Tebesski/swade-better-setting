import {searchKey} from "./markdown.mjs";

const fields = {
  rank: "rank", pp: "pp", "power points": "pp", range: "range", duration: "duration", damage: "damage",
  ap: "ap", rof: "rof", "rate of fire": "rof", shots: "shots", "minimum strength": "minStr", "min str": "minStr",
  armor: "armor", armour: "armor", parry: "parry", cover: "cover", bulk: "bulk", "purchase tier": "purchaseTier"
};

const hints = [
  ["templates.region", /\b(?:blast template|cone template|template|difficult (?:ground|terrain)|region)\b/i],
  ["templates.opposition", /\b(?:evades?|evasion|opposed roll|casting result)\b/i],
  ["powers.modifiers", /\bmodifiers?:|\([+−-]\d+(?:\s*\/\s*[+−-]?\d+)*\)/i],
  ["powers.effects", /\b(?:on a raise|with a raise|apply (?:the |an? )?effect)\b/i],
  ["effects.rules", /\b(?:opposed|resistance roll|modifier|penalty|bonus)\b/i],
  ["inventory.bulk", /\bbulk\b/i],
  ["inventory.footprint", /\b(?:footprint|grid size|equipment slot)\b/i],
  ["combat.attachments", /\b(?:attachment|mounting slot|underbarrel)\b/i],
  ["combat.ammunition", /\b(?:ammunition|ammo|magazine|charge pack|shotgun)\b/i],
  ["combat.reach", /\b(?:melee reach|first strike|withdraw from combat)\b/i],
  ["money.purchase-tier", /\b(?:purchase tier|bargain(?:ing)?|upkeep)\b/i],
  ["setting.ancestry-grants", /\b(?:ancestry|(?:start|begin)(?:s)? with (?:a |an |d\d+)|free edge|(?:costs?|spend) two points per die)\b/i],
  ["setting.ancestry-limits", /\b(?:maximum (?:increases|die)|racial maximum|die limit|d12\s*\+\s*\d+)\b/i],
  ["setting.arcane-background", /\b(?:arcane background|starting powers|starting power points)\b/i],
  ["usables.use", /\b(?:charges?|doses?|consum(?:e|ed|able)|recharge)\b/i],
  ["swade.grant", /\b(?:grants? (?:an? |the )?(?:edge|skill|hindrance)|innate skills?)\b/i]
];
const judgment = /\b(?:if the trapping|(?:GM|caster|player) (?:decides?|chooses?|must|determines?)|choose|must be defined|at the table|requires adjudication)\b/i;
const numericStats = new Set(["pp", "ap", "rof", "shots", "armor", "parry", "cover"]);
const statKeys = [...new Set(Object.values(fields))];

export function nativeStats(doc) {
  const system = doc.system ?? {};
  const stats = {};
  for (const field of statKeys) {
    const value = field === "bulk" ? doc.flags?.["swade-grid-inventory"]?.item?.bulk?.value
      : field === "purchaseTier" ? Object.values(doc.flags ?? {}).find(flags => flags?.purchaseTier)?.purchaseTier
      : system[field];
    if ((typeof value === "string" && value) || typeof value === "number") stats[field] = value;
  }
  return stats;
}

export function configuredOptions(doc) {
  const powers = doc.flags?.["swade-better-powers"];
  const template = doc.flags?.["swade-better-templates"]?.automation;
  const charges = doc.system?.charges;
  const actions = Object.values(doc.system?.actions?.additional ?? {});
  const result = {};
  const setting = doc.flags?.["swade-better-setting"];
  const ancestryGrants = setting?.advancementGrants;
  if (doc.type === "ancestry" && (Array.isArray(ancestryGrants) || setting?.advancementLimits)) {
    const summary = ({type, name, options, target, sides, skill, source, native, mode, amount, coreBonus}) => ({
      type, name, target, sides, skill: skill?.name, item: source?.name ?? native?.name, mode, amount, coreBonus,
      ...(Array.isArray(options) && {choices: options.slice(0, 8).map(option => ({
        name: option?.name, grants: Array.isArray(option?.grants) ? option.grants.filter(Boolean).slice(0, 8).map(summary) : undefined
      }))})
    });
    const limits = setting.advancementLimits;
    result.ancestry = {
      grants: Array.isArray(ancestryGrants) ? ancestryGrants.filter(Boolean).slice(0, 12).map(summary) : undefined,
      limits: limits && {...limits, skillLimits: Array.isArray(limits.skillLimits)
        ? limits.skillLimits.filter(Boolean).slice(0, 12).map(({key, name, max}) => ({key, name, max})) : undefined}
    };
  }
  if (doc.system?.isArcaneBackground && setting?.arcaneBackground) {
    const {trait, powers, powerPoints, noPowerPoints} = setting.arcaneBackground;
    result.arcaneBackground = {trait, powers, powerPoints, noPowerPoints};
  }
  if (Array.isArray(powers?.powerModifiers) && powers.powerModifiers.length) {
    result.modifiers = powers.powerModifiers.slice(0, 12).map(modifier => ({
      name: modifier.name,
      options: modifier.options?.slice(0, 6).map(option => ({name: option.label ?? option.name, cost: option.cost})),
      moreOptions: modifier.options?.length > 6 ? modifier.options.length - 6 : undefined
    }));
    if (powers.powerModifiers.length > 12) result.moreModifiers = powers.powerModifiers.length - 12;
  }
  if (template?.enabled) {
    result.template = {
      shapes: template.shapes,
      duration: template.expiration?.enabled ? {amount: template.expiration.amount, unit: template.expiration.unit} : undefined,
      behaviors: template.behaviors?.filter(behavior => behavior.enabled !== false).map(behavior => behavior.type).slice(0, 12)
    };
  }
  if (charges?.hasCharges && Array.isArray(charges.charges)) {
    result.charges = charges.charges.slice(0, 8).map(({name, max, rechargeType}) => ({name, max, rechargeType}));
  }
  if (actions.length) result.actions = actions.slice(0, 8).map(({name, type}) => ({name, type}));
  return Object.keys(result).length ? result : undefined;
}

function sourceFields(excerpt) {
  const stats = new Map();
  for (const line of excerpt.split("\n")) {
    const labeled = line.match(/^\s*\*\*([^*:]+)(?::\*\*|\*\*:?)[ \t]+(.+)$/)
      ?? line.match(/^\s*([^:]+):[ \t]+(.+)$/);
    const key = labeled && searchKey(labeled[1]);
    if (!key || !Object.hasOwn(fields, key)) continue;
    const field = fields[key];
    const value = labeled[2].trim().replace(/^\*\*|\*\*$/g, "").trim();
    const values = stats.get(field) ?? new Set();
    values.add(value);
    stats.set(field, values);
  }
  return Object.fromEntries([...stats].map(([field, values]) => [field, [...values]]));
}

function compareFields(source, current) {
  return Object.entries(source).map(([field, stated]) => {
    const actual = current[field];
    if (stated.length > 1) return {field, stated, current: actual, status: "multiple-source-values"};
    if (actual === undefined) return {field, stated: stated[0], status: "missing-field"};
    const text = stated[0];
    const compact = value => String(value).toLowerCase().replace(/\s+/g, "");
    const same = compact(text) === compact(actual);
    const numeric = numericStats.has(field) && /^[+-]?\d+$/.test(text) && /^[+-]?\d+$/.test(actual);
    const status = same || numeric && Number(text) === Number(actual) ? "matches"
      : numeric || field === "rank" ? "different" : "check-representation";
    return {field, stated: text, current: actual, status};
  });
}

function modifierCosts(points, options) {
  const byName = new Map((options?.modifiers ?? []).map(row => [searchKey(row.name), row]));
  const costs = [];
  const pattern = /^[-*+]\s+\*\*([^*]+?)\s*\(([+−-]?\d+(?:\s*\/\s*[+−-]?\d+)*)(?:\s*PP)?\)\s*:?\*\*/i;
  for (const line of points) {
    const match = pattern.exec(line);
    if (!match) continue;
    const [, name, text] = match;
    const stated = [...new Set(text.split("/").map(value => Number(value.replace("−", "-"))))].sort((a, b) => a - b);
    const modifier = byName.get(searchKey(name));
    const current = [...new Set(modifier?.options?.map(option => option.cost)
      .filter(value => value != null && value !== "" && Number.isFinite(Number(value))).map(Number) ?? [])].sort((a, b) => a - b);
    const status = modifier?.moreOptions || !current.length ? "check-configuration"
      : JSON.stringify(stated) === JSON.stringify(current) ? "matches" : "different";
    costs.push({name, stated, current, status});
    if (costs.length === 12) break;
  }
  return costs;
}

export function previewEntry(passage, inspection, recipes) {
  const source = sourceFields(passage.excerpt);
  const title = searchKey(passage.name);
  const exact = inspection.results.filter(row => searchKey(row.name) === title);
  const current = exact.length === 1 ? exact[0] : null;
  const points = passage.excerpt.split(/\n+/).map(line => line.trim()).filter(Boolean);
  const hintIds = new Set([...(current?.mechanics ?? []), ...hints.filter(([, pattern]) => pattern.test(passage.excerpt)).map(([id]) => id)]);
  const costs = modifierCosts(points, current?.options);
  return {
    ...(current ? {current, comparison: compareFields(source, current.stats)} : {sourceFields: source}),
    ...(!current && {candidates: (exact.length ? exact : inspection.results).slice(0, 8)}),
    capabilities: recipes.filter(recipe => hintIds.has(recipe.id)),
    ...(costs.length && {modifierCosts: costs}),
    reviewExcerpts: points.filter(line => judgment.test(line)).slice(0, 5).map(line => line.slice(0, 300)),
    priorDecisions: inspection.decisions
  };
}
