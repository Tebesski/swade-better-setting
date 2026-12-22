import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {chromium} from "playwright";

const source = await readFile(new URL("../scripts/roll-layout.mjs", import.meta.url), "utf8");
const css = await readFile(new URL("../styles/better-setting.css", import.meta.url), "utf8");
const browser = await chromium.launch({headless: true, executablePath: process.env.LOCALAPPDATA
  + "/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-win64/chrome-headless-shell.exe"});
try {
  const page = await browser.newPage();
  await page.setContent('<form class="application swade roll-dialog" style="width:480px"><div class="window-content"><ul class="modifiers" style="margin:0;padding:0">'
    + Array.from({length: 6}, (_, i) => `<li class="modifier-entry" style="height:${i < 4 ? 20 : 50}px">Modifier ${i}</li>`).join("")
    + '</ul><fieldset class="formula"><legend>Formula</legend><textarea readonly>1d6</textarea></fieldset>'
    + '<footer class="form-footer"><button type="submit">Roll</button></footer></div></form>'
    + '<form id="settings-config"><div class="form-group"><input type="checkbox" name="swade-better-setting.hideRollFormula"></div>'
    + '<div class="form-group" id="only-players"><input type="checkbox" name="swade-better-setting.hideRollFormulaOnlyPlayers" checked></div></form>');
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.evaluate(async source => {
    const hooks = new Map();
    globalThis.Hooks = {on: (name, fn) => hooks.set(name, fn)};
    const settings = new Map();
    const values = new Map();
    globalThis.game = {user: {targets: new Set(), isGM: true}, settings: {
      register: (_module, key, config) => settings.set(key, config),
      get: (_module, key) => values.get(key) ?? settings.get(key).default
    }};
    globalThis.canvas = {ready: true, tokens: {controlled: []}};
    const observations = new Set();
    const NativeResizeObserver = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class extends NativeResizeObserver {
      observe(node) { observations.add(node); super.observe(node); }
      unobserve(node) { observations.delete(node); super.unobserve(node); }
      disconnect() { observations.clear(); super.disconnect(); }
    };
    const instrumented = source.replace("function rollTargets(root) {", "function rollTargets(root) { globalThis.targetBuilds = (globalThis.targetBuilds ?? 0) + 1;");
    new Function("MODULE_ID", instrumented.replace(/^import .*;\r?\n/gm, "").replaceAll("export ", "")
      + ";registerRollLayoutSettings();installRollLayout();")("swade-better-setting");
    const root = document.querySelector("form"), app = {rendered: true, element: root, setPosition: () => {}};
    const frames = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    hooks.get("renderApplicationV2")(app, root);
    await frames();
    if (root.querySelector("ul.modifiers").style.maxHeight !== "80px") throw Error("Only the first four modifier rows should determine the scroll height");
    const before = globalThis.targetBuilds;
    const target = {visible: true, name: "Target", document: {texture: {src: ""}, hidden: false}};
    game.user.targets.add(target);
    const targetHook = [...hooks].find(([key]) => key.includes("targetToken"))[1];
    for (let i = 0; i < 100; i++) targetHook({});
    await frames();
    if (globalThis.targetBuilds !== before) throw Error("Another player's targets rebuilt local roll badges");
    for (let i = 0; i < 100; i++) targetHook(game.user);
    await frames();
    if (globalThis.targetBuilds !== before + 1) throw Error("Selection burst rebuilt target badges more than once");
    const badge = root.querySelector(".sbs-roll-targets");
    if (!badge.textContent.includes("Target")) throw Error("Latest targets missing");
    const list = root.querySelector(".sbs-roll-target-list");
    list.style.width = "15px";
    list.style.overflow = "hidden";
    list.style.display = "block";
    if (badge.dataset.tooltipHtml) throw Error("Target overflow was checked during the dialog update");
    badge.dispatchEvent(new PointerEvent("pointerover", {bubbles: true}));
    if (!badge.dataset.tooltipHtml?.includes("Target")) throw Error("A clipped target didn't expose its tooltip on hover");
    list.style.width = "300px";
    badge.dispatchEvent(new PointerEvent("pointerover", {bubbles: true}));
    if (badge.dataset.tooltipHtml) throw Error("An unclipped target still has an overflow tooltip");
    hooks.get("updateToken")({object: target}, {x: 100});
    await frames();
    if (globalThis.targetBuilds !== before + 1) throw Error("Token motion refreshed an unchanged target list");
    hooks.get("refreshToken")(target, {refreshVisibility: true});
    await frames();
    if (root.querySelector(".sbs-roll-target-list") !== list) throw Error("An unchanged visibility refresh replaced the target list");
    target.visible = false;
    hooks.get("refreshToken")(target, {refreshVisibility: true});
    await frames();
    if (!root.querySelector(".sbs-roll-targets").textContent.includes("NO TARGET")) throw Error("The list kept a target which can no longer be seen");
    const removed = root.querySelector(".modifier-entry");
    removed.remove();
    await frames();
    if (observations.has(removed)) throw Error("Removed modifier row remains observed");
    targetHook(game.user);
    app.rendered = false;
    hooks.get("closeApplicationV2")(app);
    await frames();
    if (observations.size || globalThis.targetBuilds !== before + 3) throw Error("Closed dialog retained work or observers");

    // Load production CSS after the existing scroll measurements.
    const style = document.createElement("style");
    globalThis.verifyFormula = css => {
      style.textContent = css.replace(/^@import .*;$/gm, "");
      document.head.append(style);
      const visible = selector => Boolean(document.querySelector(selector).getClientRects().length);
      const set = (key, value) => {
        values.set(key, value);
        settings.get(key).onChange();
      };
      if (visible("#only-players") || !visible("fieldset.formula")) throw Error("Incorrect default visibility");
      document.querySelector('[name="swade-better-setting.hideRollFormula"]').checked = true;
      if (!visible("#only-players")) throw Error("The player-only checkbox did not appear");
      set("hideRollFormula", true);
      if (!visible("fieldset.formula")) throw Error("A GM lost their formula with player-only enabled");
      game.user.isGM = false;
      settings.get("hideRollFormula").onChange();
      if (visible("fieldset.formula")) throw Error("A player could still see the formula");
      root.querySelector("fieldset.formula").insertAdjacentHTML("beforeend", '<div><input name="noAcing" type="checkbox"></div>');
      if (visible("fieldset.formula textarea") || !visible("[name=noAcing]")) throw Error("Damage options were hidden alongside the formula or exposed it");
      game.user.isGM = true;
      set("hideRollFormulaOnlyPlayers", false);
      if (visible("fieldset.formula textarea")) throw Error("A GM could still see the formula in everyone mode");
      set("hideRollFormula", false);
      if (!visible("fieldset.formula textarea")) throw Error("Turning off the setting did not restore the formula");
    };
  }, source);
  await page.evaluate(css => globalThis.verifyFormula(css), css);
  assert.deepEqual(errors, []);
  console.log("PASS roll layout: target batching, observer cleanup, and formula visibility");
} finally { await browser.close(); }
