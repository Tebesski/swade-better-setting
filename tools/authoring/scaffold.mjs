import {createHash} from "node:crypto";
import {existsSync, mkdirSync, writeFileSync} from "node:fs";
import {basename, dirname, join} from "node:path";

export const packKinds = {
  skills: ["Skills", "Item"], gear: ["Gear", "Item"], powers: ["Powers", "Item"],
  edges: ["Edges", "Item"], hindrances: ["Hindrances", "Item"], abilities: ["Abilities", "Item"],
  ancestries: ["Ancestries", "Item"], effects: ["Effects", "Item"], actions: ["Actions", "Item"],
  rules: ["Setting Rules", "JournalEntry"], bestiary: ["Bestiary", "Actor"], macros: ["Macros", "Macro"]
};

const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const stableKey = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/;

function saveJSON(path, object) {
  writeFileSync(path, JSON.stringify(object, null, 2) + "\n", {flag: "wx"});
}

export function scaffoldSetting(root, id, title, names) {
  if (!slug.test(id ?? "") || basename(root) !== id || !title?.trim()) {
    throw new Error("Use a lowercase module ID, a title, and a directory with the same name as the ID.");
  }
  if (existsSync(root)) throw new Error(`The setting directory already exists: ${root}`);
  if (!names.length || names.some(name => !Object.hasOwn(packKinds, name)) || new Set(names).size !== names.length) {
    throw new Error(`Choose distinct compendiums from ${Object.keys(packKinds).join(", ")}.`);
  }
  const packs = names.map(name => {
    const [label, type] = packKinds[name];
    return {name, label: `${title} · ${label}`, path: `packs/${name}`, type, system: "swade"};
  });
  const manifest = {
    id, title: title.trim(), version: "0.1.0", compatibility: {minimum: "14", verified: "14"},
    relationships: {systems: [{id: "swade", type: "system"}], requires: [{id: "swade-better-setting", type: "module"}]}, packs
  };
  mkdirSync(dirname(root), {recursive: true});
  mkdirSync(root);
  mkdirSync(join(root, "content"));
  saveJSON(join(root, "module.json"), manifest);
  saveJSON(join(root, "authoring.json"), {snapshot: "content/packs.json", references: [], optionalModules: [], decisions: []});
  saveJSON(join(root, "content", "packs.json"), Object.fromEntries(names.map(name => [name, []])));
  writeFileSync(join(root, "AGENTS.md"), [
    "# Setting authoring", "",
    "Use the [Better SWADE authoring guide](../swade-better-setting/docs/Setting-Authoring.md).",
    "Keep full Foundry document sources in `content/packs.json`. Use a permanent lowercase `_key` or explicit `_id` per document.",
    "Record automated and manual behavior in `authoring.json` as you change each rule.",
    "Run the toolkit's check and build commands from the Better Setting module before using the compendiums.", ""
  ].join("\n"), {flag: "wx"});
  return manifest;
}

export function documentID(moduleId, pack, key, ancestry = []) {
  if (!stableKey.test(key ?? "")) throw new Error(`Invalid stable key "${key}" in ${pack}.`);
  return createHash("sha256").update(JSON.stringify([moduleId, pack, ...ancestry, key])).digest("hex").slice(0, 16);
}

export const embeddedCollections = {
  Actor: {items: "Item", effects: "ActiveEffect"},
  Item: {effects: "ActiveEffect"},
  JournalEntry: {pages: "JournalEntryPage"}
};

export function finalizeSnapshot(manifest, snapshot) {
  const known = new Set((manifest.packs ?? []).map(pack => pack.name));
  for (const name of Object.keys(snapshot)) if (!known.has(name)) throw new Error(`Unknown snapshot pack: ${name}`);
  return Object.fromEntries((manifest.packs ?? []).map(({name, type}) => {
    const input = snapshot[name];
    if (!Array.isArray(input)) throw new Error(`Supply an array in the snapshot for ${name}.`);
    function finalize(doc, kind, ancestry) {
      const {_key, ...data} = doc;
      if (_key != null && data._id != null) throw new Error(`Use one ID source for ${name}/${doc.name ?? _key}.`);
      data._id ??= documentID(manifest.id, name, _key, ancestry);
      if (typeof data._id !== "string" || !/^[a-z0-9]{16}$/i.test(data._id)) {
        throw new Error(`Invalid Foundry ID for ${name}/${doc.name ?? _key}.`);
      }
      for (const [collection, childType] of Object.entries(embeddedCollections[kind] ?? {})) {
        const children = data[collection] ?? [];
        if (!Array.isArray(children)) throw new Error(`${name}/${doc.name}.${collection} must contain document sources.`);
        data[collection] = children.map(child => finalize(child, childType, [...ancestry, data._id, collection]));
      }
      return data;
    }
    return [name, input.map(doc => finalize(doc, doc.documentName ?? type, []))];
  }));
}
