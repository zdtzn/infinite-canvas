import { memo, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref, type RefObject } from "react";
import type { ImperialEffects } from "@/features/cultivation/imperial-events";
import "./imperial-edge-flow.css";

export type EdgeFlow = { emit: (ids: string[]) => void; pause: () => void };
type Track = { id: string; path: string; x: number; y: number; source: SVGPathElement };
type Props = {
    ref: Ref<EdgeFlow>;
    container: RefObject<HTMLDivElement | null>;
    viewport: { x: number; y: number; k: number };
    busy: boolean;
    effects: ImperialEffects;
};

// Read only the existing hit paths. Offscreen and collapsed batch children have no visible track.
function visibleTrack(svg: SVGSVGElement, id: string, bounds: DOMRect): Track | undefined {
    const source = svg.querySelector<SVGPathElement>(`path[data-connection-id="${CSS.escape(id)}"]`);
    const path = source?.getAttribute("d");
    const matrix = source?.getScreenCTM();
    if (!source || !matrix || !path) return;
    const start = source.getPointAtLength(0);
    const end = source.getPointAtLength(source.getTotalLength());
    const visible = [start, end].every(point => {
        const { x, y } = point.matrixTransform(matrix);
        return x > bounds.left && x < bounds.right && y > bounds.top && y < bounds.bottom;
    });
    if (visible) return { id, source, path, x: end.x, y: end.y };
}

// Local SVG only. The project document, image data and canvas render loop are never involved.
export const ImperialEdgeFlow = memo(function ImperialEdgeFlow({ ref, container, viewport, busy, effects }: Props) {
    const layer = useRef<SVGGElement>(null);
    const [tracks, setTracks] = useState<Track[]>([]);
    const burst = useRef({ pending: new Set<string>(), until: 0, timer: 0, active: false });

    function reset() {
        const batch = burst.current;
        window.clearTimeout(batch.timer);
        batch.timer = 0;
        batch.pending.clear();
        if (batch.active) setTracks([]);
        batch.active = false;
    }

    function pause() {
        burst.current.until = performance.now() + 140;
        reset();
    }

    useLayoutEffect(() => {
        pause();
    }, [busy, viewport.x, viewport.y, viewport.k, effects]);
    useLayoutEffect(() => {
        document.addEventListener("visibilitychange", pause);
        return () => {
            document.removeEventListener("visibilitychange", pause);
            window.clearTimeout(burst.current.timer);
        };
    }, []);
    useImperativeHandle(ref, () => ({
        pause,
        emit(ids) {
            const batch = burst.current;
            if (busy || document.hidden || !ids.length || batch.active || batch.until > performance.now()) return;
            ids.forEach(id => batch.pending.add(id));
            if (batch.timer) return;
            batch.timer = window.setTimeout(() => {
                batch.timer = 0;
                const svg = layer.current?.ownerSVGElement;
                const rect = container.current?.getBoundingClientRect();
                const paths: Track[] = [];
                if (svg && rect && !document.hidden) {
                    const max = rect.width < 760 || effects === "daily" ? 4 : 12;
                    for (const id of batch.pending) {
                        const track = visibleTrack(svg, id, rect);
                        if (track) paths.push(track);
                        if (paths.length >= max) break;
                    }
                }
                batch.pending.clear();
                if (paths.length) {
                    batch.active = true;
                    setTracks(paths);
                }
            }, 55);
        },
    }), [busy, effects, container]);

    useLayoutEffect(() => {
        if (!tracks.length) return;
        const expire = window.setTimeout(reset, effects === "daily" ? 490 : 925);
        const observer = new MutationObserver(() => {
            if (tracks.some(({ source, path }) => !source.isConnected || source.getAttribute("d") !== path)) reset();
        });
        for (const { source } of tracks) observer.observe(source, { attributes: true, attributeFilter: ["d"] });
        if (layer.current?.ownerSVGElement) observer.observe(layer.current.ownerSVGElement, { childList: true });
        return () => {
            observer.disconnect();
            clearTimeout(expire);
        };
    }, [tracks, effects]);

    return (
        <g ref={layer} aria-hidden="true" pointerEvents="none" fill="none">
            {tracks.map(({ id, path, x, y }, index) => (
                <g key={id} data-imperial-edge={id} className={effects === "daily" ? "ic-wire is-daily" : "ic-wire"} style={{ animationDelay: `${Math.min(3, index) * 48}ms` }}>
                    <path d={path} pathLength={1} strokeLinecap="round" stroke="#ffbf5d" strokeWidth={3.5 / viewport.k} strokeDasharray=".22 1.2" />
                    <path d={path} pathLength={1} strokeLinecap="round" stroke="#fff3cb" strokeWidth={5 / viewport.k} strokeDasharray=".034 1.2" />
                    <circle cx={x} cy={y} r={7 / viewport.k} fill="#ffe6a2" />
                </g>
            ))}
        </g>
    );
});
