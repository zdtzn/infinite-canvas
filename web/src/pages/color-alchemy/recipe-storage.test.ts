import { expect, test } from "bun:test";
import { createDefaultColorSettings } from "@/features/color-alchemy/settings";
import { parseColorSettings, settingsClipboardKey } from "./recipe-storage";

test("random JSON cannot wipe the current color settings", () => {
    for (const value of ["", "null", "[]", "{}", '{"contrast":10}', '{"exposure":null,"contrast":1,"saturation":0,"temperature":0}']) {
        expect(() => parseColorSettings(value)).toThrow();
    }
    const source = { ...createDefaultColorSettings(), exposure: 300, url: "photo.png" };
    expect(parseColorSettings(JSON.stringify(source))).toEqual({ ...createDefaultColorSettings(), exposure: 100 });
});

test("clipboard fallback keys do not collide for a local session and distinct accounts", () => {
    const users = ["", "user", "user:", "user%3A", "user:other"];
    expect(new Set(users.map(settingsClipboardKey)).size).toBe(users.length);
});
