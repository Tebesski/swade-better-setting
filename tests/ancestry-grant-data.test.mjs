import assert from "node:assert/strict";
import test from "node:test";
import {ancestryEditorGrants, ancestryGrantSelection, chosenAncestrySkillDie, mergeAncestryLimits,
  nativeAncestryGrants} from "../scripts/ancestry-grant-data.mjs";
import {MODULE_ID} from "../scripts/skills.mjs";

test("legacy ancestry grants move to the editor without losing native grant mutations or duplicating them", () => {
  const nativeGrant = {uuid: "Item.fangs", name: "Fangs", img: "fangs.webp", mutation: {system: {damage: "@str+1d6x"}}};
  const existing = {id: "legacy-item-0", type: "item", documentName: "ActiveEffect", source: {name: "Alertness"}};
  const legacy = {system: {grants: [nativeGrant]}, flags: {[MODULE_ID]: {advancementGrants: [existing]}}};
  const rows = ancestryEditorGrants(legacy);
  assert.notEqual(rows[0].id, existing.id);
  assert.deepEqual(rows[0].native, nativeGrant);
  const migrated = {system: {grants: []}, flags: {[MODULE_ID]: {advancementGrants: rows}}};
  assert.deepEqual(nativeAncestryGrants(legacy), [nativeGrant]);
  assert.deepEqual(nativeAncestryGrants(migrated), [nativeGrant]);
  assert.deepEqual(ancestryEditorGrants(migrated), rows);
  assert.deepEqual(ancestryGrantSelection(rows).active, [existing]);
});

test("legacy ancestry caps remain in effect alongside authored limits and choice overrides", () => {
  const limits = {agility: 14, skills: 12, anyOneSkill: 16, skillLimits: [{key: "notice", name: "Notice", max: 16}]};
  const choiceLimit = {id: "vigor", type: "limit", target: "vigor", sides: 16};
  const override = {id: "notice", type: "limit", target: "skill", sides: 18, skill: {key: "notice", name: "Notice"}};
  const choice = {id: "heritage", type: "choice", options: [{id: "a", grants: [choiceLimit, override]}]};
  const legacy = {system: {}, flags: {[MODULE_ID]: {advancementLimits: limits, advancementGrants: [choice]}}};
  const rows = ancestryEditorGrants(legacy);
  assert.deepEqual(ancestryGrantSelection(rows).limits, limits);
  assert.deepEqual(ancestryGrantSelection(rows, {heritage: "a"}).limits, {
    ...limits, vigor: 16, skillLimits: [{key: "notice", name: "Notice", max: 18}]
  });
});

test("ancestry skill choices grant d6 only to selected core skills with the bonus enabled", () => {
  const core = {system: {isCoreSkill: true}}, regular = {system: {isCoreSkill: false}};
  assert.equal(chosenAncestrySkillDie({coreBonus: true}, core), 6);
  assert.equal(chosenAncestrySkillDie({coreBonus: true}, regular), 4);
  assert.equal(chosenAncestrySkillDie({coreBonus: false}, core), 4);
});

test("starting attributes and trait costs come only from the active ancestry option", () => {
  const strength = {id: "strength", type: "attribute", target: "strength", sides: 6};
  const smarts = {id: "smarts", type: "cost", target: "smarts", mode: "adjust", amount: 1};
  const athletics = {id: "athletics", type: "cost", target: "skill", skill: {key: "athletics"}, mode: "fixed", amount: 0};
  const grant = {id: "heritage", type: "choice", options: [{id: "a", grants: [smarts]}, {id: "b", grants: [athletics]}]};
  const optionA = ancestryGrantSelection([strength, grant], {heritage: "a"});
  assert.equal(optionA.attributeStarts.get("strength"), 6);
  assert.equal(optionA.attributeCosts.get("smarts"), smarts);
  assert.equal(optionA.skillCosts.size, 0);
  const optionB = ancestryGrantSelection([strength, grant], {heritage: "b"});
  assert.equal(optionB.attributeStarts.get("strength"), 6);
  assert.equal(optionB.attributeCosts.size, 0);
  assert.equal(optionB.skillCosts.get("athletics"), athletics);
});

test("ancestry choices activate one branch, leaving fixed grants in either build", () => {
  const edge = {id: "edge", type: "item"};
  const skill = {id: "skill", type: "skill", sides: 6};
  const cap = {type: "limit", target: "skill", skill: {key: "notice", name: "Notice"}, sides: 14};
  const choice = {id: "choice", type: "choice", options: [
    {id: "edge-option", grants: [edge]}, {id: "skill-option", grants: [skill, cap]}
  ]};
  const fixed = {id: "fixed", type: "item"};
  const grants = [fixed, choice];
  assert.deepEqual(ancestryGrantSelection(grants, {choice: "missing"}).active, [fixed]);
  assert.equal(ancestryGrantSelection(grants, {}).choices[0].selected, undefined);
  assert.deepEqual(ancestryGrantSelection(grants, {choice: "edge-option"}).active, [fixed, edge]);
  const selected = ancestryGrantSelection(grants, {choice: "skill-option"});
  assert.deepEqual(selected.active, [fixed, skill, cap]);
  assert.deepEqual(mergeAncestryLimits({vigor: 14, skillLimits: [{key: "notice", max: 12}, {key: "stealth", max: 16}]}, selected.limits), {
    vigor: 14, skillLimits: [{key: "notice", name: "Notice", max: 14}, {key: "stealth", max: 16}]
  });
});
