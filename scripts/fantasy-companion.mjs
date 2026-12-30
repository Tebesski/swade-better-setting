import {t} from "./i18n.mjs";
import {COMPANION, EFFECTS, FANTASY, SETTING, addModifier, additionalRecipientCosts, armorInterference,
  companionItem, doubleShotUses, fantasyEffect, findRule, hours, itemKey, libraryEffectKeys, powerBook, powerEffect, powerKeys, powerOptions, shieldSize, slug, smiteWeaponFlags, weaponDamageRules} from "./fantasy-companion-data.mjs";
import {bookPowerDefaults, POWERS} from "./power-library-data.mjs";

const text = (key, data) => t(`${SETTING}.Fantasy.${key}`, data);
const enabled = () => game.modules.get(COMPANION)?.active && game.settings.get(SETTING, FANTASY);
const bookEnabled = item => {
  const book = powerBook(item);
  return book === "core" || book === "fantasy" && enabled();
};
const raiseEffects = new Set(["protection", "deflection", "fly", "blind", "relief", "burrow", "wall-walker", "darksight",
  "environmental-protection", "invisibility", "farsight", "entangle", "confusion", "slothspeed", "smite", "boostlower-trait"]);
const combatAPI = () => game.modules.get("swade-better-combat")?.api;
const currentActions = new WeakSet();
const recoveryPrompts = new WeakSet();
const sightTraits = new Set(["fighting", "shooting", "athletics", "notice", "thievery", "repair", "healing", "survival", "driving", "piloting", "boating"]);
const climbingFlags = new Set(["climb", "climbing", "wall-walker-climb"]);
const flags = actor => game.modules.get(EFFECTS)?.api?.getFlags?.(actor) ?? actor.flags?.[EFFECTS]?.tags ?? [];
const isMajor = item => item.system.major === true;
const active = (actor, key) => {
  const matches = [];
  for (const effect of actor?.effects ?? []) {
    if (effect.flags?.[SETTING]?.[FANTASY]?.key === key && effect.active) matches.push(effect);
  }
  return matches;
};
const rule = effect => effect.flags[SETTING][FANTASY];
const maxRule = (actor, key, field) => Math.max(0, ...active(actor, key).map(effect => Number(rule(effect)[field]) || 0));
const append = (mods, label, value) => { if (value && !mods.some(mod => mod.label === label)) mods.push({label, value}); };
const readiedGear = (actor, key) => actor?.itemTypes?.gear?.find(item =>
  item.isReadied && Number(item.system.quantity ?? 1) > 0 && itemKey(item) === key && companionItem(item, "swade-fc-gear"));
const startingPoints = {alchemist: 15, bard: 10, cleric: 10, diabolist: 10, druid: 10, elementalist: 10,
  illusionist: 10, necromancer: 10, shaman: 10, sorcerer: 15, summoner: 15, tinkerer: 15,
  warlockwitch: 10, "wizard-fc": 15};

export function fantasyCastingEntry(edge) {
  if (!enabled() || !edge.system?.isArcaneBackground || !companionItem(edge, "swade-fc-edges")) return null;
  const powerPoints = startingPoints[itemKey(edge)];
  return powerPoints ? {name: edge.name, powerPoints} : null;
}

export function fantasyPower(item) {
  if (!bookEnabled(item)) return null;
  const key = itemKey(item);
  if (!powerKeys.has(key) && !libraryEffectKeys.has(key)) return null;
  return {key, hasRaise: raiseEffects.has(key), effect: options => powerEffect(item, options)};
}

export function fantasyPowerModifiers(item) {
  if (!bookEnabled(item)) return [];
  const key = itemKey(item);
  const saved = item.flags?.[POWERS]?.powerModifiers;
  // Preserve authored options. Add only previously unavailable mode choices
  // to an existing library power, without parsing its description again.
  if (saved?.length && !["slothspeed", "deflection", "relief", "confusion", "arcane-protection", "boostlower-trait"].includes(key)) return [];
  const defaults = bookPowerDefaults(item).modifiers;
  if (defaults.length && !saved?.length) return defaults;
  if (saved?.length) return defaults.filter(modifier => modifier.id === `fc-${key}` || modifier.id === "greater-arcane-protection");
  const config = powerOptions[key];
  const modifiers = config ? [{
    id: `fc-${key}`, name: text(config.name),
    options: config.options.map(([id, label, cost]) => ({id, label: text(label), cost}))
  }] : [];
  if (key === "arcane-protection" && powerBook(item) === "fantasy") modifiers.push({
    id: "greater-arcane-protection", name: text("GreaterArcaneProtection"), options: [{id: "base", label: "", cost: 2}]
  });
  const cost = additionalRecipientCosts.get(key);
  if (cost) modifiers.push({
    id: "fc-additional-recipients", name: text("AdditionalRecipients"),
    options: Array.from({length: 10}, (_, index) => {
      const count = index + 1;
      return {id: String(count), label: text(count === 1 ? "ExtraOne" : "ExtraMany", {count}), cost: count * cost};
    })
  });
  return modifiers;
}

export function bookPowerRaises(item) {
  if (!bookEnabled(item)) return [];
  const key = itemKey(item);
  if (key === "bolt") return [{id: "raise", level: 1, changes: [
    {id: "raised-damage", type: "addDamageDice", enabled: true, system: {formula: "1d6x"}}
  ]}];
  // Template changes (including raised area damage) run in Better Templates.
  // Only expose the level to the power picker, as for a saved template.
  if (!["blast", "burst", "fear", "havoc", "slumber", "stun"].includes(key)) return [];
  return bookPowerDefaults(item).automation?.raises.map(({id, level}) => ({id, level, changes: []})) ?? [];
}

function withinVisionRange(source, target, range) {
  if (!source || !target || source.parent !== target.parent || source.level !== target.level) return false;
  if (source === target) return true;
  return (source.parent.grid.measurePath([source.getCenterPoint(), target.getCenterPoint()]).distance ?? Infinity) <= range;
}

export function fantasyVision(actor, penalty, source, target) {
  if (!actor || penalty >= 0) return penalty;
  const companion = enabled();
  if (companion && (findRule(actor, "ability", "blindsense") || findRule(actor, "ability", "night-vision"))) return 0;
  if (companion && withinVisionRange(source, target, 10) && (findRule(actor, "ability", "dark-vision")
    || findRule(actor, "ability", "echolocation") && !flags(actor).includes("cannot-hear"))) return 0;
  if (actor.statuses?.has("blind")) return penalty;
  const relief = Math.max(maxRule(actor, "darksight", "illumination"), companion && readiedGear(actor, "elf-goggles") ? 4 : 0);
  return penalty <= -6 && relief < 6 ? penalty : Math.min(0, penalty + relief);
}

function equippedShield(actor) {
  return actor?.itemTypes?.shield?.find(item => item.isReadied && shieldSize(item) === "medium");
}

export function fantasyParry(token, measure) {
  const actor = token?.actor;
  if (!actor || !enabled() || !findRule(actor, "edge", "shield-wall") || !equippedShield(actor)
    || actor.effects?.some(effect => effect.active && !effect.system?.conditionalEffect && /^Shield Wall\b/i.test(effect.name))) return 0;
  if (token.disposition === 0 || actor.statuses.has("incapacitated")) return 0;
  let bonus = 0;
  for (const other of token.parent?.tokens ?? []) {
    if (other === token || other.level !== token.level || other.disposition !== token.disposition || !other.actor
      || other.actor.statuses.has("incapacitated") || other.combatant?.isDefeated
      || !findRule(other.actor, "edge", "shield-wall") || measure(token, other) > 1) continue;
    if (++bonus === 2) break;
  }
  return bonus;
}

export function fantasyMissileParry(token, origin, item) {
  const actor = token?.actor;
  if (!actor || !origin || !enabled() || origin.hidden || actor.statuses.has("blind")
    || !findRule(actor, "edge", "missile-deflection")) return false;
  if (item?.type !== "weapon" && !item?.flags?.[EFFECTS]?.tags?.includes("physical")) return false;
  if (!findRule(actor, "edge", "martial-artist") && !findRule(actor, "edge", "martial-warrior")
    && !actor.itemTypes?.weapon?.some(weapon => weapon.isReadied && weapon.system.isMelee)) return false;
  return token.level === origin.level && !!token.object && !token.object.checkCollision(origin.getCenterPoint(),
    {origin: token.getCenterPoint(), type: "sight", mode: "any"});
}

function resistSource(options) {
  const document = options.sbeResponse?.messageUuid ?? options.sbeOpposition?.messageUuid ?? options.sbeRequest?.messageUuid;
  const message = document && foundry.utils.fromUuidSync(document);
  const uuid = message?.flags?.[EFFECTS]?.context?.itemUuid ?? message?.flags?.["swade-better-powers"]?.powerCast?.itemUuid;
  return options.item ?? (uuid ? foundry.utils.fromUuidSync(uuid) : null);
}

function rollModifiers(actor, trait, _roll, mods, options = {}) {
  const companion = enabled();
  const item = options.item;
  const isResistance = options.sbsResistance || options.sbeOpposition || options.sbeResponse
    || options.effectFlags?.includes("power-resistance");
  if (companion && isResistance) {
    const sensitivity = findRule(actor, "hindrance", "arcane-sensitivity");
    if (sensitivity && (resistSource(options)?.type === "power" || options.effectFlags?.includes("power-resistance"))) {
      append(mods, sensitivity.name, isMajor(sensitivity) ? -4 : -2);
    }
  } else if (companion && item?.type === "power" && item.actor === actor && !options.sbeRequest) {
    const armor = findRule(actor, "hindrance", "armor-interference");
    if (armor && armorInterference(actor, isMajor(armor))) append(mods, armor.name, -4);
    const actingFlags = flags(actor);
    const components = findRule(actor, "hindrance", "material-components");
    if (components && actingFlags.includes("missing-components")) append(mods, components.name, -4);
    const talisman = findRule(actor, "hindrance", "talisman");
    if (talisman && actingFlags.includes("missing-talisman")) append(mods, talisman.name, isMajor(talisman) ? -2 : -1);
  }
  const rollFlags = options.effectFlags ?? [];
  if (rollFlags.includes("poison") || rollFlags.includes("poison-resistance")
    || isResistance && /poison|venom/.test(itemKey(resistSource(options) ?? {}))) {
    const effect = active(actor, "antitoxin")[0];
    if (effect) append(mods, effect.name, 4);
  }
  const skill = typeof trait === "string" ? slug(trait) : itemKey(trait);
  if (skill === "athletics" && rollFlags.some(flag => climbingFlags.has(flag))) {
    const source = active(actor, "wall-walker")[0];
    if (source) append(mods, source.name, 4);
  }
  if (companion && skill === "thievery" && rollFlags.includes("pick-lock")) {
    const tools = actor.itemTypes?.gear?.some(item => itemKey(item) === "thieves-tools"
      && Number(item.system.quantity) > 0 && Number(item.system.equipStatus) >= 1);
    if (!tools) append(mods, text("MissingThievesTools"), -2);
  }
  if (!rollFlags.includes("nonvisual") && (item?.type === "weapon" || rollFlags.includes("requires-sight") || sightTraits.has(skill))) {
    const effect = active(actor, "blind").sort((a, b) => rule(a).value - rule(b).value)[0];
    if (effect) append(mods, effect.name, rule(effect).value);
  }
}

async function recoverPowers(actor, effects, previous, combat) {
  if (recoveryPrompts.has(actor)) return;
  recoveryPrompts.add(actor);
  try {
    for (const effect of effects) {
      if (!effect.active || !actor.effects.has(effect.id) ||
        effect.start?.combat?.id === combat.id && effect.start.round === previous.round && effect.start.turn === previous.turn) continue;
      const data = rule(effect);
      const blind = data.key === "blind";
      const title = blind ? text("ShakeOffBlind") : text("ShakeOffPower", {name: effect.name});
      const additionalMods = data.strong ? [{label: text("Strong"), value: -2}] : [];
      const roll = await actor.rollAttribute(blind ? "vigor" : "spirit", {title, flavour: title,
        sbsResistance: true, effectFlags: ["nonvisual", "power-resistance"], additionalMods});
      if (!actor.effects.has(effect.id) || roll?.isCritfail || !(roll?.successes > 0)) continue;
      if (roll.successes === 1 && blind && data.value < -2) {
        await effect.setFlag(SETTING, FANTASY, {...data, value: -2});
      } else if (roll.successes === 1 && data.lowering && data.delta < -2) {
        const changes = foundry.utils.deepClone(effect._source.system.changes);
        changes[0].value = -2;
        await effect.update({"system.changes": changes, [`flags.${SETTING}.${FANTASY}.delta`]: -2});
      } else await effect.delete();
    }
  } finally { recoveryPrompts.delete(actor); }
}

function modifyAttack(context, token, result) {
  if (context.rollType !== "trait" || !context.roll?.includes("attack") || context.response || context.opposition) return;
  const actor = token?.actor;
  if (!actor) return;
  const kind = context.roll.includes("melee") ? "melee" : context.roll.includes("ranged") ? "ranged" : null;
  if (!kind) return;
  const deflection = active(actor, "deflection").find(effect => ["both", kind].includes(rule(effect).against));
  if (deflection) addModifier(result, deflection.name, rule(deflection).value);
  if (context.roll.includes("nonvisual")) return;
  const invisible = active(actor, "invisibility").sort((a, b) => rule(a).value - rule(b).value)[0];
  const cloak = invisible || !enabled() ? null : readiedGear(actor, "cloak-of-invisibility");
  if (!invisible && !cloak) return;
  const attacker = context.actorUuid && foundry.utils.fromUuidSync(context.actorUuid);
  if (findRule(attacker, "ability", "blindsense")) return;
  const origin = context.tokenUuid && foundry.utils.fromUuidSync(context.tokenUuid);
  const close = withinVisionRange(origin, token?.document ?? token, 10);
  const innate = close && findRule(attacker, "ability", "echolocation") && !flags(attacker).includes("cannot-hear") ? 4
    : close && findRule(attacker, "ability", "dark-vision") ? 2 : 0;
  const relief = Math.max(innate, maxRule(attacker, "darksight", "invisibility"), readiedGear(attacker, "goggles-of-revelation") ? 2 : 0)
    + (flags(actor).includes("invisibility-revealed") ? 2 : 0);
  addModifier(result, (invisible ?? cloak).name, Math.min(0, (invisible ? rule(invisible).value : -4) + relief));
}

export function fantasyGangUpRelief(actor) {
  return enabled() && findRule(actor, "ability", "all-around-vision") ? 1 : 0;
}

export function fantasyRangeRelief(actor, modifiers, labels) {
  const reduction = maxRule(actor, "farsight", "rangeReduction");
  if (!reduction) return;
  for (const mod of modifiers) {
    if (!labels.has(mod.label) || Number(mod.value) >= 0) continue;
    mod.value = Math.ceil(Number(mod.value) * (1 - reduction)) || 0;
  }
}

export function fantasyEvasion(actor, item) {
  if (!enabled() || !actor) return null;
  const edge = findRule(actor, "edge", "uncanny-reflexes");
  const shirt = readiedGear(actor, "fencers-shirt");
  if (!edge && !shirt) return null;
  return {name: edge?.name ?? shirt.name,
    additional: companionItem(item, "swade-fc-powers") && ["blast", "burst", "confusion"].includes(itemKey(item))};
}

export function fantasyTemplateAutomation(item) {
  if (item?.type === "power") {
    if (!bookEnabled(item) || item.flags?.["swade-better-templates"]?.automation) return null;
    return bookPowerDefaults(item).automation ?? null;
  }
  if (!enabled() || !companionItem(item, "swade-fc-gear") || itemKey(item) !== "smokestick") return null;
  const dark = game.modules.get("swade-better-combat")?.active ? game.settings.get("swade-better-combat", "illumination-dark") : .8;
  return {enabled: true, label: item.name, shapes: ["medium"], selectTokensOnPlacement: false,
    expiration: {enabled: true, amount: 1, unit: "minutes"},
    behaviors: [{id: "fantasy-smoke", enabled: true, type: "adjustDarkness", system: {mode: 0, modifier: dark}}]};
}

function doubleShotMode(item) {
  if (item?.type !== "weapon" || !item.system.isRanged || !item.isReadied || !doubleShotUses(item.actor)) return null;
  const key = itemKey(item);
  if (/^(bow-short|bow-long|bow-composite)$/.test(key) || item.flags?.[EFFECTS]?.tags?.includes("regular-bow")) {
    return {skill: "shooting", action: "formula", ammo: true};
  }
  const additional = Object.entries(item.system.actions?.additional ?? {}).find(([, action]) =>
    action.type === "trait" && slug(action.override || item.system.actions.trait).startsWith("athletics"));
  if (additional) return {skill: "athletics", action: additional[0]};
  if (slug(item.system.actions?.trait).startsWith("athletics")) return {skill: "athletics", action: "formula"};
  return null;
}

async function confirmRuleExceptions(title, warnings) {
  return !warnings.length || foundry.applications.api.DialogV2.confirm({
    window: {title}, content: warnings.map(warning => `<p>${foundry.utils.escapeHTML(warning)}</p>`).join("") +
      `<p>${foundry.utils.escapeHTML(text("ContinueAnyway"))}</p>`, rejectClose: false
  });
}

async function doubleShot(item) {
  const actor = item.actor;
  const mode = doubleShotMode(item);
  const combat = combatAPI();
  if (!mode || !combat || !actor?.isOwner || currentActions.has(actor)) return;
  const skill = findRule(actor, "skill", mode.skill);
  if (!skill) return ui.notifications.warn(text("MissingAttackSkill"));
  const rolled = async () => {
    const encounter = game.combat;
    const combatant = encounter?.combatant;
    const period = encounter?.started && combatant ? `${encounter.id}:${encounter.round}:${combatant.id}` : null;
    const use = actor.flags?.[SETTING]?.fantasyDoubleShot;
    const used = period && use?.period === period ? use.count : 0;
    const warnings = [];
    if (period && (combatant.actor !== actor || used >= doubleShotUses(actor))) warnings.push(text("DoubleShotLimit"));
    const ammunition = mode.ammo && actor.items.getName(item.system.ammo);
    const tracked = !mode.ammo || game.settings.get("swade", "ammoManagement");
    const resource = mode.ammo ? ammunition : item;
    const charges = resource?.type === "consumable" && resource.system.charges?.hasCharges;
    const path = charges ? "system.charges.value" : "system.quantity";
    const count = () => charges ? resource.system.charges.value : resource?.system.quantity;
    const spendAmmo = tracked && count() >= 2;
    if (tracked && !spendAmmo) warnings.push(text("TwoProjectiles"));
    if (game.user.targets.size > 1) warnings.push(text("OneDoubleShotTarget"));
    if (!await confirmRuleExceptions(text("DoubleShot"), warnings)) return;
    const spend = async () => {
      if (!item.isReadied || (period && (encounter.combatant?.id !== combatant.id || period !== `${encounter.id}:${encounter.round}:${combatant.id}`))) return false;
      if (spendAmmo && (count() < 2 || !await resource.update({[path]: count() - 2}))) return false;
      try {
        if (period && !await actor.setFlag(SETTING, "fantasyDoubleShot", {period, count: used + 1})) throw new Error(text("UseFailed"));
      } catch (error) {
        if (spendAmmo) await resource.update({[path]: count() + 2});
        throw error;
      }
      return true;
    };
    return actor.rollSkill(skill.id, {item, rof: 2, betterCombatRounds: 0, sbsTargetingAction: mode.action,
      fantasyDoubleShot: spend, betterCombatSkipTargeting: true, flavour: text("DoubleShot"),
      additionalMods: [...item.traitModifiers ?? []], effectFlags: ["double-shot"]});
  };
  currentActions.add(actor);
  try { return await combat.withAdvancedTargeting({actor, item, action: mode.action}, rolled); }
  finally { currentActions.delete(actor); }
}

async function useAntitoxin(item) {
  const actor = item.actor;
  if (!actor?.isOwner || currentActions.has(actor) || Number(item.system.quantity) < 1) return;
  const targets = [...game.user.targets];
  const target = targets.length === 1 ? targets[0].actor : actor;
  if (targets.length > 1 || !target?.isOwner) return ui.notifications.warn(text("OwnedRecipient"));
  currentActions.add(actor);
  try {
    const data = fantasyEffect(item, "antitoxin", {duration: hours(1), tags: ["antitoxin"]});
    const [effect] = await target.createEmbeddedDocuments("ActiveEffect", [data]);
    if (!effect) return;
    try {
      if (!await item.update({"system.quantity": Number(item.system.quantity) - 1})) throw new Error(text("UseFailed"));
    } catch (error) {
      await effect.delete();
      throw error;
    }
    const escape = foundry.utils.escapeHTML;
    await ChatMessage.create({speaker: ChatMessage.getSpeaker({actor}), content: escape(text("AntitoxinApplied", {name: target.name}))});
  } finally { currentActions.delete(actor); }
}

async function useSmokestick(item) {
  const actor = item.actor;
  if (!actor?.isOwner || currentActions.has(actor) || Number(item.system.quantity) < 1) return;
  const api = game.modules.get("swade-better-templates")?.api;
  if (!api) return;
  currentActions.add(actor);
  try {
    const region = await api.placeTemplate(item, "medium");
    if (region?.documentName !== "Region") return;
    try {
      if (!await item.update({"system.quantity": Number(item.system.quantity) - 1})) throw new Error(text("UseFailed"));
    } catch (error) {
      await region.delete();
      throw error;
    }
  } finally { currentActions.delete(actor); }
}

async function applyBarding(item) {
  const targets = [...game.user.targets];
  const actor = targets.length === 1 ? targets[0].actor : null;
  if (!actor?.isOwner) return ui.notifications.warn(text("AnimalRecipient"));
  if (!actor.system.attributes?.smarts?.animal && !flags(actor).includes("animal")
    && !await confirmRuleExceptions(item.name, [text("NotAnimal")])) return;
  if (currentActions.has(actor) || active(actor, "arcane-barding").length) return;
  currentActions.add(actor);
  try {
    await actor.createEmbeddedDocuments("ActiveEffect", [fantasyEffect(item, "arcane-barding", {
      duration: {value: null, units: "rounds"}, tags: ["arcane-barding"],
      changes: [{key: "system.stats.toughness.value", type: "add", phase: "initial", value: 2}]
    })]);
  } finally { currentActions.delete(actor); }
}

export function fantasyItemActions(item) {
  if (!item?.actor?.isOwner || !enabled()) return [];
  if (combatAPI() && doubleShotMode(item)) {
    return [{id: "double-shot", icon: "fa-solid fa-bullseye", label: text("DoubleShot"), execute: () => doubleShot(item)}];
  }
  if (item.type === "gear" && itemKey(item) === "antitoxin-vial" && companionItem(item, "swade-fc-gear")) {
    return [{id: "antitoxin", icon: "fa-solid fa-flask", label: text("DrinkAntitoxin"),
      disabled: Number(item.system.quantity) < 1, execute: () => useAntitoxin(item)}];
  }
  if (item.type === "gear" && fantasyTemplateAutomation(item) && game.modules.get("swade-better-templates")?.api) {
    return [{id: "smokestick", icon: "fa-solid fa-cloud", label: text("UseSmokestick"),
      disabled: Number(item.system.quantity) < 1, execute: () => useSmokestick(item)}];
  }
  if (item.type === "edge" && itemKey(item) === "arcane-barding" && companionItem(item, "swade-fc-edges")) {
    return [{id: "arcane-barding", icon: "fa-solid fa-shield", label: text("ApplyBarding"), execute: () => applyBarding(item)}];
  }
  return [];
}

function renderActions(app, root) {
  const actor = app.actor;
  if (!actor?.isOwner || !enabled()) return;
  const rows = root.querySelectorAll("[data-item-id]:is(.item, .gear-card, .item-row)");
  for (const row of rows) {
    const item = actor.items.get(row.dataset.itemId);
    for (const action of fantasyItemActions(item)) {
      if (row.querySelector(`[data-fantasy-action="${action.id}"]`)) continue;
      const button = document.createElement("a");
      button.className = action.icon;
      button.dataset.fantasyAction = action.id;
      button.dataset.tooltipText = action.label;
      button.setAttribute("aria-label", action.label);
      button.setAttribute("role", "button");
      button.tabIndex = 0;
      button.setAttribute("aria-disabled", String(!!action.disabled));
      const execute = event => {
        event.preventDefault();
        event.stopPropagation();
        if (!action.disabled) void action.execute().catch(error => ui.notifications.error(error.message, {console: true}));
      };
      button.addEventListener("click", execute);
      button.addEventListener("keydown", event => { if (["Enter", " "].includes(event.key)) execute(event); });
      (row.querySelector(".item-controls, .item-actions") ?? row).append(button);
    }
  }
}

export function registerFantasyCompanion() {
  if (game.modules.get(COMPANION)?.active) game.settings.register(SETTING, FANTASY, {name: `${SETTING}.Fantasy.Name`, hint: `${SETTING}.Fantasy.Hint`,
    scope: "world", config: true, type: Boolean, default: true});
  Hooks.on("swadePreRollSkill", rollModifiers);
  Hooks.on("swadePreRollAttribute", rollModifiers);
  Hooks.on("swadeBetterPowersPrepareAppliedEffect", (item, cast, effect) => {
    const smite = effect.flags?.[SETTING]?.[FANTASY];
    if (smite?.key !== "smite" || !smite.subject) return;
    const effects = game.modules.get(EFFECTS)?.api;
    const trappings = cast.trappings?.power;
    const effective = effects?.getFlags(item, undefined, {powerTrappings: trappings}) ?? [];
    const excluded = new Set(effects?.normalizeFlags?.(item.flags?.[EFFECTS]?.excludedTags ?? []) ?? []);
    const bare = trappings ? effective.filter(flag => flag.startsWith("trapping-")).map(flag => flag.slice(9))
      .filter(flag => !excluded.has(flag)) : [];
    smite.weaponFlags = [...new Set([...effective, ...bare])];
  });
  Hooks.on("swadeBetterEffectsAutomaticFlags", (item, flags) => {
    if (item.type === "weapon") flags.push(...smiteWeaponFlags(item));
  });
  Hooks.on("swadeBetterEffectsRollContext", (context, actor, item) => {
    if (context.rollType === "damage" && item?.type === "weapon") weaponDamageRules(context, actor, item, enabled());
  });
  Hooks.on("swadeBetterEffectsTargetFlags", (context, _token, actor, item, flags) => {
    if (context.rollType === "damage" && !item && actor?.statuses?.has("vulnerable") && !flags.includes("vulnerable")) flags.push("vulnerable");
  });
  Hooks.on("swadeRollDamage", (actor, item, _roll, modifiers) => {
    if (item?.type !== "weapon" || game.modules.get(EFFECTS)?.api?.supportsWeaponDamageRules) return;
    const smite = active(actor, "smite").find(effect => rule(effect).subject === item.id);
    if (smite && !rule(smite).nativeDamage) append(modifiers, smite.name, rule(smite).value);
  });
  Hooks.on("swadeBetterEffectsTraitAdjustment", modifyAttack);
  Hooks.on("swadeBetterEffectsEquipmentFlags", (actor, equipment) => {
    if (!enabled()) return;
    if (readiedGear(actor, "spider-boots")) equipment.push("wall-walker");
  });
  Hooks.on("swadeActorPrepareDerivedData", actor => {
    if (!enabled()) return;
    const edge = findRule(actor, "edge", "formation-fighter");
    const mods = actor.system.stats?.globalMods?.gangUpAttack;
    if (edge && Array.isArray(mods)) append(mods, edge.name, 1);
    if (findRule(actor, "ability", "pack-tactics") && actor.system.stats) actor.system.stats.gangUpDamage = true;
    const cloak = readiedGear(actor, "cloak-of-protection");
    const toughness = actor.system.stats?.toughness;
    if (!cloak || !toughness || cloak.effects?.some(effect => effect.transfer && !effect.disabled
      && effect.system?.changes?.some(change => change.key === "system.stats.toughness.value"))
      || active(actor, "protection").some(effect => effect.system?.changes?.some(change => change.key === "system.stats.toughness.value"))) return;
    if (actor.system.details.autoCalcToughness) toughness.effects.push({label: cloak.name, value: 2, type: "add"});
    else toughness.value += 2;
  });
  Hooks.on("combatTurnChange", (combat, previous, current) => {
    if (combat.system?.awaitingNextRound
      || previous.round === current.round && previous.combatantId === current.combatantId) return;
    const actor = combat.combatants.get(previous.combatantId)?.actor;
    if (!actor?.isOwner) return;
    const recoverable = [];
    for (const effect of actor.effects) {
      const data = effect.flags?.[SETTING]?.[FANTASY];
      if (data && (data.key === "blind" || data.key === "slothspeed" && !data.speed || data.lowering) && effect.active) recoverable.push(effect);
    }
    if (!recoverable.length) return;
    const owner = game.users.find(user => user.active && !user.isGM && actor.testUserPermission(user, "OWNER")) ?? game.users.activeGM;
    if (owner?.id === game.user.id) void recoverPowers(actor, recoverable, previous, combat).catch(error => console.error(SETTING, error));
  });
  Hooks.on("createChatMessage", message => {
    const roll = message.significantRoll;
    if (!enabled() || message.author?.id !== game.user.id || !roll) return;
    const context = message.flags?.[EFFECTS]?.context;
    if (context?.rollType !== "trait" || context.opposition || context.response || context.request) return;
    const actor = context.actorUuid && foundry.utils.fromUuidSync(context.actorUuid);
    if (!actor?.isOwner) return;
    if (roll.isCritfail && context.roll?.includes("power") && findRule(actor, "hindrance", "talisman")
      && flags(actor).includes("missing-talisman")) void actor.toggleStatusEffect("stunned", {active: true}).catch(error => console.error(SETTING, error));
    const invisible = active(actor, "invisibility").filter(effect => effect._source?.duration?.units === "minutes");
    if (!invisible.length) return;
    const item = context.itemUuid && foundry.utils.fromUuidSync(context.itemUuid);
    const damageAttempt = item?.type === "weapon" && !!item.system.damage;
    const hostileCast = item?.type === "power" && (context.item?.includes("hostile-power") || context.targetUuids?.some(uuid => {
      const target = foundry.utils.fromUuidSync(uuid);
      return target && Math.sign(context.sourceDisposition) * Math.sign(target.disposition) === -1;
    }));
    if (damageAttempt || hostileCast) void actor.deleteEmbeddedDocuments("ActiveEffect", invisible.map(effect => effect.id))
      .catch(error => console.error(SETTING, error));
  });
  for (const hook of ["renderCharacterSheet", "renderSwadeNPCSheet"]) Hooks.on(hook, renderActions);
  Hooks.on("getHeaderControlsSwadeItemSheetV2", (app, controls) => {
    for (const {label, icon, disabled, execute} of fantasyItemActions(app.document)) {
      if (!disabled) controls.push({label, icon, onClick: () => execute().catch(error => ui.notifications.error(error.message, {console: true}))});
    }
  });
}
