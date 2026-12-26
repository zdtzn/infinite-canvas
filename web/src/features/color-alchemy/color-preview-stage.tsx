import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Expand, Maximize, Minimize, Minus, MoveHorizontal, Pipette, Plus, ScanSearch } from "lucide-react";
import { Segmented, Tooltip } from "antd";
import { useCopyText } from "@/hooks/use-copy-text";
import { userFacingErrorMessage } from "@/lib/friendly-error";

import { measurePreview, sampleFrame, type PreviewStats } from "./preview-sample";
import { analyzedColorFromRgb } from "./color-engine";
import { createColorPreviewWorkerClient, type ColorPreviewWorkerClient } from "./color-preview-worker-client";
import { analyzeLoadedColorImage, drawOriginalColorPreview, loadColorImage, renderColorPreview, type LoadedColorImage } from "./renderer";
import type { AnalyzedColor, ColorAlchemySource, ColorAnalysis, ColorSettings } from "./types";

type PreviewDimensions = {
    width: number;
    height: number;
    naturalWidth: number;
    naturalHeight: number;
};

export function ColorPreviewStage({
    source,
    settings,
    forceOriginal,
    viewMode,
    onViewModeChange,
    onAnalysis,
    onPickColor,
    onSample,
    onStats,
    focused,
    onFocusToggle,
}: {
    source: ColorAlchemySource;
    settings: ColorSettings;
    forceOriginal: boolean;
    viewMode: "adjusted" | "original" | "split";
    onViewModeChange: (mode: "adjusted" | "original" | "split") => void;
    onAnalysis: (analysis: ColorAnalysis) => void;
    onPickColor: (color: AnalyzedColor) => void;
    onSample: (sample: ImageData | null) => void;
    onStats: (stats: PreviewStats) => void;
    focused: boolean;
    onFocusToggle: () => void;
}) {
    const copyText = useCopyText();
    const stageRef = useRef<HTMLDivElement>(null);
    const originalCanvasRef = useRef<HTMLCanvasElement>(null);
    const adjustedCanvasRef = useRef<HTMLCanvasElement>(null);
    const loadedRef = useRef<LoadedColorImage | null>(null);
    const [containerSize, setContainerSize] = useState({ width: 1, height: 1 });
    const [dimensions, setDimensions] = useState<PreviewDimensions | null>(null);
    const [compare, setCompare] = useState(50);
    const splitRequested = viewMode === "split" && !forceOriginal;
    const [zoom, setZoom] = useState(1);
    const [pan, setPan] = useState({ x: 0, y: 0 });
    const [loading, setLoading] = useState(true);
    const [renderPhase, setRenderPhase] = useState<"ready" | "rendering" | "settling">("ready");
    const [error, setError] = useState("");
    const splitVisible = splitRequested && !error;
    const showOriginal = !!error || forceOriginal || viewMode === "original";
    const [reload, setReload] = useState(0);
    const updateStats = useCallback(
        (canvas: HTMLCanvasElement) => {
            const preview = sampleFrame(canvas);
            onStats(preview && measurePreview(preview));
        },
        [onStats],
    );
    const [eyedropperActive, setEyedropperActive] = useState(false);
    const [pendingPick, setPendingPick] = useState<{ u: number; v: number; settings: ColorSettings; generation: number } | null>(null);
    const [colorSample, setColorSample] = useState<{ color: AnalyzedColor; origin: string; x: number; y: number; u: number; v: number } | null>(null);
    const sampleCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const magnifierRef = useRef<HTMLCanvasElement>(null);
    const pointerRef = useRef<{ mode: "compare" | "pan"; pointerId: number; startX: number; startY: number; panX: number; panY: number } | null>(null);
    const settingsRef = useRef(settings);
    const sourceGenerationRef = useRef(0);
    const previewTimerRef = useRef<number | null>(null);
    const settleTimerRef = useRef<number | null>(null);
    const lastPreviewStartedRef = useRef(0);
    const renderInFlightRef = useRef(false);
    const queuedRenderRef = useRef<{ generation: number; maxEdge: number } | null>(null);
    const processingCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const previewWorkerRef = useRef<ColorPreviewWorkerClient | null>(null);
    const lastRenderedSettingsRef = useRef<ColorSettings | null>(null);

    const renderPreviewFrame = useCallback(async (loaded: LoadedColorImage, canvas: HTMLCanvasElement, renderSettings: ColorSettings, maxEdge: number) => {
        const worker = previewWorkerRef.current;
        if (worker) {
            try {
                // Browsers without OffscreenCanvas can still apply the pixel filters in a worker.
                let input: ImageData | undefined;
                if (worker.needsPixels) {
                    drawOriginalColorPreview(loaded, canvas, maxEdge);
                    const source = canvas.getContext("2d", { willReadFrequently: true });
                    if (!source) throw new Error("无法读取预览图像");
                    input = source.getImageData(0, 0, canvas.width, canvas.height);
                }
                const frame = await worker.render(renderSettings, maxEdge, input);
                canvas.width = frame.width;
                canvas.height = frame.height;
                const context = canvas.getContext("2d", { alpha: true });
                if (!context) throw new Error("当前浏览器无法预览调色结果");
                context.putImageData(new ImageData(new Uint8ClampedArray(frame.pixels), frame.width, frame.height), 0, 0);
                return;
            } catch (error) {
                if (previewWorkerRef.current !== worker) throw error;
                worker.dispose();
                previewWorkerRef.current = null;
                console.warn("color_preview_worker_fallback", error instanceof Error ? error.message : error);
            }
        }
        await renderColorPreview(loaded, canvas, renderSettings, maxEdge);
    }, []);

    const requestPreviewRender = useCallback(
        (maxEdge: number, generation: number): void => {
            if (renderInFlightRef.current) {
                queuedRenderRef.current = { generation, maxEdge };
                return;
            }

            const loaded = loadedRef.current;
            const canvas = adjustedCanvasRef.current;
            if (!loaded || !canvas || generation !== sourceGenerationRef.current) return;
            const renderSettings = settingsRef.current;
            const processingCanvas = processingCanvasRef.current || document.createElement("canvas");
            processingCanvasRef.current = processingCanvas;
            renderInFlightRef.current = true;
            setRenderPhase("rendering");

            void renderPreviewFrame(loaded, processingCanvas, renderSettings, maxEdge)
                .then(() => {
                    if (generation !== sourceGenerationRef.current || loadedRef.current !== loaded) return;
                    canvas.width = processingCanvas.width;
                    canvas.height = processingCanvas.height;
                    const context = canvas.getContext("2d", { alpha: true });
                    if (!context) throw new Error("当前浏览器无法预览调色结果");
                    context.clearRect(0, 0, canvas.width, canvas.height);
                    context.drawImage(processingCanvas, 0, 0);
                    lastRenderedSettingsRef.current = renderSettings;
                    if (maxEdge === 1_400 && settingsRef.current === renderSettings) updateStats(processingCanvas);
                    setError("");
                })
                .catch((reason) => {
                    if (generation !== sourceGenerationRef.current || settingsRef.current !== renderSettings) return;
                    onStats(null);
                    setError(reason instanceof Error ? reason.message : "调色预览失败");
                })
                .finally(() => {
                    renderInFlightRef.current = false;
                    const queued = queuedRenderRef.current;
                    queuedRenderRef.current = null;
                    if (queued) requestPreviewRender(queued.maxEdge, queued.generation);
                    else if (generation === sourceGenerationRef.current) setRenderPhase(maxEdge === 1_400 ? "ready" : "settling");
                });
        },
        [onStats, renderPreviewFrame, updateStats],
    );

    useEffect(() => {
        const element = stageRef.current;
        if (!element || typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver(([entry]) => setContainerSize({ width: Math.max(1, entry.contentRect.width), height: Math.max(1, entry.contentRect.height) }));
        observer.observe(element);
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        if (!eyedropperActive) return;
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") setEyedropperActive(false);
        };
        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [eyedropperActive]);

    useEffect(() => {
        let cancelled = false;
        const controller = new AbortController();
        const generation = sourceGenerationRef.current + 1;
        sourceGenerationRef.current = generation;
        settingsRef.current = settings;
        lastRenderedSettingsRef.current = null;
        queuedRenderRef.current = null;
        previewWorkerRef.current?.dispose();
        previewWorkerRef.current = null;
        if (previewTimerRef.current !== null) window.clearTimeout(previewTimerRef.current);
        if (settleTimerRef.current !== null) window.clearTimeout(settleTimerRef.current);
        previewTimerRef.current = null;
        settleTimerRef.current = null;
        setLoading(true);
        setRenderPhase("ready");
        setError("");
        setDimensions(null);
        originalCanvasRef.current?.getContext("2d")?.clearRect(0, 0, originalCanvasRef.current.width, originalCanvasRef.current.height);
        adjustedCanvasRef.current?.getContext("2d")?.clearRect(0, 0, adjustedCanvasRef.current.width, adjustedCanvasRef.current.height);
        setZoom(1);
        setPan({ x: 0, y: 0 });
        setEyedropperActive(false);
        setColorSample(null);
        loadedRef.current?.dispose();
        loadedRef.current = null;
        void loadColorImage(source, controller.signal)
            .then(async (loaded) => {
                if (cancelled) return loaded.dispose();
                loadedRef.current = loaded;
                const originalCanvas = originalCanvasRef.current;
                const adjustedCanvas = adjustedCanvasRef.current;
                if (!originalCanvas || !adjustedCanvas) return;
                const preview = drawOriginalColorPreview(loaded, originalCanvas);
                setDimensions({ ...preview, naturalWidth: loaded.width, naturalHeight: loaded.height });
                onAnalysis(analyzeLoadedColorImage(loaded));
                onSample(sampleFrame(originalCanvas));
                const previewWorker = createColorPreviewWorkerClient({ allowPixelInput: true });
                previewWorkerRef.current = previewWorker;
                if (previewWorker && !previewWorker.needsPixels) {
                    const originalContext = originalCanvas.getContext("2d", { alpha: true, willReadFrequently: true });
                    if (!originalContext) throw new Error("当前浏览器无法初始化后台预览");
                    previewWorker.initialize(originalContext.getImageData(0, 0, originalCanvas.width, originalCanvas.height));
                }
                const renderSettings = settingsRef.current;
                const initialCanvas = document.createElement("canvas");
                await renderPreviewFrame(loaded, initialCanvas, renderSettings, 1_400);
                if (cancelled) return;
                adjustedCanvas.width = initialCanvas.width;
                adjustedCanvas.height = initialCanvas.height;
                const adjustedContext = adjustedCanvas.getContext("2d", { alpha: true });
                if (!adjustedContext) throw new Error("当前浏览器无法预览调色结果");
                adjustedContext.drawImage(initialCanvas, 0, 0);
                lastRenderedSettingsRef.current = renderSettings;
                if (settingsRef.current === renderSettings) updateStats(initialCanvas);
                setLoading(false);
            })
            .catch((reason) => {
                if (cancelled) return;
                setLoading(false);
                setError(reason instanceof Error ? reason.message : "图片无法载入");
            });
        return () => {
            cancelled = true;
            controller.abort();
            previewWorkerRef.current?.dispose();
            previewWorkerRef.current = null;
            loadedRef.current?.dispose();
            loadedRef.current = null;
        };
    }, [renderPreviewFrame, reload, source.key, source.storageKey, source.url]);

    useEffect(() => {
        settingsRef.current = settings;
        if (loading || (lastRenderedSettingsRef.current === settings && !renderInFlightRef.current)) return;
        const generation = sourceGenerationRef.current;
        const elapsed = performance.now() - lastPreviewStartedRef.current;
        if (previewTimerRef.current === null) {
            previewTimerRef.current = window.setTimeout(
                () => {
                    previewTimerRef.current = null;
                    lastPreviewStartedRef.current = performance.now();
                    requestPreviewRender(640, generation);
                },
                Math.max(0, (previewWorkerRef.current ? 33 : 72) - elapsed),
            );
        }
        if (settleTimerRef.current !== null) window.clearTimeout(settleTimerRef.current);
        settleTimerRef.current = window.setTimeout(() => {
            settleTimerRef.current = null;
            requestPreviewRender(1_400, generation);
        }, 180);
    }, [loading, requestPreviewRender, settings]);

    useEffect(
        () => () => {
            if (previewTimerRef.current !== null) window.clearTimeout(previewTimerRef.current);
            if (settleTimerRef.current !== null) window.clearTimeout(settleTimerRef.current);
        },
        [],
    );

    const fit = useMemo(() => {
        if (!dimensions) return { width: 1, height: 1 };
        const horizontalPadding = containerSize.width < 640 ? 24 : 56;
        const verticalPadding = containerSize.height < 330 ? 92 : 112;
        const availableWidth = Math.max(1, containerSize.width - horizontalPadding);
        const availableHeight = Math.max(1, containerSize.height - verticalPadding);
        const scale = Math.min(availableWidth / dimensions.width, availableHeight / dimensions.height);
        return { width: Math.max(1, dimensions.width * scale), height: Math.max(1, dimensions.height * scale) };
    }, [containerSize, dimensions]);

    // 100% is measured against the source dimensions, including very small icons and large photos on phones.
    const nativeZoom = dimensions ? dimensions.naturalWidth / fit.width : 1;
    const setZoomAroundCenter = (next: number) => {
        setZoom(Math.min(Math.max(8, nativeZoom), Math.max(Math.min(0.25, nativeZoom), next)));
        if (next <= 1) setPan({ x: 0, y: 0 });
    };
    const frameWidth = fit.width * zoom;
    const frameHeight = fit.height * zoom;
    const limitPan = (value: number, size: number, fitSize: number) => {
        const range = Math.max(0, (size - fitSize) / 2);
        return Math.min(range, Math.max(-range, value));
    };
    const offsetX = limitPan(pan.x, frameWidth, fit.width);
    const offsetY = limitPan(pan.y, frameHeight, fit.height);

    const updateCompare = (clientX: number) => {
        const frame = stageRef.current?.querySelector<HTMLElement>("[data-color-preview-frame]");
        if (!frame) return;
        const rect = frame.getBoundingClientRect();
        setCompare(Math.min(100, Math.max(0, ((clientX - rect.left) / Math.max(1, rect.width)) * 100)));
    };

    const readSample = useCallback((u: number, v: number, inAdjustedPreview: boolean) => {
        const canvas = inAdjustedPreview ? adjustedCanvasRef.current : originalCanvasRef.current;
        const loaded = loadedRef.current;
        if (!canvas || !loaded) return;
        // Read original pixels directly; adjusted samples match the displayed frame.
        const width = inAdjustedPreview ? canvas.width : loaded.width;
        const height = inAdjustedPreview ? canvas.height : loaded.height;
        const x = Math.min(width - 1, Math.max(0, Math.floor(u * width)));
        const y = Math.min(height - 1, Math.max(0, Math.floor(v * height)));
        const sampleCanvas = sampleCanvasRef.current || document.createElement("canvas");
        sampleCanvasRef.current = sampleCanvas;
        sampleCanvas.width = sampleCanvas.height = 9;
        const context = sampleCanvas.getContext("2d", { willReadFrequently: true });
        if (!context) return;
        // The preview frame has a black background, including behind transparent pixels.
        context.fillStyle = "#000";
        context.fillRect(0, 0, 9, 9);
        context.imageSmoothingEnabled = false;
        context.drawImage(inAdjustedPreview ? canvas : loaded.image, 4 - x, 4 - y);
        const pixel = context.getImageData(4, 4, 1, 1).data;
        const sample = { color: analyzedColorFromRgb([pixel[0], pixel[1], pixel[2]]), origin: inAdjustedPreview ? "调整后 · 预览像素" : "原图 · 原始像素", x, y, u, v };
        const magnifier = magnifierRef.current?.getContext("2d");
        if (magnifier) {
            magnifier.imageSmoothingEnabled = false;
            magnifier.drawImage(sampleCanvas, 0, 0, 90, 90);
        }
        setColorSample(sample);
        return sample;
    }, []);

    const sampleColor = (clientX: number, clientY: number, pick = false) => {
        const frame = stageRef.current?.querySelector<HTMLElement>("[data-color-preview-frame]");
        if (!frame || !dimensions || loading) return;
        const rect = frame.getBoundingClientRect();
        const u = (clientX - rect.left) / Math.max(1, rect.width);
        const v = (clientY - rect.top) / Math.max(1, rect.height);
        if (u < 0 || v < 0 || u > 1 || v > 1) return;
        const adjusted = !showOriginal && (viewMode === "adjusted" || (viewMode === "split" && u <= compare / 100));
        // The 640px frame can blend adjacent colors. Sample only the settled preview.
        if (adjusted && (renderPhase !== "ready" || lastRenderedSettingsRef.current !== settings)) {
            if (pick) setPendingPick({ u, v, settings, generation: sourceGenerationRef.current });
            return;
        }
        const sample = readSample(u, v, adjusted);
        if (pick && sample) {
            setPendingPick(null);
            onPickColor(sample.color);
            setEyedropperActive(false);
        }
    };

    // A tap during a render belongs to this image and these settings only.
    useEffect(() => {
        if (!pendingPick) return;
        if (!eyedropperActive || loading || error || showOriginal || pendingPick.settings !== settings || pendingPick.generation !== sourceGenerationRef.current) {
            setPendingPick(null);
            return;
        }
        if (renderPhase !== "ready" || lastRenderedSettingsRef.current !== settings) return;
        const sample = readSample(pendingPick.u, pendingPick.v, true);
        setPendingPick(null);
        if (sample) {
            onPickColor(sample.color);
            setEyedropperActive(false);
        }
    }, [pendingPick, eyedropperActive, loading, error, showOriginal, renderPhase, settings, readSample, onPickColor]);

    const handlePointerMove = (event: React.PointerEvent) => {
        const pointer = pointerRef.current;
        if (!pointer || pointer.pointerId !== event.pointerId) return;
        if (pointer.mode === "compare") updateCompare(event.clientX);
        else setPan({ x: pointer.panX + event.clientX - pointer.startX, y: pointer.panY + event.clientY - pointer.startY });
    };

    const stopPointer = (event: React.PointerEvent) => {
        if (pointerRef.current?.pointerId !== event.pointerId) return;
        pointerRef.current = null;
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    };

    return (
        <div
            ref={stageRef}
            className="color-preview-stage relative min-h-0 overflow-hidden"
            onPointerMove={handlePointerMove}
            onPointerUp={stopPointer}
            onPointerCancel={stopPointer}
            onLostPointerCapture={stopPointer}
            onWheel={(event) => {
                if (event.ctrlKey || !event.deltaY) return;
                setZoomAroundCenter(zoom * (event.deltaY > 0 ? 0.9 : 1.1));
            }}
        >
            <button type="button" className="lc-focus color-toolbar-icon" aria-label={focused ? "退出专注预览" : "专注预览"} title={focused ? "退出专注预览 (Esc)" : "专注预览 (F)"} aria-pressed={focused} onClick={onFocusToggle}>
                {focused ? <Minimize size={17} /> : <Expand size={17} />}
            </button>
            <div className="color-preview-mode" onWheel={(event) => event.stopPropagation()}>
                <Segmented
                    aria-label="预览模式"
                    value={forceOriginal ? "original" : viewMode}
                    options={[
                        { label: "调色效果", value: "adjusted" },
                        { label: "原图", value: "original" },
                        { label: "划线对比", value: "split" },
                    ]}
                    onChange={onViewModeChange}
                />
            </div>

            <div className="absolute inset-0 flex items-center justify-center px-4 py-6 sm:px-8 sm:py-8 lg:px-10 lg:py-10">
                <div
                    data-color-preview-frame
                    onPointerMove={(event) => {
                        if (eyedropperActive) sampleColor(event.clientX, event.clientY);
                    }}
                    className="relative shrink-0 overflow-hidden bg-black shadow-[0_26px_90px_rgba(0,0,0,.48)]"
                    style={{ width: frameWidth, height: frameHeight, transform: `translate(${offsetX}px, ${offsetY}px)`, cursor: eyedropperActive ? "crosshair" : zoom > 1 ? "grab" : "default" }}
                    onPointerDown={(event) => {
                        if (!event.isPrimary || event.button !== 0 || pointerRef.current) return;
                        if (eyedropperActive) {
                            event.preventDefault();
                            event.stopPropagation();
                            sampleColor(event.clientX, event.clientY, true);
                            return;
                        }
                        if (zoom <= 1 || (event.target as HTMLElement).closest("[data-compare-handle]")) return;
                        event.currentTarget.setPointerCapture(event.pointerId);
                        pointerRef.current = { mode: "pan", pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, panX: offsetX, panY: offsetY };
                    }}
                >
                    <canvas ref={originalCanvasRef} className="absolute inset-0 h-full w-full" aria-label="原图" />
                    <div className="absolute inset-y-0 left-0 overflow-hidden" style={{ width: showOriginal ? 0 : splitVisible ? `${compare}%` : "100%" }}>
                        <canvas ref={adjustedCanvasRef} className="absolute inset-0 h-full max-w-none" style={{ width: frameWidth, height: frameHeight }} aria-label="调色结果" />
                    </div>
                    {colorSample ? (
                        <span
                            aria-hidden="true"
                            className="pointer-events-none absolute z-20 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white shadow-[0_0_0_1px_black]"
                            style={{ left: `${colorSample.u * 100}%`, top: `${colorSample.v * 100}%` }}
                        />
                    ) : null}
                    {splitVisible ? (
                        <button
                            type="button"
                            data-compare-handle
                            className="absolute inset-y-0 z-10 w-8 -translate-x-1/2 cursor-ew-resize touch-none"
                            style={{ left: `${compare}%` }}
                            aria-label="拖动查看调色前后对比"
                            role="slider"
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={Math.round(compare)}
                            onKeyDown={(event) => {
                                if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                                event.preventDefault();
                                setCompare((value) => (event.key === "Home" ? 0 : event.key === "End" ? 100 : Math.min(100, Math.max(0, value + (event.key === "ArrowLeft" ? -2 : 2)))));
                            }}
                            onPointerDown={(event) => {
                                if (eyedropperActive || !event.isPrimary || event.button !== 0 || pointerRef.current) return;
                                event.stopPropagation();
                                event.currentTarget.setPointerCapture(event.pointerId);
                                pointerRef.current = { mode: "compare", pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, panX: offsetX, panY: offsetY };
                                updateCompare(event.clientX);
                            }}
                        >
                            <span className="absolute inset-y-0 left-1/2 w-px bg-white/78" />
                            <span className="absolute left-1/2 top-1/2 grid size-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-white/45 bg-black/65 text-white backdrop-blur-md">
                                <MoveHorizontal className="size-3.5" />
                            </span>
                        </button>
                    ) : null}
                    {showOriginal ? (
                        <span className="absolute left-3 top-3 rounded bg-black/55 px-2 py-1 text-[10px] font-medium text-white/78 backdrop-blur-md">原图</span>
                    ) : (
                        <>
                            <span className="absolute left-3 top-3 rounded bg-black/55 px-2 py-1 text-[10px] font-medium text-white/78 backdrop-blur-md">调整后</span>
                            {splitVisible ? <span className="absolute right-3 top-3 rounded bg-black/55 px-2 py-1 text-[10px] font-medium text-white/78 backdrop-blur-md">原图</span> : null}
                        </>
                    )}
                </div>
            </div>

            <div className={`pointer-events-none absolute left-3 top-14 z-30 max-w-[calc(100%-24px)] rounded-md border border-white/20 bg-black/90 p-3 text-xs text-white ${eyedropperActive || colorSample ? "" : "hidden"}`}>
                <div className="flex items-center gap-3">
                    <div className={`relative shrink-0 ${eyedropperActive && colorSample ? "" : "hidden"}`}>
                        <canvas ref={magnifierRef} width={90} height={90} className="size-[90px]" />
                        <span className="pointer-events-none absolute left-10 top-10 size-2.5 border border-white shadow-[0_0_0_1px_black]" />
                    </div>
                    <div role="status" aria-live={eyedropperActive ? "off" : "polite"}>
                        <p>{eyedropperActive ? "点击图片取色 · Esc 退出" : "已取色"}</p>
                        {colorSample ? (
                            <>
                                <p className="mt-2 flex items-center gap-2 font-mono">
                                    <span className="size-5 rounded border border-white/30" style={{ background: colorSample.color.hex }} />
                                    {colorSample.color.hex}
                                </p>
                                <p className="mt-1 text-white/65">
                                    {colorSample.origin} · {colorSample.x + 1}, {colorSample.y + 1}
                                </p>
                                {!eyedropperActive ? (
                                    <button type="button" className="pointer-events-auto mt-2 text-[#e5c783]" onClick={() => void copyText(colorSample.color.hex)}>
                                        复制色值
                                    </button>
                                ) : null}
                            </>
                        ) : null}
                        {eyedropperActive && (pendingPick || renderPhase !== "ready") ? <p className="mt-1 text-amber-200">{pendingPick ? "已记下取色位置，等待预览更新" : "预览更新中，点击后自动取色"}</p> : null}
                    </div>
                    {!eyedropperActive ? (
                        <button type="button" aria-label="关闭取色结果" className="pointer-events-auto self-start p-2" onClick={() => setColorSample(null)}>
                            ×
                        </button>
                    ) : null}
                </div>
            </div>

            <div className="color-preview-controls">
                <PreviewButton title={eyedropperActive ? "取消吸色" : "吸取画面颜色"} icon={<Pipette className="size-4" />} active={eyedropperActive} onClick={() => setEyedropperActive((value) => !value)} />
                <span className="mx-1 h-4 w-px bg-white/10" />
                <PreviewButton title="缩小" icon={<Minus className="size-4" />} onClick={() => setZoomAroundCenter(zoom / 1.2)} />
                <span className="min-w-14 text-center text-xs tabular-nums" title="相对于原始图片尺寸的缩放比例">
                    {dimensions ? Math.round(((fit.width * zoom) / dimensions.naturalWidth) * 100) : 100}%
                </span>
                <PreviewButton title="放大" icon={<Plus className="size-4" />} onClick={() => setZoomAroundCenter(zoom * 1.2)} />
                <span className="mx-1 h-4 w-px bg-white/10" />
                <PreviewButton title="适应窗口" icon={<Maximize className="size-4" />} onClick={() => setZoomAroundCenter(1)} />
                <PreviewButton title="100% 查看" icon={<ScanSearch className="size-4" />} onClick={() => setZoomAroundCenter(nativeZoom)} />
            </div>

            {loading ? (
                <div className="absolute inset-0 grid place-items-center bg-[#0e1012]/88 text-white/70">
                    <div className="color-processing-status">正在载入画面…</div>
                </div>
            ) : null}
            {renderPhase === "rendering" && !loading ? <PreviewProgress /> : null}
            {error ? (
                <div className="absolute z-20 left-1/2 top-1/2 max-h-[85%] w-96 max-w-[calc(100%_-_2rem)] -translate-y-1/2 overflow-y-auto -translate-x-1/2 rounded-md border border-white/15 bg-black/70 px-3 py-2 text-xs text-white/80 backdrop-blur-md">
                    <p role="status">{userFacingErrorMessage(error, "暂时无法预览调色结果，请重试或更换滤镜")}</p>
                    {dimensions && <p>当前显示原图，调整记录仍保留。</p>}
                    <button type="button" className="mt-1 min-h-10 underline underline-offset-4" onClick={() => setReload((n) => n + 1)}>
                        重新加载预览
                    </button>
                    <details>
                        <summary className="min-h-11 cursor-pointer py-3">查看详情</summary>
                        <p className="max-h-32 overflow-y-auto whitespace-pre-wrap break-words">{error}</p>
                    </details>
                </div>
            ) : null}
        </div>
    );
}

// Keep brief worker updates silent. Eyedropper safety still uses the actual rendering state.
function PreviewProgress() {
    const [visible, setVisible] = useState(false);
    useEffect(() => {
        const timer = window.setTimeout(() => setVisible(true), 180);
        return () => window.clearTimeout(timer);
    }, []);
    if (!visible) return null;
    return (
        <div role="status" className="color-processing-status absolute bottom-16 left-4 rounded bg-black/70 px-2.5 py-1.5">
            正在更新预览…
        </div>
    );
}

function PreviewButton({ title, icon, onClick, active = false }: { title: string; icon: React.ReactNode; onClick: () => void; active?: boolean }) {
    return (
        <Tooltip title={title}>
            <button type="button" className="color-toolbar-icon" aria-pressed={active} onClick={onClick} aria-label={title}>
                {icon}
            </button>
        </Tooltip>
    );
}
