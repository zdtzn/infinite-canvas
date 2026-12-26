import { expect, test } from "bun:test";
import type { GenerationResult } from "@/services/image-generation-runtime";
import { freshMoment, resultMoment, allCompleted } from "./image-moments";

const result: GenerationResult = {
    id: "slot",
    serverJobId: "receipt",
    status: "pending",
    live: { acceptedAt: 100 },
    progress: { jobId: "receipt", phase: "waiting_upstream", reconnecting: false },
};

test("a live receipt must be confirmed to draw, with no placeholders while canceling or reconnecting", () => {
    expect(resultMoment(result)).toEqual({ kind: "request", token: "receipt", at: 100 });
    for (const patch of [
        { live: undefined }, { serverJobId: undefined }, { cancelRequested: true },
        { status: "failed" }, { status: "canceled" },
        ...[{ jobId: "wrong" }, { phase: "submitting" }, { phase: "queued" }, { phase: "persisting" }, { reconnecting: true }, { previewImage: {} }]
            .map(p => ({ progress: { ...result.progress, ...p } })),
    ]) expect(resultMoment({ ...result, ...patch } as GenerationResult)).toBeUndefined();
});

test("only new successful images light up and incomplete batches never get the group seal", () => {
    const success = { ...result, status: "success", image: { id: "photo" }, live: { completedAt: 800 } } as GenerationResult;
    expect(resultMoment(success)).toEqual({ kind: "result", token: "receipt", at: 800 });
    expect(resultMoment({ ...success, live: undefined })).toBeUndefined();
    expect(resultMoment({ ...success, image: undefined })).toBeUndefined();
    expect(freshMoment(800, 1699)).toBe(true);
    expect(freshMoment(800, 3000)).toBe(false);
    expect(freshMoment(800, 799)).toBe(false);
    expect(allCompleted(3, 3, 0, 0)).toBe(true);
    expect(allCompleted(3, 2, 1, 0)).toBe(false);
    expect(allCompleted(3, 2, 0, 1)).toBe(false);
    expect(allCompleted(0, 0, 0, 0)).toBe(false);
});
