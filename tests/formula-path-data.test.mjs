import assert from "node:assert/strict";
import test from "node:test";
import {addSystemFormulaData, groupPowerRangeTraits, visitFormulaSchema, visitFormulaValues} from "../scripts/formula-path-data.mjs";

test("power range multiplication groups native trait modifiers without requiring parentheses", () => {
  assert.equal(groupPowerRangeTraits("@spi*2 "), "(@spi)*2 ");
  assert.equal(groupPowerRangeTraits("2 * @attribute.spirit"), "2 * (@attribute.spirit)");
  assert.equal(groupPowerRangeTraits("(@spi)*2"), "(@spi)*2");
  assert.equal(groupPowerRangeTraits("@system.attributes.spirit.die.sides*2"), "@system.attributes.spirit.die.sides*2");
  assert.equal(groupPowerRangeTraits("Touch or Self"), "Touch or Self");
});

test("actor formulas lazily expose prepared scalar data without expanding ordinary roll data", () => {
  let reads = 0;
  const system = {
    get wounds() { reads++; return {value: 2, max: 3}; },
    attributes: {spirit: {die: {sides: 8, modifier: 1}}},
    additionalStats: {sanity: {value: "-2", dtype: "Number"}, note: {value: "Background text"}},
    status: {isStunned: false},
    powerPoints: {"My Arcane Background": {value: 4}, general: {value: 2}}
  };
  const data = addSystemFormulaData({spi: "1d8x+1", wounds: 2}, system);
  assert.deepEqual({...data}, {spi: "1d8x+1", wounds: 2});
  assert.equal(reads, 0);
  assert.equal(data.system.wounds.value, 2);
  assert.equal(data.system.attributes.spirit.die.sides, 8);
  assert.equal(data.system.additionalStats.sanity.value, "-2");
  assert.equal(data.system.additionalStats.note, undefined);
  assert.equal(data.system.status.isStunned, false);
  assert.equal(data.system.powerPoints.general.value, 2);
  assert.equal(data.system.powerPoints["My Arcane Background"], undefined);
  assert.equal(reads, 1);
});

test("catalog discovery lists fields before an actor exists and includes live skill paths", () => {
  class NumberField {}
  class BooleanField {}
  const paths = [];
  const fields = {wounds: {fields: {max: new NumberField()}}, details: {biography: {}}, wildcard: new BooleanField()};
  visitFormulaSchema(fields, {NumberField, BooleanField}, path => paths.push(path));
  visitFormulaValues({skill: {"common-knowledge": "1d6", empty: ""}, pace: 0}, path => paths.push(path));
  assert.deepEqual(paths, ["system.wounds.max", "system.wildcard", "skill.common-knowledge", "pace"]);
});
