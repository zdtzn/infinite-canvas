import { waitForTaskPoll } from "@/services/task-poll";
import { normalizeMediaFile } from "@/lib/canvas/media-file";
import { readRecoveries, saveCanvasRecovery, type RecoveryReason } from "@/lib/canvas/canvas-recovery";
import { Suspense, useSyncExternalStore, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent as ReactChangeEvent, DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Group, ImagePlus, Sparkles, Type, Video } from "lucide-react";
import { shallow } from "zustand/shallow";

import { completedServerImages, requestEdit, requestGeneration, requestImageQuestion, retryServerImageJob } from "@/services/api/image";
import { requestAudioGeneration, storeGeneratedAudio } from "@/services/api/audio";
import { requestVideoGeneration, pollVideoGenerationTask, storeGeneratedVideo } from "@/services/api/video";
import { defaultConfig, modelPreflight, modelOptionName, resolveModelRequestConfig, useConfigStore, useEffectiveConfig, type AiConfig } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import { CanvasSelectionToolbar } from "@/components/canvas/canvas-selection-toolbar";
import { createThumbnailFromImageElement, deleteStoredImages, fitImageWithinEdge, uploadImage, type UploadedImage } from "@/services/image-storage";
import { deleteStoredMedia, uploadMediaFile } from "@/services/file-storage";
import { applyCameraPrompt, normalizeCameraSettings } from "@/lib/canvas/canvas-camera";
import { nanoid } from "nanoid";
import { getDataUrlByteSize, readImageMeta } from "@/lib/image-utils";
import { friendlyErrorMessage, isImageSubmissionUnconfirmed, userFacingErrorMessage } from "@/lib/friendly-error";
import { canvasThemes, type CanvasBackgroundMode } from "@/lib/canvas-theme";
import { prepareAlignment, type AlignmentGuide } from "@/lib/canvas/alignment-guides";
import { collectMovableCanvasNodeIds } from "@/lib/canvas/canvas-interaction";
import { canvasGroupShortcut } from "@/lib/canvas/canvas-shortcuts";
import { mediaResultPosition } from "@/lib/canvas/media-result-position";
import { useAssetStore } from "@/stores/use-asset-store";
import { assetSaveMessage } from "@/stores/asset-sync-queue";
import { useThemeStore } from "@/stores/use-theme-store";
import { fitNodeSize, nodeSizeFromRatio } from "@/lib/canvas/canvas-node-size";
import { CANVAS_THUMBNAIL_MAX_EDGE, needsCanvasImageThumbnail } from "@/lib/canvas/canvas-image-loading";
import { App, Button, Modal } from "antd";
import { NODE_DEFAULT_SIZE, getNodeSpec } from "@/constant/canvas";
import { ActiveConnectionPath, ConnectionPath } from "@/components/canvas/canvas-connections";
import { CanvasCinematicBackdrop } from "@/components/canvas/canvas-cinematic-backdrop";
import { CanvasConfigComposer } from "@/components/canvas/canvas-config-composer";
import { CanvasConfigNodePanel } from "@/components/canvas/canvas-config-node-panel";
import { CanvasNodeContextMenu } from "@/components/canvas/canvas-context-menu";
import type { CanvasImageAngleParams } from "@/components/canvas/canvas-node-angle-dialog";
import type { CanvasImageLightingParams } from "@/components/canvas/canvas-node-lighting-dialog";
import type { CanvasImageCropRect } from "@/components/canvas/canvas-node-crop-dialog";
import type { CanvasImageMaskEditPayload } from "@/components/canvas/canvas-node-mask-edit-dialog";
import type { CanvasImageSplitParams } from "@/components/canvas/canvas-node-split-dialog";
import type { CanvasImageUpscaleParams } from "@/components/canvas/canvas-node-upscale-dialog";
import { buildNodeGenerationContext, buildNodeResponseMessages, hydrateNodeGenerationContext } from "@/components/canvas/canvas-node-generation";
import { CanvasNodeHoverToolbar, CanvasNodeInfoModal } from "@/components/canvas/canvas-node-hover-toolbar";
import { InfiniteCanvas } from "@/components/canvas/infinite-canvas";
import { CanvasNode } from "@/components/canvas/canvas-node";
import { CanvasNodePromptPanel, type CanvasNodeGenerationMode } from "@/components/canvas/canvas-node-prompt-panel";
import { CanvasToolbar } from "@/components/canvas/canvas-toolbar";
import type { InsertAssetPayload } from "@/components/canvas/asset-picker-modal";
import { CanvasSidePanel } from "@/components/canvas/canvas-side-panel";
import { CanvasZoomControls } from "@/components/canvas/canvas-zoom-controls";
import { useAgentStore } from "@/stores/use-agent-store";
import { useCanvasSidePanelStore } from "@/stores/use-canvas-side-panel-store";
import { transferPlacement } from "@/lib/canvas/transfer-placement";
import { firstConfigView } from "@/lib/canvas/first-config-view";
import { hasAgentUrlBootstrap, requestsAgentSetup } from "@/lib/agent/agent-url-bootstrap";
import { resolveImageModelSettings } from "@/stores/image-model-settings";
import { resolveImageSlotConcurrency } from "@/stores/model-capabilities";
import { canvasLocalSaveStatus, subscribeCanvasPersistence, canvasProjectAvailability, canvasProjectPayload, finishCanvasTabEdits, flushCanvasPersistence, loadCanvasTabDraft, normalizeCanvasProject, useCanvasStore, type CanvasProjectSnapshot } from "@/stores/canvas/use-canvas-store";
import { useAgentBridge } from "@/pages/canvas/hooks/use-agent-bridge";
import { usePluginHost } from "@/pages/canvas/hooks/use-plugin-host";
import { getNodeReferenceTargetId, isCanvasReferenceNode, type CanvasResourceReference } from "@/lib/canvas/canvas-resource-references";
import { createCanvasResourceCache } from "@/lib/canvas/canvas-resource-cache";
import { canvasDocumentDuringUploads, createCanvasDocumentNodes, sameCanvasItems } from "@/lib/canvas/canvas-document-nodes";
import { applyCanvasImageSaveResult, reconcileCanvasBatch, canvasImageMetadata as imageMetadata, canvasImageResourceMetadata, createCanvasImageSaver, imageSaveState } from "@/lib/canvas/canvas-generated-image";
import { applyNodeConfigPatch, audioMetadata, buildAudioGenerationMetadata, buildImageGenerationMetadata, createCanvasNode, createPendingImageUploadNode, videoMetadata } from "@/lib/canvas/canvas-node-factory";
import {
    applyGroupSelection,
    applyUngroupSelection,
    canGroupSelectedNodes,
    canUngroupSelectedNodes,
    collectGroupMemberNodes,
    getGroupWrapRect,
    nodeBounds,
    findContainingGroupId,
    findGroupDropTarget,
    focusViewportForNode,
    getConnectionTargetAnchor,
    isHiddenBatchChild,
    isHiddenBatchConnectionEndpoint,
    isConnectionInViewport,
    translateDraggedNodes,
    normalizeConnection,
    snapNodesIntoGroup,
} from "@/lib/canvas/canvas-node-geometry";
import { rememberCanvas } from "@/lib/canvas/recent-project";
import { canvasCopySelection, copiedCanvasMetadata, copyInboundConnections } from "@/lib/canvas/canvas-clipboard";
import {
    audioExtension,
    assertCanvasVideoTaskOwner,
    canvasVideoTaskBinding,
    buildAngleLabel,
    buildAnglePrompt,
    buildLightingLabel,
    buildLightingPrompt,
    buildGenerationConfig,
    findRetrySourceNode,
    generationReferenceUrls,
    getGenerationCount,
    getInputSummary,
    hydrateAssistantImages,
    hydrateCanvasImages,
    imageExtension,
    isAudioFile,
    isGenerationCanceled,
    resetInterruptedGeneration,
    resolveMetadataReferences,
    sourceNodeReferenceImages,
} from "@/lib/canvas/canvas-generation-helpers";
import { getNodeDefinition, isBuiltinNodeType as isBuiltinType, useNodeRegistryVersion } from "@/lib/canvas/node-registry";
import { registerBuiltinNodes } from "@/components/canvas/nodes/builtin-nodes";
import { CanvasRefreshShell } from "@/components/canvas/canvas-refresh-shell";
import { CanvasTopBar } from "@/components/canvas/canvas-top-bar";
import { ImperialEdgeFlow, type EdgeFlow } from "@/components/canvas/imperial-edge-flow";
import { useGenerationSettlement } from "@/features/cultivation/use-generation-settlement";
import { useImperialMode } from "@/features/cultivation/imperial-mode";
import { GenerationFailureToast, generationFailureFeedback } from "@/features/cultivation/generation-messages";
import { cultivationProfileQueryKey, useCultivationProfile } from "@/features/cultivation/queries";
import { runWithConcurrency, settleWithConcurrency } from "@/lib/async-pool";
import { lazyRoute } from "@/lib/lazy-route";
import { ConnectionCreateMenu, NodeCreateMenu, type PendingConnectionCreate } from "@/components/canvas/canvas-create-menus";
import {
    CanvasNodeType,
    MIN_CANVAS_SCALE,
    type CanvasAssistantImage,
    type CanvasAssistantSession,
    type CanvasConnection,
    type CanvasNodeData,
    type CanvasNodeMetadata,
    type CanvasNodeTypeId,
    type ConnectionHandle,
    type ContextMenuState,
    type Position,
    type SelectionBox,
    type ViewportTransform,
} from "@/types/canvas";

import type { ReferenceImage } from "@/types/image";
import type { ReferenceAudio, ReferenceVideo } from "@/types/media";
import { branchServerProject, cancelServerJob, fetchCanvasJobReceipt, fetchServerJobs, waitForServerJob, type ServerJobProgress } from "@/services/server-api";
import { PUBLIC_MODE } from "@/constant/runtime-config";
import { useCanvasProjectLock } from "@/pages/canvas/hooks/use-canvas-project-lock";
import { canvasBranchTitle } from "../../../../shared/canvas-project-title";
import { canvasOrigin, type WorkRecipe } from "@/lib/work-recipe";
import { issueTransfer } from "@/services/work-transfer";
import { readCreativeImageTransfer } from "@/lib/creative-image-transfer";

const CanvasVersionCompareDialog = lazyRoute(() => import("@/components/canvas/canvas-version-compare-dialog").then(({ CanvasVersionCompareDialog: Component }) => ({ default: Component })));
const Minimap = lazyRoute(() => import("@/components/canvas/canvas-mini-map").then(({ Minimap: Component }) => ({ default: Component })));
const CanvasPluginManagerModal = lazyRoute(() => import("@/components/canvas/canvas-plugin-manager-modal").then(({ CanvasPluginManagerModal: Component }) => ({ default: Component })));
const CanvasNodeCropDialog = lazyRoute(() => import("@/components/canvas/canvas-node-crop-dialog").then(({ CanvasNodeCropDialog: Component }) => ({ default: Component })));
const CanvasNodeMaskEditDialog = lazyRoute(() => import("@/components/canvas/canvas-node-mask-edit-dialog").then(({ CanvasNodeMaskEditDialog: Component }) => ({ default: Component })));
const CanvasNodeSplitDialog = lazyRoute(() => import("@/components/canvas/canvas-node-split-dialog").then(({ CanvasNodeSplitDialog: Component }) => ({ default: Component })));
const CanvasNodeUpscaleDialog = lazyRoute(() => import("@/components/canvas/canvas-node-upscale-dialog").then(({ CanvasNodeUpscaleDialog: Component }) => ({ default: Component })));
const CanvasNodeAngleDialog = lazyRoute(() => import("@/components/canvas/canvas-node-angle-dialog").then(({ CanvasNodeAngleDialog: Component }) => ({ default: Component })));
const CanvasNodeLightingDialog = lazyRoute(() => import("@/components/canvas/canvas-node-lighting-dialog").then(({ CanvasNodeLightingDialog: Component }) => ({ default: Component })));
const CanvasCameraDialog = lazyRoute(() => import("@/components/canvas/canvas-camera-dialog").then(({ CanvasCameraDialog: Component }) => ({ default: Component })));
const CanvasMediaToolsDialog = lazyRoute(() => import("@/components/canvas/canvas-media-tools-dialog").then(({ CanvasMediaToolsDialog: Component }) => ({ default: Component })));
const AssetPickerModal = lazyRoute(() => import("@/components/canvas/asset-picker-modal").then(({ AssetPickerModal: Component }) => ({ default: Component })));

// 内置节点注册到统一注册表(模块加载时执行一次)
registerBuiltinNodes();

const canvasThumbnailBackfills = new Set<string>();

type CanvasClipboard = {
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
};

type ConnectionDropTarget = {
    nodeId: string | null;
    isNearNode: boolean;
};

type CanvasHistoryEntry = Pick<CanvasClipboard, "nodes" | "connections"> & {
    chatSessions: CanvasAssistantSession[];
    activeChatId: string | null;
    backgroundMode: CanvasBackgroundMode;
    showImageInfo: boolean;
    viewport?: ViewportTransform;
};

type CanvasGenerationRequest = {
    targetNodeId: string;
    originNodeId: string;
    runningNodeId: string;
    controller: AbortController;
    jobId?: string;
    submitting?: boolean;
    removed?: boolean;
    canceling?: ReturnType<typeof cancelServerJob>;
};

type PendingImageUpload = {
    previewUrl: string;
    canceled: boolean;
    previousNode?: CanvasNodeData;
};

function waitForCanvasThumbnailIdle() {
    return new Promise<void>((resolve) => {
        const requestIdle = (window as Window & { requestIdleCallback?: Window["requestIdleCallback"] }).requestIdleCallback;
        if (requestIdle) {
            requestIdle.call(window, () => resolve(), { timeout: 1_500 });
            return;
        }
        globalThis.setTimeout(resolve, 200);
    });
}

function compactCanvasNodesForSnapshot(nodes: CanvasNodeData[]) {
    return nodes.map((node) => {
        if (!node.metadata?.storageKey) return node;
        if (node.type !== CanvasNodeType.Image && node.type !== CanvasNodeType.Video && node.type !== CanvasNodeType.Audio) return node;
        return {
            ...node,
            metadata: {
                ...node.metadata,
                content: "",
                ...(node.type === CanvasNodeType.Image && node.metadata.thumbnailKey ? { thumbnailUrl: "" } : {}),
            },
        };
    });
}

function compactCanvasAssistantSessionsForSnapshot(sessions: CanvasAssistantSession[]) {
    return sessions.map((session) => ({
        ...session,
        messages: session.messages.map((message) => ({
            ...message,
            references: message.references?.map((reference) => (reference.storageKey ? { ...reference, dataUrl: undefined } : reference)),
        })),
    }));
}

const VIDEO_NODE_MAX_WIDTH = 420;
const VIDEO_NODE_MAX_HEIGHT = 420;
// 稳定的空引用数组:避免每次渲染 `... || []` 产生新数组引用而击穿 CanvasNode 的 React.memo
const EMPTY_REFERENCES: CanvasResourceReference[] = [];
const CONNECTION_HANDLE_HIT_RADIUS = 40;
const CONNECTION_NODE_HIT_PADDING = 32;
const NODE_STATUS_IDLE = "idle" as const;
const NODE_STATUS_LOADING = "loading" as const;
const NODE_STATUS_SUCCESS = "success" as const;
const NODE_STATUS_ERROR = "error" as const;
const MAX_CANVAS_SNAPSHOT_BYTES = 12 * 1024 * 1024;

function measureFocusFrame(container: HTMLDivElement | null, nodeId: string) {
    if (!container) return {};
    const selector = CSS.escape(nodeId);
    const node = container.querySelector<HTMLElement>(`[data-node-id="${selector}"]`);
    const nodeRect = node?.getBoundingClientRect();
    const panelRect = node?.querySelector<HTMLElement>("[data-node-panel]")?.getBoundingClientRect();
    const toolbarRect = document.querySelector<HTMLElement>(`[data-node-toolbar="${selector}"]`)?.getBoundingClientRect();
    const dockRect = document.querySelector<HTMLElement>("[data-canvas-bottom-toolbar]")?.getBoundingClientRect();
    const above = toolbarRect ? toolbarRect.height + 14 : 0;
    const below = nodeRect && panelRect ? Math.max(0, panelRect.bottom - nodeRect.bottom) : 0;
    return { above, below, bottomInset: dockRect ? Math.max(0, container.getBoundingClientRect().bottom - dockRect.top) : 0 };
}
const IMAGE_PROMPT_REVERSE_PRESET = `请根据参考图片反推一段适合用于 AI 生图的提示词。

要求：
1. 只输出提示词正文，不要解释。
2. 覆盖主体、构图、风格、光线、色彩、材质、镜头和氛围。
3. 尽量写成可直接用于生图模型的完整提示词。`;

export default function CanvasPage() {
    const [mounted, setMounted] = useState(false);
    const projectId = useParams<{ id: string }>().id || "";
    const userId = useUserStore((state) => state.user?.id || "");
    const navigate = useNavigate();
    const availability = useCanvasStore((state) => canvasProjectAvailability(state, projectId, PUBLIC_MODE ? userId : undefined));
    const owner = useCanvasStore((state) => state.ownerUserId);
    const reload = useCanvasStore((state) => state.projectReloads.get(projectId) || 0);
    const beforeHandoff = useRef<(() => void) | null>(null);
    const loadDraft = useCallback(
        (savedThrough: string | undefined, isCurrent: () => boolean) => loadCanvasTabDraft(projectId, owner, savedThrough, isCurrent),
        [owner, projectId],
    );
    const finishEditing = useCallback(() => {
        beforeHandoff.current?.();
        return finishCanvasTabEdits(projectId, owner);
    }, [owner, projectId]);
    const lock = useCanvasProjectLock(projectId, mounted && availability === "available", loadDraft, finishEditing);

    useEffect(() => {
        setMounted(true);
    }, []);

    useEffect(() => {
        if (mounted && availability === "missing") navigate("/canvas", { replace: true });
    }, [availability, mounted, navigate]);

    if (!mounted || availability === "loading" || availability === "missing") return <CanvasRefreshShell />;
    if (availability === "error") {
        return (
            <main className="grid h-full place-items-center bg-background px-4 text-foreground">
                <section className="text-center">
                    <h1 role="alert" className="text-lg font-semibold">暂时无法读取云端画布</h1>
                    <div className="mt-4 flex justify-center gap-2">
                        <Button type="primary" onClick={() => window.location.reload()}>重试</Button>
                        <Button onClick={() => navigate("/canvas", { replace: true })}>返回画布列表</Button>
                    </div>
                </section>
            </main>
        );
    }

    if (lock.status === "loading") return <CanvasRefreshShell />;
    if (lock.status !== "editing") {
        const waiting = lock.status === "waiting";
        const error = lock.status === "error";
        return (
            <main className="grid h-full place-items-center bg-background px-4 text-foreground">
                <section className="max-w-md text-center">
                    <h1 className="text-lg font-semibold">{error ? "暂时无法读取画布草稿" : "这个画布已在另一个标签页编辑"}</h1>
                    <p className="mt-2 text-sm text-muted-foreground">{error ? "重新读取草稿后即可继续编辑。" : "接管时会先保存并载入上一标签页的最新稿。"}</p>
                    <div className="mt-5 flex justify-center gap-2">
                        <Button onClick={() => navigate("/canvas")}>返回画布列表</Button>
                        <Button type="primary" loading={waiting} onClick={lock.takeOver}>
                            {waiting ? "正在交接" : error ? "重新读取" : "接管编辑"}
                        </Button>
                    </div>
                </section>
            </main>
        );
    }

    return <InfiniteCanvasPage key={`${userId}:${projectId}:${reload}`} reload={reload} ownsEditor={lock.ownsEditor} beforeHandoff={beforeHandoff} />;
}

function InfiniteCanvasPage({ reload, ownsEditor, beforeHandoff }: { reload: number; ownsEditor: () => boolean; beforeHandoff: React.RefObject<(() => void) | null> }) {
    const { message, modal } = App.useApp();
    const { isDouEmperor, effects } = useImperialMode();
    const edgeFlow = useRef<EdgeFlow>(null);
    const notifySuccess = useGenerationSettlement();
    const queryClient = useQueryClient();
    const { data: cultivationProfile } = useCultivationProfile();
    // 订阅节点注册表版本,插件动态注册/卸载后驱动画布重渲染
    const nodeRegistryVersion = useNodeRegistryVersion((state) => state.version);
    const params = useParams<{ id: string }>();
    const location = useLocation();
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const projectId = params.id || "";
    const toolUserId = useUserStore((state) => state.user?.id || "");
    const canEdit = ownsEditor();
    const toolSessionRef = useRef({ projectId, userId: toolUserId, canEdit, active: true });
    toolSessionRef.current = { projectId, userId: toolUserId, canEdit, active: true };
    useEffect(() => {
        toolSessionRef.current.active = true;
        return () => {
            toolSessionRef.current.active = false;
        };
    }, []);
    const canPersistCanvas = useCallback(() => {
        const state = useCanvasStore.getState();
        const session = toolSessionRef.current;
        return ownsEditor() && (state.projectReloads.get(projectId) || 0) === reload &&
            (!PUBLIC_MODE || (state.ownerUserId === session.userId && useUserStore.getState().user?.id === session.userId));
    }, [ownsEditor, projectId, reload]);
    const [cameraNodeId, setCameraNodeId] = useState<string | null>(null);
    const [mediaNodeId, setMediaNodeId] = useState<string | null>(null);
    useEffect(() => {
        setCameraNodeId(null);
        setMediaNodeId(null);
    }, [projectId, toolUserId]);
    const localAgentConnected = useAgentStore((state) => state.connected);
    const localAgentActivity = useAgentStore((state) => state.activity);
    const localAgentEnabled = useAgentStore((state) => state.enabled);
    const fragmentBootstrap = useAgentStore((state) => state.fragmentBootstrap);
    const agentPanelOpen = useAgentStore((state) => state.panelOpen);
    const toggleAgentPanel = useAgentStore((state) => state.togglePanel);
    const openAgentPanel = useAgentStore((state) => state.openPanel);
    const containerRef = useRef<HTMLDivElement>(null);
    const imageInputRef = useRef<HTMLInputElement>(null);
    const uploadTargetRef = useRef<{ nodeId?: string; position?: Position } | null>(null);
    const clipboardRef = useRef<CanvasClipboard | null>(null);
    const historyRef = useRef<{ past: CanvasHistoryEntry[]; future: CanvasHistoryEntry[] }>({ past: [], future: [] });
    const lastHistoryRef = useRef<CanvasHistoryEntry | null>(null);
    const historyCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const viewportSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const applyingHistoryRef = useRef(false);
    const didInitialCenterRef = useRef(false);
    const rafRef = useRef<number | null>(null);
    const nodeDraggingRef = useRef(false);
    const [guides, setGuides] = useState<AlignmentGuide[]>([]);
    const dragRef = useRef<{
        align?: ReturnType<typeof prepareAlignment>;
        isDraggingNode: boolean;
        hasMoved: boolean;
        startX: number;
        startY: number;
        initialSelectedNodes: Map<string, { x: number; y: number }>;
    }>({
        isDraggingNode: false,
        hasMoved: false,
        startX: 0,
        startY: 0,
        initialSelectedNodes: new Map(),
    });

    const config = useConfigStore((state) => state.config);
    const effectiveConfig = useEffectiveConfig();
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const addAsset = useAssetStore((state) => state.addAsset);
    const cleanupAssetImages = useAssetStore((state) => state.cleanupImages);
    const createProject = useCanvasStore((state) => state.createProject);
    const importProject = useCanvasStore((state) => state.importProject);
    const insertProject = useCanvasStore((state) => state.insertProject);
    const openProject = useCanvasStore((state) => state.openProject);
    const updateProject = useCanvasStore((state) => state.updateProject);
    const createSnapshot = useCanvasStore((state) => state.createSnapshot);
    const restoreSnapshot = useCanvasStore((state) => state.restoreSnapshot);
    const renameProject = useCanvasStore((state) => state.renameProject);
    const deleteProjects = useCanvasStore((state) => state.deleteProjects);
    const currentProject = useCanvasStore((state) => state.projects.find((project) => project.id === projectId));
    const snapshots = currentProject?.snapshots || [];
    const localSave = useSyncExternalStore(subscribeCanvasPersistence, canvasLocalSaveStatus, canvasLocalSaveStatus);
    const [recoveries, setRecoveries] = useState<CanvasProjectSnapshot[] | null>(null);
    const [savingRecovery, setSavingRecovery] = useState(false);
    const showRecoveries = async () => {
        try {
            const items = await readRecoveries(toolUserId, projectId);
            if (canPersistCanvas()) setRecoveries(items);
        } catch { message.error("无法读取本机恢复点，请检查浏览器存储权限"); }
    };
    const restoreCopy = (snapshot: CanvasProjectSnapshot) => {
        if (!canPersistCanvas()) return;
        const title = (currentProject?.title || "画布").slice(0, 112).replace(/\p{Cs}$/u, "");
        const id = importProject({ ...snapshot, title: `${title} · 恢复副本`, createdAt: new Date().toISOString() });
        navigate(`/canvas/${id}`);
    };
    const colorTheme = useThemeStore((state) => state.theme);
    const canvasBackdropEnabled = useThemeStore((state) => state.canvasBackdropEnabled);
    const setCanvasBackdropEnabled = useThemeStore((state) => state.setCanvasBackdropEnabled);
    const theme = canvasThemes[colorTheme];
    const [nodes, setNodes] = useState<CanvasNodeData[]>([]);
    const [getDocumentNodes] = useState(createCanvasDocumentNodes);
    const documentNodes = getDocumentNodes(nodes);
    const [connections, setConnections] = useState<CanvasConnection[]>([]);
    const [chatSessions, setChatSessions] = useState<CanvasAssistantSession[]>([]);
    const [activeChatId, setActiveChatId] = useState<string | null>(null);
    const [viewport, setViewport] = useState<ViewportTransform>({ x: 0, y: 0, k: 1 });
    const [size, setSize] = useState({ width: 1200, height: 720 });
    const [selectedNodeIds, setSelectedNodeIds] = useState<Set<string>>(new Set());
    const [selectedConnectionId, setSelectedConnectionId] = useState<string | null>(null);
    const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
    const [connectingParams, setConnectingParams] = useState<ConnectionHandle | null>(null);
    const [connectionTargetNodeId, setConnectionTargetNodeId] = useState<string | null>(null);
    const [pendingConnectionCreate, setPendingConnectionCreate] = useState<PendingConnectionCreate | null>(null);
    const [mouseWorld, setMouseWorld] = useState<Position>({ x: 0, y: 0 });
    const [selectionBox, setSelectionBox] = useState<SelectionBox | null>(null);
    const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
    const [nodeCreatePosition, setNodeCreatePosition] = useState<Position | null>(null);
    const [runningNodeId, setRunningNodeId] = useState<string | null>(null);
    const [isMiniMapOpen, setIsMiniMapOpen] = useState(false);
    const [backgroundMode, setBackgroundMode] = useState<CanvasBackgroundMode>("lines");
    const [showImageInfo, setShowImageInfo] = useState(false);
    const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
    const [assetPickerOpen, setAssetPickerOpen] = useState(false);
    const [projectLoaded, setProjectLoaded] = useState(false);
    const [versionCompareOpen, setVersionCompareOpen] = useState(false);
    const [toolbarNodeId, setToolbarNodeId] = useState<string | null>(null);
    const [nodeImageSettingsOpen, setNodeImageSettingsOpen] = useState(false);
    const [dialogNodeId, setDialogNodeId] = useState<string | null>(null);
    const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
    const [editRequestNonce, setEditRequestNonce] = useState(0);
    const [infoNodeId, setInfoNodeId] = useState<string | null>(null);
    const [pluginManagerOpen, setPluginManagerOpen] = useState(false);
    const [cropNodeId, setCropNodeId] = useState<string | null>(null);
    const [maskEditNodeId, setMaskEditNodeId] = useState<string | null>(null);
    const [splitNodeId, setSplitNodeId] = useState<string | null>(null);
    const [upscaleNodeId, setUpscaleNodeId] = useState<string | null>(null);
    const [angleNodeId, setAngleNodeId] = useState<string | null>(null);
    const [lightingNodeId, setLightingNodeId] = useState<string | null>(null);
    const [previewNodeId, setPreviewNodeId] = useState<string | null>(null);
    const [titleEditing, setTitleEditing] = useState(false);
    const [titleDraft, setTitleDraft] = useState("");
    const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });
    const [collapsingBatchIds, setCollapsingBatchIds] = useState<Set<string>>(new Set());
    const [openingBatchIds, setOpeningBatchIds] = useState<Set<string>>(new Set());
    const [isNodeDragging, setIsNodeDragging] = useState(false);
    const [isNodeResizing, setIsNodeResizing] = useState(false);
    const [dropTargetGroupId, setDropTargetGroupId] = useState<string | null>(null);
    const [referenceSelectionNodeId, setReferenceSelectionNodeId] = useState<string | null>(null);
    const referenceSelectionRef = useRef(referenceSelectionNodeId);
    referenceSelectionRef.current = referenceSelectionNodeId;

    useEffect(() => {
        setReferenceSelectionNodeId(null);
    }, [projectId, toolUserId]);
    useEffect(() => {
        if (!referenceSelectionNodeId) return;
        if (!nodes.some((node) => node.id === referenceSelectionNodeId)) setReferenceSelectionNodeId(null);
        const cancel = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopImmediatePropagation();
                setReferenceSelectionNodeId(null);
            }
        };
        window.addEventListener("keydown", cancel, true);
        return () => window.removeEventListener("keydown", cancel, true);
    }, [referenceSelectionNodeId, nodes]);

    const nodesRef = useRef(nodes);
    const effectiveConfigRef = useRef(effectiveConfig);
    effectiveConfigRef.current = effectiveConfig;
    const connectionsRef = useRef(connections);
    const selectedNodeIdsRef = useRef(selectedNodeIds);
    const viewportRef = useRef(viewport);
    const focusAnimRef = useRef<number | null>(null);
    const generateNodeRef = useRef<((nodeId: string, mode: CanvasNodeGenerationMode, prompt: string) => Promise<void>) | null>(null);
    const connectingParamsRef = useRef(connectingParams);
    const connectionTargetNodeIdRef = useRef(connectionTargetNodeId);
    const selectionBoxRef = useRef(selectionBox);
    const pendingConnectionCreateRef = useRef(pendingConnectionCreate);
    const generationRequestsRef = useRef(new Map<string, CanvasGenerationRequest>());
    const generationEpochRef = useRef(0);
    const generationOwnersRef = useRef(new WeakMap<AbortController, { epoch: number; userId: string }>());
    const stoppedGenerationControllersRef = useRef(new WeakSet<AbortController>());
    const pendingImageUploadsRef = useRef(new Map<string, PendingImageUpload>());
    const lastSavedDocumentRef = useRef<Omit<CanvasHistoryEntry, "viewport"> | null>(null);
    const lastSavedViewportRef = useRef<ViewportTransform | null>(null);
    const restoreAbortRef = useRef<AbortController | null>(null);
    const snapshotRestoreAbortRef = useRef<AbortController | null>(null);
    const consumedImageTransferRef = useRef<string | null>(null);

    const cancelPendingImageUploads = useCallback(() => {
        pendingImageUploadsRef.current.forEach((pending) => {
            pending.canceled = true;
            URL.revokeObjectURL(pending.previewUrl);
        });
        pendingImageUploadsRef.current.clear();
    }, []);

    const createHistoryEntry = useCallback(
        (nodes = getDocumentNodes(nodesRef.current), connections = connectionsRef.current): CanvasHistoryEntry => ({
            nodes,
            connections,
            chatSessions,
            activeChatId,
            backgroundMode,
            showImageInfo,
        }),
        [activeChatId, backgroundMode, chatSessions, getDocumentNodes, showImageInfo],
    );

    const cleanupCanvasFiles = useCallback(
        (extra?: unknown) => {
            cleanupAssetImages({ extra, history: historyRef.current, lastHistory: lastHistoryRef.current });
        },
        [cleanupAssetImages],
    );

    const startGenerationRequest = useCallback((targetNodeId: string, originNodeId: string, runningId = originNodeId, controller = new AbortController()) => {
        const previous = generationRequestsRef.current.get(targetNodeId);
        if (previous?.controller !== controller) previous?.controller.abort();
        if (!generationOwnersRef.current.has(controller)) generationOwnersRef.current.set(controller, { epoch: generationEpochRef.current, userId: useUserStore.getState().user?.id || "" });
        generationRequestsRef.current.set(targetNodeId, { targetNodeId, originNodeId, runningNodeId: runningId, controller });
        return controller;
    }, []);

    const finishGenerationRequest = useCallback((targetNodeId: string, controller: AbortController) => {
        const request = generationRequestsRef.current.get(targetNodeId);
        if (request?.controller === controller) generationRequestsRef.current.delete(targetNodeId);
    }, []);

    const isCurrentGeneration = useCallback((controller: AbortController) => {
        const owner = generationOwnersRef.current.get(controller);
        return !controller.signal.aborted && toolSessionRef.current.active && owner?.epoch === generationEpochRef.current && owner.userId === (useUserStore.getState().user?.id || "");
    }, []);

    const setGenerationNodes = useCallback((controller: AbortController, update: (current: CanvasNodeData[]) => CanvasNodeData[]) => {
        setNodes((current) => isCurrentGeneration(controller) ? update(current) : current);
    }, [isCurrentGeneration]);

    const invalidateGeneration = useCallback(() => {
        generationEpochRef.current += 1;
        restoreAbortRef.current?.abort();
        restoreAbortRef.current = null;
        snapshotRestoreAbortRef.current?.abort();
        snapshotRestoreAbortRef.current = null;
        generationRequestsRef.current.forEach((request) => request.controller.abort());
        generationRequestsRef.current.clear();
    }, []);

    const pollCanvasVideo = useCallback(async (nodeId: string, metadata: CanvasNodeMetadata, config: AiConfig, signal: AbortSignal) => {
        const task = metadata.videoTask!;
        for (let attempt = 0; attempt < 120; attempt++) {
            if (signal.aborted) throw new DOMException("Aborted", "AbortError");
            assertCanvasVideoTaskOwner(metadata, effectiveConfigRef.current, useUserStore.getState().user?.id || "");
            const state = await pollVideoGenerationTask(config, task, { signal, expectedUserId: task.ownerUserId });
            if (signal.aborted) throw new DOMException("Aborted", "AbortError");
            if (state.status === "completed") return state.result;
            if (state.status === "failed") {
                setNodes((current) => current.map((n) => (n.id === nodeId && n.metadata?.videoTask?.id === task.id ? { ...n, metadata: { ...n.metadata, videoTask: undefined, videoTaskBinding: undefined } } : n)));
                throw new Error(state.error);
            }
            await waitForTaskPoll(task.provider === "seedance" ? 5000 : 2500, signal);
        }
        throw new Error("视频仍未完成，可稍后获取任务结果");
    }, []);

    const requestCanvasVideo = useCallback(async (nodeId: string, config: AiConfig, prompt: string, images: ReferenceImage[], videos: ReferenceVideo[], audios: ReferenceAudio[], signal: AbortSignal) => {
        const ownerUserId = useUserStore.getState().user?.id || "";
        try {
            return await requestVideoGeneration(config, prompt, images, videos, audios, {
                signal,
                expectedUserId: ownerUserId,
                onTaskCreated: (task) => {
                    if (signal.aborted || (useUserStore.getState().user?.id || "") !== ownerUserId) throw new DOMException("Aborted", "AbortError");
                    const metadata = { videoTask: { ...task, ownerUserId }, videoTaskBinding: canvasVideoTaskBinding(config, task.model) };
                    setNodes((current) => current.map((n) => (n.id === nodeId ? { ...n, metadata: { ...n.metadata, ...metadata } } : n)));
                },
            });
        } catch (error) {
            // A rejected remote job is terminal; transient network failures retain the task for recovery.
            if (!signal.aborted && error instanceof Error && error.name === "VideoTaskFailed" && (useUserStore.getState().user?.id || "") === ownerUserId) {
                setNodes((current) => current.map((n) => (n.id === nodeId ? { ...n, metadata: { ...n.metadata, videoTask: undefined, videoTaskBinding: undefined } } : n)));
            }
            throw error;
        }
    }, []);

    const resumeCanvasVideoTask = useCallback(
        async (node: CanvasNodeData) => {
            if (!node.metadata?.videoTask || generationRequestsRef.current.has(node.id)) return;
            const controller = startGenerationRequest(node.id, node.id);
            const metadata = node.metadata;
            const isCurrent = () => !controller.signal.aborted && generationRequestsRef.current.get(node.id)?.controller === controller;
            try {
                const config = effectiveConfigRef.current;
                assertCanvasVideoTaskOwner(metadata, config, useUserStore.getState().user?.id || "");
                setNodes((current) => current.map((n) => (n.id === node.id ? { ...n, metadata: { ...n.metadata, status: NODE_STATUS_LOADING, errorDetails: undefined } } : n)));
                const result = await pollCanvasVideo(node.id, metadata, config, controller.signal);
                if (!isCurrent()) return;
                const video = await storeGeneratedVideo(result);
                if (!isCurrent()) return;
                const fitted = fitNodeSize(video.width || node.width, video.height || node.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                setNodes((current) =>
                    current.map((n) =>
                        n.id === node.id && n.metadata?.videoTask?.id === metadata.videoTask?.id
                            ? { ...n, width: fitted.width, height: fitted.height, metadata: { ...n.metadata, ...videoMetadata(video), videoTask: undefined, videoTaskBinding: undefined, errorDetails: undefined } }
                            : n,
                    ),
                );
            } catch (error) {
                if (!isCurrent()) return;
                setNodes((current) => current.map((n) => (n.id === node.id ? { ...n, metadata: { ...n.metadata, status: NODE_STATUS_ERROR, errorDetails: friendlyErrorMessage(error) } } : n)));
            } finally {
                finishGenerationRequest(node.id, controller);
            }
        },
        [finishGenerationRequest, pollCanvasVideo, startGenerationRequest],
    );

    useEffect(
        () =>
            useUserStore.subscribe((state, previous) => {
                if (state.user?.id === previous.user?.id) return;
                invalidateGeneration();
            }),
        [invalidateGeneration],
    );

    useEffect(() => {
        if (!projectLoaded) return;
        // Use this render's nodes: the ref synchronization effect runs later on first hydration.
        // Wait for channel hydration rather than failing a recoverable task against the default channel.
        nodes
            .filter((node) => node.type === CanvasNodeType.Video && node.metadata?.status === NODE_STATUS_LOADING && node.metadata.videoTask && effectiveConfig.channels.some((channel) => channel.id === node.metadata?.videoTaskBinding?.channelId))
            .forEach((node) => void resumeCanvasVideoTask(node));
    }, [projectLoaded, nodes, effectiveConfig.channels, resumeCanvasVideoTask]);

    const [resourceCache] = useState(createCanvasResourceCache);
    const { resourceNodes, configInputsById, mentionReferencesByNodeId, referencesByNodeId } = resourceCache(nodes, connections, nodeRegistryVersion);
    const [imageSaver] = useState(createCanvasImageSaver);
    const imageProjectRef = useRef("");
    useEffect(() => () => imageSaver.dispose(), [imageSaver]);
    useEffect(() => {
        if (!projectLoaded || imageProjectRef.current !== projectId) {
            imageSaver.retain([]);
            return;
        }
        let active = true;
        const saves = new Map(
            resourceNodes.map((node) => {
                const save = imageSaveState(node.metadata);
                return [save ? `${save.userId}:${save.jobId}:${save.imageId}` : "", save] as const;
            }),
        );
        imageSaver.retain([...saves.values()].filter((save): save is NonNullable<typeof save> => Boolean(save && save.state === "pending" && save.userId === toolUserId)));
        saves.forEach((save) => {
            if (!save || save.state !== "pending" || save.userId !== (useUserStore.getState().user?.id || "")) return;
            const isCurrent = () => active && toolSessionRef.current.active && toolSessionRef.current.projectId === projectId && save.userId === (useUserStore.getState().user?.id || "");
            void imageSaver.save(save).then(
                (uploaded) => {
                    if (!isCurrent()) return;
                    setNodes((current) => applyCanvasImageSaveResult(current, save, { uploaded }, isCurrent));
                },
                (error: unknown) => {
                    if (!isCurrent()) return;
                    setNodes((current) => applyCanvasImageSaveResult(current, save, { error: friendlyErrorMessage(error) }, isCurrent));
                },
            );
        });
        return () => {
            active = false;
        };
    }, [resourceNodes, imageSaver, projectId, toolUserId, projectLoaded]);

    const stopGenerationByRunningId = useCallback(async (runningId: string) => {
        const requests = [...generationRequestsRef.current.values()].filter((request) => request.runningNodeId === runningId);
        requests.forEach((request) => stoppedGenerationControllersRef.current.add(request.controller));
        const canceled = await Promise.all(requests.map(async (request) => {
            if (!isCurrentGeneration(request.controller)) return false;
            if (!request.jobId) return !request.submitting;
            const owner = generationOwnersRef.current.get(request.controller)!;
            try {
                const pending = request.canceling ||= cancelServerJob(request.jobId, owner.userId);
                const { job } = await pending;
                if (!isCurrentGeneration(request.controller)) return false;
                if (job.status === "succeeded" || job.status === "failed") return false;
                if (job.status !== "canceled") throw new Error("任务尚未停止，请稍后再试");
                setGenerationNodes(request.controller, (current) => current.map((node) => node.id === request.targetNodeId && node.metadata?.jobId === job.id && node.metadata.status === NODE_STATUS_LOADING
                    ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_IDLE, errorDetails: undefined } } : node));
                return true;
            } catch (error) {
                if (isCurrentGeneration(request.controller)) message.error("暂时没能确认任务已停止，请查看任务进度后再试。");
                return false;
            } finally {
                request.canceling = undefined;
            }
        }));
        // An in-flight submission cancels when its ID arrives. Failed DELETEs keep
        // their watcher and job identity; never discard a potentially running job.
        if (!requests.length || !canceled.every(Boolean)) return;
        const epoch = generationEpochRef.current;
        const userId = useUserStore.getState().user?.id || "";
        const affected = new Set(requests.flatMap((request) => [request.targetNodeId, request.originNodeId]));
        if (!requests.every((request) => isCurrentGeneration(request.controller))) return;
        requests.forEach((request) => {
            request.controller.abort();
            finishGenerationRequest(request.targetNodeId, request.controller);
        });
        setRunningNodeId((current) => current === runningId ? null : current);
        setNodes((current) => epoch === generationEpochRef.current && userId === (useUserStore.getState().user?.id || "")
            ? current.map((node) => affected.has(node.id) && node.metadata?.status === NODE_STATUS_LOADING ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_IDLE, errorDetails: undefined } } : node)
            : current);
    }, [finishGenerationRequest, isCurrentGeneration, message, setGenerationNodes]);

    const imageRequestOptions = useCallback(
        (targetNodeId: string, controller: AbortController, config: AiConfig = effectiveConfigRef.current, retryingServerJob = false) => {
            const expectedUserId = useUserStore.getState().user?.id || "";
            if (!isCurrentGeneration(controller) || stoppedGenerationControllersRef.current.has(controller)) throw new DOMException("Aborted", "AbortError");
            const request = generationRequestsRef.current.get(targetNodeId);
            if (request) {
                const requestConfig = retryingServerJob ? undefined : resolveModelRequestConfig(config, config.imageModel || config.model);
                request.submitting = retryingServerJob || Boolean(requestConfig?.serverManaged && requestConfig.channelId);
            }
            const previous = nodesRef.current.find((node) => node.id === targetNodeId)?.metadata;
            const parent = previous?.imageSubmissionParent ?? previous?.jobId ?? "";
            const managed = PUBLIC_MODE && request?.submitting && !retryingServerJob;
            const isCurrent = () => isCurrentGeneration(controller);
            setNodes((current) => isCurrent() ? current.map((node) => node.id === targetNodeId ? { ...node, metadata: { ...node.metadata, generationProgress: PUBLIC_MODE ? { jobId: "", phase: "submitting", reconnecting: false } : undefined } } : node) : current);
            return {
                signal: controller.signal,
                cancelOnAbort: false,
                getCanvasReceipt: managed ? () => {
                    setGenerationNodes(controller, (current) => current.map((item) => item.id === targetNodeId
                        ? { ...item, metadata: { ...item.metadata, imageSubmissionParent: parent, jobId: undefined } } : item));
                    return fetchCanvasJobReceipt(projectId, targetNodeId, parent, expectedUserId, controller.signal);
                } : undefined,
                idempotencyKey: retryingServerJob && previous?.jobId ? `canvas-retry-${previous.jobId}` : undefined,
                expectedUserId,
                source: { route: `/canvas/${projectId}`, projectId, nodeId: targetNodeId, label: "画布生图" },
                onJobCreated: (jobId: string) => {
                    if (request?.removed) {
                        void cancelServerJob(jobId, expectedUserId).catch(() => undefined);
                        return;
                    }
                    if (!isCurrent()) return;
                    if (request) { request.jobId = jobId; request.submitting = false; }
                    setNodes((current) => isCurrent() ? current.map((node) => node.id === targetNodeId ? { ...node, metadata: { ...node.metadata, jobId, imageSubmissionParent: undefined, imageSave: undefined } } : node) : current);
                    if (request && stoppedGenerationControllersRef.current.has(controller)) void stopGenerationByRunningId(request.runningNodeId);
                },
                onProgress: (progress: ServerJobProgress) => setNodes((current) => isCurrent() ? current.map((node) => node.id === targetNodeId && node.metadata?.jobId === progress.jobId && node.metadata.status === NODE_STATUS_LOADING ? { ...node, metadata: { ...node.metadata, generationProgress: progress } } : node) : current),
            };
        },
        [isCurrentGeneration, projectId, setGenerationNodes, stopGenerationByRunningId],
    );

    const resumeCanvasImageJob = useCallback(
        async (node: CanvasNodeData, signal: AbortSignal) => {
            let jobId = node.metadata?.jobId;
            const parent = node.metadata?.imageSubmissionParent;
            if (!jobId && parent === undefined) return false;
            const controller = startGenerationRequest(node.id, node.id);
            const request = generationRequestsRef.current.get(node.id)!;
            request.jobId = jobId;
            const abort = () => controller.abort();
            signal.addEventListener("abort", abort, { once: true });
            if (signal.aborted) abort();
            try {
                const expectedUserId = useUserStore.getState().user?.id || "";
                if (!jobId) {
                    const receipt = await fetchCanvasJobReceipt(projectId, node.id, parent!, expectedUserId, controller.signal);
                    if (!isCurrentGeneration(controller)) return true;
                    if (!receipt.jobId) {
                        setGenerationNodes(controller, (current) => reconcileCanvasBatch(current.map((item) => item.id === node.id && item.metadata?.imageSubmissionParent === parent
                            ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails: "暂未查到这次生图记录，可稍后重试。" } } : item), node.metadata?.batchRootId));
                        return false;
                    }
                    jobId = request.jobId = receipt.jobId;
                    setGenerationNodes(controller, (current) => current.map((item) => item.id === node.id && item.metadata?.imageSubmissionParent === parent
                        ? { ...item, metadata: { ...item.metadata, jobId, imageSubmissionParent: undefined, status: NODE_STATUS_LOADING } } : item));
                }
                const job = await waitForServerJob(jobId, {
                    signal: controller.signal,
                    expectedUserId,
                    onProgress: (progress) => setGenerationNodes(controller, (current) => current.map((item) => item.id === node.id && item.metadata?.jobId === progress.jobId && item.metadata.status === NODE_STATUS_LOADING ? { ...item, metadata: { ...item.metadata, generationProgress: progress } } : item)),
                });
                if (!isCurrentGeneration(controller)) return true;
                const image = completedServerImages(job, expectedUserId)[0];
                if (!image) throw new Error(job.error || "任务没有返回图片");
                const uploaded = await imageSaver.prepare(image, node.metadata?.imageOutputFormat);
                setGenerationNodes(controller, (current) => {
                    const next = current.map((item) => {
                        if (item.id !== node.id || item.metadata?.jobId !== jobId || item.metadata?.status !== NODE_STATUS_LOADING) return item;
                        const size = item.type === CanvasNodeType.Image && !item.metadata.freeResize
                            ? fitNodeSize(uploaded.width, uploaded.height, NODE_DEFAULT_SIZE.image.width, NODE_DEFAULT_SIZE.image.height)
                            : { width: item.width, height: item.height };
                        return { ...item, ...size, position: { x: item.position.x + (item.width - size.width) / 2, y: item.position.y + (item.height - size.height) / 2 },
                            metadata: { ...item.metadata, ...imageMetadata(uploaded), status: NODE_STATUS_SUCCESS, errorDetails: undefined, jobId } };
                    });
                    return reconcileCanvasBatch(next, node.metadata?.batchRootId);
                });
            } catch (error) {
                setGenerationNodes(controller, (current) => reconcileCanvasBatch(current.map((item) => item.id === node.id && item.metadata?.jobId === jobId
                    ? { ...item, metadata: { ...item.metadata, status: isGenerationCanceled(error) ? NODE_STATUS_IDLE : NODE_STATUS_ERROR, errorDetails: isGenerationCanceled(error) ? undefined : friendlyErrorMessage(error) } } : item), node.metadata?.batchRootId));
            } finally {
                signal.removeEventListener("abort", abort);
                finishGenerationRequest(node.id, controller);
            }
            return true;
        },
        [finishGenerationRequest, imageSaver, isCurrentGeneration, projectId, setGenerationNodes, startGenerationRequest],
    );

    const confirmStopGeneration = useCallback(
        (nodeId: string) => {
            modal.confirm({
                title: "停止生成？",
                content: "当前生成请求会被中断，已经生成完成的内容会保留。",
                okText: "停止",
                cancelText: "继续生成",
                okButtonProps: { danger: true },
                onOk: () => stopGenerationByRunningId(nodeId),
            });
        },
        [modal, stopGenerationByRunningId],
    );

    useEffect(() => {
        const project = openProject(projectId);
        if (!project) return;
        const controller = new AbortController();
        restoreAbortRef.current?.abort();
        restoreAbortRef.current = controller;
        const cleanup = () => {
            controller.abort();
            if (restoreAbortRef.current === controller) restoreAbortRef.current = null;
        };
        setProjectLoaded(false);

        const restore = async () => {
            const [restoredNodes, restoredSessions] = await Promise.all([hydrateCanvasImages(resetInterruptedGeneration(project.nodes)), hydrateAssistantImages(project.chatSessions || [])]);
            if (controller.signal.aborted) return;
            imageProjectRef.current = projectId;
            setNodes(restoredNodes);
            setConnections(project.connections);
            setChatSessions(restoredSessions);
            setActiveChatId(project.activeChatId || null);
            setBackgroundMode(project.backgroundMode);
            setShowImageInfo(project.showImageInfo || false);
            setViewport(project.viewport);
            lastSavedViewportRef.current = project.viewport;
            didInitialCenterRef.current = Boolean(project.nodes.length || project.viewport.x !== 0 || project.viewport.y !== 0 || project.viewport.k !== 1);
            historyRef.current = { past: [], future: [] };
            if (historyCommitTimerRef.current) {
                clearTimeout(historyCommitTimerRef.current);
                historyCommitTimerRef.current = null;
            }
            lastHistoryRef.current = {
                nodes: getDocumentNodes(restoredNodes),
                connections: project.connections,
                chatSessions: restoredSessions,
                activeChatId: project.activeChatId || null,
                backgroundMode: project.backgroundMode,
                showImageInfo: project.showImageInfo || false,
            };
            lastSavedDocumentRef.current = lastHistoryRef.current;
            setHistoryState({ canUndo: false, canRedo: false });
            setProjectLoaded(true);
            restoredNodes.filter((node) => node.metadata?.status === NODE_STATUS_LOADING && !node.metadata.isBatchRoot && (node.metadata.jobId || node.metadata.imageSubmissionParent !== undefined)).forEach((node) => void resumeCanvasImageJob(node, controller.signal));
        };
        void restore();
        return cleanup;
    }, [getDocumentNodes, openProject, projectId, resumeCanvasImageJob]);

    useEffect(() => {
        if (projectLoaded) rememberCanvas(useCanvasStore.getState().ownerUserId, projectId);
    }, [projectId, projectLoaded]);

    useEffect(() => {
        if (!projectLoaded || !requestsAgentSetup(searchParams)) return;
        if (hasAgentUrlBootstrap(window.location.hash)) return;
        const agent = useAgentStore.getState();
        if (!agent.enabled && !agent.fragmentBootstrap) openAgentPanel();
    }, [fragmentBootstrap, localAgentEnabled, openAgentPanel, projectLoaded, searchParams]);

    const commitHistory = useCallback((next = createHistoryEntry()) => {
        if (historyCommitTimerRef.current) clearTimeout(historyCommitTimerRef.current);
        historyCommitTimerRef.current = null;
        const last = lastHistoryRef.current;
        if (!last || pendingImageUploadsRef.current.size) return;
        historyRef.current.past = [...historyRef.current.past.slice(-49), last];
        historyRef.current.future = [];
        lastHistoryRef.current = next;
        setHistoryState({ canUndo: true, canRedo: false });
    }, [createHistoryEntry]);

    useLayoutEffect(() => {
        if (!projectLoaded || applyingHistoryRef.current || isNodeDragging || isNodeResizing || pendingImageUploadsRef.current.size) {
            if (pendingImageUploadsRef.current.size && historyCommitTimerRef.current) {
                clearTimeout(historyCommitTimerRef.current);
                historyCommitTimerRef.current = null;
            }
            return;
        }
        // The ref update runs later in the layout phase. Capture this render
        // directly so a deletion and its removed links form a single entry.
        const next = createHistoryEntry(documentNodes, connections);
        const previous = lastHistoryRef.current;
        if (
            previous?.nodes === next.nodes &&
            previous.connections === next.connections &&
            previous.chatSessions === next.chatSessions &&
            previous.activeChatId === next.activeChatId &&
            previous.backgroundMode === next.backgroundMode &&
            previous.showImageInfo === next.showImageInfo
        )
            return;

        if (historyCommitTimerRef.current) clearTimeout(historyCommitTimerRef.current);
        // Only coalesce typing. Discrete canvas operations are immediately undoable.
        const typing = typeof document !== "undefined" && document.activeElement?.matches('textarea, input, [contenteditable="true"]');
        if (!typing) {
            commitHistory(next);
            return;
        }
        historyCommitTimerRef.current = setTimeout(() => commitHistory(next), 180);

        return () => {
            if (historyCommitTimerRef.current) {
                clearTimeout(historyCommitTimerRef.current);
                historyCommitTimerRef.current = null;
            }
        };
    }, [activeChatId, backgroundMode, chatSessions, commitHistory, connections, createHistoryEntry, documentNodes, isNodeDragging, isNodeResizing, projectLoaded, showImageInfo]);

    useLayoutEffect(() => { viewportRef.current = viewport; }, [viewport]);

    useLayoutEffect(() => {
        if (!projectLoaded || isNodeDragging || !canPersistCanvas()) return;
        const durable = canvasDocumentDuringUploads(documentNodes, connections, pendingImageUploadsRef.current);
        const document = { ...durable, chatSessions, activeChatId, backgroundMode, showImageInfo };
        const saved = lastSavedDocumentRef.current;
        if (saved && shallow({ ...document, nodes: saved.nodes, connections: saved.connections }, saved) &&
            sameCanvasItems(document.nodes, saved.nodes) && sameCanvasItems(document.connections, saved.connections)) return;
        lastSavedDocumentRef.current = document;
        // The initial auto-center is local until the first node exists. Save both together.
        if (!saved?.nodes.length && document.nodes.length) {
            lastSavedViewportRef.current = viewportRef.current;
            updateProject(projectId, { ...document, viewport: viewportRef.current });
        } else updateProject(projectId, document);
    }, [activeChatId, backgroundMode, canPersistCanvas, chatSessions, connections, documentNodes, isNodeDragging, projectId, projectLoaded, showImageInfo, updateProject]);

    useEffect(() => {
        if (!dialogNodeId) setNodeImageSettingsOpen(false);
    }, [dialogNodeId]);

    const savePendingViewport = useCallback(() => {
        if (!viewportSaveTimerRef.current) return;
        clearTimeout(viewportSaveTimerRef.current);
        viewportSaveTimerRef.current = null;
        const next = viewportRef.current;
        if (!canPersistCanvas() || shallow(next, lastSavedViewportRef.current)) return;
        lastSavedViewportRef.current = next;
        updateProject(projectId, { viewport: next });
    }, [canPersistCanvas, projectId, updateProject]);

    useEffect(() => {
        if (!projectLoaded) return;
        if (viewportSaveTimerRef.current) clearTimeout(viewportSaveTimerRef.current);
        viewportSaveTimerRef.current = setTimeout(savePendingViewport, 500);
    }, [projectLoaded, savePendingViewport, viewport]);

    useLayoutEffect(() => {
        beforeHandoff.current = savePendingViewport;
        return () => {
            savePendingViewport();
            if (beforeHandoff.current === savePendingViewport) beforeHandoff.current = null;
        };
    }, [beforeHandoff, savePendingViewport]);

    useEffect(() => {
        const flushViewport = () => {
            savePendingViewport();
            void flushCanvasPersistence().catch(() => undefined);
        };
        const onVisibilityChange = () => {
            if (document.visibilityState === "hidden") flushViewport();
        };
        window.addEventListener("pagehide", flushViewport, true);
        document.addEventListener("visibilitychange", onVisibilityChange, true);
        return () => {
            window.removeEventListener("pagehide", flushViewport, true);
            document.removeEventListener("visibilitychange", onVisibilityChange, true);
        };
    }, [savePendingViewport]);

    useEffect(
        () => () => {
            invalidateGeneration();
            cancelPendingImageUploads();
        },
        [cancelPendingImageUploads, invalidateGeneration],
    );

    useLayoutEffect(() => {
        nodesRef.current = nodes;
        connectionsRef.current = connections;
        selectedNodeIdsRef.current = selectedNodeIds;
        connectingParamsRef.current = connectingParams;
        connectionTargetNodeIdRef.current = connectionTargetNodeId;
        pendingConnectionCreateRef.current = pendingConnectionCreate;
    }, [nodes, connections, selectedNodeIds, connectingParams, connectionTargetNodeId, pendingConnectionCreate]);

    useLayoutEffect(() => {
        selectionBoxRef.current = selectionBox;
    }, [selectionBox]);

    useEffect(() => {
        const el = containerRef.current;
        if (!el) return;

        const updateSize = () => {
            const rect = el.getBoundingClientRect();
            setSize({ width: rect.width, height: rect.height });
            if (!didInitialCenterRef.current) {
                didInitialCenterRef.current = true;
                const centered = { x: rect.width / 2, y: rect.height / 2, k: 1 };
                lastSavedViewportRef.current = centered;
                setViewport(centered);
            }
        };

        updateSize();
        const resizeObserver = new ResizeObserver(updateSize);
        resizeObserver.observe(el);
        return () => resizeObserver.disconnect();
    }, [projectLoaded]);

    const screenToCanvas = useCallback((clientX: number, clientY: number) => {
        const rect = containerRef.current?.getBoundingClientRect();
        const currentViewport = viewportRef.current;
        const localX = clientX - (rect?.left || 0);
        const localY = clientY - (rect?.top || 0);

        return {
            x: (localX - currentViewport.x) / currentViewport.k,
            y: (localY - currentViewport.y) / currentViewport.k,
        };
    }, []);

    const getCanvasCenter = useCallback(() => {
        const rect = containerRef.current?.getBoundingClientRect();
        return screenToCanvas((rect?.left || 0) + (rect?.width || size.width) / 2, (rect?.top || 0) + (rect?.height || size.height) / 2);
    }, [screenToCanvas, size.height, size.width]);

    const setConnecting = useCallback((next: ConnectionHandle | null) => {
        connectingParamsRef.current = next;
        setConnectingParams(next);
        if (!next) {
            connectionTargetNodeIdRef.current = null;
            setConnectionTargetNodeId(null);
        }
    }, []);

    const keepNodeToolbar = useCallback(
        (nodeId: string) => {
            if (nodeDraggingRef.current || nodeImageSettingsOpen || !selectedNodeIdsRef.current.has(nodeId)) return;
            setToolbarNodeId(nodeId);
        },
        [nodeImageSettingsOpen],
    );

    const hideNodeToolbar = useCallback(() => {}, []);

    const connectNodes = useCallback(
        (current: ConnectionHandle, targetNodeId: string) => {
            if (current.nodeId === targetNodeId) return;

            const connection = normalizeConnection(current.nodeId, targetNodeId, nodesRef.current, current.handleType);
            if (!connection) {
                message.warning("这些节点之间不能建立引用，请选择有内容的素材或分组");
                return;
            }
            const { fromNodeId, toNodeId } = connection;
            const exists = connectionsRef.current.some((conn) => conn.fromNodeId === fromNodeId && conn.toNodeId === toNodeId);
            if (!exists) {
                setConnections((prev) => [...prev, { id: `conn-${Date.now()}`, fromNodeId, toNodeId }]);
            }
            setContextMenu(null);
        },
        [message],
    );

    const createConnectedNode = useCallback(
        (type: CanvasNodeType.Image | CanvasNodeType.Text | CanvasNodeType.Config | CanvasNodeType.Video | CanvasNodeType.Audio, pending: PendingConnectionCreate) => {
            const metadata =
                type === CanvasNodeType.Config ? { model: effectiveConfig.imageModel || effectiveConfig.model, size: effectiveConfig.size, count: getGenerationCount(effectiveConfig.canvasImageCount || effectiveConfig.count), textCount: 1 } : undefined;
            const newNode = createCanvasNode(type, pending.position, metadata);
            const connection = normalizeConnection(pending.connection.nodeId, newNode.id, [...nodesRef.current, newNode], pending.connection.handleType);
            if (!connection) {
                message.warning("配置节点之间不能连接");
                return;
            }
            setNodes((prev) => [...prev, newNode]);
            setConnections((prev) => [...prev, { id: nanoid(), ...connection }]);
            setSelectedNodeIds(new Set([newNode.id]));
            setSelectedConnectionId(null);
            if (type !== CanvasNodeType.Text && type !== CanvasNodeType.Audio) setDialogNodeId(newNode.id);
            setPendingConnectionCreate(null);
            setConnecting(null);
        },
        [effectiveConfig.canvasImageCount, effectiveConfig.count, effectiveConfig.imageModel, effectiveConfig.model, effectiveConfig.size, message, setConnecting],
    );

    const cancelPendingConnectionCreate = useCallback(() => {
        setPendingConnectionCreate(null);
        setConnecting(null);
    }, [setConnecting]);

    const getConnectionDropTarget = useCallback(
        (clientX: number, clientY: number, current: ConnectionHandle): ConnectionDropTarget => {
            const world = screenToCanvas(clientX, clientY);
            const scale = Math.max(viewportRef.current.k, MIN_CANVAS_SCALE);
            const padding = CONNECTION_NODE_HIT_PADDING / scale;
            const handleRadius = CONNECTION_HANDLE_HIT_RADIUS / scale;
            let isNearNode = false;
            let bestNodeId: string | null = null;
            let bestPriority = Number.POSITIVE_INFINITY;

            [...nodesRef.current]
                .filter((node) => !isHiddenBatchChild(node, nodesRef.current))
                .reverse()
                .forEach((node) => {
                    const anchor = getConnectionTargetAnchor(node, current);
                    const dx = world.x - anchor.x;
                    const dy = world.y - anchor.y;
                    const hitsHandle = dx * dx + dy * dy <= handleRadius * handleRadius;
                    const hitsInside = world.x >= node.position.x && world.x <= node.position.x + node.width && world.y >= node.position.y && world.y <= node.position.y + node.height;
                    const hitsExpanded = world.x >= node.position.x - padding && world.x <= node.position.x + node.width + padding && world.y >= node.position.y - padding && world.y <= node.position.y + node.height + padding;

                    if (!hitsHandle && !hitsInside && !hitsExpanded) return;
                    isNearNode = true;
                    if (node.id === current.nodeId || !normalizeConnection(current.nodeId, node.id, nodesRef.current, current.handleType)) return;

                    const priority = hitsInside ? 0 : hitsHandle ? 1 : 2;
                    if (priority < bestPriority) {
                        bestNodeId = node.id;
                        bestPriority = priority;
                    }
                });

            return { nodeId: bestNodeId, isNearNode };
        },
        [screenToCanvas],
    );

    const nodeById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
    const visibleBounds = useMemo(() => {
        const padding = 280;
        const rect = containerRef.current?.getBoundingClientRect();
        const width = rect?.width || size.width;
        const height = rect?.height || size.height;
        const viewLeft = -viewport.x / viewport.k - padding;
        const viewTop = -viewport.y / viewport.k - padding;
        const viewRight = viewLeft + width / viewport.k + padding * 2;
        const viewBottom = viewTop + height / viewport.k + padding * 2;

        return { left: viewLeft, top: viewTop, right: viewRight, bottom: viewBottom };
    }, [size.height, size.width, viewport.k, viewport.x, viewport.y]);
    const visibleNodes = useMemo(() => {
        const { left: viewLeft, top: viewTop, right: viewRight, bottom: viewBottom } = visibleBounds;
        return nodes.filter(
            (node) =>
                !node.metadata?.hidden && !isHiddenBatchChild(node, nodes, collapsingBatchIds, nodeById) && (node.id === dialogNodeId || (node.position.x + node.width > viewLeft && node.position.x < viewRight && node.position.y + node.height > viewTop && node.position.y < viewBottom)),
        );
    }, [collapsingBatchIds, dialogNodeId, nodes, nodeById, visibleBounds]);

    // 工具条跟随「单选节点」:点击/新建/框选/键盘选中任一节点都会显示,不再仅靠精确点中触发。
    // 多选时不显示;拖拽中由下方 isNodeDragging 守卫隐藏。
    const singleSelectedNodeId = selectedNodeIds.size === 1 ? Array.from(selectedNodeIds)[0] : null;
    const toolbarNode = (toolbarNodeId ? nodeById.get(toolbarNodeId) || null : null) || (singleSelectedNodeId ? nodeById.get(singleSelectedNodeId) || null : null);
    const infoNode = infoNodeId ? nodeById.get(infoNodeId) || null : null;
    const cropNode = cropNodeId ? nodeById.get(cropNodeId) || null : null;
    const maskEditNode = maskEditNodeId ? nodeById.get(maskEditNodeId) || null : null;
    const splitNode = splitNodeId ? nodeById.get(splitNodeId) || null : null;
    const upscaleNode = upscaleNodeId ? nodeById.get(upscaleNodeId) || null : null;
    const angleNode = angleNodeId ? nodeById.get(angleNodeId) || null : null;
    const lightingNode = lightingNodeId ? nodeById.get(lightingNodeId) || null : null;
    const previewNode = previewNodeId ? nodeById.get(previewNodeId) || null : null;
    const hasMultipleSelectedNodes = selectedNodeIds.size > 1;
    const selectedNodes = useMemo(() => nodes.filter((node) => selectedNodeIds.has(node.id)), [nodes, selectedNodeIds]);
    const selectionBounds = hasMultipleSelectedNodes ? nodeBounds(selectedNodes) : null;
    const canGroupSelection = canGroupSelectedNodes(selectedNodeIds, nodes);
    const canUngroupSelection = canUngroupSelectedNodes(selectedNodeIds, nodes);
    const changeSelectionGroup = (ungroup: boolean) => {
        const ids = selectedNodeIdsRef.current;
        const current = nodesRef.current;
        let result;
        if (ungroup) result = applyUngroupSelection(ids, current, connectionsRef.current);
        else {
            if (!canGroupSelectedNodes(ids, current)) return;
            const rect = getGroupWrapRect(collectGroupMemberNodes(ids, current));
            result = applyGroupSelection(ids, current, connectionsRef.current, { id: nanoid(), type: CanvasNodeType.Group, title: "组合", position: { x: rect.x, y: rect.y }, width: rect.width, height: rect.height });
        }
        if (!result) return;
        if (historyCommitTimerRef.current) clearTimeout(historyCommitTimerRef.current);
        historyCommitTimerRef.current = null;
        const before = createHistoryEntry();
        historyRef.current.past = [...historyRef.current.past.slice(-49), before];
        historyRef.current.future = [];
        lastHistoryRef.current = { ...before, nodes: getDocumentNodes(result.nodes), connections: result.connections };
        nodesRef.current = result.nodes;
        connectionsRef.current = result.connections;
        setNodes(result.nodes);
        setConnections(result.connections);
        setSelectedNodeIds(new Set(result.selectedIds));
        setToolbarNodeId(null);
        setContextMenu(null);
        setHistoryState({ canUndo: true, canRedo: false });
    };
    const selectionGroupActionRef = useRef(changeSelectionGroup);
    selectionGroupActionRef.current = changeSelectionGroup;
    const allSelectedLocked = selectedNodes.length > 0 && selectedNodes.every((node) => Boolean(node.metadata?.locked));
    const allSelectedHidden = selectedNodes.length > 0 && selectedNodes.every((node) => Boolean(node.metadata?.hidden));
    const activeNodeId = hasMultipleSelectedNodes ? null : hoveredNodeId || (selectedNodeIds.size === 1 ? Array.from(selectedNodeIds)[0] : null);
    const batchChildCountById = useMemo(() => {
        const map = new Map<string, number>();
        nodes.forEach((node) => {
            if (node.metadata?.isBatchRoot) map.set(node.id, node.metadata.batchChildIds?.length || 0);
        });
        return map;
    }, [nodes]);
    const groupChildCountById = useMemo(() => {
        const map = new Map<string, number>();
        nodes.forEach((node) => {
            const groupId = node.metadata?.groupId;
            if (groupId) map.set(groupId, (map.get(groupId) || 0) + 1);
        });
        return map;
    }, [nodes]);
    const batchMotionById = useMemo(() => {
        const map = new Map<string, { x: number; y: number; index: number }>();
        nodes.forEach((node) => {
            const rootId = node.metadata?.batchRootId;
            if (!rootId) return;
            const root = nodeById.get(rootId);
            const index = root?.metadata?.batchChildIds?.indexOf(node.id) ?? 0;
            const stackX = root ? root.position.x + 34 + index * 14 : node.position.x;
            const stackY = root ? root.position.y + 14 + index * 8 : node.position.y;
            map.set(node.id, { x: stackX - node.position.x, y: stackY - node.position.y, index: Math.max(index, 0) });
        });
        return map;
    }, [nodeById, nodes]);
    const relatedHighlight = useMemo(() => {
        const nodeIds = new Set<string>();
        const connectionIds = new Set<string>();

        if (!activeNodeId) return { nodeIds, connectionIds };

        nodeIds.add(activeNodeId);
        connections.forEach((connection) => {
            if (connection.fromNodeId !== activeNodeId && connection.toNodeId !== activeNodeId) return;
            connectionIds.add(connection.id);
            nodeIds.add(connection.fromNodeId);
            nodeIds.add(connection.toNodeId);
        });

        return { nodeIds, connectionIds };
    }, [activeNodeId, connections]);

    const { applyAgentOps } = useAgentBridge({
        projectId,
        title: currentProject?.title,
        nodes,
        connections,
        selectedNodeIds,
        viewport,
        nodesRef,
        connectionsRef,
        selectedNodeIdsRef,
        viewportRef,
        generateNodeRef,
        setNodes,
        setConnections,
        setSelectedNodeIds,
        setSelectedConnectionId,
        setViewport,
        setContextMenu,
    });

    const { pluginHost, renderPluginPanel, buildNodeToolbarItems } = usePluginHost({
        effectiveConfig,
        isAiConfigReady,
        openConfigDialog,
        theme,
        nodesRef,
        connectionsRef,
        viewportRef,
        setNodes,
        setDialogNodeId,
        applyAgentOps,
    });
    const createNode = useCallback(
        (type: CanvasNodeTypeId, position?: Position) => {
            const targetPosition = position || getCanvasCenter();
            const configMetadata =
                type === CanvasNodeType.Config
                    ? {
                          model: effectiveConfig.imageModel || effectiveConfig.model,
                          size: effectiveConfig.size,
                          count: getGenerationCount(effectiveConfig.canvasImageCount || effectiveConfig.count),
                          textCount: 1,
                      }
                    : type === CanvasNodeType.Video
                      ? { size: effectiveConfig.canvasVideoRatio || effectiveConfig.size, seconds: effectiveConfig.videoSeconds, vquality: effectiveConfig.vquality }
                      : type === CanvasNodeType.Image
                        ? { size: effectiveConfig.size, quality: effectiveConfig.quality, imageOutputFormat: effectiveConfig.imageOutputFormat }
                        : undefined;
            const newNode = createCanvasNode(type, targetPosition, configMetadata);

            setNodes((prev) => [...prev, newNode]);
            setSelectedNodeIds(new Set([newNode.id]));
            setSelectedConnectionId(null);
            const definition = getNodeDefinition(type);
            // 纯展示型插件节点(hidePanel)不弹面板;插件自定义 Panel 需显式 autoOpenPanel 才在新建时打开;
            // 声明了 useBuiltinPanel 的插件节点复用内置生成面板,新建即打开(与图片节点一致);
            // 内置的图片/视频/配置类节点保持原有「新建即打开生图面板」行为。
            const wantsPanel = definition?.hidePanel
                ? false
                : definition?.Panel
                  ? Boolean(definition.autoOpenPanel)
                  : definition?.useBuiltinPanel
                    ? true
                    : isBuiltinType(type) && type !== CanvasNodeType.Text && type !== CanvasNodeType.Audio && type !== CanvasNodeType.Group;
            if (wantsPanel) setDialogNodeId(newNode.id);
        },
        [effectiveConfig, getCanvasCenter],
    );

    const deleteNodes = useCallback(
        (ids: Set<string>) => {
            if (!ids.size) return;
            const allIds = new Set(ids);
            nodesRef.current.forEach((node) => {
                if (node.metadata?.batchRootId && ids.has(node.metadata.batchRootId)) allIds.add(node.id);
            });
            const canceledJobIds = new Set<string>();
            generationRequestsRef.current.forEach((request) => {
                if (!allIds.has(request.targetNodeId) && !allIds.has(request.originNodeId) && !allIds.has(request.runningNodeId)) return;
                request.removed = true;
                if (request.jobId) canceledJobIds.add(request.jobId);
                request.controller.abort();
                generationRequestsRef.current.delete(request.targetNodeId);
            });
            allIds.forEach((id) => {
                const node = nodesRef.current.find((item) => item.id === id);
                const jobId = String(node?.metadata?.jobId || "").trim();
                if (jobId && node?.metadata?.status === NODE_STATUS_LOADING && !node.metadata.isBatchRoot) canceledJobIds.add(jobId);
                const pending = pendingImageUploadsRef.current.get(id);
                if (!pending) return;
                pending.canceled = true;
                pendingImageUploadsRef.current.delete(id);
                URL.revokeObjectURL(pending.previewUrl);
            });
            if (canceledJobIds.size) {
                const owner = useUserStore.getState().user?.id || "";
                void Promise.all([...canceledJobIds].map((jobId) => cancelServerJob(jobId, owner).catch(() => undefined)));
            }
            setNodes((prev) => {
                const next = prev.filter((node) => !allIds.has(node.id));
                const updated = next.map<CanvasNodeData>((node) => {
                    const groupId = node.metadata?.groupId;
                    if (groupId && allIds.has(groupId)) return { ...node, metadata: { ...node.metadata, groupId: undefined } };
                    const childIds = node.metadata?.batchChildIds?.filter((childId) => !allIds.has(childId));
                    if (!node.metadata?.isBatchRoot || childIds?.length === node.metadata.batchChildIds?.length) return node;
                    const primaryImageId = childIds?.includes(node.metadata.primaryImageId || "") ? node.metadata.primaryImageId : childIds?.find((id) => next.some((item) => item.id === id && item.metadata?.content));
                    const primaryNode = next.find((item) => item.id === primaryImageId);
                    return {
                        ...node,
                        metadata: {
                            ...node.metadata,
                            batchChildIds: childIds,
                            primaryImageId,
                            ...canvasImageResourceMetadata(primaryNode?.metadata || {}),
                            naturalWidth: primaryNode?.metadata?.naturalWidth,
                            naturalHeight: primaryNode?.metadata?.naturalHeight,
                            status: primaryNode ? NODE_STATUS_SUCCESS : childIds?.length ? NODE_STATUS_LOADING : NODE_STATUS_IDLE,
                        },
                    };
                });
                const affectedRoots = new Set(nodesRef.current.filter((node) => allIds.has(node.id)).map((node) => node.metadata?.batchRootId).filter(Boolean));
                return [...affectedRoots].reduce((current, rootId) => reconcileCanvasBatch(current, rootId), updated);
            });
            setConnections((prev) => prev.filter((conn) => !allIds.has(conn.fromNodeId) && !allIds.has(conn.toNodeId)));
            setSelectedNodeIds(new Set());
            setSelectedConnectionId(null);
            setHoveredNodeId((current) => (current && allIds.has(current) ? null : current));
            setToolbarNodeId((current) => (current && allIds.has(current) ? null : current));
            setDialogNodeId((current) => (current && allIds.has(current) ? null : current));
            setEditingNodeId((current) => (current && allIds.has(current) ? null : current));
            setInfoNodeId((current) => (current && allIds.has(current) ? null : current));
            setCropNodeId((current) => (current && allIds.has(current) ? null : current));
            setMaskEditNodeId((current) => (current && allIds.has(current) ? null : current));
            setAngleNodeId((current) => (current && allIds.has(current) ? null : current));
            setPreviewNodeId((current) => (current && allIds.has(current) ? null : current));
            setRunningNodeId((current) => (current && allIds.has(current) ? null : current));
            setContextMenu((current) => (current?.type === "node" && allIds.has(current.nodeId) ? null : current));
            cleanupCanvasFiles({ projectId, nodes: nodesRef.current.filter((node) => !allIds.has(node.id)), chatSessions });
        },
        [chatSessions, cleanupCanvasFiles, projectId],
    );

    const deleteConnection = useCallback((connectionId: string) => {
        setConnections((prev) => prev.filter((conn) => conn.id !== connectionId));
        setSelectedConnectionId((current) => (current === connectionId ? null : current));
        setContextMenu((current) => (current?.type === "connection" && current.connectionId === connectionId ? null : current));
    }, []);

    const deselectCanvas = useCallback(() => {
        if (referenceSelectionRef.current) return;
        cancelPendingConnectionCreate();
        setSelectedNodeIds(new Set());
        setSelectedConnectionId(null);
        setContextMenu(null);
        setSelectionBox(null);
        setHoveredNodeId(null);
        setToolbarNodeId(null);
        setDialogNodeId(null);
        setEditingNodeId(null);
    }, [cancelPendingConnectionCreate]);

    const clearCanvas = useCallback(() => {
        deleteNodes(new Set([...nodesRef.current.map((node) => node.id), ...generationRequestsRef.current.keys(), ...pendingImageUploadsRef.current.keys()]));
        invalidateGeneration();
        setNodes([]);
        setConnections([]);
        deselectCanvas();
        setClearConfirmOpen(false);
    }, [deleteNodes, deselectCanvas, invalidateGeneration]);

    const duplicateNode = useCallback((nodeId: string) => {
        const source = nodesRef.current.find((node) => node.id === nodeId);
        if (!source || source.metadata?.uploading) return;
        const originals = canvasCopySelection(nodesRef.current, new Set([nodeId]));
        const idMap = new Map(originals.map((node) => [node.id, nanoid()]));
        const copies = originals.map((node) => ({
            ...node, id: idMap.get(node.id)!, title: `${node.title} Copy`,
            position: { x: node.position.x + 36, y: node.position.y + 36 },
            metadata: copiedCanvasMetadata(node.metadata, idMap),
        }));
        const links = copyInboundConnections(connectionsRef.current, idMap, new Set(nodesRef.current.map((node) => node.id)));
        const id = idMap.get(source.id)!;
        setNodes((prev) => [...prev, ...copies]);
        setConnections((prev) => [...prev, ...links]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
        if (source.type !== CanvasNodeType.Group) setDialogNodeId(id);
    }, []);

    const copySelectedNodes = useCallback(() => {
        const selectedIds = selectedNodeIdsRef.current;
        if (!selectedIds.size) return;

        const copiedNodes = canvasCopySelection(nodesRef.current, selectedIds)
            .map((node) => ({
                ...node,
                position: { ...node.position },
                metadata: node.metadata ? { ...node.metadata } : undefined,
            }));

        if (!copiedNodes.length) return;
        const copiedIds = new Set(copiedNodes.map((node) => node.id));

        clipboardRef.current = {
            nodes: copiedNodes,
            connections: connectionsRef.current.filter((connection) => copiedIds.has(connection.toNodeId)).map((connection) => ({ ...connection })),
        };
    }, []);

    const pasteCopiedNodes = useCallback(() => {
        const clipboard = clipboardRef.current;
        if (!clipboard?.nodes.length) return false;

        const center = getCanvasCenter();
        const bounds = clipboard.nodes.reduce(
            (acc, node) => ({
                left: Math.min(acc.left, node.position.x),
                top: Math.min(acc.top, node.position.y),
                right: Math.max(acc.right, node.position.x + node.width),
                bottom: Math.max(acc.bottom, node.position.y + node.height),
            }),
            { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity },
        );
        const dx = center.x - (bounds.left + bounds.right) / 2;
        const dy = center.y - (bounds.top + bounds.bottom) / 2;
        const idMap = new Map<string, string>();
        const nextNodes = clipboard.nodes.map((node, index) => {
            const id = `${node.type}-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`;
            idMap.set(node.id, id);
            return {
                ...node,
                id,
                title: node.title.endsWith(" Copy") ? node.title : `${node.title} Copy`,
                position: {
                    x: node.position.x + dx,
                    y: node.position.y + dy,
                },
                metadata: node.metadata ? { ...node.metadata } : undefined,
            };
        });

        const pastedNodes = nextNodes.map((node) => ({ ...node, metadata: copiedCanvasMetadata(node.metadata, idMap) }));

        const nextConnections = copyInboundConnections(clipboard.connections, idMap, new Set(nodesRef.current.map((node) => node.id)));

        setNodes((prev) => [...prev, ...pastedNodes]);
        setConnections((prev) => [...prev, ...nextConnections]);
        setSelectedNodeIds(new Set(pastedNodes.map((node) => node.id)));
        setSelectedConnectionId(null);
        setContextMenu(null);
        setDialogNodeId(pastedNodes[0]?.type === CanvasNodeType.Group ? null : pastedNodes[0]?.id || null);
        return true;
    }, [getCanvasCenter]);

    const resetViewport = useCallback(() => {
        setContextMenu(null);
        const allNodes = nodesRef.current;
        if (!allNodes.length) {
            setViewport({ x: size.width / 2, y: size.height / 2, k: 1 });
            return;
        }
        // Calculate bounding box of all nodes
        const minX = Math.min(...allNodes.map((n) => n.position.x));
        const minY = Math.min(...allNodes.map((n) => n.position.y));
        const maxX = Math.max(...allNodes.map((n) => n.position.x + n.width));
        const maxY = Math.max(...allNodes.map((n) => n.position.y + n.height));
        const boundsW = maxX - minX;
        const boundsH = maxY - minY;
        const centerX = (minX + maxX) / 2;
        const centerY = (minY + maxY) / 2;
        const padding = 80;
        const k = Math.min(Math.max(Math.min((size.width - padding * 2) / boundsW, (size.height - padding * 2) / boundsH), MIN_CANVAS_SCALE), 1.5);
        const target = { x: size.width / 2 - centerX * k, y: size.height / 2 - centerY * k, k };
        if (focusAnimRef.current) cancelAnimationFrame(focusAnimRef.current);
        const start = { ...viewportRef.current };
        const duration = 400;
        const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
        let startTime: number | null = null;
        const step = (now: number) => {
            if (startTime === null) startTime = now;
            const progress = Math.min((now - startTime) / duration, 1);
            const t = easeOutCubic(progress);
            setViewport({ x: start.x + (target.x - start.x) * t, y: start.y + (target.y - start.y) * t, k: start.k + (target.k - start.k) * t });
            focusAnimRef.current = progress < 1 ? requestAnimationFrame(step) : null;
        };
        focusAnimRef.current = requestAnimationFrame(step);
    }, [size.height, size.width]);

    const focusNode = useCallback(
        (nodeId: string) => {
            const node = nodesRef.current.find((item) => item.id === nodeId);
            if (!node) return;
            setSelectedNodeIds(new Set([nodeId]));
            setToolbarNodeId(nodeId);
            setSelectedConnectionId(null);
            setContextMenu(null);

            if (focusAnimRef.current) cancelAnimationFrame(focusAnimRef.current);
            const start = { ...viewportRef.current };
            const duration = 450;
            const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
            let startTime: number | null = null;
            let target: ViewportTransform | null = null;
            const step = (now: number) => {
                target ??= focusViewportForNode(node, size, measureFocusFrame(containerRef.current, nodeId));
                if (startTime === null) startTime = now;
                const progress = Math.min((now - startTime) / duration, 1);
                const t = easeOutCubic(progress);
                setViewport({ x: start.x + (target.x - start.x) * t, y: start.y + (target.y - start.y) * t, k: start.k + (target.k - start.k) * t });
                focusAnimRef.current = progress < 1 ? requestAnimationFrame(step) : null;
            };
            focusAnimRef.current = requestAnimationFrame(step);
        },
        [size.height, size.width],
    );

    const focusNodeRef = useRef(focusNode);
    useLayoutEffect(() => {
        focusNodeRef.current = focusNode;
    }, [focusNode]);

    const autoFocusFrameRef = useRef<number | null>(null);
    useEffect(() => () => void (focusAnimRef.current && cancelAnimationFrame(focusAnimRef.current)), []);
    useEffect(() => () => void (autoFocusFrameRef.current && cancelAnimationFrame(autoFocusFrameRef.current)), []);

    const setZoomScale = useCallback(
        (scale: number) => {
            const nextScale = Math.min(Math.max(scale, MIN_CANVAS_SCALE), 5);
            setViewport((prev) => ({
                x: size.width / 2 - ((size.width / 2 - prev.x) / prev.k) * nextScale,
                y: size.height / 2 - ((size.height / 2 - prev.y) / prev.k) * nextScale,
                k: nextScale,
            }));
            setContextMenu(null);
        },
        [size.height, size.width],
    );

    const applyHistory = useCallback((entry: CanvasHistoryEntry) => {
        if (historyCommitTimerRef.current) {
            clearTimeout(historyCommitTimerRef.current);
            historyCommitTimerRef.current = null;
        }
        applyingHistoryRef.current = true;
        getDocumentNodes(entry.nodes);
        setNodes((current) => {
            const live = new Map(current.map((node) => [node.id, node.metadata]));
            return entry.nodes.map((node) => {
                const metadata = live.get(node.id);
                return node.metadata?.status === NODE_STATUS_LOADING && metadata?.status === NODE_STATUS_LOADING && metadata.jobId === node.metadata.jobId && metadata.generationProgress
                    ? { ...node, metadata: { ...node.metadata, generationProgress: metadata.generationProgress } } : node;
            });
        });
        setConnections(entry.connections);
        setChatSessions(entry.chatSessions);
        setActiveChatId(entry.activeChatId);
        setBackgroundMode(entry.backgroundMode);
        setShowImageInfo(entry.showImageInfo);
        if (entry.viewport) setViewport(entry.viewport);
        setSelectedNodeIds(new Set());
        setSelectedConnectionId(null);
        setContextMenu(null);
        lastHistoryRef.current = entry;
        setHistoryState({ canUndo: historyRef.current.past.length > 0, canRedo: historyRef.current.future.length > 0 });
    }, [getDocumentNodes]);

    useLayoutEffect(() => {
        applyingHistoryRef.current = false;
    });

    const undoCanvas = useCallback(() => {
        if (pendingImageUploadsRef.current.size) {
            message.info("请等图片上传结束后再操作");
            return;
        }
        if (historyCommitTimerRef.current) commitHistory();
        const previous = historyRef.current.past.pop();
        const current = lastHistoryRef.current;
        if (!previous || !current) return;
        historyRef.current.future.push(current);
        applyHistory(previous);
    }, [applyHistory, commitHistory, message]);

    const redoCanvas = useCallback(() => {
        if (pendingImageUploadsRef.current.size) {
            message.info("请等图片上传结束后再操作");
            return;
        }
        if (historyCommitTimerRef.current) return commitHistory();
        const next = historyRef.current.future.pop();
        const current = lastHistoryRef.current;
        if (!next || !current) return;
        historyRef.current.past.push(current);
        applyHistory(next);
    }, [applyHistory, commitHistory, message]);

    const createAndOpenProject = useCallback(() => {
        const id = createProject(`无限画布 ${useCanvasStore.getState().projects.length + 1}`);
        navigate(`/canvas/${id}`);
    }, [createProject, navigate]);

    const createProjectBranch = useCallback(async () => {
        const source = useCanvasStore.getState().projects.find((project) => project.id === projectId);
        if (!source) {
            message.error("未找到当前画布");
            return;
        }
        const hide = message.loading("正在创建画布分支…", 0);
        try {
            if (!PUBLIC_MODE || source.serverRevision === undefined) {
                const id = importProject({ ...source, title: canvasBranchTitle(source.title) });
                message.success("已创建本地画布分支");
                navigate(`/canvas/${id}`);
                return;
            }
            const response = await branchServerProject(projectId, canvasProjectPayload(source), source.serverRevision);
            const branch = normalizeCanvasProject({ ...response.project, serverRevision: response.revision, pendingSync: false });
            if (!branch) throw new Error("画布分支未能创建，请稍后再试");
            insertProject(branch);
            message.success("已创建画布分支");
            navigate(`/canvas/${branch.id}`);
        } catch (error) {
            message.error(userFacingErrorMessage(error, "画布分支未能创建，请稍后再试"));
        } finally {
            hide();
        }
    }, [importProject, insertProject, message, navigate, projectId]);

    const protectEdits = useCallback(async (reason: RecoveryReason) => {
        if (!canPersistCanvas()) return false;
        const project = useCanvasStore.getState().openProject(projectId);
        if (!project) return false;
        if (!project.nodes.length && !project.chatSessions.length) return true;
        try {
            await saveCanvasRecovery(toolUserId, { ...project, viewport: viewportRef.current }, reason);
        } catch {
            const confirmed = await modal.confirm({
                title: "无法在本机创建恢复点",
                content: "建议先取消并导出画布备份。继续操作后，当前内容可能无法恢复。",
                okText: "仍然继续", okButtonProps: { danger: true }, cancelText: "取消",
            });
            if (!confirmed) return false;
        }
        if (!canPersistCanvas()) return false;
        const latest = useCanvasStore.getState().openProject(projectId);
        if (latest?.nodes !== project.nodes || latest.connections !== project.connections || latest.chatSessions !== project.chatSessions) {
            message.warning("画布内容刚刚更新，请确认后再操作");
            return false;
        }
        return true;
    }, [canPersistCanvas, message, modal, projectId, toolUserId]);

    const handleCreateSnapshot = useCallback(() => {
        const durable = canvasDocumentDuringUploads(getDocumentNodes(nodesRef.current), connectionsRef.current, pendingImageUploadsRef.current);
        const snapshotNodes = compactCanvasNodesForSnapshot(durable.nodes);
        const snapshotSessions = compactCanvasAssistantSessionsForSnapshot(chatSessions);
        const snapshotSize = new Blob([
            JSON.stringify({
                nodes: snapshotNodes,
                connections: durable.connections,
                chatSessions: snapshotSessions,
                activeChatId,
                backgroundMode,
                showImageInfo,
                viewport: viewportRef.current,
            }),
        ]).size;
        if (snapshotSize > MAX_CANVAS_SNAPSHOT_BYTES) {
            message.warning("当前画布数据较大，暂不保存快照。请先让图片完成上传，或减少未保存的大图素材。");
            return;
        }
        const snapshot = createSnapshot(projectId, {
            title: `快照 ${new Date().toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })}`,
            nodes: structuredClone(snapshotNodes),
            connections: structuredClone(durable.connections),
            chatSessions: structuredClone(snapshotSessions),
            activeChatId,
            backgroundMode,
            showImageInfo,
            viewport: { ...viewportRef.current },
        });
        if (snapshot) message.success(`已保存“${snapshot.title}”`);
    }, [activeChatId, backgroundMode, chatSessions, createSnapshot, getDocumentNodes, message, projectId, showImageInfo]);

    const openVersionCompare = useCallback(() => {
        const available = nodesRef.current.filter((node) => node.type === CanvasNodeType.Image && Boolean(node.metadata?.content));
        if (available.length < 2) {
            message.info("画布上至少需要两张图片才可以比较");
            return;
        }
        setVersionCompareOpen(true);
    }, [message]);

    const handleRestoreSnapshot = useCallback(
        (snapshot: CanvasProjectSnapshot) => {
            modal.confirm({
                title: "恢复画布快照？",
                content: `当前画布会恢复到“${snapshot.title}”保存时的状态，之后的修改仍可通过撤销返回。`,
                okText: "恢复",
                cancelText: "取消",
                onOk: async () => {
                    if (!toolSessionRef.current.active || toolSessionRef.current.projectId !== projectId) return;
                    const saved = useCanvasStore.getState().openProject(projectId)?.snapshots.find((item) => item.id === snapshot.id);
                    if (!saved || !canPersistCanvas() || !(await protectEdits("恢复快照前")) || !canPersistCanvas()) return;
                    const current = createHistoryEntry();
                    const before = { ...current, ...canvasDocumentDuringUploads(current.nodes, current.connections, pendingImageUploadsRef.current), viewport: viewportRef.current };
                    invalidateGeneration();
                    imageSaver.retain([]);
                    setRunningNodeId(null);
                    const epoch = generationEpochRef.current;
                    const controller = new AbortController();
                    snapshotRestoreAbortRef.current = controller;
                    const isCurrent = () => !controller.signal.aborted && generationEpochRef.current === epoch && toolSessionRef.current.active;
                    setProjectLoaded(false);
                    try {
                        const [restoredNodes, restoredSessions] = await Promise.all([hydrateCanvasImages(resetInterruptedGeneration(saved.nodes)), hydrateAssistantImages(saved.chatSessions || [])]);
                        if (!isCurrent()) return;
                        if (!canPersistCanvas()) {
                            setProjectLoaded(true);
                            return;
                        }
                        const restored = restoreSnapshot(projectId, snapshot.id);
                        if (!restored) {
                            setProjectLoaded(true);
                            return;
                        }
                        cancelPendingImageUploads();
                        setNodes(restoredNodes);
                        setConnections(restored.connections);
                        setChatSessions(restoredSessions);
                        setActiveChatId(restored.activeChatId || null);
                        setBackgroundMode(restored.backgroundMode);
                        setShowImageInfo(restored.showImageInfo || false);
                        setViewport(restored.viewport);
                        lastSavedViewportRef.current = restored.viewport;
                        historyRef.current = { past: [...historyRef.current.past.slice(-49), before], future: [] };
                        const document = {
                            nodes: getDocumentNodes(restoredNodes),
                            connections: restored.connections,
                            chatSessions: restoredSessions,
                            activeChatId: restored.activeChatId || null,
                            backgroundMode: restored.backgroundMode,
                            showImageInfo: restored.showImageInfo || false,
                        };
                        lastHistoryRef.current = { ...document, viewport: restored.viewport };
                        lastSavedDocumentRef.current = document;
                        setHistoryState({ canUndo: true, canRedo: false });
                        setSelectedNodeIds(new Set());
                        setSelectedConnectionId(null);
                        setProjectLoaded(true);
                        restoredNodes.filter((node) => node.metadata?.status === NODE_STATUS_LOADING && !node.metadata.isBatchRoot && (node.metadata.jobId || node.metadata.imageSubmissionParent !== undefined)).forEach((node) => void resumeCanvasImageJob(node, controller.signal));
                        message.success(`已恢复“${restored.title}”`);
                    } catch (error) {
                        if (!isCurrent()) return;
                        message.error(userFacingErrorMessage(error, "快照未能恢复，请再试一次"));
                        setProjectLoaded(true);
                    }
                },
            });
        },
        [cancelPendingImageUploads, canPersistCanvas, protectEdits, createHistoryEntry, getDocumentNodes, imageSaver, invalidateGeneration, message, modal, projectId, restoreSnapshot, resumeCanvasImageJob],
    );

    const deleteCurrentProject = useCallback(() => {
        deleteProjects([projectId]);
        cleanupAssetImages();
        navigate("/canvas");
    }, [cleanupAssetImages, deleteProjects, navigate, projectId]);

    const exportCurrentProject = useCallback(async () => {
        const project = useCanvasStore.getState().projects.find((item) => item.id === projectId);
        if (!project) return message.error("未找到当前画布");
        const hide = message.loading("正在导出当前画布…", 0);
        try {
            const { exportCanvasProjects } = await import("@/lib/canvas/canvas-export");
            await exportCanvasProjects([project], project.title || "无限画布");
            message.success("已导出当前画布");
        } catch (error) {
            console.error(error);
            message.error(userFacingErrorMessage(error, "导出失败，请重试"));
        } finally {
            hide();
        }
    }, [message, projectId]);

    const handleCanvasMouseDown = useCallback(
        (event: ReactPointerEvent<HTMLDivElement>) => {
            setContextMenu(null);
            setNodeCreatePosition(null);
            if (referenceSelectionRef.current) return;
            if (pendingConnectionCreateRef.current) cancelPendingConnectionCreate();
            if (event.button !== 0) return;

            if (!event.ctrlKey && !event.metaKey) {
                setSelectionBox(null);
                setSelectedNodeIds(new Set());
                setSelectedConnectionId(null);
                return;
            }

            const world = screenToCanvas(event.clientX, event.clientY);
            const nextSelectionBox = {
                startWorldX: world.x,
                startWorldY: world.y,
                currentWorldX: world.x,
                currentWorldY: world.y,
                additive: event.shiftKey,
                initialSelectedNodeIds: event.shiftKey ? Array.from(selectedNodeIdsRef.current) : [],
            };
            selectionBoxRef.current = nextSelectionBox;
            setSelectionBox(nextSelectionBox);
            if (!event.shiftKey) {
                setSelectedNodeIds(new Set());
            }

            setSelectedConnectionId(null);
        },
        [cancelPendingConnectionCreate, screenToCanvas],
    );

    // 仅处理「选中」的纯逻辑,供 body 冒泡拖拽入口与外层 capture 入口共用。
    // 返回本次点击后的单选目标 id(多选/取消时为 null),用于同步工具条。
    const selectNodeByEvent = useCallback((event: Pick<ReactPointerEvent, "shiftKey" | "metaKey" | "ctrlKey">, nodeId: string) => {
        const nextSelected = new Set(selectedNodeIdsRef.current);
        if (event.shiftKey || event.metaKey || event.ctrlKey) {
            if (nextSelected.has(nodeId)) nextSelected.delete(nodeId);
            else nextSelected.add(nodeId);
        } else if (!nextSelected.has(nodeId)) {
            nextSelected.clear();
            nextSelected.add(nodeId);
        }
        setSelectedNodeIds(nextSelected);
        const soloId = nextSelected.size === 1 && nextSelected.has(nodeId) ? nodeId : null;
        setToolbarNodeId(soloId);
        return { nextSelected, soloId };
    }, []);

    // capture 阶段选中:点击节点内部任意元素(含吞掉 mousedown 的 textarea/iframe)都能选中并弹出工具条。
    // 只做选中,不启动拖拽 —— 拖拽仍由 body 的 onMouseDown(冒泡)负责,故编辑器内选词不会拖动节点。
    // capture 必先于同一次事件的 body 冒泡触发,故把算好的选中集暂存,供紧随其后的拖拽入口复用,避免二次选中(shift 反选被抵消)。
    const pendingSelectionRef = useRef<Set<string> | null>(null);
    const handleNodeSelectCapture = useCallback(
        (event: ReactPointerEvent, nodeId: string) => {
            if (event.button !== 0) return;
            const referenceTarget = referenceSelectionRef.current;
            if (referenceTarget) {
                event.preventDefault();
                event.stopPropagation();
                if (!toolSessionRef.current.canEdit) return;
                const source = nodesRef.current.find((node) => node.id === nodeId);
                const targetId = getNodeReferenceTargetId(referenceTarget, nodesRef.current, connectionsRef.current);
                if (!source || source.id === referenceTarget || source.id === targetId || !isCanvasReferenceNode(source, nodesRef.current)) return;
                const connection = normalizeConnection(source.id, targetId, nodesRef.current, "source");
                if (!connection) return;
                setConnections((prev) => prev.some((edge) => edge.fromNodeId === source.id && edge.toNodeId === targetId) ? prev : [...prev, { id: nanoid(), fromNodeId: source.id, toNodeId: targetId }]);
                return;
            }
            setContextMenu(null);
            setHoveredNodeId(null);
            setSelectedConnectionId(null);
            const { nextSelected } = selectNodeByEvent(event, nodeId);
            pendingSelectionRef.current = nextSelected;
        },
        [selectNodeByEvent],
    );

    const handleNodePointerDown = useCallback((event: ReactPointerEvent, nodeId: string) => {
        event.stopPropagation();
        if (referenceSelectionRef.current) return;
        // 选中已由 capture 阶段完成;这里只负责建立拖拽。若因故没走 capture,则兜底再选一次。
        const currentNodes = nodesRef.current;
        const nextSelected = pendingSelectionRef.current ?? selectNodeByEvent(event, nodeId).nextSelected;
        pendingSelectionRef.current = null;
        const dragIds = collectMovableCanvasNodeIds(currentNodes, nextSelected);
        if (!dragIds.size) return;
        dragRef.current = {
            isDraggingNode: true,
            hasMoved: false,
            startX: event.clientX,
            startY: event.clientY,
            initialSelectedNodes: new Map(currentNodes.filter((node) => dragIds.has(node.id)).map((node) => [node.id, { ...node.position }])),
        };
        nodeDraggingRef.current = true;
        setIsNodeDragging(true);
    }, []);

    const dragOffset = useCallback((x: number, y: number, alt: boolean) => {
        const drag = dragRef.current;
        const k = viewportRef.current.k;
        const dx = (x - drag.startX) / k, dy = (y - drag.startY) / k;
        if (alt || !drag.hasMoved || useConfigStore.getState().config.canvasSnapGuides === false) return { dx, dy, guides: [] };
        drag.align ??= prepareAlignment(nodesRef.current, drag.initialSelectedNodes);
        return drag.align(dx, dy, k);
    }, []);

    const finishNodeDrag = useCallback((clientX?: number, clientY?: number, alt = false) => {
        if (rafRef.current) {
            cancelAnimationFrame(rafRef.current);
            rafRef.current = null;
        }
        if (!dragRef.current.isDraggingNode) return;

        const wasClick = !dragRef.current.hasMoved && dragRef.current.initialSelectedNodes.size === 1;
        const clickedNodeId = dragRef.current.initialSelectedNodes.keys().next().value;
        setGuides([]);
        const initialPositions = dragRef.current.initialSelectedNodes;

        nodeDraggingRef.current = false;
        setIsNodeDragging(false);
        setDropTargetGroupId(null);
        if (dragRef.current.hasMoved && clientX != null && clientY != null) {
            const { dx, dy } = dragOffset(clientX, clientY, alt);
            const movedIds = new Set(initialPositions.keys());
            setNodes((prev) => {
                const moved = translateDraggedNodes(prev, initialPositions, dx, dy);
                const targetGroup = findGroupDropTarget(movedIds, moved);
                if (targetGroup) return snapNodesIntoGroup(movedIds, moved, targetGroup);
                return moved.map((node) => {
                    if (!movedIds.has(node.id) || node.type === CanvasNodeType.Group) return node;
                    const groupId = findContainingGroupId(node, moved);
                    if (node.metadata?.groupId === groupId) return node;
                    return { ...node, metadata: { ...node.metadata, groupId } };
                });
            });
        }

        dragRef.current.align = undefined;
        dragRef.current.isDraggingNode = false;
        dragRef.current.hasMoved = false;
        dragRef.current.initialSelectedNodes = new Map();
        if (wasClick && clickedNodeId) {
            const clickedNode = nodesRef.current.find((node) => node.id === clickedNodeId);
            const clickedDefinition = clickedNode ? getNodeDefinition(clickedNode.type) : undefined;
            if (clickedNode?.type === CanvasNodeType.Text) {
                setDialogNodeId((current) => (current === clickedNodeId ? current : null));
            } else if (clickedDefinition?.hidePanel) {
                // 纯展示型插件节点:单击只选中,不弹下方面板
                setDialogNodeId((current) => (current === clickedNodeId ? current : null));
            } else if (clickedNode?.type !== CanvasNodeType.Group) {
                setDialogNodeId(clickedNodeId);
                if (useConfigStore.getState().config.autoFocusOnSelect) {
                    if (autoFocusFrameRef.current) cancelAnimationFrame(autoFocusFrameRef.current);
                    autoFocusFrameRef.current = requestAnimationFrame(() => {
                        autoFocusFrameRef.current = null;
                        focusNodeRef.current(clickedNodeId);
                    });
                }
            }
        }
    }, [dragOffset]);

    const handleGlobalMouseMove = useCallback(
        (event: MouseEvent) => {
            if (dragRef.current.isDraggingNode) {
                const initialPositions = dragRef.current.initialSelectedNodes;
                if (Math.abs(event.clientX - dragRef.current.startX) > 3 || Math.abs(event.clientY - dragRef.current.startY) > 3) {
                    dragRef.current.hasMoved = true;
                }

                if (!dragRef.current.hasMoved) return;
                if (rafRef.current) cancelAnimationFrame(rafRef.current);
                rafRef.current = requestAnimationFrame(() => {
                    const { dx, dy, guides } = dragOffset(event.clientX, event.clientY, event.altKey);
                    setGuides(guides);
                    const movedIds = new Set(initialPositions.keys());
                    const currentNodes = nodesRef.current;
                    const previewNodes = translateDraggedNodes(currentNodes, initialPositions, dx, dy);
                    setDropTargetGroupId(findGroupDropTarget(movedIds, previewNodes)?.id || null);
                    setNodes((prev) => (prev === currentNodes ? previewNodes : translateDraggedNodes(prev, initialPositions, dx, dy)));
                    rafRef.current = null;
                });
                return;
            }

            if (connectingParamsRef.current && !pendingConnectionCreateRef.current) {
                const dropTarget = getConnectionDropTarget(event.clientX, event.clientY, connectingParamsRef.current);
                connectionTargetNodeIdRef.current = dropTarget.nodeId;
                setConnectionTargetNodeId(dropTarget.nodeId);
                setMouseWorld(screenToCanvas(event.clientX, event.clientY));
            }
        },
        [dragOffset, getConnectionDropTarget, screenToCanvas],
    );

    const handleGlobalPointerMove = useCallback(
        (event: PointerEvent) => {
            if (dragRef.current.isDraggingNode && event.pointerType !== "mouse") return handleGlobalMouseMove(event);
            const currentSelection = selectionBoxRef.current;
            if (!currentSelection) return;

            if (event.buttons === 0) {
                selectionBoxRef.current = null;
                setSelectionBox(null);
                return;
            }

            const world = screenToCanvas(event.clientX, event.clientY);
            const rectX = Math.min(currentSelection.startWorldX, world.x);
            const rectY = Math.min(currentSelection.startWorldY, world.y);
            const rectW = Math.abs(world.x - currentSelection.startWorldX);
            const rectH = Math.abs(world.y - currentSelection.startWorldY);
            const nextSelected = new Set<string>(currentSelection.additive ? currentSelection.initialSelectedNodeIds : []);

            nodesRef.current
                .filter((node) => !isHiddenBatchChild(node, nodesRef.current))
                .forEach((node) => {
                    const intersects = rectX < node.position.x + node.width && rectX + rectW > node.position.x && rectY < node.position.y + node.height && rectY + rectH > node.position.y;

                    if (intersects) nextSelected.add(node.id);
                });

            const nextSelectionBox = { ...currentSelection, currentWorldX: world.x, currentWorldY: world.y };
            selectionBoxRef.current = nextSelectionBox;
            setSelectionBox(nextSelectionBox);
            setSelectedNodeIds(nextSelected);
        },
        [handleGlobalMouseMove, screenToCanvas],
    );

    const handleGlobalMouseUp = useCallback(
        (event: MouseEvent) => {
            finishNodeDrag(event.clientX, event.clientY, event.altKey);

            selectionBoxRef.current = null;
            setSelectionBox(null);

            if (pendingConnectionCreateRef.current) return;

            const currentConnection = connectingParamsRef.current;
            if (currentConnection) {
                const dropTarget = getConnectionDropTarget(event.clientX, event.clientY, currentConnection);
                if (dropTarget.nodeId) {
                    connectNodes(currentConnection, dropTarget.nodeId);
                    setConnecting(null);
                } else if (dropTarget.isNearNode) {
                    setConnecting(null);
                } else {
                    setMouseWorld(screenToCanvas(event.clientX, event.clientY));
                    setPendingConnectionCreate({ connection: currentConnection, position: screenToCanvas(event.clientX, event.clientY) });
                }
            }
        },
        [connectNodes, finishNodeDrag, getConnectionDropTarget, screenToCanvas, setConnecting],
    );

    useEffect(() => {
        const handlePointerUp = (event: PointerEvent) => finishNodeDrag(event.clientX, event.clientY, event.altKey);
        const cancelNodeDrag = () => finishNodeDrag();
        window.addEventListener("mousemove", handleGlobalMouseMove);
        window.addEventListener("mouseup", handleGlobalMouseUp);
        window.addEventListener("pointerup", handlePointerUp);
        window.addEventListener("pointercancel", cancelNodeDrag);
        window.addEventListener("blur", cancelNodeDrag);
        window.addEventListener("pointermove", handleGlobalPointerMove);
        return () => {
            window.removeEventListener("mousemove", handleGlobalMouseMove);
            window.removeEventListener("mouseup", handleGlobalMouseUp);
            window.removeEventListener("pointerup", handlePointerUp);
            window.removeEventListener("pointercancel", cancelNodeDrag);
            window.removeEventListener("blur", cancelNodeDrag);
            window.removeEventListener("pointermove", handleGlobalPointerMove);
        };
    }, [finishNodeDrag, handleGlobalMouseMove, handleGlobalMouseUp, handleGlobalPointerMove]);

    useEffect(
        () => () => {
            if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
        },
        [],
    );

    const startPendingImageUpload = useCallback((nodeId: string, pending: PendingImageUpload) => {
        const previous = pendingImageUploadsRef.current.get(nodeId);
        if (previous) {
            previous.canceled = true;
            URL.revokeObjectURL(previous.previewUrl);
        }
        pendingImageUploadsRef.current.set(nodeId, pending);
        if (historyCommitTimerRef.current) {
            clearTimeout(historyCommitTimerRef.current);
            historyCommitTimerRef.current = null;
        }
    }, []);

    const persistPendingImageUpload = useCallback(async (file: File, nodeId: string, pending: PendingImageUpload) => {
        try {
            const meta = await readImageMeta(pending.previewUrl);
            if (pending.canceled || pendingImageUploadsRef.current.get(nodeId) !== pending) {
                URL.revokeObjectURL(pending.previewUrl);
                return false;
            }

            const previewSize = fitNodeSize(meta.width, meta.height);
            setNodes((current) =>
                current.map((node) =>
                    node.id === nodeId
                        ? {
                              ...node,
                              position: {
                                  x: node.position.x + node.width / 2 - previewSize.width / 2,
                                  y: node.position.y + node.height / 2 - previewSize.height / 2,
                              },
                              width: previewSize.width,
                              height: previewSize.height,
                              metadata: {
                                  ...node.metadata,
                                  naturalWidth: meta.width,
                                  naturalHeight: meta.height,
                                  mimeType: file.type || meta.mimeType,
                              },
                          }
                        : node,
                ),
            );

            const image = await uploadImage(file, {
                imageMeta: { width: meta.width, height: meta.height, mimeType: file.type || meta.mimeType },
                thumbnailMaxEdge: CANVAS_THUMBNAIL_MAX_EDGE,
                previewUrl: pending.previewUrl,
            });
            if (pending.canceled || pendingImageUploadsRef.current.get(nodeId) !== pending) {
                await deleteStoredImages([image.storageKey, image.thumbnailKey].filter((key): key is string => Boolean(key)));
                return false;
            }

            pendingImageUploadsRef.current.delete(nodeId);
            setNodes((current) =>
                current.map((node) =>
                    node.id === nodeId
                        ? {
                              ...node,
                              metadata: {
                                  ...node.metadata,
                                  ...imageMetadata(image),
                                  uploading: undefined,
                                  errorDetails: undefined,
                              },
                          }
                        : node,
                ),
            );
            return true;
        } catch (error) {
            if (pendingImageUploadsRef.current.get(nodeId) === pending) pendingImageUploadsRef.current.delete(nodeId);
            URL.revokeObjectURL(pending.previewUrl);
            if (pending.canceled) return false;

            setNodes((current) => {
                if (pending.previousNode) {
                    return current.map((node) =>
                        node.id === nodeId
                            ? {
                                  ...pending.previousNode!,
                                  position: node.position,
                              }
                            : node,
                    );
                }
                return current.filter((node) => node.id !== nodeId);
            });
            if (!pending.previousNode) setConnections((current) => current.filter((connection) => connection.fromNodeId !== nodeId && connection.toNodeId !== nodeId));
            if (!pending.previousNode) {
                setSelectedNodeIds((current) => {
                    const next = new Set(current);
                    next.delete(nodeId);
                    return next;
                });
                setDialogNodeId((current) => (current === nodeId ? null : current));
            }
            throw error;
        }
    }, []);

    const createImageFileNode = useCallback(
        async (file: File, position: Position) => {
            const previewUrl = URL.createObjectURL(file);
            const newNode = createPendingImageUploadNode(file, previewUrl, position);
            const pending: PendingImageUpload = { previewUrl, canceled: false };
            startPendingImageUpload(newNode.id, pending);

            setNodes((prev) => [...prev, newNode]);
            setSelectedNodeIds(new Set([newNode.id]));
            setSelectedConnectionId(null);

            if (await persistPendingImageUpload(file, newNode.id, pending)) setDialogNodeId(newNode.id);
        },
        [persistPendingImageUpload, startPendingImageUpload],
    );

    const createVideoFileNode = useCallback(async (file: File, position: Position) => {
        const video = await uploadMediaFile(file, "video");
        const size = fitNodeSize(video.width || 1280, video.height || 720, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
        const id = `video-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        setNodes((prev) => [
            ...prev,
            {
                id,
                type: CanvasNodeType.Video,
                title: file.name,
                position: { x: position.x - size.width / 2, y: position.y - size.height / 2 },
                width: size.width,
                height: size.height,
                metadata: videoMetadata(video),
            },
        ]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
        setDialogNodeId(id);
    }, []);

    const createAudioFileNode = useCallback(async (file: File, position: Position) => {
        const audio = await uploadMediaFile(file, "audio");
        const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
        const id = `audio-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        setNodes((prev) => [
            ...prev,
            {
                id,
                type: CanvasNodeType.Audio,
                title: file.name,
                position: { x: position.x - spec.width / 2, y: position.y - spec.height / 2 },
                width: spec.width,
                height: spec.height,
                metadata: audioMetadata(audio),
            },
        ]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
    }, []);

    const createMediaFileNode = useCallback(
        (file: File, position: Position) => (isAudioFile(file) ? createAudioFileNode(file, position) : file.type.startsWith("video/") ? createVideoFileNode(file, position) : createImageFileNode(file, position)),
        [createAudioFileNode, createImageFileNode, createVideoFileNode],
    );

    const createMediaFileNodes = useCallback(
        async (files: File[], basePosition: Position) => {
            const stagger = 40;
            const results = await Promise.allSettled(files.map((file, index) => createMediaFileNode(file, { x: basePosition.x + index * stagger, y: basePosition.y + index * stagger })));
            const failed = results.filter((result) => result.status === "rejected").length;
            if (failed) message.warning(`${failed} 个文件添加失败，请检查格式或文件大小`);
        },
        [createMediaFileNode, message],
    );

    const createTextNodeFromClipboard = useCallback(
        (text: string) => {
            const trimmed = text.trim();
            if (!trimmed) return false;

            const node = {
                ...createCanvasNode(CanvasNodeType.Text, getCanvasCenter(), { content: trimmed, status: NODE_STATUS_SUCCESS }),
                title: trimmed.slice(0, 32) || "剪切板文本",
            };

            setNodes((prev) => [...prev, node]);
            setSelectedNodeIds(new Set([node.id]));
            setSelectedConnectionId(null);
            setContextMenu(null);
            setDialogNodeId(node.id);
            return true;
        },
        [getCanvasCenter],
    );

    const pasteSystemClipboard = useCallback(async () => {
        if (!navigator.clipboard) return;

        const items = await navigator.clipboard.read();
        const imageItem = items.find((item) => item.types.some((type) => type.startsWith("image/")));
        if (imageItem) {
            const imageType = imageItem.types.find((type) => type.startsWith("image/"));
            if (!imageType) return;
            const blob = await imageItem.getType(imageType);
            const file = new File([blob], "clipboard-image.png", { type: imageType });
            void createImageFileNode(file, getCanvasCenter()).catch((error) => message.warning(userFacingErrorMessage(error, "剪贴板图片未能添加，请检查图片格式或大小")));
            message.success("已从剪切板添加图片");
            return;
        }

        const text = await navigator.clipboard.readText();
        if (createTextNodeFromClipboard(text)) message.success("已从剪切板添加文本");
    }, [createImageFileNode, createTextNodeFromClipboard, getCanvasCenter, message]);

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.defaultPrevented || event.isComposing || Array.from(document.querySelectorAll(".ant-modal-wrap,[role='dialog']")).some((element) => element.getClientRects().length > 0)) return;
            const target = event.target instanceof Element ? event.target : null;
            if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement || target?.closest("[contenteditable='true'],[data-canvas-no-zoom],[data-canvas-shortcuts-ignore]"))
                return;

            const key = event.key.toLowerCase();
            const isModifierShortcut = event.metaKey || event.ctrlKey;
            const groupAction = canvasGroupShortcut(event);
            if (groupAction) {
                event.preventDefault();
                if (!toolSessionRef.current.canEdit) return;
                selectionGroupActionRef.current(groupAction === "ungroup");
                return;
            }

            if (isModifierShortcut && key === "c" && window.getSelection()?.toString()) return;

            if (isModifierShortcut && !event.altKey && key === "z") {
                event.preventDefault();
                if (event.shiftKey) redoCanvas();
                else undoCanvas();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "y") {
                event.preventDefault();
                redoCanvas();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "a") {
                event.preventDefault();
                setSelectedNodeIds(new Set(nodesRef.current.map((node) => node.id)));
                setSelectedConnectionId(null);
                setContextMenu(null);
                setSelectionBox(null);
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "c") {
                event.preventDefault();
                copySelectedNodes();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "v") {
                event.preventDefault();
                if (!pasteCopiedNodes()) void pasteSystemClipboard();
                return;
            }

            if (event.key === "Delete" || event.key === "Backspace") {
                if (selectedNodeIdsRef.current.size) {
                    deleteNodes(new Set(selectedNodeIdsRef.current));
                } else if (selectedConnectionId) {
                    deleteConnection(selectedConnectionId);
                }
            }

            if (event.key === "Escape") {
                setSelectedNodeIds(new Set());
                setSelectedConnectionId(null);
                setContextMenu(null);
                setNodeCreatePosition(null);
                setSelectionBox(null);
                setConnecting(null);
                setHoveredNodeId(null);
                setToolbarNodeId(null);
                setDialogNodeId(null);
                setEditingNodeId(null);
                setInfoNodeId(null);
                setCropNodeId(null);
                setMaskEditNodeId(null);
                setPendingConnectionCreate(null);
            }
        };

        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [copySelectedNodes, deleteConnection, deleteNodes, pasteCopiedNodes, pasteSystemClipboard, redoCanvas, selectedConnectionId, setConnecting, undoCanvas]);

    const handleConnectStart = useCallback(
        (event: ReactPointerEvent, nodeId: string, handleType: "source" | "target") => {
            event.stopPropagation();
            setMouseWorld(screenToCanvas(event.clientX, event.clientY));
            setConnecting({ nodeId, handleType });
            connectionTargetNodeIdRef.current = null;
            setConnectionTargetNodeId(null);
            setSelectedConnectionId(null);
        },
        [screenToCanvas, setConnecting],
    );

    const handleNodeResize = useCallback((nodeId: string, width: number, height: number, position?: Position) => {
        if (nodesRef.current.find((node) => node.id === nodeId)?.metadata?.locked) return;
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, width, height, position: position || node.position } : node)));
    }, []);

    const handleNodeResizeStart = useCallback(() => setIsNodeResizing(true), []);
    const handleNodeResizeEnd = useCallback(() => setIsNodeResizing(false), []);

    const toggleNodeFreeResize = useCallback((nodeId: string) => {
        setNodes((prev) =>
            prev.map((node) => {
                if (node.id !== nodeId) return node;
                const freeResize = !node.metadata?.freeResize;
                if (freeResize || node.type !== CanvasNodeType.Image) return { ...node, metadata: { ...node.metadata, freeResize } };
                const ratio = (node.metadata?.naturalWidth || node.width) / (node.metadata?.naturalHeight || node.height || 1);
                const height = node.width / ratio;
                return { ...node, height, position: { x: node.position.x, y: node.position.y + node.height / 2 - height / 2 }, metadata: { ...node.metadata, freeResize } };
            }),
        );
    }, []);

    const toggleSelectedNodeFlag = useCallback((flag: "locked" | "hidden") => {
        const selectedIds = selectedNodeIdsRef.current;
        if (!selectedIds.size) return;
        const selected = nodesRef.current.filter((node) => selectedIds.has(node.id));
        const nextValue = !selected.every((node) => Boolean(node.metadata?.[flag]));
        setNodes((prev) => prev.map((node) => (selectedIds.has(node.id) ? { ...node, metadata: { ...node.metadata, [flag]: nextValue } } : node)));
    }, []);

    const alignSelectedNodes = useCallback((mode: "left" | "center" | "right" | "top" | "middle" | "bottom" | "horizontal" | "vertical" | "grid") => {
        const selectedIds = selectedNodeIdsRef.current;
        const selected = nodesRef.current.filter((node) => selectedIds.has(node.id) && !node.metadata?.locked);
        if (selected.length < 2 && mode !== "grid") return;
        edgeFlow.current?.pause();
        const bounds = selected.reduce(
            (acc, node) => ({
                left: Math.min(acc.left, node.position.x),
                top: Math.min(acc.top, node.position.y),
                right: Math.max(acc.right, node.position.x + node.width),
                bottom: Math.max(acc.bottom, node.position.y + node.height),
            }),
            { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity },
        );
        const sortedX = [...selected].sort((left, right) => left.position.x - right.position.x);
        const sortedY = [...selected].sort((left, right) => left.position.y - right.position.y);
        setNodes((prev) =>
            prev.map((node) => {
                if (!selectedIds.has(node.id) || node.metadata?.locked) return node;
                let x = node.position.x;
                let y = node.position.y;
                if (mode === "left") x = bounds.left;
                if (mode === "center") x = (bounds.left + bounds.right - node.width) / 2;
                if (mode === "right") x = bounds.right - node.width;
                if (mode === "top") y = bounds.top;
                if (mode === "middle") y = (bounds.top + bounds.bottom - node.height) / 2;
                if (mode === "bottom") y = bounds.bottom - node.height;
                if (mode === "horizontal" && sortedX.length > 2) {
                    const index = sortedX.findIndex((item) => item.id === node.id);
                    const totalWidth = sortedX.reduce((sum, item) => sum + item.width, 0);
                    const gap = (bounds.right - bounds.left - totalWidth) / (sortedX.length - 1);
                    x = sortedX.slice(0, index).reduce((sum, item) => sum + item.width + gap, bounds.left);
                }
                if (mode === "vertical" && sortedY.length > 2) {
                    const index = sortedY.findIndex((item) => item.id === node.id);
                    const totalHeight = sortedY.reduce((sum, item) => sum + item.height, 0);
                    const gap = (bounds.bottom - bounds.top - totalHeight) / (sortedY.length - 1);
                    y = sortedY.slice(0, index).reduce((sum, item) => sum + item.height + gap, bounds.top);
                }
                if (mode === "grid") {
                    x = Math.round(x / 16) * 16;
                    y = Math.round(y / 16) * 16;
                }
                return { ...node, position: { x, y } };
            }),
        );
    }, []);

    const handleNodeContentChange = useCallback((nodeId: string, content: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, content } } : node)));
    }, []);

    const handleNodeTitleChange = useCallback((nodeId: string, title: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, title } : node)));
    }, []);

    const toggleBatchExpanded = useCallback((nodeId: string) => {
        const isExpanded = Boolean(nodesRef.current.find((node) => node.id === nodeId)?.metadata?.imageBatchExpanded);
        if (isExpanded) {
            setCollapsingBatchIds((prev) => new Set(prev).add(nodeId));
            window.setTimeout(() => {
                setCollapsingBatchIds((prev) => {
                    const next = new Set(prev);
                    next.delete(nodeId);
                    return next;
                });
            }, 320);
        } else {
            setOpeningBatchIds((prev) => new Set(prev).add(nodeId));
            window.setTimeout(() => {
                setOpeningBatchIds((prev) => {
                    const next = new Set(prev);
                    next.delete(nodeId);
                    return next;
                });
            }, 260);
        }
        setNodes((prev) =>
            prev.map((node) => {
                if (node.id !== nodeId) return node;
                return { ...node, metadata: { ...node.metadata, imageBatchExpanded: !node.metadata?.imageBatchExpanded } };
            }),
        );
    }, []);

    const setBatchPrimary = useCallback((child: CanvasNodeData) => {
        const rootId = child.metadata?.batchRootId;
        const childMetadata = child.metadata;
        if (!rootId || !childMetadata?.content) return;
        const variantGroupId = childMetadata.variantGroupId || rootId;
        setNodes((prev) =>
            prev.map((node) => {
                if (node.id === rootId) {
                    return {
                        ...node,
                        width: child.width,
                        height: child.height,
                        metadata: {
                            ...node.metadata,
                            ...canvasImageResourceMetadata(childMetadata),
                            primaryImageId: child.id,
                            naturalWidth: childMetadata.naturalWidth,
                            naturalHeight: childMetadata.naturalHeight,
                            freeResize: childMetadata.freeResize,
                        },
                    };
                }
                if (node.type !== CanvasNodeType.Image || node.metadata?.variantGroupId !== variantGroupId) return node;
                return { ...node, metadata: { ...node.metadata, isPrimaryVersion: node.id === child.id } };
            }),
        );
    }, []);

    const openTextEditor = useCallback((node: CanvasNodeData) => {
        if (node.type !== CanvasNodeType.Text) return;
        setSelectedNodeIds(new Set([node.id]));
        setSelectedConnectionId(null);
        setDialogNodeId(node.id);
        setEditingNodeId(node.id);
        setEditRequestNonce((value) => value + 1);
    }, []);

    const handleNodePromptChange = useCallback((nodeId: string, prompt: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, prompt } } : node)));
    }, []);

    const handleConfigNodeChange = useCallback((nodeId: string, patch: Partial<CanvasNodeData["metadata"]>) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? applyNodeConfigPatch(node, patch) : node)));
    }, []);

    const downloadNodeImage = useCallback(
        async (node: CanvasNodeData) => {
            if ((node.type !== CanvasNodeType.Image && node.type !== CanvasNodeType.Video && node.type !== CanvasNodeType.Audio) || !node.metadata?.content) return;
            try {
                const { saveAs } = await import("file-saver");
                saveAs(
                    node.metadata.content,
                    `canvas-${node.type}-${node.id}.${node.type === CanvasNodeType.Video ? "mp4" : node.type === CanvasNodeType.Audio ? audioExtension(node.metadata.mimeType) : imageExtension(node.metadata.mimeType || node.metadata.content)}`,
                );
            } catch {
                message.error("暂时无法下载，请刷新后再试");
            }
        },
        [message],
    );

    const saveNodeAsset = useCallback(
        async (node: CanvasNodeData) => {
            try {
                let id: string;
                if (node.type === CanvasNodeType.Text) {
                    const content = node.metadata?.content?.trim();
                    if (!content) return message.error("没有可保存的文本");
                    id = addAsset({ kind: "text", title: node.metadata?.prompt?.slice(0, 24) || "画布文本", coverUrl: "", tags: [], source: "Canvas", data: { content }, metadata: { source: "canvas", nodeId: node.id } });
                } else if (node.type === CanvasNodeType.Video) {
                    if (!node.metadata?.content) return message.error("没有可保存的视频");
                    id = addAsset({
                        kind: "video",
                        title: node.metadata?.prompt?.slice(0, 24) || "画布视频",
                        coverUrl: "",
                        tags: [],
                        source: "Canvas",
                        data: { url: node.metadata.content, storageKey: node.metadata.storageKey, width: node.width, height: node.height, bytes: node.metadata.bytes || 0, mimeType: node.metadata.mimeType || "video/mp4" },
                        metadata: { source: "canvas", nodeId: node.id, prompt: node.metadata?.prompt },
                    });
                } else {
                    if (!node.metadata?.content) return message.error("没有可保存的图片");
                    const dataUrl = node.metadata.storageKey ? "" : node.metadata.content;
                    id = addAsset({
                        kind: "image",
                        title: node.metadata?.prompt?.slice(0, 24) || "画布图片",
                        coverUrl: node.metadata.thumbnailUrl || node.metadata.content,
                        tags: [],
                        source: "Canvas",
                        data: {
                            dataUrl,
                            storageKey: node.metadata.storageKey,
                            thumbnailKey: node.metadata.thumbnailKey,
                            thumbnailUrl: node.metadata.thumbnailUrl,
                            width: node.metadata.naturalWidth || node.width,
                            height: node.metadata.naturalHeight || node.height,
                            bytes: node.metadata.bytes || getDataUrlByteSize(dataUrl),
                            mimeType: node.metadata.mimeType || "image/png",
                        },
                        metadata: { source: "canvas", nodeId: node.id, prompt: node.metadata?.prompt },
                    });
                }
                const status = await useAssetStore.getState().waitForAssetLocalSave(id);
                message.open({ type: status === "failed" ? "warning" : status === "pending" ? "info" : "success", content: assetSaveMessage(status) });
            } catch (error) {
                message.error(userFacingErrorMessage(error, "素材未能入藏，请再试一次"));
            }
        },
        [addAsset, message],
    );

    const createImageReversePromptNodes = useCallback(
        (node: CanvasNodeData) => {
            if (node.type !== CanvasNodeType.Image || !node.metadata?.content) {
                message.warning("图片节点为空，无法反推提示词");
                return;
            }

            const gap = 96;
            const textSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Text];
            const configSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Config];
            const centerY = node.position.y + node.height / 2;
            const textNode = {
                ...createCanvasNode(CanvasNodeType.Text, { x: node.position.x + node.width + gap + textSpec.width / 2, y: centerY }, { content: IMAGE_PROMPT_REVERSE_PRESET, prompt: IMAGE_PROMPT_REVERSE_PRESET, status: NODE_STATUS_SUCCESS, fontSize: 14 }),
                title: "反推提示词",
            };
            const configNode = {
                ...createCanvasNode(
                    CanvasNodeType.Config,
                    { x: textNode.position.x + textNode.width + gap + configSpec.width / 2, y: centerY },
                    {
                        generationMode: "text",
                        model: effectiveConfig.textModel || effectiveConfig.model || defaultConfig.textModel,
                        count: 1,
                        textCount: 1,
                        composerContent: `参考图片：@[node:${node.id}]\n任务说明：@[node:${textNode.id}]`,
                    },
                ),
                title: "反推提示词配置",
            };

            setNodes((prev) => [...prev, textNode, configNode]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: configNode.id }, { id: nanoid(), fromNodeId: textNode.id, toNodeId: configNode.id }]);
            setSelectedNodeIds(new Set([configNode.id]));
            setSelectedConnectionId(null);
            setDialogNodeId(configNode.id);
            setContextMenu(null);
        },
        [effectiveConfig.model, effectiveConfig.textModel, message],
    );

    const cropImageNode = useCallback(
        async (node: CanvasNodeData, crop: CanvasImageCropRect) => {
            if (!node.metadata?.content) return;
            setCropNodeId(null);
            const messageKey = `crop-image-${node.id}`;
            message.open({ key: messageKey, type: "loading", content: "正在裁剪并保存图片...", duration: 0 });
            try {
                const { cropImageBlob } = await import("@/lib/canvas/canvas-image-data");
                const cropped = await cropImageBlob(node.metadata.content, crop);
                const image = await uploadImage(cropped.blob, { imageMeta: { width: cropped.width, height: cropped.height } });
                const width = Math.min(node.width, Math.max(220, image.width));
                const childId = nanoid();
                const child: CanvasNodeData = {
                    id: childId,
                    type: CanvasNodeType.Image,
                    title: "Cropped Image",
                    position: { x: node.position.x + node.width + 96, y: node.position.y },
                    width,
                    height: width * (image.height / image.width),
                    metadata: {
                        ...imageMetadata(image),
                        prompt: node.metadata?.prompt,
                    },
                };
                setNodes((prev) => [...prev, child]);
                setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
                setSelectedNodeIds(new Set([childId]));
                setDialogNodeId(childId);
                message.success({ key: messageKey, content: "裁剪图片已保存" });
            } catch (error) {
                message.error({ key: messageKey, content: userFacingErrorMessage(error, "图片未能裁剪，请再试一次"), duration: 4 });
            }
        },
        [message],
    );

    const splitImageNode = useCallback(
        async (node: CanvasNodeData, params: CanvasImageSplitParams) => {
            if (!node.metadata?.content) return;
            setSplitNodeId(null);
            const epoch = generationEpochRef.current;
            const expectedUserId = toolSessionRef.current.userId;
            const messageKey = `split-image-${node.id}`;
            message.open({ key: messageKey, type: "loading", content: "正在切分并保存图片...", duration: 0 });
            try {
                const { buildSplitLayout, IMAGE_SPLIT_CONCURRENCY, splitImageBlobs } = await import("@/lib/canvas/canvas-image-data");
                const pieces = await splitImageBlobs(node.metadata.content, params);
                if (!toolSessionRef.current.active || generationEpochRef.current !== epoch || !nodesRef.current.some((item) => item.id === node.id)) {
                    message.destroy(messageKey);
                    return;
                }
                const gap = 16;
                const startX = node.position.x + node.width + 96;
                const startY = node.position.y;
                const layoutByCell = new Map(buildSplitLayout(pieces, node.width, node.height, gap).map((cell) => [`${cell.row}:${cell.column}`, cell]));
                const uploads: PendingImageUpload[] = pieces.map((piece) => ({ previewUrl: URL.createObjectURL(piece.blob), canceled: false }));
                const childNodes = pieces.map((piece, index) => {
                    const layout = layoutByCell.get(`${piece.row}:${piece.column}`) || { x: 0, y: 0, width: node.width, height: node.height };
                    return {
                        id: nanoid(),
                        type: CanvasNodeType.Image,
                        title: `${node.title || "图片"} ${piece.row + 1}-${piece.column + 1}`,
                        position: { x: startX + layout.x, y: startY + layout.y },
                        width: layout.width,
                        height: layout.height,
                        metadata: {
                            content: uploads[index].previewUrl,
                            uploading: true,
                            status: NODE_STATUS_SUCCESS,
                            naturalWidth: piece.width,
                            naturalHeight: piece.height,
                            bytes: piece.blob.size,
                            mimeType: piece.blob.type,
                            prompt: node.metadata?.prompt,
                        },
                    } satisfies CanvasNodeData;
                });
                const childConnections = childNodes.map((child) => ({ id: nanoid(), fromNodeId: node.id, toNodeId: child.id }));
                childNodes.forEach((child, index) => startPendingImageUpload(child.id, uploads[index]));
                setNodes((prev) => [...prev, ...childNodes]);
                setConnections((prev) => [...prev, ...childConnections]);
                setSelectedNodeIds(new Set(childNodes.map((child) => child.id)));
                setSelectedConnectionId(null);
                setDialogNodeId(null);

                const results = await settleWithConcurrency(pieces, IMAGE_SPLIT_CONCURRENCY, async (piece, index) => {
                    const pending = uploads[index];
                    if (pending.canceled) return;
                    return uploadImage(piece.blob, {
                        expectedUserId,
                        imageMeta: { width: piece.width, height: piece.height },
                        thumbnailMaxEdge: CANVAS_THUMBNAIL_MAX_EDGE,
                        previewUrl: pending.previewUrl,
                    });
                });
                const failed = results.find((result, index) => !uploads[index].canceled && result.status === "rejected");
                const images = new Map<string, UploadedImage>();
                const childIds = new Set<string>();
                const unused: string[] = [];
                results.forEach((result, index) => {
                    const id = childNodes[index].id;
                    const pending = uploads[index];
                    if (!pending.canceled) {
                        childIds.add(id);
                        pendingImageUploadsRef.current.delete(id);
                    }
                    if (failed) URL.revokeObjectURL(pending.previewUrl);
                    if (result.status !== "fulfilled" || !result.value) return;
                    if (failed || pending.canceled) {
                        unused.push(result.value.storageKey);
                        if (result.value.thumbnailKey) unused.push(result.value.thumbnailKey);
                    } else images.set(id, result.value);
                });
                if (unused.length) void deleteStoredImages(unused, expectedUserId).catch(() => undefined);
                if (!childIds.size) {
                    message.destroy(messageKey);
                    return;
                }
                if (failed?.status === "rejected") {
                    setNodes((prev) => prev.filter((item) => !childIds.has(item.id)));
                    setConnections((prev) => prev.filter((connection) => !childIds.has(connection.fromNodeId) && !childIds.has(connection.toNodeId)));
                    setSelectedNodeIds(new Set([node.id]));
                    throw failed.reason;
                }
                setNodes((prev) => prev.map((item) => {
                    const image = images.get(item.id);
                    return image ? { ...item, metadata: { ...item.metadata, ...imageMetadata(image), uploading: undefined, prompt: node.metadata?.prompt } } : item;
                }));
                message.success({ key: messageKey, content: `已切分为 ${images.size} 张图片` });
            } catch (error) {
                message.error({ key: messageKey, content: userFacingErrorMessage(error, "图片未能切分，请再试一次"), duration: 4 });
            }
        },
        [message, startPendingImageUpload],
    );

    const handleCanvasImageLoad = useCallback(
        (node: CanvasNodeData, image: HTMLImageElement) => {
            if (!needsCanvasImageThumbnail(node)) return;
            const storageKey = node.metadata!.storageKey!;
            const backfillKey = `${projectId}:${storageKey}`;
            if (canvasThumbnailBackfills.has(backfillKey)) return;
            canvasThumbnailBackfills.add(backfillKey);

            void (async () => {
                await waitForCanvasThumbnailIdle();
                if (!image.complete || !image.naturalWidth || !image.naturalHeight) return;
                if (!nodesRef.current.some((item) => item.metadata?.storageKey === storageKey && needsCanvasImageThumbnail(item))) return;

                const thumbnail = await createThumbnailFromImageElement(image, CANVAS_THUMBNAIL_MAX_EDGE);
                if (!thumbnail) return;
                const dimensions = fitImageWithinEdge(image.naturalWidth, image.naturalHeight, CANVAS_THUMBNAIL_MAX_EDGE);
                const stored = await uploadImage(thumbnail, { createThumbnail: false, dimensions });
                if (!nodesRef.current.some((item) => item.metadata?.storageKey === storageKey && needsCanvasImageThumbnail(item))) {
                    await deleteStoredImages([stored.storageKey]);
                    return;
                }

                setNodes((current) => current.map((item) => (item.metadata?.storageKey === storageKey && needsCanvasImageThumbnail(item) ? { ...item, metadata: { ...item.metadata, thumbnailKey: stored.storageKey, thumbnailUrl: stored.url } } : item)));
            })()
                .catch(() => undefined)
                .finally(() => canvasThumbnailBackfills.delete(backfillKey));
        },
        [projectId],
    );

    const maskEditImageNode = useCallback(
        async (node: CanvasNodeData, payload: CanvasImageMaskEditPayload) => {
            if (!node.metadata?.content) return;
            const sourceWidth = Math.max(1, Math.round(node.metadata.naturalWidth || node.width));
            const sourceHeight = Math.max(1, Math.round(node.metadata.naturalHeight || node.height));
            const generationConfig = { ...buildGenerationConfig(effectiveConfig, node, "image"), count: "1", size: `${sourceWidth}:${sourceHeight}` };
            if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return;
            }
            const userPrompt = payload.prompt.trim();
            const prompt = `只修改蒙版透明区域，其他区域保持不变。${userPrompt}`;
            const childId = nanoid();
            const source = { id: node.id, name: `${node.title || node.id}.png`, type: node.metadata.mimeType || "image/png", dataUrl: node.metadata.content, storageKey: node.metadata.storageKey };
            const generationMetadata = {
                ...buildImageGenerationMetadata("edit", generationConfig, 1, [source]),
                derivedFromNodeId: node.id,
                variantGroupId: node.metadata?.variantGroupId || node.id,
                versionLabel: "局部变体",
            };
            const generationStartedAt = Date.now();
            setMaskEditNodeId(null);
            setRunningNodeId(childId);
            setNodes((prev) => [
                ...prev,
                {
                    id: childId,
                    type: CanvasNodeType.Image,
                    title: userPrompt.slice(0, 32) || "局部编辑结果",
                    position: { x: node.position.x + node.width + 96, y: node.position.y },
                    width: node.width,
                    height: node.height,
                    metadata: { prompt, status: NODE_STATUS_LOADING, generationStartedAt, ...generationMetadata },
                },
            ]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
            setSelectedNodeIds(new Set([childId]));
            setSelectedConnectionId(null);
            setDialogNodeId(childId);
            const controller = startGenerationRequest(childId, node.id, childId);
            try {
                const image = await requestEdit(generationConfig, prompt, [source], { id: `${node.id}-mask`, name: "mask.png", type: "image/png", dataUrl: payload.maskDataUrl }, imageRequestOptions(childId, controller, generationConfig)).then((items) => items[0]);
                if (!isCurrentGeneration(controller)) return;
                const uploaded = await imageSaver.prepare(image, generationConfig.imageOutputFormat);
                const size = fitNodeSize(uploaded.width, uploaded.height, node.width, node.height);
                setGenerationNodes(controller, (prev) => prev.map((item) => (item.id === childId ? { ...item, width: size.width, height: size.height, metadata: { ...item.metadata, ...imageMetadata(uploaded), prompt, ...generationMetadata } } : item)));
            } catch (error) {
                if (!isCurrentGeneration(controller) || isGenerationCanceled(error)) return;
                const errorDetails = friendlyErrorMessage(error);
                message.error({ content: <GenerationFailureToast feedback={generationFailureFeedback(errorDetails, { isDouEmperor })} />, duration: 2 });
                setGenerationNodes(controller, (prev) => prev.map((item) => (item.id === childId ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item)));
            } finally {
                finishGenerationRequest(childId, controller);
                if (isCurrentGeneration(controller)) setRunningNodeId(null);
            }
        },
        [effectiveConfig, imageRequestOptions, imageSaver, isCurrentGeneration, setGenerationNodes, finishGenerationRequest, isAiConfigReady, isDouEmperor, message, openConfigDialog, startGenerationRequest],
    );

    const upscaleImageNode = useCallback(
        async (node: CanvasNodeData, params: CanvasImageUpscaleParams) => {
            if (!node.metadata?.content) return;
            setUpscaleNodeId(null);
            const messageKey = `upscale-image-${node.id}`;
            message.open({ key: messageKey, type: "loading", content: "正在放大并保存图片...", duration: 0 });
            try {
                const { upscaleImageBlob } = await import("@/lib/canvas/canvas-image-data");
                const upscaled = await upscaleImageBlob(node.metadata.content, params);
                const image = await uploadImage(upscaled.blob, { imageMeta: { width: upscaled.width, height: upscaled.height } });
                const size = fitNodeSize(image.width, image.height);
                const childId = nanoid();
                const child: CanvasNodeData = {
                    id: childId,
                    type: CanvasNodeType.Image,
                    title: "Upscaled Image",
                    position: { x: node.position.x + node.width + 96, y: node.position.y },
                    width: size.width,
                    height: size.height,
                    metadata: {
                        ...imageMetadata(image),
                        prompt: node.metadata?.prompt,
                    },
                };
                setNodes((prev) => [...prev, child]);
                setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
                setSelectedNodeIds(new Set([childId]));
                setDialogNodeId(childId);
                message.success({ key: messageKey, content: "放大图片已保存" });
            } catch (error) {
                message.error({ key: messageKey, content: userFacingErrorMessage(error, "图片未能放大，请再试一次"), duration: 4 });
            }
        },
        [message],
    );

    const generateAngleNode = useCallback(
        async (node: CanvasNodeData, params: CanvasImageAngleParams) => {
            if (!node.metadata?.content) return;
            const generationConfig = { ...buildGenerationConfig(effectiveConfig, node, "image"), count: "1" };
            if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return;
            }
            if (resolveImageModelSettings(generationConfig, generationConfig.model).capabilities.maxReferences < 1) {
                message.warning("当前模型不支持参考图编辑，请在洞府中切换支持图生图的模型");
                return;
            }
            const childId = nanoid();
            const imageConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
            const title = buildAngleLabel(params);
            const prompt = buildAnglePrompt(params);
            const generationMetadata = {
                ...buildImageGenerationMetadata("edit", generationConfig, 1, [{ id: node.id, name: `${node.title || node.id}.png`, type: node.metadata.mimeType || "image/png", dataUrl: node.metadata.content, storageKey: node.metadata.storageKey }]),
                derivedFromNodeId: node.id,
                variantGroupId: node.metadata?.variantGroupId || node.id,
                versionLabel: "角度变体",
            };
            const generationStartedAt = Date.now();
            setAngleNodeId(null);
            setRunningNodeId(childId);
            setNodes((prev) => [
                ...prev,
                {
                    id: childId,
                    type: CanvasNodeType.Image,
                    title,
                    position: { x: node.position.x + node.width + 96, y: node.position.y },
                    width: imageConfig.width,
                    height: imageConfig.height,
                    metadata: { prompt, status: NODE_STATUS_LOADING, generationStartedAt, ...generationMetadata },
                },
            ]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
            setSelectedNodeIds(new Set([childId]));
            setDialogNodeId(childId);
            const controller = startGenerationRequest(childId, node.id, childId);
            try {
                const image = await requestEdit(
                    generationConfig,
                    prompt,
                    [{ id: node.id, name: `${node.title || node.id}.png`, type: node.metadata.mimeType || "image/png", dataUrl: node.metadata.content, storageKey: node.metadata.storageKey }],
                    undefined,
                    imageRequestOptions(childId, controller, generationConfig),
                ).then((items) => items[0]);
                if (!isCurrentGeneration(controller)) return;
                const uploaded = await imageSaver.prepare(image, generationConfig.imageOutputFormat);
                const size = fitNodeSize(uploaded.width, uploaded.height, imageConfig.width, imageConfig.height);
                setGenerationNodes(controller, (prev) => prev.map((item) => (item.id === childId ? { ...item, width: size.width, height: size.height, metadata: { ...item.metadata, ...imageMetadata(uploaded), prompt, ...generationMetadata } } : item)));
            } catch (error) {
                if (!isCurrentGeneration(controller) || isGenerationCanceled(error)) return;
                const errorDetails = friendlyErrorMessage(error);
                message.error({ content: <GenerationFailureToast feedback={generationFailureFeedback(errorDetails, { isDouEmperor })} />, duration: 2 });
                setGenerationNodes(controller, (prev) => prev.map((item) => (item.id === childId ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item)));
            } finally {
                finishGenerationRequest(childId, controller);
                if (isCurrentGeneration(controller)) setRunningNodeId(null);
            }
        },
        [effectiveConfig, imageRequestOptions, imageSaver, isCurrentGeneration, setGenerationNodes, finishGenerationRequest, isDouEmperor, message, openConfigDialog, startGenerationRequest],
    );

    const generateLightingNode = useCallback(
        async (node: CanvasNodeData, params: CanvasImageLightingParams) => {
            if (!node.metadata?.content) return;
            const generationConfig = { ...buildGenerationConfig(effectiveConfig, node, "image"), count: "1" };
            if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return;
            }
            const { capabilities } = resolveImageModelSettings(generationConfig, generationConfig.model);
            if (capabilities.maxReferences < 1) {
                message.warning("当前模型不支持参考图编辑，请在洞府中切换支持图生图的模型");
                return;
            }

            const childId = nanoid();
            const imageConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
            const title = buildLightingLabel(params);
            const prompt = buildLightingPrompt(params);
            const reference = { id: node.id, name: `${node.title || node.id}.png`, type: node.metadata.mimeType || "image/png", dataUrl: node.metadata.content, storageKey: node.metadata.storageKey };
            const generationMetadata = {
                ...buildImageGenerationMetadata("edit", generationConfig, 1, [reference]),
                derivedFromNodeId: node.id,
                variantGroupId: node.metadata?.variantGroupId || node.id,
                versionLabel: "打光变体",
            };
            const generationStartedAt = Date.now();
            setLightingNodeId(null);
            setRunningNodeId(childId);
            setNodes((prev) => [
                ...prev,
                {
                    id: childId,
                    type: CanvasNodeType.Image,
                    title,
                    position: { x: node.position.x + node.width + 96, y: node.position.y },
                    width: imageConfig.width,
                    height: imageConfig.height,
                    metadata: { prompt, status: NODE_STATUS_LOADING, generationStartedAt, ...generationMetadata },
                },
            ]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
            setSelectedNodeIds(new Set([childId]));
            setDialogNodeId(childId);
            const controller = startGenerationRequest(childId, node.id, childId);
            try {
                const image = await requestEdit(generationConfig, prompt, [reference], undefined, imageRequestOptions(childId, controller, generationConfig)).then((items) => items[0]);
                if (!isCurrentGeneration(controller)) return;
                const uploaded = await imageSaver.prepare(image, generationConfig.imageOutputFormat);
                const size = fitNodeSize(uploaded.width, uploaded.height, imageConfig.width, imageConfig.height);
                setGenerationNodes(controller, (prev) => prev.map((item) => (item.id === childId ? { ...item, width: size.width, height: size.height, metadata: { ...item.metadata, ...imageMetadata(uploaded), prompt, ...generationMetadata } } : item)));
            } catch (error) {
                if (!isCurrentGeneration(controller) || isGenerationCanceled(error)) return;
                const errorDetails = friendlyErrorMessage(error);
                message.error({ content: <GenerationFailureToast feedback={generationFailureFeedback(errorDetails, { isDouEmperor })} />, duration: 2 });
                setGenerationNodes(controller, (prev) => prev.map((item) => (item.id === childId ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item)));
            } finally {
                finishGenerationRequest(childId, controller);
                if (isCurrentGeneration(controller)) setRunningNodeId(null);
            }
        },
        [effectiveConfig, imageRequestOptions, imageSaver, isCurrentGeneration, setGenerationNodes, finishGenerationRequest, isDouEmperor, message, openConfigDialog, startGenerationRequest],
    );

    const handleFontSizeChange = useCallback((nodeId: string, fontSize: number) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, fontSize } } : node)));
    }, []);

    const handleUploadRequest = useCallback((nodeId?: string, position?: Position) => {
        uploadTargetRef.current = { nodeId, position };
        imageInputRef.current?.click();
    }, []);

    const handleImageInputChange = useCallback(
        async (event: ReactChangeEvent<HTMLInputElement>) => {
            const files = Array.from(event.target.files || [], normalizeMediaFile).filter((file) => file.type.startsWith("image/") || file.type.startsWith("video/") || isAudioFile(file));
            const file = files[0];
            const target = uploadTargetRef.current;
            if (!file) {
                uploadTargetRef.current = null;
                event.target.value = "";
                return;
            }

            try {
                if (target?.nodeId) {
                    const targetNode = nodesRef.current.find((node) => node.id === target.nodeId);
                    const adjacentPosition =
                        target.position ||
                        (targetNode
                            ? { x: targetNode.position.x + targetNode.width + 40, y: targetNode.position.y + targetNode.height / 2 }
                            : screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2));
                    try {
                        if (isAudioFile(file)) {
                            const audio = await uploadMediaFile(file, "audio");
                            const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                            setNodes((prev) =>
                                prev.map((node) =>
                                    node.id === target.nodeId
                                        ? {
                                              ...node,
                                              type: CanvasNodeType.Audio,
                                              title: file.name,
                                              position: { x: node.position.x + node.width / 2 - spec.width / 2, y: node.position.y + node.height / 2 - spec.height / 2 },
                                              width: spec.width,
                                              height: spec.height,
                                              metadata: { ...node.metadata, ...audioMetadata(audio), errorDetails: undefined },
                                          }
                                        : node,
                                ),
                            );
                            setSelectedNodeIds(new Set([target.nodeId]));
                            setSelectedConnectionId(null);
                        } else if (file.type.startsWith("video/")) {
                            const video = await uploadMediaFile(file, "video");
                            const nextSize = fitNodeSize(video.width || 1280, video.height || 720, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                            setNodes((prev) =>
                                prev.map((node) =>
                                    node.id === target.nodeId
                                        ? {
                                              ...node,
                                              type: CanvasNodeType.Video,
                                              title: file.name,
                                              position: { x: node.position.x + node.width / 2 - nextSize.width / 2, y: node.position.y + node.height / 2 - nextSize.height / 2 },
                                              width: nextSize.width,
                                              height: nextSize.height,
                                              metadata: { ...node.metadata, ...videoMetadata(video), errorDetails: undefined },
                                          }
                                        : node,
                                ),
                            );
                            setSelectedNodeIds(new Set([target.nodeId]));
                            setSelectedConnectionId(null);
                            setDialogNodeId(target.nodeId);
                        } else {
                            if (!targetNode) throw new Error("目标节点不存在");
                            const previewUrl = URL.createObjectURL(file);
                            const previousPending = pendingImageUploadsRef.current.get(target.nodeId);
                            const pending: PendingImageUpload = {
                                previewUrl,
                                canceled: false,
                                previousNode: previousPending ? previousPending.previousNode : targetNode,
                            };
                            const pendingMetadata = createPendingImageUploadNode(file, previewUrl, {
                                x: targetNode.position.x + targetNode.width / 2,
                                y: targetNode.position.y + targetNode.height / 2,
                            }).metadata;
                            startPendingImageUpload(target.nodeId, pending);
                            setNodes((prev) =>
                                prev.map((node) =>
                                    node.id === target.nodeId
                                        ? {
                                              ...node,
                                              type: CanvasNodeType.Image,
                                              title: file.name,
                                              metadata: {
                                                  ...node.metadata,
                                                  ...pendingMetadata,
                                                  storageKey: undefined,
                                                  errorDetails: undefined,
                                                  freeResize: false,
                                                  isBatchRoot: undefined,
                                                  batchRootId: undefined,
                                                  batchChildIds: undefined,
                                                  batchUsesReferenceImages: undefined,
                                                  generationType: undefined,
                                                  model: undefined,
                                                  reasoningEffort: undefined,
                                                  size: undefined,
                                                  quality: undefined,
                                                  imageQuality: undefined,
                                                  imageOutputFormat: undefined,
                                                  count: undefined,
                                                  references: undefined,
                                                  primaryImageId: undefined,
                                                  imageBatchExpanded: undefined,
                                              },
                                          }
                                        : node,
                                ),
                            );
                            setSelectedNodeIds(new Set([target.nodeId]));
                            setSelectedConnectionId(null);
                            if (await persistPendingImageUpload(file, target.nodeId, pending)) setDialogNodeId(target.nodeId);
                        }
                    } catch (error) {
                        message.warning(`${file.name}：${userFacingErrorMessage(error, "未能添加，请检查格式或文件大小")}`);
                    }
                    if (files.length > 1) await createMediaFileNodes(files.slice(1), adjacentPosition);
                } else {
                    const position = target?.position || screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
                    await createMediaFileNodes(files, position);
                }
            } finally {
                uploadTargetRef.current = null;
                event.target.value = "";
            }
        },
        [createMediaFileNodes, message, persistPendingImageUpload, screenToCanvas, size.height, size.width, startPendingImageUpload],
    );

    const handleDrop = useCallback(
        (event: ReactDragEvent<HTMLDivElement>) => {
            event.preventDefault();
            const files = Array.from(event.dataTransfer.files, normalizeMediaFile).filter((item) => item.type.startsWith("image/") || item.type.startsWith("video/") || isAudioFile(item));
            if (!files.length) return;

            void createMediaFileNodes(files, screenToCanvas(event.clientX, event.clientY));
        },
        [createMediaFileNodes, screenToCanvas],
    );

    const startTitleEditing = useCallback(() => {
        setTitleDraft(currentProject?.title || "未命名画布");
        setTitleEditing(true);
    }, [currentProject?.title]);

    const finishTitleEditing = useCallback(() => {
        if (!canPersistCanvas()) return;
        const error = renameProject(projectId, titleDraft);
        if (error) {
            message.warning({ key: `canvas-title-${projectId}`, content: error });
            return;
        }
        setTitleEditing(false);
    }, [canPersistCanvas, message, projectId, renameProject, titleDraft]);

    const preventCanvasContextMenu = useCallback((event: ReactMouseEvent) => {
        if ((event.target as HTMLElement).closest("[data-node-id]")) return;
        event.preventDefault();
        setContextMenu(null);
    }, []);

    const handleGenerateNode = useCallback(
        async (nodeId: string, mode: CanvasNodeGenerationMode, prompt: string) => {
            const sourceNode = nodesRef.current.find((node) => node.id === nodeId);
            const generationConfig = buildGenerationConfig(effectiveConfig, sourceNode, mode);
            const issue = modelPreflight(generationConfig, generationConfig.model, mode);
            if (issue) {
                message.warning(issue);
                return;
            }
            if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return;
            }

            // 插件节点声明了 useBuiltinPanel.writeBackToSelf:复用内置面板生成,但结果写回节点自身。
            // 目前支持 image 模式(全景等展示型节点),前缀由 useBuiltinPanel.promptPrefix 指定。
            const builtinPanel = sourceNode ? getNodeDefinition(sourceNode.type)?.useBuiltinPanel : undefined;
            if (sourceNode && builtinPanel?.writeBackToSelf && builtinPanel.mode === "image") {
                const scene = prompt.trim();
                if (!scene) return;
                setRunningNodeId(nodeId);
                const controller = startGenerationRequest(nodeId, nodeId, nodeId);
                setGenerationNodes(controller, (prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, prompt: scene, status: NODE_STATUS_LOADING, generationStartedAt: Date.now(), errorDetails: undefined } } : node)));
                try {
                    const context = buildNodeGenerationContext(nodeId, nodesRef.current, connectionsRef.current, (builtinPanel.promptPrefix || "") + scene);
                    if (context.referenceImages.length > resolveImageModelSettings(generationConfig, generationConfig.model).capabilities.maxReferences) throw new Error("参考图片超过当前模型支持的数量，请减少后重试");
                    const { prompt: fullPrompt, referenceImages: refs } = await hydrateNodeGenerationContext(context);
                    if (!isCurrentGeneration(controller)) return;
                    const image = refs.length
                        ? await requestEdit({ ...generationConfig, count: "1" }, fullPrompt, refs, undefined, imageRequestOptions(nodeId, controller, generationConfig)).then((items) => items[0])
                        : await requestGeneration({ ...generationConfig, count: "1" }, fullPrompt, imageRequestOptions(nodeId, controller, generationConfig)).then((items) => items[0]);
                    if (!isCurrentGeneration(controller)) return;
                    const uploaded = await imageSaver.prepare(image, generationConfig.imageOutputFormat);
                    setGenerationNodes(controller, (prev) =>
                        prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, ...imageMetadata(uploaded), prompt: scene, model: generationConfig.model, status: NODE_STATUS_SUCCESS, errorDetails: undefined } } : node)),
                    );
                    setDialogNodeId(null);
                } catch (error) {
                    if (!isCurrentGeneration(controller)) return;
                    if (!isGenerationCanceled(error)) {
                        const errorDetails = friendlyErrorMessage(error);
                        message.error({ content: <GenerationFailureToast feedback={generationFailureFeedback(errorDetails, { isDouEmperor })} />, duration: 2 });
                        setGenerationNodes(controller, (prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails } } : node)));
                    }
                } finally {
                    finishGenerationRequest(nodeId, controller);
                    if (isCurrentGeneration(controller)) setRunningNodeId((current) => current === nodeId ? null : current);
                }
                return;
            }

            setRunningNodeId(nodeId);
            const runController = startGenerationRequest(nodeId, nodeId, nodeId);
            const sourceTextContent = sourceNode?.type === CanvasNodeType.Text ? sourceNode.metadata?.content?.trim() || "" : "";
            const editingTextNode = mode === "text" && Boolean(sourceTextContent);
            const markSourceStatus = sourceNode?.type !== CanvasNodeType.Image && !editingTextNode;
            let pendingChildIds: string[] = [];
            try {
                const generationContext = await hydrateNodeGenerationContext(
                    buildNodeGenerationContext(nodeId, nodesRef.current, connectionsRef.current, editingTextNode ? `请根据要求修改以下文本。\n\n原文：\n${sourceTextContent}\n\n修改要求：\n${prompt}` : prompt, mode === "image" && isDouEmperor && !!edgeFlow.current),
                );
                const effectivePrompt = applyCameraPrompt(generationContext.prompt.trim(), sourceNode?.metadata?.camera, mode);
                if (!isCurrentGeneration(runController)) {
                    finishGenerationRequest(nodeId, runController);
                    return;
                }
                const statusPrompt = sourceNode?.type === CanvasNodeType.Config ? effectivePrompt : prompt;
                if (!effectivePrompt && (mode === "text" || mode === "audio")) {
                    finishGenerationRequest(nodeId, runController);
                    if (isCurrentGeneration(runController)) setRunningNodeId(null);
                    return;
                }
                if (markSourceStatus) setGenerationNodes(runController, (prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, prompt: statusPrompt, status: NODE_STATUS_LOADING, errorDetails: undefined } } : node)));

                if (mode === "image") {
                    const count = getGenerationCount(generationConfig.count);
                    const isConfigNode = sourceNode?.type === CanvasNodeType.Config;
                    const isImageNode = sourceNode?.type === CanvasNodeType.Image;
                    const isEmptyImageNode = isImageNode && !sourceNode?.metadata?.content;
                    const sourceReference =
                        isImageNode && sourceNode?.metadata?.content
                            ? [{ id: sourceNode.id, name: `${sourceNode.title || sourceNode.id}.png`, type: sourceNode.metadata.mimeType || "image/png", dataUrl: sourceNode.metadata.content, storageKey: sourceNode.metadata.storageKey }]
                            : [];
                    const referenceImages = [...sourceReference, ...generationContext.referenceImages.filter((image) => image.id !== sourceNode?.id)];
                    const resolvedGenerationSettings = resolveImageModelSettings(generationConfig, generationConfig.model);
                    const maxReferences = resolvedGenerationSettings.capabilities.maxReferences;
                    if (referenceImages.length > maxReferences) throw new Error(`当前模型最多支持 ${maxReferences} 张参考图，请移除多余连线后重试`);
                    const generationType = referenceImages.length ? ("edit" as const) : ("generation" as const);
                    const generationMetadata = {
                        ...buildImageGenerationMetadata(generationType, generationConfig, count, referenceImages),
                        camera: normalizeCameraSettings(sourceNode?.metadata?.camera),
                        derivedFromNodeId: nodeId,
                        variantGroupId: nodeId,
                    };
                    const generationStartedAt = Date.now();
                    const parentConfig = NODE_DEFAULT_SIZE[isConfigNode ? CanvasNodeType.Config : isImageNode ? CanvasNodeType.Image : CanvasNodeType.Text];
                    const imageConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
                    const parentPosition = sourceNode?.position || { x: 0, y: 0 };
                    const gap = 96;
                    const rowGap = 36;
                    const rootId = isEmptyImageNode ? nodeId : nanoid();
                    const childIds = count > 1 ? Array.from({ length: count }, () => nanoid()) : [];
                    const targetIds = count > 1 ? childIds : [rootId];
                    pendingChildIds = isEmptyImageNode ? childIds : [rootId, ...childIds];
                    const rootNode: CanvasNodeData = {
                        id: rootId,
                        type: CanvasNodeType.Image,
                        title: effectivePrompt.slice(0, 32) || "Generated Image",
                        position: {
                            x: isEmptyImageNode ? parentPosition.x : parentPosition.x + parentConfig.width + gap,
                            y: parentPosition.y + parentConfig.height / 2 - imageConfig.height / 2,
                        },
                        width: isEmptyImageNode ? sourceNode?.width || imageConfig.width : imageConfig.width,
                        height: isEmptyImageNode ? sourceNode?.height || imageConfig.height : imageConfig.height,
                        metadata: {
                            prompt: effectivePrompt,
                            status: NODE_STATUS_LOADING,
                            generationStartedAt,
                            generationProgress: count > 1 ? undefined : { jobId: "", phase: "queued", reconnecting: false },
                            isBatchRoot: count > 1,
                            batchChildIds: count > 1 ? childIds : undefined,
                            batchUsesReferenceImages: referenceImages.length > 0,
                            ...generationMetadata,
                            versionLabel: count > 1 ? "主版本" : "v1",
                            isPrimaryVersion: true,
                            imageBatchExpanded: count > 1 ? true : undefined,
                        },
                    };
                    const childNodes: CanvasNodeData[] = childIds.map((id, index) => ({
                        id,
                        type: CanvasNodeType.Image,
                        title: effectivePrompt.slice(0, 32) || "Generated Image",
                        position: {
                            x: rootNode.position.x + rootNode.width + 120 + (index % 2) * (imageConfig.width + 36),
                            y: rootNode.position.y + Math.floor(index / 2) * (imageConfig.height + rowGap),
                        },
                        width: imageConfig.width,
                        height: imageConfig.height,
                        metadata: { prompt: effectivePrompt, status: NODE_STATUS_LOADING, generationStartedAt, generationProgress: { jobId: "", phase: "queued", reconnecting: false }, batchRootId: count > 1 ? rootId : undefined, ...generationMetadata, versionLabel: `v${index + 1}`, isPrimaryVersion: index === 0 },
                    }));
                    const batchConnections = [...(isEmptyImageNode ? [] : [{ id: nanoid(), fromNodeId: nodeId, toNodeId: rootId }]), ...childIds.map((childId) => ({ id: nanoid(), fromNodeId: rootId, toNodeId: childId }))];

                    setGenerationNodes(runController, (prev) => [
                        ...prev.map((node) =>
                            node.id === nodeId
                                ? isConfigNode
                                    ? {
                                          ...node,
                                          metadata: { ...node.metadata, prompt: effectivePrompt, status: NODE_STATUS_LOADING, errorDetails: undefined },
                                      }
                                    : isEmptyImageNode
                                      ? {
                                            ...node,
                                            position: rootNode.position,
                                            width: rootNode.width,
                                            height: rootNode.height,
                                            title: rootNode.title,
                                            metadata: { ...node.metadata, ...rootNode.metadata, errorDetails: undefined },
                                        }
                                      : isImageNode
                                        ? {
                                              ...node,
                                              metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS, errorDetails: undefined },
                                          }
                                        : {
                                              ...node,
                                              type: CanvasNodeType.Text,
                                              title: prompt.slice(0, 32) || "Prompt",
                                              width: parentConfig.width,
                                              height: parentConfig.height,
                                              metadata: { ...node.metadata, content: prompt, prompt, status: NODE_STATUS_SUCCESS, fontSize: 14, errorDetails: undefined },
                                          }
                                : node,
                        ),
                        ...(isEmptyImageNode ? [] : [rootNode]),
                        ...childNodes,
                    ]);
                    setConnections((prev) => [...prev, ...batchConnections]);
                    setSelectedNodeIds(new Set([nodeId]));
                    setSelectedConnectionId(null);
                    setDialogNodeId(nodeId);

                    const slots = new Map(targetIds.map((id) => [id, startGenerationRequest(id, nodeId, nodeId, count > 1 ? new AbortController() : runController)]));
                    if (count > 1 && rootId !== nodeId) startGenerationRequest(rootId, nodeId, nodeId, runController);
                    let successCount = 0;
                    let hasFailure = false;
                    let failureReason: unknown;
                    const slotConcurrency = resolveImageSlotConcurrency(resolvedGenerationSettings.channel.baseUrl, generationConfig.model, cultivationProfile?.maxConcurrency || 1);
                    await runWithConcurrency(targetIds, slotConcurrency, async (targetId) => {
                        const controller = slots.get(targetId)!;
                        try {
                            if (!isCurrentGeneration(runController) || !isCurrentGeneration(controller)) return false;
                            const image = referenceImages.length
                                ? await requestEdit({ ...generationConfig, count: "1" }, effectivePrompt, referenceImages, undefined, imageRequestOptions(targetId, controller, generationConfig)).then((items) => items[0])
                                : await requestGeneration({ ...generationConfig, count: "1" }, effectivePrompt, imageRequestOptions(targetId, controller, generationConfig)).then((items) => items[0]);
                            if (!isCurrentGeneration(controller)) return false;
                            const uploaded = await imageSaver.prepare(image, generationConfig.imageOutputFormat);
                            if (!isCurrentGeneration(controller) || !isCurrentGeneration(runController)) return false;
                            const imageSize = fitNodeSize(uploaded.width, uploaded.height, imageConfig.width, imageConfig.height);
                            setGenerationNodes(controller, (prev) => {
                                const root = prev.find((node) => node.id === rootId);
                                return prev.map((node) => {
                                    if (node.id !== targetId && node.id !== rootId) return node;
                                    const center = { x: node.position.x + node.width / 2, y: node.position.y + node.height / 2 };
                                    if (node.id === rootId && (targetId === rootId || !root?.metadata?.primaryImageId))
                                        return {
                                            ...node,
                                            position: { x: center.x - imageSize.width / 2, y: center.y - imageSize.height / 2 },
                                            width: imageSize.width,
                                            height: imageSize.height,
                                            metadata: { ...node.metadata, ...imageMetadata(uploaded), primaryImageId: targetId },
                                        };
                                    if (node.id === targetId)
                                        return {
                                            ...node,
                                            position: { x: center.x - imageSize.width / 2, y: center.y - imageSize.height / 2 },
                                            width: imageSize.width,
                                            height: imageSize.height,
                                            metadata: { ...node.metadata, ...imageMetadata(uploaded) },
                                        };
                                    return node;
                                });
                            });
                            successCount++;
                            if (successCount === 1 && generationContext.imageConnectionIds) {
                                const output = batchConnections.find(edge => edge.toNodeId === rootId);
                                edgeFlow.current?.emit([...(output ? [output.id] : []), ...generationContext.imageConnectionIds]);
                            }
                            if (isConfigNode) setGenerationNodes(controller, (prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS, errorDetails: undefined } } : node)));
                            return true;
                        } catch (error) {
                            if (!isCurrentGeneration(controller) || isGenerationCanceled(error)) return false;
                            const errorDetails = friendlyErrorMessage(error);
                            hasFailure = true;
                            if (!failureReason || isImageSubmissionUnconfirmed(errorDetails)) failureReason = errorDetails;
                            setGenerationNodes(controller, (prev) => prev.map((node) => (node.id === targetId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails } } : node)));
                        } finally {
                            finishGenerationRequest(targetId, controller);
                        }
                        return false;
                    });
                    void queryClient.invalidateQueries({ queryKey: cultivationProfileQueryKey });
                    if (count > 1) finishGenerationRequest(rootId, runController);
                    if (!isCurrentGeneration(runController)) return;
                    const hasSuccess = successCount > 0;
                    if (isDouEmperor && successCount === targetIds.length) notifySuccess(successCount, "图片已生成");
                    if (hasFailure) {
                        message.error({
                            content: <GenerationFailureToast feedback={generationFailureFeedback(failureReason, { isDouEmperor })} supplementary={hasSuccess ? "已成的画卷已保留，请核对其余任务状态。" : undefined} />,
                            duration: 2,
                        });
                    }
                    setGenerationNodes(runController, (prev) =>
                        prev.map((node) =>
                            node.id === nodeId && isConfigNode
                                ? { ...node, metadata: { ...node.metadata, status: hasSuccess ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR, errorDetails: hasSuccess ? undefined : "全部图片生成失败" } }
                                : node.id === nodeId && isEmptyImageNode
                                  ? { ...node, metadata: { ...node.metadata, status: hasSuccess ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR, errorDetails: hasSuccess ? undefined : "全部图片生成失败" } }
                                  : node.id === rootId && !hasSuccess
                                    ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails: "全部图片生成失败" } }
                                    : node,
                        ),
                    );
                    return;
                }

                if (mode === "video") {
                    const spec = nodeSizeFromRatio(generationConfig.size, NODE_DEFAULT_SIZE[CanvasNodeType.Video].width, NODE_DEFAULT_SIZE[CanvasNodeType.Video].height) || NODE_DEFAULT_SIZE[CanvasNodeType.Video];
                    const isEmptyVideoNode = sourceNode?.type === CanvasNodeType.Video && !sourceNode.metadata?.content;
                    const videoId = isEmptyVideoNode ? nodeId : nanoid();
                    const parent = sourceNode?.position || { x: 0, y: 0 };
                    const videoNode: CanvasNodeData = {
                        id: videoId,
                        type: CanvasNodeType.Video,
                        title: effectivePrompt.slice(0, 32) || "Generated Video",
                        position: isEmptyVideoNode ? sourceNode.position : { x: parent.x + (sourceNode?.width || spec.width) + 96, y: parent.y },
                        width: isEmptyVideoNode ? sourceNode.width : spec.width,
                        height: isEmptyVideoNode ? sourceNode.height : spec.height,
                        metadata: {
                            prompt: effectivePrompt,
                            camera: normalizeCameraSettings(sourceNode?.metadata?.camera),
                            status: NODE_STATUS_LOADING,
                            model: generationConfig.model,
                            size: generationConfig.size,
                            seconds: generationConfig.videoSeconds,
                            vquality: generationConfig.vquality,
                            generateAudio: generationConfig.videoGenerateAudio,
                            watermark: generationConfig.videoWatermark,
                            references: generationReferenceUrls(generationContext),
                        },
                    };
                    pendingChildIds = [videoId];
                    setGenerationNodes(runController, (prev) =>
                        isEmptyVideoNode
                            ? prev.map((node) => (node.id === nodeId ? { ...node, ...videoNode } : node))
                            : [...prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS } } : node)), videoNode],
                    );
                    if (!isEmptyVideoNode) setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: nodeId, toNodeId: videoId }]);
                    const controller = startGenerationRequest(videoId, nodeId, nodeId, runController);
                    try {
                        const video = await storeGeneratedVideo(
                            await requestCanvasVideo(videoId, generationConfig, effectivePrompt, generationContext.referenceImages, generationContext.referenceVideos, generationContext.referenceAudios, controller.signal),
                        );
                        if (controller.signal.aborted) return;
                        const videoSize = fitNodeSize(video.width || spec.width, video.height || spec.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                        setGenerationNodes(runController, (prev) =>
                            prev.map((node) =>
                                node.id === videoId
                                    ? {
                                          ...node,
                                          width: videoSize.width,
                                          height: videoSize.height,
                                          position: { x: node.position.x + node.width / 2 - videoSize.width / 2, y: node.position.y + node.height / 2 - videoSize.height / 2 },
                                          metadata: {
                                              ...node.metadata,
                                              ...videoMetadata(video),
                                              videoTask: undefined,
                                              videoTaskBinding: undefined,
                                              prompt: effectivePrompt,
                                              model: generationConfig.model,
                                              size: generationConfig.size,
                                              seconds: generationConfig.videoSeconds,
                                              vquality: generationConfig.vquality,
                                              generateAudio: generationConfig.videoGenerateAudio,
                                              watermark: generationConfig.videoWatermark,
                                              references: generationReferenceUrls(generationContext),
                                          },
                                      }
                                    : node,
                            ),
                        );
                    } finally {
                        finishGenerationRequest(videoId, controller);
                    }
                    return;
                }

                if (mode === "audio") {
                    const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                    const isEmptyAudioNode = sourceNode?.type === CanvasNodeType.Audio && !sourceNode.metadata?.content;
                    const audioId = isEmptyAudioNode ? nodeId : nanoid();
                    const parent = sourceNode?.position || { x: 0, y: 0 };
                    const audioNode: CanvasNodeData = {
                        id: audioId,
                        type: CanvasNodeType.Audio,
                        title: effectivePrompt.slice(0, 32) || "Generated Audio",
                        position: isEmptyAudioNode ? sourceNode.position : { x: parent.x + (sourceNode?.width || spec.width) + 96, y: parent.y + ((sourceNode?.height || spec.height) - spec.height) / 2 },
                        width: isEmptyAudioNode ? sourceNode.width : spec.width,
                        height: isEmptyAudioNode ? sourceNode.height : spec.height,
                        metadata: { prompt: effectivePrompt, status: NODE_STATUS_LOADING, ...buildAudioGenerationMetadata(generationConfig) },
                    };
                    pendingChildIds = [audioId];
                    setGenerationNodes(runController, (prev) =>
                        isEmptyAudioNode
                            ? prev.map((node) => (node.id === nodeId ? { ...node, ...audioNode } : node))
                            : [...prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS } } : node)), audioNode],
                    );
                    if (!isEmptyAudioNode) setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: nodeId, toNodeId: audioId }]);
                    const controller = startGenerationRequest(audioId, nodeId, nodeId, runController);
                    try {
                        const audio = await storeGeneratedAudio(await requestAudioGeneration(generationConfig, effectivePrompt, { signal: controller.signal }), generationConfig.audioFormat);
                        setGenerationNodes(runController, (prev) => prev.map((node) => (node.id === audioId ? { ...node, metadata: { ...node.metadata, ...audioMetadata(audio), prompt: effectivePrompt, ...buildAudioGenerationMetadata(generationConfig) } } : node)));
                    } finally {
                        finishGenerationRequest(audioId, controller);
                    }
                    return;
                }

                let streamed = "";
                const isConfigNode = sourceNode?.type === CanvasNodeType.Config;
                const textCount = isConfigNode ? getGenerationCount(String(sourceNode?.metadata?.textCount || 1)) : 1;
                const parentConfig = NODE_DEFAULT_SIZE[isConfigNode ? CanvasNodeType.Config : CanvasNodeType.Text];
                const textConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Text];
                const parentPosition = sourceNode?.position || { x: 0, y: 0 };
                const childIds = isConfigNode || editingTextNode || textCount > 1 ? Array.from({ length: textCount }, () => nanoid()) : [];
                pendingChildIds = childIds;
                if (childIds.length) {
                    const childNodes: CanvasNodeData[] = childIds.map((id, index) => ({
                        id,
                        type: CanvasNodeType.Text,
                        title: effectivePrompt.slice(0, 32) || "Generated Text",
                        position: {
                            x: parentPosition.x + parentConfig.width + 96,
                            y: parentPosition.y + parentConfig.height / 2 - textConfig.height / 2 + (index - (textCount - 1) / 2) * (textConfig.height + 36),
                        },
                        width: textConfig.width,
                        height: textConfig.height,
                        metadata: { prompt: effectivePrompt, status: NODE_STATUS_LOADING, fontSize: 14, model: generationConfig.model, reasoningEffort: generationConfig.reasoningEffort },
                    }));
                    setGenerationNodes(runController, (prev) => [...prev.map((node) => (node.id === nodeId && isConfigNode ? { ...node, metadata: { ...node.metadata, prompt: effectivePrompt, status: NODE_STATUS_LOADING, errorDetails: undefined } } : node)), ...childNodes]);
                    setConnections((prev) => [...prev, ...childIds.map((childId) => ({ id: nanoid(), fromNodeId: nodeId, toNodeId: childId }))]);
                }

                const controller = runController;
                const textTargetIds = childIds.length ? childIds : [nodeId];
                textTargetIds.forEach((targetNodeId) => startGenerationRequest(targetNodeId, nodeId, nodeId, controller));
                const answers = await Promise.all(
                    textTargetIds.map((targetNodeId) => {
                        let localStreamed = "";
                        return requestImageQuestion(
                            generationConfig,
                            buildNodeResponseMessages({ ...generationContext, prompt: effectivePrompt }),
                            (text) => {
                                localStreamed = text;
                                streamed = text;
                                if (isConfigNode) return;
                                setGenerationNodes(runController, (prev) => prev.map((node) => (node.id === targetNodeId ? { ...node, type: CanvasNodeType.Text, metadata: { ...node.metadata, content: text, status: NODE_STATUS_LOADING } } : node)));
                            },
                            { signal: controller.signal },
                        )
                            .then((answer) => ({ nodeId: targetNodeId, content: answer || localStreamed }))
                            .finally(() => finishGenerationRequest(targetNodeId, controller));
                    }),
                );
                if (controller.signal.aborted) return;
                const answerByNodeId = new Map(answers.map((item) => [item.nodeId, item.content]));
                setGenerationNodes(runController, (prev) =>
                    prev.map((node) =>
                        childIds.includes(node.id)
                            ? { ...node, metadata: { ...node.metadata, content: answerByNodeId.get(node.id) || streamed, model: generationConfig.model, reasoningEffort: generationConfig.reasoningEffort, status: NODE_STATUS_SUCCESS } }
                            : node.id === nodeId && isConfigNode
                              ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS } }
                              : node.id === nodeId && !editingTextNode
                                ? {
                                      ...node,
                                      type: CanvasNodeType.Text,
                                      title: prompt.slice(0, 32) || "Generated Text",
                                      metadata: { ...node.metadata, content: answerByNodeId.get(node.id) || streamed, model: generationConfig.model, reasoningEffort: generationConfig.reasoningEffort, status: NODE_STATUS_SUCCESS },
                                  }
                                : node,
                    ),
                );
            } catch (error) {
                if (!isCurrentGeneration(runController) || isGenerationCanceled(error)) return;
                const errorDetails = friendlyErrorMessage(error);
                if (mode === "image") message.error({ content: <GenerationFailureToast feedback={generationFailureFeedback(errorDetails, { isDouEmperor })} />, duration: 2 });
                else message.error(userFacingErrorMessage(errorDetails, "未能完成这次创作，请稍后再试"));
                setGenerationNodes(runController, (prev) =>
                    prev.map((node) => (node.id === nodeId || pendingChildIds.includes(node.id) ? (node.id === nodeId && !markSourceStatus ? node : { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails } }) : node)),
                );
            } finally {
                finishGenerationRequest(nodeId, runController);
                if (isCurrentGeneration(runController)) setRunningNodeId(null);
            }
        },
        [imageRequestOptions, imageSaver, isCurrentGeneration, setGenerationNodes, cultivationProfile?.maxConcurrency, effectiveConfig, finishGenerationRequest, notifySuccess, isAiConfigReady, isDouEmperor, message, openConfigDialog, queryClient, startGenerationRequest, requestCanvasVideo],
    );
    useEffect(() => {
        generateNodeRef.current = handleGenerateNode;
    }, [handleGenerateNode]);

    const handleRetryNode = useCallback(
        async (node: CanvasNodeData) => {
            const epoch = generationEpochRef.current;
            if (isImageSubmissionUnconfirmed(node.metadata?.errorDetails)) return;
            const save = imageSaveState(node.metadata);
            if (save) {
                if (save.state === "failed")
                    setNodes((current) =>
                        current.map((item) =>
                            imageSaveState(item.metadata)?.jobId === save.jobId && imageSaveState(item.metadata)?.imageId === save.imageId ? { ...item, metadata: { ...item.metadata, imageSave: { ...save, state: "pending", error: undefined } } } : item,
                        ),
                    );
                return;
            }
            if (node.type === CanvasNodeType.Video && node.metadata?.videoTask) {
                await resumeCanvasVideoTask(node);
                return;
            }
            if (node.metadata?.isBatchRoot && node.metadata.batchChildIds?.length) {
                setNodes((current) => current.map((item) => item.id === node.id ? { ...item, metadata: { ...item.metadata, imageBatchExpanded: true } } : item));
                message.info("已展开批次，请在需要重试的子图上操作。");
                return;
            }
            // Older projects recorded the node and start time but had no submission receipt.
            if (PUBLIC_MODE && node.type === CanvasNodeType.Image && !node.metadata?.jobId && node.metadata?.imageSubmissionParent === undefined && /页面刷新.*(?:任务编号|尚未提交)/.test(node.metadata?.errorDetails || "")) {
                try {
                    const { items } = await fetchServerJobs(useUserStore.getState().user?.id || "");
                    if (epoch !== generationEpochRef.current || !nodesRef.current.some((item) => item.id === node.id)) return;
                    const matches = items.filter((job) => job.source?.projectId === projectId && job.source.nodeId === node.id && job.createdAt >= (node.metadata?.generationStartedAt || 0) - 60_000);
                    if (matches.length > 1) {
                        message.warning("任务中心有多条相关记录，请先核对结果。");
                        return;
                    }
                    if (matches.length) {
                        const jobId = matches[0].id;
                        setNodes((current) => current.map((item) => item.id === node.id ? { ...item, metadata: { ...item.metadata, jobId, status: NODE_STATUS_LOADING } } : item));
                        await resumeCanvasImageJob({ ...node, metadata: { ...node.metadata, jobId } }, new AbortController().signal);
                        return;
                    }
                } catch {
                    message.warning("暂时无法核对原任务，请稍后重试。");
                    return;
                }
            }
            if (!node.metadata?.jobId && node.metadata?.imageSubmissionParent !== undefined) {
                if (await resumeCanvasImageJob(node, new AbortController().signal) || epoch !== generationEpochRef.current || !nodesRef.current.some((item) => item.id === node.id)) return;
            }
            const sourceNode = findRetrySourceNode(node.id, nodesRef.current, connectionsRef.current) || node;
            const batchRoot = node.metadata?.batchRootId ? nodesRef.current.find((item) => item.id === node.metadata?.batchRootId) : null;
            const savedImageMetadata = node.type === CanvasNodeType.Image ? { ...batchRoot?.metadata, ...node.metadata } : undefined;
            const serverJobId = PUBLIC_MODE && node.type === CanvasNodeType.Image ? node.metadata?.jobId : undefined;
            const hasSavedImageMetadata = Boolean(savedImageMetadata?.generationType);
            const generationConfig =
                hasSavedImageMetadata && savedImageMetadata
                    ? {
                          ...effectiveConfig,
                          model: savedImageMetadata.model || effectiveConfig.imageModel || effectiveConfig.model,
                          quality: savedImageMetadata.quality || effectiveConfig.quality,
                          imageQuality: savedImageMetadata.imageQuality ?? effectiveConfig.imageQuality,
                          imageOutputFormat: savedImageMetadata.imageOutputFormat ?? effectiveConfig.imageOutputFormat,
                          size: savedImageMetadata.size || effectiveConfig.size,
                          background: savedImageMetadata.background ?? effectiveConfig.background,
                          count: "1",
                      }
                    : { ...buildGenerationConfig(effectiveConfig, sourceNode, node.type === CanvasNodeType.Text ? "text" : node.type === CanvasNodeType.Video ? "video" : node.type === CanvasNodeType.Audio ? "audio" : "image"), count: "1" };
            if (!serverJobId && !isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return;
            }

            const context = serverJobId || hasSavedImageMetadata ? null : await hydrateNodeGenerationContext(buildNodeGenerationContext(sourceNode.id, nodesRef.current, connectionsRef.current, sourceNode.metadata?.prompt || node.metadata?.prompt || ""));
            if (epoch !== generationEpochRef.current) return;
            const retryMode = node.type === CanvasNodeType.Text ? "text" : node.type === CanvasNodeType.Audio ? "audio" : node.type === CanvasNodeType.Video ? "video" : "image";
            const prompt = applyCameraPrompt((savedImageMetadata?.prompt || context?.prompt || "").trim(), node.metadata?.camera || sourceNode.metadata?.camera, retryMode);
            if (!serverJobId && !prompt) {
                message.warning("找不到提示词，无法重试");
                return;
            }
            const generationType = savedImageMetadata?.generationType;
            const useReferenceImages = !serverJobId && (generationType ? generationType === "edit" : Boolean(context?.referenceImages.length));
            const retryReferenceImages =
                !useReferenceImages ? [] : savedImageMetadata?.generationType ? await resolveMetadataReferences(savedImageMetadata) : context?.referenceImages.length ? context.referenceImages : sourceNodeReferenceImages(batchRoot || sourceNode);
            if (epoch !== generationEpochRef.current) return;
            if (useReferenceImages && !retryReferenceImages) {
                message.error("参考图片已丢失，无法继续重试");
                setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails: "参考图片已丢失，无法继续重试" } } : item)));
                return;
            }
            const retryImages = retryReferenceImages || [];

            setRunningNodeId(node.id);
            setNodes((prev) =>
                prev.map((item) =>
                    item.id === node.id
                        ? {
                              ...item,
                              metadata: {
                                  ...item.metadata,
                                  status: NODE_STATUS_LOADING,
                                  ...(item.type === CanvasNodeType.Image ? { generationStartedAt: Date.now() } : {}),
                                  errorDetails: undefined,
                              },
                          }
                        : item,
                ),
            );
            const controller = startGenerationRequest(node.id, sourceNode.id, node.id);

            try {
                if (node.type === CanvasNodeType.Text) {
                    if (!context) return;
                    let streamed = "";
                    const answer = await requestImageQuestion(
                        generationConfig,
                        buildNodeResponseMessages({ ...context, prompt }),
                        (text) => {
                            streamed = text;
                            setGenerationNodes(controller, (prev) => prev.map((item) => (item.id === node.id ? { ...item, type: CanvasNodeType.Text, metadata: { ...item.metadata, content: text, status: NODE_STATUS_LOADING } } : item)));
                        },
                        { signal: controller.signal },
                    );
                    setGenerationNodes(controller, (prev) => prev.map((item) => (item.id === node.id ? { ...item, type: CanvasNodeType.Text, metadata: { ...item.metadata, content: answer || streamed, prompt, status: NODE_STATUS_SUCCESS } } : item)));
                    return;
                }
                if (node.type === CanvasNodeType.Video) {
                    const video = await storeGeneratedVideo(await requestCanvasVideo(node.id, generationConfig, prompt, retryImages, context?.referenceVideos || [], context?.referenceAudios || [], controller.signal));
                    if (controller.signal.aborted) return;
                    const videoSize = fitNodeSize(video.width || node.width, video.height || node.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                    setGenerationNodes(controller, (prev) =>
                        prev.map((item) =>
                            item.id === node.id
                                ? {
                                      ...item,
                                      width: videoSize.width,
                                      height: videoSize.height,
                                      position: { x: item.position.x + item.width / 2 - videoSize.width / 2, y: item.position.y + item.height / 2 - videoSize.height / 2 },
                                      metadata: {
                                          ...item.metadata,
                                          ...videoMetadata(video),
                                          videoTask: undefined,
                                          videoTaskBinding: undefined,
                                          prompt,
                                          model: generationConfig.model,
                                          size: generationConfig.size,
                                          seconds: generationConfig.videoSeconds,
                                          vquality: generationConfig.vquality,
                                          generateAudio: generationConfig.videoGenerateAudio,
                                          watermark: generationConfig.videoWatermark,
                                      },
                                  }
                                : item,
                        ),
                    );
                    return;
                }
                if (node.type === CanvasNodeType.Audio) {
                    const audio = await storeGeneratedAudio(await requestAudioGeneration(generationConfig, prompt, { signal: controller.signal }), generationConfig.audioFormat);
                    setGenerationNodes(controller, (prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, ...audioMetadata(audio), prompt, ...buildAudioGenerationMetadata(generationConfig) } } : item)));
                    return;
                }

                const options = imageRequestOptions(node.id, controller, generationConfig, Boolean(serverJobId));
                const [image] = serverJobId
                    ? await retryServerImageJob(serverJobId, options)
                    : useReferenceImages
                      ? await requestEdit(generationConfig, prompt, retryImages, undefined, options)
                      : await requestGeneration(generationConfig, prompt, options);
                if (!isCurrentGeneration(controller)) return;
                if (!image) throw new Error("任务没有返回图片");
                const uploadedImage = await imageSaver.prepare(image, serverJobId ? savedImageMetadata?.imageOutputFormat : generationConfig.imageOutputFormat);
                const imageConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
                const imageSize = fitNodeSize(uploadedImage.width, uploadedImage.height, imageConfig.width, imageConfig.height);
                const generationMetadata = {
                    ...(savedImageMetadata?.generationType
                        ? {
                              generationType: savedImageMetadata.generationType,
                              model: generationConfig.model,
                              size: generationConfig.size,
                              quality: generationConfig.quality,
                              imageQuality: generationConfig.imageQuality,
                              imageOutputFormat: generationConfig.imageOutputFormat,
                              ...(generationConfig.background ? { background: generationConfig.background } : {}),
                              count: savedImageMetadata.count || 1,
                              references: savedImageMetadata.references,
                          }
                        : buildImageGenerationMetadata(useReferenceImages ? "edit" : "generation", generationConfig, 1, retryImages)),
                    ...(node.metadata?.derivedFromNodeId ? { derivedFromNodeId: node.metadata.derivedFromNodeId } : sourceNode.id !== node.id ? { derivedFromNodeId: sourceNode.id } : {}),
                    ...(node.metadata?.variantGroupId ? { variantGroupId: node.metadata.variantGroupId } : {}),
                    ...(node.metadata?.versionLabel ? { versionLabel: node.metadata.versionLabel } : {}),
                    ...(node.metadata?.isPrimaryVersion !== undefined ? { isPrimaryVersion: node.metadata.isPrimaryVersion } : {}),
                };
                setGenerationNodes(controller, (prev) =>
                    reconcileCanvasBatch(prev.map((item) =>
                        item.id === node.id
                            ? {
                                  ...item,
                                  type: CanvasNodeType.Image,
                                  width: imageSize.width,
                                  height: imageSize.height,
                                  metadata: { ...item.metadata, ...imageMetadata(uploadedImage), ...(serverJobId ? {} : { prompt, ...generationMetadata }) },
                              }
                            : item,
                    ), node.metadata?.batchRootId),
                );
            } catch (error) {
                if (!isCurrentGeneration(controller) || isGenerationCanceled(error)) return;
                const errorDetails = friendlyErrorMessage(error);
                message.error({ content: <GenerationFailureToast feedback={generationFailureFeedback(errorDetails, { isDouEmperor })} />, duration: 2 });
                setGenerationNodes(controller, (prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item)));
            } finally {
                finishGenerationRequest(node.id, controller);
                if (isCurrentGeneration(controller)) setRunningNodeId(null);
            }
        },
        [effectiveConfig, imageRequestOptions, imageSaver, isCurrentGeneration, setGenerationNodes, finishGenerationRequest, isAiConfigReady, isDouEmperor, message, openConfigDialog, startGenerationRequest, requestCanvasVideo, resumeCanvasVideoTask, resumeCanvasImageJob, projectId],
    );

    const generateImageFromTextNode = useCallback(
        (node: CanvasNodeData) => {
            const prompt = (node.metadata?.content || node.metadata?.prompt || "").trim();
            if (!prompt) {
                message.warning("文本节点为空，无法生图");
                return;
            }
            const sourceNode = nodesRef.current.find((item) => item.id === node.id);
            if (!sourceNode) return;
            const nodeSize = getNodeSpec(CanvasNodeType.Config);
            const configNode = createCanvasNode(
                CanvasNodeType.Config,
                {
                    x: sourceNode.position.x + sourceNode.width + 96 + nodeSize.width / 2,
                    y: sourceNode.position.y + sourceNode.height / 2,
                },
                {
                    prompt: "",
                    model: effectiveConfig.imageModel || effectiveConfig.model,
                    size: effectiveConfig.size,
                    count: getGenerationCount(effectiveConfig.canvasImageCount || effectiveConfig.count),
                    textCount: 1,
                },
            );
            const connection = { id: nanoid(), fromNodeId: sourceNode.id, toNodeId: configNode.id };
            const nextNodes = nodesRef.current.map((item) => (item.id === sourceNode.id ? { ...item, metadata: { ...item.metadata, content: prompt, prompt, status: NODE_STATUS_SUCCESS } } : item)).concat(configNode);
            const nextConnections = [...connectionsRef.current, connection];
            nodesRef.current = nextNodes;
            connectionsRef.current = nextConnections;
            setNodes(nextNodes);
            setConnections(nextConnections);
            setSelectedNodeIds(new Set([configNode.id]));
            setSelectedConnectionId(null);
            setDialogNodeId(configNode.id);
        },
        [effectiveConfig.canvasImageCount, effectiveConfig.count, effectiveConfig.imageModel, effectiveConfig.model, effectiveConfig.size, message],
    );

    const insertAssistantImage = useCallback(
        async (image: CanvasAssistantImage, work?: WorkRecipe) => {
            const owner = toolSessionRef.current.userId;
            const storedImage = image.storageKey ? { url: image.dataUrl, storageKey: image.storageKey, width: 1, height: 1, bytes: 0, mimeType: "image/png" } : await uploadImage(image.dataUrl);
            const meta = storedImage.width === 1 && storedImage.height === 1 ? await readImageMeta(storedImage.url) : storedImage;
            if (!toolSessionRef.current.active || owner !== toolSessionRef.current.userId || !canPersistCanvas()) throw new Error("画布已切换，请回到原项目后重试");
            const config = fitNodeSize(meta.width, meta.height);
            const center = screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
            const rect = containerRef.current?.getBoundingClientRect();
            // The sidebar is sliding in on route entry. Measure the final drawing area, not an animation frame.
            const panel = useCanvasSidePanelStore.getState();
            const width = panel.panelOpen && window.matchMedia("(min-width: 768px)").matches
                ? Math.min(rect?.width || innerWidth, innerWidth - panel.width - 1) : rect?.width;
            const placement = work && rect && width
                ? transferPlacement({ width, height: rect.height }, viewportRef.current, nodesRef.current, config) : undefined;
            const id = `image-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            const node: CanvasNodeData = {
                id,
                type: CanvasNodeType.Image,
                title: image.prompt.slice(0, 32) || "Generated Image",
                position: placement?.position || { x: center.x - config.width / 2, y: center.y - config.height / 2 },
                width: config.width,
                height: config.height,
                metadata: {
                    ...imageMetadata({ ...storedImage, width: meta.width, height: meta.height }),
                    ...(work ? canvasOrigin(image.id, work) : {}), prompt: image.prompt,
                },
            };

            setNodes((prev) => [...prev, node]);
            setSelectedNodeIds(new Set([id]));
            setSelectedConnectionId(null);
            setDialogNodeId(placement ? null : id);
            if (placement) setViewport(placement.viewport);
        },
        [canPersistCanvas, screenToCanvas, size.height, size.width],
    );

    useEffect(() => {
        const transfer = readCreativeImageTransfer(location.state, PUBLIC_MODE ? toolUserId : undefined);
        if (!projectLoaded || !transfer || consumedImageTransferRef.current === transfer.id) return;
        consumedImageTransferRef.current = transfer.id;
        const finish = () => {
            if (!toolSessionRef.current.active || toolSessionRef.current.userId !== toolUserId) return false;
            navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
            return true;
        };
        if (nodesRef.current.some(node => node.metadata?.danqingOrigin?.transferId === transfer.id)) {
            finish();
            return;
        }
        // Ant messages are thenable and settle on dismissal. Clear the transfer before showing a toast.
        void insertAssistantImage({ id: transfer.id, prompt: transfer.prompt || transfer.title, dataUrl: transfer.dataUrl, storageKey: transfer.storageKey }, transfer.recipe)
            .then(() => {
                if (finish()) void message.success("已将丹青台图片加入当前画布");
            }, (error) => {
                if (finish()) void message.error(userFacingErrorMessage(error, "图片未能加入画布，请再试一次"));
            });
    }, [insertAssistantImage, location.pathname, location.search, location.state, message, navigate, projectLoaded, toolUserId]);

    const insertAssistantText = useCallback(
        (text: string) => {
            const center = screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
            const node = {
                ...createCanvasNode(CanvasNodeType.Text, center, { content: text, status: NODE_STATUS_SUCCESS }),
                title: text.slice(0, 32) || "Assistant Text",
            };

            setNodes((prev) => [...prev, node]);
            setSelectedNodeIds(new Set([node.id]));
            setSelectedConnectionId(null);
        },
        [screenToCanvas, size.height, size.width],
    );

    const handleAssetInsert = useCallback(
        (payload: InsertAssetPayload) => {
            if (payload.kind === "text") {
                insertAssistantText(payload.content);
            } else if (payload.kind === "video") {
                const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Video];
                const center = screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
                const id = `video-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
                const nextSize = fitNodeSize(payload.width || spec.width, payload.height || spec.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                setNodes((prev) => [
                    ...prev,
                    {
                        id,
                        type: CanvasNodeType.Video,
                        title: payload.title,
                        position: { x: center.x - nextSize.width / 2, y: center.y - nextSize.height / 2 },
                        width: nextSize.width,
                        height: nextSize.height,
                        metadata: { content: payload.url, storageKey: payload.storageKey, status: NODE_STATUS_SUCCESS, naturalWidth: payload.width, naturalHeight: payload.height },
                    },
                ]);
                setSelectedNodeIds(new Set([id]));
            } else {
                insertAssistantImage({ id: `asset-${Date.now()}`, prompt: payload.title, dataUrl: payload.dataUrl, storageKey: payload.storageKey });
            }
            setAssetPickerOpen(false);
        },
        [insertAssistantImage, insertAssistantText, screenToCanvas, size.height, size.width],
    );

    // --- 传给 CanvasNode 的回调/渲染函数统一 memo 化 ---
    // CanvasNode 是 React.memo,但只要这些 prop 每次渲染都是新引用,memo 就失效,
    // 导致点击/悬停/移动视角时全部节点跟着重渲染(markdown 尤其明显)。全部 useCallback 后,
    // 未变化的节点不再重渲染。依赖里的 map/handler 均已 memo 化,纯交互时保持稳定。
    const cameraNode = cameraNodeId ? nodeById.get(cameraNodeId) : undefined;
    const mediaToolNode = mediaNodeId ? nodeById.get(mediaNodeId) : undefined;
    const contextToolNode = contextMenu?.type === "node" ? nodeById.get(contextMenu.nodeId) : undefined;
    const insertMediaToolResult = async (file: File, kind: "image" | "audio", signal: AbortSignal) => {
        const source = mediaToolNode;
        const session = { ...toolSessionRef.current };
        const assertCurrent = () => {
            signal.throwIfAborted();
            const current = source && nodesRef.current.find((node) => node.id === source.id);
            const latest = toolSessionRef.current;
            if (
                !latest.active ||
                !latest.canEdit ||
                latest.projectId !== session.projectId ||
                latest.userId !== session.userId ||
                (useUserStore.getState().user?.id || "") !== session.userId ||
                !current ||
                current.metadata?.locked ||
                current.metadata?.content !== source?.metadata?.content ||
                current.metadata?.storageKey !== source?.metadata?.storageKey
            )
                throw new Error("画布、账号或原素材已变化，已取消插入");
            return current;
        };
        assertCurrent();
        const uploaded = kind === "image" ? await uploadImage(file, { expectedUserId: session.userId }) : await uploadMediaFile(file, "audio", session.userId);
        try {
            const current = assertCurrent();
            const metadata = kind === "image" ? imageMetadata(uploaded as Awaited<ReturnType<typeof uploadImage>>) : audioMetadata(uploaded);
            const result = createCanvasNode(kind === "image" ? CanvasNodeType.Image : CanvasNodeType.Audio, { x: 0, y: 0 }, { ...metadata, derivedFromNodeId: current.id });
            if (kind === "image") {
                const image = uploaded as Awaited<ReturnType<typeof uploadImage>>;
                Object.assign(result, fitNodeSize(image.width, image.height, 480, 480));
            }
            result.title = `${current.title} · ${file.name.replace(/\.[^.]+$/, "")}`;
            result.position = mediaResultPosition(current, result, nodesRef.current);
            if (historyCommitTimerRef.current) clearTimeout(historyCommitTimerRef.current);
            historyCommitTimerRef.current = null;
            const before = createHistoryEntry();
            const nextNodes = [...nodesRef.current, result];
            const nextConnections = [...connectionsRef.current, { id: nanoid(), fromNodeId: current.id, toNodeId: result.id }];
            historyRef.current.past = [...historyRef.current.past.slice(-49), before];
            historyRef.current.future = [];
            lastHistoryRef.current = { ...before, nodes: getDocumentNodes(nextNodes), connections: nextConnections };
            nodesRef.current = nextNodes;
            connectionsRef.current = nextConnections;
            setNodes(nextNodes);
            setConnections(nextConnections);
            setSelectedNodeIds(new Set([result.id]));
            setHistoryState({ canUndo: true, canRedo: false });
            message.success("新素材已添加到画布，原文件保持不变");
        } catch (error) {
            if (kind === "image") {
                const image = uploaded as Awaited<ReturnType<typeof uploadImage>>;
                await deleteStoredImages([image.storageKey, ...(image.thumbnailKey ? [image.thumbnailKey] : [])], session.userId);
            } else await deleteStoredMedia([uploaded.storageKey], session.userId);
            throw error;
        }
    };
    const handleNodeHoverStart = useCallback((nodeId: string) => {
        if (nodeDraggingRef.current) return;
        setHoveredNodeId(nodeId);
    }, []);
    const handleNodeHoverEnd = useCallback((nodeId: string) => {
        setHoveredNodeId((current) => (current === nodeId ? null : current));
    }, []);
    const handleNodeViewImage = useCallback((node: CanvasNodeData) => setPreviewNodeId(node.id), []);
    const handleNodeRetry = useCallback((node: CanvasNodeData) => void handleRetryNode(node), [handleRetryNode]);
    const startReferenceSelection = useCallback((nodeId: string) => {
        if (!toolSessionRef.current.canEdit) return;
        setReferenceSelectionNodeId(nodeId);
        setToolbarNodeId(null);
        setHoveredNodeId(null);
        setNodeCreatePosition(null);
        setContextMenu(null);
        setSelectedNodeIds(new Set([nodeId]));
    }, []);
    const disconnectReference = useCallback((sourceNodeId: string, targetNodeId: string) => {
        if (!toolSessionRef.current.canEdit) return;
        setConnections((prev) => prev.filter((edge) => edge.fromNodeId !== sourceNodeId || edge.toNodeId !== targetNodeId));
    }, []);
    const handleNodeContextMenu = useCallback((event: ReactMouseEvent, nodeId: string) => {
        event.preventDefault();
        event.stopPropagation();
        setContextMenu({ type: "node", x: event.clientX, y: event.clientY, nodeId });
    }, []);

    const renderNodePanel = useCallback(
        (panelNode: CanvasNodeData) =>
            getNodeDefinition(panelNode.type)?.Panel ? (
                renderPluginPanel(panelNode)
            ) : panelNode.type === CanvasNodeType.Config ? (
                <CanvasConfigComposer
                    value={panelNode.metadata?.composerContent ?? panelNode.metadata?.prompt ?? ""}
                    inputs={configInputsById.get(panelNode.id) || []}
                    onChange={(composerContent) => handleConfigNodeChange(panelNode.id, { composerContent })}
                    onClose={() => setDialogNodeId(null)}
                />
            ) : (
                <CanvasNodePromptPanel
                    node={panelNode}
                    isRunning={runningNodeId === panelNode.id}
                    mentionReferences={mentionReferencesByNodeId.get(panelNode.id) || EMPTY_REFERENCES}
                    onPromptChange={handleNodePromptChange}
                    onConfigChange={handleConfigNodeChange}
                    onGenerate={handleGenerateNode}
                    onStop={confirmStopGeneration}
                    modeOverride={getNodeDefinition(panelNode.type)?.useBuiltinPanel?.mode}
                    onImageSettingsOpenChange={(open) => {
                        setNodeImageSettingsOpen(open);
                        if (open) setToolbarNodeId(null);
                    }}
                />
            ),
        [configInputsById, confirmStopGeneration, handleConfigNodeChange, handleGenerateNode, handleNodePromptChange, mentionReferencesByNodeId, renderPluginPanel, runningNodeId],
    );

    const renderNodeContentPanel = useCallback(
        (contentNode: CanvasNodeData) => (
            <CanvasConfigNodePanel
                node={contentNode}
                isRunning={runningNodeId === contentNode.id}
                inputSummary={getInputSummary(configInputsById.get(contentNode.id) || [])}
                onConfigChange={handleConfigNodeChange}
                onComposerToggle={() => setDialogNodeId((current) => (current === contentNode.id ? null : contentNode.id))}
                onStop={confirmStopGeneration}
                onGenerate={(nodeId) => {
                    const target = nodesRef.current.find((item) => item.id === nodeId);
                    void handleGenerateNode(nodeId, target?.metadata?.generationMode || "image", target?.metadata?.composerContent ?? target?.metadata?.prompt ?? "");
                }}
            />
        ),
        [configInputsById, confirmStopGeneration, handleConfigNodeChange, handleGenerateNode, runningNodeId],
    );

    if (!projectLoaded) return <CanvasRefreshShell />;
    return (
        <main className="relative flex h-full min-h-0 overflow-hidden" style={{ background: theme.canvas.background, color: theme.node.text }}>
            <CanvasSidePanel nodes={nodes} selectedNodeIds={selectedNodeIds} onFocusNode={focusNode} onPreviewNode={setPreviewNodeId} onInsertAsset={handleAssetInsert} />
            <section className="relative min-w-0 flex-1 overflow-hidden" style={{ "--canvas-panel-width": `${Math.max(1, size.width - 32)}px` } as React.CSSProperties}>
                <CanvasCinematicBackdrop enabled={canvasBackdropEnabled} colorTheme={colorTheme} />
                <CanvasTopBar
                    title={currentProject?.title || "未命名画布"}
                    titleDraft={titleDraft}
                    isTitleEditing={titleEditing}
                    onTitleDraftChange={setTitleDraft}
                    onStartTitleEditing={startTitleEditing}
                    onFinishTitleEditing={finishTitleEditing}
                    onCancelTitleEditing={() => setTitleEditing(false)}
                    syncError={PUBLIC_MODE ? currentProject?.syncError : undefined}
                    onRetrySync={() => {
                        const state = useCanvasStore.getState();
                        const draft = state.openProject(projectId);
                        if (draft?.syncError && canPersistCanvas()) state.setProjectSyncError(draft, undefined);
                    }}
                    canUndo={historyState.canUndo && !pendingImageUploadsRef.current.size}
                    canRedo={historyState.canRedo && !pendingImageUploadsRef.current.size}
                    onHome={() => navigate("/")}
                    onProjects={() => navigate("/canvas")}
                    onCreateProject={createAndOpenProject}
                    onCreateBranch={() => void createProjectBranch()}
                    onDeleteProject={deleteCurrentProject}
                    onExportProject={exportCurrentProject}
                    onImportImage={() => handleUploadRequest()}
                    onOpenPlugins={PUBLIC_MODE ? undefined : () => setPluginManagerOpen(true)}
                    onUndo={undoCanvas}
                    onRedo={redoCanvas}
                    saveStatus={localSave === "failed" ? "本机保存失败" : localSave === "saving" ? "本机保存中" :
                        !PUBLIC_MODE ? "本机已保存" : currentProject?.syncError ? "同步失败" :
                        currentProject?.pendingSync !== false ? "等待同步" : "云端已保存"}
                    onOpenRecoveries={showRecoveries}
                    snapshots={snapshots}
                    onCreateSnapshot={handleCreateSnapshot}
                    onRestoreSnapshot={handleRestoreSnapshot}
                    agentOpen={agentPanelOpen}
                    compactAgentStatus={{ connected: localAgentConnected, enabled: localAgentEnabled, activity: localAgentActivity }}
                    onToggleAgent={toggleAgentPanel}
                />

                {referenceSelectionNodeId ? (
                    <div data-canvas-no-zoom className="absolute left-1/2 top-16 z-[130] flex w-max max-w-[calc(100%-24px)] -translate-x-1/2 items-center gap-3 px-3 text-sm" style={{ background: theme.toolbar.panel, color: theme.node.text }}>
                        <span role="status">点击素材或分组添加参考，可连续选择</span>
                        <button type="button" className="min-h-11 shrink-0 px-2 font-medium hover:bg-black/5 dark:hover:bg-white/10" onClick={() => setReferenceSelectionNodeId(null)}>完成</button>
                    </div>
                ) : null}

                <InfiniteCanvas
                    containerRef={containerRef}
                    viewport={viewport}
                    backgroundMode={backgroundMode}
                    transparentBackground={canvasBackdropEnabled}
                    onViewportChange={(next) => {
                        setViewport(next);
                        setContextMenu(null);
                    }}
                    onCanvasMouseDown={handleCanvasMouseDown}
                    onCanvasDeselect={deselectCanvas}
                    onCanvasDoubleClick={(event) => {
                        if (referenceSelectionRef.current) return;
                        setContextMenu(null);
                        setNodeCreatePosition(screenToCanvas(event.clientX, event.clientY));
                    }}
                    onContextMenu={preventCanvasContextMenu}
                    onDrop={handleDrop}
                    overlay={
                        nodes.length === 0 ? (
                            <section className="pointer-events-auto w-full max-w-xl border border-stone-300/80 bg-white/85 p-5 shadow-xl backdrop-blur-md dark:border-white/10 dark:bg-stone-950/75">
                                <div className="text-center">
                                    <div className="text-base font-semibold">从一个动作开始</div>
                                    <p className="mt-1 text-xs leading-5 text-stone-500 dark:text-stone-400">上传素材、开始生图，或先写下你的创作想法。</p>
                                </div>
                                <div className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-3">
                                    <button
                                        type="button"
                                        className="flex min-h-24 flex-col items-center justify-center gap-2 border border-stone-200 bg-white px-3 py-3 text-sm transition hover:border-stone-400 hover:bg-stone-50 dark:border-white/10 dark:bg-white/[0.04] dark:hover:border-white/25 dark:hover:bg-white/[0.08]"
                                        onClick={(event) => {
                                            event.stopPropagation();
                                            handleUploadRequest();
                                        }}
                                    >
                                        <ImagePlus className="size-5" />
                                        <span>上传素材</span>
                                    </button>
                                    <button
                                        type="button"
                                        className="flex min-h-24 flex-col items-center justify-center gap-2 border border-stone-200 bg-white px-3 py-3 text-sm transition hover:border-stone-400 hover:bg-stone-50 dark:border-white/10 dark:bg-white/[0.04] dark:hover:border-white/25 dark:hover:bg-white/[0.08]"
                                        onClick={(event) => {
                                            event.stopPropagation();
                                            const center = getCanvasCenter();
                                            createNode(CanvasNodeType.Config, center);
                                            setViewport(firstConfigView(size, getNodeSpec(CanvasNodeType.Config), center, window.innerWidth < 640));
                                        }}
                                    >
                                        <Sparkles className="size-5" />
                                        <span>开始生图</span>
                                    </button>
                                    <button
                                        type="button"
                                        className="flex min-h-24 flex-col items-center justify-center gap-2 border border-stone-200 bg-white px-3 py-3 text-sm transition hover:border-stone-400 hover:bg-stone-50 dark:border-white/10 dark:bg-white/[0.04] dark:hover:border-white/25 dark:hover:bg-white/[0.08]"
                                        onClick={(event) => {
                                            event.stopPropagation();
                                            createNode(CanvasNodeType.Text);
                                        }}
                                    >
                                        <Type className="size-5" />
                                        <span>添加文字</span>
                                    </button>
                                </div>
                            </section>
                        ) : null
                    }
                >
                    <svg className="absolute left-0 top-0 size-px overflow-visible" style={{ pointerEvents: "none", transform: "translateZ(0)", zIndex: 0 }}>
                        {connections
                            .filter((connection) => {
                                const from = nodeById.get(connection.fromNodeId);
                                const to = nodeById.get(connection.toNodeId);
                                return Boolean(
                                    from && to && !(from.metadata?.hidden && to.metadata?.hidden) && isConnectionInViewport(from, to, visibleBounds) && !isHiddenBatchConnectionEndpoint(from, nodes, nodeById) && !isHiddenBatchConnectionEndpoint(to, nodes, nodeById),
                                );
                            })
                            .map((connection) => {
                                const from = nodeById.get(connection.fromNodeId);
                                const to = nodeById.get(connection.toNodeId);
                                if (!from || !to) return null;

                                return (
                                    <ConnectionPath
                                        key={connection.id}
                                        connection={connection}
                                        from={from}
                                        to={to}
                                        active={selectedConnectionId === connection.id || relatedHighlight.connectionIds.has(connection.id)}
                                        onSelect={() => {
                                            setSelectedConnectionId(connection.id);
                                            setSelectedNodeIds(new Set());
                                            setContextMenu(null);
                                        }}
                                        onContextMenu={(event) => {
                                            setSelectedConnectionId(connection.id);
                                            setSelectedNodeIds(new Set());
                                            setContextMenu({ type: "connection", x: event.clientX, y: event.clientY, connectionId: connection.id });
                                        }}
                                    />
                                );
                            })}
                        {effects !== "silent" && canEdit && (
                            <ImperialEdgeFlow ref={edgeFlow} viewport={viewport} container={containerRef}
                                busy={isNodeDragging || isNodeResizing || !!connectingParams || !!selectionBox} effects={effects} />
                        )}
                        {connectingParams ? <ActiveConnectionPath node={nodeById.get(connectingParams.nodeId)} handle={connectingParams} mouseWorld={mouseWorld} target={connectionTargetNodeId ? nodeById.get(connectionTargetNodeId) : undefined} /> : null}
                    </svg>

                    {guides.length > 0 && (
                        <svg aria-hidden="true" data-canvas-guides className="pointer-events-none absolute left-0 top-0 z-[80] size-px overflow-visible" stroke={theme.node.text} strokeWidth={1.5 / viewport.k}>
                            {guides.map(({ axis, position, start, end }) => axis === "x"
                                ? <line key={axis} x1={position} x2={position} y1={start} y2={end} />
                                : <line key={axis} y1={position} y2={position} x1={start} x2={end} />)}
                        </svg>
                    )}
                    {visibleNodes.map((node) => (
                        <CanvasNode
                            key={node.id}
                            data={node}
                            scale={viewport.k}
                            isSelected={selectedNodeIds.has(node.id)}
                            isRelated={relatedHighlight.nodeIds.has(node.id)}
                            isFocusRelated={activeNodeId === node.id}
                            isConnectionTarget={connectionTargetNodeId === node.id}
                            isConnecting={Boolean(connectingParams)}
                            isDouEmperor={isDouEmperor}
                            editRequestNonce={editingNodeId === node.id ? editRequestNonce : 0}
                            showPanel={dialogNodeId === node.id && !selectionBox && !isNodeResizing && !getNodeDefinition(node.type)?.hidePanel}
                            batchCount={batchChildCountById.get(node.id) || 0}
                            groupChildCount={groupChildCountById.get(node.id) || 0}
                            isGroupDropTarget={dropTargetGroupId === node.id}
                            batchExpanded={Boolean(node.metadata?.imageBatchExpanded)}
                            batchClosing={Boolean(node.metadata?.batchRootId && collapsingBatchIds.has(node.metadata.batchRootId))}
                            batchOpening={openingBatchIds.has(node.id)}
                            batchRecovering={collapsingBatchIds.has(node.id)}
                            batchMotion={batchMotionById.get(node.id)}
                            showImageInfo={showImageInfo}
                            mentionReferences={mentionReferencesByNodeId.get(node.id) || EMPTY_REFERENCES}
                            referenceResources={referencesByNodeId.get(node.id) || EMPTY_REFERENCES}
                            isSelectingReferences={Boolean(referenceSelectionNodeId)}
                            onStartReferenceSelection={startReferenceSelection}
                            onDisconnectReference={disconnectReference}
                            pluginHost={pluginHost}
                            registryVersion={nodeRegistryVersion}
                            renderPanel={renderNodePanel}
                            renderNodeContent={renderNodeContentPanel}
                            onPointerDown={handleNodePointerDown}
                            onSelectCapture={handleNodeSelectCapture}
                            onHoverStart={handleNodeHoverStart}
                            onHoverEnd={handleNodeHoverEnd}
                            onConnectStart={handleConnectStart}
                            onResizeStart={handleNodeResizeStart}
                            onResize={handleNodeResize}
                            onResizeEnd={handleNodeResizeEnd}
                            onContentChange={handleNodeContentChange}
                            onTitleChange={handleNodeTitleChange}
                            onToggleBatch={toggleBatchExpanded}
                            onSetBatchPrimary={setBatchPrimary}
                            onRetry={handleNodeRetry}
                            onGenerateImage={generateImageFromTextNode}
                            onViewImage={handleNodeViewImage}
                            onImageLoad={handleCanvasImageLoad}
                            onContextMenu={handleNodeContextMenu}
                        />
                    ))}

                    {selectionBounds && !isNodeDragging ? (
                        <svg
                            className="pointer-events-none absolute z-[100] overflow-visible"
                            style={{ left: selectionBounds.left - 8, top: selectionBounds.top - 8, width: selectionBounds.right - selectionBounds.left + 16, height: selectionBounds.bottom - selectionBounds.top + 16 }}
                        >
                            <rect width="100%" height="100%" fill="none" stroke={theme.canvas.selectionStroke} strokeWidth={1 / viewport.k} strokeDasharray={`${6 / viewport.k} ${4 / viewport.k}`} />
                        </svg>
                    ) : null}
                    {selectionBox ? (
                        <svg
                            className="pointer-events-none absolute z-[100] overflow-visible"
                            style={{
                                left: Math.min(selectionBox.startWorldX, selectionBox.currentWorldX),
                                top: Math.min(selectionBox.startWorldY, selectionBox.currentWorldY),
                                width: Math.abs(selectionBox.currentWorldX - selectionBox.startWorldX),
                                height: Math.abs(selectionBox.currentWorldY - selectionBox.startWorldY),
                            }}
                        >
                            <rect width="100%" height="100%" fill={theme.canvas.selectionFill} stroke={theme.canvas.selectionStroke} strokeOpacity={0.55} strokeWidth={1 / viewport.k} strokeDasharray={`${6 / viewport.k} ${4 / viewport.k}`} />
                        </svg>
                    ) : null}
                    {pendingConnectionCreate ? <ConnectionCreateMenu pending={pendingConnectionCreate} scale={viewport.k} onCreate={(type) => createConnectedNode(type, pendingConnectionCreate)} onClose={cancelPendingConnectionCreate} /> : null}
                    {nodeCreatePosition ? (
                        <NodeCreateMenu
                            position={nodeCreatePosition}
                            scale={viewport.k}
                            onCreate={(type) => {
                                createNode(type, nodeCreatePosition);
                                setNodeCreatePosition(null);
                            }}
                            onClose={() => setNodeCreatePosition(null)}
                        />
                    ) : null}
                </InfiniteCanvas>

                {!isNodeDragging && !isNodeResizing && (hasMultipleSelectedNodes || canUngroupSelection) ? (
                    <CanvasSelectionToolbar count={selectedNodes.length} canGroup={canGroupSelection} canUngroup={canUngroupSelection} onGroup={() => changeSelectionGroup(false)} onUngroup={() => changeSelectionGroup(true)} />
                ) : null}
                {toolbarNode?.type === CanvasNodeType.Video && toolbarNode.metadata?.videoTask && !isNodeDragging ? (
                    <div className="absolute right-4 top-14 z-[110] flex gap-2 text-xs" style={{ color: theme.toolbar.item, background: theme.toolbar.panel }}>
                        <button type="button" className="px-3 py-2 hover:bg-black/5 dark:hover:bg-white/10" disabled={generationRequestsRef.current.has(toolbarNode.id)} onClick={() => void resumeCanvasVideoTask(toolbarNode)}>
                            获取任务结果
                        </button>
                        {toolbarNode.metadata.status === NODE_STATUS_LOADING ? (
                            <button type="button" className="px-3 py-2 hover:bg-black/5 dark:hover:bg-white/10" onClick={() => stopGenerationByRunningId(generationRequestsRef.current.get(toolbarNode.id)?.runningNodeId || toolbarNode.id)}>
                                暂停获取
                            </button>
                        ) : null}
                    </div>
                ) : null}
                <CanvasNodeHoverToolbar
                    node={referenceSelectionNodeId || hasMultipleSelectedNodes || isNodeDragging || isNodeResizing || nodeImageSettingsOpen ? null : toolbarNode}
                    viewport={viewport}
                    extraTools={toolbarNode ? buildNodeToolbarItems(toolbarNode) : undefined}
                    onKeep={keepNodeToolbar}
                    onLeave={hideNodeToolbar}
                    onInfo={(node) => setInfoNodeId(node.id)}
                    onEditText={openTextEditor}
                    onDecreaseFont={(node) => handleFontSizeChange(node.id, Math.max(10, (node.metadata?.fontSize || 14) - 2))}
                    onIncreaseFont={(node) => handleFontSizeChange(node.id, Math.min(32, (node.metadata?.fontSize || 14) + 2))}
                    onToggleDialog={(node) => setDialogNodeId((current) => (current === node.id ? null : node.id))}
                    onGenerateImage={generateImageFromTextNode}
                    onUpload={(node) => handleUploadRequest(node.id)}
                    onDownload={downloadNodeImage}
                    onSaveAsset={(node) => void saveNodeAsset(node)}
                    onMaskEdit={(node) => setMaskEditNodeId(node.id)}
                    onCrop={(node) => setCropNodeId(node.id)}
                    onSplit={(node) => setSplitNodeId(node.id)}
                    onUpscale={(node) => setUpscaleNodeId(node.id)}
                    onAngle={(node) => setAngleNodeId(node.id)}
                    onLighting={(node) => setLightingNodeId(node.id)}
                    onViewImage={(node) => setPreviewNodeId(node.id)}
                    onReversePrompt={createImageReversePromptNodes}
                    onRetry={(node) => void handleRetryNode(node)}
                    onToggleFreeResize={(node) => toggleNodeFreeResize(node.id)}
                    onDelete={(node) => deleteNodes(new Set([node.id]))}
                />

                <CanvasToolbar
                    selectedCount={selectedNodeIds.size}
                    onFocusSelected={() => {
                        const nodeId = selectedNodeIdsRef.current.values().next().value;
                        if (nodeId) focusNode(nodeId);
                    }}
                    canUndo={historyState.canUndo}
                    canRedo={historyState.canRedo}
                    backgroundMode={backgroundMode}
                    showImageInfo={showImageInfo}
                    canvasBackdropEnabled={canvasBackdropEnabled}
                    allSelectedLocked={allSelectedLocked}
                    allSelectedHidden={allSelectedHidden}
                    onAddImage={() => createNode(CanvasNodeType.Image)}
                    onAddVideo={() => createNode(CanvasNodeType.Video)}
                    onAddAudio={() => createNode(CanvasNodeType.Audio)}
                    onAddText={() => createNode(CanvasNodeType.Text)}
                    onAddConfig={() => createNode(CanvasNodeType.Config)}
                    onAddGroup={() => createNode(CanvasNodeType.Group)}
                    onAddExtensionNode={(type) => createNode(type)}
                    onUndo={undoCanvas}
                    onRedo={redoCanvas}
                    onUpload={() => handleUploadRequest()}
                    onDelete={() => deleteNodes(new Set(selectedNodeIds))}
                    onClear={() => setClearConfirmOpen(true)}
                    onDeselect={deselectCanvas}
                    onBackgroundModeChange={setBackgroundMode}
                    onShowImageInfoChange={setShowImageInfo}
                    onCanvasBackdropEnabledChange={setCanvasBackdropEnabled}
                    onToggleLock={() => toggleSelectedNodeFlag("locked")}
                    onToggleHidden={() => toggleSelectedNodeFlag("hidden")}
                    onAlign={alignSelectedNodes}
                    onCompare={openVersionCompare}
                />

                {isMiniMapOpen ? (
                    <Suspense fallback={null}>
                        <Minimap nodes={nodes} viewport={viewport} viewportSize={size} onViewportChange={setViewport} />
                    </Suspense>
                ) : null}

                <CanvasZoomControls scale={viewport.k} onScaleChange={setZoomScale} onReset={resetViewport} isMiniMapOpen={isMiniMapOpen} onToggleMiniMap={() => setIsMiniMapOpen((value) => !value)} />

                {versionCompareOpen ? (
                    <Suspense fallback={<CanvasToolLoading />}>
                        <CanvasVersionCompareDialog nodes={nodes.filter((node) => node.type === CanvasNodeType.Image && Boolean(node.metadata?.content))} selectedIds={selectedNodeIds} open onClose={() => setVersionCompareOpen(false)} onAdopt={(work) => {
                            if (!canPersistCanvas()) return;
                            navigate("/image", { state: issueTransfer(PUBLIC_MODE ? toolUserId : "local", { kind: "recipe", work, source: "洞天" }) });
                        }} />
                    </Suspense>
                ) : null}

                {contextMenu ? (
                    <CanvasNodeContextMenu
                        menu={contextMenu}
                        toolsDisabled={Boolean(contextToolNode?.metadata?.locked || contextToolNode?.metadata?.uploading || contextToolNode?.metadata?.status === "loading")}
                        onCamera={
                            contextToolNode && [CanvasNodeType.Image, CanvasNodeType.Video, CanvasNodeType.Config].includes(contextToolNode.type as CanvasNodeType)
                                ? () => {
                                      setCameraNodeId(contextToolNode.id);
                                      setContextMenu(null);
                                  }
                                : undefined
                        }
                        onMediaTools={
                            contextToolNode && [CanvasNodeType.Video, CanvasNodeType.Audio].includes(contextToolNode.type as CanvasNodeType) && contextToolNode.metadata?.content
                                ? () => {
                                      setMediaNodeId(contextToolNode.id);
                                      setContextMenu(null);
                                  }
                                : undefined
                        }
                        onClose={() => setContextMenu(null)}
                        onDuplicate={() => {
                            if (contextMenu.type !== "node") return;
                            duplicateNode(contextMenu.nodeId);
                            setContextMenu(null);
                        }}
                        onDelete={() => {
                            if (contextMenu.type === "node") {
                                deleteNodes(new Set([contextMenu.nodeId]));
                            } else {
                                deleteConnection(contextMenu.connectionId);
                            }
                            setContextMenu(null);
                        }}
                    />
                ) : null}

                <input ref={imageInputRef} type="file" multiple accept="image/*,video/*,audio/mpeg,audio/wav,audio/x-wav,.mp3,.wav" className="hidden" onChange={handleImageInputChange} />

                <CanvasNodeInfoModal node={infoNode} open={Boolean(infoNode)} onClose={() => setInfoNodeId(null)} />
                {pluginManagerOpen ? (
                    <Suspense fallback={<CanvasToolLoading />}>
                        <CanvasPluginManagerModal open onClose={() => setPluginManagerOpen(false)} />
                    </Suspense>
                ) : null}

                {cameraNode ? (
                    <Suspense fallback={<CanvasToolLoading />}>
                        <CanvasCameraDialog
                            open
                            settings={cameraNode.metadata?.camera}
                            onClose={() => setCameraNodeId(null)}
                            onSave={(camera) => {
                                if (nodesRef.current.find((node) => node.id === cameraNode.id)?.metadata?.locked) {
                                    message.warning("请先解锁节点");
                                    return;
                                }
                                handleConfigNodeChange(cameraNode.id, { camera });
                                setCameraNodeId(null);
                            }}
                        />
                    </Suspense>
                ) : null}
                {mediaToolNode ? (
                    <Suspense fallback={<CanvasToolLoading />}>
                        <CanvasMediaToolsDialog open node={mediaToolNode} onClose={() => setMediaNodeId(null)} onResult={insertMediaToolResult} />
                    </Suspense>
                ) : null}
                {cropNode?.metadata?.content ? (
                    <Suspense fallback={<CanvasToolLoading />}>
                        <CanvasNodeCropDialog
                            dataUrl={cropNode.metadata.content}
                            imageWidth={cropNode.metadata.naturalWidth}
                            imageHeight={cropNode.metadata.naturalHeight}
                            open
                            onClose={() => setCropNodeId(null)}
                            onConfirm={(crop) => void cropImageNode(cropNode!, crop)}
                        />
                    </Suspense>
                ) : null}

                {maskEditNode?.metadata?.content ? (
                    <Suspense fallback={<CanvasToolLoading />}>
                        <CanvasNodeMaskEditDialog
                            dataUrl={maskEditNode.metadata.content}
                            imageWidth={maskEditNode.metadata.naturalWidth}
                            imageHeight={maskEditNode.metadata.naturalHeight}
                            open
                            onClose={() => setMaskEditNodeId(null)}
                            onConfirm={(payload) => void maskEditImageNode(maskEditNode!, payload)}
                        />
                    </Suspense>
                ) : null}

                {splitNode?.metadata?.content ? (
                    <Suspense fallback={<CanvasToolLoading />}>
                        <CanvasNodeSplitDialog
                            dataUrl={splitNode.metadata.content}
                            imageWidth={splitNode.metadata.naturalWidth}
                            imageHeight={splitNode.metadata.naturalHeight}
                            open
                            onClose={() => setSplitNodeId(null)}
                            onConfirm={(params) => void splitImageNode(splitNode!, params)}
                        />
                    </Suspense>
                ) : null}

                {upscaleNode?.metadata?.content ? (
                    <Suspense fallback={<CanvasToolLoading />}>
                        <CanvasNodeUpscaleDialog
                            dataUrl={upscaleNode.metadata.content}
                            imageWidth={upscaleNode.metadata.naturalWidth}
                            imageHeight={upscaleNode.metadata.naturalHeight}
                            open
                            onClose={() => setUpscaleNodeId(null)}
                            onConfirm={(params) => void upscaleImageNode(upscaleNode!, params)}
                        />
                    </Suspense>
                ) : null}

                {angleNode?.metadata?.content ? (
                    <Suspense fallback={<CanvasToolLoading />}>
                        <CanvasNodeAngleDialog dataUrl={angleNode.metadata.content} modelLabel={modelOptionName(buildGenerationConfig(effectiveConfig, angleNode, "image").model)} open onClose={() => setAngleNodeId(null)} onConfirm={(params) => generateAngleNode(angleNode!, params)} />
                    </Suspense>
                ) : null}

                {lightingNode?.metadata?.content ? (
                    <Suspense fallback={<CanvasToolLoading />}>
                        <CanvasNodeLightingDialog dataUrl={lightingNode.metadata.content} open onClose={() => setLightingNodeId(null)} onConfirm={(params) => void generateLightingNode(lightingNode!, params)} />
                    </Suspense>
                ) : null}

                <Modal
                    title="图片详情"
                    open={Boolean(previewNode?.metadata?.content)}
                    centered
                    onCancel={() => setPreviewNodeId(null)}
                    footer={null}
                    width="auto"
                    styles={{ body: { padding: 0, display: "flex", justifyContent: "center", alignItems: "center", maxHeight: "80vh" } }}
                >
                    {previewNode?.metadata?.content ? <img src={previewNode.metadata.content} alt={previewNode.title || "图片"} style={{ maxWidth: "100%", maxHeight: "80vh", objectFit: "contain" }} /> : null}
                </Modal>

                <Modal title="本机恢复点" open={recoveries !== null} onCancel={() => setRecoveries(null)} footer={null} centered>
                    <p className="mb-3 text-sm opacity-70">仅保存在此浏览器，每张画布最多 3 个，账号共 12 个、24 MB。素材沿用原文件。恢复会新建副本，保留当前画布。</p>
                    {!recoveries?.length && <p>暂无恢复点。清空、恢复快照或出现同步冲突前会自动保留当前内容。</p>}
                    {recoveries?.map(item => (
                        <div key={item.id} className="flex items-center justify-between gap-2 border-t border-current/10 py-3">
                            <span>{item.title} · {item.nodes.length} 个节点</span>
                            <Button onClick={() => restoreCopy(item)}>恢复为副本</Button>
                        </div>
                    ))}
                </Modal>
                <Modal
                    title="清空画布？"
                    open={clearConfirmOpen}
                    centered
                    closable={!savingRecovery}
                    onCancel={() => { if (!savingRecovery) setClearConfirmOpen(false); }}
                    footer={
                        <>
                            <Button disabled={savingRecovery} onClick={() => setClearConfirmOpen(false)}>取消</Button>
                            <Button danger type="primary" loading={savingRecovery} onClick={async () => {
                                setSavingRecovery(true);
                                try {
                                    if (await protectEdits("清空前") && canPersistCanvas()) clearCanvas();
                                } finally { setSavingRecovery(false); }
                            }}>
                                清空
                            </Button>
                        </>
                    }
                >
                    <p className="text-sm opacity-60">这会删除当前画布上的所有节点和连线。清空前会在本机保存恢复点。</p>
                </Modal>

                {assetPickerOpen ? (
                    <Suspense fallback={<CanvasToolLoading />}>
                        <AssetPickerModal open onInsert={handleAssetInsert} onClose={() => setAssetPickerOpen(false)} />
                    </Suspense>
                ) : null}
            </section>
        </main>
    );
}

function CanvasToolLoading() {
    return (
        <div className="fixed inset-0 z-[1000] grid place-items-center bg-black/10 backdrop-blur-[1px]" aria-live="polite">
            <span className="rounded border border-stone-200 bg-background px-4 py-2 text-sm text-stone-600 shadow-xl dark:border-stone-700 dark:text-stone-300">正在打开工具...</span>
        </div>
    );
}
