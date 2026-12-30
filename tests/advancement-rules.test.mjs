import assert from "node:assert/strict";
import test from "node:test";
import {advancementDieLimit, advancementPath, ancestrySkillMaximum, awardPowerRank, boostTrait, canAdvanceAttribute, creationDefaults, fitsGrant, formatTraitDie, grantSlots, isAdvancementDraftUpdate, projectTraitDie,
  rankAt, skillAdvanceCost, skillAdvancementDieLimit, skillCost, startingBudget, unmetEdgeRequirements, withinAdvancementDieLimit} from "../scripts/advancement-rules.mjs";

test("award schedules keep legacy timing and use numbered advances for recurring and one-off awards", () => {
  const grants = [
    {id: "initial", when: "initial", count: 1}, {id: "later", when: "advance", count: 1},
    {id: "always", when: "both", count: 1}, {id: "recurring", when: "everyNth", nth: 3, count: 2},
    {id: "once", when: "onceNth", nth: 6, count: 1}, {id: "invalid", when: "everyNth", nth: 0, count: 1}
  ];
  const at = number => grantSlots({grants}, number).map(grant => grant.slot);
  assert.deepEqual(at(0), ["initial-0", "always-0"]);
  assert.deepEqual(at(1), ["later-0", "always-0"]);
  assert.deepEqual(at(3), ["later-0", "always-0", "recurring-0", "recurring-1"]);
  assert.deepEqual(at(6), ["later-0", "always-0", "recurring-0", "recurring-1", "once-0"]);
  assert.deepEqual(at(9), at(3));
});

test("power awards can use the actor's rank, a fixed maximum or no rank limit", () => {
  assert.equal(awardPowerRank({maxRank: "actor"}, 1), 1);
  assert.equal(awardPowerRank({maxRank: "0"}, 1), 0);
  assert.equal(awardPowerRank({maxRank: "4"}, 1), 4);
  assert.equal(awardPowerRank({maxRank: "any"}, 1), undefined);
});

test("a trait award adds one step without mutating the paid allocation", () => {
  const skill = {value: 0, baseDie: {sides: 0}, liveDie: {sides: 0}, ...advancementDieLimit(12, 0)};
  assert.equal(boostTrait(skill).value, 4);
  const attribute = {value: 12, baseDie: {sides: 10}, liveDie: {sides: 10}, ...advancementDieLimit(12, 10)};
  assert.equal(formatTraitDie(boostTrait(attribute).displayDie), "d12+1");
  assert.equal(attribute.value, 12);
  assert.equal(boostTrait({...attribute, ...advancementDieLimit(10, 10)}), null);
});

test("only standalone draft updates can skip combat and party recalculations", () => {
  const draft = {id: "initial"};
  const change = {flags: {"swade-better-setting": {characterAdvancement: {draft}}}, _stats: {modifiedTime: 100}};
  assert.equal(isAdvancementDraftUpdate(change), true);
  assert.equal(isAdvancementDraftUpdate({[`${advancementPath}.draft`]: draft, "_stats.modifiedTime": 100}), true);
  assert.equal(isAdvancementDraftUpdate({...change, system: {attributes: {strength: {die: {sides: 6}}}}}), false);
  assert.equal(isAdvancementDraftUpdate({flags: {"swade-better-setting": {characterAdvancement: {draft: null, history: []}}}}), false);
  assert.equal(isAdvancementDraftUpdate({flags: {...change.flags, other: {active: true}}}), false);
});

test("free starting dice are excluded and custom creation costs apply per purchased step", () => {
  const extraPoint = {mode: "adjust", amount: 1};
  const fixed = {mode: "fixed", amount: 3};
  assert.equal(skillCost(6, 10, 8, extraPoint), 5);
  assert.equal(skillCost(6, 10, 8, fixed), 6);
  assert.equal(skillCost(0, 6, 4, {mode: "adjust", amount: -1}), 1);
  const budget = startingBudget({
    rules: creationDefaults, hindrances: [], paidEdges: 0,
    attributes: [{base: 6, value: 6, cost: extraPoint}, {base: 4, value: 8, cost: extraPoint}],
    skills: [{base: 6, value: 6, linked: 4, cost: fixed}, {base: 4, value: 6, linked: 4, cost: fixed}]
  });
  assert.equal(budget.attributeUsed, 4);
  assert.equal(budget.skillUsed, 3);
  assert.equal(budget.hindranceUsed, 0);
});

test("Any one skill grants the higher limit exclusively to the chosen skill", () => {
  const limits = {anyOneSkill: 16};
  const notice = {name: "Notice"};
  const fighting = {name: "Fighting"};
  const available = skillAdvancementDieLimit(limits, notice, 12, 0);
  assert.equal(available.max, 12);
  assert.equal(available.anyOneMax, 16);
  assert.equal(skillAdvancementDieLimit(limits, notice, 12, 0, "notice").max, 16);
  const other = skillAdvancementDieLimit(limits, fighting, 12, 0, "notice");
  assert.equal(other.max, 12);
  assert.equal(other.anyOneMax, undefined);
  assert.equal(skillAdvancementDieLimit({...limits, skills: 18}, notice, 12, 0).anyOneMax, undefined);
});

test("Advancer can step beyond d12 with a warning threshold from the ancestry", () => {
  const ordinary = advancementDieLimit(12, 12);
  assert.equal(withinAdvancementDieLimit(ordinary, 14), true);
  assert.ok(14 > ordinary.max);
  const allowed = advancementDieLimit(14, 12);
  assert.equal(withinAdvancementDieLimit(allowed, 14), true);
  assert.equal(14 > allowed.max, false);
  assert.equal(withinAdvancementDieLimit(allowed, 16), true);
  assert.ok(16 > allowed.max);
  assert.equal(withinAdvancementDieLimit(advancementDieLimit(8, 8), 10), false);
  assert.equal(formatTraitDie(projectTraitDie(16, {sides: 12}, {sides: 12})), "d12+2");
});

test("ancestry skill limits follow the skill ID and preserve the default for other skills", () => {
  const limits = {skills: 10, skillLimits: [{key: "fighting", name: "Fighting", max: 14}, {key: "local-lore", max: 6}]};
  assert.equal(ancestrySkillMaximum(limits, {name: "Renamed", system: {swid: "fighting"}}), 14);
  assert.equal(ancestrySkillMaximum(limits, {name: "Local Lore", system: {swid: "none"}}), 6);
  assert.equal(ancestrySkillMaximum(limits, {name: "Notice"}), 10);
  assert.equal(ancestrySkillMaximum({}, {name: "Notice"}), 12);
});

test("projected dice show ancestry and effect bonuses without changing purchased ratings", () => {
  const base = {sides: 4, modifier: 0};
  const live = {sides: 6, modifier: 1};
  assert.deepEqual(projectTraitDie(4, base, live), {sides: 6, modifier: 1});
  assert.deepEqual(projectTraitDie(6, base, live), {sides: 8, modifier: 1});
  assert.deepEqual(projectTraitDie(12, base, live), {sides: 12, modifier: 2});
  assert.deepEqual(projectTraitDie(8, {sides: 8}, {sides: 8, modifier: -1}), {sides: 8, modifier: -1});
  assert.deepEqual(projectTraitDie(14, {sides: 14}, {sides: 12, modifier: 1}), {sides: 12, modifier: 1});
});

test("initial creation pays for each skill die step at its linked attribute threshold", () => {
  assert.equal(skillCost(0, 8, 6), 4);
  assert.equal(skillCost(4, 8, 6), 3);
  assert.equal(skillCost(4, 6, 6), 1);
  const budget = startingBudget({rules: creationDefaults,
    attributes: [8, 6, 8, 6, 4].map(value => ({value})),
    skills: [{base: 4, value: 8, linked: 6}, {base: 0, value: 4, linked: 4}],
    hindrances: [true, true, false], paidEdges: 1});
  assert.equal(budget.attributeUsed, 6);
  assert.equal(budget.skillUsed, 4);
  assert.equal(budget.extraAttributes, 1);
  assert.equal(budget.extraSkills, 0);
  assert.equal(budget.paidEdges, 1);
  assert.equal(budget.points, 4);
  assert.equal(budget.hindranceUsed, 4);
  assert.equal(budget.remaining, 0);
});

test("advances enforce SWADE's skill alternatives and Rank boundaries", () => {
  assert.deepEqual([0, 3, 4, 8, 12, 16, 22].map(rankAt), [0, 0, 1, 2, 3, 4, 4]);
  assert.equal(skillAdvanceCost([{before: 0, linked: 4}, {before: 4, linked: 6}]), 2);
  assert.equal(skillAdvanceCost([{before: 6, linked: 6}]), 2);
  assert.equal(skillAdvanceCost([{before: 6, linked: 6}, {before: 4, linked: 6}]), 3);
  const earlier = [{type: 3, sort: 1}, {type: 3, sort: 5, planned: true}, {type: 3, sort: 16}];
  assert.equal(canAdvanceAttribute(2, earlier), false);
  assert.equal(canAdvanceAttribute(5, earlier), true);
  assert.equal(canAdvanceAttribute(17, earlier), false);
  assert.equal(canAdvanceAttribute(18, earlier), true);
});

test("structured prerequisites honor alternative traits and grant category filters", () => {
  const edge = {type: "edge", name: "Field Medic", system: {category: "Professional"}};
  assert.equal(fitsGrant(edge, {type: "edge", categories: "Background, professional"}), true);
  assert.equal(fitsGrant(edge, {type: "edge", categories: "Combat"}), false);
  const requirements = [{type: "rank", value: "SWADE.Ranks.Seasoned"}, {type: "skill", selector: "healing", value: "d8", combinator: "or"},
    {type: "attribute", selector: "smarts", value: 8}];
  const build = {rank: 1, attributes: {smarts: 8}, skills: {healing: 6}, items: []};
  assert.deepEqual(unmetEdgeRequirements(requirements, build), []);
  assert.deepEqual(unmetEdgeRequirements(requirements, {...build, rank: 0}), [requirements.slice(0, 1)]);
  assert.deepEqual(unmetEdgeRequirements(requirements, {...build, attributes: {smarts: 6}}), [requirements.slice(1)]);
  assert.deepEqual(unmetEdgeRequirements(requirements, {...build, rank: 0, attributes: {smarts: 6}}),
    [requirements.slice(0, 1), requirements.slice(1)]);
});
