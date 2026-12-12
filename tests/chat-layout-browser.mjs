import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {chromium} from "playwright";

const main = await readFile(new URL("../scripts/main.mjs", import.meta.url), "utf8");
assert.match(main, /Hooks\.once\("setup", \(\) => \{[^]*?installChatLayout\(\)[^]*?\n\}\);/);
const source = (await Promise.all(["canvas-locate.mjs", "chat-layout.mjs"]
  .map(file => readFile(new URL(`../scripts/${file}`, import.meta.url), "utf8")))).join("\n");
const css = await readFile(new URL("../styles/chat.css", import.meta.url), "utf8");
const browser = await chromium.launch({headless: true, executablePath: process.env.LOCALAPPDATA
  + "/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-win64/chrome-headless-shell.exe"});
try {
  const page = await browser.newPage();
  await page.setContent("<!doctype html><html><body></body></html>");
  await page.addStyleTag({content: css});
  const errors = [];
  page.on("pageerror", error => (errors.push(error.message), console.error(error.message)));
  await page.evaluate(async source => {
    const hooks = new Map();
    globalThis.Hooks = {on: (name, fn) => hooks.set(name, fn)};
    const item = {type: "power", name: "Launch", img: "", system: {rank: "Novice", range: "10", duration: "Instant", damage: "2d4"}};
    const weapon = {type: "weapon", name: "Fire Hurl", img: "", system: {range: "6/12/24", description: "<p>Weapon description</p>"}};
    globalThis.game = {scenes: new Map(), actors: new Map(), user: {}, settings: {get: () => false}, modules: new Map([
      ["swade-better-powers", {api: {powerChatDescription: async item => item.type === "power"
        ? {description: "<p>Saved power description</p>", modifiers: '<section class="sbs-power-modifier-summary"><hr><h3>Modifiers</h3><ul><li>Damaging modifier</li></ul></section>'}
        : {description: item.system.description, modifiers: ""}}}]
    ])};
    globalThis.foundry = {utils: {fromUuidSync: uuid => uuid === "Item.weapon" ? weapon : item}};
    const instrumented = source.replace("function layout(message, root) {", "function layout(message, root) { globalThis.layoutRuns = (globalThis.layoutRuns ?? 0) + 1;");
    new Function("sbsI18n", "usesTargetRows", instrumented.replace(/^import .*;\r?\n/gm, "").replaceAll("export ", "")
      + ";installChatLayout();")(key => key.endsWith(".PowerModifiers") ? "Power Modifiers" : key, () => true);
    const render = hooks.get("renderChatMessageHTML");
    const roots = [];
    // Foundry renders a batch of saved cards before attaching the chat log.
    for (let i = 0; i < 3; i++) {
      const root = document.createElement("article"); root.className = "chat-message";
      root.innerHTML = '<header class="message-header"></header><div class="message-content"><div class="swade-roll-message"><div class="targets">Legacy targets</div><details class="modifiers"><summary>Modifiers</summary><ul class="modifier-list"></ul></details><div class="dice-roll">9</div></div></div>';
      render({id: String(i), rolls: [{}], flags: {"swade-better-powers": {powerCast: {itemUuid: "Item.test"}}}}, root);
      roots.push(root);
    }
    // Other modules finish their own render work while these roots are detached.
    for (const root of roots) {
      root.querySelector(".message-content").insertAdjacentHTML("beforeend", '<header class="card-header"><button class="item-name"><h3>Launch</h3></button></header><details class="sbe-chat-roll-flags"><summary>Flags</summary></details><button class="sbp-cast-options-button">Casting Options</button><section class="sbe-target-responses">Target results</section>');
    }
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    document.body.append(...roots);
    for (const root of roots) {
      if (!root.classList.contains("sbs-power-card")) throw Error("History card layout missing");
      if (root.querySelectorAll(".card-header").length !== 1) throw Error("Duplicate header; layout runs=" + globalThis.layoutRuns + "; visibility=" + document.visibilityState);
      if (!root.querySelector(".card-header + .sbe-chat-roll-flags + .sbs-chat-stats + .sbs-chat-description")) throw Error("History header/flags/description ordering incorrect");
      if (!root.querySelector(".sbs-power-description").textContent.includes("Saved power description")) throw Error("History description missing");
      if (root.querySelector(".card-header button, .card-header a")
        || root.querySelector(".card-header h3")?.textContent !== "Launch") throw Error("Power title should be plain text");
      const powerModifiers = root.querySelector(".sbs-chat-description > .sbs-power-description + .sbs-chat-power-modifiers");
      if (powerModifiers?.querySelector("summary")?.textContent !== "Power Modifiers"
        || powerModifiers.querySelector("li")?.textContent !== "Damaging modifier"
        || powerModifiers.querySelector("hr, h3, .sbs-power-modifier-summary")
        || getComputedStyle(powerModifiers).borderBlockWidth !== "0px") throw Error("Power Modifiers should have a distinct, divider-free accordion");
      if (!root.querySelector(".swade-roll-message > .sbp-cast-options-button + details.modifiers:last-child")) throw Error("History roll controls ordering incorrect");
      if (getComputedStyle(root.querySelector(".targets")).display !== "none") throw Error("Legacy targets still visible");
    }
    // Each copy (sidebar/popout) remains independently observed on later updates.
    const first = roots[0], button = first.querySelector(".sbp-cast-options-button");
    const before = globalThis.layoutRuns;
    first.querySelector(".message-content").append(button);
    // Simulate a rapid burst from another module (dice rendering, controls).
    for (let i = 0; i < 100; i++) first.querySelector(".message-content").append(document.createElement("span"));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (button.nextElementSibling?.matches("details.modifiers") !== true) throw Error("First history observer disconnected during batch rendering");
    if (globalThis.layoutRuns !== before + 1) throw Error("Layout was not batched or reacted to its own DOM changes");
    first.querySelector(".message-content").append(document.createElement("span"));
    await Promise.resolve();
    hooks.get("deleteChatMessage")({id: "0"});
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (globalThis.layoutRuns !== before + 1) throw Error("Deleted message retained a scheduled layout");

    const target = {parent: {id: "active-scene"}, object: {visible: true, center: {x: 120, y: 360}}};
    const canvasCalls = [];
    globalThis.CONFIG = {Canvas: {pings: {types: {PULSE: "pulse"}}}};
    globalThis.canvas = {
      ready: true, scene: target.parent,
      animatePan: point => canvasCalls.push(["pan", point]),
      ping: (point, options) => canvasCalls.push(["ping", point, options]),
    };
    const fromUuid = foundry.utils.fromUuidSync;
    foundry.utils.fromUuidSync = uuid => uuid === "Scene.active-scene.Token.target" ? target : fromUuid(uuid);
    const targetRows = roots[1].querySelector(".sbe-target-responses");
    targetRows.innerHTML = '<details class="sbe-target-row" data-token-uuid="Scene.active-scene.Token.target"><summary><img class="sbe-target-portrait" alt=""><span class="sbe-target-controls"><span class="sbe-target-roll-box"><a>6</a></span><span class="sbe-target-roll-box"><a>5</a></span></span></summary></details>';
    const portrait = targetRows.querySelector(".sbe-target-portrait");
    portrait.dispatchEvent(new MouseEvent("click", {bubbles: true, cancelable: true, shiftKey: true}));
    if (JSON.stringify(canvasCalls) !== JSON.stringify([
      ["pan", {x: 120, y: 360}], ["ping", {x: 120, y: 360}, {pull: false, style: "pulse"}],
    ])) throw Error("Target portrait should pan and send a regular ping to the same point");
    game.release = {build: 371};
    game.user.broadcastActivity = activity => canvasCalls.push(["broadcast", activity.ping.pull]);
    canvas.stage = {scale: {x: 1}};
    canvas.controls = {handlePing(_user, _point, ping) { canvasCalls.push(["local", ping.pull, ping.constrainPan]); }};
    portrait.click();
    target.hidden = true;
    portrait.click();
    if (JSON.stringify(canvasCalls.slice(2)) !== JSON.stringify([
      ["broadcast", false], ["local", true, "scene"], ["local", true, "scene"]
    ])) throw Error("V14.371 should constrain only the local camera and keep hidden token pings private");
    if (portrait.closest("details").open) throw Error("Portrait click opened the target details");
    if (getComputedStyle(targetRows.querySelector(".sbe-target-controls")).gap !== "5px"
      || getComputedStyle(targetRows.querySelector(".sbe-target-roll-box > a")).padding !== "2px 4px") {
      throw Error("Target action spacing is incorrect");
    }
    const targetRow = portrait.closest("details");
    targetRow.insertAdjacentHTML("beforeend", "<div class='sbe-target-flags'>Target flags</div>");
    const flags = roots[1].querySelector(".sbe-chat-roll-flags");
    flags.insertAdjacentHTML("beforeend", "<div>Flags</div>");
    const modifiers = roots[1].querySelector("details.modifiers");
    modifiers.querySelector(".modifier-list").innerHTML = "<li>Modifier</li>";
    modifiers.querySelector("summary").addEventListener("click", event => {
      event.preventDefault();
      throw Error("SWADE's height animation intercepted the Modifiers transition");
    });
    const powerModifiers = roots[1].querySelector(".sbs-chat-power-modifiers");
    const powerDescription = powerModifiers.parentElement;
    powerDescription.open = false;
    await new Promise(resolve => setTimeout(resolve, 180));
    if (powerModifiers.checkVisibility({contentVisibilityAuto: true}) && powerModifiers.getBoundingClientRect().height) {
      throw Error("Power Modifiers remain visible when Description is closed");
    }
    powerDescription.open = true;
    powerModifiers.open = false;
    await new Promise(resolve => setTimeout(resolve, 180));
    for (const accordion of [targetRow, flags, modifiers, powerModifiers]) {
      const summary = accordion.querySelector("summary");
      const height = () => accordion.getBoundingClientRect().height;
      const collapsed = height();
      if (!summary.checkVisibility() || collapsed + 1 < summary.getBoundingClientRect().height) {
        throw Error(`${accordion.className} header is clipped`);
      }
      summary.click();
      const openingHeight = height();
      await new Promise(resolve => setTimeout(resolve, 180));
      if (!accordion.open || height() <= openingHeight || openingHeight > collapsed + 1) {
        throw Error("Chat accordion failed to expand smoothly");
      }
      summary.click();
      if (height() <= collapsed) throw Error("Chat accordion snapped closed");
      await new Promise(resolve => setTimeout(resolve, 180));
      if (accordion.open || Math.abs(height() - collapsed) > 1) throw Error("Chat accordion failed to close");
    }
    if (getComputedStyle(targetRows).borderTopWidth !== "0px" || getComputedStyle(targetRow).borderBottomWidth !== "0px") {
      throw Error("Target rows still have dividers");
    }

    for (const withModifiers of [true, false]) {
      const root = document.createElement("article");
      root.className = "chat-message";
      root.innerHTML = '<div class="message-content"><div class="swade-roll-message"><div class="dice-roll">11</div>'
        + (withModifiers ? '<details class="modifiers"><summary>Modifiers</summary></details>' : '')
        + '</div><div class="card-buttons template-controls sbt-cast-template-controls"><h4 class="actions-subheading">Available Templates</h4>'
        + '<span class="flexrow" style="display: flex"><button data-template="swcone" style="transition: all .2s">Cone</button>'
        + '<button data-template="stream">Stream</button></span><button data-sbt-cast-options>Cast Options</button></div></div>';
      document.body.append(root);
      const options = root.querySelector("[data-sbt-cast-options]");
      let opened = false;
      options.addEventListener("click", () => { opened = true; });
      render({id: "template-fallback-" + withModifiers, rolls: [{}]}, root);
      const roll = root.querySelector(".swade-roll-message");
      if (options.parentElement !== roll || options.previousElementSibling !== roll.querySelector(".dice-roll")
        || (withModifiers && !options.nextElementSibling?.matches("details.modifiers"))) {
        throw Error("Template Cast Options should appear below the roll, above Modifiers");
      }
      options.click();
      if (!opened || options.getBoundingClientRect().width !== roll.getBoundingClientRect().width) {
        throw Error("Template Cast Options should keep its click handler and span the roll width");
      }
      const panel = root.querySelector(".template-controls");
      if (getComputedStyle(panel).borderRadius !== "5px" || getComputedStyle(panel.querySelector(".flexrow")).gap !== "4px"
        || panel.querySelector("h4").checkVisibility() || getComputedStyle(panel.querySelector("button")).transitionDuration !== "0s") {
        throw Error("Template panel should have rounded corners, spaced buttons, and no visible heading or button transitions");
      }
    }

    for (const native of [false, true]) {
      const root = document.createElement("article");
      root.className = "chat-message";
      root.innerHTML = '<div class="message-content"><details class="sbe-chat-roll-flags"><summary>Flags</summary></details></div>';
      if (native) root.querySelector(".message-content").insertAdjacentHTML("afterbegin", '<div class="swade chat-card item-card"><header class="card-header flexrow"><img><button class="item-name"><h3>Fire Hurl</h3></button></header></div>');
      const title = root.querySelector(".item-name");
      const message = {id: "weapon-" + native, rolls: [{}], flags: {"swade-better-effects": {context: {itemUuid: "Item.weapon"}}}};
      document.body.append(root);
      render(message, root);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const range = root.querySelector(".sbs-chat-title-group > :is(.item-name, strong) + .sbs-chat-stats");
      if (!range?.textContent.endsWith("6/12/24")) throw Error("Range missing directly under the attack name");
      if (native && range.previousElementSibling !== title) throw Error("Native title button was replaced");
      if (getComputedStyle(range).borderBottomWidth !== "0px") throw Error("Range has a trailing divider");
      const summary = root.querySelector(".sbe-chat-roll-flags + .sbs-chat-description > summary");
      const paragraph = summary?.nextElementSibling.querySelector("p");
      if (!paragraph || !summary.parentElement.open) throw Error("Attack description should start expanded");
      if (!summary.querySelector(".sbs-description-label")?.checkVisibility()) throw Error("Description label missing");
      if (paragraph.getBoundingClientRect().top - summary.getBoundingClientRect().bottom > 4) throw Error("Excess gap above the description");
      summary.click();
      if (summary.parentElement.open) throw Error("Description accordion did not collapse");
    }
  }, source);
  assert.deepEqual(errors, []);
  console.log("PASS saved chat history, target actions, Cast Options placement, and template panel styling");
} finally { await browser.close(); }
