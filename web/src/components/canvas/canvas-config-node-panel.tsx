import { Image as ImageIcon, LoaderCircle, MessageSquare, Music2, Play, Settings2, Square, Video } from "lucide-react";
import { Button, Segmented, theme as antdTheme } from "antd";

import { Link } from "react-router-dom";
import { getGenerationCount } from "@/lib/canvas/canvas-generation-helpers";
import { useCultivationProfile } from "@/features/cultivation/queries";
import { imageCostPreview } from "@/features/cultivation/utils";
import { ModelPicker } from "@/components/model-picker";
import { defaultConfig, modelPreflight, resolveModelForCapability, useConfigStore, useEffectiveConfig, type AiConfig } from "@/stores/use-config-store";
import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import { CanvasImageSettingsPopover } from "./canvas-image-settings-popover";
import { CanvasAudioSettingsPopover, type CanvasAudioSettingKey } from "./canvas-audio-settings-popover";
import { CanvasVideoSettingsPopover } from "./canvas-video-settings-popover";
import { CanvasTextSettingsPopover } from "./canvas-text-settings-popover";
import type { CanvasGenerationMode, CanvasNodeData, CanvasNodeMetadata } from "@/types/canvas";
import { useImperialGenerationCue } from "@/features/cultivation/imperial-mode";

type CanvasConfigNodePanelProps = {
    node: CanvasNodeData;
    isRunning: boolean;
    inputSummary: { textCount: number; imageCount: number; videoCount: number; audioCount: number };
    onConfigChange: (nodeId: string, patch: Partial<CanvasNodeMetadata>) => void;
    onGenerate: (nodeId: string) => void;
    onStop: (nodeId: string) => void;
    onComposerToggle: () => void;
};

export function CanvasConfigNodePanel({ node, isRunning, inputSummary, onConfigChange, onGenerate, onStop, onComposerToggle }: CanvasConfigNodePanelProps) {
    const globalConfig = useEffectiveConfig();
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const mode = node.metadata?.generationMode || "image";
    const config = buildNodeConfig(globalConfig, node, mode);
    const issue = modelPreflight(config, config.model, mode);
    const { token } = antdTheme.useToken();
    const { data: profile } = useCultivationProfile();
    const cost = mode === "image" && profile ? imageCostPreview(profile, getGenerationCount(config.count)) : null;
    const references = [
        { label: "提示词", count: inputSummary.textCount, unit: "个" },
        { label: "参考图", count: inputSummary.imageCount, unit: "张" },
        { label: "参考视频", count: inputSummary.videoCount, unit: "个" },
        { label: "参考音频", count: inputSummary.audioCount, unit: "个" },
    ].filter((item) => item.count > 0);
    const hasAnyInput = Boolean(inputSummary.textCount || inputSummary.imageCount || inputSummary.videoCount || inputSummary.audioCount);
    const hasComposerContent = Boolean((node.metadata?.composerContent ?? node.metadata?.prompt ?? "").trim());
    const canGenerate = hasComposerContent || (mode === "audio" ? inputSummary.textCount > 0 : hasAnyInput);
    const imperialGenerationCue = useImperialGenerationCue();

    return (
        <div className="flex h-full w-full cursor-move flex-col px-3 pb-3 pt-7 text-sm" style={{ color: theme.node.text }} onWheel={(event) => event.stopPropagation()}>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="shrink-0 text-sm font-semibold">生成配置</div>
                {issue ? <span className="max-w-[68%] truncate text-xs" style={{ color: token.colorWarningText }} title={issue}>{issue}</span> : cost && <Link to="/wallet" className="nodrag text-xs hover:underline" onPointerDown={(event) => event.stopPropagation()}
                    style={{ color: cost.insufficient ? token.colorWarningText : theme.node.label }} title="查看可用额度及结算说明，未生成部分按结算返还">
                    {cost.insufficient ? "余额不足 · " : ""}{cost.label}
                </Link>}
                <div className="w-full min-w-0 cursor-default" onPointerDown={(event) => event.stopPropagation()}>
                    <Segmented
                        block
                        className="canvas-config-mode !rounded-md !p-0.5"
                        value={mode}
                        onChange={(value) => onConfigChange(node.id, { generationMode: value as CanvasGenerationMode })}
                        options={[
                            {
                                value: "image",
                                label: (
                                    <span className="inline-flex items-center gap-1">
                                        <ImageIcon className="size-3.5" />
                                        生图
                                    </span>
                                ),
                            },
                            {
                                value: "text",
                                label: (
                                    <span className="inline-flex items-center gap-1">
                                        <MessageSquare className="size-3.5" />
                                        文本
                                    </span>
                                ),
                            },
                            {
                                value: "video",
                                label: (
                                    <span className="inline-flex items-center gap-1">
                                        <Video className="size-3.5" />
                                        视频
                                    </span>
                                ),
                            },
                            {
                                value: "audio",
                                label: (
                                    <span className="inline-flex items-center gap-1">
                                        <Music2 className="size-3.5" />
                                        音频
                                    </span>
                                ),
                            },
                        ]}
                    />
                </div>
            </div>

            <div className="mb-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                <div className="flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-xs leading-5" style={{ color: theme.node.label }}>
                    {references.length ? (
                        references.map((item) => (
                            <span key={item.label}>
                                {item.label} {item.count} {item.unit}
                            </span>
                        ))
                    ) : (
                        <span>连接素材或编辑提示词</span>
                    )}
                </div>
                <button
                    type="button"
                    className="inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs transition hover:bg-black/5 dark:hover:bg-white/10"
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={onComposerToggle}
                >
                    <Settings2 className="size-3.5" />
                    组装提示词
                </button>
            </div>

            <div className="mb-2 grid min-w-0 cursor-default grid-cols-[minmax(0,1fr)_148px] items-center gap-2" onPointerDown={(event) => event.stopPropagation()}>
                <ModelPicker className="canvas-compact-control h-10" config={config} value={config.model} onChange={(model) => onConfigChange(node.id, { model })} capability={mode} onMissingConfig={() => openConfigDialog(true)} fullWidth />
                {mode === "video" ? (
                    <CanvasVideoSettingsPopover
                        config={config}
                        placement="topRight"
                        buttonClassName="canvas-compact-control !h-10 !w-full !justify-start !rounded-lg !px-2"
                        onConfigChange={(key, value) => onConfigChange(node.id, videoConfigPatch(key, value))}
                    />
                ) : mode === "image" ? (
                    <CanvasImageSettingsPopover
                        config={config}
                        placement="topRight"
                        autoAdjustOverflow={false}
                        buttonClassName="canvas-compact-control !h-10 !w-full !justify-start !rounded-lg !px-2"
                        onConfigChange={(key, value) => onConfigChange(node.id, key === "count" ? { count: Number(value) || 1 } : { [key]: value })}
                    />
                ) : mode === "audio" ? (
                    <CanvasAudioSettingsPopover
                        config={config}
                        placement="topRight"
                        buttonClassName="canvas-compact-control !h-10 !w-full !justify-start !rounded-lg !px-2"
                        onConfigChange={(key, value) => onConfigChange(node.id, audioConfigPatch(key, value))}
                    />
                ) : (
                    <CanvasTextSettingsPopover
                        config={config}
                        count={node.metadata?.textCount || 1}
                        placement="topRight"
                        buttonClassName="canvas-compact-control !h-10 !w-full !justify-start !rounded-lg !px-2"
                        onConfigChange={(_, value) => onConfigChange(node.id, { reasoningEffort: value })}
                        onCountChange={(textCount) => onConfigChange(node.id, { textCount })}
                    />
                )}
            </div>

            <Button
                type="primary"
                className="imperial-generate-button mt-auto !h-9 !w-full !cursor-pointer !rounded-lg"
                danger={isRunning}
                disabled={!isRunning && (!canGenerate || Boolean(issue) || cost?.insufficient)}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => {
                    if (isRunning) {
                        onStop(node.id);
                        return;
                    }
                    imperialGenerationCue.trigger();
                    onGenerate(node.id);
                }}
            >
                <span className="inline-flex items-center gap-1.5">
                    {isRunning ? (
                        <>
                            <LoaderCircle className="size-4 animate-spin" />
                            <Square className="size-3.5 fill-current" />
                            <span>停止</span>
                        </>
                    ) : (
                        <>
                            <Play className="size-4" />
                            <span>{imperialGenerationCue.active ? "天地法则演化中……" : "开始生成"}</span>
                        </>
                    )}
                </span>
            </Button>
        </div>
    );
}

function buildNodeConfig(globalConfig: AiConfig, node: CanvasNodeData, mode: CanvasGenerationMode): AiConfig {
    return {
        ...globalConfig,
        model: resolveModelForCapability(globalConfig, node.metadata?.model, mode),
        reasoningEffort: node.metadata?.reasoningEffort || globalConfig.reasoningEffort || defaultConfig.reasoningEffort,
        quality: node.metadata?.quality || globalConfig.quality || defaultConfig.quality,
        imageQuality: node.metadata?.imageQuality ?? globalConfig.imageQuality ?? defaultConfig.imageQuality,
        imageOutputFormat: node.metadata?.imageOutputFormat ?? globalConfig.imageOutputFormat ?? defaultConfig.imageOutputFormat,
        size: node.metadata?.size || globalConfig.size || defaultConfig.size,
        background: node.metadata?.background ?? globalConfig.background ?? defaultConfig.background,
        videoSeconds: node.metadata?.seconds || globalConfig.videoSeconds || defaultConfig.videoSeconds,
        vquality: node.metadata?.vquality || globalConfig.vquality || defaultConfig.vquality,
        videoGenerateAudio: node.metadata?.generateAudio || globalConfig.videoGenerateAudio || defaultConfig.videoGenerateAudio,
        videoWatermark: node.metadata?.watermark || globalConfig.videoWatermark || defaultConfig.videoWatermark,
        audioVoice: node.metadata?.audioVoice || globalConfig.audioVoice || defaultConfig.audioVoice,
        audioFormat: node.metadata?.audioFormat || globalConfig.audioFormat || defaultConfig.audioFormat,
        audioSpeed: node.metadata?.audioSpeed || globalConfig.audioSpeed || defaultConfig.audioSpeed,
        audioInstructions: node.metadata?.audioInstructions || globalConfig.audioInstructions || defaultConfig.audioInstructions,
        count: String(node.metadata?.count || (mode === "image" ? globalConfig.canvasImageCount || globalConfig.count : globalConfig.count) || defaultConfig.count),
    };
}

function videoConfigPatch(key: keyof AiConfig, value: string) {
    if (key === "videoSeconds") return { seconds: value };
    if (key === "videoGenerateAudio") return { generateAudio: value };
    if (key === "videoWatermark") return { watermark: value };
    return { [key]: value };
}

function audioConfigPatch(key: CanvasAudioSettingKey, value: string) {
    if (key === "audioVoice") return { audioVoice: value };
    if (key === "audioFormat") return { audioFormat: value };
    if (key === "audioSpeed") return { audioSpeed: value };
    return { audioInstructions: value };
}
