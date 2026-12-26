import { advanceProgress } from "../../../../../shared/cultivation-progress";

export type CultivationUserFormValues = {
    stageId: string;
    currentXp?: number;
    xpDelta?: number;
    dailyLimitOverride?: number | null;
    unlimited?: boolean;
    status?: string;
    internalNote?: string;
    publicMessage?: string;
    reason?: string;
};

export type CultivationUserPatch = Partial<Omit<CultivationUserFormValues, "reason">> & {
    reason?: string;
};

const editableFields = [
    "stageId",
    "currentXp",
    "xpDelta",
    "dailyLimitOverride",
    "unlimited",
    "status",
    "internalNote",
    "publicMessage",
] as const;

export function buildCultivationUserPatch(initial: CultivationUserFormValues, current: CultivationUserFormValues): CultivationUserPatch {
    const reason = current.reason?.trim();
    const patch: CultivationUserPatch = reason ? { reason } : {};
    const mutablePatch = patch as Record<string, unknown>;
    for (const field of editableFields) {
        if (!Object.is(initial[field], current[field])) mutablePatch[field] = current[field];
    }
    return patch;
}

export function expectedUserValues(initial: CultivationUserFormValues, patch: CultivationUserPatch) {
    const expected: CultivationUserPatch = {};
    if ("currentXp" in patch || "xpDelta" in patch || "stageId" in patch) {
        expected.stageId = initial.stageId;
        expected.currentXp = initial.currentXp;
    }
    if ("dailyLimitOverride" in patch || "unlimited" in patch) {
        expected.dailyLimitOverride = initial.dailyLimitOverride;
        expected.unlimited = initial.unlimited;
    }
    for (const field of ["status", "internalNote", "publicMessage"] as const)
        if (field in patch) expected[field] = initial[field];
    return expected;
}

type Level = { id: string; active: boolean; stages: { id: string; order: number; requiredXp: number; active: boolean }[] };

export function previewUserProgress(realms: Level[], initial: CultivationUserFormValues, patch: CultivationUserPatch) {
    const progress = {
        stageId: patch.stageId ?? initial.stageId,
        currentXp: (patch.currentXp ?? initial.currentXp ?? 0) + (patch.xpDelta || 0),
        pendingStageId: null,
    };
    // Assigning a stage alone keeps the current XP. Only an XP edit triggers advancement.
    if (patch.currentXp === undefined && !patch.xpDelta) return progress;
    return advanceProgress(progress, realms.filter((realm) => realm.active).flatMap((realm) =>
        realm.stages.filter((stage) => stage.active).map((stage) => ({
            id: stage.id, order: stage.order, requiredXp: stage.requiredXp, realmId: realm.id, promotionPolicy: "auto" as const,
        }))));
}
