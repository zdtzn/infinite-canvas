import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Use an isolated store and run the actual Bun static server across two pointer swaps.
test("health follows the selected website independently of the server build", async () => {
    const root = mkdtempSync(join(tmpdir(), "canvas-web-health-"));
    const old = "a".repeat(40);
    const next = "b".repeat(40);
    const select = (id: string, content?: string) => {
        const site = join(root, "pair-test", id, "site");
        mkdirSync(site, { recursive: true });
        if (content) writeFileSync(join(site, "index.html"), content);
        symlinkSync("pair-test/" + id, join(root, "next"), "dir");
        renameSync(join(root, "next"), join(root, "current"));
    };
    select(old, "old website");
    const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
    const base = "http://127.0.0.1:" + probe.port;
    const port = probe.port;
    probe.stop(true);
    const server = Bun.spawn([process.execPath, "run", join(import.meta.dir, "../server/index.ts")], {
        env: {
            PORT: String(port), DATA_DIR: join(root, "data"), WEB_RELEASE_ROOT: root, APP_COMMIT: old,
            BACKUP_ENABLED: "0", ASSET_GC_ENABLED: "0", PUBLIC_BASE_URL: base,
        },
        stdout: "ignore", stderr: "ignore",
    });
    try {
        const health = () => fetch(base + "/health", { signal: AbortSignal.timeout(1500) });
        for (let i = 0; i < 70 && server.exitCode === null; i++) {
            if (await health().catch(() => null)) break;
            await Bun.sleep(80);
        }
        expect(await (await health()).json()).toMatchObject({ status: "ok", commit: old, frontendCommit: old });
        select(next, "new website");
        expect(await (await health()).json()).toMatchObject({ status: "ok", commit: old, frontendCommit: next });
        expect(await (await fetch(base + "/cultivation")).text()).toBe("new website");
        select(old);
        expect(await (await fetch(base + "/")).text()).toBe("old website");
        select("c".repeat(40));
        expect((await health()).status).toBe(503);
    } finally {
        server.kill();
        await server.exited;
        rmSync(root, { recursive: true, force: true });
    }
}, 12000);
