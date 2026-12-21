const BASIC_SWADE_PACKS = new Set(["swade.skills", "swade.edges", "swade.hindrances", "swade.powers"]);

export const isBasicSwadePack = pack => BASIC_SWADE_PACKS.has(pack.collection);
export const visibleBrowserEffect = effect => globalThis.game?.user?.isGM
  || effect.flags?.["swade-better-effects"]?.hideFromPlayers !== true;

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
