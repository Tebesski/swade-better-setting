import {test} from "node:test";
import assert from "node:assert/strict";
import english from "../lang/en.json" with {type:"json"};
import {actorCombatProfile} from "../scripts/npc-data.mjs";
import {MAX_VARIANTS, POWER_RULES, powerBook, powerId, powerVariants} from "../scripts/npc-power-rules.mjs";
import {attackRating, attackVolley, applyTactic, combatEstimate, hitDamage, parseDamage,
  referencePC, relevantAttacks, spellChances, traitAtLeast} from "../scripts/npc-math.mjs";
import {forecastEncounter} from "../scripts/encounter-forecast.mjs";

const close = (a,b) => assert.ok(Math.abs(a - b) < 1e-10, a + " != " + b);
const spell = (swid, source = "Fantasy Companion", overrides = {}) => ({name: swid, type: "power",
  system: {swid, source, actions: {trait: "Faith"}, pp: 1, ...overrides}});
const master = {edges: new Set(["arcane-mastery"])};
const addDie = {id: "extra", type: "addDamageDice", system: {formula: "d6x"}};
const group = (id, ...options) => ({id, name: id, options: options.map((o,i) => ({id: "v" + i, ...o}))});
const powers = "swade-better-powers", templates = "swade-better-templates";
const stat = {die: {sides: 8}};
function caster(t, items, {points = 10, noPP = false, api = {}} = {}) {
  const {game, CONFIG} = globalThis;
  t.after(() => Object.assign(globalThis, {game, CONFIG}));
  globalThis.game = {modules: new Map([[powers, {api}]]), settings: {get: (_, key) => key === "noPowerPoints" && noPP},
    i18n:{localize: key => key}};
  globalThis.CONFIG = {SWADE: {attributes: Object.fromEntries(["agility","smarts","spirit","strength","vigor"].map(k => [k, {long:k}]))}};
  return actorCombatProfile({type:"npc", isWildcard:true, getFlag:()=>false,
    system:{attributes:{strength:stat,vigor:stat,spirit:stat}, wounds:{max:3}, bennies:{max:2},
      powerPoints:{general:{max:points}}, stats:{parry:{value:6},toughness:{value:6,armor:0}}},
    itemTypes:{power:items, weapon:[], skill:[{name:"Faith",system:{...stat,swid:"faith"}}],edge:[]}});
}

test("all three book families share canonical IDs, including Pathfinder and APG2 variants", () => {
  assert.equal(Object.keys(POWER_RULES).length,78);
  assert.deepEqual(Object.keys(POWER_RULES).sort(),Object.keys(english["swade-better-setting"].PowerBalance).sort());
  assert.equal(powerId(spell("planar-travel")), "plane-shift");
  assert.equal(powerId({name:"Monster's Gift"}), "monsters-gift");
  assert.equal(powerId({name:"Teleport", system:{swid:"power"}}), "teleport");
  assert.equal(powerBook({parent:{pack:"swpf-bestiary-2.bestiary"}}), "pathfinder");
  assert.equal(powerVariants(spell("wish")).method, "review");
  assert.equal(powerVariants(spell("blast","Homebrew",{damage:"1d8"})).plans.length,1);
});

test("priced tiers are mutually exclusive, book-specific and gated by Mastery", () => {
  for (const [source,extra] of [["SWADE Core Rules",0], ["Fantasy Companion",4], ["Savage Pathfinder",3]]) {
    const blast = spell("blast",source,{pp:3,damage:"2d6"});
    const normal = powerVariants(blast).plans;
    assert.ok(normal.some(p=>p.cost===5 && parseDamage(p.damage).dice.length===3));
    assert.ok(!normal.some(p=>p.greater));
    const epic = powerVariants(blast,master).plans;
    assert.equal(epic.some(p=>p.greater),!!extra);
    if (extra) assert.ok(epic.some(p=>p.greater && p.cost===3+extra && p.heavyWeapon));
    assert.ok(epic.every(p=>parseDamage(p.damage).dice.length<=4));
  }
  assert.equal(powerVariants(spell("elemental-manipulation","Pathfinder"),master).plans.some(p=>p.damage==="2d6"), false);
});

test("mirrored modifiers and an explicit raise each add their damage exactly once", t => {
  const item = spell("blast",undefined,{damage:"2d6",pp:3});
  item.flags = {[powers]: {powerModifiers:[group("damage",{id:"damage",cost:2,changes:[addDie]})],
    powerRaises:[{level:1,changes:[addDie]}]}, [templates]:{automation:{enabled:true,
      behaviors:[{type:"rollDamage",system:{formula:"2d6x"}}],
      modifiers:[group("damage",{id:"damage",cost:2,changes:[{type:"rollDamage",replaces:"damage",system:{formula:"3d6x"}}]})]}}};
  const before = structuredClone(item);
  const {profile} = caster(t,[item],{points:5});
  const paid = profile.attacks.find(a=>a.resource.cost===5 && a.damage.dice.length===3);
  assert.deepEqual(paid.raisedDamage.dice,[6,6,6,6]);
  assert.equal(paid.area,true);
  assert.ok(profile.attacks.every(a=>a.resource.cost<=5));
  assert.deepEqual(item,before);
});

test("local changes may repeat but mirrored copies and disabled printed changes don't count", () => {
  const custom = spell("custom", "Homebrew", {damage:"1d6"});
  const list = [group("extra", {cost:1, changes:[addDie, {...addDie, id:"second"}]})];
  custom.flags = {[powers]:{powerModifiers:list}, [templates]:{automation:{enabled:true, modifiers:structuredClone(list)}}};
  const {plans} = powerVariants(custom);
  assert.deepEqual(plans.map(p=>parseDamage(p.damage).dice.length),[1,3]);
  const bolt = spell("bolt");
  bolt.flags = {[powers]:{powerModifiers:[group("damage",{cost:2, changes:[{...addDie, enabled:false}]})]}};
  assert.ok(powerVariants(bolt).plans.every(p=>parseDamage(p.damage).dice.length===2));
});

test("Fantasy Elemental Manipulation upgrades both the attack dice and the raise die", () => {
  const power = spell("elemental-manipulation");
  const changes = [{type:"increaseDieType",system:{steps:1,scope:"base"}}];
  power.flags = {[powers]:{powerModifiers:[group("power",{cost:3,changes})]}};
  const options = powerVariants(power,master).plans.filter(p=>!p.ap && !p.heavyWeapon);
  assert.deepEqual(options.map(p=>[p.cost,p.damage,p.raise]),[[1,"2d4","1d4"],[4,"2d6","1d6"]]);
  assert.ok(powerVariants(power).plans.every(p=>p.raise==="1d4"));
  const minor = {...spell("elemental-manipulation","Pathfinder",{innate:true}),name:"Minor Elemental Manipulation (water)"};
  assert.equal(powerVariants(minor,master).plans.length,1);
  assert.deepEqual(powerVariants(minor).review,[minor.name]);
});

test("Greater Smite grants Heavy on a raise in Pathfinder and on success in Fantasy", t => {
  const target = referencePC(0);
  for (const source of ["Fantasy Companion","Pathfinder"]) {
    const item = spell("smite",source,{pp:2});
    const {profile} = caster(t,[item]);
    const power = {...profile.tactics[0],index:0,greater:true};
    const normal = applyTactic(target,power,false).attacks[0];
    const raised = applyTactic(target,power,true).attacks[0];
    assert.equal(normal.heavyWeapon,source==="Fantasy Companion");
    assert.equal(normal.damage.flat,4);
    assert.equal(raised.heavyWeapon,true);
    assert.equal(raised.damage.flat,6);
  }
});

test("Greater Boost retries a noncritical miss once and Greater Confusion costs a turn", () => {
  for (const id of ["boostlower-trait","confusion"]) {
    const power=spell(id,"Pathfinder",{pp:2});
    assert.ok(powerVariants(power,master).plans.some(p=>p.greater && p.cost===4));
    assert.ok(!powerVariants(power).plans.some(p=>p.greater));
  }
  const actor=referencePC(0), foe={...referencePC(0),parry:4};
  const boosted = applyTactic(actor,{kind:"boost",index:0,greater:true},false).attacks[0];
  const hit = 1 - 3/8 * 3/6;
  close(attackRating(boosted,foe).hit,hit * (1 + 1 - hit - 1/48));
  const volley = attackVolley({...boosted,shots:2},foe,0);
  close(volley.reduce((sum,o)=>sum+o.chance,0),1);
  assert.ok(volley.every(row=>row.chance>=0));
  const caster = {...actor,tactics:[{kind:"confusion",greater:true,trait:{sides:10,wild:6},duration:1}]};
  const result = combatEstimate(caster,{opponent:foe});
  assert.ok(Number.isFinite(result.score) && result.survival<=1 && result.turns<=4+1e-10);
  close(combatEstimate(caster,{opponent:{...foe,attacks:[]}}).output,
    combatEstimate(actor,{opponent:{...foe,attacks:[]}}).output);
});

test("duration adjustments respect their sign and delayed template damage is not a direct attack", () => {
  const item = spell("protection","Homebrew",{duration:"5"});
  const change = {type:"adjustDuration",system:{scope:"power",operation:"subtract",amount:2,unit:"rounds"}};
  const delay = {type:"rollDamage",triggers:["onTurnEnd"],system:{formula:"6d6"}};
  const result = powerVariants(item,{modifiers:[group("short",{cost:-1,changes:[change]}),group("late",{changes:[delay]})]});
  assert.deepEqual(result.plans.map(p=>p.duration),[5,3]);
  assert.ok(result.plans.every(p=>!p.damage));
  assert.deepEqual(result.review,["late"]);
});

test("custom and global options can introduce damage, but conditions and scripts are not run", t => {
  const item = spell("custom","Homebrew",{pp:2});
  const api = {getModifiers:()=>[
    group("choose",{cost:2,changes:[addDie]},{cost:3,changes:[{...addDie,system:{formula:"2d4x"}}]}),
    group("disabled",{cost:1,changes:[{...addDie,enabled:false}]}),
    group("script",{cost:1,changes:[{type:"executeScript",system:{script:"throw Error()"}}]}),
    group("condition",{cost:1,changes:[{...addDie,requiredFlags:"wet"}]})]};
  const {profile,warnings}=caster(t,[item],{noPP:true,api});
  assert.deepEqual(profile.attacks.map(a=>[a.damage.dice,a.trait.modifier,a.resource]),[[[6],-2,undefined],[[4,4],-3,undefined]]);
  assert.match(warnings.join(" "),/condition/);
  assert.match(warnings.join(" "),/script/);
});

test("modifier groups combine die steps, overflow and cost discounts within a finite cap", () => {
  const item = spell("custom","Homebrew",{damage:"2d12",pp:3});
  const upgrade = {type:"increaseDieType",system:{scope:"base",steps:2,flatOverflow:true}};
  const mods = [group("upgrade",{cost:-1,changes:[upgrade]}),group("die",{cost:1,changes:[addDie]})];
  const {plans} = powerVariants(item,{modifiers:mods});
  assert.equal(plans.length,4);
  assert.equal(plans.at(-1).cost,3);
  assert.deepEqual(parseDamage(plans.at(-1).damage),{dice:[12,12,6],flat:4});
  const large = powerVariants(item,{modifiers:Array.from({length:15},(_,i)=>group("mod"+i,{cost:1,changes:[addDie]}))});
  assert.equal(large.limited,true);
  assert.equal(large.plans.length,MAX_VARIANTS);
});

test("resource budgets apply across casts and the No PP penalty uses the combined cost", t => {
  const item = spell("bolt","SWADE Core Rules",{damage:"2d6"});
  const {profile}=caster(t,[item],{points:1});
  assert.equal(profile.attacks.length,1);
  const {profile:free}=caster(t,[item],{noPP:true});
  assert.equal(free.attacks.find(a=>a.cost===3&&a.damage.dice.length===3).trait.modifier,-2);
  const base = referencePC(0);
  const {profile:paid}=caster(t,[item]);
  assert.equal(relevantAttacks(paid.attacks,{...base,armor:0}).length,2);
  assert.ok(combatEstimate(paid).output > combatEstimate(profile).output);
});

test("Destroy Undead checks the target, deals automatic damage and has no raise die", t => {
  const item=spell("destroy-undead",undefined,{innate:true});
  item.flags={[templates]:{automation:{enabled:true, modifiers:[group("extra-power-point",
    {cost:1,changes:[{type:"rollDamage",requiredFlags:"undead",system:{formula:"3d6x"}}]})]}}};
  const {profile}=caster(t,[item]);
  assert.deepEqual(profile.attacks.map(a=>[a.resource.cost,a.damage.dice.length]),[[1,2],[2,3]]);
  assert.equal(caster(t,[item],{points:0}).profile.attacks.length,0);
  const a=profile.attacks[0], living=referencePC(0), undead={...living,undead:true};
  assert.equal(attackRating(a,living).pressure,0);
  assert.equal(attackRating(a,undead).hit,1);
  assert.equal(attackRating(a,undead).raise,0);
  assert.deepEqual(hitDamage(a,undead,0,false).normal,hitDamage(a,undead,0,false).raised);
});

test("two-shot casting keeps failed activations distinct from paid misses", () => {
  const target={...referencePC(1),attackModifiers:{ranged:-4}};
  const attack={...target.attacks[0],mode:"power",shots:2,rangedPower:true};
  const volleys=attackVolley(attack,target,0);
  close(volleys.reduce((sum,v)=>sum+v.chance,0),1);
  const failed=volleys.find(v=>v.failed).chance;
  assert.ok(failed>0 && volleys.some(v=>!v.failed&&!v.hits&&!v.raises&&v.chance>0));
  close(attackRating(attack,target).activation,1-failed);
});

test("defense, support and control pay for their turn and prepared stats are immutable", () => {
  const base=referencePC(0), copy=structuredClone(base);
  const protection=applyTactic(base,{kind:"protection"},false);
  assert.equal(protection.armor,base.armor+2);
  assert.equal(applyTactic(base,{kind:"protection"},true).armor,base.armor);
  assert.equal(applyTactic(base,{kind:"smite",index:0},true).attacks[0].damage.flat,4);
  assert.equal(applyTactic(base,{kind:"boost",index:0},true).attacks[0].trait.sides,10);
  assert.deepEqual(base,copy);
  const trait={sides:8,wild:6};
  close(spellChances({trait},2).activation,traitAtLeast(trait,6));
  const warded = spellChances({trait},0,2);
  close(warded.activation,traitAtLeast(trait,4));
  close(warded.hit,traitAtLeast(trait,6));
  close(warded.raise,traitAtLeast(trait,10));
  const tactic={kind:"smite",trait,duration:5,greater:true,resource:{key:"p",cost:2,capacity:1}};
  const ordinary=combatEstimate(base);
  const unavailable=combatEstimate({...base,tactics:[tactic]});
  close(ordinary.output,unavailable.output);
  close(ordinary.turns,unavailable.turns);
  close(ordinary.survival,unavailable.survival);
  const foe={...referencePC(0),attacks:[],heavyArmor:true};
  assert.equal(combatEstimate(base,{opponent:foe}).output,0);
  const enhanced={...base,tactics:[{...tactic,resource:null}]};
  assert.ok(combatEstimate(enhanced,{opponent:foe}).output>0);
  for(const kind of ["blind","stun","confusion","healing","deflection","invisibility","ward","protection"]) {
    const result=combatEstimate({...base,tactics:[{kind,trait,duration:5}]});
    assert.ok(result.score>=ordinary.score-1e-9 && result.survival<=1+1e-10 && result.turns<=4+1e-10);
  }
});

test("caster copies share forecasts without sharing active spells or remaining PP", () => {
  const actor = referencePC(0);
  actor.tactics = [{kind:"smite",greater:true,trait:{sides:10,wild:6},duration:5,
    resource:{key:"pp:general",capacity:4,cost:4}}];
  const enemy = {...referencePC(0),heavyArmor:true,wounds:0,bennies:0,attacks:[]};
  const run = amounts => forecastEncounter([amounts.map(n=>({profile:structuredClone(actor),pools:{"pp:general":n}})),
    [{profile:enemy}]],0,{trials:512});
  assert.equal(run([0,0]).wins,0);
  assert.ok(run([0,4]).wins>200);
  assert.ok(run([4,4]).wins>run([4,0]).wins);
});

test("field forecast spends points once, respects current PP and reachable targets", t => {
  const {profile}=caster(t,[spell("damage-field",undefined,{pp:4,damage:"20",duration:5})],{points:4});
  const target={...referencePC(0),wounds:0,bennies:0,attacks:[{...referencePC(0).attacks[0],damage:{dice:[],flat:0}}]};
  const run=(pool,enemy=target)=>forecastEncounter([[{profile,pools:{"pp:general":pool}}],[{profile:enemy}]],0,{trials:256});
  assert.equal(run(0).wins,0);
  assert.ok(run(4).wins>100);
  assert.deepEqual(run(4),run(4));
  assert.equal(run(4,{...target,attacks:[]}).wins,0);
});

test("spell forecast agrees with independent exact odds in five isolated matchups", () => {
  // One clean hit removes the target. This isolates timing, accuracy and costs
  // from the separate tests of damage, initiative and Soaks.
  const trials = 50000, base = referencePC(0);
  const trait = {sides:8, wild:6}, damage = {flat:20, dice:[]};
  const resource = {key:"pp:general", cost:3, capacity:4};
  const foe = {...base, attacks:[], bennies:0, wounds:0, toughness:6, armor:0, parry:4};
  const melee = {...base.attacks[0], trait, damage};
  const bolt = {...melee, mode:"power", powerName:"Bolt", rangedPower:true, resource};
  const caster = {...base, attacks:[bolt]};
  const check = (actor, target, expected) => {
    const {wins} = forecastEncounter([[{profile:actor}], [{profile:target}]], 0, {trials});
    assert.ok(Math.abs(wins/trials - expected) < .01, wins/trials + " vs " + expected);
  };
  // A d8 and a Wild d6 both miss TN 4. Only a failed activation leaves
  // enough points for another attempt. Cover increases the hit TN to 6.
  const failure = 3/8 * 3/6;
  check(caster, foe, 1 - failure**2);
  check(caster, {...foe, attackModifiers:{ranged:-2}}, (1 - 5/8 * 5/6) * (1 + failure));
  // A d8 raises on an 8. A d6 needs an Ace then 2+. Four sword attacks
  // remain after the cast. Only a Heavy Weapon can affect this target.
  const raise = 1 - 7/8 * (1 - 5/36);
  for (const heavyOnRaise of [true,false]) {
    const smite = {kind:"smite", trait, greater:true, heavyOnRaise, duration:5, resource};
    check({...base, attacks:[melee], tactics:[smite]}, {...foe, heavyArmor:true},
      (heavyOnRaise ? raise : 1 - failure) * (1 - failure**4));
  }
  const field = {kind:"field", trait, duration:5, resource, attack:{...bolt, area:true}};
  check({...base, attacks:[], tactics:[field]},
    {...foe, attacks:[{...melee, damage:{dice:[],flat:0}, raiseDice:[]}]}, 1 - failure);
});
