import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { App, Modal, Segmented, Tooltip } from "antd";
import { Download, Ellipsis, FolderPlus, Image as ImageIcon, Info, MessageSquare, Minus, Music2, Palette, Pencil, Plus, RefreshCw, Settings2, Trash2, Upload, Video } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";

import { canvasThemes } from "@/lib/canvas-theme";
import { CANVAS_NODE_TOOLBAR_ABOVE_THRESHOLD } from "@/lib/canvas/canvas-node-geometry";
import { isImageSubmissionUnconfirmed } from "@/lib/friendly-error";
import { formatBytes, getDataUrlByteSize } from "@/lib/image-utils";
import { preloadRoute } from "@/lib/route-loaders";
import { useCopyText } from "@/hooks/use-copy-text";
import { fetchServerUserPreferences, saveServerUserPreferences } from "@/services/server-api";
import { useThemeStore } from "@/stores/use-theme-store";
import { useUserStore } from "@/stores/use-user-store";
import { useColorAlchemyStore } from "@/features/color-alchemy/use-color-alchemy-store";
import { CanvasNodeType, type CanvasNodeData, type ViewportTransform } from "@/types/canvas";
import type { CanvasNodeToolbarItem } from "@/types/canvas-plugin";
import { ImageToolSettingsModal, type ImageToolbarSettingsTool } from "./canvas-image-toolbar-settings-modal";
import { buildImageToolbarTools, defaultImageQuickToolIds, IMAGE_QUICK_TOOLS_VERSION, loadImageQuickToolsConfig, readImageQuickToolsConfig, writeImageQuickToolsConfig, type ImageQuickToolId } from "./canvas-image-toolbar-tools";

type CanvasNodeHoverToolbarProps = {
    node: CanvasNodeData | null;
    viewport: ViewportTransform;
    onKeep: (nodeId: string) => void;
    onLeave: () => void;
    onInfo: (node: CanvasNodeData) => void;
    onEditText: (node: CanvasNodeData) => void;
    onDecreaseFont: (node: CanvasNodeData) => void;
    onIncreaseFont: (node: CanvasNodeData) => void;
    onToggleDialog: (node: CanvasNodeData) => void;
    onGenerateImage: (node: CanvasNodeData) => void;
    onUpload: (node: CanvasNodeData) => void;
    onDownload: (node: CanvasNodeData) => void;
    onSaveAsset: (node: CanvasNodeData) => void;
    onMaskEdit: (node: CanvasNodeData) => void;
    onCrop: (node: CanvasNodeData) => void;
    onSplit: (node: CanvasNodeData) => void;
    onUpscale: (node: CanvasNodeData) => void;
    onAngle: (node: CanvasNodeData) => void;
    onLighting: (node: CanvasNodeData) => void;
    onViewImage: (node: CanvasNodeData) => void;
    onReversePrompt: (node: CanvasNodeData) => void;
    onRetry: (node: CanvasNodeData) => void;
    onToggleFreeResize: (node: CanvasNodeData) => void;
    onDelete: (node: CanvasNodeData) => void;
    pendingImageUploads?: boolean;
    extraTools?: CanvasNodeToolbarItem[];
};

type ToolbarTool = {
    id: string;
    title: string;
    label: string;
    icon: ReactNode;
    onClick: () => void;
    active?: boolean;
    danger?: boolean;
    disabled?: boolean;
};

export function CanvasNodeHoverToolbar({
    node,
    viewport,
    onKeep,
    onLeave,
    onInfo,
    onEditText,
    onDecreaseFont,
    onIncreaseFont,
    onToggleDialog,
    onGenerateImage,
    onUpload,
    onDownload,
    onSaveAsset,
    onMaskEdit,
    onCrop,
    onSplit,
    onUpscale,
    onAngle,
    onLighting,
    onViewImage,
    onReversePrompt,
    onRetry,
    onToggleFreeResize,
    onDelete,
    pendingImageUploads = false,
    extraTools = [],
}: CanvasNodeHoverToolbarProps) {
    const [quickImageToolIds, setQuickImageToolIds] = useState<ImageQuickToolId[]>(defaultImageQuickToolIds);
    const [showImageToolLabels, setShowImageToolLabels] = useState(false);
    const [draftImageToolIds, setDraftImageToolIds] = useState<ImageQuickToolId[]>(defaultImageQuickToolIds);
    const [draftShowImageToolLabels, setDraftShowImageToolLabels] = useState(false);
    const [imageToolSettingsOpen, setImageToolSettingsOpen] = useState(false);
    const toolbarPreferenceRevision = useRef(0);
    const location = useLocation();
    const navigate = useNavigate();
    const { message } = App.useApp();
    const copyText = useCopyText();
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const userId = useUserStore((state) => state.user?.id || "");

    useEffect(() => {
        const revision = toolbarPreferenceRevision.current;
        const localPreference = loadImageQuickToolsConfig(browserStorage(), userId);
        setQuickImageToolIds(localPreference.config.ids);
        setShowImageToolLabels(localPreference.config.showLabels);
        if (!userId) return;

        let active = true;
        void fetchServerUserPreferences(userId)
            .then(async (preferences) => {
                if (!active || toolbarPreferenceRevision.current !== revision || useUserStore.getState().user?.id !== userId) return;
                if (preferences.canvasImageToolbarConfigured && preferences.canvasImageToolbar) {
                    const config = readImageQuickToolsConfig(preferences.canvasImageToolbar);
                    setQuickImageToolIds(config.ids);
                    setShowImageToolLabels(config.showLabels);
                    writeImageQuickToolsConfig(browserStorage(), userId, config);
                    return;
                }
                if (!localPreference.configured) return;
                const saved = await saveServerUserPreferences({ canvasImageToolbar: localPreference.config }, userId);
                if (!active || toolbarPreferenceRevision.current !== revision || useUserStore.getState().user?.id !== userId || !saved.canvasImageToolbar) return;
                const config = readImageQuickToolsConfig(saved.canvasImageToolbar);
                setQuickImageToolIds(config.ids);
                setShowImageToolLabels(config.showLabels);
                writeImageQuickToolsConfig(browserStorage(), userId, config);
            })
            .catch(() => undefined);

        return () => {
            active = false;
        };
    }, [userId]);

    useEffect(() => {
        setImageToolSettingsOpen(false);
    }, [node?.id]);

    if (!node) return null;

    const activeNode = node;
    const left = viewport.x + (node.position.x + node.width / 2) * viewport.k;
    const nodeTop = viewport.y + node.position.y * viewport.k;
    const showAbove = nodeTop > CANVAS_NODE_TOOLBAR_ABOVE_THRESHOLD;
    const top = showAbove ? nodeTop - 14 : viewport.y + (node.position.y + node.height) * viewport.k + 14;
    const isImage = node.type === CanvasNodeType.Image;
    const isVideo = node.type === CanvasNodeType.Video;
    const isAudio = node.type === CanvasNodeType.Audio;
    const hasImage = isImage && Boolean(node.metadata?.content);
    const hasVideo = isVideo && Boolean(node.metadata?.content);
    const hasAudio = isAudio && Boolean(node.metadata?.content);
    const isText = node.type === CanvasNodeType.Text;
    const isConfig = node.type === CanvasNodeType.Config;
    const canOpenDialog = isText || hasImage || isVideo;
    const canRetry = node.metadata?.status === "error" && !isImageSubmissionUnconfirmed(node.metadata.errorDetails);
    const quickImageToolIdSet = new Set(quickImageToolIds);
    const copyImagePrompt = (target: CanvasNodeData) => {
        const prompt = target.metadata?.prompt?.trim();
        if (!prompt) {
            message.warning("暂无可复制的提示词");
            return;
        }
        copyText(prompt, "提示词已复制");
    };
    const imageTools = buildImageToolbarTools(node, { onUpload, onToggleFreeResize, onMaskEdit, onCrop, onSplit, onUpscale, onAngle, onLighting, onViewImage, onCopyPrompt: copyImagePrompt, onReversePrompt });
    // Leaving the canvas cancels unfinished file imports and revokes their preview URLs.
    const waitingForImages = pendingImageUploads || Boolean(node.metadata?.uploading);
    const colorAlchemyTool: ToolbarTool = {
        id: "colorAlchemy",
        title: waitingForImages ? "画布图片保存中，完成后可发送至灵彩" : "发送至灵彩",
        label: waitingForImages ? "保存中" : "灵彩",
        disabled: waitingForImages,
        icon: waitingForImages ? <RefreshCw className="size-4 motion-safe:animate-spin" /> : <Palette className="size-4" />,
        onClick: () => {
            if (waitingForImages) return;
            const projectId = location.pathname.match(/^\/canvas\/([^/]+)/)?.[1];
            const draftId = useColorAlchemyStore.getState().openSource({
                key: node.metadata?.storageKey || `canvas:${projectId || "current"}:${node.id}`,
                title: node.title || "画布图片",
                url: node.metadata?.content || "",
                storageKey: node.metadata?.storageKey,
                width: node.metadata?.naturalWidth,
                height: node.metadata?.naturalHeight,
                mimeType: node.metadata?.mimeType,
                origin: { route: location.pathname, projectId, nodeId: node.id },
            });
            if (!draftId) {
                message.warning("灵彩草稿已满。请在灵彩的「素材」中清理草稿后重新发送，画布原图已保留。");
                return;
            }
            void preloadRoute("/color-alchemy");
            navigate("/color-alchemy");
        },
    };

    function openImageToolSettings() {
        onKeep(activeNode.id);
        setDraftImageToolIds(quickImageToolIds);
        setDraftShowImageToolLabels(showImageToolLabels);
        setImageToolSettingsOpen(true);
    }

    const baseToolbarTools: ToolbarTool[] = [
        { id: "info", title: "查看节点信息", label: "信息", icon: <Info className="size-4" />, onClick: () => onInfo(node) },
        { id: "delete", title: "移除节点", label: "删除", icon: <Trash2 className="size-4" />, onClick: () => onDelete(node), danger: true },
    ];
    const nodeToolbarTools: ToolbarTool[] = [
        ...(canRetry ? [{ id: "retry", title: "重新生成", label: "重试", icon: <RefreshCw className="size-4" />, onClick: () => onRetry(node) }] : []),
        ...(hasImage || hasVideo || isText ? [{ id: "saveAsset", title: "加入藏卷阁", label: "收藏", icon: <FolderPlus className="size-4" />, onClick: () => onSaveAsset(node) }] : []),
        ...(hasImage || hasVideo || hasAudio ? [{ id: "download", title: hasAudio ? "下载音频" : hasVideo ? "下载视频" : "下载图片", label: "下载", icon: <Download className="size-4" />, onClick: () => onDownload(node) }] : []),
        ...(canOpenDialog ? [{ id: "edit", title: "编辑", label: "编辑", icon: <MessageSquare className="size-4" />, onClick: () => onToggleDialog(node) }] : []),
        ...(isText ? [{ id: "editText", title: "编辑文本", label: "编辑文字", icon: <Pencil className="size-4" />, onClick: () => onEditText(node) }] : []),
        ...(isText ? [{ id: "generateImage", title: "用文本生图", label: "生图", icon: <ImageIcon className="size-4" />, onClick: () => onGenerateImage(node) }] : []),
        ...(isConfig ? [{ id: "config", title: "生成配置", label: "生成配置", icon: <Settings2 className="size-4" />, onClick: () => onToggleDialog(node) }] : []),
        ...(isText ? [{ id: "decreaseFont", title: "减小字号", label: "缩小", icon: <Minus className="size-4" />, onClick: () => onDecreaseFont(node) }] : []),
        ...(isText ? [{ id: "increaseFont", title: "增大字号", label: "放大", icon: <Plus className="size-4" />, onClick: () => onIncreaseFont(node) }] : []),
        ...(isImage && !hasImage ? [{ id: "uploadImage", title: "上传图片", label: "上传图片", icon: <Upload className="size-4" />, onClick: () => onUpload(node) }] : []),
        ...(isVideo ? [{ id: "uploadVideo", title: hasVideo ? "替换视频" : "上传视频", label: hasVideo ? "替换视频" : "上传视频", icon: <Video className="size-4" />, onClick: () => onUpload(node) }] : []),
        ...(isAudio ? [{ id: "uploadAudio", title: hasAudio ? "替换音频" : "上传音频", label: hasAudio ? "替换音频" : "上传音频", icon: <Music2 className="size-4" />, onClick: () => onUpload(node) }] : []),
        ...(hasImage ? imageTools.map((tool) => ({ id: tool.id, title: tool.title, label: tool.label, icon: tool.icon, active: tool.active, onClick: tool.onClick })) : []),
    ];
    const toolbarTools = hasImage ? [colorAlchemyTool, ...[...baseToolbarTools, ...nodeToolbarTools].filter((tool) => quickImageToolIdSet.has(tool.id as ImageQuickToolId))] : [...baseToolbarTools, ...nodeToolbarTools, ...extraTools];
    const selectableImageToolbarTools = [...baseToolbarTools, ...nodeToolbarTools].filter((tool) => tool.id !== "retry") as ImageToolbarSettingsTool[];

    const closeImageToolSettings = () => {
        setImageToolSettingsOpen(false);
        onLeave();
    };

    const setDraftImageToolVisible = (id: ImageQuickToolId, visible: boolean) => {
        setDraftImageToolIds((current) => {
            const selected = new Set(current);
            if (visible) selected.add(id);
            else selected.delete(id);
            return selectableImageToolbarTools.filter((tool) => selected.has(tool.id)).map((tool) => tool.id);
        });
    };

    const saveImageToolSettings = () => {
        const config = readImageQuickToolsConfig({ ids: draftImageToolIds, showLabels: draftShowImageToolLabels, version: IMAGE_QUICK_TOOLS_VERSION });
        const revision = toolbarPreferenceRevision.current + 1;
        toolbarPreferenceRevision.current = revision;
        setQuickImageToolIds(config.ids);
        setShowImageToolLabels(config.showLabels);
        writeImageQuickToolsConfig(browserStorage(), userId, config);
        if (userId) {
            void saveServerUserPreferences({ canvasImageToolbar: config }, userId)
                .then((saved) => {
                    if (toolbarPreferenceRevision.current !== revision || useUserStore.getState().user?.id !== userId || !saved.canvasImageToolbar) return;
                    const persisted = readImageQuickToolsConfig(saved.canvasImageToolbar);
                    setQuickImageToolIds(persisted.ids);
                    setShowImageToolLabels(persisted.showLabels);
                    writeImageQuickToolsConfig(browserStorage(), userId, persisted);
                })
                .catch(() => {
                    if (toolbarPreferenceRevision.current === revision && useUserStore.getState().user?.id === userId) message.warning("工具栏偏好已保存在本机，但账号同步失败");
                });
        }
        closeImageToolSettings();
    };

    return (
        <>
            <div
                data-node-toolbar={node.id}
                className={`absolute z-[70] flex h-11 max-w-[calc(100vw-24px)] -translate-x-1/2 items-center overflow-x-auto rounded-lg border text-sm ${showAbove ? "-translate-y-full" : ""}`}
                style={{
                    left,
                    top,
                    background: theme.toolbar.panel,
                    borderColor: theme.toolbar.border,
                    color: theme.node.text,
                    boxShadow: "0 8px 24px rgba(15,23,42,.12)",
                }}
                onMouseEnter={() => onKeep(node.id)}
                onMouseLeave={() => {
                    if (!imageToolSettingsOpen) onLeave();
                }}
                onMouseDown={(event) => event.stopPropagation()}
                onPointerDown={(event) => event.stopPropagation()}
            >
                {toolbarTools.map((tool) => (
                    <ToolbarAction key={tool.id} {...tool} showLabel={showImageToolLabels} />
                ))}
                {hasImage ? <ToolbarAction id="more" title="配置快捷工具" label="更多" icon={<Ellipsis className="size-4" />} active={imageToolSettingsOpen} onClick={openImageToolSettings} showLabel={showImageToolLabels} /> : null}
            </div>
            {hasImage ? (
                <ImageToolSettingsModal
                    open={imageToolSettingsOpen}
                    tools={selectableImageToolbarTools}
                    selectedIds={draftImageToolIds}
                    showLabels={draftShowImageToolLabels}
                    onToggle={setDraftImageToolVisible}
                    onShowLabelsChange={setDraftShowImageToolLabels}
                    onCancel={closeImageToolSettings}
                    onSave={saveImageToolSettings}
                />
            ) : null}
        </>
    );
}

export function CanvasNodeInfoModal({ node, open, onClose }: { node: CanvasNodeData | null; open: boolean; onClose: () => void }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const [view, setView] = useState<"info" | "json">("info");
    const imageBytes = node?.type === CanvasNodeType.Image && node.metadata?.content ? getDataUrlByteSize(node.metadata.content) : 0;
    const batchCount = node?.type === CanvasNodeType.Image ? node.metadata?.batchChildIds?.length || 0 : 0;
    const json = useMemo(() => {
        if (!node) return "";
        return JSON.stringify(
            node,
            (key, value) => {
                if (key === "content" && typeof value === "string" && value.startsWith("data:image/")) {
                    return "[base64 image]";
                }
                return value;
            },
            2,
        );
    }, [node]);

    useEffect(() => {
        if (open) setView("info");
    }, [node?.id, open]);

    const title = (
        <div className="flex items-center justify-between gap-4 pr-12">
            <span>节点信息</span>
            <Segmented
                size="small"
                value={view}
                onChange={(value) => setView(value as "info" | "json")}
                options={[
                    { label: "信息", value: "info" },
                    { label: "JSON", value: "json" },
                ]}
            />
        </div>
    );

    return (
        <Modal className="canvas-node-info-modal" title={title} open={open && Boolean(node)} centered footer={null} onCancel={onClose}>
            {node ? (
                <div className="h-[56vh] min-h-[360px] select-text text-sm" data-canvas-shortcuts-ignore>
                    {view === "info" ? (
                        <div className="thin-scrollbar h-full space-y-3 overflow-auto pr-1">
                            <InfoRow label="ID" value={node.id} />
                            <InfoRow label="名称" value={node.title || "未命名节点"} />
                            <InfoRow
                                label="类型"
                                value={
                                    node.type === CanvasNodeType.Text
                                        ? "文本"
                                        : node.type === CanvasNodeType.Image
                                          ? "图片"
                                          : node.type === CanvasNodeType.Video
                                            ? "视频"
                                            : node.type === CanvasNodeType.Audio
                                              ? "音频"
                                              : node.type === CanvasNodeType.Group
                                                ? "组"
                                                : "生成配置"
                                }
                            />
                            <InfoRow label="尺寸" value={`${Math.round(node.width)} x ${Math.round(node.height)}`} />
                            <InfoRow label="位置" value={`${Math.round(node.position.x)}, ${Math.round(node.position.y)}`} />
                            <InfoRow label="状态" value={node.metadata?.status || "idle"} />
                            {batchCount > 1 ? <InfoRow label="图片组" value={`${batchCount} 张`} /> : null}
                            {node.metadata?.prompt ? <InfoRow label="提示词" value={node.metadata.prompt} /> : null}
                            {imageBytes ? <InfoRow label="图片大小" value={formatBytes(imageBytes)} /> : null}
                            {node.metadata?.errorDetails ? (
                                <div className="rounded-lg border p-3 text-red-400" style={{ borderColor: theme.node.stroke }}>
                                    {node.metadata.errorDetails}
                                </div>
                            ) : null}
                        </div>
                    ) : (
                        <pre className="thin-scrollbar h-full overflow-auto rounded-lg border p-3 text-xs leading-5" style={{ background: theme.node.fill, borderColor: theme.node.stroke, color: theme.node.text }}>
                            {json}
                        </pre>
                    )}
                </div>
            ) : null}
        </Modal>
    );
}

function ToolbarAction({ title, label, icon, onClick, showLabel, active = false, danger = false, disabled }: ToolbarTool & { showLabel: boolean }) {
    const hasText = (showLabel || disabled) && Boolean(label);
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    return (
        <Tooltip title={title} placement="top" mouseEnterDelay={0.2}>
            <button type="button" disabled={disabled} className="group relative flex h-11 items-center whitespace-nowrap px-1 disabled:cursor-wait disabled:opacity-60" style={{ color: danger ? "#ef4444" : theme.node.text }} onClick={onClick} aria-label={title}>
                <span className={`flex h-8 items-center ${hasText ? "gap-2 px-2.5" : "justify-center px-2"} rounded-md transition group-hover:bg-black/5 dark:group-hover:bg-white/10`} style={active ? { background: theme.toolbar.activeBg } : undefined}>
                    {icon}
                    {hasText ? <span>{label}</span> : null}
                </span>
            </button>
        </Tooltip>
    );
}

function InfoRow({ label, value }: { label: string; value: ReactNode }) {
    return (
        <div className="grid grid-cols-[72px_minmax(0,1fr)] gap-3">
            <span className="opacity-50">{label}</span>
            <span className="min-w-0 whitespace-pre-wrap break-words">{value}</span>
        </div>
    );
}

function browserStorage() {
    try {
        return typeof window === "undefined" ? null : window.localStorage;
    } catch {
        return null;
    }
}
