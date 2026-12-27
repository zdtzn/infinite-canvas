import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Image } from "antd";
import { ArrowRight, Pause, Play } from "lucide-react";
import { Link } from "react-router-dom";

import { DriftWall } from "@/components/home/drift-wall";
import { promptImageCandidates, promptOriginalUrl } from "@/components/prompts/prompt-cover";
import { fetchHomepagePromptCovers, type PromptCover } from "@/services/api/prompts";
import { preloadRoute } from "@/lib/route-loaders";
import { usePromptSourceStore } from "@/stores/use-prompt-source-store";
import { HOMEPAGE_PROMPT_ROTATION_MS, HOMEPAGE_PROMPT_WINDOW_SIZE, promptIdentity, selectHomepagePromptShowcase, selectHomepagePromptWindow } from "./showcase";
import { observeHomepageShowcase } from "./loading";

export function HomeShowcase({ pageRef, reducedMotion }: { pageRef: RefObject<HTMLElement | null>; reducedMotion: boolean }) {
    const [showcaseStatus, setShowcaseStatus] = useState<"loading" | "ready" | "error">("loading");
    const [showcaseRetry, setShowcaseRetry] = useState(0);
    const [promptShowcase, setPromptShowcase] = useState<PromptCover[]>([]);
    const [showcaseOffset, setShowcaseOffset] = useState(0);
    const [showcaseHovered, setShowcaseHovered] = useState(false);
    const [previewIndex, setPreviewIndex] = useState(0);
    const [previewOpen, setPreviewOpen] = useState(false);
    const [previewScroll, setPreviewScroll] = useState<number | null>(null);
    const showcaseRef = useRef<HTMLDivElement>(null);
    const [showcaseEnabled, setShowcaseEnabled] = useState(false);
    const [paused, setPaused] = useState(false);
    const [galleryVisible, setGalleryVisible] = useState(false);
    const [galleryFocused, setGalleryFocused] = useState(false);
    const galleryPaused = paused || previewScroll !== null || galleryFocused || reducedMotion;
    const promptSourcesRevision = usePromptSourceStore((state) => state.sources.map((source) => [source.id, source.name, source.githubUrl, source.enabled ? "1" : "0", source.script].join("\n")).join("\n---\n"));
    const visiblePromptShowcase = useMemo(() => selectHomepagePromptWindow(promptShowcase, showcaseOffset), [promptShowcase, showcaseOffset]);
    const promptIndexes = useMemo(() => new Map(promptShowcase.map((item, index) => [promptIdentity(item), index])), [promptShowcase]);
    const driftWallItems = useMemo(
        () =>
            visiblePromptShowcase.map((item) => ({
                id: promptIdentity(item),
                title: item.title,
                imageSources: promptImageCandidates(item.coverUrl, 760),
                originalIndex: promptIndexes.get(promptIdentity(item)) ?? 0,
            })),
        [promptIndexes, visiblePromptShowcase],
    );
    const previewItems = useMemo(() => promptShowcase.map((item) => ({ src: promptOriginalUrl(item.coverUrl), alt: item.title, decoding: "async" as const, referrerPolicy: "no-referrer" as const })), [promptShowcase]);

    useLayoutEffect(() => {
        const target = document.activeElement;
        if (galleryFocused && target && showcaseRef.current?.contains(target)) target.scrollIntoView({ block: "nearest" });
    }, [galleryFocused]);

    useEffect(() => observeHomepageShowcase(showcaseRef.current, () => setShowcaseEnabled(true)), []);

    useEffect(() => {
        if (!showcaseEnabled) return;
        let active = true;
        setShowcaseStatus("loading");
        setPromptShowcase([]);
        setPreviewOpen(false);
        setPreviewScroll(null);
        setGalleryFocused(false);
        void fetchHomepagePromptCovers()
            .then((items) => {
                if (!active) return;
                setPromptShowcase(selectHomepagePromptShowcase(items));
                setShowcaseOffset(0);
                setShowcaseStatus("ready");
            })
            .catch(() => {
                if (active) setShowcaseStatus("error");
            });
        return () => {
            active = false;
        };
    }, [promptSourcesRevision, showcaseRetry, showcaseEnabled]);

    useEffect(() => {
        if (!galleryVisible || galleryPaused || showcaseHovered || promptShowcase.length <= HOMEPAGE_PROMPT_WINDOW_SIZE) return;
        const timer = window.setInterval(() => {
            setShowcaseOffset((current) => (current + HOMEPAGE_PROMPT_WINDOW_SIZE) % promptShowcase.length);
        }, HOMEPAGE_PROMPT_ROTATION_MS);
        return () => window.clearInterval(timer);
    }, [promptShowcase.length, showcaseHovered, galleryVisible, galleryPaused]);

    return (
        <>
            <section className="home-showcase" aria-labelledby="home-showcase-title">
                <header>
                    <h2 className="font-display" id="home-showcase-title">功法精选</h2>
                    <i aria-hidden="true" />
                    {driftWallItems.length > 0 && !reducedMotion && (
                        <button className="home-gallery-toggle" type="button" onClick={() => setPaused((value) => !value)}
                            aria-label={paused ? "播放精选画卷" : "暂停精选画卷"} title={paused ? "播放精选画卷" : "暂停精选画卷"}>
                            {paused ? <Play size={16} /> : <Pause size={16} />}
                        </button>
                    )}
                    <Link to="/prompts" className="home-section-action" onPointerEnter={() => void preloadRoute("/prompts")} onFocus={() => void preloadRoute("/prompts")}>
                        查看功法楼 <ArrowRight size={16} aria-hidden="true" />
                    </Link>
                </header>
                <div ref={showcaseRef} className="home-gallery"
                    onFocus={(event) => {
                        if (previewScroll === null && event.target.matches(":focus-visible")) setGalleryFocused(true);
                    }}
                    onBlur={(event) => {
                        if (previewScroll === null && !event.currentTarget.contains(event.relatedTarget)) setGalleryFocused(false);
                    }}>
                    {driftWallItems.length > 0 ? (
                        <DriftWall
                            items={driftWallItems}
                            dim={0.94}
                            radius={12}
                            tilt={4}
                            turn={-3}
                            speed={18}
                            paused={galleryPaused}
                            className={galleryFocused ? "drift-wall--keyboard" : undefined}
                            onVisibilityChange={setGalleryVisible}
                            onHoverChange={setShowcaseHovered}
                            onItemClick={(_, originalIndex) => {
                                setPreviewScroll(pageRef.current?.scrollTop ?? 0);
                                setPreviewIndex(originalIndex);
                                setPreviewOpen(true);
                            }}
                        />
                    ) : (
                        <div className="home-gallery-state" role="status" aria-live="polite" aria-busy={showcaseStatus === "loading"}>
                            <p>{showcaseStatus === "loading" ? "正在展开功法画卷…" : showcaseStatus === "error" ? "功法画卷暂时未能加载" : "暂无精选功法"}</p>
                            {showcaseStatus !== "loading" && (
                                <>
                                    <p className="max-w-sm text-xs leading-6">{showcaseStatus === "error" ? "请稍后重试，也可以先进入功法楼浏览。" : "可以前往功法楼浏览提示词，或配置提示词来源。"}</p>
                                    <div className="flex items-center gap-5">
                                        {showcaseStatus === "error" && (
                                            <button
                                                type="button"
                                                onClick={() => setShowcaseRetry((value) => value + 1)}
                                                className="home-section-action"
                                            >
                                                重新加载
                                            </button>
                                        )}
                                        <Link to="/prompts" className="home-section-action">
                                            前往功法楼
                                            <ArrowRight size={16} aria-hidden="true" />
                                        </Link>
                                    </div>
                                </>
                            )}
                        </div>
                    )}
                </div>
            </section>

            <Image.PreviewGroup
                items={previewItems}
                preview={{
                    open: previewOpen,
                    current: previewIndex,
                    alt: previewItems[previewIndex]?.alt,
                    onOpenChange: setPreviewOpen,
                    afterOpenChange: (open) => {
                        // Ant restores focus without preventScroll, moving partially visible tiles.
                        if (open || previewScroll === null) return;
                        if (pageRef.current) pageRef.current.scrollTop = previewScroll;
                        setPreviewScroll(null);
                    },
                    onChange: setPreviewIndex,
                }}
            />
        </>
    );
}
