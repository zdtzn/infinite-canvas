import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { App, ConfigProvider, Drawer, Modal, Segmented, Slider } from "antd";
import { Download, ImagePlus, Images, Palette, Save, SlidersHorizontal, X } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";

import { canvasTransferWidth, transferPlacement } from "@/lib/canvas/transfer-placement";
import { useCanvasSidePanelStore } from "@/stores/use-canvas-side-panel-store";
import { fitNodeSize } from "@/lib/canvas/canvas-node-size";
import { createCanvasNode, imageMetadata } from "@/lib/canvas/canvas-node-factory";
import { uploadImage } from "@/services/image-storage";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { useAssetStore } from "@/stores/use-asset-store";
import { assetSaveMessage } from "@/stores/asset-sync-queue";
import { useUserStore } from "@/stores/use-user-store";
import { CanvasNodeType } from "@/types/canvas";
import { PUBLIC_MODE } from "@/constant/runtime-config";
import { ColorControlPanel, EffectStrength } from "@/features/color-alchemy/color-control-panel";
import { ColorAlchemyToolbar } from "@/features/color-alchemy/color-alchemy-toolbar";
import { ColorPreviewStage } from "@/features/color-alchemy/color-preview-stage";
import { ColorSourcePanel } from "@/features/color-alchemy/color-source-panel";
import { deriveBorrowedColorSettings, recommendColorSettings } from "@/features/color-alchemy/color-engine";
import { commitColorSettingsDraft, resolveColorSettingsDraft, updateColorSettingsDraft, type ColorSettingsDraft } from "@/features/color-alchemy/color-settings-draft";
import { applyColorPreset } from "@/features/color-alchemy/presets";
import { analyzeColorSource, colorExportExtension, renderColorBlob, type ColorRenderOptions } from "@/features/color-alchemy/renderer";
import { colorSettingsEqual, normalizeColorSettings } from "@/features/color-alchemy/settings";
import { MAX_DOCUMENTS, prepareColorAlchemyForUser, useColorAlchemyStore } from "@/features/color-alchemy/use-color-alchemy-store";
import type { AnalyzedColor, ColorAlchemySource, ColorExportFormat, ColorPreset, ColorSettings } from "@/features/color-alchemy/types";
import { deleteColorAlchemyDocument, fetchColorAlchemyDocuments, saveColorAlchemyDocument, type ColorAlchemyDocumentTombstone } from "@/services/color-alchemy-api";
import { lazyRoute } from "@/lib/lazy-route";
import { userFacingErrorMessage } from "@/lib/friendly-error";
import { readCreativeImageTransfer } from "@/lib/creative-image-transfer";
import { PresetRibbon } from "@/features/color-alchemy/preset-ribbon";
import { FilmLutLibrary } from "@/features/color-alchemy/film-lut-library";
import type { PreviewStats } from "@/features/color-alchemy/preview-sample";
import { parseColorSettings, readSettingsClipboard, saveSettingsClipboard } from "./recipe-storage";
import { RecipeBook } from "./recipe-book";
import { ColorWelcome, riverSource } from "./welcome";
import { createColorOperationLifetime } from "./operation-lifetime";
import "@/features/color-alchemy/color-alchemy.css";

const ColorSourceDialog = lazyRoute(() => import("@/features/color-alchemy/color-source-dialog").then(({ ColorSourceDialog: Component }) => ({ default: Component })));

export default function ColorAlchemyPage() {
    const { message, modal } = App.useApp();
    const location = useLocation();
    const navigate = useNavigate();
    const userId = useUserStore((state) => state.user?.id || "");
    const hydrated = useColorAlchemyStore((state) => state.hydrated);
    const documents = useColorAlchemyStore((state) => state.documents);
    const activeDocumentId = useColorAlchemyStore((state) => state.activeDocumentId);
    const mergeDocuments = useColorAlchemyStore((state) => state.mergeDocuments);
    const removeDocuments = useColorAlchemyStore((state) => state.removeDocuments);
    const removeDocument = useColorAlchemyStore((state) => state.removeDocument);
    const openSource = useColorAlchemyStore((state) => state.openSource);
    const selectDocument = useColorAlchemyStore((state) => state.selectDocument);
    const setAnalysis = useColorAlchemyStore((state) => state.setAnalysis);
    const setReference = useColorAlchemyStore((state) => state.setReference);
    const replaceSettings = useColorAlchemyStore((state) => state.replaceSettings);
    const undo = useColorAlchemyStore((state) => state.undo);
    const redo = useColorAlchemyStore((state) => state.redo);
    const reset = useColorAlchemyStore((state) => state.reset);
    const addAsset = useAssetStore((state) => state.addAsset);
    const [sourceDialog, setSourceDialog] = useState<"assets" | "canvas" | "reference" | null>(null);
    const [drawer, setDrawer] = useState<"sources" | "film" | "recipes" | null>(null);
    const [mobilePanel, setMobilePanel] = useState<"styles" | "controls" | null>("styles");
    const [welcome, setWelcome] = useState(false);
    const [focused, setFocused] = useState(false);
    const [sample, setSample] = useState<ImageData | null>(null);
    const [stats, setStats] = useState<PreviewStats>(null);
    const [previewMode, setPreviewMode] = useState<"adjusted" | "original" | "split">("adjusted");
    const originalPinned = previewMode === "original";
    const [originalHeld, setOriginalHeld] = useState(false);
    const [uploading, setUploading] = useState(false);
    const [referenceLoading, setReferenceLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [returning, setReturning] = useState(false);
    const [exportOpen, setExportOpen] = useState(false);
    const [exporting, setExporting] = useState(false);
    const [exportProgress, setExportProgress] = useState(0);
    const [exportFormat, setExportFormat] = useState<ColorExportFormat>("png");
    const [exportQuality, setExportQuality] = useState(92);
    const [pickedColor, setPickedColor] = useState<AnalyzedColor | null>(null);
    const [dragActive, setDragActive] = useState(false);
    const [cloudReadyUserId, setCloudReadyUserId] = useState("");
    const [syncTick, setSyncTick] = useState(0);
    const [settingsDraft, setSettingsDraft] = useState<ColorSettingsDraft>(null);
    const desktopLayout = useMediaMatch("(min-width: 1024px)");
    const reduceMotion = useMediaMatch("(prefers-reduced-motion: reduce)");
    const uploadInputRef = useRef<HTMLInputElement>(null);
    const syncedVersionsRef = useRef(new Map<string, string>());
    const syncTasksRef = useRef(new Map<string, Promise<void>>());
    const deletedDocumentIdsRef = useRef(new Map<string, string>());
    const syncRetryAfterRef = useRef(new Map<string, number>());
    const syncRetryTimersRef = useRef(new Map<string, number>());
    const exportAbortRef = useRef<AbortController | null>(null);
    const consumedImageTransferRef = useRef<string | null>(null);
    const settingsDraftRef = useRef<ColorSettingsDraft>(null);
    const operationLifetimeRef = useRef<ReturnType<typeof createColorOperationLifetime> | null>(null);

    const captureOperation = () => operationLifetimeRef.current?.capture(userId, () => !PUBLIC_MODE || useColorAlchemyStore.getState().ownerUserId === userId);

    useEffect(() => {
        const lifetime = createColorOperationLifetime(
            {
                getOwner: () => useUserStore.getState().user?.id || "",
                subscribe: (onChange) => useUserStore.subscribe(onChange),
            },
            () => {
                // This also runs for A -> B -> A transitions batched by React.
                setUploading(false);
                setSourceDialog(null);
                setDrawer(null);
                setWelcome(false);
                setExportOpen(false);
                setReferenceLoading(false);
                setSaving(false);
                setReturning(false);
                setExporting(false);
                setExportProgress(0);
                setCloudReadyUserId("");
                syncedVersionsRef.current.clear();
                syncTasksRef.current.clear();
                deletedDocumentIdsRef.current.clear();
                syncRetryAfterRef.current.clear();
                for (const timer of syncRetryTimersRef.current.values()) window.clearTimeout(timer);
                syncRetryTimersRef.current.clear();
                setSyncTick((value) => value + 1);
            },
        );
        operationLifetimeRef.current = lifetime;
        return () => {
            lifetime.dispose();
            if (operationLifetimeRef.current === lifetime) operationLifetimeRef.current = null;
        };
    }, []);

    useEffect(() => prepareColorAlchemyForUser(userId), [userId]);
    useEffect(() => () => exportAbortRef.current?.abort(), []);

    useEffect(() => {
        const transfer = readCreativeImageTransfer(location.state);
        if (!hydrated || !transfer || consumedImageTransferRef.current === transfer.id) return;
        if (!captureOperation()?.isCurrent()) return;
        if (PUBLIC_MODE && transfer.ownerUserId !== userId) {
            navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
            return;
        }
        consumedImageTransferRef.current = transfer.id;
        const id = openSource({
            key: transfer.storageKey || `image-workbench:${transfer.id}`,
            title: transfer.title,
            url: transfer.dataUrl,
            storageKey: transfer.storageKey,
            width: transfer.width,
            height: transfer.height,
            mimeType: transfer.mimeType,
        });
        if (id) message.success("已将丹青台图片载入灵彩");
        else {
            setDrawer("sources");
            message.warning("草稿已满，未导入图片。请先清理草稿，再从丹青台发送。");
        }
        navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
    }, [hydrated, location.pathname, location.search, location.state, message, navigate, openSource, userId]);

    useEffect(
        () => () => {
            for (const timer of syncRetryTimersRef.current.values()) window.clearTimeout(timer);
            syncRetryTimersRef.current.clear();
        },
        [],
    );

    useEffect(() => {
        if (!PUBLIC_MODE || !userId || !hydrated || cloudReadyUserId === userId) return;
        const operation = captureOperation();
        if (!operation) return;
        let cancelled = false;
        void fetchColorAlchemyDocuments(userId)
            .then(({ items, deleted }) => {
                if (cancelled || !operation.isCurrent()) return;
                mergeDocuments(items);
                for (const item of items) syncedVersionsRef.current.set(item.id, item.updatedAt);
                applyDeletedDocuments(deleted, removeDocuments, syncedVersionsRef, deletedDocumentIdsRef);
            })
            .catch((error) => {
                if (!cancelled && operation.isCurrent()) message.warning(`灵彩草稿暂未同步：${userFacingErrorMessage(error, "请检查网络后再试")}`);
            })
            .finally(() => {
                if (!cancelled && operation.isCurrent()) setCloudReadyUserId(userId);
            });
        return () => {
            cancelled = true;
        };
    }, [cloudReadyUserId, hydrated, mergeDocuments, message, syncTick, userId]);

    useEffect(() => {
        if (!PUBLIC_MODE || !userId || !hydrated || cloudReadyUserId !== userId) return;
        const operation = captureOperation();
        if (!operation) return;
        const persistable = documents.filter(
            (item) =>
                Boolean(item.source.storageKey) &&
                !deletedDocumentIdsRef.current.has(item.id) &&
                syncedVersionsRef.current.get(item.id) !== item.updatedAt &&
                !syncTasksRef.current.has(item.id) &&
                (syncRetryAfterRef.current.get(item.id) || 0) <= Date.now(),
        );
        if (!persistable.length) return;
        const timer = window.setTimeout(() => {
            if (!operation.isCurrent()) return;
            for (const item of persistable) {
                const syncedVersion = item.updatedAt;
                let task: Promise<void>;
                task = saveColorAlchemyDocument(item, userId)
                    .then(({ document: saved, deleted }) => {
                        if (!operation.isCurrent()) return;
                        if (deleted) {
                            applyDeletedDocuments([deleted], removeDocuments, syncedVersionsRef, deletedDocumentIdsRef);
                            return;
                        }
                        syncedVersionsRef.current.set(item.id, saved?.updatedAt || syncedVersion);
                        syncRetryAfterRef.current.delete(item.id);
                    })
                    .catch((error) => {
                        if (!operation.isCurrent()) return;
                        console.warn("color-alchemy document sync failed", error);
                        const retryAfter = Date.now() + 10_000;
                        syncRetryAfterRef.current.set(item.id, retryAfter);
                        const previousTimer = syncRetryTimersRef.current.get(item.id);
                        if (previousTimer) window.clearTimeout(previousTimer);
                        syncRetryTimersRef.current.set(
                            item.id,
                            window.setTimeout(() => {
                                if (!operation.isCurrent()) return;
                                syncRetryTimersRef.current.delete(item.id);
                                setSyncTick((value) => value + 1);
                            }, retryAfter - Date.now()),
                        );
                    })
                    .finally(() => {
                        if (!operation.isCurrent()) return;
                        if (syncTasksRef.current.get(item.id) !== task) return;
                        syncTasksRef.current.delete(item.id);
                        setSyncTick((value) => value + 1);
                    });
                syncTasksRef.current.set(item.id, task);
            }
        }, 800);
        return () => window.clearTimeout(timer);
    }, [cloudReadyUserId, documents, hydrated, removeDocuments, syncTick, userId]);

    const document = useMemo(() => documents.find((item) => item.id === activeDocumentId) || documents[0] || null, [activeDocumentId, documents]);
    const workingSettings = document ? resolveColorSettingsDraft(settingsDraft, document.id, document.settings) : null;
    const workingDocument = useMemo(() => {
        if (!document || !workingSettings || workingSettings === document.settings) return document;
        return { ...document, settings: workingSettings };
    }, [document, workingSettings]);
    const forceOriginal = originalPinned || originalHeld;
    const canUndo = Boolean(document && workingSettings && (document.historyIndex > 0 || !colorSettingsEqual(workingSettings, document.history[document.historyIndex])));
    const canRedo = Boolean(document && document.historyIndex < document.history.length - 1);

    useEffect(() => {
        settingsDraftRef.current = null;
        setSettingsDraft(null);
        setPreviewMode("adjusted");
        setOriginalHeld(false);
        setPickedColor(null);
    }, [document?.id, document?.source.key]);

    useEffect(() => {
        setWelcome(false);
        setFocused(false);
        setDrawer(null);
        setSample(null);
        setStats(null);
        setMobilePanel("styles");
    }, [document?.id]);

    const modalOpen = !!sourceDialog || !!drawer || exportOpen;
    useEffect(() => {
        if (!document || welcome || modalOpen) {
            setOriginalHeld(false);
            return;
        }
        const handleKeyDown = (event: KeyboardEvent) => {
            const target = event.target;
            if (event.defaultPrevented || event.isComposing || window.document.querySelector(".ant-modal-confirm")) return;
            if (target instanceof HTMLElement && target.closest("input, textarea, select, [role='slider'], [contenteditable='true'], .ant-modal, .ant-drawer, .ant-dropdown")) return;
            if (event.key === "Escape") setFocused(false);
            if (event.key.toLowerCase() === "f" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.repeat) {
                event.preventDefault();
                setFocused((value) => !value);
            }
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
                event.preventDefault();
                discardSettingsDraft();
                if (event.shiftKey) redo(document.id);
                else undo(document.id);
                if (originalPinned) setPreviewMode("adjusted");
                return;
            }
            if (event.code !== "Space" || (target instanceof HTMLElement && target.closest("button, a"))) return;
            event.preventDefault();
            setOriginalHeld(true);
        };
        const handleKeyUp = (event: KeyboardEvent) => {
            if (event.code === "Space") setOriginalHeld(false);
        };
        const releaseOriginal = () => setOriginalHeld(false);
        window.addEventListener("keydown", handleKeyDown);
        window.addEventListener("keyup", handleKeyUp);
        window.addEventListener("blur", releaseOriginal);
        return () => {
            window.removeEventListener("keydown", handleKeyDown);
            window.removeEventListener("keyup", handleKeyUp);
            window.removeEventListener("blur", releaseOriginal);
        };
    }, [document, originalPinned, redo, undo, modalOpen, welcome]);

    const importFile = async (file: File) => {
        if (uploading) return;
        if (!file.type.startsWith("image/")) return message.warning("请选择图片文件");
        const operation = captureOperation();
        if (!operation) return;
        setUploading(true);
        const previewUrl = URL.createObjectURL(file);
        try {
            const image = await uploadImage(file, { previewUrl, createThumbnail: true, expectedUserId: operation.ownerId, signal: operation.signal });
            if (!operation.isCurrent()) {
                URL.revokeObjectURL(previewUrl);
                return;
            }
            const id = openSource({ key: image.storageKey, title: stripExtension(file.name) || "灵彩图片", url: image.url, storageKey: image.storageKey, width: image.width, height: image.height, mimeType: image.mimeType });
            if (!id) {
                URL.revokeObjectURL(previewUrl);
                hasSpace();
            }
        } catch (error) {
            URL.revokeObjectURL(previewUrl);
            if (operation.isCurrent()) message.error(userFacingErrorMessage(error, "图片暂时未能添加，请重试"));
        } finally {
            if (operation.isCurrent()) setUploading(false);
        }
    };

    const hasSpace = () => {
        if (useColorAlchemyStore.getState().documents.length < MAX_DOCUMENTS) return true;
        setWelcome(false);
        setDrawer("sources");
        message.warning(`草稿已满，请先清理至 ${MAX_DOCUMENTS} 份以下，再添加图片。`);
        return false;
    };

    const upload = () => {
        if (!uploading && hasSpace()) uploadInputRef.current?.click();
    };
    const selectSource = (source: ColorAlchemySource) => {
        if (!uploading && hasSpace()) openSource(source);
    };

    useEffect(() => {
        const paste = (event: ClipboardEvent) => {
            if (modalOpen || uploading || event.defaultPrevented || window.document.querySelector(".ant-modal-confirm")) return;
            if (event.target instanceof HTMLElement && event.target.closest("input,textarea,[contenteditable='true'],.ant-modal")) return;
            const file = Array.from(event.clipboardData?.files || []).find((item) => item.type.startsWith("image/"));
            if (!file) return;
            event.preventDefault();
            if (hasSpace()) void importFile(file);
        };
        window.addEventListener("paste", paste);
        return () => window.removeEventListener("paste", paste);
    }, [userId, modalOpen, uploading]);

    const applySettings = (settings: ColorSettings) => {
        if (!document) return;
        if (originalPinned) setPreviewMode("adjusted");
        const draft = updateColorSettingsDraft(settingsDraftRef.current, document.id, settings);
        settingsDraftRef.current = draft;
        setSettingsDraft(draft);
    };

    const discardSettingsDraft = () => {
        settingsDraftRef.current = null;
        setSettingsDraft(null);
    };

    const commitSettingsChanges = () => {
        if (!document || settingsDraftRef.current?.documentId !== document.id) return;
        const committed = commitColorSettingsDraft(settingsDraftRef.current, document.id, document.settings);
        settingsDraftRef.current = committed.draft;
        setSettingsDraft(committed.draft);
        replaceSettings(document.id, committed.settings, true);
    };

    const applyCommittedSettings = (settings: ColorSettings) => {
        if (!document) return;
        if (originalPinned) setPreviewMode("adjusted");
        discardSettingsDraft();
        replaceSettings(document.id, settings, true);
    };

    const applyPreset = (preset: ColorPreset) => {
        if (!document) return;
        applyCommittedSettings(applyColorPreset(preset, 100));
    };

    const applyLut = (lutFile: string | null) => {
        if (!document) return;
        applyCommittedSettings(normalizeColorSettings({ ...(workingSettings || document.settings), lutId: lutFile, lutIntensity: 100, preset: null }));
    };

    const applyAiRecommendation = () => {
        if (!document?.analysis) return;
        const result = recommendColorSettings(document.analysis, workingSettings || document.settings);
        applyCommittedSettings(result.settings);
        message.success(`已自动校正：${result.notes.join("、")}`);
    };

    const addReference = async (file: File) => {
        if (!document || !file.type.startsWith("image/")) return message.warning("请选择参考图片");
        if (referenceLoading) return;
        const operation = captureOperation();
        if (!operation) return;
        setReferenceLoading(true);
        const previewUrl = URL.createObjectURL(file);
        try {
            const image = await uploadImage(file, { previewUrl, createThumbnail: false, expectedUserId: operation.ownerId, signal: operation.signal });
            if (!operation.isCurrent()) {
                URL.revokeObjectURL(previewUrl);
                return;
            }
            const source: ColorAlchemySource = { key: image.storageKey, title: stripExtension(file.name) || "借色参考", url: image.url, storageKey: image.storageKey, width: image.width, height: image.height, mimeType: image.mimeType };
            const analysis = await analyzeColorSource(source, { signal: operation.signal, expectedUserId: operation.ownerId });
            if (!operation.isCurrent()) {
                URL.revokeObjectURL(previewUrl);
                return;
            }
            setReference(document.id, { ...source, analysis });
            message.success("参考图片色彩已解析");
        } catch (error) {
            URL.revokeObjectURL(previewUrl);
            if (operation.isCurrent()) message.error(userFacingErrorMessage(error, "暂时无法分析参考图片，请稍后再试"));
        } finally {
            if (operation.isCurrent()) setReferenceLoading(false);
        }
    };

    const selectReference = async (source: ColorAlchemySource) => {
        if (!document || referenceLoading) return;
        if (PUBLIC_MODE && document.source.storageKey && !source.storageKey) {
            message.warning("这张图还没有可同步的原图，请先下载再作为参考图上传。");
            return;
        }
        const operation = captureOperation();
        if (!operation) return;
        setReferenceLoading(true);
        try {
            const analysis = await analyzeColorSource(source, { signal: operation.signal, expectedUserId: operation.ownerId });
            if (!operation.isCurrent() || useColorAlchemyStore.getState().activeDocumentId !== document.id) return;
            const { key, url, title, storageKey, width, height, mimeType } = source;
            setReference(document.id, { key, url, title, storageKey, width, height, mimeType, analysis });
        } catch (error) {
            if (operation.isCurrent()) message.error(userFacingErrorMessage(error, "读取失败，请重新选择参考图"));
        } finally {
            if (operation.isCurrent()) setReferenceLoading(false);
        }
    };

    const borrowColors = (strength: number) => {
        if (!document?.analysis || !document.reference?.analysis) return;
        applyCommittedSettings(deriveBorrowedColorSettings(document.analysis, document.reference.analysis, workingSettings || document.settings, strength));
        message.success("已借取参考图的色彩关系，主体与构图保持不变");
    };

    const createRenderedImage = async (format: ColorExportFormat = "webp", quality = 0.92, fitUploadLimit = false, renderOptions?: ColorRenderOptions) => {
        if (!document) throw new Error("请先添加图片");
        const settings = workingSettings || document.settings;
        const rendered = await renderColorBlob(document.source, settings, format, quality, undefined, renderOptions);
        return fitUploadLimit ? fitColorUploadBlob(document.source, settings, rendered, renderOptions) : { blob: rendered, compressed: false };
    };

    const saveToAssets = async () => {
        if (!document || saving) return;
        const operation = captureOperation();
        if (!operation || (PUBLIC_MODE && useAssetStore.getState().ownerUserId !== operation.ownerId)) return;
        setSaving(true);
        try {
            const { blob, compressed } = await createRenderedImage("webp", 0.92, true, { signal: operation.signal, expectedUserId: operation.ownerId });
            if (!operation.isCurrent()) return;
            const image = await uploadImage(blob, { createThumbnail: true, expectedUserId: operation.ownerId, signal: operation.signal });
            if (!operation.isCurrent() || (PUBLIC_MODE && useAssetStore.getState().ownerUserId !== operation.ownerId)) return;
            const id = addAsset({
                kind: "image",
                title: `${document.source.title} · 灵彩`,
                coverUrl: image.thumbnailUrl || image.url,
                tags: ["灵彩", "调色"],
                source: "灵彩",
                data: { dataUrl: image.url, storageKey: image.storageKey, thumbnailKey: image.thumbnailKey, thumbnailUrl: image.thumbnailUrl, width: image.width, height: image.height, bytes: image.bytes, mimeType: image.mimeType },
                metadata: { source: "color-alchemy", sourceKey: document.source.key, sourceStorageKey: document.source.storageKey, colorSettings: workingSettings || document.settings },
            });
            const status = await useAssetStore.getState().waitForAssetLocalSave(id);
            if (!operation.isCurrent()) return;
            message.open({ type: status === "failed" ? "warning" : status === "pending" ? "info" : "success", content: `${compressed ? "作品已压缩。" : ""}${assetSaveMessage(status)}` });
        } catch (error) {
            if (operation.isCurrent()) message.error(userFacingErrorMessage(error, "调色结果暂时未能保存，请重试"));
        } finally {
            if (operation.isCurrent()) setSaving(false);
        }
    };

    const exportImage = async () => {
        if (!document || exporting) return;
        const operation = captureOperation();
        if (!operation) return;
        const controller = new AbortController();
        const abort = () => controller.abort();
        operation.signal.addEventListener("abort", abort, { once: true });
        exportAbortRef.current = controller;
        setExporting(true);
        setExportProgress(0);
        try {
            const { blob } = await createRenderedImage(exportFormat, exportQuality / 100, false, {
                signal: controller.signal,
                expectedUserId: operation.ownerId,
                onProgress: ({ progress }) => {
                    if (operation.isCurrent()) setExportProgress(progress);
                },
            });
            const { saveAs } = await import("file-saver");
            if (!operation.isCurrent()) return;
            controller.signal.throwIfAborted();
            saveAs(blob, `${safeFileName(document.source.title)}-灵彩.${colorExportExtension(exportFormat)}`);
            setExportOpen(false);
            message.success("调色结果已导出");
        } catch (error) {
            if (!operation.isCurrent()) return;
            if (error instanceof DOMException && error.name === "AbortError") message.info("已取消导出");
            else message.error(userFacingErrorMessage(error, "调色结果暂时未能导出，请重试"));
        } finally {
            operation.signal.removeEventListener("abort", abort);
            if (exportAbortRef.current === controller) exportAbortRef.current = null;
            if (operation.isCurrent()) {
                setExporting(false);
                setExportProgress(0);
            }
        }
    };

    const returnToCanvas = async () => {
        if (!document?.source.origin?.projectId || returning) return;
        const operation = captureOperation();
        if (!operation || (PUBLIC_MODE && useCanvasStore.getState().ownerUserId !== operation.ownerId)) return;
        const project = useCanvasStore.getState().openProject(document.source.origin.projectId);
        if (!project) return message.error("原画布已不存在");
        setReturning(true);
        try {
            const { blob, compressed } = await createRenderedImage("webp", 0.92, true, { signal: operation.signal, expectedUserId: operation.ownerId });
            if (!operation.isCurrent()) return;
            const image = await uploadImage(blob, { createThumbnail: true, expectedUserId: operation.ownerId, signal: operation.signal });
            if (!operation.isCurrent() || (PUBLIC_MODE && useCanvasStore.getState().ownerUserId !== operation.ownerId)) return;
            const latestProject = useCanvasStore.getState().openProject(document.source.origin.projectId);
            if (!latestProject) throw new Error("原画布已不存在");
            const sourceNode = latestProject.nodes.find((node) => node.id === document.source.origin?.nodeId);
            const size = fitNodeSize(image.width, image.height, 640, 640);
            const view = { width: canvasTransferWidth(window.innerWidth, useCanvasSidePanelStore.getState()), height: window.innerHeight };
            const placement = transferPlacement(view, latestProject.viewport, latestProject.nodes, size, sourceNode);
            const baseNode = createCanvasNode(CanvasNodeType.Image, placement.position, imageMetadata(image));
            const nextNode = {
                ...baseNode,
                title: `${document.source.title} · 灵彩`,
                width: size.width,
                height: size.height,
                position: placement.position,
                metadata: { ...baseNode.metadata, colorSettings: workingSettings || document.settings, colorAlchemySourceKey: document.source.key },
            };
            useCanvasStore.getState().updateProject(latestProject.id, { nodes: [...latestProject.nodes, nextNode], viewport: placement.viewport });
            message.success(compressed ? "已压缩并生成新的灵彩节点，原图保持不变" : "已生成新的灵彩节点，原图保持不变");
            navigate(document.source.origin.route || `/canvas/${project.id}`);
        } catch (error) {
            if (operation.isCurrent()) message.error(userFacingErrorMessage(error, "暂时无法返回画布，请稍后再试"));
        } finally {
            if (operation.isCurrent()) setReturning(false);
        }
    };

    const discardDocument = async (id: string) => {
        const operation = captureOperation();
        if (!operation) return;
        const discarded = documents.find((item) => item.id === id);
        if (!discarded) return;
        removeDocument(id);
        if (!PUBLIC_MODE || !userId || !discarded.source.storageKey) return;
        deletedDocumentIdsRef.current.set(id, new Date().toISOString());
        syncedVersionsRef.current.delete(id);
        try {
            await syncTasksRef.current.get(id);
            if (!operation.isCurrent()) return;
            const { deleted } = await deleteColorAlchemyDocument(id, userId);
            if (!operation.isCurrent()) return;
            deletedDocumentIdsRef.current.set(id, deleted.deletedAt);
        } catch (error) {
            if (!operation.isCurrent()) return;
            deletedDocumentIdsRef.current.delete(id);
            mergeDocuments([discarded]);
            message.warning(`草稿尚未删除，已恢复到列表：${userFacingErrorMessage(error, "请稍后重试")}`);
        }
    };

    const confirmRemove = (id: string) => {
        const item = documents.find((draft) => draft.id === id);
        const operation = captureOperation();
        if (!item || !operation) return;
        const scope = PUBLIC_MODE && item.source.storageKey ? "本机和云端" : "本机";
        modal.confirm({
            title: "删除这份调色草稿？",
            content: `将删除${scope}的「${item.source.title}」草稿和调整记录。原图和已保存的作品不受影响。`,
            okText: "删除草稿",
            cancelText: "取消",
            okButtonProps: { danger: true },
            onOk: () => {
                if (operation.isCurrent()) return discardDocument(id);
            },
        });
    };

    const copySettings = async () => {
        const operation = captureOperation();
        if (!document || !operation) return;
        const value = JSON.stringify(workingSettings || document.settings);
        const native = navigator.clipboard?.writeText(value).then(
            () => true,
            () => false,
        );
        const local = saveSettingsClipboard(operation.ownerId, value).then(
            () => true,
            () => false,
        );
        const [copied, stored] = await Promise.all([native, local]);
        if (!operation.isCurrent()) return;
        if (copied) message.success("调色参数已复制");
        else if (stored) message.info("已暂存到本机，可在灵彩内粘贴参数");
        else message.warning("复制失败，请检查浏览器权限");
    };

    const pasteSettings = async () => {
        if (!document) return;
        const operation = captureOperation();
        if (!operation) return;
        try {
            const clipboard = await navigator.clipboard?.readText().catch(() => "");
            if (!operation.isCurrent()) return;
            const value = clipboard || (await readSettingsClipboard(operation.ownerId));
            if (!operation.isCurrent() || useColorAlchemyStore.getState().activeDocumentId !== document.id) return;
            applyCommittedSettings(parseColorSettings(value || ""));
            message.success("调色参数已粘贴");
        } catch {
            if (operation.isCurrent()) message.warning("剪贴板里没有可用的调色参数");
        }
    };

    if (!hydrated) return <div className="grid h-full place-items-center text-sm">正在开启灵彩…</div>;

    const openLibrary = (kind: "assets" | "canvas") => {
        if (!hasSpace()) return;
        setDrawer(null);
        setSourceDialog(kind);
    };
    const size = document?.source.width && document.source.height ? `${document.source.width} × ${document.source.height}` : undefined;
    const togglePanel = (panel: "styles" | "controls") => {
        setFocused(false);
        setMobilePanel((current) => (!focused && current === panel ? null : panel));
    };
    const editor = document && !welcome;
    const canDrop = !uploading && !modalOpen;
    return (
        <ConfigProvider theme={{ token: { borderRadius: 8, motion: !reduceMotion } }}>
            <main
                className="color-alchemy-shell"
                onDragOver={(event) => {
                    if (!event.dataTransfer.types.includes("Files")) return;
                    event.preventDefault();
                    if (canDrop) setDragActive(true);
                }}
                onDragLeave={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragActive(false);
                }}
                onDrop={(event) => {
                    event.preventDefault();
                    setDragActive(false);
                    const file = event.dataTransfer.files[0];
                    if (canDrop && file && hasSpace()) void importFile(file);
                }}
            >
                <input
                    ref={uploadInputRef}
                    type="file"
                    accept="image/*"
                    hidden
                    aria-label="选择本地调色图片"
                    onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file && hasSpace()) void importFile(file);
                        event.currentTarget.value = "";
                    }}
                />
                {dragActive && (
                    <div className="lc-drop-overlay">
                        <ImagePlus size={32} />
                        松开以新建调色草稿
                    </div>
                )}
                {editor && document && workingDocument ? (
                    <div className="lc-editor" data-focus={focused} data-panel={mobilePanel || "none"}>
                        <ColorAlchemyToolbar
                            title={document.source.title}
                            size={document.source.key === riverSource.key ? `${size} · 样片，仅本机` : size}
                            count={documents.length}
                            canReturn={Boolean(document.source.origin?.projectId)}
                            returning={returning}
                            canUndo={canUndo}
                            canRedo={canRedo}
                            originalPinned={originalPinned}
                            saving={saving}
                            uploading={uploading}
                            onReturn={() => void returnToCanvas()}
                            onUndo={() => {
                                discardSettingsDraft();
                                undo(document.id);
                                if (originalPinned) setPreviewMode("adjusted");
                            }}
                            onRedo={() => {
                                discardSettingsDraft();
                                redo(document.id);
                                if (originalPinned) setPreviewMode("adjusted");
                            }}
                            onToggleOriginal={() => setPreviewMode((value) => (value === "original" ? "adjusted" : "original"))}
                            onReset={() => {
                                discardSettingsDraft();
                                reset(document.id);
                                setPreviewMode("adjusted");
                            }}
                            onCopy={() => void copySettings()}
                            onPaste={() => void pasteSettings()}
                            onSave={() => void saveToAssets()}
                            onExport={() => setExportOpen(true)}
                            onOpenSources={() => setDrawer("sources")}
                            onAdd={() => {
                                if (hasSpace()) setWelcome(true);
                            }}
                            onRecipe={() => setDrawer("recipes")}
                            onRemove={() => confirmRemove(document.id)}
                        />
                        <div className="color-workspace">
                            <div className="lc-board" key={`preview:${document.id}`}>
                                <ColorPreviewStage
                                    source={document.source}
                                    settings={workingDocument.settings}
                                    forceOriginal={forceOriginal}
                                    viewMode={previewMode}
                                    onViewModeChange={setPreviewMode}
                                    onAnalysis={(analysis) => {
                                        if (JSON.stringify(document.analysis) !== JSON.stringify(analysis)) setAnalysis(document.id, analysis);
                                    }}
                                    onSample={setSample}
                                    onStats={setStats}
                                    onPickColor={setPickedColor}
                                    focused={focused}
                                    onFocusToggle={() => setFocused((value) => !value)}
                                />
                                <PresetRibbon
                                    sample={sample}
                                    selected={workingDocument.settings.preset}
                                    strength={!desktopLayout && mobilePanel === "styles" && <EffectStrength settings={workingDocument.settings} onChange={applySettings} onCommit={commitSettingsChanges} />}
                                    onSelect={applyPreset}
                                    onFilm={() => setDrawer("film")}
                                    onRecipes={() => setDrawer("recipes")}
                                />
                            </div>
                            <ColorControlPanel
                                key={document.id}
                                document={workingDocument}
                                stats={stats}
                                analyzing={!document.analysis}
                                onSettingsChange={applySettings}
                                onCommit={commitSettingsChanges}
                                onApplyAi={applyAiRecommendation}
                                onReferenceUpload={(file) => void addReference(file)}
                                onReferenceLibrary={() => setSourceDialog("reference")}
                                referenceLoading={referenceLoading}
                                onClearReference={() => setReference(document.id, undefined)}
                                onBorrowColors={borrowColors}
                                pickedColor={pickedColor}
                            />
                        </div>
                        {!desktopLayout && (
                            <nav className="color-mobile-dock" aria-label="灵彩快捷操作">
                                <button type="button" onClick={() => setDrawer("sources")}>
                                    <Images size={18} />
                                    素材
                                </button>
                                <button type="button" aria-pressed={!focused && mobilePanel === "styles"} onClick={() => togglePanel("styles")}>
                                    <Palette size={18} />
                                    风格
                                </button>
                                <button type="button" aria-pressed={!focused && mobilePanel === "controls"} onClick={() => togglePanel("controls")}>
                                    <SlidersHorizontal size={18} />
                                    调整
                                </button>
                                <button type="button" disabled={saving} onClick={() => void saveToAssets()}>
                                    <Save size={18} />
                                    {saving ? "保存中" : "存藏卷阁"}
                                </button>
                                <button type="button" className="lc-primary" onClick={() => setExportOpen(true)}>
                                    <Download size={18} />
                                    导出
                                </button>
                            </nav>
                        )}
                    </div>
                ) : (
                    <ColorWelcome
                        busy={uploading}
                        onImport={upload}
                        onLibrary={openLibrary}
                        onBack={document ? () => setWelcome(false) : undefined}
                        onPractice={(preset) => {
                            if (!hasSpace()) return;
                            const id = openSource(riverSource);
                            if (id) replaceSettings(id, applyColorPreset(preset, 100), true);
                        }}
                    />
                )}
                {sourceDialog && (
                    <Suspense fallback={<DeferredToolLoading label="正在打开素材…" />}>
                        <ColorSourceDialog
                            open
                            initialTab={sourceDialog === "reference" ? "assets" : sourceDialog}
                            reference={sourceDialog === "reference"}
                            onSelect={sourceDialog === "reference" ? selectReference : selectSource}
                            onClose={() => setSourceDialog(null)}
                        />
                    </Suspense>
                )}
                {document && drawer === "recipes" && (
                    <RecipeBook
                        key={`${userId}:${document.id}`}
                        owner={userId}
                        settings={workingSettings || document.settings}
                        onApply={(settings) => {
                            applyCommittedSettings(settings);
                            setDrawer(null);
                            message.success("已套用配方，可撤销");
                        }}
                        onClose={() => setDrawer(null)}
                    />
                )}
                {document && (
                    <Drawer
                        title={drawer === "film" ? "胶片库" : "素材与草稿"}
                        placement={desktopLayout ? "left" : "bottom"}
                        size={desktopLayout ? 380 : "min(83dvh, 760px)"}
                        rootClassName="lc-overlay"
                        open={drawer === "sources" || drawer === "film"}
                        destroyOnHidden
                        onClose={() => setDrawer(null)}
                        styles={{ body: { padding: 0, overflow: "hidden" } }}
                    >
                        {drawer === "film" ? (
                            <FilmLutLibrary
                                sample={sample}
                                settings={workingSettings || document.settings}
                                onApplyLut={(lut) => {
                                    applyLut(lut);
                                    setDrawer(null);
                                }}
                            />
                        ) : (
                            drawer === "sources" && (
                                <ColorSourcePanel
                                    document={document}
                                    documents={documents}
                                    busy={uploading}
                                    onSelectDocument={(id) => {
                                        selectDocument(id);
                                        setDrawer(null);
                                    }}
                                    onUpload={upload}
                                    onOpenAssets={() => openLibrary("assets")}
                                    onOpenCanvas={() => openLibrary("canvas")}
                                    onSelectSource={selectSource}
                                    onRemoveDocument={confirmRemove}
                                />
                            )
                        )}
                    </Drawer>
                )}
                <Modal
                    title="导出调色作品"
                    centered
                    rootClassName="lc-overlay"
                    cancelButtonProps={{ disabled: false }}
                    open={exportOpen}
                    okText={exporting ? "导出中…" : "导出"}
                    cancelText={exporting ? "取消导出" : "取消"}
                    confirmLoading={exporting}
                    onOk={() => void exportImage()}
                    onCancel={() => {
                        if (exporting) exportAbortRef.current?.abort();
                        else setExportOpen(false);
                    }}
                >
                    <div className="space-y-5 py-2">
                        <p className="lc-note">导出调整后的完整图片{size ? `（${size} 像素）` : ""}，不包含对比线和取色标记。</p>
                        {exporting ? (
                            <div className="rounded-md border border-[#d7b46a]/20 bg-[#d7b46a]/6 p-3">
                                <div className="flex items-center justify-between gap-3 text-xs lc-muted">
                                    <span>{exportProgress >= 0.9 ? "正在编码文件…" : exportProgress >= 0.12 ? "正在处理像素…" : "正在准备图片…"}</span>
                                    <span>{Math.round(exportProgress * 100)}%</span>
                                </div>
                                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10">
                                    <div className="h-full w-full origin-left rounded-full bg-[#d7b46a] transition-transform duration-150" style={{ transform: `scaleX(${Math.max(0.04, exportProgress)})` }} />
                                </div>
                                <button type="button" className="mt-3 inline-flex items-center gap-1.5 text-xs lc-muted" onClick={() => exportAbortRef.current?.abort()}>
                                    <X className="size-3.5" />
                                    取消导出
                                </button>
                            </div>
                        ) : null}
                        <div>
                            <div className="mb-2 text-sm lc-muted">格式</div>
                            <Segmented
                                disabled={exporting}
                                block
                                value={exportFormat}
                                onChange={(value) => setExportFormat(value as ColorExportFormat)}
                                options={[
                                    { label: "PNG", value: "png" },
                                    { label: "JPG", value: "jpeg" },
                                    { label: "WEBP", value: "webp" },
                                ]}
                            />
                        </div>
                        {exportFormat !== "png" ? (
                            <div>
                                <div className="mb-2 flex justify-between text-sm lc-muted">
                                    <span>质量</span>
                                    <span>{exportQuality}%</span>
                                </div>
                                <Slider ariaLabelForHandle="导出质量" disabled={exporting} min={40} max={100} value={exportQuality} onChange={setExportQuality} />
                            </div>
                        ) : null}
                    </div>
                </Modal>
            </main>
        </ConfigProvider>
    );
}

function DeferredToolLoading({ label }: { label: string }) {
    return (
        <div className="fixed inset-0 z-[1000] grid place-items-center bg-black/20 backdrop-blur-[1px]" aria-live="polite">
            <span className="rounded border border-white/10 bg-[#17181d] px-4 py-2 text-sm text-white/70 shadow-xl">{label}</span>
        </div>
    );
}

function useMediaMatch(media: string) {
    const [matches, setMatches] = useState(() => typeof window !== "undefined" && window.matchMedia(media).matches);
    useEffect(() => {
        const query = window.matchMedia(media);
        const update = () => setMatches(query.matches);
        update();
        query.addEventListener("change", update);
        return () => query.removeEventListener("change", update);
    }, [media]);
    return matches;
}

function stripExtension(name: string) {
    return name.replace(/\.[^.]+$/, "").trim();
}

function safeFileName(name: string) {
    return (name || "color-alchemy").replace(/[\\/:*?"<>|]+/g, "-").slice(0, 80);
}

function applyDeletedDocuments(deleted: ColorAlchemyDocumentTombstone[], removeDocuments: (ids: string[]) => void, syncedVersions: React.MutableRefObject<Map<string, string>>, locallyDeleted: React.MutableRefObject<Map<string, string>>) {
    const ids = deleted.map((item) => item.id);
    if (!ids.length) return;
    for (const item of deleted) {
        syncedVersions.current.delete(item.id);
        locallyDeleted.current.set(item.id, item.deletedAt);
    }
    removeDocuments(ids);
}

async function fitColorUploadBlob(source: ColorAlchemySource, settings: ColorSettings, initial: Blob, options?: ColorRenderOptions) {
    options?.signal?.throwIfAborted();
    const maxBytes = 15 * 1024 * 1024;
    if (initial.size <= maxBytes) return { blob: initial, compressed: false };
    for (const maxEdge of [9_600, 7_200, 5_400, 4_000]) {
        const candidate = await renderColorBlob(source, settings, "webp", 0.86, maxEdge, options);
        if (candidate.size <= maxBytes) return { blob: candidate, compressed: true };
    }
    throw new Error("调色结果过大，已尝试压缩仍超过 16 MB，请先导出原尺寸或使用更小的图片");
}
