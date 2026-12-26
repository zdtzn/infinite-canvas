import localforage from "localforage";
import { nanoid } from "nanoid";
import { assignAliases, cleanRecipeConfig, storeReference, type ImageRecipe, type RecipeConfig, type RecipeReference } from "@/lib/image-recipe";

export const imageRecipeStore = localforage.createInstance({ name: "infinite-canvas", storeName: "image_recipes", driver: localforage.INDEXEDDB });
type Category = "draft" | "group" | "star";

export function recipeKey(owner: string, category: Category, id = "") {
    return `${category}:${encodeURIComponent(owner)}:${id}`;
}

export function serializeRecipe(recipe: ImageRecipe, config: RecipeConfig, submitted: boolean, title = "") {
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

export async function readRecipe(saved: Pick<StoredRecipe, "prompt" | "references" | "review">, resolve: Resolver): Promise<ImageRecipe> {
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

const slotName = (id: string) => "danqing-" + id;

// Older browsers cannot hold a Web Lock. Ask peers before removing an open slot.
// The channel carries a liveness check only, never the prompt or account details.
function watchDraftSlot(id: string) {
    if (typeof BroadcastChannel === "undefined") return;
    try {
        const channel = new BroadcastChannel(slotName(id));
        channel.onmessage = ({ data }) => { if (data === "check") channel.postMessage("busy"); };
        window.addEventListener("pagehide", (event) => {
            channel.close();
            if (event.persisted) window.addEventListener("pageshow", () => watchDraftSlot(id), { once: true });
        }, { once: true });
    } catch { /* Storage partitions can disallow messaging. */ }
}

async function anotherTabUses(slot: string) {
    if (typeof BroadcastChannel === "undefined") return false;
    const channel = new BroadcastChannel(slot);
    try {
        return await new Promise<boolean>((resolve) => {
            const timer = window.setTimeout(() => resolve(false), 250);
            channel.onmessage = ({ data }) => {
                if (data !== "busy") return;
                window.clearTimeout(timer);
                resolve(true);
            };
            channel.postMessage("check");
        });
    } finally { channel.close(); }
}

export async function removeOtherDraft(key: string, expected: StoredRecipe) {
    const slot = slotName(key.slice(key.lastIndexOf(":") + 1));
    const remove = async () => {
        const current = await imageRecipeStore.getItem<StoredRecipe>(key);
        if (current && JSON.stringify(current) !== JSON.stringify(expected)) return "changed";
        if (current) await imageRecipeStore.removeItem(key);
        return "removed";
    };
    if (navigator.locks) {
        return navigator.locks.request(slot, { ifAvailable: true }, (lock) => lock ? remove() : "busy");
    }
    return await anotherTabUses(slot) ? "busy" : remove();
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
        const fallback = () => {
            // Duplicating a live page copies sessionStorage. Only a page that
            // actually left (and cannot return from bfcache) may pass on its slot.
            const handoff = key + ":vacant";
            let id = nanoid();
            try {
                const vacant = sessionStorage.getItem(handoff);
                sessionStorage.removeItem(handoff);
                if (previous && vacant === previous) id = previous;
                window.addEventListener("pagehide", (event) => {
                    if (event.persisted) return;
                    try { sessionStorage.setItem(handoff, id); } catch { /* Fall back to a fresh slot. */ }
                });
            } catch { /* No sessionStorage. Keep the new identity. */ }
            watchDraftSlot(id);
            assign(id);
        };
        if (!navigator.locks) return fallback();
        const claim = async (id: string): Promise<void> => {
            await navigator.locks.request(slotName(id), { ifAvailable: true }, (lock) => {
                if (!lock) return claim(nanoid());
                assign(id);
                return new Promise<void>(() => {}); // Held for this document's lifetime.
            });
        };
        void claim(previous || nanoid()).catch(fallback);
    });
}

// Use the same last-edit handoff as the canvas. Only unsaved, serialized recipe
// fields cross a reload in this tab. The permanent copy stays in localForage.
type ReloadStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const reloadKey = (key: string) => "image-reload:" + key;

export function stageDraftReload(key: string, data: StoredRecipe, storage?: ReloadStore) {
    try {
        (storage || window.sessionStorage).setItem(reloadKey(key), JSON.stringify(data));
        return true;
    } catch {
        return false;
    }
}

export function clearDraftReload(key: string, saved: StoredRecipe, storage?: ReloadStore) {
    try {
        const store = storage || window.sessionStorage;
        const current = store.getItem(reloadKey(key));
        if (current && (current === JSON.stringify(saved) || JSON.parse(current).updatedAt < saved.updatedAt)) store.removeItem(reloadKey(key));
    } catch {
        // The durable write already succeeded.
    }
}

export function restoreDraftReload(key: string, saved: StoredRecipe | null, storage?: ReloadStore): StoredRecipe | undefined {
    try {
        const store = storage || window.sessionStorage;
        if (saved) clearDraftReload(key, saved, store);
        const value = store.getItem(reloadKey(key));
        const draft = value && JSON.parse(value);
        if (draft && Number.isFinite(draft.updatedAt) && typeof draft.prompt === "string" &&
            Array.isArray(draft.references) && Array.isArray(draft.review) && draft.config) return draft;
    } catch {
        // Continue with the durable draft if the temporary handoff is unavailable.
    }
}

export async function loadTabDraft(owner: string, capture = false) {
    const { id, previous } = await recipeTab();
    const key = recipeKey(owner, "draft", id);
    await recipeWrites(key);
    const current = await imageRecipeStore.getItem<StoredRecipe>(key);
    // A copied tab or a browser without Web Locks gets a new write key.
    // Read the old slot once, then only ever save to this document's own key.
    const pending = restoreDraftReload(key, current);
    const source = !pending && !current && previous ? recipeKey(owner, "draft", previous) : key;
    const saved = source === key ? current : await imageRecipeStore.getItem<StoredRecipe>(source);
    const interrupted = source === key ? pending : restoreDraftReload(source, saved);
    const data = interrupted || saved || (await listRecipes(owner, "draft"))[0]?.data;
    // A second editor must own the exact recipe it displayed, even before the first
    // keystroke. The home screen only previews the latest draft and never forks it.
    if (!data || (!interrupted && (current || !capture))) return { key, data };
    try {
        await saveRecipe(key, data);
        if (interrupted) clearDraftReload(source, data);
        return { key, data };
    } catch {
        if (stageDraftReload(key, data) && source !== key && interrupted) clearDraftReload(source, data);
        return { key, data, unsaved: true };
    }
}
