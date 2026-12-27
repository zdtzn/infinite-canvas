import { useState } from "react";

import type { ImperialEffects } from "./imperial-events";
import { ImperialSeal } from "./imperial-seal";
import "./imperial-emblem.css";

// Only the open nameplate and the administrator's preview mount the full insignia.
// Keep the cached header seal in the same space while the larger artwork decodes.
export function ImperialEmblem({ effects }: { effects: ImperialEffects }) {
    const [ready, setReady] = useState(false);
    return (
        <div className="imperial-emblem" aria-hidden="true" data-effects={effects}>
            <svg viewBox="-180 -100 360 200" fill="none" stroke="currentColor" strokeWidth=".65">
                <circle r="94" opacity=".35" />
                <circle r="89" strokeDasharray="1 5" />
                <circle r="75" opacity=".48" />
                <path opacity=".6" d="M-174 -15Q0 70 174 -15M-174 15Q0 -70 174 15M-153 0H153" />
                <path fill="currentColor" d="M-132 0l6 -3 6 3-6 3zM132 0l-6 -3-6 3 6 3z" />
                <path stroke="none" fill="#ffe9b5" d="M-108 -52l1.5 6.5 6.5 1.5-6.5 1.5-1.5 6.5-1.5-6.5-6.5-1.5 6.5-1.5zM118 27l1 5 5 1-5 1-1 5-1-5-5-1 5-1z" />
                <g className="imperial-emblem-orbit">
                    <circle r="94" strokeDasharray="45 250.31" strokeWidth="1.2" />
                    <path d="M94 -5l4 5-4 5-4-5zM-94 -5l4 5-4 5-4-5z" fill="#fff4cc" />
                </g>
            </svg>
            {!ready && <ImperialSeal decorative className="imperial-emblem-placeholder" />}
            <img src="/cultivation-realms/insignia/realm-dou-emperor.webp" width={640} height={640} decoding="async" alt=""
                className="imperial-emblem-art" data-ready={ready} onLoad={() => setReady(true)} />
            <i />
        </div>
    );
}
