/** Optional observations. Missing values mean that the step was not recorded. */
export type ImageClientReport = {
    selected?: number;
    prepared?: number;
    batchId?: string;
    slot?: number;
    slots?: number;
};

export type ImageAttempt = {
    field: "images" | "image" | "image[]" | "inlineData" | "image_url" | "none";
    order: number[];
    status: "unknown" | "accepted" | "rejected";
    at: number;
};

export type ImageDispatch = ImageClientReport & {
    requestId: string;
    received: number;
    loaded?: number;
    attempts: ImageAttempt[];
};

export type GenerationOutcome = {
    state: "queued" | "running" | "failed" | "canceled" | "succeeded";
    dispatch?: ImageDispatch;
    retryOf?: string;
    unconfirmed?: boolean;
    route?: "image" | "canvas" | "other";
};

export type GenerationDiagnosis = {
    jobId: string;
    userId: string;
    displayName?: string;
    model: string;
    channelId: string;
    status: "reserved" | "refunded" | "settled";
    created: number;
    settled?: number;
    requested: number;
    free: number;
    paid: number;
    refunded: number;
    compensation: number;
    success: number;
    failed: number;
    outcome?: GenerationOutcome;
};

export function supportNumber(jobId: string) {
    return /^[0-9a-f]{64}$/.test(jobId) ? "DQ-" + jobId.slice(0, 16).toUpperCase() : jobId;
}

export function compensableAmount(row: GenerationDiagnosis) {
    if (row.status !== "settled" || row.success <= 0 || row.compensation || row.outcome?.state !== "succeeded" || row.outcome.unconfirmed) return 0;
    return Math.max(0, Math.min(row.success, row.paid - row.refunded));
}
