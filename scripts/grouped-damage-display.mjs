export function groupedDamageParts(terms, format, {ParentheticalTerm, PoolTerm}) {
  const parts = format(terms);
  let index = 0;
  return terms.flatMap(term => {
    const width = term instanceof PoolTerm ? term.rolls.length : 1;
    const original = parts.slice(index, index + width);
    index += width;
    if (!(term instanceof ParentheticalTerm) || !term.roll?.dice.length) return original;

    const nested = groupedDamageParts(term.roll.terms, format, {ParentheticalTerm, PoolTerm});
    if (nested.length === 1) {
      const [part] = nested;
      return [{...part, hint: part.hint || term.flavor}];
    }
    return [{result: "(", hint: term.flavor}, ...nested, {result: ")"}];
  });
}

export function installGroupedDamageDisplay() {
  const prototype = CONFIG.Dice.DamageRoll?.prototype;
  const format = prototype?._formatFormulaParts;
  if (typeof format !== "function") return;
  const terms = foundry.dice.terms;
  prototype._formatFormulaParts = function () {
    if (!this.terms.some(term => term instanceof terms.ParentheticalTerm && term.roll?.dice.length)) {
      return format.call(this);
    }
    // Give the native formatter each group's evaluated terms without changing
    // the real roll or its formula, results, and reroll data.
    const render = selected => format.call(selected === this.terms ? this
      : Object.create(this, {terms: {value: selected}}));
    return groupedDamageParts(this.terms, render, terms);
  };
}
