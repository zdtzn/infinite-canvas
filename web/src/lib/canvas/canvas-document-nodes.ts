import { shallow } from "zustand/shallow";
import type { CanvasConnection, CanvasNodeData } from "@/types/canvas";

// Canvas lists are ordered. Compare references directly instead of building two Maps per edit.
export function sameCanvasItems<T>(left: T[], right: T[]) {
    return left === right || (left.length === right.length && left.every((item, index) => item === right[index]));
}

export function canvasDocumentDuringUploads(nodes: CanvasNodeData[], connections: CanvasConnection[], pending: ReadonlyMap<string, { previousNode?: CanvasNodeData }>) {
    if (!pending.size) return { nodes, connections };
    const durableNodes = nodes.flatMap((node) => {
        const upload = pending.get(node.id);
        if (!upload) return [node];
        return upload.previousNode ? [upload.previousNode] : [];
    });
    if (durableNodes.length === nodes.length) return { nodes: durableNodes, connections };
    const ids = new Set(durableNodes.map((node) => node.id));
    return { nodes: durableNodes, connections: connections.filter((connection) => ids.has(connection.fromNodeId) && ids.has(connection.toNodeId)) };
}

// Progress belongs to the live view. Preserve document identity across phase-only
// updates so polling cannot create undo entries, clear redo, or dirty persistence.
export function createCanvasDocumentNodes() {
    let previous: CanvasNodeData[] = [];
    let source: CanvasNodeData[] | undefined;
    return (nodes: CanvasNodeData[]) => {
        if (nodes === source) return previous;
        source = nodes;
        const next = nodes.map((node, index) => {
            const old = previous[index];
            if (node === old) return old;
            const { generationProgress: _progress, ...metadata } = node.metadata || {};
            if (old && shallow({ ...node, metadata: undefined }, { ...old, metadata: undefined }) && shallow(metadata, old.metadata || {})) return old;
            return node.metadata && "generationProgress" in node.metadata ? { ...node, metadata } : node;
        });
        if (sameCanvasItems(next, previous)) return previous;
        return (previous = sameCanvasItems(next, nodes) ? nodes : next);
    };
}
