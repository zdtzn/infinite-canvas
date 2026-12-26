import { cleanRecipeConfig, storeReference, type RecipeConfig, type RecipeReference } from "./image-recipe";
import type { CanvasNodeData, CanvasNodeMetadata } from "@/types/canvas";

// Transient preview URLs, uploaded bytes and provider settings must never enter an artwork bookmark.
export function workAssetKey(value?: string) {
    if (!value) return;
    try {
        const key = value.startsWith("/api/assets/") ? decodeURIComponent(value.split("?")[0].slice(12)) : value;
        return /^image:[A-Za-z0-9_:-]{1,196}$/.test(key) ? key : undefined;
    } catch {
        return;
    }
}

export type WorkRecipe = {
    prompt: string;
    config?: RecipeConfig;
    references: ReturnType<typeof storeReference>[];
    hasMask: boolean;
    version: string;
};

export function workRecipe(prompt: string, config: RecipeConfig | undefined, references: RecipeReference[], version: string, hasMask = false): WorkRecipe {
    return {
        prompt,
        config: config ? cleanRecipeConfig(config) : undefined,
        references: references.map(reference => ({
            ...storeReference(reference),
            storageKey: workAssetKey(reference.storageKey || reference.url || reference.dataUrl),
            thumbnailKey: workAssetKey(reference.thumbnailKey),
        })),
        version, hasMask,
    };
}

export function canvasOrigin(transferId: string, recipe: WorkRecipe): CanvasNodeMetadata {
    const { config, version, hasMask, references } = recipe;
    return {
        danqingOrigin: { transferId, version, hasMask, names: references.map(item => item.alias || item.name) },
        // Keep the indices even if a reference is unavailable on this device.
        references: references.map(item => workAssetKey(item.storageKey) || ""),
        model: config?.imageModel || config?.model, size: config?.size,
        count: Number(config?.count) || 1, quality: config?.quality, imageQuality: config?.imageQuality,
        imageOutputFormat: config?.imageOutputFormat, background: config?.background,
    };
}

export function fromNode(node: CanvasNodeData, fallbackLabel = "版本"): WorkRecipe {
    const meta = node.metadata || {};
    const source = meta.danqingOrigin;
    const config = meta.model ? {
        model: meta.model, imageModel: meta.model, quality: meta.quality || "low",
        size: meta.size || "1:1", count: String(meta.count || 1), imageQuality: meta.imageQuality || "auto",
        imageOutputFormat: meta.imageOutputFormat || "auto", background: meta.background || "",
    } : undefined;
    const references = (meta.references || []).map((key, i) => ({
        id: `${node.id}-ref-${i}`, name: source?.names?.[i] || `图片${i + 1}`, type: "image/png", dataUrl: "",
        storageKey: workAssetKey(key),
    }));
    return workRecipe(meta.prompt || "", config, references, source?.version || meta.versionLabel || fallbackLabel, source?.hasMask);
}
