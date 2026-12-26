import assert from "node:assert/strict";
import test from "node:test";
import {armorInterference, companionItem, powerEffect, addModifier, doubleShotUses} from "../scripts/fantasy-companion-data.mjs";
import {fantasyCastingEntry, fantasyPowerModifiers} from "../scripts/fantasy-companion.mjs";

const power = swid => ({type: "power", name: swid, system: {swid}});
const rule = effect => effect.data.flags["swade-better-setting"].fantasyCompanion;

test("recognizes the official source on compendium and imported items", () => {
  const uuid = "Compendium.swade-fantasy-companion.swade-fc-powers.Item.power";
  assert.equal(companionItem({...power("fly"), uuid}, "swade-fc-powers"), true);
  assert.equal(companionItem({...power("fly"), _stats: {compendiumSource: uuid}}, "swade-fc-powers"), true);
  assert.equal(companionItem({...power("fly"), uuid: "Compendium.swade-core-rules.swade-powers.Item.power"}, "swade-fc-powers"), false);
  const flags = {"swade-better-setting": {powerLibrary: {book: "fantasy", originalUuid: uuid}}};
  assert.equal(companionItem({...power("fly"), flags, _stats: {compendiumSource: "Compendium.world.better-setting-fantasy-powers.Item.power"}}, "swade-fc-powers"), true);
});

test("library casts apply the chosen Confusion status and earned Entangle raise", () => {
  const confused = powerEffect(power("confusion"), {option: "vulnerable"});
  assert.deepEqual(confused.data.statuses, ["vulnerable"]);
  assert.equal(rule(confused).expiresWithRecipient, true);
  assert.deepEqual(powerEffect(power("confusion"), {raised: true}).data.statuses, ["distracted", "vulnerable"]);
  assert.deepEqual(powerEffect(power("entangle")).data.statuses, ["entangled"]);
  const bound = powerEffect(power("entangle"), {raised: true});
  assert.deepEqual(bound.data.statuses, ["bound"]);
  assert.equal(bound.data.duration.value, null);
  assert.equal(bound.retainDuration, true);
});

test("Protection chooses armor on success or Toughness on a raise", () => {
  const normal = powerEffect(power("protection"));
  const raised = powerEffect(power("protection"), {raised: true});
  assert.deepEqual(normal.data.system.changes, [{key: "system.stats.toughness.armor", type: "add", phase: "initial", value: 2}]);
  assert.equal(raised.data.system.changes[0].key, "system.stats.toughness.value");
});

test("Fly, Burrow, and the raised durations keep their own scaling", () => {
  assert.equal(powerEffect(power("fly"), {raised: true, option: "swift"}).data.system.changes[1].value, 48);
  assert.equal(powerEffect(power("fly"), {option: "swift"}).data.system.changes[1].value, 24);
  assert.equal(powerEffect(power("burrow"), {target: {system: {pace: {ground: 7}}}}).data.system.changes[0].value, 4);
  const environmental = powerEffect(power("environmental-protection"), {raised: true});
  assert.equal(environmental.retainDuration, true);
  assert.deepEqual(environmental.data.duration, {units: "hours", value: 8});
});

test("vision effect handles an explicit defense mode and earned raises", () => {
  assert.equal(powerEffect(power("deflection")), null);
  assert.equal(rule(powerEffect(power("deflection"), {option: "ranged"})).against, "ranged");
  assert.equal(rule(powerEffect(power("deflection"), {raised: true})).against, "both");
  assert.equal(rule(powerEffect(power("invisibility"), {raised: true})).value, -6);
  assert.equal(rule(powerEffect(power("blind"), {raised: true, option: "strong"})).strong, true);
  assert.equal(rule(powerEffect(power("darksight"), {option: "greater"})).invisibility, 4);
});

test("Armor Interference excludes stored armor and light shields", () => {
  const armor = {type: "armor", isReadied: true, system: {armor: 2}};
  const shield = {type: "shield", isReadied: true, system: {parry: 1}};
  const actor = {itemTypes: {armor: [armor], shield: [shield]}};
  assert.equal(armorInterference(actor, false), false);
  assert.equal(armorInterference(actor, true), true);
  armor.isReadied = false;
  assert.equal(armorInterference(actor, true), false);
  shield.system.parry = 2;
  assert.equal(armorInterference(actor, false), true);
});

test("the improved Edge supplies two uses, and named roll adjustments can only be applied once", () => {
  const actor = {itemTypes: {edge: [{name: "Double Shot", system: {swid: "double-shot"}}]}};
  assert.equal(doubleShotUses(actor), 1);
  actor.itemTypes.edge.push({name: "Improved Double Shot", system: {swid: "improved-double-shot"}});
  assert.equal(doubleShotUses(actor), 2);
  const result = {value: 0, applied: []};
  addModifier(result, "Deflection", -2);
  addModifier(result, "Deflection", -2);
  assert.equal(result.value, -2);
});

test("official spellcasting pools and per-recipient costs use the installed Companion identifiers", () => {
  globalThis.game = {modules: new Map([["swade-fantasy-companion", {active: true}]]), settings: {get: () => true}};
  try {
    const fromPack = (pack, item) => ({...item, _stats: {
      compendiumSource: `Compendium.swade-fantasy-companion.swade-fc-${pack}.Item.example`
    }});
    const entry = (name, swid) => fantasyCastingEntry(fromPack("edges", {name, system: {swid, isArcaneBackground: true}}));
    assert.deepEqual(entry("Wizard", "wizard-fc"), {name: "Wizard", powerPoints: 15});
    assert.deepEqual(entry("Necromancer", "necromancer"), {name: "Necromancer", powerPoints: 10});
    assert.deepEqual(entry("Warlock/Witch", "warlockwitch"), {name: "Warlock/Witch", powerPoints: 10});
    const modifiers = key => fantasyPowerModifiers(fromPack("powers", power(key)));
    assert.deepEqual(modifiers("fly").map(group => group.options[0].cost), [5, 2]);
    assert.deepEqual(modifiers("teleport")[0].options[2], {id: "3", label: "3 extra recipients", cost: 3});
    assert.equal(modifiers("intangibility")[0].options[2].cost, 9);
    assert.deepEqual(modifiers("slothspeed")[0].options.map(option => option.id), ["sloth", "speed"]);
    assert.deepEqual(modifiers("boostlower-trait")[0].options.map(option => option.id), ["boost", "lower"]);
    assert.deepEqual(fantasyPowerModifiers(power("fly")), []);
  } finally {
    delete globalThis.game;
  }
});
