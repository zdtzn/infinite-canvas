import { expect, test } from "bun:test";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import { prepareAlignment } from "./alignment-guides";
import { applyCanvasAgentOps, type CanvasAgentOp } from "./canvas-agent-ops";
import { canvasCopySelection, copiedCanvasMetadata } from "./canvas-clipboard";
import { recentRecoveries } from "./canvas-recovery";
import { normalizeMediaFile } from "./media-file";
import { recentCanvasId } from "./recent-project";

function node(id: string, x = 0, metadata: CanvasNodeData["metadata"] = {}): CanvasNodeData {
    return { id, title: id, type: CanvasNodeType.Text, position: { x, y: 20 }, width: 100, height: 80, metadata };
}

test("alignment tolerance is six screen pixels through 5% zoom and ignores hidden and folded children", () => {
    const moving = node("a");
    const dragged = new Map([[moving.id, moving.position]]);
    const snap = prepareAlignment([moving, node("b", 400)], dragged);
    expect(snap(294, 4, 1)).toMatchObject({ dx: 300, dy: 0 });
    expect(snap(293, 7, 1).guides).toHaveLength(0);
    expect(snap(181, 0, 0.05).dx).toBe(300);
    expect(snap(179, 0, 0.05).dx).toBe(179);
    expect(snap(297, 1, 2).guides).toHaveLength(2);
    const withHidden = prepareAlignment([moving, node("hidden", 400, { hidden: true }), node("root", 800), node("child", 400, { batchRootId: "root" })], dragged);
    expect(withHidden(294, 9, 1).guides).toHaveLength(0);
});

test("group copy includes batch children, skips incomplete uploads and maps internal IDs to copies", () => {
    const group = { ...node("g"), type: CanvasNodeType.Group };
    const root = node("r", 100, { groupId: "g", isBatchRoot: true, batchChildIds: ["c"] });
    const nodes = [node("c", 120, { batchRootId: "r" }), node("upload", 0, { groupId: "g", uploading: true }), root, group, node("other")];
    const copies = canvasCopySelection(nodes, new Set(["g", "r"]));
    expect(copies.map(n => n.id)).toEqual(["c", "r", "g"]);
    const ids = new Map(copies.map(n => [n.id, n.id + "2"]));
    expect(copiedCanvasMetadata(root.metadata, ids)).toMatchObject({ groupId: "g2", batchChildIds: ["c2"] });
    expect(copiedCanvasMetadata(nodes[0].metadata, ids)?.batchRootId).toBe("r2");
});

test("batch updates match single steps with repeated, absent, changed and duplicate IDs", () => {
    const ops: CanvasAgentOp[] = Array.from({ length: 80 }, (_, i) => ({
        type: "update_node", id: "n" + (i % 8), patch: { title: String(i), metadata: { content: "old" } }, metadata: { content: String(i) },
    }));
    const graph = { projectId: "p", title: "t", nodes: Array.from({ length: 6 }, (_, i) => node("n" + i)), connections: [], selectedNodeIds: ["n1"], viewport: { x: 1, y: 2, k: 1 } };
    const changed: CanvasAgentOp = { type: "update_node", id: "n0", patch: { id: "n7" } };
    for (const nodes of [graph.nodes, [...graph.nodes, node("n3")]]) {
        for (const steps of [ops, [changed, ...ops]]) {
            const start = { ...graph, nodes };
            let expected = start as Parameters<typeof applyCanvasAgentOps>[0];
            for (const op of steps) expected = applyCanvasAgentOps(expected, [op]);
            expect(applyCanvasAgentOps(start, steps)).toEqual(expected);
        }
    }
    expect(graph.nodes[0].title).toBe("n0");
});

test("only known media extensions with missing or generic types are normalized", () => {
    for (const [name, type] of [["sample.PNG", "image/png"], ["video.MOV", "video/quicktime"], ["sound.wav", "audio/wav"]]) {
        const result = normalizeMediaFile(new File(["foo"], name, { type: "application/octet-stream", lastModified: 123 }));
        expect([result.name, result.size, result.lastModified, result.type]).toEqual([name, 3, 123, type]);
    }
    for (const f of [new File([], "fake.png", { type: "text/plain" }), new File([], "unknown.bin"), new File([], "unknown.constructor")]) {
        expect(normalizeMediaFile(f)).toBe(f);
    }
});

test("recent fallback uses edit time even when list order is stale", () => {
    expect(recentCanvasId([{ id: "a", updatedAt: "2026-01-01" }, { id: "b", updatedAt: "2026-02-02" }], "test")).toBe("b");
    expect(recentCanvasId([], "test")).toBeUndefined();
});

test("recovery limits keep the newest entry, three per project, twelve per account and at most 24 MiB", () => {
    const entry = (projectId: string, bytes = 1) => ({ projectId, bytes, snapshot: {} as Parameters<typeof recentRecoveries>[1]["snapshot"] });
    const added = entry("same");
    const records = [...Array.from({ length: 5 }, () => entry("same")), ...Array.from({ length: 13 }, (_, i) => entry(String(i)))];
    const result = recentRecoveries(records, added);
    expect(result[0]).toBe(added);
    expect(result.filter(r => r.projectId === "same")).toHaveLength(3);
    expect(result).toHaveLength(12);
    expect(recentRecoveries(records, entry("large", 24 * 1024 * 1024))).toHaveLength(1);
});
