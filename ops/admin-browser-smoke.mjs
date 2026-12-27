// Run through bun ops/admin-operations-smoke.ts --browser. That script owns the
// disposable account, server and database. Never use an existing browser profile.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const [base, id] = process.argv.slice(2);
assert.match(base || "", /^http:\/\/127\.0\.0\.1:\d+$/);
const sessions = JSON.parse(readFileSync(0, "utf8"));
assert.deepEqual(sessions.map(row => row.width), [1440, 390]);
const cookies = cookie => cookie.split("; ").map((pair) => {
    const split = pair.indexOf("=");
    return { name: pair.slice(0, split), value: pair.slice(split + 1), url: base };
});
const { chromium } = await import(process.env.PROMPT_QA_PLAYWRIGHT ? pathToFileURL(process.env.PROMPT_QA_PLAYWRIGHT).href : "playwright");
// Let the server finish normally, then deliver one response after a user action.
async function holdResponse(page, path) {
    const received = Promise.withResolvers();
    await page.route("**" + path, async route => {
        try {
            received.resolve({ route, response: await route.fetch({ timeout: 8000 }) });
        } catch (error) {
            received.reject(error);
        }
    }, { times: 1 });
    return {
        async ready() {
            let timer;
            try {
                const timeout = new Promise((_, reject) => {
                    timer = setTimeout(() => reject(new Error("No response for " + path)), 8000);
                });
                const { response } = await Promise.race([received.promise, timeout]);
                assert(response.ok(), path);
            } finally {
                clearTimeout(timer);
            }
        },
        async finish() {
            const { route, response } = await received.promise;
            await route.fulfill({ response });
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        },
    };
}

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
    for (const { width, cookie, userId } of sessions) {
        const mobile = width < 600;
        const context = await browser.newContext({ baseURL: base, viewport: { width, height: 860 }, isMobile: mobile, hasTouch: mobile, serviceWorkers: "block" });
        await context.addCookies(cookies(cookie));
        await context.route("**/*", (route) => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
        const page = await context.newPage();
        page.setDefaultTimeout(8000);
        const errors = [];
        let statusReads = 0;
        page.on("request", request => { if (request.url() === base + "/api/auth/status") statusReads++; });
        page.on("pageerror", (error) => errors.push(error.message));
        page.on("response", (response) => { if (response.status() === 429) errors.push("rate limited " + new URL(response.url()).pathname); });
        const api = "/api/admin/cultivation/";
        async function read(path) {
            const response = await context.request.get(api + path);
            assert.equal(response.status(), 200, path);
            return response.json();
        }
        const profile = async () => (await read("users?userId=" + id)).items[0];
        const before = await profile();
        const button = name => page.getByRole("button", { name, exact: typeof name === "string" }).first();
        const user = page.locator(`[data-user-id="${id}"]`);
        const open = () => user.getByRole("button", { name: /灵卷余额/ }).click();
        const dialog = page.getByRole("dialog");
        const attempts = [];
        await page.route("**/api/admin/cultivation/users/*/image-balance", async (route) => {
            const response = await route.fetch();
            if (!response.ok()) console.error("Adjustment rejected", response.status(), (await response.json()).error);
            attempts.push([route.request().postDataJSON().adjustmentId, response.status()]);
            return attempts.length === 1 ? route.abort() : route.fulfill({ response });
        });

        const auth = await holdResponse(page, "/api/auth/status");
        await page.goto("/admin/cultivation");
        await auth.ready();
        assert.equal(await page.locator(".cultivation-admin-page, .app-top-nav, .login-realm-form").count(), 0);
        await auth.finish();
        const avatar = page.locator("[data-user-id]").filter({ hasText: "🌙昵称" }).locator(".cultivation-user-avatar");
        assert.equal(await avatar.textContent(), "🌙");
        assert.equal(statusReads, 1, "preparing the workspace must not repeat the initial login check");
        await page.getByPlaceholder("搜索昵称或 UID").fill(id);
        await page.waitForURL(url => url.searchParams.get("search") === id);
        await open();
        const amount = dialog.getByLabel("增加数量", { exact: true });
        if (mobile) {
            await page.setViewportSize({ width: 320, height: 568 });
            await amount.fill("9007199254700000");
            await button(/确认调整为/).waitFor();
            await dialog.locator("textarea").focus();
            const footer = dialog.locator(".ant-modal-footer");
            assert(await footer.evaluate(el => el.scrollWidth <= el.clientWidth + 1), "entire confirmation amount must fit");
            await dialog.locator(".ant-modal-title").getByText(/UID smok/).waitFor();
            await page.setViewportSize({ width, height: 860 });
        }
        await amount.fill("2.3");
        const warning = dialog.getByText(/请输入有效的非负整数/);
        await warning.waitFor();
        assert(await dialog.locator(".ant-btn-primary").isDisabled());
        await amount.fill("3");
        await warning.waitFor({ state: "hidden" });
        await button(/确认调整为/).click();
        await button(/重试确认/).waitFor().catch(async error => {
            console.error("First reply", attempts.map((a) => a[1]), (await dialog.allInnerTexts()).join(" ").slice(-230));
            throw error;
        });
        await page.reload();
        await open();
        await button(/重试确认/).click();
        await dialog.waitFor({ state: "hidden" }).catch(async error => {
            console.error("Retries", attempts.map((a) => a[1]), await dialog.getByRole("alert").allTextContents());
            throw error;
        });
        assert.equal(attempts.length, 2);
        assert.equal(attempts[0][1], 200);
        assert.deepEqual(attempts[0], attempts[1]);
        assert.equal((await profile()).paidImages, before.paidImages + 3);

        await user.getByRole("button", { name: /的使用记录/ }).click();
        await button("灵卷流水").click();
        await page.locator(".admin-entry-body").first().getByText("+3 灵卷", { exact: true }).waitFor();
        if (mobile) await button("使用概况").click();
        await page.locator(".admin-models button").filter({ hasText: /^Model\s/ }).click();
        const entries = page.locator(".admin-entry-main");
        await entries.first().getByText("Model", { exact: true }).waitFor();
        assert.equal(await entries.count(), 1);
        await page.getByPlaceholder("筛选模型、渠道或任务编号").fill("Mod");
        await entries.nth(1).waitFor();
        assert.equal(await entries.count(), 2);
        await button("返回用户列表").click();
        await user.getByRole("button", { name: /的境界与修为/ }).click();
        const first = (await read("config")).realms[0].stages[0];
        const threshold = async requiredXp => {
            const response = await context.request.patch(api + "stages/" + first.id, {
                headers: { Origin: base }, data: { requiredXp, reason: "并发规则回归" },
            });
            assert.equal(response.status(), 200);
        };
        const xp = page.getByLabel("修为增减", { exact: true });
        await xp.fill("10");
        await threshold(20);
        try {
            const conflict = page.waitForResponse(r => r.url().endsWith("/users/" + id) && r.request().method() === "PATCH");
            await button("保存更改").click();
            assert.equal((await conflict).status(), 409);
            await page.getByRole("alert").filter({ hasText: "与预览不一致" }).waitFor();
            assert.equal((await profile()).currentXp, before.currentXp);
            await button("重新读取").click();
            await button("放弃更改").click();
            await page.getByText(/距离下一阶段还需 5。/).waitFor();
        } finally {
            await threshold(first.requiredXp);
        }
        const oldProfile = await holdResponse(page, "/api/cultivation/me");
        await page.goto("/admin/cultivation?tab=imperial");
        await oldProfile.ready();
        const mode = page.getByRole("switch", { name: "帝临模式" });
        const welcome = page.getByRole("switch", { name: "入场礼遇" });
        await mode.waitFor();
        assert(await mode.isChecked() && await welcome.isChecked());
        assert(await page.getByRole("radio", { name: "盛典" }).isChecked());
        await page.getByRole("radio", { name: "静默" }).check();
        assert(await welcome.isDisabled());
        await mode.click();
        assert(await page.getByRole("radio", { name: "日常" }).isDisabled());
        assert(await button("保存更改").isDisabled());
        assert.equal((await read("config")).imperial.enabled, true, "the preview is a draft");
        const save = async (reason) => {
            await page.getByLabel("修改原因").fill(reason);
            const saved = page.waitForResponse(r => r.url().endsWith("/imperial") && r.request().method() === "PUT");
            await button("保存更改").click();
            assert.equal((await saved).status(), 200);
            await page.getByText("尚未修改").waitFor();
        };
        await save("暂停专属动效");
        await oldProfile.finish();
        await button(/查看斗帝身份/).click();
        const card = page.getByRole("region", { name: "斗帝身份" });
        await card.locator('.imperial-emblem[data-effects="silent"]').waitFor();
        await page.keyboard.press("Escape");
        await card.waitFor({ state: "detached" });
        await page.goto("/");
        await page.locator(".home-hero-stage .shj-hero").waitFor();
        await button(/查看斗帝身份/).click();
        await card.waitFor();
        assert.equal(await card.getByRole("switch").count(), 0);
        assert.equal(await card.locator(".imperial-emblem").getAttribute("data-effects"), "silent");
        await page.keyboard.press("Escape");
        await card.waitFor({ state: "detached" });
        await page.goto("/admin/cultivation?tab=imperial");
        await button("恢复默认").click();
        assert.equal((await read("config")).imperial.enabled, false);
        await save("恢复全站默认");
        await page.addInitScript((operator) => {
            localStorage.setItem("infinite-canvas:imperial:mode:" + operator, "false");
            localStorage.setItem("infinite-canvas:imperial:intensity:" + operator, "silent");
        }, userId);
        let coverRequests = 0;
        await page.route("**/api/prompt-index/covers?*", route => {
            coverRequests++;
            const ids = new URL(route.request().url()).searchParams.getAll("sourceId");
            const items = Array.from({ length: 51 }, (_, i) => ({
                sourceId: ids[0], id: "cover" + i, title: "山水" + i, coverUrl: "/logo.svg?cover=" + i,
            }));
            return route.fulfill({ json: { items, enabledSourceIds: ids, indexedSourceIds: ids } });
        });
        await page.goto("/");
        await page.locator(".home-hero-stage .imperial-realm").waitFor();
        const checkLayout = () => page.evaluate(() => {
            const actions = document.querySelector(".home-creation-actions").getBoundingClientRect();
            const rail = document.querySelector(".home-studio").getBoundingClientRect();
            const gallery = document.querySelector(".home-showcase").getBoundingClientRect();
            const main = document.querySelector(".home-page");
            return actions.bottom < rail.top && rail.bottom < gallery.top && main.scrollWidth <= main.clientWidth;
        });
        assert(await checkLayout());
        await button(/查看斗帝身份/).click();
        await card.waitFor();
        const bounds = await card.boundingBox();
        assert(bounds.x >= 8 && bounds.x + bounds.width <= width - 8 && bounds.y + bounds.height < 860);
        assert.equal(await card.locator(".imperial-emblem").getAttribute("data-effects"), "full");
        await button("收起斗帝身份").click();
        await card.waitFor({ state: "detached" });
        assert.equal(coverRequests, 0, "no covers before the gallery enters the viewport");
        await page.locator(".home-page").evaluate(el => { el.scrollTop = el.scrollHeight; });
        await button("暂停精选画卷").click();
        await button("播放精选画卷").waitFor();
        await page.waitForFunction(() => [...document.querySelectorAll(".drift-wall__tile")].every(el => el.querySelector("img")));
        const points = await page.locator(".drift-wall").evaluate(wall => {
            const area = wall.getBoundingClientRect();
            return [...wall.querySelectorAll(".drift-wall__tile")].flatMap(tile => {
                const { x, y, width, height } = tile.getBoundingClientRect();
                const cx = Math.round(x + width / 2), cy = Math.round(y + height / 2);
                if (cx < area.left + 8 || cx > area.right - 8 || cy < area.top + 40 || cy > area.bottom - 40) return [];
                const hit = document.elementFromPoint(cx, cy)?.closest(".drift-wall__tile");
                return [{ cx, cy, correct: hit === tile, alt: tile.querySelector("img").alt }];
            });
        });
        assert(points.length && points.every(p => p.correct), "the 3D tracks must not intercept clicks on their tiles");
        const scrollTop = () => page.locator(".home-page").evaluate(el => el.scrollTop);
        const beforePreview = await scrollTop();
        const { cx, cy, alt } = points[0];
        if (mobile) await page.touchscreen.tap(cx, cy);
        else await page.mouse.click(cx, cy);
        const image = page.locator("img.ant-image-preview-img").first();
        await image.waitFor();
        assert.equal(await image.getAttribute("alt"), alt);
        await page.keyboard.press("Escape");
        await image.waitFor({ state: "hidden" });
        assert.equal(await scrollTop(), beforePreview);
        await page.getByRole("link", { name: "查看功法楼" }).focus();
        await page.keyboard.press("Tab");
        await page.locator(".drift-wall--keyboard").waitFor();
        assert(await page.evaluate(() => {
            const tile = document.activeElement;
            const rect = tile.getBoundingClientRect();
            return tile.classList.contains("drift-wall__tile")
                && document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)?.closest(".drift-wall__tile") === tile;
        }), "keyboard focus must be on a visible tile");
        await page.keyboard.press("Shift+Tab");
        await page.locator(".drift-wall--keyboard").waitFor({ state: "detached" });
        await button("播放精选画卷").click();
        await page.locator(".home-page").evaluate(el => { el.scrollTop = 0; });
        if (mobile) {
            await page.setViewportSize({ width: 844, height: 390 });
            assert(await checkLayout());
        }
        console.log(`PASS: ${width}px imperial policy, defaults, legacy preferences, nameplate, homepage spacing and gallery preview`);
        // Hold a real successful response past logout. The next login form must
        // survive the previous account's upload without a session restart.
        await page.locator(".home-studio-profile").click();
        const upload = await holdResponse(page, "/api/profile/avatar");
        await page.locator('input[type="file"][accept*="image/png"]').first().setInputFiles({
            name: "avatar.png", mimeType: "image/png",
            buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aDk0AAAAASUVORK5CYII=", "base64"),
        });
        await upload.ready();
        // On mobile simulate another tab having switched the shared login.
        const other = sessions.find(row => row.width !== width);
        if (mobile) await context.addCookies(cookies(other.cookie));
        await button("打开账户菜单").click();
        await page.getByText("退出登录", { exact: true }).click();
        const username = page.locator("input[autocomplete=username]");
        await username.fill("下一位用户");
        const status = await (await context.request.get("/api/auth/status")).json();
        assert.equal(status.user?.userId, mobile ? other.userId : undefined);
        await upload.finish();
        assert.equal(await username.inputValue(), "下一位用户");
        console.log(`PASS: ${width}px delayed avatar upload does not restore a signed-out user`);
        assert.deepEqual(errors, []);
        await context.close();
        console.log(`PASS: ${width}px real browser, durable balance replay, exact model, usage and rule-change rollback`);
    }
} finally {
    await browser.close();
}
