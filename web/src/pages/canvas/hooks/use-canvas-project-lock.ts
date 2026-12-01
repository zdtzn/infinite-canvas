import { useCallback, useEffect, useRef, useState } from "react";

import { randomId } from "@/lib/utils";

const LOCK_TTL_MS = 12_000;
const HEARTBEAT_MS = 4_000;

type LockRecord = { tabId: string; expiresAt: number; requestedBy?: string; savedThrough?: string };
type LockStatus = "loading" | "blocked" | "waiting" | "editing" | "error";

export function useCanvasProjectLock(
    projectId: string,
    enabled: boolean,
    loadDraft: (savedThrough: string | undefined, isCurrent: () => boolean) => Promise<void>,
    finishEditing: () => Promise<string | undefined>,
) {
    const [tabId] = useState(randomId);
    const key = `infinite-canvas:project-lock:${projectId}`;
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

        sync();
        const heartbeat = window.setInterval(() => sync(true), HEARTBEAT_MS);
        window.addEventListener("storage", onStorage);
        window.addEventListener("pagehide", onHide);
        window.addEventListener("pageshow", onShow);
        return () => {
            disposed = true;
            window.clearInterval(heartbeat);
            window.removeEventListener("storage", onStorage);
            window.removeEventListener("pagehide", onHide);
            window.removeEventListener("pageshow", onShow);
            release();
        };
    }, [enabled, finishEditing, key, loadDraft, tabId]);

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
