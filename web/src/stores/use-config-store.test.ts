import { describe, expect, test } from "bun:test";

import {
    applyPlatformChannels,
    buildApiUrl,
    normalizeGenerationPreferences,
    createModelChannel,
    defaultConfig,
    defaultGenerationPreferences,
    defaultWebdavSyncConfig,
    encodeChannelModel,
    normalizeChannelModels,
    normalizeImageSizeSelection,
    normalizeModelOptionValue,
    pickPlatformModel,
    resolveModelChannel,
    resolveModelForCapability,
    resolveModelRequestConfig,
    useConfigStore,
} from "./use-config-store";

test("new canvas defaults round trip and older preferences keep adaptive previews", () => {
    expect(normalizeGenerationPreferences({})).toMatchObject({ canvasSnapGuides: true, canvasAlwaysOriginal: false, canvasVideoRatio: "" });
    const values = { canvasSnapGuides: false, canvasAlwaysOriginal: true, canvasVideoRatio: "9:16" };
    expect(normalizeGenerationPreferences(values)).toMatchObject(values);
    expect(normalizeGenerationPreferences({ canvasVideoRatio: "unavailable" }).canvasVideoRatio).toBe("");
});

test("browser API routes retain only explicit version segments and Ark plan roots", () => {
    for (const suffix of ["/proxy/v2", "/v1beta", "/v3alpha1", "/api/plan/v3"]) {
        expect(buildApiUrl("https://example.org" + suffix + "/", "/models")).toBe("https://example.org" + suffix + "/models");
    }
    expect(buildApiUrl("https://v3", "/models")).toBe("https://v3/v1/models");
    expect(buildApiUrl("https://example.org/api/plan/v3/images/generations", "/models")).toBe("https://example.org/api/plan/v3/models");
});

test("legacy automatic image ratios migrate to an explicit square ratio", () => {
    expect(normalizeImageSizeSelection("auto")).toBe("1:1");
    expect(normalizeImageSizeSelection("")).toBe("1:1");
    expect(normalizeImageSizeSelection("16:9")).toBe("16:9");
});

describe("platform channel hydration", () => {
    test("preserves a valid selected model and never keeps a browser API key", () => {
        const first = createModelChannel({
            id: "first",
            name: "First",
            baseUrl: "https://first.example.com",
            apiKey: "must-not-survive",
            models: [{ name: "image-a", capability: "image" }],
        });
        const second = createModelChannel({
            id: "second",
            name: "Second",
            baseUrl: "https://second.example.com",
            models: [{ name: "image-b", capability: "image" }],
        });
        const selected = encodeChannelModel(second.id, "image-b");

        const config = applyPlatformChannels({ ...defaultConfig, imageModel: selected }, [first, second]);

        expect(config.imageModel).toBe(selected);
        expect(config.channels.every((channel) => channel.apiKey === "" && channel.credentialState === "saved")).toBe(true);
    });

    test("falls back by capability and supports no configured platform channels", () => {
        const channel = createModelChannel({
            id: "shared",
            models: [
                { name: "image-new", capability: "image" },
                { name: "text-new", capability: "text" },
            ],
        });

        const hydrated = applyPlatformChannels(defaultConfig, [channel]);
        expect(hydrated.imageModel).toBe(encodeChannelModel("shared", "image-new"));
        expect(hydrated.textModel).toBe(encodeChannelModel("shared", "text-new"));
        expect(hydrated.videoModel).toBe("");

        const empty = applyPlatformChannels(hydrated, []);
        expect(empty.channels).toEqual([]);
        expect(empty.models).toEqual([]);
        expect(empty.imageModel).toBe(hydrated.imageModel);
        expect(useConfigStore.getState().isAiConfigReady(empty, empty.imageModel)).toBe(false);
    });

    test("keeps removed selections through channel refresh, normalization and capability resolution", () => {
        const original = createModelChannel({ id: "original", models: [{ name: "chosen-image", capability: "image" }] });
        const replacement = createModelChannel({
            id: "other",
            apiKey: "different-key",
            models: [
                { name: "chosen-image", capability: "image" },
                { name: "other-video", capability: "video" },
            ],
        });
        const chosen = encodeChannelModel(original.id, "chosen-image");
        const hydrated = applyPlatformChannels({ ...defaultConfig, imageModel: chosen }, [original, replacement]);
        const removed = applyPlatformChannels(hydrated, [replacement]);

        expect(removed.imageModel).toBe(chosen);
        expect(normalizeModelOptionValue(chosen, removed.channels)).toBe(chosen);
        expect(resolveModelForCapability(removed, chosen, "image")).toBe(chosen);
        expect(pickPlatformModel(removed, "image", chosen)).toBe(chosen);
        expect(useConfigStore.getState().isAiConfigReady(removed, chosen)).toBe(false);
        expect(resolveModelChannel(removed, chosen)).toMatchObject({ baseUrl: "", apiKey: "", credentialState: "missing" });
        expect(resolveModelRequestConfig(removed, chosen).serverManaged).toBe(false);
        expect(useConfigStore.getState().isAiConfigReady(hydrated, chosen)).toBe(true);
        expect(applyPlatformChannels(removed, [original, replacement]).imageModel).toBe(chosen);
    });

    test("a removed model cannot use the remaining credentials of its original channel", () => {
        const channel = createModelChannel({ id: "same", apiKey: "fixture-only", credentialState: "saved", models: [{ name: "remaining", capability: "image" }] });
        const config = { ...defaultConfig, channels: [channel] };
        const removed = encodeChannelModel(channel.id, "removed");

        expect(useConfigStore.getState().isAiConfigReady(config, removed)).toBe(false);
        expect(resolveModelChannel(config, removed).baseUrl).toBe("");
        expect(resolveModelRequestConfig(config, removed).apiKey).toBe("");
        expect(resolveModelForCapability(config, removed, "image")).toBe(removed);
    });

    test("preserves the configured platform channel order for model pickers", () => {
        const first = createModelChannel({ id: "first", sortOrder: 0, models: [{ name: "image-first", capability: "image" }] });
        const later = createModelChannel({ id: "later", sortOrder: 1, models: [{ name: "image-later", capability: "image" }] });

        const config = applyPlatformChannels(defaultConfig, [later, first]);

        expect(config.channels.map((channel) => [channel.id, channel.sortOrder])).toEqual([
            ["later", 1],
            ["first", 0],
        ]);
        expect(config.models).toEqual([encodeChannelModel("later", "image-later"), encodeChannelModel("first", "image-first")]);
    });

    test("keeps text reasoning automatic by default and rejects a model from another capability", () => {
        const channel = createModelChannel({
            id: "shared",
            models: [
                { name: "image-model", capability: "image" },
                { name: "text-model", capability: "text" },
            ],
        });
        const config = applyPlatformChannels(defaultConfig, [channel]);

        expect(config.reasoningEffort).toBe("auto");
        expect(resolveModelForCapability(config, encodeChannelModel("shared", "image-model"), "text")).toBe(encodeChannelModel("shared", "text-model"));
    });

    test("preserves image capability metadata through hydration and request resolution", () => {
        const imageCapabilities = { mode: "custom" as const, sizes: ["1:1", "16:9"], resolutions: ["low"], maxOutputs: 2, maxReferences: 1 };
        const channel = createModelChannel({ id: "custom", models: [{ name: "vendor-image", capability: "image", imageCapabilities }] });
        const config = applyPlatformChannels(defaultConfig, [channel]);
        const selected = encodeChannelModel("custom", "vendor-image");

        expect(config.channels[0]?.models[0]?.imageCapabilities).toMatchObject(imageCapabilities);
        expect(resolveModelRequestConfig(config, selected).imageCapabilities).toMatchObject(imageCapabilities);
        expect(normalizeChannelModels([{ name: "vendor-image", capability: "text", imageCapabilities }])).toEqual([{ name: "vendor-image", capability: "text", script: undefined, imageCapabilities: undefined }]);
    });
});

describe("sensitive browser configuration", () => {
    test("clears every in-memory credential when the account session changes", () => {
        useConfigStore.setState((state) => ({
            config: {
                ...state.config,
                apiKey: "legacy-browser-key",
                channels: [createModelChannel({ id: "private", apiKey: "provider-key" })],
            },
            webdav: { ...state.webdav, password: "plain-text-secret" },
        }));

        useConfigStore.getState().clearSensitiveSession();

        const state = useConfigStore.getState();
        expect(state.webdav.password).toBe("");
        expect(state.config.apiKey).toBe("");
        expect(state.config.channels[0]?.apiKey).toBe("");
    });

    test("keeps generation and WebDAV preferences isolated between browser accounts", () => {
        const storage = new MemoryStorage();
        const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
        Object.defineProperty(globalThis, "window", { configurable: true, value: { localStorage: storage } });

        try {
            useConfigStore.setState({
                config: { ...defaultConfig, quality: "high", count: "4", autoFocusOnSelect: true },
                webdav: { ...defaultWebdavSyncConfig, url: "https://dav.example.com", username: "alice" },
                snapDimensionToStep: false,
            });
            useConfigStore.getState().prepareAccountPreferences("user-a");
            useConfigStore.getState().updateConfig("count", "2");

            useConfigStore.getState().prepareAccountPreferences("user-b");
            expect(useConfigStore.getState().config.count).toBe(defaultGenerationPreferences.count);
            expect(useConfigStore.getState().config.quality).toBe(defaultGenerationPreferences.quality);
            expect(useConfigStore.getState().config.autoFocusOnSelect).toBe(false);
            expect(useConfigStore.getState().webdav.url).toBe("");
            expect(useConfigStore.getState().snapDimensionToStep).toBe(true);

            useConfigStore.getState().updateConfig("count", "3");
            useConfigStore.getState().prepareAccountPreferences("user-a");
            expect(useConfigStore.getState().config.count).toBe("2");
            expect(useConfigStore.getState().config.quality).toBe("high");
            expect(useConfigStore.getState().config.autoFocusOnSelect).toBe(true);
            expect(useConfigStore.getState().webdav).toMatchObject({ url: "https://dav.example.com", username: "alice", password: "" });
            expect(useConfigStore.getState().snapDimensionToStep).toBe(false);
        } finally {
            useConfigStore.getState().prepareAccountPreferences("");
            if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
            else delete (globalThis as typeof globalThis & { window?: Window }).window;
        }
    });
});

class MemoryStorage implements Storage {
    private readonly values = new Map<string, string>();

    get length() {
        return this.values.size;
    }

    clear() {
        this.values.clear();
    }

    getItem(key: string) {
        return this.values.get(key) ?? null;
    }

    key(index: number) {
        return Array.from(this.values.keys())[index] ?? null;
    }

    removeItem(key: string) {
        this.values.delete(key);
    }

    setItem(key: string, value: string) {
        this.values.set(key, value);
    }
}
