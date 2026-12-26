import { describe, expect, test } from "bun:test";
import { addCurvePoint, buildCurveLookup, moveCurvePoint } from "./color-curves";
import { createDefaultColorCurve, createDefaultColorSettings, MAX_CURVE_POINTS, normalizeColorSettings } from "./settings";

describe("curve editing", () => {
    test("inserts ordered points without mutating the previous frame or duplicating an input", () => {
        const base = createDefaultColorCurve();
        const first = addCurvePoint(base, { x: 0.6, y: -1 })!;
        const second = addCurvePoint(first.points, { x: 0.25, y: 5 })!;
        expect(base).toEqual([
            { x: 0, y: 0 },
            { x: 1, y: 1 },
        ]);
        expect(second.index).toBe(1);
        expect(second.points.slice(1, -1)).toEqual([
            { x: 0.25, y: 1 },
            { x: 0.6, y: 0 },
        ]);
        expect(addCurvePoint(second.points, { x: 0.601, y: 1 })).toBeNull();
        expect(addCurvePoint(base, { x: 0, y: 1 })).toBeNull();
        expect(addCurvePoint(base, { x: 1, y: 0 })).toBeNull();
    });

    test("locks endpoint inputs and clamps movement before a neighbor", () => {
        const points = addCurvePoint(createDefaultColorCurve(), { x: 0.5, y: 0.65 })!.points;
        expect(moveCurvePoint(points, 0, { x: 0.8, y: 1.2 })[0]).toEqual({ x: 0, y: 1 });
        expect(moveCurvePoint(points, 2, { x: 0.8, y: -1 })[2]).toEqual({ x: 1, y: 0 });
        expect(moveCurvePoint(points, 1, { x: -2, y: 0 })[1].x).toBeCloseTo(1 / 255);
        expect(moveCurvePoint(points, 1, { x: 2, y: 0 })[1].x).toBeCloseTo(254 / 255);
        expect(points[1].x).toBe(0.5);
    });

    test("preserves both endpoints at the storage cap, skipping lookup work for identity edits", () => {
        const many = Array.from({ length: 48 }, (_, i) => ({ x: i / 48, y: i / 48 }));
        const { curves } = normalizeColorSettings({ curves: { red: many } });
        expect(curves.red).toHaveLength(MAX_CURVE_POINTS);
        expect(curves.red.at(-1)).toEqual({ x: 1, y: 1 });
        expect(addCurvePoint(curves.red, { x: 0.8, y: 0.1 })).toBeNull();
        expect(buildCurveLookup(curves)).toBeNull();
    });

    test("rounds only after applying master and channel curves", () => {
        const { curves } = createDefaultColorSettings();
        curves.rgb[1].y = 0.5;
        curves.blue[1].y = 0.5;
        const lut = buildCurveLookup(curves)!;
        for (let i = 0; i < 256; i++) {
            expect(lut[i]).toBe(Math.round(i / 2));
            expect(lut[256 + i]).toBe(Math.round(i / 2));
            expect(lut[512 + i]).toBe(Math.round(i / 4));
        }
    });
});
