// After "bun run build" in web, run with Node and Playwright (or set PROMPT_QA_PLAYWRIGHT).
// No credentials, real clipboard, network calls or persistent browser profile are needed.
import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../web/dist/", import.meta.url));
await access(resolve(root, "index.html"));
const { chromium } = await import(process.env.PROMPT_QA_PLAYWRIGHT ? pathToFileURL(process.env.PROMPT_QA_PLAYWRIGHT).href : "playwright");
const browser = await chromium.launch({ channel: "chrome", headless: true });
const origin = "http://127.0.0.1:39337";

async function run(width, height, theme) {
    const mobile = width < 1024;
    const context = await browser.newContext({
        viewport: { width, height }, isMobile: mobile, hasTouch: mobile, colorScheme: theme, reducedMotion: width === 1440 || width === 390 ? "reduce" : "no-preference", serviceWorkers: "block", locale: "zh-CN",
    });
    await context.addInitScript((theme) => {
        localStorage.setItem("infinite-canvas:theme_store", JSON.stringify({ state: { theme, canvasBackdropEnabled: false }, version: 2 }));
        let text = "";
        Object.defineProperty(navigator, "clipboard", { value: { writeText: async (s) => { text = s; }, readText: async () => text } });
    }, theme);
    // Include the fallback used by browsers without an OffscreenCanvas.
    if (width === 360) await context.addInitScript(() => Object.defineProperty(window, "OffscreenCanvas", { value: undefined }));
    const errors = [];
    await context.route("**/*", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (request.method() !== "GET") errors.push(request.method() + " " + url.pathname);
        if (url.origin !== origin || request.method() !== "GET" || url.pathname.startsWith("/api/")) return route.abort();
        if (url.pathname === "/config.js") return route.fulfill({ contentType: "application/javascript", body: "window.__RUNTIME_CONFIG__={PUBLIC_MODE:false}" });
        if (url.pathname.startsWith("/prompt-proxy/")) return route.fulfill({ json: [] });
        const file = resolve(root, url.pathname === "/color-alchemy" || url.pathname === "/canvas" || url.pathname.startsWith("/canvas/") ? "index.html" : decodeURIComponent(url.pathname.slice(1)));
        if (!file.startsWith(resolve(root) + sep)) return route.abort();
        return route.fulfill({ path: file }).catch(() => route.abort());
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8500);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 200)); });
    const main = page.locator(".color-alchemy-shell");
    const button = (name, scope = main) => scope.getByRole("button", { name, exact: typeof name === "string" });
    const press = (item) => mobile ? item.tap() : item.click();
    const choose = (name, scope) => press(button(name, scope));
    const frame = main.locator("[data-color-preview-frame]");
    const editorReady = async (name) => {
        await main.getByRole("heading", { name, exact: true }).waitFor();
        await page.waitForFunction(() => {
            const frame = document.querySelector("[data-color-preview-frame]");
            return frame?.offsetWidth > 10 && !document.querySelector(".color-processing-status") && document.querySelector(".lc-histogram svg");
        });
    };
    const noOverflow = async () => assert.deepEqual(await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]), [width, width]);
    const download = async (format) => {
        await choose(mobile ? "导出" : "导出文件");
        const dialog = page.getByRole("dialog");
        await press(dialog.getByText(format, { exact: true }));
        const [file] = await Promise.all([page.waitForEvent("download"), choose(/^导\s*出$/, dialog)]);
        const bytes = await readFile(await file.path());
        const result = await page.evaluate(async (uri) => {
            const img = new Image();
            img.src = uri;
            await img.decode();
            const ctx = document.createElement("canvas").getContext("2d");
            ctx.drawImage(img, 0, 0);
            return [img.naturalWidth, img.naturalHeight, ...ctx.getImageData(1, 1, 1, 1).data];
        }, "data:application/octet-stream;base64," + bytes.toString("base64"));
        await dialog.waitFor({ state: "hidden" });
        return result;
    };
    try {
        await page.goto(origin + "/color-alchemy");
        await main.locator(".lc-demo-line").waitFor();
        await noOverflow();
        assert.equal(await main.locator(".lc-thumbnails canvas").count(), 6);
        await choose("墨阶");
        await main.locator(".lc-demo-tags").getByText("墨阶").waitFor();
        const split = main.getByRole("slider", { name: "样片划线对比" });
        await split.press("ArrowRight");
        assert.equal(await split.inputValue(), "47");
        await choose("用样片练习");
        await editorReady("秋江晨渡");
        assert.equal(await button("墨阶").getAttribute("aria-pressed"), "true");
        await noOverflow();
        await press(main.getByText("划线对比", { exact: true }));
        const handle = main.locator("[data-compare-handle]");
        await handle.press("ArrowRight");
        assert.equal(await handle.getAttribute("aria-valuenow"), "52");
        await choose("专注预览");
        assert.equal(await main.locator(".lc-ribbon").isVisible(), false);
        await page.keyboard.press("Escape");
        await main.locator(".lc-ribbon").waitFor();
        if (width === 390 || width === 1440) {
            await choose("胶片库");
            const drawer = page.getByRole("dialog");
            await drawer.getByLabel("搜索胶片名称或分类").fill("电影打印");
            await choose("用当前图试色", drawer);
            await drawer.locator('.lc-film-preview[data-preview="ready"]').nth(1).waitFor();
            const catalog = JSON.parse(await readFile(resolve(root, "film-luts/film_luts.json"), "utf8"));
            const matching = catalog.filmLUTs.filter((item) => item.category === "Print");
            assert.equal(await drawer.locator(".lc-film-tile").count(), Math.min(48, matching.length));
            await press(drawer.getByRole("button", { name: "Kodak 2393 Cuspclip", exact: true }));
            await main.locator(".lc-strength:visible").getByText("Kodak 2393 Cuspclip").waitFor();
            await choose("撤销");
            assert.equal(await button("墨阶").getAttribute("aria-pressed"), "true");
        }
        const recipe = "黑白 · 习作";
        await choose("我的配方");
        const modal = page.getByRole("dialog");
        await modal.getByLabel("配方名称").fill(recipe);
        await choose("保存配方", modal);
        await modal.getByText(recipe).waitFor();
        await page.keyboard.press("Escape");
        await modal.waitFor({ state: "hidden" });
        if (!mobile) assert.deepEqual((await download("WEBP")).slice(0, 2), [1536, 1024]);
        await choose("添加图片");
        await choose("返回编辑");
        await editorReady("秋江晨渡");
        const png = await page.evaluate(() => {
            const canvas = document.createElement("canvas");
            canvas.width = 96;
            canvas.height = 64;
            const ctx = canvas.getContext("2d");
            ctx.fillStyle = "#675032";
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            return canvas.toDataURL().split(",")[1];
        });
        await main.getByLabel("选择本地调色图片").setInputFiles({ name: "色卡.png", buffer: Buffer.from(png, "base64"), mimeType: "image/png" });
        await editorReady("色卡");
        assert.equal(await frame.count(), 1, "switching drafts must release the previous preview");
        await choose("100% 查看");
        await main.locator(".color-preview-controls").getByText("100%", { exact: true }).waitFor();
        await choose("适应窗口");
        await page.reload();
        await editorReady("色卡");
        await choose("我的配方");
        await modal.getByText(recipe).waitFor();
        await choose(/^套\s*用$/, modal);
        await button("墨阶").waitFor();
        assert.equal(await button("墨阶").getAttribute("aria-pressed"), "true");
        await choose("撤销");
        assert.equal(await button("墨阶").getAttribute("aria-pressed"), "false");
        await choose("重做");
        assert.equal(await button("墨阶").getAttribute("aria-pressed"), "true");
        await choose("撤销");
        if (mobile) await choose("调整");
        const histogram = main.getByRole("img", { name: "调色后红绿蓝通道直方图" });
        if (mobile) await choose(/直方图/);
        await histogram.waitFor();
        const exposure = main.getByLabel("曝光数值");
        await exposure.fill("28");
        await exposure.press("Escape");
        assert.equal(await exposure.inputValue(), "0");
        await exposure.fill("28");
        await exposure.press("Enter");
        assert.equal(await exposure.inputValue(), "28");
        await choose("撤销");
        await page.waitForFunction(() => document.querySelector('[aria-label="曝光数值"]')?.value === "0");
        assert.equal(await exposure.inputValue(), "0");
        if (width === 1440 || width === 360) {
            // Hold a real preview until the tap lands, regardless of machine speed.
            await page.evaluate(() => {
                const send = Worker.prototype.postMessage;
                Worker.prototype.postMessage = function (message, ...args) {
                    if (message?.type === "render" && message.settings?.exposure === 35 && message.maxEdge === 640) {
                        Worker.prototype.postMessage = send;
                        window.previewNeedsPixels = Boolean(message.frame?.pixels);
                        window.resumePreview = () => send.call(this, message, ...args);
                        return;
                    }
                    return send.call(this, message, ...args);
                };
            });
            await exposure.fill("35");
            await exposure.press("Enter");
            await page.waitForFunction(() => typeof window.resumePreview === "function");
            assert.equal(await page.evaluate(() => window.previewNeedsPixels), width === 360);
            await main.getByText("正在更新预览…", { exact: true }).waitFor();
            await choose("吸取画面颜色");
            await press(frame);
            await main.getByText(/已记下取色位置/).waitFor();
            await page.evaluate(() => window.resumePreview());
            await main.getByText("已取色", { exact: true }).waitFor();
            await choose("复制色值");
            assert.equal((await page.evaluate(() => navigator.clipboard.readText())).toLowerCase(), "#a78251");
            await choose("关闭取色结果");
            await choose("撤销");
            await page.waitForFunction(() => document.querySelector('[aria-label="曝光数值"]')?.value === "0");
        }
        await choose("进阶");
        await choose(/RGB 曲线/);
        const graph = main.locator(".lc-curve-graph");
        await graph.scrollIntoViewIfNeeded();
        const size = await graph.boundingBox();
        const point = { position: { x: size.width / 2, y: size.height / 4 } };
        if (mobile) await graph.tap(point);
        else await graph.click(point);
        assert.equal(await graph.locator("[data-point]").count(), 3);
        // A touch browser can deliver a synthetic double click to the marker that just appeared under the finger.
        await graph.locator('[data-point="1"]').dispatchEvent("dblclick", { detail: 2 });
        assert.equal(await graph.locator("[data-point]").count(), 3, "only a double press on an existing point should remove it");
        const marker = graph.locator('[data-point="1"]');
        if (mobile) {
            // Start a new gesture after the insertion tap.
            await page.waitForTimeout(530);
            const box = await marker.boundingBox();
            const tap = () => page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
            await tap();
            assert.equal(await graph.locator("[data-point]").count(), 3);
            await tap();
        } else await marker.dblclick();
        assert.equal(await graph.locator("[data-point]").count(), 2);
        await choose("撤销");
        assert.equal(await graph.locator("[data-point]").count(), 3);
        // Re-select the restored midpoint for keyboard editing.
        await main.getByLabel("选择曲线点").selectOption("1");
        await graph.press("ArrowUp");
        await graph.press("Delete");
        assert.equal(await graph.locator("[data-point]").count(), 2);
        await choose("撤销");
        assert.equal(await graph.locator("[data-point]").count(), 3);
        await page.waitForFunction(() => {
            const canvas = document.querySelector('canvas[aria-label="调色结果"]');
            return canvas.width === 96 && canvas.getContext("2d").getImageData(1, 1, 1, 1).data[0] > 145;
        });
        const preview = await frame.locator('canvas[aria-label="调色结果"]').evaluate((canvas) => Array.from(canvas.getContext("2d").getImageData(1, 1, 1, 1).data));
        await press(main.getByText("划线对比", { exact: true }));
        await choose("吸取画面颜色");
        const area = await frame.boundingBox();
        const sample = { position: { x: area.width * 0.27, y: area.height * 0.6 } };
        if (mobile) await frame.tap(sample);
        else await frame.click(sample);
        await choose("取色");
        await press(main.getByText("调整后配色", { exact: true }));
        assert.equal(await main.locator(".color-palette-card").count(), 1, "a single-color image must not show synthesized swatches");
        await choose("复制吸色结果HEX");
        const hex = "#" + preview.slice(0, 3).map((n) => n.toString(16).padStart(2, "0")).join("");
        assert.equal((await page.evaluate(() => navigator.clipboard.readText())).toLowerCase(), hex);
        const output = await download("PNG");
        assert.deepEqual(output, [96, 64, ...preview], "exported PNG must match the adjusted preview, even in split mode");
        if (mobile) assert.deepEqual((await download("JPG")).slice(0, 2), [96, 64]);
        // Keep the thumbnail encoder busy so this covers the short-lived blob URL, even on fast machines.
        await page.goto(origin + "/canvas");
        await page.getByRole("button", { name: "新建画布", exact: true }).click();
        const blank = page.getByText("从一个动作开始");
        await blank.waitFor();
        const projectUrl = page.url();
        await blank.evaluate(async (target) => {
            const file = await fetch("/images/lingcai/autumn-river.webp").then((res) => res.blob());
            const data = new DataTransfer();
            data.items.add(new File([file], "灵彩原片.webp", { type: file.type }));
            const encode = HTMLCanvasElement.prototype.toBlob;
            HTMLCanvasElement.prototype.toBlob = function (done, type, quality) {
                if (type !== "image/webp" || quality !== 0.82) return encode.call(this, done, type, quality);
                HTMLCanvasElement.prototype.toBlob = encode;
                encode.call(this, (blob) => { window.finishThumbnail = () => done(blob); }, type, quality);
            };
            target.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true, clientX: innerWidth * 0.35, clientY: innerHeight * 0.46 }));
        });
        await page.waitForFunction(() => typeof window.finishThumbnail === "function");
        const nodes = page.locator("[data-node-id]");
        const original = await nodes.first().getAttribute("data-node-id");
        await nodes.first().hover();
        const send = page.locator("[data-node-toolbar] button").first();
        assert.equal(await send.isDisabled(), true, "an upload preview must not be sent to the editor");
        assert.match(await send.getAttribute("aria-label"), /保存中/);
        await send.evaluate((b) => b.click());
        assert.equal(page.url(), projectUrl);
        await page.evaluate(() => window.finishThumbnail());
        await press(page.getByRole("button", { name: "发送至灵彩", exact: true }));
        await editorReady("灵彩原片.webp");
        await choose("墨阶");
        await choose("返回画布");
        await page.waitForURL(projectUrl);
        await nodes.nth(1).waitFor();
        const visiblePair = () => page.waitForFunction(() => {
            const items = Array.from(document.querySelectorAll("[data-node-id]"));
            if (items.length !== 2) return false;
            const canvas = items[0].closest("section").getBoundingClientRect();
            // Don't accept the first animation frame before the desktop layers panel has expanded.
            if (innerWidth >= 768 && canvas.left < 280) return false;
            return items.every((n) => {
                const box = n.getBoundingClientRect();
                return box.left >= canvas.left - 1 && box.right <= canvas.right + 1 && box.top >= canvas.top && box.bottom <= canvas.bottom;
            });
        });
        await visiblePair();
        await page.reload();
        await nodes.nth(1).waitFor();
        await visiblePair();
        assert.equal(await nodes.count(), 2);
        assert.equal(await page.locator(`[data-node-id="${original}"]`).count(), 1);
        await page.waitForFunction(() => Array.from(document.querySelectorAll("[data-node-id] img")).filter((img) => img.naturalWidth > 200).length >= 2);
        await noOverflow();
        assert.deepEqual(errors, []);
        console.log(`OK ${width}×${height} ${theme}, sample, recipe, refresh, controls, curves, picker, export ${hex}${mobile ? " JPG" : " WEBP"}, pending upload, canvas round trip`);
    } finally {
        await context.close();
    }
}

try {
    for (const [width, height, theme] of [[1440, 900, "dark"], [390, 844, "light"], [1280, 720, "light"], [360, 800, "dark"], [320, 568, "light"]]) {
        await run(width, height, theme);
    }
} finally {
    await browser.close();
}
