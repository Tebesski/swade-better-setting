import {MODULE_ID, normalizeName, skillData} from "./skills.mjs";
import {inSetting} from "./setting-availability.mjs";
import {advancementRules, advancementLabel as l, grantSlots} from "./advancement-settings.mjs";
import {arcaneBackground} from "./arcane-backgrounds.mjs";
import {canAdvanceAttribute, fitsGrant, formatTraitDie, projectTraitDie, rankAt, rankRequirement, skillAdvanceCost, skillKey, startingBudget, traitStep, unmetEdgeRequirements} from "./advancement-rules.mjs";

export const advancementFlag = "characterAdvancement";
const statePath = `flags.${MODULE_ID}.${advancementFlag}`;
const powersId = "swade-better-powers";
const ownedBackgroundSlot = "owned-background-";
const tasks = new WeakMap();

export function queueAdvancement(actor, job) {
  const task = (tasks.get(actor) ?? Promise.resolve()).catch(() => {}).then(job);
  tasks.set(actor, task);
  return task.finally(() => { if (tasks.get(actor) === task) tasks.delete(actor); });
}

export const nativeAdvances = actor => actor._source.system.advances.list ?? [];
export const completedAdvances = actor => Number(actor.system.advances.value) || 0;
export const newDraft = (id, initial = false) => ({id, initial, mode: initial ? "initial" : "edge",
  attributes: {}, skills: [], picks: [], hindrance: "", hindranceChoice: ""});

export function readAdvancement(actor) {
  const state = structuredClone(actor.getFlag(MODULE_ID, advancementFlag) ?? {});
  state.history ??= [];
  if (!state.initial && !state.draft && !completedAdvances(actor)) state.draft = newDraft("initial", true);
  return state;
}

export function writeAdvancement(actor, state, options) {
  if (!actor.isOwner) throw new Error(l("OwnerOnly"));
  return actor.update({[statePath]: state}, options);
}

export async function resolveChoice(uuid, type, {preview = false} = {}) {
  if (!uuid || !inSetting(uuid) && !(preview && game.user.isGM)) return null;
  const doc = await foundry.utils.fromUuid(uuid);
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
export const powerAllowed = (power, rank) => rankRequirement(power.system?.rank ?? power.facets?.rank, rankNames()) <= rank;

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

export async function prepareAdvance(actor, state) {
  const {draft} = state, rules = advancementRules();
  const initial = draft.initial;
  const number = initial ? 0 : completedAdvances(actor) + 1;
  const rank = rankAt(number), grants = grantSlots(rules, initial), issues = [];
  const rawActor = actor._source.system;
  const limits = actor.ancestry?.flags?.[MODULE_ID]?.advancementLimits ?? {};
  const ancestryRanges = actor.ancestry?.flags?.[MODULE_ID]?.ancestryForge?.ranges ?? {};
  const attributes = Object.entries(CONFIG.SWADE.attributes).map(([key, data]) => {
    const baseDie = rawActor.attributes[key].die;
    const liveDie = actor.system.attributes[key].die;
    const before = Number(baseDie.sides);
    const savedBefore = draft.attributeBaselines?.[key];
    const value = savedBefore === undefined || savedBefore === before ? draft.attributes?.[key] ?? before : before;
    const bonus = Number(liveDie.sides) - Math.min(12, before);
    const max = (Number(limits[key]) || Number(ancestryRanges[key]?.max) || rawActor.attributes[key].die.max || 12) - Math.max(0, bonus);
    return {key, name: game.i18n.localize(data.long), before, value, effective: value + bonus,
      displayDie: projectTraitDie(value, baseDie, liveDie), max: Math.max(before, max)};
  });
  const byAttribute = Object.fromEntries(attributes.map(data => [data.key, data.effective]));
  const remove = actor.items.get(draft.hindrance);
  const chosen = draft.picks.filter(pick => !pick.slot?.startsWith(ownedBackgroundSlot)
    && !grants.some(grant => grant.slot === pick.slot && grant.uuid));
  for (const grant of grants.filter(grant => grant.uuid)) chosen.push({
    uuid: grant.uuid, type: grant.type, slot: grant.slot, fixed: true,
    powers: draft.picks.find(pick => pick.slot === grant.slot && pick.uuid === grant.uuid)?.powers ?? [],
    major: draft.picks.find(pick => pick.slot === grant.slot && pick.uuid === grant.uuid)?.major
  });
  const sources = new Map();
  await Promise.all([...new Map([...draft.skills.map(skill => [skill.uuid, "skill"]),
    ...chosen.flatMap(pick => [[pick.uuid, pick.type], ...(pick.powers ?? []).map(uuid => [uuid, "power"])]).filter(([uuid]) => uuid)])
  ].map(async ([uuid, type]) => sources.set(uuid, await resolveDraftChoice(draft, uuid, type))));
  const unskilled = normalizeName(game.i18n.localize("SWADE.Unskilled"));
  const skills = new Map((actor.itemTypes.skill ?? []).filter(item =>
    !["unskilled", "unskilled-attempt"].includes(item.system.swid) && normalizeName(item.name) !== unskilled).map(item => [skillKey(item), {
    key: skillKey(item), item, name: item.name, before: rawDie(item), value: rawDie(item),
    base: item.grantedBy ? rawDie(item) : item.system.isCoreSkill ? 4 : 0, attribute: item.system.attribute,
    linked: byAttribute[item.system.attribute], max: Math.max(rawDie(item),
      (Number(limits.skills) || 12) - Math.max(0, item.system.die.sides - Math.min(12, rawDie(item))))
  }]));
  for (const picked of draft.skills) {
    const source = picked.uuid && sources.get(picked.uuid);
    const current = skills.get(picked.key);
    if (picked.before !== undefined && picked.before !== (current?.before ?? 0)) continue;
    if (!current && (!source || skillKey(source) !== picked.key)) { issues.push(l("Unavailable")); continue; }
    const row = current ?? {key: picked.key, name: source.name, source, uuid: picked.uuid, before: 0, base: source.system.isCoreSkill && initial ? 4 : 0,
      attribute: source.system.attribute, linked: byAttribute[source.system.attribute], max: Number(limits.skills) || 12};
    skills.set(picked.key, {...row, value: picked.value});
  }
  const traits = [...skills.values()].map(row => ({
    ...row,
    displayDie: projectTraitDie(row.value, row.item?._source.system.die ?? {sides: 0},
      row.item?.system.die ?? {sides: 0, modifier: row.source?.system.die.modifier})
  })).sort((a, b) => a.name.localeCompare(b.name));
  if (attributes.some(row => row.value < 4 || row.value > row.max || row.value % 2)
      || traits.some(row => row.value < row.base && initial || row.value > row.max || row.value % 2)) issues.push(l("InvalidDie"));
  const changedSkills = traits.filter(row => row.value !== row.before);
  const changedAttributes = attributes.filter(row => row.value !== row.before);
  const picks = chosen.map(pick => {
    const item = sources.get(pick.uuid);
    const major = item?.system.severity === "either" ? pick.major ?? !!item.system.isMajor : !!item?.system.isMajor;
    return {...pick, item, major};
  });
  const applicableGrants = grants.map(grant => ({...grant, pick: picks.find(pick => pick.slot === grant.slot)}));
  if (applicableGrants.some(grant => !grant.pick?.item || !fitsGrant(grant.pick.item, grant))) issues.push(l("MissingGrants"));
  if (picks.some(pick => !pick.item || pick.slot && !grants.some(grant => grant.slot === pick.slot))) issues.push(l("Unavailable"));

  const stagedItems = picks.map(pick => pick.item).filter(Boolean);
  const allItems = [...actor.items, ...stagedItems, ...picks.flatMap(pick => (pick.powers ?? []).map(uuid => sources.get(uuid)).filter(Boolean))];
  const edgeWarnings = [];
  const names = rankNames();
  const skillsForRequirements = Object.fromEntries(traits.map(row => [row.key, row.displayDie.sides]));
  for (const pick of picks.filter(pick => pick.item)) {
    const item = pick.item;
    if (item.type === "edge") {
      const requirementItems = allItems.filter(candidate => candidate !== item);
      const unmet = unmetEdgeRequirements(item.system.requirements, {rank, rankNames: names, wildcard: actor.system.wildcard,
        attributes: byAttribute, skills: skillsForRequirements, items: requirementItems, ancestry: actor.ancestry});
      if (unmet.length) edgeWarnings.push({name: item.name, groups: unmet.map(group => group.map(requirement => {
        const {type, selector, value, label} = requirement;
        if (type === "attribute" || type === "skill") {
          const row = (type === "attribute" ? attributes : traits).find(trait => trait.key === selector);
          const name = row?.name || label || selector;
          const sides = (type === "attribute" ? byAttribute : skillsForRequirements)[selector];
          return l(sides ? "TraitRequirement" : "UntrainedRequirement", {
            name, die: String(value).replace(/^d/i, ""), actual: formatTraitDie({sides})
          });
        }
        if (type === "rank") return l("RankRequirement", {required: names[rankRequirement(value, names)] ?? value, actual: names[rank]});
        if (type === "wildCard") return game.i18n.localize([true, "true", 1, "1"].includes(value) ? "SWADE.WildCard" : "SWADE.Extra");
        return label || selector;
      }))});
    }
    const duplicate = allItems.filter(candidate => candidate.type === item.type && skillKey(candidate) === skillKey(item));
    const repeatable = item.type === "edge" && (/\bnew-powers\b/.test(skillKey(item)) || /\bmay be taken (?:multiple times|more than once)\b/i.test(item.system.description));
    if (duplicate.length > 1 && !repeatable) issues.push(l("Duplicate", {name: item.name}));
    const background = arcaneBackground(item);
    if (!background) continue;
    const known = (pick.powers ?? []).map(uuid => sources.get(uuid));
    // Native item grants already provide these powers automatically.
    const grantsPower = new Set((item.system.grants ?? []).map(grant => grant.uuid).filter(Boolean));
    const grantedPowers = await Promise.all([...grantsPower].map(uuid => foundry.utils.fromUuid(uuid).catch(() => null)));
    const grantsCount = grantedPowers.filter(doc => doc?.type === "power").length;
    pick.background = background;
    pick.powerLimit = Math.max(0, background.powers - grantsCount);
    pick.known = known;
    if (!background.trait && background.configured) issues.push(l("MissingArcaneSkill", {name: item.name}));
    if (known.length !== pick.powerLimit || known.some(power => !power || !powerAllowed(power, rank)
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
  return {initial, number, rank, rules, attributes, traits, changedAttributes, changedSkills, picks, grants: applicableGrants,
    budget, remove, notes, type, edgeWarnings, issues: [...new Set(issues)]};
}

export async function applyAdvance(actor, state, confirm) {
  if (!actor.isOwner) throw new Error(l("OwnerOnly"));
  const {draft} = state;
  const plan = await prepareAdvance(actor, state);
  if (plan.issues.length) throw new Error(plan.issues[0]);
  if (plan.budget?.remaining < 0) throw new Error(l("HindranceOverspent"));
  if (plan.edgeWarnings.length && !confirm) throw new Error(l("EdgeRequirementConfirm"));
  if (confirm && !await confirm(plan)) return;
  const created = [];
  const poolsBefore = new Set(Object.keys(actor._source.system.powerPoints ?? {}));
  const initializedPools = new Set();
  const add = async data => {
    const item = await createItem(actor, data);
    created.push(item.id);
    return item;
  };
  const skillUpdates = [], skillUndo = [];
  let hindranceUndo, deletedHindrance;
  try {
    for (const row of plan.changedSkills) {
      if (row.item && row.value) {
        skillUpdates.push({_id: row.item.id, "system.die.sides": row.value});
        skillUndo.push({_id: row.item.id, "system.die.sides": row.before});
      } else if (row.value) {
        const source = actorItemData(row.source);
        source.system.die = {...source.system.die, sides: row.value};
        await add(source);
      }
    }
    if (skillUpdates.length) await actor.updateEmbeddedDocuments("Item", skillUpdates, {render: false});
    for (const pick of plan.picks) {
      const source = actorItemData(pick.item);
      if (pick.type === "hindrance" && source.system.severity === "either") source.system.major = pick.major;
      if (pick.background?.configured) {
        // Normalize the authored values on the embedded Edge before its creation hook runs.
        source.flags[MODULE_ID].arcaneBackground = {...pick.background};
      }
      const item = await add(source);
      if (pick.background) await addStartingPowers(actor, item, pick, add, initializedPools);
    }
    if (draft.mode === "hindrance") {
      if (draft.hindranceChoice === "reduce" && plan.remove.system.isMajor && plan.remove.system.severity === "either") {
        hindranceUndo = {_id: plan.remove.id, "system.major": true};
        await plan.remove.update({"system.major": false}, {render: false});
      } else {
        deletedHindrance = [plan.remove, ...actor.items.filter(item => item.grantedBy?.id === plan.remove.id)].map(item => item.toObject());
        await plan.remove.delete({render: false});
      }
    }
    if (plan.initial) {
      const removedSkills = plan.changedSkills.filter(row => row.item && !row.value).map(row => row.item.toObject());
      if (removedSkills.length) {
        deletedHindrance = removedSkills;
        await actor.deleteEmbeddedDocuments("Item", removedSkills.map(item => item._id), {render: false});
      }
      state.initial = {ancestry: actor.ancestry?.name ?? "",
        attributes: plan.attributes.map(row => `${row.name} ${formatTraitDie(row.displayDie)}`),
        skills: plan.traits.filter(row => row.value).map(row => `${row.name} ${formatTraitDie(row.displayDie)}`),
        picks: plan.picks.map(pick => pick.item.name)};
    } else {
      if (draft.mode === "hindrance" && deletedHindrance && plan.remove.system.isMajor) {
        state.history.find(entry => entry.mode === "bank" && !entry.used
          && nativeAdvances(actor).some(advance => advance.id === entry.id && !advance.planned)).used = true;
      }
      state.history.push({id: draft.id, number: plan.number, mode: draft.mode, notes: plan.notes,
        picks: plan.picks.map(pick => pick.item.name)});
    }
    state.draft = null;
    const update = {[statePath]: state};
    for (const trait of plan.changedAttributes) update[`system.attributes.${trait.key}.die.sides`] = trait.value;
    if (!plan.initial) {
      update["system.advances.list"] = updateNativeHistory(actor, draft, plan.type, plan.notes, plan.rank);
      update["system.advances.mode"] = "expanded";
    }
    await actor.update(update);
  } catch (error) {
    const recover = async () => {
      const added = created.filter(id => actor.items.has(id));
      if (added.length) await actor.deleteEmbeddedDocuments("Item", added, {render: false});
      if (deletedHindrance) await actor.createEmbeddedDocuments("Item", deletedHindrance.filter(item => !actor.items.has(item._id)), {keepId: true, render: false});
      if (hindranceUndo) skillUndo.push(hindranceUndo);
      if (skillUndo.length) await actor.updateEmbeddedDocuments("Item", skillUndo, {render: false});
      const entries = actor.flags?.[powersId]?.spellcastingEntries ?? {};
      const removed = new Set(created);
      const updates = {};
      for (const [id, entry] of Object.entries(entries)) {
        if (!entry.sources?.some(source => removed.has(source))) continue;
        const sources = entry.sources.filter(source => !removed.has(source));
        if (!sources.length && !actor.itemTypes.power.some(power => power.system.arcane === entry.arcane)) {
          updates[`flags.${powersId}.spellcastingEntries.-=${id}`] = null;
          initializedPools.add(entry.arcane);
        } else updates[`flags.${powersId}.spellcastingEntries.${id}.sources`] = sources;
      }
      const pools = [...initializedPools].filter(name => name !== "general" && !poolsBefore.has(name)
        && !actor.itemTypes.power.some(power => power.system.arcane === name));
      if (pools.length) updates.system = {powerPoints: Object.fromEntries(pools.map(name => [`-=${name}`, null]))};
      if (Object.keys(updates).length) await actor.update(updates, {render: false});
    };
    await recover().catch(recoveryError => { console.error(MODULE_ID, recoveryError); ui.notifications.error(l("RecoveryFailed")); });
    throw error;
  }
}

export async function createItem(actor, data) {
  const [item] = await actor.createEmbeddedDocuments("Item", [data], {render: false});
  if (!item) throw new Error(l("CouldNotAdd", {name: data.name}));
  return item;
}

async function addStartingPowers(actor, edge, pick, add, initializedPools) {
  const api = game.modules.get(powersId)?.api;
  const entry = await api?.ensureArcaneBackground?.(edge);
  const background = pick.background;
  const arcane = entry?.arcane ?? (background.configured ? background.entryName : background.trait || background.entryName);
  if (!api?.ensureArcaneBackground && !background.noPowerPoints && !Object.hasOwn(actor._source.system.powerPoints ?? {}, arcane)) {
    await actor.update({system: {powerPoints: {[arcane]: {value: background.powerPoints, max: background.powerPoints}}}}, {render: false});
    initializedPools.add(arcane);
  }
  const trait = entry?.trait || background.trait;
  const name = arcane === "general" ? "" : arcane;
  const granted = actor.itemTypes.power.filter(power => power.grantedBy?.id === edge.id);
  if (granted.length) await actor.updateEmbeddedDocuments("Item", granted.map(power =>
    ({_id: power.id, "system.arcane": name, "system.actions.trait": trait})), {render: false});
  for (const power of pick.known) {
    const data = actorItemData(power);
    data.system.arcane = name;
    data.system.actions = {...data.system.actions, trait};
    await add(data);
  }
}
