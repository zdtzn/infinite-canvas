import { App } from "antd";
import { useCallback, useEffect, useRef } from "react";
import { useImperialMode } from "./imperial-mode";

// Only live, complete batches call this handler. Restores and history have no submission callback.
export function useGenerationSettlement() {
    const { effects, generationSuccessMessage } = useImperialMode();
    const { message } = App.useApp();
    const pending = useRef({ batches: 0, images: 0, timer: 0, mounted: false });
    useEffect(() => {
        const state = pending.current;
        state.mounted = true;
        const reset = () => {
            window.clearTimeout(state.timer);
            state.images = state.batches = state.timer = 0;
        };
        document.addEventListener("visibilitychange", reset);
        return () => {
            state.mounted = false;
            document.removeEventListener("visibilitychange", reset);
            reset();
        };
    }, [effects]);
    const current = useRef(effects);
    current.current = effects;
    return useCallback((count: number, title: string) => {
        const state = pending.current;
        if (!state.mounted || document.hidden) return;
        if (effects === "silent" || effects !== current.current) {
            void message.success(title);
            return;
        }
        state.images += count;
        if (state.batches++) return;
        state.timer = window.setTimeout(() => {
            const summary = state.batches > 1 ? `${state.batches} 组共生成 ${state.images} 张图片` : title;
            state.images = state.batches = state.timer = 0;
            if (state.mounted && !document.hidden) void message.success(generationSuccessMessage(summary));
        }, 320);
    }, [effects, generationSuccessMessage, message]);
}
