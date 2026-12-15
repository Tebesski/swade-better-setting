import {t} from "./i18n.mjs";
import {MODULE_ID} from "./skills.mjs";
import {EFFECT_TEMPLATE} from "./item-browser-data.mjs";
import {visibleBrowserEffect} from "./compendium-sources.mjs";

const label = key => t(`${MODULE_ID}.TokenDrop.${key}`);
const api = id => {
  const module = game.modules.get(id);
  return module?.active ? module.api : undefined;
};

export async function addEffectToActor(actor, effect, {authored = false} = {}) {
  if (!actor.isOwner) throw new Error(label("CannotEdit"));
  const template = effect.documentName === "Item" && effect.type === EFFECT_TEMPLATE;
  if (!template && effect.documentName !== "ActiveEffect") throw new Error(label("Unavailable"));
  if (!authored && !visibleBrowserEffect(effect)) throw new Error(label("Unavailable"));
  const apply = api("swade-better-effects")?.applyEffectTemplate;
  if (apply) {
    // An embedded compendium UUID is async-only, but SWADE looks up effect
    // origins synchronously. Use the source effect's host document.
    const source = template ? effect : {type: EFFECT_TEMPLATE, effects: [effect], uuid: effect.parent?.uuid ?? effect.uuid};
    return apply(source, actor);
  }
  if (template) throw new Error(label("RequiresEffects"));
  const source = effect.toObject();
  delete source._id;
  delete source._stats;
  source.origin = effect.parent?.uuid ?? null;
  source.transfer = false;
  source.start = CONFIG.ActiveEffect.documentClass.getEffectStart();
  source.duration = {...source.duration, expired: false};
  return actor.createEmbeddedDocuments("ActiveEffect", [source]);
}

const supported = data => ["Item", "ActiveEffect"].includes(data?.type) && typeof data.uuid === "string" && !!data.uuid;

function tokenAt(board, {x, y}) {
  const hits = board.tokens?.placeables.filter(token => token.actor && token.visible && token.renderable !== false &&
    (token.hitArea?.contains(x - token.x, y - token.y) ?? token.bounds.contains(x, y)));
  return hits?.sort((a, b) => (a.document.elevation - b.document.elevation) || (a.document.sort - b.document.sort)
    || (a.zIndex - b.zIndex) || ((a.mesh?._lastSortedIndex ?? 0) - (b.mesh?._lastSortedIndex ?? 0))).at(-1);
}

async function importDrop(token, data) {
  const source = await foundry.utils.fromUuid(data.uuid);
  if (source?.documentName !== data.type || !source.testUserPermission(game.user, "LIMITED")) {
    throw new Error(label("Unavailable"));
  }
  const actor = token.actor;
  if (!actor) return;
  if (data.type === "Item" && source.type !== EFFECT_TEMPLATE
      && await api("swade-grid-inventory")?.handleTokenGearDrop?.(token, source, data)) return;
  if (!actor.isOwner) throw new Error(label("CannotEdit"));
  if (source.parent?.uuid === actor.uuid) return;
  if (data.type === "ActiveEffect" || source.type === EFFECT_TEMPLATE) return addEffectToActor(actor, source);
  const copy = game.items.fromCompendium(source, {clearFolder: true});
  return actor.createEmbeddedDocuments("Item", [copy], {renderSheet: source.type === "skill"});
}

export function installActorTokenDrops() {
  const handle = (board, data) => {
    if (!supported(data)) return;
    const token = tokenAt(board, data);
    if (!token) return;
    void importDrop(token, data).catch(error => ui.notifications.error(error.message));
    return false;
  };
  Hooks.on("dropCanvasData", handle);
  // Claim the canvas drop before document listeners can treat an Item's art
  // as a Tile or replay the event. Other destinations use their native drop.
  window.addEventListener("drop", event => {
    const board = globalThis.canvas;
    if (!board?.ready || !event.composedPath().includes(board.app?.view)) return;
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
    if (!supported(data)) return;
    const point = board.canvasCoordinatesFromClient({x: event.clientX, y: event.clientY});
    if (handle(board, {...data, ...point}) !== false) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, {capture: true});
}
