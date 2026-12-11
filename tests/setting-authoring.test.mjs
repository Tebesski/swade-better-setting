import assert from "node:assert/strict";
import {test} from "node:test";
import {capabilities, formatReport, inspectDocuments, inspectSetting} from "../tools/authoring/audit.mjs";
import {indexMarkdown, rulePassages, searchRows} from "../tools/authoring/markdown.mjs";
import {previewEntry} from "../tools/authoring/preview.mjs";
import {encodePack} from "../tools/authoring/pack-builder.mjs";
import {documentID, finalizeSnapshot} from "../tools/authoring/scaffold.mjs";

test("rule queries find an underlined power title and bound its source excerpt", () => {
  const {rows, lines} = indexMarkdown("# Powers\n\n```\n# Example\n```\n\nImpede\n------\n\n**PP:** 2\n\n* * *\n\nLeap\n----\n");
  const result = searchRows(rows, "impede", 1);
  assert.equal(result.matches, 1);
  const [row] = result.results;
  assert.equal(row.section, "Powers");
  assert.match(lines.slice(row.bodyStart, row.endLine).join("\n"), /\*\*PP:\*\* 2/);
  assert.ok(!rows.some(entry => entry.name === "Example"));
  assert.ok(!lines.slice(row.bodyStart, row.endLine).includes("Leap"));
});

test("audit detects real configuration, checks UUIDs, and records manual reasons separately", () => {
  const manifest = {id: "swade-fixture", title: "Fixture", packs: [{name: "items", type: "Item"}],
    relationships: {requires: [{id: "swade-grid-inventory"}]}};
  const effect = {_id: "effect", statuses: ["shaken"]};
  const item = {_id: "gear", name: "Harness", type: "gear", effects: [effect],
    flags: {"swade-grid-inventory": {item: {bulk: {value: 0}}}, "swade-better-templates": {automation: {enabled: false}}},
    system: {description: "@UUID[Compendium.swade-fixture.items.Item.gear.ActiveEffect.effect]{Effect}"}};
  const config = {optionalModules: ["swade-better-templates"],
    decisions: [{id: "fit", status: "assisted", rule: "Harness fit", source: "rules.md", implementation: "Grid Bulk",
      reason: "The GM checks the mount’s shape.", documents: ["items.Item.gear"]}]};
  const result = inspectSetting(manifest, {items: [item]}, config);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.docs[0].mechanics, ["inventory.bulk"]);
  assert.ok(result.docs[0].embeddedMechanics.has("swade.effect"));
  const report = formatReport(manifest, result, config, {preview: true});
  assert.match(report, /Automated and assisted rules[^]*Grid Bulk/);
  assert.match(report, /Manual, partial and blocked rules[^]*GM checks the mount’s shape/);
  item.effects = [];
  assert.match(inspectSetting(manifest, {items: [item]}, config).issues[0], /links to missing/);
});

test("preview flags changed costs and judgment calls and leaves duplicate targets for selection", () => {
  const rules = "## Impede\n**PP:** 2\n**Range:** Key Spellcasting Attribute\nPlace a template over Difficult Ground.\n"
    + "If the Trapping allows, choose targets.\n* **Area Effect (+1 / +2)** Increase the area.\n\n## Impede\n**PP:** 4";
  assert.equal(rulePassages(rules, "Impede").matches, 2);
  const [passage] = rulePassages(rules, "", {line: 1}).results;
  const manifest = {id: "swade-fixture", packs: [{name: "powers", type: "Item"}]};
  const power = {_id: "one", name: "Impede", type: "power", system: {pp: 3, range: "@spi"},
    flags: {"swade-better-templates": {automation: {enabled: true, shapes: ["medium"], behaviors: [{type: "difficultTerrain"}]}},
      "swade-better-powers": {powerModifiers: [{name: "Area Effect", options: [{label: "Large", cost: 4}]}]}}};
  const current = inspectDocuments(manifest, {powers: [power]}, {}, "Impede");
  const preview = previewEntry(passage, current, capabilities);
  assert.deepEqual(preview.comparison.map(field => field.status), ["different", "check-representation"]);
  assert.deepEqual(preview.current.options.template.behaviors, ["difficultTerrain"]);
  assert.deepEqual(preview.modifierCosts, [{name: "Area Effect", stated: [1, 2], current: [4], status: "different"}]);
  assert.deepEqual(preview.reviewExcerpts, ["If the Trapping allows, choose targets."]);
  const duplicate = inspectDocuments(manifest, {powers: [power, {...power, _id: "two"}]}, {}, "Impede");
  const ambiguous = previewEntry(passage, duplicate, capabilities);
  assert.equal(ambiguous.current, undefined);
  assert.equal(ambiguous.candidates.length, 2);
});

test("new setting snapshots preserve item IDs across renames and serialize embedded Foundry records", () => {
  const pack = {name: "gear", type: "Item"};
  const manifest = {id: "my-setting", packs: [pack]};
  const source = {gear: [{_key: "shield", type: "armor", name: "Shield", effects: [{_key: "cover", name: "Cover"}]},
    {_key: "robe", type: "armor", name: "Robe", effects: [{_key: "cover", name: "Cover"}]}]};
  const original = finalizeSnapshot(manifest, source).gear;
  source.gear[0].name = "Tower Shield";
  const updated = finalizeSnapshot(manifest, source).gear;
  const id = documentID(manifest.id, "gear", "shield");
  assert.equal(updated[0]._id, id);
  assert.equal(updated[0].effects[0]._id, original[0].effects[0]._id);
  assert.notEqual(updated[0].effects[0]._id, updated[1].effects[0]._id);
  const operations = encodePack(pack, updated);
  const top = operations.find(entry => entry.key === `!items!${id}`);
  const childID = updated[0].effects[0]._id;
  assert.deepEqual(JSON.parse(top.value).effects, [childID]);
  assert.ok(operations.some(entry => entry.key === `!items.effects!${id}.${childID}`));
  assert.ok(!top.value.includes("_key"));
  assert.throws(() => finalizeSnapshot(manifest, {wrong: []}), /Unknown snapshot pack/);
});
