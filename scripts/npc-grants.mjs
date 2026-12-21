import {ancestryGrantSelection, chosenAncestrySkillDie} from "./ancestry-grant-data.mjs";
import {skillData, slug} from "./skills.mjs";

// The NPC builder uses starting traits as floors for its archetype. PC point
// costs and advancement ceilings do not spend points or reduce NPC traits.
export function startingDie(die = {sides: 4}, minimum = 4) {
  const sides = Math.max(die.sides, minimum);
  return {sides: Math.min(12, sides), modifier: (die.modifier ?? 0) + Math.max(0, (sides - 12) / 2)};
}

export async function npcStartingGrants(grants, choose, idFactory) {
  const selected = {};
  for (const grant of grants ?? []) {
    if (grant.type !== "choice") continue;
    const option = await choose(grant);
    if (!option) return null;
    selected[grant.id] = option.id;
  }
  const {active, attributeStarts} = ancestryGrantSelection(grants, selected);
  const items = [], effects = [], pickedSkills = new Set();
  let incomplete = false;
  for (const grant of active) {
    if (!["item", "skill", "chooseEdge", "chooseSkill"].includes(grant.type)) continue;
    const pick = grant.type === "chooseEdge" || grant.type === "chooseSkill";
    const source = pick ? await choose(grant, pickedSkills)
      : grant.type === "skill" ? grant.skill?.source : grant.source;
    if (!source) {
      if (pick) return null;
      incomplete = true;
      continue;
    }
    const data = skillData(source);
    data._id = idFactory();
    if (grant.documentName === "ActiveEffect") {
      effects.push({...data, transfer: false, origin: null});
      continue;
    }
    if (!data.system || data.type === "ancestry") { incomplete = true; continue; }
    if (data.type === "skill") {
      if (pick) pickedSkills.add(data.system.swid || slug(data.name));
      const sides = pick ? chosenAncestrySkillDie(grant, data) : grant.sides;
      if (sides) data.system.die = startingDie({sides, modifier: data.system.die?.modifier ?? 0});
    }
    items.push({data, uuid: grant.uuid ?? source.uuid});
  }
  return {attributeStarts, items, effects, incomplete};
}
