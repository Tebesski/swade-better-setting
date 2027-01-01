import {t as sbsI18n} from "./i18n.mjs";
import {ATTRIBUTES, MIN_CR, RANKS, advancementStrength, bounded, combatContribution, creatureRating, parseDamage, ratingAtStrength, roundCR} from "./npc-math.mjs";
import {MODULE_ID, normalizeName, slug} from "./skills.mjs";
import {BETTER_POWERS, compileCasting} from "./npc-casting.mjs";
import {tokenFootprint} from "./npc-size.mjs";
import {strengthShortfall} from "./minimum-strength.mjs";
import {POWER_RULES, powerVariants} from "./npc-power-rules.mjs";
import {rankRequirement} from "./advancement-rules.mjs";
import {DEFENSE_TYPES, supportsDefensePredicate} from "./npc-defenses.mjs";

export const EFFECTS = "swade-better-effects";
export const NPC_FLAG = `flags.${MODULE_ID}.npc`;
export const ROLE_PROFILES = {
  soldier: {get label() { return sbsI18n("swade-better-setting.UI.Soldier_f826baa05b"); }, focus: "Fighting", mode: "melee", attributes: [1, 0, 0, 1, 1], skills: {Athletics: 1, Notice: 1, Shooting: 0}, armor: 1},
  brute: {get label() { return sbsI18n("swade-better-setting.UI.Brute_60ae363002"); }, focus: "Fighting", mode: "melee", attributes: [0, -1, 0, 2, 2], skills: {Athletics: 1, Intimidation: 1, Notice: 0},
    skillAttributes: {fighting: "strength"}, damageTier: 2},
  defender: {get label() { return sbsI18n("swade-better-setting.UI.Defender_157ddc59b5"); }, focus: "Fighting", mode: "melee", attributes: [0, 0, 1, 1, 2], skills: {Athletics: 0, Notice: 1}, armor: 2, damageTier: 0, parry: 1},
  skirmisher: {get label() { return sbsI18n("swade-better-setting.UI.Skirmisher_4b5b9b375e"); }, focus: "Fighting", mode: "melee", attributes: [2, 0, 0, 0, 0], skills: {Athletics: 2, Stealth: 2, Notice: 1, Thievery: 0}, pace: 8, damageTier: 0},
  marksman: {get label() { return sbsI18n("swade-better-setting.UI.Marksman_71876bccf5"); }, focus: "Shooting", mode: "ranged", attributes: [2, 0, 0, 0, 0], skills: {Fighting: 0, Notice: 2, Stealth: 1}},
  caster: {get label() { return sbsI18n("swade-better-setting.UI.Caster_98a8dd364f"); }, focus: "Spellcasting", mode: "power", attributes: [0, 2, 1, -1, 0], skills: {Fighting: 0, Occult: 2, Notice: 1}},
  support: {get label() { return sbsI18n("swade-better-setting.UI.Support_be91940b79"); }, focus: "Healing", mode: "melee", attributes: [0, 2, 1, 0, 0], skills: {Fighting: 0, Notice: 1, Persuasion: 1, Battle: 1}, damageTier: 0},
  specialist: {get label() { return sbsI18n("swade-better-setting.UI.Noncombatspecialist_d3e8acbc12"); }, focus: "Persuasion", mode: "none", attributes: [0, 1, 2, -1, 0], skills: {Notice: 1, Research: 1, "Common Knowledge": 0}},
  beast: {get label() { return sbsI18n("swade-better-setting.UI.Beast_628bf77a74"); }, focus: "Fighting", mode: "melee", attributes: [1, 0, 0, 1, 1], skills: {Athletics: 1, Notice: 2, Stealth: 1, Survival: 1}, pace: 8}
};

const increment = (step, ceiling = 6) => {
  const tier = bounded(step, 0, ceiling);
  return {sides: Math.min(12, 4 + tier * 2), modifier: Math.max(0, tier - 4)};
};

export function rankIndex(value) { return rankRequirement(value, RANKS); }

const MELEE_DAMAGE = ["1d4", "1d6", "1d8", "1d8+1", "1d10+1", "1d12+1", "1d12+2"];
const OTHER_DAMAGE = ["1d4+1d6", "2d6", "1d6+1d8", "2d8", "1d8+1d10", "2d10", "1d10+1d12"];
export function damageBenchmarks(rank, mode, size) {
  if (mode === "none") return [];
  if (mode === "melee" && size === -4) return [{label: sbsI18n("swade-better-setting.UI.Tinymelee_87b29e252d"), formula: "1"}];
  const tier = Math.max(0, rankIndex(rank));
  const formulas = mode === "melee" ? MELEE_DAMAGE : OTHER_DAMAGE;
  return [sbsI18n("swade-better-setting.UI.Low_f793de205e"), sbsI18n("swade-better-setting.UI.Standard_ef6691545d"), sbsI18n("swade-better-setting.UI.High_c4ebc6d4a5")].map((label, i) => ({
    label, formula: (mode === "melee" ? "@str+" : "") + formulas[tier + i]
  }));
}
export function npcRank(actor) {
  const explicit = actor.flags?.[MODULE_ID]?.npc?.rank;
  const advances = actor.system?.advances;
  const index = rankIndex(explicit ?? advances?.rank);
  if (index >= 0) return RANKS[index];
  if (Number.isFinite(advances?.value)) return RANKS[bounded(Math.floor(advances.value / 4), 0, 4)];
  return sbsI18n("swade-better-setting.UI.Unrated_c29bb93b18");
}

export function makePreset(role, rank, focus, modeOverride, wildcard = false, profile = ROLE_PROFILES[role], training = "") {
  const step = Math.max(0, rankIndex(rank));
  const focusSkill = focus || profile.focus;
  const support = Object.entries(profile.skills).sort((a, b) => b[1] - a[1]);
  const specialty = support.find(([name]) => name !== focusSkill)?.[0];
  const progress = (rate, fallback) => ({rank: step, half: Math.floor((step + 1) / 2), fixed: 0})[rate] ?? fallback;
  const skillLevels = Object.entries(profile.skills).map(([name, tier]) => [name,
    increment(tier + progress(profile.skillGrowth?.[slug(name)], tier > 0 ? step : Math.floor((step + 1) / 2)) +
      Number(wildcard && name === specialty), 4)]);
  const skills = Object.fromEntries(skillLevels);
  if (focusSkill !== profile.focus) skills[profile.focus] = increment((profile.focusDie ?? 1) + step, 4);
  skills[focusSkill] = increment((profile.focusDie ?? 1) + step);
  const strongAttribute = profile.attributes.indexOf(Math.max(...profile.attributes));
  const attributes = Object.fromEntries(ATTRIBUTES.map((key, i) => {
    const tier = profile.attributes[i];
    const growth = i === strongAttribute ? step : tier > 0 ? Math.floor((step + 1) / 2) : 0;
    return [key, increment(tier + 1 + progress(profile.attributeGrowth?.[key], growth) + Number(wildcard && i === strongAttribute), 4)];
  }));
  const trainingTier = wildcard ? 0 : {basic: 1, experienced: 2, elite: 3}[training];
  if (trainingTier) {
    const priorities = ATTRIBUTES.filter((_, index) => profile.attributes[index] > 0)
      .sort((a, b) => profile.attributes[ATTRIBUTES.indexOf(b)] - profile.attributes[ATTRIBUTES.indexOf(a)]);
    for (const [index, key] of ATTRIBUTES.entries()) {
      const priority = priorities.indexOf(key);
      attributes[key] = increment(priority === 0 || priority === 1 ? trainingTier
        : priority > 1 && trainingTier === 3 ? 2 : profile.attributes[index] < 0 ? 0 : 1);
    }
    for (const [name, tier] of Object.entries(profile.skills)) skills[name] = increment(tier > 0 ? Math.max(1, trainingTier - 1) : 0);
    if (focusSkill !== profile.focus) skills[profile.focus] = increment(Math.max(1, trainingTier - 1));
    skills[focusSkill] = increment(trainingTier);
  }
  const mode = modeOverride ?? profile.mode;
  const custom = !modeOverride || modeOverride === profile.mode ? profile.attack ?? {} : {};
  const damage = mode === "none" ? "" : custom.damage || damageBenchmarks(rank, mode)[profile.damageTier ?? 1]?.formula || "";
  const attackName = custom.name || (mode === "power" ? sbsI18n("swade-better-setting.UI.ArcaneStrike_031620ae73") : mode === "ranged" ? sbsI18n("swade-better-setting.UI.RangedStrike_ed49101a7e") : role === "beast" ? sbsI18n("swade-better-setting.UI.Bite_6e5597953e") : sbsI18n("swade-better-setting.UI.MeleeStrike_ce758e09af"));
  return {attributes, skills, mode, attackName, damage,
    trait: custom.trait || (mode === "ranged" ? sbsI18n("swade-better-setting.UI.Shooting_fc7cbc901b") : mode === "power" ? role === "caster" ? focusSkill : sbsI18n("swade-better-setting.UI.Spellcasting_0ce3a662d1") : sbsI18n("swade-better-setting.UI.Fighting_21e2e5c54b")),
    ap: custom.ap ?? 0, armor: profile.armor ?? 0, parry: profile.parry ?? 0, size: profile.size ?? 0,
    ground: profile.pace ?? 6, run: 6, fly: 0, swim: 0, burrow: 0, runMod: 0, paceBase: "",
    hardy: profile.hardy ?? false, animal: profile.animal ?? (role === "beast"), resilience: profile.resilience ?? 0,
    core: profile.core ?? (role !== "beast"), signatureRof: custom.rof ?? 1, powerCost: custom.pp ?? 2,
    range: custom.range || (mode === "ranged" ? "12/24/48" : mode === "power" ? "12" : "")};
}

export function sizeWounds(size) { return size >= 12 ? 3 : size >= 8 ? 2 : size >= 4 ? 1 : 0; }

export function sizeStrength(size, base) {
  if (size === -4) return {sides: 1, modifier: 0};
  if (size === -3 || size === -2) return {sides: 4, modifier: size === -3 ? -3 : -1};
  if (size === -1) return base.sides > 6 ? {sides: 6, modifier: 0} : base;
  if (size >= 4) return {sides: 12, modifier: bounded(base.modifier, size - 3, size)};
  const minimum = 6 + size * 2;
  return base.sides < minimum && size > 0 ? {sides: minimum, modifier: 0}
    : base.sides === 12 && base.modifier > size ? {sides: 12, modifier: size} : base;
}

export function managedTags(previous, rank, wildcard, role, more = [], api) {
  const managed = new Set([...RANKS.map(normalizeName), "extra", "wildcard"]);
  const toList = values => Array.isArray(values) ? values : String(values ?? "").split(",");
  const normalize = api?.normalizeFlags ?? (flags => [...new Set(flags.map(slug).filter(Boolean))].sort());
  const custom = normalize([...toList(previous), ...toList(more)]).filter(flag => !managed.has(flag));
  return normalize([...custom, normalizeName(rank), wildcard ? "wildcard" : "extra", role]);
}

export function attackTags(value, api) {
  const normalize = api?.normalizeFlags ?? (tags => [...new Set(tags.map(slug).filter(Boolean))]);
  return normalize(String(value ?? "").split(","));
}

function diceOf(document, wildcard) {
  const die = document?.die;
  if (!die?.sides) return {sides: 4, modifier: -2, wild: wildcard ? 6 : 0};
  return {sides: Math.min(12, die.sides), modifier: (die.modifier ?? 0) + Math.max(0, (die.sides - 12) / 2),
    wild: wildcard ? document["wild-die"]?.sides || 6 : 0};
}

const SHORT_ATTRS = {agi: "agility", sma: "smarts", spi: "spirit", str: "strength", vig: "vigor"};
export function traitAttribute(name, aliases = true) {
  const key = normalizeName(name);
  if (aliases && SHORT_ATTRS[key]) return SHORT_ATTRS[key];
  return ATTRIBUTES.find(attribute => {
    const label = game.i18n.localize(CONFIG.SWADE.attributes[attribute].long);
    return aliases ? attribute === key || normalizeName(label) === key : label === name;
  });
}

export function findAttackTrait(actor, name, aliases = true) {
  const key = normalizeName(name);
  if (!key) return undefined;
  const attr = traitAttribute(name, aliases);
  if (attr) return actor.system.attributes[attr];
  const swid = slug(name);
  const skills = actor.itemTypes.skill;
  return (skills.find(item => item.name === name) ?? skills.find(item => item.system.swid === swid)
    ?? (aliases ? skills.find(item => normalizeName(item.name) === key) : undefined))?.system;
}

const activeValues = mods => (mods ?? []).filter(mod => !mod.ignore).map(mod => mod.value);
const sumFlat = mods => mods.reduce((sum, value) => sum + (Number.isFinite(Number(value)) ? Number(value) : 0), 0);
const outsideBenchmark = new Set(["counterattack", "improved-counterattack", "first-strike", "improved-first-strike",
  "sweep", "improved-sweep", "two-fisted", "two-gun-kid", "rapid-fire", "improved-rapid-fire", "elan"]);

export function actorTrait(actor, source) {
  const die = diceOf(source, actor.isWildcard);
  // A lone natural 1 fails for Extras even when the critical-failure confirmation does not.
  if (!die.wild) die.extraCritChance = 1;
  const attribute = source?.attribute || ATTRIBUTES.find(key => actor.system.attributes[key] === source);
  const mods = actor.system.stats.globalMods ?? {};
  die.modifier += sumFlat([...activeValues(mods.trait), ...activeValues(mods[attribute]), ...activeValues(source?.effects)]);
  if (attribute === "agility" && actor.system.encumbered) die.modifier -= 2;
  return die;
}

export function usesMelee(item) {
  const {rangeType, actions} = item.system;
  return rangeType === 0 || (rangeType === 2 && findAttackTrait(item.actor, actions?.trait, false)?.swid === "fighting");
}

export function actorCombatProfile(actor) {
  const sys = actor.system;
  const wildcard = actor.isWildcard;
  const scale = sys.stats.scale ?? 0;
  const global = sys.stats.globalMods ?? {};
  const warnings = [];
  if (actor.hasHeavyArmor) warnings.push(sbsI18n("swade-better-setting.CR.HeavyArmor"));
  const attacks = [], tactics = [], powerNotes = [];
  const traits = new Map();
  let baseRollData, modifiedRollData;
  const damageFor = (text, includeModifiers) => {
    const formula = String(text ?? "");
    if (!formula.includes("@")) return parseDamage(formula);
    const data = includeModifiers
      ? modifiedRollData ??= {...actor.getRollData(true), wounds: 0, fatigue: 0}
      : baseRollData ??= {...actor.getRollData(false), wounds: 0, fatigue: 0};
    return parseDamage(Roll.replaceFormulaData(formula, data));
  };
  const resolveTrait = name => {
    if (!traits.has(name)) traits.set(name, findAttackTrait(actor, name, false));
    return traits.get(name);
  };
  const addDamageMods = (result, mods, label, resolve = damageFor) => {
    for (const bonus of mods.filter(Boolean)) {
      if (/@(?:wounds|fatigue)\b/i.test(bonus)) warnings.push(`${label} samples Wounds and Fatigue references at zero.`);
      const adjustment = resolve(bonus);
      if (!adjustment) { warnings.push(`${label} has a damage modifier outside the rating model.`); continue; }
      result.dice.push(...adjustment.dice);
      result.flat += adjustment.flat;
    }
    return result;
  };
  const edges = actor.itemTypes.edge ?? [];
  const edgeIds = new Set(edges.map(edge => edge.system.swid || slug(edge.name ?? "")));
  const shieldCover = Math.max(0, ...(actor.itemTypes.shield ?? []).filter(item => item.isReadied).map(item => Math.abs(item.system.cover ?? 0)));
  const rangedCover = Math.max(shieldCover, edgeIds.has("dodge") ? 2 : 0);
  const commonDefense = sumFlat(activeValues(global.targetAttack)) - Number(edgeIds.has("combat-acrobat") && !sys.encumbered);
  const attackModifiers = {melee: commonDefense + sumFlat(activeValues(global.targetAttackMelee)),
    ranged: commonDefense + sumFlat(activeValues(global.targetAttackRanged)) - rangedCover, power: commonDefense};
  // Incoming roll-data references belong to the attacker, so only use literal target modifiers.
  const damageModifier = addDamageMods({dice: [], flat: 0}, activeValues(global.targetDamage), sbsI18n("swade-better-setting.UI.Incomingdamage_2ba01b79a5"), parseDamage);
  const addAttack = ({name, mode, traitName, damage, ap, traitMods = [], damageMods = [], raiseDice, options, resource}) => {
    if (!damage) return;
    const source = resolveTrait(traitName);
    if (!source) warnings.push(`${name} uses an unskilled roll because its attack trait is missing or unknown.`);
    const trait = actorTrait(actor, source);
    trait.modifier += sumFlat(traitMods);
    if (traitMods.some(value => !Number.isFinite(Number(value)))) warnings.push(`${name} has a formula trait modifier.`);
    if (/@(?:wounds|fatigue)\b/i.test(damage)) warnings.push(`${name} samples Wounds and Fatigue references at zero.`);
    const parsed = damageFor(damage, true);
    if (!parsed) warnings.push(`${name} uses a damage formula outside the rating model.`);
    else attacks.push({name, mode, trait, damage: addDamageMods(parsed, damageMods, name), ap: Number(ap) || 0,
      scale, raiseDice, ...options, resource, tinyMelee: sys.stats.size === -4 && mode === "melee"});
  };
  const items = [...actor.itemTypes.weapon.filter(item => item.isReadied), ...actor.itemTypes.power];
  const effectsAPI = game.modules.get(EFFECTS)?.api;
  const actorFlags = effectsAPI?.getFlags?.(actor) ?? [];
  const itemFlags = item => {
    const flags = effectsAPI?.getFlags?.(item) ?? [];
    return {...(flags.length && {flags}), ...(actorFlags.length && {attackerFlags: actorFlags})};
  };
  const powersAPI = game.modules.get(BETTER_POWERS)?.api;
  const frenzy = edgeIds.has("frenzy") || edgeIds.has("improved-frenzy");
  const tacticalEdges = edges.filter(edge => outsideBenchmark.has(edge.system.swid)).map(edge => edge.name);
  if (tacticalEdges.length) warnings.push(sbsI18n("swade-better-setting.CR.TacticalEdges", {names: tacticalEdges.join(", ")}));
  const rules = effectsAPI?.collectRules?.(actor, undefined, actorFlags) ?? [];
  const damageDefenses = rules.filter(rule => DEFENSE_TYPES[rule.selector] === rule.type && Number.isFinite(Number(rule.value)) && Number(rule.value) >= 0);
  const supportedDefenses = damageDefenses.filter(rule => supportsDefensePredicate(rule.predicate));
  if (supportedDefenses.length < damageDefenses.length) warnings.push(sbsI18n("swade-better-setting.NPCDefenses.Review"));
  if (rules.length > damageDefenses.length) warnings.push(sbsI18n("swade-better-setting.UI.BetterEffectsrollrulesareoutside_e6f8be7273"));
  const regeneration = actor.type === "npc" ? effectsAPI?.regenerationRules?.(actor) ?? [] : [];
  const special = [...actor.itemTypes.ability ?? [], ...actor.itemTypes.action ?? []];
  if (special.length) warnings.push(`Review special abilities and actions for effects outside the benchmark (${special.map(item => item.name).join(", ")}).`);
  for (const item of items) {
    const system = item.system;
    const trait = system.actions?.trait ?? "";
    const tags = itemFlags(item);
    if (item.type === "power") {
      const modifiers = powersAPI?.getModifiers?.(item);
      const {plans, id, book, method, review, limited} = powerVariants(item, {modifiers, edges: edgeIds});
      const noPP = powersAPI?.usesNoPowerPoints?.(item) ?? game.settings.get("swade", "noPowerPoints");
      // Destroy Undead is marked innate in the FC pack, but explicitly spends PP.
      const usesPool = !noPP && (!system.innate || method === "undead");
      if (Object.hasOwn(POWER_RULES, id)) powerNotes.push({name: item.name, text: sbsI18n("swade-better-setting.PowerBalance." + id)});
      const key = system.arcane || "general";
      const capacity = Math.max(0, Number(sys.powerPoints?.[key]?.max) || 0);
      const source = resolveTrait(trait);
      const skill = actorTrait(actor, source);
      skill.modifier += sumFlat(activeValues(item.traitModifiers));
      const before = attacks.length + tactics.length;
      const notes = new Set(review);
      if (limited) notes.add(sbsI18n("swade-better-setting.CR.PowerLimit"));
      if (Object.keys(system.actions?.additional ?? {}).length) notes.add(sbsI18n("swade-better-setting.CR.OtherActions"));
      if (effectsAPI?.collectRules?.(actor, item, actorFlags)?.length > rules.length) notes.add("Better Effects");
      const damageMods = [system.actions?.dmgMod, ...activeValues(global.damage)];
      const ap = sumFlat(activeValues(global.ap));
      const seen = new Set();
      for (const plan of plans) {
        const {cost, labels, duration, strong, greater, area, shots, heavyWeapon} = plan;
        const paid = usesPool && cost > 0;
        if (paid && capacity < cost) continue;
        const resource = paid ? {key: "pp:" + key, capacity, cost} : undefined;
        const cast = {...skill, modifier: skill.modifier - (noPP ? Math.ceil(cost / 2) : 0)};
        const name = [item.name, ...labels].join(" · ");
        const base = {name, powerName: item.name, trait: cast, resource, cost, noPP: !!noPP};
        const signature = JSON.stringify({...plan, labels: undefined});
        if (seen.has(signature)) continue;
        seen.add(signature);
        if (plan.damage) {
          const parsed = damageFor(plan.damage, true);
          if (!parsed || !parsed.dice.length && !parsed.flat) { notes.add(plan.damage); continue; }
          const extra = plan.raise != null ? parseDamage(plan.raise) : null;
          const raiseDice = extra?.dice ?? Array.from({length: bounded(system.bonusDamageDice ?? 1, 0, 12)}, () => bounded(system.bonusDamageDie || 6, 2, 100));
          const attack = {...base, ...tags, mode: "power", damage: addDamageMods(parsed, damageMods, name), ap: plan.ap + ap,
            scale, shots, area, raiseDice, rangedPower: id === "bolt", heavyWeapon, undeadOnly: method === "undead"};
          if (plan.raisedFormula) {
            const raised = damageFor(plan.raisedFormula, true);
            if (raised) attack.raisedDamage = addDamageMods(raised, damageMods, name);
            else notes.add(plan.raisedFormula);
          }
          if (method === "field") tactics.push({...base, kind: "field", duration, attack});
          else attacks.push(attack);
        } else if (!["direct", "review", "field", "undead"].includes(method)) {
          tactics.push({...base, kind: method, duration, strong, greater, heavyOnRaise: book === "pathfinder" && method === "smite"});
        }
      }
      if (before === attacks.length + tactics.length) {
        const tooDear = usesPool && plans.every(p => p.cost > capacity);
        warnings.push(sbsI18n(tooDear ? "swade-better-setting.CR.PowerPool" : "swade-better-setting.CR.PowerReview", {name: item.name}));
      } else {
        if (!source && method !== "undead") warnings.push(sbsI18n("swade-better-setting.CR.PowerTrait", {name: item.name}));
        if (plans[0].area || Object.values(system.templates ?? {}).includes(true)) warnings.push(sbsI18n("swade-better-setting.CR.OneTarget", {name: item.name}));
        if (notes.size) warnings.push(sbsI18n("swade-better-setting.CR.ModifierReview", {name: item.name, list: [...notes].join(", ")}));
      }
      continue;
    }
    if (!system.damage) continue;
    const melee = (system.rangeType === 0 || (system.rangeType === 2 && resolveTrait(trait)?.swid === "fighting"));
    const mode = melee ? "melee" : "ranged";
    const rangedShots = mode === "ranged" ? bounded(Math.trunc(Number(system.rof)) || 1, 1, 6) : 1;
    const fightingPool = frenzy && melee && resolveTrait(trait)?.swid === "fighting";
    if (Object.keys(system.actions?.additional ?? {}).length) warnings.push(`${item.name} has additional actions outside the benchmark.`);
    if (effectsAPI?.collectRules?.(actor, item, actorFlags)?.length > rules.length) warnings.push(`${item.name} has Better Effects roll rules outside the benchmark.`);
    const mods = [...activeValues(item.traitModifiers), ...activeValues(melee ? global.attackMelee : global.attackRanged)];
    let damage = system.damage;
    const shortfall = item.type === "weapon" && strengthShortfall(sys.attributes.strength, system.minStr);
    const thrown = mode === "ranged" && resolveTrait(trait)?.swid === "athletics";
    if (shortfall && !melee && !thrown) mods.push(-shortfall);
    if ((melee || thrown) && !item.flags?.["swade-grid-inventory"]?.naturalWeapon) {
      // SWADE p. 66. Minimum Strength benefits affect handling, while the
      // actual Strength die limits the weapon die in Str + weapon damage.
      const weaponDie = /^(@(?:str|attribute\.strength)\s*\+\s*1?d)(\d+)(x?)(?=\s*(?:[+\[-]|$))/i;
      const limit = Math.min(12, sys.attributes.strength?.die?.sides ?? 0);
      if (limit > 0 && weaponDie.test(damage.trim())) damage = damage.trim().replace(weaponDie,
        (_, prefix, sides, ace) => prefix + Math.min(Number(sides), limit) + (limit === 1 ? "" : ace));
      else if (shortfall) warnings.push(sbsI18n("swade-better-setting.CR.MinimumStrengthReview", {name: item.name}));
    }
    if (mode === "ranged" && (system.shots > 0 || system.reloadType && system.reloadType !== "none")) {
      warnings.push(sbsI18n("swade-better-setting.CR.AmmunitionReview", {name: item.name}));
    }
    const raiseDice = Array.from({length: bounded(system.bonusDamageDice ?? 1, 0, 12)}, () => bounded(system.bonusDamageDie || 6, 2, 100));
    const ap = (Number(system.ap) || 0) + sumFlat(activeValues(global.ap));
    addAttack({name: item.name, mode, traitName: trait, damage, ap, traitMods: mods,
      damageMods: [system.actions?.dmgMod, ...activeValues(global.damage)], raiseDice,
      options: {...tags, shots: fightingPool ? 2 : rangedShots, recoil: rangedShots > 1 && !edgeIds.has("rock-and-roll"),
        ...(item.flags?.["swade-better-setting"]?.defaultUnarmed && {unarmed: true}),
        heavyWeapon: !!system.isHeavyWeapon}});
  }
  // Readying a ranged weapon must not take away a trained fighter's
  // melee option. An untrained PC still has a fallback if out of PP.
  const fighting = actor.itemTypes.skill.find(item => item.system.swid === "fighting");
  if (fighting ? !attacks.some(attack => attack.mode === "melee") : actor.type === "character" && !attacks.some(attack => !attack.resource)) {
    addAttack({name: sbsI18n("swade-better-setting.UI.Unarmed_de8d2be353"), mode: "melee", traitName: fighting?.name ?? sbsI18n("swade-better-setting.UI.Fighting_21e2e5c54b"), damage: "@str", ap: sumFlat(activeValues(global.ap)),
      traitMods: [...activeValues(global.attack), ...activeValues(global.attackMelee)], damageMods: activeValues(global.damage),
      options: {shots: frenzy ? 2 : 1, unarmed: true, ...(actorFlags.length && {attackerFlags: actorFlags})}});
  }
  const profile = {
    parry: sys.stats.parry.value, toughness: sys.stats.toughness.value,
    armor: sys.stats.toughness.armor, heavyArmor: !!actor.hasHeavyArmor, scale, wounds: sys.wounds.max,
    bennies: wildcard ? sys.bennies.max : 0, hardy: !!actor.getFlag("swade", "hardy"), ignored: sys.wounds.ignored ?? 0,
    woundsOrFatigueIgnored: sys.woundsOrFatigue?.ignored ?? 0, attackModifiers, damageModifier,
    spirit: actorTrait(actor, sys.attributes.spirit), vigor: actorTrait(actor, sys.attributes.vigor), attacks
  };
  if (supportedDefenses.length) {
    profile.flags = actorFlags;
    profile.damageDefenses = supportedDefenses.map(({selector, value, predicate, ownerFlags}) => ({selector, value: Number(value), predicate, ownerFlags}));
  }
  if (regeneration.length) profile.regeneration = regeneration.map(({label, ...rule}) => rule)
    .sort((a, b) => b.modifier - a.modifier || Number(b.removeShaken) - Number(a.removeShaken));
  if (tactics.length) profile.tactics = tactics;
  const undeadTag = doc => String(doc.flags?.[EFFECTS]?.tags ?? "").split(",").some(tag => tag.trim().toLowerCase() === "undead");
  if (undeadTag(actor) || actor.itemTypes.ability?.some(item => item.system?.swid === "undead" || undeadTag(item))) profile.undead = true;
  profile.resistVigor = {...profile.vigor};
  profile.spirit.modifier += sys.attributes.spirit.unShakeBonus ?? 0;
  profile.vigor.modifier += sys.attributes.vigor.soakBonus ?? 0;
  if (wildcard && game.settings.get("swade", "unarmoredHero") && actor.isUnarmored) profile.vigor.modifier += 2;
  const rated = attacks.length > 0 || tactics.some(t => t.kind === "field");
  const coverage = !rated ? sbsI18n("swade-better-setting.UI.Unrated_c29bb93b18") : warnings.length ? sbsI18n("swade-better-setting.UI.Partial_a4d50fb854") : sbsI18n("swade-better-setting.UI.Modeled_3d9aa9f480");
  return {profile, warnings, coverage, rated, powerNotes};
}

// Builder previews are fresh Actor instances. Share only numeric results for
// identical profiles, never actor documents, warnings or live resource state.
const ratings = new Map();
let ratingCharacters = 0;
export function estimateActor(actor) {
  const data = actorCombatProfile(actor);
  const woundCap = game.settings.get("swade", "woundCap") ? 4 : 0;
  // The fixed CR opponents have no flag-based defenses. Outgoing flag changes
  // still reach the encounter forecast through the profile without invalidating CR.
  const key = JSON.stringify([data.profile, woundCap], function (field, value) {
    return field === "attackerFlags" || field === "flags" && this.mode ? undefined : value;
  });
  let rating = ratings.get(key);
  if (!rating) {
    rating = creatureRating(data.profile, woundCap);
    if (key.length <= 131072) {
      // Several dozen spell variants can exceed the old 16 KiB per-key cap.
      // Keep the total key budget bounded even for large casters.
      while (ratings.size >= 128 || ratingCharacters + key.length > 2 * 1024 * 1024) {
        const oldest = ratings.keys().next().value;
        ratingCharacters -= oldest.length;
        ratings.delete(oldest);
      }
      ratingCharacters += key.length;
      ratings.set(key, rating);
    }
  }
  return {...data, ...rating, woundCap, key};
}

export function withCombatContribution(estimate, value) {
  const contribution = combatContribution(value);
  if (!contribution) return estimate;
  return {...estimate, ...ratingAtStrength(estimate.strength + contribution / 100, estimate.woundCap),
    contribution, rated: true, coverage: sbsI18n("swade-better-setting.CR.ManualContribution"),
    warnings: [...estimate.warnings, sbsI18n("swade-better-setting.CR.ContributionWarning", {value: contribution})]};
}

export function actorRating(actor) {
  const npc = actor.flags?.[MODULE_ID]?.npc;
  const manual = npc?.cr;
  const advances = actor.type === "character" ? actor.system?.advances?.value : undefined;
  const overridden = Number.isFinite(manual) && manual >= MIN_CR;
  const rating = overridden ? manual : advances;
  if (overridden || Number.isFinite(advances) && advances >= 0) {
    const cap = game.settings.get("swade", "woundCap") ? 4 : 0;
    return {cr: roundCR(rating), rawCR: rating, strength: advancementStrength(rating, cap),
      coverage: overridden ? sbsI18n("swade-better-setting.UI.Manual_b0b9fe24ff") : sbsI18n("swade-better-setting.UI.Advances_34a1a778f4"), warnings: [], rated: true, manual: overridden};
  }
  if (!["character", "npc"].includes(actor.type)) return {cr: null, rawCR: null, strength: 0, coverage: sbsI18n("swade-better-setting.UI.Unrated_c29bb93b18"), warnings: [], rated: false};
  return withCombatContribution(estimateActor(actor), npc?.combatContribution);
}

export function actorCR(actor, {raw = false} = {}) {
  const estimate = actorRating(actor);
  return estimate.rated ? (raw ? estimate.rawCR : estimate.cr) : null;
}

export const EFFECT_TEMPLATE = `${EFFECTS}.effect`;

export function npcSource(draft, items, token, idFactory, api) {
  const {name, rank, role, wildcard, size, mode, trait} = draft;
  const casting = compileCasting(draft, items, idFactory);
  const baseWounds = wildcard ? 3 : bounded(Math.trunc(Number(draft.resilience) || 0), 0, 2);
  const wounds = baseWounds + (draft.ancestrySizeWounds === false ? 0 : sizeWounds(size));
  const bennies = wildcard ? draft.bennies : 0;
  const npc = {rank, role, coreSkills: draft.core, cr: draft.cr};
  const contribution = combatContribution(draft.combatContribution);
  if (contribution) npc.combatContribution = contribution;
  if (draft.archetypeTag) npc.archetypeTag = draft.archetypeTag;
  if (Object.keys(draft.defenses ?? {}).length) npc.defenses = draft.defenses;
  const flags = {[MODULE_ID]: {npc}, [EFFECTS]: {tags: managedTags(draft.archetypeTags, rank, wildcard, draft.archetypeTag ?? role, draft.tags, api)},
    swade: {hardy: draft.hardy}, ...token.flags};
  if (Object.keys(casting.flags).length) flags[BETTER_POWERS] = {spellcastingEntries: casting.flags};
  const actorName = name.trim() || sbsI18n("swade-better-setting.UI.NewNPC_fa1f3b3abf");
  const attributes = Object.fromEntries(ATTRIBUTES.map(key => [key, {die: draft.attributes[key]}]));
  attributes.smarts.animal = draft.animal;
  if (size === -4) attributes.strength.die = sizeStrength(size, attributes.strength.die);
  const source = {
    name: actorName, type: "npc", folder: draft.folder || null, flags,
    system: {
      wildcard, wounds: {max: wounds}, bennies: {value: bennies, max: bennies},
      advances: {mode: "legacy", value: Math.max(0, rankIndex(rank)) * 4, rank},
      attributes,
      initiative: draft.initiative,
      pace: {base: draft.paceBase || (!draft.ground && (draft.fly && "fly" || draft.swim && "swim" || draft.burrow && "burrow")) || "ground",
        ground: draft.ground, fly: draft.fly, swim: draft.swim, burrow: draft.burrow, running: {die: draft.run, mod: draft.runMod}},
      stats: {size: size - (draft.ancestrySize ?? 0)}, powerPoints: casting.pools,
      details: {archetype: draft.archetypeLabel ?? ROLE_PROFILES[role]?.label ?? "", species: {name: draft.ancestryName ?? ""}}
    },
    items: [], effects: [...(draft.effects ?? [])],
    prototypeToken: {name: actorName, disposition: draft.disposition, actorLink: false,
      ...token.prototypeToken, width: tokenFootprint(size), height: tokenFootprint(size)}
  };
  if (token.img) source.img = token.img;
  const tags = attackTags(draft.signatureTags, api);
  const put = (name, type, system, signature = false) => source.items.push({_id: signature && draft.signatureId ? draft.signatureId : idFactory(),
    name, type, img: `systems/swade/assets/icons/${type}.svg`, system,
    ...(signature && tags.length ? {flags: {[EFFECTS]: {tags}}} : {})});
  for (const item of items) {
    if (item.type === EFFECT_TEMPLATE) {
      for (const effect of item.effects ?? []) source.effects.push({...effect, _id: idFactory(), transfer: false, origin: item._stats?.compendiumSource ?? null});
    } else {
      const melee = item.type === "weapon" && (item.system.rangeType === 0 ||
        (item.system.rangeType === 2 && slug(item.system.actions?.trait) === "fighting"));
      source.items.push(size === -4 && melee ? {...item,
        system: {...item.system, damage: "1", bonusDamageDice: 0, actions: {...item.system.actions, dmgMod: ""}}}
        : casting.apply(item));
    }
  }
  if (draft.armor) put(sbsI18n("swade-better-setting.UI.NaturalArmor_89b83eca1b"), "armor", {armor: draft.armor, locations: {torso: true, head: true, arms: true, legs: true}, equipStatus: 3, weight: 0});
  if (draft.parry) source.effects.push({_id: idFactory(), name: sbsI18n("swade-better-setting.UI.Parryadjustment_8c102e8758"), img: "systems/swade/assets/icons/active-effect.svg",
    system: {changes: [{key: "system.stats.parry.value", type: "add", value: String(draft.parry)}]}});
  const {weapon, ranged, shared} = draft.signatureOptions ?? {};
  const tinyMelee = size === -4 && mode === "melee";
  if (["melee", "ranged"].includes(mode) && (tinyMelee || draft.damage)) {
    put(draft.attackName.trim() || sbsI18n("swade-better-setting.UI.Strike_92c872eb9e"), "weapon", {damage: tinyMelee ? "1" : draft.damage, ap: draft.ap, equipStatus: 3,
      range: mode === "ranged" ? draft.range : "", rangeType: mode === "ranged" ? 1 : 0, weight: 0,
      ...weapon, ...(mode === "ranged" ? {rof: draft.signatureRof ?? 1, ...ranged} : {}), ...shared,
      ...(tinyMelee ? {bonusDamageDice: 0} : {}),
      actions: {...shared?.actions, trait, ...(tinyMelee ? {dmgMod: ""} : {})}}, true);
  } else if (mode === "power" && draft.damage) {
    put(draft.attackName.trim() || sbsI18n("swade-better-setting.UI.ArcaneStrike_031620ae73"), "power", casting.assign({rank, pp: draft.powerCost, duration: sbsI18n("swade-better-setting.UI.Instant_e2861894f0"), range: draft.range,
      damage: draft.damage, ap: draft.ap, ...shared, actions: {...shared?.actions, trait}}, casting.signature), true);
  }
  return source;
}
