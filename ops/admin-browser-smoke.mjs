// Run through bun ops/admin-operations-smoke.ts --browser. That script owns the
// disposable account, server and database. Never use an existing browser profile.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const [base, id] = process.argv.slice(2);
assert.match(base || "", /^http:\/\/127\.0\.0\.1:\d+$/);
const cookies = readFileSync(0, "utf8").split("; ").map((pair) => {
    const split = pair.indexOf("=");
    return { name: pair.slice(0, split), value: pair.slice(split + 1), url: base };
});
const { chromium } = await import(process.env.PROMPT_QA_PLAYWRIGHT ? pathToFileURL(process.env.PROMPT_QA_PLAYWRIGHT).href : "playwright");
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
    for (const width of [1440, 390]) {
        const mobile = width < 600;
        const context = await browser.newContext({ baseURL: base, viewport: { width, height: 860 }, isMobile: mobile, hasTouch: mobile, serviceWorkers: "block" });
        await context.addCookies(cookies);
        await context.route("**/*", (route) => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
        const page = await context.newPage();
        page.setDefaultTimeout(8000);
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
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

        await page.goto("/admin/cultivation");
        const avatar = page.locator("[data-user-id]").filter({ hasText: "🌙昵称" }).locator(".cultivation-user-avatar");
        assert.equal(await avatar.textContent(), "🌙");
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
        assert.deepEqual(errors, []);
        await context.close();
        console.log(`PASS: ${width}px real browser, durable balance replay, exact model, usage and rule-change rollback`);
    }
} finally {
    await browser.close();
}
