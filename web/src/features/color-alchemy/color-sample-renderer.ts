import { useEffect, type RefObject } from "react";
import { applyColorSettingsToImageData } from "./color-engine";
import { createColorPreviewWorkerClient } from "./color-preview-worker-client";
import { loadFilmLut } from "./film-lut";
import type { ColorSettings } from "./types";

// A preview series only needs a single copy of the downsampled original.
// Keep it separate from the editor's full-size preview and export workers.
export function createSampleRenderer(sample: ImageData) {
    let worker = createColorPreviewWorkerClient();
    let closed = false;
    try {
        worker?.initialize(sample);
    } catch {
        worker?.dispose();
        worker = null;
    }
    return {
        async render(settings: ColorSettings) {
            if (closed) return;
            if (worker) {
                try {
                    const frame = await worker.render(settings, Math.max(sample.width, sample.height));
                    return new ImageData(new Uint8ClampedArray(frame.pixels), frame.width, frame.height);
                } catch {
                    worker.dispose();
                    worker = null;
                    if (closed) return;
                }
            }
            const lut = await loadFilmLut(settings.lutId);
            if (closed) return;
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
            if (closed) return;
            const { width, height } = sample;
            const copy = new ImageData(new Uint8ClampedArray(sample.data), width, height);
            return applyColorSettingsToImageData(copy, width, height, settings, 0, 0, width, height, lut);
        },
        dispose() {
            closed = true;
            worker?.dispose();
        },
    };
}

export function useColorThumbnails(container: RefObject<HTMLDivElement | null>, sample: ImageData | null, settings: ColorSettings[]) {
    useEffect(() => {
        const root = container.current;
        if (!root || !sample || !settings.length) return;
        const canvases = Array.from(root.querySelectorAll("canvas"));
        const queue = new Set<number>();
        let renderer: ReturnType<typeof createSampleRenderer> | undefined;
        let closed = false;
        let busy = false;
        const render = async () => {
            if (closed || busy || !queue.size) return;
            busy = true;
            renderer ??= createSampleRenderer(sample);
            for (const i of queue) {
                queue.delete(i);
                const canvas = canvases[i];
                if (canvas.dataset.preview === "ready") continue;
                try {
                    const result = await renderer.render(settings[i]);
                    if (!result || closed) return;
                    canvas.width = result.width;
                    canvas.height = result.height;
                    const ctx = canvas.getContext("2d");
                    if (!ctx) throw new Error("图片预览不可用");
                    ctx.putImageData(result, 0, 0);
                    canvas.dataset.preview = "ready";
                } catch {
                    if (!closed) canvas.dataset.preview = "error";
                }
            }
            busy = false;
        };
        // A film catalog has hundreds of LUTs. Skip offscreen items, including
        // ones scrolled past before the current render finishes.
        const header = root.querySelector("header");
        const top = header && getComputedStyle(header).position === "sticky" ? header.offsetHeight : 0;
        const observer =
            typeof IntersectionObserver !== "undefined"
                ? new IntersectionObserver(
                      (entries) => {
                          for (const entry of entries) {
                              const index = canvases.indexOf(entry.target as HTMLCanvasElement);
                              if (entry.isIntersecting) queue.add(index);
                              else queue.delete(index);
                          }
                          void render();
                      },
                      { root, rootMargin: `-${top}px 0px 0px` },
                  )
                : null;
        canvases.forEach((canvas, index) => {
            canvas.dataset.preview = "loading";
            if (observer) observer.observe(canvas);
            else queue.add(index);
        });
        if (!observer) void render();
        return () => {
            closed = true;
            queue.clear();
            observer?.disconnect();
            renderer?.dispose();
        };
    }, [container, sample, settings]);
}
