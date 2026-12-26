export type Adjustment = "add" | "remove" | "set";

export function adjustmentTarget(mode: Adjustment, balance: number, amount: number | null) {
    if (amount === null || !Number.isSafeInteger(amount) || amount < 0) return null;
    const target = mode === "set" ? amount : balance + (mode === "add" ? amount : -amount);
    return Number.isSafeInteger(target) && target >= 0 ? target : null;
}

export function balancePreview(before: number, after: number) {
    const delta = after - before;
    const prefix = delta < 0 ? "−" : delta > 0 ? "+" : "";
    return `${before.toLocaleString()} → ${after.toLocaleString()}（${prefix}${Math.abs(delta).toLocaleString()}）`;
}
