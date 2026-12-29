import {t as sbsI18n} from "./i18n.mjs";
import {damageDefense, regenerationRule, regenerationSuppression} from "./npc-defenses.mjs";
export const RANKS = [sbsI18n("swade-better-setting.UI.Novice_7df0f3202d"), sbsI18n("swade-better-setting.UI.Seasoned_dad61913b1"), sbsI18n("swade-better-setting.UI.Veteran_abcf0f136c"), sbsI18n("swade-better-setting.UI.Heroic_4d9a10c232"), sbsI18n("swade-better-setting.UI.Legendary_c80b041f5d")];
export const ATTRIBUTES = ["agility", "smarts", "spirit", "strength", "vigor"];
export const ROUNDS = 4;
export const bounded = (value, min, max) => Math.min(max, Math.max(min, value));
export const MIN_CR = -2;
export const MAX_COMBAT_CONTRIBUTION = 1000;
export const combatContribution = value => Number.isFinite(value) ? bounded(Math.round(value), 0, MAX_COMBAT_CONTRIBUTION) : 0;
export function roundCR(value) {
  const step = value > 0 && value < 1 ? .5 : 1;
  return Math.max(MIN_CR, Math.round(value / step) * step) + 0;
}
export const formatCR = value => value === .5 ? "1/2" : String(value ?? "—");

export function parseCR(value) {
  const text = value.trim().replace(/^−/, "-");
  if (!text) return null;
  if (text === "½" || /^1\s*\/\s*2$/.test(text)) return .5;
  if (!/^-?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(text)) return undefined;
  const number = Number(text.replace(",", "."));
  if (!Number.isFinite(number) || number < MIN_CR || number > 9999) return undefined;
  return roundCR(number);
}
const TAIL_TOLERANCE = 1e-14;

// P(acing die >= target), including every possible continuation of an Ace.
export function aceAtLeast(sides, target) {
  target = Math.ceil(target);
  if (target <= 1) return 1;
  const full = Math.floor((target - 1) / sides);
  return (sides - (target - 1) % sides) / sides ** (full + 1);
}

export function traitAtLeast({sides, modifier = 0, wild = 0, extraCritChance = 1}, target) {
  if (sides === 1) return 0; // Tiny Strength is a fixed score and is not rolled.
  const threshold = target - modifier;
  const primary = aceAtLeast(sides, threshold);
  if (!wild) return threshold <= 1 ? primary - extraCritChance / sides : primary;
  const secondary = aceAtLeast(wild, threshold);
  const critical = threshold <= 1 ? 1 / (sides * wild) : 0;
  return primary + (1 - primary) * secondary - critical;
}

// Accept additive damage terms. A caller can substitute native SWADE roll data first.
export function parseDamage(formula) {
  const terms = String(formula ?? "").replace(/\[[^\]]*\]/g, "").toLowerCase()
    .match(/\d*d\d+x?|\d+(?:\.\d+)?|\.\d+|\S/g);
  if (!terms || terms.length > 128) return null;
  const dice = [];
  let flat = 0;
  let cursor = 0;
  function sum(sign, depth) {
    if (depth > 12) return false;
    let nextSign = sign;
    while (cursor < terms.length) {
      while (terms[cursor] === "+" || terms[cursor] === "-") {
        if (terms[cursor++] === "-") nextSign *= -1;
      }
      const term = terms[cursor++];
      if (term === "(") {
        if (!sum(nextSign, depth + 1) || terms[cursor++] !== ")") return false;
      } else if (/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(term)) {
        flat += nextSign * Number(term);
      } else {
        const die = /^(\d*)d(\d+)(x?)$/.exec(term);
        if (!die) return false;
        const count = Number(die[1] || 1), sides = Number(die[2]);
        if (count < 1 || sides < 1 || sides > 100 || dice.length + count > 12) return false;
        if (sides === 1 && !die[3]) flat += nextSign * count;
        else {
          if (nextSign < 0 || sides === 1) return false;
          for (let i = 0; i < count; i++) dice.push(sides);
        }
      }
      const operator = terms[cursor];
      if (operator !== "+" && operator !== "-") return true;
      nextSign = sign * (terms[cursor++] === "-" ? -1 : 1);
    }
    return false;
  }
  return sum(1, 0) && cursor === terms.length && Math.abs(flat) <= 200 ? {dice, flat} : null;
}

// If a sum exceeds the sum of these bounds, at least one die exceeded its bound.
// The union bound limits that tail to TAIL_TOLERANCE even for mixed dice.
function diceTail(dice) {
  return dice.reduce((sum, sides) => sum + sides * Math.ceil(Math.log(dice.length / TAIL_TOLERANCE) / Math.log(sides)), 0);
}

function sumDistribution(dice, cap) {
  // Totals at or above the cap share one bucket. This retains the full upper tail.
  let totals = new Float64Array(cap + 1);
  totals[0] = 1;
  for (const sides of dice) {
    const next = new Float64Array(cap + 1);
    for (let total = 0; total < cap; total++) {
      // A maximum face adds `sides` and leaves the same exploding die to roll again.
      let chance = total >= sides ? next[total - sides] : 0;
      for (let face = 1; face < sides && face <= total; face++) chance += totals[total - face];
      next[total] = chance / sides;
    }
    for (let base = 0; base <= cap; base++) next[cap] += totals[base] * aceAtLeast(sides, cap - base);
    totals = next;
  }
  return totals;
}

// Bins are miss/no damage, Shaken only, then one or more Wounds.
export function damageOutcomes({dice, flat}, toughness, maxWounds) {
  const cap = bounded(Math.ceil(toughness + 4 * maxWounds - flat), 0, diceTail(dice));
  const result = new Float64Array(maxWounds + 2);
  const totals = sumDistribution(dice, cap);
  for (let total = 0; total <= cap; total++) {
    const over = total + flat - toughness;
    const bin = over < 0 ? 0 : 1 + Math.min(maxWounds, Math.floor(over / 4));
    result[bin] += totals[total];
  }
  return result;
}

export function attackTrait(attack, target, penalty) {
  // An area attack aims at a spot, not the individual under the template.
  if (attack.mode === "power") penalty -= target.ward ?? 0;
  if (attack.area) return {...attack.trait, modifier: (attack.trait.modifier ?? 0) + penalty};
  const defense = target.attackModifiers?.[attack.rangedPower ? "ranged" : attack.mode] ?? 0;
  return {...attack.trait, modifier: (attack.trait.modifier ?? 0) + penalty + target.scale - attack.scale + defense};
}

export const attackTargetNumber = (attack, target) => attack.mode === "melee" ? target.parry : 4;

export function hitDamage(attack, target, woundCap, soak) {
  const defense = target.damageDefenses?.length ? damageDefense(attack, target) : null;
  if (defense?.immune || attack.undeadOnly && !target.undead || (target.heavyArmor && !attack.heavyWeapon) || (attack.tinyMelee && (target.scale >= -2 || target.toughness > 1))) {
    const miss = Float64Array.of(1, 0);
    return {normal: miss, raised: miss};
  }
  const toughness = target.toughness - bounded(attack.ap ?? 0, 0, Math.max(0, target.armor));
  const incoming = base => ({dice: [...base.dice, ...(target.damageModifier?.dice ?? [])],
    flat: base.flat + (target.damageModifier?.flat ?? 0) + (defense?.adjustment ?? 0) - (attack.mode === "power" ? target.ward ?? 0 : 0)});
  const damage = incoming(attack.damage);
  const raisedDamage = attack.raisedDamage ? incoming(attack.raisedDamage) :
    {...damage, dice: [...damage.dice, ...(attack.tinyMelee ? [] : attack.raiseDice ?? [6])]};
  const threshold = target.wounds + 1;
  // Keep distinct overkill results until their chance of being Soaked falls below the tail tolerance.
  const vigorDice = soak && target.bennies > 0 ? [target.vigor.sides, target.vigor.wild].filter(sides => sides > 1) : [];
  const soakTail = vigorDice.length ? Math.max(0, Math.ceil((diceTail(vigorDice) + (target.vigor.modifier ?? 0)) / 4)) : 0;
  const highest = Math.max(1, ...[damage, raisedDamage].map(d => Math.floor((diceTail(d.dice) + d.flat - toughness) / 4)));
  const max = woundCap || Math.min(highest, threshold + soakTail);
  return {normal: damageOutcomes(damage, toughness, max), raised: damageOutcomes(raisedDamage, toughness, max)};
}

export function hitChances(attack, target, penalty) {
  if (attack.undeadOnly) return {activation: 1, hit: Number(!!target.undead), raise: 0};
  const trait = attackTrait(attack, target, penalty);
  const tn = attackTargetNumber(attack, target);
  // One arcane roll decides both activation and accuracy. A target-side bonus
  // can improve a hit, but cannot turn a failed activation into a cast.
  const activation = attack.mode === "power" ? traitAtLeast({...attack.trait,
    modifier: (attack.trait.modifier ?? 0) + penalty}, 4) : 1;
  const hit = Math.min(activation, traitAtLeast(trait, tn));
  const raise = Math.min(activation, traitAtLeast(trait, tn + 4));
  if (attack.rerollMiss) {
    const critical = trait.wild ? 1 / (trait.sides * trait.wild) : (trait.extraCritChance ?? 1) / trait.sides;
    const retry = Math.max(0, 1 - hit - critical);
    return {activation, hit: hit * (1 + retry), raise: raise * (1 + retry)};
  }
  return {activation, hit, raise};
}

export function strike(attack, target, penalty = 0, woundCap = 0, {soak = false} = {}) {
  if (!attack?.damage) return {hit: 0, raise: 0, outcomes: Float64Array.of(1, 0)};
  const {hit, raise, activation} = hitChances(attack, target, penalty);
  const {normal, raised} = hitDamage(attack, target, woundCap, soak);
  const outcomes = normal.map((chance, i) => chance * (hit - raise) + raised[i] * raise);
  outcomes[0] += 1 - hit;
  return {hit, raise, outcomes, activation};
}

export const STANDARD = {
  parry: 5, toughness: 6, armor: 1, scale: 0, wounds: 3, bennies: 2, hardy: false, ignored: 0,
  spirit: {sides: 6, wild: 6}, vigor: {sides: 6, wild: 6},
  attacks: ["melee", "ranged"].map(mode => ({mode, scale: 0, trait: {sides: 6, wild: 6}, damage: {dice: [6, 6], flat: 0}}))
};

export const woundPenalty = (profile, wounds, fatigue = 0) =>
  Math.max(0, bounded(wounds - (profile.ignored ?? 0), 0, 3) + fatigue - (profile.woundsOrFatigueIgnored ?? 0));

function soakOdds(profile, wounds, priorWounds) {
  const vigor = {...profile.vigor, modifier: (profile.vigor.modifier ?? 0) - woundPenalty(profile, priorWounds)};
  const chances = [1];
  for (let n = 1; n <= wounds; n++) chances.push(traitAtLeast(vigor, 4 * n));
  return chances.map((chance, n) => chance - (chances[n + 1] ?? 0));
}

export function recoveryOdds(profile, wounds = 0) {
  return traitAtLeast({...profile.spirit, modifier: (profile.spirit.modifier ?? 0) - woundPenalty(profile, wounds)}, 4);
}

export function regenerationOutcomes(profile, wounds, shaken, fatigue = 0) {
  const rule = regenerationRule(profile, wounds, shaken);
  if (!rule) return [[wounds, shaken, 1]];
  const down = wounds > profile.wounds;
  const vigor = profile.resistVigor ?? profile.vigor;
  const die = {...vigor, modifier: (vigor.modifier ?? 0) + rule.modifier - woundPenalty(profile, Math.min(wounds, profile.wounds), fatigue)};
  const success = traitAtLeast(die, 4), raise = traitAtLeast(die, 8);
  const critical = down ? 0 : 1 / (die.sides * (die.wild || 1));
  const current = Math.min(wounds, profile.wounds);
  const stillShaken = shaken && !rule.removeShaken;
  return [[wounds, shaken, Math.max(0, 1 - success - critical)],
    [current + 1, true, critical], [Math.max(0, current - 1), stillShaken, success - raise],
    [Math.max(0, current - 2), stillShaken, raise]].filter(([, , probability]) => probability > 0);
}

export const woundsFromHit = (bin, shaken, hardy) => bin === 1 && shaken && !hardy ? 1 : Math.max(0, bin - 1);
const mergeProbability = (map, key, probability) => map.set(key, (map.get(key) ?? 0) + probability);

function applyHit(states, outcomes, target) {
  const capacity = target.wounds + 1;
  const incapacitated = capacity * 2;
  const next = new Map();
  for (const [state, probability] of states) {
    if (state === incapacitated) { mergeProbability(next, state, probability); continue; }
    const shaken = state % 2 === 1, wounds = Math.floor(state / 2);
    for (let bin = 0; bin < outcomes.length; bin++) {
      if (!outcomes[bin]) continue;
      const total = wounds + woundsFromHit(bin, shaken, target.hardy);
      const key = total >= capacity ? incapacitated : total * 2 + Number(shaken || bin > 0);
      mergeProbability(next, key, probability * outcomes[bin]);
    }
  }
  return next;
}

function impact(states, target) {
  let pressure = 0;
  let wound = 0;
  for (const [state, chance] of states) {
    const wounds = Math.floor(state / 2);
    if (wounds) wound += chance;
    const delay = state % 2 ? .5 * (1 - recoveryOdds(target, wounds)) : 0;
    pressure += chance * (wounds + delay);
  }
  return {pressure, wound};
}

export function attackPressure(outcomes, target, attacks = 1) {
  let states = new Map([[0, 1]]);
  for (let action = 0; action < attacks; action++) states = applyHit(states, outcomes, target);
  return impact(states, target).pressure;
}

function dieKinds(sides, modifier, tn) {
  const one = modifier + 1 >= tn + 4 ? 2 : modifier + 1 >= tn ? 1 : 0;
  const hit = aceAtLeast(sides, tn - modifier), raise = aceAtLeast(sides, tn + 4 - modifier);
  return [1 - hit, hit - raise, raise].map((chance, kind) => ({kind, one: 0, chance: Math.max(0, chance - (one === kind ? 1 / sides : 0))}))
    .concat({kind: one, one: 1, chance: 1 / sides}).filter(kind => kind.chance > 0);
}

export function volleyOdds({sides, modifier = 0, wild = 0, extraCritChance = 1}, tn, shots, rerollMiss = false) {
  if (sides === 1) return [{hits: 0, raises: 0, chance: 1}]; // Fixed Tiny Strength is not rolled.
  // Each digit holds a count from 0 through shots. Integer addition combines
  // counts without allocating or parsing strings inside the probability tree.
  const base = shots + 1, square = base * base;
  const outcomes = dieKinds(sides, modifier, tn).map(die => ({
    delta: (die.kind === 1 ? 1 : die.kind === 2 ? base : 0) + die.one * square, chance: die.chance
  }));
  let pool = new Map([[0, 1]]);
  for (let shot = 0; shot < shots; shot++) {
    const next = new Map();
    for (const [key, mass] of pool) {
      for (const die of outcomes) mergeProbability(next, key + die.delta, mass * die.chance);
    }
    pool = next;
  }
  const result = new Map();
  const wildOutcomes = wild ? dieKinds(wild, modifier, tn) : [{kind: 0, one: 0, chance: 1}];
  let criticalMass = 0;
  for (const [key, mass] of pool) {
    const ones = Math.floor(key / square);
    for (const die of wildOutcomes) {
      let hit = key % base, raise = Math.floor(key / base) % base;
      const critical = wild ? Number(die.one && (ones + 1) * 2 > shots + 1) : ones * 2 > shots ? extraCritChance : 0;
      const chance = mass * die.chance;
      criticalMass += chance * critical;
      if (critical) mergeProbability(result, 0, chance * critical);
      if (critical === 1) continue;
      // The Wild Die replaces the lowest Shooting result only if it improves it.
      if (hit + raise < shots) { hit += Number(die.kind === 1); raise += Number(die.kind === 2); }
      else if (hit && die.kind === 2) { hit--; raise++; }
      mergeProbability(result, hit + base * raise, chance * (1 - critical));
    }
  }
  // The reroll replaces the whole pool. Keep partial hits and critical failures.
  const retry = rerollMiss ? Math.max(0, (result.get(0) ?? 0) - criticalMass) : 0;
  return [...result].map(([key, chance]) => ({hits: key % base, raises: Math.floor(key / base),
    chance: chance * (1 + retry) - (key === 0 ? retry : 0)}));
}

// For a multi-bolt cast the best casting die must activate the power before
// any hits count. A miss due to cover still spends the full cost.
export function attackVolley(attack, target, penalty) {
  const trait = attackTrait(attack, target, penalty - (attack.recoil ? 2 : 0));
  const tn = attackTargetNumber(attack, target);
  if (attack.mode !== "power") return volleyOdds(trait, tn, attack.shots, attack.rerollMiss);
  const casting = {...attack.trait, modifier: (attack.trait.modifier ?? 0) + penalty};
  const failure = volleyOdds(casting, 4, attack.shots).find(v => !v.hits && !v.raises)?.chance ?? 0;
  const results = volleyOdds({...trait, modifier: Math.min(casting.modifier, trait.modifier)}, tn, attack.shots);
  const miss = results.find(v => !v.hits && !v.raises);
  if (miss) miss.chance = Math.max(0, miss.chance - failure);
  if (failure) results.push({hits: 0, raises: 0, chance: failure, failed: true});
  return results;
}

export function attackRating(attack, target, penalty = 0, woundCap = 0) {
  if (!(attack.shots > 1)) {
    const {hit, raise, outcomes, activation} = strike(attack, target, penalty, woundCap);
    const states = applyHit(new Map([[0, 1]]), outcomes, target);
    const {pressure, wound} = impact(states, target);
    return {hit, raise, wound, pressure, activation};
  }
  const volleys = attackVolley(attack, target, penalty);
  const {normal, raised} = hitDamage(attack, target, woundCap, false);
  const states = new Map();
  // Volleys with the same prefix share their distribution of Wounds and Shaken.
  const branches = [[new Map([[0, 1]])]];
  function branchFor(hits, raises) {
    const row = branches[hits] ??= [];
    return row[raises] ??= raises
      ? applyHit(branchFor(hits, raises - 1), raised, target)
      : applyHit(branchFor(hits - 1, 0), normal, target);
  }
  for (const volley of volleys) {
    const branch = branchFor(volley.hits, volley.raises);
    for (const [state, chance] of branch) mergeProbability(states, state, chance * volley.chance);
  }
  return {...impact(states, target), activation: 1 - (volleys.find(v => v.failed)?.chance ?? 0), hit: volleys.reduce((p, row) => p + (row.hits || row.raises ? row.chance : 0), 0),
    raise: volleys.reduce((p, row) => p + (row.raises ? row.chance : 0), 0)};
}

// AP past the target's armor and Heavy Weapon against ordinary armor do
// nothing. Keep the cheapest equivalent cast before evaluating dice trees.
export function relevantAttacks(attacks, target) {
  const options = new Map();
  for (const a of attacks) {
    if (!a.powerName) { options.set(a, a); continue; }
    const key = JSON.stringify([a.powerName, a.resource?.key, a.trait, a.damage, a.raiseDice, a.raisedDamage,
      a.shots, Math.min(a.ap, target.armor), target.heavyArmor && a.heavyWeapon, a.area, a.rangedPower, a.undeadOnly,
      target.damageDefenses?.length || target.regeneration?.length ? a.flags : undefined]);
    if (!options.has(key) || options.get(key).cost > a.cost) options.set(key, a);
  }
  return [...options.values()];
}

// The benchmark opponent keeps attacking throughout the four exchanges. Its damage
// transitions are independent of which power the NPC buys on its own turn.
function benchmarkOutput(profile, opponent, woundCap, {start, turnOptions, woundsOf, nextRound}, turnsAtWounds) {
  const pools = [...new Map(profile.attacks.filter(a => a.resource).map(a => [a.resource.key, a.resource.capacity])).entries()];
  const poolIndex = new Map(pools.map(([key], i) => [key, i]));
  const maxCosts = pools.map(() => 0);
  const moves = relevantAttacks(profile.attacks, opponent).map(attack => {
    const pool = poolIndex.get(attack.resource?.key);
    const cost = attack.resource?.cost ?? 0;
    if (pool !== undefined) maxCosts[pool] = Math.max(maxCosts[pool], cost);
    return {attack, pool, cost};
  });
  const byWounds = new Map();
  function options(wounds) {
    if (!byWounds.has(wounds)) {
      const penalty = -woundPenalty(profile, wounds);
      const ratings = moves.map(({attack, pool, cost}) => {
        let rating = attackRating(attack, opponent, penalty, woundCap);
        if (attack.shots > 1 && attack.mode !== "power") {
          const single = attackRating({...attack, shots: 1}, opponent, penalty, woundCap);
          if (single.pressure > rating.pressure) rating = single;
        }
        return {pressure: rating.pressure, activation: rating.activation ?? rating.hit, pool, cost};
      });
      byWounds.set(wounds, ratings.sort((a, b) => b.pressure - a.pressure || a.cost - b.cost));
    }
    return byWounds.get(wounds);
  }

  if (pools.every(([, capacity], i) => capacity >= ROUNDS * maxCosts[i])) {
    let output = 0;
    for (const [wounds, turns] of turnsAtWounds) output += turns * (options(wounds)[0]?.pressure ?? 0);
    return output;
  }

  const futureValues = new Map(), actionValues = new Map();
  function future(rounds, state, budget) {
    if (!rounds) return 0;
    // Extra points beyond the largest possible spend cannot affect any decision.
    const available = budget.map((n, i) => Math.min(n, rounds * maxCosts[i]));
    const key = `${rounds}/${state}/${available}`;
    if (futureValues.has(key)) return futureValues.get(key);
    let value = 0;
    for (const turn of turnOptions(state)) {
      const result = turn.state % 2 ? continuation(rounds, turn.ends, available) : bestAction(rounds, turn, available);
      value += turn.probability * result;
    }
    futureValues.set(key, value);
    return value;
  }
  // Choose a cast before observing any incoming attack still due this round.
  function continuation(rounds, ends, budget) {
    if (rounds === 1) return 0;
    let value = 0;
    for (const [end, chance] of ends) for (const [state, mass] of nextRound(end)) value += chance * mass * future(rounds - 1, state, budget);
    return value;
  }
  function bestAction(rounds, {state, first, ends}, budget) {
    const key = `${rounds}/${state}/${first}/${budget}`;
    if (actionValues.has(key)) return actionValues.get(key);
    const unspent = continuation(rounds, ends, budget);
    let best = unspent;
    for (const {pressure, activation, pool, cost} of options(woundsOf(state))) {
      // Even with this cast for free, later, weaker options cannot improve the best plan.
      if (pressure + unspent <= best) break;
      if (cost && budget[pool] < cost) continue;
      if (rounds === 1 || !cost || budget[pool] >= rounds * maxCosts[pool]) {
        best = pressure + unspent;
        break;
      }
      const next = budget.slice();
      next[pool] -= cost;
      let value = pressure;
      if (activation) value += activation * continuation(rounds, ends, next);
      if (activation < 1) {
        next[pool] = budget[pool] - Math.min(1, cost);
        value += (1 - activation) * continuation(rounds, ends, next);
      }
      best = Math.max(best, value);
    }
    actionValues.set(key, best);
    return best;
  }
  return future(ROUNDS, start, pools.map(([, capacity]) => capacity));
}

function exchangeModel(profile, opponent, woundCap, firstChance, maxBennies) {
  const regeneration = profile.regeneration?.length;
  const canRevive = profile.regeneration?.some(rule => rule.whileIncapacitated);
  const woundStates = profile.wounds + 1 + Number(!!canRevive);
  const baseStride = woundStates * (maxBennies + 1) * 2;
  const stride = baseStride * (regeneration ? ROUNDS + 2 : 1);
  const key = (wounds, bennies, shaken, suppression = 0) => (wounds * (maxBennies + 1) + bennies) * 2 + Number(shaken) + suppression * baseStride;
  const woundsOf = state => Math.floor((state % baseStride) / (2 * (maxBennies + 1)));
  const benniesOf = state => Math.floor(state / 2) % (maxBennies + 1);
  const suppressionOf = state => Math.floor(state / baseStride);
  const isDown = state => woundsOf(state) > profile.wounds;
  const totalWeight = opponent.attacks.reduce((sum, attack) => sum + (attack.benchmarkWeight ?? 1), 0);
  const incoming = opponent.attacks.flatMap(attack => {
    const weight = (attack.benchmarkWeight ?? 1) / totalWeight;
    const suppression = regenerationSuppression(profile, attack, ROUNDS + 1);
    if (!(attack.shots > 1)) return [{weight, suppression, hits: [strike(attack, profile, 0, woundCap, {soak: true}).outcomes]}];
    const {normal, raised} = hitDamage(attack, profile, woundCap, true);
    return attackVolley(attack, profile, 0).map(({hits, raises, chance}) => ({
      weight: weight * chance, suppression, hits: [...Array(hits).fill(normal), ...Array(raises).fill(raised)]
    }));
  });
  const soaks = new Map(), incomingStates = new Map();
  function receive(state, outcomes, mass, next, suppression) {
    if (isDown(state)) { mergeProbability(next, state, mass); return; }
    const shaken = Boolean(state % 2), wounds = woundsOf(state), bennies = benniesOf(state);
    const pending = suppressionOf(state);
    const store = (total, remaining, isShaken, chance) => {
      if (!chance) return;
      const block = Math.max(pending, isShaken ? suppression : 0);
      if (total <= profile.wounds) mergeProbability(next, key(total, remaining, isShaken, block), chance);
      else if (canRevive && !block) mergeProbability(next, key(profile.wounds + 1, remaining, true), chance);
    };
    for (let bin = 0; bin < outcomes.length; bin++) {
      const chance = mass * outcomes[bin];
      if (!chance) continue;
      if (!bin) { mergeProbability(next, state, chance); continue; }
      const suffered = woundsFromHit(bin, shaken, profile.hardy);
      if (!suffered || !bennies) {
        store(wounds + suffered, bennies, shaken || bin > 0, chance);
        continue;
      }
      const soakKey = suffered * (profile.wounds + 1) + wounds;
      if (!soaks.has(soakKey)) soaks.set(soakKey, soakOdds(profile, suffered, wounds));
      const odds = soaks.get(soakKey);
      for (let soaked = canRevive ? 0 : Math.max(0, suffered + wounds - profile.wounds); soaked <= suffered; soaked++) {
        store(wounds + suffered - soaked, bennies - 1, soaked < suffered, chance * odds[soaked]);
      }
    }
  }
  function receiveAttack(state) {
    if (incomingStates.has(state)) return incomingStates.get(state);
    const hitStates = new Map();
    if (!incoming.length) hitStates.set(state, 1);
    for (const {weight, suppression, hits} of incoming) {
      let branch = new Map([[state, weight]]);
      for (const hit of hits) {
        const results = new Map();
        for (const [prior, mass] of branch) receive(prior, hit, mass, results, suppression);
        branch = results;
      }
      for (const [end, mass] of branch) mergeProbability(hitStates, end, mass);
    }
    incomingStates.set(state, hitStates);
    return hitStates;
  }
  // Re-deal initiative each round. Recover only at the start of this actor's
  // turn. A combatant acting first still contributes if taken out later.
  const turnsByState = new Map();
  function turnOptions(state) {
    if (turnsByState.has(state)) return turnsByState.get(state);
    const turns = [];
    function addTurn(atTurn, probability, first) {
      if (probability > 0) turns.push({state: atTurn, probability, first,
        ends: first ? receiveAttack(atTurn) : [[atTurn, 1]]});
    }
    function recover(atTurn, mass, first) {
      if (isDown(atTurn)) { addTurn(atTurn, mass, first); return; }
      const shaken = atTurn % 2;
      const recovered = shaken ? mass * recoveryOdds(profile, woundsOf(atTurn)) : mass;
      addTurn(atTurn - shaken, recovered, first);
      addTurn(atTurn, mass - recovered, first);
    }
    if (firstChance > 0) recover(state, firstChance, true);
    if (firstChance < 1) for (const [hit, chance] of receiveAttack(state)) recover(hit, chance * (1 - firstChance), false);
    turnsByState.set(state, turns);
    return turns;
  }
  const heal = (state, amount) => key(Math.max(0, woundsOf(state) - amount), benniesOf(state), !!(state % 2), suppressionOf(state));
  const betweenRounds = new Map();
  function nextRound(state) {
    if (!regeneration) return [[state, 1]];
    if (betweenRounds.has(state)) return betweenRounds.get(state);
    const suppression = Math.max(0, suppressionOf(state) - 1);
    const wounds = woundsOf(state), shaken = !!(state % 2), bennies = benniesOf(state);
    const outcomes = suppression ? [[wounds, shaken, 1]] : regenerationOutcomes(profile, wounds, shaken);
    const next = outcomes.flatMap(([after, shaken, mass]) => after <= profile.wounds || canRevive && !suppression
      ? [[key(after, bennies, after > profile.wounds || shaken, suppression), mass]] : []);
    betweenRounds.set(state, next);
    return next;
  }
  return {start: key(0, maxBennies, false), woundsOf, isDown, stride, turnOptions, receiveAttack, heal, nextRound};
}

export function combatEstimate(profile, {woundCap = 0, opponent = STANDARD, firstChance = .5} = {}) {
  const maxHitsPerRound = Math.max(1, ...opponent.attacks.map(attack => attack.shots ?? 1));
  const maxBennies = bounded(profile.bennies, 0, ROUNDS * maxHitsPerRound);
  const model = exchangeModel(profile, opponent, woundCap, firstChance, maxBennies);
  const {start, woundsOf, turnOptions} = model;
  if (profile.tactics?.length) return tacticalBenchmark(profile, opponent, woundCap, firstChance, maxBennies, model);
  const turnsAtWounds = new Map();
  let states = new Map([[start, 1]]), turns = 0;
  for (let round = 0; round < ROUNDS; round++) {
    const next = new Map();
    for (const [state, mass] of states) for (const turn of turnOptions(state)) {
      const weight = mass * turn.probability;
      if (!(turn.state % 2)) {
        turns += weight;
        mergeProbability(turnsAtWounds, woundsOf(turn.state), weight);
      }
      for (const [end, chance] of turn.ends) {
        if (round === ROUNDS - 1) mergeProbability(next, end, weight * chance);
        else for (const [state, mass] of model.nextRound(end)) mergeProbability(next, state, weight * chance * mass);
      }
    }
    states = next;
  }
  const survival = [...states].reduce((total, [state, probability]) => total + (model.isDown(state) ? 0 : probability), 0);
  const output = benchmarkOutput(profile, opponent, woundCap, model, turnsAtWounds);
  const score = output + (profile.attacks.length ? .1 * turns : 0);
  return {score, turns, output, survival};
}

// Each tactic is a possible action, never an always-on bonus for knowing a spell.
// Results are plain profiles so the deterministic benchmark and forecast agree.
export function tacticalOptions(profile) {
  return (profile.tactics ?? []).flatMap(power => {
    if (power.kind === "deflection") return ["melee", "ranged"].map(mode => ({...power, mode}));
    if (power.kind === "smite" || power.kind === "boost") return profile.attacks.flatMap((attack, index) =>
      attack.mode === "power" || attack.unarmed && power.kind === "smite" ? [] : [{...power, index}]);
    return [power];
  });
}

export function applyTactic(profile, power, raised) {
  const steps = raised ? 2 : 1;
  const value = 2 * (steps + Number(!!power.greater));
  const defense = {...profile.attackModifiers};
  switch (power.kind) {
    case "protection": return {...profile, toughness: profile.toughness + 2, armor: profile.armor + (raised ? 0 : 2)};
    case "ward": return {...profile, ward: value};
    case "deflection":
    case "invisibility":
      for (const mode of ["melee", "ranged", "power"]) {
        if (power.kind === "invisibility") defense[mode] = (defense[mode] ?? 0) - value - 2;
        else if (mode === power.mode || raised && mode !== "power") defense[mode] = (defense[mode] ?? 0) - 2;
      }
      return {...profile, attackModifiers: defense};
    case "smite":
    case "boost": return {...profile, attacks: profile.attacks.map((a, i) => {
      if (i !== power.index) return a;
      if (power.kind === "smite") return {...a, heavyWeapon: a.heavyWeapon || !!power.greater && (!power.heavyOnRaise || raised),
        damage: {...a.damage, flat: a.damage.flat + value}};
      const next = a.trait.sides + 2 * steps;
      return {...a, rerollMiss: !!(a.rerollMiss || power.greater), trait: {...a.trait, sides: Math.min(next, 12),
        modifier: (a.trait.modifier ?? 0) + Math.max(0, (next - 12) / 2)}};
    })};
    default: return profile;
  }
}

export function spellChances(power, penalty = 0, ward = 0) {
  const die = {...power.trait, modifier: (power.trait.modifier ?? 0) - penalty};
  const activation = traitAtLeast(die, 4);
  return {activation, hit: ward ? traitAtLeast(die, 4 + ward) : activation, raise: traitAtLeast(die, 8 + ward)};
}

export function resistance(profile, penalty = 0) {
  const vigor = profile.resistVigor ?? profile.vigor;
  return traitAtLeast({...vigor, modifier: (vigor.modifier ?? 0) - penalty}, 4);
}

// One optional setup attempt in four exchanges. Each branch pays for the cast
// before choosing later attacks. Wounds, Shaken, remaining Bennies and PP carry
// forward. A spell may change the incoming hit distribution mid-round.
function tacticalBenchmark(profile, opponent, cap, firstChance, maxBennies, model) {
  const tactics = tacticalOptions(profile);
  const pools = new Map();
  for (const {resource} of [...profile.attacks, ...tactics]) if (resource) pools.set(resource.key, resource.capacity);
  const poolIndex = new Map([...pools.keys()].map((key, i) => [key, i]));
  const single = pools.size <= 1;
  const payable = (budget, r) => !r || (single ? budget : budget[poolIndex.get(r.key)]) >= r.cost;
  function spend(budget, r, success) {
    if (!r) return budget;
    const cost = success ? r.cost : Math.min(1, r.cost);
    if (single) return budget - cost;
    const next = budget.slice();
    next[poolIndex.get(r.key)] -= cost;
    return next;
  }
  const choices = new Map();
  function attacksAt(actor, penalty) {
    if (!choices.has(actor)) choices.set(actor, new Map());
    const cache = choices.get(actor);
    if (!cache.has(penalty)) {
      const options = relevantAttacks(actor.attacks, opponent).map(attack => {
        let rating = attackRating(attack, opponent, -penalty, cap);
        if (attack.shots > 1 && attack.mode !== "power") {
          const single = attackRating({...attack, shots: 1}, opponent, -penalty, cap);
          if (single.pressure > rating.pressure) rating = single;
        }
        return {pressure: rating.pressure, activation: rating.activation ?? 1, resource: attack.resource};
      });
      // Drop choices dominated even after accounting for a cheaper failed cast.
      options.sort((a,b) => b.pressure - a.pressure || (a.resource?.cost ?? 0) - (b.resource?.cost ?? 0));
      cache.set(penalty, options.filter((a, i) => a.pressure > 0 && !options.slice(0, i).some(b =>
        !b.resource || a.resource?.key === b.resource.key && b.resource.cost <= a.resource.cost &&
          (b.resource.cost <= 1 || b.activation <= a.activation))));
    }
    return cache.get(penalty);
  }
  const plain = {id: 0, actor: profile, model};
  const variants = new Map();
  function outcome(index, raised) {
    if (["field", "confusion", "stun"].includes(tactics[index].kind)) raised = false;
    const id = 2 * index + 1 + Number(raised);
    if (variants.has(id)) return variants.get(id);
    const power = tactics[index];
    const actor = applyTactic(profile, power, raised);
    const effect = {id, actor, model, power, raised};
    variants.set(id, effect);
    if (power.kind === "field") {
      const melee = opponent.attacks.filter(a => a.mode === "melee").length / (opponent.attacks.length || 1);
      effect.tick = melee * attackPressure(hitDamage(power.attack, opponent, cap, false).normal, opponent);
    } else if (power.kind === "blind" || power.kind === "confusion") {
      const penalty = power.kind === "blind" && raised ? 4 : 2;
      const enemy = {...opponent, attacks: opponent.attacks.map(a => ({...a,
        trait: {...a.trait, modifier: (a.trait.modifier ?? 0) - penalty}}))};
      effect.model = exchangeModel(profile, enemy, cap, firstChance, maxBennies);
      if (power.kind === "blind") {
        const malus = power.strong ? 2 : 0;
        const success = resistance(opponent, malus), clear = raised ? resistance(opponent, malus + 4) : success;
        effect.recovery = [[effect, 1 - success], [outcome(index, false), success - clear], [plain, clear]];
      } else {
        effect.recovery = [[plain, 1]];
        // Distracted ends after the first turn. A failed Spirit roll leaves
        // Shaken in place, without granting a wound or renewing Distracted.
        if (power.greater) {
          effect.recover = traitAtLeast(opponent.spirit, 6);
          effect.failedRecovery = {actor: profile, model, recover: traitAtLeast(opponent.spirit, 4), recovery: [[plain, 1]]};
        }
      }
    } else if (actor !== profile && power.kind !== "smite" && power.kind !== "boost") {
      effect.model = exchangeModel(actor, opponent, cap, firstChance, maxBennies);
    }
    return effect;
  }

  const zero = () => ({output: 0, turns: 0, survival: 0});
  function add(result, weight, branch) {
    result.output += weight * branch.output;
    result.turns += weight * branch.turns;
    result.survival += weight * branch.survival;
  }
  const credit = profile.attacks.length ? .1 : 0;
  const score = result => result.output + credit * result.turns;
  const phases = {start: 0, before: 1, act: 2, after: 3, last: 4};
  const endOfFight = {output: 0, turns: 0, survival: 1};
  const stride = model.stride;
  function solve(n, state, budget, effect, left, spent, phase) {
    if (!n) return endOfFight;
    left = effect === plain ? 0 : Math.min(n, left);
    const slot = (((n * (ROUNDS + 1) + left) * 2 + Number(spent)) * 5 + phases[phase]) * stride + state;
    const row = (effect.memo ??= new Map());
    const key = single && Number.isSafeInteger(budget) && budget < 65536
      ? slot * 65536 + budget : slot + "/" + budget;
    const cached = row.get(key);
    if (cached) return cached;
    let best = zero();
    const next = (nextState, funds, active, time, used, stage) => {
      const end = stage === "end";
      const remaining = time - Number(end);
      const nextEffect = remaining > 0 ? active : plain;
      if (!end) return solve(n, nextState, funds, nextEffect, Math.max(0, remaining), used, stage);
      if (n === 1) return model.isDown(nextState) ? zero() : endOfFight;
      const branches = zero();
      for (const [state, probability] of model.nextRound(nextState)) {
        add(branches, probability, solve(n - 1, state, funds, nextEffect, Math.max(0, remaining), used, "start"));
      }
      return branches;
    };
    if (phase === "start") {
      if (firstChance) add(best, firstChance, solve(n, state, budget, effect, left, spent, "act"));
      if (firstChance < 1) add(best, 1 - firstChance, solve(n, state, budget, effect, left, spent, "before"));
    } else if (phase === "before" || phase === "after") {
      const stage = phase === "before" ? "last" : "end";
      const stun = effect.power?.kind === "stun";
      const recover = stun ? resistance(opponent) : effect.recover ?? 1;
      if (recover < 1) add(best, 1 - recover, next(state, budget, effect.failedRecovery ?? effect, left, spent, stage));
      for (const [end, chance] of effect.model.receiveAttack(state)) {
        for (const [active, probability] of effect.recovery ?? [[stun ? plain : effect, 1]]) {
          if (probability) add(best, recover * chance * probability, next(end, budget, active, left, spent, stage));
        }
      }
    } else {
      const wounds = model.woundsOf(state);
      const penalty = woundPenalty(profile, wounds);
      const stage = phase === "act" ? "after" : "end";
      if (model.isDown(state)) return next(state, budget, effect, left, spent, stage);
      const finish = (end, funds, active = effect, time = left, used = spent) => next(end, funds, active, time, used, stage);
      const recover = state % 2 ? recoveryOdds(profile, wounds) : 1;
      const ready = state - state % 2;
      const unspent = finish(ready, budget);
      best = {...unspent};
      for (const {pressure, activation, resource} of attacksAt(effect.actor, penalty)) {
        if (pressure + score(unspent) <= score(best)) break;
        if (!payable(budget, resource)) continue;
        if (n === 1 || !resource) {
          best = {...unspent, output: unspent.output + pressure};
          break;
        }
        const action = {...zero(), output: pressure};
        add(action, activation, finish(ready, spend(budget, resource, true)));
        if (activation < 1) add(action, 1 - activation, finish(ready, spend(budget, resource, false)));
        if (score(action) > score(best)) best = action;
      }
      if (!spent) for (const [index, power] of tactics.entries()) {
        const {resource, kind} = power;
        if (!payable(budget, resource) || kind === "healing" && !wounds || n === 1 && kind !== "field") continue;
        const control = kind === "stun" || kind === "blind" || kind === "confusion";
        const {activation, hit, raise} = spellChances(power, penalty, control ? opponent.ward : 0);
        const action = zero();
        const paid = spend(budget, resource, true);
        add(action, 1 - activation, finish(ready, spend(budget, resource, false), plain, 0, true));
        if (hit < activation) add(action, activation - hit, finish(ready, paid, plain, 0, true));
        for (const raised of [false, true]) {
          const chance = raised ? raise : hit - raise;
          if (!chance) continue;
          if (kind === "healing") {
            add(action, chance, finish(model.heal(ready, raised ? 2 : 1), paid, plain, 0, true));
            continue;
          }
          const active = outcome(index, raised);
          const resisted = kind === "stun" ? resistance(opponent, raised ? 2 : 0) : 0;
          if (resisted) add(action, chance * resisted, finish(ready, paid, plain, 0, true));
          const time = control ? ROUNDS + 1 : power.duration;
          add(action, chance * (1 - resisted), finish(ready, paid, active, time, true));
          action.output += chance * (active.tick ?? 0);
        }
        if (score(action) > score(best)) best = action;
      }
      best.turns++;
      if (recover < 1) {
        const mixed = zero();
        add(mixed, recover, best);
        add(mixed, 1 - recover, finish(state, budget));
        best = mixed;
      }
      best.output += effect.tick ?? 0;
    }
    row.set(key, best);
    return best;
  }
  const result = solve(ROUNDS, model.start, single ? pools.values().next().value ?? 0 : [...pools.values()], plain, 0, false, "start");
  return {...result, score: score(result)};
}

export function referencePC(rank) {
  const skill = {sides: [6, 8, 10, 12, 12][rank], modifier: Number(rank === 4), wild: 6};
  const vigor = {sides: [6, 8, 8, 10, 10][rank], wild: 6};
  const spirit = {sides: [6, 6, 8, 8, 10][rank], wild: 6};
  const armor = [1, 1, 2, 2, 3][rank];
  const damage = [[6, 6], [6, 8], [8, 8], [8, 10], [10, 10]][rank];
  return {...STANDARD, bennies: 3, parry: 2 + skill.sides / 2, toughness: 2 + vigor.sides / 2 + armor,
    armor, vigor, spirit, attacks: STANDARD.attacks.map(attack => ({...attack, trait: skill,
      damage: {dice: damage, flat: 0}, ap: rank === 4 ? 1 : 0}))};
}

const referenceOpponents = [0, 2, 4].map(referencePC);
// A fixed comparison mix exposes typed defenses to common damage without
// claiming that every opponent has the specific tool to counter them.
const elementalTypes = ["fire", "cold", "lightning", "acid", "poison"];
const defenseOpponents = referenceOpponents.map(opponent => ({...opponent, attacks: [
  ...opponent.attacks.map((attack, i) => ({...attack, flags: [i === 0 ? "damage-slashing" : "damage-piercing"], benchmarkWeight: i === 0 ? .5 : .25})),
  ...elementalTypes.map(type => ({...opponent.attacks[1], flags: [`damage-${type}`], benchmarkWeight: .25 / elementalTypes.length}))
]}));
function combatBenchmark(profile, woundCap) {
  const opponents = profile.damageDefenses?.length || profile.regeneration?.some(rule => rule.flags.length) ? defenseOpponents : referenceOpponents;
  const results = opponents.map(opponent => combatEstimate(profile, {woundCap, opponent}));
  const mean = key => results.reduce((sum, result) => sum + result[key], 0) / results.length;
  return {score: mean("score"), turns: mean("turns"), output: mean("output"), survival: mean("survival")};
}

const baselines = new Map();
function advancementCurve(woundCap) {
  if (!baselines.has(woundCap)) {
    const scores = RANKS.map((_, rank) => combatBenchmark(referencePC(rank), woundCap).score);
    const novice = scores[0];
    baselines.set(woundCap, {novice, strengths: scores.map(score => score / novice)});
  }
  return baselines.get(woundCap);
}

// Interpolate between measured combat strengths. Continue the last
// interval beyond Legendary so manual CR and high-advance PCs stay comparable.
export function advancementStrength(advances, woundCap = 0) {
  // Below Novice, each CR step halves the strength of the reference combatant.
  if (advances < 0) return 2 ** Math.max(MIN_CR, advances);
  const {strengths} = advancementCurve(woundCap);
  const step = advances / 4;
  const i = Math.min(Math.floor(step), strengths.length - 2);
  return strengths[i] + (strengths[i + 1] - strengths[i]) * (step - i);
}

export function ratingAtStrength(strength, woundCap = 0) {
  const {strengths} = advancementCurve(woundCap);
  const upper = strengths.findIndex(anchor => anchor > strength);
  const i = upper === -1 ? strengths.length - 2 : Math.max(0, upper - 1);
  const rawCR = strength <= 1 ? Math.log2(Math.max(2 ** MIN_CR, strength)) : 4 * (i + (strength - strengths[i]) / (strengths[i + 1] - strengths[i]));
  return {cr: roundCR(rawCR), rawCR, strength};
}

export function creatureRating(profile, woundCap = 0) {
  const estimate = combatBenchmark(profile, woundCap);
  return {...estimate, ...ratingAtStrength(estimate.score / advancementCurve(woundCap).novice, woundCap)};
}

export function encounterThreat(enemies, party, {partyPresent = false} = {}) {
  if (!(enemies > 0)) return {label: sbsI18n("swade-better-setting.UI.None_dc937b5989"), threat: 0, partyWin: party > 0 ? 1 : null};
  if (!(party > 0)) return partyPresent
    ? {label: sbsI18n("swade-better-setting.UI.Extreme_8fca425ffb"), threat: 1, partyWin: 0}
    : {label: sbsI18n("swade-better-setting.UI.Addthepartytoinitiative_4097bf09e0"), threat: null, partyWin: null};
  const ratio = enemies / party;
  const threat = 1 / (1 + (1 / ratio) ** 2);
  return {label: threatLabel(threat), threat, partyWin: 1 - threat};
}

export function threatLabel(threat) {
  return threat < .2 ? sbsI18n("swade-better-setting.UI.Low_f793de205e") : threat < .4 ? sbsI18n("swade-better-setting.UI.Moderate_5c42afc7a2") : threat < .6 ? sbsI18n("swade-better-setting.UI.High_c4ebc6d4a5") : threat < .8 ? sbsI18n("swade-better-setting.UI.Severe_aa93f64a30") : sbsI18n("swade-better-setting.UI.Extreme_8fca425ffb");
}
