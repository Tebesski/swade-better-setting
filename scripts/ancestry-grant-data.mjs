import {MODULE_ID} from "./skills.mjs";

export const ancestryAttributes = ["agility", "smarts", "spirit", "strength", "vigor"];
export const advancementGrantFlag = "advancementGrants";
export const advancementLimitFlag = "advancementLimits";
const validLimit = sides => Number.isSafeInteger(sides) && sides >= 4 && sides % 2 === 0;

export function nativeAncestryGrants(source) {
  const stored = source.flags?.[MODULE_ID]?.[advancementGrantFlag] ?? [];
  return [...(source.system.grants ?? []), ...stored.filter(row => row.type === "item" && row.native?.uuid).map(row => row.native)];
}

export function linkedAncestryGrant(native, id) {
  return {id, type: "item", documentName: "Item", native};
}

export function ancestryEditorGrants(source) {
  const flags = source.flags?.[MODULE_ID] ?? {};
  const saved = flags[advancementGrantFlag] ?? [];
  const limits = flags[advancementLimitFlag] ?? {};
  const used = new Set(saved.map(row => row.id));
  const id = key => {
    const prefix = `legacy-${key}`;
    let candidate = prefix;
    for (let index = 1; used.has(candidate); index++) candidate = `${prefix}-${index}`;
    used.add(candidate);
    return candidate;
  };
  const rows = [];
  for (const target of [...ancestryAttributes, "skills", "anyOneSkill"]) {
    const sides = limits[target];
    if (validLimit(sides) && (target !== "anyOneSkill" || sides > 12)) {
      rows.push({id: id(target), type: "limit", target, sides});
    }
  }
  for (const [index, {key, name, max}] of (limits.skillLimits ?? []).entries()) {
    if (key && validLimit(max)) rows.push({id: id(`skill-${index}`), type: "limit", target: "skill", skill: {key, name}, sides: max});
  }
  for (const [index, grant] of (source.system.grants ?? []).entries()) rows.push(linkedAncestryGrant(grant, id(`item-${index}`)));
  return [...rows, ...saved];
}

export const chosenAncestrySkillDie = (grant, skill) => grant.coreBonus && skill.system.isCoreSkill ? 6 : 4;

export function ancestryGrantSelection(grants, selected = {}) {
  const choices = [];
  const active = (grants ?? []).flatMap(grant => {
    if (grant.type !== "choice") return grant.native?.uuid ? [] : [grant];
    const option = grant.options.find(option => option.id === selected[grant.id]);
    choices.push({...grant, selected: option?.id});
    return option?.grants ?? [];
  });
  const limits = {};
  const skillLimits = new Map();
  const attributeStarts = new Map(), attributeCosts = new Map(), skillCosts = new Map();
  for (const grant of active) {
    if (grant.type === "limit") {
      if (grant.target === "skill" && grant.skill) {
        skillLimits.set(grant.skill.key, {...grant.skill, max: grant.sides});
      } else if (grant.target && grant.target !== "skill") limits[grant.target] = grant.sides;
    } else if (grant.type === "attribute" && Number.isSafeInteger(grant.sides) && grant.sides >= 4 && grant.sides % 2 === 0) {
      attributeStarts.set(grant.target, Math.max(attributeStarts.get(grant.target) ?? 4, grant.sides));
    } else if (grant.type === "cost" && ["adjust", "fixed"].includes(grant.mode) && Number.isSafeInteger(grant.amount)) {
      if (grant.target === "skill") {
        if (grant.skill) skillCosts.set(grant.skill.key, grant);
      } else attributeCosts.set(grant.target, grant);
    }
  }
  if (skillLimits.size) limits.skillLimits = [...skillLimits.values()];
  return {active, choices, limits, attributeStarts, attributeCosts, skillCosts};
}

export function mergeAncestryLimits(defaults, chosen) {
  const overrides = new Map([...(defaults.skillLimits ?? []), ...(chosen?.skillLimits ?? [])].map(entry => [entry.key, entry]));
  return {...defaults, ...chosen, skillLimits: [...overrides.values()]};
}
