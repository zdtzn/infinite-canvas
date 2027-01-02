import { nanoid } from "nanoid";
import type { WorkRecipe } from "@/lib/work-recipe";

type Payload = { kind: "excerpt"; prompt: string } | { kind: "recipe"; work: WorkRecipe; source: "星标作品" | "洞天" };
let current: { token: string; owner: string; payload: Payload; expires: number } | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;

// A single in-memory handoff, never a URL, router history payload, or storage of conversation text.
export function issueTransfer(owner: string, payload: Payload) {
    const token = nanoid();
    current = { owner, payload, token, expires: Date.now() + 120_000 };
    clearTimeout(timer);
    timer = setTimeout(() => { current = undefined; }, 120_000);
    return { workTransfer: token };
}

export function takeTransfer(owner: string, state: { workTransfer?: string }, now = Date.now()): Payload | null {
    if (!current || current.token !== state.workTransfer) return null;
    const { owner: from, expires, payload } = current;
    current = undefined;
    clearTimeout(timer);
    return owner && from === owner && expires >= now ? payload : null;
}
