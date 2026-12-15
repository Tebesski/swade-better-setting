const attributes = ["agility", "smarts", "spirit", "strength", "vigor"];
const sides = value => Number.isSafeInteger(value) && value >= 4 && value % 2 === 0;
const skill = source => source && typeof source.key === "string" && source.key.length > 0;
const typedSource = source => source && typeof source.name === "string" && Boolean(source.name.trim());

export function validateAncestry(doc, report, visit) {
  if (doc.type !== "ancestry") return;
  const flags = doc.flags?.["swade-better-setting"];
  const limits = flags?.advancementLimits;
  if (limits) {
    for (const key of [...attributes, "skills", "anyOneSkill"]) {
      const value = limits[key];
      if (value !== undefined && value !== 0 && (!sides(value) || key === "anyOneSkill" && value <= 12))
        report(`Invalid ancestry die limit for ${key}.`);
    }
    const entries = limits.skillLimits;
    if (entries !== undefined && (!Array.isArray(entries) || entries.some(entry => !skill(entry) || !sides(entry.max))
      || new Set(entries.map(entry => entry.key)).size !== entries.length)) report("Invalid or duplicate ancestry skill limits.");
  }
  const grants = flags?.advancementGrants;
  if (grants === undefined) return;
  const ids = new Set();
  function check(rows, context, option = false) {
    if (!Array.isArray(rows)) { report(`${context} must be a grant list.`); return; }
    for (const row of rows) {
      if (!row?.id || ids.has(row.id)) { report(`${context} has a missing or duplicate grant ID.`); continue; }
      ids.add(row.id);
      const label = `${context} · ${row.id}`;
      const attribute = attributes.includes(row.target);
      switch (row.type) {
        case "choice": {
          if (option || !Array.isArray(row.options) || row.options.length < 2) {
            report(`${label} must be a top-level choice with at least two options.`);
            break;
          }
          const options = new Set();
          for (const choice of row.options) {
            if (!choice?.id || options.has(choice.id)) { report(`${label} has a missing or duplicate option ID.`); continue; }
            options.add(choice.id);
            check(choice.grants, `${label} · ${choice.id}`, true);
          }
          break;
        }
        case "item":
          if (row.native?.uuid && row.documentName === "Item" && !option) break;
          if (!typedSource(row.source) || !["Item", "ActiveEffect"].includes(row.documentName)
              || row.documentName === "Item" && typeof row.source.type !== "string") report(`${label} needs an Item or Active Effect snapshot.`);
          else visit(row.source);
          break;
        case "skill":
          if (!skill(row.skill) || !sides(row.sides) || !typedSource(row.skill.source) || row.skill.source.type !== "skill")
            report(`${label} needs a skill snapshot and a valid starting die.`);
          else visit(row.skill.source);
          break;
        case "attribute":
          if (!attribute || !sides(row.sides)) report(`${label} needs an attribute and a valid starting die.`);
          break;
        case "limit":
          if (!sides(row.sides) || (!attribute && !["skill", "skills", "anyOneSkill"].includes(row.target))
              || row.target === "skill" && !skill(row.skill) || row.target === "anyOneSkill" && row.sides <= 12)
            report(`${label} needs a valid target and die limit.`);
          break;
        case "cost":
          if ((!attribute && (row.target !== "skill" || !skill(row.skill))) || !["fixed", "adjust"].includes(row.mode)
              || !Number.isSafeInteger(row.amount) || row.mode === "fixed" && row.amount < 0)
            report(`${label} needs a valid target, cost mode and integer amount.`);
          break;
        case "chooseSkill":
        case "chooseEdge":
          if (!option) report(`${label} must be inside an ancestry choice option.`);
          break;
        default:
          report(`${label} has unknown grant type ${row.type}.`);
      }
    }
  }
  check(grants, "Ancestry grants");
}
