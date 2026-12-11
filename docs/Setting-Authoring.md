# Better SWADE setting authoring

Use the setting’s rule document as source material. For each requested entry, find the relevant passage, inspect the existing compendium document, and consult the capability catalog. Edit the setting’s current generator or source, keeping the setting’s document ID convention. Check the proposed data before rebuilding the affected packs.

## Commands

From Better Setting’s root, run `node tools/setting-authoring.mjs` with one of these arguments.

| Arguments | Result |
| --- | --- |
| `preview swade-allods "<Setting rules.md>" "Impede"` | Read one rule, see the existing item's configured stats and options, compare explicit rule fields, and retrieve relevant capabilities and prior decisions. |
| `rules "<Setting rules.md>" "Impede" --body` | Find matching headings, line ranges, and short excerpts. Skip `--body` to get a compact index. |
| `capabilities "difficult ground"` | Find matching fields and a worked example. The tool reports the installed module version when available. |
| `inspect swade-allods "Impede"` | Find the generated document’s UUID, configured mechanics, and recorded rule decisions. |
| `check swade-allods` | Check generated IDs, references within the setting’s compendiums, declared flag dependencies, and rule decision records. Exit with an error if a check fails. |
| `report swade-allods` | Update the setting’s `AUTOMATION-REPORT.md` from source without touching its compendium databases. |
| `new my-setting "My Setting" rules powers gear` | Create a module folder alongside Better Setting, with a Foundry manifest and authoring sources for the requested packs. |
| `build my-setting powers gear` | Validate a snapshot-based setting, rebuild the selected packs, and refresh its automation report. Close any Foundry world using the affected packs before building. |
| `uuid my-setting powers star-shield` | Calculate the compendium UUID for the permanent source key `star-shield`. |

Both settings are connected. Allods builds its source in memory for these commands. Pro-Bending generates the current content in memory, including the roster, without rewriting `content/packs.json`. Normal compendium builds refresh the report once pack installation succeeds. Continue using the project’s existing Foundry tests for end-to-end behavior.

Start with `preview` when the task names an item or rule. If several headings match, rerun it with `--line N` using the heading line listed in the output. Compare duplicate or variant items by their UUID before choosing one to edit. A source field can have the same meaning as a differently represented Foundry field, such as a range stored as an attribute formula. The preview flags that for review and surfaces passages that indicate a player or GM choice. It compares explicitly labeled modifier costs with options in the selected setting. When using rules from a different setting, verify which source governs before treating a difference as a bug. Review the original passage and active mechanics before assigning a status in the report.

## Record an iteration

Every time you implement or review a rule, add or update its entry in the setting's `authoring.json`. Use a stable ID for the mechanic, even when the item is renamed. A rule with independently automated and manual mechanics can have separate entries.

- **automated** means the stated mechanic runs through the configured workflow.
- **assisted** means the workflow automates part of the mechanic. State what it implements and why the remainder needs table input.
- **manual** means the mechanic is resolved at the table. Record the specific decision or data the system lacks.
- **blocked** means implementation depends on an unresolved rule, API or other dependency. Identify that dependency.

```json
{
  "id": "impede-selective",
  "rule": "Impede · Selective",
  "status": "assisted",
  "source": "content/Powers.md, Impede",
  "implementation": "The casting workflow tracks the Selective modifier cost.",
  "reason": "The trapping controls eligibility and the caster declares the selection.",
  "documents": ["powers.Item.c7622ac651ba2d7b"]
}
```

`documents` is optional. Where supplied, use the UUID without the `Compendium.<module-id>.` prefix. The checker catches stale references. Link existing setting audits with the `references` array. List exact Markdown headings under a reference’s `sections` to bring forward their existing audit tables. The report lists detected automation for all generated compendium documents. It also shows explicit rule decisions, including mechanics handled in setting scripts and the reasons rules remain manual. Field detection alone gives no assurance that the source rule is fully implemented.

For a source-only iteration, run `report` after updating the decisions. If you built packs, the build already updated it. Use `inspect` for a small, relevant slice during authoring. The report is intended for reading between iterations.

## Connect another setting

For a fresh setting, use `new`. Supply pack names to tailor the module, or omit them to start with Rules, Skills, Gear, Powers, Edges, Hindrances, and Effects. Use `--parent` to stage a scaffold outside Foundry’s module directory. An existing setting directory is protected from overwrite. Author the documents in `content/packs.json`, keyed by pack name. Run `build <setting>` to create the compendium databases, then enable the module in Foundry.

For an existing snapshot-based setting, run `init <setting>` beside its manifest. Each entry in the snapshot is a full Foundry document source with either a permanent `_key` for the toolkit to turn into an ID or an existing Foundry `_id` to preserve. Keep the key when changing a display name. Add required or optional module integrations before building a pack that uses their flags. Snapshot builders use `packs/<pack-name>` as the manifest pack path.

For a custom generator, run `init <setting> tools/build-packs.mjs` and wire it to the shared function exported by `tools/authoring/audit.mjs`. Pass the root directory, manifest and in-memory documents to `buildAuthoringReport`. In a source-only mode, pass the arguments starting with `--authoring-inspect`, `--authoring-check` or `--authoring-report` and skip the database write. Call it again without arguments after a normal successful database build. Keep the hook in the Node build scripts. It runs on the authoring machine. Settings can declare truly optional module integrations in `optionalModules`.
