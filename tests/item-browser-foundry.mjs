import assert from "node:assert/strict";
import {chromium} from "playwright";

const browser = await chromium.launch({headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE
  ?? process.env.LOCALAPPDATA + "/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-win64/chrome-headless-shell.exe"});
try {
  const page = await browser.newPage({viewport: {width: 1440, height: 1000}});
  page.setDefaultTimeout(10000);
  page.on("pageerror", error => console.warn(error.message));
  await page.goto("http://localhost:30042");
  await page.locator("select[name=userId]").selectOption({label: "Gamemaster"});
  await page.getByRole("button", {name: "Join Game Session", exact: true}).click();
  await page.waitForFunction(() => globalThis.game?.ready, null, {timeout: 60000});
  assert.equal(await page.evaluate(() => game.world.id), "maneuver-qa");
  try {
    await page.evaluate(async () => {
    document.querySelectorAll("#notifications .notification[data-id]").forEach(node => ui.notifications.remove(Number(node.dataset.id)));
    const originalError = ui.notifications.error.bind(ui.notifications);
    ui.notifications.error = (...args) => { console.error(...args); return originalError(...args); };
    const qa = globalThis.itemBrowserQA = {};
    qa.pack = await foundry.documents.collections.CompendiumCollection.createCompendium({
      name: "qa-item-browser-" + foundry.utils.randomID(6).toLowerCase(), label: "QA Item Browser", type: "Item", system: "swade"
    });
    const power = {name: "QA Browser Bolt", type: "power", system: {rank: "Seasoned", range: "@spi", pp: 3, templates: {medium: true}}};
    qa.items = await Item.createDocuments([
      {name: "QA Sheet Edge", type: "edge"}, {name: "QA Second Edge", type: "edge"},
      {name: "QA Browser Edge", type: "edge", system: {category: "Combat"}, flags: {"swade-better-effects": {tags: ["qa-combat"]}}},
      {name: "QA Browser Hindrance", type: "hindrance", system: {severity: "either"}},
      {name: "QA Browser Action", type: "action", system: {actions: {trait: "Athletics", additional: {second: {name: "Second", override: "Vigor"}}}}},
      power
    ]);
    await Item.createDocuments([
      {name: "QA Indexed Edge", type: "edge"},
      {name: "QA Browser Armor", type: "armor", system: {price: 250, minStr: "d8", locations: {torso: true}, isHeavyArmor: true}},
      {name: "QA Browser Relic", type: "gear", effects: [{name: "QA Browser Effect", flags: {"swade-better-effects": {tags: ["qa-ward"]}}}]},
      ...Array.from({length: 53}, (_, i) => ({name: `QA Browser Weapon ${i + 1}`, type: "weapon", system: {ap: 2, range: "6/12/24"}}))
    ], {pack: qa.pack.collection});
    qa.actor = await Actor.create({name: "QA Item Browser PC", type: "character",
      flags: {"swade-better-powers": {spellcastingEntries: {qa: {id: "qa", arcane: "QA Casting", name: "QA Casting", trait: "Focus"}}}},
      items: [...qa.items.slice(0, 2).map(item => item.toObject()),
        {name: "QA Existing Power", type: "power", system: {arcane: "QA Casting", actions: {trait: "Focus"}}}]});
    await qa.actor.sheet.render({force: true});
    });
  page.on("console", msg => { if (msg.type() === "error") console.warn(msg.text().slice(0, 1000)); });
  const tab = async name => {
    await page.evaluate(name => itemBrowserQA.actor.sheet.changeTab(name, "primary"), name);
    return page.locator(`.swade.sheet.actor .sheet-body[data-tab="${name}"].active`).last();
  };
  const open = async (section, selector) => {
    await section.locator(selector).first().click();
    const app = page.locator(".sbs-item-browser").last();
    await app.getByRole("status").filter({hasText: /Results: /}).waitFor();
    return app;
  };
  const close = async app => app.locator('.window-header [data-action="close"]').click();
  const filter = async (app, key, value) => app.locator(`select[data-facet="${key}"]`).selectOption(value);
  const query = (app, text) => app.locator("[data-item-query]").fill(text);
  const row = (app, name) => app.locator('li[data-uuid]').filter({hasText: name}).first();
    const edges = await tab("edges");
    const search = edges.locator('.sbs-sheet-item-search input');
    await search.fill("qa sheet*");
    assert.equal(await edges.locator("li.sbs-sheet-filtered").count(), 1);
    await search.fill("");
    const edge = await open(edges, '[data-type="edge"][data-action="createDocument"]');
    await filter(edge, "category", "combat");
    await edge.locator('[data-facet="flag"]').fill("qa-combat");
    await edge.getByRole("status").filter({hasText: /^Results: 1$/}).waitFor();
    await row(edge, "QA Browser Edge").locator('[data-action="preview"]').click();
    await page.waitForFunction(() => itemBrowserQA.items.find(item => item.name === "QA Browser Edge").sheet.rendered);
    assert.equal(await page.evaluate(() => itemBrowserQA.actor.items.some(item => item.name === "QA Browser Edge")), false);
    await page.evaluate(() => itemBrowserQA.items.find(item => item.name === "QA Browser Edge").sheet.close());
    await row(edge, "QA Browser Edge").locator('[data-action="select"]').click();
    await page.waitForFunction(() => itemBrowserQA.actor.items.some(item => item.name === "QA Browser Edge"));
    assert.equal(await page.evaluate(() => itemBrowserQA.actor.items.find(item => item.name === "QA Browser Edge").sheet.rendered), false);
    await page.getByText("QA Browser Edge was successfully added.", {exact: true}).waitFor();
    await close(edge);

    await page.evaluate(async () => {
      const {pack, actor} = itemBrowserQA;
      const original = pack.getIndex;
      let release, entered;
      const gate = new Promise(resolve => { release = resolve; });
      const reading = new Promise(resolve => { entered = resolve; });
      pack.getIndex = async function (options) {
        if (options?.fields?.includes("system.category")) { entered(); await gate; }
        return original.call(this, options);
      };
      let timeout;
      try {
        const app = await game.modules.get("swade-better-setting").api.openItemBrowser(actor, "edge");
        await Promise.race([reading, new Promise((_, reject) => {
          timeout = setTimeout(() => reject(new Error("The edge browser did not read the test pack")), 5000);
        })]);
        const search = app.parts.filters.querySelector("[data-item-query]");
        search.value = "QA Indexed Edge";
        search.dispatchEvent(new Event("input", {bubbles: true}));
        if (app.query !== search.value) throw new Error("Search edits must survive catalog completion before debounce");
        release();
        await app.render({parts: ["results"]});
      } finally {
        clearTimeout(timeout);
        release();
        pack.getIndex = original;
      }
    });
    const loadingEdge = page.locator(".sbs-item-browser").last();
    await loadingEdge.getByRole("status").filter({hasText: /^Results: 1$/}).waitFor();
    assert.equal(await loadingEdge.locator("[data-item-query]").inputValue(), "QA Indexed Edge");
    assert.ok(await row(loadingEdge, "QA Indexed Edge").isVisible());
    await close(loadingEdge);

    const hindrance = await open(await tab("edges"), '[data-type="hindrance"][data-action="createDocument"]');
    await filter(hindrance, "severity", "either");
    assert.ok(await row(hindrance, "QA Browser Hindrance").isVisible());
    await close(hindrance);

    const actions = await open(await tab("actions"), '[data-action="createDocument"][data-type="action"]');
    await filter(actions, "trait", "vigor");
    assert.ok(await row(actions, "QA Browser Action").isVisible());
    await close(actions);

    const powers = await open(await tab("powers"), '[data-sbs-entry="qa"] [data-sbs-power-action="add"]');
    await filter(powers, "rank", "seasoned");
    await filter(powers, "template", "medium");
    await row(powers, "QA Browser Bolt").locator('[data-action="select"]').click();
    await page.waitForFunction(() => itemBrowserQA.actor.items.some(item => item.name === "QA Browser Bolt"
      && item.system.arcane === "QA Casting" && item.system.actions.trait === "Focus"));
    assert.equal(await page.evaluate(() => itemBrowserQA.actor.items.find(item => item.name === "QA Browser Bolt").sheet.rendered), false);
    await page.getByText("QA Browser Bolt was successfully added.", {exact: true}).waitFor();
    await close(powers);

    const effects = await open(await tab("effects"), ".effect-add .add-effect");
    await effects.locator('[data-facet="flag"]').fill("qa-ward");
    await row(effects, "QA Browser Effect").locator('[data-action="select"]').click();
    await page.waitForFunction(() => itemBrowserQA.actor.effects.some(effect => effect.name === "QA Browser Effect"));
    await page.getByText("QA Browser Effect was successfully added.", {exact: true}).waitFor();
    await close(effects);

    const grid = await page.evaluate(() => !!game.modules.get("swade-grid-inventory")?.active);
    await page.evaluate(() => {
      const qa = itemBrowserQA;
      const read = qa.pack.getDocuments.bind(qa.pack);
      qa.fullReads = 0;
      qa.pack.getDocuments = (...args) => { qa.fullReads++; return read(...args); };
    });
    const gear = await open(await tab("inventory"), grid ? '.sgi-toolbar-tools button' : '[data-action="createDocument"][data-type="armor"]');
    await filter(gear, "type", "");
    assert.equal(await gear.locator('[data-field="minStr"]').isVisible(), false);
    assert.equal(await gear.locator('[data-field="heavyArmor"]').isVisible(), false);
    assert.equal(await gear.locator('[data-field="heavyWeapon"]').isVisible(), false);
    await filter(gear, "type", "armor");
    assert.ok(await gear.locator('[data-field="minStr"]').isVisible());
    assert.ok(await gear.locator('[data-field="heavyArmor"]').isVisible());
    assert.equal(await gear.locator('[data-field="heavyWeapon"]').isVisible(), false);
    await filter(gear, "heavyArmor", "yes");
    await filter(gear, "location", "torso");
    await gear.locator('[data-facet="price"] input').first().fill("200");
    await gear.getByRole("status").filter({hasText: /^Results: 1$/}).waitFor();
    assert.ok(await row(gear, "QA Browser Armor").isVisible());
    await gear.locator("summary").filter({hasText: "Compendiums and sources"}).click();
    await gear.getByLabel("QA Item Browser", {exact: true}).check();
    await filter(gear, "type", "weapon");
    assert.ok(await gear.locator('[data-field="minStr"]').isVisible());
    assert.ok(await gear.locator('[data-field="heavyWeapon"]').isVisible());
    assert.equal(await gear.locator('[data-field="heavyArmor"]').isVisible(), false);
    await gear.locator('[data-facet="price"] input').first().fill("");
    await query(gear, "QA Browser Weapon *");
    await gear.getByRole("status").filter({hasText: "Results: 53"}).waitFor();
    assert.equal(await gear.locator('li[data-uuid]').count(), 50);
    await gear.locator('[data-action="next"]').click();
    assert.equal(await gear.locator('li[data-uuid]').count(), 3);
    assert.equal(await page.evaluate(() => itemBrowserQA.fullReads), 0, "indexing and filters do not load full documents");
    if (grid) {
      await gear.locator('li[data-uuid] [data-action="select"]').first().click();
      await page.waitForFunction(() => itemBrowserQA.actor.items.some(item => item.name.startsWith("QA Browser Weapon")));
      assert.equal(await page.evaluate(() => itemBrowserQA.actor.items.find(item => item.name.startsWith("QA Browser Weapon")).sheet.rendered), false);
      await page.getByText(/^QA Browser Weapon \d+ was successfully added\.$/).waitFor();
      await page.locator(".swade.sheet.actor .sgi-inventory-tab").getByRole("tab", {name: /Unplaced/, selected: true}).waitFor();
    }
    await gear.locator('[data-action="create"]').click();
    const constructor = page.locator(".sbs-improvised-builder").last();
    await constructor.waitFor();
    assert.equal(await constructor.locator('select[name="type"]').inputValue(), "improvised");
    await constructor.locator('.window-header [data-action="close"]').click();
    await close(gear);
    await page.evaluate(async () => {
      await itemBrowserQA.actor.sheet.close();
      itemBrowserQA.npc = await Actor.create({name: "QA Item Browser NPC", type: "npc"});
      await itemBrowserQA.npc.sheet.render({force: true});
    });
    const npc = page.locator('.swade.sheet.actor').last();
    assert.ok(await npc.locator("section.edges .sbs-sheet-item-search").isVisible());
    await close(await open(npc, '[data-action="createGear"]'));
    console.log(`PASS ${grid ? "Grid Inventory" : "native gear"}, sheet search, all browser entry points under test, pagination, filters, item creation and imports`);
  } finally {
    await page.evaluate(async () => {
      const qa = itemBrowserQA;
      if (!qa) return;
      await qa.npc?.delete();
      await qa.actor?.delete();
      if (qa.items?.length) await Item.deleteDocuments(qa.items.map(item => item.id));
      await qa.pack?.deleteCompendium();
    });
  }
} finally { await browser.close(); }
