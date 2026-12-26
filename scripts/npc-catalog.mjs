import {t as sbsI18n} from "./i18n.mjs";
import {EFFECTS} from "./npc-data.mjs";
import {MODULE_ID, normalizeName, skillData, slug} from "./skills.mjs";
import {boundedRead} from "./bestiary-catalog.mjs";
import {isBasicSwadePack, preferredBookRows} from "./compendium-sources.mjs";
import {excludedSettingItems} from "./setting-availability.mjs";

async function readPacks(packs, read) {
  const rows = [];
  for (let i = 0; i < packs.length; i += 4) {
    const batch = await Promise.all(packs.slice(i, i + 4).map(read));
    rows.push(...batch);
  }
  return rows.flat();
}

export function copyItem(item) {
  const data = skillData(item);
  data._id = foundry.utils.randomID();
  data.system.swid ||= slug(data.name);
  if (item.inCompendium) data._stats = {compendiumSource: item.uuid};
  return data;
}

export async function itemChoices(type, {generate = false} = {}) {
  const categorized = ["edge", "weapon", "armor"].includes(type);
  const fields = categorized ? ["system.category"] : generate ? ["system.rank", "system.pp", "system.innate", "system.damage",
    "system.trapping", "system.swid", `flags.${EFFECTS}.tags`] : [];
  const entry = (item, key, detail, source) => {
    const label = categorized ? game.i18n.localize(item.system?.category?.trim() || sbsI18n("swade-better-setting.UI.Uncategorized_8d40d123b2")) : "";
    return {key, source, name: item.name, img: item.img, detail, label, category: normalizeName(label), system: item.system, flags: item.flags};
  };
  const packs = game.packs.filter(pack => pack.visible && pack.documentName === "Item" && !isBasicSwadePack(pack)
    && (!pack.indexed || pack.index.some(entry => !entry.type || entry.type === type)));
  const indexed = await readPacks(packs, async pack => {
    let index;
    try { index = await boundedRead(() => pack.getIndex({fields})); }
    catch (error) {
      console.warn(`${MODULE_ID} | Could not index ${pack.collection}`, error);
      index = pack.index;
    }
    return index?.filter(item => item.type === type).map(item => entry(item, item.uuid ?? pack.getUuid(item._id), pack.title, pack.collection)) ?? [];
  });
  const world = game.items.filter(item => item.type === type && item.visible).map(item => entry(item, item.uuid, sbsI18n("swade-better-setting.UI.Worlditems_523a8ea0e5")));
  const excluded = generate || !game.user.isGM ? excludedSettingItems() : null;
  return [...world, ...preferredBookRows(indexed, type)].filter(row => !excluded?.has(row.key))
    .sort((a, b) => a.name.localeCompare(b.name) || a.detail.localeCompare(b.detail));
}

export function itemCategories(rows) {
  const labels = [...new Map(rows.filter(row => row.category).map(row => [row.category, row.label]))];
  return labels.length > 1 ? Object.fromEntries(labels.sort((a, b) => a[1].localeCompare(b[1]))) : undefined;
}

export async function resolveItem(uuid, type) {
  const item = await foundry.utils.fromUuid(uuid);
  if (!item?.visible || item.type !== type) throw new Error(sbsI18n("swade-better-setting.UI.Thisitemisnolongeravailable_197c299e08"));
  return item;
}

export async function draggedLibraryItem(event) {
  const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
  if (data.type !== "Item" || !data.uuid) return null;
  const item = await foundry.utils.fromUuid(data.uuid);
  if (item?.documentName !== "Item" || !item.visible || item.isEmbedded || (item.pack && isBasicSwadePack({collection: item.pack}))) return null;
  return {key: item.uuid, name: item.name, img: item.img, type: item.type};
}

export async function tableChoices() {
  const rows = game.tables.filter(table => table.visible).map(table => ({key: table.uuid, name: table.name, img: table.img, detail: sbsI18n("swade-better-setting.UI.Worldtables_f25bfc1003")}));
  const packs = game.packs.filter(pack => pack.visible && pack.documentName === "RollTable");
  const indexed = await readPacks(packs, async pack => {
    const index = await boundedRead(() => pack.getIndex()).catch(() => pack.index);
    return index?.map(table => ({key: pack.getUuid(table._id), name: table.name, img: table.img, detail: pack.title})) ?? [];
  });
  return [...rows, ...indexed].sort((a, b) => a.name.localeCompare(b.name));
}

