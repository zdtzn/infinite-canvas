import { expect, test } from "bun:test";
import { librarySyncState } from "./library-sync-state";

test("an empty queue does not prove the remote library is ready", () => {
    for (const state of ["local", "stale", "error", "loading"] as const) {
        expect(librarySyncState(state, true, 0, 0).label).not.toContain("已同步");
    }
    expect(librarySyncState("local", true, 0, 0).label).toContain("本机");
    expect(librarySyncState("ready", false, 0, 0).label).not.toContain("已同步");
    expect(librarySyncState("ready", true, 1, 1).label).toBe("1 项等待同步，1 项同步失败");
    expect(librarySyncState("ready", true, 0, 0).label).toBe("已同步到云端");
    expect(librarySyncState("error", true, 2, 0).label).toContain("2 项等待同步");
});
