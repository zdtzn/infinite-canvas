import { test, expect } from "bun:test";
import { adjustmentTarget, balancePreview } from "./balance-adjustment";

test("deltas are recomputed using the last confirmed balance and set is absolute", () => {
    expect(adjustmentTarget("add", 6, 3)).toBe(9);
    expect(adjustmentTarget("add", 4, 3)).toBe(7);
    expect(adjustmentTarget("remove", 6, 6)).toBe(0);
    expect(adjustmentTarget("set", 6, 0)).toBe(0);
    expect(adjustmentTarget("set", 3, 9)).toBe(9);
    expect(balancePreview(6, 9)).toBe("6 → 9（+3）");
    expect(balancePreview(9, 6)).toBe("9 → 6（−3）");
});

test("overdraws, fractions, missing values, unsafe totals and negative inputs are rejected", () => {
    expect(adjustmentTarget("remove", 6, 7)).toBeNull();
    expect(adjustmentTarget("add", Number.MAX_SAFE_INTEGER, 1)).toBeNull();
    for (const input of [0.1, NaN, null, -1]) expect(adjustmentTarget("set", 6, input)).toBeNull();
});
