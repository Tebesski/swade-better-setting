import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";

// Exercise the actual builder without opening a world or creating documents.
// Only stub the Foundry shell, the skill pack and the ancestry size probe.
test("NPC source, ancestry, translated skills and character comparisons stay in sync across presets", async t => {
  const globals = ["foundry", "game", "CONFIG", "CONST", "ui", "Roll"];
  const old = Object.fromEntries(globals.map(key => [key, globalThis[key]]));
  t.after(() => Object.assign(globalThis, old));
  let n = 0;
  const locale = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
  const get = (o, path) => path.split(".").reduce((v, k) => v?.[k], o);
  const localize = key => get(locale, key) ?? key;
  const settings = new Map();
  const skill = {_id: "skill", name: "Kämpfen", type: "skill", system: {swid: "fighting", attribute: "agility", die: {sides: 4}}};
  const pack = new Map([[skill._id, skill]]);
  pack.getIndex = async () => [skill];
  globalThis.foundry = {
    applications: {api: {ApplicationV2: class {rendered = true; async render() {}}, HandlebarsApplicationMixin: Base => Base}},
    utils: {randomID: () => String(++n).padStart(16, "0"), getProperty: get, deepClone: structuredClone}
  };
  globalThis.CONFIG = {
    Actor: {documentClass: class {static canUserCreate() {return true;} constructor(data) {Object.assign(this, data);}}},
    SWADE: {attributes: Object.fromEntries(["agility", "smarts", "spirit", "strength", "vigor"].map(k => [k, {long: k}]))}
  };
  globalThis.CONST = {TOKEN_DISPOSITIONS: {HOSTILE: -1}};
  globalThis.game = {
    users: {activeGM: {id: "gm"}}, actors: [], items: [], packs: Object.assign([], {get: () => pack}), modules: new Map(),
    i18n: {lang: "en", localize, format: (key, values) => localize(key).replace(/\{(\w+)\}/g, (_, k) => values[k])},
    user: {id: "me", isGM: true},
    settings: {register: (_, key, val) => settings.set(key, val.default), get: (_, key) => settings.get(key)}
  };
  globalThis.ui = {notifications: {warn: assert.fail, error: assert.fail}};
  globalThis.Roll = {validate: () => true, replaceFormulaData: () => "1d8"};
  const {openNPCBuilder} = await import("../scripts/npc-builder.mjs");
  const {registerNPCPresets} = await import("../scripts/npc-presets.mjs");
  const {ROLE_PROFILES} = await import("../scripts/npc-data.mjs");
  const {advancementGrantFlag} = await import("../scripts/ancestry-grant-data.mjs");
  const {referencePC, RANKS} = await import("../scripts/npc-math.mjs");
  registerNPCPresets(ROLE_PROFILES);
  const builder = await openNPCBuilder();
  const ancestry = {uuid: "Item.example", name: "Example", type: "ancestry", system: {},
    flags: {"swade-better-setting": {[advancementGrantFlag]: [
      {type: "attribute", target: "vigor", sides: 10},
      {type: "skill", skill: {source: {name: "Notice", type: "skill", system: {swid: "notice", attribute: "smarts", die: {sides: 4}}}}, sides: 10},
      {type: "item", documentName: "ActiveEffect", source: {name: "Sight"}}
    ]}}};
  await builder.setAncestry(ancestry.uuid, ancestry);
  builder.draft.trait = skill.name;
  builder.edited.add("trait");
  builder.applyPreset();
  for (const preview of [true, false]) {
    const raw = builder.source({preview});
    assert.equal(raw.system.attributes.vigor.die.sides, 10);
    assert.equal(raw.items.filter(item => item.system.swid === "notice").length, 1);
    assert.equal(raw.items.find(item => item.system.swid === "notice").system.die.sides, 10);
    assert.equal(raw.items.filter(item => item.name === skill.name).length, 1);
    assert.equal(raw.items.find(item => item.type === "weapon").system.actions.trait, skill.name);
    assert.equal(raw.effects.filter(e => e.name === "Sight").length, 1);
  }
  const pc = {type: "character", name: "Ada", id: "pc1", isWildcard: true,
    system: {attributes: builder.source().system.attributes, wounds: {max: 3}, bennies: {max: 3},
      stats: {parry: {value: 9}, toughness: {value: 10, armor: 3}}},
    getFlag: () => false, itemTypes: {skill: [skill], weapon: [], power: []}, getRollData: () => ({str: "1d8"})};
  game.actors = [pc];
  builder.comparisonRank = "pc:pc1";
  const estimate = {profile: referencePC(0), woundCap: 0, warnings: []};
  const review = builder.balanceReview(estimate);
  assert.match(review.defenses, /Ada.*9.*10.*3/);
  assert.equal(review.characters[0].selected, true);
  assert.equal(review.incoming[0].name, "Unarmed");
  pc.testUserPermission = () => false;
  game.user.isGM = false;
  assert.deepEqual(builder.balanceReview(estimate).characters, []);
  game.user.isGM = true;

  builder.edited.clear();
  await builder.setAncestry("");
  for (const role of Object.keys(ROLE_PROFILES)) {
    await builder.selectArchetype(role);
    for (const rank of RANKS) for (const wildcard of [false, true]) {
      Object.assign(builder.draft, {rank, wildcard});
      await builder.syncOptions();
      const raw = builder.source({preview: true});
      assert.equal(new Set(raw.items.map(i => i._id)).size, raw.items.length);
      assert.equal(raw.items.some(item => item.type === "ancestry"), false);
      assert.equal(raw.effects.some(e => e.name === "Sight"), false);
      assert.equal(raw.system.advances.rank, rank);
    }
  }
});
