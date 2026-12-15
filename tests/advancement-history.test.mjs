import assert from "node:assert/strict";
import {isDeepStrictEqual} from "node:util";
import test from "node:test";
import {advancementUndo, initialHistoryId, legacyAdvanceUndo, removeAdvancePlan, revertAdvanceChanges,
  withAncestrySkillBaselines} from "../scripts/advancement-history.mjs";

test("removing an earlier advance unwinds tracked entries in reverse order, including the initial build", () => {
  const native = [{id: "old"}, {id: "first"}, {id: "second"}, {id: "plan", planned: true}];
  const choice = {key: "notice"};
  const state = {initial: {undo: ["build", "ancestry"]}, history: [
    {id: "first", undo: ["first undo"], previousSkillChoice: null},
    {id: "second", undo: ["second undo"], previousSkillChoice: choice, bankUsed: "first"}
  ]};
  const earlier = removeAdvancePlan(state, native, "first");
  assert.equal(earlier.later, 2);
  assert.deepEqual(earlier.remaining, [native[0]]);
  assert.deepEqual(earlier.applied.flatMap(entry => entry.undo), ["second undo", "first undo"]);
  assert.deepEqual(earlier.bankUses, ["first"]);
  assert.equal(earlier.previousSkillChoice, null);
  const initial = removeAdvancePlan(state, native, initialHistoryId);
  assert.equal(initial.later, 4);
  assert.deepEqual(initial.applied.flatMap(entry => entry.undo), ["second undo", "first undo", "build", "ancestry"]);
  assert.deepEqual(removeAdvancePlan(state, native, "plan").applied, []);
});

test("legacy removal uses recorded picks and leaves ambiguous or unrelated items alone", () => {
  const ancestry = {id: "ancestry", name: "Dwarf", type: "ancestry"};
  const actor = {ancestry, _source: {system: {details: {species: {name: "Dwarf"}}}}, items: [ancestry,
    {id: "edge", name: "Acrobat", type: "edge"}, {id: "hindrance", name: "Outsider", type: "hindrance"},
    {id: "duplicate1", name: "Alertness", type: "edge"}, {id: "duplicate2", name: "Alertness", type: "edge"},
    {id: "gear", name: "Torch", type: "gear"}]};
  const state = {initial: {ancestry: "Dwarf", picks: ["Outsider (Minor)", "Alertness"]},
    history: [{id: "first", picks: ["Acrobat"]}]};
  const removal = removeAdvancePlan(state, [{id: "first"}], initialHistoryId);
  const [first, initial] = removal.applied.map(entry => legacyAdvanceUndo(actor, entry, entry === state.initial));
  assert.deepEqual(first.Item.added, ["edge"]);
  assert.deepEqual(initial.Item.added, ["hindrance", "ancestry"]);
  assert.deepEqual(initial.fields, [{path: "system.details.species.name", before: "", after: "Dwarf"}]);
});

test("removing an ancestry clears a retained core skill grant across repeated Initial Advances", () => {
  const path = "system.die.sides";
  const notice = {id: "notice", name: "Notice", system: {isCoreSkill: true, swid: "notice"}, _source: {system: {die: {sides: 6}}}};
  const actor = {itemTypes: {skill: [notice]}};
  const grants = new Map([["notice", {sides: 6, baseline: 4}]]);
  const build = {items: [], Item: {added: []}};
  assert.deepEqual(withAncestrySkillBaselines(actor, build, grants).items,
    [{_id: "notice", changes: [{path, before: 4, after: 6}]}]);
  const repeated = {...build, items: [{_id: "notice", changes: [{path, before: 6, after: 14}]}]};
  assert.deepEqual(withAncestrySkillBaselines(actor, repeated, grants).items,
    [{_id: "notice", changes: [{path, before: 4, after: 14}]}]);
  assert.equal(repeated.items[0].changes[0].before, 6);
  const manuallyRaised = {...build, items: [{_id: "notice", changes: [{path, before: 8, after: 14}]}]};
  assert.deepEqual(withAncestrySkillBaselines(actor, manuallyRaised, grants), manuallyRaised);
  notice.system.isCoreSkill = false;
  assert.deepEqual(withAncestrySkillBaselines(actor, build, grants), build);
});

test("undo tracks embedded document IDs and preserves stat edits made after the advance", async t => {
  const previousGlobals = {foundry: globalThis.foundry, game: globalThis.game};
  t.after(() => Object.assign(globalThis, previousGlobals));
  const getProperty = (object, path) => path.split(".").reduce((node, key) => node?.[key], object);
  globalThis.foundry = {utils: {equals: isDeepStrictEqual, getProperty}};
  globalThis.game = {modules: new Map()};
  const document = (id, type, system = {}) => ({_id: id, type, system});
  const prior = {attributes: {vigor: 4, smarts: 6}, entries: {}, pools: {},
    items: [document("notice", "skill", {die: {sides: 4}}), document("oath", "hindrance")], effects: [], species: ""};
  const gained = {attributes: {vigor: 6, smarts: 8}, entries: {arcane: {arcane: "Arcane", sources: ["edge"]}},
    pools: {Arcane: {max: 10, value: 10}}, items: [{...document("notice", "skill", {die: {sides: 12}}), name: "Notice"},
      document("edge", "edge"), document("power", "power")], effects: [document("effect", "base")], species: ""};
  const record = advancementUndo(prior, gained);
  const toMap = sources => new Map(sources.map(source => [source._id, {...source, _source: source}]));
  const updates = [];
  const collections = {Item: toMap(gained.items), ActiveEffect: toMap(gained.effects)};
  // The player returned Notice to its ancestry-granted d6 before removing the advance.
  collections.Item.get("notice")._source.system.die.sides = 6;
  const actor = {
    items: collections.Item, effects: collections.ActiveEffect, itemTypes: {power: []},
    _source: {system: {powerPoints: {Arcane: {max: 10, value: 6}}, attributes: {vigor: {die: {sides: 6}}, smarts: {die: {sides: 10}}}},
      flags: {"swade-better-powers": {spellcastingEntries: gained.entries}}},
    async deleteEmbeddedDocuments(type, ids, operation) {
      operation.parent = this; // Foundry adds the parent to embedded operations in place.
      for (const id of ids) collections[type].delete(id);
    },
    async createEmbeddedDocuments(type, sources) {
      const additions = toMap(sources);
      for (const [id, source] of additions) collections[type].set(id, source);
      return [...additions.values()];
    },
    async updateEmbeddedDocuments(_type, updatesToApply) { updates.push(...updatesToApply); },
    async update(update, operation) {
      assert.equal(operation.parent, undefined);
      updates.push(update);
    }
  };
  assert.equal(await revertAdvanceChanges(actor, record, {ancestrySkillDice: new Map([["notice", 6]])}), true);
  assert.deepEqual([...actor.items.keys()], ["notice", "oath"]);
  assert.equal(actor.effects.size, 0);
  assert.deepEqual(updates, [{_id: "notice", "system.die.sides": 4}, {
    "system.attributes.vigor.die.sides": 4,
    "flags.swade-better-powers.spellcastingEntries": {"-=arcane": null},
    "system.powerPoints": {"-=Arcane": null}
  }]);
});
