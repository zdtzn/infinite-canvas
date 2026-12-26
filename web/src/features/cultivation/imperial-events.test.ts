import { expect, test } from "bun:test";
import { isEmperorPromotion, resolveEffects, claimOnce, type EffectStore } from "./imperial-events";
import type { CultivationBreakthrough } from "@/services/server-api";

test("only a verified ascent from a different realm deserves the coronation", () => {
    const promotion: CultivationBreakthrough = {
        id: "x",
        status: "automatic",
        fromStageName: "斗圣",
        toStageName: "斗帝",
        fromRealmId: "realm-dou-saint",
        toRealmId: "realm-dou-emperor",
        toStageId: "last",
    };
    expect(isEmperorPromotion(promotion, "last")).toBe(true);
    expect(isEmperorPromotion({ ...promotion, fromRealmId: promotion.toRealmId }, "last")).toBe(false);
    expect(isEmperorPromotion({ ...promotion, toRealmId: undefined }, "last")).toBe(false);
    expect(isEmperorPromotion({ ...promotion, status: "preview" }, "last")).toBe(false);
    expect(isEmperorPromotion(promotion, "other")).toBe(false);
});

test("identity, appearance and reduced motion are independent", () => {
    expect(resolveEffects(true, false, "full")).toBe("full");
    expect(resolveEffects(true, false, "daily")).toBe("daily");
    expect(resolveEffects(true, true, "full")).toBe("silent");
    expect(resolveEffects(false, false, "full")).toBe("silent");
    expect(resolveEffects(true, false, "silent")).toBe("silent");
});

test("a repeated completion in another tab cannot claim a second celebration", async () => {
    const rows = new Map<string, string>();
    const store: EffectStore = {
        getItem: (key) => rows.get(key) || null,
        setItem: (key, value) => {
            rows.set(key, value);
        },
    };
    const claim = (user: string, token: string) => claimOnce(user, "result", token, () => true, store);
    expect(await Promise.all([claim("a", "A"), claim("a", "A")])).toEqual([true, false]);
    expect(await claim("b", "A")).toBe(true);
    expect(await claim("a", "B")).toBe(true);
    expect(await claim("a", "A")).toBe(false);
    expect(await claimOnce("a", "result", "new", () => false, store)).toBe(false);
    expect(await claim("a", "new")).toBe(true);
    const disabled = {
        getItem: () => {
            throw new Error("blocked");
        },
        setItem: () => {},
    };
    expect(await claimOnce("x", "welcome", "day", () => true, disabled)).toBe(true);
    expect(await claimOnce("x", "welcome", "day", () => true, disabled)).toBe(false);
});
