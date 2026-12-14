import assert from "node:assert/strict";
import test from "node:test";
import {groupedDamageParts} from "../scripts/grouped-damage-display.mjs";

class ParentheticalTerm {
  constructor(terms, expression) {
    this.roll = {terms, dice: terms.flatMap(term => term.roll?.dice ?? (term.die ? [term] : []))};
    this.expression = expression;
  }
}
class PoolTerm {
  constructor(...rolls) { this.rolls = rolls; }
}
const types = {ParentheticalTerm, PoolTerm};
const format = terms => terms.flatMap(term => term instanceof PoolTerm ? term.rolls
  : term instanceof ParentheticalTerm ? [{result: term.expression}] : [term]);

test("grouped template damage uses the native dice display for its already-rolled values", () => {
  const base = {result: 7, die: true, img: "icons/svg/d6-grey.svg", class: "exploded", hint: "Base Damage"};
  const bonus = {result: 2, die: true, img: "icons/svg/d6-grey.svg", hint: "Base Damage"};
  const plus = {result: "+"};
  const terms = [new ParentheticalTerm([base], "(2d6x[Base Damage])"), plus,
    new ParentheticalTerm([bonus], "(1d6x[Base Damage])")];
  const source = structuredClone(terms);
  assert.deepEqual(groupedDamageParts(terms, format, types), [base, plus, bonus]);
  assert.deepEqual(structuredClone(terms), source);
});

test("compound groups keep parentheses and unrelated terms retain their native display", () => {
  const die = {result: 5, die: true}, flat = {result: "2"}, plus = {result: "+"};
  const compound = new ParentheticalTerm([die, plus, flat], "(1d6x + 2)");
  const numeric = new ParentheticalTerm([flat, plus, flat], "(2 + 2)");
  const pool = new PoolTerm(die, die);
  assert.deepEqual(groupedDamageParts([pool, plus, compound, plus, numeric], format, types).map(part => part.result),
    [5, 5, "+", "(", 5, "+", "2", ")", "+", "(2 + 2)"]);
});
