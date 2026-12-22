import { expect, test } from "bun:test";
import { waitForTaskPoll } from "./task-poll";

test("one visible wake resumes sleeping tasks once, suppresses duplicate events and cleans up on abort", async () => {
    const saved = ["window", "document"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
    const win = Object.assign(new EventTarget(), { setTimeout });
    const doc = Object.assign(new EventTarget(), { visibilityState: "hidden" });
    const cancel = new AbortController();
    const resumed: number[] = [];
    try {
        Object.defineProperty(globalThis, "window", { configurable: true, value: win });
        Object.defineProperty(globalThis, "document", { configurable: true, value: doc });
        const timers = [1, 2].map(id => waitForTaskPoll(5000, cancel.signal).then(() => resumed.push(id)));
        win.dispatchEvent(new Event("focus"));
        await Promise.resolve();
        expect(resumed).toEqual([]);
        doc.visibilityState = "visible";
        doc.dispatchEvent(new Event("visibilitychange"));
        await Promise.all(timers);
        const next = waitForTaskPoll(5000, cancel.signal);
        win.dispatchEvent(new Event("pageshow"));
        win.dispatchEvent(new Event("online"));
        cancel.abort();
        await expect(next).rejects.toMatchObject({ name: "AbortError" });
        await expect(waitForTaskPoll(5000, cancel.signal)).rejects.toMatchObject({ name: "AbortError" });
        expect(resumed).toEqual([1, 2]);
    } finally {
        cancel.abort();
        for (const [key, descriptor] of saved) {
            if (descriptor) Object.defineProperty(globalThis, key, descriptor);
            else Reflect.deleteProperty(globalThis, key);
        }
    }
});
