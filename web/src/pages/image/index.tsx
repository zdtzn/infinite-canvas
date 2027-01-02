import { Archive, ArrowLeft, ArrowRight, BookOpen, CheckSquare, ChevronDown, ClipboardPaste, Eye, FolderPlus, ImagePlus, LoaderCircle, PenLine, Plus, RefreshCw, RotateCcw, Scan, Search, SlidersHorizontal, Sparkles, Trash2, Upload } from "lucide-react";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router-dom";
import { App, Button, Checkbox, Input, Modal, Pagination, Popover, Select, Tag, Tooltip } from "antd";

import { changeRecipeReferences, duplicateImageJob, removeRecipeReference, resolveReferences, type RecipeReference } from "@/lib/image-recipe";
import { TaskSupport, CopyDraftReport } from "./task-support";
import { DraftTools, ReferenceBindings } from "./draft-tools";
import { useImageDraft } from "./use-image-draft";
import { ModelPicker } from "@/components/model-picker";
import { ImagePromptOptimizer } from "@/components/prompts/image-prompt-optimizer";
import { useWorkStars } from "@/hooks/use-work-stars";
import { StarredWorks } from "./starred-works";
import { createStar } from "@/services/work-stars";
import { useWorkTransfer } from "@/hooks/use-work-transfer";
import { usePromptAdoption, usePromptTransfer } from "@/hooks/use-prompt-adoption";
import type { InsertAssetPayload } from "@/components/canvas/asset-picker-modal";
import { DeferredImage } from "@/components/ui/deferred-image";
import { canvasThemes } from "@/lib/canvas-theme";
import { friendlyErrorMessage, isImageSubmissionUnconfirmed, userFacingErrorMessage } from "@/lib/friendly-error";
import { normalizeMediaFile } from "@/lib/canvas/media-file";
import { imageReferenceLabel, missingImageReferenceNumbers } from "@/lib/image-reference-prompt";
import { imageGenerationQualityLabel, imageOutputFormatLabel, imageResolutionLabel, imageSizeLabel } from "@/lib/image-setting-labels";
import { modelOptionLabel, modelPreflight, normalizeImageSizeSelection, resolveModelRequestConfig, resolveModelScript, useConfigStore, useEffectiveConfig, type AiConfig } from "@/stores/use-config-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { nanoid } from "nanoid";
import { formatDuration } from "@/lib/image-utils";
import { GenerationElapsed } from "@/components/image/generation-elapsed";
import { settleWithConcurrency } from "@/lib/async-pool";
import { getClipboardImageFiles } from "@/lib/image-clipboard";
import { convertImageOutput, resolveImageUrl, uploadImage } from "@/services/image-storage";
import {
    cancelImageGeneration,
    getImageGenerationJobsSnapshot,
    getImageGenerationSnapshot,
    selectImageGenerationJob,
    replaceImageGenerationResult,
    removeCompletedImageGenerationJobs,
    retryImageGeneration,
    retryImageGenerationArchive,
    startImageGeneration,
    subscribeImageGeneration,
    type GeneratedImage,
    type GenerationResult,
    type ImageGenerationSnapshot,
} from "@/services/image-generation-runtime";
import { IMAGE_WORKBENCH_ASSET_SOURCE } from "@/stores/asset-source";
import { useAssetStore } from "@/stores/use-asset-store";
import { assetSaveMessage } from "@/stores/asset-sync-queue";
import { useWorkbenchAgentStore } from "@/stores/use-workbench-agent-store";
import type { ReferenceImage } from "@/types/image";
import { resolveImageModelSettings } from "@/stores/image-model-settings";
import { resolveImageSlotConcurrency } from "@/stores/model-capabilities";
import { limitImageReferenceAdditions } from "@/lib/image-references";
import { cultivationProfileQueryKey, useCultivationProfile } from "@/features/cultivation/queries";
import { useImperialMode } from "@/features/cultivation/imperial-mode";
import { GenerationFailureToast, generationFailureFeedback, generationFailureText } from "@/features/cultivation/generation-messages";
import { cultivationGenerationBlockReason, cultivationRefundNotice, imageQuotaText, requiredCultivationCapabilities } from "@/features/cultivation/utils";
import { PUBLIC_MODE } from "@/constant/runtime-config";
import { deleteGenerationHistoryRecords, loadGenerationHistoryPage, migrateLocalGenerationHistoryOnce, persistGenerationHistoryRecord } from "@/services/generation-history";
import { mergePersistedImagesIntoHistoryRecord, mergeServerJobsIntoImageHistory, serverJobModelValue } from "@/services/image-generation-history";
import { archiveDeferredServerJob, fetchServerJobs, type ServerJob } from "@/services/server-api";
import { useUserStore } from "@/stores/use-user-store";
import { lazyRoute } from "@/lib/lazy-route";
import { workRecipe } from "@/lib/work-recipe";
import { creativeImageTransferState, type CreativeImageTransfer } from "@/lib/creative-image-transfer";
import { preloadRoute } from "@/lib/route-loaders";
import type { ResultContinueAction } from "./result-image-card";
import { ReferenceUploads } from "./reference-uploads";
import { summarizeImageTasks } from "./task-summary";
import { useGenerationSettlement } from "@/features/cultivation/use-generation-settlement";
import { saveResultAsset } from "./result-asset";
import { resultMoment, allCompleted } from "./image-moments";
import { imageHistorySummary } from "./history-summary";
import { PendingImageCard } from "./pending-image-card";
import { localEditRatio, type LocalImageEdit } from "./local-image-edit";

const loadPromptSelectDialog = () => import("@/components/prompts/prompt-select-dialog").then((module) => ({ default: module.PromptSelectDialog }));
const loadAssetPickerModal = () => import("@/components/canvas/asset-picker-modal").then((module) => ({ default: module.AssetPickerModal }));
const PromptSelectDialog = lazyRoute(loadPromptSelectDialog);
const AssetPickerModal = lazyRoute(loadAssetPickerModal);
const ImperialResultEffect = lazyRoute(() => import("./imperial-result-effect"));
const ResultImageCard = lazyRoute(() => import("./result-image-card").then((module) => ({ default: module.ResultImageCard })));
const FailedImageCard = lazyRoute(() => import("./failed-image-card").then((module) => ({ default: module.FailedImageCard })));
const LocalImageEditDialog = lazyRoute(() => import("./local-image-edit-dialog").then((module) => ({ default: module.LocalImageEditDialog })));
const ImageSettingsPanel = lazyRoute(() => import("@/components/image-settings-panel").then((module) => ({ default: module.ImageSettingsPanel })));

const preloadPromptSelectDialog = () => void loadPromptSelectDialog().catch(() => undefined);
const preloadAssetPickerModal = () => void loadAssetPickerModal().catch(() => undefined);
const HISTORY_PAGE_SIZE = 18;
const HISTORY_SEARCH_DELAY_MS = 350;

type GenerationLog = {
    id: string;
    createdAt: number;
    updatedAt?: number;
    ownerUserId?: string;
    serverJobIds?: string[];
    unconfirmed?: boolean;
    title: string;
    prompt: string;
    time: string;
    model: string;
    config: GenerationLogConfig;
    references: ReferenceImage[];
    mask?: ReferenceImage;
    hasMask?: boolean;
    durationMs: number;
    successCount: number;
    failCount: number;
    imageCount: number;
    size: string;
    quality: string;
    status: "成功" | "失败";
    images: GeneratedImage[];
    thumbnails: string[];
};

type GenerationLogConfig = Pick<AiConfig, "model" | "imageModel" | "quality" | "imageQuality" | "imageOutputFormat" | "size" | "count" | "background">;

type UpdateAiConfig = <K extends keyof AiConfig>(key: K, value: AiConfig[K]) => void;

let logStorePromise: Promise<ReturnType<(typeof import("localforage"))["createInstance"]>> | undefined;

function getLogStore() {
    if (!logStorePromise) {
        logStorePromise = import("localforage").then(({ default: localforage }) => localforage.createInstance({ name: "infinite-canvas", storeName: "image_generation_logs" }));
    }
    return logStorePromise;
}

export default function ImagePage() {
    const owner = useUserStore((state) => PUBLIC_MODE ? state.user?.id || "" : "local");
    return <ImageWorkspace key={owner} historyUserId={owner} />;
}

function ImageWorkspace({ historyUserId }: { historyUserId: string }) {
    const { message, modal } = App.useApp();
    const navigate = useNavigate();
    const location = useLocation();
    const queryClient = useQueryClient();
    const { data: cultivationProfile } = useCultivationProfile();
    const { effects, isDouEmperor } = useImperialMode();
    const notifySuccess = useGenerationSettlement();
    const stars = useWorkStars(historyUserId, isDouEmperor);
    const resultTransferLifetimeRef = useRef({ mounted: false, version: 0 });
    useEffect(() => {
        const lifetime = resultTransferLifetimeRef.current;
        lifetime.mounted = true;
        lifetime.version += 1;
        // Subscribe synchronously so an A -> B -> A switch cannot disappear in a batched render.
        const unsubscribe = useUserStore.subscribe((state, previous) => {
            if (PUBLIC_MODE && state.user?.id !== previous.user?.id) lifetime.version += 1;
        });
        return () => {
            lifetime.mounted = false;
            lifetime.version += 1;
            unsubscribe();
        };
    }, []);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const replaceFileInputRef = useRef<HTMLInputElement>(null);
    const replacementIdRef = useRef<string | null>(null);
    const promptInput = useRef<React.ComponentRef<typeof Input.TextArea>>(null);
    const main = useRef<HTMLElement>(null);
    const [pane, setPane] = useState<"editor" | "results">("editor");
    const showPane = (value: typeof pane) => {
        setPane(value);
        main.current?.scrollTo({ top: 0 });
    };
    const defaults = useEffectiveConfig();
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const assets = useAssetStore((state) => state.assets);
    const saveAsset = useAssetStore((state) => state.saveAsset);
    const draft = useImageDraft(historyUserId, defaults);
    const { config: effectiveConfig, updateConfig, adoptAccountSettings, recipe, setRecipe, setPrompt, remember } = draft;
    const { prompt, references } = recipe;
    const adoptText = useCallback((value: string) => { remember(); setPrompt(value); }, [remember, setPrompt]);
    const adoptPrompt = usePromptAdoption(prompt, adoptText, historyUserId);
    usePromptTransfer(adoptPrompt, draft.ready);
    const { dialog: transferDialog, previewStar } = useWorkTransfer(historyUserId, draft.ready && !!draft.key, adoptPrompt, (next, config) => {
        referenceQueue.reset();
        draft.replace(next, config);
        showPane("editor");
    });
    const insertMention = (token: string) => {
        const field = promptInput.current?.resizableTextArea?.textArea;
        const start = field?.selectionStart ?? prompt.length;
        const end = field?.selectionEnd ?? prompt.length;
        const text = (start && !/\s/.test(prompt[start - 1]) ? " " : "") + token + " ";
        setPrompt(prompt.slice(0, start) + text + prompt.slice(end));
        requestAnimationFrame(() => {
            field?.focus({ preventScroll: true });
            field?.setSelectionRange(start + text.length, start + text.length);
        });
    };
    const [referenceUploads, setReferenceUploads] = useState(0);
    const referenceUploadsRef = useRef(0);
    const [referenceQueue] = useState(() => new ReferenceUploads((pending) => {
        referenceUploadsRef.current = pending;
        setReferenceUploads(pending);
    }));
    useEffect(() => () => referenceQueue.reset(), [referenceQueue, historyUserId]);
    const missingReferences = useMemo(() => missingImageReferenceNumbers(prompt, references.length), [prompt, references.length]);
    const referenceWarning = !referenceUploads && missingReferences.length
        ? `${missingReferences.slice(0, 4).map((number) => `图片${number}`).join("、")}${missingReferences.length > 4 ? "等" : ""}尚未添加，请补充参考图或修改提示词中的编号。`
        : null;
    const [logs, setLogs] = useState<GenerationLog[]>([]);
    const [historySearchDraft, setHistorySearchDraft] = useState("");
    const [historySearch, setHistorySearch] = useState("");
    const [historyModel, setHistoryModel] = useState("");
    const [historyStatus, setHistoryStatus] = useState<"" | "success" | "failure">("");
    const [historyPage, setHistoryPage] = useState(1);
    const [historyTotal, setHistoryTotal] = useState(0);
    const [historyModels, setHistoryModels] = useState<string[]>([]);
    const [historyRevision, setHistoryRevision] = useState(0);
    const [historyLoadError, setHistoryLoadError] = useState("");
    const [resultView, setResultView] = useState<"results" | "history">("results");
    const [taskPanelOpen, setTaskPanelOpen] = useState(false);
    const [promptDialogOpen, setPromptDialogOpen] = useState(false);
    const [assetPickerOpen, setAssetPickerOpen] = useState(false);
    const [savingAssetIds, setSavingAssetIds] = useState<string[]>([]);
    const [failedAssetImageIds, setFailedAssetImageIds] = useState<string[]>([]);
    const [selectedLogIds, setSelectedLogIds] = useState<string[]>([]);
    const [previewLog, setPreviewLog] = useState<GenerationLog | null>(null);
    const [previewReference, setPreviewReference] = useState<ReferenceImage | null>(null);
    const [localEditSource, setLocalEditSource] = useState<{ reference: ReferenceImage; ownerUserId: string } | null>(null);
    const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
    const [deletingLogs, setDeletingLogs] = useState(false);
    const [logsLoading, setLogsLoading] = useState(false);
    const [advancedSettingsOpen, setAdvancedSettingsOpen] = useState(false);
    const [autoRunToken, setAutoRunToken] = useState(0);
    const savingAssetIdsRef = useRef(new Set<string>());
    const historyArchiveRunsRef = useRef(new Set<string>());
    const historyRequestRef = useRef(0);
    const imageCommand = useWorkbenchAgentStore((state) => state.imageCommand);
    const clearImageCommand = useWorkbenchAgentStore((state) => state.clearImageCommand);
    const updateAgentTask = useWorkbenchAgentStore((state) => state.updateTask);
    const processedCommandRef = useRef(0);
    const agentTaskIdRef = useRef<string | undefined>(undefined);
    const generationJob = useSyncExternalStore(subscribeImageGeneration, getImageGenerationSnapshot, getImageGenerationSnapshot);
    const generationJobs = useSyncExternalStore(subscribeImageGeneration, getImageGenerationJobsSnapshot, getImageGenerationJobsSnapshot);

    useEffect(() => {
        if (!location.state?.imageTask || !draft.ready) return;
        const { imageTask, ...state } = location.state;
        if (generationJobs.some((job) => job.id === imageTask)) selectImageGenerationJob(imageTask);
        setPane("results");
        navigate(location.pathname + location.search + location.hash, { state, replace: true });
    }, [location, navigate, draft.ready, generationJobs]);

    const model = effectiveConfig.imageModel || effectiveConfig.model;
    const modelIssue = modelPreflight(effectiveConfig, model, "image");
    const canManageChannels = useUserStore((state) => !PUBLIC_MODE || Boolean(state.user?.admin));
    const resolvedImageSettings = resolveImageModelSettings(effectiveConfig, model, 10);
    const requestImageConfig = resolvedImageSettings.config;
    const activeImageCapabilities = resolvedImageSettings.capabilities;
    const appliedImageQuality = requestImageConfig.imageQuality;
    const generationCount = Number(requestImageConfig.count);
    const requiredCapabilities = requiredCultivationCapabilities({ model, quality: requestImageConfig.quality, referenceCount: references.length, hasMask: false });
    const referenceLimitReason = references.length > activeImageCapabilities.maxReferences ? `当前模型最多支持 ${activeImageCapabilities.maxReferences} 张参考图，请先移除多余图片` : null;
    const generationBlockReason =
        (!draft.ready ? "正在恢复本机草稿" : null) || modelIssue ||
        (referenceUploads ? "参考图正在处理中，请稍候" : null) ||
        (references.some((item) => !item.dataUrl) ? "有参考图缺失，请补图或明确移除" : null) ||
        (Object.keys(recipe.review).length ? "请先核对变动的参考图编号" : null) || referenceLimitReason ||
        (cultivationProfile
            ? cultivationGenerationBlockReason({
                  remainingToday: cultivationProfile.remainingToday,
                  dailyLimit: cultivationProfile.dailyLimit,
                  paidImages: cultivationProfile.paidImages,
                  unlimited: cultivationProfile.unlimited,
                  maxConcurrency: cultivationProfile.maxConcurrency,
                  capabilities: cultivationProfile.capabilities,
                  requestedCount: generationCount,
                  requiredCapabilities,
              })
            : null);
    const canGenerate = Boolean(prompt.trim()) && !generationBlockReason;
    const running = generationJob?.status === "running";
    const activeJobCount = generationJobs.filter((job) => job.status === "running").length;
    const activeTaskSummary = summarizeImageTasks(generationJobs.flatMap((job) => job.results)).activeText;
    const generateButtonLabel = activeJobCount ? (isDouEmperor ? "再起一卷 · 继续生成" : "继续生成下一组") : isDouEmperor ? "执笔天地" : "开始生成";
    const results: GenerationResult[] = previewLog
        ? previewLog.images.length
            ? previewLog.images.map((image) => ({ id: image.id, status: "success", image }))
            : previewLog.status === "失败"
              ? [{ id: previewLog.id, status: "failed", error: previewLog.unconfirmed ? "提交结果未确认" : "该次创作未留下可预览的画卷" }]
              : []
        : generationJob?.results || [];
    const resultEffect = (result: GenerationResult) => {
        if (previewLog || effects === "silent") return null;
        const moment = resultMoment(result);
        if (!moment) return null;
        const ratio = result.image ? (result.image.width > 0 && result.image.height > 0 ? result.image.width / result.image.height : 1) : undefined;
        return (
            <Suspense fallback={null}>
                <ImperialResultEffect user={historyUserId} effects={effects} moment={moment} references={generationJob?.references.length || 0} ratio={ratio} />
            </Suspense>
        );
    };
    const hasUnconfirmed = previewLog ? previewLog.unconfirmed : results.some((item) => isImageSubmissionUnconfirmed(item.error));
    const previewSummary = previewLog ? imageHistorySummary(previewLog) : null;
    const resultSaved = (image: GeneratedImage) => !failedAssetImageIds.includes(image.id) && assets.some((asset) => asset.kind === "image" && (asset.id === `image-result-${image.id}` || asset.metadata?.resultImageId === image.id || Boolean(image.storageKey && asset.data.storageKey === image.storageKey)));
    const previewReferenceIndex = previewReference ? references.findIndex((item) => item.id === previewReference.id) : -1;
    const archivedGenerationImages = generationJobs
        .flatMap((job) => job.results)
        .flatMap((result) => {
            const image = result.image;
            return result.status === "success" && image?.persisted !== false && image?.serverJobId ? [image] : [];
        });
    const archivedResultSignature = archivedGenerationImages.map((image) => `${image.id}:${image.storageKey || image.dataUrl}`).join("|");

    const replaceDraft = (prompt: string, references: ReferenceImage[]) => {
        referenceQueue.reset();
        draft.replace({ prompt, references, review: {} });
        showPane("editor");
    };

    const reorder = (index: number, offset: number) => {
        remember();
        setRecipe((value) => changeRecipeReferences(value, moveListItem(value.references, index, offset)));
    };

    const remove = (item: RecipeReference) => {
        const next = removeRecipeReference(recipe, item.id);
        if (!item.dataUrl && next.references.length === references.length) {
            modal.confirm({
                title: "同时移除这张图的名称引用？",
                content: "提示词中的 @" + item.alias + " 会一并移除。也可以保留位置并补图。",
                okText: "同时移除", cancelText: "保留位置", focusable: { autoFocusButton: "cancel" },
                onOk: () => draft.replace(removeRecipeReference(recipe, item.id, true)),
            });
        } else {
            draft.replace(next);
            if (next.references.length === references.length) message.info("已保留引用位置，点击补图或撤销");
        }
    };

    const uploadReference = async (input: Blob | string, name: string): Promise<ReferenceImage> => {
        const image = await uploadImage(input, { thumbnailMaxEdge: 1280, expectedUserId: PUBLIC_MODE ? historyUserId : undefined });
        return { id: nanoid(), name, type: image.mimeType, dataUrl: image.url, storageKey: image.storageKey, thumbnailKey: image.thumbnailKey, thumbnailUrl: image.thumbnailUrl };
    };

    const appendReferences = async (entries: Array<{ input: Blob | string | (() => Promise<ReferenceImage>); name: string }>, successMessage?: string) => {
        const limit = activeImageCapabilities.maxReferences;
        const { accepted, rejected } = limitImageReferenceAdditions(references, entries, limit);
        if (rejected) message.warning(`当前模型最多支持 ${limit} 张参考图，已忽略 ${rejected} 张`);
        if (!accepted.length || !draft.ready) return;
        // Reserve visible positions immediately. Rejected or interrupted uploads keep their slots.
        const slots = accepted.map(({ name }) => ({ id: nanoid(), name, type: "", dataUrl: "" }));
        setRecipe((value) => changeRecipeReferences(value, [...value.references, ...slots]));
        await referenceQueue.append(
            accepted.map(({ input, name }) => typeof input === "function" ? input : () => uploadReference(input, name)),
            (results) => {
                const added = new Map<string, ReferenceImage>();
                const failures: string[] = [];
                results.forEach((result, index) => {
                    if (result.status === "fulfilled") added.set(slots[index].id, result.value);
                    else failures.push(`${accepted[index].name}（${userFacingErrorMessage(result.reason, "无法读取或上传，请检查后重试")}）`);
                });
                setRecipe((value) => ({ ...value, references: value.references.map((slot) => {
                    const item = added.get(slot.id);
                    return item ? { ...item, id: slot.id, alias: slot.alias } : slot;
                }) }));
                if (failures.length) message.error(`${failures.length} 张参考图未就绪，已保留位置。${failures.slice(0, 3).join("、")}${failures.length > 3 ? "等" : ""}`);
                else if (successMessage) message.success(successMessage.replace("{count}", String(added.size)));
            },
        );
    };

    const addReferences = async (files?: FileList | null) => {
        const normalized = Array.from(files || []).map(normalizeMediaFile);
        const skipped = normalized.filter((file) => !file.type.startsWith("image/"));
        if (skipped.length) message.warning(`无法识别 ${skipped.slice(0, 3).map((file) => file.name).join("、")}${skipped.length > 3 ? "等文件" : ""}，请使用 JPG、PNG、WebP 或 AVIF 图片`);
        await appendReferences(normalized.filter((file) => file.type.startsWith("image/")).map((file) => ({ input: file, name: file.name })));
    };

    const addReferencesFromClipboard = async () => {
        try {
            if (!navigator.clipboard?.read) throw new Error("clipboard-read-unsupported");
            const items = await navigator.clipboard.read();
            const blobs = await Promise.all(items.flatMap((item) => item.types.filter((type) => type.startsWith("image/")).map((type) => item.getType(type))));
            if (!blobs.length) {
                message.warning("剪贴板里没有图片，请先复制图片后再粘贴");
                return;
            }
            await appendReferences(
                blobs.map((blob, index) => ({ input: blob, name: `clipboard-${index + 1}.png` })),
                "已读取 {count} 张参考图",
            );
        } catch (error) {
            const errorName = error instanceof DOMException ? error.name : error instanceof Error ? error.message : "";
            if (errorName === "NotAllowedError" || errorName === "SecurityError") {
                message.warning("浏览器未授权按钮读取剪贴板，请先复制图片，再按 Ctrl/Cmd+V");
            } else if (errorName === "clipboard-read-unsupported") {
                message.warning("当前浏览器不支持按钮读取剪贴板，请先复制图片，再按 Ctrl/Cmd+V");
            } else {
                message.error("读取剪贴板图片失败，请改用 Ctrl/Cmd+V 或上传图片");
            }
        }
    };

    const replaceReference = async (referenceId: string, selected?: File) => {
        if (!selected) return;
        const file = normalizeMediaFile(selected);
        if (!file.type.startsWith("image/")) {
            message.warning(`无法识别 ${file.name}，请选择一张图片替换当前参考图`);
            return;
        }
        if (!references.some((slot) => slot.id === referenceId)) return;
        remember();
        await referenceQueue.replace(() => uploadReference(file, file.name), (result) => {
            if (result.status === "rejected") {
                message.error(`${file.name}（${userFacingErrorMessage(result.reason, "参考图替换失败，请稍后再试")}）`);
                return;
            }
            setRecipe((value) => changeRecipeReferences(value, value.references.map((item) => item.id === referenceId ? { ...result.value, id: referenceId, alias: item.alias } : item)));
            setPreviewReference(null);
            message.success("已替换参考图，名称引用已沿用");
        });
    };

    const openReferenceReplacement = (index: number) => {
        replacementIdRef.current = references[index]?.id || null;
        replaceFileInputRef.current?.click();
    };

    const generate = (automatic = false) => {
        const agentTaskId = agentTaskIdRef.current;
        agentTaskIdRef.current = undefined;
        const text = prompt.trim();
        if (!text) {
            message.error("请输入生图提示词");
            if (agentTaskId) updateAgentTask(agentTaskId, { status: "failed", error: "请输入生图提示词" });
            return;
        }
        if (generationBlockReason) {
            message.warning(generationBlockReason);
            if (agentTaskId) updateAgentTask(agentTaskId, { status: "failed", error: generationBlockReason });
            return;
        }
        if (!isAiConfigReady(effectiveConfig, model)) {
            message.warning("请先完成配置");
            openConfigDialog(true);
            if (agentTaskId) updateAgentTask(agentTaskId, { status: "failed", error: "生图配置不完整" });
            return;
        }

        const snapshot = buildRequestSnapshot();
        if (!snapshot) {
            if (agentTaskId) updateAgentTask(agentTaskId, { status: "failed", error: "生图参数无效" });
            return;
        }

        snapshot.text = resolveReferences(recipe).trim();
        const lifetime = resultTransferLifetimeRef.current;
        const version = lifetime.version;
        const submit = () => {
            if (!lifetime.mounted || lifetime.version !== version) return;
            if (queueImageGeneration(snapshot, generationCount, agentTaskId)) draft.markSubmitted();
        };
        const checkDuplicate = () => {
            const original = duplicateImageJob(getImageGenerationJobsSnapshot(), snapshot, generationCount);
            if (!original) return submit();
            const view = () => {
                selectImageGenerationJob(original.id);
                setPreviewLog(null);
                setResultView("results");
                showPane("results");
                if (agentTaskId) updateAgentTask(agentTaskId, { status: "failed", error: "相同配方尚未结束，已打开原任务" });
            };
            const dialog = modal.confirm({
                title: original.status === "running" ? "相同配方正在生成" : "相同配方的提交结果未确认",
                content: `再次提交会新建一组 ${generationCount} 张图片，原任务可能仍会完成。${cultivationProfile?.unlimited ? "当前生图次数不限。" : "两组任务可能分别计费。"}`,
                okText: "查看原任务",
                cancelText: "返回",
                onOk: view,
                onCancel: () => { if (agentTaskId) updateAgentTask(agentTaskId, { status: "failed", error: "已取消重复提交" }); },
                footer: (_, { CancelBtn, OkBtn }) => (
                    <div className="flex flex-wrap justify-end gap-2">
                        <CancelBtn />
                        <Button onClick={() => { dialog.destroy(); submit(); }}>确认另建一组</Button>
                        <OkBtn />
                    </div>
                ),
            });
        };
        if (referenceWarning && automatic) {
            message.warning(referenceWarning);
            if (agentTaskId) updateAgentTask(agentTaskId, { status: "failed", error: referenceWarning });
            return;
        }
        if (referenceWarning) {
            modal.confirm({
                title: "提示词中的参考图编号不存在",
                content: `${referenceWarning}继续将按当前 ${snapshot.references.length} 张参考图生成，正常计算用量。`,
                cancelText: "返回修改",
                okText: "仍然生成",
                autoFocusButton: "cancel",
                onOk: checkDuplicate,
            });
            return;
        }
        checkDuplicate();
    };

    const persistResultAsset = async (image: GeneratedImage, outputFormat?: string) => {
        if (image.persisted === false || image.storageKey) return image;
        const currentOwner = () => !PUBLIC_MODE || useUserStore.getState().user?.id === historyUserId;
        if (!currentOwner()) return image;
        replaceImageGenerationResult({ ...image, assetSave: "saving" });
        const next = await saveResultAsset(image, () => uploadImage(image.dataUrl, { outputFormat, expectedUserId: PUBLIC_MODE ? historyUserId : undefined }));
        if (currentOwner()) replaceImageGenerationResult(next);
        return next;
    };

    const queueImageGeneration = (snapshot: ImageGenerationSnapshot, count: number, agentTaskId?: string) => {
        const request = resolveModelRequestConfig(snapshot.config, snapshot.config.imageModel || snapshot.config.model);
        const concurrencyLimit = resolveImageSlotConcurrency(request.baseUrl, request.model, cultivationProfile?.maxConcurrency || 10);
        if (agentTaskId) updateAgentTask(agentTaskId, { status: "running", error: undefined });
        setResultView("results");
        setPreviewLog(null);
        showPane("results");
        const jobId = startImageGeneration(
            snapshot,
            count,
            async ({ successImages, serverJobIds, successCount, failCount, canceledCount = 0, error, durationMs }) => {
                void queryClient.invalidateQueries({ queryKey: cultivationProfileQueryKey });
                void queryClient.invalidateQueries({ queryKey: ["wallet"] });
                const unconfirmed = isImageSubmissionUnconfirmed(error);
                const failureFeedback = successCount || !failCount ? undefined : generationFailureFeedback(error, { isDouEmperor });
                if (agentTaskId)
                    updateAgentTask(agentTaskId, {
                        status: successCount ? "succeeded" : "failed",
                        successCount,
                        failCount,
                        error: failureFeedback ? generationFailureText(failureFeedback) : canceledCount && !successCount ? "任务已取消" : undefined,
                    });
                if (!successCount && !failCount) return;
                const logImages = await Promise.all(successImages.map((image) => persistResultAsset(image, snapshot.config.imageOutputFormat)));
                if (PUBLIC_MODE && useUserStore.getState().user?.id !== historyUserId) return;
                saveLog(
                    buildLog({
                        prompt: snapshot.text,
                        model: snapshot.config.imageModel,
                        config: { ...snapshot.config, count: String(count) },
                        references: snapshot.references,
                        mask: snapshot.mask,
                        durationMs,
                        successCount,
                        failCount,
                        status: successCount ? "成功" : "失败",
                        images: logImages,
                        serverJobIds,
                        unconfirmed,
                    }),
                );
                if (allCompleted(count, successCount, failCount, canceledCount)) {
                    notifySuccess(successCount, `成功生成 ${successCount} 张图片`);
                } else if (successCount) {
                    const failure = unconfirmed ? "，部分结果未确认，请先核对原任务" :
                        failCount ? `，失败 ${failCount} 张${cultivationRefundNotice(cultivationProfile?.unlimited, "failed")}` : "";
                    message.warning(`已生成 ${successCount} 张${failure}${canceledCount ? `，已取消 ${canceledCount} 张` : ""}`);
                } else if (failureFeedback) {
                    message.error({
                        content: <GenerationFailureToast feedback={failureFeedback} supplementary={unconfirmed ? undefined : cultivationRefundNotice(cultivationProfile?.unlimited, canceledCount ? "failed" : "all").replace(/^，/, "")} />,
                        duration: 2,
                    });
                }
            },
            undefined,
            concurrencyLimit,
            concurrencyLimit,
        );
        if (!jobId && agentTaskId) updateAgentTask(agentTaskId, { status: "failed", error: "生成数量无效" });
        return jobId;
    };

    const removeGenerationTasks = (jobId?: string) => {
        const removed = removeCompletedImageGenerationJobs(jobId);
        if (removed) {
            setTaskPanelOpen(false);
            message.success(`已移除 ${removed} 组任务，图片和太古遗迹记录仍保留`);
        } else {
            message.info("进行中的任务请先取消，结束后再移除");
        }
    };

    const cancelGeneration = (index?: number, jobId = generationJob?.id) => {
        if (!jobId) return;
        setTaskPanelOpen(false);
        modal.confirm({
            title: index === undefined ? "取消这组生成任务？" : "取消这张图片的生成？",
            content: "已完成的图片会保留。已开始的请求可能仍产生上游费用，取消不保证退费。",
            okText: "确认取消",
            cancelText: "继续生成",
            onOk: async () => {
                try {
                    await cancelImageGeneration(jobId, index);
                } catch (error) {
                    message.error("取消未成功，任务仍保留，请重试");
                    throw error;
                } finally {
                    void queryClient.invalidateQueries({ queryKey: cultivationProfileQueryKey });
                }
            },
        });
    };

    // 响应 Agent 面板下发的生图命令：填入提示词，并按需自动触发生成。
    useEffect(() => {
        if (!draft.ready || !imageCommand || imageCommand.nonce === processedCommandRef.current) return;
        processedCommandRef.current = imageCommand.nonce;
        clearImageCommand();
        // The Agent has explicitly selected the next run's parameters in the account store.
        adoptAccountSettings();
        if (typeof imageCommand.prompt === "string") adoptText(imageCommand.prompt);
        if (imageCommand.run) {
            agentTaskIdRef.current = imageCommand.taskId;
            setAutoRunToken((value) => value + 1);
        }
    }, [draft.ready, imageCommand, clearImageCommand, adoptText, adoptAccountSettings]);

    useEffect(() => {
        if (!autoRunToken) return;
        void generate(true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [autoRunToken]);

    const downloadImage = async (image: GeneratedImage, index: number) => {
        if (image.persisted === false) {
            window.open(image.dataUrl, "_blank", "noopener,noreferrer");
            message.info("临时原图已在新标签页打开");
            return;
        }
        try {
            const outputFormat = previewLog?.config.imageOutputFormat || generationJob?.snapshot?.config.imageOutputFormat || effectiveConfig.imageOutputFormat;
            const blob = await convertImageOutput(image.dataUrl, outputFormat);
            const { saveAs } = await import("file-saver");
            saveAs(blob, `image-${index + 1}.${imageFileExtension(blob.type)}`);
        } catch (error) {
            message.error(userFacingErrorMessage(error, "下载图片失败，请稍后再试"));
        }
    };

    const beginResultTransfer = () => {
        const lifetime = resultTransferLifetimeRef.current;
        const version = lifetime.version;
        const ownerUserId = historyUserId;
        return {
            ownerUserId,
            isCurrent: () => lifetime.mounted && lifetime.version === version && (!PUBLIC_MODE || Boolean(ownerUserId) && useUserStore.getState().user?.id === ownerUserId),
        };
    };

    const ensureStoredResult = async (image: GeneratedImage, operation?: ReturnType<typeof beginResultTransfer>) => {
        if (operation && !operation.isCurrent()) throw new DOMException("Aborted", "AbortError");
        if (image.persisted === false) throw new Error("图片仍在处理中，请稍候");
        if (image.storageKey) return image;
        const outputFormat = previewLog?.config.imageOutputFormat || generationJob?.snapshot?.config.imageOutputFormat || effectiveConfig.imageOutputFormat;
        const stored = await uploadImage(image.dataUrl, { outputFormat, thumbnailMaxEdge: 1280, expectedUserId: operation?.ownerUserId ?? historyUserId });
        if (operation && !operation.isCurrent()) throw new DOMException("Aborted", "AbortError");
        const nextImage = {
            ...image,
            dataUrl: stored.url,
            storageKey: stored.storageKey,
            thumbnailKey: stored.thumbnailKey,
            thumbnailUrl: stored.thumbnailUrl,
            width: stored.width,
            height: stored.height,
            bytes: stored.bytes,
            mimeType: stored.mimeType,
        };
        replaceImageGenerationResult(nextImage);
        setPreviewLog((log) => (log ? { ...log, images: log.images.map((item) => (item.id === image.id ? nextImage : item)) } : log));
        return nextImage;
    };

    const resultReference = async (image: GeneratedImage, index: number): Promise<ReferenceImage> => {
        const stored = await ensureStoredResult(image);
        return {
            id: nanoid(),
            name: `result-${index + 1}.${imageFileExtension(stored.mimeType || "image/png")}`,
            type: stored.mimeType || "image/*",
            dataUrl: stored.dataUrl,
            storageKey: stored.storageKey,
            thumbnailKey: stored.thumbnailKey,
            thumbnailUrl: stored.thumbnailUrl,
        };
    };

    const localEditBlockReasonFor = (config: AiConfig) => {
        const selected = config.imageModel || config.model;
        const request = resolveModelRequestConfig(config, selected);
        if (request.apiFormat !== "openai" || !/^(?:gpt-image(?:-|$)|chatgpt-image-latest$)/i.test(request.model) || resolveModelScript(config, selected))
            return "请切换到使用标准接口并支持蒙版编辑的 GPT Image 模型";
        if (!isAiConfigReady(config, selected)) return "请先完成生图模型配置";
        if (PUBLIC_MODE && !historyUserId) return "请登录后进行局部编辑";
        return cultivationProfile ? cultivationGenerationBlockReason({
            remainingToday: cultivationProfile.remainingToday,
            dailyLimit: cultivationProfile.dailyLimit,
            paidImages: cultivationProfile.paidImages,
            unlimited: cultivationProfile.unlimited,
            maxConcurrency: cultivationProfile.maxConcurrency,
            capabilities: cultivationProfile.capabilities,
            requestedCount: 1,
            requiredCapabilities: requiredCultivationCapabilities({ model: selected, quality: config.quality, referenceCount: 1, hasMask: true }),
        }) : null;
    };

    const openLocalEdit = (reference: ReferenceImage) => {
        if (!reference.dataUrl) {
            message.warning("原图还未载入，请稍后再试");
            return;
        }
        setPreviewReference(null);
        setLocalEditSource({ reference, ownerUserId: historyUserId });
    };

    const submitLocalEdit = async (source: ReferenceImage, edit: LocalImageEdit, signal: AbortSignal) => {
        const operation = beginResultTransfer();
        const size = localEditRatio(edit.size.width, edit.size.height, activeImageCapabilities.sizes);
        const config = { ...requestImageConfig, size, count: "1", imageOutputFormat: "auto" };
        const blocked = localEditBlockReasonFor(config);
        if (blocked) throw new Error(blocked);
        if (activeImageCapabilities.maxReferences < (edit.guide ? 2 : 1)) throw new Error("当前模型可用的参考图数量不足");
        const storeImage = async (input: string | Blob, name: string, outputFormat?: string): Promise<ReferenceImage> => {
            const asset = await uploadImage(input, { expectedUserId: operation.ownerUserId, signal, createThumbnail: false, outputFormat });
            return { id: nanoid(), name, type: asset.mimeType, dataUrl: asset.url, storageKey: asset.storageKey };
        };
        const supportedSource = /^image\/(png|jpeg|webp)$/i.test(source.type);
        const [original, mask, guide] = await Promise.all([
            source.storageKey && supportedSource ? source : storeImage(source.dataUrl, source.name, supportedSource ? undefined : "png"),
            storeImage(edit.mask, "选区蒙版.png"),
            edit.guide ? storeImage(edit.guide, "选区编号.png") : undefined,
        ]);
        signal.throwIfAborted();
        if (!operation.isCurrent()) return;
        if (!queueImageGeneration({ text: edit.text, config, references: guide ? [original, guide] : [original], mask }, 1))
            throw new Error("局部编辑未能加入队列，请重试");
        setLocalEditSource(null);
    };

    const requeueLocalEdit = (snapshot: Pick<ImageGenerationSnapshot, "text" | "references" | "mask">, config: GenerationLogConfig) => {
        if (!snapshot.mask?.dataUrl || !snapshot.references[0]?.dataUrl) {
            message.warning("原选区暂不可用，请打开图片重新标注");
            return;
        }
        const selected = config.imageModel || config.model;
        const restored = resolveImageModelSettings({ ...effectiveConfig, ...config, count: "1", imageOutputFormat: "auto" }, selected, 1);
        const blocked = localEditBlockReasonFor(restored.config);
        if (blocked || snapshot.references.length > restored.capabilities.maxReferences) {
            message.warning(blocked || "当前模型可用的参考图数量不足");
            return;
        }
        queueImageGeneration({ ...snapshot, config: restored.config }, 1);
    };

    const addResultToReferences = (image: GeneratedImage, index: number) =>
        appendReferences([{ input: () => resultReference(image, index), name: `生成结果 ${index + 1}` }], "已追加为参考图");

    const restartFromResult = async (image: GeneratedImage, index: number) => {
        if (activeImageCapabilities.maxReferences < 1) {
            message.warning("当前模型不支持参考图，请先切换支持图生图的模型");
            return;
        }
        const reference = await resultReference(image, index);
        selectImageGenerationJob(null);
        replaceDraft("", [reference]);
        setSelectedLogIds([]);
        setPreviewLog(null);
        setResultView("results");
        updateConfig("count", "1");
        message.success("已清空旧内容并将当前图片设为唯一参考图");
    };

    const resultRecipe = (index: number) => {
        const source = previewLog || generationJob?.snapshot;
        const text = previewLog ? generationUserPrompt(previewLog.prompt) : generationJob?.snapshot?.text || generationJob?.prompt || "";
        return workRecipe(text, source?.config, source?.references || generationJob?.references || [], `第 ${index + 1} 张`, !!(source?.mask || previewLog?.hasMask));
    };

    const toggleStar = async (image: GeneratedImage, index: number) => {
        const operation = beginResultTransfer();
        if (!operation.isCurrent() || !isDouEmperor) return;
        try {
            if (stars.isError) {
                await stars.refetch();
                message.info("请检查本机存储后重新添加星标");
                return;
            }
            const remove = stars.items.some(item => item.id === image.id);
            const change = remove
                ? { remove: image.id }
                : { add: createStar(await ensureStoredResult(image, operation), resultRecipe(index), previewLog?.id) };
            if (!operation.isCurrent() || !await stars.change(change)) return;
            message.success(remove ? "已取消星标，原作保留" : "已加入本机的「星标作品」");
        } catch (error) {
            if (operation.isCurrent()) message.warning(userFacingErrorMessage(error, "星标保存失败，请检查本机存储后重试"));
        }
    };

    const buildResultTransfer = async (image: GeneratedImage, index: number, operation: ReturnType<typeof beginResultTransfer>): Promise<CreativeImageTransfer | null> => {
        try {
            const stored = await ensureStoredResult(image, operation);
            if (!operation.isCurrent()) return null;
            const recipe = resultRecipe(index);
            return {
                id: `${stored.id}:${Date.now()}`,
                source: "image-workbench",
                ownerUserId: operation.ownerUserId,
                title: `丹青台生成结果 ${index + 1}`,
                prompt: recipe.prompt,
                recipe,
                dataUrl: stored.dataUrl,
                storageKey: stored.storageKey,
                thumbnailKey: stored.thumbnailKey,
                thumbnailUrl: stored.thumbnailUrl,
                width: stored.width,
                height: stored.height,
                bytes: stored.bytes,
                mimeType: stored.mimeType,
            };
        } catch (error) {
            if (!operation.isCurrent()) return null;
            throw error;
        }
    };

    const sendResultToCanvas = async (image: GeneratedImage, index: number, createNew = false) => {
        const operation = beginResultTransfer();
        const transfer = await buildResultTransfer(image, index, operation);
        if (!transfer || !operation.isCurrent()) return;
        void preloadRoute("/canvas");
        navigate(createNew ? "/canvas?mode=new" : "/canvas?mode=transfer", { state: creativeImageTransferState(transfer) });
    };

    const sendResultToColorAlchemy = async (image: GeneratedImage, index: number) => {
        const operation = beginResultTransfer();
        const transfer = await buildResultTransfer(image, index, operation);
        if (!transfer || !operation.isCurrent()) return;
        void preloadRoute("/color-alchemy");
        navigate("/color-alchemy", { state: creativeImageTransferState(transfer) });
    };

    const repeatOriginalGeneration = () => {
        if (hasUnconfirmed) {
            message.warning("部分结果未确认，请先核对原任务，避免重复扣费");
            return;
        }
        if (previewLog) {
            if (previewLog.hasMask || previewLog.mask) {
                requeueLocalEdit({ text: generationUserPrompt(previewLog.prompt), references: previewLog.references, mask: previewLog.mask }, previewLog.config);
                return;
            }
            continueFromGenerationLog(previewLog);
            setAutoRunToken((value) => value + 1);
            message.info("正在按太古遗迹中的原参数再次生成");
            return;
        }
        const snapshot = generationJob?.snapshot;
        if (!snapshot) {
            message.warning("未找到本次生成参数");
            return;
        }
        if (snapshot.mask) {
            requeueLocalEdit(snapshot, snapshot.config);
            return;
        }
        const selectedModel = snapshot.config.imageModel || snapshot.config.model;
        const repeatCount = Math.max(1, generationJob?.results.length || Number(snapshot.config.count) || 1);
        const restored = resolveImageModelSettings({ ...effectiveConfig, ...snapshot.config, model: selectedModel, imageModel: selectedModel, count: String(repeatCount) }, selectedModel, 10).config;
        replaceDraft(snapshot.text, snapshot.references);
        updateConfig("imageModel", restored.imageModel);
        updateConfig("quality", restored.quality);
        updateConfig("imageQuality", restored.imageQuality);
        updateConfig("imageOutputFormat", restored.imageOutputFormat);
        updateConfig("size", restored.size);
        updateConfig("count", restored.count);
        updateConfig("background", restored.background);
        setPreviewLog(null);
        setResultView("results");
        setAutoRunToken((value) => value + 1);
        message.info("正在按原参数再次生成");
    };

    const continueFromResult = async (action: ResultContinueAction, image: GeneratedImage, index: number) => {
        try {
            if (action === "local-edit") openLocalEdit({
                id: image.id,
                name: `生成结果 ${index + 1}`,
                type: image.mimeType || "image/*",
                dataUrl: image.dataUrl,
                storageKey: image.storageKey,
            });
            else if (action === "restart") await restartFromResult(image, index);
            else if (action === "append-reference") await addResultToReferences(image, index);
            else if (action === "canvas" || action === "canvas-new") await sendResultToCanvas(image, index, action === "canvas-new");
            else if (action === "color-alchemy") await sendResultToColorAlchemy(image, index);
            else repeatOriginalGeneration();
        } catch (error) {
            message.error(userFacingErrorMessage(error, "暂时无法继续创作，请稍后再试"));
        }
    };

    const saveResultToAssets = async (image: GeneratedImage, index: number) => {
        if (savingAssetIdsRef.current.has(image.id)) return;
        if (resultSaved(image)) return;
        const operation = beginResultTransfer();
        const sourcePrompt = previewLog ? generationUserPrompt(previewLog.prompt) : generationJob?.snapshot?.text || "";
        savingAssetIdsRef.current.add(image.id);
        setSavingAssetIds((ids) => [...ids, image.id]);
        try {
            if (PUBLIC_MODE) {
                const store = useAssetStore.getState();
                if (!store.serverHydrated) await store.hydrateFromServer(operation.ownerUserId);
                await useAssetStore.getState().loadAllServerAssets();
                if (!operation.isCurrent()) return;
                if (!useAssetStore.getState().serverHydrated || useAssetStore.getState().serverAssetHasMore) throw new Error("暂时无法确认入藏状态，请稍后再试");
            }
            const existing = useAssetStore.getState().assets.find((asset) => asset.kind === "image" && (asset.id === `image-result-${image.id}` || asset.metadata?.resultImageId === image.id || Boolean(image.storageKey && asset.data.storageKey === image.storageKey)));
            if (existing) {
                if (failedAssetImageIds.includes(image.id)) {
                    saveAsset(existing);
                    const status = await useAssetStore.getState().waitForAssetLocalSave(existing.id);
                    if (!operation.isCurrent()) return;
                    setFailedAssetImageIds((ids) => ids.filter((id) => id !== image.id));
                    message.open({ type: status === "failed" ? "warning" : status === "pending" ? "info" : "success", content: assetSaveMessage(status) });
                }
                return;
            }
            // Generated results are already persisted by the job flow. Reusing that asset avoids a
            // duplicate upload and prevents upstream MIME headers from affecting asset registration.
            const result = await ensureStoredResult(image, operation);
            if (!operation.isCurrent()) return;
            const now = new Date().toISOString();
            const id = saveAsset({
                id: `image-result-${image.id}`,
                createdAt: now,
                updatedAt: now,
                kind: "image",
                title: `${sourcePrompt.trim().replace(/\s+/g, " ").slice(0, 32) || "丹青台作品"} · ${index + 1}`,
                coverUrl: result.thumbnailUrl || result.dataUrl,
                tags: [],
                source: IMAGE_WORKBENCH_ASSET_SOURCE,
                data: {
                    dataUrl: result.dataUrl,
                    storageKey: result.storageKey,
                    thumbnailKey: result.thumbnailKey,
                    thumbnailUrl: result.thumbnailUrl,
                    width: result.width,
                    height: result.height,
                    bytes: result.bytes,
                    mimeType: result.mimeType || "image/*",
                },
                metadata: { source: "image-page", prompt: sourcePrompt, resultImageId: image.id },
            });
            const status = await useAssetStore.getState().waitForAssetLocalSave(id);
            if (!operation.isCurrent()) return;
            setFailedAssetImageIds((ids) => ids.filter((id) => id !== image.id));
            message.open({ type: status === "failed" ? "warning" : status === "pending" ? "info" : "success", content: assetSaveMessage(status) });
        } catch (error) {
            console.error("Failed to save generated image as an asset", error);
            if (!operation.isCurrent()) return;
            setFailedAssetImageIds((ids) => ids.includes(image.id) ? ids : [...ids, image.id]);
            message.error(userFacingErrorMessage(error, "入藏卷阁失败，请稍后再试"));
        } finally {
            savingAssetIdsRef.current.delete(image.id);
            setSavingAssetIds((ids) => ids.filter((id) => id !== image.id));
        }
    };

    const insertPickedAsset = async (payload: InsertAssetPayload) => {
        if (payload.kind === "text") {
            adoptPrompt(payload.content);
        } else if (payload.kind === "image") {
            await appendReferences([{ input: payload.dataUrl, name: payload.title }]);
        } else {
            message.warning("生图工作台只能使用文本或图片资产");
        }
        setAssetPickerOpen(false);
    };

    const createSession = () => {
        selectImageGenerationJob(null);
        replaceDraft("", []);
        setSelectedLogIds([]);
        setPreviewLog(null);
        setResultView("results");
    };

    const deleteSelectedLogs = async () => {
        const deletingIds = [...selectedLogIds];
        if (!deletingIds.length || deletingLogs) return;
        const selected = logs.filter((log) => deletingIds.includes(log.id));
        const serverJobIds = Array.from(new Set(selected.flatMap((log) => log.serverJobIds || [])));
        setDeletingLogs(true);
        try {
            const logStore = await getLogStore();
            await deleteGenerationHistoryRecords({ kind: "image", userId: historyUserId, store: logStore }, deletingIds, serverJobIds);
            await stars.change({ deleted: {
                logs: deletingIds, jobs: serverJobIds, images: selected.flatMap(log => log.images.map(image => image.id)),
            } }).catch(() => {
                if (isDouEmperor) message.warning("记录已移除，请核对本机的「星标作品」");
            });
            setHistoryRevision((value) => value + 1);
            if (previewLog && deletingIds.includes(previewLog.id)) setPreviewLog(null);
            setSelectedLogIds([]);
            setDeleteConfirmOpen(false);
            message.success(`已从太古遗迹移除 ${deletingIds.length} 条记录`);
        } catch (error) {
            console.error("Failed to delete image generation history", error);
            message.error("太古遗迹记录删除失败，请稍后重试");
        } finally {
            setDeletingLogs(false);
        }
    };

    const refreshHistoryPage = useCallback(async () => {
        if (resultView !== "history") return;
        const requestId = historyRequestRef.current + 1;
        historyRequestRef.current = requestId;
        setLogsLoading(true);
        setHistoryLoadError("");
        try {
            const logStore = await getLogStore();
            const options = { kind: "image" as const, userId: historyUserId, store: logStore, hydrate: normalizeLog, prepare: prepareImageLogForServer };
            let pageResult = await loadGenerationHistoryPage(options, {
                page: historyPage,
                pageSize: HISTORY_PAGE_SIZE,
                search: historySearch,
                model: historyModel,
                status: historyStatus || undefined,
            });

            if (historyRequestRef.current !== requestId) return;
            setLogs(pageResult.items);
            setHistoryPage(pageResult.page);
            setHistoryTotal(pageResult.total);
            setHistoryModels(pageResult.models);
            setSelectedLogIds([]);

            if (PUBLIC_MODE && historyUserId && pageResult.page === 1 && !historySearch && !historyModel && !historyStatus) {
                void (async () => {
                    try {
                        const jobs = (await fetchServerJobs(historyUserId)).items;
                        if (historyRequestRef.current !== requestId) return;
                        const isCurrent = () => historyRequestRef.current === requestId && useUserStore.getState().user?.id === historyUserId;
                        const { loadImageHistoryRecoveryIndex } = await import("@/services/image-generation-history");
                        const history = await loadImageHistoryRecoveryIndex<GenerationLog>(historyUserId, jobs, isCurrent);
                        if (!isCurrent()) return;
                        const merged = mergeServerJobsIntoImageHistory(history, jobs, buildLogFromServerJob);
                        const previousById = new Map(history.filter((log): log is GenerationLog => !("deletedAt" in log && log.deletedAt)).map((log) => [log.id, log]));
                        const changedLogs = merged.filter((log) => {
                            const current = previousById.get(log.id);
                            return !current || imageHistoryChanged([current], [log]);
                        });
                        if (changedLogs.length) {
                            await settleWithConcurrency(changedLogs, 2, (log) => (isCurrent() ? persistGenerationHistoryRecord(options, { ...serializeLog(log), updatedAt: Date.now() }) : Promise.resolve(undefined)));
                            if (!isCurrent()) return;
                            const refreshedPage = await loadGenerationHistoryPage(options, {
                                page: 1,
                                pageSize: HISTORY_PAGE_SIZE,
                            });
                            if (!isCurrent()) return;
                            setLogs(refreshedPage.items);
                            setHistoryPage(refreshedPage.page);
                            setHistoryTotal(refreshedPage.total);
                            setHistoryModels(refreshedPage.models);
                            setSelectedLogIds([]);
                        }
                        if (!isCurrent()) return;
                        const pendingJobs = jobs.filter((job) => job.status === "succeeded" && job.result?.recoveryPending && !historyArchiveRunsRef.current.has(job.id));
                        if (pendingJobs.length) {
                            pendingJobs.forEach((job) => historyArchiveRunsRef.current.add(job.id));
                            void settleWithConcurrency(pendingJobs, 2, (job) => archiveDeferredServerJob(job, historyUserId)).then((outcomes) => {
                                pendingJobs.forEach((job) => historyArchiveRunsRef.current.delete(job.id));
                                if (historyRequestRef.current === requestId && outcomes.some((outcome) => outcome.status === "fulfilled" && !outcome.value.result?.recoveryPending)) setHistoryRevision((value) => value + 1);
                            });
                        }
                    } catch {
                        // Paginated history is already visible if recent task recovery is temporarily unavailable.
                    }
                })();
            }
        } catch (error) {
            if (historyRequestRef.current !== requestId) return;
            console.error("Failed to load image generation history page", error);
            setHistoryLoadError(error instanceof Error ? error.message : "太古遗迹载入失败");
            setLogs([]);
            setHistoryTotal(0);
        } finally {
            if (historyRequestRef.current === requestId) setLogsLoading(false);
        }
    }, [historyModel, historyPage, historySearch, historyStatus, historyUserId, resultView]);

    const saveLog = (log: GenerationLog) => {
        void getLogStore()
            .then((logStore) => persistGenerationHistoryRecord({ kind: "image", userId: historyUserId, store: logStore, hydrate: normalizeLog, prepare: prepareImageLogForServer }, { ...serializeLog(log), updatedAt: Date.now() }))
            .then(() => {
                setHistoryPage(1);
                setHistoryRevision((value) => value + 1);
            });
    };

    useEffect(() => {
        const delayHandle = window.setTimeout(() => {
            const normalized = historySearchDraft.trim();
            setHistorySearch((current) => {
                if (current === normalized) return current;
                setHistoryPage(1);
                return normalized;
            });
        }, HISTORY_SEARCH_DELAY_MS);
        return () => {
            window.clearTimeout(delayHandle);
        };
    }, [historySearchDraft]);

    useEffect(() => {
        if (resultView !== "history") return;
        void refreshHistoryPage();
    }, [historyRevision, refreshHistoryPage, resultView]);

    useEffect(() => {
        if (!PUBLIC_MODE || !historyUserId) return;
        let canceled = false;
        const delayHandle = window.setTimeout(() => {
            void getLogStore()
                .then((logStore) => migrateLocalGenerationHistoryOnce({ kind: "image", userId: historyUserId, store: logStore, hydrate: normalizeLog, prepare: prepareImageLogForServer }))
                .then((migrated) => {
                    if (!canceled && migrated) setHistoryRevision((value) => value + 1);
                })
                .catch((error) => console.error("Failed to migrate local image generation history", error));
        }, 2_000);
        return () => {
            canceled = true;
            window.clearTimeout(delayHandle);
        };
    }, [historyUserId]);

    useEffect(() => {
        if (!archivedResultSignature || !logs.length) return;
        const nextLogs = logs.map((log) => mergePersistedImagesIntoHistoryRecord(log, archivedGenerationImages));
        const changedLogs = nextLogs.filter((log, index) => log !== logs[index]);
        if (!changedLogs.length) return;
        setLogs(nextLogs);
        changedLogs.forEach(saveLog);
        setPreviewLog((log) => (log ? mergePersistedImagesIntoHistoryRecord(log, archivedGenerationImages) : log));
    }, [archivedResultSignature, historyUserId, logs]);

    const previewGenerationLog = (log: GenerationLog) => {
        setPreviewLog(log);
        setResultView("results");
    };

    const continueFromGenerationLog = (log: GenerationLog) => {
        setPreviewLog(log);
        setResultView("results");
        if (log.hasMask || log.mask) return;
        replaceDraft(generationUserPrompt(log.prompt), log.references || []);
        const selectedModel = log.config.imageModel || log.model;
        const restored = resolveImageModelSettings({ ...effectiveConfig, ...log.config, model: selectedModel, imageModel: selectedModel }, selectedModel, 10).config;
        updateConfig("imageModel", restored.imageModel);
        updateConfig("quality", restored.quality);
        updateConfig("imageQuality", restored.imageQuality);
        updateConfig("imageOutputFormat", restored.imageOutputFormat);
        updateConfig("size", restored.size);
        updateConfig("count", restored.count);
        updateConfig("background", restored.background);
        message.success("已恢复提示词与生成参数");
    };

    const buildRequestSnapshot = (): ImageGenerationSnapshot | null => {
        if (referenceUploadsRef.current) {
            message.warning("参考图正在处理中，请稍候");
            return null;
        }
        const text = prompt.trim();
        if (!text) {
            message.error("请输入生图提示词");
            return null;
        }
        if (!isAiConfigReady(effectiveConfig, model)) {
            message.warning("请先完成配置");
            openConfigDialog(true);
            return null;
        }
        if (references.length > activeImageCapabilities.maxReferences) {
            message.warning(`当前模型最多支持 ${activeImageCapabilities.maxReferences} 张参考图，请先移除多余图片`);
            return null;
        }
        return { text, config: { ...requestImageConfig, model: requestImageConfig.imageModel, count: "1" }, references: [...references] };
    };

    const retryResultArchive = async (image: GeneratedImage) => {
        const operation = beginResultTransfer();
        if (!operation.isCurrent()) return;
        const next = image.assetSave
            ? await persistResultAsset(image, previewLog?.config.imageOutputFormat || generationJob?.snapshot?.config.imageOutputFormat)
            : await retryImageGenerationArchive(image, operation.ownerUserId);
        if (!next || !operation.isCurrent()) return;
        setPreviewLog((log) => log ? { ...log, images: log.images.map((current) => current.id === next.id && (current.persisted === false || next.persisted !== false) ? next : current) } : log);
        if (next.persisted === false) return;
        const records = new Map([...logs, ...(previewLog ? [previewLog] : [])].map((log) => [log.id, log]));
        records.forEach((log) => {
            const merged = mergePersistedImagesIntoHistoryRecord(log, [next]);
            if (merged !== log) saveLog(merged);
        });
        setLogs((current) => current.map((log) => mergePersistedImagesIntoHistoryRecord(log, [next])));
    };

    const retryResult = async (index: number) => {
        if (previewLog?.unconfirmed) return;
        if (previewLog) {
            const selectedModel = previewLog.config.imageModel || previewLog.model;
            const retryCount = Number(resolveImageModelSettings({ ...effectiveConfig, ...previewLog.config, model: selectedModel, imageModel: selectedModel, count: String(imageHistorySummary(previewLog).retryCount) }, selectedModel, 10).config.count);
            const log = previewLog;
            modal.confirm({
                title: `重新生成 ${retryCount} 张图片？`,
                content: <div className="space-y-2"><p>将按这条记录的原参数重新生成整组图片。</p>{cultivationProfile && !cultivationProfile.unlimited ? <p>{cultivationProfile.dailyLimit === 0 ? `本次占用 ${retryCount} 灵卷，未生成部分按结算返还。` : `本次最多占用 ${retryCount} 次额度，未生成部分按结算返还。`}</p> : null}</div>,
                okText: `生成 ${retryCount} 张`,
                cancelText: "取消",
                onOk: () => {
                    if (log.hasMask || log.mask) {
                        requeueLocalEdit({ text: generationUserPrompt(log.prompt), references: log.references, mask: log.mask }, log.config);
                        return;
                    }
                    continueFromGenerationLog({ ...log, config: { ...log.config, count: String(retryCount) } });
                    setAutoRunToken((value) => value + 1);
                },
            });
            return;
        }
        if (running) {
            message.info("本组其他图片仍在生成，可以先点击继续生成开启新任务");
            return;
        }
        const snapshot = generationJob?.snapshot || buildRequestSnapshot();
        if (!snapshot) return;
        const blocked = snapshot.mask ? localEditBlockReasonFor(snapshot.config) : generationBlockReason;
        if (blocked) {
            message.warning(blocked);
            return;
        }
        setResultView("results");
        setPreviewLog(null);
        const retryStartedAt = Date.now();
        try {
            const image = await retryImageGeneration(index, snapshot);
            if (!image) return;
            const logImage = await persistResultAsset(image, snapshot.config.imageOutputFormat);
            if (PUBLIC_MODE && useUserStore.getState().user?.id !== historyUserId) return;
            saveLog(
                buildLog({
                    prompt: snapshot.text,
                    model: snapshot.config.imageModel || snapshot.config.model,
                    config: { ...snapshot.config, count: "1" },
                    references: snapshot.references,
                    mask: snapshot.mask,
                    durationMs: Date.now() - retryStartedAt,
                    successCount: 1,
                    failCount: 0,
                    status: "成功",
                    images: [logImage],
                }),
            );
            message.success("重试成功");
        } finally {
            void queryClient.invalidateQueries({ queryKey: cultivationProfileQueryKey });
            void queryClient.invalidateQueries({ queryKey: ["wallet"] });
        }
    };

    const generationAction = (
        <>
            {cultivationProfile ? (
                <details className="group mb-3 text-xs text-muted-foreground">
                    <summary className="min-h-8 cursor-pointer list-none flex-wrap items-center justify-between gap-x-3 gap-y-1.5 [&::-webkit-details-marker]:hidden" style={{ display: "flex" }}>
                        <span className="flex min-w-0 flex-wrap gap-x-3 gap-y-1">
                            <span>{cultivationProfile.dailyLimit === 0 && !cultivationProfile.unlimited ? `本次占用 ${generationCount} 灵卷` : `本次生成 ${generationCount} 张`}</span>
                            <span>{cultivationProfile.unlimited ? "今日不限次数" : imageQuotaText(cultivationProfile)}</span>
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-1">用量说明<ChevronDown className="size-3.5 transition-transform group-open:rotate-180" aria-hidden="true" /></span>
                    </summary>
                    <p className="pt-1 leading-5">
                        {cultivationProfile.dailyLimit === 0 && !cultivationProfile.unlimited
                            ? `本次占用 ${generationCount} 灵卷 · ${imageQuotaText(cultivationProfile)} · 每张消耗 1 灵卷，未生成部分按结算返还`
                            : cultivationProfile.unlimited
                              ? `本次生成 ${generationCount} 张 · 今日不限次数 · 失败不计入用量`
                              : `本次将占用 ${generationCount} 次 · ${imageQuotaText(cultivationProfile)} · 未生成部分按结算返还`}
                    </p>
                </details>
            ) : null}
            <Button
                type="primary"
                size="large"
                block
                className="imperial-generate-button"
                icon={<Sparkles className="size-4" />}
                aria-live="polite"
                disabled={!canGenerate}
                onClick={() => {
                    generate();
                }}
            >
                {generateButtonLabel}
            </Button>
            {activeJobCount > 0 && <button type="button" className="mt-2 w-full text-center text-sm text-primary lg:hidden" onClick={() => showPane("results")}>
                {activeJobCount} 组进行中 · 查看任务
            </button>}
            {generationBlockReason ? (
                <div className="mt-2 text-center text-xs text-amber-700 dark:text-amber-400">{generationBlockReason}
                    {modelIssue && (canManageChannels
                        ? <button type="button" className="ml-2 underline" onClick={() => openConfigDialog(false, "channels")}>配置图像渠道</button>
                        : "。请联系管理员。")}
                    {draft.ready && !referenceUploads && references.some((item) => !item.dataUrl) && <CopyDraftReport files={references} />}
                    {generationBlockReason.includes("灵卷") && <button type="button" className="ml-2 underline" onClick={() => navigate("/wallet")}>查看余额与记录</button>}
                </div>
            ) : null}
        </>
    );

    return (
        <div className="flex h-full flex-col overflow-hidden bg-background text-foreground">
            <div className="mx-3 mt-2 flex shrink-0 rounded-lg bg-muted p-1 text-sm lg:hidden" role="group" aria-label="丹青台视图">
                {(["editor", "results"] as const).map((name) => (
                    <button type="button" key={name} aria-pressed={pane === name} onClick={() => showPane(name)}
                        className="min-h-9 flex-1 rounded-md text-muted-foreground aria-pressed:bg-card aria-pressed:font-medium aria-pressed:text-foreground aria-pressed:shadow-sm">
                        {name === "editor" ? "起稿" : `任务与结果${activeJobCount ? " · " + activeJobCount + " 组进行中" : ""}`}
                    </button>
                ))}
            </div>
            <main ref={main}
                className="min-h-0 flex-1 overflow-y-auto p-3 lg:overflow-hidden"
                onPaste={(event) => {
                    const files = getClipboardImageFiles(event.clipboardData);
                    if (!files.length) return;
                    event.preventDefault();
                    void appendReferences(
                        files.map((file) => ({ input: file, name: file.name || "clipboard-image.png" })),
                        "已粘贴 {count} 张参考图",
                    );
                }}
            >
                <section className="grid min-h-0 min-w-0 w-full gap-3 lg:h-full lg:grid-cols-[minmax(380px,460px)_minmax(0,1fr)]">
                    <div inert={!draft.ready} className={`${pane === "editor" ? "flex" : "hidden lg:flex"} min-h-0 min-w-0 flex-col rounded-lg border border-stone-200 bg-card shadow-sm dark:border-stone-800 lg:h-full`}>
                        <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto p-3 sm:p-4 lg:p-5">
                            {/* 丹青台 · 场景横幅(仅 UI,逻辑不变) */}
                            <div className="relative mb-4 overflow-hidden rounded-lg">
                                <img src="/images/ref/energy-vortex-2.webp" alt="" aria-hidden className="absolute inset-0 h-full w-full object-cover" />
                                <div className="absolute inset-0 bg-gradient-to-r from-[#0e0e12]/88 via-[#0e0e12]/62 to-[#0e0e12]/28" aria-hidden />
                                <div className="relative p-3 sm:p-5">
                                    <div className="min-w-0">
                                        <p className="hidden text-[10px] tracking-[0.4em] text-[#c9a86a] sm:block">DAN QING TAI</p>
                                        <h1 className="font-brush mt-1 text-3xl text-[#edede6] [text-shadow:0_2px_20px_rgb(0_0_0/0.6)] sm:mt-2 sm:text-4xl">丹青台</h1>
                                        <p className="font-display mt-1.5 hidden text-xs tracking-[0.1em] text-[#edede6]/70 sm:block">一笔落墨,万象皆成 · 结果在这里持续保留</p>
                                    </div>
                                </div>
                            </div>

                            <DraftTools draft={draft} owner={historyUserId} config={effectiveConfig} busy={Boolean(referenceUploads)} onNew={createSession} />
                            <div className="space-y-4">
                                <div>
                                    <div className="mb-2 flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between">
                                        <span className="text-base font-semibold">提示词</span>
                                        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
                                            <ImagePromptOptimizer
                                                prompt={prompt}
                                                context={{
                                                    imageModel: model,
                                                    aspectRatio: requestImageConfig.size,
                                                    resolution: requestImageConfig.quality,
                                                    referenceCount: references.length,
                                                    editMode: references.length > 0,
                                                    source: "workbench",
                                                }}
                                                onAdopt={adoptText}
                                            />
                                            <Button
                                                className="min-w-0"
                                                size="small"
                                                icon={<BookOpen className="size-3.5" />}
                                                onPointerEnter={preloadPromptSelectDialog}
                                                onFocus={preloadPromptSelectDialog}
                                                onPointerDown={preloadPromptSelectDialog}
                                                onClick={() => setPromptDialogOpen(true)}
                                            >
                                                提示词库
                                            </Button>
                                            <Button
                                                className="min-w-0"
                                                size="small"
                                                icon={<FolderPlus className="size-3.5" />}
                                                onPointerEnter={preloadAssetPickerModal}
                                                onFocus={preloadAssetPickerModal}
                                                onPointerDown={preloadAssetPickerModal}
                                                onClick={() => setAssetPickerOpen(true)}
                                            >
                                                藏卷阁
                                            </Button>
                                        </div>
                                    </div>
                                    <Input.TextArea
                                        ref={promptInput}
                                        value={prompt}
                                        onChange={(event) => setPrompt(event.target.value)}
                                        onKeyDown={(event) => {
                                            if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !event.repeat && canGenerate) {
                                                event.preventDefault();
                                                void generate();
                                            }
                                        }}
                                        rows={4}
                                        aria-describedby={referenceWarning ? "missing-image-references" : undefined}
                                        placeholder="描述画面主体、风格、构图、光线和用途（Ctrl+Enter 快速生成）"
                                    />
                                    <ReferenceBindings draft={draft} onInsert={insertMention} busy={Boolean(referenceUploads)} />
                                    {referenceWarning && (
                                        <p id="missing-image-references" role="status" className="mt-2 text-xs leading-5 text-amber-700 dark:text-amber-400">
                                            {referenceWarning}
                                        </p>
                                    )}
                                </div>

                                <div className="min-w-0">
                                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                                        <div>
                                            <span className="text-base font-semibold">参考图</span>
                                            <span className="ml-2 text-sm tabular-nums text-muted-foreground" aria-live="polite">
                                                {references.length}/{activeImageCapabilities.maxReferences}
                                            </span>
                                            <span className="ml-2 hidden text-xs text-muted-foreground sm:inline">点击预览，右上角可替换</span>
                                        </div>
                                        <div className="flex gap-2">
                                            <Button size="small" icon={<ClipboardPaste className="size-3.5" />} onClick={() => void addReferencesFromClipboard()}>
                                                粘贴
                                            </Button>
                                            <Button size="small" icon={<Upload className="size-3.5" />} onClick={() => fileInputRef.current?.click()}>
                                                上传
                                            </Button>
                                        </div>
                                    </div>
                                    {referenceUploads ? <p role="status" className="mb-2 flex items-center gap-2 text-xs text-muted-foreground"><LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />正在处理 {referenceUploads} 张参考图…</p> : null}
                                    <div
                                        className={`hover-scrollbar flex w-full min-w-0 max-w-full gap-2 overflow-x-auto overflow-y-hidden overscroll-x-contain ${references.length ? "min-h-32 rounded-lg border border-stone-200 p-2 pb-3 dark:border-stone-700" : "min-h-8"}`}
                                        onWheel={(event) => {
                                            if (event.currentTarget.scrollWidth <= event.currentTarget.clientWidth) return;
                                            event.preventDefault();
                                            event.currentTarget.scrollLeft += event.deltaY;
                                        }}
                                        onDragOver={(e) => {
                                            e.preventDefault();
                                            e.stopPropagation();
                                        }}
                                        onDrop={(e) => {
                                            e.preventDefault();
                                            e.stopPropagation();
                                            if (e.dataTransfer.files.length) void addReferences(e.dataTransfer.files);
                                        }}
                                    >
                                        {references.map((item, index) => (
                                            <div key={item.id} className="group relative size-24 shrink-0 overflow-hidden rounded-md border border-stone-200 bg-stone-100 dark:border-stone-800 dark:bg-stone-900 sm:size-28">
                                                {item.dataUrl ? <button type="button" className="block size-full cursor-zoom-in p-0" onClick={() => setPreviewReference(item)} aria-label={`预览${imageReferenceLabel(index)}：${item.name}`}>
                                                    <img src={item.thumbnailUrl || item.dataUrl} alt={item.name} className="size-full object-cover" decoding="async"
                                                        onError={() => setRecipe((value) => ({ ...value, references: value.references.map((slot) => {
                                                            if (slot !== item) return slot;
                                                            return item.thumbnailUrl ? { ...item, thumbnailUrl: undefined } : { ...item, dataUrl: "" };
                                                        }) }))} />
                                                </button> : <button type="button" className="size-full pt-3 text-xs text-amber-700 dark:text-amber-400" disabled={!!referenceUploads}
                                                    onClick={() => openReferenceReplacement(index)} aria-label={`补图${index + 1}：${item.name}`}>
                                                    {referenceUploads ? "处理中…" : "缺图 · 点击补图"}
                                                </button>}
                                                <span className="pointer-events-none absolute left-1 top-1 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white">{imageReferenceLabel(index)}</span>
                                                <ReferenceOrderButtons index={index} total={references.length} onMove={(offset) => reorder(index, offset)} />
                                                <Tooltip title="替换参考图">
                                                    <button
                                                        type="button"
                                                        className="absolute right-8 top-1 flex size-6 items-center justify-center rounded bg-black/60 text-white transition-opacity md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100"
                                                        onClick={(event) => {
                                                            event.stopPropagation();
                                                            openReferenceReplacement(index);
                                                        }}
                                                        aria-label="替换参考图"
                                                    >
                                                        <RefreshCw className="size-3.5" />
                                                    </button>
                                                </Tooltip>
                                                <Tooltip title="移除参考图">
                                                    <button
                                                        type="button"
                                                        className="absolute right-1 top-1 flex size-6 items-center justify-center rounded bg-black/60 text-white transition-opacity md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100"
                                                        onClick={(event) => {
                                                            event.stopPropagation();
                                                            remove(item);
                                                        }}
                                                        aria-label="移除参考图"
                                                    >
                                                        <Trash2 className="size-3.5" />
                                                    </button>
                                                </Tooltip>
                                            </div>
                                        ))}
                                        {!references.length ? <div className="flex items-center text-xs text-stone-500">可选，上传、粘贴或拖入图片作为参考</div> : null}
                                    </div>
                                </div>

                                <div>
                                    <label className="block min-w-0">
                                        <span className="mb-1.5 block text-sm font-medium text-stone-600 dark:text-stone-400">模型</span>
                                        <ModelPicker config={effectiveConfig} value={model} onChange={(value) => updateConfig("imageModel", value)} capability="image" fullWidth onMissingConfig={() => openConfigDialog(false)} />
                                    </label>
                                </div>

                                <GenerationSettings config={requestImageConfig} updateConfig={updateConfig} section="basic" />

                                <div className="rounded-lg border border-stone-200 dark:border-stone-800">
                                    <details className="group" onToggle={(event) => setAdvancedSettingsOpen(event.currentTarget.open)}>
                                        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-2.5 text-sm font-medium marker:content-none">
                                            <span className="inline-flex shrink-0 items-center gap-2">
                                                <SlidersHorizontal className="size-4 text-stone-500" />
                                                高级参数
                                            </span>
                                            <span className="flex min-w-0 items-center gap-1.5 text-stone-500 dark:text-stone-400">
                                                <span className="truncate text-xs font-normal">
                                                    {imageSizeLabel(requestImageConfig.size)} · {imageResolutionLabel(requestImageConfig.quality)} · {imageGenerationQualityLabel(appliedImageQuality)} ·{" "}
                                                    {imageOutputFormatLabel(requestImageConfig.imageOutputFormat)}
                                                </span>
                                                <ChevronDown className="size-3.5 shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
                                            </span>
                                        </summary>
                                        {advancedSettingsOpen ? (
                                            <div className="border-t border-stone-200 p-3 dark:border-stone-800">
                                                <GenerationSettings config={requestImageConfig} updateConfig={updateConfig} section="advanced" />
                                            </div>
                                        ) : null}
                                    </details>
                                </div>
                            </div>
                        </div>

                        <div className="sticky bottom-0 z-20 shrink-0 border-t border-stone-200 bg-card p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] dark:border-stone-800 lg:static lg:p-4">
                            {generationAction}
                        </div>
                    </div>

                    <section className={`${pane === "results" ? "block" : "hidden lg:block"} relative min-h-0 overflow-hidden rounded-lg border border-stone-200 bg-card shadow-sm dark:border-stone-800 lg:h-full`}>
                        <div className="thin-scrollbar relative min-h-0 overflow-y-auto p-4 lg:h-full lg:p-5">
                            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                                <div className="flex min-w-0 items-center gap-2">
                                    <h2 className="text-xl font-semibold">{resultView === "results" ? "生成结果" : "太古遗迹"}</h2>
                                    {resultView === "results" && previewLog ? <Tag className="m-0" color={hasUnconfirmed || previewSummary?.outcome === "partial" ? "warning" : undefined}>{previewSummary?.label}</Tag> : null}
                                    {resultView === "history" ? <Tag className="m-0">{historyTotal}</Tag> : null}
                                    {running && generationJob && !previewLog && resultView === "results" ? <GenerationElapsed startedAt={generationJob.startedAt} /> : null}
                                </div>
                                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 sm:justify-end">
                                    {resultView === "results" && (generationJob || previewLog) && <TaskSupport key={previewLog?.id ?? generationJob?.id} results={results} historyIds={previewLog ? previewLog.serverJobIds || [] : undefined} count={previewLog?.references?.length ?? generationJob?.references.length ?? 0} />}
                                    {resultView === "results" && !previewLog && generationJob ? (
                                        running ? (
                                            <Button size="small" type="text" disabled={generationJob.results.filter((result) => result.status === "pending").every((result) => result.cancelRequested)} onClick={() => cancelGeneration()}>取消本组</Button>
                                        ) : (
                                            <Tooltip title="仅移除当前任务，图片和太古遗迹记录会保留">
                                                <Button size="small" type="text" onClick={() => removeGenerationTasks(generationJob.id)}>移除任务</Button>
                                            </Tooltip>
                                        )
                                    ) : null}
                                    {resultView === "results" && generationJobs.length > 0 ? (
                                        <Popover
                                            trigger="click"
                                            placement="bottomRight"
                                            arrow={false}
                                            open={taskPanelOpen}
                                            onOpenChange={setTaskPanelOpen}
                                            content={
                                                <div className="w-80 max-w-[calc(100vw-72px)]" onKeyDown={(event) => { if (event.key === "Escape") setTaskPanelOpen(false); }}>
                                                    <div className="mb-2 flex items-center justify-between gap-3">
                                                        <span className="font-medium">生成任务</span>
                                                        <Tooltip title="仅清理任务列表，图片和太古遗迹记录会保留。">
                                                            <Button size="small" type="text" disabled={!generationJobs.some((job) => job.status !== "running")} onClick={() => removeGenerationTasks()}>清理已结束任务</Button>
                                                        </Tooltip>
                                                    </div>
                                                    {activeJobCount ? <p className="mb-2 text-xs leading-5 text-muted-foreground">可继续提交，超出并发上限自动排队。{PUBLIC_MODE ? "已提交的任务可离开后从右上角“任务与结果”找回。" : ""}</p> : null}
                                                    <div className="thin-scrollbar max-h-[min(360px,50dvh)] space-y-1 overflow-y-auto" aria-label="生成任务列表">
                                                        {[...generationJobs].reverse().map((job) => {
                                                            const selected = !previewLog && generationJob?.id === job.id;
                                                            const pending = job.results.filter((result) => result.status === "pending");
                                                            const summary = summarizeImageTasks(job.results);
                                                            const taskModel = job.snapshot?.config.imageModel || job.snapshot?.config.model;
                                                            const taskModelLabel = taskModel ? modelOptionLabel(effectiveConfig, taskModel) : "模型未记录";
                                                            const submittedAt = new Date(job.startedAt);
                                                            return (
                                                                <div key={job.id} className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 rounded-md px-2 ${selected ? "bg-accent" : "hover:bg-accent/50"}`}>
                                                                    <button
                                                                        type="button"
                                                                        aria-pressed={selected}
                                                                        className="min-w-0 flex-1 rounded-md py-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                                                                        onClick={() => {
                                                                            selectImageGenerationJob(job.id);
                                                                            setPreviewLog(null);
                                                                            setTaskPanelOpen(false);
                                                                        }}
                                                                    >
                                                                        <span className="block truncate text-sm">图片生成 · {summary.total} 张</span>
                                                                        <span className="mt-1 flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                                                                            <time dateTime={submittedAt.toISOString()} title={submittedAt.toLocaleString("zh-CN")} className="shrink-0">{submittedAt.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })}</time>
                                                                            <span className="truncate" title={taskModelLabel}>· {taskModelLabel}</span>
                                                                        </span>
                                                                        <span className="mt-1 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                                                                            {job.status === "running" ? <LoaderCircle className="size-3 animate-spin" /> : null}
                                                                            {summary.text || "准备中"}
                                                                        </span>
                                                                        <span className="mt-1 block text-xs text-muted-foreground">
                                                                            已结束 {summary.settled}/{summary.total}{selected ? " · 当前查看" : ""}
                                                                        </span>
                                                                    </button>
                                                                    {job.status === "running" ? (
                                                                        <Button size="small" type="text" disabled={!pending.length || pending.every((result) => result.cancelRequested)} onClick={() => cancelGeneration(undefined, job.id)}>取消</Button>
                                                                    ) : (
                                                                        <Tooltip title="移除任务，保留图片和太古遗迹记录">
                                                                            <Button size="small" type="text" aria-label={`移除图片任务：${submittedAt.toLocaleString("zh-CN")}，${summary.total} 张`} onClick={() => removeGenerationTasks(job.id)}>移除</Button>
                                                                        </Tooltip>
                                                                    )}
                                                                    <details className="col-span-2 min-w-0 pb-2 text-xs text-muted-foreground">
                                                                        <summary className="min-h-11 cursor-pointer py-3">提示词与参数</summary>
                                                                        <p className="max-h-32 overflow-y-auto break-words whitespace-pre-wrap">{job.prompt || "未记录提示词"}</p>
                                                                        <p className="mt-2">{taskModelLabel} · {summary.total} 张{job.snapshot ? ` · ${imageSizeLabel(job.snapshot.config.size)}` : ""}</p>
                                                                    </details>
                                                                </div>
                                                            );
                                                        })}
                                                    </div>
                                                </div>
                                            }
                                        >
                                            <Button size="small" type="text" aria-label="查看生成任务" aria-expanded={taskPanelOpen}>
                                                任务 · {generationJobs.length}
                                                {activeJobCount ? (
                                                    <Tooltip title={activeTaskSummary || "正在准备任务"}>
                                                        <span className="text-xs text-muted-foreground">进行中 {activeJobCount} 组</span>
                                                    </Tooltip>
                                                ) : null}
                                                <ChevronDown className="size-3.5" />
                                            </Button>
                                        </Popover>
                                    ) : null}
                                    {resultView === "results" && previewLog ? (
                                        <Button size="small" type="text" icon={<ArrowLeft className="size-3.5" />} onClick={() => setPreviewLog(null)}>
                                            返回本次
                                        </Button>
                                    ) : null}
                                    {isDouEmperor && <StarredWorks stars={stars} onReuse={previewStar} />}
                                    {resultView === "history" ? (
                                        <Button
                                            size="small"
                                            type="text"
                                            icon={<ArrowLeft className="size-3.5" />}
                                            onClick={() => {
                                                setPreviewLog(null);
                                                setResultView("results");
                                            }}
                                        >
                                            返回生成结果
                                        </Button>
                                    ) : (
                                        <Button
                                            size="small"
                                            icon={<Archive className="size-3.5" />}
                                            onClick={() => {
                                                setResultView("history");
                                            }}
                                        >
                                            太古遗迹
                                        </Button>
                                    )}
                                    <Tooltip title="开始新作">
                                        <Button aria-label="开始新作" size="small" type="text" disabled={Boolean(referenceUploads)} icon={<Plus className="size-4" />} onClick={createSession} />
                                    </Tooltip>
                                </div>
                            </div>
                            {resultView === "history" ? (
                                <div>
                                    <HistoryFilters
                                        search={historySearchDraft}
                                        model={historyModel}
                                        status={historyStatus}
                                        models={historyModels.map((value) => ({ value, label: modelOptionLabel(effectiveConfig, value) }))}
                                        loading={logsLoading}
                                        onSearchChange={setHistorySearchDraft}
                                        onModelChange={(value) => {
                                            setHistoryModel(value);
                                            setHistoryPage(1);
                                        }}
                                        onStatusChange={(value) => {
                                            setHistoryStatus(value);
                                            setHistoryPage(1);
                                        }}
                                        onReset={() => {
                                            setHistorySearchDraft("");
                                            setHistorySearch("");
                                            setHistoryModel("");
                                            setHistoryStatus("");
                                            setHistoryPage(1);
                                            setHistoryRevision((value) => value + 1);
                                        }}
                                        onRefresh={() => setHistoryRevision((value) => value + 1)}
                                    />
                                    {logsLoading && !logs.length ? (
                                        <HistoryLoading />
                                    ) : (
                                        <LogPanel
                                            logs={logs}
                                            selectedLogIds={selectedLogIds}
                                            activeLogId={previewLog?.id}
                                            loading={logsLoading}
                                            error={historyLoadError}
                                            page={historyPage}
                                            pageSize={HISTORY_PAGE_SIZE}
                                            total={historyTotal}
                                            filtered={Boolean(historySearch || historyModel || historyStatus)}
                                            onPageChange={setHistoryPage}
                                            onRetry={() => setHistoryRevision((value) => value + 1)}
                                            onResetFilters={() => {
                                                setHistorySearchDraft("");
                                                setHistorySearch("");
                                                setHistoryModel("");
                                                setHistoryStatus("");
                                                setHistoryPage(1);
                                            }}
                                            onSelectedLogIdsChange={setSelectedLogIds}
                                            onDeleteSelected={() => setDeleteConfirmOpen(true)}
                                            onPreviewLog={previewGenerationLog}
                                            onContinueLog={continueFromGenerationLog}
                                        />
                                    )}
                                </div>
                            ) : results.length ? (
                                <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,340px),1fr))] gap-4">
                                    {results.map((result, index) =>
                                        result.status === "success" && result.image ? (
                                            <Suspense key={result.id} fallback={<ResultImageCardLoading />}>
                                                <ResultImageCard
                                                    image={result.image} effect={resultEffect(result)} index={index} repeatBlocked={hasUnconfirmed}
                                                    lit={stars.items.some(item => item.id === result.image?.id)}
                                                    onStar={isDouEmperor ? () => toggleStar(result.image!, index) : undefined}
                                                    savingAsset={savingAssetIds.includes(result.image.id)}
                                                    savedAsset={!savingAssetIds.includes(result.image.id) && resultSaved(result.image)}
                                                    onContinue={continueFromResult} onDownload={downloadImage} onSaveAsset={saveResultToAssets} onRetryArchive={retryResultArchive}
                                                />
                                            </Suspense>
                                        ) : result.status === "failed" ? (
                                            <Suspense key={result.id} fallback={<ResultImageCardLoading />}>
                                                <FailedImageCard id={result.id} error={result.error} isDouEmperor={isDouEmperor} retryLabel={previewSummary ? `重新生成 ${previewSummary.retryCount} 张` : undefined} retryDisabled={Boolean((running && !previewLog) || referenceUploads)} onRetry={() => retryResult(index)} />
                                            </Suspense>
                                        ) : result.status === "canceled" ? (
                                            <div key={result.id} className="flex aspect-square flex-col items-center justify-center gap-3 rounded-lg border border-stone-200 text-muted-foreground dark:border-stone-800">
                                                <span>已取消生成</span>
                                                <Button disabled={running} onClick={() => void retryResult(index)}>
                                                    重新生成
                                                </Button>
                                            </div>
                                        ) : (
                                            <PendingImageCard key={result.id} effect={resultEffect(result)} references={generationJob?.references.length} result={result} onCancel={() => void cancelGeneration(index)} />
                                        ),
                                    )}
                                </div>
                            ) : (
                                <div className="relative flex min-h-56 flex-col items-center justify-center overflow-hidden rounded-lg bg-[#151b1e] px-4 py-10 text-center lg:min-h-[calc(100%_-_4rem)]">
                                    <img
                                        src="/images/ref/danqing-results-celestial.webp"
                                        alt=""
                                        aria-hidden="true"
                                        className="pointer-events-none absolute inset-0 size-full object-cover object-center"
                                        loading="eager"
                                        decoding="async"
                                        fetchPriority="high"
                                    />
                                    <div className="pointer-events-none absolute inset-0 bg-[#081014]/20" aria-hidden="true" />
                                    <div className="relative z-10 flex flex-col items-center gap-3 text-[#eee6d8] [text-shadow:0_2px_12px_rgba(0,0,0,0.95)]">
                                        <ImagePlus className="size-6 text-[#e4c78d]" aria-hidden="true" />
                                        <p className="text-sm font-medium text-[#fffaf0]">{running ? "正在准备生成结果" : "万象未生"}</p>
                                        <p className="text-xs leading-6">{running ? "结果生成后会保留在这里" : "暂无生成结果，从提示词落下第一笔。"}</p>
                                    </div>
                                </div>
                            )}
                        </div>
                    </section>
                </section>
            </main>
            <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(event) => {
                    void addReferences(event.target.files);
                    event.target.value = "";
                }}
            />
            <input
                ref={replaceFileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(event) => {
                    const id = replacementIdRef.current;
                    replacementIdRef.current = null;
                    if (id !== null) void replaceReference(id, Array.from(event.target.files || [])[0]);
                    event.target.value = "";
                }}
            />
            {transferDialog}
            {promptDialogOpen ? (
                <Suspense fallback={<DeferredDialogLoading title="提示词库" />}>
                    <PromptSelectDialog open onOpenChange={setPromptDialogOpen} onSelect={adoptPrompt} media="image" />
                </Suspense>
            ) : null}
            {assetPickerOpen ? (
                <Suspense fallback={<DeferredDialogLoading title="选择藏卷阁内容" />}>
                    <AssetPickerModal open defaultTab="my-assets" onInsert={(payload) => void insertPickedAsset(payload)} onClose={() => setAssetPickerOpen(false)} />
                </Suspense>
            ) : null}
            <Modal
                title="移除太古遗迹记录"
                open={deleteConfirmOpen}
                onCancel={() => setDeleteConfirmOpen(false)}
                onOk={() => void deleteSelectedLogs()}
                okText="删除"
                confirmLoading={deletingLogs}
                okButtonProps={{ danger: true }}
                cancelButtonProps={{ disabled: deletingLogs }}
                closable={!deletingLogs}
                mask={{ closable: !deletingLogs }}
                cancelText="取消"
            >
                <div className="space-y-2">
                    <p>确定从太古遗迹移除选中的 {selectedLogIds.length} 条记录吗？</p>
                    <p className="text-sm text-stone-500 dark:text-stone-400">已入藏卷阁的图片不会受到影响。{isDouEmperor && "相关作品也会从本机的「星标作品」中移除。"}</p>
                </div>
            </Modal>
            <Modal
                title={previewReference?.name || "参考图预览"}
                open={Boolean(previewReference)}
                onCancel={() => setPreviewReference(null)}
                footer={previewReference && (
                    <div className="flex justify-end gap-2">
                        {previewReferenceIndex >= 0 && (
                            <Button icon={<RefreshCw className="size-3.5" />} onClick={() => {
                                setPreviewReference(null);
                                openReferenceReplacement(previewReferenceIndex);
                            }}>替换此图</Button>
                        )}
                        <Button type="primary" icon={<Scan className="size-3.5" />} onClick={() => openLocalEdit(previewReference)}>局部编辑</Button>
                    </div>
                )}
                width={960}
            >
                <div className="flex max-h-[72vh] min-h-40 items-center justify-center overflow-auto rounded-lg bg-stone-100 p-3 dark:bg-stone-900">
                    {previewReference ? <img src={previewReference.dataUrl} alt={previewReference.name} className="max-h-[68vh] max-w-full object-contain" /> : null}
                </div>
            </Modal>
            {localEditSource && localEditSource.ownerUserId === historyUserId ? (
                <Suspense fallback={<DeferredDialogLoading title="局部编辑" />}>
                    <LocalImageEditDialog
                        key={localEditSource.reference.id}
                        source={localEditSource.reference}
                        ownerUserId={historyUserId}
                        modelLabel={modelOptionLabel(effectiveConfig, model)}
                        transparentBackground={requestImageConfig.background === "transparent"}
                        quotaLabel={cultivationProfile?.unlimited === false ? (cultivationProfile.dailyLimit === 0 ? "本次占用 1 灵卷" : "本次占用 1 次生图额度") : "本次生成 1 张"}
                        blockReason={localEditBlockReasonFor(requestImageConfig)}
                        allowGuide={activeImageCapabilities.maxReferences >= 2}
                        onClose={() => setLocalEditSource(null)}
                        onSubmit={(edit, signal) => submitLocalEdit(localEditSource.reference, edit, signal)}
                    />
                </Suspense>
            ) : null}
        </div>
    );
}

function DeferredDialogLoading({ title }: { title: string }) {
    return (
        <Modal title={title} open footer={null} width={860}>
            <div className="grid min-h-48 place-items-center text-sm text-stone-500 dark:text-stone-400">
                <span className="inline-flex items-center gap-2">
                    <LoaderCircle className="size-4 animate-spin" />
                    正在打开…
                </span>
            </div>
        </Modal>
    );
}

function HistoryLoading() {
    return (
        <div className="grid min-h-56 place-items-center rounded-lg border border-dashed border-stone-300 text-sm text-stone-500 dark:border-stone-700 dark:text-stone-400">
            <span className="inline-flex items-center gap-2">
                <LoaderCircle className="size-4 animate-spin" />
                正在整理太古遗迹…
            </span>
        </div>
    );
}

function ResultImageCardLoading() {
    return (
        <div className="relative aspect-square overflow-hidden rounded-lg border border-stone-200 bg-stone-100 dark:border-stone-800 dark:bg-stone-900">
            <div className="absolute inset-0 grid place-items-center text-sm text-stone-500 dark:text-stone-400">
                <span className="inline-flex items-center gap-2">
                    <LoaderCircle className="size-4 animate-spin" />
                    正在载入结果…
                </span>
            </div>
        </div>
    );
}

function GenerationSettings({ config, updateConfig, section }: { config: AiConfig; updateConfig: UpdateAiConfig; section: "basic" | "advanced" }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];

    return (
        <Suspense
            fallback={
                <div className="grid min-h-32 place-items-center text-sm text-stone-500 dark:text-stone-400">
                    <span className="inline-flex items-center gap-2">
                        <LoaderCircle className="size-4 animate-spin" />
                        正在载入参数…
                    </span>
                </div>
            }
        >
            <ImageSettingsPanel config={config} selectedModel={config.imageModel || config.model} onConfigChange={(key, value) => updateConfig(key, value)} theme={theme} showTitle={false} className="space-y-4" maxCount={10} section={section} />
        </Suspense>
    );
}

function HistoryFilters({
    search,
    model,
    status,
    models,
    loading,
    onSearchChange,
    onModelChange,
    onStatusChange,
    onReset,
    onRefresh,
}: {
    search: string;
    model: string;
    status: "" | "success" | "failure";
    models: Array<{ value: string; label: string }>;
    loading: boolean;
    onSearchChange: (value: string) => void;
    onModelChange: (value: string) => void;
    onStatusChange: (value: "" | "success" | "failure") => void;
    onReset: () => void;
    onRefresh: () => void;
}) {
    const filtered = Boolean(search.trim() || model || status);
    return (
        <div className="mb-4 flex flex-col gap-2 border-b border-stone-200 pb-4 dark:border-stone-800 xl:flex-row xl:items-center">
            <Input
                value={search}
                allowClear
                maxLength={200}
                prefix={<Search className="size-4 text-stone-400" />}
                placeholder="搜索提示词"
                aria-label="搜索太古遗迹提示词"
                className="min-w-0 xl:max-w-md"
                onChange={(event) => onSearchChange(event.target.value)}
            />
            <Select value={model || undefined} allowClear showSearch optionFilterProp="label" placeholder="全部模型" aria-label="按模型筛选太古遗迹" className="w-full xl:w-56" options={models} onChange={(value) => onModelChange(value || "")} />
            <Select
                value={status || undefined}
                allowClear
                placeholder="全部状态"
                aria-label="按生成状态筛选太古遗迹"
                className="w-full xl:w-36"
                options={[
                    { value: "success", label: "生成成功" },
                    { value: "failure", label: "生成失败" },
                ]}
                onChange={(value) => onStatusChange(value || "")}
            />
            <div className="flex shrink-0 items-center justify-end gap-1">
                {filtered ? (
                    <Button size="small" type="text" icon={<RotateCcw className="size-3.5" />} onClick={onReset}>
                        重置
                    </Button>
                ) : null}
                <Tooltip title="刷新记录">
                    <Button aria-label="刷新太古遗迹" size="small" type="text" loading={loading} icon={<RefreshCw className="size-3.5" />} onClick={onRefresh} />
                </Tooltip>
            </div>
        </div>
    );
}

function LogPanel({
    logs,
    selectedLogIds,
    activeLogId,
    loading,
    error,
    page,
    pageSize,
    total,
    filtered,
    onPageChange,
    onRetry,
    onResetFilters,
    onSelectedLogIdsChange,
    onDeleteSelected,
    onPreviewLog,
    onContinueLog,
}: {
    logs: GenerationLog[];
    selectedLogIds: string[];
    activeLogId?: string;
    loading: boolean;
    error: string;
    page: number;
    pageSize: number;
    total: number;
    filtered: boolean;
    onPageChange: (page: number) => void;
    onRetry: () => void;
    onResetFilters: () => void;
    onSelectedLogIdsChange: (ids: string[]) => void;
    onDeleteSelected: () => void;
    onPreviewLog: (log: GenerationLog) => void;
    onContinueLog: (log: GenerationLog) => void;
}) {
    const [managing, setManaging] = useState(false);
    const allSelected = Boolean(logs.length) && selectedLogIds.length === logs.length;
    const toggleAll = () => onSelectedLogIdsChange(allSelected ? [] : logs.map((log) => log.id));
    const finishManaging = () => {
        setManaging(false);
        onSelectedLogIdsChange([]);
    };

    return (
        <div>
            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm leading-6 text-stone-500 dark:text-stone-400">每次生成都会自动留下记录，满意的作品仍需手动入藏卷阁。</p>
                <div className="flex shrink-0 items-center gap-1">
                    {managing ? (
                        <>
                            <Button size="small" type="text" disabled={!logs.length} onClick={toggleAll}>
                                {allSelected ? "取消全选" : "本页全选"}
                            </Button>
                            <Button size="small" type="text" danger icon={<Trash2 className="size-3.5" />} disabled={!selectedLogIds.length} onClick={onDeleteSelected}>
                                移除
                            </Button>
                            <Button size="small" onClick={finishManaging}>
                                完成
                            </Button>
                        </>
                    ) : (
                        <Button size="small" icon={<CheckSquare className="size-3.5" />} disabled={!logs.length} onClick={() => setManaging(true)}>
                            管理
                        </Button>
                    )}
                </div>
            </div>
            <div className={`grid gap-3 transition-opacity sm:grid-cols-2 2xl:grid-cols-3 ${loading ? "pointer-events-none opacity-60" : ""}`} aria-busy={loading}>
                {logs.map((log) => (
                    <LogCard
                        key={log.id}
                        log={log}
                        selected={selectedLogIds.includes(log.id)}
                        active={activeLogId === log.id}
                        managing={managing}
                        onSelectedChange={(checked) => onSelectedLogIdsChange(checked ? [...selectedLogIds, log.id] : selectedLogIds.filter((id) => id !== log.id))}
                        onPreview={() => onPreviewLog(log)}
                        onContinue={() => onContinueLog(log)}
                    />
                ))}
                {!logs.length && error ? (
                    <div className="col-span-full flex min-h-56 flex-col items-center justify-center rounded-lg border border-dashed border-rose-300 px-6 text-center dark:border-rose-900/70">
                        <Archive className="mb-3 size-7 text-rose-400" />
                        <div className="text-sm font-medium">太古遗迹暂时无法载入</div>
                        <div className="mt-1 max-w-lg text-sm leading-5 text-stone-500">{userFacingErrorMessage(error, "生成记录暂时无法载入，请稍后再试")}</div>
                        <Button className="mt-4" size="small" icon={<RefreshCw className="size-3.5" />} onClick={onRetry}>
                            重新载入
                        </Button>
                        <details className="mt-2 w-full max-w-lg text-left text-xs text-stone-500"><summary className="min-h-11 cursor-pointer py-3 text-center">查看详情</summary><p className="max-h-32 overflow-y-auto break-words whitespace-pre-wrap leading-5">{friendlyErrorMessage(error)}</p></details>
                    </div>
                ) : !logs.length ? (
                    <div className="col-span-full flex min-h-56 flex-col items-center justify-center rounded-lg border border-dashed border-stone-300 text-center dark:border-stone-700">
                        <ImagePlus className="mb-3 size-7 text-stone-400" />
                        <div className="text-sm font-medium">{filtered ? "没有符合条件的记录" : "遗迹尚未留下痕迹"}</div>
                        <div className="mt-1 text-xs text-stone-500">{filtered ? "调整搜索词或筛选条件后再试。" : "完成第一次生成后，记录会自动出现在这里。"}</div>
                        {filtered ? (
                            <Button className="mt-4" size="small" icon={<RotateCcw className="size-3.5" />} onClick={onResetFilters}>
                                清除筛选
                            </Button>
                        ) : null}
                    </div>
                ) : null}
            </div>
            {total > 0 ? (
                <div className="mt-5 flex justify-center border-t border-stone-200 pt-4 dark:border-stone-800">
                    <Pagination current={page} pageSize={pageSize} total={total} responsive showSizeChanger={false} showTotal={(count, range) => `${range[0]}-${range[1]} / ${count}`} disabled={loading} onChange={onPageChange} />
                </div>
            ) : null}
        </div>
    );
}

function LogCard({
    log,
    selected,
    active,
    managing,
    onSelectedChange,
    onPreview,
    onContinue,
}: {
    log: GenerationLog;
    selected: boolean;
    active: boolean;
    managing: boolean;
    onSelectedChange: (checked: boolean) => void;
    onPreview: () => void;
    onContinue: () => void;
}) {
    const summary = imageHistorySummary(log);
    const thumbnails = log.images
        .map((image) => image.thumbnailUrl || image.dataUrl)
        .filter((image): image is string => Boolean(image))
        .slice(0, 4);
    const title = generationPromptSummary(log);

    return (
        <article
            className={`relative overflow-hidden rounded-lg border bg-background transition ${active ? "border-stone-900 ring-1 ring-stone-900/10 dark:border-stone-100 dark:ring-stone-100/10" : "border-stone-200 hover:border-stone-300 dark:border-stone-800 dark:hover:border-stone-700"}`}
        >
            {managing ? (
                <div className="absolute left-2 top-2 z-10 rounded-md bg-background/90 p-1 shadow-sm backdrop-blur-sm">
                    <Checkbox checked={selected} onChange={(event) => onSelectedChange(event.target.checked)} />
                </div>
            ) : null}
            <button type="button" className="block w-full text-left" onClick={() => (managing ? onSelectedChange(!selected) : onPreview())}>
                <div className="relative aspect-[4/3] overflow-hidden bg-stone-100 dark:bg-stone-900">
                    {thumbnails.length ? (
                        <div className={`grid h-full w-full gap-px bg-stone-200 dark:bg-stone-800 ${thumbnails.length === 1 ? "grid-cols-1" : "grid-cols-2"}`}>
                            {thumbnails.map((image, index) => (
                                <DeferredImage key={`${log.id}-${index}`} src={image} alt={index === 0 ? title : ""} className="h-full w-full object-cover" fetchPriority="low" />
                            ))}
                        </div>
                    ) : (
                        <div className="flex h-full flex-col items-center justify-center gap-2 text-stone-400">
                            <ImagePlus className="size-7" />
                            <span className="text-xs">未留下画卷</span>
                        </div>
                    )}
                    <Tag style={{ position: "absolute", right: 8, top: 8, margin: 0 }} color={summary.outcome === "unconfirmed" || summary.outcome === "partial" ? "warning" : summary.outcome === "success" ? "success" : "error"}>
                        {summary.label}
                    </Tag>
                </div>
                <div className="p-3">
                    <div className="line-clamp-2 min-h-10 text-sm font-medium leading-5">{title}</div>
                    <div className="mt-2 flex min-w-0 items-center justify-between gap-3 text-xs text-stone-500">
                        <span className="truncate">{log.model || "默认模型"}</span>
                        <span className="shrink-0">
                            {summary.successCount}/{summary.totalCount} 张 · {formatDuration(log.durationMs)}
                        </span>
                    </div>
                    <div className="mt-1 truncate text-xs text-stone-400">{log.time}</div>
                </div>
            </button>
            {!managing ? (
                <div className="flex items-center justify-end gap-1 border-t border-stone-200 px-2 py-1.5 dark:border-stone-800">
                    <Button size="small" type="text" icon={<Eye className="size-3.5" />} onClick={onPreview}>
                        查看结果
                    </Button>
                    <Button size="small" type="text" icon={<PenLine className="size-3.5" />} onClick={onContinue}>
                        继续创作
                    </Button>
                </div>
            ) : null}
        </article>
    );
}

function generationUserPrompt(prompt: string) {
    const marker = "始终以“高清、准确、真实、专业”为最高优先级。";
    const markerIndex = prompt.lastIndexOf(marker);
    return (markerIndex >= 0 ? prompt.slice(markerIndex + marker.length) : prompt).trim();
}

function generationPromptSummary(log: GenerationLog) {
    const prompt = generationUserPrompt(log.prompt).replace(/\s+/g, " ").trim();
    return prompt || log.title || log.model || "未命名画卷";
}

async function normalizeLog(log: Partial<GenerationLog>): Promise<GenerationLog> {
    const references = await Promise.all(
        (log.references || []).map(async (item) => {
            const dataUrl = await resolveImageUrl(item.storageKey, item.dataUrl);
            return { ...item, dataUrl, thumbnailUrl: await resolveImageUrl(item.thumbnailKey, item.thumbnailUrl || dataUrl) };
        }),
    );
    const images = await Promise.all(
        (log.images || []).map(async (item) => ({
            ...item,
            dataUrl: await resolveImageUrl(item.storageKey, item.dataUrl),
            thumbnailUrl: await resolveImageUrl(item.thumbnailKey, item.thumbnailUrl),
        })),
    );
    const config = normalizeLogConfig(log);
    return {
        id: log.id || nanoid(),
        createdAt: log.createdAt || Date.now(),
        updatedAt: log.updatedAt || log.createdAt || Date.now(),
        ownerUserId: log.ownerUserId,
        unconfirmed: log.unconfirmed === true,
        serverJobIds: Array.from(new Set((log.serverJobIds || []).filter(Boolean))),
        title: log.title || log.model || "未命名",
        prompt: log.prompt || log.title || "",
        time: log.time || new Date().toLocaleString("zh-CN", { hour12: false }),
        model: log.model || config.imageModel || "",
        config,
        references,
        mask: log.mask ? { ...log.mask, dataUrl: await resolveImageUrl(log.mask.storageKey, log.mask.dataUrl) } : undefined,
        hasMask: Boolean(log.hasMask || log.mask) || undefined,
        durationMs: log.durationMs || 0,
        successCount: log.successCount ?? (log.status === "失败" ? 0 : log.images?.length || log.imageCount || 0),
        failCount: log.failCount || 0,
        imageCount: log.imageCount || log.successCount || 0,
        size: log.size || config.size || "",
        quality: log.quality || config.quality || "",
        status: log.status || "成功",
        images,
        thumbnails: images.map((image) => image.thumbnailUrl || image.dataUrl).filter((image): image is string => Boolean(image)),
    };
}

async function prepareImageLogForServer(log: GenerationLog, expectedUserId: string): Promise<GenerationLog> {
    const references = await Promise.all(
        log.references.map(async (item) => {
            if (item.storageKey || !item.dataUrl) return item;
            const stored = await uploadImage(item.dataUrl, { expectedUserId, thumbnailMaxEdge: 1280 });
            return { ...item, dataUrl: stored.url, storageKey: stored.storageKey, thumbnailKey: stored.thumbnailKey, thumbnailUrl: stored.thumbnailUrl, type: stored.mimeType };
        }),
    );
    const images = await Promise.all(
        log.images.map(async (image) => {
            if (image.persisted === false || image.storageKey || !image.dataUrl) return image;
            if (image.assetSave) {
                if (image.dataUrl.startsWith("/api/job-files/")) return image;
                throw new Error("请先重试保存原图");
            }
            const stored = await uploadImage(image.dataUrl, { outputFormat: log.config.imageOutputFormat, expectedUserId });
            return {
                ...image,
                dataUrl: stored.url,
                storageKey: stored.storageKey,
                thumbnailKey: stored.thumbnailKey,
                thumbnailUrl: stored.thumbnailUrl,
                width: stored.width,
                height: stored.height,
                bytes: stored.bytes,
                mimeType: stored.mimeType,
            };
        }),
    );
    return serializeLog({ ...log, references, images, thumbnails: [] });
}

function serializeLog(log: GenerationLog): GenerationLog {
    return {
        ...log,
        references: log.references.map((item) => ({ ...item, dataUrl: item.storageKey ? "" : item.dataUrl })),
        mask: log.mask ? { ...log.mask, dataUrl: log.mask.storageKey ? "" : log.mask.dataUrl } : undefined,
        images: log.images.map((image) => ({ ...image, dataUrl: image.storageKey ? "" : image.dataUrl })),
        thumbnails: [],
    };
}

function buildLogFromServerJob(job: ServerJob): GenerationLog {
    const prompt = generationUserPrompt(job.prompt);
    const results = job.result?.images || [];
    const images: GeneratedImage[] = (job.preserveOutsideMask ? results.filter((image) => image.persisted !== false) : results).map((image) => ({
        id: image.id,
        dataUrl: image.dataUrl,
        durationMs: image.durationMs || job.result?.durationMs || 0,
        width: image.width || 0,
        height: image.height || 0,
        bytes: image.bytes || 0,
        mimeType: image.mimeType,
        serverJobId: job.id,
        persisted: image.persisted,
        expiresAt: image.expiresAt,
    }));
    const model = serverJobModelValue(job);
    const config: GenerationLogConfig = {
        model,
        imageModel: model,
        quality: job.quality || "",
        imageQuality: job.imageQuality || "auto",
        imageOutputFormat: job.imageOutputFormat || "auto",
        size: normalizeImageSizeSelection(job.size),
        count: String(job.count || images.length || 1),
        background: job.background || "",
    };
    return {
        id: `server-job:${job.id}`,
        createdAt: job.createdAt,
        updatedAt: job.finishedAt || job.createdAt,
        serverJobIds: [job.id],
        unconfirmed: isImageSubmissionUnconfirmed(job.error),
        title: prompt.slice(0, 12) || "未命名",
        prompt,
        time: new Date(job.createdAt).toLocaleString("zh-CN", { hour12: false }),
        model,
        config,
        references: [],
        hasMask: job.hasMask,
        durationMs: job.result?.durationMs || Math.max(0, Number(job.finishedAt || job.createdAt) - Number(job.startedAt || job.createdAt)),
        successCount: job.result?.successCount || 0,
        failCount: job.result?.failCount || (job.status === "succeeded" ? 0 : job.count || 1),
        imageCount: images.length,
        size: config.size,
        quality: config.quality,
        status: job.status === "succeeded" ? "成功" : "失败",
        images,
        thumbnails: images.map((image) => image.dataUrl),
    };
}

function imageHistoryChanged(previous: GenerationLog[], next: GenerationLog[]) {
    if (previous.length !== next.length) return true;
    const previousById = new Map(previous.map((log) => [log.id, log]));
    return next.some((log) => {
        const current = previousById.get(log.id);
        if (!current) return true;
        if ([...(current.serverJobIds || [])].sort().join("|") !== [...(log.serverJobIds || [])].sort().join("|")) return true;
        const currentImages = current.images.map((image) => `${image.id}:${image.persisted === false ? "temporary" : image.dataUrl}`).join("|");
        const nextImages = log.images.map((image) => `${image.id}:${image.persisted === false ? "temporary" : image.dataUrl}`).join("|");
        return currentImages !== nextImages;
    });
}

function normalizeLogConfig(log: Partial<GenerationLog>): GenerationLogConfig {
    return {
        model: log.config?.model || log.model || "",
        imageModel: log.config?.imageModel || log.model || "",
        quality: log.config?.quality || log.quality || "",
        imageQuality: log.config?.imageQuality || "auto",
        imageOutputFormat: log.config?.imageOutputFormat || "auto",
        size: normalizeImageSizeSelection(log.config?.size || log.size),
        count: log.config?.count || String(log.imageCount || log.successCount || 1),
        background: log.config?.background || "",
    };
}

function moveListItem<T>(items: T[], index: number, offset: number) {
    const targetIndex = index + offset;
    if (targetIndex < 0 || targetIndex >= items.length) return items;
    const next = [...items];
    [next[index], next[targetIndex]] = [next[targetIndex], next[index]];
    return next;
}

function ReferenceOrderButtons({ index, total, onMove }: { index: number; total: number; onMove: (offset: number) => void }) {
    if (total <= 1) return null;
    return (
        <div className="absolute inset-x-1 bottom-1 flex justify-between">
            <Button
                size="small"
                className="!h-6 !w-6 !min-w-6 !rounded-full !bg-white/85 !p-0 !text-stone-800 !shadow-sm disabled:!text-stone-400"
                icon={<ArrowLeft className="size-3" />}
                disabled={index <= 0}
                onClick={(event) => {
                    event.stopPropagation();
                    onMove(-1);
                }}
                aria-label="上移参考图"
            />
            <Button
                size="small"
                className="!h-6 !w-6 !min-w-6 !rounded-full !bg-white/85 !p-0 !text-stone-800 !shadow-sm disabled:!text-stone-400"
                icon={<ArrowRight className="size-3" />}
                disabled={index >= total - 1}
                onClick={(event) => {
                    event.stopPropagation();
                    onMove(1);
                }}
                aria-label="下移参考图"
            />
        </div>
    );
}

function imageFileExtension(mimeType: string) {
    return ({ "image/jpeg": "jpg", "image/webp": "webp", "image/png": "png", "image/avif": "avif" } as Record<string, string>)[mimeType.toLowerCase()] || "png";
}

function buildLog({
    prompt,
    model,
    config,
    references,
    mask,
    durationMs,
    successCount,
    failCount,
    status,
    images,
    unconfirmed,
    serverJobIds = [],
}: {
    prompt: string;
    model: string;
    config: GenerationLogConfig;
    references: ReferenceImage[];
    mask?: ReferenceImage;
    durationMs: number;
    successCount: number;
    failCount: number;
    status: GenerationLog["status"];
    images: GeneratedImage[];
    unconfirmed?: boolean;
    serverJobIds?: string[];
}): GenerationLog {
    const logConfig = {
        model: config.model,
        imageModel: config.imageModel,
        quality: config.quality,
        imageQuality: config.imageQuality,
        imageOutputFormat: config.imageOutputFormat,
        size: config.size,
        count: config.count,
        background: config.background,
    };
    return {
        id: nanoid(),
        createdAt: Date.now(),
        updatedAt: Date.now(),
        unconfirmed,
        serverJobIds: Array.from(new Set([...serverJobIds, ...images.map((image) => image.serverJobId).filter((id): id is string => Boolean(id))])),
        title: prompt.slice(0, 12) || "未命名",
        prompt,
        time: new Date().toLocaleString("zh-CN", { hour12: false }),
        model,
        config: logConfig,
        references,
        mask,
        hasMask: Boolean(mask) || undefined,
        durationMs,
        successCount,
        failCount,
        imageCount: Number(logConfig.count) || successCount,
        size: logConfig.size,
        quality: logConfig.quality,
        status,
        images,
        thumbnails: images.map((image) => image.dataUrl).filter(Boolean),
    };
}
