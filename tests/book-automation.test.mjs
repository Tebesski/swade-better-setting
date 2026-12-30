import assert from "node:assert/strict";
import test from "node:test";
import {preferBookGroups, preferredBookRows} from "../scripts/compendium-sources.mjs";
import {readPackIndexes} from "../scripts/bestiary-catalog.mjs";
import {bookPowerDefaults} from "../scripts/power-library-data.mjs";
import {powerBook, powerEffect, weaponDamageRules} from "../scripts/fantasy-companion-data.mjs";
import {registerFantasyCompanion} from "../scripts/fantasy-companion.mjs";

test("Smite applies power flags and cast trappings to its chosen weapon while active", t => {
  const hooks = new Map();
  const previous = {game: globalThis.game, Hooks: globalThis.Hooks};
  t.after(() => Object.assign(globalThis, previous));
  const spell = power("smite");
  globalThis.Hooks = {on: (hook, listener) => hooks.set(hook, listener)};
  globalThis.game = {modules: new Map([["swade-better-effects", {api: {getFlags: (item, _token, {powerTrappings}) => {
    assert.equal(item, spell);
    return ["smite", ...(powerTrappings ?? []).map(name => `trapping-${name}`)];
  }}}]])};
  registerFantasyCompanion();
  const actor = {effects: []};
  const weapon = {type: "weapon", id: "sword", actor};
  const {data} = powerEffect(spell, {target: {items: new Map([[weapon.id, weapon]])}, subject: weapon.id});
  const effect = {...data, active: true};
  actor.effects.push(effect);
  const apply = trappings => hooks.get("swadeBetterPowersPrepareAppliedEffect")(spell, {trappings: {power: trappings}}, data);
  const flags = item => {
    const result = [];
    hooks.get("swadeBetterEffectsAutomaticFlags")(item, result);
    return result;
  };
  apply(["holy"]);
  assert.deepEqual(flags(weapon), ["smite", "trapping-holy", "holy"]);
  assert.deepEqual(flags({...weapon, id: "axe"}), []);
  apply(["fire"]);
  assert.deepEqual(flags(weapon), ["smite", "trapping-fire", "fire"]);
  effect.active = false;
  assert.deepEqual(flags(weapon), []);
});

test("Sneak Attack replaces Assassin once, and Smite follows its selected weapon", () => {
  const actor = {itemTypes: {edge: [{name: "Assassin", system: {swid: "assassin"}},
    {name: "Sneak Attack", system: {swid: "sneak-attack"}}]}, effects: []};
  const weapon = {type: "weapon", id: "sword", system: {actions: {trait: "Fighting"}}};
  const {data} = powerEffect(power("smite"), {target: {items: new Map([["sword", weapon]])}, subject: "sword"});
  actor.effects.push({...data, active: true});
  const context = {rollType: "damage", targetUuids: ["a", "b"]};
  for (let i = 0; i < 2; i++) weaponDamageRules(context, actor, weapon, true);
  assert.deepEqual(context.attackerRules.map(r => r.value), ["1d6x", 2]);
  assert.equal(context.magicalDamageBonus, 2);
  assert.equal(context.attackerRules[0].predicate.children.length, 2);
  for (const companion of [true, false]) {
    const other = {rollType: "damage", skill: {name: companion ? "Spellcasting" : "Fighting"}};
    weaponDamageRules(other, actor, {...weapon, id: "other"}, companion);
    assert.deepEqual(other.attackerRules.map(r => r.value), [2]);
  }
});

test("native Smite records its magical bonus without adding the damage again", () => {
  const weapon = {type: "weapon", id: "bow", system: {actions: {trait: "Shooting"}}};
  const {data} = powerEffect(power("smite"), {target: {items: new Map([[weapon.id, weapon]])}, subject: weapon.id,
    smite: {isHeavy: true, damageModifier: 6, armorPierce: 4}});
  assert.deepEqual(data.system.changes.map(change => [change.key, change.value]), [
    ["@Weapon{bow}[system.isHeavyWeapon]", true], ["@Weapon{bow}[system.ap]", 4]
  ]);
  data.flags["swade-better-setting"].fantasyCompanion.nativeDamage = true;
  const context = {rollType: "damage"};
  weaponDamageRules(context, {effects: [{...data, active: true}]}, weapon, true);
  assert.deepEqual(context.attackerRules, []);
  assert.equal(context.magicalDamageBonus, 6);
});

test("Quickness and raised Speed add distinct Better Effects changes only to Speed", () => {
  for (const option of ["speed", "sloth"]) {
    const {data} = powerEffect(power("slothspeed"), {option, raised: true, modifiers: {quickness: "base"}});
    assert.deepEqual(data.system.changes.map(c => [c.key, c.value]), option === "speed"
      ? [["system.pace", 2], ["sbe.map", -2], ["sbe.suppress", "running"]] : [["system.pace", .5]]);
  }
});

const core = "swade-core-rules.swade-powers";
const fc = "swade-fantasy-companion.swade-fc-powers";
const power = (swid, source = fc) => ({type: "power", name: swid, system: {swid}, _stats: {compendiumSource: `Compendium.${source}.Item.test`}});

test("prefer the accessible Companion record, keep distinct rules, campaigns and editable copies", () => {
  const row = (source, name, type = "power") => ({source, name, type});
  const rows = [row(core, "Bolt"), row("world.better-setting-core-powers", "Bolt"), row(fc, "Bolt"),
    row("world.better-setting-fantasy-powers", "Bolt"), row("world", "Bolt"), row("allods.powers", "Bolt"),
    row(core, "Wizard", "edge"), row(fc, "Wizard", "edge"), row(core, "Bolt", "weapon"),
    row(core, "Shot", "gear"), row(fc, "Shot", "gear")];
  const winners = rows.slice(3).filter(r => r !== rows[9]);
  assert.deepEqual(preferredBookRows(rows), winners);
  assert.deepEqual(preferredBookRows(rows.toReversed()), winners.toReversed());
  assert.deepEqual(preferredBookRows(rows.slice(0, 2)), [rows[1]]);
  const groups = [core, fc].map(key => ({key, rows: [{source: {key}, name: "Kobold"}]}));
  preferBookGroups(groups, "npc");
  assert.deepEqual(groups.map(g => g.rows.length), [0, 1]);
});

test("hosted pack reads preserve result order and isolate bad indexes with at most four concurrent reads", async () => {
  let running = 0, max = 0;
  const packs = Array.from({length: 31}, (_, i) => ({async getIndex({fields}) {
    max = Math.max(max, ++running);
    await new Promise(resolve => setTimeout(resolve, i % 3));
    running--;
    if (i === 7) throw new Error("unavailable");
    return [i, ...fields];
  }}));
  const results = await readPackIndexes(packs, ["effects"]);
  assert.equal(max, 4);
  assert.equal(results[7].status, "rejected");
  assert.deepEqual(results[30].value, [30, "effects"]);
});

test("book projections are source scoped, cached and refreshed when content changes", () => {
  const item = power("deflection");
  assert.equal(powerBook(item), "fantasy");
  assert.equal(powerBook(power("deflection", core)), "core");
  assert.equal(powerBook(power("deflection", "world.mine")), undefined);
  const before = structuredClone(item), defaults = bookPowerDefaults(item);
  assert.equal(bookPowerDefaults(item), defaults);
  assert.deepEqual(item, before);
  assert.deepEqual(defaults.modifiers[0].options.map(o => o.id), ["melee", "ranged"]);
  item.system.description = "Updated";
  assert.notEqual(bookPowerDefaults(item), defaults);
});

test("Boost/Lower Trait only modifies valid subjects and never lowers a die below d4", () => {
  const target = {system: {attributes: {spirit: {die: {sides: 6}}}}, items: new Map([
    ["notice", {id: "notice", type: "skill", system: {die: {sides: 8}}}],
    ["axe", {id: "axe", type: "weapon"}]
  ])};
  const apply = subject => powerEffect(power("boostlower-trait"), {target, subject, option: "lower", raised: true,
    modifiers: {"greater-boost-lower-trait": "base"}});
  assert.equal(apply("axe"), null);
  assert.equal(apply("system.wounds.value"), null);
  assert.deepEqual(apply("spirit").data.system.changes.map(c => [c.key,c.value]), [
    ["system.attributes.spirit.die.sides", -2], ["system.attributes.spirit.die.modifier", -2]]);
  assert.equal(apply("notice").data.system.changes[0].key, "@Skill{notice}[system.die.sides]");
  assert.equal(apply("notice").data.system.changes[0].value, -4);
});

test("Smite distinguishes the selected weapon and Greater Smite adds heavy weapon status", () => {
  const target = {items: new Map([["sword", {type: "weapon", id: "sword"}]])};
  const item = power("smite");
  assert.equal(powerEffect(item, {target, subject: "not-a-weapon"}), null);
  const {data} = powerEffect(item, {target, subject: "sword", raised: true, modifiers: {"greater-smite": "base"}});
  assert.equal(data.flags["swade-better-setting"].fantasyCompanion.value, 6);
  assert.equal(data.system.changes[0].key, "@Weapon{sword}[system.isHeavyWeapon]");
});
