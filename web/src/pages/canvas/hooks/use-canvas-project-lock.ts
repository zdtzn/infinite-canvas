import { useCallback, useEffect, useRef, useState } from "react";

import { canvasLocalSaveStatus, finishCanvasTabEdits, flushCanvasPersistence, loadCanvasTabDraft, useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { canvasProjectTitleError } from "../../../../../shared/canvas-project-title";
import { randomId } from "@/lib/utils";

const LOCK_TTL_MS = 12_000;
const HEARTBEAT_MS = 4_000;

type LockRecord = { tabId: string; expiresAt: number; requestedBy?: string; savedThrough?: string };
type LockStatus = "loading" | "blocked" | "waiting" | "editing" | "error";

const listActionError = "未能确认最新草稿，请回到编辑页保存后重试";
type ListAction = { requestId: string; owner: string; title?: string; recipient: string };
const lockKey = (id: string) => `infinite-canvas:project-lock:${id}`;

// The editor is the only writer. A list in another tab may be many revisions behind.
export async function latestCanvasForList(id: string, title?: string) {
    const owner = useCanvasStore.getState().ownerUserId;
    const key = lockKey(id);
    const current = () => useCanvasStore.getState().ownerUserId === owner;
    if (title !== undefined) {
        if (!title.trim()) throw new Error("请输入画布名称");
        const invalid = canvasProjectTitleError(title.trim());
        if (invalid) throw new Error(invalid);
    }
    await flushCanvasPersistence();
    const lock = readLock(key);
    if (lock && lock.expiresAt > Date.now()) {
        if (typeof BroadcastChannel === "undefined") throw new Error(listActionError);
        const channel = new BroadcastChannel(key);
        const requestId = randomId();
        try {
            const through = await new Promise<string>((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error(listActionError)), 3500);
                channel.onmessage = ({ data }) => {
                    if (data?.reply !== requestId) return;
                    clearTimeout(timer);
                    if (data.through) resolve(data.through);
                    else reject(new Error(listActionError));
                };
                channel.postMessage({ requestId, owner, title, recipient: lock.tabId } satisfies ListAction);
            });
            await loadCanvasTabDraft(id, owner, through, current, true);
        } finally {
            channel.close();
        }
    } else {
        // Borrow the same lease for a closed document, including unsynced edits
        // left on disk when the previous editor closed before its cloud timer.
        const tabId = randomId();
        const held = () => current() && readLock(key)?.tabId === tabId;
        localStorage.setItem(key, JSON.stringify({ tabId, expiresAt: Date.now() + LOCK_TTL_MS }));
        try {
            await loadCanvasTabDraft(id, owner, undefined, held);
            if (!held()) throw new Error(listActionError);
            if (title !== undefined) {
                const error = useCanvasStore.getState().renameProject(id, title);
                if (error) throw new Error(error);
                await finishCanvasTabEdits(id, owner);
            }
        } finally {
            if (readLock(key)?.tabId === tabId) localStorage.removeItem(key);
        }
    }
    const project = useCanvasStore.getState().openProject(id);
    if (!current() || !project) throw new Error(listActionError);
    return project;
}

export function useCanvasProjectLock(
    projectId: string,
    enabled: boolean,
    loadDraft: (savedThrough: string | undefined, isCurrent: () => boolean) => Promise<void>,
    finishEditing: () => Promise<string | undefined>,
) {
    const [tabId] = useState(randomId);
    const key = lockKey(projectId);
    const [status, setStatus] = useState<LockStatus>("loading");
    const currentStatus = useRef<LockStatus>("loading");
    const requestTakeover = useRef<() => void>(() => {});
    const generation = useRef(0);
    const ownsEditor = useCallback(() => currentStatus.current === "editing" && readLock(key)?.tabId === tabId, [key, tabId]);

    useEffect(() => {
        if (!enabled) return;
        const session = ++generation.current;
        const reloadKey = `${key}:reload`;
        let retiringTab = consumeRetiringTab(reloadKey);
        let suspended = false;
        let disposed = false;
        let acquired = false;
        let transferring = false;
        let loadAttempt = 0;

        const publish = (next: LockStatus) => {
            currentStatus.current = next;
            if (!disposed) setStatus(next);
        };
        const write = (record: Omit<LockRecord, "expiresAt">) => {
            localStorage.setItem(key, JSON.stringify({ ...record, expiresAt: Date.now() + LOCK_TTL_MS } satisfies LockRecord));
        };
        const load = (record: LockRecord) => {
            acquired = true;
            publish("loading");
            const attempt = ++loadAttempt;
            const isCurrent = () => !suspended && !disposed && !transferring && attempt === loadAttempt && readLock(key)?.tabId === tabId;
            void loadDraft(record.savedThrough, isCurrent).then(
                () => { if (isCurrent()) publish("editing"); },
                () => { if (isCurrent()) publish("error"); },
            );
        };
        const handover = async (recipient: string) => {
            if (transferring) return;
            transferring = true;
            const wasEditing = currentStatus.current === "editing";
            try {
                // Capture the outgoing viewport before blocking further edits.
                const draft = finishEditing();
                publish("loading");
                const savedThrough = await draft;
                const lock = readLock(key);
                if (generation.current !== session || lock?.tabId !== tabId || lock.requestedBy !== recipient) return;
                write({ tabId: recipient, savedThrough });
                acquired = false;
                publish("blocked");
            } catch {
                const lock = readLock(key);
                if (generation.current !== session || lock?.tabId !== tabId || lock.requestedBy !== recipient) return;
                write({ tabId, savedThrough: lock.savedThrough });
                publish(wasEditing ? "editing" : "error");
            } finally {
                transferring = false;
            }
        };
        const sync = (renew = false) => {
            if (suspended || disposed) return;
            const lock = readLock(key);
            if (lock?.tabId === tabId) {
                if (renew) write(lock);
                if (lock.requestedBy) void handover(lock.requestedBy);
                else if (!acquired) load(lock);
                return;
            }
            acquired = false;
            if (!lock || lock.expiresAt <= Date.now() || (!lock.requestedBy && lock.tabId === retiringTab)) {
                retiringTab = undefined;
                write({ tabId });
                const claimed = readLock(key);
                if (claimed?.tabId === tabId) load(claimed);
                else publish("blocked");
                return;
            }
            publish(lock.requestedBy === tabId ? "waiting" : "blocked");
        };
        requestTakeover.current = () => {
            const lock = readLock(key);
            if (lock?.tabId === tabId && currentStatus.current === "error") load(lock);
            else if (!lock || lock.expiresAt <= Date.now()) sync();
            else if (lock.tabId !== tabId && !lock.requestedBy) {
                write({ ...lock, requestedBy: tabId });
                publish("waiting");
            }
        };

        const release = () => {
            if (readLock(key)?.tabId !== tabId || transferring) return;
            const draft = finishEditing();
            publish("loading");
            // pagehide can terminate JS before the promise callback runs.
            const previous = readLock(key);
            if (suspended && previous?.tabId === tabId && !previous.requestedBy && canvasLocalSaveStatus() === "saved") {
                localStorage.removeItem(key);
                void draft.catch(() => undefined);
                return;
            }
            void draft.then((savedThrough) => {
                const lock = readLock(key);
                if (generation.current !== session || (!disposed && !suspended) || lock?.tabId !== tabId) return;
                if (lock.requestedBy) write({ tabId: lock.requestedBy, savedThrough });
                else localStorage.removeItem(key);
            }).catch(() => undefined);
        };
        const onHide = () => {
            // A reload may resume the lease of the document that is leaving this tab.
            // Live tab identities stay in memory, so opening a related tab cannot copy one.
            if (readLock(key)?.tabId === tabId) {
                try { sessionStorage.setItem(reloadKey, tabId); } catch { /* The lease can still expire. */ }
            }
            suspended = true;
            release();
        };
        const onShow = () => {
            if (!suspended) return;
            suspended = false;
            acquired = false;
            consumeRetiringTab(reloadKey);
            sync();
        };
        const onStorage = (event: StorageEvent) => { if (event.key === key) sync(); };

        const actions = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(key) : null;
        if (actions) actions.onmessage = async ({ data }: MessageEvent<ListAction>) => {
            if (!data?.requestId || data.recipient !== tabId) return;
            const state = useCanvasStore.getState();
            let through: string | undefined;
            try {
                if (!disposed && !suspended && !transferring && ownsEditor() && data.owner === state.ownerUserId) {
                    if (data.title !== undefined && state.renameProject(projectId, data.title)) return;
                    through = await finishEditing();
                }
            } catch {
                // The list must not fall back to a stale draft when persistence fails.
            } finally {
                if (!disposed) actions.postMessage({ reply: data.requestId, through });
            }
        };
        sync();
        const heartbeat = window.setInterval(() => sync(true), HEARTBEAT_MS);
        window.addEventListener("storage", onStorage);
        window.addEventListener("pagehide", onHide);
        window.addEventListener("pageshow", onShow);
        return () => {
            disposed = true;
            actions?.close();
            window.clearInterval(heartbeat);
            window.removeEventListener("storage", onStorage);
            window.removeEventListener("pagehide", onHide);
            window.removeEventListener("pageshow", onShow);
            release();
        };
    }, [enabled, finishEditing, key, loadDraft, ownsEditor, projectId, tabId]);

    return { status, ownsEditor, takeOver: () => requestTakeover.current() };
}

function consumeRetiringTab(key: string) {
    try {
        const id = sessionStorage.getItem(key);
        sessionStorage.removeItem(key);
        return id || undefined;
    } catch {
        return undefined;
    }
}

function readLock(key: string): LockRecord | null {
    try {
        return JSON.parse(localStorage.getItem(key) || "null") as LockRecord | null;
    } catch {
        return null;
    }
}
