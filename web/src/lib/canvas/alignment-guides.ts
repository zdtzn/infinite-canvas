import { MIN_CANVAS_SCALE, type CanvasNodeData } from "@/types/canvas";
import { isHiddenBatchChild } from "./canvas-node-geometry";

export type AlignmentGuide = { axis: "x" | "y"; position: number; start: number; end: number };
type Edge = { position: number; start: number; end: number };

// Keep the targets fixed for a gesture. Preview and pointer-up use exactly
// the same offsets, regardless of how many animation frames were displayed.
export function prepareAlignment(nodes: CanvasNodeData[], moving: ReadonlyMap<string, { x: number; y: number }>) {
    const index = new Map(nodes.map(n => [n.id, n]));
    const xs: Edge[] = [], ys: Edge[] = [];
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (const node of nodes) {
        if (node.metadata?.hidden || isHiddenBatchChild(node, nodes, undefined, index)) continue;
        const start = moving.get(node.id);
        const { x, y } = start || node.position;
        const endX = x + node.width, endY = y + node.height;
        if (start) {
            left = Math.min(left, x);
            right = Math.max(right, endX);
            top = Math.min(top, y);
            bottom = Math.max(bottom, endY);
        } else {
            for (const position of [x, (x + endX) / 2, endX]) xs.push({ position, start: y, end: endY });
            for (const position of [y, (y + endY) / 2, endY]) ys.push({ position, start: x, end: endX });
        }
    }
    const horizontal = [left, (left + right) / 2, right];
    const vertical = [top, (top + bottom) / 2, bottom];
    return (rawX: number, rawY: number, scale: number) => {
        const k = Math.max(MIN_CANVAS_SCALE, scale);
        const x = nearest(xs, horizontal, rawX, 6 / k);
        const y = nearest(ys, vertical, rawY, 6 / k);
        const dx = rawX + (x?.offset ?? 0), dy = rawY + (y?.offset ?? 0);
        const guides: AlignmentGuide[] = [];
        const pad = 14 / k;
        if (x) guides.push({ axis: "x", position: x.edge.position, start: Math.min(top + dy, x.edge.start) - pad, end: Math.max(bottom + dy, x.edge.end) + pad });
        if (y) guides.push({ axis: "y", position: y.edge.position, start: Math.min(left + dx, y.edge.start) - pad, end: Math.max(right + dx, y.edge.end) + pad });
        return { dx, dy, guides };
    };
}

function nearest(edges: Edge[], anchors: number[], delta: number, tolerance: number) {
    let best: { offset: number; edge: Edge } | undefined;
    for (const anchor of anchors) {
        const value = anchor + delta;
        for (const edge of edges) {
            const offset = edge.position - value;
            if (Math.abs(offset) <= tolerance && (!best || Math.abs(offset) < Math.abs(best.offset))) {
                best = { offset, edge };
                if (!offset) return best;
            }
        }
    }
    return best;
}
