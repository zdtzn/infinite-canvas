import { ArrowDown } from "lucide-react";

import { CreationActions } from "@/components/home/creation-actions";
import { LightRays } from "@/components/home/light-rays";
import { LivingWordmark } from "@/components/home/living-wordmark";
import { ImperialSeal } from "./imperial-seal";
import "./imperial-realm.css";

export default function ImperialRealm({ preview = false, still = false }: { preview?: boolean; still?: boolean }) {
    return (
        <section className={`imperial-realm${preview ? " imperial-realm--preview" : ""}`} aria-label={preview ? "帝境外观预览" : "帝境首页"}>
            <picture className="imperial-realm-scene" aria-hidden="true">
                <source media="(max-width: 640px)" srcSet="/imperial/realm-scene-mobile-v2.webp" />
                <img src="/imperial/realm-scene-v2.webp" width={1672} height={941} alt="" loading="eager" fetchPriority="high" decoding="async" />
            </picture>
            <div className="imperial-realm-veil" aria-hidden="true" />
            <LightRays
                still={still}
                raysOrigin="top-center"
                raysColor="#ffd166"
                raysSpeed={0.72}
                lightSpread={0.74}
                rayLength={1.68}
                pulsating
                fadeDistance={1.2}
                saturation={1.16}
                followMouse
                mouseInfluence={0.08}
                noiseAmount={0.045}
                distortion={0.045}
                className="homepage-light-rays is-imperial"
            />
            <div className="imperial-realm-heading">
                {preview && <span className="imperial-realm-kicker">帝境已启</span>}
                <span className="imperial-realm-seal">
                    <ImperialSeal />
                </span>
                <div className="imperial-realm-rank">
                    <i aria-hidden="true" />
                    <span>斗帝 · 诸天至尊</span>
                    <i aria-hidden="true" />
                </div>
                <LivingWordmark still={still} className="imperial-realm-wordmark" sizes="(max-width: 640px) calc(100vw - 32px), (max-height: 740px) 450px, 720px" />
                <p className="font-display">执笔天地，万象由心。</p>
                {preview ? (
                    <span className="imperial-realm-preview-label">帝临模式 · 外观预览</span>
                ) : (
                    <CreationActions />
                )}
            </div>
            {preview && <div className="imperial-realm-footer" aria-hidden="true">
                <span>星河为卷 · 灵感为墨</span>
                <ArrowDown size={14} />
                <span>一念落笔 · 万象成卷</span>
            </div>}
        </section>
    );
}
