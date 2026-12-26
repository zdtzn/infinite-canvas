import localforage from "localforage";
import { nanoid } from "nanoid";
import { assignAliases, cleanRecipeConfig, storeReference, type ImageRecipe, type RecipeReference } from "@/lib/image-recipe";
import type { AiConfig } from "@/stores/use-config-store";

export const imageRecipeStore = localforage.createInstance({ name: "infinite-canvas", storeName: "image_recipes" });
type Category = "draft" | "group" | "star";

export function recipeKey(owner: string, category: Category, id = "") {
    return `${category}:${encodeURIComponent(owner)}:${id}`;
}

export function serializeRecipe(recipe: ImageRecipe, config: AiConfig, submitted: boolean, title = "") {
    return {
        prompt: recipe.prompt,
        references: recipe.references.map(storeReference),
        review: Object.entries(recipe.review).map(([number, old]) => ({ number: Number(number), old: storeReference(old) })),
        config: cleanRecipeConfig(config),
        updatedAt: Date.now(),
        submitted,
        title,
    };
}

export type StoredRecipe = ReturnType<typeof serializeRecipe>;
type Resolver = (key?: string) => Promise<string>;

export async function readRecipe(saved: StoredRecipe, resolve: Resolver): Promise<ImageRecipe> {
    const restore = async (slot: ReturnType<typeof storeReference>): Promise<RecipeReference> => ({
        ...slot,
        dataUrl: slot.storageKey ? await resolve(slot.storageKey).catch(() => "") : "",
        thumbnailUrl: slot.thumbnailKey ? await resolve(slot.thumbnailKey).catch(() => "") : undefined,
    });
    const references = await Promise.all(saved.references.map(restore));
    const review = Object.fromEntries(await Promise.all(saved.review.map(async ({ number, old }) => [number, await restore(old)])));
    return { prompt: saved.prompt, references: assignAliases(references), review };
}

const queued = new Map<string, Promise<void>>();
export function recipeWrites(key: string) {
    return queued.get(key) || Promise.resolve();
}

export function saveRecipe(key: string, data: StoredRecipe, write = (key: string, value: StoredRecipe): Promise<unknown> => imageRecipeStore.setItem(key, value)) {
    const task = recipeWrites(key).then(async () => { await write(key, data); });
    const settled = task.catch(() => {}).finally(() => {
        if (queued.get(key) === settled) queued.delete(key);
    });
    queued.set(key, settled);
    return task;
}

export async function listRecipes<T extends StoredRecipe = StoredRecipe>(owner: string, category: Category) {
    const prefix = recipeKey(owner, category);
    const keys = (await imageRecipeStore.keys()).filter((key) => key.startsWith(prefix));
    const items = await Promise.all(keys.map(async (key) => ({ key, data: await imageRecipeStore.getItem<T>(key) })));
    return items.filter((item): item is { key: string; data: T } => Boolean(item.data && typeof item.data.prompt === "string" && Array.isArray(item.data.references)))
        .sort((a, b) => b.data.updatedAt - a.data.updatedAt);
}

// Duplicated browser tabs can inherit sessionStorage. Only one live document may write a slot.
let tab: Promise<{ id: string; previous: string }> | undefined;
export function recipeTab() {
    return tab ||= new Promise((resolve) => {
        const key = "image-recipe-tab";
        let previous = "";
        try { previous = sessionStorage.getItem(key) || ""; } catch { /* Storage disabled */ }
        const assign = (id: string) => {
            try { sessionStorage.setItem(key, id); } catch { /* Use the in-memory identity */ }
            resolve({ id, previous });
        };
        if (!navigator.locks) return assign(nanoid());
        const claim = async (id: string): Promise<void> => {
            await navigator.locks.request("danqing-" + id, { ifAvailable: true }, (lock) => {
                if (!lock) return claim(nanoid());
                assign(id);
                return new Promise<void>(() => {}); // Held for this document's lifetime.
            });
        };
        void claim(previous || nanoid()).catch(() => assign(nanoid()));
    });
}

export async function loadTabDraft(owner: string) {
    const { id, previous } = await recipeTab();
    const key = recipeKey(owner, "draft", id);
    await recipeWrites(key);
    const current = await imageRecipeStore.getItem<StoredRecipe>(key);
    if (current) return { key, data: current };
    const drafts = await listRecipes(owner, "draft");
    const from = drafts.find((entry) => entry.key === recipeKey(owner, "draft", previous)) || drafts[0];
    return { key, data: from?.data };
}
