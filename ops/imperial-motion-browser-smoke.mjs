// Run after building web. Exercise the emitted selectors in Chrome, including pseudo-elements.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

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
} finally {
    await browser.close();
}
