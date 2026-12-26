import {boundedRead} from "./bestiary-catalog.mjs";
import {isBasicSwadePack, preferredBookRows, visibleBrowserEffect} from "./compendium-sources.mjs";
import {browserIndexFields, EFFECT_TEMPLATE, itemFacets, typeMatches} from "./item-browser-data.mjs";
import {PACK_ID} from "./skills.mjs";

const TEMPLATES = "swade-better-templates";
const EFFECTS = "swade-better-effects";
const jobs = new WeakMap();
const projectedPacks = new WeakMap();
const packRevisions = new WeakMap();
const reusableKinds = new Set(["ancestry", "edge", "hindrance", "power", "skill"]);
const yieldToUI = () => new Promise(resolve => setTimeout(resolve, 0));

export function invalidateItemCatalogPack(pack) {
  projectedPacks.delete(pack);
  packRevisions.set(pack, (packRevisions.get(pack) ?? 0) + 1);
}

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
    rankNames: kind === "edge" || kind === "power" ? CONFIG.SWADE.ranks.map(key => game.i18n.localize(key)) : undefined,
    weightUnit: kind === "gear" ? game.settings.get("swade", "weightUnit") : undefined, normalizeFlags: effects?.normalizeFlags};
  const add = (source, sourceName, record, uuid, origin, output = rows) => {
    const facets = itemFacets(record, kind, context);
    const status = source === "conditions";
    const dragType = status ? null : kind === "effect" && record.type !== EFFECT_TEMPLATE ? "ActiveEffect" : "Item";
    output.push({source, sourceName, type: record.type, name: record.name, img: record.img, uuid, origin, facets, status, dragType});
  };
  const collect = (record, uuid, source, name, output = rows) => {
    if (kind === "effect") effectRows(record, uuid, (effect, effectUuid, origin) => add(source, name, effect, effectUuid, origin, output));
    else if (typeMatches(record, kind)) add(source, name, record, uuid, undefined, output);
  };
  const visible = doc => doc.testUserPermission(game.user, "OBSERVER");
  let processed = 0;
  for (const item of kind === "skill" ? [] : game.items) {
    if (++processed % 256 === 0) {
      await yieldToUI();
      if (!active()) return {rows, tiers};
    }
    if ((kind === "effect" || typeMatches(item, kind)) && visible(item)) collect(item, item.uuid, "world", world);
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
      const cacheable = reusableKinds.has(kind);
      const revision = packRevisions.get(pack);
      const cached = cacheable && projectedPacks.get(pack)?.get(kind);
      const user = game.user;
      const language = game.i18n?.lang;
      if (cached && cached.user === user && cached.language === language && cached.normalizeFlags === context.normalizeFlags
        && cached.index === pack.index && cached.title === pack.title) {
        for (const row of cached.rows) rows.push(row);
        return;
      }
      let index;
      let complete = true;
      try { index = await readIndex(pack, kind); }
      catch (error) {
        if (!active()) return;
        complete = false;
        onError(pack, error);
        index = pack.index;
      }
      if (!active() || !index) return;
      const output = cacheable ? [] : rows;
      try {
        let processed = 0;
        for (const entry of index.values()) {
          if (++processed % 256 === 0) {
            await yieldToUI();
            if (!active()) return;
          }
          if (kind !== "effect" && !typeMatches(entry, kind)) continue;
          collect(entry, entry.uuid ?? pack.getUuid(entry._id), pack.collection, pack.title, output);
        }
        if (cacheable && complete && packRevisions.get(pack) === revision) {
          const byKind = projectedPacks.get(pack) ?? new Map();
          byKind.set(kind, {rows: output, index: pack.index, user, language, title: pack.title, normalizeFlags: context.normalizeFlags});
          projectedPacks.set(pack, byKind);
        }
      } catch (error) { if (active()) onError(pack, error); }
      if (cacheable) for (const row of output) rows.push(row);
    }));
    if (i + 4 < packs.length) await yieldToUI();
  }
  return {rows: preferredBookRows(rows, kind), tiers};
}
