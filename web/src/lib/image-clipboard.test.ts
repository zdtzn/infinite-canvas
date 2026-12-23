import { expect, test } from "bun:test";

import { getClipboardImageFiles } from "./image-clipboard";

test("reads image files from clipboard items before the generic file list", () => {
    const itemFile = new File(["png"], "clipboard.png", { type: "image/png" });
    const fallbackFile = new File(["jpg"], "fallback.jpg", { type: "image/jpeg" });
    const data = {
        items: [
            { type: "text/plain", getAsFile: () => null },
            { type: "image/png", getAsFile: () => itemFile },
        ],
        files: [fallbackFile],
    } as unknown as DataTransfer;

    expect(getClipboardImageFiles(data)).toEqual([itemFile]);
});

test("falls back to clipboard files when items cannot expose an image", () => {
    const file = new File(["webp"], "clipboard.webp", { type: "image/webp" });
    const data = { items: [{ type: "image/webp", getAsFile: () => null }], files: [file] } as unknown as DataTransfer;

    expect(getClipboardImageFiles(data)).toEqual([file]);
});

test("paste keeps images with missing or generic MIME types in the original order alongside typed images", async () => {
    const files = [
        new File(["first"], "one.jpg", { type: "image/jpeg" }),
        new File(["second"], "two.PNG", { type: "" }),
        new File(["third"], "three.webp", { type: "application/octet-stream" }),
        new File(["text"], "four.txt", { type: "text/plain" }),
    ];
    const data = { items: files.map((file) => ({ type: file.type, getAsFile: () => file })), files } as unknown as DataTransfer;
    for (const source of [data, { files } as unknown as DataTransfer]) {
        const images = getClipboardImageFiles(source);
        expect(images.map((image) => image.type)).toEqual(["image/jpeg", "image/png", "image/webp"]);
        expect(await Promise.all(images.map((image) => image.text()))).toEqual(["first", "second", "third"]);
    }
});

test("uses an image clipboard item's type for a nameless untyped file", () => {
    const file = new File(["data"], "pasted");
    const data = { items: [{ type: "image/png", getAsFile: () => file }] } as unknown as DataTransfer;
    expect(getClipboardImageFiles(data)[0]?.type).toBe("image/png");
});
