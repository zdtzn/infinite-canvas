import { expect, test } from "bun:test";
import { canvasOrigin, fromNode, workRecipe } from "./work-recipe";
import { issueTransfer, takeTransfer } from "@/services/work-transfer";
import type { CanvasNodeData } from "@/types/canvas";

const config = {
    model: "x", imageModel: "paint", count: "3", imageQuality: "medium", size: "16:9",
    imageOutputFormat: "png", quality: "high", background: "", apiKey: "secret", channels: ["secret"],
};
const reference = {
    id: "A", name: "photo.png", type: "image/png", dataUrl: "data:secret", storageKey: "image:original", thumbnailKey: "image:thumb:a",
};
test("transfer keeps ordered input keys, never credentials, image bytes or arbitrary URLs", () => {
    const recipe = workRecipe("画雪", config, [reference, { ...reference, id: "B", storageKey: "https://invalid.test/secret" }], "第 2 张", true);
    const metadata = canvasOrigin("result", recipe);
    expect(JSON.stringify([recipe, metadata])).not.toContain("secret");
    expect(metadata.references).toEqual(["image:original", ""]);
    const restored = fromNode({ id: "node", metadata: { ...metadata, prompt: recipe.prompt } } as CanvasNodeData);
    expect(restored.references.map(r => r.storageKey)).toEqual(["image:original", undefined]);
    expect(restored.version).toBe("第 2 张");
    expect(restored.hasMask).toBe(true);
    expect(restored.config?.imageModel).toBe("paint");
    expect(restored.config?.count).toBe("3");
});

test("legacy canvas links can recover own asset URLs but never renumber a gap", () => {
    const work = fromNode({ id: "c", metadata: { prompt: "图片2", references: ["/api/assets/image%3Ahello?v=1", "blob:gone", "image:red"] } } as CanvasNodeData);
    expect(work.references.map(r => r.storageKey)).toEqual(["image:hello", undefined, "image:red"]);
    expect(work.prompt).toBe("图片2");
});

test("only the original account can consume the ticket once and no text enters browser history", () => {
    const payload = { kind: "excerpt" as const, prompt: "云上人间" };
    const ticket = issueTransfer("a", payload);
    expect(JSON.stringify(ticket)).not.toContain(payload.prompt);
    expect(takeTransfer("a", ticket)).toEqual(payload);
    expect(takeTransfer("a", ticket)).toBeNull();
    const other = issueTransfer("a", payload);
    expect(takeTransfer("b", other)).toBeNull();
    expect(takeTransfer("a", other)).toBeNull();
    expect(takeTransfer("a", issueTransfer("a", payload), Date.now() + 300_000)).toBeNull();
});
