import {createRequire} from "node:module";
import {existsSync, mkdirSync, mkdtempSync, renameSync, rmSync} from "node:fs";
import {dirname, join, resolve} from "node:path";
import {buildAuthoringReport, inspectSetting} from "./audit.mjs";
import {embeddedCollections} from "./scaffold.mjs";

const collections = {Actor: "actors", Item: "items", JournalEntry: "journal", Macro: "macros"};

export function encodePack(pack, docs) {
  const collection = collections[pack.type];
  if (!collection) throw new Error(`Unsupported document type for pack ${pack.name}: ${pack.type}`);
  const operations = [];
  function add(prefix, id, kind, source) {
    const {documentName, ...data} = source;
    for (const [name, childKind] of Object.entries(embeddedCollections[kind] ?? {})) {
      const children = data[name] ?? [];
      for (const child of children) add(`${prefix}.${name}`, `${id}.${child._id}`, childKind, child);
      data[name] = children.map(child => child._id);
    }
    operations.push({type: "put", key: `!${prefix}!${id}`, value: JSON.stringify(data)});
  }
  for (const doc of docs) {
    const kind = doc.documentName ?? pack.type;
    if (kind !== "Folder" && kind !== pack.type) throw new Error(`${doc.name} cannot be stored in a ${pack.type} pack.`);
    add(kind === "Folder" ? "folders" : collection, doc._id, kind, doc);
  }
  return operations;
}

export async function buildSnapshotPacks(root, manifest, snapshot, config, requested) {
  const selected = (manifest.packs ?? []).filter(pack => !requested.length || requested.includes(pack.name));
  const names = new Set(selected.map(pack => pack.name));
  if (!selected.length || requested.some(name => !names.has(name))) throw new Error("Unknown or missing compendium name.");
  if (names.size !== selected.length || selected.some(pack => !/^[a-z0-9-]+$/.test(pack.name) || pack.path !== `packs/${pack.name}`)) {
    throw new Error("Snapshot builds use unique pack names and packs/<name> paths.");
  }
  const checked = inspectSetting(manifest, snapshot, config);
  if (checked.issues.length) throw new Error(checked.issues.slice(0, 20).join("\n"));
  const app = process.env.FOUNDRY_APP ?? "C:/Program Files/Foundry Virtual Tabletop/resources/app";
  const requireFoundry = createRequire(resolve(app, "package.json"));
  const {ClassicLevel} = requireFoundry("classic-level");
  const staging = mkdtempSync(join(root, ".authoring-build-"));
  const out = join(root, "packs");
  const backups = join(staging, "previous");
  const replaced = [], installed = [];
  let rollbackFailed = false;
  try {
    for (const pack of selected) {
      const operations = encodePack(pack, snapshot[pack.name]);
      const db = new ClassicLevel(join(staging, pack.name));
      try {
        await db.open();
        if (operations.length) {
          await db.batch(operations);
          await db.compactRange("!", "~");
        }
      } finally { await db.close(); }
    }
    mkdirSync(out, {recursive: true});
    mkdirSync(backups);
    try {
      for (const {name} of selected) {
        const target = join(out, name);
        if (existsSync(target)) {
          renameSync(target, join(backups, name));
          replaced.push(name);
        }
        renameSync(join(staging, name), target);
        installed.push(name);
      }
    } catch (cause) {
      const failures = [];
      for (const name of installed.reverse()) {
        try { renameSync(join(out, name), join(staging, name)); } catch (error) { failures.push(error); }
      }
      for (const name of replaced.reverse()) {
        try { renameSync(join(backups, name), join(out, name)); } catch (error) { failures.push(error); }
      }
      if (failures.length) {
        rollbackFailed = true;
        throw new Error(`Pack installation could not be rolled back. Previous copies were kept in ${staging}. ${cause.message}`);
      }
      throw cause;
    }
  } finally {
    if (!rollbackFailed && dirname(resolve(staging)) === resolve(root)) rmSync(staging, {recursive: true, force: true});
  }
  console.log(`Built ${selected.map(pack => pack.name).join(", ")}.`);
  buildAuthoringReport(root, manifest, snapshot, [], checked);
}
