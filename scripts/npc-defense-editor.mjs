import {a, t} from "./i18n.mjs";
import {DEFENSE_TYPES} from "./npc-defenses.mjs";
import {EFFECTS} from "./npc-data.mjs";
import {MODULE_ID} from "./skills.mjs";

const key = name => `${MODULE_ID}.NPCDefenses.${name}`;
const kinds = [...Object.keys(DEFENSE_TYPES), "regeneration"];
export const defenseLabel = kind => t(key(kind));
export const defenseChoices = () => kinds.map(kind => ({kind, label: defenseLabel(kind)}));
export const builderDefense = effect => effect.flags?.[MODULE_ID]?.builderDefense;

export async function editDefense(kind, original) {
  const api = game.modules.get(EFFECTS)?.api;
  if (!api?.defensePredicate || !kinds.includes(kind)) return;
  const previous = builderDefense(original ?? {});
  const regeneration = kind === "regeneration";
  const immunity = kind === "immunity";
  const label = defenseLabel(kind);
  const fieldId = `sbs-defense-${foundry.utils.randomID()}`;
  const values = regeneration ? await api.configureRegeneration(original?.system?.changes?.[0]?.value)
    : await foundry.applications.api.DialogV2.prompt({classes: ["sbs-setting-dialog"], window: {title: label}, rejectClose: false,
      content: `<div class="standard-form">
        <div class="form-group"><label for="${fieldId}">${a(key("Flags"))}</label><div class="form-fields"><input id="${fieldId}" type="text" name="flags" value="${foundry.utils.escapeHTML(previous?.patterns ?? "")}" placeholder="damage-fire, silver" autofocus>
          ${api.pickDamageType ? `<button type="button" class="icon fa-solid fa-droplet" data-sbs-pick-type aria-label="${a("SBE.DamageTypes.Pick")}" data-tooltip="${a("SBE.DamageTypes.Pick")}"></button>` : ""}</div>
          <p class="hint">${a(key("FlagHint"))}</p></div>
        ${immunity ? "" : `<div class="form-group"><label>${a(key("Amount"))}</label><div class="form-fields"><input type="number" name="amount" min="0" step="1" required value="${Number(previous?.amount ?? 2)}"></div></div>`}
        </div>`, render: (_event, dialog) => {
      const root = dialog.element;
      root.querySelector("[data-sbs-pick-type]")?.addEventListener("click", () => {
        void api.pickDamageType(root.querySelector(`#${fieldId}`), {sheet: dialog}).catch(error => ui.notifications.error(error.message));
      });
    }, ok: {callback: (_event, button) => ({patterns: button.form.elements.flags.value,
          amount: immunity ? 0 : button.form.elements.amount.valueAsNumber})}});
  if (!values) return;
  const change = {key: `sbe.${kind}`, type: regeneration ? "add" : DEFENSE_TYPES[kind],
    value: regeneration ? values : String(values.amount), phase: "initial", priority: null};
  if (!regeneration && (!Number.isSafeInteger(values.amount) || values.amount < 0)) return;
  const predicate = api.defensePredicate(regeneration ? "" : values.patterns);
  const details = regeneration ? {kind} : {kind, ...values};
  return {_id: original?._id ?? foundry.utils.randomID(), name: label, type: "base",
    img: regeneration ? "icons/svg/regen.svg" : "icons/svg/shield.svg", start: null, transfer: false,
    system: {changes: [change]}, flags: {[MODULE_ID]: {builderDefense: details},
      [EFFECTS]: {conditions: [{signature: api.changeSignature(change), predicate}]}}};
}
