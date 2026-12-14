import assert from "node:assert/strict";
import test from "node:test";
import {canAdvanceAttribute, creationDefaults, fitsGrant, projectTraitDie, rankAt, skillAdvanceCost,
  skillCost, startingBudget, unmetEdgeRequirements} from "../scripts/advancement-rules.mjs";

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
