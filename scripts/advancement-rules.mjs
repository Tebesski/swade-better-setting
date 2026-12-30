import {MODULE_ID, normalizeName, slug} from "./skills.mjs";

export const advancementFlag = "characterAdvancement";
export const advancementPath = `flags.${MODULE_ID}.${advancementFlag}`;
export const creationDefaults = {attributes: 5, skills: 12, hindrances: 4, grants: []};

export function isAdvancementDraftUpdate(changes) {
  const keys = Object.keys(changes).filter(key => key !== "_id" && key !== "_stats" && !key.startsWith("_stats."));
  if (keys.length !== 1) return false;
  if (keys[0] === `${advancementPath}.draft`) return true;
  if (keys[0] !== "flags") return false;
  const only = (object, key) => Object.hasOwn(object ?? {}, key) && Object.keys(object).length === 1;
  return only(changes.flags, MODULE_ID) && only(changes.flags[MODULE_ID], advancementFlag)
    && only(changes.flags[MODULE_ID][advancementFlag], "draft");
}

export const rankAt = number => Math.min(4, Math.floor(Math.max(0, number) / 4));
const standardRanks = ["novice", "seasoned", "veteran", "heroic", "legendary"];
export function rankRequirement(value, names = []) {
  const name = normalizeName(value);
  if (/^[0-4]$/.test(name)) return Number(name);
  const index = names.findIndex(rank => normalizeName(rank) === name);
  return index >= 0 ? index : standardRanks.indexOf(name.split(".").at(-1));
}

export const awardSchedules = ["initial", "advance", "both", "everyNth", "onceNth"];

export function grantSlots(rules, number) {
  return rules.grants.filter(grant => {
    const nth = Number(grant.nth);
    switch (grant.when) {
      case "initial": return number === 0;
      case "advance": return number > 0;
      case "both": return true;
      case "everyNth": return number > 0 && Number.isSafeInteger(nth) && nth > 0 && number % nth === 0;
      case "onceNth": return number > 0 && number === nth;
      default: return false;
    }
  }).flatMap(grant => Array.from({length: grant.count}, (_, index) => ({...grant, slot: `${grant.id}-${index}`})));
}

export function awardPowerRank(grant, rank) {
  if (grant.maxRank === "any") return undefined;
  const limit = rankRequirement(grant.maxRank);
  return limit < 0 ? rank : limit;
}
export const traitStep = sides => sides >= 4 ? (sides - 2) / 2 : 0;
export const fromStep = step => step ? step * 2 + 2 : 0;
export const isTraitAward = type => type === "attributeBoost" || type === "skillBoost";

export function boostTrait(row) {
  const value = fromStep(traitStep(row.value) + 1);
  if (!withinAdvancementDieLimit(row, value)) return null;
  return {...row, value, displayDie: projectTraitDie(value, row.baseDie, row.liveDie)};
}

export function projectTraitDie(value, baseDie, liveDie) {
  if (!value) return {sides: 0, modifier: 0};
  const baseSides = Number(baseDie.sides);
  if (value === baseSides) return {sides: Number(liveDie.sides), modifier: Number(liveDie.modifier) || 0};
  const sideBonus = Number(liveDie.sides) - Math.min(12, baseSides);
  const projected = Math.max(4, value + sideBonus);
  return {
    sides: Math.min(12, projected),
    modifier: (Number(liveDie.modifier) || 0) - Math.max(0, baseSides - 12) / 2 + Math.max(0, projected - 12) / 2
  };
}
export const formatTraitDie = ({sides, modifier}) => sides ? `d${sides}${modifier ? (modifier > 0 ? "+" : "") + modifier : ""}` : "—";
export const skillKey = skill => {
  const id = skill.system?.swid;
  return id && !["none", "skill"].includes(id) ? id : slug(skill.name);
};

export function ancestrySkillMaximum(limits, skill) {
  return limits.skillLimits?.find(entry => entry.key === skillKey(skill))?.max || Number(limits.skills) || 12;
}

export function advancementDieLimit(configured, before, bonus = 0) {
  return {max: Math.max(before, configured - Math.max(0, bonus)), allowsOverflow: configured >= 12};
}

export const withinAdvancementDieLimit = (row, value) => Number.isSafeInteger(value) && value >= 0 && value % 2 === 0
  && (value <= row.max || row.allowsOverflow);

export function skillAdvancementDieLimit(limits, skill, before, bonus, choice) {
  const ordinary = ancestrySkillMaximum(limits, skill);
  const normal = advancementDieLimit(ordinary, before, bonus);
  const grant = Number(limits.anyOneSkill);
  if (grant <= ordinary || grant <= 12 || !Number.isSafeInteger(grant) || grant % 2 || choice && choice !== skillKey(skill)) {
    return {...normal, normalMax: normal.max};
  }
  const enhanced = advancementDieLimit(grant, before, bonus);
  return {...(choice ? enhanced : normal), normalMax: normal.max, anyOneMax: enhanced.max};
}

export function traitStepCost(standard, cost) {
  if (!cost) return standard;
  return Math.max(0, cost.mode === "fixed" ? cost.amount : standard + cost.amount);
}

export function skillCost(before, after, linked, cost) {
  const from = traitStep(before), to = traitStep(after), threshold = traitStep(linked || 12);
  const total = Math.max(0, to - from);
  const above = Math.max(0, to - Math.max(from, threshold));
  return (total - above) * traitStepCost(1, cost) + above * traitStepCost(2, cost);
}

export function startingBudget({rules, attributes, skills, hindrances, paidEdges}) {
  const attributeUsed = attributes.reduce((sum, trait) => sum
    + Math.max(0, traitStep(trait.value) - traitStep(trait.base ?? 4)) * traitStepCost(1, trait.cost), 0);
  const skillUsed = skills.reduce((sum, trait) => sum + skillCost(trait.base, trait.value, trait.linked, trait.cost), 0);
  const earned = hindrances.reduce((sum, major) => sum + (major ? 2 : 1), 0);
  const points = Math.min(rules.hindrances, earned);
  const extraAttributes = Math.max(0, attributeUsed - rules.attributes);
  const extraSkills = Math.max(0, skillUsed - rules.skills);
  const hindranceUsed = extraAttributes * 2 + extraSkills + paidEdges * 2;
  return {attributeUsed, skillUsed, extraAttributes, extraSkills, paidEdges, earned, points, hindranceUsed, remaining: points - hindranceUsed};
}

export function canAdvanceAttribute(count, nativeAdvances) {
  const rank = rankAt(count);
  return !nativeAdvances.some(advance => !advance.planned && Number(advance.type) === 3
    && (rank < 4 ? rankAt(advance.sort) === rank : advance.sort === count - 1));
}

export function skillAdvanceCost(skills) {
  return skills.reduce((cost, skill) => cost + (skill.before && skill.before >= (skill.linked || 12) ? 2 : 1), 0);
}

export function fitsGrant(item, grant) {
  return item.type === grant.type && (!grant.categories?.trim() || grant.categories.split(",").some(category =>
    normalizeName(category) === normalizeName(item.system?.category ?? item.facets?.category)));
}

export function unmetEdgeRequirements(requirements, {rank, rankNames, wildcard, attributes, skills, items, ancestry, exclude}) {
  const list = requirements ?? [];
  const unmet = [];
  let group = [], satisfied = false;
  for (const [index, requirement] of list.entries()) {
    const {type, selector, value} = requirement;
    const matches = item => item && (selector === "any" || [item.system?.swid, slug(item.name)].includes(selector));
    const minimum = rankRequirement(value, rankNames);
    const die = Number(String(value).replace(/^d/i, ""));
    const valid = type === "rank" ? minimum >= 0 && rank >= minimum
      : type === "wildCard" ? Boolean(wildcard) === [true, "true", 1, "1"].includes(value)
      : type === "attribute" ? (attributes[selector] ?? 0) >= die
      : type === "skill" ? (skills[selector] ?? 0) >= die
      : type === "ancestry" ? matches(ancestry)
      : ["edge", "hindrance", "power"].includes(type) ? items.some(item => item !== exclude && item.type === type && matches(item)
        && !(type === "edge" && selector === "any" && /arcane/i.test(requirement.label ?? "") && !item.system?.isArcaneBackground))
      : true;
    satisfied ||= valid;
    group.push(requirement);
    if (requirement.combinator !== "or" || index === list.length - 1) {
      if (!satisfied) unmet.push(group);
      group = [];
      satisfied = false;
    }
  }
  return unmet;
}
