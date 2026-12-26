import { expect, test } from "bun:test";
import { mergePersistedImagesIntoHistoryRecord } from "@/services/image-generation-history";
import type { GeneratedImage } from "@/services/image-generation-runtime";
import { saveResultAsset } from "./result-asset";

const original: GeneratedImage = {
    id: "one", serverJobId: "job", dataUrl: "/api/job-files/job/result.webp", durationMs: 1050, persisted: true,
    width: 1280, height: 720, bytes: 53400, mimeType: "image/webp",
};
const stored = { url: original.dataUrl, storageKey: "image:one", thumbnailKey: "thumb:one", width: 1280, height: 720, bytes: 53400, mimeType: "image/webp" };

test("failed asset promotion keeps that original and does not discard the other pictures", async () => {
    const calls: string[] = [];
    const images = await Promise.all([original, { ...original, id: "two" }].map(image => saveResultAsset(image, async () => {
        calls.push(image.id);
        if (image.id === "one") throw new Error("service unavailable");
        return { ...stored, storageKey: "image:two" };
    })));
    expect(calls).toEqual(["one", "two"]);
    expect(images[0]).toEqual({ ...original, assetSave: "failed" });
    expect(images[1].storageKey).toBe("image:two");
    const history = { id: "history", prompt: "", model: "", createdAt: 1, images };
    expect(mergePersistedImagesIntoHistoryRecord(history, [original])).toBe(history);
    const retry = await saveResultAsset(images[0], async () => stored);
    const merged = mergePersistedImagesIntoHistoryRecord(history, [retry]);
    expect(merged.images[0].storageKey).toBe("image:one");
    expect(merged.images[0].assetSave).toBeUndefined();
    expect(merged.images[1]).toBe(images[1]);
    expect(mergePersistedImagesIntoHistoryRecord(merged, [images[0]])).toBe(merged);
});

test("a temporary file or an existing library image needs no promotion", async () => {
    for (const image of [{ ...original, persisted: false }, { ...original, storageKey: "library" }]) {
        let attempted = false;
        expect(await saveResultAsset(image, async () => { attempted = true; return stored; })).toBe(image);
        expect(attempted).toBe(false);
    }
});
