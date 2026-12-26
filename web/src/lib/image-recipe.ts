import type { ImageGenerationJob, ImageGenerationSnapshot } from "@/services/image-generation-runtime";
import type { AiConfig } from "@/stores/use-config-store";
import type { ReferenceImage } from "@/types/image";
import { isImageSubmissionUnconfirmed } from "./friendly-error";
import { imageReferenceLabel, missingImageReferenceNumbers } from "./image-reference-prompt";

export type RecipeReference = ReferenceImage & { alias?: string };
export type ImageRecipe = {
    prompt: string;
    references: RecipeReference[];
    // Original image at each handwritten number, retained until reviewed or put back.
    review: Record<number, RecipeReference>;
};

export function cleanRecipeConfig({ model, imageModel, quality, imageQuality, imageOutputFormat, size, count, background }: Pick<AiConfig, "model" | "imageModel" | "quality" | "imageQuality" | "imageOutputFormat" | "size" | "count" | "background">) {
    return { model: imageModel || model, imageModel, quality, imageQuality, imageOutputFormat, size, count, background };
}

export type RecipeConfig = ReturnType<typeof cleanRecipeConfig>;

// Account preferences can arrive after IndexedDB. Only the draft owns its choice
// of model and output settings. Channels and credentials always come from the live account.
export function applyDraftSettings(defaults: AiConfig, settings?: RecipeConfig): AiConfig {
    if (!settings) return defaults;
    const fields = cleanRecipeConfig(settings);
    const selected = fields.imageModel || fields.model || defaults.imageModel || defaults.model;
    return { ...defaults, ...fields, model: selected, imageModel: selected };
}

export function storeReference({ id, name, type, alias, storageKey, thumbnailKey }: RecipeReference) {
    return { id, name, type, alias, storageKey, thumbnailKey };
}

const referenceName = /^[\p{L}\p{N}_-]{1,12}$/u;
export function validReferenceName(name: string) {
    return referenceName.test(name);
}

export function assignAliases(references: RecipeReference[]) {
    const used = new Set<string>();
    const defaults = ["人物", "服饰", "场景", "风格", "光线", "构图"];
    const reserved = new Set(references.map((item) => item.alias));
    return references.map((item) => {
        if (item.alias && validReferenceName(item.alias) && !used.has(item.alias)) {
            used.add(item.alias);
            return item;
        }
        const alias = defaults.find((name) => !used.has(name) && !reserved.has(name)) || nextName();
        used.add(alias);
        return { ...item, alias };
    });

    function nextName() {
        let index = 1;
        while (used.has("素材" + index) || reserved.has("素材" + index)) index++;
        return "素材" + index;
    }
}

// Names are unique within the recipe. Always resolve one immutable list in one pass.
function replaceMentions(recipe: ImageRecipe, replacement: (reference: RecipeReference, index: number) => string) {
    const aliases = recipe.references.map(({ alias }) => alias || "").filter(validReferenceName).sort((a, b) => b.length - a.length);
    if (!aliases.length || !recipe.prompt.includes("@")) return recipe.prompt;
    const pattern = new RegExp(`(?<![a-zA-Z0-9_.])@(${aliases.join("|")})(?![a-zA-Z0-9_])`, "gu");
    return recipe.prompt.replace(pattern, (_, name: string) => {
        const index = recipe.references.findIndex((item) => item.alias === name);
        return replacement(recipe.references[index], index);
    });
}

export function resolveReferences(recipe: ImageRecipe) {
    return replaceMentions(recipe, (_, index) => imageReferenceLabel(index));
}

export function renameRecipeReference(recipe: ImageRecipe, id: string, alias: string) {
    if (!validReferenceName(alias) || recipe.references.some((item) => item.id !== id && item.alias === alias)) return null;
    const prompt = replaceMentions(recipe, (item) => "@" + (item.id === id ? alias : item.alias));
    const references = recipe.references.map((item) => item.id === id ? { ...item, alias } : item);
    return { ...recipe, prompt, references };
}

export function changeRecipeReferences(recipe: ImageRecipe, next: RecipeReference[]): ImageRecipe {
    const review: ImageRecipe["review"] = {};
    for (const number of missingImageReferenceNumbers(recipe.prompt, 0)) {
        const before = recipe.review[number] || recipe.references[number - 1];
        const after = next[number - 1];
        if (before && (before.id !== after?.id || (before.storageKey && before.storageKey !== after?.storageKey))) review[number] = before;
    }
    return { ...recipe, references: assignAliases(next), review };
}

export function removeRecipeReference(recipe: ImageRecipe, id: string, unbind = false) {
    let used = false;
    const prompt = replaceMentions(recipe, (item) => {
        if (item.id === id) {
            used = true;
            if (unbind) return "";
        }
        return "@" + item.alias;
    });
    const next = used && !unbind
        ? recipe.references.map((item) => item.id === id ? { id, name: item.name, alias: item.alias, type: item.type, dataUrl: "" } : item)
        : recipe.references.filter((item) => item.id !== id);
    return changeRecipeReferences({ ...recipe, prompt }, next);
}

function submissionSignature(snapshot: ImageGenerationSnapshot, count: number) {
    const key = (item: ReferenceImage) => item.storageKey || item.dataUrl || item.id;
    return JSON.stringify([snapshot.text.trim(), { ...cleanRecipeConfig(snapshot.config), count }, snapshot.references.map(key), snapshot.mask && key(snapshot.mask)]);
}

export function duplicateImageJob(jobs: ImageGenerationJob[], snapshot: ImageGenerationSnapshot, count: number) {
    const current = submissionSignature(snapshot, count);
    return jobs.find((job) => job.snapshot && (job.status === "running" || job.results.some((slot) => isImageSubmissionUnconfirmed(slot.error)))
        && submissionSignature(job.snapshot, job.results.length) === current);
}
