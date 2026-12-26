import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, ImagePlus, Images, Layers3, MoveHorizontal } from "lucide-react";
import { createSampleRenderer } from "@/features/color-alchemy/color-sample-renderer";
import { applyColorPreset } from "@/features/color-alchemy/presets";
import { PresetThumbnails, showcasePresets } from "@/features/color-alchemy/preset-ribbon";
import { sampleFrame } from "@/features/color-alchemy/preview-sample";
import type { ColorAlchemySource, ColorPreset } from "@/features/color-alchemy/types";

export const riverSource: ColorAlchemySource = {
    key: "sample:autumn-river",
    title: "秋江晨渡",
    url: "/images/lingcai/autumn-river.webp",
    width: 1536,
    height: 1024,
    mimeType: "image/webp",
};

type Props = {
    busy: boolean;
    onImport: () => void;
    onLibrary: (kind: "assets" | "canvas") => void;
    onPractice: (preset: ColorPreset) => void;
    onBack?: () => void;
};

export function ColorWelcome({ busy, onImport, onLibrary, onPractice, onBack }: Props) {
    const [preset, setPreset] = useState(showcasePresets[0]);
    const [split, setSplit] = useState(46);
    const [image, setImage] = useState<HTMLImageElement | null>(null);
    const [thumbnail, setThumbnail] = useState<ImageData | null>(null);
    const [shown, setShown] = useState<ColorPreset | null>(null);
    const [error, setError] = useState(false);
    const adjusted = useRef<HTMLCanvasElement>(null);
    const latest = useRef(preset);
    const request = useRef<(() => void) | null>(null);
    useEffect(() => {
        if (!image) return;
        setThumbnail(sampleFrame(image));
        const full = sampleFrame(image, 1080);
        if (!full) {
            setError(true);
            return;
        }
        let closed = false;
        let rendering = false;
        const renderer = createSampleRenderer(full);
        // Only the latest selection matters when quickly trying several looks.
        const paint = async () => {
            if (closed || rendering) return;
            rendering = true;
            const selection = latest.current;
            const settings = applyColorPreset(selection, 100);
            try {
                const pixels = await renderer.render(settings);
                if (!pixels || closed || !adjusted.current || latest.current !== selection) return;
                const canvas = adjusted.current;
                canvas.width = pixels.width;
                canvas.height = pixels.height;
                const context = canvas.getContext("2d");
                if (!context) throw new Error("样片预览不可用");
                context.putImageData(pixels, 0, 0);
                setShown(selection);
                setError(false);
            } catch {
                if (!closed) setError(true);
            } finally {
                rendering = false;
                if (!closed && latest.current !== selection) void paint();
            }
        };
        request.current = () => void paint();
        void paint();
        return () => {
            closed = true;
            request.current = null;
            renderer.dispose();
        };
    }, [image]);
    const choose = (value: ColorPreset) => {
        if (value === latest.current) return;
        latest.current = value;
        setPreset(value);
        request.current?.();
    };
    return (
        <div className="lc-welcome thin-scrollbar">
            {onBack && (
                <button type="button" className="lc-welcome-back" onClick={onBack}>
                    <ArrowLeft size={16} />
                    返回编辑
                </button>
            )}
            <div className="lc-welcome-grid">
                <section className="lc-welcome-intro">
                    <div className="lc-spectra" aria-hidden="true">
                        <i />
                        <i />
                        <i />
                        <i />
                        <i />
                        <i />
                        <i />
                    </div>
                    <h1>灵彩调色</h1>
                    <p>
                        从一张照片开始，挑选风格，细调光影。
                        <br />
                        也可以借用另一张图的配色。
                    </p>
                    <div className="lc-welcome-actions">
                        <button type="button" className="lc-action lc-primary" disabled={busy} onClick={onImport}>
                            <ImagePlus size={19} />
                            {busy ? "正在载入…" : "选择图片"}
                        </button>
                        <button type="button" className="lc-action" disabled={busy} onClick={() => onLibrary("assets")}>
                            <Images size={17} />
                            藏卷阁
                        </button>
                        <button type="button" className="lc-action" disabled={busy} onClick={() => onLibrary("canvas")}>
                            <Layers3 size={17} />
                            无限画布
                        </button>
                    </div>
                    <span className="lc-drop-hint">
                        也可拖入图片，或按 <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl"}</kbd> + <kbd>V</kbd> 粘贴
                    </span>
                </section>
                <section className="lc-showcase" aria-label="样片试色">
                    <header>
                        <h2>
                            <span>样片</span>秋江晨渡
                        </h2>
                        <button type="button" disabled={!image || busy} onClick={() => onPractice(preset)}>
                            用样片练习 <ArrowUpRight size={16} />
                        </button>
                    </header>
                    <div className="lc-split-demo">
                        <img src={riverSource.url} alt="秋江晨渡，红衣撑伞人站在青山间的木船上" fetchPriority="high" onLoad={(e) => setImage(e.currentTarget)} onError={() => setError(true)} />
                        <canvas ref={adjusted} style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }} aria-hidden="true" />
                        {shown && (
                            <>
                                <div className="lc-demo-tags" aria-live="polite">
                                    <span>{shown.name}</span>
                                    <span>原图</span>
                                </div>
                                <span className="lc-demo-line" style={{ left: `${split}%` }}>
                                    <i>
                                        <MoveHorizontal size={17} />
                                    </i>
                                </span>
                                <input type="range" aria-label="样片划线对比" min={0} max={100} value={split} onChange={(e) => setSplit(Number(e.target.value))} />
                            </>
                        )}
                        {error && <p role="status">样片暂时无法显示，仍可选择自己的图片。</p>}
                    </div>
                    <div className="lc-showcase-caption">
                        <span>试试不同风格</span>
                        <span>{preset !== shown && !error ? "正在试色…" : "左右拖动对比原图"}</span>
                    </div>
                    <PresetThumbnails sample={thumbnail} presets={showcasePresets} selected={preset.id} onSelect={choose} />
                </section>
            </div>
        </div>
    );
}
