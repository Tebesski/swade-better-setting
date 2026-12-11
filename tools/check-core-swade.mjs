import {createRequire} from "node:module";
import {cpSync, mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {readJSON} from "./authoring/audit.mjs";

const sections = new Map([
  ["Item", "items"], ["Actor", "actors"], ["JournalEntry", "journal"],
  ["Macro", "macros"], ["RollTable", "tables"], ["Cards", "cards"]
]);
const root = fileURLToPath(new URL("../", import.meta.url));
const packRoot = resolve(process.argv[2] ?? join(root, "../swade-core-rules"));
const manifest = readJSON(join(packRoot, "module.json"));
const installed = readJSON(resolve(root, "../../systems/swade/system.json"));
const {ClassicLevel} = createRequire(resolve(process.env.FOUNDRY_APP
  ?? "C:/Program Files/Foundry Virtual Tabletop/resources/app", "package.json"))("classic-level");

const runtime = new Map([
  ["dodge", "Native SWADE ranged defense"],
  ["improved-dodge", "Better Templates Evasion and HUD Evade"],
  ["first-strike", "Better Combat reaction"],
  ["improved-first-strike", "Better Combat reaction"],
  ["counterattack", "Better Combat reaction"],
  ["improved-counterattack", "Better Combat reaction"],
  ["extraction", "Better Combat withdrawal"],
  ["improved-extraction", "Better Combat withdrawal"],
  ["rock-and-roll", "Better Combat recoil"],
  ["arcane-resistance", "Better Effects cast and damage"],
  ["improved-arcane-resistance", "Better Effects cast and damage"],
  ["retort", "HUD Test resistance"],
  ["reliable", "HUD Support reroll"],
  ["fast-healer", "HUD Natural Healing interval and bonus"],
  ["fearless", "HUD Fear and Intimidation immunity"],
  ["berserk", "Better Combat damage trigger and timed rage"],
  ["brave", "HUD Fear check and Fear Table modifier"],
  ["brute", "Better Combat throwing and HUD Test resistance"],
  ["arcane-protection", "Better Powers effect and Better Effects defense"],
  ["combat-acrobat", "Native SWADE targeted attacks"],
  ["steady-hands", "Native SWADE mounted attacks"]
]);

function namedFeatures(doc, effects, itemCount) {
  const system = doc.system ?? {};
  const actions = Object.values(system.actions?.additional ?? {}).filter(action => action.name || action.type);
  const features = [];
  const transfer = effects.filter(effect => effect.transfer);
  if (transfer.length) features.push(transfer.some(effect => effect.disabled) ? "transfer effect, some disabled" : "transfer effect");
  if (effects.some(effect => effect.system?.conditionalEffect)) features.push("conditional effect");
  if (effects.length > transfer.length) features.push("optional effect");
  if (actions.length) features.push(`${actions.length} additional action${actions.length === 1 ? "" : "s"}`);
  if (system.grants?.length) features.push("grants");
  if (Object.values(system.templates ?? {}).includes(true)) features.push("template");
  if (system.charges?.hasCharges) features.push("charges");
  if (itemCount) features.push(`${itemCount} embedded items`);
  if (doc.type === "script" && doc.command) features.push("script");
  return features;
}

async function scanPack(pack, staging) {
  const collection = sections.get(pack.type);
  if (!collection) throw new Error(`Unsupported core pack type: ${pack.type}`);
  const prefix = `!${collection}!`;
  const effectPrefix = `!${collection}.effects!`;
  const itemPrefix = "!actors.items!";
  const copy = join(staging, pack.name);
  cpSync(resolve(packRoot, pack.path), copy, {recursive: true});
  const db = new ClassicLevel(copy, {valueEncoding: "json", createIfMissing: false});
  const documents = [], effects = new Map(), itemCounts = new Map();
  try {
    for await (const [key, data] of db.iterator()) {
      if (key.startsWith(prefix)) documents.push({id: key.slice(prefix.length), data});
      else if (key.startsWith(effectPrefix)) {
        const id = key.slice(effectPrefix.length).split(".")[0];
        const list = effects.get(id) ?? [];
        list.push(data);
        effects.set(id, list);
      } else if (pack.type === "Actor" && key.startsWith(itemPrefix)) {
        const id = key.slice(itemPrefix.length).split(".")[0];
        itemCounts.set(id, (itemCounts.get(id) ?? 0) + 1);
      }
    }
  } finally { await db.close(); }
  if (!documents.length) throw new Error(`No ${pack.type} documents found in ${pack.name}`);
  return documents.sort((a, b) => a.data.name.localeCompare(b.data.name, "en")).map(({id, data}) => ({
    name: data.name, id, features: namedFeatures(data, effects.get(id) ?? [], itemCounts.get(id)),
    integration: ["swade-edges", "swade-specialabilities", "swade-powers"].includes(pack.name) ? runtime.get(data.system?.swid) : undefined
  }));
}

const staging = mkdtempSync(join(tmpdir(), "swade-core-audit-"));
const packs = [];
try {
  for (const pack of manifest.packs) packs.push({...pack, docs: await scanPack(pack, staging)});
} finally {
  if (dirname(resolve(staging)) === resolve(tmpdir())) rmSync(staging, {recursive: true, force: true});
}

const cell = text => String(text ?? "").replaceAll("|", "\\|").replace(/[\r\n]+/g, " ");
const lines = [
  "# SWADE Core Rules compendium coverage", "",
  `Generated from the installed SWADE Core Rules ${manifest.version} and system ${installed.version}.`,
  `Scanned ${packs.length} packs and ${packs.reduce((total, pack) => total + pack.docs.length, 0)} top-level entries.`,
  "The configured fields column lists document data. Basic item statistics, system code, setting choices and GM decisions can exist outside those markers.",
  "Confirmed integrations are listed separately. See the [rule review](Core-SWADE-Automation.md) for what each workflow still leaves to the table.", "",
  "| Pack | Entries | Entries with configured fields below |", "| --- | ---: | ---: |",
  ...packs.map(pack => `| ${cell(pack.label)} | ${pack.docs.length} | ${pack.docs.filter(row => row.features.length).length} |`), ""
];
for (const pack of packs) {
  lines.push(`## ${pack.label}`, "", "| Document | Configured fields | Confirmed integration |", "| --- | --- | --- |");
  for (const {name, id, features, integration} of pack.docs) {
    lines.push(`| ${cell(name)} <code>${id}</code> | ${features.join(", ") || "—"} | ${integration ?? "—"} |`);
  }
  lines.push("");
}
process.stdout.write(lines.join("\n"));
