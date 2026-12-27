import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve, sep } from "node:path";
import { openAppDatabase } from "../server/db/database";
import { hashAccessCode } from "../server/lib/auth";

// Real HTTP against a fresh fixture database; no model channels, mail or external requests.
// Add --browser after building web to exercise the live admin UI in isolated Chrome.
const withBrowser = process.argv.includes("--browser");
const fixturePrefix = "canvas-admin-operations-smoke-";
const dataDir = mkdtempSync(join(tmpdir(), fixturePrefix));
const db = openAppDatabase({ dataDir });
let child: ReturnType<typeof Bun.spawn> | undefined;
try {
    const state = db.loadState();
    const password = "SmokeAdminPassword8391!";
    const loginHash = await hashAccessCode(password);
    state.auth.accessCodeHash = await hashAccessCode("SmokeAccess8391!");
    state.auth.adminUserId = "admin";
    const memberId = "smoke-member-uid";
    const otherId = "smoke-other-uid";
    const literalId = "uid_%\\literal";
    for (const [userId, displayName, createdAt] of [["admin", "Smoke-Admin", 1], [memberId, "Smoke-Member", 2], [otherId, "Smoke-Other", 3], [literalId, "🌙昵称_%\\匹配", 4]] as const)
        state.users[userId] = { userId, displayName, createdAt, admin: userId === "admin", loginHash, sessionVersion: 1 };
    // Each viewport signs in as its own operator. Keep the normal per-account
    // limits enabled even when both browser journeys run in the same minute.
    const operators = [1440, 390].map(width => ({ width, userId: "operator-" + width, displayName: "掌教" + width }));
    if (withBrowser) for (const { userId, displayName } of operators)
        state.users[userId] = { userId, displayName, createdAt: 5, admin: true, loginHash, sessionVersion: 1 };
    db.saveState(state);
    db.saveSetting("app.prompt-sources", []);
    const webRoot = withBrowser ? resolve(import.meta.dir, "../web/dist") : join(dataDir, "web");
    if (withBrowser) assert(await Bun.file(join(webRoot, "index.html")).exists(), "Build web before using --browser");
    const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
    const port = probe.port;
    probe.stop(true);
    const base = `http://127.0.0.1:${port}`;
    child = Bun.spawn([process.execPath, "run", resolve(import.meta.dir, "../server/index.ts")], {
        env: {
            ...process.env, PORT: String(port), DATA_DIR: dataDir, WEB_ROOT: webRoot, PUBLIC_BASE_URL: base,
            ALLOW_NEW_USERS: "0", FORCE_SECURE_COOKIES: "0", TRUST_PROXY: "0", BACKUP_ENABLED: "0", ASSET_GC_ENABLED: "0",
            SMTP_HOST: "", SMTP_USER: "", SMTP_PASSWORD: "", SMTP_FROM: "", APP_ENCRYPTION_KEY: "", APP_ENCRYPTION_KEY_PREVIOUS: "",
        },
        stdout: "ignore", stderr: "ignore",
    });
    const request = (method: string, path: string, body?: unknown, cookie = "", origin = base) => fetch(base + path, {
        method, headers: { "Content-Type": "application/json", Origin: origin, Cookie: cookie },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(5_000),
    });
    const get = (path: string, cookie = "") => request("GET", path, undefined, cookie);
    const put = (path: string, body: unknown, cookie = "", origin = base) => request("PUT", path, body, cookie, origin);
    const read = async (response: Response, status = 200) => {
        const text = await response.text();
        assert.equal(response.status, status, text);
        return text ? JSON.parse(text) : undefined;
    };
    let ready = false;
    const deadline = Date.now() + 8_000;
    while (Date.now() < deadline) {
        try { if ((await get("/health")).ok) { ready = true; break; } } catch {}
        if (child.exitCode !== null) break;
        await Bun.sleep(100);
    }
    assert(ready, "isolated fixture HTTP server must start");
    const login = async (displayName: string) => {
        const response = await request("POST", "/api/auth/login", { displayName, personalCode: password });
        await read(response);
        return response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
    };
    const adminCookie = await login("Smoke-Admin");
    const memberCookie = await login("Smoke-Member");
    const logout = (cookie: string, owner: string) => fetch(base + "/api/auth/logout", {
        method: "POST", headers: { Cookie: cookie, Origin: base, "X-Expected-User-Id": owner },
    });
    // An older tab still shows the administrator, but a different account now owns the browser cookies.
    const stale = await logout(memberCookie, "admin");
    assert.equal(stale.headers.has("set-cookie"), false, "a stale tab must not expire another account's cookies");
    await read(stale, 409);
    for (const cookie of [memberCookie, ""]) {
        const current = await logout(cookie, memberId);
        assert.equal(current.headers.getSetCookie().length, 2);
        await read(current);
    }
    console.log("PASS: logout respects the current browser account and still clears expired sessions");
    await login("Smoke-Member");
    await read(await request("POST", "/api/auth/login", { displayName: "Smoke-Other", personalCode: "WrongPassword8391!" }), 401);
    const balancePath = (userId: string) => `/api/admin/cultivation/users/${encodeURIComponent(userId)}/image-balance`;
    const path = balancePath(memberId);
    const valid = { imageBalance: 12, expectedImageBalance: 0, adjustmentId: randomUUID(), reason: "HTTP首次数" };
    await read(await put(path, valid), 401);
    await read(await put(path, valid, memberCookie), 403);
    await read(await put(path, valid, adminCookie, "https://untrusted.example"), 403);
    const invalid = [
        null, [], {}, { ...valid, imageBalance: "12" }, { ...valid, imageBalance: 1.5 }, { ...valid, imageBalance: -1 },
        { ...valid, imageBalance: Number.MAX_SAFE_INTEGER + 1 }, { ...valid, expectedImageBalance: "0" },
        { ...valid, expectedImageBalance: -1 }, { ...valid, expectedImageBalance: 0.5 }, { ...valid, expectedImageBalance: Number.MAX_SAFE_INTEGER + 1 },
        { ...valid, expectedImageBalance: undefined }, { ...valid, adjustmentId: "invalid" }, { ...valid, reason: null },
        { ...valid, reason: "x".repeat(301) }, { ...valid, xpDelta: 20 }, { ...valid, stageId: "realm-dou-emperor" },
    ];
    for (const input of invalid) await read(await put(path, input, adminCookie), 400);
    assert.equal((db.raw!.query("SELECT COUNT(*) AS count FROM wallet_ledger").get() as { count: number }).count, 0);
    assert.equal((db.raw!.query("SELECT COUNT(*) AS count FROM admin_audit_logs").get() as { count: number }).count, 0);
    console.log("PASS: real HTTP authentication, administrator authorization, CSRF and strict adjustment validation");

    const first = await put(path, valid, adminCookie);
    assert.equal(first.headers.get("Cache-Control"), "no-store");
    assert.equal((await read(first)).profile.paidImages, 12);
    assert.equal((await read(await put(path, { imageBalance: 4, expectedImageBalance: 12, adjustmentId: randomUUID() }, adminCookie))).profile.paidImages, 4);
    assert.equal((await read(await put(path, valid, adminCookie))).profile.paidImages, 4, "replay must not undo a later adjustment");
    assert.equal((db.raw!.query("SELECT COUNT(*) AS count FROM wallet_ledger WHERE source_id = ?").get(valid.adjustmentId) as { count: number }).count, 1);
    assert.equal((db.raw!.query("SELECT COUNT(*) AS count FROM admin_audit_logs WHERE action = 'cultivation.user.image_balance' AND reason = ?").get(valid.reason) as { count: number }).count, 1);
    assert.equal((await read(await put(path, { imageBalance: 0, expectedImageBalance: 4, adjustmentId: randomUUID() }, adminCookie))).profile.paidImages, 0);
    const wallet = await read(await get("/api/wallet", memberCookie));
    assert.equal(wallet.balance, 0);
    assert.deepEqual(wallet.items.map((item: { delta: number }) => item.delta), [-4, -8, 12]);
    const noOp = { imageBalance: 0, expectedImageBalance: 0, adjustmentId: randomUUID() };
    await read(await put(path, noOp, adminCookie));
    await read(await put(path, { imageBalance: 7, expectedImageBalance: 0, adjustmentId: randomUUID() }, adminCookie));
    assert.equal((await read(await put(path, noOp, adminCookie))).profile.paidImages, 7, "no-op replay must preserve later credits");
    await read(await put(path, { imageBalance: 20, expectedImageBalance: 0, adjustmentId: randomUUID() }, adminCookie), 409);
    await read(await put(balancePath(otherId), valid, adminCookie), 409);
    const simultaneous = await Promise.all([8, 9].map((imageBalance) => put(path, { imageBalance, expectedImageBalance: 7, adjustmentId: randomUUID() }, adminCookie)));
    assert.deepEqual(simultaneous.map((response) => response.status).sort(), [200, 409], "only one concurrent CAS may apply");
    for (const response of simultaneous) await response.text();
    await read(await put(balancePath(otherId), { imageBalance: 2, expectedImageBalance: 0, adjustmentId: randomUUID() }, adminCookie));
    assert.equal((db.raw!.query("SELECT COUNT(*) AS count FROM wallet_ledger").get() as { count: number }).count, 7);
    console.log("PASS: absolute increase/decrease/zero, durable replay and no-op safety, ledger/audit once, cross-user key isolation and concurrent/stale CAS");

    const users = (search: string, page = 1, pageSize = 20) => get(`/api/admin/cultivation/users?search=${encodeURIComponent(search)}&page=${page}&pageSize=${pageSize}`, adminCookie);
    for (const search of ["%", "_", "\\", "昵称", "uid_%\\"])
        assert.deepEqual((await read(await users(search))).items.map((user: { userId: string }) => user.userId), [literalId]);
    assert.deepEqual((await read(await users("smoke-member"))).items.map((user: { userId: string }) => user.userId), [memberId]);
    assert.deepEqual((await read(await users("Member"))).items.map((user: { userId: string }) => user.userId), [memberId]);
    const userPage = await read(await users("Smoke", 2, 2));
    assert.equal(userPage.total, 3);
    assert.equal(userPage.items.length, 1);
    const logs = (kind: string, userId = "", page = 1, pageSize = 20) => get(`/api/admin/cultivation/${kind}?userId=${encodeURIComponent(userId)}&page=${page}&pageSize=${pageSize}`, adminCookie);
    const auditPage = await read(await logs("audit-logs", memberId, 1, 2));
    assert.equal(auditPage.total, 6);
    assert.equal(auditPage.items.length, 2);
    assert(auditPage.items.every((row: { target_user_id: string }) => row.target_user_id === memberId));
    assert.equal((await read(await logs("audit-logs", memberId, 4, 2))).items.length, 0);
    assert.equal((await read(await logs("audit-logs", otherId))).total, 1);
    assert.equal((await read(await logs("audit-logs", "admin"))).total, 0, "audit user filter means target, not operator");
    assert.equal((await read(await logs("audit-logs"))).total, 7);
    const loginPage = await read(await logs("login-logs", memberId, 2, 1));
    assert.equal(loginPage.total, 2);
    assert.equal(loginPage.items.length, 1);
    assert.equal(loginPage.items[0].user_id, memberId);
    assert(!("ip_hash" in loginPage.items[0]), "only the masked IP should reach the browser");
    assert.equal((await read(await logs("login-logs", "admin"))).total, 1);
    assert.equal((await read(await logs("login-logs", otherId))).total, 1);
    assert.equal((await read(await logs("login-logs"))).total, 4);
    console.log("PASS: literal nickname/UID search, user pagination and target-user audit/login filters with correct response totals");

    const prefix = "/api/admin/cultivation/";
    for (const endpoint of ["users", "usage", "wallet", "ledger", "audit-logs", "login-logs", "breakthroughs"]) {
        await read(await get(prefix + endpoint), 401);
        await read(await get(prefix + endpoint, memberCookie), 403);
        const result = await get(prefix + endpoint, adminCookie);
        await read(result);
        assert.match(result.headers.get("Cache-Control") || "", /no-store/);
    }
    const walletPage = await read(await get(prefix + `wallet?userId=${memberId}&days=7&result=admin_grant&pageSize=3`, adminCookie));
    assert.equal(walletPage.total, 6);
    assert.equal(walletPage.items.length, 3);
    assert(walletPage.items.every((row: { user_id: string; kind: string }) => row.user_id === memberId && row.kind === "admin_grant"));
    assert.equal((await read(await get(prefix + `wallet?userId=${memberId}&result=refund`, adminCookie))).total, 0);
    const user = (await read(await get(prefix + "users?userId=" + memberId, adminCookie))).items[0];
    const filtered = await read(await get(prefix + `users?userId=${memberId}&realmId=${user.realmId}&status=NORMAL`, adminCookie));
    assert.deepEqual(filtered.items.map((row: { userId: string }) => row.userId), [memberId]);
    assert.equal((await read(await get(prefix + `users?userId=${memberId}&status=DISABLED`, adminCookie))).total, 0);
    const change = { xpDelta: 15, expected: { stageId: user.stageId, currentXp: user.currentXp }, reason: "奖励修为" };
    const edit = () => request("PATCH", prefix + "users/" + memberId, change, adminCookie);
    const updated = (await read(await edit())).profile;
    assert.equal(updated.currentXp, user.currentXp + 15);
    assert.equal(updated.paidImages, user.paidImages);
    await read(await edit(), 409);
    const rewards = await read(await logs("ledger", memberId));
    assert.equal(rewards.total, 1);
    assert.equal(rewards.items[0].amount, 15);
    assert(!("metadata_json" in rewards.items[0]), "raw ledger metadata is not needed for a user statement");
    console.log("PASS: private operator records, scoped wallet pages, exact account filters and stale XP rejection");

    const imperial = prefix + "imperial";
    const original = { enabled: true, welcome: true, intensity: "full" };
    const daily = { enabled: true, welcome: false, intensity: "daily" };
    const update = { expected: original, settings: daily, reason: "演示日常动效" };
    assert.deepEqual((await read(await get(prefix + "config", adminCookie))).imperial, original);
    await read(await put(imperial, update), 401);
    await read(await put(imperial, update, memberCookie), 403);
    await read(await put(imperial, update, adminCookie, "https://untrusted.example"), 403);
    await read(await put(imperial, { ...update, expected: {} }, adminCookie), 400);
    assert.deepEqual((await read(await put(imperial, update, adminCookie))).imperial, daily);
    await read(await put(imperial, update, adminCookie), 409);
    assert.deepEqual((await read(await get(prefix + "config", adminCookie))).imperial, daily);
    assert.equal((await read(await get("/api/cultivation/me", memberCookie))).profile.imperial, undefined);
    assert.deepEqual((await read(await get("/api/auth/status", adminCookie))).user.imperial, daily);
    assert.deepEqual((await read(await get("/api/cultivation/me", adminCookie))).profile.imperial, daily);
    const log = (await read(await logs("audit-logs"))).items.find((row: any) => row.action === "cultivation.imperial.update");
    assert.equal(log.changes, "入场礼遇 开启 → 关闭\n动效强度 盛典 → 日常");
    assert.deepEqual((await read(await put(imperial, { ...update, expected: daily, settings: original }, adminCookie))).imperial, original);
    console.log("PASS: imperial defaults, admin-only writes, origin check, stale guard, audit and reset");

    // Reading multiple record pages must not spend the write allowance. Count
    // both against the original total ceiling in the same one-minute window.
    const reader = await login("Smoke-Other");
    const browse = () => get("/api/announcements", reader);
    const markRead = () => request("POST", "/api/announcements/read-all", {}, reader);
    for (let i = 0; i < 100; i++) await read(await browse());
    for (let i = 0; i < 90; i++) await read(await markRead());
    await read(await markRead(), 429);
    for (let i = 0; i < 49; i++) await read(await browse());
    await read(await browse(), 429);
    console.log("PASS: reads do not block writes early, 90 writes and 240 total requests remain enforced");

    if (withBrowser) {
        const insert = db.raw!.query(`INSERT INTO generation_usage(job_id, user_id, usage_date, model, channel_id, requested_count,
            success_count, status, created_at, free_count) VALUES (?, ?, '2026-01-01', ?, 'fixture', ?, ?, 'settled', ?, ?)`);
        for (const [model, count] of [["Model", 2], ["Model-Pro", 1]] as const)
            insert.run(randomUUID(), memberId, model, count, count, Date.now(), count);
        const sessions = await Promise.all(operators.map(async ({ width, userId, displayName }) => ({ width, userId, cookie: await login(displayName) })));
        const run = Bun.spawn([process.env.PROMPT_QA_NODE || "node", resolve(import.meta.dir, "admin-browser-smoke.mjs"), base, memberId], {
            stdin: new Blob([JSON.stringify(sessions)]), stdout: "inherit", stderr: "inherit",
        });
        assert.equal(await run.exited, 0, "admin browser regression failed");
    }
} finally {
    if (child) { child.kill(); await child.exited; }
    db.close();
    const target = resolve(dataDir);
    assert(target.startsWith(resolve(tmpdir()) + sep) && basename(target).startsWith(fixturePrefix), "cleanup must remain inside the generated temporary fixture directory");
    try { rmSync(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); }
    catch (error) {
        if (!["EBUSY", "EPERM"].includes((error as NodeJS.ErrnoException).code || "")) throw error;
        console.warn("Temporary smoke fixtures remain locked by Windows; retained in the system temp directory.");
    }
}
