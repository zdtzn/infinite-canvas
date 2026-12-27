import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router-dom";

import { claimOnce, isEmperorPromotion } from "./imperial-events";
import { localDayKey, useImperialMode } from "./imperial-mode";
import { useCultivationProfile } from "./queries";
import "./imperial-welcome.css";

export function ImperialWelcome() {
    const { effects, imperialWelcomeEnabled } = useImperialMode();
    const { data } = useCultivationProfile();
    const { pathname } = useLocation();
    const user = data?.userId;
    const promotion = isEmperorPromotion(data?.breakthrough, data?.stageId || "");
    const [arrival, setArrival] = useState("");
    const canvas = useRef<HTMLCanvasElement>(null);
    const day = localDayKey();
    const enabled = imperialWelcomeEnabled && effects !== "silent";

    useEffect(() => {
        if (!user || !enabled) return;
        try {
            if (window.localStorage.getItem(`infinite-canvas:imperial:welcome-seen:${user}:v3:${day}`) === "true") return;
        } catch {
            // claimOnce still deduplicates in memory when browser storage is blocked.
        }
        let active = true;
        const current = () => active && !document.hidden;
        const arrive = () => {
            if (!current()) return;
            void claimOnce(user, "welcome", day, current).then((first) => {
                if (current() && first && !promotion) setArrival(user);
            });
        };
        arrive();
        document.addEventListener("visibilitychange", arrive);
        return () => {
            active = false;
            document.removeEventListener("visibilitychange", arrive);
        };
    }, [user, day, enabled, promotion]);

    useEffect(() => {
        if (!arrival) return;
        const layer = canvas.current;
        const seal = document.querySelector<HTMLImageElement>("[data-imperial-destination] img");
        const finish = () => setArrival("");
        if (!enabled || promotion || !seal || !layer || arrival !== user || document.hidden) return finish();
        let active = true;
        let stop: (() => void) | undefined;
        const target = seal.getBoundingClientRect();
        if (!target.width || !target.height) return finish();
        const glow = seal.animate?.([{ filter: "none" }, { filter: "drop-shadow(0 0 8px #ffd17b)", offset: 0.79 }, { filter: "none" }], {
            duration: effects === "daily" ? 480 : 900,
        });
        if (effects === "daily") {
            const timer = window.setTimeout(finish, 480);
            stop = () => window.clearTimeout(timer);
        } else {
            void Promise.all([import("./imperial-paint"), import("./imperial-arrival")])
                .then(([{ makeLayer, playTimeline }, { drawArrival }]) => {
                    if (!active) return;
                    const sky = makeLayer(layer, 1.25);
                    if (!sky || document.hidden) return finish();
                    const radius = Math.min(sky.w * 0.23, sky.h * 0.14, 204);
                    const from = document.querySelector(".imperial-realm-seal")?.getBoundingClientRect();
                    const x = from?.width ? from.x + from.width / 2 : sky.w / 2;
                    const y = from?.height ? from.y + from.height / 2 : sky.h * 0.3;
                    stop = playTimeline(
                        900,
                        (time) => drawArrival(sky, time, seal, x, y, radius, target.x + target.width / 2, target.y + target.height / 2),
                        finish,
                    );
                })
                .catch(() => {
                    if (active) finish();
                });
        }
        window.addEventListener("resize", finish);
        return () => {
            active = false;
            stop?.();
            glow?.cancel();
            window.removeEventListener("resize", finish);
        };
    }, [arrival, user, enabled, effects, promotion]);

    useEffect(() => {
        setArrival("");
    }, [pathname]);
    if (!arrival || arrival !== user || !enabled || promotion) return null;
    return createPortal(<canvas ref={canvas} className="imperial-arrival-trail" aria-hidden="true" />, document.body);
}
