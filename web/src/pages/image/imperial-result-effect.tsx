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
        if (!canvas || effects === "silent" || (kind === "result" && !freshMoment(at))) return;
        const daily = effects === "daily";
        const waiting = kind === "request";
        const end = waiting ? (daily ? 460 : 2950) : (daily ? 420 : 700);
        let visible = false;
        let started = false;
        let disposed = false;
        let stop: (() => void) | undefined;
        let orbit: Animation | undefined;
        const foreground = () => !disposed && visible && !document.hidden && canvas.isConnected;

        // Only the introduction and the finishing flash are one-shot. A waiting task
        // keeps moving by rotating the last bitmap, without a continuous paint loop.
        const begin = async () => {
            started = true;
            const intro = freshMoment(at) && await claimOnce(user, kind, token, () => freshMoment(at) && foreground());
            if (!foreground()) {
                started = false;
                return;
            }
            if (!intro && !waiting) return dispose();
            const layer = makeLayer(canvas, 1.4);
            if (!layer) return dispose();
            const draw = (ms: number) => drawResult(layer, ms, end, references, daily, ratio);
            const settle = () => {
                stop = undefined;
                delete canvas.dataset.playing;
                if (!waiting) return dispose();
                draw(end);
                orbit = canvas.animate([{ transform: "rotate(0turn)" }, { transform: "rotate(1turn)" }], {
                    duration: daily ? 5800 : 19400,
                    iterations: Infinity,
                });
                if (!foreground()) orbit.pause();
            };
            if (!intro) return settle();
            canvas.dataset.playing = kind;
            stop = playTimeline(end, draw, settle);
        };
        const update = () => {
            if (orbit) {
                if (foreground()) orbit.play();
                else orbit.pause();
            } else if (foreground() && !started) {
                void begin();
            } else if (!foreground() && stop) {
                stop();
                stop = undefined;
                delete canvas.dataset.playing;
                canvas.width = 1;
                // A receipt already claimed cannot run its intro on re-entry.
                if (!waiting) return dispose();
                started = false;
            }
        };
        const observer = new IntersectionObserver(([entry]) => {
            visible = entry.isIntersecting && entry.intersectionRatio >= 0.05;
            update();
        }, { threshold: 0.05 });
        observer.observe(canvas);
        document.addEventListener("visibilitychange", update);
        function dispose() {
            if (disposed || !canvas) return;
            disposed = true;
            observer.disconnect();
            document.removeEventListener("visibilitychange", update);
            stop?.();
            orbit?.cancel();
            delete canvas.dataset.playing;
            canvas.width = 1;
        }
        return dispose;
    }, [kind, token, at, user, references, ratio, effects]);
    return <canvas ref={ref} aria-hidden="true" className="pointer-events-none absolute inset-0 size-full" data-imperial-result={kind} />;
}
