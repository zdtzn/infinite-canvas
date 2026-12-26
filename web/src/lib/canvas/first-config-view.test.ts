import { test, expect } from "bun:test";
import { firstConfigView } from "./first-config-view";

for (const [width, height, composer, controls] of [[320, 640, 200, 152], [390, 844, 200, 152], [800, 900, 278, 152], [1366, 768, 278, 76], [1920, 1080, 278, 76]]) {
    test("first generation panel fits above controls at " + width + "x" + height, () => {
        const size = { width, height };
        const node = { width: 340, height: 240 };
        const center = { x: 100, y: -200 };
        const viewport = firstConfigView(size, node, center);
        const x = viewport.x + center.x * viewport.k;
        const y = viewport.y + center.y * viewport.k;
        expect(x).toBeCloseTo(width / 2);
        expect(y - node.height * viewport.k / 2).toBeGreaterThanOrEqual(120);
        expect(y + node.height * viewport.k / 2 + composer).toBeLessThanOrEqual(height - controls);
        expect(node.width * viewport.k).toBeLessThanOrEqual(width - 24);
        expect(viewport.k).toBeLessThanOrEqual(1);
    });
}
