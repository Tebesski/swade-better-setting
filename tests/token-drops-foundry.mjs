// Exercises native Item data and browser drag payloads in the disposable QA world.
import assert from "node:assert/strict";
import {chromium} from "playwright";

const browser = await chromium.launch({headless: true, args: ["--enable-unsafe-swiftshader"],
  executablePath: process.env.PLAYWRIGHT_EXECUTABLE ?? process.env.LOCALAPPDATA
    + "/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-win64/chrome-headless-shell.exe"});
try {
  const page = await browser.newPage({viewport: {width: 1440, height: 1000}});
  await page.goto("http://localhost:30042");
  await page.locator("select[name=userId]").selectOption({label: "Gamemaster"});
  await page.getByRole("button", {name: "Join Game Session", exact: true}).click();
  await page.waitForFunction(() => globalThis.game?.ready, null, {timeout: 60000});
  assert.equal(await page.evaluate(() => game.world.id), "maneuver-qa");
  try {
    const setup = await page.evaluate(async () => {
      const q = globalThis.tokenDropQA = {actors: []};
      q.original = canvas.scene;
      const grid = game.modules.get("swade-grid-inventory")?.active;
      const types = ["edge", "hindrance", "power", "action", "weapon", "gear", "skill", "ability"];
      const fixtures = types.map(type => ({name: `QA Drop ${type}`, type}));
      fixtures.find(item => item.type === "power").system = {arcane: "QA Casting", actions: {trait: "Focus"}};
      if (grid) fixtures.push({name: "QA Drop container", type: "swade-grid-inventory.container"});
      fixtures.push({name: "QA Drop template", type: "swade-better-effects.effect",
        effects: [{name: "QA Drop applied template"}]});
      fixtures.find(item => item.type === "gear").effects = [{name: "QA Drop embedded effect"}];
      q.pack = await foundry.documents.collections.CompendiumCollection.createCompendium({
        name: "qa-token-drop-" + foundry.utils.randomID(6).toLowerCase(), label: "QA Token Drop",
        type: "Item", system: "swade"
      });
      const items = await Item.createDocuments(fixtures, {pack: q.pack.collection});
      q.items = Object.fromEntries(items.map(item => [item.type, item]));
      const [pc, npc] = q.actors = await Actor.createDocuments([
        {name: "QA Drop PC", type: "character"}, {name: "QA Drop NPC", type: "npc"}
      ]);
      q.scene = await Scene.create({name: "QA Token Drop Scene", width: 1200, height: 800,
        tokens: [{name: pc.name, actorId: pc.id, actorLink: true, x: 200, y: 200},
          {name: npc.name, actorId: npc.id, actorLink: false, x: 500, y: 200}]});
      await q.scene.view();
      q.tokens = q.actors.map(actor => q.scene.tokens.find(token => token.actorId === actor.id));
      q.drop = (transfer, token, {x, y} = canvas.clientCoordinatesFromCanvas(token.object.center)) =>
        canvas.app.view.dispatchEvent(new DragEvent("drop", {
          dataTransfer: transfer, clientX: x, clientY: y, cancelable: true, composed: true, bubbles: true
        }));
      q.transfer = source => {
        const buffer = new DataTransfer();
        buffer.setData("text/plain", JSON.stringify(source.toDragData()));
        return buffer;
      };
      return {grid, types: Object.keys(q.items)};
    });
    await page.waitForFunction(() => canvas.ready && canvas.scene.id === tokenDropQA.scene.id && tokenDropQA.tokens.every(token => token.object));
    const placed = await page.evaluate(() => {
      const q = tokenDropQA;
      const [pc, npc] = q.tokens;
      const ownedTypes = Object.keys(q.items).filter(type => type !== "swade-better-effects.effect");
      return ownedTypes.every(type => !q.drop(q.transfer(q.items[type]), ["power", "hindrance", "ability"].includes(type) ? npc : pc))
        && !q.drop(q.transfer(q.items["swade-better-effects.effect"]), npc)
        && !q.drop(q.transfer(q.items.gear.effects.contents[0]), pc);
    });
    assert.equal(placed, true);
    await page.waitForFunction(types => {
      const [pc, npc] = tokenDropQA.tokens.map(token => token.actor);
      return types.every(type => type === "swade-better-effects.effect"
        ? npc.effects.some(effect => effect.name === tokenDropQA.items[type].effects.contents[0].name)
        : (["power", "hindrance", "ability"].includes(type) ? npc : pc).items
          .some(item => item.name === tokenDropQA.items[type].name))
        && pc.effects.some(effect => effect.name === "QA Drop embedded effect");
    }, setup.types);
    const result = await page.evaluate(() => {
      const q = tokenDropQA;
      const [pc, npc] = q.tokens.map(token => token.actor);
      const power = npc.items.getName("QA Drop power");
      const weapon = pc.items.getName("QA Drop weapon");
      return {
        powerSource: power._stats.compendiumSource, source: q.items.power.uuid,
        arcane: power.system.arcane, trait: power.system.actions.trait,
        npcLibraryUntouched: !q.actors[1].items.getName("QA Drop power"),
        gridPlacement: weapon.flags["swade-grid-inventory"]?.placement?.kind,
        count: pc.items.filter(item => item.name === "QA Drop weapon").length
      };
    });
    assert.equal(result.count, 1);
    assert.equal(result.powerSource, result.source);
    assert.equal(result.arcane, "QA Casting");
    assert.equal(result.trait, "Focus");
    assert.ok(result.npcLibraryUntouched);
    if (setup.grid) assert.ok(result.gridPlacement);

    await page.evaluate(() => game.modules.get("swade-better-setting").api.openItemBrowser(tokenDropQA.actors[0], "edge"));
    const edge = page.locator(".sbs-item-browser li[draggable]").filter({hasText: "QA Drop edge"});
    await edge.waitFor();
    const payload = await edge.evaluate(row => {
      const transfer = new DataTransfer();
      const options = {bubbles: true, cancelable: true, dataTransfer: transfer};
      row.dispatchEvent(new DragEvent("dragstart", options));
      tokenDropQA.drop(transfer, tokenDropQA.tokens[1]);
      row.dispatchEvent(new DragEvent("dragend", options));
      return JSON.parse(transfer.getData("text/plain"));
    });
    assert.equal(payload.type, "Item");
    await page.waitForFunction(() => tokenDropQA.tokens[1].actor.items.getName("QA Drop edge"));
    console.log(`PASS ${setup.grid ? "Grid Inventory" : "native inventory"}: compendium and browser drags, item and effect imports, placement, and linked/unlinked tokens`);
  } finally {
    await page.evaluate(async () => {
      const q = tokenDropQA;
      if (q.original) await q.original.view();
      await q.scene?.delete();
      for (const actor of q.actors) await actor.delete();
      await q.pack?.deleteCompendium();
    });
  }
} finally { await browser.close(); }
