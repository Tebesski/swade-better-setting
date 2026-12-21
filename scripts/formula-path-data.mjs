const segment = /^[\w-]+$/;
const blocked = new Set(["__proto__", "constructor", "prototype"]);
const usableKey = key => segment.test(key) && !blocked.has(key);

const attributeReference = /^(?:agi|sma|spi|str|vig|attribute\.(?:agility|smarts|spirit|strength|vigor))$/;

export function groupPowerRangeTraits(range) {
  if (typeof range !== "string" || !/[*/×]/.test(range)) return range;
  // Foundry substitutes a trait with a die expression that may end in a flat modifier.
  return range.replace(/\[[^\]]*\]|\(\s*@[-.\w]+\s*\)|@([-\.\w]+)/g, (match, path) =>
    attributeReference.test(path ?? "") ? `(${match})` : match);
}

const asScalar = value => Number.isFinite(value) || typeof value === "boolean"
  || typeof value === "string" && /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value.trim());

function systemValues(value, fields = null) {
  const data = Object.create(null);
  for (const key of fields ? Object.keys(fields) : Object.keys(value)) {
    if (!usableKey(key)) continue;
    const entry = value[key];
    if (asScalar(entry)) data[key] = entry;
    else if (entry && typeof entry === "object") {
      const nestedFields = fields?.[key]?.fields;
      if (nestedFields || Array.isArray(entry) || [Object.prototype, null].includes(Object.getPrototypeOf(entry))) {
        const nested = systemValues(entry, nestedFields);
        if (Object.keys(nested).length) data[key] = nested;
      }
    }
  }
  return data;
}

export function addSystemFormulaData(rollData, system) {
  if (!system || Object.hasOwn(rollData, "system")) return rollData;
  let values;
  // SWADE reads roll data frequently during actor preparation. Only project the
  // actor's system data when a formula actually references the namespace.
  Object.defineProperty(rollData, "system", {
    get: () => values ??= systemValues(system, system.constructor?.schema?.fields)
  });
  return rollData;
}

export function visitFormulaValues(object, visit, prefix = "") {
  if (!object || typeof object !== "object") return;
  for (const [key, value] of Object.entries(object)) {
    if (!usableKey(key)) continue;
    const path = prefix ? prefix + "." + key : key;
    if ((typeof value === "string" && value) || asScalar(value)) visit(path);
    else if (value && typeof value === "object") visitFormulaValues(value, visit, path);
  }
}

export function visitFormulaSchema(fields, {NumberField, BooleanField}, visit, prefix = "system") {
  for (const [key, field] of Object.entries(fields ?? {})) {
    if (!usableKey(key)) continue;
    const path = prefix + "." + key;
    if (field.fields) visitFormulaSchema(field.fields, {NumberField, BooleanField}, visit, path);
    else if (field instanceof NumberField || field instanceof BooleanField) visit(path, field.label);
  }
}
