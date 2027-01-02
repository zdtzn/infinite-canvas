import { workAssetKey, type WorkRecipe } from "@/lib/work-recipe";
import type { GeneratedImage } from "./image-generation-runtime";
import { imageRecipeStore, recipeKey } from "./image-recipes";

export type WorkStar = {
    id: string;
    logId?: string;
    jobId?: string;
    storageKey: string;
    thumbnailKey?: string;
    width: number;
    height: number;
    recipe: WorkRecipe;
    createdAt: number;
};

type Change = { add: WorkStar } | { remove: string } | { deleted: { logs: string[]; images: string[]; jobs: string[] } };
export type StarStore = {
    read: (key: string) => Promise<WorkStar[]>;
    write: (key: string, values: WorkStar[]) => Promise<unknown>;
};

const storage: StarStore = {
    read: async key => await imageRecipeStore.getItem<WorkStar[]>(key) || [],
    write: (key, list) => imageRecipeStore.setItem(key, list),
};

export function createStar(image: GeneratedImage, recipe: WorkRecipe, logId?: string): WorkStar {
    const storageKey = workAssetKey(image.storageKey || image.dataUrl);
    if (!storageKey || image.persisted === false) throw new Error("请先完成图片保存，再添加星标");
    return {
        id: image.id, jobId: image.serverJobId, logId,
        storageKey, thumbnailKey: workAssetKey(image.thumbnailKey),
        width: image.width, height: image.height, recipe, createdAt: Date.now(),
    };
}

export function starChange(list: WorkStar[], change: Change) {
    if ("deleted" in change) {
        const { logs, images, jobs } = change.deleted;
        return list.filter(item => !images.includes(item.id) && !(item.logId && logs.includes(item.logId)) && !(item.jobId && jobs.includes(item.jobId)));
    }
    if ("remove" in change) return list.filter(item => item.id !== change.remove);
    if (list.some(item => item.id === change.add.id)) return list;
    if (list.length >= 6) throw new Error("已星标 6 张作品，请先在「星标作品」中取消一张");
    return [change.add, ...list];
}

const keyFor = (owner: string) => recipeKey(owner, "star", "shelf");
export const readStars = (owner: string) => owner ? storage.read(keyFor(owner)) : Promise.resolve([]);
const writes = new Map<string, Promise<unknown>>();

// One atomic record per owner. Queue in-tab edits even if a previous storage operation failed.
export async function persistStarChange(owner: string, change: Change, current: () => boolean, store = storage) {
    if (!owner || !current()) return null;
    const key = keyFor(owner);
    const update = async () => {
        const previous = await store.read(key);
        if (!current()) return null;
        const next = starChange(previous, change);
        if (next !== previous && (next.length !== previous.length || "add" in change)) await store.write(key, next);
        return current() ? next : null;
    };
    const run = async () => typeof navigator !== "undefined" && navigator.locks ? navigator.locks.request(key, update) : update();
    const operation = (writes.get(key) || Promise.resolve()).then(run, run);
    writes.set(key, operation);
    try {
        return await operation;
    } finally {
        if (writes.get(key) === operation) writes.delete(key);
    }
}
