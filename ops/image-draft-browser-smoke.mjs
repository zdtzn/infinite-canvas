// Run after building web with Node and Playwright. PROMPT_QA_PLAYWRIGHT may point to an external Playwright installation.
// A fresh profile and a fully intercepted origin exercise the built editor without credentials or a live server.
import assert from "node:assert/strict";
import { access } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../web/dist/", import.meta.url));
await access(resolve(root, "index.html"));
const { chromium } = await import(process.env.PROMPT_QA_PLAYWRIGHT ? pathToFileURL(process.env.PROMPT_QA_PLAYWRIGHT).href : "playwright");
const browser = await chromium.launch({ channel: "chrome", headless: true });
const origin = "http://127.0.0.1:39334";
try {
    for (const [width, locks] of [[1440, true], [390, true], [390, false]]) {
        const mobile = width < 600;
        const context = await browser.newContext({ viewport: { width, height: 880 }, isMobile: mobile, hasTouch: mobile, serviceWorkers: "block" });
        if (!locks) await context.addInitScript(() => Object.defineProperty(navigator, "locks", { value: undefined }));
        const submissions = [];
        await context.route("**/*", async route => {
            const request = route.request();
            const url = new URL(request.url());
            if (request.method() !== "GET") submissions.push(url.pathname);
            if (url.origin !== origin || request.method() !== "GET" || url.pathname.startsWith("/api/")) return route.abort();
            if (url.pathname === "/config.js") return route.fulfill({
                contentType: "application/javascript", body: "window.__RUNTIME_CONFIG__ = { PUBLIC_MODE: false }",
            });
            const asset = resolve(root, url.pathname === "/image" ? "index.html" : decodeURIComponent(url.pathname.slice(1)));
            if (!asset.startsWith(resolve(root) + sep)) return route.abort();
            return route.fulfill({ path: asset }).catch(() => route.abort());
        });
        const page = await context.newPage();
        page.setDefaultTimeout(7500);
        const field = page.locator("textarea:visible").first();
        // The textarea is visible but inert while IndexedDB opens. An early fill can send no input event.
        const ready = page.getByRole("status").filter({ hasText: /已恢复本机草稿|草稿保存在本机|草稿已存本机/ }).first();
        const restored = async text => {
            await page.reload();
            await ready.waitFor();
            assert.equal(await field.inputValue(), text);
            assert.equal(await page.evaluate(() => Object.keys(sessionStorage).some(key => key.startsWith("image-reload:"))), false);
        };
        await page.goto(origin + "/image");
        await ready.waitFor();
        await field.fill("初稿");
        assert.equal(await field.inputValue(), "初稿");
        await page.getByText("草稿已存本机", { exact: true }).waitFor();
        await field.fill("最后一次改动");
        await restored("最后一次改动");
        const keys = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ".repeat(3);
        await field.press("End");
        await field.pressSequentially(keys);
        await restored("最后一次改动" + keys);
        // Reloading one tab must not create a new "other tab" draft every time.
        const drafts = await page.evaluate(() => new Promise((accept, reject) => {
            const open = indexedDB.open("infinite-canvas");
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
                const keys = open.result.transaction("image_recipes").objectStore("image_recipes").getAllKeys();
                keys.onsuccess = () => accept(keys.result.filter(key => key.startsWith("draft:")));
                keys.onerror = () => reject(keys.error);
                open.result.close();
            };
        }));
        assert.equal(drafts.length, 1, "reloading the current tab created extra drafts");
        // Another tab changes the next default. This draft must keep its own count through a reload.
        const count = page.locator("input[type=number]:visible").last();
        assert.equal(await count.inputValue(), "1");
        const other = await context.newPage();
        other.setDefaultTimeout(7500);
        await other.goto(origin + "/image");
        await other.getByText("已恢复本机草稿", { exact: true }).waitFor();
        // An unedited copy must not start following the first tab after a refresh.
        await field.fill("这份已另起新稿");
        await page.getByText("草稿已存本机", { exact: true }).waitFor();
        await other.reload();
        await other.getByText("已恢复本机草稿", { exact: true }).waitFor();
        assert.equal(await other.locator("textarea:visible").first().inputValue(), "最后一次改动" + keys);
        // The draft shelf must not delete a live tab's only durable copy.
        await other.getByRole("button", { name: "参考组合" }).click();
        const originalRow = other.locator(".ant-modal").getByText("这份已另起新稿", { exact: true });
        await originalRow.locator("xpath=../..").getByRole("button", { name: /删\s*除/ }).click();
        await other.locator(".ant-popconfirm:visible").getByRole("button", { name: /删\s*除/ }).click();
        await other.getByText(/另一标签页正在使用这份草稿/).waitFor();
        await other.locator(".ant-modal:visible .ant-modal-close").click();
        await originalRow.waitFor({ state: "hidden" });
        await other.getByRole("button", { name: "4 张", exact: true }).click();
        await other.getByText("草稿已存本机", { exact: true }).waitFor();
        assert.equal(await other.locator("input[type=number]:visible").last().inputValue(), "4");
        await other.close();
        await restored("这份已另起新稿");
        assert.equal(await count.inputValue(), "1");
        await field.fill("");
        await restored("");
        assert.equal(await count.inputValue(), "4");
        assert.deepEqual(submissions.filter(path => path.startsWith("/api/jobs")), []);
        await context.close();
        console.log(`PASS: ${width}px (locks: ${locks}) reload, copy isolation, active draft deletion guard, rapid typing and clearing`);
    }
} finally {
    await browser.close();
}
