import {spawnSync} from "node:child_process";
import {existsSync, readFileSync, writeFileSync} from "node:fs";
import {isAbsolute, relative, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {buildAuthoringReport, capabilities, inspectDocuments, readJSON} from "./authoring/audit.mjs";
import {rulePassages, searchRows} from "./authoring/markdown.mjs";
import {previewEntry} from "./authoring/preview.mjs";
import {buildSnapshotPacks} from "./authoring/pack-builder.mjs";
import {documentID, finalizeSnapshot, scaffoldSetting} from "./authoring/scaffold.mjs";

const modules = fileURLToPath(new URL("../../", import.meta.url));
const [command, ...args] = process.argv.slice(2);
const print = value => console.log(JSON.stringify(value, null, 2));

function settingFolder(input) {
  if (!input) throw new Error("Specify a setting module directory or its installed module ID.");
  return existsSync(input) ? resolve(input) : resolve(modules, input);
}

function recipes(terms) {
  const query = terms.filter(term => term !== "--all").join(" ");
  const {matches, results} = searchRows(capabilities, query, terms.includes("--all") ? capabilities.length : 12,
    row => `${row.id} ${row.module} ${row.label} ${row.guide} ${row.fields.join(" ")}`);
  print({matches, results: results.map(installedRecipe)});
}

const versions = new Map();
function installedRecipe(recipe) {
  if (!versions.has(recipe.module)) {
    const installed = resolve(modules, recipe.module === "swade" ? "../systems/swade/system.json" : `${recipe.module}/module.json`);
    versions.set(recipe.module, existsSync(installed) ? readJSON(installed).version : null);
  }
  const version = versions.get(recipe.module);
  const example = resolve(modules, recipe.example);
  const installedVersion = version?.includes("#{VERSION}#") ? "development checkout" : version;
  return {...recipe, installedVersion, example: existsSync(example) ? example : recipe.example};
}

function ruleSearch(path, query, body) {
  if (!path) throw new Error("Specify a Markdown file.");
  print({file: resolve(path), ...rulePassages(readFileSync(path, "utf8"), query, {limit: body ? 4 : 16, excerpt: body})});
}

function settingInput(path) {
  const cwd = settingFolder(path);
  const config = readJSON(resolve(cwd, "authoring.json"));
  const input = resolve(cwd, config.build ?? config.snapshot ?? "content/packs.json");
  const inside = relative(cwd, input);
  if (!inside || inside.startsWith("..") || isAbsolute(inside)) throw new Error("The authoring input must be in the setting directory.");
  return {cwd, config, input};
}

function readSnapshot(cwd, input) {
  const manifest = readJSON(resolve(cwd, "module.json"));
  return {manifest, snapshot: finalizeSnapshot(manifest, readJSON(input))};
}

function runBuilder(mode, path, query) {
  const {cwd, config, input} = settingInput(path);
  const options = [mode, ...(query ? [query] : [])];
  if (!config.build) {
    const {manifest, snapshot} = readSnapshot(cwd, input);
    buildAuthoringReport(cwd, manifest, snapshot, options);
    return;
  }
  const child = spawnSync(process.execPath, [input, ...options], {cwd, stdio: "inherit"});
  if (child.error) throw child.error;
  process.exitCode = child.status ?? 1;
}

function preview(path, file, terms) {
  if (!file) throw new Error("Specify a setting module, a Markdown file, and a rule title or --line.");
  const lineIndex = terms.indexOf("--line");
  const line = lineIndex === -1 ? undefined : Number(terms.splice(lineIndex, 2)[1]);
  if (lineIndex !== -1 && (!Number.isInteger(line) || line < 1)) throw new Error("--line requires a heading line number.");
  const query = terms.join(" ").trim();
  if (!query && !line) throw new Error("Specify a rule title or --line.");
  const source = rulePassages(readFileSync(file, "utf8"), query, {line});
  if (source.matches !== 1) {
    const headings = source.results.map(({name, section, line}) => ({name, section, line}));
    return print({file: resolve(file), matches: source.matches, headings,
      next: headings.length ? "Select a heading line with --line." : "Try a different rule title."});
  }
  const passage = source.results[0];
  const {cwd, config, input} = settingInput(path);
  let inspection;
  if (config.build) {
    const child = spawnSync(process.execPath, [input, "--authoring-inspect", passage.name], {cwd, encoding: "utf8", windowsHide: true});
    if (child.error) throw child.error;
    if (child.status !== 0) throw new Error(child.stderr.trim() || child.stdout.trim() || "Authoring builder failed.");
    inspection = JSON.parse(child.stdout);
  } else {
    const {manifest, snapshot} = readSnapshot(cwd, input);
    inspection = inspectDocuments(manifest, snapshot, config, passage.name);
  }
  const result = previewEntry(passage, inspection, capabilities);
  result.capabilities = result.capabilities.map(installedRecipe);
  print({file: resolve(file), passage, ...result});
}

try {
  switch (command) {
    case "rules": {
      const [path, ...query] = args.filter(arg => arg !== "--body");
      ruleSearch(path, query.join(" "), args.includes("--body")); break;
    }
    case "capabilities": recipes(args); break;
    case "inspect": runBuilder("--authoring-inspect", args[0], args.slice(1).join(" ")); break;
    case "preview": preview(args[0], args[1], args.slice(2)); break;
    case "check": runBuilder("--authoring-check", args[0]); break;
    case "report": runBuilder("--authoring-report", args[0]); break;
    case "new": {
      const [id, title, ...packs] = args;
      const index = packs.indexOf("--parent");
      const parent = index === -1 ? modules : packs.splice(index, 2)[1];
      if (!id || !parent) throw new Error("Specify a module ID and title. --parent requires a directory.");
      const root = resolve(parent, id);
      const manifest = scaffoldSetting(root, id, title, packs.length ? packs : ["rules", "skills", "gear", "powers", "edges", "hindrances", "effects"]);
      print({root, id: manifest.id, packs: manifest.packs.map(pack => pack.name)});
      break;
    }
    case "build": {
      const {cwd, config, input} = settingInput(args[0]);
      if (config.build) throw new Error("This setting uses a custom build. Use its existing pack builder.");
      const {manifest, snapshot} = readSnapshot(cwd, input);
      await buildSnapshotPacks(cwd, manifest, snapshot, config, args.slice(1));
      break;
    }
    case "uuid": {
      const [path, name, key] = args;
      const {cwd, config} = settingInput(path);
      if (config.build) throw new Error("This setting uses a custom ID scheme. Use inspect to find its existing UUIDs.");
      const manifest = readJSON(resolve(cwd, "module.json"));
      const pack = manifest.packs?.find(pack => pack.name === name);
      if (!pack) throw new Error(`Unknown compendium: ${name}`);
      console.log(`Compendium.${manifest.id}.${name}.${pack.type}.${documentID(manifest.id, name, key)}`);
      break;
    }
    case "init": {
      const root = settingFolder(args[0]);
      const manifest = readJSON(resolve(root, "module.json"));
      const target = resolve(root, "authoring.json");
      const input = args[1] ? {build: args[1]} : {snapshot: "content/packs.json"};
      writeFileSync(target, JSON.stringify({...input, references: [], optionalModules: [], decisions: []}, null, 2) + "\n", {flag: "wx"});
      console.log(`Created ${target} for ${manifest.id}.`);
      break;
    }
    default: console.log([
      "Setting authoring",
      "  rules <file.md> [title words] [--body]",
      "  capabilities [keywords] [--all]",
      "  inspect <setting> [item or compendium]",
      "  preview <setting> <file.md> [rule title] [--line N]",
      "  check <setting>",
      "  report <setting>",
      "  new <module-id> <title> [pack names] [--parent directory]",
      "  build <setting> [pack names]",
      "  uuid <setting> <pack> <source key>",
      "  init <setting> [build script]"
    ].join("\n"));
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
