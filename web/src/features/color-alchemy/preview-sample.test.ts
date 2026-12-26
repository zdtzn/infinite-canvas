import { expect, test } from "bun:test";
import { measurePreview } from "./preview-sample";

function pixels(values: number[]) {
    return { data: new Uint8ClampedArray(values), width: values.length / 4, height: 1 } as ImageData;
}

test("preview meters ignore transparent samples and count only near-neutral extremes", () => {
    const stats = measurePreview(pixels([3, 1, 0, 255, 252, 255, 252, 255, 255, 0, 0, 255, 0, 0, 0, 127, 0, 0, 4, 128]))!;
    expect(stats.dark).toBe(25);
    expect(stats.bright).toBe(25);
    expect(stats.paths).toHaveLength(3);
    expect(stats.paths[0]).not.toBe(stats.paths[1]);
    for (const path of stats.paths) {
        expect(path).toStartWith("M0 60 ");
        expect(path).toEndWith(" L127 60 Z");
        expect(path).not.toMatch(/NaN|Infinity/);
    }
});

test("transparent images have no misleading histogram or palette", () => {
    expect(measurePreview(pixels([255, 255, 255, 0, 0, 0, 0, 127]))).toBeNull();
});
