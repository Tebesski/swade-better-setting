import assert from "node:assert/strict";
import {once} from "node:events";
import {readFile} from "node:fs/promises";
import {createServer} from "node:http";
import {chromium} from "playwright";

const assets = new Map();
for (const file of ["scripts/encounter-job.mjs", "scripts/encounter-worker.mjs", "scripts/encounter-forecast.mjs",
  "scripts/npc-math.mjs", "scripts/npc-defenses.mjs", "scripts/i18n.mjs", "lang/en.json"]) {
  assets.set(`/${file}`, await readFile(new URL(`../${file}`, import.meta.url)));
}
const app = createServer((_request, response) => response.writeHead(200, {"Content-Type": "text/html"}).end("<!doctype html>"));
const cdn = createServer((request, response) => {
  const asset = assets.get(request.url);
  if (!asset) return response.writeHead(404).end();
  const mime = request.url.endsWith(".json") ? "application/json" : "text/javascript";
  response.writeHead(200, {"Content-Type": mime, "Access-Control-Allow-Origin": "*"}).end(asset);
});

let browser;
try {
  await Promise.all([app, cdn].map(server => once(server.listen(0, "127.0.0.1"), "listening")));
  browser = await chromium.launch({headless: true, executablePath: process.env.LOCALAPPDATA
    + "/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-win64/chrome-headless-shell.exe"});
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${app.address().port}`);
  const forecast = await page.evaluate(async origin => {
    const {requestEncounterForecast} = await import(`${origin}/scripts/encounter-job.mjs`);
    const {referencePC} = await import(`${origin}/scripts/npc-math.mjs`);
    const combatant = {profile: referencePC(0)};
    const immune = {profile: {...combatant.profile, damageDefenses: [{selector: "immunity", value: 0}]}};
    return requestEncounterForecast({}, [[immune], [combatant]], 4);
  }, `http://127.0.0.1:${cdn.address().port}`);
  assert.equal(forecast?.trials, 2048);
  assert.ok(forecast.wins > 2000);
  console.log("PASS encounter forecast with scripts served from a separate origin");
} finally {
  await browser?.close();
  await Promise.all([app, cdn].map(server => new Promise(resolve => server.close(resolve))));
}
