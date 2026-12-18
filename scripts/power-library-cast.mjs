import {t} from "./i18n.mjs";
import {POWERS, SETTING, powerKey} from "./power-library-data.mjs";

const label = (key, data) => t(`${SETTING}.PowerLibrary.${key}`, data);
const originalPools = new WeakMap();
const guardedDialogs = new WeakSet();
const queues = new WeakMap();
const timing = new WeakSet();
const castAPI = () => game.modules.get(POWERS)?.api;
const fromUuid = uuid => uuid && foundry.utils.fromUuidSync(uuid);

export const fromFantasyLibrary = item => item?.type === "power" && item.flags?.[SETTING]?.powerLibrary?.book === "fantasy";

function prepareRateOfFire(roll, cast) {
  const pool = roll.terms[0];
  const enabled = cast.modifierOptions["rate-of-fire"] === "base";
  if (!pool?.rolls?.length || (!enabled && !originalPools.has(pool))) return;
  if (!originalPools.has(pool)) originalPools.set(pool, {rolls: [...pool.rolls], terms: [...pool.terms], modifiers: [...pool.modifiers]});
  const original = originalPools.get(pool);
  const alreadyRapid = original.modifiers.some(modifier => /^kh[2-9]/i.test(modifier));
  if (alreadyRapid) return;
  pool.rolls.splice(0, pool.rolls.length, ...original.rolls);
  pool.terms.splice(0, pool.terms.length, ...original.terms);
  pool.modifiers.splice(0, pool.modifiers.length, ...original.modifiers);
  cast.rateOfFire = enabled ? 2 : 1;
  if (enabled) {
    const shot = Roll.fromData(original.rolls[0].toJSON());
    pool.rolls.splice(1, 0, shot);
    pool.terms.splice(1, 0, shot.formula);
    // With an Extra's additional die, both results are kept. A Wild Die can
    // replace either attack die for a Wild Card, with at most two attacks.
    pool.modifiers.splice(0, pool.modifiers.length, "kh2");
  }
  roll.resetFormula();
}

function prepareCast(app, cast) {
  const {item, roll} = app.ctx;
  if (!fromFantasyLibrary(item)) return;
  if (powerKey(item) === "bolt") prepareRateOfFire(roll, cast);
  if (!cast.noPP && !item.system.innate && Number.isFinite(app.sbsCastingTotal)) {
    cast.libraryCost = app.sbsCastingTotal;
  }
}

function guardCost(app, root) {
  const {item, roll} = app.ctx ?? {};
  if (!fromFantasyLibrary(item) || !roll?.terms[0]?.options?.sbpPowerCast || guardedDialogs.has(root)) return;
  guardedDialogs.add(root);
  root.addEventListener("submit", event => {
    if (event.submitter?.dataset.action === "cancel" || event.submitter?.dataset.action === "close") return;
    const cast = app.ctx.roll.terms[0]?.options?.sbpPowerCast;
    if (!Number.isFinite(cast?.libraryCost) || item.canExpendResources(cast.libraryCost)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    ui.notifications.warn(label("InsufficientPP", {power: item.name, cost: cast.libraryCost}));
  }, {capture: true});
}

async function settleCast(message) {
  const cast = castAPI()?.getCastContext?.(message);
  // A setting-specific casting workflow can already own the PP transaction.
  if (!cast?.id || !Number.isFinite(cast.libraryCost) || cast.libraryCost < 0 || cast.noPP || Number.isFinite(cast.pointsCost)) return;
  const item = fromUuid(cast.itemUuid);
  const actor = item?.actor;
  if (!fromFantasyLibrary(item) || actor?.uuid !== cast.actorUuid || !actor.testUserPermission(message.author, "OWNER")
    || item.system.innate || (game.users.activeGM?.id ?? message.author.id) !== game.user.id) return;
  const previous = queues.get(actor) ?? Promise.resolve();
  const pending = previous.catch(() => {}).then(async () => {
    const settled = actor.flags[SETTING]?.paidPowerLibraryCasts ?? [];
    const alreadySpent = settled.find(entry => entry.id === cast.id)?.spent ?? 0;
    const charge = cast.successes ? cast.libraryCost : Math.min(1, cast.libraryCost);
    const cost = charge - alreadySpent;
    if (cost <= 0) return;
    const pool = item.system.arcane || "general";
    const value = actor._source.system.powerPoints?.[pool]?.value;
    if (!Number.isFinite(value)) return;
    if (cost > value) ui.notifications.warn(label("InsufficientPP", {power: item.name, cost}));
    await actor.update({[`system.powerPoints.${pool}.value`]: Math.max(0, value - cost),
      [`flags.${SETTING}.paidPowerLibraryCasts`]: [...settled.filter(entry => entry.id !== cast.id).slice(-99), {id: cast.id, spent: charge}]});
  });
  queues.set(actor, pending);
  try { await pending; }
  finally { if (queues.get(actor) === pending) queues.delete(actor); }
}

async function recordTimeStop(message) {
  if (message.author?.id !== game.user.id || message.getFlag(SETTING, "timeStopTurns") || timing.has(message)) return;
  const cast = castAPI()?.getCastContext?.(message);
  if (!cast?.successes) return;
  const item = fromUuid(cast.itemUuid);
  if (!fromFantasyLibrary(item) || powerKey(item) !== "time-stop") return;
  timing.add(message);
  try {
    const roll = await new Roll("1d4 + 1").evaluate();
    await message.setFlag(SETTING, "timeStopTurns", roll.total);
  } finally { timing.delete(message); }
}

function resolveLibraryCast(message) {
  if (!message.flags?.[POWERS]?.powerCast) return;
  if (message.flags[POWERS].powerCast.libraryCost) {
    void settleCast(message).catch(error => console.error(`${SETTING} | Power Point expenditure`, error));
  }
  void recordTimeStop(message).catch(error => console.error(`${SETTING} | Time Stop`, error));
}

export function registerPowerLibraryCasting() {
  const ritualOnly = (_actor, _trait, _roll, _modifiers, {item, sbsResistance} = {}) => {
    if (sbsResistance || !fromFantasyLibrary(item) || powerKey(item) !== "mystic-intervention") return;
    ui.notifications.warn(label("RitualOnly"));
    return false;
  };
  Hooks.on("swadePreRollSkill", ritualOnly);
  Hooks.on("swadePreRollAttribute", ritualOnly);
  Hooks.on("swadeBetterPowersPrepareCast", prepareCast);
  Hooks.on("renderApplicationV2", guardCost);
  Hooks.on("createChatMessage", resolveLibraryCast);
  Hooks.on("updateChatMessage", (message, changes) => { if (changes.rolls) resolveLibraryCast(message); });
  Hooks.on("renderChatMessageHTML", (message, root) => {
    const turns = message.getFlag(SETTING, "timeStopTurns");
    if (!turns || !message.isContentVisible) return;
    const content = root.querySelector(".message-content");
    if (!content || content.querySelector(".sbs-time-stop-turns")) return;
    const result = document.createElement("p");
    result.className = "sbs-time-stop-turns";
    result.textContent = label("ExtraTurns", {count: turns});
    content.append(result);
  });
}
