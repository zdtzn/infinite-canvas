import { hasApiVersion } from "../../../shared/api-version";
import { useMemo } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { nanoid } from "nanoid";
import { PUBLIC_MODE } from "@/constant/runtime-config";
import { normalizeChannelImageCapabilities, type ChannelImageCapabilityConfig } from "../../../shared/image-model-capabilities";

export type ApiCallFormat = "openai" | "gemini";
export type ModelCapability = "image" | "video" | "text" | "audio";
export type ReasoningEffort = "auto" | "low" | "medium" | "high" | "xhigh";

export type ChannelModel = {
    name: string;
    capability: ModelCapability;
    script?: string;
    imageCapabilities?: ChannelImageCapabilityConfig;
};

export type ModelChannel = {
    id: string;
    name: string;
    sortOrder?: number;
    baseUrl: string;
    apiKey: string;
    credentialState?: "missing" | "saved";
    apiFormat: ApiCallFormat;
    models: ChannelModel[];
};

export type PlatformImageDefault = { channelId: string; model: string; revision: number };

export type AiConfig = {
    channelMode: "remote" | "local";
    baseUrl: string;
    apiKey: string;
    apiFormat: ApiCallFormat;
    channels: ModelChannel[];
    model: string;
    imageModel: string;
    imageModelDefaultRevision: number;
    videoModel: string;
    textModel: string;
    audioModel: string;
    audioVoice: string;
    audioFormat: string;
    audioSpeed: string;
    audioInstructions: string;
    videoSeconds: string;
    vquality: string;
    videoGenerateAudio: string;
    videoWatermark: string;
    videoMode: string;
    systemPrompt: string;
    reasoningEffort: ReasoningEffort;
    models: string[];
    /** Output resolution tier: low=1K, medium=2K, high=4K. */
    quality: string;
    /** Provider generation-quality setting, independent from output resolution. */
    imageQuality: string;
    /** Provider output encoding. "auto" lets the provider choose its default. */
    imageOutputFormat: string;
    size: string;
    background: string;
    count: string;
    canvasImageCount: string;
    autoFocusOnSelect: boolean;
    canvasSnapGuides: boolean;
    canvasAlwaysOriginal: boolean;
    canvasVideoRatio: string;
};

export type WebdavSyncConfig = {
    url: string;
    username: string;
    password: string;
    directory: string;
    lastSyncedAt: string;
};

export type GenerationPreferences = {
    imageModel: string;
    imageModelDefaultRevision: number;
    videoModel: string;
    audioModel: string;
    audioVoice: string;
    audioFormat: string;
    audioSpeed: string;
    audioInstructions: string;
    videoSeconds: string;
    vquality: string;
    videoGenerateAudio: string;
    videoWatermark: string;
    videoMode: string;
    quality: string;
    imageQuality: string;
    imageOutputFormat: string;
    size: string;
    background: string;
    count: string;
    canvasImageCount: string;
    snapDimensionToStep: boolean;
    autoFocusOnSelect: boolean;
    canvasSnapGuides: boolean;
    canvasAlwaysOriginal: boolean;
    canvasVideoRatio: string;
};
export type ConfigTabKey = "channels" | "preferences" | "prompt-sources" | "webdav" | "local-storage" | "members";

export const CONFIG_STORE_KEY = "infinite-canvas:ai_config_store";
export const CONFIG_PREFERENCE_OWNER_KEY = "infinite-canvas:config-preference-owner";
export const GENERATION_PREFERENCE_KEY_PREFIX = "infinite-canvas:generation-preferences:";
export const WEBDAV_PREFERENCE_KEY_PREFIX = "infinite-canvas:webdav-preferences:";
const CHANNEL_MODEL_SEPARATOR = "::";
const OPENAI_BASE_URL = "https://api.openai.com";
const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com";
let activeConfigPreferenceUserId = "";

export const defaultConfig: AiConfig = {
    channelMode: "local",
    baseUrl: OPENAI_BASE_URL,
    apiKey: "",
    apiFormat: "openai",
    channels: [
        {
            id: "default",
            name: "默认渠道",
            sortOrder: 0,
            baseUrl: OPENAI_BASE_URL,
            apiKey: "",
            credentialState: "missing",
            apiFormat: "openai",
            models: [
                { name: "gpt-image-2", capability: "image" },
                { name: "grok-imagine-video", capability: "video" },
                { name: "gpt-5.5", capability: "text" },
                { name: "gpt-4o-mini-tts", capability: "audio" },
            ],
        },
    ],
    model: "default::gpt-image-2",
    imageModel: "default::gpt-image-2",
    imageModelDefaultRevision: 0,
    videoModel: "default::grok-imagine-video",
    textModel: "default::gpt-5.5",
    audioModel: "default::gpt-4o-mini-tts",
    audioVoice: "alloy",
    audioFormat: "mp3",
    audioSpeed: "1",
    audioInstructions: "",
    videoSeconds: "6",
    vquality: "720",
    videoGenerateAudio: "true",
    videoWatermark: "false",
    videoMode: "",
    systemPrompt: "",
    reasoningEffort: "auto",
    models: ["default::gpt-image-2", "default::grok-imagine-video", "default::gpt-5.5", "default::gpt-4o-mini-tts"],
    quality: "low",
    imageQuality: "auto",
    imageOutputFormat: "auto",
    size: "1:1",
    background: "",
    count: "1",
    canvasImageCount: "3",
    autoFocusOnSelect: false,
    canvasSnapGuides: true,
    canvasAlwaysOriginal: false,
    canvasVideoRatio: "",
};

export const defaultWebdavSyncConfig: WebdavSyncConfig = {
    url: "",
    username: "",
    password: "",
    directory: "infinite-canvas",
    lastSyncedAt: "",
};

const generationPreferenceConfigKeys = new Set<keyof AiConfig>([
    "imageModel",
    "videoModel",
    "audioModel",
    "audioVoice",
    "audioFormat",
    "audioSpeed",
    "audioInstructions",
    "videoSeconds",
    "vquality",
    "videoGenerateAudio",
    "videoWatermark",
    "videoMode",
    "quality",
    "imageQuality",
    "imageOutputFormat",
    "size",
    "background",
    "count",
    "canvasImageCount",
    "autoFocusOnSelect",
    "canvasSnapGuides",
    "canvasAlwaysOriginal",
    "canvasVideoRatio",
]);

export const defaultGenerationPreferences: GenerationPreferences = generationPreferencesFromConfig(defaultConfig, true);

type ConfigStore = {
    config: AiConfig;
    platformImageDefault: PlatformImageDefault | null;
    platformImageDefaultLoaded: boolean;
    webdav: WebdavSyncConfig;
    snapDimensionToStep: boolean;
    generationPreferencesRevision: number;
    isConfigOpen: boolean;
    configTab: ConfigTabKey;
    shouldPromptContinue: boolean;
    updateConfig: <K extends keyof AiConfig>(key: K, value: AiConfig[K]) => void;
    setPlatformChannels: (channels: ModelChannel[]) => void;
    setPlatformImageDefault: (setting: PlatformImageDefault | null) => void;
    updateWebdavConfig: <K extends keyof WebdavSyncConfig>(key: K, value: WebdavSyncConfig[K]) => void;
    prepareAccountPreferences: (userId: string) => void;
    replaceGenerationPreferences: (preferences: GenerationPreferences) => void;
    setSnapDimensionToStep: (enabled: boolean) => void;
    clearSensitiveSession: () => void;
    clearAccountScopedPreferences: () => void;
    isAiConfigReady: (config: AiConfig, model: string) => boolean;
    openConfigDialog: (shouldPromptContinue?: boolean, tab?: ConfigTabKey) => void;
    setConfigDialogOpen: (isOpen: boolean) => void;
    clearPromptContinue: () => void;
    replaceSystemPrompt: (value: string) => void;
};

const VIDEO_KEYWORDS = ["seedance", "video", "sora", "veo", "kling", "wan", "hailuo"];
const AUDIO_KEYWORDS = ["audio", "tts", "speech", "voice", "music", "sound"];
const IMAGE_KEYWORDS = ["seedream", "gpt-image", "image", "dall-e", "dalle", "imagen", "flux", "sdxl", "stable-diffusion", "midjourney"];

/** Best-effort default capability for a freshly fetched model name; user can override in the channel editor. */
export function guessCapability(name: string): ModelCapability {
    const value = name.toLowerCase();
    if (VIDEO_KEYWORDS.some((keyword) => value.includes(keyword))) return "video";
    if (AUDIO_KEYWORDS.some((keyword) => value.includes(keyword))) return "audio";
    if (IMAGE_KEYWORDS.some((keyword) => value.includes(keyword))) return "image";
    return "text";
}

function findChannelModel(config: AiConfig, value: string): { channel: ModelChannel; model: ChannelModel } | null {
    const decoded = decodeChannelModel(value);
    const name = decoded?.model || value;
    const channel = decoded ? config.channels.find((item) => item.id === decoded.channelId) : config.channels.find((item) => item.models.some((model) => model.name === name));
    const model = channel?.models.find((item) => item.name === name);
    return channel && model ? { channel, model } : null;
}

export function modelCapabilityOf(config: AiConfig, value: string): ModelCapability | undefined {
    return findChannelModel(config, value)?.model.capability;
}

export function modelMatchesCapability(config: AiConfig, value: string, capability?: ModelCapability) {
    if (!capability) return true;
    return modelCapabilityOf(config, value) === capability;
}

export function resolveModelForCapability(config: AiConfig, currentModel: string | undefined, capability: ModelCapability) {
    const defaultModel = capability === "image" ? config.imageModel : capability === "video" ? config.videoModel : capability === "audio" ? config.audioModel : config.textModel;
    const fallbackModel = capability === "image" ? defaultConfig.imageModel : capability === "video" ? defaultConfig.videoModel : capability === "audio" ? defaultConfig.audioModel : defaultConfig.textModel;
    for (const model of [currentModel, defaultModel]) {
        if (!model) continue;
        const configuredCapability = modelCapabilityOf(config, model);
        // An unavailable selection must stay visible until the user replaces it.
        if (!configuredCapability || configuredCapability === capability) return model;
    }
    return fallbackModel;
}

export function selectableModelsByCapability(config: AiConfig, capability?: ModelCapability) {
    if (!capability) return config.models;
    return config.channels.flatMap((channel) => channel.models.filter((model) => model.capability === capability).map((model) => encodeChannelModel(channel.id, model.name)));
}

/** The user script (if any) attached to a model; empty string means use the system default call. */
export function resolveModelScript(config: AiConfig, value: string) {
    if (PUBLIC_MODE) return "";
    return findChannelModel(config, value)?.model.script?.trim() || "";
}

function isAiConfigReady(config: AiConfig, model: string) {
    const match = findChannelModel(config, model);
    return Boolean(match && match.channel.baseUrl.trim() && (match.channel.credentialState === "saved" || match.channel.apiKey.trim()));
}

const capabilityTitles: Record<ModelCapability, string> = { image: "图像", video: "视频", text: "文本", audio: "音频" };

export function modelPreflight(config: AiConfig, model: string, capability: ModelCapability) {
    const title = capabilityTitles[capability];
    if (!modelMatchesCapability(config, model, capability)) {
        return selectableModelsByCapability(config, capability).length
            ? `当前${title}模型不可用，请重新选择${title}模型`
            : `未配置${title}模型，暂时无法生成`;
    }
    return isAiConfigReady(config, model) ? null : `${title}模型的渠道地址或凭据尚未配置`;
}

export function assertModelAvailable(config: AiConfig, model: string, capability?: ModelCapability) {
    if (!findChannelModel(config, model)) throw new Error("所选模型或原渠道已不可用，请重新选择模型或恢复原渠道");
    if (capability) {
        const issue = modelPreflight(config, model, capability);
        if (issue) throw new Error(issue);
    }
}

export const useConfigStore = create<ConfigStore>()(
    persist(
        (set, get) => ({
            config: defaultConfig,
            platformImageDefault: null,
            platformImageDefaultLoaded: false,
            webdav: defaultWebdavSyncConfig,
            snapDimensionToStep: true,
            generationPreferencesRevision: 0,
            isConfigOpen: false,
            configTab: "channels",
            shouldPromptContinue: false,
            updateConfig: (key, value) =>
                set((state) => {
                    const config = { ...state.config, [key]: value };
                    if (generationPreferenceConfigKeys.has(key)) persistLocalGenerationPreferences(config, state.snapDimensionToStep);
                    return { config, generationPreferencesRevision: state.generationPreferencesRevision + Number(generationPreferenceConfigKeys.has(key) && state.config[key] !== value) };
                }),
            setPlatformChannels: (channels) =>
                set((state) => {
                    const config = applyPlatformImageDefault(applyPlatformChannels(state.config, channels), state.platformImageDefault);
                    persistLocalGenerationPreferences(config, state.snapDimensionToStep);
                    return { config };
                }),
            setPlatformImageDefault: (setting) =>
                set((state) => {
                    if (setting && state.platformImageDefault && setting.revision < state.platformImageDefault.revision) return state;
                    const config = applyPlatformImageDefault(state.config, setting);
                    if (config !== state.config) persistLocalGenerationPreferences(config, state.snapDimensionToStep);
                    if (state.platformImageDefaultLoaded && JSON.stringify(setting) === JSON.stringify(state.platformImageDefault) && config === state.config) return state;
                    return { platformImageDefault: setting, platformImageDefaultLoaded: true, config };
                }),
            updateWebdavConfig: (key, value) =>
                set((state) => {
                    const webdav = { ...state.webdav, [key]: value };
                    persistLocalWebdavPreferences(webdav);
                    return { webdav };
                }),
            prepareAccountPreferences: (userId) => {
                const nextUserId = userId.trim();
                const current = get();
                activeConfigPreferenceUserId = nextUserId;
                if (!nextUserId) {
                    set({
                        config: applyGenerationPreferences({ ...current.config, systemPrompt: "" }, defaultGenerationPreferences),
                        webdav: defaultWebdavSyncConfig,
                        snapDimensionToStep: defaultGenerationPreferences.snapDimensionToStep,
                    });
                    return;
                }

                const storage = preferenceStorage();
                const previousOwner = readStorageItem(storage, CONFIG_PREFERENCE_OWNER_KEY);
                let generationPreferences = readLocalGenerationPreferences(storage, nextUserId);
                let webdav = readLocalWebdavPreferences(storage, nextUserId);
                const canMigrateLegacy = !previousOwner || previousOwner === nextUserId;
                if (!generationPreferences && canMigrateLegacy) {
                    generationPreferences = generationPreferencesFromConfig(current.config, current.snapDimensionToStep);
                    writeLocalGenerationPreferences(storage, nextUserId, generationPreferences);
                }
                if (!webdav && canMigrateLegacy) {
                    webdav = sanitizeWebdavPreferences(current.webdav);
                    writeLocalWebdavPreferences(storage, nextUserId, webdav);
                }
                writeStorageItem(storage, CONFIG_PREFERENCE_OWNER_KEY, nextUserId);
                set({
                    config: applyPlatformImageDefault(applyGenerationPreferences({ ...current.config, systemPrompt: "" }, generationPreferences || defaultGenerationPreferences), current.platformImageDefault),
                    webdav: webdav || defaultWebdavSyncConfig,
                    snapDimensionToStep: generationPreferences?.snapDimensionToStep ?? defaultGenerationPreferences.snapDimensionToStep,
                });
            },
            replaceGenerationPreferences: (preferences) =>
                set((state) => {
                    const normalized = normalizeGenerationPreferences(preferences);
                    const config = applyPlatformImageDefault(applyGenerationPreferences(state.config, normalized), state.platformImageDefault);
                    persistLocalGenerationPreferences(config, normalized.snapDimensionToStep);
                    return { config, snapDimensionToStep: normalized.snapDimensionToStep };
                }),
            setSnapDimensionToStep: (snapDimensionToStep) =>
                set((state) => {
                    persistLocalGenerationPreferences(state.config, snapDimensionToStep);
                    return { snapDimensionToStep, generationPreferencesRevision: state.generationPreferencesRevision + Number(state.snapDimensionToStep !== snapDimensionToStep) };
                }),
            clearSensitiveSession: () =>
                set((state) => ({
                    config: {
                        ...state.config,
                        apiKey: "",
                        channels: state.config.channels.map((channel) => ({ ...channel, apiKey: "" })),
                    },
                    webdav: { ...state.webdav, password: "" },
                })),
            clearAccountScopedPreferences: () =>
                set((state) => ({
                    config: { ...state.config, systemPrompt: "" },
                })),
            isAiConfigReady: (config, model) => isAiConfigReady(config, model),
            openConfigDialog: (shouldPromptContinue = false, configTab = "channels") => set({ isConfigOpen: true, shouldPromptContinue, configTab }),
            setConfigDialogOpen: (isConfigOpen) => set({ isConfigOpen }),
            clearPromptContinue: () => set({ shouldPromptContinue: false }),
            replaceSystemPrompt: (value) =>
                set((state) => ({
                    config: { ...state.config, systemPrompt: value },
                })),
        }),
        {
            name: CONFIG_STORE_KEY,
            version: 4,
            partialize: (state) => ({
                config: {
                    ...state.config,
                    apiKey: "",
                    channels: state.config.channels.map((channel) => ({ ...channel, apiKey: "" })),
                },
                webdav: { ...state.webdav, password: "" },
                snapDimensionToStep: state.snapDimensionToStep,
            }),
            migrate: (persisted) => {
                const value = (persisted || {}) as Partial<ConfigStore>;
                const webdav = (value.webdav || {}) as Partial<WebdavSyncConfig>;
                return { ...value, webdav: { ...webdav, password: "" }, snapDimensionToStep: value.snapDimensionToStep !== false } as ConfigStore;
            },
            merge: (persisted, current) => {
                const persistedState = (persisted || {}) as Partial<ConfigStore>;
                const persistedConfig = (persistedState.config || {}) as Partial<AiConfig>;
                const persistedWebdav = (persistedState.webdav || {}) as Partial<WebdavSyncConfig>;
                const config = { ...defaultConfig, ...persistedConfig };
                if (!Array.isArray(persistedConfig.channels)) config.channels = [];
                const channels = normalizeChannels(config);
                const models = modelOptionsFromChannels(channels);
                return {
                    ...current,
                    webdav: { ...defaultWebdavSyncConfig, ...persistedWebdav, password: "" },
                    snapDimensionToStep: persistedState.snapDimensionToStep !== false,
                    config: {
                        ...config,
                        channelMode: "local",
                        apiFormat: normalizeApiFormat(config.apiFormat),
                        channels,
                        models,
                        imageModel: normalizeModelOptionValue(config.imageModel || config.model, channels),
                        videoModel: normalizeModelOptionValue(config.videoModel, channels),
                        textModel: normalizeModelOptionValue(config.textModel || config.model, channels),
                        audioModel: normalizeModelOptionValue(config.audioModel || defaultConfig.audioModel, channels),
                        audioVoice: config.audioVoice || defaultConfig.audioVoice,
                        audioFormat: config.audioFormat || defaultConfig.audioFormat,
                        audioSpeed: config.audioSpeed || defaultConfig.audioSpeed,
                        audioInstructions: config.audioInstructions || "",
                        reasoningEffort: normalizeReasoningEffort(config.reasoningEffort),
                        videoSeconds: config.videoSeconds || "6",
                        vquality: config.vquality || "720",
                        videoGenerateAudio: config.videoGenerateAudio || "true",
                        videoWatermark: config.videoWatermark || "false",
                        videoMode: config.videoMode === "frames" || config.videoMode === "reference" ? config.videoMode : "",
                        canvasImageCount: config.canvasImageCount || "3",
                        imageQuality: normalizeImageQuality(config.imageQuality),
                        imageOutputFormat: normalizeImageOutputFormat(config.imageOutputFormat),
                        size: normalizeImageSizeSelection(config.size),
                    },
                };
            },
        },
    ),
);

export function useEffectiveConfig() {
    const config = useConfigStore((state) => state.config);
    return useMemo(() => ({ ...config, channelMode: "local" as const }), [config]);
}

export function generationPreferencesFromConfig(config: AiConfig, snapDimensionToStep: boolean): GenerationPreferences {
    const initialDefaults = PUBLIC_MODE && hasInitialDefaultChannel(config);
    const preferred = (current: string, initial: string) => (initialDefaults && current === initial ? "" : current);
    return normalizeGenerationPreferences({
        imageModel: preferred(config.imageModel, defaultConfig.imageModel),
        imageModelDefaultRevision: config.imageModelDefaultRevision,
        videoModel: preferred(config.videoModel, defaultConfig.videoModel),
        audioModel: preferred(config.audioModel, defaultConfig.audioModel),
        audioVoice: config.audioVoice,
        audioFormat: config.audioFormat,
        audioSpeed: config.audioSpeed,
        audioInstructions: config.audioInstructions,
        videoSeconds: config.videoSeconds,
        vquality: config.vquality,
        videoGenerateAudio: config.videoGenerateAudio,
        videoWatermark: config.videoWatermark,
        videoMode: config.videoMode,
        quality: config.quality,
        imageQuality: config.imageQuality,
        imageOutputFormat: config.imageOutputFormat,
        size: config.size,
        background: config.background,
        count: config.count,
        canvasImageCount: config.canvasImageCount,
        snapDimensionToStep,
        autoFocusOnSelect: config.autoFocusOnSelect,
        canvasSnapGuides: config.canvasSnapGuides,
        canvasAlwaysOriginal: config.canvasAlwaysOriginal,
        canvasVideoRatio: config.canvasVideoRatio,
    });
}

export function normalizeGenerationPreferences(value: unknown): GenerationPreferences {
    const source = value && typeof value === "object" && !Array.isArray(value) ? (value as Partial<GenerationPreferences>) : {};
    return {
        imageModel: optionalPreferenceString(source.imageModel, defaultConfig.imageModel, 300),
        imageModelDefaultRevision: Number.isSafeInteger(source.imageModelDefaultRevision) && Number(source.imageModelDefaultRevision) >= 0 ? Number(source.imageModelDefaultRevision) : 0,
        videoModel: optionalPreferenceString(source.videoModel, defaultConfig.videoModel, 300),
        audioModel: optionalPreferenceString(source.audioModel, defaultConfig.audioModel, 300),
        audioVoice: preferenceString(source.audioVoice, defaultConfig.audioVoice, 80),
        audioFormat: preferenceString(source.audioFormat, defaultConfig.audioFormat, 32),
        audioSpeed: normalizePreferenceAudioSpeed(source.audioSpeed),
        audioInstructions: preferenceString(source.audioInstructions, "", 2_000, true),
        videoSeconds: normalizePreferenceVideoSeconds(source.videoSeconds),
        vquality: preferenceString(source.vquality, defaultConfig.vquality, 32),
        videoGenerateAudio: booleanPreferenceString(source.videoGenerateAudio, true),
        videoWatermark: booleanPreferenceString(source.videoWatermark, false),
        videoMode: enumPreference(source.videoMode, ["", "frames", "reference"], ""),
        quality: enumPreference(source.quality, ["low", "medium", "high"], defaultConfig.quality),
        imageQuality: normalizeImageQuality(source.imageQuality),
        imageOutputFormat: normalizeImageOutputFormat(source.imageOutputFormat),
        size: preferenceString(source.size, defaultConfig.size, 32),
        background: enumPreference(source.background, ["", "transparent"], defaultConfig.background),
        count: normalizePreferenceCount(source.count, defaultConfig.count),
        canvasImageCount: normalizePreferenceCount(source.canvasImageCount, defaultConfig.canvasImageCount),
        snapDimensionToStep: source.snapDimensionToStep !== false,
        autoFocusOnSelect: source.autoFocusOnSelect === true,
        canvasSnapGuides: source.canvasSnapGuides !== false,
        canvasAlwaysOriginal: source.canvasAlwaysOriginal === true,
        canvasVideoRatio: ["1:1", "4:3", "3:4", "16:9", "9:16", "21:9"].includes(String(source.canvasVideoRatio)) ? String(source.canvasVideoRatio) : "",
    };
}

export function applyGenerationPreferences(config: AiConfig, value: GenerationPreferences): AiConfig {
    const preferences = normalizeGenerationPreferences(value);
    const imageModel = pickPlatformModel(config, "image", preferences.imageModel);
    return {
        ...config,
        model: imageModel || config.model,
        imageModel,
        imageModelDefaultRevision: preferences.imageModelDefaultRevision,
        videoModel: pickPlatformModel(config, "video", preferences.videoModel),
        audioModel: pickPlatformModel(config, "audio", preferences.audioModel),
        audioVoice: preferences.audioVoice,
        audioFormat: preferences.audioFormat,
        audioSpeed: preferences.audioSpeed,
        audioInstructions: preferences.audioInstructions,
        videoSeconds: preferences.videoSeconds,
        vquality: preferences.vquality,
        videoGenerateAudio: preferences.videoGenerateAudio,
        videoWatermark: preferences.videoWatermark,
        videoMode: preferences.videoMode,
        quality: preferences.quality,
        imageQuality: preferences.imageQuality,
        imageOutputFormat: preferences.imageOutputFormat,
        size: preferences.size,
        background: preferences.background,
        count: preferences.count,
        canvasImageCount: preferences.canvasImageCount,
        autoFocusOnSelect: preferences.autoFocusOnSelect,
        canvasSnapGuides: preferences.canvasSnapGuides,
        canvasAlwaysOriginal: preferences.canvasAlwaysOriginal,
        canvasVideoRatio: preferences.canvasVideoRatio,
    };
}

function applyPlatformImageDefault(config: AiConfig, setting: PlatformImageDefault | null): AiConfig {
    if (!setting || config.imageModelDefaultRevision >= setting.revision) return config;
    const model = encodeChannelModel(setting.channelId, setting.model);
    return { ...config, model, imageModel: model, imageModelDefaultRevision: setting.revision };
}

export function generationPreferencesEqual(left: GenerationPreferences, right: GenerationPreferences) {
    return JSON.stringify(normalizeGenerationPreferences(left)) === JSON.stringify(normalizeGenerationPreferences(right));
}

export function readLocalGenerationPreferences(storage: Pick<Storage, "getItem"> | null | undefined, userId: string) {
    const value = readStorageItem(storage, generationPreferenceStorageKey(userId));
    if (!value) return null;
    try {
        return normalizeGenerationPreferences(JSON.parse(value));
    } catch {
        return null;
    }
}

export function writeLocalGenerationPreferences(storage: Pick<Storage, "setItem"> | null | undefined, userId: string, preferences: GenerationPreferences) {
    if (!userId) return;
    writeStorageItem(storage, generationPreferenceStorageKey(userId), JSON.stringify(normalizeGenerationPreferences(preferences)));
}

export function readLocalWebdavPreferences(storage: Pick<Storage, "getItem"> | null | undefined, userId: string) {
    const value = readStorageItem(storage, webdavPreferenceStorageKey(userId));
    if (!value) return null;
    try {
        return sanitizeWebdavPreferences(JSON.parse(value));
    } catch {
        return null;
    }
}

export function writeLocalWebdavPreferences(storage: Pick<Storage, "setItem"> | null | undefined, userId: string, webdav: WebdavSyncConfig) {
    if (!userId) return;
    writeStorageItem(storage, webdavPreferenceStorageKey(userId), JSON.stringify(sanitizeWebdavPreferences(webdav)));
}

function persistLocalGenerationPreferences(config: AiConfig, snapDimensionToStep: boolean) {
    writeLocalGenerationPreferences(preferenceStorage(), activeConfigPreferenceUserId, generationPreferencesFromConfig(config, snapDimensionToStep));
}

function persistLocalWebdavPreferences(webdav: WebdavSyncConfig) {
    writeLocalWebdavPreferences(preferenceStorage(), activeConfigPreferenceUserId, webdav);
}

function generationPreferenceStorageKey(userId: string) {
    return `${GENERATION_PREFERENCE_KEY_PREFIX}${encodeURIComponent(userId)}`;
}

function webdavPreferenceStorageKey(userId: string) {
    return `${WEBDAV_PREFERENCE_KEY_PREFIX}${encodeURIComponent(userId)}`;
}

function preferenceStorage() {
    try {
        return typeof window === "undefined" ? null : window.localStorage;
    } catch {
        return null;
    }
}

function readStorageItem(storage: Pick<Storage, "getItem"> | null | undefined, key: string) {
    try {
        return storage?.getItem(key) ?? null;
    } catch {
        return null;
    }
}

function writeStorageItem(storage: Pick<Storage, "setItem"> | null | undefined, key: string, value: string) {
    try {
        storage?.setItem(key, value);
    } catch {
        // Browser privacy settings may disable local storage.
    }
}

function sanitizeWebdavPreferences(value: Partial<WebdavSyncConfig> | null | undefined): WebdavSyncConfig {
    return {
        url: preferenceString(value?.url, "", 2_000),
        username: preferenceString(value?.username, "", 300),
        password: "",
        directory: preferenceString(value?.directory, defaultWebdavSyncConfig.directory, 300),
        lastSyncedAt: preferenceString(value?.lastSyncedAt, "", 80),
    };
}

function preferenceString(value: unknown, fallback: string, maxLength: number, preserveWhitespace = false) {
    if (typeof value !== "string" || value.length > maxLength || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value)) return fallback;
    const normalized = preserveWhitespace ? value : value.trim();
    return normalized || (preserveWhitespace ? "" : fallback);
}

function optionalPreferenceString(value: unknown, fallback: string, maxLength: number) {
    if (typeof value !== "string" || value.length > maxLength || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value)) return fallback;
    return value.trim();
}

function enumPreference(value: unknown, options: readonly string[], fallback: string) {
    const normalized = typeof value === "string" ? value.trim().toLowerCase() : "";
    return options.includes(normalized) ? normalized : fallback;
}

function booleanPreferenceString(value: unknown, fallback: boolean) {
    if (value === "true" || value === true) return "true";
    if (value === "false" || value === false) return "false";
    return String(fallback);
}

function normalizePreferenceCount(value: unknown, fallback: string) {
    const count = Math.floor(Number(value));
    return Number.isFinite(count) ? String(Math.max(1, Math.min(15, count))) : fallback;
}

function normalizePreferenceVideoSeconds(value: unknown) {
    if (String(value).trim() === "-1") return "-1";
    const seconds = Math.floor(Number(value));
    return Number.isFinite(seconds) ? String(Math.max(1, Math.min(20, seconds))) : defaultConfig.videoSeconds;
}

function normalizePreferenceAudioSpeed(value: unknown) {
    const speed = Number(value);
    if (!Number.isFinite(speed)) return defaultConfig.audioSpeed;
    return String(Math.max(0.25, Math.min(4, speed)));
}

/** Normalize a mixed list of raw model names or model objects into deduped ChannelModel entries. */
export function normalizeChannelModels(models: Array<string | ChannelModel> | undefined): ChannelModel[] {
    const seen = new Set<string>();
    const result: ChannelModel[] = [];
    for (const item of models || []) {
        const name = (typeof item === "string" ? item : item?.name || "").trim();
        if (!name || seen.has(name)) continue;
        seen.add(name);
        const capability = typeof item === "string" ? guessCapability(name) : item.capability || guessCapability(name);
        const script = typeof item === "string" ? undefined : item.script?.trim() || undefined;
        const imageCapabilities = typeof item === "string" || capability !== "image" ? undefined : normalizeChannelImageCapabilities(item.imageCapabilities);
        result.push({ name, capability, script, imageCapabilities });
    }
    return result;
}

export function createModelChannel(channel?: Partial<ModelChannel>): ModelChannel {
    const apiFormat = normalizeApiFormat(channel?.apiFormat);
    return {
        id: channel?.id?.trim() || nanoid(),
        name: channel?.name?.trim() || "新渠道",
        sortOrder: normalizeChannelSortOrder(channel?.sortOrder),
        baseUrl: channel?.baseUrl?.trim() || defaultBaseUrlForApiFormat(apiFormat),
        apiKey: channel?.apiKey || "",
        // A browser key does not mean that this channel exists in the encrypted server store.
        credentialState: channel?.credentialState || "missing",
        apiFormat,
        models: normalizeChannelModels(channel?.models),
    };
}

export function encodeChannelModel(channelId: string, model: string) {
    return `${channelId}${CHANNEL_MODEL_SEPARATOR}${model.trim()}`;
}

export function isChannelModelValue(value: string) {
    return value.includes(CHANNEL_MODEL_SEPARATOR);
}

export function decodeChannelModel(value: string) {
    const index = value.indexOf(CHANNEL_MODEL_SEPARATOR);
    if (index < 0) return null;
    return { channelId: value.slice(0, index), model: value.slice(index + CHANNEL_MODEL_SEPARATOR.length) };
}

export function modelOptionName(value: string) {
    return decodeChannelModel(value)?.model || value;
}

export function modelOptionLabel(config: AiConfig, value: string) {
    const decoded = decodeChannelModel(value);
    if (!decoded) return value;
    const owners = config.channels.filter((item) => item.models.some((model) => model.name === decoded.model));
    if (owners.length < 2) return decoded.model;
    const channel = owners.find((item) => item.id === decoded.channelId);
    return channel ? `${decoded.model}（${channel.name}）` : decoded.model;
}

export function modelOptionsFromChannels(channels: ModelChannel[]) {
    return uniqueModelOptions(channels.flatMap((channel) => channel.models.map((model) => encodeChannelModel(channel.id, model.name))));
}

export function applyPlatformChannels(config: AiConfig, input: ModelChannel[]): AiConfig {
    const channels = input.map((channel) =>
        createModelChannel({
            ...channel,
            apiKey: "",
            credentialState: "saved",
            models: channel.models,
        }),
    );
    const next = {
        ...config,
        channels,
        models: modelOptionsFromChannels(channels),
        baseUrl: channels[0]?.baseUrl || config.baseUrl,
        apiKey: "",
        apiFormat: channels[0]?.apiFormat || config.apiFormat,
    };
    const initialDefaults = hasInitialDefaultChannel(config);
    const preferred = (current: string, initial: string) => (initialDefaults && current === initial ? "" : current);
    const imageModel = pickPlatformModel(next, "image", preferred(config.imageModel, defaultConfig.imageModel));
    return {
        ...next,
        model: imageModel || normalizeModelOptionValue(config.model, channels),
        imageModel,
        videoModel: pickPlatformModel(next, "video", preferred(config.videoModel, defaultConfig.videoModel)),
        textModel: pickPlatformModel(next, "text", preferred(config.textModel, defaultConfig.textModel)),
        audioModel: pickPlatformModel(next, "audio", preferred(config.audioModel, defaultConfig.audioModel)),
    };
}

function hasInitialDefaultChannel(config: AiConfig) {
    return (
        config.channels.length === 1 &&
        config.channels[0].id === "default" &&
        config.channels[0].credentialState !== "saved" &&
        !config.channels[0].apiKey &&
        config.channels[0].baseUrl === defaultConfig.baseUrl &&
        config.channels[0].models.length === defaultConfig.channels[0].models.length &&
        config.channels[0].models.every((model, index) => model.name === defaultConfig.channels[0].models[index].name && model.capability === defaultConfig.channels[0].models[index].capability)
    );
}

export function normalizeModelOptionValue(value: string | undefined, channels: ModelChannel[]) {
    const model = (value || "").trim();
    if (!model) return "";
    if (decodeChannelModel(model)) return model;
    const channel = channels.find((item) => item.models.some((entry) => entry.name === model));
    return channel ? encodeChannelModel(channel.id, model) : model;
}

export function resolveModelChannel(config: AiConfig, value: string) {
    const decoded = decodeChannelModel(value);
    return findChannelModel(config, value)?.channel || { id: decoded?.channelId || "", name: "未配置渠道", baseUrl: "", apiKey: "", credentialState: "missing" as const, apiFormat: config.apiFormat, models: [] };
}

export function resolveModelRequestConfig(config: AiConfig, value: string) {
    const channel = resolveModelChannel(config, value);
    const model = modelOptionName(value || config.model);
    return {
        ...config,
        model,
        baseUrl: channel.baseUrl,
        apiKey: channel.apiKey,
        apiFormat: channel.apiFormat,
        channelId: channel.id,
        serverManaged: channel.credentialState === "saved",
        imageCapabilities: channel.models.find((item) => item.name === model)?.imageCapabilities,
    };
}

function normalizeChannels(config: AiConfig) {
    const persistedChannels = Array.isArray(config.channels) ? config.channels : [];
    const channels = persistedChannels.map((channel, index) =>
        createModelChannel({
            ...channel,
            id: channel.id || (index === 0 ? "default" : `channel-${index + 1}`),
            name: channel.name || (index === 0 ? "默认渠道" : `渠道 ${index + 1}`),
            sortOrder: channel.sortOrder ?? index,
            models: normalizeChannelModels(channel.models),
        }),
    );
    if (!channels.length) {
        channels.push(
            createModelChannel({
                id: "default",
                name: "默认渠道",
                sortOrder: 0,
                baseUrl: config.baseUrl || defaultConfig.baseUrl,
                apiKey: config.apiKey || "",
                apiFormat: config.apiFormat || defaultConfig.apiFormat,
                models: normalizeChannelModels([config.model, config.imageModel, config.videoModel, config.textModel, config.audioModel].map(modelOptionName)),
            }),
        );
    }
    return channels;
}

export function defaultBaseUrlForApiFormat(apiFormat: ApiCallFormat) {
    return apiFormat === "gemini" ? GEMINI_BASE_URL : OPENAI_BASE_URL;
}

function normalizeApiFormat(apiFormat: unknown): ApiCallFormat {
    return apiFormat === "gemini" ? "gemini" : "openai";
}

function normalizeChannelSortOrder(value: unknown) {
    const sortOrder = Number(value);
    return Number.isInteger(sortOrder) && sortOrder >= 0 && sortOrder <= 100_000 ? sortOrder : undefined;
}

function normalizeImageQuality(value: unknown) {
    const quality = String(value || "auto")
        .trim()
        .toLowerCase();
    return ["auto", "low", "medium", "high", "standard", "hd"].includes(quality) ? quality : "auto";
}

function normalizeImageOutputFormat(value: unknown) {
    const format = String(value || "auto")
        .trim()
        .toLowerCase();
    return ["auto", "png", "jpeg", "webp"].includes(format) ? format : "auto";
}

export function normalizeImageSizeSelection(value: unknown) {
    const size = String(value || "").trim();
    return !size || size.toLowerCase() === "auto" ? "1:1" : size;
}

function normalizeReasoningEffort(value: unknown): ReasoningEffort {
    return ["auto", "low", "medium", "high", "xhigh"].includes(String(value || "")) ? (value as ReasoningEffort) : "auto";
}

function uniqueModelOptions(models: string[]) {
    return Array.from(new Set((models || []).map((model) => model.trim()).filter(Boolean)));
}

export function pickPlatformModel(config: AiConfig, capability: ModelCapability, current: string) {
    const options = selectableModelsByCapability(config, capability);
    const normalized = normalizeModelOptionValue(current, config.channels);
    const currentCapability = modelCapabilityOf(config, normalized);
    return normalized && (!currentCapability || currentCapability === capability) ? normalized : options[0] || "";
}

export function buildApiUrl(baseUrl: string, path: string) {
    let normalizedBaseUrl = baseUrl.trim().replace(/\/+$/, "");
    normalizedBaseUrl = normalizeArkPlanBaseUrl(normalizedBaseUrl);
    const pathname = normalizedBaseUrl.replace(/^https?:\/\/[^/]+/i, "");
    const apiBaseUrl = hasApiVersion(pathname) ? normalizedBaseUrl : `${normalizedBaseUrl}/v1`;
    return `${apiBaseUrl}${path}`;
}

function normalizeArkPlanBaseUrl(baseUrl: string) {
    try {
        const url = new URL(baseUrl);
        const path = url.pathname.replace(/\/+$/, "");
        const lowerPath = path.toLowerCase();
        const arkPlanIndex = lowerPath.indexOf("/api/plan/v3");
        if (arkPlanIndex < 0) return baseUrl;
        const end = arkPlanIndex + "/api/plan/v3".length;
        if (lowerPath.length !== end && lowerPath[end] !== "/") return baseUrl;
        url.pathname = path.slice(0, end);
        url.search = "";
        url.hash = "";
        return url.toString().replace(/\/+$/, "");
    } catch {
        return baseUrl;
    }
}
