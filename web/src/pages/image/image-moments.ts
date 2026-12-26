import type { GenerationResult } from "@/services/image-generation-runtime";

export function resultMoment({ status, live, serverJobId, progress, image, cancelRequested }: GenerationResult) {
    if (!live || cancelRequested) return;
    if (status === "success" && image && live.completedAt) {
        return { kind: "result" as const, token: serverJobId || image.id, at: live.completedAt };
    }
    if (status === "pending" && live.acceptedAt && serverJobId && progress?.jobId === serverJobId &&
        progress.phase === "waiting_upstream" && !progress.reconnecting && !progress.previewImage) {
        return { kind: "request" as const, token: serverJobId, at: live.acceptedAt };
    }
}

export function freshMoment(at: number, now = Date.now()) {
    return now >= at && now - at <= 1500;
}

export function allCompleted(requested: number, successful: number, failed: number, canceled: number) {
    return requested > 0 && successful === requested && !failed && !canceled;
}
