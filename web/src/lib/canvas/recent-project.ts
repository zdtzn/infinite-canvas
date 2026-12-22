type Recent = { id: string; updatedAt: string };

const key = (owner: string) => `infinite-canvas:recent:${owner || "local"}`;

export function rememberCanvas(owner: string, id: string) {
    try { localStorage.setItem(key(owner), JSON.stringify({ id, at: Date.now() })); } catch { /* Fall back to modification time. */ }
}

export function recentCanvasId(projects: readonly Recent[], owner: string) {
    const latest = projects.reduce<Recent | undefined>((best, item) =>
        !best || Date.parse(item.updatedAt) > Date.parse(best.updatedAt) ? item : best, undefined);
    try {
        const opened = JSON.parse(localStorage.getItem(key(owner)) || "null");
        if (latest && opened?.at >= Date.parse(latest.updatedAt) && projects.some((p) => p.id === opened.id)) return opened.id as string;
    } catch { /* Missing or unavailable browser preference. */ }
    return latest?.id;
}
