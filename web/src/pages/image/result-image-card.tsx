import { Button, Dropdown, Image, Tooltip, type MenuProps } from "antd";
import { ChevronDown, Download, FolderPlus, ImagePlus, LoaderCircle, Maximize2, Palette, RefreshCw, RotateCcw, Scan, Star } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { formatBytes, formatDuration } from "@/lib/image-utils";
import type { GeneratedImage } from "@/services/image-generation-runtime";

const RESULT_ACTION_BUTTON_CLASS = "min-w-0 whitespace-nowrap px-1.5 [&_.ant-btn-icon]:shrink-0";

export type ResultContinueAction = "local-edit" | "restart" | "append-reference" | "canvas" | "canvas-new" | "color-alchemy" | "repeat";

const CONTINUE_ACTIONS: NonNullable<MenuProps["items"]> = [
    { key: "local-edit", icon: <Scan className="size-3.5" />, label: "局部编辑" },
    { key: "restart", icon: <RotateCcw className="size-3.5" />, label: "以此图重新开始" },
    { key: "append-reference", icon: <ImagePlus className="size-3.5" />, label: "追加为参考图" },
    { type: "divider" },
    { key: "canvas", icon: <Maximize2 className="size-3.5" />, label: "送入洞天 · 最近项目" },
    { key: "canvas-new", icon: <ImagePlus className="size-3.5" />, label: "新建洞天并放入" },
    { key: "color-alchemy", icon: <Palette className="size-3.5" />, label: "送入灵彩" },
    { type: "divider" },
    { key: "repeat", icon: <RefreshCw className="size-3.5" />, label: "按原参数再生成一组" },
];

const REVIEW_ACTIONS = CONTINUE_ACTIONS.map(item =>
    item?.key === "repeat" ? { ...item, disabled: true, label: "有待确认结果，请先核对原任务" } : item,
);

export function ResultImageCard({
    image,
    effect,
    repeatBlocked,
    onStar,
    lit,
    index,
    savingAsset,
    savedAsset = false,
    onContinue,
    onDownload,
    onSaveAsset,
    onRetryArchive,
}: {
    image: GeneratedImage;
    effect?: ReactNode;
    repeatBlocked?: boolean;
    onStar?: () => Promise<void>;
    lit?: boolean;
    index: number;
    savingAsset: boolean;
    savedAsset?: boolean;
    onContinue: (action: ResultContinueAction, image: GeneratedImage, index: number) => void | Promise<void>;
    onDownload: (image: GeneratedImage, index: number) => void;
    onSaveAsset: (image: GeneratedImage, index: number) => void;
    onRetryArchive?: (image: GeneratedImage) => Promise<void>;
}) {
    const [previewStatus, setPreviewStatus] = useState<"loading" | "loaded" | "error">("loading");
    const [previewAttempt, setPreviewAttempt] = useState(0);
    const [continuationPending, setContinuationPending] = useState(false);
    const [lighting, setLighting] = useState(false);
    const [archivePending, setArchivePending] = useState(false);
    const recoveryPending = image.persisted === false || Boolean(image.assetSave);
    const saveFailure = image.assetSave === "failed" ? "原图仍可下载，请重试保存" : image.archiveError;
    const [delayed, setDelayed] = useState(false);
    useEffect(() => {
        setDelayed(false);
        if (!recoveryPending || saveFailure || archivePending) return;
        const timer = setTimeout(() => setDelayed(true), 60_000);
        return () => clearTimeout(timer);
    }, [image.id, saveFailure, recoveryPending, archivePending]);
    const previewImageUrl = image.thumbnailUrl || image.dataUrl;

    const continueCreation = async (action: ResultContinueAction) => {
        if (continuationPending || recoveryPending) return;
        setContinuationPending(true);
        try {
            await onContinue(action, image, index);
        } finally {
            setContinuationPending(false);
        }
    };

    // Keep the loaded preview and animation mounted when the same image gets a thumbnail.
    useEffect(() => {
        setPreviewStatus("loading");
        setPreviewAttempt(0);
    }, [image.id]);

    return (
        <div className="@container/result-card overflow-hidden rounded-lg border border-stone-200 bg-background dark:border-stone-800">
            <div className="relative aspect-square overflow-hidden bg-stone-100 dark:bg-stone-900">
                {previewStatus !== "loaded" ? (
                    <div className="absolute inset-0 z-10 grid place-items-center p-4 text-center" aria-live="polite">
                        {previewStatus === "error" ? (
                            <div className="space-y-2">
                                <div className="text-sm text-stone-500 dark:text-stone-400">高清预览加载失败</div>
                                <Button
                                    size="small"
                                    onClick={() => {
                                        setPreviewStatus("loading");
                                        setPreviewAttempt((attempt) => attempt + 1);
                                    }}
                                >
                                    重新加载预览
                                </Button>
                            </div>
                        ) : (
                            <div className="flex items-center gap-2 text-sm text-stone-500 dark:text-stone-400">
                                <LoaderCircle className="size-4 animate-spin" />
                                正在载入高清预览
                            </div>
                        )}
                    </div>
                ) : null}
                <Image
                    key={`${image.id}:${previewAttempt}`}
                    src={retryImageUrl(previewImageUrl, previewAttempt)}
                    alt={`生成结果 ${index + 1}`}
                    rootClassName="block size-full"
                    className={`size-full object-contain transition-opacity duration-200 ${previewStatus === "loaded" ? "opacity-100" : "opacity-0"}`}
                    style={{ width: "100%", height: "100%" }}
                    loading="eager"
                    decoding="async"
                    fetchPriority={index === 0 ? "high" : "auto"}
                    preview={previewStatus === "loaded" ? { src: image.dataUrl } : false}
                    onLoad={() => setPreviewStatus("loaded")}
                    onError={() => setPreviewStatus("error")}
                />
                {previewStatus === "loaded" ? effect : null}
            </div>
            <div className="space-y-2 border-t border-stone-200 px-3 py-2.5 dark:border-stone-800">
                {recoveryPending ? (
                    <div className="flex items-center justify-between gap-2">
                        <p role="status" className="text-xs text-stone-500 dark:text-stone-400">
                            {saveFailure && !archivePending ? `保存失败 · ${saveFailure}` : delayed ? "保存时间较长 · 可重试保存，不会再次生图" : "保存中 · 图片已生成，正在保存到素材库"}
                        </p>
                        {onRetryArchive && (saveFailure || delayed || archivePending) ? <Button size="small" type="text" loading={archivePending} onClick={async () => {
                            setArchivePending(true);
                            try { await onRetryArchive(image); } finally { setArchivePending(false); }
                        }}>重试保存</Button> : null}
                    </div>
                ) : null}
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-stone-500 dark:text-stone-400">
                    {effect && previewStatus === "loaded" && <span className="font-serif font-semibold tracking-widest text-amber-800 dark:text-amber-300">万象成卷</span>}
                    <span>
                        {image.width}x{image.height}
                    </span>
                    {!recoveryPending && image.storageKey && <span>已保存</span>}
                    {image.bytes ? <span>{formatBytes(image.bytes)}</span> : null}
                    <span>{formatDuration(image.durationMs)}</span>
                    {onStar && (
                        <Tooltip title={recoveryPending ? "保存完成后可以添加星标" : lit ? "取消星标，保留原作" : "加入星标作品，仅本机当前账号可见"}>
                            <Button size="small" type="text" aria-pressed={!!lit} className="ml-auto !min-h-8 !px-1"
                                disabled={recoveryPending} loading={lighting}
                                onClick={async () => { setLighting(true); try { await onStar(); } finally { setLighting(false); } }}
                                icon={<Star aria-hidden className="size-4 text-amber-600 dark:text-amber-300" fill={lit ? "currentColor" : "none"} />}>
                                {lit ? "已星标" : "加星标"}
                            </Button>
                        </Tooltip>
                    )}
                </div>
                <div className="grid min-w-0 grid-cols-2 gap-2 @min-[340px]/result-card:grid-cols-3">
                    <Tooltip title={recoveryPending ? "图片保存中，请稍候" : "选择后续创作方式"}>
                        <span className="col-span-2 min-w-0 @min-[340px]/result-card:col-span-1" aria-disabled={recoveryPending || continuationPending}>
                            <Dropdown trigger={["click"]} disabled={recoveryPending || continuationPending} menu={{ items: repeatBlocked ? REVIEW_ACTIONS : CONTINUE_ACTIONS, onClick: ({ key }) => void continueCreation(key as ResultContinueAction) }}>
                                <Button className={`${RESULT_ACTION_BUTTON_CLASS} w-full`} size="small" loading={continuationPending} disabled={recoveryPending || continuationPending}>
                                    继续创作
                                    <ChevronDown className="size-3.5 shrink-0" />
                                </Button>
                            </Dropdown>
                        </span>
                    </Tooltip>
                    <Tooltip title={savedAsset ? "已入藏卷阁" : recoveryPending ? "图片保存中，请稍候" : "入藏卷阁"}>
                        <Button className={RESULT_ACTION_BUTTON_CLASS} size="small" icon={<FolderPlus className="size-3.5" />} loading={savingAsset} disabled={savedAsset || savingAsset || recoveryPending} onClick={() => void onSaveAsset(image, index)}>
                            {savedAsset ? "已入藏" : "入藏卷阁"}
                        </Button>
                    </Tooltip>
                    <Tooltip title="下载">
                        <Button className={RESULT_ACTION_BUTTON_CLASS} size="small" icon={<Download className="size-3.5" />} onClick={() => void onDownload(image, index)}>
                            下载
                        </Button>
                    </Tooltip>
                </div>
            </div>
        </div>
    );
}

function retryImageUrl(url: string, attempt: number) {
    if (!attempt || !url.startsWith("/")) return url;
    return `${url}${url.includes("?") ? "&" : "?"}previewRetry=${attempt}`;
}
