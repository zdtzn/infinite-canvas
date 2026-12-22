// Wake only the pending sleep in the existing worker. A wake never starts
// another worker or replays a submission. Deduplicate focus/online bursts.
const waiting = new Set<() => void>();
let lastWake = -Infinity;

function wake() {
    const now = performance.now();
    if (document.visibilityState === "hidden" || now - lastWake < 1000) return;
    lastWake = now;
    for (const resume of [...waiting]) resume();
}

function listen(enabled: boolean) {
    if (typeof window === "undefined" || typeof document === "undefined" || !window.addEventListener) return;
    const action = enabled ? "addEventListener" : "removeEventListener";
    window[action]("online", wake);
    window[action]("focus", wake);
    window[action]("pageshow", wake);
    document[action]("visibilitychange", wake);
}

export function waitForTaskPoll(ms: number, signal?: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
        const cleanup = () => {
            clearTimeout(timer);
            signal?.removeEventListener("abort", abort);
            waiting.delete(resume);
            if (!waiting.size) listen(false);
        };
        const resume = () => { cleanup(); resolve(); };
        const abort = () => { cleanup(); reject(new DOMException("Aborted", "AbortError")); };
        const timer = typeof window === "undefined" ? setTimeout(resume, ms) : window.setTimeout(resume, ms);
        if (!waiting.size) listen(true);
        waiting.add(resume);
        signal?.addEventListener("abort", abort, { once: true });
        if (signal?.aborted) abort();
    });
}
