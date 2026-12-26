import { MAX_CURVE_POINTS } from "./settings";
import type { ColorCurve, ColorCurvePoint, ColorSettings } from "./types";

const spacing = 1 / 255;
const clamp = (n: number, min = 0, max = 1) => Math.min(max, Math.max(min, n));

export function moveCurvePoint(points: ColorCurve, index: number, point: ColorCurvePoint): ColorCurve {
    if (!points[index]) return points;
    const min = index ? Math.min(points[index].x, points[index - 1].x + spacing) : 0;
    const max = index < points.length - 1 ? Math.max(points[index].x, points[index + 1].x - spacing) : 1;
    const x = index === 0 ? 0 : index === points.length - 1 ? 1 : clamp(point.x, min, max);
    return points.map((p, i) => (i === index ? { x, y: clamp(point.y) } : p));
}

export function addCurvePoint(points: ColorCurve, point: ColorCurvePoint) {
    const x = clamp(point.x);
    const index = points.findIndex((p) => p.x > x);
    if (points.length >= MAX_CURVE_POINTS || index < 1 || points.some((p) => Math.abs(p.x - x) < spacing)) return null;
    return { points: [...points.slice(0, index), { x, y: clamp(point.y) }, ...points.slice(index)], index };
}

function interpolate(points: ColorCurve, value: number) {
    for (let i = 1; i < points.length; i++) {
        const start = points[i - 1],
            end = points[i];
        if (value <= end.x) return start.y + (end.y - start.y) * ((value - start.x) / (end.x - start.x));
    }
    return points[points.length - 1].y;
}

// Quantize once, after composing master and per-channel curves. Neutral images
// keep the existing direct path, including the original rounding behavior.
export function buildCurveLookup(curves: ColorSettings["curves"]) {
    const neutral = (curve: ColorCurve) => curve.every((p) => p.x === p.y);
    if (!curves || (neutral(curves.rgb) && neutral(curves.red) && neutral(curves.green) && neutral(curves.blue))) return null;
    const table = new Uint8Array(3 * 256);
    for (let i = 0; i < 256; i++) {
        const master = interpolate(curves.rgb, i / 255);
        table[i] = Math.round(255 * interpolate(curves.red, master));
        table[i + 256] = Math.round(255 * interpolate(curves.green, master));
        table[i + 512] = Math.round(255 * interpolate(curves.blue, master));
    }
    return table;
}
