import assert from "node:assert/strict";
import {test} from "node:test";
import {STANDARD, aceAtLeast, advancementStrength, attackPressure, attackRating, combatEstimate, creatureRating, damageOutcomes, encounterThreat, formatCR, hitDamage, parseCR, parseDamage, recoveryOdds, referencePC, regenerationOutcomes, strike, traitAtLeast, volleyOdds, woundPenalty} from "../scripts/npc-math.mjs";
import {BETTER_POWERS, addCastingEntry, compileCasting, syncSignatureCasting} from "../scripts/npc-casting.mjs";
import {actorCombatProfile, actorTrait, damageBenchmarks, makePreset, managedTags, npcRank, npcSource, sizeStrength, withCombatContribution} from "../scripts/npc-data.mjs";
import {setMagazineField} from "../scripts/npc-attack.mjs";
import {powerCandidates} from "../scripts/npc-powers.mjs";
import {npcStartingGrants, startingDie} from "../scripts/npc-grants.mjs";

const close = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-9, `${value} != ${expected}`);

test("typed defenses affect matching damage and immunity takes precedence", () => {
  const attack = {...STANDARD.attacks[0], damage: {dice: [], flat: 6}, flags: ["damage-fire"]};
  const fire = {op: "flag", source: "roll", flag: "damage-fi*"};
  const rules = [{selector: "weakness", value: 6, predicate: fire}, {selector: "resistance", value: 2, predicate: fire}];
  const result = (rules, flags) => hitDamage({...attack, flags}, {...STANDARD, damageDefenses: rules}, 0, false).normal;
  assert.equal(result(rules, ["damage-fire"])[2], 1);
  assert.equal(result(rules, ["damage-cold"])[1], 1);
  assert.equal(result([...rules, {selector: "immunity", value: 0, predicate: fire}], ["damage-fire"])[0], 1);
  const unlessSilver = {op: "not", child: {op: "flag", source: "item", flag: "silver"}};
  assert.equal(result([{selector: "resistance", value: 4, predicate: unlessSilver}], ["silver"])[1], 1);
  assert.equal(result([{selector: "resistance", value: 4, predicate: unlessSilver}], [])[0], 1);
});

test("the CR comparison exposes typed weaknesses and resistances to the same attack mix", () => {
  const profile = referencePC(1);
  const predicate = {op: "flag", source: "roll", flag: "damage-fire"};
  const ordinary = creatureRating(profile).strength;
  assert.ok(creatureRating({...profile, damageDefenses: [{selector: "weakness", value: 6, predicate}]}).strength < ordinary);
  assert.ok(creatureRating({...profile, damageDefenses: [{selector: "resistance", value: 6, predicate}]}).strength > ordinary);
  const unusual = {...predicate, flag: "silver"};
  close(creatureRating({...profile, damageDefenses: [{selector: "immunity", value: 0, predicate: unusual}]}).strength, ordinary);
});

test("regeneration uses injured Vigor, can recover an Extra, and is suppressed by matching damage", () => {
  const novice = referencePC(0);
  const rule = {modifier: 0, whileIncapacitated: true, removeShaken: true, flags: ["damage-fire"], duration: 5, unit: "rounds"};
  const extra = {...novice, wounds: 0, bennies: 0, vigor: {sides: 6}, regeneration: [rule]};
  const recovered = regenerationOutcomes(extra, 1, true).filter(([wounds]) => wounds === 0);
  close(recovered.reduce((sum, [, , mass]) => sum + mass, 0), .5);
  assert.ok(recovered.every(([, shaken]) => !shaken));
  assert.deepEqual(regenerationOutcomes({...extra, regeneration: [{...rule, whileIncapacitated: false}]}, 1, true), [[1, true, 1]]);
  const opponent = flags => ({...novice, attacks: [{...novice.attacks[0], flags}]});
  const plain = {...extra, regeneration: []};
  assert.ok(combatEstimate(extra, {opponent: opponent([])}).turns > combatEstimate(plain, {opponent: opponent([])}).turns);
  close(combatEstimate(extra, {opponent: opponent(["damage-fire"])}).turns, combatEstimate(plain, {opponent: opponent(["damage-fire"])}).turns);
});

test("combat profiles resolve referenced roll data once per modifier mode", t => {
  const {game, CONFIG, Roll} = globalThis;
  t.after(() => Object.assign(globalThis, {game, CONFIG, Roll}));
  globalThis.game = {i18n: {localize: key => key}, modules: new Map()};
  globalThis.CONFIG = {SWADE: {attributes: Object.fromEntries(
    ["agility", "smarts", "spirit", "strength", "vigor"].map(key => [key, {long: key}]))}};
  globalThis.Roll = {replaceFormulaData: (formula, data) => formula.replace(/@(\w+)/g, (_match, key) => data[key])};
  const calls = [];
  const stat = {die: {sides: 6}};
  const actor = {
    type: "npc", getFlag: () => false,
    getRollData(modified) { calls.push(modified); return {str: "1d6", bonus: modified ? 5 : 1}; },
    system: {attributes: {spirit: stat, vigor: stat}, wounds: {max: 0},
      stats: {parry: {value: 5}, toughness: {value: 5, armor: 0}}},
    itemTypes: {skill: [{name: "Fighting", system: {...stat, swid: "fighting"}}], power: [], weapon: []}
  };
  const weapon = damage => ({type: "weapon", isReadied: true, name: damage,
    system: {rangeType: 2, damage, actions: {trait: "Fighting", dmgMod: "@bonus"}}});
  actor.itemTypes.weapon = [weapon("@str+d6"), weapon("@str+d8"), weapon("2d4")];
  const {profile} = actorCombatProfile(actor);
  assert.deepEqual(calls, [true, false]);
  assert.deepEqual(profile.attacks.map(({mode, damage}) => ({mode, damage})), [
    {mode: "melee", damage: {dice: [6, 6], flat: 1}},
    {mode: "melee", damage: {dice: [6, 8], flat: 1}},
    {mode: "melee", damage: {dice: [4, 4], flat: 1}},
  ]);
});

test("Extra training gives the archetype's focus d6, d8 or d10 without setting its rank", () => {
  for (const [training, sides] of [["basic", 6], ["experienced", 8], ["elite", 10]]) {
    const extra = makePreset("brute", "Legendary", "", undefined, false, undefined, training);
    assert.equal(extra.skills.Fighting.sides, sides);
    assert.equal(extra.attributes.strength.sides, sides);
    assert.equal(extra.attributes.vigor.sides, sides);
    assert.equal(extra.attributes.smarts.sides, 4);
  }
  assert.deepEqual(makePreset("brute", "Legendary", "", undefined, true, undefined, "basic"),
    makePreset("brute", "Legendary", "", undefined, true));
});

test("the prepared loadout supplies weapon damage, handling, ranged defenses and the caster's fallback", t => {
  const {game, CONFIG, Roll} = globalThis;
  t.after(() => Object.assign(globalThis, {game, CONFIG, Roll}));
  globalThis.game = {i18n: {localize: key => key}, modules: new Map(), settings: {get: () => false}};
  globalThis.CONFIG = {SWADE: {attributes: Object.fromEntries(
    ["agility", "smarts", "spirit", "strength", "vigor"].map(key => [key, {long: key}]))}};
  globalThis.Roll = {replaceFormulaData: (formula, data) => formula.replace("@str", data.str)};
  const skill = (name, sides, swid = name.toLowerCase()) => ({name, system: {die: {sides}, swid}});
  const stat = {die: {sides: 6}};
  const source = {type: "npc", isWildcard: false, getFlag: () => false, getRollData: () => ({str: "1d4"}),
    system: {attributes: {strength: {die: {sides: 4}}, vigor: stat, spirit: stat}, wounds: {max: 0},
      powerPoints: {general: {max: 3}}, stats: {parry: {value: 5}, toughness: {value: 5, armor: 0}}},
    itemTypes: {skill: [skill("Nameless skill id", 12, ""), skill("Duplicate id", 4, "shooting"), skill("Shooting", 8), skill("Fighting", 6)],
      edge: ["dodge", "rock-and-roll"].map(swid => ({system: {swid}})),
      shield: [{isReadied: true, system: {cover: 4}}, {isReadied: false, system: {cover: 6}}], power: [], weapon: []}};
  const arm = (name, rangeType, trait, damage) => ({name, type: "weapon", isReadied: true,
    system: {rangeType, damage, minStr: "d8", actions: {trait}, rof: 3, ap: 2, bonusDamageDie: 8, isHeavyWeapon: true}});
  const weapons = source.itemTypes.weapon = [arm("Sword", 0, "Fighting", "@str+d8+1"), arm("Rifle", 1, "Shooting", "2d8"),
    {...arm("Spare", 1, "Shooting", "3d12"), isReadied: false}];
  const bolt = {name: "Bolt", type: "power", system: {swid: "bolt", damage: "2d6", pp: 3, actions: {trait: ""}}};
  source.itemTypes.power.push(bolt);
  const profile = () => actorCombatProfile(source).profile;
  const first = profile();
  assert.equal(first.attacks.length, 3);
  const [sword, rifle, spell] = first.attacks;
  assert.deepEqual(sword.damage, {dice: [4, 4], flat: 1});
  assert.deepEqual(rifle.damage, {dice: [8, 8], flat: 0});
  assert.deepEqual([rifle.trait.sides, rifle.trait.modifier, rifle.ap, rifle.shots, rifle.recoil, rifle.heavyWeapon], [8, -2, 2, 3, false, true]);
  assert.deepEqual(rifle.raiseDice, [8]);
  assert.deepEqual([spell.trait.sides, spell.trait.modifier], [4, -2]);
  assert.deepEqual(first.attackModifiers, {melee: 0, ranged: -4, power: 0});
  assert.ok(strike(spell, first).hit < strike(spell, {...first, attackModifiers: {}}).hit);
  source.itemTypes.shield[0].isReadied = false;
  source.system.attributes.strength.encumbranceSteps = 2;
  assert.equal(profile().attackModifiers.ranged, -2);
  assert.equal(profile().attacks[1].trait.modifier, 0);
  assert.deepEqual(profile().attacks[0].damage, {dice: [4, 4], flat: 1});
  weapons[0].system.minStr = "";
  weapons[0].system.damage = "@str+d8x+1d6+2";
  assert.deepEqual(profile().attacks[0].damage, {dice: [4, 4, 6], flat: 2});
  weapons[0].flags = {"swade-grid-inventory": {naturalWeapon: true}};
  assert.deepEqual(profile().attacks[0].damage.dice, [4, 8, 6]);
  weapons[0].isReadied = false;
  assert.deepEqual(profile().attacks.map(a => a.mode), ["ranged", "power", "melee"]);
  weapons.length = 0;
  assert.deepEqual(profile().attacks.map(a => a.mode), ["power", "melee"]);
  bolt.system.swid = "burst";
  const area = profile().attacks[0];
  const small = {...first, scale: -4, attackModifiers: {power: -1}};
  close(strike(area, small).hit, strike(area, STANDARD).hit);
  close(strike(area, small).raise, strike(area, STANDARD).raise);
  assert.ok(strike(spell, small).hit < strike(area, small).hit);
});

test("manual contribution is additive strength and can rate an otherwise noncombatant", () => {
  const noncombat = {...creatureRating({...STANDARD, attacks: []}, 4), warnings: [], rated: false, woundCap: 4};
  assert.equal(withCombatContribution(noncombat, 0), noncombat);
  const support = withCombatContribution(noncombat, 50);
  close(support.strength, .5);
  assert.equal(support.cr, -1);
  assert.equal(support.rated, true);
  const novice = {...creatureRating(referencePC(0), 4), warnings: [], rated: true, woundCap: 4};
  close(withCombatContribution(novice, 25).strength, 1.25);
});

test("a Frenzy pool uses Parry for both Fighting dice and does not take recoil", () => {
  const attack = {...STANDARD.attacks[0], trait: {sides: 8}, shots: 2, recoil: false};
  const defender = {...STANDARD, parry: 7};
  close(attackRating(attack, defender).hit, 1 - .75 ** 2);
  close(attackRating({...attack, shots: 1}, defender).hit, .25);
  assert.ok(attackRating(attack, defender, -2).wound < attackRating(attack, defender).wound);
});

test("aces use the full tail and Wild Cards keep the higher die with critical failures", () => {
  close(aceAtLeast(6, 6), 1 / 6);
  close(aceAtLeast(6, 7), 1 / 6);
  close(aceAtLeast(6, 12), 1 / 36);
  close(aceAtLeast(6, 14), 5 / 216);
  close(traitAtLeast({sides: 6}, 4), .5);
  close(traitAtLeast({sides: 6, modifier: 9}, 4), 5 / 6);
  close(traitAtLeast({sides: 6, wild: 6}, 4), .75);
  close(traitAtLeast({sides: 6, wild: 6, modifier: 9}, 4), 35 / 36);
  close(traitAtLeast({sides: 4, wild: 6, modifier: -2}, 4), 31 / 96);
});

test("damage bins preserve probability, use AP only against Armor, and add the raise die once", () => {
  assert.deepEqual(parseDamage("1d8x[Strength] + d6 + 2 - 1"), {dice: [8, 6], flat: 1});
  assert.equal(parseDamage("1d8 * 2"), null);
  const bins = damageOutcomes({dice: [6], flat: 0}, 4, 2);
  [1 / 2, 13 / 36, 4 / 36, 1 / 36].forEach((p, i) => close(bins[i], p));
  const attack = {...STANDARD.attacks[0], ap: 8};
  const raised = strike(attack, STANDARD, 0, 4);
  const noRaiseDie = strike({...attack, raiseDice: []}, STANDARD, 0, 4);
  assert.ok(raised.outcomes[0] < noRaiseDie.outcomes[0]);
  assert.deepEqual(strike({...attack, ap: 1}, STANDARD, 0, 4).outcomes, raised.outcomes);
  close(raised.outcomes.reduce((sum, p) => sum + p), 1);
  assert.equal(raised.outcomes.length, 6);
});

test("combat estimates distinguish Extras, resilient creatures, Wild Cards, and noncombat specialists", () => {
  const extra = {...structuredClone(STANDARD), wounds: 0, bennies: 0, spirit: {sides: 6}, vigor: {sides: 6},
    attacks: STANDARD.attacks.map(attack => ({...attack, trait: {sides: 6}}))};
  const base = creatureRating(extra);
  assert.equal(base.cr, -2);
  assert.ok(base.strength > 0 && base.strength < 1);
  assert.ok(creatureRating({...extra, wounds: 1}).strength > base.strength);
  assert.ok(creatureRating({...extra, hardy: true}).survival > base.survival);
  assert.ok(combatEstimate({...STANDARD, bennies: 0}).survival < combatEstimate(STANDARD).survival);
  assert.equal(creatureRating({...STANDARD, attacks: []}).strength, 0);
});

test("the reference rank anchors and encounter budgets share the Advancement scale", () => {
  for (const cap of [0, 4]) {
    for (const rank of [0, 1, 2, 3, 4]) {
      const rating = creatureRating(referencePC(rank), cap);
      close(rating.rawCR, rank * 4);
      close(rating.strength, advancementStrength(rank * 4, cap));
    }
    for (let advances = 1; advances <= 24; advances++) {
      assert.ok(advancementStrength(advances, cap) > advancementStrength(advances - 1, cap));
    }
    assert.ok(Number.isFinite(advancementStrength(9999, cap)));
  }
  assert.deepEqual(encounterThreat(0, 0), {label: "None", threat: 0, partyWin: null});
  assert.deepEqual(encounterThreat(0, 1), {label: "None", threat: 0, partyWin: 1});
  assert.equal(encounterThreat(1, 0).threat, null);
  assert.deepEqual(encounterThreat(2, 2), {label: "High", threat: .5, partyWin: .5});
  close(encounterThreat(2, 1).partyWin, .2);
  close(encounterThreat(1, 2).partyWin, .8);
});

test("weak and near-Novice profiles can earn CR -2, -1 and 1/2", () => {
  const novice = referencePC(0);
  const extra = sides => ({...novice, wounds: 0, bennies: 0, spirit: {sides: 6}, vigor: {sides: 6},
    attacks: novice.attacks.map(attack => ({...attack, trait: {sides}}))});
  const tougherExtra = {...extra(8), parry: 6};
  const improvedNovice = {...novice, attacks: novice.attacks.map(attack => ({...attack, trait: {sides: 6, wild: 8}}))};
  assert.equal(creatureRating(extra(6)).cr, -2);
  assert.equal(creatureRating(tougherExtra).cr, -1);
  assert.equal(creatureRating(improvedNovice).cr, .5);
  close(advancementStrength(-2) * 4, advancementStrength(0));
  close(advancementStrength(-1) * 2, advancementStrength(0));
  close(advancementStrength(.5), (advancementStrength(0) + advancementStrength(1)) / 2);
  for (const cr of [-2, -1, 0, .5, 1, 4]) assert.equal(parseCR(formatCR(cr)), cr);
  assert.equal(parseCR(""), null);
  assert.equal(parseCR("-3"), undefined);
});

test("rank presets preserve specialization and source data retains native defenses and rank flags", () => {
  const novice = makePreset("caster", "Novice");
  const legendary = makePreset("caster", "Legendary", "Faith");
  assert.equal(novice.skills.Spellcasting.sides, 6);
  assert.deepEqual(legendary.skills.Faith, {sides: 12, modifier: 1});
  assert.equal(legendary.trait, "Faith");
  assert.ok(legendary.attributes.strength.sides < legendary.attributes.smarts.sides);
  const soldier = makePreset("soldier", "Novice");
  const wildSoldier = makePreset("soldier", "Novice", undefined, undefined, true);
  const seasoned = makePreset("soldier", "Seasoned");
  assert.ok(seasoned.skills.Notice.sides > soldier.skills.Notice.sides);
  assert.ok(wildSoldier.skills.Athletics.sides > soldier.skills.Athletics.sides);
  assert.ok(wildSoldier.attributes.agility.sides > soldier.attributes.agility.sides);
  assert.equal(soldier.damage, wildSoldier.damage);
  assert.deepEqual(managedTags(["novice", "wildcard", "undead"], "Veteran", false, "defender"), ["defender", "extra", "undead", "veteran"]);
  const draft = {...makePreset("beast", "Heroic"), name: "Hound", rank: "Heroic", role: "beast", size: 4,
    wildcard: false, resilience: 1, tags: "demon", cr: 0, disposition: -1};
  const actor = npcSource(draft, [], {prototypeToken: {}}, () => "id");
  assert.equal(npcRank(actor), "Heroic");
  assert.equal(actor.system.wounds.max, 2);
  for (const [wildcard, resilience, size, expected] of [
    [false, 0, 0, 0], [false, 1, 0, 1], [false, 2, 0, 2], [false, 2, 8, 4],
    [true, 0, 0, 3], [true, 1, 0, 3], [true, 2, 0, 3], [true, 2, 4, 4], [true, 2, 12, 6]
  ]) {
    const built = npcSource({...draft, wildcard, resilience, size}, [], {prototypeToken: {}}, () => "id");
    assert.equal(built.system.wounds.max, expected);
  }
  assert.equal(actor.system.attributes.smarts.animal, true);
  assert.equal(actor.prototypeToken.width, 2);
  assert.equal(actor.flags["swade-better-setting"].npc.cr, 0);
  assert.ok(actor.flags["swade-better-effects"].tags.includes("demon"));
});

test("size changes Strength suggestions and Tiny natural damage follows the creature limit", () => {
  assert.deepEqual(sizeStrength(8, {sides: 8, modifier: 0}), {sides: 12, modifier: 5});
  assert.deepEqual(sizeStrength(-2, {sides: 12, modifier: 1}), {sides: 4, modifier: -1});
  assert.deepEqual(parseDamage("1d1[Strength]"), {dice: [], flat: 1});
  const attack = {...STANDARD.attacks[0], scale: -6, tinyMelee: true, damage: {dice: [], flat: 1}};
  assert.equal(strike(attack, STANDARD).outcomes[0], 1);
  assert.ok(strike(attack, {...STANDARD, scale: -4, toughness: 1, armor: 0}).outcomes[1] > 0);
});

test("attack benchmarks progress with rank and keep native melee Strength and Tiny damage", () => {
  assert.deepEqual(damageBenchmarks("Novice", "ranged").map(row => row.formula), ["1d4+1d6", "2d6", "1d6+1d8"]);
  assert.deepEqual(damageBenchmarks("Legendary", "melee").map(row => row.formula), ["@str+1d10+1", "@str+1d12+1", "@str+1d12+2"]);
  for (const mode of ["melee", "power", "ranged"]) {
    let previousLow = 0;
    for (const rank of ["Novice", "Seasoned", "Veteran", "Heroic", "Legendary"]) {
      const means = damageBenchmarks(rank, mode).map(({formula}) => {
        const {dice, flat} = parseDamage(formula.replace("@str", "1d6"));
        return dice.reduce((sum, sides) => sum + sides * (sides + 1) / (2 * (sides - 1)), flat);
      });
      assert.ok(previousLow < means[0] && means[0] < means[1] && means[1] < means[2]);
      previousLow = means[0];
    }
  }
  assert.deepEqual(damageBenchmarks("Veteran", "melee", -4).map(row => row.formula), ["1"]);
  assert.deepEqual(damageBenchmarks("Novice", "none"), []);
  assert.equal(makePreset("marksman", "Heroic").damage, damageBenchmarks("Heroic", "ranged")[1].formula);
});

test("a custom archetype controls starting dice, skill progression, and native attack defaults", () => {
  const archetype = {label: "Trail guard", focus: "Notice", focusDie: 2, mode: "ranged",
    attributes: [2, 0, 0, 0, 0], attributeGrowth: {agility: "fixed"}, skills: {Tracking: 1},
    skillGrowth: {tracking: "rank"}, attack: {name: "Longbow", damage: "2d8", trait: "Shooting", ap: 2}, size: 1};
  const draft = makePreset("custom", "Veteran", undefined, undefined, false, archetype);
  assert.equal(draft.attributes.agility.sides, 10);
  assert.equal(draft.skills.Notice.sides, 12);
  assert.equal(draft.skills.Tracking.sides, 10);
  assert.equal(draft.attackName, "Longbow");
  assert.equal(draft.ap, 2);
  assert.equal(draft.damage, "2d8");
  const melee = makePreset("custom", "Veteran", undefined, "melee", false, archetype);
  assert.equal(melee.trait, "Fighting");
  assert.match(melee.damage, /^@str/);
});

test("magazine edits preserve partial loads and signature options use the native item schema", () => {
  const ranged = {reloadType: "magazine", ammo: "Lead rounds"};
  setMagazineField(ranged, "shots", 6);
  assert.equal(ranged.currentShots, 6);
  setMagazineField(ranged, "currentShots", 4);
  setMagazineField(ranged, "shots", 8);
  assert.equal(ranged.currentShots, 4);
  setMagazineField(ranged, "shots", 3);
  assert.equal(ranged.currentShots, 3);
  const draft = {...makePreset("marksman", "Seasoned"), name: "Guard", role: "marksman", rank: "Seasoned", signatureId: "attack",
    tags: "watch", signatureTags: "Silver, silver, Anti tank",
    signatureOptions: {ranged, weapon: {isHeavyWeapon: true}, shared: {actions: {dmgMod: "1"}, bonusDamageDie: 8}}};
  const source = npcSource(draft, [], {prototypeToken: {}}, () => "id");
  const attack = source.items.find(item => item._id === "attack");
  assert.deepEqual(attack.flags["swade-better-effects"].tags, ["silver", "anti-tank"]);
  assert.ok(!source.flags["swade-better-effects"].tags.includes("silver"));
  assert.deepEqual(attack.system.actions, {dmgMod: "1", trait: "Shooting"});
  assert.equal(attack.system.bonusDamageDie, 8);
  assert.equal(attack.system.isHeavyWeapon, true);
  assert.equal(attack.system.currentShots, 3);
  assert.equal(attack.system.reloadType, "magazine");
});

// Enumerate the face sequences independently of the analytic tail and the production convolution.
function enumerateDie(sides, cap) {
  const totals = new Map();
  function roll(previous, mass) {
    for (let face = 1; face <= sides; face++) {
      const total = Math.min(previous + face, cap);
      const chance = mass / sides;
      if (total < cap && face === sides) roll(total, chance);
      else totals.set(total, (totals.get(total) ?? 0) + chance);
    }
  }
  roll(0, 1);
  return totals;
}

test("analytic Trait odds agree with explicit face enumeration across dice, modifiers, and target numbers", () => {
  for (const sides of [4, 6, 8, 10, 12]) for (const wild of [0, 4, 6, 8, 12]) {
    for (const modifier of [-20, -3, 0, 2, 5, 10]) for (const tn of [0, 1, 4, 6, 8, 12, 18, 30]) {
      const limit = Math.max(2, tn - modifier);
      const primary = enumerateDie(sides, limit);
      const secondary = wild ? enumerateDie(wild, limit) : new Map([[0, 1]]);
      for (const extraCritChance of [1 / 6, 1]) {
        let success = 0;
        for (const [a, pa] of primary) for (const [b, pb] of secondary) {
          if (Math.max(a, b) + modifier < tn) continue;
          const critical = a === 1 ? wild ? Number(b === 1) : extraCritChance : 0;
          success += pa * pb * (1 - critical);
        }
        close(traitAtLeast({sides, wild, modifier, extraCritChance}, tn), success);
      }
    }
  }
});

test("damage bins agree with face enumeration for mixed dice, fractions, and extreme Toughness", () => {
  assert.deepEqual(parseDamage("(1d8x[Strength] - 1 + 1d6) + (2.25 - 1)"), {dice: [8, 6], flat: .25});
  assert.deepEqual(parseDamage("d6 + -2 - (-3 + .5)"), {dice: [6], flat: .5});
  for (const malformed of ["d6 4", "d6 - (d4 + 1)", "d6*2", "d6 +", "d6 + (2", "1d1x", "()", "d6r1"]) {
    assert.equal(parseDamage(malformed), null, malformed);
  }
  for (const [dice, flat, toughness, maxWounds] of [
    [[4, 6, 8], -1.75, 6.5, 5], [[4, 4], 2, 0, 4], [[12, 10], 30, 96, 6], [[], -.25, -1, 2]
  ]) {
    const cap = Math.max(2, Math.ceil(toughness + 4 * maxWounds - flat));
    const expected = Array(maxWounds + 2).fill(0);
    const rolls = dice.map(sides => enumerateDie(sides, cap));
    function tally(index, sum, chance) {
      if (index < rolls.length) {
        for (const [result, mass] of rolls[index]) tally(index + 1, sum + result, chance * mass);
      } else {
        const excess = sum + flat - toughness;
        expected[excess < 0 ? 0 : 1 + Math.min(maxWounds, Math.floor(excess / 4))] += chance;
      }
    }
    tally(0, 0, 1);
    damageOutcomes({dice, flat}, toughness, maxWounds).forEach((chance, bin) => close(chance, expected[bin]));
    close(expected.reduce((sum, p) => sum + p), 1);
  }
  const attack = {mode: "melee", scale: 0, trait: {sides: 6, modifier: 10, extraCritChance: 0}, damage: {dice: [], flat: 4}, raiseDice: []};
  assert.equal(strike(attack, {...STANDARD, toughness: 0, armor: 0}).outcomes[2], 1);
  assert.equal(strike({...attack, damage: {dice: [], flat: 85}}, {...STANDARD, toughness: 90, armor: 0}).outcomes[0], 1);
});

test("multi-action pressure carries Shaken forward and stops on incapacitation", () => {
  const target = {...STANDARD, wounds: 0, spirit: {sides: 6}};
  close(attackPressure([0, 1], target, 1), .25);
  close(attackPressure([0, 1], target, 2), 1);
  close(attackPressure([0, 1], {...target, hardy: true}, 3), .25);
  close(attackPressure([0, 0, 1], STANDARD, 3), 3 + .5 * (1 - recoveryOdds(STANDARD, 3)));
  close(attackPressure([0, 0, 0, 0, 0, 1], STANDARD, 3), 4);
  close(attackPressure([.5, .5], target, 2), .5 * .25 + .25);
});

test("rapid fire matches independent face enumeration with a single replacing Wild Die", () => {
  assert.deepEqual(volleyOdds({sides: 1, wild: 6}, 4, 3), [{hits: 0, raises: 0, chance: 1}]);
  for (const shots of [1, 2, 3, 6]) for (const wild of [0, 6]) for (const modifier of shots === 6 ? [5] : [-2, 0, 5]) {
    const tn = 4;
    const cap = Math.max(2, tn + 4 - modifier);
    const expected = new Map();
    const traitFaces = enumerateDie(4, cap), wildFaces = wild ? enumerateDie(wild, cap) : [[0, 1]];
    const accumulate = (faces, p) => {
      if (faces.length < shots) {
        for (const [face, mass] of traitFaces) accumulate([...faces, face], p * mass);
        return;
      }
      for (const [face, mass] of wildFaces) {
        const ones = faces.filter(value => value === 1).length;
        const critical = wild ? face === 1 && ones + 1 > (shots + 1) / 2 : ones > shots / 2;
        const rolls = critical ? [] : wild ? [...faces, face].sort((a, b) => b - a).slice(0, shots) : faces;
        const raises = rolls.filter(value => value + modifier >= tn + 4).length;
        const hits = rolls.filter(value => value + modifier >= tn).length - raises;
        const key = `${hits},${raises}`;
        expected.set(key, (expected.get(key) ?? 0) + p * mass);
      }
    };
    accumulate([], 1);
    const result = volleyOdds({sides: 4, wild, modifier, extraCritChance: 1}, tn, shots);
    close(result.reduce((sum, row) => sum + row.chance, 0), 1);
    for (const row of result) {
      const key = `${row.hits},${row.raises}`;
      close(row.chance, expected.get(key) ?? 0);
      expected.delete(key);
    }
    assert.ok([...expected.values()].every(p => p < 1e-9));
  }
});

test("legacy target counts do not multiply pressure and rapid fire considers a single shot", () => {
  const sword = {...STANDARD.attacks[0], trait: {sides: 12, wild: 6}, damage: {dice: [8, 8], flat: 0}};
  const blast = {...STANDARD.attacks[1], mode: "power", trait: {sides: 4, modifier: -3}, damage: {dice: [4], flat: 0}};
  const one = attackRating(blast, STANDARD);
  const legacy = attackRating({...blast, targets: 3}, STANDARD);
  assert.deepEqual(legacy, one);
  close(creatureRating({...STANDARD, attacks: [sword, {...blast, targets: 3}]}).strength,
    creatureRating({...STANDARD, attacks: [sword]}).strength);
  const volley = {...STANDARD.attacks[1], shots: 3};
  assert.ok(attackRating({...volley, recoil: true}, STANDARD).hit < attackRating(volley, STANDARD).hit);
  assert.ok(creatureRating({...STANDARD, attacks: [{...volley, recoil: true}]}).strength >=
    creatureRating({...STANDARD, attacks: [{...volley, shots: 1}]}).strength);
});

test("Power Points carry between turns with separate pools and failure costs while legacy limits are ignored", () => {
  const attack = {mode: "power", scale: 0, trait: {sides: 6, modifier: 20, extraCritChance: 0}, damage: {dice: [], flat: 10}, raiseDice: []};
  const opponent = {...STANDARD, wounds: 0, attacks: [{...attack, damage: {dice: [], flat: 0}}]};
  const estimate = (attacks, actions = 1) => combatEstimate({...STANDARD, attacks, actions}, {opponent}).output;
  const spell = {...attack, resource: {key: "faith", capacity: 2, cost: 2}};
  close(estimate([attack]), 4);
  close(estimate([{...attack, encounterUses: 1}], 3), 4);
  close(estimate([spell, {...spell}]), 1);
  close(estimate([spell, {...spell, resource: {...spell.resource, key: "focus"}}]), 2);
  close(estimate([{...spell, trait: {sides: 6}, resource: {...spell.resource, capacity: 3}}]), .75);
  close(estimate([{...spell, actionCost: 2}], 1), 1);
});

test("four-round CR preserves a cheaper viable routine when given an expensive alternative", () => {
  const spell = (flat, cost) => ({...STANDARD.attacks[0], mode: "power", damage: {dice: [], flat}, raiseDice: [],
    resource: {key: "pool", capacity: 4, cost}});
  const cheap = spell(15, 1), expensive = spell(18, 4);
  const rate = attacks => creatureRating({...STANDARD, attacks});
  assert.equal(rate([cheap]).cr, 8);
  assert.ok(rate([cheap, expensive]).strength >= rate([cheap]).strength);
  close(rate([expensive, cheap]).strength, rate([cheap, expensive]).strength);

  // Independent recursion: exactly 75% activate; each successful cast on this
  // defender causes one or two Wounds. Shaken never costs it a turn in this fixture.
  const foe = {...STANDARD, toughness: 10, spirit: {sides: 6, modifier: 20, extraCritChance: 0}, attacks: []};
  const optimal = (rounds, pp) => {
    if (!rounds || !pp) return 0;
    const fail = .25 * optimal(rounds - 1, pp - 1);
    const use = (cost, wounds) => fail + .75 * (wounds + optimal(rounds - 1, pp - cost));
    return Math.max(use(1, 1), pp >= 4 ? use(4, 2) : 0);
  };
  for (const points of [1, 2, 3, 4, 5, 8, 12, 16]) {
    const attacks = [cheap, expensive].map(a => ({...a, resource: {...a.resource, capacity: points}}));
    close(combatEstimate({...STANDARD, attacks}, {opponent: foe}).output, optimal(4, points));
  }
});

test("automatic casting follows rank, preserves manual edits and drops only unused preset entries", () => {
  let id = 0;
  const draft = {mode: "power", trait: "Faith", spellcasting: {}, powerEntries: {}};
  const pools = [{name: "Miracles", trait: "Faith", points: 10, growth: 5, rule: "pp"}];
  const sync = (automatic, tier) => syncSignatureCasting(draft, automatic, pools, tier, () => String(++id));
  const first = sync(null, 0);
  assert.equal(sync(first, 3), first);
  assert.equal(draft.spellcasting[first].points, 25);
  draft.powerEntries.blessing = first;
  draft.trait = "Spellcasting";
  const second = sync(first, 3);
  assert.equal(draft.spellcasting[first].name, "Miracles");
  assert.equal(draft.spellcasting[second].name, "Spellcasting");
  draft.mode = "melee";
  assert.equal(sync(second, 3), null);
  assert.deepEqual(Object.keys(draft.spellcasting), [first]);
  draft.mode = "power";
  draft.trait = "Faith";
  draft.spellcasting[first].trait = "Spirit";
  assert.equal(sync(null, 4), null);
  assert.equal(draft.signatureEntry, first);
  assert.equal(draft.spellcasting[first].trait, "Spirit");
  assert.equal(draft.spellcasting[first].points, 25);
});

test("compiled casting assigns the native arcane name, trait, and pool separately for each power", () => {
  let index = 0;
  const id = () => String(++index);
  const spellcasting = {};
  const faith = addCastingEntry(spellcasting, id, {name: "Miracles", trait: "Faith", points: 7});
  faith.rule = "no-pp";
  const magic = addCastingEntry(spellcasting, id, {name: "Magic", trait: "Spellcasting", points: 12});
  const items = [
    {_id: "bolt", type: "power", system: {arcane: "Old", pp: 2, actions: {trait: "Focus", dmgMod: "1"}}},
    {_id: "blast", type: "power", system: {arcane: "Science", pp: 11, actions: {trait: "Weird Science"}}},
    {_id: "heal", type: "power", system: {arcane: "", pp: 3, actions: {trait: "Faith"}}}
  ];
  const draft = {...makePreset("caster", "Novice"), name: "Caster", rank: "Novice", role: "caster",
    spellcasting, signatureEntry: magic.id, powerEntries: {bolt: faith.id}, wildcard: true, resilience: 2,
    defenses: {scale: -2}, effects: [{_id: "effect", name: "Ward"}]};
  const actor = npcSource(draft, items, {prototypeToken: {}}, id);
  assert.deepEqual(actor.system.powerPoints, {general: {value: 10, max: 10}, Miracles: {value: 7, max: 7},
    Magic: {value: 12, max: 12}, Science: {value: 11, max: 11}});
  assert.equal(actor.flags[BETTER_POWERS].spellcastingEntries[faith.id].noPowerPoints, true);
  assert.equal(actor.items[0].system.arcane, "Miracles");
  assert.deepEqual(actor.items[0].system.actions, {trait: "Faith", dmgMod: "1"});
  assert.equal(actor.items[2].system.arcane, "");
  assert.equal(actor.items.find(item => item.name === draft.attackName).system.arcane, "Magic");
  assert.equal(actor.system.wounds.max, 3);
  assert.deepEqual(actor.flags["swade-better-setting"].npc.defenses, {scale: -2});
  assert.equal(actor.effects[0].name, "Ward");
  assert.equal(items[0].system.arcane, "Old");
  assert.equal(compileCasting({}, [{...items[0], system: {arcane: "Unsupported.Name"}}], id).flags.general.name, "General");
});

test("power generation respects rank, themes, cost and powers already on the actor", () => {
  const power = (name, rank, pp) => ({name, system: {rank, pp}});
  const healing = power("Healing", "Novice", 3);
  const relief = power("Relief", "Novice", 1);
  const items = [healing, relief, {...relief}, power("Resurrection", "Veteran", 6), power("Blast", "Seasoned", 3)];
  assert.deepEqual(powerCandidates(items, {rank: "Novice", theme: "restoration", existing: [healing], canCast: cost => cost <= 1}), [relief]);
  assert.deepEqual(powerCandidates(items, {rank: "Seasoned", theme: "random", existing: [], canCast: () => true}), [healing, relief, items[4]]);
  const innate = {name: "Innate Healing", system: {rank: 1, innate: true, pp: 5}};
  const reduced = {name: "Bolt", system: {rank: "SWADE.Seasoned", pp: 5, ppModifiers: {cost: 1}}};
  const indexed = [innate, reduced, power("Other", "SWADE.Veteran", 1), power("High", 4, 1)];
  assert.deepEqual(powerCandidates(indexed, {rank: "Seasoned", theme: "random", existing: [],
    canCast: (cost, system) => system.innate || cost <= 1}), [innate, reduced]);
});

test("Exploration selects travel and scouting utility by purpose without selecting damaging powers", () => {
  const power = (name, system, flags) => ({name, system: {rank: "Novice", pp: 2, ...system}, flags});
  const burst = power("Burst", {trapping: "A flash of light"});
  const lightning = power("Lightning Storm", {damage: "2d6"});
  const light = power("Light/Darkness", {trapping: "Shadows and fireflies"});
  const burrow = power("Burrow", {});
  const assault = power("Scout's Volley", {damage: "2d6"}, {"swade-better-effects": {tags: ["exploration"]}});
  const compass = power("Compass of the Deep", {}, {"swade-better-effects": {tags: ["navigation"]}});
  const items = [burst, lightning, light, burrow, assault, compass];
  assert.deepEqual(powerCandidates(items, {rank: "Novice", theme: "exploration", existing: [], canCast: () => true}), [light, burrow, compass]);
});

test("a lethal opener leaves a fair chance to act, including with limited PP", () => {
  const lethal = {...STANDARD.attacks[0], trait: {sides: 6, modifier: 20, extraCritChance: 0}, damage: {dice: [], flat: 100}, raiseDice: []};
  const opponent = {...STANDARD, attacks: [lethal]};
  const attack = {...lethal, mode: "power", resource: {key: "pool", capacity: 1, cost: 1}};
  const npc = {...STANDARD, attacks: [attack], wounds: 0, bennies: 0};
  const result = combatEstimate(npc, {opponent});
  close(result.turns, .5);
  close(result.survival, 0);
  close(result.output, .5 * (opponent.wounds + 1));
  close(combatEstimate(npc, {opponent, firstChance: 0}).turns, 0);
  close(combatEstimate(npc, {opponent, firstChance: 1}).turns, 1);
});

test("initiative, recovery and PP agree with exhaustive four-round combat histories", () => {
  const hit = {mode: "melee", scale: 0, trait: {sides: 6, modifier: 20, extraCritChance: 0}, damage: {dice: [], flat: 4}, raiseDice: []};
  const opponent = {...STANDARD, attacks: [hit]};
  const spell = {...hit, mode: "power", damage: {dice: [], flat: opponent.toughness + 4}, resource: {key: "arcane", capacity: 2, cost: 1}};
  for (const hardy of [false, true]) {
    const extra = {...STANDARD, hardy, armor: 0, toughness: 4, wounds: 0, bennies: 0, attacks: [spell], spirit: {sides: 6}};
    let turns = 0, survivors = 0, wounds = 0;
    // Four independent initiative draws and four d6 TN 4 checks. Ignore
    // unused recovery draws. Each of the 256 histories is equally likely.
    for (let bits = 0; bits < 256; bits++) {
      let alive = true, shaken = false, actions = 0;
      const shake = () => {
        if (shaken && !hardy) alive = false;
        shaken = true;
      };
      for (let r = 0; r < 4 && alive; r++) {
        const first = bits & (1 << r);
        if (!first) shake();
        if (bits & (16 << r)) shaken = false;
        if (alive && !shaken) actions++;
        if (first) shake();
      }
      turns += actions;
      survivors += Number(alive);
      wounds += Math.min(2, actions);
    }
    const result = combatEstimate(extra, {opponent});
    close(result.turns, turns / 256);
    close(result.survival, survivors / 256);
    // The reference target also loses half an action on failed recovery.
    // One Wound makes recovery TN 5 on two d6, both fail with chance 4/9.
    close(result.output, (1 + 2 / 9) * wounds / 256);
  }
});

test("NPC starting grants respect ancestry options, core bonuses, independent effects and cancellation", async () => {
  let id = 0;
  const makeId = () => String(++id);
  const notice = {_id: "old", name: "Notice", type: "skill", system: {swid: "notice", die: {sides: 4}}};
  const selected = {id: "selected", grants: [
    {type: "skill", skill: {source: notice}, sides: 8},
    {type: "chooseSkill", coreBonus: true}, {type: "chooseEdge"},
    {type: "item", documentName: "ActiveEffect", source: {_id: "original", name: "Sight", transfer: true, origin: "source"}}
  ]};
  const grants = [{type: "attribute", target: "vigor", sides: 6},
    {type: "item", native: {uuid: "Item.native"}},
    {id: "kit", type: "choice", options: [selected, {id: "other", grants: [{type: "attribute", target: "agility", sides: 8}]}]}];
  const choose = grant => ({
    choice: selected,
    chooseSkill: {name: "Stealth", type: "skill", system: {isCoreSkill: true}},
    chooseEdge: {name: "Quick", type: "edge", system: {}}
  })[grant.type];
  const result = await npcStartingGrants(grants, choose, makeId);
  assert.equal(result.incomplete, false);
  assert.deepEqual([...result.attributeStarts], [["vigor", 6]]);
  assert.deepEqual(result.items.map(({data}) => [data.name, data.system.die?.sides]), [["Notice", 8], ["Stealth", 6], ["Quick", undefined]]);
  assert.equal(notice.system.die.sides, 4);
  assert.deepEqual(result.effects, [{_id: "4", name: "Sight", transfer: false, origin: null}]);
  assert.deepEqual(startingDie({sides: 10}, 6), {sides: 10, modifier: 0});
  assert.deepEqual(startingDie({sides: 6}, 14), {sides: 12, modifier: 1});
  assert.equal(await npcStartingGrants(grants, () => null, makeId), null);
  assert.equal(await npcStartingGrants(grants, grant => grant.type === "chooseEdge" ? null : choose(grant), makeId), null);
});

test("four exchanges with the opponent first match hand calculations for second Shaken, Hardy, and complete Soak", () => {
  const extra = {...STANDARD, armor: 0, toughness: 4, wounds: 0, bennies: 0, attacks: [], spirit: {sides: 6}, vigor: {sides: 6}};
  const attack = {mode: "melee", scale: 0, trait: {sides: 6, modifier: 20, extraCritChance: 0}, damage: {dice: [], flat: 4}, raiseDice: []};
  const foe = damage => ({...STANDARD, attacks: [{...attack, damage: {dice: [], flat: damage}}]});
  const shaken = combatEstimate(extra, {opponent: foe(4), firstChance: 0});
  close(shaken.survival, 1 / 8);
  close(shaken.turns, 15 / 16);
  const hardy = combatEstimate({...extra, hardy: true}, {opponent: foe(4), firstChance: 0});
  close(hardy.survival, 1);
  close(hardy.turns, 2);
  const soaked = combatEstimate({...extra, bennies: 1}, {opponent: foe(12), firstChance: 0});
  close(soaked.survival, 0);
  close(soaked.turns, 5 / 36);
  assert.equal(woundPenalty({ignored: 1}, 4), 3);
  assert.equal(woundPenalty({ignored: 2, woundsOrFatigueIgnored: 1}, 5), 2);
  assert.equal(woundPenalty({ignored: 2}, 1), 0);
});

test("actor dice above d12 use flat bonuses and player reference Bennies follow the core rules", () => {
  const source = {die: {sides: 16, modifier: -1}, "wild-die": {sides: 8}};
  const actor = {isWildcard: true, system: {attributes: {strength: source}, stats: {globalMods: {}}}};
  assert.deepEqual(actorTrait(actor, source), {sides: 12, modifier: 1, wild: 8});
  assert.equal(referencePC(0).bennies, 3);
  assert.equal(encounterThreat(1, 0, {partyPresent: true}).partyWin, 0);
  assert.equal(encounterThreat(1, 0).partyWin, null);
});

test("activation must succeed before a power can hit and determines PP expenditure", () => {
  const spell = {...STANDARD.attacks[1], mode: "power", trait: {sides: 6}, resource: {key: "pp", cost: 2, capacity: 3}};
  close(strike(spell, {...STANDARD, scale: 4}).hit, .5);
  const foe = {...STANDARD, scale: -4, attacks: []};
  const first = attackRating(spell, foe).pressure;
  // Every cast activates on 4, only lands on 8. One failure leaves enough PP for another try.
  const result = combatEstimate({...STANDARD, attacks: [spell]}, {opponent: foe});
  close(result.output, first * 1.5);
  close(result.survival, 1);
  close(result.turns, 4);
});

test("Heavy Armor blocks conventional damage at any AP, while incoming RoF resolves individual hits", () => {
  const bullet = {...STANDARD.attacks[1], ap: 99, damage: {dice: [], flat: 10}, raiseDice: []};
  const tank = {...STANDARD, heavyArmor: true};
  close(strike(bullet, tank).outcomes[0], 1);
  assert.ok(strike({...bullet, heavyWeapon: true}, tank).outcomes[0] < 1);
  const opponent = {...STANDARD, attacks: [bullet]};
  const defender = {...STANDARD, bennies: 0};
  const one = combatEstimate(defender, {opponent});
  const burst = combatEstimate(defender, {opponent: {...opponent, attacks: [{...bullet, shots: 3}]}});
  assert.ok(burst.survival < one.survival);
  close(combatEstimate(tank, {opponent}).survival, 1);
});
