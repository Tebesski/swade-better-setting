import {t} from "./i18n.mjs";
import {MODULE_ID} from "./skills.mjs";
import {SkillPicker} from "./picker.mjs";

const l = key => t(`${MODULE_ID}.Advancement.${key}`);

function legacyFields(description) {
  const text = String(description ?? "").replace(/@(?:UUID|Compendium)\[[^\]]+\]\{([^}]+)\}/g, "$1")
    .replace(/<(?:br\b[^>]*|\/(?:p|div|li|h[1-6]))>/gi, "\n").replace(/<[^>]*>/g, "").replace(/&nbsp;|&#160;/g, " ");
  return {trait: text.match(/Arcane Skill\s*:\s*([^\n(]+)/i)?.[1].trim().replace(/\.$/, "") ?? "",
    powerPoints: Number(text.match(/(?:Starting\s+)?Power Points\s*:\s*(\d+)/i)?.[1] ?? 10),
    powers: Number(text.match(/(?:Starting\s+)?Powers\s*:\s*(\d+)/i)?.[1] ?? 0)};
}

export function arcaneBackground(edge) {
  if (edge?.type !== "edge" || !edge.system?.isArcaneBackground) return null;
  const stored = edge.flags?.[MODULE_ID]?.arcaneBackground;
  let legacy;
  const fallback = key => (legacy ??= legacyFields(edge.system.description))[key];
  const pool = key => Number.isSafeInteger(stored?.[key]) && stored[key] >= 0 ? stored[key] : fallback(key);
  const name = edge.name.replace(/[.\[\]{}]/g, " ").trim();
  return {trait: String(stored?.trait ?? fallback("trait")).trim(), noPowerPoints: stored?.noPowerPoints === true,
    powerPoints: pool("powerPoints"), powers: pool("powers"), configured: !!stored,
    entryName: !name || ["general", "__proto__", "constructor", "prototype"].includes(name.toLowerCase()) ? l("ArcaneBackground") : name};
}

export function installArcaneBackgroundFields() {
  Hooks.on("renderApplicationV2", (app, html) => {
    const edge = app.document;
    if (edge?.documentName !== "Item" || edge.type !== "edge") return;
    const root = html?.querySelector ? html : app.element;
    const toggle = root?.querySelector('input[name="system.isArcaneBackground"]');
    if (!toggle || root.querySelector(".sbs-arcane-background")) return;
    const doc = root.ownerDocument;
    const fields = doc.createElement("div");
    fields.className = "sbs-arcane-background";
    const values = arcaneBackground(edge) ?? {...legacyFields(edge.system.description), noPowerPoints: false};
    const field = (key, type, title) => {
      const row = doc.createElement("label"), caption = doc.createElement("span"), controls = doc.createElement("span");
      row.className = "form-group"; controls.className = "form-fields";
      caption.textContent = l(title);
      const input = doc.createElement("input");
      input.type = type; input.name = `flags.${MODULE_ID}.arcaneBackground.${key}`;
      input.disabled = !app.isEditable;
      if (type === "checkbox") input.checked = values[key];
      else input.value = values[key];
      if (type === "number") { input.min = 0; input.step = 1; }
      controls.append(input); row.append(caption, controls); fields.append(row);
      return {row, input, controls};
    };
    const trait = field("trait", "text", "ArcaneSkill");
    const noPP = field("noPowerPoints", "checkbox", "NoPowerPoints");
    const points = field("powerPoints", "number", "StartingPowerPoints");
    field("powers", "number", "StartingPowers");
    const pick = doc.createElement("button");
    pick.type = "button"; pick.className = "icon fa-solid fa-list"; pick.disabled = !app.isEditable;
    pick.setAttribute("aria-label", l("ArcaneSkill")); pick.dataset.tooltip = l("ArcaneSkill");
    pick.addEventListener("click", event => {
      event.preventDefault();
      void new SkillPicker({onSelect: value => {
        trait.input.value = value;
        trait.input.dispatchEvent(new Event("change", {bubbles: true}));
      }}).render({force: true});
    });
    trait.controls.append(pick);
    const visibility = () => {
      fields.hidden = !toggle.checked; points.row.hidden = noPP.input.checked;
      for (const input of fields.querySelectorAll("input")) input.disabled = !app.isEditable || !toggle.checked || input === points.input && noPP.input.checked;
    };
    toggle.addEventListener("change", visibility);
    noPP.input.addEventListener("change", visibility);
    visibility();
    toggle.closest(".form-group").after(fields);
  });
}
