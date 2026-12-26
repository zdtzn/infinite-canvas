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
