import {openItemBrowser} from "./item-browser.mjs";
import {npcNameSearch} from "./bestiary-data.mjs";
import {GEAR_TYPES} from "./item-browser-data.mjs";
import {t} from "./i18n.mjs";

const labels = key => t(`swade-better-setting.ItemBrowser.${key}`);
const searchStates = new WeakMap();
const installed = new WeakSet();
const searches = [
  ['[data-tab="edges"].sheet-body', "Features", "li[data-item-id]"],
  ['[data-tab="powers"].sheet-body', "Powers", "li[data-item-id]"],
  ['[data-tab="effects"].sheet-body', "Effects", "li[data-effect-id]"],
  ['[data-tab="actions"].sheet-body', "Actions", "li[data-item-id]"],
  ['[data-tab="summary"].sheet-body section.gear:is(.edges, .hindrances, .abilities)', "Items", "li[data-item-id]"],
  ['[data-tab="summary"].sheet-body section.gear:has(> :is(.effect-item, .effects-list), > header [data-document-class="ActiveEffect"])',
    "Effects", "li[data-effect-id]"]
];

function searchBar(app, actor, part, key, selector, position) {
  if (part.querySelector(":scope > .sbs-sheet-item-search")) return;
  const state = searchStates.get(app) ?? new Map();
  searchStates.set(app, state);
  const box = document.createElement("div");
  box.className = "sbs-sheet-item-search";
  const input = document.createElement("input");
  input.type = "search";
  input.autocomplete = "off";
  input.placeholder = labels(`Search${key}`);
  input.setAttribute("aria-label", input.placeholder);
  input.value = state.get(position) ?? "";
  box.append(input);
  const header = part.matches("section.gear") && part.querySelector(":scope > header");
  if (header) header.after(box);
  else part.prepend(box);
  const entries = [...part.querySelectorAll(selector)].map(row => {
    const parent = !row.dataset.parentId || row.dataset.parentId === actor.id ? actor : actor.items.get(row.dataset.parentId);
    const item = row.dataset.itemId ? actor.items.get(row.dataset.itemId) : parent?.effects.get(row.dataset.effectId);
    return {row, name: item?.name ?? row.querySelector("summary, .item-name, .item-show")?.textContent ?? ""};
  });
  const apply = () => {
    const match = npcNameSearch(input.value);
    state.set(position, input.value);
    for (const {row, name} of entries) row.classList.toggle("sbs-sheet-filtered", !match(name));
  };
  input.addEventListener("input", apply);
  input.addEventListener("keydown", event => { if (event.key === "Enter") event.preventDefault(); });
  apply();
}

export function installActorItemBrowsers() {
  Hooks.on("renderApplicationV2", (app, root) => {
    const actor = app.actor;
    if (!["character", "npc"].includes(actor?.type) || !root.matches(".swade.sheet.actor")) return;
    for (const [selector, key, rows] of searches) {
      [...root.querySelectorAll(selector)].forEach((part, i) => searchBar(app, actor, part, key, rows, `${key}:${i}`));
    }
    if (installed.has(root)) return;
    installed.add(root);
    root.addEventListener("click", event => {
      if (!app.isEditable || !actor.isOwner) return;
      const target = event.target.closest('[data-action="createDocument"], [data-action="createGear"], .effect-add .add-effect');
      if (!target) return;
      const type = target.dataset.type;
      let kind, options;
      if (target.matches(".effect-add .add-effect, [data-document-class='ActiveEffect']")) kind = "effect";
      else if (target.dataset.action === "createGear" || GEAR_TYPES.includes(type)) {
        kind = "gear";
        options = {type};
      } else if (["edge", "hindrance", "ability", "action", "power"].includes(type)) kind = type;
      if (!kind || kind === "power" && game.modules.get("swade-better-powers")?.api?.openPowers) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      void openItemBrowser(actor, kind, options).catch(error => ui.notifications.error(error.message));
    }, {capture: true});
  });
}
