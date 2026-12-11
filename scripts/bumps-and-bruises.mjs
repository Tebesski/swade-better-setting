import {MODULE_ID} from "./skills.mjs";
import {t} from "./i18n.mjs";

const key = "bumpsAndBruises";
const markerKey = "bruiseRecovery";
const scheduled = new Map();
const pending = new Map();
const state = actor => actor?.flags?.[MODULE_ID]?.[key];
const isBruise = effect => effect.flags?.[MODULE_ID]?.[markerKey];

export function bruiseRecoveryInterval() {
  return 4 * 3600;
}

export function dueBruiseLevels(entry, fatigue, now, interval) {
  return Math.max(0, Math.min(entry.levels, fatigue, Math.floor((now - entry.since) / interval)));
}

const index = actor => {
  if (state(actor)?.levels > 0) scheduled.set(actor.uuid, actor.token?.uuid ?? null);
  else scheduled.delete(actor.uuid);
};
const authority = actor => (game.users.activeGM ?? game.users.find(user => user.active && actor.testUserPermission(user, "OWNER")))?.id === game.user.id;

function serialize(actor, work) {
  if (!actor?.isOwner || !actor.system.fatigue) return;
  const task = (pending.get(actor.uuid) ?? Promise.resolve()).catch(() => {}).then(work);
  pending.set(actor.uuid, task);
  return task.finally(() => { if (pending.get(actor.uuid) === task) pending.delete(actor.uuid); });
}

async function updateBruises(actor, next, fatigue) {
  await actor.update({"system.fatigue.value": fatigue,
    [`flags.${MODULE_ID}.${next?.levels ? key : "-=" + key}`]: next?.levels ? next : null}, {betterSettingBruises: true});
  index(actor);
  await syncEffect(actor, next);
}

async function syncEffect(actor, entry) {
  const effect = actor.effects.find(isBruise);
  const options = {betterSettingBruises: true};
  if (!entry?.levels) {
    if (effect) await effect.delete(options);
  } else if (!effect) {
    await actor.createEmbeddedDocuments("ActiveEffect", [{
      name: t("swade-better-setting.CoreRules.Bruises"), type: "base", img: "icons/svg/downgrade.svg",
      duration: {value: bruiseRecoveryInterval() / 3600, units: "hours"},
      start: {time: entry.since}, flags: {[MODULE_ID]: {[markerKey]: true}}, system: {changes: []}
    }], options);
  } else if (effect.start.time !== entry.since || effect.duration.expired) {
    await effect.update({"start.time": entry.since, "duration.expired": false}, options);
  }
}

async function setBruiseIncapacitation(actor, before, after) {
  const maximum = actor.system.fatigue.max;
  if (before <= maximum && after > maximum && !actor.statuses.has("incapacitated")) {
    const native = await CONFIG.ActiveEffect.documentClass.fromStatusEffect("incapacitated", {parent: actor});
    const source = native.toObject();
    delete source._id;
    source.flags = {...source.flags, [MODULE_ID]: {bruiseIncapacitation: true}};
    await actor.createEmbeddedDocuments("ActiveEffect", [source]);
  } else if (after <= maximum) {
    const effects = actor.effects.filter(effect => effect.flags?.[MODULE_ID]?.bruiseIncapacitation);
    if (actor.system.wounds?.value > actor.system.wounds?.max) {
      await Promise.all(effects.map(effect => effect.unsetFlag(MODULE_ID, "bruiseIncapacitation")));
      return;
    }
    if (effects.length) await actor.deleteEmbeddedDocuments("ActiveEffect", effects.map(effect => effect.id));
  }
}

export function trackedBruises(actor) {
  const entry = state(actor);
  return {levels: Math.min(entry?.levels ?? 0, actor?.system?.fatigue?.value ?? 0), healers: entry?.healers ?? []};
}

export function recordBruise(actor, {existing = false} = {}) {
  return serialize(actor, async () => {
    const {value, max} = actor.system.fatigue;
    const {levels, healers} = trackedBruises(actor);
    if (existing ? levels >= value : value > max) return false;
    const fatigue = existing ? value : value + 1;
    const since = levels ? state(actor).since : game.time.worldTime;
    await updateBruises(actor, {levels: levels + 1, since, healers}, fatigue);
    if (!existing) await setBruiseIncapacitation(actor, value, fatigue);
    return true;
  });
}

export function treatBruises(actor, healerUuid, successes, {retry = false} = {}) {
  return serialize(actor, async () => {
    const {levels, healers} = trackedBruises(actor);
    if (!levels || !healerUuid || (healers.includes(healerUuid) && !(retry && game.user.isGM))) return false;
    const recovered = Math.max(0, Math.min(levels, Number.isSafeInteger(successes) ? successes : 0, 2));
    const before = actor.system.fatigue.value;
    await updateBruises(actor, {...state(actor), levels: levels - recovered, healers: [...new Set([...healers, healerUuid])]}, before - recovered);
    if (recovered) await setBruiseIncapacitation(actor, before, before - recovered);
    return recovered;
  });
}

function recover(actor, now) {
  return serialize(actor, async () => {
    const entry = state(actor);
    if (!entry) return;
    const {value} = actor.system.fatigue;
    const interval = bruiseRecoveryInterval();
    const recovered = dueBruiseLevels(entry, value, now, interval);
    if (!recovered) return;
    await updateBruises(actor, {...entry, levels: Math.min(entry.levels, value) - recovered,
      since: entry.since + interval * recovered}, value - recovered);
    await setBruiseIncapacitation(actor, value, value - recovered);
  });
}

function catchReport(work) {
  return work?.catch(error => console.error(`${MODULE_ID} | Bumps & Bruises`, error));
}

function tick(now = game.time.worldTime) {
  if (!scheduled.size) return;
  for (const [uuid, tokenUuid] of scheduled) {
    const actor = tokenUuid ? foundry.utils.fromUuidSync(tokenUuid)?.actor : foundry.utils.fromUuidSync(uuid);
    const entry = state(actor);
    if (!entry?.levels) { scheduled.delete(uuid); continue; }
    if (now >= entry.since + bruiseRecoveryInterval() && authority(actor)) void catchReport(recover(actor, now));
  }
}

export function installBruiseRecovery() {
  const effects = CONFIG.ActiveEffect.documentClass.prototype;
  const isExpiryEvent = effects.isExpiryEvent;
  effects.isExpiryEvent = function (...args) {
    // Stacked bruises share an effect. Recover a level before deciding whether to remove it.
    return !isBruise(this) && isExpiryEvent.apply(this, args);
  };
  const tokenActor = token => {
    if (!token.actorLink && token.delta?._source?.flags?.[MODULE_ID]?.[key]) return token.actor;
  };
  Hooks.once("ready", () => {
    const initialize = actor => {
      index(actor);
      const entry = state(actor);
      if (entry?.levels && authority(actor) && game.time.worldTime < entry.since + bruiseRecoveryInterval()) {
        void catchReport(serialize(actor, () => syncEffect(actor, state(actor))));
      }
    };
    for (const actor of game.actors) initialize(actor);
    for (const scene of game.scenes) for (const token of scene.tokens) {
      const actor = tokenActor(token);
      if (actor) initialize(actor);
    }
    tick();
  });
  Hooks.on("createToken", token => {
    const actor = tokenActor(token);
    if (actor) index(actor);
  });
  Hooks.on("deleteActor", actor => scheduled.delete(actor.uuid));
  Hooks.on("deleteToken", token => {
    if (!token.actorLink && token.actor) scheduled.delete(token.actor.uuid);
  });
  const effectRemoved = (effect, options, userId) => {
    const actor = effect.parent;
    if (!isBruise(effect) || options.betterSettingBruises || !state(actor)
      || (game.users.activeGM ? !authority(actor) : userId !== game.user.id)) return;
    void catchReport(serialize(actor, async () => {
      const before = actor.system.fatigue.value;
      const after = Math.max(0, before - (state(actor)?.levels ?? 0));
      await updateBruises(actor, null, after);
      await setBruiseIncapacitation(actor, before, after);
    }));
  };
  Hooks.on("createActiveEffect", effect => {
    if (isBruise(effect)) index(effect.parent);
  });
  Hooks.on("deleteActiveEffect", effectRemoved);
  Hooks.on("updateActiveEffect", (effect, changes, options, userId) => {
    if (changes.disabled === true) effectRemoved(effect, options, userId);
  });
  Hooks.on("updateToken", (token, changes) => {
    if ("delta" in changes && !token.actorLink && token.actor) index(token.actor);
  });
  Hooks.on("updateActor", (actor, changed, options) => {
    if (!state(actor) && !scheduled.has(actor.uuid)) return;
    index(actor);
    if (options.betterSettingBruises) return;
    const value = changed.system?.fatigue?.value;
    const decrease = options.swade?.fatigue?.value - value;
    const entry = state(actor);
    if (authority(actor) && Number.isFinite(value) && entry && (decrease > 0 || entry.levels > value)) {
      // A manual recovery with no specified source consumes tracked levels first
      // to avoid removing unrelated Fatigue when the bruise timer later expires.
      void catchReport(serialize(actor, async () => {
        const current = state(actor), fatigue = actor.system.fatigue.value;
        if (!current) return;
        const levels = Math.max(0, Math.min(fatigue, current.levels - Math.max(decrease || 0, 0)));
        if (levels !== current.levels) await updateBruises(actor, {...current, levels}, fatigue);
        await setBruiseIncapacitation(actor, value + (decrease || 0), fatigue);
      }));
    }
  });
  Hooks.on("updateWorldTime", time => tick(time));
}
