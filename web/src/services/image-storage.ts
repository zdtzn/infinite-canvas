import localforage from "localforage";
import { imageRecipeStore } from "./image-recipes";

import { nanoid } from "nanoid";
import { PUBLIC_MODE } from "@/constant/runtime-config";
import { readImageMeta } from "@/lib/image-utils";
import { deleteServerAsset, fetchServerAssetBlob, fetchServerResource, promoteServerJobAsset, uploadServerAsset } from "@/services/server-api";
import { assertImageUploadAllowed, assertStorageQuotaAvailable } from "@/services/upload-policy";
import { useUserStore } from "@/stores/use-user-store";
import { mergeImageEditPixels } from "../../../shared/image-edit-pixels";

export type UploadedImage = {
    url: string;
    storageKey: string;
    width: number;
    height: number;
    bytes: number;
    mimeType: string;
    thumbnailUrl?: string;
    thumbnailKey?: string;
};

export type ImageOutputFormat = "auto" | "png" | "jpeg" | "webp";

type ImageUploadMeta = {
    width: number;
    height: number;
    mimeType?: string;
};

type UploadImageOptions = {
    outputFormat?: string;
    imageMeta?: ImageUploadMeta;
    dimensions?: { width: number; height: number };
    createThumbnail?: boolean;
    thumbnailMaxEdge?: number;
    previewUrl?: string;
    expectedUserId?: string;
    signal?: AbortSignal;
};

const store = localforage.createInstance({ name: "infinite-canvas", storeName: "image_files" });
const imageLogStore = localforage.createInstance({ name: "infinite-canvas", storeName: "image_generation_logs" });
const videoLogStore = localforage.createInstance({ name: "infinite-canvas", storeName: "video_generation_logs" });
const objectUrls = new Map<string, string>();
const promotedJobImages = new Map<string, Promise<UploadedImage>>();

export async function uploadImage(input: string | Blob, options?: UploadImageOptions): Promise<UploadedImage> {
    const signal = options?.signal;
    signal?.throwIfAborted();
    const expectedUserId = options?.expectedUserId ?? useUserStore.getState().user?.id ?? "";
    if (PUBLIC_MODE && typeof input === "string" && canPromoteServerJobImage(input, options?.outputFormat)) {
        // A cancelable caller must not cancel another caller's shared promotion.
        if (signal) return promoteJobImage(input, expectedUserId, options);
        const thumbnailMode = options?.createThumbnail === false ? "none" : String(options?.thumbnailMaxEdge || 512);
        const promotionKey = `${expectedUserId}:${input}:${thumbnailMode}`;
        const existing = promotedJobImages.get(promotionKey);
        if (existing) return existing;
        const pending = promoteJobImage(input, expectedUserId, options);
        promotedJobImages.set(promotionKey, pending);
        try {
            return await pending;
        } finally {
            if (promotedJobImages.get(promotionKey) === pending) promotedJobImages.delete(promotionKey);
        }
    }

    const blob = await convertImageOutput(input, options?.outputFormat, expectedUserId, signal);
    signal?.throwIfAborted();
    const suppliedMeta = options?.imageMeta || options?.dimensions;
    const meta: ImageUploadMeta = validDimensions(suppliedMeta) ? { ...suppliedMeta, mimeType: options?.imageMeta?.mimeType || blob.type } : await readBlobMeta(blob);
    signal?.throwIfAborted();
    const mimeType = blob.type || meta.mimeType || "image/png";
    assertImageUploadAllowed({ bytes: blob.size, mimeType, width: meta.width, height: meta.height });
    const thumbnail = options?.createThumbnail === false ? null : await createThumbnail(blob, meta.width, meta.height, options?.thumbnailMaxEdge);
    signal?.throwIfAborted();
    if (PUBLIC_MODE) {
        const { asset } = await uploadServerAsset(blob, "image", undefined, expectedUserId, signal);
        signal?.throwIfAborted();
        const thumbnailAsset = thumbnail ? (await uploadServerAsset(thumbnail, "image", undefined, expectedUserId, signal)).asset : undefined;
        signal?.throwIfAborted();
        const url = options?.previewUrl ? rememberObjectUrl(asset.key, options.previewUrl) : asset.url;
        return { url, storageKey: asset.key, width: meta.width, height: meta.height, bytes: asset.bytes, mimeType: asset.mimeType, thumbnailKey: thumbnailAsset?.key, thumbnailUrl: thumbnailAsset?.url };
    }
    await assertStorageQuotaAvailable(blob.size);
    signal?.throwIfAborted();
    const storageKey = `image:${nanoid()}`;
    await store.setItem(storageKey, blob);
    signal?.throwIfAborted();
    const url = rememberObjectUrl(storageKey, options?.previewUrl || URL.createObjectURL(blob));
    const thumbnailKey = thumbnail ? `image:thumb:${nanoid()}` : undefined;
    if (thumbnail && thumbnailKey) {
        await store.setItem(thumbnailKey, thumbnail);
        signal?.throwIfAborted();
        rememberObjectUrl(thumbnailKey, URL.createObjectURL(thumbnail));
    }
    return { url, storageKey, width: meta.width, height: meta.height, bytes: blob.size, mimeType, thumbnailKey, thumbnailUrl: thumbnailKey ? objectUrls.get(thumbnailKey) : undefined };
}

export function canPromoteServerJobImage(input: string, outputFormat?: string) {
    if (!/^\/api\/job-files\/[^/?#]+\/[^/?#]+$/i.test(input)) return false;
    const targetMimeType = imageOutputFormatMimeType(outputFormat);
    if (!targetMimeType) return true;
    const extension = input.slice(input.lastIndexOf(".")).toLowerCase();
    const sourceMimeType = ({ ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" } as Record<string, string>)[extension];
    return sourceMimeType === targetMimeType;
}

async function promoteJobImage(sourceUrl: string, expectedUserId: string, options?: UploadImageOptions): Promise<UploadedImage> {
    const signal = options?.signal;
    signal?.throwIfAborted();
    const { asset, width, height } = await promoteServerJobAsset(sourceUrl, expectedUserId, signal);
    signal?.throwIfAborted();
    let sourceBlob: Blob | undefined;
    const meta = Number.isSafeInteger(width) && Number.isSafeInteger(height) && (width || 0) > 0 && (height || 0) > 0 ? { width: width!, height: height! } : await readBlobMeta((sourceBlob = await readImageBlob(sourceUrl, expectedUserId, { signal })));
    signal?.throwIfAborted();
    try {
        assertImageUploadAllowed({ bytes: asset.bytes, mimeType: asset.mimeType, width: meta.width, height: meta.height });
    } catch (error) {
        await deleteServerAsset(asset.key, expectedUserId).catch(() => undefined);
        throw error;
    }
    let thumbnailAsset: Awaited<ReturnType<typeof uploadServerAsset>>["asset"] | undefined;
    if (options?.createThumbnail !== false) {
        try {
            sourceBlob ||= await readImageBlob(sourceUrl, expectedUserId, { signal });
            const thumbnail = await createThumbnail(sourceBlob, meta.width, meta.height, options?.thumbnailMaxEdge);
            signal?.throwIfAborted();
            if (thumbnail) thumbnailAsset = (await uploadServerAsset(thumbnail, "image", undefined, expectedUserId, signal)).asset;
        } catch {
            // Thumbnail creation is an optimization and must not invalidate the original image.
        }
    }
    signal?.throwIfAborted();
    return {
        url: sourceUrl,
        storageKey: asset.key,
        width: meta.width,
        height: meta.height,
        bytes: asset.bytes,
        mimeType: asset.mimeType,
        thumbnailKey: thumbnailAsset?.key,
        thumbnailUrl: thumbnailAsset?.url,
    };
}

export type ReadImageBlobOptions = { signal?: AbortSignal; timeoutMs?: number };

export async function readImageBlob(input: string | Blob, expectedUserId = useUserStore.getState().user?.id || "", options: ReadImageBlobOptions = {}) {
    const controller = new AbortController();
    const abort = () => controller.abort(options.signal?.reason);
    options.signal?.addEventListener("abort", abort, { once: true });
    if (options.signal?.aborted) abort();
    const timeoutMs = options.timeoutMs ?? 30_000;
    const timer = setTimeout(() => controller.abort(new DOMException("读取图片超时，请重试", "TimeoutError")), Number.isFinite(timeoutMs) && timeoutMs >= 0 ? timeoutMs : 30_000);
    let rejectAbort: (() => void) | undefined;
    try {
        controller.signal.throwIfAborted();
        const cancelled = new Promise<never>((_, reject) => {
            rejectAbort = () => reject(controller.signal.reason);
            controller.signal.addEventListener("abort", rejectAbort, { once: true });
        });
        return await Promise.race([readImageBlobContent(input, expectedUserId, controller.signal), cancelled]);
    } finally {
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", abort);
        if (rejectAbort) controller.signal.removeEventListener("abort", rejectAbort);
    }
}

async function readImageBlobContent(input: string | Blob, expectedUserId: string, signal: AbortSignal) {
    const blob =
        typeof input === "string"
            ? /^data:/i.test(input)
                ? decodeDataUrl(input)
                : await fetchServerResource(input, { signal }, expectedUserId).then(async (response) => {
                      signal.throwIfAborted();
                      if (!response.ok) throw new Error(`读取图片失败（${response.status}）`);
                      return response.blob();
                  })
            : input;
    signal.throwIfAborted();
    if (!blob.size) throw new Error("读取图片失败：文件为空");
    const mimeType = await detectImageMimeType(blob);
    signal.throwIfAborted();
    if (mimeType) return blob.type === mimeType ? blob : new Blob([blob], { type: mimeType });
    if (blob.type.startsWith("image/")) return blob;
    throw new Error("读取图片失败：返回内容不是图片");
}

function decodeDataUrl(value: string) {
    const commaIndex = value.indexOf(",");
    if (commaIndex < 5) throw new Error("读取图片失败：Data URL 格式无效");
    const metadata = value.slice(5, commaIndex);
    const mimeType = metadata.split(";", 1)[0] || "application/octet-stream";
    const payload = value.slice(commaIndex + 1);

    try {
        if (!metadata.split(";").some((part) => part.toLowerCase() === "base64")) return new Blob([decodeURIComponent(payload)], { type: mimeType });
        const binary = atob(payload.replace(/\s/g, ""));
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
        return new Blob([bytes], { type: mimeType });
    } catch {
        throw new Error("读取图片失败：Data URL 无法解码");
    }
}

/** Encode a generated result locally when its gateway ignores output_format. */
export async function convertImageOutput(input: string | Blob, outputFormat?: string, expectedUserId = useUserStore.getState().user?.id || "", signal?: AbortSignal) {
    const blob = await readImageBlob(input, expectedUserId, { signal });
    const targetMimeType = imageOutputFormatMimeType(outputFormat);
    if (!targetMimeType || blob.type.toLowerCase() === targetMimeType) return blob;
    if (typeof document === "undefined") throw new Error("当前环境无法转换图片格式");

    const source = await loadCanvasSource(blob);
    try {
        const canvas = document.createElement("canvas");
        canvas.width = source.width;
        canvas.height = source.height;
        const context = canvas.getContext("2d", { alpha: targetMimeType !== "image/jpeg" });
        if (!context) throw new Error("当前浏览器无法转换图片格式");
        if (targetMimeType === "image/jpeg") {
            context.fillStyle = "#ffffff";
            context.fillRect(0, 0, canvas.width, canvas.height);
        }
        context.drawImage(source.image, 0, 0, canvas.width, canvas.height);
        const converted = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, targetMimeType, targetMimeType === "image/jpeg" ? 0.92 : undefined));
        if (!converted || converted.type.toLowerCase() !== targetMimeType) throw new Error("当前浏览器不支持所选图片格式");
        return converted;
    } finally {
        source.dispose();
    }
}

export async function finalizeDirectImageEdit(original: string, mask: string, edited: string, expectedUserId?: string, signal?: AbortSignal, preserveSourceTransparency = false) {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("当前浏览器无法保存局部编辑图片");
    try {
        const readLayer = async (url: string, kind: "original" | "mask" | "edited") => {
            const layer = await loadCanvasSource(await readImageBlob(url, expectedUserId, { signal }));
            try {
                signal?.throwIfAborted();
                if (kind === "original") {
                    canvas.width = layer.width;
                    canvas.height = layer.height;
                }
                if (kind === "mask" && (layer.width !== canvas.width || layer.height !== canvas.height)) throw new Error("选区蒙版和原图尺寸不一致");
                context.clearRect(0, 0, canvas.width, canvas.height);
                context.drawImage(layer.image, 0, 0, canvas.width, canvas.height);
                return context.getImageData(0, 0, canvas.width, canvas.height);
            } finally {
                layer.dispose();
            }
        };
        const source = await readLayer(original, "original");
        const selection = await readLayer(mask, "mask");
        const result = await readLayer(edited, "edited");
        mergeImageEditPixels(source.data, result.data, selection.data, 4, source.width, source.height, preserveSourceTransparency);
        context.putImageData(source, 0, 0);
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
        if (!blob) throw new Error("局部编辑图片无法保存");
        signal?.throwIfAborted();
        return { dataUrl: await blobToDataUrl(blob), width: source.width, height: source.height, bytes: blob.size, mimeType: blob.type };
    } finally {
        canvas.width = 1;
        canvas.height = 1;
    }
}

async function detectImageMimeType(blob: Blob) {
    const bytes = new Uint8Array(await blob.slice(0, 32).arrayBuffer());
    if (matches(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
    if (matches(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
    if (matches(bytes, [0x52, 0x49, 0x46, 0x46]) && matches(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
    const header = new TextDecoder().decode(bytes);
    if (header.slice(4, 8) === "ftyp" && (header.includes("avif") || header.includes("avis"))) return "image/avif";
    return "";
}

function imageOutputFormatMimeType(value?: string) {
    const format = String(value || "auto")
        .trim()
        .toLowerCase() as ImageOutputFormat;
    return ({ png: "image/png", jpeg: "image/jpeg", webp: "image/webp" } as Partial<Record<ImageOutputFormat, string>>)[format];
}

async function loadCanvasSource(blob: Blob): Promise<{ image: CanvasImageSource; width: number; height: number; dispose: () => void }> {
    if (typeof createImageBitmap === "function") {
        const bitmap = await createImageBitmap(blob);
        return { image: bitmap, width: bitmap.width, height: bitmap.height, dispose: () => bitmap.close() };
    }

    const objectUrl = URL.createObjectURL(blob);
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
        const element = new Image();
        element.onload = () => {
            element.onload = element.onerror = null;
            resolve(element);
        };
        element.onerror = () => {
            element.onload = element.onerror = null;
            URL.revokeObjectURL(objectUrl);
            reject(new Error("图片转换失败：无法解码图片"));
        };
        element.src = objectUrl;
    });
    return { image, width: image.naturalWidth, height: image.naturalHeight, dispose: () => URL.revokeObjectURL(objectUrl) };
}

function matches(bytes: Uint8Array, expected: number[], offset = 0) {
    return expected.every((value, index) => bytes[offset + index] === value);
}

export async function resolveImageUrl(storageKey?: string, fallback = "") {
    if (!storageKey) return fallback;
    if (PUBLIC_MODE) return publicImageAssetUrl(storageKey, fallback);
    const cached = objectUrls.get(storageKey);
    if (cached) return cached;
    const blob = await store.getItem<Blob>(storageKey);
    const resolved = objectUrls.get(storageKey);
    if (resolved) return resolved;
    if (!blob) return fallback;
    const url = URL.createObjectURL(blob);
    objectUrls.set(storageKey, url);
    return url;
}

export function publicImageAssetUrl(storageKey: string, fallback = "") {
    const expectedPath = `/api/assets/${encodeURIComponent(storageKey)}`;
    try {
        const candidate = new URL(fallback, "https://canvas.invalid");
        const version = candidate.searchParams.get("v");
        if (candidate.origin === "https://canvas.invalid" && candidate.pathname === expectedPath && version && /^\d+$/.test(version)) return `${expectedPath}?v=${version}`;
    } catch {
        // Fall through to the stable authenticated asset route.
    }
    return expectedPath;
}

export async function getImageBlob(storageKey: string, expectedUserId = useUserStore.getState().user?.id || "") {
    if (PUBLIC_MODE) return fetchServerAssetBlob(storageKey, expectedUserId);
    return store.getItem<Blob>(storageKey);
}

export async function setImageBlob(storageKey: string, blob: Blob, expectedUserId = useUserStore.getState().user?.id || "") {
    if (PUBLIC_MODE) return (await uploadServerAsset(blob, storageKey.split(":")[0] || "image", storageKey, expectedUserId)).asset.url;
    await store.setItem(storageKey, blob);
    const url = URL.createObjectURL(blob);
    objectUrls.set(storageKey, url);
    return url;
}

export async function imageToDataUrl(image: { url?: string; dataUrl?: string; storageKey?: string }, expectedUserId = useUserStore.getState().user?.id || "") {
    const url = image.dataUrl || (await resolveImageUrl(image.storageKey, image.url || ""));
    if (!url || url.startsWith("data:")) return url;
    return blobToDataUrl(await readImageBlob(url, expectedUserId));
}

export async function deleteStoredImages(keys: Iterable<string>, expectedUserId = useUserStore.getState().user?.id || "") {
    const uniqueKeys = Array.from(new Set(keys));
    uniqueKeys.forEach(forgetObjectUrl);
    if (PUBLIC_MODE) {
        await Promise.all(uniqueKeys.map((key) => deleteServerAsset(key, expectedUserId).catch(() => undefined)));
        return;
    }
    await Promise.all(
        uniqueKeys.map(async (key) => {
            await store.removeItem(key);
        }),
    );
}

export async function cleanupUnusedImages(usedData: unknown) {
    const usedKeys = collectImageStorageKeys(usedData);
    await Promise.all([
        imageRecipeStore.iterate((value) => {
            collectImageStorageKeys(value, usedKeys);
        }),
        imageLogStore.iterate((value) => {
            collectImageStorageKeysFromHistory([value], usedKeys);
        }),
        videoLogStore.iterate((value) => {
            collectImageStorageKeysFromHistory([value], usedKeys);
        }),
    ]);
    const unused: string[] = [];
    await store.iterate((_value, key) => {
        if (!usedKeys.has(key)) unused.push(key);
    });
    await deleteStoredImages(unused);
}

export function collectImageStorageKeys(value: unknown, keys = new Set<string>()) {
    if (!value || typeof value !== "object") return keys;
    if ("storageKey" in value && typeof value.storageKey === "string" && value.storageKey.startsWith("image:")) keys.add(value.storageKey);
    if ("thumbnailKey" in value && typeof value.thumbnailKey === "string" && value.thumbnailKey.startsWith("image:")) keys.add(value.thumbnailKey);
    if ("colorAlchemySourceKey" in value && typeof value.colorAlchemySourceKey === "string" && value.colorAlchemySourceKey.startsWith("image:")) keys.add(value.colorAlchemySourceKey);
    if ("references" in value && Array.isArray(value.references)) {
        for (const key of value.references) if (typeof key === "string" && key.startsWith("image:")) keys.add(key);
    }
    Object.values(value).forEach((item) => (Array.isArray(item) ? item.forEach((child) => collectImageStorageKeys(child, keys)) : collectImageStorageKeys(item, keys)));
    return keys;
}

export function collectImageStorageKeysFromHistory(entries: Iterable<unknown>, keys = new Set<string>()) {
    for (const entry of entries) collectImageStorageKeys(entry, keys);
    return keys;
}

async function createThumbnail(blob: Blob, width: number, height: number, requestedMaxEdge = 512) {
    const maxEdge = Math.max(128, Math.min(1280, Math.round(requestedMaxEdge) || 512));
    const target = fitImageWithinEdge(width, height, maxEdge);
    if (Math.max(width, height) <= maxEdge || typeof createImageBitmap !== "function") return null;
    const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
    const canvas = document.createElement("canvas");
    canvas.width = target.width;
    canvas.height = target.height;
    try {
        const context = canvas.getContext("2d", { alpha: true });
        if (!context) return null;
        context.drawImage(bitmap, 0, 0, target.width, target.height);
    } finally {
        bitmap.close();
    }
    return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.82));
}

export async function createThumbnailFromImageElement(image: HTMLImageElement, requestedMaxEdge = 512) {
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    const maxEdge = Math.max(128, Math.min(1280, Math.round(requestedMaxEdge) || 512));
    if (!validDimensions({ width, height }) || Math.max(width, height) <= maxEdge || typeof document === "undefined") return null;
    const target = fitImageWithinEdge(width, height, maxEdge);
    const canvas = document.createElement("canvas");
    canvas.width = target.width;
    canvas.height = target.height;
    const context = canvas.getContext("2d", { alpha: true });
    if (!context) return null;
    context.drawImage(image, 0, 0, target.width, target.height);
    return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.82));
}

export function fitImageWithinEdge(width: number, height: number, maxEdge: number) {
    const longest = Math.max(width, height);
    if (!Number.isFinite(longest) || longest <= 0 || !Number.isFinite(maxEdge) || maxEdge <= 0 || longest <= maxEdge) return { width, height };
    const scale = maxEdge / longest;
    return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

function blobToDataUrl(blob: Blob) {
    return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("读取图片失败"));
        reader.readAsDataURL(blob);
    });
}

async function readBlobMeta(blob: Blob) {
    const previewUrl = URL.createObjectURL(blob);
    try {
        return await readImageMeta(previewUrl);
    } finally {
        URL.revokeObjectURL(previewUrl);
    }
}

function validDimensions(value?: { width: number; height: number }): value is { width: number; height: number } {
    return Boolean(value && Number.isFinite(value.width) && value.width > 0 && Number.isFinite(value.height) && value.height > 0);
}

function rememberObjectUrl(storageKey: string, url: string) {
    const previous = objectUrls.get(storageKey);
    if (previous && previous !== url) URL.revokeObjectURL(previous);
    objectUrls.set(storageKey, url);
    return url;
}

function forgetObjectUrl(storageKey: string) {
    const url = objectUrls.get(storageKey);
    if (url) URL.revokeObjectURL(url);
    objectUrls.delete(storageKey);
}
