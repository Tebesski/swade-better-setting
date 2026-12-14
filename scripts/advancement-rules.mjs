import {normalizeName, slug} from "./skills.mjs";

export const creationDefaults = {attributes: 5, skills: 12, hindrances: 4, grants: []};
export const rankAt = number => Math.min(4, Math.floor(Math.max(0, number) / 4));
const standardRanks = ["novice", "seasoned", "veteran", "heroic", "legendary"];
export function rankRequirement(value, names = []) {
  const name = normalizeName(value);
  if (/^[0-4]$/.test(name)) return Number(name);
  const index = names.findIndex(rank => normalizeName(rank) === name);
  return index >= 0 ? index : standardRanks.indexOf(name.split(".").at(-1));
}
export const traitStep = sides => sides >= 4 ? (sides - 2) / 2 : 0;
export const fromStep = step => step ? step * 2 + 2 : 0;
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

export function skillCost(before, after, linked) {
  const from = traitStep(before), to = traitStep(after), threshold = traitStep(linked || 12);
  return Math.max(0, to - from) + Math.max(0, to - Math.max(from, threshold));
}

export function startingBudget({rules, attributes, skills, hindrances, paidEdges}) {
  const attributeUsed = attributes.reduce((sum, trait) => sum + traitStep(trait.value) - traitStep(4), 0);
  const skillUsed = skills.reduce((sum, trait) => sum + skillCost(trait.base, trait.value, trait.linked), 0);
  const points = Math.min(rules.hindrances, hindrances.reduce((sum, major) => sum + (major ? 2 : 1), 0));
  const extraAttributes = Math.max(0, attributeUsed - rules.attributes);
  const extraSkills = Math.max(0, skillUsed - rules.skills);
  const hindranceUsed = extraAttributes * 2 + extraSkills + paidEdges * 2;
  return {attributeUsed, skillUsed, extraAttributes, extraSkills, paidEdges, points, hindranceUsed, remaining: points - hindranceUsed};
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

export function unmetEdgeRequirements(requirements, {rank, rankNames, wildcard, attributes, skills, items, ancestry}) {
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
      : ["edge", "hindrance", "power"].includes(type) ? items.some(item => item.type === type && matches(item)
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
