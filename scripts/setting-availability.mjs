import {MODULE_ID} from "./skills.mjs";

export const availabilityKey = "excludedSettingItems";
export const excludedSettingItems = () => new Set(game.settings.get(MODULE_ID, availabilityKey));
export const inSetting = uuid => !excludedSettingItems().has(uuid);
