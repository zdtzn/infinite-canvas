import type { CultivationBreakthrough } from "@/services/server-api";

import { DOU_EMPEROR_REALM_ID, type ImperialEffects } from "../../../../shared/imperial-settings";
export { DOU_EMPEROR_REALM_ID, type ImperialEffects };

export function isEmperorPromotion(event: CultivationBreakthrough | null | undefined, currentStage: string) {
    return Boolean(
        event &&
        ["automatic", "approved"].includes(event.status) &&
        event.toRealmId === DOU_EMPEROR_REALM_ID &&
        event.fromRealmId &&
        event.fromRealmId !== event.toRealmId &&
        event.toStageId === currentStage,
    );
}

export function resolveEffects(enabled: boolean, reduced: boolean, choice: ImperialEffects): ImperialEffects {
    return enabled && !reduced ? choice : "silent";
}

export type EffectStore = Pick<Storage, "getItem" | "setItem">;
const memory = new Map<string, string[]>();

// Small bounded receipt lists only. The browser lock serializes competing tabs when supported.
export async function claimOnce(
    userId: string,
    kind: "welcome" | "promotion" | "request" | "result" | "canvas",
    id: string,
    current: () => boolean,
    store?: EffectStore,
) {
    if (!userId || !id) return false;
    const key = `infinite-canvas:imperial:seen-${kind}:${userId}`;
    const claim = () => {
        if (!current()) return false;
        let previous = memory.get(key) || [];
        try {
            const saved = JSON.parse((store || window.localStorage).getItem(key) || "[]");
            if (Array.isArray(saved)) previous = [...new Set([...saved, ...previous])];
        } catch {
            /* This tab can still suppress repeats while storage is unavailable. */
        }
        if (previous.includes(id)) return false;
        const next = [id, ...previous].slice(0, kind === "welcome" ? 2 : 64);
        memory.set(key, next);
        try {
            (store || window.localStorage).setItem(key, JSON.stringify(next));
        } catch {
            /* Optional effect. */
        }
        return true;
    };
    try {
        if (typeof navigator !== "undefined" && navigator.locks) return await navigator.locks.request(key, claim);
    } catch {
        /* Some private browsing contexts disallow locks. */
    }
    await Promise.resolve();
    return claim();
}
