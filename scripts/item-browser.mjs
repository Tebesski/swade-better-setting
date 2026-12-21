import {t} from "./i18n.mjs";
import {MODULE_ID, normalizeName} from "./skills.mjs";
import {npcNameSearch} from "./bestiary-data.mjs";
import {GEAR_TYPES, matchesItemFacet, parseBulkBound, typeMatches} from "./item-browser-data.mjs";
import {loadItemCatalog} from "./item-browser-catalog.mjs";
import {sourceFilterNames, visibleBrowserEffect} from "./compendium-sources.mjs";
import {openInventoryItemBuilder} from "./improvised-weapons.mjs";
import {addEffectToActor} from "./token-drops.mjs";
import {excludedSettingItems, inSetting} from "./setting-availability.mjs";

const {ApplicationV2, HandlebarsApplicationMixin} = foundry.applications.api;
const PAGE_SIZE = 50;
const ITEM_BROWSER_DRAG = "application/x-sbs-item-browser";
const label = key => t(`${MODULE_ID}.ItemBrowser.${key}`);
const localize = key => game.i18n.localize(key);
const typeName = type => localize(CONFIG.Item.typeLabels[type] ?? `TYPES.Item.${type}`);
const addon = id => game.modules.get(id)?.api;
const report = error => ui.notifications.error(error.message);
const fields = {
  edge: [["category", "Category"], ["edgeRank", "MaximumRank"]],
  hindrance: [["severity", "Severity"]],
  ability: [],
  effect: [],
  gear: [
    ["type", "Type"], ["category", "Category"], ["rangeType", "WeaponType", "select", "weapon"],
    ["price", "Cost", "number"], ["tier", "PurchaseTier"], ["bulk", "Bulk", "bulk"],
    ["minStr", "MinStrength", "select", "weapon armor shield"],
    ["location", "ProtectionSlot", "select", "armor"], ["heavyArmor", "HeavyArmor", "select", "armor"],
    ["natural", "Natural", "select", "weapon armor"], ["damage", "Damage", "text", "weapon"],
    ["heavyWeapon", "HeavyWeapon", "select", "weapon"], ["range", "Range", "text", "weapon"],
    ["ap", "AP", "number", "weapon"],
    ["parry", "Parry", "number", "weapon"], ["rof", "RateOfFire", "number", "weapon"],
    ["reload", "Reload", "select", "weapon"]
  ],
  power: [["rank", "Rank"], ["range", "Range", "text"], ["duration", "Duration", "text"],
    ["damage", "Damage", "text"], ["ap", "AP", "number"], ["pp", "PP", "number"], ["template", "Templates"]],
  action: [["trait", "Trait"]]
};
const modes = ["gear", "power", "edge", "hindrance", "ability", "effect", "action"];
const browserName = kind => label(`Browse_${kind}`);
const visible = doc => doc?.testUserPermission(game.user, "OBSERVER");
const attributeNames = {agility: "AttrAgi", smarts: "AttrSma", spirit: "AttrSpr", strength: "AttrStr", vigor: "AttrVig"};

function displayValue(key, raw, tiers) {
  if (key === "type") return typeName(raw);
  if (key === "tier") return tiers.find(tier => tier.id === raw)?.name ?? raw;
  if (key === "heavyArmor" || key === "heavyWeapon" || key === "natural") return label(raw === "yes" ? "Yes" : "No");
  if (key === "severity") return label({major: "Major", minor: "Minor", either: "Both"}[raw] ?? raw);
  if (key === "minStr") return raw === "none" ? localize("SWADE.ReloadType.None") : raw;
  if (key === "rangeType") return label(["Melee", "Ranged", "Mixed"][Number(raw)] ?? raw);
  if (key === "template") return label(`Shape_${raw}`);
  if (key === "reload") {
    const suffix = raw === "pp" ? "PP" : raw.charAt(0).toUpperCase() + raw.slice(1);
    const key = `SWADE.ReloadType.${suffix}`;
    return game.i18n.has(key) ? localize(key) : suffix;
  }
  if (key === "trait" && Object.hasOwn(attributeNames, normalizeName(raw))) return localize(`SWADE.${attributeNames[normalizeName(raw)]}`);
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

class ItemBrowser extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    classes: ["sbs-bestiary", "sbs-item-browser"], window: {icon: "fa-solid fa-book-open", resizable: true},
    actions: {
      select: function (_event, target) { return this.useRow(target, false); },
      preview: function (_event, target) { return this.useRow(target, true); },
      create: async function () {
        if (this.busy || !this.actor.isOwner) return;
        this.busy = true;
        try {
          const result = this.onCreate ? await this.onCreate() : await this.createNew();
          if (result?.documentName === "Item" || result?.documentName === "ActiveEffect") await this.onAdded?.(result);
        } catch (error) { report(error); }
        finally { this.busy = false; }
      },
      clear: function () {
        for (const input of this.parts.filters.querySelectorAll("input, select")) {
          if (input.type === "checkbox") input.checked = false;
          else input.value = input.dataset.facet === "powerRank" ? String(this.maxRank) : "";
        }
        this.parts.filters.querySelectorAll("[data-source-option]").forEach(row => { row.hidden = false; });
        clearTimeout(this.searchTimer);
        this.readFilters();
        return this.renderResults();
      },
      refresh: function () { return this.load().catch(report); },
      next: function () { this.page++; return this.render({parts: ["results"]}); },
      previous: function () { this.page--; return this.render({parts: ["results"]}); }
    }
  };
  static PARTS = {
    filters: {template: `modules/${MODULE_ID}/templates/item-browser-filters.hbs`, scrollable: [""]},
    results: {template: `modules/${MODULE_ID}/templates/item-browser-results.hbs`, scrollable: [".sbs-bestiary-list"]}
  };

  constructor(actor, kind, {type, maxRank, title, onSelect, onCreate, onAdded, filterRow, selectionOnly = false} = {}) {
    super({
      position: {width: Math.min(940, window.innerWidth - 32), height: Math.min(700, window.innerHeight - 64)},
      window: {title: title ?? browserName(kind)}
    });
    Object.assign(this, {actor, kind, maxRank, onSelect, onCreate, onAdded, filterRow, selectionOnly});
    this.filters = new Map(type ? [["type", type]] : []);
    if (kind === "edge" && maxRank != null) this.filters.set("edgeRank", String(maxRank));
    if (kind === "power" && maxRank != null) this.filters.set("powerRank", String(maxRank));
    this.sources = new Set();
    this.page = 0;
    this.loading = true;
    this.results = [];
    this.rows = [];
    this.matchName = npcNameSearch("");
    this.failed = new Set();
    this.definitions = [["flag", "Flags", "flags"], ...fields[kind]].map(([key, title, mode = "select", types]) =>
      key === "rank" && maxRank != null ? {key: "powerRank", title: label("MaximumRank"), mode, required: true}
        : {key, title: label(title), mode, types: types?.split(" ")});
    this.collectOptions(new Intl.Collator(game.i18n.lang));
  }

  async load() {
    if (this.loadingJob) return;
    const job = this.loadingJob = {};
    const active = () => this.loadingJob === job && this.element?.isConnected;
    this.loading = true;
    this.failed.clear();
    try {
      await this.render({parts: ["results"]});
      if (!active()) return;
      const {rows, tiers} = await loadItemCatalog(this.kind, {
        world: label("World"), conditions: label("Conditions"), active,
        onError: (pack, error) => { this.failed.add(pack.title); console.warn(`${MODULE_ID} | Item browser: ${pack.collection}`, error); }
      });
      if (!active()) return;
      const byName = new Intl.Collator(game.i18n.lang, {numeric: true, sensitivity: "base"});
      this.rows = rows.sort((a, b) => byName.compare(a.name, b.name) || byName.compare(a.sourceName, b.sourceName));
      this.byUuid = new Map(rows.map(row => [row.uuid, row]));
      this.tiers = tiers;
      const availableSources = new Set(rows.map(row => row.source));
      this.sources = new Set([...this.sources].filter(source => availableSources.has(source)));
      this.collectOptions(byName);
      this.findMatches();
    } finally {
      if (this.loadingJob === job) {
        this.loadingJob = null;
        this.loading = false;
        if (this.element?.isConnected) await this.render();
      }
    }
  }

  collectOptions(collator) {
    this.availableSources = new Map();
    const selectFields = this.definitions.filter(field => field.mode === "select");
    const choices = new Map(selectFields.map(field => [field.key, new Map()]));
    for (const row of this.rows) {
      this.availableSources.set(row.source, row.sourceName);
      for (const field of selectFields) {
        const value = row.facets[field.key];
        for (const raw of Array.isArray(value) ? value : [value]) {
          if (raw == null || raw === "") continue;
          const key = normalizeName(raw);
          const options = choices.get(field.key);
          if (!options.has(key)) options.set(key, displayValue(field.key, String(raw), this.tiers));
        }
      }
    }
    this.availableSources = sourceFilterNames(this.availableSources, game);
    if (this.kind === "gear") for (const type of GEAR_TYPES) {
      if (CONFIG.Item.dataModels[type]) choices.get("type").set(type, typeName(type));
    }
    this.optionsByField = new Map([...choices].map(([key, values]) =>
      [key, [...values].sort((a, b) => collator.compare(a[1], b[1])).map(([key, name]) => ({key, name}))]));
    if (this.kind === "edge") this.optionsByField.set("edgeRank", CONFIG.SWADE.ranks.map((key, index) =>
      ({key: String(index), name: localize(key)})));
    if (this.kind === "power" && this.maxRank != null) this.optionsByField.set("powerRank", CONFIG.SWADE.ranks.slice(0, this.maxRank + 1)
      .map((key, index) => ({key: String(index), name: localize(key)})));
  }

  findMatches() {
    const excluded = excludedSettingItems();
    const active = this.definitions.filter(field => this.filters.has(field.key) && this.fieldVisible(field));
    this.results = this.rows.filter(row => (game.user.isGM || !excluded.has(row.uuid))
      && (!this.sources.size || this.sources.has(row.source)) && this.matchName(row.name)
      && (!this.filterRow || this.filterRow(row))
      && active.every(field => matchesItemFacet(row.facets, field, this.filters.get(field.key))));
  }

  fieldVisible(field) {
    const type = this.filters.get("type");
    if (this.kind === "gear" && field.key === "category" && type === "weapon") return false;
    return !field.types || field.types.includes(type);
  }

  readFilters() {
    const root = this.parts.filters;
    this.query = root.querySelector("[data-item-query]").value;
    this.matchName = npcNameSearch(this.query);
    this.sources = new Set([...root.querySelectorAll("[data-item-source]:checked")].map(input => input.value));
    this.filters.clear();
    for (const field of this.definitions) {
      const control = root.querySelector(`[data-facet="${field.key}"]`);
      if (!control) continue;
      if (field.mode === "number" || field.mode === "bulk") {
        const [from, to] = control.querySelectorAll("input");
        const min = field.mode === "bulk" ? parseBulkBound(from.value) : from.valueAsNumber;
        const max = field.mode === "bulk" ? parseBulkBound(to.value) : to.valueAsNumber;
        if (Number.isFinite(min) || Number.isFinite(max)) this.filters.set(field.key, {
          min: Number.isFinite(min) ? min : null, max: Number.isFinite(max) ? max : null
        });
      } else {
        let value = normalizeName(control.value);
        if (field.mode === "flags" && value) {
          const flags = addon("swade-better-effects")?.normalizeFlags?.(value) ?? value.split(",").map(v => v.trim()).filter(Boolean);
          this.filters.set(field.key, flags);
        } else if (value) this.filters.set(field.key, value);
      }
    }
    for (const field of this.definitions) {
      const group = root.querySelector(`[data-field="${field.key}"]`);
      if (group) group.hidden = !this.fieldVisible(field);
    }
    this.page = 0;
  }

  renderResults() {
    this.findMatches();
    return this.render({parts: ["results"]});
  }

  async _prepareContext(options) {
    const data = await super._prepareContext(options);
    const pages = Math.max(1, Math.ceil(this.results.length / PAGE_SIZE));
    this.page = Math.min(Math.max(0, this.page), pages - 1);
    const includeFilters = !options.parts || options.parts.includes("filters");
    const sources = includeFilters ? [...(this.availableSources ?? [])].map(([key, name]) => ({key, name, checked: this.sources.has(key)})) : [];
    const excluded = excludedSettingItems();
    return {...data, canCreate: !this.selectionOnly || !!this.onCreate, loading: this.loading, query: this.query, sources, failed: [...this.failed].join(", "),
      facets: includeFilters ? this.definitions.map(field => {
        const current = this.filters.get(field.key);
        const bulk = field.mode === "bulk";
        const value = bulk && current ? {min: current.min === 0.1 ? "L" : current.min, max: current.max === 0.1 ? "L" : current.max}
          : Array.isArray(current) ? current.join(", ") : current;
        return {...field, show: this.fieldVisible(field), bounds: bulk || field.mode === "number", bulk, select: field.mode === "select",
          flagInput: field.mode === "flags", value,
          options: field.mode === "select" ? (this.optionsByField?.get(field.key) ?? []).map(option => ({...option, selected: option.key === current})) : []};
      }) : [], rows: this.results.slice(this.page * PAGE_SIZE, (this.page + 1) * PAGE_SIZE).map(row => ({...row,
        excluded: excluded.has(row.uuid), dragType: this.selectionOnly || excluded.has(row.uuid) ? null : row.dragType,
        badge: this.kind === "gear" ? typeName(row.facets.type) : this.kind === "power" ? displayValue("rank", row.facets.rank, []) : ""})),
      count: this.results.length, page: this.page + 1, pages, previous: this.page > 0, next: this.page < pages - 1,
      createLabel: label(`New_${this.kind}`)};
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    if (!this.element.dataset.sbsItemDrag) {
      const root = this.element;
      root.dataset.sbsItemDrag = "true";
      const ignoreBrowserDrop = event => {
        if (!event.dataTransfer?.types.includes(ITEM_BROWSER_DRAG)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        event.dataTransfer.dropEffect = "none";
      };
      root.addEventListener("dragover", ignoreBrowserDrop, {capture: true});
      root.addEventListener("drop", ignoreBrowserDrop, {capture: true});
      root.addEventListener("dragstart", event => {
        const row = event.target.closest("li[data-drag-type]");
        if (!row || !event.dataTransfer) return;
        event.dataTransfer.setData("text/plain", JSON.stringify({type: row.dataset.dragType, uuid: row.dataset.uuid}));
        event.dataTransfer.setData(ITEM_BROWSER_DRAG, "true");
        event.dataTransfer.effectAllowed = "copy";
        const reveal = requestAnimationFrame(() => root.classList.add("sbs-bestiary-dragging"));
        row.addEventListener("dragend", () => {
          cancelAnimationFrame(reveal);
          root.classList.remove("sbs-bestiary-dragging");
        }, {once: true});
      });
    }
    const filters = this.parts.filters;
    if (filters.dataset.bound) return;
    filters.dataset.bound = "true";
    filters.addEventListener("input", event => {
      if (event.target.matches("[data-source-query]")) {
        const query = normalizeName(event.target.value);
        for (const option of filters.querySelectorAll("[data-source-option]")) option.hidden = !normalizeName(option.textContent).includes(query);
        return;
      }
      if (event.target.matches('[data-facet="bulk"] input') && /^\s*l\s*$/i.test(event.target.value)) event.target.value = "L";
      if (event.target.matches("[data-item-query], input[data-facet], [data-facet] input")) {
        // Capture edits immediately so a completed load can replace the filters
        // without losing anything typed during the debounce window.
        this.readFilters();
        clearTimeout(this.searchTimer);
        this.searchTimer = setTimeout(() => this.renderResults().catch(report), 100);
      }
    });
    filters.addEventListener("change", event => {
      if (!event.target.matches("select, [data-item-source]")) return;
      clearTimeout(this.searchTimer);
      this.readFilters();
      this.renderResults().catch(report);
    });
  }

  async _onClose(options) {
    clearTimeout(this.searchTimer);
    this.loadingJob = null;
    await super._onClose(options);
  }

  async createNew() {
    if (this.kind === "gear") {
      const type = this.filters.get("type");
      return openInventoryItemBuilder(this.actor, {types: type ? [type] : GEAR_TYPES});
    }
    const documentClass = this.kind === "effect" ? CONFIG.ActiveEffect.documentClass : CONFIG.Item.documentClass;
    if (this.kind === "effect" && addon("swade-better-effects")?.openAegis) return addon("swade-better-effects").openAegis(this.actor);
    const type = this.kind === "effect" ? "base" : this.kind;
    const name = documentClass.defaultName({type, parent: this.actor});
    return documentClass.create({type, name}, {parent: this.actor, renderSheet: true});
  }

  async useRow(target, preview) {
    if (this.busy || !this.actor.isOwner) return;
    const row = this.byUuid?.get(target.closest("[data-uuid]")?.dataset.uuid);
    if (!row || (!preview || !game.user.isGM) && !inSetting(row.uuid)) return;
    this.busy = true;
    try {
      if (row.status) {
        if (!preview && !this.actor.statuses.has(row.uuid)) {
          await this.actor.toggleActiveEffect(row.uuid, {active: true});
          if (this.actor.statuses.has(row.uuid)) ui.notifications.info(t(`${MODULE_ID}.ItemBrowser.Added`, {name: row.name}));
        }
        return;
      }
      const document = await foundry.utils.fromUuid(row.uuid);
      if (!visible(document) || (document.parent && !visible(document.parent))
        || (this.kind === "effect" && !visibleBrowserEffect(document))) throw new Error(label("Unavailable"));
      if (preview) { await document.sheet?.render({force: true}); return; }
      if (!this.actor.isOwner) return;
      if (this.kind === "effect") {
        const effects = await addEffectToActor(this.actor, document);
        if (effects?.length) ui.notifications.info(t(`${MODULE_ID}.ItemBrowser.Added`, {name: document.name}));
      }
      else if (typeMatches(document, this.kind)) {
        let result;
        if (this.onSelect) result = await this.onSelect(document);
        else {
          const source = document.toObject();
          for (const key of ["_id", "_stats", "folder", "sort", "ownership"]) delete source[key];
          result = await CONFIG.Item.documentClass.create(source, {parent: this.actor, renderSheet: false});
        }
        if (result) {
          ui.notifications.info(t(`${MODULE_ID}.ItemBrowser.Added`, {name: result.name}));
          await this.onAdded?.(result);
        }
      }
    } catch (error) { report(error); }
    finally { this.busy = false; }
  }

}

export async function openItemBrowser(actor, kind, options = {}) {
  if (!actor?.isOwner || !modes.includes(kind)) return;
  const browser = new ItemBrowser(actor, kind, options);
  await browser.render({force: true});
  browser.parts.filters.querySelector("[data-item-query]").focus({preventScroll: true});
  void browser.load().catch(report);
  return browser;
}
