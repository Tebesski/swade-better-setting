import assert from "node:assert/strict";
import test from "node:test";
import {bruiseRecoveryInterval, dueBruiseLevels, recordBruise, trackedBruises, treatBruises} from "../scripts/bumps-and-bruises.mjs";

test("recovers one tracked level every four world hours", () => {
  const entry = {levels: 2, since: 10};
  const fast = bruiseRecoveryInterval();
  assert.equal(fast, 14400);
  assert.equal(dueBruiseLevels(entry, 3, 14409, fast), 0);
  assert.equal(dueBruiseLevels(entry, 3, 14410, fast), 1);
  assert.equal(dueBruiseLevels(entry, 3, 99999, fast), 2);
  assert.equal(dueBruiseLevels(entry, 1, 99999, fast), 1);
});

test("tracks an existing or new bruise and restricts Healing to the tracked Fatigue and a single attempt", async () => {
  const scope = "swade-better-setting";
  globalThis.game = {time: {worldTime: 50}, user: {isGM: false}};
  const actor = {uuid: "Actor.patient", isOwner: true, system: {fatigue: {value: 1, max: 3}},
    flags: {[scope]: {}}, effects: [],
    createEmbeddedDocuments: async (_type, [source]) => {
      actor.effects.push({...source, delete: async () => { actor.effects.pop(); }});
    },
    update: async data => {
      actor.system.fatigue.value = data["system.fatigue.value"];
      if (Object.hasOwn(data, `flags.${scope}.-=bumpsAndBruises`)) delete actor.flags[scope].bumpsAndBruises;
      else actor.flags[scope].bumpsAndBruises = data[`flags.${scope}.bumpsAndBruises`];
    }};
  assert.equal(await recordBruise(actor), true);
  assert.equal(actor.system.fatigue.value, 2);
  assert.equal(actor.effects[0].duration.value, 4);
  assert.equal(actor.effects[0].start.time, 50);
  assert.equal(await treatBruises(actor, "Actor.healer", 0), 0);
  assert.equal(await treatBruises(actor, "Actor.healer", 2), false);
  assert.equal(await treatBruises(actor, "Actor.otherHealer", 2), 1);
  assert.equal(actor.system.fatigue.value, 1);
  assert.equal(actor.effects.length, 0);
  assert.equal(await recordBruise(actor, {existing: true}), true);
  assert.equal(await recordBruise(actor, {existing: true}), false);
  assert.equal(actor.system.fatigue.value, 1);
  assert.deepEqual(trackedBruises(actor), {levels: 1, healers: []});
});
