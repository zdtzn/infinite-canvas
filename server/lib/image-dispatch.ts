import type { ImageAttempt, ImageClientReport, ImageDispatch } from "../../shared/image-diagnostics";

function count(value?: number) {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 64 ? value : undefined;
}

export function newDispatch(requestId: string, received: number, report?: ImageClientReport): ImageDispatch {
    const batchId = typeof report?.batchId === "string" && /^[a-zA-Z0-9_-]{8,64}$/.test(report.batchId) ? report.batchId : undefined;
    const slot = count(report?.slot);
    const slots = count(report?.slots);
    return {
        requestId, received, selected: count(report?.selected), prepared: count(report?.prepared),
        ...(batchId && slot && slots && slot <= slots ? { batchId, slot, slots } : {}),
        attempts: [],
    };
}

function record(trace: ImageDispatch, field: ImageAttempt["field"], order: number[]) {
    if (order.length !== trace.received || new Set(order).size !== order.length || order.some((i) => !Number.isSafeInteger(i) || i < 1 || i > trace.received))
        throw new Error("参考图数量或顺序异常，已停止提交，请核对后重试");
    const attempt: ImageAttempt = { field: order.length ? field : "none", order, status: "unknown", at: Date.now() };
    trace.attempts.push(attempt);
    return attempt;
}

// Inspect the constructed payload. Never retain image data, filenames, prompts or URLs.
export function recordReferences(trace: ImageDispatch, field: "image" | "images", original: string[], values: readonly string[]) {
    const used = new Set<number>();
    const order = values.map((image, i) => {
        const index = original[i] === image && !used.has(i) ? i : original.findIndex((item, j) => !used.has(j) && item === image);
        used.add(index);
        return index + 1;
    });
    return record(trace, field, order);
}

export function recordForm(trace: ImageDispatch, form: FormData) {
    const field = form.has("image[]") ? "image[]" : "image";
    const order = form.getAll(field).map((file) => typeof file === "string" ? 0 : Number(/^reference-(\d+)\./.exec(file.name)?.[1]));
    return record(trace, field, order);
}

export function recordParts(trace: ImageDispatch, field: "inlineData" | "image_url", parts: Array<Record<string, unknown>> | string) {
    const images = typeof parts === "string" ? [] : parts.filter((part) => part[field] || part.type === field);
    return record(trace, field, images.map((_, i) => i + 1));
}

export function summarizeDispatch(trace?: ImageDispatch): ImageDispatch | undefined {
    if (!trace) return;
    return {
        ...newDispatch(trace.requestId, trace.received, trace),
        loaded: trace.loaded,
        attempts: trace.attempts.map(({ field, order, status, at }) => ({ field, order: order.slice(), status, at })),
    };
}
