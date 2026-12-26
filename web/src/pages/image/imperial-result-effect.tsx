import { useEffect, useRef } from "react";
import { claimOnce, type ImperialEffects } from "@/features/cultivation/imperial-events";
import { makeLayer, playTimeline } from "@/features/cultivation/imperial-paint";
import { drawResult } from "@/features/cultivation/imperial-result-paint";
import { freshMoment, type resultMoment } from "./image-moments";

export default function ImperialResultEffect({
    user, effects, moment: { kind, token, at }, references, ratio,
}: {
    user: string;
    effects: ImperialEffects;
    moment: NonNullable<ReturnType<typeof resultMoment>>;
    references: number;
    ratio?: number;
}) {
    const ref = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        const canvas = ref.current;
        if (!canvas || effects === "silent" || !freshMoment(at) || document.hidden) return;
        let active = true;
        let visible = false;
        let stop: (() => void) | undefined;
        const foreground = () => active && visible && !document.hidden && canvas.isConnected;
        const observer = new IntersectionObserver(([entry]) => {
            visible = entry.isIntersecting && entry.intersectionRatio >= 0.05;
            if (!foreground()) {
                if (stop) clear();
                return;
            }
            void claimOnce(user, kind, token, () => freshMoment(at) && foreground()).then((claimed) => {
                if (!claimed || !foreground()) return;
                const layer = makeLayer(canvas, 1.4);
                if (!layer) return;
                const end = kind === "result" ? (effects === "full" ? 700 : 420) : (effects === "full" ? 2950 : 460);
                const draw = (ms: number) => drawResult(layer, ms, end, references, effects === "daily", ratio);
                canvas.dataset.playing = kind;
                stop = playTimeline(end, draw, () => {
                    observer.disconnect();
                    delete canvas.dataset.playing;
                    draw(end);
                });
            });
        }, { threshold: 0.05 });
        const clear = () => {
            stop?.();
            observer.disconnect();
            delete canvas.dataset.playing;
            canvas.width = 1;
            active = false;
        };
        observer.observe(canvas);
        const expire = window.setTimeout(() => { if (!stop) clear(); }, 1550);
        return () => {
            clearTimeout(expire);
            clear();
        };
    }, [kind, token, at, user, references, ratio, effects]);
    return <canvas ref={ref} aria-hidden="true" className="pointer-events-none absolute inset-0 size-full" data-imperial-result={kind} />;
}
