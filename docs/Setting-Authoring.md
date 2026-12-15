# Better SWADE setting authoring

Use the setting’s rule document as source material. For each requested entry, find the relevant passage, inspect the existing compendium document, and consult the capability catalog. Edit the setting’s current generator or source, keeping the setting’s document ID convention. Check the proposed data before rebuilding the affected packs.

## Commands

From Better Setting’s root, run `node tools/setting-authoring.mjs` with one of these arguments.

| Arguments | Result |
| --- | --- |
| `preview swade-allods "<Setting rules.md>" "Impede"` | Read one rule, see the existing item's configured stats and options, compare explicit rule fields, and retrieve relevant capabilities and prior decisions. |
| `rules "<Setting rules.md>" "Impede" --body` | Find matching headings, line ranges, and short excerpts. Skip `--body` to get a compact index. |
| `capabilities "difficult ground"` | Find matching fields and a worked example. The tool reports the installed module version when available. |
| `capabilities --all` | List the complete catalog, including runtime workflows and world settings. Use keywords for a smaller result. |
| `inspect swade-allods "Impede"` | Find the generated document’s UUID, configured mechanics, and recorded rule decisions. |
| `check swade-allods` | Check generated IDs, references within the setting’s compendiums, declared flag dependencies, and rule decision records. Exit with an error if a check fails. |
| `report swade-allods` | Update the setting’s `AUTOMATION-REPORT.md` from source without touching its compendium databases. |
| `new my-setting "My Setting" rules powers gear` | Create a module folder alongside Better Setting, with a Foundry manifest and authoring sources for the requested packs. |
| `build my-setting powers gear` | Validate a snapshot-based setting, rebuild the selected packs, and refresh its automation report. Close any Foundry world using the affected packs before building. |
| `uuid my-setting powers star-shield` | Calculate the compendium UUID for the permanent source key `star-shield`. |

Both settings are connected. Allods builds its source in memory for these commands. Pro-Bending generates the current content in memory, including the roster, without rewriting `content/packs.json`. Normal compendium builds refresh the report once pack installation succeeds. Continue using the project’s existing Foundry tests for end-to-end behavior.

Start with `preview` when the task names an item or rule. If several headings match, rerun it with `--line N` using the heading line listed in the output. Compare duplicate or variant items by their UUID before choosing one to edit. A source field can have the same meaning as a differently represented Foundry field, such as a range stored as an attribute formula. The preview flags that for review and surfaces passages that indicate a player or GM choice. It compares explicitly labeled modifier costs with options in the selected setting, and summarizes authored ancestry choices, starting dice, costs, limits, and Arcane Background fields without dumping document snapshots. Review the original passage and active mechanics before assigning a status.

## Authoring ancestry and advancement

Use `flags.swade-better-setting.advancementGrants` on an ancestry. Give every grant a stable unique ID. Each `choice` needs two or more named options. Give the options permanent IDs so their selection can be saved in an Initial Advance. Options can bundle multiple grants.

```json
{
  "advancementGrants": [
    {
      "id": "versatility",
      "type": "choice",
      "name": "Versatility",
      "options": [
        {"id": "edge", "name": "An Edge", "grants": [{"id": "free-edge", "type": "chooseEdge"}]},
        {"id": "skills", "name": "Two skills", "grants": [
          {"id": "skill-one", "type": "chooseSkill", "coreBonus": true},
          {"id": "skill-two", "type": "chooseSkill", "coreBonus": true}
        ]}
      ]
    }
  ]
}
```

Fixed item grants use `type: "item"`, `documentName: "Item"` or `"ActiveEffect"`, and a Foundry document snapshot in `source`. Set a starting skill with a `skill` record containing its `key` (SWID, or its normalized skill identifier), `name`, and `source` snapshot. A starting attribute grant looks like `{"id":"strong","type":"attribute","target":"strength","sides":6}`. Starting dice are free. A cost modifier such as `{"id":"slow-learner","type":"cost","target":"smarts","mode":"adjust","amount":1}` adds a point to each purchased Smarts step during Initial Advance. Set `mode: "fixed"` to override the full step cost, and use `target: "skill"` plus the skill’s identity for a named skill. A cost modifier does not define a later Rank restriction.

Add `limit` rows under `advancementGrants` for ancestry-wide caps or inside a choice option for option-specific caps. The editor imports older `advancementLimits` records. It also moves SWADE ancestry item grants into `item` rows with a `native` reference that carries the UUID and any grant mutation. SWADE stores d12+1 as `14`. `anyOneSkill` gives a single player-selected skill an increased limit. For Arcane Backgrounds, set `system.isArcaneBackground` and the `trait`, `powers`, `powerPoints`, and `noPowerPoints` fields under `flags.swade-better-setting.arcaneBackground`. Better Powers handles the spellcasting entry. Test Initial Advance with the chosen ancestry to confirm which option applies, that its starting dice are free, and that an eligible Edge or the requested number of distinct skills can be selected.

## Module boundaries

| When the rule needs | Author it in |
| --- | --- |
| An opposed reaction tied to the casting roll or an Evasion roll | Better Templates placement behavior. Use `@casting-trait` when the opposed TN comes from the original cast. |
| A conditional rule, effect levels, onset, lingering, or equipment granted while an effect is active | Better Effects. Record the tags or predicates that activate the result and test both matching and nonmatching rolls. |
| Extra damage dice from a modifier or raise | The Power option’s `changes`, or the template option for placed region damage. Check which roll the change is intended to affect. |
| Attachment mounts, special ammunition or reach and free attacks | Better Combat and its Better Effects tags. Start with native weapon fields, then configure the attachment slot or matching supply code. |
| Footprints, equipment slots, containers or natural weapons | Grid Inventory item configuration. Verify routing and fit using the live grid. |
| Custom hit locations or called-shot gear | Better Called Shots item or actor data. |
| Purchase tiers or trackable resources | Better Money item tiers and world economy settings, or Resources & Reputation world trackers. Record required world setup in the setting audit. |
| Chases, Dramatic Tasks and HUD behavior | Better Subsystems scene controls and SWADE HUD runtime entry points. Verify the authored documents through those entry points. |

Entries with an empty `fields` list describe tools or world setup. The report’s document inventory only marks capabilities it can detect in persisted source data. A detected field still needs a rule decision and a play test before its mechanic can be called automated.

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
