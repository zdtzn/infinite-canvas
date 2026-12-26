import { expect, test } from "bun:test";
import { recipeKey, readRecipe, saveRecipe, recipeWrites, serializeRecipe } from "./image-recipes";
import { defaultConfig } from "@/stores/use-config-store";

const value = { prompt: "云海", references: [{ id: "1", type: "image/png", name: "云", alias: "云", dataUrl: "blob:xyz", storageKey: "image:1" }], review: {} };
const saved = serializeRecipe(value, defaultConfig, false);

test("a missing blob or failed lookup keeps a recoverable slot without losing the prompt", async () => {
    const restored = await readRecipe(saved, async () => { throw new Error("offline"); });
    expect(restored.references[0].dataUrl).toBe("");
    expect(restored.references[0].storageKey).toBe("image:1");
    expect(restored.prompt).toBe("云海");
    expect(JSON.stringify(saved)).not.toContain("blob:");
});

test("tab drafts and libraries cannot share keys with another tab or account", () => {
    expect(new Set([recipeKey("a:b", "draft", "c"), recipeKey("a", "draft", "b:c"), recipeKey("a", "group", "b:c"), recipeKey("a", "draft", "c")]).size).toBe(4);
});

test("flush serializes pending writes and keeps the last edit even if one write rejects", async () => {
    const records: string[] = [];
    const write = async (_: string, data: typeof saved) => {
        if (data.prompt === "first") await Bun.sleep(15);
        if (data.prompt === "failed") throw new Error("quota");
        records.push(data.prompt);
    };
    const key = recipeKey("a", "draft", "c");
    const first = saveRecipe(key, { ...saved, prompt: "first" }, write);
    const error = saveRecipe(key, { ...saved, prompt: "failed" }, write).catch(() => "error");
    const last = saveRecipe(key, { ...saved, prompt: "" }, write);
    await recipeWrites(key);
    expect(records).toEqual(["first", ""]);
    expect(await error).toBe("error");
    await Promise.all([first, last]);
});

test("a reload restores only the unsaved revision of this account and tab and clears it after a confirmed save", async () => {
    const { stageDraftReload, restoreDraftReload, clearDraftReload } = await import("./image-recipes");
    const store = new Map<string, string>();
    const storage = {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, text: string) => { store.set(key, text); },
        removeItem: (key: string) => { store.delete(key); },
    };
    const key = recipeKey("one", "draft", "A");
    const latest = { ...saved, prompt: "云海 · 最后一笔", updatedAt: saved.updatedAt + 1 };
    expect(stageDraftReload(key, latest, storage)).toBe(true);
    expect([...store.values()].join("")).not.toContain("blob:xyz");
    expect(restoreDraftReload(recipeKey("two", "draft", "A"), null, storage)).toBeUndefined();
    expect(restoreDraftReload(recipeKey("one", "draft", "B"), null, storage)).toBeUndefined();
    clearDraftReload(key, saved, storage);
    expect(restoreDraftReload(key, saved, storage)).toEqual(latest);
    clearDraftReload(key, latest, storage);
    expect(store.size).toBe(0);
    stageDraftReload(key, saved, storage);
    expect(restoreDraftReload(key, latest, storage)).toBeUndefined();
    expect(store.size).toBe(0);
    expect(stageDraftReload(key, latest, { ...storage, setItem() { throw new Error("quota"); } })).toBe(false);
});
