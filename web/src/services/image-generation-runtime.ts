import { nanoid } from "nanoid";
import { PreparationFailure } from "./image-preparation";
import localforage from "localforage";

import { requestEdit, requestGeneration } from "@/services/api/image";
import { settleWithConcurrency } from "@/lib/async-pool";
import { friendlyErrorMessage, isImageSubmissionUnconfirmed } from "@/lib/friendly-error";
import { getDataUrlByteSize, readImageMeta } from "@/lib/image-utils";
import { archiveDeferredServerJob, cancelServerJob, fetchServerJob, retryServerJob, waitForServerJob, type ServerJob, type ServerJobImage, type ServerJobProgress } from "@/services/server-api";
import { PUBLIC_MODE } from "@/constant/runtime-config";
import { resolveImageUrl } from "@/services/image-storage";
import type { AiConfig } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import type { ReferenceImage } from "@/types/image";

export type GeneratedImage = {
    id: string;
    serverJobId?: string;
    dataUrl: string;
    storageKey?: string;
    thumbnailKey?: string;
    thumbnailUrl?: string;
    durationMs: number;
    width: number;
    height: number;
    bytes: number;
    mimeType?: string;
    persisted?: boolean;
    archiveError?: string;
    /** Promoting an available original into the library is separate from recovering a temporary file. */
    assetSave?: "saving" | "failed";
    expiresAt?: string;
};

export type GenerationResult = {
    /** Foreground cues belong only to the current run, never to restored tasks or history. */
    live?: { acceptedAt?: number; completedAt?: number };
    progress?: ServerJobProgress;
    id: string;
    status: "pending" | "success" | "failed" | "canceled";
    startedAt?: number;
    cancelRequested?: boolean;
    cancelError?: string;
    image?: GeneratedImage;
    error?: string;
    serverJobId?: string;
    idempotencyKey?: string;
    retryOfServerJobId?: string;
    unprepared?: number[];
};

export type ImageGenerationSnapshot = {
    text: string;
    config: AiConfig;
    references: ReferenceImage[];
    mask?: ReferenceImage;
};

export type ImageGenerationJob = {
    id: string;
    prompt: string;
    references: ReferenceImage[];
    status: "running" | "succeeded" | "failed" | "canceled";
    results: GenerationResult[];
    startedAt: number;
    elapsedMs: number;
    successCount: number;
    failCount: number;
    error?: string;
    snapshot?: ImageGenerationSnapshot;
    slotConcurrency?: number;
    concurrencyLimit?: number;
};

export type ImageGenerationCompletion = {
    successImages: GeneratedImage[];
    serverJobIds?: string[];
    successCount: number;
    failCount: number;
    canceledCount?: number;
    error?: string;
    durationMs: number;
};

type CompletionHandler = (completion: ImageGenerationCompletion) => void | Promise<void>;
type ClientBatch = { batchId: string; slot: number; slots: number };
type SlotRunner = (
    snapshot: ImageGenerationSnapshot,
    index: number,
    onServerJobCreated?: (jobId: string) => void,
    expectedUserId?: string,
    idempotencyKey?: string,
    onServerJobArchived?: (job: ServerJob) => void,
    signal?: AbortSignal,
    onProgress?: (progress: ServerJobProgress) => void,
    clientBatch?: ClientBatch,
) => Promise<GeneratedImage>;

let jobs: ImageGenerationJob[] = [];
let selectedJobId: string | null = null;
let selectionVersion = 0;
const controllers = new Map<string, AbortController>();
const cancellations = new Map<string, Promise<void>>();
const archiveRuns = new Map<string, Promise<GeneratedImage | null>>();
const archiveQueues: Promise<unknown>[] = [Promise.resolve(), Promise.resolve()];
let nextArchiveQueue = 0;
let archiveSession = new AbortController();
const activeSlots = new Set<string>();
const slotWaiters = new Set<() => void>();
const listeners = new Set<() => void>();
const runtimeStore = localforage.createInstance({ name: "infinite-canvas", storeName: "generation_runtime" });
const RUNTIME_JOB_KEY = "active-image-job:v1";
const RUNTIME_JOB_KEY_PREFIX = "active-image-job:v2:";
const RUNTIME_JOBS_KEY_PREFIX = "image-jobs:v3:";
const RECENT_COMPLETED_JOB_LIMIT = 20;
let runtimeOwnerUserId = PUBLIC_MODE ? useUserStore.getState().user?.id || "" : "local";
let hydrationStarted = false;
let hydrationVersion = 0;
let runtimePersistence = Promise.resolve();
let hydrationPromise = Promise.resolve();

export function prepareImageGenerationRuntimeForUser(userId: string) {
    const nextOwnerUserId = PUBLIC_MODE ? userId.trim() : "local";
    if (runtimeOwnerUserId === nextOwnerUserId) return;
    runtimeOwnerUserId = nextOwnerUserId;
    hydrationVersion += 1;
    hydrationStarted = false;
    jobs = [];
    selectedJobId = null;
    selectionVersion += 1;
    // Disconnect local polling only; server jobs remain recoverable for their original account.
    controllers.forEach((controller) => controller.abort());
    controllers.clear();
    cancellations.clear();
    archiveSession.abort();
    archiveSession = new AbortController();
    archiveRuns.clear();
    activeSlots.clear();
    wakeSlotWaiters();
    emit();
    hydrateRuntime();
}

export function subscribeImageGeneration(listener: () => void) {
    hydrateRuntime();
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function getImageGenerationSnapshot() {
    hydrateRuntime();
    return jobs.find((job) => job.id === selectedJobId) || null;
}

export function getImageGenerationJobsSnapshot() {
    hydrateRuntime();
    return jobs;
}

export function selectImageGenerationJob(id: string | null) {
    if (id && !jobs.some((job) => job.id === id)) return;
    selectedJobId = id;
    selectionVersion += 1;
    emit();
    void persistCurrentJob();
}

export function startImageGeneration(snapshot: ImageGenerationSnapshot, count: number, onComplete?: CompletionHandler, slotRunner: SlotRunner = requestImageSlot, slotConcurrency = count, concurrencyLimit = 10) {
    if (!Number.isInteger(count) || count < 1 || count > 10) return null;
    snapshot = structuredClone(snapshot);

    const startedAt = Date.now();
    const normalizedSlotConcurrency = Math.max(1, Math.min(count, Math.floor(slotConcurrency) || 1));
    const job: ImageGenerationJob = {
        id: nanoid(),
        prompt: snapshot.text,
        references: [...snapshot.references],
        status: "running",
        results: Array.from({ length: count }, () => ({ id: nanoid(), status: "pending", idempotencyKey: nanoid() })),
        startedAt,
        elapsedMs: 0,
        successCount: 0,
        failCount: 0,
        snapshot,
        slotConcurrency: normalizedSlotConcurrency,
        concurrencyLimit: Math.max(1, Math.floor(concurrencyLimit) || 1),
    };
    jobs = [...jobs, job];
    selectedJobId = job.id;
    selectionVersion += 1;
    emit();
    persistCurrentJob();

    void runGeneration(job.id, snapshot, onComplete, slotRunner, runtimeOwnerUserId, hydrationVersion, normalizedSlotConcurrency);
    return job.id;
}

export async function retryImageGeneration(index: number, snapshot: ImageGenerationSnapshot) {
    const job = getImageGenerationSnapshot();
    if (!job || job.status === "running" || !["failed", "canceled"].includes(job.results[index]?.status)) return null;
    const ownerUserId = runtimeOwnerUserId;
    const ownerVersion = hydrationVersion;
    const previous = job.results[index];
    if (isImageSubmissionUnconfirmed(previous.error)) return null;
    // A lost submission response may already have created a paid job. Replay its key to recover it.
    const idempotencyKey = previous.status === "failed" && !previous.serverJobId ? previous.idempotencyKey || nanoid() : nanoid();

    updateJob(job.id, { status: "running", error: undefined });
    updateResult(job.id, index, {
        status: "pending",
        error: undefined,
        image: undefined,
        startedAt: undefined,
        live: undefined,
        progress: undefined,
        cancelRequested: false,
        cancelError: undefined,
        idempotencyKey,
        unprepared: undefined,
        retryOfServerJobId: job.results[index].serverJobId || job.results[index].retryOfServerJobId,
        serverJobId: undefined,
    });
    try {
        const image = await runGenerationSlot(job.id, index, snapshot, requestImageSlot, ownerUserId);
        return runtimeOwnerUserId === ownerUserId && hydrationVersion === ownerVersion ? image : null;
    } catch {
        return null;
    } finally {
        if (runtimeOwnerUserId === ownerUserId && hydrationVersion === ownerVersion) finishJob(job.id);
    }
}

export function clearImageGenerationJob() {
    const currentJob = getImageGenerationSnapshot();
    if (currentJob?.status === "running") return false;
    jobs = jobs.filter((job) => job.id !== selectedJobId);
    selectImageGenerationJob(null);
    return true;
}

/** Remove only completed runtime entries; image assets and generation history are untouched. */
export function removeCompletedImageGenerationJobs(jobId?: string) {
    const remaining = jobs.filter((job) => job.status === "running" || (jobId !== undefined && job.id !== jobId));
    const removedCount = jobs.length - remaining.length;
    if (!removedCount) return 0;
    jobs = remaining;
    const nextSelectedId = selectedJobId && !jobs.some((job) => job.id === selectedJobId) ? jobs.at(-1)?.id || null : selectedJobId;
    selectImageGenerationJob(nextSelectedId);
    return removedCount;
}

/** Confirm server cancellation before stopping polling; a failed cancellation leaves the task recoverable. */
export async function cancelImageGeneration(jobId: string, index?: number) {
    const job = jobs.find((item) => item.id === jobId);
    if (!job) return;
    const settled = await Promise.allSettled(job.results.map((result, slotIndex) => (result.status === "pending" && (index === undefined || index === slotIndex) ? cancelSlot(jobId, slotIndex) : Promise.resolve())));
    const failed = settled.find((item): item is PromiseRejectedResult => item.status === "rejected");
    if (failed) throw failed.reason;
}

function cancelSlot(jobId: string, index: number): Promise<void> {
    const result = jobs.find((job) => job.id === jobId)?.results[index];
    if (!result || result.status !== "pending") return Promise.resolve();
    const owner = runtimeOwnerUserId;
    const version = hydrationVersion;
    const key = JSON.stringify([owner, version, result.id]);
    const existing = cancellations.get(key);
    if (existing) return existing;
    updateResult(jobId, index, { cancelRequested: true, cancelError: undefined });
    const controller = controllers.get(result.id);
    if (!PUBLIC_MODE || (!result.startedAt && !result.serverJobId)) {
        updateResult(jobId, index, { status: "canceled", cancelRequested: false });
        controller?.abort();
        wakeSlotWaiters();
        return Promise.resolve();
    }
    // Submission may still be returning its ID. onJobCreated will perform the cancellation.
    if (!result.serverJobId) return Promise.resolve();
    const operation = cancelServerJob(result.serverJobId, owner)
        .then(({ job }) => {
            if (owner !== runtimeOwnerUserId || version !== hydrationVersion) return;
            const current = jobs.find((item) => item.id === jobId)?.results[index];
            if (current?.status !== "pending") return;
            if (job.status === "canceled") {
                updateResult(jobId, index, { status: "canceled", cancelRequested: false });
                controller?.abort();
            } else if (job.status === "succeeded" || job.status === "failed") {
                updateResult(jobId, index, { cancelRequested: false });
            } else {
                throw new Error("服务端尚未取消任务，请稍后重试");
            }
        })
        .catch((error) => {
            if (owner === runtimeOwnerUserId && version === hydrationVersion) updateResult(jobId, index, { cancelRequested: false, cancelError: `取消失败：${friendlyErrorMessage(error)}，任务仍在继续` });
            throw error;
        })
        .finally(() => {
            if (cancellations.get(key) === operation) cancellations.delete(key);
        });
    cancellations.set(key, operation);
    return operation;
}

/** Replace a temporary upstream URL after the final image file has been persisted. */
export function replaceImageGenerationResult(image: GeneratedImage) {
    let replaced = false;
    jobs = jobs.map((job) => ({
        ...job,
        results: job.results.map((result) => {
            if (result.image?.id !== image.id) return result;
            if (result.image.persisted !== false && image.persisted === false) return result;
            if (result.image.storageKey && !image.storageKey) return result;
            replaced = true;
            return { ...result, image };
        }),
    }));
    if (!replaced) return false;
    emit();
    persistCurrentJob();
    return true;
}

/** Reconcile/save an existing result only; never submit another generation. */
export function retryImageGenerationArchive(image: GeneratedImage, expectedUserId = runtimeOwnerUserId): Promise<GeneratedImage | null> {
    if (expectedUserId !== runtimeOwnerUserId) return Promise.resolve(null);
    if (!PUBLIC_MODE || image.persisted !== false) return Promise.resolve(image);
    const version = hydrationVersion;
    const signal = archiveSession.signal;
    const isCurrent = () => expectedUserId === runtimeOwnerUserId && version === hydrationVersion && !signal.aborted;
    const key = JSON.stringify([expectedUserId, version, image.serverJobId, image.id]);
    const existing = archiveRuns.get(key);
    if (existing) return existing;
    const queue = nextArchiveQueue++ % archiveQueues.length;
    const currentSavedImage = () => jobs.flatMap((job) => job.results).find((result) => result.image?.id === image.id && result.image.persisted !== false)?.image;
    const operation = archiveQueues[queue].then(async () => {
        if (!isCurrent()) return null;
        const saved = currentSavedImage();
        if (saved) return saved;
        replaceImageGenerationResult({ ...image, archiveError: undefined });
        try {
            if (!image.serverJobId) throw new Error("缺少原任务编号，无法保存图片");
            const { job } = await abortableResult(fetchServerJob(image.serverJobId, expectedUserId, signal), signal);
            if (job.status !== "succeeded") throw new Error("原任务尚未生成成功，请稍后重试保存");
            const archived = job.result?.images.some((item) => item.persisted === false)
                ? await abortableResult(archiveDeferredServerJob(job, expectedUserId, signal), signal)
                : job;
            const serverImage = archived.result?.images.find((item) => item.id === image.id);
            if (!serverImage || serverImage.persisted === false) throw new Error("图片尚未保存，请重试保存");
            const next = await generatedImageFromServerImage(serverImage, archived.id, archived.result?.durationMs);
            if (!isCurrent()) return null;
            // Another completion callback may already have promoted the result to a library asset.
            const result = currentSavedImage() || next;
            replaceImageGenerationResult(result);
            return result;
        } catch (error) {
            if (!isCurrent()) return null;
            const result = currentSavedImage() || { ...image, archiveError: friendlyErrorMessage(error) };
            replaceImageGenerationResult(result);
            return result;
        }
    }).finally(() => {
        if (archiveRuns.get(key) === operation) archiveRuns.delete(key);
    });
    archiveQueues[queue] = operation;
    archiveRuns.set(key, operation);
    return operation;
}

async function runGeneration(jobId: string, snapshot: ImageGenerationSnapshot, onComplete: CompletionHandler | undefined, slotRunner: SlotRunner, ownerUserId: string, ownerVersion: number, slotConcurrency: number, restoring = false) {
    const job = jobs.find((item) => item.id === jobId);
    if (!job) return;

    await settleWithConcurrency(job.results, slotConcurrency, (_result, index) => {
        if (runtimeOwnerUserId !== ownerUserId || hydrationVersion !== ownerVersion) throw new DOMException("Aborted", "AbortError");
        const current = jobs.find((item) => item.id === jobId)?.results[index];
        return current?.status === "pending" ? runGenerationSlot(jobId, index, snapshot, slotRunner, ownerUserId, restoring) : Promise.resolve(current?.image);
    });

    if (runtimeOwnerUserId !== ownerUserId || hydrationVersion !== ownerVersion) return;
    const completion = finishJob(jobId);

    try {
        if (completion) await onComplete?.(completion);
    } catch {
        // Persisting a completed result must not turn a successful generation into a failed task.
    }
}

function finishJob(jobId: string): ImageGenerationCompletion | undefined {
    const job = jobs.find((item) => item.id === jobId);
    if (!job) return;
    const successImages = job.results.flatMap((result) => (result.status === "success" && result.image ? [result.image] : []));
    const successCount = successImages.length;
    const failCount = job.results.filter((result) => result.status === "failed").length;
    const canceledCount = job.results.filter((result) => result.status === "canceled").length;
    // A single ambiguous submission makes retrying or promising a group refund unsafe.
    const error = job.results.find((result) => result.status === "failed" && isImageSubmissionUnconfirmed(result.error))?.error
        || job.results.find((result) => result.status === "failed")?.error;
    const durationMs = Date.now() - job.startedAt;
    const serverJobIds = [...new Set(job.results.flatMap((result) => result.serverJobId ? [result.serverJobId] : []))];
    updateJob(jobId, { status: successCount ? "succeeded" : failCount ? "failed" : "canceled", successCount, failCount, elapsedMs: durationMs, error });
    wakeSlotWaiters();
    return { successImages, serverJobIds, successCount, failCount, canceledCount, error, durationMs };
}

async function runGenerationSlot(jobId: string, index: number, snapshot: ImageGenerationSnapshot, slotRunner: SlotRunner = requestImageSlot, expectedUserId = runtimeOwnerUserId, restoring = false) {
    const results = jobs.find((job) => job.id === jobId)?.results;
    const currentResult = results?.[index];
    if (!results || !currentResult || currentResult.status !== "pending") throw new DOMException("Aborted", "AbortError");
    const controller = new AbortController();
    const { signal } = controller;
    controllers.set(currentResult.id, controller);
    const ownerVersion = hydrationVersion;
    const isCurrent = () => runtimeOwnerUserId === expectedUserId && hydrationVersion === ownerVersion;
    try {
        await acquireSlot(currentResult.id, signal, isCurrent);
        signal.throwIfAborted();
        if (!isCurrent()) throw new DOMException("Aborted", "AbortError");
        const existingServerJobId = currentResult?.serverJobId;
        const idempotencyKey = currentResult?.idempotencyKey || nanoid();
        if (!currentResult?.idempotencyKey) updateResult(jobId, index, { idempotencyKey });
        updateResult(jobId, index, { startedAt: currentResult.startedAt || Date.now(), progress: PUBLIC_MODE && !existingServerJobId ? { jobId: "", phase: "submitting", reconnecting: false } : currentResult.progress });
        await persistCurrentJob();
        signal.throwIfAborted();
        if (!isCurrent()) throw new DOMException("Aborted", "AbortError");
        let serverJobId = existingServerJobId;
        let archivedImage: GeneratedImage | undefined;
        const onServerJobArchived = (archivedJob: ServerJob) => {
            const serverImage = archivedJob.result?.images[0];
            if (!serverImage) return;
            void generatedImageFromServerImage(serverImage, archivedJob.id, archivedJob.result?.durationMs).then((image) => {
                archivedImage = image;
                if (!isCurrent()) return;
                const current = jobs.find((job) => job.id === jobId)?.results[index];
                if (current?.serverJobId === archivedJob.id && current.status === "success") updateResult(jobId, index, { image });
            });
        };
        const onCreated = (createdJobId: string) => {
            if (!isCurrent()) return;
            serverJobId = createdJobId;
            updateResult(jobId, index, { serverJobId: createdJobId });
            if (jobs.find((job) => job.id === jobId)?.results[index]?.cancelRequested) void cancelSlot(jobId, index).catch(() => undefined);
        };
        if (existingServerJobId) onCreated(existingServerJobId);
        const onProgress = (progress: ServerJobProgress) => {
            if (!isCurrent() || signal.aborted) return;
            const current = jobs.find((job) => job.id === jobId)?.results[index];
            if (current?.status !== "pending" || current.id !== currentResult.id || current.serverJobId !== progress.jobId) return;
            if (JSON.stringify(current.progress) === JSON.stringify(progress)) return;
            const accepted = !restoring && !current.live && !current.cancelRequested && progress.jobId &&
                progress.phase === "waiting_upstream" && !progress.reconnecting && !progress.previewImage;
            updateResult(jobId, index, {
                progress,
                ...(accepted ? { live: { acceptedAt: typeof document === "undefined" || document.hidden ? 0 : Date.now() } } : {}),
            });
        };
        const request = existingServerJobId
            ? restoreServerImage(existingServerJobId, expectedUserId, onServerJobArchived, signal, onProgress)
            : currentResult.retryOfServerJobId && PUBLIC_MODE
              ? retryServerImage(currentResult.retryOfServerJobId, idempotencyKey, expectedUserId, onCreated, onServerJobArchived, signal, onProgress)
              : slotRunner(snapshot, index, onCreated, expectedUserId, idempotencyKey, onServerJobArchived, signal, onProgress, { batchId: jobId, slot: index + 1, slots: results.length });
        const nextImage = await abortableResult(Promise.resolve(request), signal);
        signal.throwIfAborted();
        if (!isCurrent()) throw new DOMException("Aborted", "AbortError");
        const persistedImage = archivedImage || (serverJobId ? { ...nextImage, serverJobId } : nextImage);
        updateResult(jobId, index, {
            status: "success", image: persistedImage, cancelRequested: false, cancelError: undefined,
            live: restoring || typeof document === "undefined" || document.hidden ? undefined : { completedAt: Date.now() },
        });
        if (persistedImage.persisted === false) void retryImageGenerationArchive(persistedImage, expectedUserId);
        return persistedImage;
    } catch (error) {
        if (isCurrent())
            updateResult(jobId, index, { status: signal.aborted || (error instanceof DOMException && error.name === "AbortError") ? "canceled" : "failed", error: signal.aborted ? undefined : friendlyErrorMessage(error), unprepared: !signal.aborted && error instanceof PreparationFailure ? error.failed : undefined, cancelRequested: false });
        throw error;
    } finally {
        if (controllers.get(currentResult.id) === controller) {
            controllers.delete(currentResult.id);
            activeSlots.delete(currentResult.id);
            wakeSlotWaiters();
        }
    }
}

async function requestImageSlot(snapshot: ImageGenerationSnapshot, _index?: number, onServerJobCreated?: (jobId: string) => void, expectedUserId?: string, idempotencyKey?: string, onServerJobArchived?: (job: ServerJob) => void, signal?: AbortSignal, onProgress?: (progress: ServerJobProgress) => void, clientBatch?: ClientBatch) {
    const itemStartedAt = Date.now();
    const options = { signal, onProgress, clientBatch, cancelOnAbort: false, onJobCreated: onServerJobCreated, onJobArchived: onServerJobArchived, source: { route: "/image", label: "生图工作台" }, expectedUserId, idempotencyKey, preserveOutsideMask: Boolean(snapshot.mask) };
    const result = snapshot.references.length ? await requestEdit(snapshot.config, snapshot.text, snapshot.references, snapshot.mask, options) : await requestGeneration(snapshot.config, snapshot.text, options);
    const image = result[0];
    if (!image) throw new Error("接口没有返回图片");
    const meta = await resolveGeneratedImageMeta(image);
    return {
        id: image.id,
        dataUrl: image.dataUrl,
        durationMs: image.durationMs || Date.now() - itemStartedAt,
        width: meta.width,
        height: meta.height,
        bytes: image.bytes || getDataUrlByteSize(image.dataUrl),
        mimeType: image.mimeType || meta.mimeType,
        persisted: image.persisted,
        expiresAt: image.expiresAt,
    };
}

function updateResult(jobId: string, index: number, next: Partial<GenerationResult>) {
    if (next.status && next.status !== "pending") next = { ...next, progress: undefined };
    const job = jobs.find((item) => item.id === jobId);
    if (!job) return;
    updateJob(jobId, { results: job.results.map((item, itemIndex) => (itemIndex === index ? { ...item, ...next } : item)) });
}

function updateJob(jobId: string, next: Partial<ImageGenerationJob>) {
    jobs = jobs.map((job) => (job.id === jobId ? { ...job, ...next } : job));
    if (next.status && next.status !== "running") trimCompletedJobs();
    emit();
    persistCurrentJob();
}

function trimCompletedJobs() {
    const recent = new Set(
        jobs
            .filter((job) => job.status !== "running")
            .slice(-RECENT_COMPLETED_JOB_LIMIT)
            .map((job) => job.id),
    );
    jobs = jobs.filter((job) => job.status === "running" || job.id === selectedJobId || recent.has(job.id));
}

function wakeSlotWaiters() {
    [...slotWaiters].forEach((wake) => wake());
}

function acquireSlot(id: string, signal: AbortSignal, isCurrent: () => boolean) {
    return new Promise<void>((resolve, reject) => {
        const cleanup = () => {
            slotWaiters.delete(check);
            signal.removeEventListener("abort", check);
        };
        const check = () => {
            if (signal.aborted || !isCurrent()) {
                cleanup();
                reject(new DOMException("Aborted", "AbortError"));
                return;
            }
            const limit = Math.min(10, ...jobs.filter((job) => job.status === "running").map((job) => job.concurrencyLimit || 10));
            if (activeSlots.size >= limit) return;
            cleanup();
            activeSlots.add(id);
            resolve();
        };
        slotWaiters.add(check);
        signal.addEventListener("abort", check, { once: true });
        check();
    });
}

function abortableResult<T>(request: Promise<T>, signal: AbortSignal) {
    return new Promise<T>((resolve, reject) => {
        const abort = () => reject(new DOMException("Aborted", "AbortError"));
        signal.addEventListener("abort", abort, { once: true });
        request.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
        if (signal.aborted) abort();
    });
}

function emit() {
    listeners.forEach((listener) => listener());
}

async function restoreServerImage(serverJobId: string, expectedUserId: string, onServerJobArchived?: (job: ServerJob) => void, signal?: AbortSignal, onProgress?: (progress: ServerJobProgress) => void) {
    const job = await waitForServerJob(serverJobId, { expectedUserId, signal, onProgress });
    if (job.result?.recoveryPending) {
        void archiveDeferredServerJob(job, expectedUserId)
            .then((archived) => onServerJobArchived?.(archived))
            .catch(() => undefined);
    }
    const image = job.result?.images[0];
    if (!image) throw new Error(job.error || "任务没有返回图片");
    return generatedImageFromServerImage(image, serverJobId, job.result?.durationMs);
}

export async function generatedImageFromServerImage(image: ServerJobImage, serverJobId: string, fallbackDurationMs = 0): Promise<GeneratedImage> {
    const dataUrl = image.persisted === false ? image.recoveryUrl || image.dataUrl : image.dataUrl;
    const meta = await resolveGeneratedImageMeta({ ...image, dataUrl });
    return {
        id: image.id,
        serverJobId,
        dataUrl,
        durationMs: image.durationMs || fallbackDurationMs,
        width: meta.width,
        height: meta.height,
        bytes: image.bytes || getDataUrlByteSize(image.dataUrl),
        mimeType: image.mimeType,
        persisted: image.persisted,
        expiresAt: image.expiresAt,
    };
}

async function retryServerImage(serverJobId: string, idempotencyKey: string, expectedUserId: string, onServerJobCreated: (jobId: string) => void, onServerJobArchived?: (job: ServerJob) => void, signal?: AbortSignal, onProgress?: (progress: ServerJobProgress) => void) {
    const { job } = await retryServerJob(serverJobId, expectedUserId, idempotencyKey);
    onServerJobCreated(job.id);
    return restoreServerImage(job.id, expectedUserId, onServerJobArchived, signal, onProgress);
}

async function resolveGeneratedImageMeta(image: { dataUrl: string; width?: number; height?: number; mimeType?: string }) {
    if (Number.isSafeInteger(image.width) && Number.isSafeInteger(image.height) && (image.width || 0) > 0 && (image.height || 0) > 0) {
        return { width: image.width!, height: image.height!, mimeType: image.mimeType || "image/png" };
    }
    return readImageMeta(image.dataUrl);
}

function hydrateRuntime() {
    if (hydrationStarted || typeof window === "undefined" || !runtimeOwnerUserId) return;
    hydrationStarted = true;
    const ownerUserId = runtimeOwnerUserId;
    const version = hydrationVersion;
    const initialSelectionVersion = selectionVersion;
    hydrationPromise = loadPersistedImageGenerationJobs(runtimeStore, ownerUserId)
        .then(async (saved) => {
            if (version !== hydrationVersion || ownerUserId !== runtimeOwnerUserId || !saved) return;
            const restored = await Promise.all(saved.jobs.filter((job) => !jobs.some((item) => item.id === job.id)).map(async (job) => PUBLIC_MODE ? job : {
                ...job,
                references: await Promise.all(job.references.map(restoreStoredImage)),
                snapshot: job.snapshot ? {
                    ...job.snapshot,
                    references: await Promise.all(job.snapshot.references.map(restoreStoredImage)),
                    mask: job.snapshot.mask ? await restoreStoredImage(job.snapshot.mask) : undefined,
                } : undefined,
                results: await Promise.all(job.results.map(async (result) => result.image ? { ...result, image: await restoreStoredImage(result.image) } : result)),
            }));
            if (version !== hydrationVersion || ownerUserId !== runtimeOwnerUserId) return;
            jobs = [...restored, ...jobs];
            if (initialSelectionVersion === selectionVersion) selectedJobId = saved.selectedJobId;
            trimCompletedJobs();
            emit();
            for (const job of restored) {
                for (const result of job.results) {
                    if (result.status === "success" && result.image?.persisted === false) {
                        void retryImageGenerationArchive({ ...result.image, serverJobId: result.image.serverJobId || result.serverJobId }, ownerUserId);
                    }
                }
                if (job.status !== "running" || !job.snapshot) continue;
                void runGeneration(job.id, job.snapshot, undefined, requestImageSlot, ownerUserId, version, job.slotConcurrency || job.results.length, true);
            }
        })
        .catch(() => undefined);
}

async function restoreStoredImage<T extends { dataUrl: string; storageKey?: string; thumbnailKey?: string; thumbnailUrl?: string }>(image: T): Promise<T> {
    const dataUrl = await resolveImageUrl(image.storageKey, image.dataUrl);
    return { ...image, dataUrl, thumbnailUrl: await resolveImageUrl(image.thumbnailKey, image.thumbnailUrl || dataUrl) };
}

async function persistCurrentJob() {
    if (typeof window === "undefined" || !runtimeOwnerUserId) return;
    const ownerUserId = runtimeOwnerUserId;
    const version = hydrationVersion;
    await hydrationPromise;
    if (ownerUserId !== runtimeOwnerUserId || version !== hydrationVersion) return;
    const persisted = {
        selectedJobId,
        jobs: jobs.map(
            (job): ImageGenerationJob => ({
                ...job,
                results: job.results.map(({ live: _cue, ...result }) =>
                    result.image?.assetSave === "saving"
                        ? { ...result, image: { ...result.image, assetSave: "failed" as const } }
                        : result,
                ),
                references: job.references.map(stripReferenceData),
                snapshot: job.snapshot
                    ? {
                          ...job.snapshot,
                          references: job.snapshot.references.map(stripReferenceData),
                          mask: job.snapshot.mask ? stripReferenceData(job.snapshot.mask) : undefined,
                          config: {
                              ...job.snapshot.config,
                              apiKey: "",
                              channels: job.snapshot.config.channels?.map((channel) => ({ ...channel, apiKey: "" })) || [],
                          },
                      }
                    : undefined,
            }),
        ),
    };
    const operation = runtimePersistence.then(() => runtimeStore.setItem(`${RUNTIME_JOBS_KEY_PREFIX}${encodeURIComponent(ownerUserId)}`, persisted).then(() => undefined));
    runtimePersistence = operation.catch(() => undefined);
    return runtimePersistence;
}

type ImageGenerationRuntimeStorage = {
    getItem: <T>(key: string) => Promise<T | null>;
    setItem: <T>(key: string, value: T) => Promise<T>;
    removeItem: (key: string) => Promise<void>;
};

export async function loadPersistedImageGenerationJobs(storage: ImageGenerationRuntimeStorage, ownerUserId: string, publicMode = PUBLIC_MODE) {
    const key = `${RUNTIME_JOBS_KEY_PREFIX}${encodeURIComponent(ownerUserId)}`;
    const saved = await storage.getItem<{ selectedJobId: string | null; jobs: ImageGenerationJob[] }>(key);
    if (saved) return saved;
    const legacy = await loadPersistedImageGenerationJob(storage, ownerUserId, publicMode);
    if (!legacy) return null;
    const migrated = { selectedJobId: legacy.id, jobs: [legacy] };
    await storage.setItem(key, migrated);
    return migrated;
}

export async function loadPersistedImageGenerationJob(storage: ImageGenerationRuntimeStorage, ownerUserId: string, publicMode = PUBLIC_MODE) {
    const currentKey = publicMode ? `${RUNTIME_JOB_KEY_PREFIX}${encodeURIComponent(ownerUserId)}` : RUNTIME_JOB_KEY;
    let saved = await storage.getItem<ImageGenerationJob>(currentKey);
    if (saved || !publicMode) return saved;

    const legacy = await storage.getItem<ImageGenerationJob>(RUNTIME_JOB_KEY);
    if (!legacy) return null;
    await storage.setItem(currentKey, legacy);
    await storage.removeItem(RUNTIME_JOB_KEY);
    saved = legacy;
    return saved;
}

function stripReferenceData(reference: ReferenceImage): ReferenceImage {
    return reference.storageKey ? { ...reference, dataUrl: "" } : reference;
}
