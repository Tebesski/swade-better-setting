import {MODULE_ID} from "./skills.mjs";

function refreshFormulaVisibility() {
  const hide = game.settings.get(MODULE_ID, "hideRollFormula");
  const onlyPlayers = game.settings.get(MODULE_ID, "hideRollFormulaOnlyPlayers");
  document.body.classList.toggle("sbs-hide-roll-formula", hide && (!onlyPlayers || !game.user.isGM));
}

export function registerRollLayoutSettings() {
  game.settings.register(MODULE_ID, "hideRollFormula", {
    name: "swade-better-setting.UI.HideRollFormula",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: refreshFormulaVisibility
  });
  game.settings.register(MODULE_ID, "hideRollFormulaOnlyPlayers", {
    name: "swade-better-setting.UI.HideRollFormulaOnlyPlayers",
    scope: "world", config: true, type: Boolean, default: true,
    onChange: refreshFormulaVisibility
  });
}

const bindings = new WeakMap();
const targetTooltips = new WeakMap();
const targetSummaries = new WeakMap();

function prepareTargetTooltip({currentTarget: section}) {
  const list = section.querySelector(".sbs-roll-target-list");
  // Pointerover arrives before Foundry's pointerenter tooltip handler.
  if (list && list.scrollWidth > list.clientWidth + 1) {
    section.dataset.tooltipHtml = targetTooltips.get(section);
    section.dataset.tooltipDirection = "UP";
    section.dataset.tooltipClass = "sbs-roll-target-tooltip";
  } else delete section.dataset.tooltipHtml;
}

function rollTargets(app, root) {
  const buttons = [...root.querySelectorAll(".form-footer button[type=submit]")];
  if (!buttons.length) return;
  const context = app.ctx?.roll?.options?.["swade-better-effects"];
  const bound = context?.inlineDamage && context.targetUuids?.length;
  const targets = bound ? context.targetUuids.map(uuid => foundry.utils.fromUuidSync(uuid)).filter(Boolean)
    : [...(game.user.targets ?? [])];
  const selected = canvas?.ready ? canvas.tokens.controlled : [];
  const tokens = (bound || targets.length ? targets : selected).filter(token => token.visible !== false && token.isVisible !== false)
    .map(token => token.document ?? token).filter(token => !token.hidden || game.user.isGM);
  const status = tokens.length ? targets.length ? "TARGETS" : "SELECTED" : "NO TARGET";
  const summary = JSON.stringify([status, ...tokens.map(token => [token.name, token.texture.src])]);
  for (const button of buttons) {
    let section = button.querySelector(".sbs-roll-targets");
    if (!section) {
      section = root.ownerDocument.createElement("span");
      section.className = "sbs-roll-targets";
      section.addEventListener("pointerover", prepareTargetTooltip);
      button.append(section);
    }
    if (targetSummaries.get(section) === summary) continue;
    targetSummaries.set(section, summary);
    const caption = root.ownerDocument.createElement("strong");
    caption.textContent = status + (tokens.length ? ":" : "");
    const list = root.ownerDocument.createElement("span");
    list.className = "sbs-roll-target-list";
    const tooltip = root.ownerDocument.createElement("div");
    const heading = root.ownerDocument.createElement("strong");
    heading.textContent = status;
    tooltip.append(heading);
    for (const token of tokens) {
      const entry = root.ownerDocument.createElement("span");
      entry.className = "sbs-roll-target";
      const image = root.ownerDocument.createElement("img");
      image.src = token.texture.src;
      image.alt = "";
      const name = root.ownerDocument.createElement("span");
      name.textContent = token.name;
      entry.append(image, name);
      list.append(entry);
      const row = root.ownerDocument.createElement("div");
      row.append(image.cloneNode(true), name.cloneNode(true));
      tooltip.append(row);
    }
    section.replaceChildren(caption, list);
    delete section.dataset.tooltipHtml;
    targetTooltips.set(section, tooltip.outerHTML);
    section.setAttribute("aria-label", status + (tokens.length ? ": " + tokens.map(token => token.name).join(", ") : ""));
  }
}

export function installRollLayout() {
  refreshFormulaVisibility();
  const dialogs = new Set();
  const release = app => {
    const binding = bindings.get(app);
    binding?.resize.disconnect();
    binding?.mutation.disconnect();
    binding?.layout.disconnect();
    if (binding) window.removeEventListener("resize", binding.viewport);
    if (binding?.frame) cancelAnimationFrame(binding.frame);
    bindings.delete(app);
    dialogs.delete(app);
  };
  Hooks.on("closeApplicationV2", release);
  Hooks.on("renderApplicationV2", (app, root) => {
    release(app);
    if (!root.matches(".swade.roll-dialog")) return;
    const content = root.querySelector(".window-content");
    if (!content) return;
    root.querySelector(".form-footer [data-action=close]")?.remove();
    root.querySelector(".form-footer")?.classList.add("sbs-roll-footer");
    let body = content.querySelector(":scope > .sbs-roll-body");
    if (!body) {
      body = root.ownerDocument.createElement("div");
      body.className = "sbs-roll-body";
      content.prepend(body);
    }
    // Forecasts and power controls may be inserted by other modules after this
    // render hook. Keep all content except the submit footer in the scroll area.
    const containBody = () => {
      for (const child of [...content.children]) {
        if (child !== body && !child.matches(".form-footer")) body.append(child);
      }
    };
    containBody();
    dialogs.add(app);
    rollTargets(app, root);
    const list = root.querySelector("ul.modifiers");
    list?.classList.add("sbs-scroll-modifiers");
    const binding = {frame: null, rows: new Set(), height: 0};
    const measure = () => {
      binding.frame = null;
      if (!root.isConnected) return;
      const menus = root.querySelectorAll(".presets > .dropdown:not(.collapsed)");
      const bottom = menus.length ? Math.min(window.innerHeight - 12, root.getBoundingClientRect().bottom - 12) : 0;
      for (const menu of menus) {
        const selections = menu.querySelector(".selections");
        if (!selections) continue;
        const available = Math.max(40, bottom - selections.getBoundingClientRect().top - 12);
        const cap = Math.min(300, available) + "px";
        if (selections.style.maxHeight !== cap) selections.style.maxHeight = cap;
        selections.style.paddingBottom = "6px";
      }
      const position = app.position;
      const scale = position?.scale || 1;
      if (binding.height && Number.isFinite(position?.top)) {
        const top = Math.max(8, Math.min(position.top, window.innerHeight - binding.height * scale - 8));
        if (Math.abs(top - position.top) > 1) app.setPosition({top});
      }
      if (!list) return;
      const rows = list.querySelectorAll(":scope > .modifier-entry:not([hidden])");
      const visibleRows = [...rows].slice(0, 4);
      const observed = new Set(visibleRows);
      for (const row of binding.rows) if (!observed.has(row)) binding.resize.unobserve(row);
      for (const row of observed) if (!binding.rows.has(row)) binding.resize.observe(row);
      binding.rows = observed;
      const limit = rows.length > 4
        ? Math.ceil((visibleRows[3].getBoundingClientRect().bottom - visibleRows[0].getBoundingClientRect().top) / scale) + "px"
        : "";
      if (list.style.maxHeight !== limit) {
        list.style.maxHeight = limit;
      }
    };
    const schedule = () => {
      if (!binding.frame) binding.frame = requestAnimationFrame(measure);
    };
    binding.resize = new ResizeObserver(entries => {
      for (const entry of entries) if (entry.target === root)
        binding.height = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height;
      schedule();
    });
    if (list) binding.resize.observe(list);
    binding.resize.observe(root);
    const menus = root.querySelectorAll(".presets > .dropdown");
    for (const menu of menus) binding.resize.observe(menu);
    binding.mutation = new MutationObserver(schedule);
    if (list) binding.mutation.observe(list, {childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["hidden"]});
    for (const menu of menus) binding.mutation.observe(menu, {attributes: true, attributeFilter: ["class"]});
    binding.layout = new MutationObserver(() => { containBody(); schedule(); });
    binding.layout.observe(content, {childList: true});
    binding.viewport = schedule;
    window.addEventListener("resize", schedule);
    bindings.set(app, binding);
    schedule();
  });
  let targetFrame = null;
  const refresh = () => {
    if (!dialogs.size || targetFrame !== null) return;
    // Multi-target selection emits one hook per token. Rebuild badges once per frame.
    targetFrame = requestAnimationFrame(() => {
      targetFrame = null;
      for (const app of dialogs) if (app.rendered) rollTargets(app, app.element);
    });
  };
  Hooks.on("targetToken", user => { if (user === game.user) refresh(); });
  for (const hook of ["controlToken", "deleteToken", "canvasTearDown"]) Hooks.on(hook, refresh);
  const relevant = token => token && (token.controlled || game.user.targets?.has(token));
  Hooks.on("updateToken", (token, changes) => {
    if (!dialogs.size || !relevant(token.object)) return;
    if (Object.keys(changes).some(key => /^(name|texture|hidden|actorId|actorLink)(\.|$)/.test(key))) refresh();
  });
  Hooks.on("refreshToken", (token, flags) => {
    if (dialogs.size && flags.refreshVisibility && relevant(token)) refresh();
  });
}
