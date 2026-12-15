import {randomUUID} from "node:crypto";
import {existsSync, readFileSync, renameSync, rmSync, writeFileSync} from "node:fs";
import {resolve} from "node:path";
import {indexMarkdown, searchRows} from "./markdown.mjs";
import {configuredOptions, nativeStats} from "./preview.mjs";
import {validateAncestry} from "./ancestry.mjs";

export const readJSON = path => JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));

const capabilities = readJSON(new URL("./capabilities.json", import.meta.url));
const parts = new Map(capabilities.map(recipe => [recipe.id, recipe.fields.map(field => field.split("."))]));
const patterns = new Map(capabilities.filter(recipe => recipe.pattern).map(recipe => [recipe.id, new RegExp(recipe.pattern, "i")]));
const modules = new Set(capabilities.map(recipe => recipe.module).filter(id => id !== "foundry" && id !== "swade"));
const allMechanics = row => [...new Set([...row.mechanics, ...(row.embeddedMechanics ?? [])])];
export {capabilities};

function matchesField(value, path, accepts, index = 0) {
  if (index === path.length) return accepts(value);
  const key = path[index];
  if (key === "*") return Array.isArray(value) && value.some(entry => matchesField(entry, path, accepts, index + 1));
  return matchesField(value?.[key], path, accepts, index + 1);
}

function configured(value) {
  if (Array.isArray(value)) return value.some(configured);
  if (value && typeof value === "object") return Object.keys(value).length > 0;
  return value != null && value !== false && value !== "";
}

function configuredMechanics(doc) {
  return capabilities.filter(recipe => {
    if (recipe.match && ![recipe.match].flat().includes(doc.type)) return false;
    if (recipe.id === "setting.ancestry-limits" && configured(doc.flags?.["swade-better-setting"]?.advancementLimits)) return true;
    if (recipe.requires && !Object.entries(recipe.requires).every(([field, expected]) =>
      matchesField(doc, field.split("."), value => value === expected))) return false;
    const pattern = patterns.get(recipe.id);
    const accepts = recipe.values ? value => recipe.values.includes(value)
      : pattern ? value => typeof value === "string" && pattern.test(value) : configured;
    return parts.get(recipe.id).some(path => matchesField(doc, path, accepts));
  }).map(recipe => recipe.id);
}

function documents(manifest, packs) {
  const rows = [];
  function visit(pack, kind, doc, parent) {
    const uuid = parent ? `${parent.uuid}.${kind}.${doc._id}`
      : `Compendium.${manifest.id}.${pack}.${kind}.${doc._id}`;
    rows.push({pack, kind, doc, parent, uuid, name: doc.name ?? uuid});
    const row = rows.at(-1);
    if (kind === "Actor") for (const item of doc.items ?? []) visit(pack, "Item", item, row);
    if (kind === "Actor" || kind === "Item") for (const effect of doc.effects ?? []) visit(pack, "ActiveEffect", effect, row);
    if (kind === "JournalEntry") for (const page of doc.pages ?? []) visit(pack, "JournalEntryPage", page, row);
  }
  for (const pack of manifest.packs ?? []) {
    for (const doc of packs[pack.name] ?? []) visit(pack.name, doc.documentName ?? pack.type, doc);
  }
  return rows;
}

function ownReferences(value, prefix, found) {
  if (typeof value === "string") {
    if (!value.includes(prefix)) return;
    for (const uuid of value.matchAll(/Compendium\.[\w-]+\.[\w-]+\.[\w-]+(?:\.[\w-]+)+/g)) {
      if (uuid[0].startsWith(prefix)) found.add(uuid[0]);
    }
  } else if (value && typeof value === "object") {
    for (const child of Object.values(value)) ownReferences(child, prefix, found);
  }
}

export function inspectSetting(manifest, packs, config) {
  const rows = documents(manifest, packs);
  const issues = [];
  const byUuid = new Map();
  const required = new Set((manifest.relationships?.requires ?? []).map(entry => entry.id));
  const optional = new Set((config.optionalModules ?? []));
  const undeclared = new Set();
  const prefix = `Compendium.${manifest.id}.`;
  function recordModule(module) {
    if ((module.startsWith("swade-") || modules.has(module)) && module !== manifest.id && !required.has(module) && !optional.has(module))
      undeclared.add(module);
  }
  function inspectSource(source, mechanics) {
    for (const module of Object.keys(source.flags ?? {})) recordModule(module);
    if (typeof source.type === "string" && source.type.includes(".")) recordModule(source.type.split(".")[0]);
    if (!mechanics) return;
    for (const id of configuredMechanics(source)) mechanics.add(id);
    for (const effect of source.effects ?? []) inspectSource(effect, mechanics);
  }
  for (const row of rows) {
    const {doc, parent, uuid} = row;
    if (!doc._id || byUuid.has(uuid)) issues.push(`Missing or duplicate document ID: ${uuid}`);
    byUuid.set(uuid, row);
    row.mechanics = configuredMechanics(doc);
    inspectSource(doc);
    validateAncestry(doc, issue => issues.push(`${row.pack}/${row.name}: ${issue}`),
      source => inspectSource(source, row.embeddedMechanics ??= new Set()));
    for (let ancestor = parent; ancestor; ancestor = ancestor.parent) {
      for (const mechanic of allMechanics(row)) (ancestor.embeddedMechanics ??= new Set()).add(mechanic);
    }
  }
  const docs = rows.filter(row => !row.parent && row.kind !== "Folder");
  for (const row of docs) {
    const found = new Set();
    ownReferences(row.doc, prefix, found);
    for (const uuid of found) if (!byUuid.has(uuid)) issues.push(`${row.pack}/${row.name} links to missing ${uuid}`);
  }
  for (const module of undeclared) issues.push(`Uses flags or document types from ${module} without declaring it required or optional.`);

  const decisions = config.decisions ?? [];
  const ids = new Set();
  for (const decision of decisions) {
    if (!decision.id || ids.has(decision.id) || !decision.rule || !decision.source ||
      !["automated", "assisted", "manual", "blocked"].includes(decision.status) || !decision.reason) {
      issues.push(`Invalid or duplicate rule decision: ${decision.id ?? "(missing id)"}`);
    }
    ids.add(decision.id);
    for (const ref of decision.documents ?? []) {
      if (typeof ref !== "string" || !byUuid.has(prefix + ref)) issues.push(`${decision.id} references missing document ${ref}`);
    }
  }
  return {docs, issues, decisions};
}

const cell = value => String(value).replaceAll("|", "\\|").replace(/[\r\n]+/g, " ");
const tableRow = values => `| ${values.map(cell).join(" | ")} |`;

function previousAuditTables(root, references) {
  const sections = [];
  for (const reference of references) {
    if (!reference.sections?.length) continue;
    const {lines, rows} = indexMarkdown(readFileSync(resolve(root, reference.path), "utf8"));
    for (const row of rows) {
      if (!reference.sections.includes(row.name)) continue;
      const table = lines.slice(row.bodyStart, row.endLine).filter(line => line.startsWith("|"));
      if (table.length) sections.push(`### ${row.name}`, "", `[${reference.title}](${reference.path})`, "", ...table, "");
    }
  }
  return sections;
}

export function formatReport(manifest, result, config, {preview = false, earlier = []} = {}) {
  const {docs, issues, decisions} = result;
  const labels = new Map(capabilities.map(recipe => [recipe.id, recipe.label]));
  const automation = decisions.filter(row => row.status === "automated" || row.status === "assisted");
  const gaps = decisions.filter(row => row.status !== "automated");
  function decisionRows(entries, accessor) {
    return entries.length ? entries.map(row => tableRow([row.rule, row.status, accessor(row), row.source]))
      : ["No entries recorded."];
  }
  const rows = [
    `# ${manifest.title} automation report`, "",
    preview ? "Generated from the current authoring sources. The compendium databases were not rebuilt for this report."
      : "Generated from the setting’s authoring sources after a successful pack build. After a partial build, entries outside the selected packs describe the current source.",
    "Configured fields show what is present in the generated documents. The rule decisions record how the source rules are handled.",
    "", "## Automated and assisted rules", "",
    "| Rule | Status | Implementation | Source |", "| --- | --- | --- | --- |",
    ...decisionRows(automation, row => row.implementation ?? row.reason),
    "", "## Manual, partial and blocked rules", "",
    "| Rule | Status | Remaining work and reason | Source |", "| --- | --- | --- | --- |",
    ...decisionRows(gaps, row => row.reason),
    "", "## Existing rule audits", "",
    ...(config.references ?? []).map(ref => `- [${ref.title}](${ref.path})`),
    "",
    ...earlier,
    "", "## Validation", "",
    ...(issues.length ? issues.map(issue => `- ${issue}`) : ["Local compendium IDs, references, supported ancestry grants, and dependencies passed."]),
    "", "## Configured mechanics by document", "",
    "A document without detected fields may still be handled by setting scripts. Rule decisions and the linked audits document those workflows.",
    "| Compendium | Document | Configured mechanics |", "| --- | --- | --- |",
    ...docs.map(row => tableRow([row.pack, row.name, allMechanics(row).map(id => labels.get(id)).join(", ") || "None detected"])),
    ""
  ];
  return rows.join("\n");
}

export function buildAuthoringReport(root, manifest, packs, args = [], checked) {
  const mode = args.find(arg => ["--authoring-check", "--authoring-inspect", "--authoring-report"].includes(arg));
  const config = readJSON(resolve(root, "authoring.json"));
  if (mode === "--authoring-inspect") {
    console.log(JSON.stringify(inspectDocuments(manifest, packs, config, args[1] ?? ""), null, 2));
    return true;
  }
  const result = checked ?? inspectSetting(manifest, packs, config);
  const relative = "AUTOMATION-REPORT.md";
  const location = resolve(root, relative);
  const preview = mode === "--authoring-report";
  let changed = false;
  if (!mode || preview) {
    const earlier = previousAuditTables(root, config.references ?? []);
    const report = formatReport(manifest, result, config, {preview, earlier});
    if (!existsSync(location) || readFileSync(location, "utf8") !== report) {
      const temp = location + "." + randomUUID() + ".tmp";
      try {
        writeFileSync(temp, report, "utf8");
        renameSync(temp, location);
      } finally { rmSync(temp, {force: true}); }
      changed = true;
    }
  }
  console.log(`${manifest.id}: ${result.docs.length} documents, ${result.decisions.length} decisions, ${result.issues.length} validation findings`
    + (changed ? `. Updated ${relative}.` : ""));
  if (mode === "--authoring-check" && result.issues.length) {
    for (const issue of result.issues.slice(0, 20)) console.log(issue);
    process.exitCode = 1;
  }
  return Boolean(mode);
}

export function inspectDocuments(manifest, packs, config, query) {
  const rows = [];
  for (const pack of manifest.packs ?? []) {
    for (const doc of packs[pack.name] ?? []) {
      if (doc.documentName === "Folder") continue;
      const uuid = `Compendium.${manifest.id}.${pack.name}.${doc.documentName ?? pack.type}.${doc._id}`;
      rows.push({name: doc.name, pack: pack.name, uuid, doc});
    }
  }
  const {matches, results} = searchRows(rows, query, 12, row => `${row.name} ${row.pack}`);
  const decisions = query ? searchRows(config.decisions ?? [], query, 6, row => row.rule).results : [];
  return {matches, results: results.map(({name, uuid, doc}) => {
    const mechanics = new Set();
    function collect(child) {
      for (const id of configuredMechanics(child)) mechanics.add(id);
      validateAncestry(child, () => {}, collect);
      for (const item of child.items ?? []) collect(item);
      for (const effect of child.effects ?? []) collect(effect);
    }
    collect(doc);
    return {name, uuid, type: doc.type, stats: nativeStats(doc), options: configuredOptions(doc), mechanics: [...mechanics]};
  }), decisions};
}
