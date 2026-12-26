import { describe, expect, test } from "bun:test";

import { analyzedColorFromRgb, applyColorSettingsToImageData, buildColorHarmonies, deriveBorrowedColorSettings, extractColorAnalysis, formatColorValue } from "./color-engine";
import { applyColorPreset, COLOR_PRESETS } from "./presets";
import { createDefaultColorSettings } from "./settings";

function imageData(values: number[]) {
    return { data: new Uint8ClampedArray(values), width: values.length / 4, height: 1, colorSpace: "srgb" } as ImageData;
}

describe("Color Alchemy engine", () => {
    test("keeps pixels unchanged with neutral settings", () => {
        const source = imageData([52, 104, 208, 255]);
        applyColorSettingsToImageData(source, 1, 1, createDefaultColorSettings());
        expect(Array.from(source.data)).toEqual([52, 104, 208, 255]);
    });

    test("increases visible luminance when exposure rises", () => {
        const source = imageData([64, 64, 64, 255]);
        const settings = { ...createDefaultColorSettings(), exposure: 50 };
        applyColorSettingsToImageData(source, 1, 1, settings);
        expect(source.data[0]).toBeGreaterThan(110);
        expect(source.data[1]).toBe(source.data[0]);
    });

    test("extracts distinct palette colors and creates harmonies", () => {
        const source = imageData([224, 38, 45, 255, 224, 38, 45, 255, 28, 160, 92, 255, 28, 160, 92, 255, 44, 88, 210, 255]);
        const analysis = extractColorAnalysis(source);
        expect(analysis.palette.colors.length).toBeGreaterThanOrEqual(3);
        expect(analysis.palette.primary.hex).toMatch(/^#[0-9A-F]{6}$/);
        expect(buildColorHarmonies(analysis.palette.primary).map((item) => item.label)).toEqual(["类似色", "互补色", "三角色", "分裂互补"]);
    });

    test("borrows color statistics without replacing image content settings", () => {
        const current = createDefaultColorSettings();
        const source = extractColorAnalysis(imageData([40, 90, 180, 255, 40, 90, 180, 255]));
        const reference = extractColorAnalysis(imageData([220, 120, 45, 255, 220, 120, 45, 255]));
        const borrowed = deriveBorrowedColorSettings(source, reference, current);
        expect(borrowed.temperature).toBeGreaterThan(current.temperature);
        expect(borrowed.splitTone.highlightSaturation).toBeGreaterThanOrEqual(0);
        expect(borrowed.exposure).toBeGreaterThanOrEqual(-100);
        expect(borrowed.exposure).toBeLessThanOrEqual(100);
    });

    test("borrows the same color target when applied repeatedly", () => {
        const source = extractColorAnalysis(imageData([40, 90, 180, 255, 40, 90, 180, 255]));
        const reference = extractColorAnalysis(imageData([220, 120, 45, 255, 220, 120, 45, 255]));
        const first = deriveBorrowedColorSettings(source, reference, createDefaultColorSettings());
        const second = deriveBorrowedColorSettings(source, reference, first);

        expect(second).toEqual(first);
    });

    test("applies preset intensity as a bounded non-destructive settings object", () => {
        const preset = COLOR_PRESETS[0];
        const half = applyColorPreset(preset, 50);
        const full = applyColorPreset(preset, 100);
        expect(half.preset).toBe(preset.id);
        expect(half.contrast).toBeCloseTo(full.contrast / 2);
        expect(full.presetIntensity).toBe(100);
    });

    test("formats extracted colors for HEX, RGB, and HSL copy actions", () => {
        const color = extractColorAnalysis(imageData([224, 38, 45, 255])).palette.primary;
        expect(formatColorValue(color, "hex")).toMatch(/^#[0-9A-F]{6}$/);
        expect(formatColorValue(color, "rgb")).toMatch(/^rgb\(/);
        expect(formatColorValue(color, "hsl")).toMatch(/^hsl\(/);
    });

    test("converts an eyedropper RGB sample into reusable color values", () => {
        const color = analyzedColorFromRgb([255, 128, 0]);
        expect(color.hex).toBe("#FF8000");
        expect(color.rgb).toEqual([255, 128, 0]);
        expect(formatColorValue(color, "hsl")).toBe("hsl(30, 100%, 50%)");
    });
});

describe("RGB point curves", () => {
    test("combines the master curve with only the selected channel and skips transparent pixels", () => {
        const settings = createDefaultColorSettings();
        settings.curves.rgb = [
            { x: 0, y: 0 },
            { x: 0.5, y: 0.75 },
            { x: 1, y: 1 },
        ];
        settings.curves.red = [
            { x: 0, y: 0 },
            { x: 1, y: 0.5 },
        ];
        const pixels = imageData([128, 128, 128, 255, 10, 32, 40, 0, 255, 255, 255, 200]);
        applyColorSettingsToImageData(pixels, 3, 1, settings);
        expect([...pixels.data]).toEqual([96, 192, 192, 255, 10, 32, 40, 0, 128, 255, 255, 200]);
    });

    test("uses the same mapping in full and tiled rendering and leaves neutral channels unchanged", () => {
        const settings = createDefaultColorSettings();
        settings.curves.green = [
            { x: 0, y: 1 },
            { x: 1, y: 0 },
        ];
        settings.curves.blue = [
            { x: 0, y: 0.2 },
            { x: 1, y: 0.2 },
        ];
        const pixels = imageData([103, 80, 50, 255, 140, 222, 210, 255]);
        const last = imageData([...pixels.data.slice(4)]);
        applyColorSettingsToImageData(pixels, 2, 1, settings);
        applyColorSettingsToImageData(last, 1, 1, settings, 1, 0, 2, 1);
        expect([...pixels.data]).toEqual([103, 175, 51, 255, 140, 33, 51, 255]);
        expect([...last.data]).toEqual([...pixels.data.slice(4)]);
    });
});

test("borrow strength interpolates only affected fields and takes the shorter hue path", () => {
    const source = extractColorAnalysis(imageData([30, 50, 120, 255]));
    const reference = extractColorAnalysis(imageData([225, 110, 50, 255]));
    const original = createDefaultColorSettings();
    original.splitTone.shadowHue = 350;
    original.splitTone.shadowSaturation = 10;
    original.sharpen = 34;
    original.preset = "quick-clear";
    reference.palette.secondary.hsl[0] = 10;
    const full = deriveBorrowedColorSettings(source, reference, original);
    const half = deriveBorrowedColorSettings(source, reference, original, 50);
    expect(deriveBorrowedColorSettings(source, reference, original, -1)).toEqual(original);
    expect(deriveBorrowedColorSettings(source, reference, original, 101)).toEqual(full);
    expect(half.temperature).toBeCloseTo(full.temperature / 2);
    expect(half.splitTone.shadowHue).toBe(0);
    expect(half.sharpen).toBe(34);
    expect(half.preset).toBeNull();
    expect(original.splitTone.shadowHue).toBe(350);
    expect(original.preset).toBe("quick-clear");
});
