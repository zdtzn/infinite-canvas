import { expect, test } from "bun:test";
import { transferPlacement } from "./transfer-placement";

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
