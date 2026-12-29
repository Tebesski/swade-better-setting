import assert from "node:assert/strict";
import test from "node:test";
import {DEFAULT_RULES, MATERIAL_GROUPS, objectDamage, objectLimits, objectStats} from "../scripts/object-integrity.mjs";

test("quality changes Integrity while Hardness and existing wear stay fixed", () => {
  const steel = {hardness: 8, integrity: 3};
  assert.deepEqual(objectStats(steel, "masterwork", 2),
    {hardness: 8, max: 5, current: 3, loss: 2, condition: "functional", penalty: 0});
  assert.equal(objectStats(steel, "cheap", 2).condition, "broken");
  assert.equal(objectStats({hardness: 2, integrity: 1}, "crude").max, 1);
  assert.equal(MATERIAL_GROUPS.flatMap(group => group[2]).length, 22);
});

test("all printed Integrity thresholds resolve in severity order", () => {
  const table = [[1, 1], [1, 1], [1, 2], [2, 3], [3, 4], [3, 4], [4, 5], [4, 6], [5, 6], [5, 7]];
  for (const [index, [damaged, compromised]] of table.entries()) {
    const integrity = index + 1;
    for (let loss = 0; loss <= integrity; loss++) {
      const expected = loss === integrity ? "broken" : loss >= compromised ? "compromised" : loss >= damaged ? "damaged" : "functional";
      assert.equal(objectStats({hardness: 8, integrity}, "standard", loss).condition, expected);
    }
  }
});

test("a tie chips the object and two or more raises still do only two Integrity damage", () => {
  assert.deepEqual([7, 8, 11, 12, 20].map(damage => objectDamage(damage, 8).loss), [0, 1, 1, 2, 2]);
  const custom = {...DEFAULT_RULES, damagePerRaise: 3, hitLoss: 2, raiseLoss: 3};
  assert.equal(objectDamage(11, 8, custom).loss, 3);
});

test("effect-adjusted limits preserve existing wear and drive the damage preview", () => {
  const steel = {hardness: 8, integrity: 3};
  const base = objectLimits(steel, "masterwork");
  const adjusted = {max: base.max + 1, hardness: base.hardness + 2};
  const before = objectStats(steel, "masterwork", 2, undefined, undefined, adjusted);
  const hit = objectDamage(10, before.hardness);
  const after = objectStats(steel, "masterwork", before.loss + hit.loss, undefined, undefined, before);
  assert.equal(objectDamage(9, before.hardness).loss, 0);
  assert.deepEqual([before.current, after.current, after.max, after.condition], [4, 3, 6, "damaged"]);
  assert.equal(objectStats(steel, "masterwork", after.loss).current, 2);
});
