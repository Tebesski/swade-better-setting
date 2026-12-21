import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {chromium} from "playwright";
import {isAdvancementDraftUpdate} from "../scripts/advancement-rules.mjs";

const source = await readFile(new URL("../scripts/npc-tools.mjs", import.meta.url), "utf8");
const browser = await chromium.launch({headless: true, executablePath: process.env.LOCALAPPDATA
  + "/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-win64/chrome-headless-shell.exe"});
try {
  const page = await browser.newPage();
  const result = await page.evaluate(async ({source, draftCheck}) => {
    globalThis.game = {user: {isGM: true}, i18n: {lang: "en"}, settings: {get: () => false}};
    globalThis.CONST = {TOKEN_DISPOSITIONS: {FRIENDLY: 1, HOSTILE: -1, SECRET: -2}};
    let calculations = 0;
    const totals = [];
    const jobs = [];
    const refresh = new Function("actorRating", "sbsI18n", "MIN_CR", "advancementStrength", "encounterThreat", "formatCR",
      "MAX_FORECAST_COMBATANTS", "encounterSnapshot", "requestEncounterForecast", "cancelEncounterForecast", "threatLabel", "combatContribution", "MODULE_ID",
      source.slice(source.indexOf("function refreshThreat("), source.indexOf("function npcRankControl(")) + ";return refreshThreat;"
    )(actor => { calculations++; return {cr: actor.cr, strength: actor.cr, rated: true, manual: actor.manual, warnings: []}; },
      (key, data) => data?.p0 ?? `${key.split(".").at(-1)}: ${data?.value}`, -2, () => 1,
      (enemies, party) => { totals.push([enemies, party]); return {label: "High", threat: .5, partyWin: .5}; }, String,
      32, actor => actor.hasStats === false ? null : {}, () => new Promise(resolve => jobs.push(resolve)), () => {},
      p => p < .2 ? "Low" : "Extreme", value => value ?? 0, "swade-better-setting");
    const ally = {cr: 4, type: "character", system: {}}, enemy = {cr: 2, type: "npc", system: {}};
    const combatants = [{actor: ally, id: "ally", token: {disposition: 1}}, ...Array.from({length: 20}, () => ({actor: enemy, token: {disposition: -1}}))];
    const app = {viewed: {combatants}}, roots = [document.createElement("section"), document.createElement("section")];
    for (const root of roots) root.innerHTML = '<ol class="combat-tracker"><li class="combatant" data-combatant-id="ally"><span class="token-name">Ally</span></li></ol>';
    const chance = (root = roots[0]) => root.querySelector(".sbs-threat-scale").dataset.tooltip.split("<br>").at(-1);
    const ratings = new Map();
    for (const root of roots) refresh(app, root, ratings);
    for (const root of roots) {
      const badge = root.querySelector(".sbs-combatant-cr");
      if (badge?.textContent !== "CR 4" || badge.matches("[data-tooltip], [data-tooltip-text], [title]")) {
        throw Error("The combatant's CR should display without a tooltip");
      }
    }
    if (calculations !== 2) throw Error("Duplicate linked actors or popout caused redundant calculations");
    if (JSON.stringify(totals) !== "[[40,4],[40,4]]") throw Error("Combatant multiplicity lost");
    if (chance() !== "PartyWinChance: —") throw Error("Pending forecast exposed a budget percentage");
    enemy.cr = 3;
    refresh(app, roots[0]);
    if (calculations !== 4 || totals.at(-1)[0] !== 60) throw Error("Actor edits left stale ratings");
    jobs[2]({wins: 0, unresolved: 0, trials: 10});
    jobs[0]({wins: 10, unresolved: 0, trials: 10});
    await Promise.resolve();
    if (roots[0].querySelector("strong").textContent !== "Extreme") throw Error("Stale forecast overrode the latest roster");
    if (chance() !== "PartyWinChance: 0%") throw Error("Modeled win chance missing");
    jobs[1]({wins: 0, unresolved: 10, trials: 10});
    await Promise.resolve();
    if (roots[1].querySelector(".sbs-threat-pointer")) throw Error("Unresolved fights incorrectly showed a point estimate");
    enemy.manual = true;
    refresh(app, roots[0]);
    if (jobs.length !== 4) throw Error("Manual CR blocked a forecast with usable combat stats");
    jobs[3]({wins: 9, unresolved: 0, trials: 10});
    await Promise.resolve();
    if (chance() !== "PartyWinChance: 90%") throw Error("Manual CR replaced the modeled win chance");
    enemy.flags = {"swade-better-setting": {npc: {combatContribution: 25}}};
    refresh(app, roots[0]);
    if (jobs.length !== 5) throw Error("Support contribution blocked the direct combat forecast");
    jobs[4]({wins: 9, unresolved: 0, trials: 10});
    await Promise.resolve();
    if (!roots[0].textContent.includes("Low") || chance() !== "PartyWinChance: —") throw Error("Support should preserve the direct threat band and leave the win chance unknown");
    enemy.hasStats = false;
    refresh(app, roots[0]);
    if (jobs.length !== 5 || !roots[0].textContent.includes("High") || chance() !== "PartyWinChance: —") throw Error("CR-only encounter should use a rough band without a win chance");
    enemy.hasStats = true;
    delete enemy.flags;
    refresh(app, roots[0]);
    jobs[5](null);
    await Promise.resolve();
    if (!roots[0].textContent.includes("High") || chance() !== "PartyWinChance: —") throw Error("Unavailable forecast showed a win chance");
    refresh(app, roots[0]);
    jobs.at(-1)({wins: 90, unresolved: 5, trials: 100});
    await Promise.resolve();
    if (!roots[0].textContent.includes("Low") || chance() !== "PartyWinChance: —") throw Error("Unfinished fights counted as party wins");

    const hooks = new Map();
    globalThis.Hooks = {on: (name, callback) => hooks.set(name, callback)};
    globalThis.CONFIG = {Actor: {documentClass: class {}}};
    document.body.append(...roots);
    globalThis.ui = {combat: {viewed: app.viewed, element: roots[0], popout: {viewed: app.viewed, element: roots[1]}}};
    const draftUpdate = new Function("MODULE_ID", "advancementFlag", "advancementPath", "return " + draftCheck)(
      "swade-better-setting", "characterAdvancement", "flags.swade-better-setting.characterAdvancement");
    new Function("wrapMethod", "actorCRControl", "refreshThreat", "cancelEncounterForecast", "isAdvancementDraftUpdate",
      source.slice(source.indexOf("export function installNPCTools")).replace("export ", "") + ";installNPCTools();"
    )(() => {}, () => {}, refresh, () => {}, draftUpdate);
    const frames = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    ally.id = "base";
    const trackedToken = Object.assign(combatants[0].token, {actorId: ally.id});
    const calls = totals.length;
    for (let i = 0; i < 100; i++) {
      hooks.get("updateActor")({id: "unrelated"}, {name: "Other"});
      hooks.get("updateActor")(ally, {"flags.swade-better-setting.characterAdvancement.draft": {}});
      hooks.get("updateToken")(trackedToken, {_id: "token", x: i});
      hooks.get("updateCombatant")(combatants[0], {initiative: i, system: {cardValue: i, hasJoker: false}});
    }
    await frames();
    if (totals.length !== calls) throw Error("Unrelated updates, token moves or initiative draws refreshed the encounter");
    for (let i = 0; i < 100; i++) hooks.get("updateItem")({actor: ally});
    await frames();
    if (totals.length !== calls + 2) throw Error("Tracked changes did not batch into one refresh per view");
    hooks.get("updateActiveEffect")({parent: {documentName: "Item", actor: ally}});
    await frames();
    if (totals.length !== calls + 4) throw Error("An effect on an owned item did not refresh both views");
    const jobCount = jobs.length;
    const before = calculations;
    game.user.isGM = false;
    for (const root of roots) {
      refresh(app, root);
      if (root.querySelector(".sbs-encounter-threat, .sbs-combatant-cr")) throw Error("Player can see a threat panel or rating");
    }
    if (calculations !== before || jobs.length !== jobCount) throw Error("Player client calculated encounter threat");
    game.i18n.localize = key => ({"COMBATANT.Show": "Show", "COMBATANT.ToggleDead": "Translated legacy defeat"})[key] ?? key;
    const controls = document.createElement("div");
    controls.innerHTML = '<button class="combatant-control active" data-tooltip="COMBATANT.ToggleVis" aria-label="COMBATANT.ToggleVis"></button>'
      + '<button class="combatant-control" data-tooltip="COMBATANT.ToggleDead" aria-label="Translated legacy defeat"></button>';
    hooks.get("renderCombatTracker")(app, controls);
    const [visibility, defeat] = controls.children;
    if (visibility.dataset.tooltip !== "COMBATANT.Show" || visibility.getAttribute("aria-label") !== "Show"
      || defeat.dataset.tooltip !== "COMBATANT.ToggleDead") throw Error("Combatant translation compatibility failed");
    return true;
  }, {source, draftCheck: isAdvancementDraftUpdate.toString()});
  assert.equal(result, true);
  console.log("PASS encounter refresh: linked actors, update filtering and batching, win chance fallback, manual inputs, and GM-only visibility");
} finally { await browser.close(); }
