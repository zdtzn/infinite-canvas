import { RotateCcw, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { useImperialMode } from "./imperial-mode";
import { drawCoronation, type CoronationStage } from "./imperial-coronation";
import { makeLayer, playTimeline } from "./imperial-paint";
import "./imperial-ceremony.css";

export default function ImperialCeremony({ onClose, replay = false }: { onClose: () => void; replay?: boolean }) {
    const { isDouEmperor, effects, reducedMotion } = useImperialMode();
    const dialog = useRef<HTMLDialogElement>(null);
    const [take, setTake] = useState(0);
    const [finished, setFinished] = useState(false);
    const finishRef = useRef(onClose);
    useLayoutEffect(() => {
        finishRef.current = onClose;
    });
    const duration = reducedMotion || effects === "silent" ? 0 : effects === "daily" && !replay ? 480 : 3200;

    useLayoutEffect(() => {
        const root = dialog.current;
        if (!isDouEmperor || !root) return;
        root.showModal();
        return () => root.close();
    }, [isDouEmperor]);

    useEffect(() => {
        const root = dialog.current;
        if (!root || !isDouEmperor) return;
        const emblem = root.querySelector<HTMLImageElement>(".ic-emblem")!;
        const eclipse = root.querySelector<HTMLElement>(".ic-eclipse")!;
        const title = root.querySelector<HTMLElement>(".ic-title")!;
        let stage: CoronationStage | undefined;
        let settled = false;
        let stopped = false;
        let cancel: (() => void) | undefined;
        let timeout = 0;
        const measure = () => {
            const sky = makeLayer(root.querySelector<HTMLCanvasElement>(".ic-sky")!);
            const lightLayer = makeLayer(root.querySelector<HTMLCanvasElement>(".ic-light")!, 1.25);
            if (!sky || !lightLayer) return;
            const box = emblem.getBoundingClientRect();
            const rect = root.getBoundingClientRect();
            stage = {
                sky,
                lightLayer,
                eclipse,
                title,
                emblem,
                cx: box.x - rect.x + box.width / 2,
                cy: box.y - rect.y + box.height / 2,
                r: box.width / 2,
            };
            if (settled) drawCoronation(stage, 3200, true);
        };
        const reveal = () => {
            if (stage && !document.hidden) drawCoronation(stage, 3200, true);
            else {
                eclipse.style.opacity = "0";
                emblem.style.opacity = "1";
                title.style.opacity = "1";
                title.style.transform = "";
            }
        };
        const finish = () => {
            if (stopped || settled) return;
            settled = true;
            if (!replay || document.hidden) return finishRef.current();
            reveal();
            setFinished(true);
        };
        const begin = () => {
            if (stopped || settled || cancel) return;
            window.clearTimeout(timeout);
            if (!stage || document.hidden || duration === 0) return finish();
            if (duration === 480) {
                reveal();
                const animation = emblem.animate([{ opacity: 0.6 }, { opacity: 1 }], { duration });
                timeout = window.setTimeout(finish, duration);
                cancel = () => animation.cancel();
            } else {
                cancel = playTimeline(
                    duration,
                    (ms) => {
                        if (stage) drawCoronation(stage, ms);
                    },
                    finish,
                );
            }
        };
        measure();
        setFinished(false);
        eclipse.style.opacity = "0.88";
        emblem.style.opacity = title.style.opacity = "0";
        timeout = window.setTimeout(begin, 450);
        const images = Array.from(root.querySelectorAll("img"));
        void Promise.allSettled(images.map((img) => img.decode?.())).then(begin);
        const hide = () => {
            if (document.hidden && !settled) finish();
        };
        document.addEventListener("visibilitychange", hide);
        window.addEventListener("resize", measure);
        return () => {
            stopped = true;
            window.clearTimeout(timeout);
            cancel?.();
            window.removeEventListener("resize", measure);
            document.removeEventListener("visibilitychange", hide);
        };
    }, [duration, isDouEmperor, replay, take]);

    if (!isDouEmperor) return null;
    return createPortal(
        <dialog
            ref={dialog}
            className="imperial-ceremony"
            data-phase={finished ? "still" : "playing"}
            aria-label="斗帝登临 · 十一境朝宗"
            onCancel={(event) => {
                event.preventDefault();
                onClose();
            }}
        >
            <div className="ic-backdrop">
                <img src="/cultivation-realms/realm-dou-emperor.webp" fetchPriority="high" alt="" />
            </div>
            <div className="ic-shade" />
            <div className="ic-eclipse" />
            <canvas aria-hidden="true" className="ic-sky" />
            <div className="ic-framing" aria-hidden="true">
                <i />
                <i />
                <i />
                <i />
            </div>
            <div className="ic-sigil">
                <img src="/cultivation-realms/insignia/realm-dou-emperor.webp" fetchPriority="high" alt="斗帝境界徽章" className="ic-emblem" />
            </div>
            <div className="ic-title">
                <div className="ic-flourish">
                    <i />
                    <span>第十二境</span>
                    <i />
                </div>
                <h2 className="ic-rank">斗帝</h2>
                <p className="ic-maxim">万道归一，诸天共尊</p>
            </div>
            <canvas className="ic-light" aria-hidden="true" />
            <div className="ic-actions">
                <button type="button" onClick={onClose}>
                    <X size={16} />
                    {finished ? "返回命宫" : "跳过"}
                </button>
                {finished && duration > 0 && (
                    <button type="button" onClick={() => setTake((index) => index + 1)}>
                        <RotateCcw size={16} />
                        再看一次
                    </button>
                )}
            </div>
        </dialog>,
        document.body,
    );
}
