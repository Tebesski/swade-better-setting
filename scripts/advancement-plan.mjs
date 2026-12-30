import {MODULE_ID, normalizeName, skillData} from "./skills.mjs";
import {excludedSettingItems, inSetting} from "./setting-availability.mjs";
import {advancementRules, advancementLabel as l} from "./advancement-settings.mjs";
import {arcaneBackground} from "./arcane-backgrounds.mjs";
import {ancestryGrantSelection, chosenAncestrySkillDie, mergeAncestryLimits} from "./ancestry-grant-data.mjs";
import {addEffectToActor} from "./token-drops.mjs";
import {EFFECT_TEMPLATE} from "./item-browser-data.mjs";
import {boundedRead} from "./bestiary-catalog.mjs";
import {advanceItemReference, advancementUndo, captureAdvance, initialHistoryId, legacyAdvanceUndo, removeAdvancePlan,
  revertAdvanceChanges, withAncestrySkillBaselines} from "./advancement-history.mjs";
import {advancementDieLimit, advancementFlag, advancementPath, ancestrySkillMaximum, awardPowerRank, boostTrait, canAdvanceAttribute, fitsGrant, formatTraitDie, grantSlots, isTraitAward, projectTraitDie, rankAt, rankRequirement, skillAdvanceCost,
  skillAdvancementDieLimit, skillKey, startingBudget, traitStep, unmetEdgeRequirements, withinAdvancementDieLimit} from "./advancement-rules.mjs";

const powersId = "swade-better-powers";
const ownedBackgroundSlot = "owned-background-";
const ancestrySlot = "ancestry-grant-";
const uniqueTypes = new Set(["edge", "hindrance", "power"]);
const tasks = new WeakMap();

export function queueAdvancement(actor, job) {
  const task = (tasks.get(actor) ?? Promise.resolve()).catch(() => {}).then(job);
  tasks.set(actor, task);
  return task.finally(() => { if (tasks.get(actor) === task) tasks.delete(actor); });
}

export const nativeAdvances = actor => actor._source.system.advances.list ?? [];
export const completedAdvances = actor => Number(actor.system.advances.value) || 0;
export function advanceHistory(actor) {
  const list = [...nativeAdvances(actor)].sort((a, b) => a.sort - b.sort);
  if (actor.system.advances.mode === "legacy") {
    const recorded = list.filter(entry => !entry.planned).length;
    for (let i = recorded; i < completedAdvances(actor); i++) {
      list.push({id: `legacy-advance-${i + 1}`, sort: i + 1, type: 0, rank: rankAt(i + 1), planned: false, notes: ""});
    }
    list.sort((a, b) => a.sort - b.sort);
  }
  return list;
}
export const newDraft = (id, initial = false) => ({id, initial, mode: initial ? "initial" : "edge",
  attributes: {}, skills: [], picks: [], hindrance: "", hindranceChoice: ""});

export function readAdvancement(actor, {clone = true} = {}) {
  const saved = actor.getFlag(MODULE_ID, advancementFlag) ?? {};
  const state = {...saved, history: saved.history ?? []};
  if (!state.initial && !state.draft && !completedAdvances(actor)) state.draft = newDraft("initial", true);
  return clone ? structuredClone(state) : state;
}

export function writeAdvancement(actor, state, options) {
  if (!actor.isOwner) throw new Error(l("OwnerOnly"));
  return actor.update({[advancementPath]: state}, options);
}

export function writeAdvancementDraft(actor, draft) {
  if (!actor.isOwner) throw new Error(l("OwnerOnly"));
  return actor.update({[`${advancementPath}.draft`]: draft}, {render: false});
}

const documentReads = new Map();
const grantedSnapshots = new WeakMap();
function loadDocument(uuid) {
  const cached = foundry.utils.fromUuidSync(uuid, {strict: false});
  if (typeof cached?.testUserPermission === "function") return Promise.resolve(cached);
  if (!documentReads.has(uuid)) documentReads.set(uuid, boundedRead(() => foundry.utils.fromUuid(uuid))
    .finally(() => documentReads.delete(uuid)));
  return documentReads.get(uuid);
}

export async function resolveChoice(uuid, type, {preview = false, excluded} = {}) {
  if (!uuid || (excluded ? excluded.has(uuid) : !inSetting(uuid)) && !(preview && game.user.isGM)) return null;
  const doc = await loadDocument(uuid);
  return doc?.type === type && doc.testUserPermission(game.user, "OBSERVER") ? doc : null;
}

export function resolveDraftChoice(draft, uuid, type, options) {
  if (!uuid?.startsWith("draft:")) return resolveChoice(uuid, type, options);
  const entry = draft?.customItems?.find(item => item.uuid === uuid);
  return entry?.source.type === type ? new CONFIG.Item.documentClass(entry.source) : null;
}

export const actorItemData = skillData;

const rawDie = item => Number(item._source?.system.die?.sides ?? item.system.die.sides);
const rankNames = () => CONFIG.SWADE.ranks.map(name => game.i18n.localize(name));
export const powerAllowed = (power, rank, names = rankNames()) =>
  rank == null || rankRequirement(power.system?.rank ?? power.facets?.rank, names) <= rank;

function updateNativeHistory(actor, draft, type, notes, rank) {
  const list = structuredClone(nativeAdvances(actor));
  if (actor.system.advances.mode === "legacy") {
    const occupied = list.filter(item => !item.planned).length;
    for (let index = occupied; index < completedAdvances(actor); index++) {
      list.push({id: foundry.utils.randomID(), sort: index + 1, type: 0, rank: rankAt(index + 1),
        planned: false, notes: foundry.utils.escapeHTML(l("PreviousAdvance"))});
    }
  }
  for (const entry of list) if (entry.planned && entry.sort >= completedAdvances(actor) + 1) entry.sort++;
  list.push({id: draft.id, sort: completedAdvances(actor) + 1, type, rank, planned: false, notes: foundry.utils.escapeHTML(notes)});
  return list;
}

async function applyTraitAwards({draft, awards, attributes, traits, limits, ancestrySkillChoice, resolve, issues}) {
  if (!awards.length) return {slots: [], finalAttributes: attributes, finalTraits: traits};
  const finalAttributes = new Map(attributes.map(row => [row.key, row]));
  const finalSkills = new Map(traits.map(row => [row.key, row]));
  const selections = awards.map(award => award.skill ?? draft.boosts?.[award.slot]);
  const sources = new Map();
  for (const [index, award] of awards.entries()) {
    const selection = selections[index];
    if (award.type === "skillBoost" && selection?.uuid && !finalSkills.has(selection.key) && !sources.has(selection.uuid)) {
      sources.set(selection.uuid, resolve(selection.uuid, "skill"));
    }
  }
  const slots = [];
  for (const [index, award] of awards.entries()) {
    const selection = selections[index];
    const attribute = award.type === "attributeBoost";
    const key = attribute ? award.target ?? selection?.key : selection?.key;
    const rows = attribute ? finalAttributes : finalSkills;
    let row = rows.get(key);
    if (!attribute && !row && selection?.uuid) {
      const source = await sources.get(selection.uuid);
      if (source && skillKey(source) === key) {
        row = {key, name: source.name, source, before: 0, value: 0, baseDie: {sides: 0},
          liveDie: {sides: 0, modifier: source.system.die.modifier},
          ...skillAdvancementDieLimit(limits, source, 0, 0, ancestrySkillChoice?.key)};
      }
    }
    const next = row && boostTrait(row);
    if (next) {
      const before = formatTraitDie(row.displayDie ?? {sides: 0});
      const after = formatTraitDie(next.displayDie);
      slots.push({...award, boost: {key, name: row.name, before, after, img: (row.item ?? row.source)?.img}});
      rows.set(key, next);
      if (next.value > next.max) issues.push(l("ConfirmDieIncrease", {name: row.name, die: after}));
    } else slots.push(award);
  }
  return {slots, finalAttributes: [...finalAttributes.values()], finalTraits: [...finalSkills.values()]};
}

export async function prepareAdvance(actor, state) {
  const {draft} = state, rules = advancementRules();
  const initial = draft.initial;
  let excluded;
  const resolve = (uuid, type) => uuid ? resolveDraftChoice(draft, uuid, type, {excluded: excluded ??= excludedSettingItems()}) : null;
  const number = initial ? 0 : completedAdvances(actor) + 1;
  const rank = rankAt(number), scheduled = grantSlots(rules, number), issues = [];
  const grants = scheduled.filter(grant => grant.type !== "power" && !isTraitAward(grant.type));
  const traitAwards = scheduled.filter(grant => isTraitAward(grant.type));
  const powerGrants = scheduled.filter(grant => grant.type === "power");
  const powerSlots = new Set(powerGrants.map(grant => grant.slot));
  if (initial && !actor.ancestry) issues.push(l("ChooseAncestry"));
  const rawActor = actor._source.system;
  const ancestryFlags = actor.ancestry?.flags?.[MODULE_ID];
  const ancestryDraft = draft.ancestryGrants?.ancestry === actor.ancestry?.id ? draft.ancestryGrants : undefined;
  const savedAncestry = state.ancestryGrants?.ancestry === actor.ancestry?.id ? state.ancestryGrants : undefined;
  const configuredGrants = ancestryFlags?.advancementGrants;
  const ancestryGrants = initial ? ancestryGrantSelection(configuredGrants, ancestryDraft?.selected)
    : {active: [], choices: [], limits: savedAncestry?.selected
      ? ancestryGrantSelection(configuredGrants, savedAncestry.selected).limits
      : mergeAncestryLimits(ancestryGrantSelection(configuredGrants).limits, savedAncestry?.limits)};
  const skillBonuses = [];
  const chosenSkills = new Set();
  const grantedChoices = new Map(await Promise.all(ancestryGrants.active
    .filter(grant => ["chooseEdge", "chooseSkill"].includes(grant.type))
    .map(async grant => [grant.id, await resolve(ancestryDraft?.picks?.[grant.id],
      grant.type === "chooseEdge" ? "edge" : "skill")])));
  ancestryGrants.picks = grantedChoices;
  for (const grant of ancestryGrants.active.filter(grant => grant.type === "chooseSkill")) {
    const skill = grantedChoices.get(grant.id);
    if (!skill) continue;
    const key = skillKey(skill);
    if (chosenSkills.has(key)) issues.push(l("DistinctAncestrySkills"));
    chosenSkills.add(key);
    if (chosenAncestrySkillDie(grant, skill) === 6) {
      skillBonuses.push({key, name: skill.name, swid: skill.system.swid});
    }
  }
  if ([...grantedChoices.values()].some(item => !item)) issues.push(l("MissingAncestryPicks"));
  const limits = mergeAncestryLimits(ancestryFlags?.advancementLimits ?? {}, ancestryGrants.limits);
  for (const {key, name, swid} of initial ? skillBonuses : savedAncestry?.skillBonuses ?? []) {
    const max = Math.max(14, ancestrySkillMaximum(limits, {name, system: {swid}}));
    limits.skillLimits = [...limits.skillLimits.filter(entry => entry.key !== key), {key, name, max}];
  }
  ancestryGrants.limits = limits;
  const missingChoices = ancestryGrants.choices.filter(choice => !choice.selected).length;
  if (missingChoices) issues.push(l("MissingAncestryChoices"));
  const ancestryRanges = actor.ancestry?.flags?.[MODULE_ID]?.ancestryForge?.ranges ?? {};
  const ancestrySkillLimit = Number(limits.anyOneSkill) || 0;
  const savedSkillChoice = ancestrySkillLimit > 12 && actor.ancestry?.id === state.ancestrySkillChoice?.ancestry
    ? state.ancestrySkillChoice : null;
  const draftSkillChoice = ancestrySkillLimit > 12 && actor.ancestry?.id === draft.ancestrySkillChoice?.ancestry
    ? draft.ancestrySkillChoice : null;
  const ancestrySkillChoice = savedSkillChoice ?? draftSkillChoice;
  const attributes = Object.entries(CONFIG.SWADE.attributes).map(([key, data]) => {
    const baseDie = rawActor.attributes[key].die;
    const liveDie = actor.system.attributes[key].die;
    const before = Number(baseDie.sides);
    const savedBefore = draft.attributeBaselines?.[key];
    const base = ancestryGrants.attributeStarts?.get(key) ?? 4;
    const planned = savedBefore === undefined || savedBefore === before ? draft.attributes?.[key] ?? before : before;
    const value = initial ? Math.max(base, planned) : planned;
    const bonus = Number(liveDie.sides) - Math.min(12, before);
    const cap = Number(limits[key]) || Number(ancestryRanges[key]?.max) || baseDie.max || 12;
    return {key, name: game.i18n.localize(data.long), before, base, value, effective: value + bonus,
      cost: ancestryGrants.attributeCosts?.get(key), baseDie, liveDie, displayDie: projectTraitDie(value, baseDie, liveDie),
      ...advancementDieLimit(cap, Math.max(before, base), bonus)};
  });
  const byAttribute = Object.fromEntries(attributes.map(data => [data.key, data.effective]));
  const remove = actor.items.get(draft.hindrance);
  const chosen = draft.picks.filter(pick => !pick.slot?.startsWith(ownedBackgroundSlot) && !pick.slot?.startsWith(ancestrySlot)
    && !powerSlots.has(pick.slot) && !pick.awardBackground && !grants.some(grant => grant.slot === pick.slot && grant.uuid));
  for (const grant of grants.filter(grant => grant.uuid)) chosen.push({
    uuid: grant.uuid, type: grant.type, slot: grant.slot, fixed: true,
    powers: draft.picks.find(pick => pick.slot === grant.slot && pick.uuid === grant.uuid)?.powers ?? [],
    major: draft.picks.find(pick => pick.slot === grant.slot && pick.uuid === grant.uuid)?.major
  });
  const sources = new Map();
  const grantedSkills = [], grantedEffects = [];
  for (const grant of ancestryGrants.active) {
    if (grant.type === "attribute") continue;
    if (grant.type === "cost") {
      if (grant.target === "skill" && !grant.skill) issues.push(l("IncompleteAncestryCost"));
      continue;
    }
    const playerPick = ["chooseEdge", "chooseSkill"].includes(grant.type);
    if (grant.type === "limit" && grant.target !== "skill") continue;
    if (grant.type === "limit" && grant.skill) continue;
    const picked = grantedChoices.get(grant.id);
    const data = grant.type === "skill" ? grant.skill?.source : grant.source;
    if (!picked && !data) { if (!playerPick) issues.push(l("IncompleteAncestryGrant")); continue; }
    const uuid = ancestrySlot + grant.id;
    const isEffect = grant.documentName === "ActiveEffect";
    const cached = data && grantedSnapshots.get(data);
    let doc = picked ?? (cached?.user === game.user ? cached?.document : null);
    if (!doc) {
      doc = isEffect ? new CONFIG.ActiveEffect.documentClass(data) : new CONFIG.Item.documentClass({
        ...data, ownership: {[game.user.id]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER}
      });
      grantedSnapshots.set(data, {user: game.user, document: doc});
    }
    if (isEffect || doc.type === EFFECT_TEMPLATE) grantedEffects.push(doc);
    else if (doc.type === "skill") {
      sources.set(uuid, doc);
      const sides = playerPick ? chosenAncestrySkillDie(grant, doc)
        : grant.type === "skill" ? grant.sides : rawDie(doc);
      grantedSkills.push({uuid, source: doc, sides});
    } else if (playerPick || !["edge", "hindrance", "power"].includes(doc.type)
      || !actor.items.some(item => item.type === doc.type && skillKey(item) === skillKey(doc))) {
      sources.set(uuid, doc);
      chosen.push({uuid, type: doc.type, slot: uuid, fixed: true, ancestryGrant: true, requireEligibility: playerPick,
        powers: draft.picks.find(pick => pick.slot === uuid)?.powers ?? []});
    }
  }
  await Promise.all([...new Map([...draft.skills.map(skill => [skill.uuid, "skill"]),
    ...chosen.flatMap(pick => [[pick.uuid, pick.type], ...(pick.powers ?? []).map(uuid => [uuid, "power"])]).filter(([uuid]) => uuid)])
  ].filter(([uuid]) => uuid && !sources.has(uuid) && !uuid.startsWith(ancestrySlot))
    .map(async ([uuid, type]) => sources.set(uuid, await resolve(uuid, type))));
  const unskilled = normalizeName(game.i18n.localize("SWADE.Unskilled"));
  const skills = new Map();
  for (const item of actor.itemTypes.skill ?? []) {
    const {swid, attribute, die, isCoreSkill} = item.system;
    if (swid === "unskilled" || swid === "unskilled-attempt" || normalizeName(item.name) === unskilled) continue;
    const key = skillKey(item);
    const before = rawDie(item);
    skills.set(key, {key, item, name: item.name, before, value: before,
      base: item.grantedBy ? before : isCoreSkill ? 4 : 0, attribute, linked: byAttribute[attribute],
      ...skillAdvancementDieLimit(limits, item, before, die.sides - Math.min(12, before), ancestrySkillChoice?.key)});
  }
  for (const {uuid, source, sides} of grantedSkills) {
    const key = skillKey(source);
    const current = skills.get(key);
    const row = current ?? {key, name: source.name, source, uuid, before: 0, base: 0, value: 0,
      attribute: source.system.attribute, linked: byAttribute[source.system.attribute],
      ...skillAdvancementDieLimit(limits, source, 0, 0, ancestrySkillChoice?.key)};
    const base = Math.max(row.base, sides);
    skills.set(key, {...row, base, value: Math.max(row.value, base), max: Math.max(row.max, base)});
  }
  for (const picked of draft.skills) {
    const source = picked.uuid && sources.get(picked.uuid);
    const current = skills.get(picked.key);
    if (picked.before !== undefined && picked.before !== (current?.before ?? 0)) continue;
    if (!current && picked.uuid?.startsWith(ancestrySlot) && (!source || skillKey(source) !== picked.key)) continue;
    if (!current && (!source || skillKey(source) !== picked.key)) { issues.push(l("Unavailable")); continue; }
    const row = current ?? {key: picked.key, name: source.name, source, uuid: picked.uuid, before: 0, base: source.system.isCoreSkill && initial ? 4 : 0,
      attribute: source.system.attribute, linked: byAttribute[source.system.attribute],
      ...skillAdvancementDieLimit(limits, source, 0, 0, ancestrySkillChoice?.key)};
    skills.set(picked.key, {...row, value: Math.max(row.base, picked.value)});
  }
  const traits = [...skills.values()].map(row => {
    const baseDie = row.item?._source.system.die ?? {sides: 0};
    const liveDie = row.item?.system.die ?? {sides: 0, modifier: row.source?.system.die.modifier};
    return {...row, cost: ancestryGrants.skillCosts?.get(row.key), baseDie, liveDie,
      displayDie: projectTraitDie(row.value, baseDie, liveDie)};
  }).sort((a, b) => a.name.localeCompare(b.name));
  if (attributes.some(row => row.value < 4 || !withinAdvancementDieLimit(row, row.value))
      || traits.some(row => row.value < (initial ? row.base : 0) || !withinAdvancementDieLimit(row, row.value))) issues.push(l("InvalidDie"));
  const changedSkills = traits.filter(row => row.value !== row.before);
  const changedAttributes = attributes.filter(row => row.value !== row.before);
  const picks = chosen.map(pick => {
    const item = sources.get(pick.uuid);
    const major = item?.system.severity === "either" ? pick.major ?? !!item.system.isMajor : !!item?.system.isMajor;
    return {...pick, item, major};
  });
  const names = rankNames();
  if (powerGrants.length) {
    const backgrounds = [
      ...(actor.itemTypes.edge ?? []).filter(edge => edge.system.isArcaneBackground).map(edge => ({key: edge.id, name: edge.name, edge})),
      ...picks.filter(pick => pick.type === "edge" && pick.item?.system.isArcaneBackground).map(pick =>
        ({key: `draft-background:${pick.slot ?? ""}:${pick.uuid}`, name: pick.item.name, pick}))
    ];
    if (backgrounds.length) {
      const byBackground = new Map(backgrounds.map(background => [background.key, background]));
      for (const grant of powerGrants) grants.push({...grant, backgrounds, rank: awardPowerRank(grant, rank)});
      const powerRules = new Map(grants.filter(grant => grant.type === "power").map(grant => [grant.slot, grant]));
      const selected = draft.picks.filter(pick => powerRules.has(pick.slot));
      await Promise.all([...new Set(selected.map(pick => pick.uuid))].map(async uuid => {
        if (!sources.has(uuid)) sources.set(uuid, await resolve(uuid, "power"));
      }));
      for (const pick of selected) {
        const item = sources.get(pick.uuid);
        const background = byBackground.get(pick.awardBackground);
        if (!background || !item || !powerAllowed(item, powerRules.get(pick.slot).rank, names)) continue;
        picks.push({...pick, type: "power", item, award: background});
      }
    }
  }
  const {slots: boostSlots, finalAttributes, finalTraits} = await applyTraitAwards({draft, awards: traitAwards,
    attributes, traits, limits, ancestrySkillChoice, resolve, issues});
  const pickedSlots = new Map(picks.filter(pick => pick.slot).map(pick => [pick.slot, pick]));
  const resolvedSlots = new Map([...grants.map(grant => ({...grant, pick: pickedSlots.get(grant.slot)})), ...boostSlots]
    .map(grant => [grant.slot, grant]));
  const applicableGrants = scheduled.flatMap(({slot}) => resolvedSlots.has(slot) ? [resolvedSlots.get(slot)] : []);
  if (applicableGrants.some(grant => isTraitAward(grant.type) ? !grant.boost : !grant.pick?.item || !fitsGrant(grant.pick.item, grant))) issues.push(l("MissingGrants"));
  if (picks.some(pick => !pick.item || pick.slot && !pick.ancestryGrant && !grants.some(grant => grant.slot === pick.slot))) issues.push(l("Unavailable"));

  const stagedItems = picks.map(pick => pick.item).filter(Boolean);
  const allItems = stagedItems.length
    ? [...actor.items, ...stagedItems, ...picks.flatMap(pick => (pick.powers ?? []).map(uuid => sources.get(uuid)).filter(Boolean))]
    : [];
  const itemKeys = new WeakMap();
  const keyOf = item => {
    if (!itemKeys.has(item)) itemKeys.set(item, skillKey(item));
    return itemKeys.get(item);
  };
  const counts = new Map();
  for (const item of allItems) {
    if (!uniqueTypes.has(item.type)) continue;
    const key = `${item.type}:${keyOf(item)}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const edgeWarnings = [];
  const skillsForRequirements = Object.fromEntries(finalTraits.map(row => [row.key, row.displayDie.sides]));
  const attributesForRequirements = Object.fromEntries(finalAttributes.map(row =>
    [row.key, row.value + Number(row.liveDie.sides) - Math.min(12, row.before)]));
  const nativeGrantReads = new Map();
  for (const pick of picks) {
    if (!pick.item) continue;
    pick.background = arcaneBackground(pick.item);
    if (!pick.background) continue;
    for (const grant of pick.item.system.grants ?? []) {
      if (grant.uuid && !nativeGrantReads.has(grant.uuid)) nativeGrantReads.set(grant.uuid, loadDocument(grant.uuid).catch(() => null));
    }
  }
  const nativePowerIds = new Set((await Promise.all([...nativeGrantReads].map(async ([uuid, read]) =>
    (await read)?.type === "power" ? uuid : null))).filter(Boolean));
  for (const pick of picks.filter(pick => pick.item)) {
    const item = pick.item;
    if (item.type === "edge" && (!pick.ancestryGrant || pick.requireEligibility)) {
      const unmet = unmetEdgeRequirements(item.system.requirements, {rank, rankNames: names, wildcard: actor.system.wildcard,
        attributes: attributesForRequirements, skills: skillsForRequirements, items: allItems, exclude: item, ancestry: actor.ancestry});
      if (unmet.length && pick.requireEligibility) issues.push(l("AncestryEdgeRequirement"));
      if (unmet.length) edgeWarnings.push({name: item.name, groups: unmet.map(group => group.map(requirement => {
        const {type, selector, value, label} = requirement;
        if (type === "attribute" || type === "skill") {
          const row = (type === "attribute" ? finalAttributes : finalTraits).find(trait => trait.key === selector);
          const name = row?.name || label || selector;
          const sides = (type === "attribute" ? attributesForRequirements : skillsForRequirements)[selector];
          return l(sides ? "TraitRequirement" : "UntrainedRequirement", {
            name, die: String(value).replace(/^d/i, ""), actual: formatTraitDie({sides})
          });
        }
        if (type === "rank") return l("RankRequirement", {required: names[rankRequirement(value, names)] ?? value, actual: names[rank]});
        if (type === "wildCard") return game.i18n.localize([true, "true", 1, "1"].includes(value) ? "SWADE.WildCard" : "SWADE.Extra");
        return label || selector;
      }))});
    }
    if (uniqueTypes.has(item.type) && counts.get(`${item.type}:${keyOf(item)}`) > 1) {
      const repeatable = item.type === "edge" && (/\bnew-powers\b/.test(keyOf(item)) || /\bmay be taken (?:multiple times|more than once)\b/i.test(item.system.description));
      if (!repeatable) issues.push(l("Duplicate", {name: item.name}));
    }
    const background = pick.background;
    if (!background) continue;
    const known = (pick.powers ?? []).map(uuid => sources.get(uuid));
    // Native item grants already provide these powers automatically.
    const grantsPower = new Set((item.system.grants ?? []).map(grant => grant.uuid).filter(Boolean));
    const grantsCount = [...grantsPower].filter(uuid => nativePowerIds.has(uuid)).length;
    pick.powerLimit = Math.max(0, background.powers - grantsCount);
    pick.known = known;
    if (!background.trait && background.configured) issues.push(l("MissingArcaneSkill", {name: item.name}));
    if (known.length !== pick.powerLimit || known.some(power => !power || !powerAllowed(power, rank, names)
      || grantsPower.has(power.uuid))) {
      issues.push(l("ChooseStartingPowers", {name: item.name, count: pick.powerLimit}));
    }
  }

  let budget, notes, type;
  if (initial) {
    const paid = picks.filter(pick => !pick.slot);
    budget = startingBudget({rules, attributes, skills: traits,
      hindrances: paid.filter(pick => pick.type === "hindrance" && pick.item).map(pick => pick.major),
      paidEdges: paid.filter(pick => pick.type === "edge").length});
    notes = l("Initial");
  } else {
    const paid = picks.filter(pick => !pick.slot);
    if (draft.mode === "edge") {
      type = 0; notes = paid[0]?.item?.name;
      if (paid.length !== 1 || paid[0]?.type !== "edge") issues.push(l("ChooseEdge"));
    }
    if (draft.mode === "attribute") {
      type = 3; notes = changedAttributes[0]?.name;
      if (changedAttributes.length !== 1 || changedAttributes[0]?.value !== changedAttributes[0]?.before + 2
          || !canAdvanceAttribute(number, nativeAdvances(actor))) issues.push(l("AttributeLimit"));
    }
    if (draft.mode === "skills") {
      type = changedSkills.length === 2 ? 2 : 1;
      notes = changedSkills.map(skill => `${skill.name} ${formatTraitDie(skill.displayDie)}`).join(", ");
      if (skillAdvanceCost(changedSkills) !== 2 || changedSkills.some(skill => traitStep(skill.value) !== traitStep(skill.before) + 1))
        issues.push(l("SkillAdvanceLimit"));
    }
    if (draft.mode === "hindrance") {
      type = 4; notes = remove?.name;
      const major = remove?.system.isMajor;
      const bank = state.history.some(entry => entry.mode === "bank" && !entry.used && nativeAdvances(actor).some(advance => advance.id === entry.id && !advance.planned));
      const reduces = draft.hindranceChoice === "reduce" && remove?.system.severity === "either";
      if (remove?.type !== "hindrance" || major && !reduces && (!game.user.isGM || !bank)) issues.push(l("HindranceAdvanceLimit"));
    }
    if (draft.mode === "bank") {
      type = 4; notes = l("BankAdvance");
      if (!game.user.isGM) issues.push(l("OwnerOnly"));
    }
    if (type === undefined) issues.push(l("ChooseAdvance"));
  }
  const warnings = [...issues];
  if (budget) {
    if (budget.remaining < 0) warnings.push(l("HindranceOverspent"));
    if (budget.remaining > 0) warnings.push(l("UnspentHindrancePoints", {count: budget.remaining}));
    if (budget.earned > rules.hindrances) warnings.push(l("HindranceOverLimit", {earned: budget.earned, cap: rules.hindrances}));
    if (budget.points < rules.hindrances) warnings.push(l("HindranceLimitWarning", {earned: budget.points, cap: rules.hindrances}));
    if (budget.attributeUsed < rules.attributes || budget.skillUsed < rules.skills) warnings.push(l("UnspentCreationPoints"));
  }
  const attention = {issues: [...new Set(warnings)], edgeWarnings};
  return {initial, number, rank, rules, attributes, traits, finalAttributes, finalTraits, picks, grants: applicableGrants, attention,
    budget, remove, notes, type, edgeWarnings, ancestrySkillLimit, ancestrySkillChoice, ancestryGrants, grantedEffects, skillBonuses,
    issues: [...new Set(issues)]};
}

export async function applyAdvance(actor, state, confirm) {
  if (!actor.isOwner) throw new Error(l("OwnerOnly"));
  const {draft} = state;
  const plan = await prepareAdvance(actor, state);
  if (confirm && !await confirm(plan)) return;
  const validDie = value => Number.isSafeInteger(value) && value >= 4 && value % 2 === 0;
  const attributes = plan.finalAttributes.filter(row => row.value !== row.before && validDie(row.value));
  const skills = plan.finalTraits.filter(row => row.value !== row.before && (validDie(row.value) || (plan.initial && row.value === 0)));
  const before = captureAdvance(actor);
  const skillUpdates = [], newSkills = [];
  let bankUsed;
  try {
    for (const row of skills) {
      if (row.item && row.value) {
        skillUpdates.push({_id: row.item.id, "system.die.sides": row.value});
      } else if (row.value) {
        const source = actorItemData(row.source);
        source.system.die = {...source.system.die, sides: row.value};
        newSkills.push(source);
      }
    }
    if (newSkills.length) {
      const items = await actor.createEmbeddedDocuments("Item", newSkills, {render: false});
      if (items.length !== newSkills.length) {
        const names = new Set(items.map(item => item.name));
        const missing = newSkills.find(source => !names.has(source.name));
        throw new Error(l("CouldNotAdd", {name: missing?.name ?? newSkills[0].name}));
      }
    }
    if (skillUpdates.length) await actor.updateEmbeddedDocuments("Item", skillUpdates, {render: false});
    const backgroundEntries = new Map();
    for (const pick of plan.picks) {
      if (!pick.item) continue;
      if (pick.award) {
        const {edge, pick: backgroundPick} = pick.award;
        if (edge && !backgroundEntries.has(edge)) backgroundEntries.set(edge, await castingEntry(actor, edge, arcaneBackground(edge)));
        await createItem(actor, powerForEntry(pick.item, backgroundEntries.get(edge ?? backgroundPick)));
        continue;
      }
      const source = actorItemData(pick.item);
      if (pick.type === "hindrance" && source.system.severity === "either") source.system.major = pick.major;
      if (pick.background?.configured) {
        // Normalize the authored values on the embedded Edge before its creation hook runs.
        source.flags[MODULE_ID].arcaneBackground = {...pick.background};
      }
      const item = await createItem(actor, source);
      if (pick.background) backgroundEntries.set(pick, await addStartingPowers(actor, item, pick));
    }
    for (const effect of plan.grantedEffects) {
      const added = await addEffectToActor(actor, effect, {authored: true});
      if (!added?.length) throw new Error(l("IncompleteAncestryGrant"));
    }
    const hindrance = draft.mode === "hindrance" && plan.remove?.type === "hindrance" ? plan.remove : null;
    const reducedHindrance = hindrance && draft.hindranceChoice === "reduce" && hindrance.system.isMajor && hindrance.system.severity === "either";
    if (hindrance) {
      if (reducedHindrance) {
        await plan.remove.update({"system.major": false}, {render: false});
      } else {
        await plan.remove.delete({render: false});
        if (plan.remove.system.isMajor) {
          const bank = state.history.find(entry => entry.mode === "bank" && !entry.used
            && nativeAdvances(actor).some(advance => advance.id === entry.id && !advance.planned));
          if (bank && game.user.isGM) {
            bank.used = true;
            bankUsed = bank.id;
          }
        }
      }
    }
    if (plan.initial) {
      const removedSkills = skills.filter(row => row.item && !row.value).map(row => row.item.toObject());
      if (removedSkills.length) {
        await actor.deleteEmbeddedDocuments("Item", removedSkills.map(item => item._id), {render: false});
      }
    }
    const after = captureAdvance(actor);
    for (const trait of attributes) after.attributes[trait.key] = trait.value;
    const undo = [advancementUndo(before, after), ...(plan.initial ? (draft.ancestryEdits ?? []).toReversed() : [])];
    const added = new Set(undo.flatMap(record => record.Item.added));
    const items = actor.items.filter(item => added.has(item.id) && uniqueTypes.has(item.type)).map(advanceItemReference);
    const awards = plan.grants.flatMap(({note, boost, pick}) => boost || note && pick?.item
      ? [{note, boost, name: boost?.name ?? pick.item.name}] : []);
    const tracked = {items, undo, awards, gmNote: draft.gmNote ?? "", previousSkillChoice: state.ancestrySkillChoice ?? null};
    if (plan.attention.issues.length || plan.attention.edgeWarnings.length) tracked.attention = plan.attention;
    if (plan.initial) {
      state.initial = {...tracked, ancestry: actor.ancestry?.name ?? "",
        ancestryOptions: plan.ancestryGrants.choices.filter(choice => choice.selected).map(choice => choice.options.find(option => option.id === choice.selected)?.name
          || l("AncestryOption", {number: choice.options.findIndex(option => option.id === choice.selected) + 1})),
        attributes: plan.finalAttributes.map(row => `${row.name} ${formatTraitDie(row.displayDie)}`),
        skills: plan.finalTraits.filter(row => row.value).map(row => `${row.name} ${formatTraitDie(row.displayDie)}`)};
      if (actor.ancestry) state.ancestryGrants = {ancestry: actor.ancestry.id,
        selected: draft.ancestryGrants?.ancestry === actor.ancestry.id ? draft.ancestryGrants.selected ?? {} : {},
        skillBonuses: plan.skillBonuses};
    } else {
      const changes = [...attributes.map(row => ({...row, kind: "attribute"})),
        ...skills.map(row => ({...row, kind: "skill"}))].map(row => ({kind: row.kind, name: row.name,
        before: row.before ? formatTraitDie(projectTraitDie(row.before, row.baseDie, row.liveDie)) : null,
        after: formatTraitDie(row.displayDie)}));
      state.history.push({...tracked, id: draft.id, number: plan.number, mode: draft.mode, notes: plan.notes,
        changes, ...(hindrance ? {reducedHindrance} : {}),
        ...(bankUsed ? {bankUsed} : {})});
    }
    if (plan.ancestrySkillChoice && skills.some(row =>
      row.key === plan.ancestrySkillChoice.key && row.anyOneMax > row.normalMax && row.value > row.normalMax)) {
      state.ancestrySkillChoice = plan.ancestrySkillChoice;
    }
    state.draft = null;
    const update = {[advancementPath]: state};
    for (const trait of attributes) update[`system.attributes.${trait.key}.die.sides`] = trait.value;
    if (!plan.initial) {
      update["system.advances.list"] = updateNativeHistory(actor, draft, plan.type ?? 4, plan.notes ?? "", plan.rank);
      update["system.advances.mode"] = "expanded";
    }
    await actor.update(update);
  } catch (error) {
    await recoverAdvance(actor, before);
    throw error;
  }
}

export async function recoverAdvance(actor, before) {
  await revertAdvanceChanges(actor, advancementUndo(before, captureAdvance(actor)), {force: true})
    .catch(error => { console.error(MODULE_ID, error); ui.notifications.error(l("RecoveryFailed")); });
}

function initialAncestrySkills(actor, saved, records) {
  const ancestry = actor.ancestry;
  const removesAncestry = ancestry && records.some(record => record.Item.added.includes(ancestry.id));
  if (!ancestry || (!removesAncestry && ancestry.id !== saved?.ancestry)) return {};
  const selection = saved?.ancestry === ancestry.id ? saved : undefined;
  const {active} = ancestryGrantSelection(ancestry.getFlag(MODULE_ID, "advancementGrants"), selection?.selected);
  const grants = new Map((selection?.skillBonuses ?? []).map(skill => [skill.key, {sides: 6, baseline: 4}]));
  for (const grant of active) {
    if (grant.type !== "skill" || !grant.skill?.key) continue;
    const source = grant.skill.source?.system;
    if (grant.sides > (grants.get(grant.skill.key)?.sides ?? 0)) {
      grants.set(grant.skill.key, {sides: grant.sides, baseline: source?.isCoreSkill ? source.die?.sides : undefined});
    }
  }
  return {ancestrySkillDice: new Map([...grants].map(([key, grant]) => [key, grant.sides])),
    ancestrySkillBaselines: removesAncestry ? grants : undefined};
}

export async function removeAdvance(actor, id, confirm) {
  if (!actor.isOwner) throw new Error(l("OwnerOnly"));
  const flag = structuredClone(actor.getFlag(MODULE_ID, advancementFlag));
  const state = readAdvancement(actor), native = structuredClone(advanceHistory(actor));
  if (!state.initial && native.length) state.initial = {existing: true};
  const removal = removeAdvancePlan(state, native, id);
  if (!removal || !await confirm(removal, state)) return;
  if (!foundry.utils.equals(flag, actor.getFlag(MODULE_ID, advancementFlag)) ||
      !foundry.utils.equals(native, advanceHistory(actor))) throw new Error(l("AdvanceHistoryChanged"));
  const before = captureAdvance(actor);
  let conflicts = false;
  try {
    for (const entry of removal.applied) {
      const initial = removal.initial && entry === state.initial;
      const records = entry.undo ?? [legacyAdvanceUndo(actor, entry, initial)];
      const {ancestrySkillDice, ancestrySkillBaselines} = initial && !entry.existing
        ? initialAncestrySkills(actor, state.ancestryGrants, records) : {};
      for (const [index, record] of records.entries()) {
        const changes = index === 0 ? withAncestrySkillBaselines(actor, record, ancestrySkillBaselines) : record;
        conflicts = await revertAdvanceChanges(actor, changes, {ancestrySkillDice: index === 0 ? ancestrySkillDice : undefined}) || conflicts;
      }
    }
    state.history = state.history.filter(entry => !removal.ids.has(entry.id));
    for (const entry of state.history) if (removal.bankUses.includes(entry.id)) entry.used = false;
    state.draft = null;
    if (removal.initial) {
      state.initial = null;
      state.ancestryGrants = null;
    }
    if (removal.initial || removal.previousSkillChoice !== undefined) state.ancestrySkillChoice = removal.previousSkillChoice ?? null;
    const update = {[advancementPath]: state, "system.advances.list": removal.remaining, "system.advances.mode": "expanded"};
    for (const key of [...removal.ids, ...(removal.initial ? [initialHistoryId] : [])]) {
      if (!Object.hasOwn(state.gmNotes ?? {}, key)) continue;
      delete state.gmNotes[key];
      state.gmNotes[`-=${key}`] = null;
    }
    await actor.update(update);
  } catch (error) {
    await recoverAdvance(actor, before);
    console.error(MODULE_ID, error);
    throw new Error(l("CouldNotRemoveAdvance"));
  }
  if (conflicts) ui.notifications.warn(l("AdvanceRevertConflicts"));
}

export async function createItem(actor, data) {
  const [item] = await actor.createEmbeddedDocuments("Item", [data], {render: false});
  if (!item) throw new Error(l("CouldNotAdd", {name: data.name}));
  return item;
}

async function castingEntry(actor, edge, background) {
  const api = game.modules.get(powersId)?.api;
  const entry = await api?.ensureArcaneBackground?.(edge);
  const arcane = entry?.arcane ?? (background.configured ? background.entryName : background.trait || background.entryName);
  if (!api?.ensureArcaneBackground && !background.noPowerPoints && !Object.hasOwn(actor._source.system.powerPoints ?? {}, arcane)) {
    await actor.update({system: {powerPoints: {[arcane]: {value: background.powerPoints, max: background.powerPoints}}}}, {render: false});
  }
  return {arcane: arcane === "general" ? "" : arcane, trait: entry?.trait || background.trait};
}

function powerForEntry(power, {arcane, trait}) {
  const data = actorItemData(power);
  data.system.arcane = arcane;
  data.system.actions = {...data.system.actions, trait};
  return data;
}

async function addStartingPowers(actor, edge, pick) {
  const entry = await castingEntry(actor, edge, pick.background);
  const granted = actor.itemTypes.power.filter(power => power.grantedBy?.id === edge.id);
  if (granted.length) await actor.updateEmbeddedDocuments("Item", granted.map(power =>
    ({_id: power.id, "system.arcane": entry.arcane, "system.actions.trait": entry.trait})), {render: false});
  for (const power of pick.known) {
    if (!power) continue;
    await createItem(actor, powerForEntry(power, entry));
  }
  return entry;
}
