import { useRef } from "react";

import { CreationActions } from "@/components/home/creation-actions";
import { LightRays } from "@/components/home/light-rays";
import { LivingWordmark } from "@/components/home/living-wordmark";
import { useCultivationProfile } from "@/features/cultivation/queries";
import { useImperialMode } from "@/features/cultivation/imperial-mode";
import { PUBLIC_MODE } from "@/constant/runtime-config";
import ImperialRealm from "@/features/cultivation/imperial-realm";
import { cn } from "@/lib/utils";
import { StudioRail } from "./studio-rail";
import { HomeShowcase } from "./home-showcase";
import "./home.css";

export default function IndexPage() {
    const pageRef = useRef<HTMLElement>(null);
    const { data: cultivation } = useCultivationProfile();
    const { isImperialMode, effects, reducedMotion } = useImperialMode();

    return (
        <main ref={pageRef} className={cn("home-page h-full overflow-y-auto text-foreground", isImperialMode && "home-page--imperial")}>
            <div className="home-hero-stage">
                {isImperialMode ? (
                    <ImperialRealm still={effects !== "full"} />
                ) : (
                    <section className="shj-hero" aria-label="山门">
                        <img className="shj-hero-image" src="/images/hero-main.webp" alt="" aria-hidden="true" loading="eager" fetchPriority="high" decoding="async" />
                        <div className="shj-hero-stars" aria-hidden />
                        <div className="shj-hero-mist" aria-hidden />
                        <LightRays
                            raysOrigin="top-center"
                            raysColor="#59d3ff"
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
                            className="homepage-light-rays"
                        />
                        <div className="shj-hero-motes" aria-hidden />
                        <div className="shj-grain" aria-hidden />
                        <div className="home-heading">
                            <span className="shj-hero-eyebrow" aria-hidden="true">Infinite Canvas</span>
                            <LivingWordmark className="home-wordmark" sizes="(max-width: 640px) calc(100vw - 40px), 760px" />
                            <p className="font-display">一笔落，万象生。</p>
                            <CreationActions />
                        </div>
                    </section>
                )}
                <div className="home-hero-ink-fade" aria-hidden="true">
                    <svg viewBox="0 0 1440 140" preserveAspectRatio="none" fill="none">
                        <path className="home-hills-back" d="M0 10Q72 23 115 55T268 80Q432 73 545 99T820 102Q977 78 1050 89T1250 62Q1380 23 1440 12V140H0Z" />
                        <path className="home-hills-front" d="M0 47Q90 32 206 84T553 107T856 107T1250 70Q1378 37 1440 57V140H0Z" />
                        <path d="M0 32C165 50 131 103 426 103S925 124 1175 85S1312 48 1440 33 M0 74Q83 47 194 81T511 110 M1440 82Q1348 43 1207 85T940 110" />
                    </svg>
                </div>
                <StudioRail imperial={isImperialMode} profile={cultivation} showProfile={PUBLIC_MODE || !!cultivation} />
            </div>
            <HomeShowcase pageRef={pageRef} reducedMotion={reducedMotion} />
        </main>
    );
}
