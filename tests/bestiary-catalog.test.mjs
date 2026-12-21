import assert from "node:assert/strict";
import {test} from "node:test";
import {BestiaryCatalog, bestiarySources, catalogRow, importBestiaryNPC} from "../scripts/bestiary-catalog.mjs";
import {hasWoundAdjustment, inWoundRange} from "../scripts/bestiary-data.mjs";
import {invalidateItemCatalogPack, loadItemCatalog} from "../scripts/item-browser-catalog.mjs";
import {browserIndexFields, itemFacets, matchesItemFacet, parseBulkBound} from "../scripts/item-browser-data.mjs";
import {itemChoices} from "../scripts/npc-catalog.mjs";
import {sourceFilterNames} from "../scripts/compendium-sources.mjs";

test("authored Bestiary filters use index projections, including item effects and additional stats", async () => {
  const tagged = tag => ({"swade-better-effects": {tags: [tag]}});
  const record = {_id: "npc", uuid: "Compendium.test.Actor.npc", name: "NPC", type: "npc",
    flags: tagged("Actor Tag"), prototypeToken: {flags: tagged("Token Tag")},
    system: {additionalStats: {luck: {label: "Moonluck"}}},
    items: [{type: "weapon", name: "Spear", flags: tagged("Item Tag"),
      effects: [{name: "Nested ward", disabled: true, flags: tagged("Nested Tag")}],
      system: {actions: {additional: {strike: {name: "Heavy strike"}}}}}, {type: "power", name: "Bolt"}],
    effects: [{name: "Native ward", flags: tagged("Effect Tag"), system: {changes: [
      {key: "sbe.modifyFlag", type: "add", value: "Applied Tag"}
    ]}}]};
  let reads = 0;
  const source = {inspectable: true, pack: {
    getIndex: async ({fields}) => {
      reads++;
      assert.ok(fields.includes("items.effects") && fields.includes("system.additionalStats"));
      assert.ok(fields.includes("prototypeToken.flags.swade-better-effects.tags"));
      return new Map([[record._id, record]]);
    },
    getDocuments: () => assert.fail("Opening an authored filter must never prepare full documents")
  }};
  const catalog = new BestiaryCatalog(assert.fail);
  const row = catalogRow(record, source);
  await catalog.loadFacets([row], ["effect"], () => true);
  await catalog.loadFacets([row], ["stat", "action", "flag", "power"], () => true);
  const facets = catalog.facets(row);
  assert.deepEqual([...facets.get("effect").keys()].sort(), ["native ward", "nested ward"]);
  assert.ok(facets.get("stat").has("moonluck"));
  assert.ok(facets.get("action").has("heavy strike"));
  assert.ok(facets.get("power").has("bolt"));
  assert.deepEqual([...facets.get("flag").keys()].sort(), ["actor tag", "applied tag", "effect tag", "item tag", "nested tag", "token tag"]);
  assert.equal(reads, 1);
});

test("source filters only qualify package names when multiple packs share them", () => {
  const packs = new Map(["module.edge", "module.gear", "other.npcs"].map(key => [key, {
    metadata: {packageType: "module", packageName: key.split(".")[0]}
  }]));
  const modules = new Map([["module", {title: "Example Setting"}], ["other", {title: "Other Setting"}]]);
  const names = sourceFilterNames([["module.edge", "Edges"], ["module.gear", "Gear"],
    ["other.npcs", "NPCs"], ["conditions", "Conditions"], ["missing", "Loose Items"]], {packs, modules});
  assert.deepEqual([...names.values()], ["Example Setting · Edges", "Example Setting · Gear",
    "Other Setting", "Conditions", "Loose Items"]);
});

test("a stalled compendium read keeps cached choices and lets other sources finish", async () => {
  const source = (key, item) => {
    const record = {_id: "npc", uuid: `Compendium.${key}.Actor.npc`, name: key, type: "npc",
      items: [{type: "skill", name: item}]};
    const index = new Map([[record._id, record]]);
    const pack = {index, getIndex: async () => index};
    const group = {key, pack, inspectable: true};
    return {pack, row: catalogRow(record, group)};
  };
  const stalled = source("stalled", "Boating");
  const ready = source("ready", "Riding");
  stalled.pack.getIndex = () => new Promise(() => {});
  const failures = [], progress = [];
  const rows = [stalled.row, ready.row];
  const catalog = new BestiaryCatalog((group, error) => failures.push([group.key, error.message]), {timeout: 10});
  await catalog.loadFacets(rows, ["skill"], () => true, batch => progress.push(batch[0].source.key));
  assert.deepEqual(progress, ["ready", "stalled"]);
  assert.deepEqual(failures, [["stalled", "Compendium read timed out."]]);
  assert.deepEqual([...catalog.choices(rows, "skill").keys()].sort(), ["boating", "riding"]);
});

test("Bestiary Wound bounds include both endpoints and higher capacities in the top step", () => {
  assert.deepEqual([0, 1, 2, 3, 4, null].filter(value => inWoundRange(value, 1, 2)), [1, 2]);
  assert.deepEqual([0, 1, 2, 3, 4, null].filter(value => inWoundRange(value, 3, 3)), [3, 4]);
  const effect = {system: {changes: [{key: "system.wounds.max"}]}};
  assert.equal(hasWoundAdjustment({items: [{effects: [effect]}]}), true);
  assert.equal(hasWoundAdjustment({effects: [{...effect, disabled: true}]}), false);
});

test("a missing Wound projection uses the prepared NPC capacity", async t => {
  const oldGame = globalThis.game;
  globalThis.game = {user: {}};
  t.after(() => { globalThis.game = oldGame; });
  const record = {_id: "npc", uuid: "Compendium.test.Actor.npc", name: "NPC", type: "npc", system: {wildcard: false}};
  const index = new Map([[record._id, record]]);
  const actor = {id: record._id, system: {wounds: {max: 2}}, testUserPermission: () => true};
  const source = {inspectable: true, pack: {getIndex: async () => index, get: () => actor}};
  const row = catalogRow(record, source);
  const catalog = new BestiaryCatalog(assert.fail);
  await catalog.loadFacets([row], ["skill"], () => true);
  assert.equal(catalog.wounds.has(row.uuid), false);
  await catalog.loadFacets([row], ["wounds"], () => true);
  assert.equal(catalog.wounds.get(row.uuid), 2);
});

test("prepared Bestiary reads are bounded and stop when the requesting window closes", async t => {
  const oldGame = globalThis.game;
  globalThis.game = {user: {}};
  t.after(() => { globalThis.game = oldGame; });
  const reads = [];
  const source = {pack: {
    get: () => undefined,
    getDocuments: async query => {
      reads.push(query._id__in.length);
      return query._id__in.map(id => ({id, testUserPermission: () => true}));
    }
  }};
  const rows = Array.from({length: 21}, (_, i) => ({source, id: String(i)}));
  const catalog = new BestiaryCatalog(assert.fail);
  const seen = [];
  await catalog.loadActors(rows, () => seen.length < 16, (row, actor) => {
    assert.equal(row.id, actor.id);
    seen.push(actor.id);
  });
  assert.deepEqual(reads, [8, 8]);
  assert.equal(seen.length, 16);
});

test("compendium NPC facets skip player-hidden effects", async t => {
  const oldGame = globalThis.game;
  t.after(() => { globalThis.game = oldGame; });
  const hidden = {name: "Hidden ward", flags: {"swade-better-effects": {hideFromPlayers: true, tags: ["secret"]}},
    system: {changes: [{key: "sbe.modifyFlag", type: "add", value: "secret-change"}]}};
  const npc = {id: "npc", uuid: "Compendium.test.bestiary.Actor.npc", name: "NPC", type: "npc", items: [{type: "skill", name: "Notice"}],
    system: {wounds: {max: 1}}, effects: [hidden]};
  globalThis.game = {user: {isGM: false}};
  const row = catalogRow(npc, {inspectable: true, pack: {getIndex: async () => new Map([[npc.id, npc]])}});
  const catalog = new BestiaryCatalog(assert.fail);
  await catalog.loadFacets([row], ["effect", "skill", "flag"], () => true);
  assert.ok(catalog.facets(row).get("skill").has("notice"));
  assert.equal(catalog.facets(row).has("effect"), false);
  assert.equal(catalog.facets(row).has("flag"), false);
});

test("Bestiary sources list visible actor compendiums with package names", () => {
  const pack = (id, visible = true, documentName = "Actor", packageType = "module") => ({
    collection: `${id}.bestiary`, title: "Bestiary", visible, documentName,
    metadata: {packageName: id, packageType}, testUserPermission: () => true
  });
  const sources = bestiarySources({packs: [pack("a"), pack("b"), pack("hidden", false), pack("items", true, "Item"), pack("world", true, "Actor", "world")],
    modules: new Map([["a", {title: "Fantasy Companion"}], ["b", {title: "Core Rules"}]]), system: {title: "SWADE"},
    world: {title: "Homebrew"}, user: {}});
  assert.deepEqual(sources.map(source => source.name), ["Fantasy Companion", "Core Rules", "Homebrew"]);
});

test("every Bestiary drop creates a fresh copy, including concurrent drops from the same source", async t => {
  const previous = {game: globalThis.game, CONFIG: globalThis.CONFIG};
  t.after(() => Object.assign(globalThis, previous));
  const source = {inCompendium: true, name: "Kobold", uuid: "Compendium.source.bestiary.Actor.kobold"};
  const edited = {uuid: "Actor.existing", name: "Renamed", _stats: {compendiumSource: source.uuid}};
  globalThis.game = {user: {}, actors: {find: () => edited, fromCompendium: (actor, options) => {
    assert.deepEqual(options, {clearFolder: true, keepId: false});
    return {name: actor.name, _stats: {compendiumSource: actor.uuid}};
  }}};
  let id = 0;
  globalThis.CONFIG = {Actor: {documentClass: {canUserCreate: () => true, create: async (data, options) => {
    assert.equal(options.fromCompendium, true);
    return {...data, uuid: `Actor.copy${++id}`};
  }}}};
  const [directory, canvas] = await Promise.all([importBestiaryNPC(source, "folder"), importBestiaryNPC(source)]);
  assert.deepEqual([directory.folder, canvas.folder], ["folder", null]);
  assert.equal(directory.name, source.name);
  assert.notEqual(directory.uuid, canvas.uuid);
  assert.notEqual(directory.uuid, edited.uuid);
});

test("NPC Builder caps concurrent pack reads and skips visibly irrelevant item packs", async t => {
  const oldGame = globalThis.game;
  t.after(() => { globalThis.game = oldGame; });
  let active = 0, peak = 0;
  const packs = Array.from({length: 9}, (_, index) => ({
    visible: true, documentName: "Item", collection: `test.pack${index}`, title: `Pack ${index}`,
    getUuid: id => `Compendium.test.pack${index}.Item.${id}`,
    async getIndex() {
      peak = Math.max(peak, ++active);
      await new Promise(resolve => setImmediate(resolve));
      active--;
      return [{type: "hindrance", _id: "item", name: `Item ${index}`}];
    }
  }));
  packs.push({visible: true, documentName: "Item", collection: "test.other", indexed: true,
    index: [{type: "gear"}], getIndex: () => assert.fail("Irrelevant pack was read")});
  globalThis.game = {packs, items: [], user: {isGM: true}, settings: {get: () => [packs[0].getUuid("item")]}};
  const choices = await itemChoices("hindrance");
  assert.equal(choices.length, 9);
  assert.equal(peak, 4);
  assert.equal((await itemChoices("hindrance", {generate: true})).length, 8);
  game.user.isGM = false;
  assert.equal((await itemChoices("hindrance")).length, 8);
});

test("item browser preserves cached sources and projects live effect statuses", async t => {
  const {game, CONFIG} = globalThis;
  t.after(() => Object.assign(globalThis, {game, CONFIG}));
  const pack = {documentName: "Item", collection: "world.test", title: "Test", testUserPermission: () => true,
    getUuid: id => `Compendium.world.test.Item.${id}`,
    index: new Map([["item", {_id: "item", type: "gear", name: "Relic",
      effects: [{_id: "effect", name: "Indexed effect", statuses: ["vulnerable"]}]}]]),
    getIndex: async () => { throw Error("Unavailable"); }};
  globalThis.CONFIG = {statusEffects: []};
  globalThis.game = {modules: new Map(), user: {}, packs: [pack], items: [], actors: [
    {name: "Actor", items: [], testUserPermission: () => true,
      effects: [{name: "Live effect", uuid: "Actor.test.ActiveEffect.test", statuses: new Set(["shaken"])}]}
  ]};
  const failures = [];
  const {rows} = await loadItemCatalog("effect", {world: "World", conditions: "Conditions", active: () => true,
    onError: (source, error) => failures.push([source.title, error.message])});
  assert.deepEqual(failures, [["Test", "Unavailable"]]);
  assert.deepEqual(rows.map(row => [row.name, row.facets.flag]), [
    ["Live effect", ["shaken"]], ["Indexed effect", ["vulnerable"]]
  ]);
});

test("advancement catalogs reuse pack rows and refresh permissions, world items, and changed packs", async t => {
  const {game, CONFIG} = globalThis;
  t.after(() => Object.assign(globalThis, {game, CONFIG}));
  let indexReads = 0, projected = 0, accessible = true;
  const index = new Map([["edge", {_id: "edge", type: "edge", name: "Pack Edge"}]]);
  const pack = {documentName: "Item", collection: "world.edges", title: "Edges", index,
    testUserPermission: () => accessible,
    getUuid: id => { projected++; return `Compendium.world.edges.Item.${id}`; },
    getIndex: async () => { indexReads++; return index; }};
  const local = {type: "edge", name: "Local Edge", uuid: "Item.edge", testUserPermission: () => true};
  globalThis.CONFIG = {SWADE: {ranks: ["Novice", "Seasoned", "Veteran", "Heroic", "Legendary"]}};
  globalThis.game = {modules: new Map(), user: {}, packs: [pack], items: [local], i18n: {localize: key => key}};
  const names = async () => (await loadItemCatalog("edge", {world: "World", active: () => true,
    onError: (_pack, error) => { throw error; }})).rows.map(row => row.name);
  assert.deepEqual(await names(), ["Local Edge", "Pack Edge"]);
  local.name = "Updated Local Edge";
  assert.deepEqual(await names(), ["Updated Local Edge", "Pack Edge"]);
  assert.deepEqual([indexReads, projected], [1, 1]);
  index.set("edge", {_id: "edge", type: "edge", name: "Updated Pack Edge"});
  invalidateItemCatalogPack(pack);
  assert.deepEqual(await names(), ["Updated Local Edge", "Updated Pack Edge"]);
  assert.deepEqual([indexReads, projected], [2, 2]);
  accessible = false;
  assert.deepEqual(await names(), ["Updated Local Edge"]);
});

test("Edge rank filters include lower ranks and Edges without a rank requirement", () => {
  const field = {key: "edgeRank", mode: "select"};
  const edge = requirements => itemFacets({type: "edge", system: {requirements}}, "edge");
  const novice = edge([{type: "rank", value: 0}]);
  const veteran = edge([{type: "attribute", value: 6}, {type: "rank", value: 2}]);
  const unranked = edge([{type: "attribute", value: 6}]);
  const legacy = edge({value: "SWADE.Rank.Seasoned, Agility d6"});
  assert.ok(browserIndexFields("edge").includes("system.requirements"));
  assert.deepEqual([unranked, novice, veteran, legacy].map(facets => matchesItemFacet(facets, field, "1")), [true, true, false, true]);
  assert.equal(matchesItemFacet(legacy, field, "0"), false);
  assert.equal(matchesItemFacet(veteran, field, "2"), true);
});

test("Advancer power rank is a ceiling while the regular browser can select an exact rank", () => {
  const powers = ["Novice", "SWADE.Rank.Seasoned", "Vétéran"].map(rank => itemFacets({type: "power", system: {rank}}, "power",
    {rankNames: ["Novice", "Aguerri", "Vétéran"]}));
  assert.deepEqual(powers.map(power => matchesItemFacet(power, {key: "powerRank"}, "1")), [true, true, false]);
  assert.deepEqual(powers.map(power => matchesItemFacet(power, {key: "rank"}, "vétéran")), [false, false, true]);
});

test("item browser Bulk bounds accept Light and zero distinctly", () => {
  assert.deepEqual(["l", " L ", "0.1", "0", "2", "", "-", "-1", "2.5"].map(parseBulkBound),
    [0.1, 0.1, 0.1, 0, 2, null, null, null, null]);
  const field = {key: "bulk", mode: "bulk"};
  const values = [0, 0.1, 1];
  for (const text of ["0", "L"]) {
    const bound = parseBulkBound(text);
    assert.deepEqual(values.filter(bulk => matchesItemFacet({bulk}, field, {min: bound, max: bound})), [bound]);
  }
});
