import { expect, test } from "bun:test";
import { checkCanvasArchive, createZip, readZip } from "@/lib/zip";
import { canvasMediaKeys, readCanvasArchive } from "./canvas-export";
import type { CanvasProject } from "@/stores/canvas/use-canvas-store";

test("archives include reference-only images and nested snapshots and distinguish optional previews", () => {
    const source = {
        nodes: [{ metadata: { storageKey: "image:a", thumbnailKey: "image:preview", references: ["image:b", "https://example.org/image", { storageKey: "video:c" }] } }],
        snapshots: [{ nodes: [{ metadata: { thumbnailKey: "image:a", colorAlchemySourceKey: "image:original" } }] }],
    } as unknown as CanvasProject;
    expect(Object.fromEntries(canvasMediaKeys(source))).toEqual({ "image:a": true, "image:preview": false, "image:b": true, "video:c": true, "image:original": true });
});

test("a missing original in any project aborts import before writing resources", async () => {
    const project = { id: "a", title: "broken", nodes: [{ id: "n", type: "image", metadata: { storageKey: "image:not-present" } }] };
    const data = { app: "infinite-canvas", version: 3, projects: [{ project, files: [] }] };
    const archive = await createZip([{ name: "projects.json", data: JSON.stringify(data) }]);
    await expect(readCanvasArchive(archive)).rejects.toThrow("素材或参考文件缺失");
});

test("only canvas packages have the extended budget and large STORE archives round-trip", async () => {
    const mb = 1024 * 1024;
    const zip = await createZip([{ name: "projects.json", data: "{}" }, { name: "files/sample.wav", data: new Uint8Array(33 * mb) }]);
    await expect(readZip(zip)).rejects.toThrow("32 MB");
    expect((await readZip(zip, "canvas")).get("files/sample.wav")?.size).toBe(33 * mb);
    for (const [sizes, bytes] of [[[129 * mb], 129 * mb], [[mb], 257 * mb], [Array(1001).fill(1), 1001]] as const) {
        expect(() => checkCanvasArchive([...sizes], bytes)).toThrow("256 MB");
    }
});
