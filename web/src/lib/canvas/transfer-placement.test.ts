import { expect, test } from "bun:test";
import { canvasTransferWidth, transferPlacement } from "./transfer-placement";

test("the layers panel consumes desktop space but overlays a narrow canvas", () => {
    const panel = { width: 280, panelOpen: true };
    expect(canvasTransferWidth(1280, panel)).toBe(999);
    expect(canvasTransferWidth(1280, { ...panel, panelOpen: false })).toBe(1280);
    expect(canvasTransferWidth(768, { width: 480, panelOpen: true })).toBe(287);
    expect(canvasTransferWidth(767, panel)).toBe(767);
});

const size = { width: 640, height: 360 };
const origin = { x: 0, y: 0, k: 1 };
for (const view of [{ width: 1232, height: 944 }, { width: 390, height: 844 }, { width: 320, height: 640 }]) {
    test(`transfer at ${view.width}px: place two original-aspect versions in view, never on top of each other`, () => {
        const a = transferPlacement(view, origin, [], size);
        const previous = { ...size, position: a.position };
        const b = transferPlacement(view, a.viewport, [previous], size);
        expect(Math.abs(a.position.x - b.position.x) >= size.width || Math.abs(a.position.y - b.position.y) >= size.height).toBe(true);
        const { x, y, k } = b.viewport;
        for (const point of [a.position, b.position]) {
            expect(x + point.x * k).toBeGreaterThan(0);
            expect(y + point.y * k).toBeGreaterThan(75);
            expect(x + (point.x + size.width) * k).toBeLessThan(view.width);
            expect(y + (point.y + size.height) * k).toBeLessThan(view.height - 70);
        }
    });
}
test("avoid overlap with a row beyond the viewport while leaving existing nodes untouched", () => {
    const nodes = Array.from({ length: 160 }, (_, i) => ({ ...size, position: { x: i * 640, y: 0 } }));
    const before = JSON.stringify(nodes);
    const { position } = transferPlacement({ width: 1000, height: 740 }, origin, nodes, size);
    expect(JSON.stringify(nodes)).toBe(before);
    expect(nodes.every(n => Math.abs(position.x - n.position.x) >= size.width || Math.abs(position.y - n.position.y) >= size.height)).toBe(true);
});

for (const view of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    test(`return from color editing at ${view.width}px: follow the original even when the camera points elsewhere`, () => {
        const source = { ...size, position: { x: 8_000, y: -3_000 } };
        const unrelated = { ...size, position: { x: 0, y: 0 } };
        const result = transferPlacement(view, origin, [source, unrelated], size, source);
        if (view.width < 720) {
            expect(result.position.y).toBeGreaterThan(source.position.y + size.height);
            expect(result.position.x).toBe(source.position.x);
        } else {
            expect(result.position.x).toBeGreaterThan(source.position.x + size.width);
            expect(result.position.y).toBe(source.position.y);
        }
        const { x, y, k } = result.viewport;
        for (const p of [source.position, result.position]) {
            expect(x + p.x * k).toBeGreaterThan(0);
            expect(y + p.y * k).toBeGreaterThan(70);
            expect(x + (p.x + size.width) * k).toBeLessThan(view.width);
            expect(y + (p.y + size.height) * k).toBeLessThan(view.height - 70);
        }
        const again = transferPlacement(view, origin, [source, unrelated, { ...size, position: result.position }], size, source);
        expect(again.position).not.toEqual(result.position);
    });
}
