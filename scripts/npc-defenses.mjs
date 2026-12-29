// The worker receives plain profiles and has no Foundry or module API access.
export const DEFENSE_TYPES = {weakness: "add", resistance: "subtract", immunity: "override"};

export function rollFlags(attack) {
  const {mode, flags = [], heavyWeapon, unarmed} = attack;
  return [...flags, "damage", ...(mode === "power" ? ["power"] : ["attack", mode, ...(unarmed ? ["unarmed"] : ["weapon"])]),
    ...(heavyWeapon ? ["heavy-weapon"] : [])];
}

const patterns = new Map();
function matchesFlag(values, pattern) {
  if (!pattern.includes("*")) return values.includes(pattern);
  if (!patterns.has(pattern)) {
    if (patterns.size >= 256) patterns.clear();
    patterns.set(pattern, pattern.split("*"));
  }
  const parts = patterns.get(pattern);
  const first = parts[0], last = parts.at(-1);
  return values.some(flag => {
    if (!flag.startsWith(first) || !flag.endsWith(last)) return false;
    const end = flag.length - last.length;
    let offset = first.length;
    for (let i = 1; i < parts.length - 1 && offset <= end; i++) {
      const next = flag.indexOf(parts[i], offset);
      if (next < 0) return false;
      offset = next + parts[i].length;
    }
    return offset <= end;
  });
}

export function supportsDefensePredicate(node) {
  if (!node) return true;
  if (node.op === "flag") return ["roll", "item", "target", "actor", "attacker"].includes(node.source) && !!node.flag;
  if (node.op === "not") return !!node.child && supportsDefensePredicate(node.child);
  return ["all", "any"].includes(node.op) && Array.isArray(node.children) && node.children.every(supportsDefensePredicate);
}

function matchesPredicate(node, flags) {
  if (!node) return true;
  if (node.op === "flag") return matchesFlag(flags[node.source], node.flag);
  if (node.op === "not") return !matchesPredicate(node.child, flags);
  return node.op === "all" ? node.children.every(child => matchesPredicate(child, flags))
    : node.children.some(child => matchesPredicate(child, flags));
}

export function damageDefense(attack, target) {
  let adjustment = 0;
  const flags = {roll: rollFlags(attack), item: attack.flags ?? [], target: target.flags ?? [], attacker: attack.attackerFlags ?? []};
  for (const rule of target.damageDefenses ?? []) {
    flags.actor = rule.ownerFlags ?? flags.target;
    if (!matchesPredicate(rule.predicate, flags)) continue;
    if (rule.selector === "immunity") return {immune: true, adjustment: 0};
    adjustment += rule.selector === "resistance" ? -rule.value : rule.value;
  }
  return {immune: false, adjustment};
}

export function regenerationSuppression(profile, attack, limit) {
  if (!profile.regeneration?.some(rule => rule.flags.length)) return 0;
  const flags = rollFlags(attack);
  return Math.max(0, ...profile.regeneration.filter(rule => rule.flags.some(pattern => matchesFlag(flags, pattern)))
    .map(rule => Math.min(limit, rule.duration * (rule.unit === "hours" ? 600 : rule.unit === "minutes" ? 10 : 1))));
}

export function regenerationRule(profile, wounds, shaken) {
  const down = wounds > profile.wounds;
  return profile.regeneration?.find(rule => down ? rule.whileIncapacitated : wounds > 0 || shaken && rule.removeShaken);
}
