import {boundedRead} from "./bestiary-catalog.mjs";
import {isBasicSwadePack, visibleBrowserEffect} from "./compendium-sources.mjs";
import {browserIndexFields, EFFECT_TEMPLATE, itemFacets, typeMatches} from "./item-browser-data.mjs";
import {PACK_ID} from "./skills.mjs";

const TEMPLATES = "swade-better-templates";
const EFFECTS = "swade-better-effects";
const jobs = new WeakMap();
const yieldToUI = () => new Promise(resolve => setTimeout(resolve, 0));

export function browserSources() {
  return game.packs.filter(pack => pack.documentName === "Item" && pack.testUserPermission(game.user, "OBSERVER")
    && !isBasicSwadePack(pack) && pack.collection !== "world.better-setting-modifiers");
}

function readIndex(pack, kind) {
  const pending = jobs.get(pack) ?? new Map();
  if (!pending.has(kind)) {
    pending.set(kind, boundedRead(() => pack.getIndex({fields: browserIndexFields(kind)}))
      .finally(() => pending.delete(kind)));
    jobs.set(pack, pending);
  }
  return pending.get(kind);
}

function effectRows(record, uuid, add) {
  const flags = record.flags ?? {};
  if (flags[EFFECTS]?.scratch || flags[TEMPLATES]?.scratch || !visibleBrowserEffect(record)) return;
  if (record.type === EFFECT_TEMPLATE) {
    const tags = [record.flags?.[EFFECTS]?.tags ?? []].flat();
    for (const effect of record.effects ?? []) {
      if (visibleBrowserEffect(effect)) tags.push(...[effect.flags?.[EFFECTS]?.tags ?? []].flat(), ...(effect.statuses ?? []));
    }
    add({name: record.name, img: record.img, type: EFFECT_TEMPLATE, flags: {[EFFECTS]: {tags}}}, uuid);
  } else {
    for (const effect of record.effects ?? []) {
      if (effect.type === "modifier" || !visibleBrowserEffect(effect)) continue;
      add(effect, `${uuid}.ActiveEffect.${effect.id ?? effect._id}`, record.name);
    }
  }
}

export async function loadItemCatalog(kind, {world, conditions, active, onError}) {
  const rows = [];
  const effects = game.modules.get(EFFECTS)?.api;
  const tiers = kind === "gear" ? game.modules.get("swade-better-money")?.api?.purchaseEconomy?.().tiers ?? [] : [];
  const context = {tiers, bulkValue: game.modules.get("swade-grid-inventory")?.api?.bulkValue,
    reachFromFlags: game.modules.get("swade-better-combat")?.api?.reachFromFlags,
    weightUnit: kind === "gear" ? game.settings.get("swade", "weightUnit") : undefined, normalizeFlags: effects?.normalizeFlags};
  const add = (source, sourceName, record, uuid, origin) => {
    const facets = itemFacets(record, kind, context);
    const status = source === "conditions";
    const dragType = status ? null : kind === "effect" && record.type !== EFFECT_TEMPLATE ? "ActiveEffect" : "Item";
    rows.push({source, sourceName, name: record.name, img: record.img, uuid, origin, facets, status, dragType});
  };
  const collect = (record, uuid, source, name) => {
    if (kind === "effect") effectRows(record, uuid, (effect, effectUuid, origin) => add(source, name, effect, effectUuid, origin));
    else if (typeMatches(record, kind)) add(source, name, record, uuid);
  };
  const visible = doc => doc.testUserPermission(game.user, "OBSERVER");
  let processed = 0;
  for (const item of kind === "skill" ? [] : game.items) {
    if (++processed % 256 === 0) {
      await yieldToUI();
      if (!active()) return {rows, tiers};
    }
    if (visible(item)) collect(item, item.uuid, "world", world);
  }
  if (kind === "effect") {
    for (const status of CONFIG.statusEffects) add("conditions", conditions, {
      name: game.i18n.localize(status.name ?? status.label), img: status.img,
      statuses: [status.id, ...(status.statuses ?? [])], flags: status.flags
    }, status.id);
    const isTracker = game.modules.get("swade-better-powers")?.api?.isDurationTracker;
    processed = 0;
    for (const actor of game.actors) {
      if (++processed % 32 === 0) {
        await yieldToUI();
        if (!active()) return {rows, tiers};
      }
      if (!visible(actor)) continue;
      for (const effect of actor.effects) {
        const flags = effect.flags?.[TEMPLATES];
        if (effect.type === "modifier" || isTracker?.(effect) || flags?.regionUuid || !visibleBrowserEffect(effect)) continue;
        add("world", world, effect, effect.uuid, actor.name);
      }
      for (const item of actor.items) collect(item, item.uuid, "world", world);
    }
  }
  const packs = browserSources().filter(pack => kind === "skill" ? pack.collection === PACK_ID
    : kind === "effect" || !pack.indexed || pack.index.some(entry =>
      kind === "gear" ? typeMatches(entry, kind) : entry.type === kind || !entry.type));
  // Render the window before starting I/O. Each batch gives the UI and other
  // browsers an opportunity to run, and closing the window stops new reads.
  for (let i = 0; i < packs.length && active(); i += 4) {
    await Promise.all(packs.slice(i, i + 4).map(async pack => {
      let index;
      try { index = await readIndex(pack, kind); }
      catch (error) {
        if (!active()) return;
        onError(pack, error);
        index = pack.index;
      }
      if (!active() || !index) return;
      try {
        let processed = 0;
        for (const entry of index.values()) {
          if (++processed % 256 === 0) {
            await yieldToUI();
            if (!active()) return;
          }
          if (kind !== "effect" && !typeMatches(entry, kind)) continue;
          collect(entry, entry.uuid ?? pack.getUuid(entry._id), pack.collection, pack.title);
        }
      } catch (error) { if (active()) onError(pack, error); }
    }));
    await yieldToUI();
  }
  return {rows, tiers};
}
