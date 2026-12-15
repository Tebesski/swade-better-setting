import {normalizeName} from "./skills.mjs";
import {skillKey} from "./advancement-rules.mjs";

export const initialHistoryId = "initial-history";
const entries = "flags.swade-better-powers.spellcastingEntries";
const pools = "system.powerPoints";
const species = "system.details.species.name";
const savedFields = {skill: "system.die.sides", hindrance: "system.major"};
const documents = {Item: "items", ActiveEffect: "effects"};

export function withAncestrySkillBaselines(actor, record, grants) {
  if (!grants?.size) return record;
  const items = new Map(record.items.map(item => [item._id, item]));
  const added = new Set(record.Item.added);
  for (const skill of actor.itemTypes.skill ?? []) {
    if (!skill.system.isCoreSkill || added.has(skill.id)) continue;
    const grant = grants.get(skillKey(skill));
    if (!grant || !Number.isSafeInteger(grant.baseline) || grant.baseline < 4 || grant.baseline >= grant.sides) continue;
    const changes = items.get(skill.id)?.changes ?? [];
    const die = changes.find(change => change.path === savedFields.skill);
    if (die ? die.before !== grant.sides : skill._source.system.die.sides !== grant.sides) continue;
    // A previous removal may have left the ancestry die in place. Reapplying
    // then records that die as the baseline, or records no change at all.
    const restored = {path: savedFields.skill, before: grant.baseline, after: die?.after ?? grant.sides};
    items.set(skill.id, {_id: skill.id, changes: [...changes.filter(change => change !== die), restored]});
  }
  return {...record, items: [...items.values()]};
}

export function captureAdvance(actor) {
  const {system, flags} = actor._source;
  return {
    items: actor.items.map(item => item.toObject()), effects: actor.effects.map(effect => effect.toObject()),
    attributes: Object.fromEntries(Object.entries(system.attributes).map(([key, value]) => [key, value.die.sides])),
    species: system.details.species.name,
    entries: structuredClone(flags["swade-better-powers"]?.spellcastingEntries ?? {}),
    pools: structuredClone(system.powerPoints ?? {})
  };
}

function sourceChanges(before, after) {
  const added = new Set(after.map(doc => doc._id));
  const original = new Set(before.map(doc => doc._id));
  return {added: after.filter(doc => !original.has(doc._id)).map(doc => doc._id),
    removed: before.filter(doc => !added.has(doc._id))};
}

export function advancementUndo(before, after) {
  const fields = [], items = [];
  const compare = (target, path, from, to) => {
    if (!foundry.utils.equals(from, to)) target.push({path, before: from ?? null, after: to ?? null});
  };
  for (const [key, value] of Object.entries(before.attributes)) {
    compare(fields, `system.attributes.${key}.die.sides`, value, after.attributes[key]);
  }
  compare(fields, species, before.species, after.species);
  const maps = [[entries, before.entries, after.entries], [pools, before.pools, after.pools]];
  for (const [path, previous, current] of maps) {
    for (const key of new Set([...Object.keys(previous), ...Object.keys(current)])) {
      if (!foundry.utils.equals(previous[key], current[key])) {
        fields.push({path, key, before: previous[key] ?? null, after: current[key] ?? null});
      }
    }
  }
  const current = new Map(after.items.map(item => [item._id, item]));
  for (const item of before.items) {
    const next = current.get(item._id), path = savedFields[item.type];
    if (!next || !path) continue;
    const changes = [];
    compare(changes, path, foundry.utils.getProperty(item, path), foundry.utils.getProperty(next, path));
    if (changes.length) items.push({_id: item._id, changes});
  }
  return {items, fields, Item: sourceChanges(before.items, after.items), ActiveEffect: sourceChanges(before.effects, after.effects)};
}

function hasPowerInPool(actor, name) {
  return actor.itemTypes.power.some(power => (power.system.arcane || "general") === name);
}

function undoActorField(actor, change, update, force) {
  const {path, key, before, after} = change;
  const value = foundry.utils.getProperty(actor._source, path);
  const current = (key === undefined ? value : value?.[key]) ?? null;
  if (foundry.utils.equals(current, before)) return true;
  if (path === entries && current && after && !force) {
    const added = new Set((after.sources ?? []).filter(id => !before?.sources?.includes(id)));
    const remaining = (current.sources ?? []).filter(id => !added.has(id));
    if (before || remaining.length || hasPowerInPool(actor, current.arcane)) {
      (update[path] ??= {})[key] = {sources: remaining};
      return true;
    }
  }
  if (path === pools && !before && !force) {
    if (key === "general" || hasPowerInPool(actor, key)) return true;
    // Current PP may have been spent since this advance created the pool.
    if (current?.max === after?.max) {
      (update[path] ??= {})[`-=${key}`] = null;
      return true;
    }
  }
  if (!force && !foundry.utils.equals(current, after)) return false;
  if (key !== undefined) (update[path] ??= {})[before === null ? `-=${key}` : key] = before;
  else update[path] = before;
  return true;
}

export async function revertAdvanceChanges(actor, record, {force = false, ancestrySkillDice} = {}) {
  let conflicts = false;
  for (const type of ["ActiveEffect", "Item"]) {
    const collection = actor[documents[type]];
    const ids = record[type].added.filter(id => collection.has(id));
    if (!ids.length) continue;
    if (type === "Item") {
      // SWADE deletes native grants when their parent is deleted.
      const children = new Set(ids.flatMap(id => collection.get(id).hasGranted ?? []));
      const roots = ids.filter(id => !children.has(id));
      if (roots.length) await actor.deleteEmbeddedDocuments(type, roots, {render: false});
    }
    const remaining = ids.filter(id => collection.has(id));
    if (remaining.length) await actor.deleteEmbeddedDocuments(type, remaining, {render: false});
    if (ids.some(id => collection.has(id))) throw new Error("Could not delete advance documents");
  }
  for (const type of ["Item", "ActiveEffect"]) {
    const collection = actor[documents[type]];
    const data = record[type].removed.filter(doc => !collection.has(doc._id)).filter(doc => {
      if (type === "Item" && doc.type === "ancestry" && actor.ancestry) { conflicts = true; return false; }
      return true;
    });
    if (!data.length) continue;
    const restored = await actor.createEmbeddedDocuments(type, data, {render: false, keepId: true, isItemGrant: true});
    if (data.some(doc => !collection.has(doc._id))) throw new Error("Could not restore advance documents");
    const ensure = game.modules.get("swade-better-powers")?.api?.ensureArcaneBackground;
    if (type === "Item" && ensure) {
      for (const item of restored) if (item.type === "edge" && item.system.isArcaneBackground) await ensure(item);
    }
  }
  const itemUpdates = [];
  for (const {_id, changes} of record.items) {
    const item = actor.items.get(_id), data = {_id};
    if (!item) { conflicts = true; continue; }
    for (const {path, before, after} of changes) {
      const current = foundry.utils.getProperty(item._source, path);
      if (foundry.utils.equals(current, before)) continue;
      const granted = ancestrySkillDice && item.type === "skill" && path === savedFields.skill
        ? ancestrySkillDice.get(skillKey(item)) : undefined;
      if (force || foundry.utils.equals(current, after) || (current === granted && granted > before && granted <= after)) data[path] = before;
      else conflicts = true;
    }
    if (Object.keys(data).length > 1) itemUpdates.push(data);
  }
  if (itemUpdates.length) await actor.updateEmbeddedDocuments("Item", itemUpdates, {render: false});
  const update = {};
  for (const change of record.fields) {
    if (!undoActorField(actor, change, update, force)) conflicts = true;
  }
  if (Object.keys(update).length) await actor.update(update, {render: false});
  return conflicts;
}

export function advanceItemReferences(actor, names) {
  return names.map(name => {
    const key = normalizeName(name);
    const matches = actor.items.filter(item => ["edge", "hindrance", "power"].includes(item.type) &&
      (normalizeName(item.name) === key || item.type === "hindrance" && normalizeName(item.name) === key.replace(/ \((?:major|minor)\)$/i, "")));
    const [item] = matches;
    return matches.length === 1 ? {id: item.id, type: item.type, name, img: item.img} : {name};
  });
}

export const advanceItemReference = item => ({id: item.id, type: item.type, name: item.name, img: item.img,
  ...(item.type === "hindrance" ? {major: !!item.system.isMajor} : {})});

export function legacyAdvanceUndo(actor, entry, initial) {
  const references = entry.items ?? advanceItemReferences(actor, entry.picks ?? []);
  const added = new Set(references.filter(item => item.id).map(item => item.id));
  const fields = [];
  // Older Initial Advance records list the ancestry by name and have no before snapshot.
  if (initial && entry.ancestry && normalizeName(actor.ancestry?.name ?? "") === normalizeName(entry.ancestry)) {
    added.add(actor.ancestry.id);
    const name = actor._source.system.details.species.name;
    if (normalizeName(name) === normalizeName(entry.ancestry)) fields.push({path: species, before: "", after: name});
  }
  return {items: [], fields, Item: {added: [...added], removed: []}, ActiveEffect: {added: [], removed: []}};
}

export function removeAdvancePlan(state, native, id) {
  const initial = id === initialHistoryId;
  const index = initial ? 0 : native.findIndex(entry => entry.id === id);
  if (index < 0 || initial && !state.initial) return null;
  const removed = native.slice(index);
  const custom = new Map(state.history.map(entry => [entry.id, entry]));
  const applied = removed.filter(entry => !entry.planned).toReversed().map(entry => custom.get(entry.id));
  if (initial) applied.push(state.initial);
  const earliestTracked = applied.findLast(entry => entry?.undo);
  return {initial, remaining: native.slice(0, index), ids: new Set(removed.map(entry => entry.id)),
    later: removed.length - Number(!initial), applied: applied.filter(Boolean),
    bankUses: applied.map(entry => entry?.bankUsed).filter(Boolean),
    previousSkillChoice: earliestTracked?.previousSkillChoice};
}
