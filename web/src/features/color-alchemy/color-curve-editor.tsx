import { useRef, useState, type PointerEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import { addCurvePoint, moveCurvePoint } from "./color-curves";
import { COLOR_CURVE_CHANNELS, type ColorCurve, type ColorCurveChannel } from "./types";
import { createDefaultColorCurve, MAX_CURVE_POINTS } from "./settings";

const labels = { rgb: "RGB", red: "红", green: "绿", blue: "蓝" };
const strokes = { rgb: "var(--lc-fg)", red: "#e96a64", green: "#4cba87", blue: "#598ff2" };
const level = (n: number) => Math.round(n * 255);

export function ColorCurveEditor({ curves, onChange, onCommit }: { curves: Record<ColorCurveChannel, ColorCurve>; onChange: (channel: ColorCurveChannel, points: ColorCurve) => void; onCommit: () => void }) {
    const [channel, setChannel] = useState<ColorCurveChannel>("rgb");
    const [selected, setSelected] = useState(0);
    const drag = useRef<{ id: number; index: number; dirty: boolean } | null>(null);
    const press = useRef<{ handle: HTMLElement; repeated: boolean } | null>(null);
    const points = curves[channel];
    const index = Math.min(selected, points.length - 1);
    const current = points[index];
    const removable = index > 0 && index < points.length - 1;
    const commit = (value: ColorCurve, next: number) => {
        setSelected(next);
        onChange(channel, value);
        onCommit();
    };
    const remove = (i: number) => {
        if (i > 0 && i < points.length - 1)
            commit(
                points.filter((_, n) => n !== i),
                i - 1,
            );
    };
    const position = (event: PointerEvent<HTMLDivElement>) => {
        const box = event.currentTarget.getBoundingClientRect();
        return { x: (event.clientX - box.left) / box.width, y: 1 - (event.clientY - box.top) / box.height };
    };
    const start = (event: PointerEvent<HTMLDivElement>) => {
        if (drag.current || !event.isPrimary || event.button !== 0) return;
        const graph = event.currentTarget;
        const handle = (event.target as Element).closest<HTMLElement>("[data-point]");
        // A touch double-click may target a point created under the finger, even after a tap outside the graph.
        press.current = handle ? { handle, repeated: press.current?.handle === handle } : null;
        let next: number;
        if (handle) {
            next = Number(handle.dataset.point);
        } else {
            const addition = addCurvePoint(points, position(event));
            if (!addition) return;
            next = addition.index;
            onChange(channel, addition.points);
        }
        event.preventDefault();
        graph.focus({ preventScroll: true });
        setSelected(next);
        drag.current = { id: event.pointerId, index: next, dirty: !handle };
        // Keep the handle as the target of a double-click. Drag events bubble up to the graph.
        (handle ?? graph).setPointerCapture(event.pointerId);
    };
    const finish = (event: PointerEvent<HTMLDivElement>) => {
        const active = drag.current;
        if (!active || active.id !== event.pointerId) return;
        drag.current = null;
        if (active.dirty) onCommit();
    };
    const insertMidpoint = () => {
        let left = 0;
        for (let i = 1; i < points.length - 1; i++) {
            if (points[i + 1].x - points[i].x > points[left + 1].x - points[left].x) left = i;
        }
        const a = points[left],
            b = points[left + 1];
        const result = addCurvePoint(points, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
        if (result) commit(result.points, result.index);
    };
    return (
        <div className="lc-curves">
            <div className="lc-curve-channels" role="group" aria-label="曲线通道">
                {COLOR_CURVE_CHANNELS.map((key) => (
                    <button
                        type="button"
                        key={key}
                        aria-pressed={channel === key}
                        onClick={() => {
                            setChannel(key);
                            setSelected(0);
                        }}
                    >
                        <i style={{ background: strokes[key] }} />
                        {labels[key]}
                    </button>
                ))}
                <button type="button" onClick={() => commit(createDefaultColorCurve(), 0)}>
                    重置通道
                </button>
            </div>
            <div
                className="lc-curve-graph"
                role="group"
                aria-label={`${labels[channel]} 曲线，左右调整输入，上下调整输出，Delete 删除中间点`}
                tabIndex={0}
                onPointerDown={start}
                onPointerMove={(event) => {
                    const active = drag.current;
                    if (!active || active.id !== event.pointerId) return;
                    active.dirty = true;
                    onChange(channel, moveCurvePoint(points, active.index, position(event)));
                }}
                onPointerUp={finish}
                onLostPointerCapture={finish}
                onPointerCancel={finish}
                onDoubleClick={(event) => {
                    const point = (event.target as Element).closest<HTMLElement>("[data-point]");
                    if (!point || !press.current?.repeated || press.current.handle !== point) return;
                    press.current = null;
                    remove(Number(point.dataset.point));
                }}
                onKeyDown={(event) => {
                    if (event.altKey || event.metaKey || event.ctrlKey || drag.current) return;
                    const step = (event.shiftKey ? 10 : 1) / 255;
                    const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
                    const dy = event.key === "ArrowDown" ? -step : event.key === "ArrowUp" ? step : 0;
                    if (dx || dy) {
                        event.preventDefault();
                        commit(moveCurvePoint(points, index, { x: current.x + dx, y: current.y + dy }), index);
                    } else if (event.key === "Delete" || event.key === "Backspace") {
                        event.preventDefault();
                        remove(index);
                    }
                }}
            >
                <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
                    <path d="M0 100L100 0" stroke="currentColor" opacity=".35" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
                    <polyline fill="none" strokeWidth="2" stroke={strokes[channel]} vectorEffect="non-scaling-stroke" points={points.map(({ x, y }) => `${x * 100},${100 - y * 100}`).join(" ")} />
                </svg>
                {points.map((point, i) => (
                    <span key={i} data-point={i} data-active={i === index} style={{ left: `${point.x * 100}%`, top: `${(1 - point.y) * 100}%` }} />
                ))}
            </div>
            <div className="lc-point-controls">
                <select aria-label="选择曲线点" value={index} onChange={(e) => setSelected(Number(e.target.value))}>
                    {points.map((_, i) => (
                        <option value={i} key={i}>
                            点 {i + 1}
                        </option>
                    ))}
                </select>
                <output aria-live="polite">
                    输入 {level(current.x)}　输出 {level(current.y)}
                </output>
                <button type="button" className="color-subtle-icon" title="添加中间点" aria-label="添加中间点" disabled={points.length >= MAX_CURVE_POINTS} onClick={insertMidpoint}>
                    <Plus size={15} />
                </button>
                <button type="button" className="color-subtle-icon" title="删除控制点" aria-label="删除控制点" disabled={!removable} onClick={() => remove(index)}>
                    <Trash2 size={14} />
                </button>
            </div>
            <p className="lc-note">{points.length === MAX_CURVE_POINTS ? "已到 16 个点，删除中间点后可继续添加。" : "点按加点，拖动或用方向键调节。双击中间点可删除。"}</p>
        </div>
    );
}
