import { useEffect, useMemo, useRef, useState } from "react";
import { Segmented, Tooltip } from "antd";
import { ChevronDown, Clipboard, Droplets, ImagePlus, Images, Pipette, RotateCcw, Sparkles, X } from "lucide-react";

import { useCopyText } from "@/hooks/use-copy-text";
import { ColorAdjustmentRow } from "./color-adjustment-row";
import { buildColorHarmonies, formatColorValue } from "./color-engine";
import { ColorSourceImage } from "./color-source-image";
import { applyColorPreset, COLOR_PRESETS } from "./presets";
import { loadFilmLutCatalog } from "./film-lut";
import { PreviewScopes } from "./preview-scopes";
import type { PreviewStats } from "./preview-sample";
import { ColorCurveEditor } from "./color-curve-editor";
import { createDefaultColorSettings, mergeColorSettings } from "./settings";
import { COLOR_HSL_CHANNELS, type AnalyzedColor, type ColorAlchemyDocument, type ColorHslChannel, type ColorSettings, type ColorSettingsPatch, type ColorValueFormat } from "./types";

const HSL_LABELS: Record<ColorHslChannel, string> = { red: "红", orange: "橙", yellow: "黄", green: "绿", cyan: "青", blue: "蓝", purple: "紫", magenta: "洋红" };
const HSL_SWATCHES: Record<ColorHslChannel, string> = { red: "#e45b55", orange: "#e99545", yellow: "#dfc84d", green: "#64a66a", cyan: "#58aeb5", blue: "#5e82c8", purple: "#8b6bc1", magenta: "#c0659b" };

type AdvancedModule = "curves" | "hsl" | "split" | "detail";

export function EffectStrength({ settings, onChange, onCommit }: { settings: ColorSettings; onChange: (settings: ColorSettings) => void; onCommit: () => void }) {
    const preset = COLOR_PRESETS.find((p) => p.id === settings.preset);
    const [film, setFilm] = useState("");
    useEffect(() => {
        let active = true;
        setFilm("");
        if (settings.lutId)
            void loadFilmLutCatalog()
                .then((catalog) => {
                    if (active) setFilm(catalog.find((item) => item.lutFile === settings.lutId)?.name || "");
                })
                .catch(() => {
                    /* The preview shows failures and provides a retry. */
                });
        return () => {
            active = false;
        };
    }, [settings.lutId]);

    if (!preset && !settings.lutId) return null;
    return (
        <section className="color-inspector-section lc-strength">
            {preset && (
                <div className="lc-strength-item">
                    <span>{preset.name}</span>
                    <ColorAdjustmentRow label="风格强度" value={settings.presetIntensity} min={0} defaultValue={100} onChange={(value) => onChange(applyColorPreset(preset, value))} onCommit={onCommit} />
                </div>
            )}
            {settings.lutId && (
                <div className="lc-strength-item">
                    <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs lc-accent">{film || "胶片滤镜"}</span>
                        <button
                            type="button"
                            className="color-subtle-icon"
                            aria-label="清除当前胶片滤镜"
                            title="清除当前胶片滤镜"
                            onClick={() => {
                                onChange(mergeColorSettings(settings, { lutId: null, lutIntensity: 100 }));
                                onCommit();
                            }}
                        >
                            <X size={15} />
                        </button>
                    </div>
                    <ColorAdjustmentRow label="滤镜强度" value={settings.lutIntensity} min={0} defaultValue={100} onChange={(value) => onChange(mergeColorSettings(settings, { lutIntensity: value }))} onCommit={onCommit} />
                </div>
            )}
        </section>
    );
}

export function ColorControlPanel({
    document,
    analyzing,
    onSettingsChange,
    onCommit,
    onApplyAi,
    stats,
    onReferenceLibrary,
    onReferenceUpload,
    referenceLoading,
    onClearReference,
    onBorrowColors,
    pickedColor,
}: {
    document: ColorAlchemyDocument;
    analyzing: boolean;
    onSettingsChange: (settings: ColorSettings) => void;
    onCommit: () => void;
    onApplyAi: () => void;
    stats: PreviewStats;
    onReferenceLibrary: () => void;
    onReferenceUpload: (file: File) => void;
    referenceLoading: boolean;
    onClearReference: () => void;
    onBorrowColors: (strength: number) => void;
    pickedColor: AnalyzedColor | null;
}) {
    const copyText = useCopyText();
    const referenceInputRef = useRef<HTMLInputElement>(null);
    const [paletteMode, setPaletteMode] = useState<"original" | "adjusted">("original");
    const [strength, setStrength] = useState(100);
    const [panelTab, setPanelTab] = useState<"adjust" | "advanced" | "tools" | "reference">("adjust");
    const [hslChannel, setHslChannel] = useState<ColorHslChannel>("red");
    const [colorValueFormat, setColorValueFormat] = useState<ColorValueFormat>("hex");
    const [advancedOpen, setAdvancedOpen] = useState<AdvancedModule | null>(null);
    const [showMoreLight, setShowMoreLight] = useState(false);
    const defaults = useMemo(createDefaultColorSettings, []);
    const analysis = paletteMode === "adjusted" ? stats?.analysis : document.analysis;
    const palette = analysis?.palette.colors.filter((color) => color.weight > 0) ?? [];
    const settings = document.settings;
    const harmonies = useMemo(() => (analysis ? buildColorHarmonies(analysis.palette.primary) : []), [analysis]);

    const patch = (value: ColorSettingsPatch) => onSettingsChange(mergeColorSettings(settings, { ...value, preset: null }));
    const copyColor = (color: AnalyzedColor) => copyText(formatColorValue(color, colorValueFormat), `${colorValueFormat.toUpperCase()} 已复制`);
    const resetValues = (value: ColorSettingsPatch) => {
        onSettingsChange(mergeColorSettings(settings, { ...value, preset: null }));
        onCommit();
    };

    return (
        <aside className="color-alchemy-inspector">
            <div className="color-inspector-tabs" role="group" aria-label="灵彩调色面板">
                <button type="button" aria-pressed={panelTab === "adjust"} className={panelTab === "adjust" ? "is-active" : ""} onClick={() => setPanelTab("adjust")}>
                    基础
                </button>
                <button type="button" aria-pressed={panelTab === "advanced"} className={panelTab === "advanced" ? "is-active" : ""} onClick={() => setPanelTab("advanced")}>
                    进阶
                </button>
                <button type="button" aria-pressed={panelTab === "tools"} className={panelTab === "tools" ? "is-active" : ""} onClick={() => setPanelTab("tools")}>
                    取色
                </button>
                <button type="button" aria-pressed={panelTab === "reference"} className={panelTab === "reference" ? "is-active" : ""} onClick={() => setPanelTab("reference")}>
                    借色
                </button>
            </div>
            <div key={panelTab} className="thin-scrollbar min-h-0 flex-1 overflow-y-auto">
                {panelTab === "adjust" || panelTab === "advanced" ? (
                    <div className="space-y-0 pb-8">
                        {panelTab === "adjust" ? (
                            <>
                                <PreviewScopes stats={stats} disabled={analyzing || !document.analysis} onApply={onApplyAi} />
                                <EffectStrength settings={settings} onChange={onSettingsChange} onCommit={onCommit} />

                                <AdjustmentSection
                                    title="光影"
                                    onReset={() => resetValues({ exposure: defaults.exposure, brightness: defaults.brightness, contrast: defaults.contrast, highlights: defaults.highlights, shadows: defaults.shadows, blacks: defaults.blacks })}
                                >
                                    <ColorAdjustmentRow label="曝光" hint="整体变亮或变暗；+50 约为增加一档曝光。" value={settings.exposure} onChange={(value) => patch({ exposure: value })} onCommit={onCommit} />
                                    <ColorAdjustmentRow label="对比度" value={settings.contrast} onChange={(value) => patch({ contrast: value })} onCommit={onCommit} />
                                    <ColorAdjustmentRow label="高光" hint="主要调整明亮区域；向左降低亮部亮度。" value={settings.highlights} onChange={(value) => patch({ highlights: value })} onCommit={onCommit} />
                                    <ColorAdjustmentRow label="阴影" hint="主要调整暗部；向右提亮暗部层次。" value={settings.shadows} onChange={(value) => patch({ shadows: value })} onCommit={onCommit} />
                                    <button type="button" className="color-more-light" aria-expanded={showMoreLight} onClick={() => setShowMoreLight((value) => !value)}>
                                        <span>更多光影</span>
                                        <span className="flex items-center gap-2 text-[10px] lc-muted">
                                            亮度 {Math.round(settings.brightness)} · 黑色 {Math.round(settings.blacks)}
                                            <ChevronDown className={`size-3.5 transition-transform ${showMoreLight ? "rotate-180" : ""}`} />
                                        </span>
                                    </button>
                                    {showMoreLight ? (
                                        <div className="lc-adjustments">
                                            <ColorAdjustmentRow label="亮度" value={settings.brightness} onChange={(value) => patch({ brightness: value })} onCommit={onCommit} />
                                            <ColorAdjustmentRow label="黑色" value={settings.blacks} onChange={(value) => patch({ blacks: value })} onCommit={onCommit} />
                                        </div>
                                    ) : null}
                                </AdjustmentSection>

                                <AdjustmentSection title="色彩调整" onReset={() => resetValues({ saturation: defaults.saturation, vibrance: defaults.vibrance, temperature: defaults.temperature, tint: defaults.tint })}>
                                    <ColorAdjustmentRow label="饱和度" value={settings.saturation} onChange={(value) => patch({ saturation: value })} onCommit={onCommit} />
                                    <ColorAdjustmentRow label="自然饱和" hint="优先增强较淡的颜色，已鲜艳的区域变化较小。" value={settings.vibrance} onChange={(value) => patch({ vibrance: value })} onCommit={onCommit} />
                                    <ColorAdjustmentRow label="色温" value={settings.temperature} spectrum="linear-gradient(90deg,#668fc5,#bfc1bd,#cf835e)" onChange={(value) => patch({ temperature: value })} onCommit={onCommit} />
                                    <ColorAdjustmentRow label="色调" value={settings.tint} spectrum="linear-gradient(90deg,#5f9b73,#bfc1bd,#ad6e9a)" onChange={(value) => patch({ tint: value })} onCommit={onCommit} />
                                </AdjustmentSection>
                            </>
                        ) : null}
                        {panelTab === "advanced" ? (
                            <section className="color-inspector-section">
                                <div className="color-advanced-list">
                                    <AdvancedAdjustmentModule title="RGB 曲线" summary="调节明暗与红、绿、蓝通道" open={advancedOpen === "curves"} onToggle={() => setAdvancedOpen((value) => (value === "curves" ? null : "curves"))}>
                                        <ColorCurveEditor curves={settings.curves} onChange={(channel, points) => patch({ curves: { [channel]: points } })} onCommit={onCommit} />
                                    </AdvancedAdjustmentModule>
                                    <AdvancedAdjustmentModule
                                        title="HSL"
                                        summary={`${HSL_LABELS[hslChannel]}色 · 色相 ${Math.round(settings.hsl[hslChannel].hue)}`}
                                        open={advancedOpen === "hsl"}
                                        onToggle={() => setAdvancedOpen((value) => (value === "hsl" ? null : "hsl"))}
                                    >
                                        <div className="mb-4 grid grid-cols-8 gap-1">
                                            {COLOR_HSL_CHANNELS.map((channel) => (
                                                <button key={channel} type="button" className={`color-hsl-channel ${hslChannel === channel ? "is-active" : ""}`} onClick={() => setHslChannel(channel)} aria-label={`${HSL_LABELS[channel]}色通道`}>
                                                    <span style={{ background: HSL_SWATCHES[channel] }} />
                                                    <small>{HSL_LABELS[channel]}</small>
                                                </button>
                                            ))}
                                        </div>
                                        <div className="lc-adjustments">
                                            <SectionHeader title={`${HSL_LABELS[hslChannel]}色通道`} onReset={() => resetValues({ hsl: { [hslChannel]: defaults.hsl[hslChannel] } })} />
                                            <ColorAdjustmentRow label="色相" value={settings.hsl[hslChannel].hue} onChange={(value) => patch({ hsl: { [hslChannel]: { hue: value } } })} onCommit={onCommit} />
                                            <ColorAdjustmentRow label="饱和" value={settings.hsl[hslChannel].saturation} onChange={(value) => patch({ hsl: { [hslChannel]: { saturation: value } } })} onCommit={onCommit} />
                                            <ColorAdjustmentRow label="明度" value={settings.hsl[hslChannel].lightness} onChange={(value) => patch({ hsl: { [hslChannel]: { lightness: value } } })} onCommit={onCommit} />
                                        </div>
                                    </AdvancedAdjustmentModule>

                                    <AdvancedAdjustmentModule
                                        title="分离色调"
                                        summary="阴影与高光的综合色彩"
                                        swatches={[`hsl(${settings.splitTone.shadowHue} 70% 55%)`, `hsl(${settings.splitTone.highlightHue} 70% 55%)`]}
                                        open={advancedOpen === "split"}
                                        onToggle={() => setAdvancedOpen((value) => (value === "split" ? null : "split"))}
                                    >
                                        <div className="lc-adjustments">
                                            <SectionHeader title="分离色调" onReset={() => resetValues({ splitTone: defaults.splitTone })} />
                                            <ColorAdjustmentRow
                                                label="阴影色相"
                                                value={settings.splitTone.shadowHue}
                                                min={0}
                                                max={360}
                                                defaultValue={220}
                                                spectrum="linear-gradient(90deg,#e45b55,#dfc84d,#64a66a,#58aeb5,#5e82c8,#c0659b,#e45b55)"
                                                onChange={(value) => patch({ splitTone: { shadowHue: value } })}
                                                onCommit={onCommit}
                                            />
                                            <ColorAdjustmentRow label="阴影浓度" value={settings.splitTone.shadowSaturation} min={0} max={100} onChange={(value) => patch({ splitTone: { shadowSaturation: value } })} onCommit={onCommit} />
                                            <ColorAdjustmentRow
                                                label="高光色相"
                                                value={settings.splitTone.highlightHue}
                                                min={0}
                                                max={360}
                                                defaultValue={40}
                                                spectrum="linear-gradient(90deg,#e45b55,#dfc84d,#64a66a,#58aeb5,#5e82c8,#c0659b,#e45b55)"
                                                onChange={(value) => patch({ splitTone: { highlightHue: value } })}
                                                onCommit={onCommit}
                                            />
                                            <ColorAdjustmentRow label="高光浓度" value={settings.splitTone.highlightSaturation} min={0} max={100} onChange={(value) => patch({ splitTone: { highlightSaturation: value } })} onCommit={onCommit} />
                                            <ColorAdjustmentRow label="平衡" value={settings.splitTone.balance} onChange={(value) => patch({ splitTone: { balance: value } })} onCommit={onCommit} />
                                        </div>
                                    </AdvancedAdjustmentModule>

                                    <AdvancedAdjustmentModule
                                        title="细节与质感"
                                        summary={`锐化 ${Math.round(settings.sharpen)} · 清晰 ${Math.round(settings.clarity)}`}
                                        open={advancedOpen === "detail"}
                                        onToggle={() => setAdvancedOpen((value) => (value === "detail" ? null : "detail"))}
                                    >
                                        <div className="lc-adjustments">
                                            <SectionHeader title="细节与质感" onReset={() => resetValues({ sharpen: 0, clarity: 0, texture: 0, noise: 0, vignette: 0 })} />
                                            <ColorAdjustmentRow label="锐化" value={settings.sharpen} min={0} max={100} onChange={(value) => patch({ sharpen: value })} onCommit={onCommit} />
                                            <ColorAdjustmentRow label="清晰度" value={settings.clarity} onChange={(value) => patch({ clarity: value })} onCommit={onCommit} />
                                            <ColorAdjustmentRow label="纹理" value={settings.texture} onChange={(value) => patch({ texture: value })} onCommit={onCommit} />
                                            <ColorAdjustmentRow label="噪点" value={settings.noise} min={0} max={100} onChange={(value) => patch({ noise: value })} onCommit={onCommit} />
                                            <ColorAdjustmentRow label="暗角" value={settings.vignette} onChange={(value) => patch({ vignette: value })} onCommit={onCommit} />
                                        </div>
                                    </AdvancedAdjustmentModule>
                                </div>
                            </section>
                        ) : null}
                    </div>
                ) : (
                    <div className="space-y-0 pb-8">
                        {panelTab === "tools" ? (
                            <section className="color-inspector-section lc-palette">
                                <div className="lc-section-heading">
                                    <h3>
                                        <Droplets size={15} />
                                        画面配色
                                    </h3>
                                    <button
                                        type="button"
                                        disabled={!palette.length}
                                        onClick={() => {
                                            copyText(palette.map((color) => formatColorValue(color, colorValueFormat)).join("  "), "已复制整组色值");
                                        }}
                                    >
                                        复制整组
                                    </button>
                                </div>
                                <Segmented
                                    block
                                    value={paletteMode}
                                    onChange={(value) => setPaletteMode(value as "original" | "adjusted")}
                                    options={[
                                        { label: "原图配色", value: "original" },
                                        { label: "调整后配色", value: "adjusted" },
                                    ]}
                                />
                                <p className="lc-note">点击色块复制，也可以用吸色器选取画面中的一点。</p>
                                {analysis && palette.length ? (
                                    <>
                                        <Segmented
                                            block
                                            size="small"
                                            value={colorValueFormat}
                                            options={[
                                                { label: "HEX", value: "hex" },
                                                { label: "RGB", value: "rgb" },
                                                { label: "HSL", value: "hsl" },
                                            ]}
                                            onChange={(value) => setColorValueFormat(value as ColorValueFormat)}
                                            className="color-alchemy-segmented mb-4"
                                        />
                                        <div className="lc-swatches" data-format={colorValueFormat}>
                                            {palette.map((color, i) => {
                                                const label = !i ? "主色" : i === 1 ? "辅助色" : color.hex === analysis.palette.accent.hex ? "强调色" : `色样 ${i + 1}`;
                                                const value = formatColorValue(color, colorValueFormat);
                                                return (
                                                    <button type="button" className="color-palette-card" key={color.hex} onClick={() => copyColor(color)} aria-label={`复制${label}${colorValueFormat.toUpperCase()}`} title={`复制 ${value}`}>
                                                        <span style={{ background: color.hex }} />
                                                        <span>
                                                            <strong>{label}</strong>
                                                            {value}
                                                        </span>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                        {pickedColor ? (
                                            <button type="button" className="color-picked-result" onClick={() => copyColor(pickedColor)} aria-label={`复制吸色结果${colorValueFormat.toUpperCase()}`}>
                                                <Pipette className="size-4 lc-accent" />
                                                <span className="size-9 shrink-0 rounded border border-white/15" style={{ background: pickedColor.hex }} />
                                                <span className="min-w-0 flex-1 text-left">
                                                    <strong className="block text-xs font-medium lc-muted">{formatColorValue(pickedColor, colorValueFormat)}</strong>
                                                    <span className="block truncate text-[10px] lc-muted">吸色结果 · 点击复制</span>
                                                </span>
                                            </button>
                                        ) : null}
                                        <div className="mt-5 space-y-3">
                                            <h3 className="text-xs lc-muted">主色搭配建议</h3>
                                            {harmonies.map((harmony) => (
                                                <div key={harmony.label} className="flex items-center gap-3">
                                                    <span className="w-14 text-[11px] lc-muted">{harmony.label}</span>
                                                    <div className="flex h-7 flex-1 overflow-hidden rounded">
                                                        {harmony.colors.map((color, index) => (
                                                            <Tooltip key={index} title={`复制 ${formatColorValue(color, colorValueFormat)}`}>
                                                                <button
                                                                    type="button"
                                                                    className="flex-1 transition hover:opacity-80"
                                                                    style={{ background: color.hex }}
                                                                    onClick={() => copyColor(color)}
                                                                    aria-label={`复制 ${colorValueFormat.toUpperCase()} ${formatColorValue(color, colorValueFormat)}`}
                                                                />
                                                            </Tooltip>
                                                        ))}
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </>
                                ) : (
                                    <p className="lc-note">暂无可读取的色彩</p>
                                )}
                            </section>
                        ) : (
                            <section className="color-inspector-section lc-reference">
                                <SectionHeader title="参考图配色" icon={<Clipboard className="size-4" />} />
                                <p className="lc-note">选一张喜欢的参考图，提取色温、光影与色调。保留当前画面的主体和构图。</p>
                                <input
                                    ref={referenceInputRef}
                                    type="file"
                                    accept="image/*"
                                    aria-label="选择本地借色参考图"
                                    className="hidden"
                                    onChange={(event) => {
                                        const file = event.target.files?.[0];
                                        if (file) onReferenceUpload(file);
                                        event.currentTarget.value = "";
                                    }}
                                />
                                {document.reference ? (
                                    <div className="lc-reference-card">
                                        <ColorSourceImage source={document.reference} alt="借色参考" className="aspect-[16/8] w-full object-contain" />
                                        <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                                            <span className="truncate text-xs lc-muted">{document.reference.title}</span>
                                            <button type="button" disabled={referenceLoading} className="text-xs lc-accent " onClick={() => referenceInputRef.current?.click()}>
                                                更换
                                            </button>
                                            <button type="button" disabled={referenceLoading} className="text-xs lc-muted" onClick={onClearReference}>
                                                移除
                                            </button>
                                        </div>
                                    </div>
                                ) : (
                                    <button type="button" disabled={referenceLoading} className="color-reference-upload" onClick={() => referenceInputRef.current?.click()}>
                                        <ImagePlus className="size-4" />
                                        添加参考图片
                                    </button>
                                )}
                                {referenceLoading ? (
                                    <p className="mt-2 text-xs lc-muted" role="status">
                                        正在读取参考图色彩…
                                    </p>
                                ) : null}
                                <button type="button" className="lc-action lc-borrow-library" disabled={referenceLoading} onClick={onReferenceLibrary}>
                                    <Images size={16} />
                                    从藏卷阁或画布选取
                                </button>
                                {document.reference?.analysis && (
                                    <>
                                        <div className="lc-borrow-colors" aria-label="参考配色">
                                            {document.reference.analysis.palette.colors
                                                .filter((c) => c.weight > 0)
                                                .map((c) => (
                                                    <i key={c.hex} style={{ background: c.hex }} />
                                                ))}
                                        </div>
                                        <label className="lc-borrow-mix">
                                            借色强度 <input type="range" min={0} max={100} value={strength} onChange={(e) => setStrength(Number(e.target.value))} />
                                            <output>{strength}%</output>
                                        </label>
                                    </>
                                )}
                                <button type="button" disabled={!strength || referenceLoading || !document.analysis || !document.reference?.analysis} className="color-borrow-button" onClick={() => onBorrowColors(strength)}>
                                    <Sparkles className="size-4" />
                                    应用参考配色
                                </button>
                                <p className="lc-note">按当前效果混合，应用后仍可微调或撤销。</p>
                            </section>
                        )}
                    </div>
                )}
            </div>
        </aside>
    );
}

function AdjustmentSection({ title, onReset, children }: { title: string; onReset: () => void; children: React.ReactNode }) {
    return (
        <section className="color-inspector-section">
            <SectionHeader title={title} onReset={onReset} />
            <div className="lc-adjustments">{children}</div>
        </section>
    );
}

function SectionHeader({ title, icon, onReset }: { title: string; icon?: React.ReactNode; onReset?: () => void }) {
    return (
        <div className="lc-section-heading">
            <div className="lc-section-title">
                {icon}
                {title}
            </div>
            {onReset ? (
                <Tooltip title="恢复本组默认值">
                    <button type="button" className="color-subtle-icon" onClick={onReset} aria-label={`恢复${title}默认值`}>
                        <RotateCcw className="size-3.5" />
                    </button>
                </Tooltip>
            ) : null}
        </div>
    );
}

function AdvancedAdjustmentModule({ title, summary, swatches, open, onToggle, children }: { title: string; summary: string; swatches?: string[]; open: boolean; onToggle: () => void; children: React.ReactNode }) {
    return (
        <div className={`color-advanced-module ${open ? "is-open" : ""}`}>
            <button type="button" className="color-advanced-trigger" aria-expanded={open} onClick={onToggle}>
                <span className="min-w-0 flex-1 text-left">
                    <strong>{title}</strong>
                    <small>{summary}</small>
                </span>
                {swatches ? (
                    <span className="flex -space-x-1" aria-hidden="true">
                        {swatches.map((color) => (
                            <span key={color} className="size-4 rounded-full border border-[#17191c]" style={{ background: color }} />
                        ))}
                    </span>
                ) : null}
                <ChevronDown className={`size-4 lc-muted transition-transform ${open ? "rotate-180" : ""}`} />
            </button>
            {open ? <div className="color-advanced-content">{children}</div> : null}
        </div>
    );
}
