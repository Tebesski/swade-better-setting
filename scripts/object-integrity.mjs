export const ITEM_TYPES = new Set(["weapon", "armor", "shield", "gear", "consumable"]);

export const MATERIAL_GROUPS = [
  [2, 1, ["Paper", "Cardboard"]],
  [2, 2, ["Cloth", "Rubber"]],
  [4, 1, ["Glass", "Porcelain"]],
  [4, 2, ["Leather", "Softwood", "Plastic"]],
  [6, 3, ["Hardwood", "Aluminum", "Copper"]],
  [8, 1, ["Hardened ceramics"]],
  [8, 2, ["Cast iron"]],
  [8, 3, ["Steel", "Bronze", "Wrought iron"]],
  [10, 3, ["Hardened steel"]],
  [10, 4, ["Reinforced alloys"]],
  [12, 5, ["Heavy steel plating"]],
  [14, 6, ["Advanced composites"]],
  [16, 7, ["Extraordinary materials"]]
];

export const QUALITY = {crude: -2, cheap: -1, standard: 0, expensive: 1, masterwork: 2};
export const DEFAULT_RULES = {
  minimumIntegrity: 1, damagedFraction: 0.5, compromisedFraction: 2 / 3,
  damagedAtThree: 1, compromisedAtTwo: 1, damagePerRaise: 4,
  hitLoss: 1, raiseLoss: 2, damagedPenalty: 1, compromisedPenalty: 2,
  noAcing: true, noRaiseDamage: true
};

export function objectLimits(material, quality = "standard", rules = DEFAULT_RULES, qualityValues = QUALITY) {
  const max = Math.max(rules.minimumIntegrity, 1, Math.floor(material.integrity + (qualityValues[quality] ?? 0)));
  return {max, hardness: material.hardness};
}

export function objectStats(material, quality = "standard", lost = 0, rules = DEFAULT_RULES, qualityValues = QUALITY,
    {max, hardness} = objectLimits(material, quality, rules, qualityValues)) {
  const loss = Number.isFinite(lost) ? Math.max(0, Math.floor(lost)) : 0;
  const current = Math.max(0, max - loss);
  const damagedAt = max === 3 && rules.damagedAtThree > 0 ? rules.damagedAtThree : Math.ceil(max * rules.damagedFraction);
  const compromisedAt = max === 2 && rules.compromisedAtTwo > 0 ? rules.compromisedAtTwo : Math.ceil(max * rules.compromisedFraction);
  const condition = !current ? "broken" : loss >= compromisedAt ? "compromised" : loss >= damagedAt ? "damaged" : "functional";
  const penalty = condition === "compromised" ? rules.compromisedPenalty : condition === "damaged" ? rules.damagedPenalty : 0;
  return {max, current, loss, condition, penalty, hardness};
}

export function objectDamage(total, hardness, rules = DEFAULT_RULES) {
  if (!Number.isFinite(total) || total < hardness) return {success: false, raises: 0, loss: 0};
  const raises = Math.floor((total - hardness) / Math.max(1, rules.damagePerRaise));
  return {success: true, raises, loss: raises ? rules.raiseLoss : rules.hitLoss};
}
