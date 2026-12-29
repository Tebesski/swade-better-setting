import {relevantAttacks, attackRating, attackVolley, applyTactic, hitChances, hitDamage, regenerationOutcomes, resistance, spellChances, tacticalOptions, traitAtLeast, attackPressure, woundPenalty, woundsFromHit} from "./npc-math.mjs";
import {regenerationRule, regenerationSuppression} from "./npc-defenses.mjs";

// All randomness is local to the forecast. An unchanged roster gives a stable estimate.
const TRIALS = 2048;
const ROUND_LIMIT = 100;
export const MAX_FORECAST_COMBATANTS = 32;

function shuffle(array, random) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
}

const CARD_COUNT = 54;
const LOW_CARD_COUNT = 16; // Four suits each of ranks 2 through 5.
const FIRST_JOKER = 52;
const STANDARD_DECK = Array.from({length: CARD_COUNT}, (_, index) => index);

export function drawInitiative(draw, initiative = {}) {
  const {hasHesitant, hasImpLevelHeaded, hasLevelHeaded, hasQuick} = initiative;
  let card = draw();
  const count = hasImpLevelHeaded ? 3 : hasHesitant || hasLevelHeaded ? 2 : 1;
  for (let i = 1; i < count; i++) {
    const next = draw();
    card = hasHesitant && Math.max(card, next) < FIRST_JOKER ? Math.min(card, next) : Math.max(card, next);
  }
  if (hasQuick && !hasHesitant) while (card < LOW_CARD_COUNT) card = draw();
  return card;
}

function roundOrder(alive, grouped, usesCards, random) {
  const order = [...alive[0], ...alive[1]];
  if (!grouped && !usesCards) {
    shuffle(order, random);
    return order;
  }
  const blocks = new Map();
  for (const unit of order) {
    const key = unit.group ?? unit;
    if (!blocks.has(key)) blocks.set(key, []);
    blocks.get(key).push(unit);
  }
  const turns = [...blocks.values()];
  shuffle(turns, random);
  if (usesCards) {
    let deck = [];
    const draw = () => {
      if (!deck.length) { deck = [...STANDARD_DECK]; shuffle(deck, random); }
      return deck.pop();
    };
    return turns.map(block => ({block, card: drawInitiative(draw, (block.find(unit => unit.groupLeader) ?? block[0]).initiative)}))
      .sort((a, b) => b.card - a.card).flatMap(({block}) => block);
  }
  return turns.flat();
}

function sampleBin(odds, random) {
  let draw = random();
  for (let bin = 0; bin < odds.length - 1; bin++) {
    draw -= odds[bin];
    if (draw < 0) return bin;
  }
  return odds.length - 1;
}

const isDown = target => target.wounds > target.profile.wounds;
const isOut = target => isDown(target) && (target.suppression > 0 || !regenerationRule(target.profile, target.wounds, target.shaken));

function takeHit(target, distribution, random, suppression) {
  const bin = sampleBin(distribution, random);
  if (!bin) return;
  let wounds = woundsFromHit(bin, target.shaken, target.profile.hardy);
  target.shaken = true;
  if (wounds && target.bennies > 0) {
    target.bennies--;
    const vigor = target.profile.vigor;
    const die = {...vigor, modifier: (vigor.modifier ?? 0) - woundPenalty(target.profile, target.wounds, target.fatigue)};
    const draw = random();
    let soaked = 0;
    while (soaked < wounds && draw < traitAtLeast(die, 4 * (soaked + 1))) soaked++;
    wounds -= soaked;
    target.shaken = wounds > 0;
  }
  target.wounds += wounds;
  if (target.shaken) target.suppression = Math.max(target.suppression, suppression);
  if (isDown(target)) target.wounds = target.profile.wounds + 1;
}

function attackChoices(profile, target, cap) {
  const options = relevantAttacks(profile.attacks, target).flatMap(attack => attack.shots > 1 && attack.mode !== "power" ? [attack, {...attack, shots: 1}] : [attack]);
  const damage = new Map();
  const suppression = new Map(options.map(attack => [attack, regenerationSuppression(target, attack, ROUND_LIMIT + 1)]));
  const byPenalty = new Map();
  return penalty => {
    if (byPenalty.has(penalty)) return byPenalty.get(penalty);
    const choices = [];
    for (const attack of options) {
      const {pressure} = attackRating(attack, target, -penalty, cap);
      if (!(pressure > 0)) continue;
      if (!damage.has(attack)) damage.set(attack, hitDamage(attack, target, cap, true));
      const {normal, raised} = damage.get(attack);
      const chance = hitChances(attack, target, -penalty);
      let volleys, volleyMass;
      if (attack.shots > 1) {
        volleys = attackVolley(attack, target, -penalty);
        volleyMass = volleys.map(v => v.chance);
      }
      choices.push({pressure, resource: attack.resource, normal, raised, chance, volleys, volleyMass, suppression: suppression.get(attack)});
    }
    choices.sort((a, b) => b.pressure - a.pressure || (a.resource?.cost ?? 0) - (b.resource?.cost ?? 0));
    byPenalty.set(penalty, choices);
    return choices;
  };
}

function attackTarget(attacker, target, choice, random) {
  let hits = 0, raises = 0;
  if (choice.volleys) {
    const volley = choice.volleys[sampleBin(choice.volleyMass, random)];
    ({hits, raises} = volley);
    if (choice.resource) attacker.pools[choice.resource.key] -= volley.failed ? Math.min(1, choice.resource.cost) : choice.resource.cost;
  } else {
    // Activation, hit and raise all come from the same roll.
    const draw = random();
    const {resource, chance} = choice;
    if (resource) attacker.pools[resource.key] -= draw < chance.activation ? resource.cost : Math.min(1, resource.cost);
    if (draw < chance.raise) raises = 1;
    else if (draw < chance.hit) hits = 1;
  }
  for (let i = 0; i < hits + raises && target.wounds <= target.profile.wounds; i++) {
    takeHit(target, i < hits ? choice.normal : choice.raised, random, choice.suppression);
  }
}

export function forecastEncounter(sides, cap = 0, {trials = TRIALS, seed = 32003} = {}) {
  const random = () => (seed = seed * 48271 % 2147483647) / 2147483647;
  const profiles = new Map();
  const units = sides.flatMap((entries, side) => entries.map(entry => {
    const signature = JSON.stringify(entry.profile);
    if (!profiles.has(signature)) profiles.set(signature, profiles.size);
    const pools = Object.fromEntries([...entry.profile.attacks, ...entry.profile.tactics ?? []].filter(a => a.resource)
      .map(({resource}) => [resource.key, resource.capacity]));
    return {id: profiles.get(signature), side, group: entry.group, groupLeader: entry.groupLeader, initiative: entry.initiative,
      profile: entry.profile, original: entry.profile, tactics: tacticalOptions(entry.profile).map((p, optionIndex) => ({...p, optionIndex})), wounds: entry.wounds ?? 0,
      shaken: !!entry.shaken, suppression: entry.suppression ?? 0, fatigue: entry.fatigue ?? 0, bennies: entry.bennies ?? entry.profile.bennies,
      pools: {...pools, ...entry.pools}};
  }));
  const grouped = units.some(unit => unit.group != null);
  const usesCards = units.some(unit => Object.values(unit.initiative ?? {}).some(Boolean));
  const matches = new Map(), tactics = new Map();
  const affordable = (unit, resource) => !resource || unit.pools[resource.key] >= resource.cost;
  const variants = new Map();
  function modified(unit, power, raised) {
    const key = unit.id + "/" + power.optionIndex + "/" + Number(raised);
    if (!variants.has(key)) variants.set(key, {id: profiles.size + variants.size,
      profile: applyTactic(unit.profile, power, raised)});
    return variants.get(key);
  }
  function choices(attacker, defender, malus) {
    const key = attacker.id + "/" + defender.id;
    if (!matches.has(key)) matches.set(key, attackChoices(attacker.profile, defender.profile, cap));
    return matches.get(key)(malus);
  }
  const best = (actor, foe, penalty = 0) => choices(actor, foe, penalty)[0]?.pressure ?? 0;

  // Forecast policy: compare a single setup action with an immediate strike.
  // Estimate three following turns, but resolve the chosen action using actual
  // rolls, durations, PP, damage, recovery and casualties in each trial.
  function setup(unit, target, malus, allies, strike) {
    if (unit.used || !unit.tactics.length) return null;
    const key = [unit.id, target.id, malus].join("/");
    if (!tactics.has(key)) {
      const outgoing = best(unit, target, malus);
      const incoming = best(target, unit);
      const plans = unit.tactics.map(power => {
        const {kind} = power;
        const control = kind === "blind" || kind === "confusion" || kind === "stun";
        const chance = spellChances(power, malus, control ? target.profile.ward : 0);
        const plan = {power, chance, control};
        const gain = raised => {
          const amount = raised ? 2 : 1;
          if (kind === "healing") return 0;
          if (kind === "field") {
            if (!target.profile.attacks.some(a => a.mode === "melee")) return 0;
            plan.damage ??= hitDamage(power.attack, target.profile, cap, true).normal;
            return Math.min(4, power.duration) * attackPressure(plan.damage, target.profile);
          }
          if (kind === "blind" || kind === "confusion") {
            const distracted = best(target, unit, kind === "blind" ? 2 * amount : 2);
            if (kind === "confusion") {
              const recover = power.greater ? traitAtLeast(target.profile.spirit, 6) : 1;
              return incoming - distracted * recover;
            }
            const failure = 1 - resistance(target.profile, power.strong ? 2 : 0);
            return (incoming - distracted) * (1 + failure + failure ** 2);
          }
          if (kind === "stun") {
            const failure = 1 - resistance(target.profile);
            return incoming * (1 - resistance(target.profile, raised ? 2 : 0)) * (failure + failure ** 2 + failure ** 3);
          }
          const next = modified(unit, power, raised);
          const perTurn = kind === "smite" || kind === "boost" ? best(next, target, malus) - outgoing
            : incoming - best(target, next);
          return Math.min(3, power.duration) * perTurn;
        };
        plan.value = gain(false) * (chance.hit - chance.raise) + gain(true) * chance.raise;
        return plan;
      });
      tactics.set(key, plans);
    }
    let chosen, value = strike?.pressure ?? 0;
    for (const plan of tactics.get(key)) {
      if (!affordable(unit, plan.power.resource)) continue;
      if (plan.power.kind === "healing") {
        for (const ally of allies) {
          if (!ally.wounds) continue;
          const restored = plan.chance.activation + (ally.wounds > 1 ? plan.chance.raise : 0);
          if (restored > value) { value = restored; chosen = {...plan, ally}; }
        }
      } else if (plan.value > value && !(target.control && plan.control)) {
        value = plan.value;
        chosen = plan;
      }
    }
    return chosen;
  }

  function cast(unit, target, {power, ally, chance}) {
    unit.used = true;
    const draw = random(), {resource, kind} = power;
    if (resource) unit.pools[resource.key] -= draw < chance.activation ? resource.cost : Math.min(1, resource.cost);
    if (draw >= chance.hit) return;
    const raised = draw < chance.raise;
    if (kind === "healing") ally.wounds = Math.max(0, ally.wounds - (raised ? 2 : 1));
    else if (kind === "stun" || kind === "blind" || kind === "confusion") {
      if (kind === "stun" && random() < resistance(target.profile, woundPenalty(target.profile, target.wounds, target.fatigue) + (raised ? 2 : 0))) return;
      if (kind === "confusion" && power.greater) target.shaken = true;
      target.control = {kind, strong: power.strong, penalty: raised && kind === "blind" ? 4 : 2};
    } else {
      unit.remaining = power.duration;
      if (kind === "field") unit.field = power;
      else Object.assign(unit, modified(unit, power, raised));
    }
  }
  const fields = new Map();
  function endTurn(unit, opponents) {
    if (unit.field) {
      const index = opponents.findIndex(t => !isDown(t) && t.profile.attacks.some(a => a.mode === "melee"));
      if (index >= 0) {
        const target = opponents[index];
        const key = unit.id + "/" + target.id + "/" + unit.field.optionIndex;
        if (!fields.has(key)) fields.set(key, {odds: hitDamage(unit.field.attack, target.profile, cap, true).normal,
          suppression: regenerationSuppression(target.profile, unit.field.attack, ROUND_LIMIT + 1)});
        const {odds, suppression} = fields.get(key);
        takeHit(target, odds, random, suppression);
        if (isOut(target)) opponents.splice(index, 1);
      }
    }
    if (unit.remaining && !--unit.remaining) {
      unit.profile = unit.original;
      unit.id = unit.initialId;
      unit.field = null;
    }
    if (unit.control?.kind === "confusion") unit.control = null;
    if (unit.control?.kind === "blind") {
      const penalty = woundPenalty(unit.profile, unit.wounds, unit.fatigue) + (unit.control.strong ? 2 : 0);
      const draw = random();
      if (draw < resistance(unit.profile, penalty + 4)) unit.control = null;
      else if (draw < resistance(unit.profile, penalty) && (unit.control.penalty -= 2) === 0) unit.control = null;
    }
  }

  function fight() {
    const roster = units.map(unit => ({...unit, initialId: unit.id, pools: {...unit.pools}}));
    shuffle(roster, random); // Pick initial focus independently of tracker display order.
    const alive = sides.map((_, side) => roster.filter(unit => unit.side === side && !isOut(unit)));
    for (let round = 0; round < ROUND_LIMIT && alive[0].length && alive[1].length; round++) {
      let canContinue = false;
      for (const team of alive) for (let i = team.length - 1; i >= 0; i--) {
        const unit = team[i];
        if (!unit.profile.regeneration?.length) continue;
        if (round > 0 && unit.suppression) unit.suppression--;
        if (!unit.suppression && regenerationRule(unit.profile, unit.wounds, unit.shaken)) {
          const outcomes = regenerationOutcomes(unit.profile, unit.wounds, unit.shaken, unit.fatigue);
          [unit.wounds, unit.shaken] = outcomes[sampleBin(outcomes.map(outcome => outcome[2]), random)];
          canContinue = true;
          if (isOut(unit)) team.splice(i, 1);
        }
      }
      if (!alive[0].length || !alive[1].length) break;
      const order = roundOrder(alive, grouped, usesCards, random);
      for (const unit of order) {
        if (isDown(unit)) continue;
        const opponents = alive[1 - unit.side];
        let malus = woundPenalty(unit.profile, unit.wounds, unit.fatigue);
        let able = true;
        if (unit.control?.kind === "stun") {
          if (random() < resistance(unit.profile, malus)) unit.control = null;
          else able = false;
        }
        if (unit.control?.kind === "confusion") malus += unit.control.penalty;
        if (unit.shaken && able) {
          const spirit = unit.profile.spirit;
          unit.shaken = random() >= traitAtLeast({...spirit, modifier: (spirit.modifier ?? 0) - malus}, 4);
          able = !unit.shaken;
        }
        if (unit.control?.kind === "blind") malus += unit.control.penalty;
        if (!able || unit.field || unit.control) canContinue = true;
        if (able) for (const [index, target] of opponents.entries()) {
          if (isDown(target)) continue;
          const choice = choices(unit, target, malus).find(({resource}) => affordable(unit, resource));
          const plan = setup(unit, target, malus, alive[unit.side], choice);
          if (!choice && !plan) continue;
          canContinue = true;
          if (plan) cast(unit, target, plan);
          else attackTarget(unit, target, choice, random);
          if (isOut(target)) opponents.splice(index, 1);
          break;
        }
        if (unit.control || unit.remaining) endTurn(unit, opponents);
        if (!opponents.length) return unit.side;
      }
      if (!canContinue) break;
    }
    if (alive[0].length && !alive[1].length) return 0;
    if (alive[1].length && !alive[0].length) return 1;
    return -1;
  }

  let wins = 0, unresolved = 0;
  for (let i = 0; i < trials; i++) {
    const side = fight();
    if (side === 0) wins++;
    if (side === -1) unresolved++;
  }
  return {wins, unresolved, trials};
}
