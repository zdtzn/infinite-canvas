import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ResultImageCard } from "@/pages/image/result-image-card";

const temporaryImage = {
    id: "temporary-image",
    serverJobId: "job-a",
    dataUrl: "https://img.uuapi.net/result.png",
    durationMs: 42_000,
    width: 1024,
    height: 1024,
    bytes: 0,
    mimeType: "image/png",
    persisted: false,
};

test("shows saving for a generated image that is not yet persisted", () => {
    const html = renderToStaticMarkup(
        createElement(ResultImageCard, {
            image: temporaryImage,
            onRetryArchive: async () => {},
            index: 0,
            savingAsset: false,
            onContinue: () => undefined,
            onDownload: () => undefined,
            onSaveAsset: () => undefined,
        }),
    );

    assert.doesNotMatch(html, /自动保存原图/);
    assert.match(html, /保存中 · 图片已生成，正在保存到素材库/);
    assert.doesNotMatch(html, /原图保存中/);
    assert.doesNotMatch(html, /恢复归档|重试保存/);
    assert.match(html, /入藏卷阁/);
    assert.match(html, /继续创作/);
    assert.match(html, /disabled/);
});

test("imperial result bookmarks stay local to the image workspace", () => {
    const render = (lit: boolean, persisted: boolean) => renderToStaticMarkup(
        createElement(ResultImageCard, {
            image: { ...temporaryImage, persisted },
            index: 0,
            savingAsset: false,
            lit,
            onStar: async () => {},
            onContinue: () => undefined,
            onDownload: () => undefined,
            onSaveAsset: () => undefined,
        }),
    );
    assert.match(render(false, true), /加星标/);
    assert.match(render(true, true), /已星标/);
    assert.doesNotMatch(render(true, true), /命星|命宫/);
    assert.match(render(false, false), /<button(?=[^>]*aria-pressed="false")(?=[^>]*disabled)/);
});

test("keeps the normal result card unchanged after the server file is persisted", () => {
    const html = renderToStaticMarkup(
        createElement(ResultImageCard, {
            image: { ...temporaryImage, dataUrl: "/api/job-files/job-a/result.png", bytes: 1234, persisted: true },
            index: 0,
            savingAsset: false,
            onContinue: () => undefined,
            onDownload: () => undefined,
            onSaveAsset: () => undefined,
        }),
    );

    assert.doesNotMatch(html, /自动保存原图/);
    assert.doesNotMatch(html, /保存中/);
    assert.doesNotMatch(html, /原图保存中/);
    assert.doesNotMatch(html, /恢复归档|重试保存/);
    assert.match(html, /继续创作/);
});

test("failed archival offers a save retry without offering regeneration", () => {
    const html = renderToStaticMarkup(createElement(ResultImageCard, {
        image: { ...temporaryImage, archiveError: "网络暂时不可用" }, index: 0, savingAsset: false,
        onContinue: () => undefined, onDownload: () => undefined, onSaveAsset: () => undefined,
        onRetryArchive: async () => undefined,
    }));
    assert.match(html, /保存失败/);
    assert.match(html, /重试保存/);
    assert.doesNotMatch(html, /保存中 · 图片已生成/);
});

test("an image already saved to the collection disables only the collection action", () => {
    const html = renderToStaticMarkup(createElement(ResultImageCard, {
        image: { ...temporaryImage, persisted: true }, index: 0, savingAsset: false, savedAsset: true,
        onContinue: () => undefined, onDownload: () => undefined, onSaveAsset: () => undefined,
    }));
    const buttons = html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) || [];
    const savedButton = buttons.find((button) => button.includes("已入藏"));
    assert.ok(savedButton);
    assert.match(savedButton, /\bdisabled=""/);
    for (const label of ["继续创作", "下载"]) {
        const button = buttons.find((candidate) => candidate.includes(label));
        assert.ok(button);
        assert.doesNotMatch(button, /\bdisabled=/);
    }
});

test("a save that is pending stays disabled and an unsaved result can be retried", () => {
    for (const savingAsset of [true, false]) {
        const html = renderToStaticMarkup(createElement(ResultImageCard, {
            image: { ...temporaryImage, persisted: true }, index: 0, savingAsset, savedAsset: false,
            onContinue: () => undefined, onDownload: () => undefined, onSaveAsset: () => undefined,
        }));
        const saveButton = html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g)?.find((button) => button.includes("入藏卷阁"));
        assert.ok(saveButton);
        assert.equal(/\bdisabled=""/.test(saveButton), savingAsset);
        assert.doesNotMatch(saveButton, /已入藏/);
    }
});
