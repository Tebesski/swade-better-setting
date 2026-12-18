import {t as sbsI18n} from "./i18n.mjs";
import {usesTargetRows} from "./chat-target-data.mjs";
import {locateCanvasPoint} from "./canvas-locate.mjs";
import {installGroupedDamageDisplay} from "./grouped-damage-display.mjs";

const observers = new Map();
const rootObservers = new WeakMap();
const wiredRoots = new WeakSet();
const descriptions = new WeakMap();

export function renderActionCard({title, icon, body = "", targets = []}) {
  const escape = foundry.utils.escapeHTML;
  const rows = targets.map(({uuid, name, img, value, controls = "", details = ""}) =>
    `<div class="sbs-action-target" data-token-uuid="${escape(uuid)}">
      <div class="sbs-action-target-heading">
        ${img ? `<img src="${escape(img)}" alt="">` : ""}
        <strong>${escape(name)}</strong>${value == null ? "" : `<span>${escape(String(value))}</span>`}
      </div>
      ${details}${controls ? `<div class="card-buttons">${controls}</div>` : ""}
    </div>`).join("");
  return `<section class="swade chat-card sbs-action-card">
    <header class="card-header flexrow"><h3>${icon ? `<i class="fa-solid fa-${escape(icon)}" aria-hidden="true"></i> ` : ""}${escape(title)}</h3></header>
    ${body ? `<div class="card-content">${body}</div>` : ""}
    ${rows ? `<div class="sbs-action-targets">${rows}</div>` : ""}
  </section>`;
}
function resolveItem(uuid) {
  if (!uuid) return;
  try { return foundry.utils.fromUuidSync(uuid); }
  catch { return undefined; } // Embedded compendium UUIDs can require an async lookup.
}

function after(anchor, node) {
  if (node && anchor.nextElementSibling !== node) anchor.after(node);
  return node ?? anchor;
}

function powerDescription(root, content, item) {
  let state = descriptions.get(root);
  if (state) {
    for (const duplicate of content.querySelectorAll(".sbs-chat-description, .sbs-chat-power-modifiers")) {
      if (duplicate !== state.accordion && duplicate !== state.modifiers) duplicate.remove();
    }
    return state;
  }
  // Reroll providers may copy already-rendered HTML into a fresh chat message.
  content.querySelectorAll(".sbs-chat-description, .sbs-chat-power-modifiers").forEach(node => node.remove());
  const description = document.createElement("section"); description.className = "sbs-power-description";
  const accordion = document.createElement("details"); accordion.className = "sbs-chat-description"; accordion.open = true;
  const divider = document.createElement("summary"); divider.className = "sbs-description-divider";
  divider.setAttribute("aria-label", sbsI18n("swade-better-setting.UI.Itemdescription_89ed70057c"));
  divider.dataset.tooltipText = sbsI18n("swade-better-setting.UI.Collapseorexpanditemdescription_53c9288942");
  const label = document.createElement("span"); label.className = "sbs-description-label"; label.textContent = sbsI18n("swade-better-setting.UI.Description_526e0087cc");
  divider.append(label); accordion.append(divider, description);
  state = {accordion}; descriptions.set(root, state);
  const powers = game.modules.get("swade-better-powers")?.api;
  const load = powers?.powerChatDescription ? powers.powerChatDescription(item) : (async () => {
    const source = document.createElement("div"); source.innerHTML = item.system.description ?? "";
    const legacy = source.querySelector(".sbs-power-modifier-summary"); legacy?.remove();
    const enrich = text => foundry.applications.ux.TextEditor.implementation.enrichHTML(text, {relativeTo: item, secrets: false});
    return {description: await enrich(source.innerHTML), modifiers: await enrich(legacy?.outerHTML ?? "")};
  })();
  void load.then(data => {
    if (!content.contains(description)) return;
    description.innerHTML = data.description;
    if (item.type !== "power" || !data.modifiers?.trim()) return;
    const modifiers = document.createElement("details"); modifiers.className = "sbs-chat-power-modifiers"; modifiers.open = true;
    const summary = document.createElement("summary"); summary.className = "sbs-description-divider";
    summary.textContent = sbsI18n("swade-better-setting.UI.PowerModifiers");
    const body = document.createElement("div"); body.className = "sbs-power-description-modifiers";
    body.innerHTML = data.modifiers;
    body.querySelectorAll(".sbs-power-modifier-summary > :is(hr, h3, summary)").forEach(node => node.remove());
    body.querySelectorAll(".sbs-power-modifier-summary").forEach(node => node.replaceWith(...node.childNodes));
    modifiers.append(summary, body);
    state.modifiers = modifiers;
    accordion.append(modifiers);
  }).catch(error => console.error("Better Setting | Power chat description", error));
  return state;
}

function layout(message, root) {
  if (message.isContentVisible === false || message.visible === false) return;
  const content = root.querySelector(".message-content");
  if (!content || (!message.rolls?.length && !content.querySelector(".swade.chat-card"))) return;
  root.classList.add("sbs-chat-card");
  const speaker = message.speaker ?? {};
  const token = game.scenes.get(speaker.scene)?.tokens.get(speaker.token);
  const actor = token?.actor ?? game.actors.get(speaker.actor);
  const header = root.querySelector(".message-header");
  if (header && actor?.testUserPermission(game.user, "LIMITED") && !header.querySelector(".sbs-chat-avatar")) {
    const portrait = root.ownerDocument.createElement("img");
    portrait.className = "sbs-chat-avatar";
    portrait.src = token && (!token.hidden || game.user.isGM) ? token.texture.src : actor.img;
    portrait.alt = "";
    header.classList.add("sbs-has-avatar");
    header.prepend(portrait);
  }
  const combat = message.flags?.["swade-better-combat"];
  const itemUuid = message.flags?.["swade-hud"]?.powerCast?.itemUuid
    ?? message.flags?.["swade-better-powers"]?.powerCast?.itemUuid
    ?? message.flags?.["swade-better-effects"]?.context?.itemUuid
    ?? combat?.attack?.itemUuid ?? combat?.damage?.itemUuid
    ?? content.querySelector("[data-item-uuid]")?.dataset.itemUuid;
  const item = resolveItem(itemUuid) ?? actor?.items.get(message.flags?.["swade-tools"]?.itemroll);
  const context = message.flags?.["swade-better-effects"]?.context ?? {};
  const weaponDamage = item?.type === "weapon" && (context.rollType === "damage"
    || message.flags?.["swade-tools"]?.rolltype === "damage");
  root.classList.toggle("sbs-weapon-damage-card", weaponDamage);
  if (weaponDamage) {
    // Tools puts an item card and raw damage formula in the speaker's flavor.
    // Keep the item header in the content, and retain unrelated warning text.
    const flavor = header?.querySelector(".flavor-text");
    flavor?.querySelectorAll(".swadetools-pseudocard").forEach(node => node.remove());
    const prefix = game.i18n.localize("SWADE.Dmg") + ":";
    flavor?.querySelectorAll(":scope > div").forEach(node => {
      if (node.textContent.trim().startsWith(prefix)) node.remove();
    });
    if (flavor && !flavor.textContent.trim() && !flavor.children.length) flavor.remove();
  }
  let rows = content.querySelector(".sbe-target-responses:not(.sbt-evasion-rows)");
  if (!usesTargetRows({item, context})) { rows?.remove(); rows = null; }
  root.classList.toggle("sbs-has-target-rows", !!rows);
  const card = content.querySelector(".swade-hud-power-cast") ?? content;
  content.querySelectorAll(".sbs-chat-item-meta").forEach(node => node.remove());
  const flags = content.querySelector(".sbe-chat-roll-flags");
  const hideItem = item?.actor?.type === "npc" && !game.user.isGM && game.settings.get("swade", "hideNpcItemChatCards");
  if (item && !hideItem) {
    let itemHeader = card.querySelector(":scope > .card-header") ?? content.querySelector(".card-header");
    if (item.type === "power" && itemHeader?.classList.contains("sbs-roll-item-header")) {
      itemHeader = content.querySelector(".card-header:not(.sbs-roll-item-header)") ?? itemHeader;
    }
    if (!itemHeader) {
      itemHeader = root.ownerDocument.createElement("header");
      itemHeader.className = "card-header flexrow sbs-roll-item-header";
      const icon = root.ownerDocument.createElement("img"); icon.src = item.img; icon.alt = "";
      const title = root.ownerDocument.createElement("strong"); title.textContent = item.name;
      itemHeader.append(icon, title); content.prepend(itemHeader);
    }
    if (item.type === "power") {
      root.classList.add("sbs-power-card");
      root.classList.toggle("sbs-damaging-power", !!String(item.system.damage ?? "").trim());
      // The HUD finishes its native card asynchronously. Reuse its header and
      // discard our interim header rather than nesting both in the result.
      for (const duplicate of content.querySelectorAll(".card-header")) if (duplicate !== itemHeader) duplicate.remove();
      if (card.firstElementChild !== itemHeader) card.prepend(itemHeader);
      const nativeTitle = itemHeader.querySelector(":scope > :is(button, a).item-name");
      if (nativeTitle) {
        const title = root.ownerDocument.createElement("h3");
        title.className = "sbs-chat-power-title";
        title.textContent = nativeTitle.textContent.trim() || item.name;
        nativeTitle.replaceWith(title);
      }
      content.querySelectorAll(".resist-rolls").forEach(group => group.remove());
    }
    if (item.type === "power" && item.system.rank && !itemHeader.querySelector(".sbs-chat-rank")) {
      const rank = root.ownerDocument.createElement("span");
      rank.className = "sbs-chat-rank"; rank.textContent = item.system.rank; itemHeader.append(rank);
    }
    let meta = content.querySelector(".sbs-chat-stats");
    if (!meta) {
      meta = root.ownerDocument.createElement("div"); meta.className = "sbs-chat-stats";
      const melee = item.type === "weapon" && (combat?.attack?.kind ?? (item.system.isMelee && !item.system.isRanged ? "melee" : null)) === "melee";
      const reach = combat?.attack?.meleeReach ?? combat?.damage?.meleeReach
        ?? (melee ? game.modules.get("swade-better-combat")?.api?.weaponMeleeReach?.(item, combat?.attack?.action) : null);
      const range = reach == null
        ? [sbsI18n("swade-better-setting.UI.Range_5de74a81b1"), item.system.range]
        : [game.i18n.localize("SWADE.Reach"), `${reach}″`];
      for (const [label, value] of [range, [sbsI18n("swade-better-setting.UI.Duration_4fc52a3c4c"), item.type === "power" ? item.system.duration : null]]) {
        if (!value) continue;
        const field = root.ownerDocument.createElement("span"), title = root.ownerDocument.createElement("strong");
        title.textContent = label + " "; field.append(title, String(value)); meta.append(field);
      }
    }
    let titleGroup = itemHeader.querySelector(":scope > .sbs-chat-title-group");
    if (!titleGroup && item.type !== "power" && meta.childElementCount) {
      const title = itemHeader.querySelector(":scope > :is(.item-name, h3, strong)");
      if (title) {
        titleGroup = root.ownerDocument.createElement("div");
        titleGroup.className = "sbs-chat-title-group";
        title.before(titleGroup);
        titleGroup.append(title);
      }
    }
    if (titleGroup && meta.parentElement !== titleGroup) titleGroup.append(meta);
    let anchor = after(itemHeader, flags);
    if (!titleGroup && meta.childElementCount) anchor = after(anchor, meta);
    if (item.system.description?.trim() || item.type === "power") {
      const description = powerDescription(root, content, item);
      after(anchor, description.accordion);
      card.querySelectorAll(":scope > .card-content").forEach(node => { node.hidden = true; });
    }
    if (item.type === "power" && !content.querySelector(".template-controls, .sbt-cast-template-controls")) {
      const templates = game.modules.get("swade-better-templates")?.api;
      const cast = game.modules.get("swade-better-powers")?.api?.getCastContext?.(message);
      const controls = templates?.castTemplateControls?.(item, message, cast, card);
      if (controls) card.append(controls);
    }
  } else if (flags && content.firstElementChild !== flags) {
    content.prepend(flags);
  }
  if (rows && rows.parentElement !== card) card.append(rows);
  const roll = content.querySelector(".swade-roll-message");
  const modifiers = [...content.querySelectorAll("details.modifiers")];
  if (roll && modifiers.length) {
    const main = modifiers[0]; main.classList.add("sbs-roll-modifier-accordion");
    for (const extra of modifiers.slice(1)) {
      const list = main.querySelector(".modifier-list"), other = extra.querySelector(".modifier-list");
      if (list && other) { list.append(...other.children); extra.remove(); }
    }
    if (roll.lastElementChild !== main) roll.append(main);
  }
  const castingOptions = content.querySelector(".sbp-cast-options-button") ?? content.querySelector("[data-sbt-cast-options]");
  const modifierAccordion = content.querySelector(".sbs-roll-modifier-accordion, details.modifiers");
  const attackOutcome = content.querySelector(".sbs-attack-outcomes");
  if (attackOutcome && modifierAccordion && modifierAccordion.previousElementSibling !== attackOutcome) {
    modifierAccordion.before(attackOutcome);
  }
  const modifierAnchor = modifierAccordion && (attackOutcome ?? modifierAccordion);
  if (castingOptions && modifierAnchor && modifierAnchor.previousElementSibling !== castingOptions) {
    modifierAnchor.before(castingOptions);
  } else if (castingOptions && !modifierAnchor) {
    const templates = castingOptions.closest(".sbt-cast-template-controls");
    if (roll && roll.lastElementChild !== castingOptions) roll.append(castingOptions);
    else if (!roll && templates) templates.before(castingOptions);
  }
  const targetFlags = content.querySelector(".sbe-chat-target-flags");
  if (targetFlags) {
    const damage = context.rollType === "damage" || message.flags?.["swade-tools"]?.rolltype === "damage"
      || message.significantRoll?.options?.rollType === "damage";
    const anchor = damage ? content.querySelector("button.calculate-wounds, button.better-combat-resolve-damage") ?? content.querySelector(".swadetools-target-title")
      : content.querySelector(".swadetools-target-title");
    if (anchor && anchor.previousElementSibling !== targetFlags) anchor.before(targetFlags);
  }
  // Notes may finish enriching after the other modules have rendered their controls.
  // Keep every note source visible at the bottom of the actual message content.
  const notes = [...root.querySelectorAll(".sbe-roll-notes")];
  const tail = [...content.children].slice(-notes.length);
  if (notes.length && !notes.every((node, index) => tail[index] === node)) content.append(...notes);
}

export function installChatLayout() {
  installGroupedDamageDisplay();
  Hooks.on("renderChatMessageHTML", (message, root) => {
    const copies = observers.get(message.id) ?? new Set();
    const previous = rootObservers.get(root);
    previous?.release();
    if (previous) copies.delete(previous.ref);
    layout(message, root);
    if (!root.classList.contains("sbs-chat-card")) return;
    // Other modules enrich their cards asynchronously. Move existing nodes so
    // native roll, damage, effect and template handlers remain attached.
    const binding = {frame: null};
    const observe = () => binding.observer.observe(root, {childList: true, subtree: true});
    binding.observer = new MutationObserver(records => {
      if (binding.frame !== null || records.every(({target}) => target.closest?.(".sbs-chat-description"))) return;
      binding.frame = requestAnimationFrame(() => {
        binding.frame = null;
        // Layout moves existing nodes. Do not observe our own changes and run
        // the entire layout again in response to them.
        binding.observer.disconnect();
        try { layout(message, root); } finally { observe(); }
      });
    });
    binding.release = () => {
      binding.observer.disconnect();
      if (binding.frame !== null) cancelAnimationFrame(binding.frame);
      binding.frame = null;
    };
    observe();
    rootObservers.set(root, binding);
    binding.ref = new WeakRef(binding);
    copies.add(binding.ref); observers.set(message.id, copies);
    if (!wiredRoots.has(root)) {
      root.addEventListener("click", event => {
        // SWADE binds its own height animation directly to the roll modifier
        // summary. Let the browser toggle details so only our CSS animates it.
        const summary = event.target.closest(".sbs-roll-modifier-accordion > summary");
        if (summary && !event.target.closest("a, button, input, select, textarea")) event.stopPropagation();
      }, {capture: true});
      root.addEventListener("click", event => {
        const portrait = event.target.closest(".sbe-target-row .sbe-target-portrait");
        if (!portrait) return;
        event.preventDefault(); event.stopImmediatePropagation();
        const token = foundry.utils.fromUuidSync(portrait.closest(".sbe-target-row").dataset.tokenUuid);
        if (!canvas.ready || token?.parent.id !== canvas.scene.id || !token.object?.visible) return ui.notifications.warn(sbsI18n("swade-better-setting.UI.Thistargetisnotvisibleon_0a78971b2e"));
        void locateCanvasPoint(token.object.center, {shared: !token.hidden && !token.isSecret});
      }, {capture: true});
      wiredRoots.add(root);
    }
    // History cards are initially detached while Foundry builds the batch.
    // Do not disconnect them based on isConnected: later hooks still enrich them.
    // Weak references let discarded cards and their observers be collected.
    // Prune only this message's copies: scanning all history per card is quadratic.
    for (const ref of copies) if (!ref.deref()) copies.delete(ref);
  });
  Hooks.on("deleteChatMessage", message => { for (const ref of observers.get(message.id) ?? []) ref.deref()?.release(); observers.delete(message.id); });
}
