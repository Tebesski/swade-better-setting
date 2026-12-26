const BASIC_SWADE_PACKS = new Set(["swade.skills", "swade.edges", "swade.hindrances", "swade.powers"]);

export const isBasicSwadePack = pack => BASIC_SWADE_PACKS.has(pack.collection);
export const visibleBrowserEffect = effect => globalThis.game?.user?.isGM
  || effect.flags?.["swade-better-effects"]?.hideFromPlayers !== true;

// Resolve only the two published books and their editable library copies.
// Do this AFTER permission checks but BEFORE user filters, so a hidden duplicate
// cannot come back through a source, search, or rules-availability filter.
function bookPriority(source) {
  if (typeof source !== "string") return 0;
  if (source === "world.better-setting-fantasy-powers") return 4;
  if (source?.startsWith("swade-fantasy-companion.")) return 3;
  if (source === "world.better-setting-core-powers") return 2;
  return source?.startsWith("swade-core-rules.") ? 1 : 0;
}

export function bookKey(type, name, origin = "") {
  const normalize = text => String(text ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}+−-]/gu, "");
  // The Companion includes quantities in these two equipment labels.
  if (type === "gear") name = name?.replace(/^(oil|rope, hemp)\s*\([^)]*\)$/i, "$1");
  const key = normalize(name);
  return type + "|" + normalize(origin) + "|" + (type === "power" ? key.replaceAll("-", "") : key);
}

export function preferredBookRows(rows, kind) {
  const winners = new Map(), hidden = new Set();
  for (const row of rows) {
    const priority = bookPriority(row.source?.key ?? row.source);
    if (!priority || !row.name) continue;
    const key = bookKey(row.type ?? kind, row.name, row.origin);
    // The Core Wizard Edge and the Fantasy Wizard Arcane Background are distinct.
    if (key === "edge||wizard") continue;
    const best = winners.get(key);
    if (!best) winners.set(key, {priority, rows: [row]});
    else if (priority < best.priority) hidden.add(row);
    else if (priority === best.priority) best.rows.push(row);
    else {
      for (const prev of best.rows) hidden.add(prev);
      winners.set(key, {priority, rows: [row]});
    }
  }
  return hidden.size ? rows.filter(row => !hidden.has(row)) : rows;
}

export function preferBookGroups(groups, kind) {
  const rows = groups.flatMap(group => group.rows ?? []);
  const filtered = preferredBookRows(rows, kind);
  if (filtered === rows) return;
  const visible = new Set(filtered);
  for (const group of groups) if (group.rows) group.rows = group.rows.filter(row => visible.has(row));
}

export function sourceFilterNames(entries, {packs, modules, system, world}) {
  const sources = Array.from(entries, ([key, label, pack = packs.get?.(key)]) => {
    const {packageType, packageName} = pack?.metadata ?? {};
    const title = packageType === "world" ? world?.title
      : packageType === "system" ? system?.title : modules?.get(packageName)?.title;
    return {key, label, name: title || label};
  });
  const counts = names => {
    const result = new Map();
    for (const {name} of names) result.set(name, (result.get(name) ?? 0) + 1);
    return result;
  };
  const packageCounts = counts(sources);
  for (const source of sources) {
    if (packageCounts.get(source.name) > 1 && source.label !== source.name) source.name += ` · ${source.label}`;
  }
  const labelCounts = counts(sources);
  return new Map(sources.map(({key, name}) => [key, labelCounts.get(name) > 1 ? `${name} (${key})` : name]));
}
