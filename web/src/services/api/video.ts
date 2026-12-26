import { waitForTaskPoll } from "@/services/task-poll";
import axios from "axios";
import { nanoid } from "nanoid";

import { dataUrlToFile } from "@/lib/image-utils";
import { extractApiErrorMessage } from "@/lib/friendly-error";
import { getMediaBlob, resolveMediaUrl, uploadMediaFile, type UploadedFile } from "@/services/file-storage";
import { imageToDataUrl } from "@/services/image-storage";
import { boolConfig, buildSeedancePromptText, isSeedanceVideoConfig, normalizeSeedanceDuration, normalizeSeedanceRatio, normalizeSeedanceResolution, seedanceVideoReferenceError, SEEDANCE_REFERENCE_LIMITS } from "@/lib/seedance-video";
import { VideoNotSubmittedError } from "../video-submission";
import { assertModelAvailable, modelOptionName, resolveModelRequestConfig, resolveModelScript, type AiConfig } from "@/stores/use-config-store";
import { runModelPlugin } from "./model-plugin";
import { CALL_SCRIPT_MARKER } from "./call-presets/template";
import { publicReferenceUrl } from "./call-script-runtime";
import { resolveVideoMode } from "@/lib/video-reference-mode";
import { normalizeVideoResolution, normalizeVideoSize, videoAspectRatio } from "@/lib/video-request-size";
import { withLocalProxy } from "./local-proxy";
import { isServerManagedConfig, openAiApiUrl, providerHeaders, type ManagedAiConfig } from "./gateway";
import { useUserStore } from "@/stores/use-user-store";
import { fetchServerResource } from "@/services/server-api";
import type { ReferenceImage } from "@/types/image";
import type { ReferenceAudio, ReferenceVideo } from "@/types/media";

type VideoResponse = { id: string; status?: string; error?: { message?: string }; url?: string; result_url?: string; video_url?: string; content?: { video_url?: string; url?: string } | null };
type ApiVideoResponse = VideoResponse | { code?: number | string; data?: VideoResponse | null; msg?: string; message?: string; error?: { message?: string } };
type SeedanceTask = {
    id: string;
    status?: "queued" | "running" | "succeeded" | "completed" | "failed" | "cancelled" | "expired";
    error?: { code?: string; message?: string } | null;
    content?: { video_url?: string; url?: string; last_frame_url?: string } | null;
    url?: string;
    result_url?: string;
    video_url?: string;
};
type ApiEnvelope<T> = T | { code?: number | string; data?: T | null; msg?: string; message?: string; error?: { message?: string } };
export type RequestOptions = { signal?: AbortSignal; expectedUserId?: string; onTaskCreated?: (task: VideoGenerationTask) => void };

export type VideoGenerationResult = { blob?: Blob; url?: string; mimeType?: string; ownerUserId?: string };
export type VideoGenerationTask = { id: string; provider: "openai" | "seedance" | "plugin" | "script"; model: string; scriptHash?: string; script?: string; ownerUserId?: string; result?: { url: string; storageKey?: string; mimeType?: string } };
export type VideoGenerationTaskState = { status: "pending" } | { status: "completed"; result: VideoGenerationResult } | { status: "failed"; error: string };

function aiApiUrl(config: ManagedAiConfig, path: string) {
    return openAiApiUrl(config, path);
}

function aiHeaders(config: ManagedAiConfig, contentType?: string, expectedUserId?: string) {
    return providerHeaders(config, contentType, expectedUserId);
}

export async function requestVideoGeneration(config: AiConfig, prompt: string, references: ReferenceImage[] = [], videoReferences: ReferenceVideo[] = [], audioReferences: ReferenceAudio[] = [], options?: RequestOptions): Promise<VideoGenerationResult> {
    const expectedUserId = options?.expectedUserId ?? useUserStore.getState().user?.id ?? "";
    const boundOptions = { ...options, expectedUserId };
    const task = await createVideoGenerationTask(config, prompt, references, videoReferences, audioReferences, boundOptions);
    options?.onTaskCreated?.(task);
    const delayMs = task.provider === "seedance" ? 5000 : 2500;
    for (let attempt = 0; attempt < 120; attempt += 1) {
        if (options?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
        const state = await pollVideoGenerationTask(config, task, boundOptions);
        if (state.status === "completed") return { ...state.result, ownerUserId: expectedUserId };
        if (state.status === "failed") throw Object.assign(new Error(state.error), { name: "VideoTaskFailed" });
        if (attempt === 119) throw new Error(`${task.provider === "seedance" ? "Seedance " : ""}视频生成超时，请稍后重试`);
        await waitForTaskPoll(delayMs, options?.signal);
    }
    throw new Error("视频生成超时，请稍后重试");
}

export async function createVideoGenerationTask(config: AiConfig, prompt: string, references: ReferenceImage[] = [], videoReferences: ReferenceVideo[] = [], audioReferences: ReferenceAudio[] = [], options?: RequestOptions): Promise<VideoGenerationTask> {
    const expectedUserId = options?.expectedUserId ?? useUserStore.getState().user?.id ?? "";
    const boundOptions = { ...options, expectedUserId };
    const selectedModel = (config.model || config.videoModel).trim();
    try {
        assertModelAvailable(config, selectedModel, "video");
    } catch (error) {
        throw new VideoNotSubmittedError(error instanceof Error ? error.message : "原模型已不可用");
    }
    const requestConfig = resolveModelRequestConfig(config, selectedModel);
    const script = resolveModelScript(config, selectedModel);
    if (script && !isServerManagedConfig(requestConfig)) return createPluginVideoTask(requestConfig, selectedModel, script, prompt, references, videoReferences, audioReferences, boundOptions);
    assertVideoConfig(requestConfig, requestConfig.model);
    if (isSeedanceVideoConfig(requestConfig)) {
        return createSeedanceTask(requestConfig, selectedModel, prompt, references, videoReferences, audioReferences, boundOptions);
    }
    if (!config.videoMode && (videoReferences.length || audioReferences.length)) {
        throw new Error("当前视频接口不支持参考视频或参考音频，请切换到 Seedance 2.0 / 火山 Agent Plan 模型，或移除参考资产");
    }
    return createOpenAIVideoTask(requestConfig, selectedModel, prompt, references, videoReferences, audioReferences, boundOptions);
}

export async function pollVideoGenerationTask(config: AiConfig, task: VideoGenerationTask, options?: RequestOptions): Promise<VideoGenerationTaskState> {
    if (task.ownerUserId !== undefined && task.ownerUserId !== (useUserStore.getState().user?.id || "")) throw new Error("账号已切换，请切回创建视频任务的账号");
    if (task.provider === "plugin") {
        const result = task.result ? { ...task.result, url: await resolveMediaUrl(task.result.storageKey, task.result.url), ownerUserId: task.ownerUserId } : undefined;
        return result ? { status: "completed", result } : { status: "failed", error: "插件视频任务已失效，请重新生成" };
    }
    assertModelAvailable(config, task.model);
    const requestConfig = resolveModelRequestConfig(config, task.model);
    const boundOptions = { ...options, expectedUserId: task.ownerUserId || options?.expectedUserId || useUserStore.getState().user?.id || "" };
    if (task.provider === "script") {
        const script = resolveModelScript(config, task.model);
        if (!script || (task.scriptHash ? await videoScriptHash(script) !== task.scriptHash : script !== task.script)) throw new Error("原视频调用方式已变更，请恢复原调用预设后继续查询");
        assertVideoScriptConfig(requestConfig, boundOptions.expectedUserId);
        const state = await runModelPlugin<{ status: string; result?: unknown }>({ capability: "video", script, config: requestConfig, taskId: task.id, signal: options?.signal });
        if (state.status === "pending") return { status: "pending" };
        if (state.status === "completed" && state.result) return { status: "completed", result: { ...videoPluginResult(state.result), ownerUserId: boundOptions.expectedUserId } };
        return { status: "failed", error: "视频生成失败，请查看渠道任务记录" };
    }
    assertVideoConfig(requestConfig, requestConfig.model);
    const state = task.provider === "seedance" ? await pollSeedanceTask(requestConfig, task, boundOptions) : await pollOpenAIVideoTask(requestConfig, task, boundOptions);
    return state.status === "completed" ? { ...state, result: { ...state.result, ownerUserId: boundOptions.expectedUserId } } : state;
}

async function videoScriptHash(script: string) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(script));
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

function assertVideoScriptConfig(config: AiConfig, owner?: string) {
    if (owner !== undefined && (useUserStore.getState().user?.id || "") !== owner) throw new Error("所属账号已切换");
    if (!config.baseUrl.trim()) throw new Error("请先配置 Base URL");
    if (!config.apiKey.trim()) throw new Error("请先配置 API Key");
}

async function createPluginVideoTask(
    config: AiConfig,
    model: string,
    script: string,
    prompt: string,
    references: ReferenceImage[],
    videoReferences: ReferenceVideo[],
    audioReferences: ReferenceAudio[],
    options?: RequestOptions,
): Promise<VideoGenerationTask> {
    assertVideoScriptConfig(config, options?.expectedUserId);
    const marked = script.trimStart().startsWith(CALL_SCRIPT_MARKER);
    const scriptHash = marked ? await videoScriptHash(script) : undefined;
    const refs = await Promise.all(references.map(image =>
        (marked && (publicReferenceUrl(image.url) || publicReferenceUrl(image.dataUrl))) || imageToDataUrl(image, options?.expectedUserId)));
    const mediaSource = (item: ReferenceVideo | ReferenceAudio) => (marked && publicReferenceUrl(item.url)) || referenceMediaToFile(item, options);
    const videos = await Promise.all(videoReferences.map(mediaSource));
    const audios = await Promise.all(audioReferences.map(mediaSource));
    const seedance = isSeedanceVideoConfig(config);
    const ratio = marked ? videoAspectRatio(config.size) : config.size;
    assertVideoScriptConfig(config, options?.expectedUserId);
    const raw = await runModelPlugin({
            capability: "video",
            script,
            config,
            prompt,
            images: refs,
            videos,
            audios,
            params: {
                seconds: seedance ? String(normalizeSeedanceDuration(config.videoSeconds)) : normalizeVideoSeconds(config.videoSeconds),
                size: normalizeVideoSize(config.size, config.vquality) ?? (marked ? normalizeVideoSize(ratio, config.vquality) : null),
                resolution: seedance ? normalizeSeedanceResolution(config.vquality, modelOptionName(model)) : normalizeVideoResolution(config.vquality),
                ratio,
                generateAudio: boolConfig(config.videoGenerateAudio, true),
                watermark: boolConfig(config.videoWatermark, false),
                mode: resolveVideoMode(config.videoMode, refs.length, videos.length + audios.length),
            },
            signal: options?.signal,
        });
    if (marked && raw && typeof raw === "object" && "id" in raw && typeof raw.id === "string" && raw.id) {
        return { id: raw.id, provider: "script", scriptHash, model, ownerUserId: options?.expectedUserId };
    }
    const result = videoPluginResult(raw);
    const id = nanoid();
    // Persist blobs as local assets; never persist an ephemeral blob: URL or a credential snapshot.
    const stored = await storeGeneratedVideo({ ...result, ownerUserId: options?.expectedUserId });
    return { id, provider: "plugin", model, ownerUserId: options?.expectedUserId, result: { url: stored.storageKey ? "" : stored.url, storageKey: stored.storageKey, mimeType: stored.mimeType } };
}

function videoPluginResult(result: unknown): VideoGenerationResult {
    if (result instanceof Blob) return { blob: result };
    if (typeof result === "string") return { url: result, mimeType: "video/mp4" };
    if (result && typeof result === "object") {
        const record = result as Record<string, unknown>;
        if (record.blob instanceof Blob) return { blob: record.blob };
        const url = [record.url, record.video_url, record.result_url].find((value) => typeof value === "string" && value) as string | undefined;
        if (url) return { url, mimeType: "video/mp4" };
    }
    throw new Error("模型调用脚本没有返回视频");
}

export async function storeGeneratedVideo(result: VideoGenerationResult): Promise<UploadedFile> {
    const expectedUserId = result.ownerUserId ?? useUserStore.getState().user?.id ?? "";
    if (result.blob) return uploadMediaFile(result.blob, "video", expectedUserId);
    if (result.url) {
        try {
            return await uploadMediaFile(result.url, "video", expectedUserId);
        } catch {
            return { url: result.url, storageKey: "", bytes: 0, mimeType: result.mimeType || "video/mp4" };
        }
    }
    throw new Error("视频接口没有返回可播放的视频");
}

async function createOpenAIVideoTask(config: AiConfig, model: string, prompt: string, references: ReferenceImage[], videoReferences: ReferenceVideo[], audioReferences: ReferenceAudio[], options?: RequestOptions): Promise<VideoGenerationTask> {
    const body = new FormData();
    body.append("model", modelOptionName(model));
    body.append("prompt", prompt);
    body.append("seconds", normalizeVideoSeconds(config.videoSeconds));
    const size = normalizeVideoSize(config.size, config.vquality);
    if (size) body.append("size", size);
    body.append("ratio", videoAspectRatio(config.size));
    body.append("resolution_name", normalizeVideoResolution(config.vquality));
    body.append("preset", "normal");
    if (!config.videoMode && references.length > 7) throw new Error("默认视频接口最多支持 7 张参考图，请移除多余图片或选择全能参考模式");
    const files = await Promise.all(references.map(async (image) => dataUrlToFile({ ...image, dataUrl: await imageToDataUrl(image) })));
    if (!config.videoMode)
        files.forEach((file) => {
            body.append("input_reference[]", file);
            body.append("images", file);
        });
    else {
        const mode = resolveVideoMode(config.videoMode, files.length, videoReferences.length + audioReferences.length);
        body.append("mode", mode);
        body.append("generate_audio", String(boolConfig(config.videoGenerateAudio, true)));
        body.append("watermark", String(boolConfig(config.videoWatermark, false)));
        files.forEach((file, index) => {
            body.append(mode === "frames" ? (index === 0 ? "first_frame" : "last_frame") : "image[]", file);
            body.append("images", file);
        });
        for (const item of videoReferences) body.append("video[]", await referenceMediaToFile(item, options));
        for (const item of audioReferences) body.append("audio[]", await referenceMediaToFile(item, options));
    }
    try {
        const created = unwrapVideoResponse((await axios.post<ApiVideoResponse>(aiApiUrl(config, "/videos"), body, { headers: aiHeaders(config, undefined, options?.expectedUserId), signal: options?.signal })).data);
        if (!created.id) throw new Error("视频接口没有返回任务 ID");
        return { id: created.id, provider: "openai", model, ownerUserId: options?.expectedUserId };
    } catch (error) {
        throw videoCreationError(config, error, "视频任务创建失败");
    }
}

async function pollOpenAIVideoTask(config: AiConfig, task: VideoGenerationTask, options?: RequestOptions): Promise<VideoGenerationTaskState> {
    try {
        const video = unwrapVideoResponse((await axios.get<ApiVideoResponse>(aiApiUrl(config, `/videos/${encodeURIComponent(task.id)}`), { headers: aiHeaders(config, undefined, options?.expectedUserId), signal: options?.signal })).data);
        const url = videoResultUrl(video);
        if (url) return { status: "completed", result: await videoResultFromUrl(url, options) };
        if (video.status === "completed") {
            const content = await axios.get<Blob>(aiApiUrl(config, `/videos/${encodeURIComponent(task.id)}/content`), { headers: aiHeaders(config, undefined, options?.expectedUserId), responseType: "blob", signal: options?.signal });
            await assertVideoBlob(content.data);
            return { status: "completed", result: { blob: content.data } };
        }
        if (["failed", "cancelled", "canceled", "expired"].includes(video.status || "")) return { status: "failed", error: readApiErrorMessage(video.error?.message) || "视频生成失败" };
        return { status: "pending" };
    } catch (error) {
        throw new Error(readAxiosError(error, "视频任务查询失败"));
    }
}

async function createSeedanceTask(config: AiConfig, model: string, prompt: string, references: ReferenceImage[], videoReferences: ReferenceVideo[], audioReferences: ReferenceAudio[], options?: RequestOptions): Promise<VideoGenerationTask> {
    if (references.length > SEEDANCE_REFERENCE_LIMITS.images || videoReferences.length > SEEDANCE_REFERENCE_LIMITS.videos || audioReferences.length > SEEDANCE_REFERENCE_LIMITS.audios) throw new Error("Seedance 最多支持 9 张图片、3 个视频、3 个音频");
    if (audioReferences.length && !references.length && !videoReferences.length) {
        throw new Error("Seedance 参考音频不能单独使用，请同时添加参考图或参考视频");
    }
    assertSeedanceVideoReferences(videoReferences);
    assertSeedanceAudioReferences(audioReferences);
    const content = await buildSeedanceContent(config, prompt, references, videoReferences, audioReferences);
    if (!content.length) throw new Error("请输入视频提示词，或连接参考图片/视频/音频");
    const payload = {
        model: modelOptionName(model),
        content,
        ratio: normalizeSeedanceRatio(config.size),
        resolution: normalizeSeedanceResolution(config.vquality, modelOptionName(model)),
        duration: normalizeSeedanceDuration(config.videoSeconds),
        generate_audio: boolConfig(config.videoGenerateAudio, true),
        watermark: boolConfig(config.videoWatermark, false),
    };

    try {
        const created = unwrapSeedanceTask((await axios.post<ApiEnvelope<SeedanceTask>>(seedanceApiUrl(config), payload, { headers: aiHeaders(config, "application/json", options?.expectedUserId), signal: options?.signal })).data);
        if (!created.id) throw new Error("Seedance 接口没有返回任务 ID");
        return { id: created.id, provider: "seedance", model, ownerUserId: options?.expectedUserId };
    } catch (error) {
        throw videoCreationError(config, error, "Seedance 任务创建失败");
    }
}

async function pollSeedanceTask(config: AiConfig, task: VideoGenerationTask, options?: RequestOptions): Promise<VideoGenerationTaskState> {
    try {
        const state = unwrapSeedanceTask((await axios.get<ApiEnvelope<SeedanceTask>>(seedanceApiUrl(config, task.id), { headers: aiHeaders(config, undefined, options?.expectedUserId), signal: options?.signal })).data);
        const url = videoResultUrl(state);
        if (url) return { status: "completed", result: await videoResultFromUrl(url, options) };
        if (state.status === "succeeded" || state.status === "completed") return { status: "failed", error: "Seedance 任务成功但没有返回视频 URL" };
        if (state.status === "failed" || state.status === "cancelled" || state.status === "expired") return { status: "failed", error: readApiErrorMessage(state.error?.message) || `Seedance 视频生成${state.status === "expired" ? "超时" : "失败"}` };
        return { status: "pending" };
    } catch (error) {
        throw new Error(readAxiosError(error, "Seedance 任务查询失败"));
    }
}

function assertSeedanceVideoReferences(videoReferences: ReferenceVideo[]) {
    const error = seedanceVideoReferenceError(videoReferences);
    if (error) throw new Error(error);
    let total = 0;
    for (const video of videoReferences) {
        if (!video.durationMs) continue;
        if (video.durationMs < 2000 || video.durationMs > 15000) throw new Error("Seedance 参考视频单个时长需要在 2-15 秒之间");
        total += video.durationMs;
    }
    if (total > 15000) throw new Error("Seedance 参考视频总时长不能超过 15 秒");
}

function assertSeedanceAudioReferences(audioReferences: ReferenceAudio[]) {
    let total = 0;
    for (const audio of audioReferences) {
        if (!audio.durationMs) continue;
        if (audio.durationMs < 2000 || audio.durationMs > 15000) throw new Error("Seedance 参考音频单个时长需要在 2-15 秒之间");
        total += audio.durationMs;
    }
    if (total > 15000) throw new Error("Seedance 参考音频总时长不能超过 15 秒");
}

function seedanceApiUrl(config: ManagedAiConfig, taskId?: string) {
    return openAiApiUrl(config, `/contents/generations/tasks${taskId ? `/${encodeURIComponent(taskId)}` : ""}`);
}

async function buildSeedanceContent(config: AiConfig, prompt: string, references: ReferenceImage[], videoReferences: ReferenceVideo[], audioReferences: ReferenceAudio[]) {
    const content: Array<Record<string, unknown>> = [];
    const text = buildSeedancePromptText(prompt, references, videoReferences, audioReferences);
    if (text) content.push({ type: "text", text });
    const mode = resolveVideoMode(config.videoMode, references.length, videoReferences.length + audioReferences.length);
    for (const [index, image] of references.entries()) {
        content.push({ type: "image_url", image_url: { url: await resolveSeedanceImageUrl(config, image) }, role: mode === "frames" ? (index === 0 ? "first_frame" : "last_frame") : "reference_image" });
    }
    for (const video of videoReferences.slice(0, SEEDANCE_REFERENCE_LIMITS.videos)) {
        content.push({ type: "video_url", video_url: { url: await resolveSeedanceVideoUrl(video) }, role: "reference_video" });
    }
    for (const audio of audioReferences.slice(0, SEEDANCE_REFERENCE_LIMITS.audios)) {
        content.push({ type: "audio_url", audio_url: { url: await resolveSeedanceAudioUrl(audio) }, role: "reference_audio" });
    }
    return content;
}

async function resolveSeedanceImageUrl(config: AiConfig, image: ReferenceImage) {
    const directUrl = image.url || image.dataUrl;
    if (isPublicMediaUrl(directUrl) || directUrl.startsWith("asset://")) return directUrl;
    const dataUrl = await imageToDataUrl(image);
    if (!dataUrl) throw new Error("参考图读取失败，请换一张图片或重新上传");
    return dataUrl;
}

async function resolveSeedanceVideoUrl(video: ReferenceVideo) {
    if (isPublicMediaUrl(video.url) || video.url.startsWith("asset://")) return video.url;
    let blob: Blob | null = null;
    if (video.storageKey) blob = await getMediaBlob(video.storageKey);
    if (!blob && video.url?.startsWith("blob:")) blob = await (await fetch(video.url)).blob();
    if (!blob) throw new Error("参考视频必须是公网 URL、资产 ID，或本地已保存的视频");
    return blobToDataUrl(blob);
}

async function resolveSeedanceAudioUrl(audio: ReferenceAudio) {
    if (isPublicMediaUrl(audio.url) || audio.url.startsWith("asset://")) return audio.url;
    let blob: Blob | null = null;
    if (audio.storageKey) blob = await getMediaBlob(audio.storageKey);
    if (!blob && audio.url?.startsWith("blob:")) blob = await (await fetch(audio.url)).blob();
    if (!blob) throw new Error("参考音频必须是公网 URL、资产 ID，或本地已保存的音频");
    return blobToDataUrl(blob);
}

async function videoResultFromUrl(url: string, options?: RequestOptions): Promise<VideoGenerationResult> {
    try {
        const response = await axios.get<Blob>(withLocalProxy(url), { responseType: "blob", signal: options?.signal });
        await assertVideoBlob(response.data);
        return { blob: response.data };
    } catch (error) {
        if (axios.isCancel(error) || options?.signal?.aborted) throw error;
        return { url, mimeType: "video/mp4" };
    }
}

function assertVideoConfig(config: ManagedAiConfig, model: string) {
    if (!model) throw new Error("请先配置视频模型");
    if (!config.baseUrl.trim()) throw new Error("请先配置 Base URL");
    if (!isServerManagedConfig(config) && !config.apiKey.trim()) throw new Error("请先配置 API Key");
    if (config.apiFormat === "gemini") throw new Error("Gemini 调用格式暂不支持视频生成，请使用 OpenAI 格式渠道");
}

function normalizeVideoSeconds(value: string) {
    const seconds = Math.floor(Number(value) || 6);
    return String(Math.max(1, Math.min(20, seconds)));
}

function unwrapVideoResponse(payload: ApiVideoResponse) {
    return unwrapEnvelope(payload, "接口没有返回视频任务");
}

function unwrapSeedanceTask(payload: ApiEnvelope<SeedanceTask>) {
    return unwrapEnvelope(payload, "Seedance 接口没有返回任务");
}

function unwrapEnvelope<T>(payload: ApiEnvelope<T>, emptyMessage: string): T {
    if (!payload) throw new Error(emptyMessage);
    if (typeof payload === "object" && "code" in payload && payload.code !== undefined) {
        if (payload.code !== 0 && payload.code !== "0") throw new Error(readApiErrorMessage(payload) || "请求失败");
        if (!payload.data) throw new Error(emptyMessage);
        return payload.data;
    }
    return payload as T;
}

function videoResultUrl(payload: VideoResponse | SeedanceTask) {
    return [payload.video_url, payload.result_url, payload.url, payload.content?.video_url, payload.content?.url].find((url) => typeof url === "string" && (isPublicMediaUrl(url) || /\.mp4(\?|#|$)/i.test(url)));
}

function readApiErrorMessage(value: unknown): string {
    return extractApiErrorMessage(value);
}

function videoCreationError(config: ManagedAiConfig, error: unknown, fallback: string) {
    if (isServerManagedConfig(config) && axios.isAxiosError<{ error?: { code?: string } }>(error)
        && error.response?.status === 403 && error.response.headers?.["x-canvas-dispatch"] === "rejected"
        && error.response.data?.error?.code === "MODEL_NOT_AVAILABLE") {
        return new VideoNotSubmittedError("视频模型配置已变更，请重新选择或联系管理员。");
    }
    return new Error(readAxiosError(error, fallback));
}

function readAxiosError(error: unknown, fallback: string) {
    if (axios.isCancel(error)) return "请求已取消";
    if (axios.isAxiosError<{ error?: { message?: string }; msg?: string; message?: string; code?: number | string }>(error)) {
        const responseData = error.response?.data;
        return readApiErrorMessage(responseData) || statusMessage(error.response?.status, fallback);
    }
    if (error instanceof DOMException && error.name === "AbortError") return "请求已取消";
    return error instanceof Error ? readApiErrorMessage(error.message) || error.message : fallback;
}

function statusMessage(status: number | undefined, fallback: string) {
    if (status === 401 || status === 403) return "鉴权失败，请检查 API Key、套餐权限或模型权限";
    if (status === 429) return "请求被限流或额度不足，请稍后重试";
    if (status === 404) return "接口地址不存在（404），请检查 Base URL 和模型选择";
    if (status === 502) return "网关错误（502），接口服务暂时不可用，请稍后重试";
    if (status === 503) return "服务繁忙（503），请稍后重试";
    return status ? `${fallback}（HTTP ${status}）` : fallback;
}

async function assertVideoBlob(blob: Blob) {
    if (!blob.type.includes("json")) return;
    let payload: { code?: number; msg?: string; error?: { message?: string } };
    try {
        payload = JSON.parse(await blob.text()) as { code?: number; msg?: string; error?: { message?: string } };
    } catch {
        return;
    }
    if (typeof payload.code === "number" && payload.code !== 0) throw new Error(readApiErrorMessage(payload) || "视频下载失败");
    if (payload.error?.message) throw new Error(readApiErrorMessage(payload.error.message) || payload.error.message);
}

function isPublicMediaUrl(value: string) {
    return /^https?:\/\//i.test(value || "");
}

function blobToDataUrl(blob: Blob) {
    return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("读取本地资产失败"));
        reader.readAsDataURL(blob);
    });
}

async function referenceMediaToFile(item: ReferenceVideo | ReferenceAudio, options?: RequestOptions) {
    let blob = item.storageKey ? await getMediaBlob(item.storageKey, options?.expectedUserId) : null;
    if (!blob) {
        if (!/^(https?:|blob:|data:|\/api\/)/i.test(item.url)) throw new Error("参考媒体需要可读取的 URL 或本地文件");
        const response = await fetchServerResource(withLocalProxy(item.url), { signal: options?.signal }, options?.expectedUserId);
        if (!response.ok) throw new Error(`参考媒体读取失败（HTTP ${response.status}）`);
        blob = await response.blob();
    }
    if (!blob.size) throw new Error("参考媒体为空，请重新上传");
    return new File([blob], item.name || "reference", { type: item.type || blob.type });
}
