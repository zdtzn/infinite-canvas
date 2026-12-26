import { describe, expect, test } from "bun:test";

import { buildCultivationUserPatch } from "./user-update";

describe("cultivation administrator user patches", () => {
    test("submits only fields changed while the drawer was open", () => {
        const initial = {
            stageId: "stage-1",
            currentXp: 100,
            xpDelta: 0,
            dailyLimitOverride: 20,
            unlimited: false,
            status: "NORMAL",
            internalNote: "",
            publicMessage: "",
            reason: "",
        };

        expect(
            buildCultivationUserPatch(initial, {
                ...initial,
                internalNote: "reviewed",
                reason: "update note",
            }),
        ).toEqual({
            internalNote: "reviewed",
            reason: "update note",
        });
    });

    test("preserves an explicit quota reset and a non-zero XP adjustment", () => {
        const initial = {
            stageId: "stage-1",
            currentXp: 100,
            xpDelta: 0,
            dailyLimitOverride: 20,
            unlimited: false,
            status: "NORMAL",
            internalNote: "",
            publicMessage: "",
            reason: "",
        };

        expect(
            buildCultivationUserPatch(initial, {
                ...initial,
                xpDelta: 5,
                dailyLimitOverride: null,
                reason: "adjust quota and XP",
            }),
        ).toEqual({
            xpDelta: 5,
            dailyLimitOverride: null,
            reason: "adjust quota and XP",
        });
    });

    test("omits an empty optional reason while preserving user changes", () => {
        const initial = {
            stageId: "stage-1",
            currentXp: 100,
            xpDelta: 0,
            dailyLimitOverride: 20,
            unlimited: false,
            status: "NORMAL",
            internalNote: "",
            publicMessage: "",
            reason: "",
        };

        expect(
            buildCultivationUserPatch(initial, {
                ...initial,
                stageId: "stage-2",
                reason: "   ",
            }),
        ).toEqual({
            stageId: "stage-2",
        });
    });
});

test("only locks edited fields and previews the same automatic advancement as settlement", async () => {
    const { expectedUserValues, previewUserProgress } = await import("./user-update");
    const initial = { stageId: "one", currentXp: 90, dailyLimitOverride: null, unlimited: false, internalNote: "" };
    expect(expectedUserValues(initial, { xpDelta: 20, reason: "活动" })).toEqual({ stageId: "one", currentXp: 90 });
    expect(expectedUserValues(initial, { unlimited: true })).toEqual({ unlimited: false, dailyLimitOverride: null });
    expect(expectedUserValues(initial, { internalNote: "已核对" })).toEqual({ internalNote: "" });
    const levels = [{ id: "r", active: true, stages: [
        { id: "one", order: 1, requiredXp: 100, active: true },
        { id: "off", order: 2, requiredXp: 1, active: false },
        { id: "third", order: 3, requiredXp: 300, active: true },
    ] }];
    expect(previewUserProgress(levels, initial, { xpDelta: 20 })).toMatchObject({ stageId: "third", currentXp: 10 });
    expect(previewUserProgress(levels, initial, { xpDelta: -200 })).toMatchObject({ stageId: "one", currentXp: 0 });
    expect(previewUserProgress(levels, { ...initial, currentXp: 900 }, { stageId: "one" })).toMatchObject({ stageId: "one", currentXp: 900 });
});
