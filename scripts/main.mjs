import {t as sbsI18n} from "./i18n.mjs";
import {MODULE_ID} from "./skills.mjs";
import {isBasicSwadePack, preferBookGroups, preferredBookRows} from "./compendium-sources.mjs";
import {usesTargetRows, shakeOffAction} from "./chat-target-data.mjs";
import {moduleScriptBase} from "./module-imports.mjs";
import * as damageDice from "./damage-dice.mjs";
import {readPackIndexes} from "./bestiary-catalog.mjs";
import {initializeLibrary, processPendingSkill, processPendingSkills} from "./library.mjs";
import {initializeActionLibrary, libraryActions} from "./action-library.mjs";
import {initializePowerLibraries, openPowerLibraries, registerPowerLibraries} from "./power-library.mjs";
import {createSkill, initializeDraftSheet} from "./creation.mjs";
import {ChoicePicker, SkillPicker} from "./picker.mjs";
import {installActorDefaults, installSheetHooks, openActorSkills, openLibrary} from "./integrations.mjs";
import {installBestiary, openBestiary} from "./bestiary.mjs";
import {openNPCBuilder} from "./npc-builder.mjs";
import {installNPCTools} from "./npc-tools.mjs";
import {registerThemes} from "./themes.mjs";
import {installStatusCompatibility} from "./status-compatibility.mjs";
import {installPartySheet, registerPartyShortcut} from "./party-sheet.mjs";
import {registerPartyVaults} from "./party-vaults.mjs";
import {installRollLayout, registerRollLayoutSettings} from "./roll-layout.mjs";
import {installImprovisedWeapons, openInventoryItemBuilder} from "./improvised-weapons.mjs";
import {installFormulaPaths, registerPathsCompendium} from "./paths-compendium.mjs";
import {openItemBrowser} from "./item-browser.mjs";
import {invalidateItemCatalogPack} from "./item-browser-catalog.mjs";
import {installActorItemBrowsers} from "./actor-item-browsers.mjs";
import {installActorTokenDrops} from "./token-drops.mjs";
import {installChatLayout, renderActionCard} from "./chat-layout.mjs";
import {registerAdvancementSettings} from "./advancement-settings.mjs";
import {installCharacterAdvancement} from "./advancement.mjs";
import {arcaneBackground, installArcaneBackgroundFields} from "./arcane-backgrounds.mjs";
import {encumbranceFromEffect, installEncumbrance, registerEncumbranceSettings} from "./encumbrance.mjs";
import {installBruiseRecovery, recordBruise, trackedBruises, treatBruises} from "./bumps-and-bruises.mjs";
import {ROLE_PROFILES} from "./npc-data.mjs";
import {registerNPCPresets} from "./npc-presets.mjs";
import {breakingThingsAPI, installBreakingThings, registerBreakingThings} from "./breaking-things.mjs";
import {locateCanvasPoint} from "./canvas-locate.mjs";
import {fantasyCastingEntry, fantasyEvasion, fantasyGangUpRelief, fantasyItemActions, fantasyMissileParry, fantasyParry, fantasyPower, fantasyPowerModifiers, fantasyRangeRelief, fantasyTemplateAutomation, fantasyVision,
  bookPowerRaises, registerFantasyCompanion} from "./fantasy-companion.mjs";
import {addonAPI, applyLibraryModifier, getGlobalModifiers, hasModifierDrag, openModifierLibrary, readModifierDrag,
  resolveCompendiumName, saveModifierToLibrary, writeModifierDrag} from "./modifier-library.mjs";

async function openCompendium() {
  const templates = addonAPI("swade-better-templates");
  const choice = await foundry.applications.api.DialogV2.wait({
    classes: ["sbs-compendium-dialog"],
    render: (_event, dialog) => {
      dialog.element.querySelector("[autofocus]")?.removeAttribute("autofocus");
      const title = dialog.element.querySelector(".window-title");
      if (title) { title.tabIndex = -1; title.focus(); }
    },
    window: {title: sbsI18n("swade-better-setting.UI.BetterSWADECompendium_157f0debd8"), icon: "fa-solid fa-book-open"},
    buttons: [
      {action: "skills", label: sbsI18n("swade-better-setting.UI.Skills_66d0f523a3"), icon: "fa-solid fa-list"},
      {action: "actions", label: sbsI18n("swade-better-setting.UI.Actions_ff8059dc67"), icon: "fa-solid fa-sword"},
      {action: "powers", label: sbsI18n("swade-better-setting.PowerLibrary.Title"), icon: "fa-solid fa-wand-sparkles"},
      {action: "templates", label: sbsI18n("swade-better-setting.UI.Templates_56b564b75c"), icon: "fa-solid fa-shapes", disabled: !templates?.openTemplates, tooltip: templates ? undefined : sbsI18n("swade-better-setting.UI.EnableBetterTemplates_253eee3859")},
      {action: "modifiers", label: sbsI18n("swade-better-setting.UI.Modifiers_072da57fac"), icon: "fa-solid fa-sliders"}
    ], rejectClose: false
  });
  if (choice === "skills") return openLibrary();
  if (choice === "actions") return (await initializeActionLibrary())?.render(true);
  if (choice === "powers") return openPowerLibraries();
  if (choice === "templates") return templates.openTemplates();
  if (choice === "modifiers") return openModifierLibrary();
}

Hooks.once("init", () => {
  game.modules.get(MODULE_ID).api = {isBasicSwadePack, preferBookGroups, preferredBookRows, readPackIndexes,
    usesTargetRows, shakeOffAction, moduleScriptBase, damageDice, locateCanvasPoint, breakingThings: breakingThingsAPI};
  if (game.system.id === "swade") {
    registerPartyVaults();
    registerPartyShortcut();
    registerFantasyCompanion();
    registerPowerLibraries();
    registerPathsCompendium();
    registerRollLayoutSettings();
    registerBreakingThings();
  }
  registerThemes();
  registerAdvancementSettings();
  registerEncumbranceSettings();
  registerNPCPresets(ROLE_PROFILES);
  game.settings.register(MODULE_ID, "fastHealing", {
    name: "swade-better-setting.CoreRules.FastHealing",
    hint: "swade-better-setting.CoreRules.FastHealingHint",
    scope: "world", config: true, type: Boolean, default: false
  });
  game.settings.register(MODULE_ID, "compactSceneControls", {
    name: "swade-better-setting.UI.CompactSceneControls",
    hint: "swade-better-setting.UI.CompactSceneControlsHint",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: applySceneControlsLayout
  });
  game.settings.register(MODULE_ID, "libraryInitialized", {scope: "world", config: false, type: Boolean, default: false});
  class BetterCompendiumMenu extends foundry.applications.api.ApplicationV2 {
    render() { return openCompendium(); }
  }
  game.settings.registerMenu(MODULE_ID, "skillCompendium", {
    name: sbsI18n("swade-better-setting.UI.BetterSWADECompendium_157f0debd8"), label: sbsI18n("swade-better-setting.UI.OpenCompendium_139418072b"),
    icon: "fa-solid fa-book-open", type: BetterCompendiumMenu, restricted: false
  });
});

function applySceneControlsLayout(enabled) {
  document.body.classList.toggle("sbs-compact-scene-controls", enabled);
  // Recalculate Foundry's wrapping width using the restored native menu height.
  if (!enabled && ui.controls?.element?.querySelector("#scene-controls-tools")?.clientHeight) {
    ui.controls.setPosition({});
  }
}

Hooks.once("setup", () => {
  Hooks.on("updateCompendium", invalidateItemCatalogPack);
  applySceneControlsLayout(game.settings.get(MODULE_ID, "compactSceneControls"));
  // Chat history renders before ready, so its layout hooks must already exist.
  installChatLayout();
  initializeDraftSheet();
  installEncumbrance();
  installBruiseRecovery();
  installActorDefaults();
  installSheetHooks(openCompendium);
  installActorItemBrowsers();
  if (game.system.id === "swade") {
    installFormulaPaths();
    installActorTokenDrops();
    installCharacterAdvancement();
    installArcaneBackgroundFields();
    installBreakingThings();
  }
  installBestiary();
  installNPCTools();
  game.modules.get(MODULE_ID).api = {openCompendium, openLibrary, openActorSkills, createSkill, openBestiary, openNPCBuilder, arcaneBackground,
    renderActionCard, ...game.modules.get(MODULE_ID).api,
    openModifierLibrary, saveModifierToLibrary, getGlobalModifiers, applyLibraryModifier, resolveCompendiumName, libraryActions,
    hasModifierDrag, readModifierDrag, writeModifierDrag, encumbranceFromEffect, recordBruise, trackedBruises, treatBruises,
    bookPowerRaises, fantasyCastingEntry, fantasyEvasion, fantasyGangUpRelief, fantasyItemActions, fantasyMissileParry, fantasyParry, fantasyPower, fantasyPowerModifiers, fantasyRangeRelief, fantasyTemplateAutomation, fantasyVision,
    withAdvancedTargeting: (options, execute) => {
      const targeting = game.modules.get("swade-better-combat")?.api?.withAdvancedTargeting;
      return targeting ? targeting(options, execute) : execute();
    }, openInventoryItemBuilder, openItemBrowser, handlesTokenDrops: game.system.id === "swade",
    openChoicePicker: options => new ChoicePicker(options).render({force: true}),
    openTraitPicker: (onSelect, {title = sbsI18n("swade-better-setting.UI.Chooseatrait_0650f3338f"), ...options} = {}) => new SkillPicker({mode: "traits", onSelect, ...options, window: {title}}).render({force: true})};
});

Hooks.once("ready", async () => {
  installStatusCompatibility().catch(error => console.error(`${MODULE_ID} | Shaken compatibility`, error));
  if (game.system.id === "swade") installRollLayout();
  installImprovisedWeapons();
  installPartySheet();
  initializeActionLibrary().catch(error => {
    console.error(`${MODULE_ID} | Action compendium setup failed`, error);
    ui.notifications.error(sbsI18n("swade-better-setting.UI.BetterSetting_352b8d58a9", {p0: (error.message)}));
  });
  if (game.system.id === "swade") initializePowerLibraries()?.catch(error => {
    console.error(`${MODULE_ID} | Powers compendium setup failed`, error);
  });
  try {
    await initializeLibrary();
    await processPendingSkills();
  } catch (error) {
    console.error(`${MODULE_ID} | Skill compendium setup failed`, error);
    ui.notifications.error(sbsI18n("swade-better-setting.UI.BetterSetting_352b8d58a9", {p0: (error.message)}));
  }
});

Hooks.on("createItem", item => { void processPendingSkill(item); });
Hooks.on("updateItem", (item, changes) => {
  if (changes.flags?.[MODULE_ID]?.pendingLibrary === true) void processPendingSkill(item);
});
