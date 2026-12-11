// The prepared carrying adjustment includes Min Strength benefits such as Soldier.
function strengthStep(sides, modifier = 0) {
  if (sides >= 12) return 5 + Math.max(0, Math.trunc((sides - 12) / 2) + modifier);
  return Math.max(0, Math.floor((sides - 2) / 2));
}

export function strengthShortfall(strength, minimum) {
  const requirement = String(minimum ?? "").trim().match(/^(?:d\s*)?(\d+)(?:\s*\+\s*(\d+))?$/i);
  if (!strength?.die || !requirement) return 0;
  const available = strengthStep(strength.die.sides, strength.die.modifier) + Math.max(0, strength.encumbranceSteps ?? 0);
  return Math.max(0, strengthStep(Number(requirement[1]), Number(requirement[2] ?? 0)) - available);
}
