import { CanvasNodeType, MIN_CANVAS_SCALE, type CanvasConnection, type CanvasNodeData, type ConnectionHandle, type ViewportTransform } from "@/types/canvas";
import { getGroupResourceNodes } from "./canvas-resource-references";

export type FocusFrame = { above?: number; below?: number; bottomInset?: number };
export const CANVAS_NODE_TOOLBAR_ABOVE_THRESHOLD = 84;

// 浮层使用屏幕像素，节点尺寸使用画布坐标；缩放时分别计算所需空间。
export function focusViewportForNode(node: Pick<CanvasNodeData, "position" | "width" | "height">, size: { width: number; height: number }, frame: FocusFrame = {}): ViewportTransform {
    const above = Math.max(0, frame.above ?? 0);
    const minTop = above ? Math.max(above, CANVAS_NODE_TOOLBAR_ABOVE_THRESHOLD + 1) : 0;
    const below = Math.max(0, frame.below ?? 0);
    const usableHeight = Math.max(0, size.height - (frame.bottomInset ?? 0));
    const verticalRoom = Math.min(usableHeight * 0.92 - above - below, usableHeight - minTop - below);
    const k = Math.min(Math.max(Math.min((size.width * 0.6) / node.width, (size.height * 0.6) / node.height, verticalRoom / node.height), MIN_CANVAS_SCALE), 1);
    const slack = usableHeight - above - node.height * k - below;
    const top = Math.max(minTop, slack * (below > 0 && slack > 0 ? 0.75 : 0.5) + above);
    return { x: size.width / 2 - (node.position.x + node.width / 2) * k, y: top - node.position.y * k, k };
}

export function translateDraggedNodes(nodes: CanvasNodeData[], initial: ReadonlyMap<string, { x: number; y: number }>, dx: number, dy: number) {
    return nodes.map((node) => {
        const start = initial.get(node.id);
        return start ? { ...node, position: { x: start.x + dx, y: start.y + dy } } : node;
    });
}

export function collectGroupMemberNodes(ids: Set<string>, nodes: CanvasNodeData[]) {
    const groups = new Set(nodes.filter((n) => ids.has(n.id) && n.type === CanvasNodeType.Group && !n.metadata?.locked).map((n) => n.id));
    const lockedGroups = new Set(nodes.filter((n) => n.type === CanvasNodeType.Group && n.metadata?.locked).map((n) => n.id));
    return nodes.filter((n) => n.type !== CanvasNodeType.Group && !n.metadata?.locked && !lockedGroups.has(n.metadata?.groupId || "") && (ids.has(n.id) || groups.has(n.metadata?.groupId || "")));
}

export function getGroupWrapRect(members: CanvasNodeData[]) {
    const b = nodeBounds(members);
    return { x: b.left - 24, y: b.top - 52, width: b.right - b.left + 48, height: b.bottom - b.top + 76 };
}

export function canGroupSelectedNodes(ids: Set<string>, nodes: CanvasNodeData[]) {
    const members = collectGroupMemberNodes(ids, nodes);
    return members.length >= 2 && (!members[0].metadata?.groupId || members.some((n) => n.metadata?.groupId !== members[0].metadata?.groupId));
}

export function canUngroupSelectedNodes(ids: Set<string>, nodes: CanvasNodeData[]) {
    return collectGroupMemberNodes(ids, nodes).some((n) => n.metadata?.groupId) || nodes.some((n) => ids.has(n.id) && n.type === CanvasNodeType.Group && !n.metadata?.locked && !nodes.some((child) => child.metadata?.groupId === n.id));
}

function finishGrouping(nodes: CanvasNodeData[], connections: CanvasConnection[], affected: Set<string>) {
    // Only groups touched by this operation may be removed. Locked members keep their group alive.
    const used = new Set(nodes.map((n) => n.metadata?.groupId));
    const removed = new Set(nodes.filter((n) => n.type === CanvasNodeType.Group && !n.metadata?.locked && affected.has(n.id) && !used.has(n.id)).map((n) => n.id));
    return { nodes: nodes.filter((n) => !removed.has(n.id)), connections: connections.filter((c) => !removed.has(c.fromNodeId) && !removed.has(c.toNodeId)) };
}

export function applyGroupSelection(ids: Set<string>, nodes: CanvasNodeData[], connections: CanvasConnection[], group: CanvasNodeData) {
    if (!canGroupSelectedNodes(ids, nodes)) return null;
    const members = collectGroupMemberNodes(ids, nodes);
    const memberIds = new Set(members.map((n) => n.id));
    const affected = new Set(members.flatMap((n) => (n.metadata?.groupId ? [n.metadata.groupId] : [])));
    const next = finishGrouping([group, ...nodes.map((n) => (memberIds.has(n.id) ? { ...n, metadata: { ...n.metadata, groupId: group.id } } : n))], connections, affected);
    return { ...next, selectedIds: [group.id] };
}

export function applyUngroupSelection(ids: Set<string>, nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    if (!canUngroupSelectedNodes(ids, nodes)) return null;
    const members = collectGroupMemberNodes(ids, nodes).filter((n) => n.metadata?.groupId);
    const memberIds = new Set(members.map((n) => n.id));
    const affected = new Set([...members.map((n) => n.metadata!.groupId!), ...nodes.filter((n) => ids.has(n.id) && n.type === CanvasNodeType.Group).map((n) => n.id)]);
    const next = finishGrouping(
        nodes.map((n) => (memberIds.has(n.id) ? { ...n, metadata: { ...n.metadata, groupId: undefined } } : n)),
        connections,
        affected,
    );
    return { ...next, selectedIds: next.nodes.filter((n) => ids.has(n.id) || memberIds.has(n.id)).map((n) => n.id) };
}

export function nodeBounds(nodes: CanvasNodeData[]) {
    return nodes.reduce(
        (acc, node) => ({
            left: Math.min(acc.left, node.position.x),
            top: Math.min(acc.top, node.position.y),
            right: Math.max(acc.right, node.position.x + node.width),
            bottom: Math.max(acc.bottom, node.position.y + node.height),
        }),
        { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity },
    );
}

export function findGroupDropTarget(movedIds: Set<string>, nodes: CanvasNodeData[]) {
    const groups: CanvasNodeData[] = [];
    const moving: CanvasNodeData[] = [];
    const locked = new Set<string>();
    for (const node of nodes) {
        if (node.type === CanvasNodeType.Group) {
            if (movedIds.has(node.id)) return null;
            if (node.metadata?.locked) locked.add(node.id);
            else groups.push(node);
        } else if (movedIds.has(node.id) && !node.metadata?.locked) moving.push(node);
    }
    if (!groups.length) return null;
    // The existing rule tests node centers. Bound those points, not the full
    // rectangles, so a large node covering a small group cannot change owners.
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    const centers: { x: number; y: number }[] = [];
    for (const node of moving) {
        if (locked.has(node.metadata?.groupId || "")) continue;
        const x = node.position.x + node.width / 2, y = node.position.y + node.height / 2;
        left = Math.min(x, left);
        right = Math.max(x, right);
        top = Math.min(y, top);
        bottom = Math.max(y, bottom);
        centers.push({ x, y });
    }
    for (let i = groups.length - 1; i >= 0; i--) {
        const group = groups[i];
        const { x, y } = group.position;
        if (x > right || y > bottom || x + group.width < left || y + group.height < top) continue;
        if (centers.some((point) => point.x >= x && point.x <= x + group.width && point.y >= y && point.y <= y + group.height)) return group;
    }
    return null;
}

export function snapNodesIntoGroup(movedIds: Set<string>, nodes: CanvasNodeData[], group: CanvasNodeData) {
    if (group.metadata?.locked) return nodes;
    const movingNodes = collectGroupMemberNodes(movedIds, nodes).filter((node) => movedIds.has(node.id));
    if (!movingNodes.length) return nodes;
    const movableIds = new Set(movingNodes.map((node) => node.id));
    const pad = 24;
    const bounds = nodeBounds(movingNodes);
    const left = group.position.x + pad;
    const top = group.position.y + pad;
    const right = group.position.x + group.width - pad;
    const bottom = group.position.y + group.height - pad;
    const dx = bounds.right - bounds.left > right - left ? left - bounds.left : bounds.left < left ? left - bounds.left : bounds.right > right ? right - bounds.right : 0;
    const dy = bounds.bottom - bounds.top > bottom - top ? top - bounds.top : bounds.top < top ? top - bounds.top : bounds.bottom > bottom ? bottom - bounds.bottom : 0;
    return nodes.map((node) => {
        if (!movableIds.has(node.id)) return node;
        return { ...node, position: { x: node.position.x + dx, y: node.position.y + dy }, metadata: { ...node.metadata, groupId: group.id } };
    });
}

export function findContainingGroupId(node: CanvasNodeData, nodes: CanvasNodeData[]) {
    const centerX = node.position.x + node.width / 2;
    const centerY = node.position.y + node.height / 2;
    for (let i = nodes.length - 1; i >= 0; i--) {
        const group = nodes[i];
        if (
            group.type === CanvasNodeType.Group &&
            !group.metadata?.locked &&
            group.id !== node.id &&
            centerX >= group.position.x &&
            centerX <= group.position.x + group.width &&
            centerY >= group.position.y &&
            centerY <= group.position.y + group.height
        ) return group.id;
    }
    return undefined;
}

export function isConnectionInViewport(from: CanvasNodeData, to: CanvasNodeData, view: { left: number; top: number; right: number; bottom: number }) {
    const startX = from.position.x + from.width;
    const endX = to.position.x;
    const startY = from.position.y + from.height / 2;
    const endY = to.position.y + to.height / 2;
    const curvature = Math.max(Math.abs(endX - startX) * 0.5, 50);
    // A cubic curve stays inside the hull of its four control points.
    return (
        Math.max(startX, startX + curvature, endX - curvature, endX) >= view.left &&
        Math.min(startX, startX + curvature, endX - curvature, endX) <= view.right &&
        Math.max(startY, endY) >= view.top && Math.min(startY, endY) <= view.bottom
    );
}

export function getConnectionTargetAnchor(node: CanvasNodeData, current: ConnectionHandle) {
    return {
        x: current.handleType === "source" ? node.position.x : node.position.x + node.width,
        y: node.position.y + node.height / 2,
    };
}

export function normalizeConnection(firstNodeId: string, secondNodeId: string, nodes: CanvasNodeData[], firstHandleType: "source" | "target") {
    const first = nodes.find((node) => node.id === firstNodeId);
    const second = nodes.find((node) => node.id === secondNodeId);
    if (!first || !second || first.id === second.id) return null;
    if (first.type === CanvasNodeType.Group || second.type === CanvasNodeType.Group) {
        const [source, target] = firstHandleType === "source" ? [first, second] : [second, first];
        if (source.type !== CanvasNodeType.Group || target.type === CanvasNodeType.Group || !getGroupResourceNodes(source.id, nodes).some((member) => member.id !== target.id)) return null;
        return { fromNodeId: source.id, toNodeId: target.id };
    }
    if (first.type === CanvasNodeType.Config && second.type === CanvasNodeType.Config) return null;
    if (second.type === CanvasNodeType.Config) return { fromNodeId: first.id, toNodeId: second.id };
    if (first.type === CanvasNodeType.Config && firstHandleType === "target") return { fromNodeId: second.id, toNodeId: first.id };
    if (first.type === CanvasNodeType.Config) return { fromNodeId: first.id, toNodeId: second.id };
    return { fromNodeId: first.id, toNodeId: second.id };
}

export function isHiddenBatchChild(node: CanvasNodeData, nodes: CanvasNodeData[], collapsingBatchIds?: Set<string>, nodeById?: ReadonlyMap<string, CanvasNodeData>) {
    const rootId = node.metadata?.batchRootId;
    if (!rootId) return false;
    const root = nodeById ? nodeById.get(rootId) : nodes.find((item) => item.id === rootId);
    if (root && collapsingBatchIds?.has(rootId)) return false;
    return Boolean(root && !root.metadata?.imageBatchExpanded);
}

export function isHiddenBatchConnectionEndpoint(node: CanvasNodeData, nodes: CanvasNodeData[], nodeById?: ReadonlyMap<string, CanvasNodeData>) {
    const rootId = node.metadata?.batchRootId;
    if (!rootId) return false;
    const root = nodeById ? nodeById.get(rootId) : nodes.find((item) => item.id === rootId);
    return Boolean(root && !root.metadata?.imageBatchExpanded);
}
