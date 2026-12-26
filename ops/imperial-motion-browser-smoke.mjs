// Run after building web. Exercise the emitted selectors in Chrome, including pseudo-elements.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const dir = new URL("../web/dist/assets/", import.meta.url);
const files = (await readdir(dir)).filter(name => name.endsWith(".css"));
const styles = await Promise.all(files.map(name => readFile(new URL(name, dir), "utf8")));
const { chromium } = await import(process.env.PROMPT_QA_PLAYWRIGHT ? pathToFileURL(process.env.PROMPT_QA_PLAYWRIGHT).href : "playwright");
const browser = await chromium.launch({ channel: "chrome", headless: true });

try {
    const page = await browser.newPage();
    await page.route("**/*", route => route.abort());
    await page.setContent(`
        <div class="imperial-app-shell">
            <button class="imperial-avatar-menu-trigger is-active"></button>
            <main class="palace-redesign">
                <ol class="realm-collection-grid"><li class="is-current"><button><img alt=""></button></li></ol>
                <div class="dep-star-field"></div>
            </main>
        </div>`);
    await page.addStyleTag({ content: styles.filter(css => /imperial-avatar-breathe|realm-sovereign-glow|dep-stars-drift/.test(css)).join("\n") });

    const inspect = (effects, home = false) => page.evaluate(({ effects, home }) => {
        const shell = document.querySelector(".imperial-app-shell");
        shell.dataset.imperialEffects = effects;
        if (home) shell.dataset.imperialMode = "true";
        else delete shell.dataset.imperialMode;
        const avatar = getComputedStyle(document.querySelector("button"), "::before");
        const current = getComputedStyle(document.querySelector("img"));
        return [avatar.animationName, current.animationName, getComputedStyle(document.querySelector(".dep-star-field")).animationName];
    }, { effects, home });

    const quiet = ["none", "none", "none"];
    assert.deepEqual(await inspect("silent", true), quiet, "silent mode must stop the badge ring and palace animations");
    assert.deepEqual(await inspect("daily"), quiet, "daily mode must leave workspaces and the palace idle");
    assert.deepEqual(await inspect("full"), ["none", "realm-sovereign-glow", "dep-stars-drift"]);
    assert.equal(await page.locator("img").evaluate(el => getComputedStyle(el).animationIterationCount), "1");
    assert.equal((await inspect("full", true))[0], "imperial-avatar-breathe");
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.deepEqual(await inspect("full", true), quiet);
    console.log("PASS: silent, daily, full, home-only avatar and reduced motion");

    // Mount the actual component without logging in or creating an image job.
    const web = new URL("../web/", import.meta.url);
    const { build } = createRequire(new URL("package.json", web))("esbuild");
    const bundle = await build({
        bundle: true, write: false, jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' },
        alias: { "@": fileURLToPath(new URL("src/", web)) },
        stdin: {
            loader: "tsx", resolveDir: fileURLToPath(web),
            contents: `
                import { createRoot } from "react-dom/client";
                import Effect from "./src/pages/image/imperial-result-effect";
                const root = createRoot(document.getElementById("app"));
                window.mount = (effects, kind = "request") => root.render(effects ?
                    <Effect user="fixture" effects={effects} references={3}
                        moment={{ kind, token: "job-" + effects, at: Date.now() }} /> : null);
            `,
        },
    });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.setContent('<style>canvas{width:320px;height:320px}</style><div id="app"></div>');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    page.setDefaultTimeout(6000);
    const canvas = page.locator("canvas");
    const orbit = state => page.waitForFunction(state => {
        const animation = document.querySelector("canvas")?.getAnimations()[0];
        return animation?.playState === state && animation.effect.getTiming().iterations === Infinity;
    }, state);
    for (const mode of ["full", "daily"]) {
        await page.evaluate(mode => window.mount(mode), mode);
        await page.locator("canvas[data-playing=request]").waitFor();
        await orbit("running");
        const initial = await canvas.evaluate(el => [getComputedStyle(el).transform, el.toDataURL()]);
        await page.waitForFunction(first => getComputedStyle(document.querySelector("canvas")).transform !== first, initial[0]);
        assert.equal(await canvas.evaluate(el => el.toDataURL()), initial[1]);
        await canvas.evaluate(el => { el.style.marginTop = "200vh"; });
        await orbit("paused");
        await canvas.evaluate(el => { el.style.marginTop = ""; });
        await orbit("running");
        assert.equal(await canvas.getAttribute("data-playing"), null, "returning to view must not replay the intro");
        await page.evaluate(() => window.mount(null));
        await canvas.waitFor({ state: "detached" });
        assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
    }
    await page.evaluate(() => window.mount("silent"));
    await canvas.waitFor();
    assert.equal(await canvas.evaluate(el => el.getAnimations().length), 0);
    await page.evaluate(() => window.mount("full", "result"));
    await page.locator("canvas[data-playing=result]").waitFor();
    await page.waitForFunction(() => document.querySelector("canvas").width === 1);
    assert.equal(await canvas.evaluate(el => el.getAnimations().length), 0);
    console.log("PASS: waiting motion continues with a stable bitmap, pauses offscreen and stops on completion");
} finally {
    await browser.close();
}
