import localforage from "localforage";
import { nanoid } from "nanoid";
import type { CanvasProjectSnapshot } from "@/stores/canvas/use-canvas-store";

export type RecoveryReason = "清空前" | "恢复快照前" | "同步冲突前";
type Recovery = { projectId: string; bytes: number; snapshot: CanvasProjectSnapshot };
const limit = 24 * 1024 * 1024;
const storageKey = (owner: string) => "infinite-canvas:recoveries:" + JSON.stringify(owner);

export function recentRecoveries(records: Recovery[], added: Recovery) {
    const result: Recovery[] = [];
    let used = 0, count = 0;
    for (const record of [added, ...records]) {
        if (record.projectId === added.projectId && ++count > 3) continue;
        if (used + record.bytes > limit) continue;
        used += record.bytes;
        result.push(record);
        if (result.length === 12) break;
    }
    return result;
}

export async function readRecoveries(owner: string, id: string) {
    const rows = await localforage.getItem<Recovery[]>(storageKey(owner)) || [];
    return rows.filter(row => row.projectId === id).map(row => row.snapshot);
}

// Only the document is retained. Do not nest manual snapshots or keep a
// second copy of every media blob. A recovery always opens as a new canvas.
export async function saveCanvasRecovery(owner: string, project: CanvasProjectSnapshot, reason: RecoveryReason) {
    const { nodes, connections, chatSessions, activeChatId, backgroundMode, showImageInfo, viewport } = project;
    const createdAt = new Date().toISOString();
    const snapshot = {
        id: nanoid(), title: `${reason} · ${new Date(createdAt).toLocaleString("zh-CN", { hour12: false })}`, createdAt,
        nodes: nodes.map(n => n.metadata?.storageKey && ["image", "video", "audio"].includes(n.type)
            ? { ...n, metadata: { ...n.metadata, content: "", thumbnailUrl: undefined } } : n),
        connections, chatSessions, activeChatId, backgroundMode, showImageInfo, viewport,
    };
    const bytes = new Blob([JSON.stringify(snapshot)]).size;
    if (bytes > limit) throw new Error("恢复点超出本机容量");
    const key = storageKey(owner);
    const write = async () => {
        const previous = await localforage.getItem<Recovery[]>(key) || [];
        await localforage.setItem(key, recentRecoveries(previous, { projectId: project.id, snapshot, bytes }));
    };
    if (navigator.locks) await navigator.locks.request(key, write);
    else await write();
}
