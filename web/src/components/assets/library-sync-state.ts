export type LibraryState = "ready" | "local" | "loading" | "stale" | "error";

export function librarySyncState(state: LibraryState, hydrated: boolean, pending: number, failed: number) {
    const cloud = {
        local: "云端素材库尚未就绪，当前仅展示本机素材",
        loading: "正在更新云端藏卷…",
        stale: "云端更新失败，已保留上次结果",
        error: "云端藏卷加载失败",
        ready: hydrated ? "" : "正在核对本机素材",
    }[state];
    const queue = [pending ? `${pending} 项等待同步` : "", failed ? `${failed} 项同步失败` : ""].filter(Boolean).join("，");
    const complete = !cloud && !queue;
    return { label: [cloud, queue].filter(Boolean).join(" · ") || "已同步到云端", complete, reload: state === "error" || state === "stale" };
}
