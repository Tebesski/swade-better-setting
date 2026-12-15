import {nativeAncestryGrants} from "./ancestry-grant-data.mjs";
import {renderAncestryGrants} from "./ancestry-grants.mjs";

export function installAncestryGrantCompatibility() {
  let prototype = CONFIG.Item.documentClass.prototype;
  while (prototype && !Object.hasOwn(prototype, "grantsItems")) prototype = Object.getPrototypeOf(prototype);
  const descriptor = prototype && Object.getOwnPropertyDescriptor(prototype, "grantsItems");
  if (!descriptor?.get) return;
  // Keep SWADE's grant mutations, choices, and ownership of the granted items
  // when an ancestry is added or removed outside the Advancer.
  Object.defineProperty(prototype, "grantsItems", {...descriptor, get() {
    return this.type === "ancestry" ? nativeAncestryGrants(this) : descriptor.get.call(this);
  }});
}

export function renderAncestryProperties(item, properties, editable) {
  if (!properties || properties.querySelector(".sbs-ancestry-grants")) return;
  const native = properties.querySelector(":scope > .granted-items");
  if (native) {
    const heading = native.previousElementSibling;
    if (heading?.matches("h4")) {
      if (heading.previousElementSibling?.matches("hr")) heading.previousElementSibling.remove();
      heading.remove();
    }
    native.remove();
  }
  properties.classList.add("sbs-ancestry-properties");
  renderAncestryGrants(item, properties, editable);
}
