import {boundedRead} from "./bestiary-catalog.mjs";
import {bookKey} from "./compendium-sources.mjs";
import {powerBook} from "./fantasy-companion-data.mjs";
import {isPrimaryGM} from "./library.mjs";
import {t} from "./i18n.mjs";
import {POWERS, SETTING, TEMPLATES, optionalAreas, powerKey, prepareLibraryPower} from "./power-library-data.mjs";
import {registerPowerLibraryCasting} from "./power-library-cast.mjs";

const label = (key, data) => t(`${SETTING}.PowerLibrary.${key}`, data);
const setting = "powerLibrariesInstalled";
const powerLibraries = {
  core: {name: "better-setting-core-powers", source: "swade-core-rules.swade-powers", title: "Core"},
  fantasy: {name: "better-setting-fantasy-powers", source: "swade-fantasy-companion.swade-fc-powers", title: "Fantasy"}
};
const installs = new Map();
let initializing;

const packFor = key => game.packs.get(`world.${powerLibraries[key].name}`);

const powerNames = entries => new Set(Array.from(entries.values()).filter(entry => entry.type === "power")
  .map(entry => bookKey("power", entry.name)));

function fantasySource() {
  return [game.packs.get(powerLibraries.fantasy.source), packFor("fantasy")].find(pack => pack?.visible);
}

function redundantCorePack() {
  const fantasy = fantasySource();
  const core = packFor("core") ?? game.packs.get(powerLibraries.core.source);
  if (!fantasy?.index?.size) return false;
  if (!core?.index?.size) return !core;
  const names = powerNames(fantasy.index);
  for (const entry of core.index.values()) {
    if (entry.type !== "power" || !names.has(bookKey("power", entry.name))) return false;
  }
  return true;
}

function installLibrary(book) {
  if (installs.has(book)) return installs.get(book);
  const operation = (async () => {
    const {name, title, source} = powerLibraries[book];
    const official = game.packs.get(source);
    if (!official) throw new Error(label("SourceUnavailable", {pack: label(title)}));
    const catalogue = await boundedRead(() => official.getIndex());
    const preferred = book === "core" && fantasySource();
    const covered = preferred && powerNames(await boundedRead(() => preferred.getIndex()));
    const eligible = catalogue.filter(entry => entry.type === "power" && (!covered || !covered.has(bookKey("power", entry.name))));
    if (!eligible.length) return packFor(book);
    const pack = packFor(book) ?? await foundry.documents.collections.CompendiumCollection.createCompendium({
      name, label: label(title), type: "Item", system: "swade",
      ownership: {PLAYER: "OBSERVER", TRUSTED: "OBSERVER", ASSISTANT: "OWNER", GAMEMASTER: "OWNER"}
    });
    const owned = await boundedRead(() => pack.getIndex());
    const missing = eligible.filter(entry => !owned.has(entry._id)).map(entry => entry._id);
    if (!missing.length) return pack;
    if (pack.locked) throw new Error(label("Locked", {pack: pack.title}));
    for (let i = 0; i < missing.length; i += 20) {
      const ids = missing.slice(i, i + 20);
      const items = await boundedRead(() => official.getDocuments({_id__in: ids}));
      if (items.length !== ids.length || items.some(item => item.invalid)) throw new Error(label("Unreadable", {pack: official.title}));
      const batch = items.map(item => prepareLibraryPower(game.items.fromCompendium(item, {clearFolder: true, keepId: true}), {
        book, originalUuid: item.uuid
      }));
      // The same document IDs in two different compendiums still yield different UUIDs.
      // Existing entries remain available for editing, including subsequent syncs.
      const created = await CONFIG.Item.documentClass.createDocuments(batch, {pack: pack.collection, keepId: true, keepEmbeddedIds: true});
      if (created.length !== batch.length) throw new Error(label("Incomplete", {pack: pack.title}));
    }
    return pack;
  })().finally(() => installs.delete(book));
  installs.set(book, operation);
  return operation;
}

export function initializePowerLibraries() {
  if (!isPrimaryGM()) return;
  initializing ??= (async () => {
    const completed = game.settings.get(SETTING, setting);
    const next = {...completed};
    for (const book of ["fantasy", "core"]) {
      const {source} = powerLibraries[book];
      if (!game.packs.has(source) || completed[book] && (packFor(book) || book === "core" && redundantCorePack())) continue;
      try {
        await installLibrary(book);
        next[book] = true;
      } catch (error) { report(error); }
    }
    if (!foundry.utils.objectsEqual(completed, next)) await game.settings.set(SETTING, setting, next);
  })().finally(() => { initializing = undefined; });
  return initializing;
}

function report(error) {
  console.error(`${SETTING} | Powers compendiums`, error);
  ui.notifications.error(error.message);
}

export async function openPowerLibraries() {
  const buttons = Object.entries(powerLibraries).filter(([book]) => book !== "core" || !redundantCorePack()).map(([book, {title, source}]) => ({
    action: book, label: label(title), icon: "fa-solid fa-book-open",
    disabled: !packFor(book) && !(isPrimaryGM() && game.packs.has(source)),
    tooltip: !game.packs.has(source) ? label("SourceUnavailable", {pack: label(title)}) : undefined
  }));
  if (isPrimaryGM()) buttons.push({action: "sync", label: label("Sync"), icon: "fa-solid fa-rotate"});
  const selection = await foundry.applications.api.DialogV2.wait({classes: ["sbs-compendium-dialog"],
    window: {title: label("Title"), icon: "fa-solid fa-wand-sparkles"}, buttons, rejectClose: false});
  try {
    if (selection === "sync") {
      const available = Object.entries(powerLibraries).filter(([, {source}]) => game.packs.has(source));
      if (!available.length) return ui.notifications.warn(label("NoSources"));
      for (const [book] of available) await installLibrary(book);
      return ui.notifications.info(label("Synced"));
    }
    if (Object.hasOwn(powerLibraries, selection)) {
      const pack = packFor(selection) ?? (isPrimaryGM() ? await installLibrary(selection) : null);
      return pack?.render(true);
    }
  } catch (error) { report(error); }
}

export function registerPowerLibraries() {
  // Existing worlds may have a full Core pack. Keep its documents and UUIDs
  // intact for old links, macros and actors. Leave custom additions accessible.
  Hooks.on("renderCompendiumDirectory", (_app, root) => {
    if (!packFor("core") || !redundantCorePack()) return;
    root.querySelectorAll('[data-pack="world.better-setting-core-powers"], [data-entry-id="world.better-setting-core-powers"]')
      .forEach(node => { node.hidden = true; });
  });
  game.settings.register(SETTING, setting, {scope: "world", config: false, type: Object, default: {}});
  registerPowerLibraryCasting();
  Hooks.on("swadeBetterPowersDamageProperties", (item, message, properties, {action}) => {
    if (action !== "damage" || !powerBook(item) || !["bolt", "blast", "burst", "damage-field"].includes(powerKey(item))) return;
    const choices = message.flags?.[TEMPLATES]?.castOptions?.modifierOptions ?? message.flags?.[POWERS]?.powerCast?.modifierOptions;
    if (choices?.damage === "greater") properties.isHeavyWeapon = true;
  });
  Hooks.on("swadeBetterPowersAdjustArcaneProtection", (item, cast, effect) => {
    if (powerBook(item) === "fantasy" && powerKey(item) === "arcane-protection" && cast.modifierOptions?.["greater-arcane-protection"] === "base") {
      effect.flags[POWERS].arcaneProtection += 2;
    }
  });
  Hooks.on("preCreateActiveEffect", effect => {
    if (!effect.flags?.[SETTING]?.fantasyCompanion?.expiresWithRecipient || !effect.parent?.isOwner) return;
    const combat = game.combat;
    const recipient = combat?.started && combat.getCombatantsByActor(effect.parent)[0];
    if (!recipient) return;
    const start = CONFIG.ActiveEffect.documentClass.getEffectStart(combat);
    effect.updateSource({start: {...start, combatant: recipient.id, initiative: recipient.initiative}});
  });
  Hooks.on(`${TEMPLATES}.regionReady`, region => {
    const api = game.modules.get(TEMPLATES)?.api;
    const behavior = api?.automationBehavior?.(region);
    const item = behavior && foundry.utils.fromUuidSync(behavior.system.itemUuid);
    if (!powerBook(item) || powerKey(item) !== "damage-field") return;
    const casterUuid = behavior.system.placerTokenUuid;
    const carrier = region._source.attachment?.token ?? (casterUuid && foundry.utils.fromUuidSync(casterUuid)?.id);
    if (carrier) void region.setFlag(SETTING, "damageFieldCarrier", carrier).catch(report);
  });
  Hooks.on("combatTurnChange", (combat, previous, current) => {
    if (!game.user.isActiveGM || !previous.combatantId || previous.combatantId === current.combatantId && previous.round === current.round) return;
    const carrier = combat.combatants.get(previous.combatantId)?.token;
    const api = game.modules.get(TEMPLATES)?.api;
    if (carrier && api?.executeBehavior) void rollDamageFields(api, carrier).catch(report);
  });
  Hooks.on("preCreateRegion", region => {
    const messageId = region.flags?.[TEMPLATES]?.chatMessageId;
    if (!messageId || !region.flags?.swade?.origin) return;
    const message = game.messages.get(messageId);
    const cast = message && game.modules.get(POWERS)?.api?.getCastContext?.(message);
    if (!cast || cast.itemUuid !== region.flags.swade.origin) return;
    const item = foundry.utils.fromUuidSync(cast.itemUuid);
    if (!powerBook(item)) return;
    if (!cast.successes) { ui.notifications.warn(label("FailedCast")); return; }
    if (!optionalAreas.has(powerKey(item))) return;
    const chosen = cast.modifierOptions?.["area-of-effect"];
    if (region.flags.swade.preset === {small: "sbt", medium: "mbt", large: "lbt", stream: "stream"}[chosen]) return;
    ui.notifications.warn(label("AreaRequired"));
  });
  Hooks.on("preCreateRegionBehavior", behavior => {
    if (behavior.type !== "adjustDarknessLevel" || behavior.parent?.getFlag("swade", "preset") !== "lbt") return;
    const region = behavior.parent;
    const message = game.messages.get(region.getFlag(TEMPLATES, "chatMessageId"));
    const cast = message && game.modules.get(POWERS)?.api?.getCastContext?.(message);
    if (!cast?.itemUuid || cast.itemUuid !== region.getFlag("swade", "origin")) return;
    const item = foundry.utils.fromUuidSync(cast.itemUuid);
    if (!powerBook(item) || powerKey(item) !== "lightdarkness") return;
    const combat = game.modules.get("swade-better-combat")?.active;
    const key = cast.raises ? "illumination-pitch" : "illumination-dark";
    const darkness = combat && game.settings.settings.has(`swade-better-combat.${key}`)
      ? game.settings.get("swade-better-combat", key) : cast.raises ? .9 : .8;
    behavior.updateSource({"system.modifier": darkness});
  });
}

async function rollDamageFields(api, carrier) {
  for (const region of carrier.parent.regions) {
    const originalCarrier = region.getFlag(SETTING, "damageFieldCarrier");
    if (!originalCarrier || (region._source.attachment?.token ?? originalCarrier) !== carrier.id) continue;
    const behavior = api.automationBehavior(region);
    if (!behavior?.active) continue;
    const automation = api.runtimeAutomation(region);
    const entry = automation?.behaviors.find(behavior => behavior.enabled && behavior.id === "damage" && behavior.type === "rollDamage" && !behavior.triggers.length);
    if (!entry) continue;
    const area = region.getFlag("swade", "preset") === "mbt";
    const caster = behavior.system.placerTokenUuid;
    const targets = carrier.parent.tokens.filter(token => token.actor && token.uuid !== carrier.uuid
      && (!area || token.uuid !== caster) && token.testInsideRegion(region));
    if (targets.length) await api.executeBehavior(entry, {region, token: targets[0], targets, event: {name: "tokenTurnEnd"}});
  }
}
