import { expect, test } from "bun:test";
import { imageCostPreview } from "./utils";

test("count, wallet and daily quota are shown separately, unlimited is an entitlement", () => {
    const wallet = { dailyLimit: 0, paidImages: 6, remainingToday: 0, unlimited: false };
    expect(imageCostPreview(wallet, 3)).toEqual({ label: "3 张 · 占 3 灵卷 · 现有 6", insufficient: false });
    expect(imageCostPreview({ ...wallet, paidImages: 1 }, 3).insufficient).toBeTrue();
    expect(imageCostPreview({ ...wallet, unlimited: true }, 3)).toEqual({ label: "3 张 · 生图不限次", insufficient: false });
    expect(imageCostPreview({ ...wallet, dailyLimit: 5, remainingToday: 2 }, 3).label).toContain("免费 2 + 1 灵卷");
    expect(imageCostPreview({ ...wallet, paidImages: undefined }, 3).insufficient).toBeFalse();
});
