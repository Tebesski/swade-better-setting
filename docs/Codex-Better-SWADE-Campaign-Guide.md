# Codex guide to Better Setting and Better SWADE campaign automation

Reference for Codex working on an existing Foundry campaign. Written against the installed Better SWADE source on 25 November 2026, Foundry v14 and SWADE system 6.x. The game rules reference is SWADE Adventure Edition v5.4. System version numbers and rules edition numbers are separate.

Use Better Setting as the campaign content hub. Store mechanics in actual Items, ActiveEffects, Regions and module configuration, and use the modules' normal execution paths for rolls, effects, resource spending and damage. Read the running installation before changing content because APIs and schemas can evolve.

This file can be attached to a Codex conversation. For NPC balance, also attach `SWADE-NPC-Balance-Guide.md` from the same documentation directory. That guide contains the detailed CR model, assumptions and encounter forecast limitations.

## Instructions for Codex

When asked to build campaign content, carry it through creation, linking and verification. Explain the resulting mechanics and identify anything requiring GM adjudication. A description saying that a weapon deals extra damage needs a corresponding mechanic if automation was requested.

1. Determine the campaign's intended rule, recipient, trigger, duration, resource cost and success or raise behavior.
2. Inspect the active modules and existing campaign examples. Locate actual UUIDs and registered document types.
3. Choose the module that owns each mechanic using the table below.
4. Build the smallest complete prototype through the supported editor or verified document schema.
5. Link its dependent effects, macros, powers or containers. Resolve every UUID.
6. Test the normal user entry point on a disposable actor or scene. Test expiration and a page reload as well as initial activation.
7. Expand the verified prototype into the requested collection. Report created documents, dependencies, costs and remaining manual decisions.

Use world copies for campaign-specific changes to packaged content. Honor the user's existing authorization. A request to create campaign items authorizes the necessary reversible content edits. Confirm genuinely destructive changes when their consequences exceed that request.

## Module responsibilities

| Module ID | Responsibility | Authoring route |
|---|---|---|
| `swade-better-setting` | Shared libraries, skills, actions, modifier catalog, NPC construction and CR, Bestiary Browser, parties, common settings and targeting | Better SWADE Compendium, NPC Builder, party sheet, settings |
| `swade-better-effects` | Flags, conditional changes, AEGIS, effect templates, roll notes, roll requests, lingering recovery and damage integration | AEGIS, effect and flag pickers, Generate Request |
| `swade-better-powers` | Spellcasting entries, per-entry No Power Points, power modifiers and raises, cast choices, power timers and effect application | Actor Powers tab, Power Mod/Raise tab, Casting Options |
| `swade-better-templates` | Template placement, Regions, spatial and timed behaviors, attachments and template modifier variants | Template Automation editor and Templates library |
| `swade-better-usables` | Consumable uses, charge pools, recipients, coatings, recharge, sounds and activation behaviors | Consumable editor and normal Use action |
| `swade-grid-inventory` | Grid item footprints, container storage, slots, access and party vault grids | Inventory settings, container editor and party Upgrades |
| `swade-better-money` | Currency definitions, physical denominations, wallets, transactions and distribution | Money catalog and wallet manager |
| `swade-hud` | Player-facing shortcuts, action panels, effect panels and integration with the above mechanics | Native HUD shortcuts for the actor |
| `swade-better-called-shots` | Called-shot choices and their integration with rolls | Inspect its installed settings and roll controls |
| `swade-better-subsystems` | Chase and Dramatic Task management | Subsystem Manager |
| `swade-better-mounts-and-vehicles` | Mounted and vehicle workflows when installed | Inspect its current manifest and source before authoring |

Foundry and SWADE remain the owners of actors, embedded items, skills, initiative, conditions and native rolls. Targeted Damage and SWADE Tools are optional damage adapters used by Better Effects. Determine which adapter is active in the actual world.

## Runtime discovery

Run browser examples in the connected Foundry client after `game.ready`. A terminal Node.js process has filesystem access but does not have the live `game`, `canvas` or Foundry document globals.

```js
if (!game.ready || game.system.id !== "swade") {
  throw new Error("Open the SWADE world and wait for it to finish loading.");
}
const moduleIds = [
  "swade-better-setting", "swade-better-effects", "swade-better-powers",
  "swade-better-templates", "swade-better-usables", "swade-grid-inventory",
  "swade-better-money", "swade-hud", "swade-better-called-shots",
  "swade-better-subsystems"
];
console.table(moduleIds.map(id => {
  const module = game.modules.get(id);
  return {id, active: !!module?.active, version: module?.version,
    api: Object.keys(module?.api ?? {}).join(", ")};
}));
console.table([...game.packs].map(pack => ({
  id: pack.collection, type: pack.documentName, locked: pack.locked
})));
console.log(Object.keys(CONFIG.Item.dataModels));
console.log(Object.keys(CONFIG.Actor.dataModels));
```

Check each dependency's `module.json` for required packages and minimum versions. Better Setting's manifest requires SWADE 6.0.0 or later, while individual companions can require a later patch. Placeholder versions such as `#{VERSION}#` in development manifests do not identify a release.

Prefer `game.modules.get(id)?.api` when that module exposes the needed operation. Some APIs open interactive dialogs and return a sheet rather than a created document. Better Usables currently installs hooks without publishing a general `.api` object. Do not invent methods such as `usables.api.use()`.

### Source locations

Paths below are relative to Foundry's `Data/modules` directory, making this reference portable between local hosting and Forge. Read modules through their actual installed location. For imports in Forge, use the same URL resolution approach as the installed integration code. Filesystem paths are not browser import URLs.

| Subject | Source to inspect |
|---|---|
| Setting API and startup | `swade-better-setting/scripts/main.mjs` |
| Skills | `scripts/skills.mjs`, `library.mjs`, `creation.mjs`, `integrations.mjs` in Better Setting |
| Shared modifiers | Better Setting `scripts/modifier-library.mjs` |
| Actions | Better Setting `scripts/action-library.mjs` |
| NPCs and rating | Better Setting `scripts/npc-builder.mjs`, `npc-data.mjs`, `npc-math.mjs`, `npc-tools.mjs` |
| Encounter simulation | Better Setting `scripts/encounter-forecast.mjs`, `encounter-job.mjs`, `encounter-worker.mjs` |
| Archetypes, ancestries and movement | Better Setting `scripts/npc-presets.mjs`, `npc-ancestries.mjs`, builder editors |
| Parties | Better Setting `scripts/party-folders.mjs`, `party-sheet.mjs`, `party-vaults.mjs`, `party-stash.mjs` |
| Flags and conditional effects | Better Effects `scripts/flags.mjs`, `rules.mjs`, `effects.mjs`, `editors.mjs`, `constants.mjs` |
| Requests and lingering recovery | Better Effects `scripts/requests.mjs`, `request-data.mjs`, `lingering.mjs` |
| Chat target actions and damage | Better Effects `scripts/opposed.mjs`, `inline-damage.mjs`, `damage.mjs`, `damage-state.mjs` |
| Power schema | Better Powers `scripts/powers-data.mjs`, `behavior-data.mjs`, `constants.mjs` |
| Casting and damage | Better Powers `scripts/cast-results.mjs`, `cast-options.mjs`, `power-damage.mjs`, `apply-effects.mjs` |
| Template schema and execution | Better Templates `scripts/data.mjs`, `runtime.mjs`, `region-handler.mjs`, `variants.mjs` |
| Consumable schema and activation | Better Usables `scripts/data.mjs`, `consumption.mjs`, `recipients.mjs`, `coatings.mjs`, `pools.mjs` |
| Money operations | Better Money `scripts/main.mjs`, `catalog.mjs`, `wallet.mjs`, `economy.mjs` |
| Complete content examples | Better Setting `tools/gear-catalog.mjs`, `gear-items.mjs`, `gear-effects.mjs`, `gear-macros.mjs` |

## Content identity and repeatable edits

Resolve references with `fromUuid(uuid)` and verify the resulting document type and ownership. Names can repeat across packs and actors. Use the selected UUID or a campaign-specific stable marker to find content again.

For recurring authoring scripts, use a stable identifier inside a campaign-owned flag and update the matching document on later runs. Preserve unrelated flags and fields. Replacing a whole flags object can erase another module's configuration. Use dotted update paths for narrow edits.

Use `document.toObject()` when taking a serializable source copy. Prepared values can contain bonuses from active effects. A copied library item should preserve its source defaults rather than bake temporary bonuses into them. Remove instance IDs and runtime flags when creating an independent copy. Inspect the destination schema for required fields and custom item types.

Await mutations in dependency order. Create effect templates and macros before items that reference them. A multi-document operation can fail partway, so record created UUIDs and reuse them on retry. Validate links before announcing completion.

Use Foundry document operations such as `createEmbeddedDocuments`, `update` and `deleteEmbeddedDocuments`. Direct assignments to prepared objects and `_source` do not persist a campaign change correctly. Avoid editing a running world's database files or LevelDB compendiums on disk.

## Better Setting API quick reference

Retrieve it with `game.modules.get("swade-better-setting").api`.

| Member | Usage and return expectations |
|---|---|
| `openCompendium()` | Opens the hub with Skills, Actions, Templates and Modifiers |
| `openLibrary()` | Opens the skill library |
| `openActorSkills(...)` | Actor skill picker integration. Inspect `integrations.mjs` for arguments before calling |
| `createSkill({actor, data})` | Opens a draft using the system skill editor. Returns the draft sheet |
| `openTraitPicker(onSelect, options)` | Shared attribute and skill picker. Inspect the callback row before extracting its value |
| `openBestiary()` | Opens the NPC browser |
| `openNPCBuilder(...)` | Opens the builder. Read its current signature before passing options |
| `openInventoryItemBuilder(...)` | Opens inventory creation including improvised weapons |
| `openModifierLibrary({item})` | Opens the modifier catalog, optionally for importing into a power |
| `saveModifierToLibrary(item, id)` | Saves an existing local modifier. Can prompt about name collisions |
| `applyLibraryModifier(item, id)` | Imports an Individual catalog modifier into an owned Power and its template configuration |
| `getGlobalModifiers(item, kind, local)` | Returns applicable catalog modifiers for `kind` equal to `powers` or `templates` |
| `libraryActions()` | Reads the action library |
| `resolveCompendiumName(...)` | Shared replacement or numbered-copy flow. Inspect arguments before calling |
| `withAdvancedTargeting(...)` | Existing targeting interception helper. Inspect its signature and native callers |
| `writeModifierDrag`, `readModifierDrag`, `hasModifierDrag` | Module drag payload helpers |

An exposed helper is an integration surface, not a promise that arbitrary argument shapes are supported. Use the source call sites whenever the table leaves a signature open.

## Skills and actions

The Skills library is the world Item compendium `world.better-setting-skills`. Initialization runs through the primary active GM and seeds standard names and linked attributes once. Descriptions can come from installed skill sources. Deleting a seeded skill is meaningful, so preserve the initialization setting during ordinary campaign edits.

Skill content uses native SWADE fields including `system.attribute`, `system.die.sides`, `system.die.modifier`, `system.wild-die.sides`, `system.isCoreSkill`, `system.description` and `system.source`. Core skills are automatically added when characters and NPCs are created. Audit the result before adding another copy by script.

```js
await game.modules.get("swade-better-setting").api.createSkill({
  data: {
    name: "Dreamwalking",
    system: {
      attribute: "spirit", die: {sides: 4, modifier: 0},
      "wild-die": {sides: 6}, isCoreSkill: false,
      source: "Campaign", description: "<p>Navigate and interpret shared dreams.</p>"
    }
  }
});
```

This opens a draft. The user commits it through Add Skill. Add `{actor: targetActor}` to author an actor skill. In the UI, actor skills open for editing when added. The picker supports favorites and core grouping. Right-click a library entry to open it. The optional Add to Skill Compendium checkbox supports saving a newly named actor skill through the pending-library process.

For scripted library writes, inspect `library.mjs` and its `storeSkill(document)` helper, which deduplicates normalized names and requires an unlocked library and GM. That helper is an internal module export, rather than a `.api` method.

The Actions library is `world.better-setting-actions`. Actions are native `action` Items, and weapons or other items can also define additional actions. Inspect a configured item for the exact current additional-action schema. Set the action trait and its own range when relevant. Descriptions should explain resolution and exceptions, and linked effects should implement requested numerical changes.

Better Setting excludes the basic packs `swade.skills`, `swade.edges`, `swade.hindrances` and `swade.powers` from its normal content browsers. Prefer the campaign libraries, owned premium sources and world items. The skill seeding code can still consult the basic skill source during initial setup.

## Flags and predicates

Better Effects authored tags live at `flags.swade-better-effects.tags` as an array. Normalize through `effects.api.normalizeFlags`. A flag labels content for matching. It needs a change, behavior or native rule to perform an action.

```js
const effects = game.modules.get("swade-better-effects").api;
const tags = effects.normalizeFlags([
  ...(targetActor.getFlag("swade-better-effects", "tags") ?? []),
  "undead", "crypt-guardian"
]);
await targetActor.setFlag("swade-better-effects", "tags", tags);
console.log(effects.getFlags(targetActor));
```

`getFlags` includes module-derived context. Its output can include temporary flags from effects, equipped items and other integrations. Store deliberate authored tags. Automatically derived illumination and condition tags should be allowed to follow their runtime sources.

Predicates use these shapes.

```json
{
  "op": "all",
  "children": [
    {"op": "flag", "source": "roll", "flag": "damage"},
    {"op": "any", "children": [
      {"op": "flag", "source": "target", "flag": "undead"},
      {"op": "flag", "source": "target", "flag": "lycanthrope"}
    ]}
  ]
}
```

Supported sources are `roll`, `opposed`, `attacker`, `target`, `item` and `actor`. `actor` means the effect owner. `opposed` means the opposed roll context. `not` uses a single `child`, while `all` and `any` use `children`. Flag patterns accept `*`. Normalization produces lower-case ASCII hyphenated identifiers. Use explicit flags when campaign names contain characters that normalization removes.

The predicate evaluator requires roll context for roll-dependent tests. In diagnostic calls to `testPredicate`, supply `hasRoll: true` and the relevant flag arrays. A test for the absence of a roll flag must not accidentally become an unconditional actor bonus.

## Effects and AEGIS

Use AEGIS to author native changes with Better Effects conditions, notes, restrictions and lingering recovery. A reusable effect template is an Item of type `swade-better-effects.effect` containing one or more embedded ActiveEffects. Applying it creates ActiveEffects on the recipient.

SWADE 6 stores these changes in `effect.system.changes`. Each change can contain `key`, string `value`, operation `type`, `phase` and `priority`. Native Foundry examples using numeric `mode` and top-level `changes` can target a different schema. Compare with a newly saved AEGIS effect before writing a source payload.

Better Effects binds conditions to changes by array position and a signature. For each change, its condition entry uses

```js
const signature = JSON.stringify([
  change.key, change.type, change.value, change.phase, change.priority
]);
const condition = {signature, predicate};
```

The condition array lives at `flags.swade-better-effects.conditions`. Changes and signatures must be rebuilt together if their contents or order change. Mismatched signatures cause conditional automation to be ignored. Use editor-generated data or the catalog builder's approach.

Useful keys demonstrated by the installed catalog include `system.pace.ground`, `system.pace.running.mod`, `system.stats.toughness.value`, `system.stats.globalMods.attack`, `system.stats.globalMods.damage` and skill selectors such as `@Skill{Notice}[system.die.modifier]`. Virtual defense keys include `sbe.resistance`, `sbe.weakness` and `sbe.immunity`. Read `constants.mjs` and `rules.mjs` before composing virtual changes. Damage resistance predicates usually test the incoming roll's damage type. An attack bonus against undead tests the target's flag.

Roll notes use keys beginning `sbe.rollNote.`. The catalog builds a note key by appending `encodeURIComponent` of its underlying roll selector. Use the Notes editor or copy a verified note source. Descriptions alone do not create roll notes.

```js
const template = await fromUuid(templateUuid);
if (template?.type !== "swade-better-effects.effect") {
  throw new Error("Choose a Better Effects template Item.");
}
await game.modules.get("swade-better-effects").api
  .applyEffectTemplate(template, recipientActor);
```

This API requires recipient ownership. It refreshes effect application timing and clears stale lingering state. Repeated calls can create repeated effects, so decide stacking and replacement policy before activation. For hostile recipients, use the authorized application flow or GM session supplied by the module.

Set duration and expiry in the native SWADE format. The installed catalog uses `{value, units, expiry}` with choices such as rounds, minutes and `turnStart` or `turnEnd`. Test expiration in combat. Effects that recur or ask for recovery also use Better Effects `lingering` configuration with timing, trait, TN, required progress, outcome actions and raise thresholds. Copy a complete saved example, including referenced consequences.

The following creates a new reusable ward template as a GM. Applying it to an actor grants five rounds of resistance to fire damage. Each run creates a new template, so use a recorded UUID for later edits.

```js
if (!game.user.isGM) throw new Error("Create campaign templates as a GM.");
const change = {
  key: "sbe.resistance", value: "3", type: "subtract",
  phase: "initial", priority: null
};
const predicate = {op: "flag", source: "roll", flag: "fire"};
const template = await CONFIG.Item.documentClass.create({
  name: "Ember Ward", type: "swade-better-effects.effect",
  img: "icons/svg/shield.svg",
  system: {description: "<p>Reduce incoming fire damage by 3 for five rounds.</p>"},
  effects: [{
    name: "Ember Ward", img: "icons/svg/shield.svg", transfer: false,
    disabled: false, statuses: [],
    duration: {value: 5, units: "rounds", expiry: "turnStart"},
    system: {changes: [change], conditionalEffect: true},
    flags: {"swade-better-effects": {
      tags: ["ward", "ember-ward"],
      conditions: [{
        signature: JSON.stringify([
          change.key, change.type, change.value, change.phase, change.priority
        ]), predicate
      }]
    }}
  }]
});
console.log(template.uuid);
```

Verify the template in AEGIS, then apply it through the API example above or a configured Power or usable. Test a fire-tagged incoming damage roll and a differently tagged damage roll to verify its predicate.

## Roll requests

Better Effects publishes request building and posting operations. Request Description becomes a note accompanying the requested roll. Penalty becomes a normal toggleable roll modifier. Recipients are User IDs.

```js
const effects = game.modules.get("swade-better-effects").api;
const request = effects.buildRollRequest({
  trait: "Notice", tn: 4, penalty: 2,
  flags: ["investigation", "crypt"],
  description: "On success, discover the concealed catch. On a raise, detect the trap too.",
  recipients: []
});
await effects.generateRollRequest(request);
```

Run posting as a GM or Assistant GM recognized by `game.user.isGM`. An empty recipients array makes a public request. Chosen player recipients receive a whisper that also includes the posting GM. The builder converts either sign of a nonzero penalty to a negative magnitude. Use `modifier` for an intended positive modifier. Skill names must match the campaign's actual names.

Use `openRollRequest` for interactive authoring and inspect its signature first. Prefer the existing requested-roll path so trait resolution, Wild Die, modifiers, note flags and result records are included.

## Spellcasting entries and powers

Spellcasting entry configuration is stored on the actor at `flags.swade-better-powers.spellcastingEntries`. Entries have stable IDs and fields including `name`, `arcane`, `trait` and optional `noPowerPoints`. Powers are associated through `system.arcane`, and their action trait is `system.actions.trait`. The special General entry uses the internal arcane key `general`, while powers in that entry can have an empty arcane string.

Use the Powers tab entry settings to create or rename entries, select a trait, and choose No Power Points. Add powers through the entry's plus button or drag into that entry. Confirm that both the arcane field and action trait inherit correctly. When scripting a collection, copy one editor-created entry and inspect its PP pool keys and matching powers before generating the rest.

An Arcane Background Edge can seed an entry by parsing text of the form `Arcane Skill: Weird Science (Smarts)`. The Edge must also carry the native Arcane Background setting. Use the system editor to verify that setting's current field. The parser falls back when it cannot identify a skill. Exact skill names and matching actor skills remain necessary.

Per-entry `noPowerPoints` takes precedence when explicitly set, otherwise the global SWADE setting supplies the default. Better Powers computes the base No PP penalty as `-ceil(max(0, totalCost) / 2)` and adds applicable maintenance penalties. A 5 PP cast starts at −3. Let the module construct its normal toggleable penalty and cost breakdown.

Power APIs include `getModifiers(item)`, `powerChatDescription(item)`, `usesNoPowerPoints(item)`, `getCastContext(message)`, `openCastOptions(...)`, and damage option helpers. The cast context belongs to the particular message. Casting Options should modify that cast through its existing interface rather than overwrite the base Power for every future cast.

## Individual and Global modifiers

The Modifiers catalog is the world setting `swade-better-setting.modifierCompendium`. Its entries contain `id`, `name`, `global`, `powers` and `templates`. The legacy modifiers compendium can remain from a migration. Use the hub's Modifiers editor as the current authoring route.

An Individual entry is reusable and can be copied into a power. A Global entry is provided to every Power by default. Globals are omitted from the generated power description, and duplicate IDs or normalized names already present locally suppress the corresponding global entry.

Local power modifiers live at `flags.swade-better-powers.powerModifiers`. Template counterparts live under `flags.swade-better-templates.automation.modifiers`. Names, descriptions and option costs are shared across the two views, while their behavior payloads have distinct schemas.

Example local modifier source

```js
const modifier = {
  id: foundry.utils.randomID(), name: "Intensified", description: "<p>Add an extra damage die.</p>",
  options: [{
    id: foundry.utils.randomID(), label: "Extra die", cost: 2,
    changes: [{
      id: foundry.utils.randomID(), type: "addDamageDice", enabled: true,
      label: "Extra damage", system: {formula: "1d6x"}
    }]
  }]
};
const current = power.getFlag("swade-better-powers", "powerModifiers") ?? [];
await power.setFlag("swade-better-powers", "powerModifiers", [...current, modifier]);
```

`power` must be a resolved owned Power document. This demonstrates the Power behavior format. Use the shared editor to configure corresponding template behavior and preserve synchronization. A modifier can have several options, each with its own label, signed numerical cost and behavior list. The option's cost changes PP accounting. A numerical effect such as damage requires its own behavior.

Supported Power behavior types include `adjustDuration`, `increaseDieType`, `addDamageDice`, `chatMessage`, `removeEffect`, `executeMacro`, `executeScript` and `addEffect`. Read `behavior-data.mjs` for their complete fields. Die increases can opt into `flatOverflow`, producing flat increases beyond d12. Raise behaviors are stored separately as `powerRaises`, with positive integer `level` values and their own `changes`.

Global modifiers offer Add Power Modifier and Add Template Modifier. Configure the appropriate behavior in each. Use `saveModifierToLibrary(power, modifierId)` to save an existing modifier and `applyLibraryModifier(power, catalogId)` to import an Individual one. Both can prompt about collisions. Do not silently replace a catalog entry with the same name. The UI supports replacement or a numbered copy.

## Templates and spatial automation

Use Better Templates for effects that depend on location or time within an area. Select the permitted native template sizes on the source item, then open Template Automation. The stored configuration is `flags.swade-better-templates.automation`.

The API exposes `defaultAutomation(item)`, `defaultBehavior(type)`, `readAutomation(item)`, `placeTemplate(itemOrUuid, shapeKey, options)` and cleanup helpers. Build configuration from these factories so the current required defaults are present.

```js
const templates = game.modules.get("swade-better-templates").api;
const automation = templates.defaultAutomation(power);
automation.shapes = ["medium", "large"];
automation.expiration = {...automation.expiration, enabled: true, amount: 3, unit: "rounds"};
const damage = templates.defaultBehavior("rollDamage");
damage.triggers = ["tokenEnter"];
damage.system.formula = "2d6x";
damage.system.flags = "fire, magic";
automation.behaviors.push(damage);
await power.setFlag("swade-better-templates", "automation", automation);
```

This example replaces the automation configuration and is appropriate for a new Power. When editing existing content, read its existing automation and preserve unrelated behaviors. Set native possible-template fields too, or confirm they already agree with the selected shapes. The API shape keys include `small`, `medium`, `large`, `scone`, `cone`, `stream`, `smallRing`, `mediumRing` and `largeRing`. The placement preset codes can differ from these keys.

Behavior triggers include placement, entry, exit, movement within, turn start or end, round start or end and while within. Configure ally, enemy, placer or all-token targeting, required and excluded flags, timing and cleanup deliberately. Inspect whether an effect is intended to be removed on leaving or to persist after exposure.

Available behavior families include effect application, damage, cover, darkness adjustment, light, sound, tiles, walls and movement restrictions. The live behavior catalog in `data.mjs` is authoritative. Some changes are cast-only. Passive behaviors and event actions have different execution paths.

Use module placement and cleanup to preserve managed Regions, attached objects, expiration, chat references and power-maintenance links. Creating a visual MeasuredTemplate alone does not configure this automation. Automated non-GM placement may require an active GM. Script and macro behaviors can require explicit code trust through the installed module's trust mechanism.

## Consumables and coatings

Author a native `consumable` Item through Better Usables. Native charges live under `system.charges`, and Better Usables maps use IDs to behavior configuration.

| Path | Meaning |
|---|---|
| `system.charges.hasCharges` | Whether the item has charges |
| `system.charges.charges` | Native use rows with IDs, names, values, maxima and recharge |
| `flags.swade-better-usables.shared` | Whether uses draw from a shared pool |
| `flags.swade-better-usables.sharedPool` | Shared `max`, `value`, `rechargeType` and `rechargeAmount` |
| `flags.swade-better-usables.useConfig[useId]` | Description, cost and separate-pool choice |
| `flags.swade-better-usables.uses[useId]` | Behavior-ID map for this use |
| `flags.swade-better-usables.coating` | Enables coating handling |
| `flags.swade-better-usables.coatingFilter` | Eligible item filter |

Behavior records demonstrated by the catalog include `effect` with `effectUuid` and optional embedded `effectSource`, `macro` with `macroUuid`, `note` with HTML, `roll` with formula, flags and damage boolean, and `request` with request data. The same use ID must identify its native charge row and all related maps.

A usable must specify its activation recipient. Coatings act on eligible items such as weapons. A poison use assumes the GM has confirmed exposure unless the authored activation explicitly models exposure. Damage and attack accuracy are separate steps. A damage behavior by itself supplies the damage roll after exposure or a confirmed hit.

Use normal Use activation to spend charges, select recipients, execute behaviors and play configured sounds. Repeatedly applying the effect template by script bypasses consumption. Recharge types and fields should come from a current saved example. Reusable items and items destroyed on depletion need different native settings.

Better Setting's catalog macros receive the acting actor and Better Usables scope. For example, `restoreCondition(actor, {item, use, targetActor})` reads `flags.swade-better-setting.useDetails[use.id]` containing `track` and `amount`. It updates an owned recipient and posts a recovery message. A macro that expects this scope should be activated from its configured usable.

## Grid containers and party storage

Grid Inventory containers use custom Item type `swade-grid-inventory.container`. Footprints, custom types, tags, slots and container configuration are under `flags.swade-grid-inventory.item`. The catalog demonstrates width and height, a grid pattern, capacity limit, contents weight factor, accepted types or flags, outline color and attachment slots.

A container's occupied inventory footprint and its internal storage capacity are independent. A two-by-three backpack can contain a larger internal grid. Include empty weight, equipped-weight rules where needed, and a deliberate contents weight factor. Use the normal placement APIs and UI to preserve rotation, containment and slot relationships.

Inspect an editor-created container for the current Visibility, Accessibility and Ownership fields. Public visibility with Limited ownership permits seeing pictures. Observers can inspect sheets. Private access and Owner rights govern interaction. Use actual player permissions when testing, because a GM can see private storage.

Parties use SWADE `group` actors. Creating a party creates a real root Actor folder pinned at the top. Its left sheet icon opens the party sheet, while clicking the name expands the folder. Characters and NPCs in that folder, including its subfolders, are party members. Moving a member out removes it from the party. One Actor has one folder at a time.

The party Actor stores `flags.swade-better-setting.partyFolder`. The Folder stores `flags.swade-better-setting.partyActor`. Folder membership is mirrored into native `system.members` for integrations. Update membership through folders or the sheet so the mirror remains consistent.

The world setting `swade-better-setting.currentParty` holds the Group Actor ID. The Current Party checkbox selects the Group opened and closed by P. Use the sheet for this operation when possible.

When converting the Stash to Grid Inventory, initial vaults are created for the party's player characters. The party stash displays the collection of storage grids supplied by Upgrade slots. Slots accept containers and can have item-type or flag restrictions. Removing an upgrade removes that storage section. Use the GM Unplaced items recovery list to recover and place displaced inventory.

Vaults use managed storage actors and permissions. Only the GM manages vault access. Leave creation, removal and cross-vault transfer to the party and Grid Inventory workflows. The Grid Inventory API exposes `partyStorage`, whose methods should be inspected before using it directly.

## Money

Use Better Money for physical denominations and wallet transactions when active. Its API includes `open`, `balances`, `preview`, `execute`, `credit`, `spendWithOperations` and `distributeMoney`. Inspect each transaction's current input schema in `wallet.mjs` before calling it.

```js
const money = game.modules.get("swade-better-money").api;
const catalog = game.settings.get("swade-better-money", "catalog");
const currency = catalog.currencies.find(entry => entry.id === catalog.primary);
if (!currency) throw new Error("Configure a primary campaign currency first.");
await money.credit(recipientActor, currency.id, 25);
console.log(money.balances(recipientActor));
```

`credit` accepts a positive amount in the chosen currency. For purchases and exchanges, use a preview and the corresponding transaction operation. Preserve denomination and exchange-rate rules. Better Money derives the SWADE currency display from wallet content, so editing only the displayed native currency can fail to represent the intended balance.

Party currency generation can choose a destination vault. Check capacity and access after deposit. Item prices, wallet cash and total gear wealth are distinct quantities.

## NPC creation and CR

Open NPC Builder from Better Setting. Choose concept, rank, Extra or Wild Card, archetype, ancestry, primary skill, attributes, skill dice, defenses, size, movement, attacks, casting entries and Features. Use item pickers to add actual edges, hindrances, abilities, effects and gear. Open their sheets to verify mechanics.

Archetype overrides are in the world setting `npcArchetypes`, and movement presets are in `npcMovement`. The installed editor and `npc-presets.mjs` define the schema. Ancestries use `npc-ancestries.mjs` and can supply linked items or effects. Inspect an editor-created ancestry before scripting one.

The primary skill directs the builder's focus. Verify each attack and casting trait independently. A Wild Card's Wild Die improves Trait rolls, while damage changes through accuracy, raises and the actual damage formula. Resilience choices belong to Extras. Wild Cards have their standard wound capacity plus applicable Size-derived changes.

Treat Rank, CR and manual CR as separate data. Rank indicates advancement tier and prerequisite access. Automatic CR estimates modeled combat strength. A manual CR overrides that estimate and changes encounter budgeting. It leaves the actor's actual attacks and defenses to their document fields.

Better Setting's CR override is `flags.swade-better-setting.npc.cr`. Automatic NPC metadata includes `rank` and `role` in that object, and Better Effects tags include managed rank and archetype tags. NPC source construction is implemented in `npc-data.mjs`. Use the builder or its verified draft schema to avoid omitting size, casting and native initiative fields.

For read-only rating in a local browser installation, the internal module export `actorRating(actor)` in `scripts/npc-data.mjs` returns CR, raw CR, strength, coverage and warnings. `actorCR(actor)` returns the displayed value. These functions are not exported through the main `.api`. For a remote installation, resolve the module URL through the same mechanism as existing integrations.

CR is calibrated to PC advances, with 0, 4, 8, 12 and 16 anchoring Novice through Legendary reference PCs. The display also permits −2, −1 and ½. Actual PC builds and tactical abilities differ at the same advance count. Use the companion balance guide and the calculator's coverage warnings when judging control powers, terrain, summons, immunities, template coverage and other abilities outside its direct-damage model.

The encounter tracker counts active Friendly participants as the party, active Hostile and Secret participants as opposition and excludes Neutrals from the budget. Friendly NPC allies count. An all-Friendly encounter has no opposition threat. The forecast uses actual matchup simulation where supported, with a CR-budget fallback under the conditions in the balance guide. The GM tooltip identifies its basis. Verify dispositions and current resources before interpreting the result.

Bestiary Browser searches world NPCs and eligible actor compendiums. No selected sources means all available sources. Its filters include Wild Card status, rank, CR, max Wounds, flags, skills, edges, hindrances, special abilities, actions, additional stats and effects. Use the shared pickers to construct feature filters. Dropping browser entries on the canvas or Actors directory imports them and opens their sheets, with existing imported actors reused where tracked. Drops onto other destinations are ignored. Use this to inspect reference creatures and assemble test encounters before generating new actors.

## Targeting, rolls and chat execution

Advanced targeting is optional and configured per user. With no existing targets, supported actions pause for targeting. Weapons can enter targeting without a range, and Touch also activates the crosshair. Deterministic numerical ranges such as `@spi` can supply a distance indicator. Left-click selects, Shift supports multiple selection, right-drag pans and Escape cancels.

Selected or controlled tokens and targeted tokens are different Foundry sets. Effect recipients from chat must use the cast's intended targets. Self-range casting includes the caster through the targeting integration. Never use `canvas.tokens.controlled[0]` as an implicit recipient for a multi-target cast.

Use the actual item, skill or action roll method already used by the native sheet or HUD. Generic `new Roll(...)` evaluates dice but omits parts of trait, item, cost, range and cast context unless explicitly rebuilt.

Chat target rows support per-target opposed rolls, Shake Off and applicable damage or effects. Target portraits pan to their tokens. Target names expand their flag details. Opposed and Shake Off results are stored in their badges. Right-click supports Strong Shake Off. Resolved rolls can offer free or Benny rerolls, with no-Benny choices disabled.

Damage rolls keep the normal roll dialog. A right-click on a damage button can roll once for the targeted actors, while a resolved result supplies its normal resolution flow. Rerolls use the native context menu. A resolved or blocked damage badge can be unlocked by right-click where permitted. Casting Options preserves already rolled damage. Use these paths so Targeted Damage or SWADE Tools resolution, Soak and status handling stay connected.

Chat styling is reconstructed from persistent message data after reload. Store results and source context through module workflows. Editing rendered chat HTML by itself is temporary and can produce duplicated descriptions or missing controls after a reroll or reload.

Defeated uses the Incapacitated image in this installation. Both condition icons are hidden on tokens and the HUD effect panel. The underlying statuses still govern defeat and combat participation. Check actor statuses and combatant state when verifying incapacitation.

## Existing rule automation and presentation settings

Before adding an effect for a core penalty, inspect the relevant world setting and a normal roll. Better Setting already provides armor minimum-Strength penalties and Encumbered-effect automation. Their setting keys are `armorStrengthPenalties` and `effectEncumbrance`. Carried weight can create the visible Encumbered condition, and a later weight recalculation can reapply a removed condition when still warranted. Additional effects for the same penalty can duplicate it.

Illumination automation has an enabled setting and Dim, Dark and Pitch Dark thresholds. It considers supported scene and regional darkness. Bright and other lighting state flags are derived, and penalty flags indicate applicable suffering. Verify the acting token and local light sources before assuming scene-wide darkness equals the token's illumination.

Porcelain is chosen through Better Setting's Change theme dialog. Standard SWADE sheets, rolls and Better dialogs have component preferences. Custom sheets such as Savage Pathfinder require their own styling support. Chat uses its existing appearance. Theme settings are personal.

Compact Scene Controls is enabled by default and is a client setting named `compactSceneControls`. It keeps two columns and scrolls when necessary. Hidden scrollbar tracks save laptop space. Native tool-menu redraws can reset scroll position. Turn the preference off for Foundry's wrapping layout.

Subsystems publishes `.api.open()` to open its manager. Use its Chase and Dramatic Task editors to define participants, scenes and objectives. These maintain their own persistent state and request integration. Do not manufacture subsystem state by copying a chat message.

## Recipes for complete campaign content

### Undead hunter weapon

1. Create or copy a native weapon and configure damage, AP, range, Min Strength and action trait.
2. Tag intended NPCs `undead` through Better Effects.
3. Add a weapon effect with a conditional outgoing-damage change against `target: undead`. The Grave-Silver Finish example in `tools/gear-effects.mjs` demonstrates this pattern.
4. Add a matching roll note explaining the bonus. Decide whether the effect is intrinsic, equipped or a replaceable coating.
5. Attack and resolve damage against one tagged target and one untagged target. Confirm the bonus appears only in the intended context and that selecting several targets preserves their individual results.

### Potion with two uses

1. Create a consumable with two native use rows and stable unique IDs.
2. Choose one shared pool or independent use pools. Configure costs, capacity, recharge and destroy-on-empty.
3. Link each use to a reusable effect template or scoped macro and write its description.
4. Set the Grid Inventory footprint, carried weight, category and tags.
5. Test each use through the sheet or HUD. Confirm target ownership, charge deduction, depleted-state handling, effect expiry and recharge.

### Poison with recovery

1. Define how exposure occurs and what the GM confirms.
2. Create an Effect template with a poison tag and lingering recovery configuration.
3. Choose recovery timing, trait, TN, progress, failure, critical failure and raise outcomes. Create referenced consequence effects first.
4. Link the consumable's application behavior to the template.
5. Run combat through recovery and expiration, including a successful recovery and an immune target. Verify that damage offers normal damage resolution.

### Area power with variable cost

1. Create the base Power with its casting entry, PP cost, range, duration and damage or effect.
2. Add a modifier with named cost options such as MBT +3 and LBT +4.
3. Add template behaviors or shape variants for those choices. Add Power behaviors for actual damage or duration changes.
4. Configure entry, turn and exit handling for the Region. Link an effect template when the area grants a condition.
5. Cast using each option with PP and No PP entries. Check cost, penalty, description, available templates, recipient selection, damage and cleanup.

### Expedition party and personal vaults

1. Create a Group and move its characters and allied NPCs into the party folder.
2. Mark it Current Party and grant players appropriate Group and member visibility.
3. Convert Stash to Grid Inventory if desired. Inspect generated vaults, slot restrictions and per-player access.
4. Configure currency and fund the intended vault through Better Money.
5. Test with a player session, then remove an upgrade on a disposable party and confirm recovery through Unplaced items.

## Verification and troubleshooting

Use a small disposable fixture before batch generation. Check the actual normal entry points that players will use, including HUD shortcuts when installed.

| Check | Expected evidence |
|---|---|
| Schema | No DataModelValidationFailure and no invalid document IDs |
| References | Every UUID resolves to its intended document |
| Ownership | Correct behavior for GM, Owner, Observer and Limited participants |
| Conditions | Matching predicates activate only for intended contexts |
| Resources | One activation consumes the configured charge, PP or Benny amount |
| Multi-target | Every intended target gets its own result and application |
| Damage | Normal roll dialog, native die breakdown, Soak and incapacitation path |
| Lifetime | Correct turn or world-time expiry, exit cleanup and dispel behavior |
| Persistence | Reload and reroll reconstruct one consistent chat card |
| Inventory | Grid placement, weight, private visibility and recovery of displaced gear |
| Balance | Derived totals, CR coverage and actual party matchup agree with the design |

If a conditional change fails, inspect signature alignment, effect activation, roll context and exact normalized flags. If a power loses damage controls, inspect base damage plus selected Add Damage Dice behavior and message cast context. If templates are absent, inspect possible-template selections, `automation.enabled`, shapes and source resolution. If cost is wrong, inspect chosen options, pool association and explicit per-entry No PP overrides.

If a picker hangs, inspect console errors and bounded compendium loading. Load indexes first and fetch only needed documents. Avoid fetching every actor with all embedded data from every pack on each keystroke. Skip known-invalid records while reporting what could not be loaded. Repeated validation errors can amplify a slow picker into an unusable client.

If a token is incapacitated but appears unmarked, inspect the real statuses and combatant defeated flag. Icon visibility is intentionally customized. If a derived bonus appears twice, inspect native SWADE automation, Better Setting settings, transferred item effects and temporary effects before adding another correction.

## Packaged content and source maintenance

For campaign authoring, use live document APIs and unlocked world libraries. For a requested module content release, the complete source catalog is generated by `tools/gear-catalog.mjs` and its three companion data files. `npm run packs:build` builds gear, effects and macros from those sources through Foundry's CLI. Build with Foundry stopped for affected packs.

Verify manifest registration separately from pack generation. In the inspected development checkout, Better Setting's `module.json` lists the Macros pack, while the catalog builder generates Gear and Effects packs too. A generated directory alone does not make a pack available in the world. Inspect `game.packs` and the release manifest before claiming those libraries are installed.

Preserve catalog IDs when updating packaged content that other documents reference. New campaign copies should have their own IDs. Keep links to licensed material in the user's authorized installation and write original campaign descriptions where appropriate.

For source edits, keep user-facing strings in the appropriate module dictionary and preserve internal behavior identifiers, flags and UUIDs. Run `npm run check:localization` from Better Setting when modifying suite UI. Run the affected module's tests and focused Foundry checks for behavior changes. The standard Better Setting tests do not exercise every live integration.

## Completion report expected from Codex

After creating content, provide its names and UUIDs or direct document-opening instructions, installed dependencies, how the user activates it, resource costs, supported automated behavior, and any manual adjudication. State what was tested through the actual module interface. For encounter work, report automatic or overridden CR and any unsupported mechanics affecting balance.

If runtime access is unavailable, produce importable source only after checking the installed schemas. Clearly identify the artifact as prepared source awaiting import and live verification. Preserve dependent links in the delivered bundle or provide a script that creates dependencies first and links their returned UUIDs.
