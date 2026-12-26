import { expect, test } from "bun:test";

import type { ImageGenerationJob } from "@/services/image-generation-runtime";
import { defaultConfig } from "@/stores/use-config-store";
import { IMAGE_SUBMISSION_UNCONFIRMED } from "./friendly-error";
import { applyDraftSettings, assignAliases, changeRecipeReferences, cleanRecipeConfig, duplicateImageJob, removeRecipeReference, resolveReferences, storeReference, type ImageRecipe } from "./image-recipe";

const refs = assignAliases(["人物", "云海", "服饰"].map((alias, i) => ({
    id: String(i), alias, type: "image/png", name: alias, dataUrl: "blob:abc", storageKey: "image:" + i,
})));
const recipe: ImageRecipe = { prompt: "图片2取云海，@人物 看向 @云海", references: refs, review: {} };

test("bound references follow their slot, manual mentions require review even in range", () => {
    const reordered = changeRecipeReferences(recipe, [refs[2], refs[0], refs[1]]);
    expect(resolveReferences(reordered)).toEqual("图片2取云海，图片2 看向 图片3");
    expect(Object.keys(reordered.review)).toEqual(["2"]);
    expect(changeRecipeReferences(reordered, refs).review).toEqual({});
    expect(changeRecipeReferences(recipe, [refs[1], refs[2]]).review[2]).toBeTruthy();
    expect(changeRecipeReferences({ ...recipe, prompt: "@人物 形式，图片16:9" }, [refs[1], refs[2]]).review).toEqual({});
    expect(recipe.prompt).toContain("@云海");
});

test("removing a bound reference keeps its place until replaced or unbound", () => {
    const removed = removeRecipeReference(recipe, "1");
    expect(removed.references[1].dataUrl).toBe("");
    expect(removed.references[1].storageKey).toBeUndefined();
    expect(removed.references[1].alias).toBe("云海");
    expect(removeRecipeReference({ ...removed, prompt: "云海" }, "1").references).toHaveLength(2);
    expect(assignAliases([refs[2], { ...refs[2], id: "another" }])[1].alias).not.toBe("服饰");
    expect(resolveReferences({ ...recipe, prompt: "a@云海.com @服饰 校色 @其他" })).toBe("a@云海.com 图片3 校色 @其他");
});

test("draft serialization excludes local URLs, tokens, raw images and channel secrets", () => {
    const config = { ...defaultConfig, apiKey: "secret", baseUrl: "secret", channels: [{ ...defaultConfig.channels[0], apiKey: "secret" }] };
    const serialized = JSON.stringify([cleanRecipeConfig(config), storeReference({ ...refs[0], url: "secret", thumbnailUrl: "data:secret" })]);
    expect(serialized).not.toMatch(/secret|blob:|channels|apiKey/);
    expect(serialized).toContain("image:0");
});

test("only identical running or uncertain recipes require a new charge confirmation", () => {
    const snapshot = { text: recipe.prompt, references: refs, config: defaultConfig };
    const job: ImageGenerationJob = {
        id: "old", status: "running", snapshot, results: [{ id: "one", status: "pending" }],
        prompt: snapshot.text, references: refs, startedAt: 0, elapsedMs: 0, successCount: 0, failCount: 0,
    };
    expect(duplicateImageJob([job], snapshot, 1)).toBe(job);
    expect(duplicateImageJob([job], snapshot, 2)).toBeUndefined();
    expect(duplicateImageJob([job], { ...snapshot, references: [...refs].reverse() }, 1)).toBeUndefined();
    expect(duplicateImageJob([job], { ...snapshot, config: { ...defaultConfig, size: "900x900" } }, 1)).toBeUndefined();
    job.status = "failed";
    expect(duplicateImageJob([job], snapshot, 1)).toBeUndefined();
    job.results[0].error = IMAGE_SUBMISSION_UNCONFIRMED;
    expect(duplicateImageJob([job], snapshot, 1)).toBe(job);
});

test("a late account preference cannot change a draft's model, cost or original settings", () => {
    const draft = cleanRecipeConfig({ ...defaultConfig, imageModel: "original::m", count: "1", size: "3:2", imageQuality: "high", imageOutputFormat: "jpeg" });
    const cloud = { ...defaultConfig, imageModel: "new::m", count: "4", quality: "medium", background: "transparent", canvasImageCount: "7" };
    const resolved = applyDraftSettings(cloud, draft);
    expect(cleanRecipeConfig(resolved)).toEqual(draft);
    expect(resolved.canvasImageCount).toBe("7");
    expect(resolved.channels).toBe(cloud.channels);
    expect(applyDraftSettings(cloud, { ...draft, count: "2" }).count).toBe("2");
    expect(applyDraftSettings(cloud, undefined)).toBe(cloud);
    expect(cloud.count).toBe("4");
});

test("stored recipe data cannot replace current channels, access keys or account settings", () => {
    const stale = { ...cleanRecipeConfig(defaultConfig), baseUrl: "stale", apiKey: "old", channels: [], systemPrompt: "stale", canvasImageCount: "15", imageModel: "retired::m" };
    const restored = applyDraftSettings(defaultConfig, stale);
    expect(restored.imageModel).toBe("retired::m");
    expect(restored.channels).toBe(defaultConfig.channels);
    expect(restored.apiKey).toBe(defaultConfig.apiKey);
    expect(restored.baseUrl).toBe(defaultConfig.baseUrl);
    expect(restored.systemPrompt).toBe(defaultConfig.systemPrompt);
    expect(restored.canvasImageCount).toBe(defaultConfig.canvasImageCount);
});
