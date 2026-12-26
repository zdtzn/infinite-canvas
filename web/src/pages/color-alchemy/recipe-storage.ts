import localforage from "localforage";
import { nanoid } from "nanoid";

import type { ColorSettings } from "@/features/color-alchemy/types";
import { normalizeColorSettings } from "@/features/color-alchemy/settings";

export type ColorRecipe = { id: string; name: string; savedAt: number; settings: ColorSettings };

const recipes = localforage.createInstance({ name: "infinite-canvas", storeName: "color_alchemy_recipes" });
const prefix = (owner: string) => `${encodeURIComponent(owner)}:`;
export const settingsClipboardKey = (owner: string) => `clipboard:${prefix(owner)}`;

export function parseColorSettings(value: string) {
    const data: unknown = JSON.parse(value);
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("调色参数格式无效");
    const fields = data as Record<string, unknown>;
    if (!["exposure", "contrast", "saturation", "temperature"].every((key) => Number.isFinite(fields[key]))) {
        throw new Error("调色参数不完整");
    }
    return normalizeColorSettings(data);
}

export function saveSettingsClipboard(owner: string, value: string) {
    return recipes.setItem(settingsClipboardKey(owner), value);
}

export function readSettingsClipboard(owner: string) {
    return recipes.getItem<string>(settingsClipboardKey(owner));
}

export async function listRecipes(owner: string) {
    const keyPrefix = "style:" + prefix(owner);
    const list: ColorRecipe[] = [];
    await recipes.iterate<ColorRecipe, void>((item, key) => {
        if (!key.startsWith(keyPrefix) || !item?.name || !item.settings || key !== keyPrefix + item.id) return;
        list.push({ ...item, settings: normalizeColorSettings(item.settings) });
    });
    return list.sort((a, b) => b.savedAt - a.savedAt);
}

export function addRecipe(owner: string, name: string, settings: ColorSettings) {
    const recipe = { id: nanoid(), name: name.trim(), savedAt: Date.now(), settings: normalizeColorSettings(settings) };
    return recipes.setItem("style:" + prefix(owner) + recipe.id, recipe);
}

export function deleteRecipe(owner: string, id: string) {
    return recipes.removeItem("style:" + prefix(owner) + id);
}
