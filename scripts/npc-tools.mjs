import {t as sbsI18n} from "./i18n.mjs";
import {openNPCBuilder} from "./npc-builder.mjs";
import {EFFECTS, NPC_FLAG, actorCombatProfile, actorRating, managedTags, npcRank, rankIndex} from "./npc-data.mjs";
import {MAX_COMBAT_CONTRIBUTION, MIN_CR, RANKS, advancementStrength, combatContribution, encounterThreat, formatCR, parseCR, threatLabel} from "./npc-math.mjs";
import {MAX_FORECAST_COMBATANTS} from "./encounter-forecast.mjs";
import {cancelEncounterForecast, requestEncounterForecast} from "./encounter-job.mjs";
import {MODULE_ID} from "./skills.mjs";
import {wrapMethod} from "./integrations.mjs";
import {isAdvancementDraftUpdate} from "./advancement-rules.mjs";

function encounterSnapshot(actor, rating) {
  const {profile} = rating.profile ? rating : actorCombatProfile(actor);
  if (!profile.attacks.length && !profile.tactics?.length) return null;
  const system = actor.system;
  const pools = {};
  for (const {resource} of [...profile.attacks, ...profile.tactics ?? []]) {
    if (resource) pools[resource.key] = system.powerPoints?.[resource.key.slice(3)]?.value ?? resource.capacity;
  }
  const {hasLevelHeaded, hasImpLevelHeaded, hasQuick, hasHesitant} = system.initiative ?? {};
  const regeneration = profile.regeneration?.length ? game.modules.get(EFFECTS)?.api?.regenerationStatus?.(actor) : null;
  return {profile, initiative: {hasLevelHeaded, hasImpLevelHeaded, hasQuick, hasHesitant},
    wounds: regeneration?.down ? profile.wounds + 1 : system.wounds.value, shaken: system.status?.isShaken,
    ...(regeneration?.suppression && {suppression: regeneration.suppression}),
    fatigue: Math.max(0, (system.fatigue?.value ?? 0) - (system.fatigue?.ignored ?? 0)),
    bennies: actor.isWildcard ? system.bennies.value : 0, pools};
}

function refreshThreat(app, root, ratings = new Map()) {
  if (!root) return;
  root.querySelector(".sbs-encounter-threat")?.remove();
  const combat = app.viewed;
  const tracker = root.querySelector(".combat-tracker");
  if (!game.user.isGM || !combat || !tracker || combat.type === "dramaticTask") {
    tracker?.querySelectorAll(".sbs-combatant-cr").forEach(badge => badge.remove());
    if (!game.user.isGM && combat) cancelEncounterForecast(combat);
    return;
  }
  const {HOSTILE, FRIENDLY, SECRET} = CONST.TOKEN_DISPOSITIONS;
  const party = {strength: 0, cr: 0, count: 0, active: []};
  const enemies = {strength: 0, cr: 0, count: 0, active: []};
  const scores = new Map();
  for (const combatant of combat.combatants) {
    const actor = combatant.actor;
    if (!actor) continue;
    const disposition = combatant.token?.disposition ?? actor.prototypeToken?.disposition;
    const side = disposition === FRIENDLY ? party : disposition === HOSTILE || disposition === SECRET ? enemies : null;
    if (!side) continue;
    // Linked tokens share an actor. Rate that actor once, while counting every
    // combatant separately in the encounter totals.
    if (!ratings.has(actor)) ratings.set(actor, actorRating(actor));
    const rating = ratings.get(actor);
    scores.set(combatant.id, rating);
    const fallback = rating.rated === false;
    side.cr += fallback ? MIN_CR : rating.cr;
    side.count++;
    const active = !combatant.isDefeated && !combatant.isIncapacitated && !actor.system.status?.isIncapacitated;
    const regeneration = !active && actor.type === "npc" ? game.modules.get(EFFECTS)?.api : null;
    const recovery = regeneration?.regenerationStatus?.(actor);
    const canRecover = recovery?.down && !recovery.fatal && !recovery.suppression
      && (rating.profile?.regeneration ?? regeneration?.regenerationRules?.(actor))?.some(rule => rule.whileIncapacitated);
    if (active || canRecover) {
      side.active.push(combatant);
      side.strength += fallback ? advancementStrength(MIN_CR) : rating.strength;
    }
  }
  const budget = encounterThreat(enemies.strength, party.strength, {partyPresent: party.count > 0});
  const panel = document.createElement("section");
  panel.className = "sbs-encounter-threat";
  const heading = document.createElement("strong");
  const scale = document.createElement("div");
  scale.className = "sbs-threat-scale";
  scale.tabIndex = 0;
  const average = side => side.count ? formatCR(Number((side.cr / side.count).toFixed(1))) : "—";
  const details = [sbsI18n("swade-better-setting.CR.PartyAverage", {value: average(party)}),
    sbsI18n("swade-better-setting.CR.EnemyAverage", {value: average(enemies)})];
  function display(label, threat, partyWin) {
    heading.textContent = sbsI18n("swade-better-setting.UI.ThreatLevel_4f38feb60a", {p0: label});
    const value = partyWin == null ? "—" : new Intl.NumberFormat(game.i18n?.lang, {
      style: "percent", maximumFractionDigits: partyWin > 0 && partyWin < .01 || partyWin > .99 && partyWin < 1 ? 2 : 0
    }).format(partyWin);
    const lines = [...details, sbsI18n("swade-better-setting.CR.PartyWinChance", {value})];
    scale.dataset.tooltip = lines.join("<br>");
    scale.setAttribute("aria-label", lines.join("\n"));
    scale.replaceChildren();
    if (threat === null) return;
    const pointer = document.createElement("i");
    pointer.className = "sbs-threat-pointer";
    pointer.style.setProperty("--threat", `${threat * 100}%`);
    pointer.setAttribute("aria-hidden", "true");
    scale.append(pointer);
  }
  panel.append(heading, scale);
  tracker.before(panel);
  showEncounterForecast({combat, party, enemies, ratings, panel, budget, display});
  for (const row of tracker.querySelectorAll("[data-combatant-id].combatant")) {
    row.querySelector(".sbs-combatant-cr")?.remove();
    const rating = scores.get(row.dataset.combatantId);
    const name = row.querySelector(".token-name");
    if (!rating || !name) continue;
    const badge = document.createElement("small");
    badge.className = "sbs-combatant-cr";
    badge.textContent = rating.rated === false ? rating.coverage : `CR ${formatCR(rating.cr)}`;
    name.append(badge);
  }
}

function showEncounterForecast({combat, party, enemies, ratings, panel, budget, display}) {
  display(budget.label, budget.threat, null);
  const active = [...party.active, ...enemies.active].map(combatant => combatant.actor);
  if (!party.active.length || !enemies.active.length || active.length > MAX_FORECAST_COMBATANTS
    || active.some(actor => !["character", "npc"].includes(actor.type))) {
    cancelEncounterForecast(combat);
    return;
  }
  const actors = new Map([...new Set(active)].map(actor => [actor, encounterSnapshot(actor, ratings.get(actor))]));
  if ([...actors.values()].some(entry => !entry)) {
    cancelEncounterForecast(combat);
    return;
  }
  const sides = [party, enemies].map(side => side.active.map(({actor, group, isGroupLeader}) =>
    ({...actors.get(actor), group: group?.id ?? null, groupLeader: !!isGroupLeader})));
  // A contribution describes estimated strength without specifying any actions
  // to simulate. The direct combat result still informs the threat band.
  const hasUnmodeledSupport = [...actors.keys()].some(actor =>
    combatContribution(actor.flags?.[MODULE_ID]?.npc?.combatContribution) > 0);
  const cap = game.settings.get("swade", "woundCap") ? 4 : 0;
  requestEncounterForecast(combat, sides, cap).then(result => {
    if (!result || !panel.parentElement || !game.user.isGM) return;
    const {wins, unresolved, trials} = result;
    const low = (trials - wins - unresolved) / trials, high = (trials - wins) / trials;
    if (threatLabel(low) !== threatLabel(high)) return display(sbsI18n("swade-better-setting.CR.Inconclusive"), null, null);
    const threat = (low + high) / 2;
    display(threatLabel(threat), threat, hasUnmodeledSupport || unresolved ? null : wins / trials);
  });
}

function npcRankControl(actor) {
  const rank = document.createElement("select");
  rank.setAttribute("aria-label", sbsI18n("swade-better-setting.UI.NPCrank_9e7c51da46"));
  for (const label of RANKS) rank.append(new Option(label, label));
  const currentRank = npcRank(actor);
  if (!RANKS.includes(currentRank)) rank.prepend(new Option(currentRank, currentRank));
  rank.value = currentRank;
  rank.addEventListener("change", async () => {
    const label = rank.value;
    const index = rankIndex(label);
    if (index < 0) return;
    const npc = actor.getFlag(MODULE_ID, "npc");
    const tags = managedTags(actor.flags?.[EFFECTS]?.tags, label, actor.isWildcard, npc?.archetypeTag ?? npc?.role, [], game.modules.get(EFFECTS)?.api);
    try {
      await actor.update({[`${NPC_FLAG}.rank`]: label, [`flags.${EFFECTS}.tags`]: tags,
        "system.advances.mode": "legacy", "system.advances.rank": label, "system.advances.value": index * 4});
    } catch (error) { ui.notifications.error(error.message); }
  });
  return rank;
}

async function editContribution(actor) {
  const content = document.createElement("div");
  const label = document.createElement("label");
  const input = document.createElement("input");
  input.name = "contribution";
  input.type = "number";
  input.min = "0";
  input.max = String(MAX_COMBAT_CONTRIBUTION);
  input.step = "1";
  input.value = combatContribution(actor.getFlag(MODULE_ID, "npc")?.combatContribution);
  label.append(sbsI18n("swade-better-setting.CR.SupportContribution"), input);
  const hint = document.createElement("p");
  hint.className = "hint";
  hint.textContent = sbsI18n("swade-better-setting.CR.ContributionHint");
  content.append(label, hint);
  const value = await foundry.applications.api.DialogV2.prompt({classes: ["sbs-setting-dialog"],
    window: {title: sbsI18n("swade-better-setting.CR.EditContribution")}, rejectClose: false, content,
    ok: {label: game.i18n.localize("Save"), callback: (_event, button) => combatContribution(button.form.elements.contribution.valueAsNumber)}});
  if (value != null) await actor.update({[`${NPC_FLAG}.combatContribution`]: value});
}

function actorCRControl(app, root) {
  const actor = app.document;
  if (!["character", "npc"].includes(actor?.type)) return;
  const rankField = root.querySelector('.character-detail.rank:has([name="system.advances.rank"])');
  root.querySelector(".character-detail.advances")?.removeAttribute("data-tooltip");
  if (rankField?.dataset.tooltip) {
    rankField.querySelector('[name="system.advances.rank"]').dataset.tooltip = rankField.dataset.tooltip;
    rankField.removeAttribute("data-tooltip");
  }
  const header = root.querySelector(".window-header");
  if (!rankField && !header) return;
  root.querySelector(".sbs-npc-sheet-controls")?.remove();
  const controls = document.createElement("span");
  controls.className = "sbs-npc-sheet-controls";
  const editable = game.user.isGM && app.isEditable;
  if (!rankField) controls.append(editable ? npcRankControl(actor) : npcRank(actor));
  const cr = document.createElement(editable ? "input" : "output");
  if (editable) {
    cr.type = "text";
    cr.placeholder = "—";
  }
  cr.setAttribute("aria-label", sbsI18n("swade-better-setting.UI.CreatureRating_3c8803106b"));
  const updateRating = () => {
    const rating = actorRating(actor);
    cr.value = rating.rated ? formatCR(rating.cr) : editable ? "" : "—";
  };
  updateRating();
  if (editable) {
    cr.addEventListener("keydown", event => {
      if (event.key === "Enter") { event.preventDefault(); cr.blur(); }
    });
    cr.addEventListener("change", async event => {
      event.stopPropagation();
      const rating = parseCR(cr.value);
      if (rating === undefined) ui.notifications.warn(sbsI18n("swade-better-setting.UI.EnteraCreatureRatingbetween2_f2f3095b31"));
      else {
        try { await actor.update({[`${NPC_FLAG}.cr`]: rating}); }
        catch (error) { ui.notifications.error(error.message); }
      }
      updateRating();
    });
  }
  const crLabel = document.createElement(editable ? "label" : "span");
  crLabel.className = "sbs-sheet-cr";
  crLabel.append(sbsI18n("swade-better-setting.UI.CR_69c295250c"), cr);
  controls.append(crLabel);
  if (rankField) rankField.append(controls);
  else header.querySelector('[data-action="toggleControls"], [data-action="close"]')?.before(controls);
}

export function installNPCTools() {
  const actors = CONFIG.Actor.documentClass.prototype;
  const defense = (actor, key) => {
    const value = actor.type === "npc" ? actor.flags?.[MODULE_ID]?.npc?.defenses?.[key] : undefined;
    return Number.isFinite(value) ? value : undefined;
  };
  wrapMethod(actors, "calcParry", function (original, ...args) {
    return defense(this, "parry") ?? original(...args);
  });
  wrapMethod(actors, "calcArmor", function (original, location = "torso") {
    const armor = location === "torso" ? defense(this, "armor") : undefined;
    return armor ?? original(location);
  });
  wrapMethod(actors, "calcToughness", function (original, ...args) {
    const total = defense(this, "toughness");
    return total == null ? original(...args) : total - this.calcArmor();
  });
  Hooks.on("swadePreRollAttribute", (actor, attribute) => {
    if (attribute !== "strength" || actor.system.stats?.size !== -4) return;
    ui.notifications.info(sbsI18n("swade-better-setting.UI.TinycreatureshavefixedStrength1_940ba853d1"));
    return false;
  });

  Hooks.on("renderActorDirectory", (_app, root) => {
    const footer = root.querySelector(".directory-footer");
    if (!footer || footer.querySelector(".sbs-open-builder") || !CONFIG.Actor.documentClass.canUserCreate(game.user)) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "sbs-open-builder";
    button.innerHTML = `<i class="fa-solid fa-hammer" inert></i> ${sbsI18n("swade-better-setting.UI.NPCBuilder_3ca078e37c")}`;
    button.addEventListener("click", () => openNPCBuilder());
    if (footer.querySelector(".sbs-open-bestiary")) footer.querySelector(".sbs-open-bestiary").before(button);
    else footer.append(button);
  });
  Hooks.on("renderCharacterSheet", actorCRControl);
  Hooks.on("renderSwadeNPCSheet", actorCRControl);
  Hooks.on("getHeaderControlsSwadeNPCSheet", (app, controls) => {
    if (!game.user.isGM || !app.isEditable || app.actor?.type !== "npc") return;
    controls.push({label: sbsI18n("swade-better-setting.CR.EditContribution"), icon: "fa-solid fa-scale-balanced",
      onClick: () => editContribution(app.actor).catch(error => ui.notifications.error(error.message))});
  });
  let ratings = new WeakMap();
  let refreshFrame = null;
  const pendingTrackers = new Map();
  const refresh = (app, root) => {
    if (app) pendingTrackers.set(app, root);
    else for (const app of [ui.combat, ui.combat?.popout]) {
      if (app?.element?.isConnected) pendingTrackers.set(app, app.element);
    }
    if (refreshFrame !== null || !pendingTrackers.size) return;
    refreshFrame = requestAnimationFrame(() => {
      refreshFrame = null;
      const views = [...pendingTrackers];
      pendingTrackers.clear();
      for (const [app, root] of views) if (root.isConnected) refreshThreat(app, root, ratings);
    });
  };
  Hooks.on("renderCombatTracker", (app, root) => {
    // SWADE's turn template still references the legacy Foundry keys.
    for (const [legacy, inactive, active] of [
      ["COMBATANT.ToggleVis", "COMBATANT.Hide", "COMBATANT.Show"],
      ["COMBATANT.ToggleDead", "COMBATANT.MarkDefeated", "COMBATANT.UnmarkDefeated"]
    ]) {
      if (game.i18n.localize(legacy) !== legacy) continue;
      for (const button of root.querySelectorAll(`.combatant-control[data-tooltip="${legacy}"]`)) {
        const key = button.classList.contains("active") ? active : inactive;
        const label = game.i18n.localize(key);
        if (label === key) continue;
        button.dataset.tooltip = key;
        if (button.getAttribute("aria-label") === legacy) button.setAttribute("aria-label", label);
      }
    }
    if (game.user.isGM) refresh(app, root);
    else refreshThreat(app, root);
  });
  Hooks.on("deleteCombat", cancelEncounterForecast);
  Hooks.on("updateUser", (user, changes) => {
    if (user.id !== game.user.id || !Object.hasOwn(changes, "role")) return;
    ratings = new WeakMap();
    refresh();
  });
  const isTracked = (matches) => game.user.isGM && [ui.combat, ui.combat?.popout].some(app =>
    app?.element?.isConnected && app.viewed?.type !== "dramaticTask" && app.viewed?.combatants.some(matches));
  const actorChanged = actor => {
    if (!game.user.isGM || !actor || actor.pack) return;
    ratings.delete(actor);
    // Changes to the base Actor can also affect its unlinked tokens.
    if (!actor.isToken && game.combats) for (const combat of game.combats) {
      for (const combatant of combat.combatants) {
        if (combatant.token?.actorId !== actor.id) continue;
        const synthetic = combatant.actor;
        if (synthetic !== actor) ratings.delete(synthetic);
      }
    }
    if (isTracked(combatant => !actor.isToken && combatant.token?.actorId === actor.id
      || combatant.actor === actor)) refresh();
  };
  Hooks.on("updateActor", (actor, changes) => {
    if (!isAdvancementDraftUpdate(changes)) actorChanged(actor);
  });
  for (const hook of ["createItem", "updateItem", "deleteItem", "createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]) {
    Hooks.on(hook, document => {
      const parent = document.parent;
      actorChanged(document.actor ?? (parent?.documentName === "Actor" ? parent : parent?.actor));
    });
  }
  Hooks.on("updateToken", (token, changes) => {
    // Moving a token does not change the forecast's reachable-target model.
    if (!["delta", "disposition", "actorId", "actorLink"].some(key => Object.hasOwn(changes, key))) return;
    if (token.actor) ratings.delete(token.actor);
    if (isTracked(combatant => combatant.token === token)) refresh();
  });
  Hooks.on("updateCombatant", (combatant, changes) => {
    if (!["defeated", "group", "groupId", "actorId", "tokenId", "sceneId"].some(key => Object.hasOwn(changes, key))) return;
    if (isTracked(entry => entry === combatant)) refresh();
  });
  Hooks.on("updateSetting", setting => {
    if (!["swade", MODULE_ID, "swade-better-combat", "swade-better-effects", "swade-better-powers", "swade-better-templates"].includes(setting.key?.split(".")[0])) return;
    ratings = new WeakMap();
    if (game.user.isGM) refresh();
  });
  Hooks.on("preUpdateActor", (actor, changes) => {
    if (actor.type !== "npc" || !actor.getFlag(MODULE_ID, "npc")?.rank) return;
    const path = "system.wildcard";
    const wildcard = changes[path] ?? foundry.utils.getProperty(changes, path);
    const rankPath = "system.advances.rank";
    const rank = changes[rankPath] ?? foundry.utils.getProperty(changes, rankPath);
    if (wildcard === undefined && rankIndex(rank) < 0) return;
    const npc = actor.getFlag(MODULE_ID, "npc");
    const current = RANKS[rankIndex(rank)] ?? npc.rank;
    const tags = changes[`flags.${EFFECTS}.tags`] ?? foundry.utils.getProperty(changes, `flags.${EFFECTS}.tags`) ?? actor.flags?.[EFFECTS]?.tags;
    changes[`${NPC_FLAG}.rank`] = current;
    changes[`flags.${EFFECTS}.tags`] = managedTags(tags, current, wildcard ?? actor.isWildcard, npc.archetypeTag ?? npc.role, [], game.modules.get(EFFECTS)?.api);
  });
}
