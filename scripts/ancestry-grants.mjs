import {advancementLabel as l} from "./advancement-settings.mjs";
import {formatTraitDie, projectTraitDie, skillKey} from "./advancement-rules.mjs";
import {queueAdvancement} from "./advancement-plan.mjs";
import {advancementGrantFlag, advancementLimitFlag, ancestryAttributes, ancestryEditorGrants} from "./ancestry-grant-data.mjs";
import {boundedRead} from "./bestiary-catalog.mjs";
import {createSkill} from "./creation.mjs";
import {getPack, librarySkill} from "./library.mjs";
import {SkillPicker} from "./picker.mjs";
import {MODULE_ID, skillData} from "./skills.mjs";

const E = value => foundry.utils.escapeHTML(String(value ?? ""));
const randomID = () => foundry.utils.randomID();
const report = error => ui.notifications.error(error.message);
const openSections = new WeakMap();
const options = (entries, current) => entries.map(([value, name]) =>
  `<option value="${E(value)}" ${String(value) === String(current) ? "selected" : ""}>${E(name)}</option>`).join("");
const dice = [4, 6, 8, 10, 12, 14, 16, 18, 20].map(sides => [sides,
  formatTraitDie(projectTraitDie(sides, {sides: 0}, {sides: 0}))]);
const action = (key, label, icon) => `<button type="button" data-ancestry-grant="${key}">${icon ? `<i class="fa-solid fa-${icon}" inert></i>` : ""}<span>${E(l(label))}</span></button>`;
const newOption = () => ({id: randomID(), name: "", grants: []});
const optionSection = (choice, option) => `option-${choice.id}-${option.id}`;
const groups = {item: "ItemGrants", choice: "GrantChoices", skill: "SetSkill", attribute: "SetAttribute", cost: "CostModifier",
  attributeLimit: "AttributeAdvancementLimit", skillLimit: "SkillAdvancementLimit",
  chooseEdge: "GrantChooseEdge", chooseSkill: "GrantChooseSkill"};
const groupOf = row => row.type !== "limit" ? row.type : ancestryAttributes.includes(row.target) ? "attributeLimit" : "skillLimit";

function addControls(inChoice) {
  return `<div class="sbs-ancestry-grant-buttons">
    <div class="sbs-adv-actions">${action("item", "GrantItem", "plus")}${inChoice ? "" : action("choice", "GrantChoice", "plus")}</div>
    <div class="sbs-adv-actions">${action("skill", "SetSkill", "plus")}${action("attribute", "SetAttribute", "plus")}${action("cost", "CostModifier", "plus")}</div>
    <div class="sbs-adv-actions">${action("attributeLimit", "AttributeAdvancementLimit", "plus")}${action("skillLimit", "SkillAdvancementLimit", "plus")}</div>
    ${inChoice ? `<div class="sbs-adv-actions">${action("chooseEdge", "GrantChooseEdge", "plus")}${action("chooseSkill", "GrantChooseSkill", "plus")}</div>` : ""}
  </div>`;
}

function itemGrant(grant) {
  const uuid = grant.native?.uuid ?? grant.uuid;
  const linked = uuid ? foundry.utils.fromUuidSync(uuid, {strict: false}) : undefined;
  const name = grant.native?.mutation?.name ?? grant.source?.name ?? linked?.name ?? grant.native?.name ?? uuid;
  const img = grant.native?.mutation?.img ?? grant.source?.img ?? linked?.img ?? grant.native?.img ?? "icons/svg/item-bag.svg";
  return `<div class="sbs-ancestry-grant-drop" data-grant-drop>${name
    ? `<button type="button" class="sbs-ancestry-grant-link" data-ancestry-grant="openItem"><img src="${E(img)}" alt=""><span>${E(name)}</span></button>`
    : E(l("DropGrantedItem"))}</div>`;
}

export async function openAncestryGrant(grant, ancestry) {
  if (!grant) return;
  const uuid = grant.native?.uuid ?? grant.uuid;
  const linked = uuid && await boundedRead(() => foundry.utils.fromUuid(uuid)).catch(() => null);
  if (linked && linked !== ancestry && linked.testUserPermission(game.user, "OBSERVER")) return linked.sheet.render({force: true});
  if (!grant.source) throw new Error(l("Unavailable"));
  const cls = CONFIG[grant.documentName]?.documentClass;
  if (!cls) throw new Error(l("Unavailable"));
  const preview = new cls({...grant.source, _id: randomID(),
    ...(grant.documentName === "Item" ? {ownership: {[game.user.id]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER}} : {})});
  const sheet = preview.sheet;
  sheet.options.editable = false;
  return sheet.render({force: true});
}

export function renderAncestryGrants(item, parent, editable) {
  const root = parent.ownerDocument.createElement("div");
  root.className = "sbs-ancestry-grants";
  parent.append(root);
  const open = openSections.get(item) ?? new Map();
  openSections.set(item, open);
  const read = () => ancestryEditorGrants(item._source);

  const edit = update => queueAdvancement(item, async () => {
    const grants = structuredClone(read());
    if (await update(grants) === false) return;
    const changes = {[`flags.${MODULE_ID}.${advancementGrantFlag}`]: grants};
    if (item._source.system.grants?.length) changes["system.grants"] = [];
    if (item.getFlag(MODULE_ID, advancementLimitFlag)) changes[`flags.${MODULE_ID}.-=${advancementLimitFlag}`] = null;
    await item.update(changes, {render: false});
  });

  function draw() {
    if (!root.isConnected) return;
    for (const section of root.querySelectorAll("[data-ancestry-section]")) open.set(section.dataset.ancestrySection, section.open);
    const details = (key, title, body, expanded = true, data = "") => `<details class="sbs-adv-section" data-ancestry-section="${E(key)}"
      ${(open.get(key) ?? expanded) ? "open" : ""} ${data}><summary><span>${E(title)}</span></summary><div class="sbs-adv-body">${body}</div></details>`;
    const attributes = Object.entries(CONFIG.SWADE.attributes).map(([key, value]) => [key, game.i18n.localize(value.long)]);
    const skillTargets = [["skills", l("DefaultSkillLimit")], ["anyOneSkill", l("AnyOneSkill")], ["skill", l("Skill")]];
    const number = (grant, list = dice, label = "AncestryMaximums") =>
      `<select data-grant-field="sides" aria-label="${E(l(label))}">${options(list, grant.sides)}</select>`;
    const target = (grant, entries, label) =>
      `<select data-grant-field="target" aria-label="${E(l(label))}">${options(entries, grant.target)}</select>`;
    const nameField = (name, attr, placeholder) => `<input type="text" ${attr} value="${E(name)}"
      placeholder="${E(placeholder)}" aria-label="${E(placeholder)}">`;
    const grantRow = (grant, type) => {
      let content;
      if (type === "item") content = itemGrant(grant);
      else if (type === "skill") content = `<span>${E(grant.skill?.name)}</span>${number(grant, dice, "StartingDie")}`;
      else if (type === "attribute") content = target(grant, attributes, "Attributes") + number(grant, dice, "StartingDie");
      else if (type === "cost") {
        content = `${target(grant, [...attributes, ["skill", l("Skill")]], "CostTarget")}
          ${grant.target === "skill" ? `<button type="button" data-ancestry-grant="pickCostSkill">${E(grant.skill?.name ?? l("ChooseSkill"))}</button>` : ""}
          <select data-grant-field="mode" aria-label="${E(l("CostModifier"))}">${options(
            [["adjust", l("AdjustStepCost")], ["fixed", l("SetStepCost")]], grant.mode)}</select>
          <input type="number" step="1" ${grant.mode === "fixed" ? 'min="0"' : ""} data-grant-field="amount"
            value="${E(grant.amount)}" aria-label="${E(l("StepCost"))}">`;
      } else if (type === "chooseEdge" || type === "chooseSkill") {
        content = type === "chooseSkill"
          ? `<label><input type="checkbox" data-grant-field="coreBonus" ${grant.coreBonus ? "checked" : ""}> ${E(l("GrantCoreSkillBonus"))}</label>`
          : `<span>${E(l("GrantChooseEdge"))}</span>`;
      } else {
        content = `${target(grant, type === "attributeLimit" ? attributes : skillTargets, groups[type])}
          ${grant.target === "skill" ? `<button type="button" data-ancestry-grant="pickLimitSkill">${E(grant.skill?.name ?? l("ChooseSkill"))}</button>` : ""}
          ${number(grant, grant.target === "anyOneSkill" ? dice.filter(([sides]) => sides > 12) : dice, groups[type])}`;
      }
      return `<div class="sbs-ancestry-grant-row" data-grant-id="${E(grant.id)}">${content}${editable ? action("remove", "Remove", "trash") : ""}</div>`;
    };
    const choice = (grant, index) => {
      const label = l("GrantChoiceNumber", {number: index + 1});
      const choices = grant.options.map((option, number) => {
        const optionLabel = l("AncestryOption", {number: number + 1});
        const section = optionSection(grant, option);
        return details(section, option.name || optionLabel,
          `${nameField(option.name, "data-option-name", optionLabel)}
          ${editable ? addControls(true) : ""}${grouped(option.grants, section)}
          ${editable && grant.options.length > 2 ? action("removeOption", "Remove", "trash") : ""}`,
          false, `data-grant-option="${E(option.id)}"`);
      }).join("");
      return details(`choice-${grant.id}`, grant.name || label,
        `${nameField(grant.name, 'data-grant-field="name"', label)}${choices}
        ${editable ? `<div class="sbs-adv-actions">${action("option", "AddAncestryOption", "plus")}${action("remove", "Remove", "trash")}</div>` : ""}`,
        true, `data-grant-id="${E(grant.id)}"`);
    };
    function grouped(rows, scope) {
      const groupedRows = new Map();
      for (const row of rows) {
        const type = groupOf(row);
        if (!groupedRows.has(type)) groupedRows.set(type, []);
        groupedRows.get(type).push(row);
      }
      return Object.entries(groups).map(([type, label]) => {
        const entries = groupedRows.get(type);
        return entries?.length ? details(`${scope}-${type}`, l(label), type === "choice"
          ? entries.map(choice).join("") : entries.map(row => grantRow(row, type)).join("")) : "";
      }).join("");
    }
    root.innerHTML = (editable ? addControls(false) : "") + grouped(read(), "root");
    if (!editable) for (const input of root.querySelectorAll("input, select, button:not([data-ancestry-grant='openItem'])")) input.disabled = true;
  }

  function locate(grants, target) {
    const id = target.closest("[data-grant-id]")?.dataset.grantId;
    const optionElement = target.closest("[data-grant-option]");
    const optionId = optionElement?.dataset.grantOption;
    const choiceId = optionElement?.closest("[data-grant-id]")?.dataset.grantId;
    const group = choiceId && grants.find(row => row.type === "choice" && row.id === choiceId);
    const option = group?.options.find(row => row.id === optionId);
    const list = option?.grants ?? grants;
    const grant = id === group?.id ? group : list.find(row => row.id === id);
    return {list, grant, option, stale: Boolean(optionId && !option || id && !grant)};
  }

  function update(target, change, rerender = true) {
    return edit(grants => {
      const {list, grant, option, stale} = locate(grants, target);
      return stale ? false : change(list, grant, option);
    }).then(() => { if (rerender) draw(); });
  }

  async function pickSkill(onSelect) {
    const picker = new SkillPicker({
      onSelect: async (_name, {key}) => {
        const skill = await librarySkill(key);
        if (!skill) throw new Error(l("Unavailable"));
        await select(skill);
      },
      onCreate: game.user.isGM && !getPack()?.locked ? () => createSkill({onSaved: select}) : undefined
    });
    async function select(skill) {
      await onSelect({key: skillKey(skill), name: skill.name, source: skillData(skill)});
      await picker.close();
    }
    await picker.render({force: true});
  }

  root.addEventListener("click", event => {
    const control = event.target.closest("button[data-ancestry-grant]");
    if (!control) return;
    const command = control.dataset.ancestryGrant;
    if (command === "openItem") {
      void openAncestryGrant(locate(read(), control).grant, item).catch(report);
      return;
    }
    if (!editable) return;
    if (["skill", "pickLimitSkill", "pickCostSkill"].includes(command)) {
      void pickSkill(skill => update(control, (list, grant) => {
        if (command === "skill") list.push({id: randomID(), type: "skill", skill, sides: 4});
        else if (["limit", "cost"].includes(grant?.type)) grant.skill = skill;
      })).catch(report);
      return;
    }
    void update(control, (list, grant, option) => {
      const id = randomID();
      if (command === "item") list.push({id, type: "item", source: null});
      else if (command === "attribute") list.push({id, type: "attribute", target: "agility", sides: 6});
      else if (command === "cost") list.push({id, type: "cost", target: "agility", mode: "adjust", amount: 1});
      else if (command === "chooseEdge" || command === "chooseSkill") list.push({id, type: command, coreBonus: command === "chooseSkill"});
      else if (command === "attributeLimit" || command === "skillLimit") {
        const target = command === "attributeLimit"
          ? ancestryAttributes.find(key => !list.some(row => row.type === "limit" && row.target === key)) ?? "agility"
          : list.some(row => row.type === "limit" && row.target === "skills") ? "skill" : "skills";
        list.push({id, type: "limit", target, sides: 12});
      } else if (command === "choice") list.push({id, type: "choice", name: "", options: [newOption(), newOption()]});
      else if (command === "option" && grant?.type === "choice") {
        const entry = newOption();
        grant.options.push(entry);
        open.set(optionSection(grant, entry), true);
      } else if (command === "removeOption" && grant?.options.length > 2) grant.options = grant.options.filter(row => row.id !== option.id);
      else if (command === "remove" && list.includes(grant)) list.splice(list.indexOf(grant), 1);
    }).catch(report);
  });

  root.addEventListener("change", event => {
    const input = event.target;
    if (!editable || !input.matches("[data-grant-field], [data-option-name]")) return;
    event.stopPropagation();
    const field = input.dataset.grantField;
    const value = input.value;
    void update(input, (_list, grant, option) => {
      if (input.hasAttribute("data-option-name") && option) option.name = value.trim();
      else if (field === "coreBonus" && grant?.type === "chooseSkill") grant.coreBonus = input.checked;
      else if (field === "name" && grant?.type === "choice") grant.name = value.trim();
      else if (field === "target" && ["attribute", "cost", "limit"].includes(grant?.type)) {
        grant.target = value;
        if (grant.type === "limit" && value === "anyOneSkill" && grant.sides <= 12) grant.sides = 14;
      } else if (field === "mode" && grant?.type === "cost") {
        grant.mode = value;
        if (value === "fixed") grant.amount = Math.max(0, grant.amount);
      } else if (field === "amount" && grant?.type === "cost") {
        const amount = input.valueAsNumber;
        if (!Number.isSafeInteger(amount) || !input.validity.valid) { input.value = grant.amount; return false; }
        grant.amount = amount;
      } else if (field === "sides" && grant && dice.some(([sides]) => sides === Number(value))) grant.sides = Number(value);
    }, field === "target" || field === "mode" || field === "name" || input.hasAttribute("data-option-name")).catch(report);
  });

  parent.addEventListener("dragover", event => { if (editable) event.preventDefault(); });
  parent.addEventListener("drop", event => {
    event.preventDefault();
    event.stopPropagation();
    if (!editable) return;
    const zone = event.target.closest("[data-grant-drop], [data-grant-option]");
    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
    if (!["Item", "ActiveEffect"].includes(data.type) || !data.uuid) return;
    const save = async (rows, grant) => {
      const source = await boundedRead(() => foundry.utils.fromUuid(data.uuid));
      if (source?.documentName !== data.type || source.uuid === item.uuid || !source.testUserPermission(game.user, "OBSERVER")) {
        throw new Error(l("Unavailable"));
      }
      if (grant?.type !== "item") {
        grant = {id: randomID(), type: "item"};
        rows.push(grant);
      }
      grant.documentName = source.documentName;
      grant.uuid = source.uuid;
      grant.source = source.documentName === "Item" ? skillData(source) : source.toObject();
      if (grant.native && source.documentName === "Item") grant.native = {uuid: source.uuid, name: source.name, img: source.img};
      else delete grant.native;
    };
    void update(zone ?? root, save).catch(report);
  });

  draw();
  // Locked and read-only sources still display their existing entries in the new editor.
  if (editable && (item._source.system.grants?.length || item.getFlag(MODULE_ID, advancementLimitFlag))) {
    void edit(() => {}).then(draw).catch(report);
  }
}
