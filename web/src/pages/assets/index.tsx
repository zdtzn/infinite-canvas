import { Copy, Download, Eye, PencilLine, Search, Trash2, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { creativeImageTransferState } from "@/lib/creative-image-transfer";
import { collectExportAssets } from "./export-library";
import { App, Button, Checkbox, Drawer, Empty, Form, Image, Input, Modal, Pagination, Select, Space, Tag, Typography } from "antd";

import { useCopyText } from "@/hooks/use-copy-text";
import { PUBLIC_MODE } from "@/constant/runtime-config";
import { formatBytes, readFileAsDataUrl } from "@/lib/image-utils";
import { userFacingErrorMessage } from "@/lib/friendly-error";
import { assetCardImageUrl, assetNeedsThumbnail, assetOriginalImageUrl } from "@/lib/asset-image";
import { createThumbnailFromImageElement, deleteStoredImages, fitImageWithinEdge, uploadImage } from "@/services/image-storage";
import { fetchServerAssetLibrary, type ServerAssetLibrary } from "@/services/server-api";
import { cn } from "@/lib/utils";
import { useAssetStore, type Asset, type AssetKind, type ImageAsset } from "@/stores/use-asset-store";
import { useUserStore } from "@/stores/use-user-store";
import { DeferredImage } from "@/components/ui/deferred-image";
import { readAssetDownload } from "./asset-download";
import { assetFacets, matchesAssetFilters } from "@/lib/asset-filters";
import { AssetFilterControls } from "@/components/assets/asset-filter-controls";
import StorageManager from "./storage-manager";
import { useAssetFolders } from "./use-asset-folders";
import { AssetFolderManager } from "./components/asset-folder-manager";
import { assetFolderOptions, mergeAssetFolders } from "../../../../shared/asset-folders";
import type { LibraryState } from "@/components/assets/library-sync-state";
import { AssetSyncStatus } from "@/components/assets/asset-sync-status";
import { ASSET_SYNC_SUCCESS_EVENT, assetSaveMessage, pendingAssetUpserts, type AssetSyncSuccessDetail } from "@/stores/asset-sync-queue";

type AssetFormValues = {
    kind: AssetKind;
    title: string;
    coverUrl: string;
    tags: string[];
    category?: string;
    folderId?: string;
    source?: string;
    note?: string;
    content?: string;
};

type ImageDraft = ImageAsset["data"] | null;

const kindOptions = [
    { label: "全部", value: "all" },
    { label: "文本", value: "text" },
    { label: "图片", value: "image" },
    { label: "视频", value: "video" },
];

const kindLabels: Record<string, string> = { image: "图片", video: "视频", text: "文本" };

const assetThumbnailBackfills = new Set<string>();

async function backfillAssetThumbnail(asset: Asset, image: HTMLImageElement) {
    if (asset.kind !== "image" || !assetNeedsThumbnail(asset) || !asset.data.storageKey) return;
    const originalStorageKey = asset.data.storageKey;
    const backfillKey = `${asset.id}:${originalStorageKey}`;
    if (assetThumbnailBackfills.has(backfillKey)) return;
    assetThumbnailBackfills.add(backfillKey);
    let completed = false;

    try {
        const thumbnail = await createThumbnailFromImageElement(image, 512);
        if (!thumbnail) return;
        const dimensions = fitImageWithinEdge(image.naturalWidth || image.width, image.naturalHeight || image.height, 512);
        const current = useAssetStore.getState().assets.find((item) => item.id === asset.id);
        if (!current || current.kind !== "image" || current.data.storageKey !== originalStorageKey || !assetNeedsThumbnail(current)) return;

        const stored = await uploadImage(thumbnail, { createThumbnail: false, dimensions });
        const latest = useAssetStore.getState().assets.find((item) => item.id === asset.id);
        if (!latest || latest.kind !== "image" || latest.data.storageKey !== originalStorageKey || !assetNeedsThumbnail(latest)) {
            await deleteStoredImages([stored.storageKey]);
            return;
        }
        useAssetStore.getState().updateAsset(asset.id, {
            coverUrl: stored.url,
            data: { ...latest.data, thumbnailKey: stored.storageKey, thumbnailUrl: stored.url },
        });
        completed = true;
    } catch {
        // Thumbnail backfill is opportunistic; the original image remains usable.
    } finally {
        if (!completed) assetThumbnailBackfills.delete(backfillKey);
    }
}

async function loadImageElement(source: string) {
    const image = new window.Image();
    image.decoding = "async";
    await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error("Unable to load asset image"));
        image.src = source;
    });
    return image;
}

/**
 * 藏卷阁 · 作品库(方案B「山海境」)
 * 螺旋山谷阁头 + 画轴卡片 + hover 浮现操作层。
 */
export default function AssetsPage() {
    const { message } = App.useApp();
    const copyText = useCopyText();
    const [form] = Form.useForm<AssetFormValues>();
    const coverInputRef = useRef<HTMLInputElement>(null);
    const imageInputRef = useRef<HTMLInputElement>(null);
    const assetInputRef = useRef<HTMLInputElement>(null);
    const userId = useUserStore((state) => state.user?.id || "");
    const assets = useAssetStore((state) => state.assets);
    const addAsset = useAssetStore((state) => state.addAsset);
    const persistAsset = useAssetStore((state) => state.saveAsset);
    const syncOutbox = useAssetStore((state) => state.syncOutbox);
    const removeAsset = useAssetStore((state) => state.removeAsset);
    const [keyword, setKeyword] = useState("");
    const [searchInput, setSearchInput] = useState("");
    const [exportProgress, setExportProgress] = useState<string | null>(null);
    const exportingRef = useRef(false);
    const [deleteBusy, setDeleteBusy] = useState(false);
    const [kindFilter, setKindFilter] = useState<AssetKind | "all">("all");
    const [category, setCategory] = useState<string | undefined>();
    const [filterTags, setFilterTags] = useState<string[]>([]);
    const [managementOpen, setManagementOpen] = useState(false);
    const [filtersOpen, setFiltersOpen] = useState(false);
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(12);
    const [editingAsset, setEditingAsset] = useState<Asset | null>(null);
    const [isAssetOpen, setIsAssetOpen] = useState(false);
    const [savingAsset, setSavingAsset] = useState(false);
    const [previewAsset, setPreviewAsset] = useState<Asset | null>(null);
    const [deletingAsset, setDeletingAsset] = useState<Asset | null>(null);
    const [formKind, setFormKind] = useState<AssetKind>("text");
    const [imageDraft, setImageDraft] = useState<ImageDraft>(null);
    const [remoteResult, setRemoteLibrary] = useState<(ServerAssetLibrary & { owner: string }) | null>(null);
    const remoteLibrary = remoteResult?.owner === userId ? remoteResult : null;
    const [remoteRefresh, setRemoteRefresh] = useState(0);
    const folderState = useAssetFolders(userId, () => setRemoteRefresh(value => value + 1));
    const folderOptions = assetFolderOptions(folderState.folders);
    const [folderId, setFolderId] = useState<string | undefined>();
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const [moveTarget, setMoveTarget] = useState("");
    const [moving, setMoving] = useState(false);
    useEffect(() => { setSelectedIds([]); setFolderId(undefined); setMoveTarget(""); }, [userId]);
    useEffect(() => { setSelectedIds([]); }, [page, pageSize, kindFilter, keyword, category, filterTags, folderId]);
    const [remoteStatus, setRemoteStatus] = useState<"loading" | "ready" | "error">("loading");
    const coverUrl = Form.useWatch("coverUrl", form) || "";
    const title = Form.useWatch("title", form) || "";
    const tags = Form.useWatch("tags", form) || [];
    const content = Form.useWatch("content", form) || "";
    const validAssets = useMemo(() => assets.filter((asset) => asset.kind === "text" || asset.kind === "image" || asset.kind === "video"), [assets]);
    const useRemoteLibrary = PUBLIC_MODE && Boolean(userId);
    const pendingIds = useMemo(() => new Set(syncOutbox.filter(entry => useRemoteLibrary && entry.userId === userId).map(entry => entry.assetId)), [syncOutbox, userId, useRemoteLibrary]);
    const pendingAssets = useMemo(() => useRemoteLibrary ? pendingAssetUpserts(syncOutbox, userId).filter(asset => matchesAssetFilters(asset, { keyword, kind: kindFilter, category, folderId, tags: filterTags })) : [], [syncOutbox, userId, useRemoteLibrary, keyword, kindFilter, category, folderId, filterTags]);

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const synced = (event: Event) => {
            if ((event as CustomEvent<AssetSyncSuccessDetail>).detail?.userId !== userId) return;
            clearTimeout(timer);
            timer = setTimeout(() => setRemoteRefresh(value => value + 1), 200);
        };
        const reload = () => setRemoteRefresh((value) => value + 1);
        const offline = () => setRemoteStatus("error");
        window.addEventListener(ASSET_SYNC_SUCCESS_EVENT, synced);
        window.addEventListener("online", reload);
        window.addEventListener("offline", offline);
        return () => {
            window.removeEventListener(ASSET_SYNC_SUCCESS_EVENT, synced);
            window.removeEventListener("online", reload);
            window.removeEventListener("offline", offline);
            clearTimeout(timer);
        };
    }, [userId]);

    useEffect(() => {
        const timer = window.setTimeout(() => { setKeyword(searchInput); setPage(1); }, 300);
        return () => window.clearTimeout(timer);
    }, [searchInput]);

    const filteredAssets = useMemo(() => {
        return validAssets.filter((asset) => matchesAssetFilters(asset, { keyword, kind: kindFilter, category, folderId, tags: filterTags }));
    }, [validAssets, keyword, kindFilter, category, folderId, filterTags]);
    const localFacets = useMemo(() => assetFacets(validAssets), [validAssets]);

    const visibleAssets = useMemo(() => {
        const start = (page - 1) * pageSize;
        return filteredAssets.slice(start, start + pageSize);
    }, [filteredAssets, page, pageSize]);

    useEffect(() => {
        if (!useRemoteLibrary) {
            setRemoteLibrary(null);
            return;
        }
        let active = true;
        const controller = new AbortController();
        setRemoteStatus("loading");
        void fetchServerAssetLibrary(userId, {
            page,
            pageSize,
            keyword,
            kind: kindFilter,
            category,
            folderId,
            tags: filterTags,
            signal: controller.signal,
        })
            .then((result) => {
                if (active) {
                    setRemoteLibrary({ ...result, owner: userId });
                    setPage(Math.min(page, Math.max(1, Math.ceil((result.total || 0) / pageSize))));
                    setRemoteStatus("ready");
                }
            })
            .catch(() => {
                if (active) {
                    setRemoteStatus("error");
                }
            });
        return () => {
            active = false;
            controller.abort();
        };
    }, [kindFilter, keyword, category, folderId, filterTags, page, pageSize, remoteRefresh, useRemoteLibrary, userId]);

    const serverLibraryReady = Boolean(useRemoteLibrary && remoteLibrary?.initialized);
    const cloudState: LibraryState = remoteStatus === "error" ? (remoteLibrary ? "stale" : "error")
        : remoteStatus === "loading" || !remoteLibrary ? "loading" : serverLibraryReady ? "ready" : "local";
    const remoteBlocked = useRemoteLibrary && !remoteLibrary;
    const displayedAssets = (remoteBlocked ? [] : serverLibraryReady ? remoteLibrary!.items : visibleAssets).filter(asset => !pendingIds.has(asset.id));
    const displayedTotal = remoteBlocked ? 0 : serverLibraryReady ? remoteLibrary!.total || 0 : filteredAssets.length;
    const displayedCount = serverLibraryReady ? remoteLibrary!.total || 0 : validAssets.length;

    useEffect(() => {
        if (useRemoteLibrary) return;
        const maxPage = Math.max(1, Math.ceil(filteredAssets.length / pageSize));
        setPage((value) => Math.min(value, maxPage));
    }, [filteredAssets.length, pageSize, useRemoteLibrary]);

    useEffect(() => {
        const legacyAsset = validAssets.find((asset) => assetNeedsThumbnail(asset));
        if (!legacyAsset) return;

        let canceled = false;
        let idleHandle: number | undefined;
        let timeoutHandle: number | undefined;
        const run = async () => {
            const source = assetCardImageUrl(legacyAsset);
            if (!source || canceled) return;
            try {
                const image = await loadImageElement(source);
                if (canceled) return;
                await backfillAssetThumbnail(legacyAsset, image);
            } catch {
                // Legacy thumbnail migration must never block the asset library.
            }
        };

        const idleWindow = window as Window & {
            requestIdleCallback?: (callback: () => void, options?: { timeout?: number }) => number;
            cancelIdleCallback?: (handle: number) => void;
        };
        if (idleWindow.requestIdleCallback) {
            idleHandle = idleWindow.requestIdleCallback(() => void run(), { timeout: 2_000 });
        } else {
            timeoutHandle = window.setTimeout(() => void run(), 1_200);
        }

        return () => {
            canceled = true;
            if (idleHandle !== undefined) idleWindow.cancelIdleCallback?.(idleHandle);
            if (timeoutHandle !== undefined) window.clearTimeout(timeoutHandle);
        };
    }, [validAssets]);

    const moveSelected = async () => {
        if (moving || folderState.loading || folderState.error || folderState.busy) return;
        if (moveTarget && !folderState.folders.some(folder => folder.id === moveTarget)) {
            setMoveTarget("");
            message.error("目标文件夹已移除，请重新选择");
            return;
        }
        const owner = userId;
        setMoving(true);
        try {
            const records = [...displayedAssets, ...pendingAssets].filter(asset => selectedIds.includes(asset.id));
            const statuses = [];
            for (const asset of records) {
                if ((useUserStore.getState().user?.id || "") !== owner) throw new Error("账号已切换");
                persistAsset({ ...asset, folderId: moveTarget || null, updatedAt: new Date().toISOString() }, serverLibraryReady ? "move" : "upsert");
                statuses.push(await useAssetStore.getState().waitForAssetLocalSave(asset.id));
            }
            setSelectedIds([]); setRemoteRefresh(value => value + 1);
            if (statuses.includes("failed")) message.warning(assetSaveMessage("failed"));
            else if (records.length) message.success(`已移动 ${records.length} 个素材${statuses.includes("pending") ? "，等待云端同步" : ""}`);
        } catch (error) { message.error(userFacingErrorMessage(error, "素材移动失败，请重试")); }
        finally { setMoving(false); }
    };

    const openCreate = () => {
        setEditingAsset(null);
        setImageDraft(null);
        setFormKind("text");
        form.setFieldsValue({ kind: "text", title: "", coverUrl: "", tags: [], category: "", folderId: folderId || "", source: "手动添加", note: "", content: "" });
        setIsAssetOpen(true);
    };

    const openEdit = (asset: Asset) => {
        setEditingAsset(asset);
        setFormKind(asset.kind);
        setImageDraft(asset.kind === "image" ? asset.data : null);
        form.setFieldsValue({
            kind: asset.kind,
            title: asset.title,
            coverUrl: asset.coverUrl,
            tags: asset.tags || [],
            category: asset.category || "",
            folderId: asset.folderId || "",
            source: asset.source,
            note: asset.note,
            content: asset.kind === "text" ? asset.data.content : "",
        });
        setIsAssetOpen(true);
    };

    const saveAsset = async () => {
        const values = await form.validateFields();
        const base = {
            title: values.title.trim(),
            coverUrl: values.coverUrl?.trim() || (values.kind === "image" && imageDraft ? imageDraft.dataUrl : ""),
            tags: values.tags || [],
            category: (values.category || "").trim().slice(0, 80),
            folderId: values.folderId || null,
            source: values.source?.trim(),
            note: values.note?.trim(),
            metadata: editingAsset?.metadata || { source: "manual" },
        };

        const now = new Date().toISOString();
        const identity = { id: editingAsset?.id || crypto.randomUUID(), createdAt: editingAsset?.createdAt || now, updatedAt: now };
        let asset: Asset;
        if (values.kind === "text") {
            asset = { ...base, ...identity, kind: "text", data: { content: (values.content || "").trim() } };
        } else if (values.kind === "video" && editingAsset?.kind === "video") {
            asset = { ...base, ...identity, kind: "video", data: editingAsset.data };
        } else {
            if (!imageDraft) {
                message.error("请选择图片文件");
                return;
            }
            asset = { ...base, ...identity, kind: "image", data: imageDraft };
        }

        setSavingAsset(true);
        try {
            // Complete records from any remote page use the same durable outbox as workbench saves.
            const id = persistAsset(asset);
            const status = await useAssetStore.getState().waitForAssetLocalSave(id);
            if (PUBLIC_MODE && (useUserStore.getState().user?.id || "") !== userId) return;
            message[status === "failed" ? "warning" : "success"](assetSaveMessage(status));
            setRemoteRefresh((value) => value + 1);
            setIsAssetOpen(false);
        } catch (error) {
            message.error(userFacingErrorMessage(error, "素材未能保存，请再试一次"));
        } finally {
            setSavingAsset(false);
        }
    };

    const readCoverFile = async (file?: File) => {
        if (!file) return;
        const dataUrl = await readFileAsDataUrl(file);
        form.setFieldValue("coverUrl", dataUrl);
    };

    const readImageFile = async (file?: File) => {
        if (!file || !file.type.startsWith("image/")) return;
        const image = await uploadImage(file);
        const draft = { dataUrl: image.url, storageKey: image.storageKey, thumbnailKey: image.thumbnailKey, thumbnailUrl: image.thumbnailUrl, width: image.width, height: image.height, bytes: image.bytes, mimeType: image.mimeType };
        setImageDraft(draft);
        if (!form.getFieldValue("coverUrl")) form.setFieldValue("coverUrl", draft.dataUrl);
        if (!form.getFieldValue("title")) form.setFieldValue("title", file.name);
    };

    const copyAssetText = async (asset: Asset) => {
        if (asset.kind !== "text") return;
        copyText(asset.data.content, "文本已复制");
    };

    const downloadImage = async (asset: Asset) => {
        if (asset.kind !== "image" && asset.kind !== "video") return;
        const owner = useUserStore.getState().user?.id || "";
        try {
            const { saveAs } = await import("file-saver");
            if ((useUserStore.getState().user?.id || "") !== owner) return;
            const { blob, filename } = await readAssetDownload(asset, owner);
            if ((useUserStore.getState().user?.id || "") !== owner) return;
            saveAs(blob, filename);
        } catch (error) {
            message.error(userFacingErrorMessage(error, "文件未能下载，请再试一次"));
        }
    };

    const exportAllAssets = async () => {
        if (exportingRef.current) return;
        exportingRef.current = true;
        let current = true;
        const unsubscribe = useUserStore.subscribe((state, previous) => { if (state.user?.id !== previous.user?.id) current = false; });
        const assertCurrent = () => { if (!current || (PUBLIC_MODE && useUserStore.getState().user?.id !== userId)) throw new Error("账号已切换，导出已停止"); };
        setExportProgress("读取全部素材…");
        try {
            const items = useRemoteLibrary ? await collectExportAssets((nextPage) => fetchServerAssetLibrary(userId, { page: nextPage, pageSize: 60 }), assertCurrent) : validAssets;
            if (!items.length && !folderState.folders.length) { message.warning("暂无资产可导出"); return; }
            const { exportAssets } = await import("./asset-transfer");
            await exportAssets(items, userId, assertCurrent, (count) => setExportProgress(`打包 ${count}/${items.length}`), folderState.folders);
            message.success(`已导出 ${items.length} 个素材、${folderState.folders.length} 个文件夹`);
        } catch (error) {
            message.error(userFacingErrorMessage(error, "素材未能导出，请再试一次"));
        } finally {
            current = false; unsubscribe(); exportingRef.current = false; setExportProgress(null);
        }
    };

    const importAssetZip = async (file?: File) => {
        if (!file) return;
        try {
            const { readAssetPackage } = await import("./asset-transfer");
            const importedAssets = await readAssetPackage(file, async folders => {
                const merged = mergeAssetFolders(folderState.folders, folders);
                if (merged.folders.length !== folderState.folders.length) await folderState.save(merged.folders);
                return merged.mapping;
            }, userId);
            if ((useUserStore.getState().user?.id || "") !== userId) return;
            const ids = importedAssets.map((asset) => {
                const payload = { ...asset } as Record<string, unknown>;
                delete payload.id;
                delete payload.createdAt;
                delete payload.updatedAt;
                return addAsset(payload as Parameters<typeof addAsset>[0]);
            });
            const statuses = await Promise.all(ids.map(id => useAssetStore.getState().waitForAssetLocalSave(id)));
            if (PUBLIC_MODE && useUserStore.getState().user?.id !== userId) return;
            const status = statuses.includes("failed") ? "failed" : statuses.includes("pending") ? "pending" : PUBLIC_MODE ? "synced" : "local";
            message[status === "failed" ? "warning" : "success"](`已导入 ${ids.length} 项，${assetSaveMessage(status)}`);
            setRemoteRefresh(value => value + 1);
        } catch (error) {
            message.error(userFacingErrorMessage(error, "素材导入失败，请选择有效的素材压缩包"));
        } finally {
            if (assetInputRef.current) assetInputRef.current.value = "";
        }
    };

    const confirmDelete = async () => {
        if (!deletingAsset || deleteBusy) return;
        setDeleteBusy(true);
        try {
            await removeAsset(deletingAsset.id);
            if (PUBLIC_MODE && useUserStore.getState().user?.id !== userId) return;
            setRemoteRefresh((value) => value + 1);
            message.success("资产已删除");
            setDeletingAsset(null);
        } catch (error) {
            message.error(userFacingErrorMessage(error, "删除失败，素材已保留，请再试一次"));
        } finally { setDeleteBusy(false); }
    };

    const renderAssetCard = (asset: Asset) => (
        <div key={asset.id} className="relative">
            <Checkbox aria-label={`选择${asset.title}`} className="absolute left-3 top-3 z-20 rounded bg-background/90 p-1" checked={selectedIds.includes(asset.id)} onChange={event => setSelectedIds(previous => event.target.checked ? [...previous, asset.id] : previous.filter(id => id !== asset.id))} />
            <AssetScrollCard cloudState={cloudState} asset={asset} onOpen={() => setPreviewAsset(asset)} onEdit={() => openEdit(asset)} onCopy={copyAssetText} onDownload={downloadImage} onDelete={() => setDeletingAsset(asset)} />
        </div>
    );

    return (
        <div className="flex h-full flex-col overflow-hidden bg-background text-foreground">
            <main className="min-h-0 flex-1 overflow-y-auto">
                {/* ── 阁头:螺旋山谷 ── */}
                <section className="relative overflow-hidden">
                    <img src="/images/ref/spiral-valley-1.webp" alt="" aria-hidden className="absolute inset-0 h-full w-full object-cover" />
                    <div className="absolute inset-0 bg-gradient-to-b from-[#0e0e12]/78 via-[#0e0e12]/58 to-[#0e0e12]" aria-hidden />
                    <div className="relative mx-auto max-w-7xl px-4 pb-6 pt-7 sm:px-6 sm:pb-12 sm:pt-14">
                        <p className="shj-hero-eyebrow">Cang Juan Ge</p>
                        <h1 className="font-brush mt-3 text-4xl text-[#edede6] [text-shadow:0_2px_24px_rgb(0_0_0/0.6)] sm:mt-4 sm:text-6xl">藏卷阁</h1>
                        <p className="font-display mt-3 text-sm tracking-[0.15em] text-[#edede6]/70">珍藏 {displayedCount} 卷 · 每一卷,都是一次万象落笔</p>
                    </div>
                </section>

                <div className="mx-auto max-w-7xl px-4 pb-5 sm:px-6 sm:pb-10">
                    {/* ── 检索与行动 ── */}
                    <div className="mt-4 flex flex-col gap-3 sm:mt-6 lg:flex-row lg:items-center lg:justify-between">
                        <Input.Search
                            className="w-full max-w-xl"
                            size="large"
                            allowClear
                            prefix={<Search className="size-4 text-stone-400" />}
                            value={searchInput}
                            aria-label="搜索藏卷"
                            placeholder="搜索标题、内容、标签或来源"
                            onChange={(event) => {
                                setSearchInput(event.target.value);
                            }}
                            onSearch={(value) => {
                                setPage(1);
                                setKeyword(value);
                                setSearchInput(value);
                            }}
                        />
                        <div className="flex flex-wrap items-center gap-2 sm:gap-4">
                            <button type="button" onClick={openCreate} className="inline-flex min-h-11 items-center rounded-md bg-cta px-4 text-sm font-medium tracking-[0.1em] text-cta-foreground transition-colors hover:bg-cta/90 sm:order-last">新增资产</button>
                            <button type="button" aria-expanded={managementOpen} aria-controls="asset-management-actions" onClick={() => setManagementOpen(!managementOpen)} className="min-h-11 px-3 text-sm text-muted-foreground sm:hidden">素材管理</button>
                            <div id="asset-management-actions" className={cn("w-full flex-wrap items-center gap-2 sm:flex sm:w-auto sm:gap-4", managementOpen ? "flex" : "hidden")}>
                                {useRemoteLibrary && <StorageManager />}
                                <button
                                    type="button"
                                    className="asset-transfer-button inline-flex h-10 items-center gap-2 rounded-md border border-[rgb(201_168_106/0.16)] bg-white/[0.025] px-3 text-sm font-medium text-[#c9c4b9] transition-[color,background-color,border-color,transform] duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c9a86a]/45 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0e0e12]"
                                    onClick={() => void exportAllAssets()}
                                    disabled={exportProgress !== null || folderState.loading || Boolean(folderState.error) || folderState.busy}
                                >
                                    <Download className="size-4 text-[#8a8a96] transition-colors duration-200" aria-hidden />
                                    {exportProgress || "导出全部资产"}
                                </button>
                                <button
                                    type="button"
                                    className="asset-transfer-button inline-flex h-10 items-center gap-2 rounded-md border border-[rgb(201_168_106/0.16)] bg-white/[0.025] px-3 text-sm font-medium text-[#c9c4b9] transition-[color,background-color,border-color,transform] duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c9a86a]/45 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0e0e12]"
                                    onClick={() => assetInputRef.current?.click()}
                                    disabled={folderState.loading || Boolean(folderState.error) || folderState.busy}
                                >
                                    <Upload className="size-4 text-[#8a8a96] transition-colors duration-200" aria-hidden />
                                    导入资产
                                </button>
                            </div>
                        </div>
                    </div>

                    <AssetSyncStatus className="mt-4" library={cloudState} onReload={() => setRemoteRefresh((value) => value + 1)} />
                    <div className="mt-4 flex flex-wrap items-center gap-2" aria-label="素材文件夹">
                        <Select aria-label="筛选文件夹" className="min-w-44" loading={folderState.loading} value={folderId ?? "*"} onChange={value => { setFolderId(value === "*" ? undefined : value); setSelectedIds([]); setPage(1); }} options={[{ value: "*", label: "全部文件夹" }, { value: "", label: "未归档" }, ...folderOptions]} />
                        <AssetFolderManager key={userId} folders={folderState.folders} busy={folderState.busy} disabled={folderState.loading || Boolean(folderState.error)} onSave={async folders => { await folderState.save(folders); setFolderId(undefined); setSelectedIds([]); setMoveTarget(""); }} />
                        {folderState.error && <Button type="text" onClick={folderState.reload}>{folderState.error}</Button>}
                        {selectedIds.length > 0 && <>
                            <span className="text-sm text-muted-foreground">已选 {selectedIds.length} 项</span>
                            <Select aria-label="移动到文件夹" className="min-w-40" value={moveTarget} onChange={setMoveTarget} options={[{ value: "", label: "根目录" }, ...folderOptions]} />
                            <Button loading={moving} disabled={folderState.loading || Boolean(folderState.error) || folderState.busy} onClick={() => void moveSelected()}>移动</Button>
                            <Button type="text" onClick={() => setSelectedIds([])}>取消选择</Button>
                        </>}
                    </div>


                    <div className="mt-3 flex flex-wrap items-center gap-2 sm:mt-5 sm:gap-3">
                        <span className="text-xs tracking-[0.2em] text-[#8a8a96]">类型</span>
                        <div className="flex flex-wrap gap-2">
                            {kindOptions.map((option) => (
                                <Tag.CheckableTag
                                    key={option.value}
                                    checked={kindFilter === option.value}
                                    className={cn("prompt-filter-tag", kindFilter === option.value && "is-active")}
                                    onChange={() => {
                                        setPage(1);
                                        setKindFilter(option.value as AssetKind | "all");
                                    }}
                                >
                                    {option.label}
                                </Tag.CheckableTag>
                            ))}
                        </div>
                    </div>
                    <button type="button" aria-expanded={filtersOpen} aria-controls="asset-category-filters" onClick={() => setFiltersOpen(!filtersOpen)} className="min-h-11 text-xs text-muted-foreground sm:hidden">分类与标签{category || filterTags.length ? " · 已筛选" : ""}</button>
                    <div id="asset-category-filters" className={cn("mt-3 sm:mt-4 sm:block", filtersOpen ? "block" : "hidden")}>
                        <AssetFilterControls
                            facets={useRemoteLibrary ? remoteLibrary?.facets || { categories: [], tags: [], total: 0, uncategorized: 0 } : localFacets}
                            category={category}
                            tags={filterTags}
                            onChange={(nextCategory, nextTags) => {
                                setCategory(nextCategory);
                                setFilterTags(nextTags);
                                setPage(1);
                            }}
                        />
                    </div>
                    <hr className="shj-gold-hairline mt-3 sm:mt-6" />
                </div>

                {/* ── 画轴瀑布 ── */}
                <div className="mx-auto flex max-w-7xl flex-col gap-8 px-4 pb-12 sm:px-6">
                    {pendingAssets.length > 0 && <section aria-label="待同步的本机素材" className="space-y-4">
                        <div><h2 className="text-base font-medium">待同步的本机素材</h2><p className="mt-1 text-sm text-muted-foreground">以下收藏已留在本机，同步到云端后即可在其他设备查看。</p></div>
                        <div className="grid items-start gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{pendingAssets.map(renderAssetCard)}</div>
                    </section>}
                    <div className="grid items-start gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                        {displayedAssets.map(renderAssetCard)}
                    </div>

                    {!remoteBlocked &&
                        !pendingAssets.length &&
                        !displayedAssets.length &&
                        (displayedCount === 0 ? (
                            <div className="flex flex-col items-center justify-center gap-5 py-24 text-center">
                                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={<span className="font-display text-sm tracking-[0.1em] text-[#8a8a96]">{useRemoteLibrary && !serverLibraryReady ? "本机暂无素材" : "阁中尚无一卷，落笔即是开山之作"}</span>} />
                                <button
                                    type="button"
                                    onClick={openCreate}
                                    className="shj-cta-glow inline-flex items-center rounded-md bg-cta px-6 py-3 text-sm font-medium tracking-[0.15em] text-cta-foreground transition-colors duration-300 hover:bg-cta/90"
                                >
                                    收入第一卷
                                </button>
                            </div>
                        ) : (
                            <div className="flex flex-col items-center justify-center gap-4 py-24 text-center">
                                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={<span className="font-display text-sm tracking-[0.1em] text-[#8a8a96]">此格暂无藏卷</span>} />
                                <Button
                                    onClick={() => {
                                        setKeyword("");
                                        setSearchInput("");
                                        setKindFilter("all");
                                        setCategory(undefined);
                                        setFilterTags([]);
                                        setPage(1);
                                    }}
                                >
                                    清除筛选条件
                                </Button>
                            </div>
                        ))}

                    {displayedTotal > 0 ? (
                        <div className="flex justify-center">
                            <Pagination
                                current={page}
                                pageSize={pageSize}
                                total={displayedTotal}
                                showSizeChanger
                                pageSizeOptions={[12, 24, 48]}
                                showTotal={(total, range) => `第 ${range[0]}–${range[1]} 卷，共 ${total} 卷`}
                                onChange={(nextPage, nextPageSize) => {
                                    setPage(nextPage);
                                    setPageSize(nextPageSize);
                                }}
                            />
                        </div>
                    ) : null}
                </div>
            </main>

            <Modal
                title={editingAsset ? "编辑资产" : "新增资产"}
                open={isAssetOpen}
                width={980}
                centered
                styles={{ body: { maxHeight: "calc(100dvh - 180px)", overflowX: "hidden", overflowY: "auto" } }}
                onCancel={() => setIsAssetOpen(false)}
                confirmLoading={savingAsset}
                onOk={() => void saveAsset().catch(() => undefined)}
                okText="保存"
                cancelText="取消"
                destroyOnHidden
            >
                <div className="grid gap-6 pt-1 lg:grid-cols-[minmax(0,1fr)_320px]">
                    <Form form={form} layout="vertical" requiredMark={false} initialValues={{ kind: "text", tags: [] }}>
                        <Form.Item name="kind" label="类型">
                            <Select
                                options={[
                                    { label: "文本", value: "text" },
                                    { label: "图片", value: "image" },
                                ]}
                                onChange={(value) => setFormKind(value)}
                            />
                        </Form.Item>
                        <Form.Item name="title" label="标题" rules={[{ required: true, message: "请输入标题" }]}>
                            <Input size="large" placeholder="给资产起一个容易检索的名字" />
                        </Form.Item>
                        <Form.Item name="coverUrl" label="封面 URL">
                            <Space.Compact className="w-full">
                                <Input placeholder="可粘贴图片 URL，也可以上传本地封面" />
                                <Button icon={<Upload className="size-3.5" />} onClick={() => coverInputRef.current?.click()}>
                                    上传
                                </Button>
                            </Space.Compact>
                        </Form.Item>
                        <Form.Item name="folderId" label="文件夹">
                            <Select loading={folderState.loading} options={[{ value: "", label: "根目录" }, ...folderOptions]} />
                        </Form.Item>
                        <Form.Item name="category" label="分类">
                            <Input maxLength={80} placeholder="如角色、场景、产品；留空为未分类" />
                        </Form.Item>
                        <Form.Item name="tags" label="标签">
                            <Select mode="tags" tokenSeparators={[",", "，"]} placeholder="输入标签后回车" />
                        </Form.Item>
                        <div className="grid gap-4 sm:grid-cols-2">
                            <Form.Item name="source" label="来源">
                                <Input placeholder="手动添加 / 画布 / 提示词库" />
                            </Form.Item>
                            <Form.Item name="note" label="备注">
                                <Input placeholder="可选" />
                            </Form.Item>
                        </div>
                        {formKind === "text" ? (
                            <Form.Item name="content" label="文本内容" rules={[{ required: true, message: "请输入文本内容" }]}>
                                <Input.TextArea rows={8} placeholder="保存提示词、说明文案、参考描述等文本资产" />
                            </Form.Item>
                        ) : (
                            <Form.Item label="图片内容" required>
                                <div className="rounded-lg border border-dashed border-stone-300 p-4 dark:border-stone-700">
                                    <Button icon={<Upload className="size-4" />} onClick={() => imageInputRef.current?.click()}>
                                        选择图片文件
                                    </Button>
                                    {imageDraft ? (
                                        <Typography.Text type="secondary" className="ml-3 text-xs">
                                            {imageDraft.width}x{imageDraft.height} · {formatBytes(imageDraft.bytes)}
                                        </Typography.Text>
                                    ) : (
                                        <Typography.Text type="secondary" className="ml-3 text-xs">
                                            未选择图片
                                        </Typography.Text>
                                    )}
                                </div>
                            </Form.Item>
                        )}
                    </Form>
                    <div className="rounded-xl border border-stone-200 bg-stone-50 p-4 dark:border-stone-800 dark:bg-stone-950">
                        <Typography.Text strong>预览</Typography.Text>
                        <div className="mt-3 overflow-hidden rounded-lg border border-stone-200 bg-background dark:border-stone-800">
                            {coverUrl || imageDraft?.dataUrl ? (
                                <img src={coverUrl || imageDraft?.dataUrl} alt="" className="aspect-[4/3] w-full object-cover" />
                            ) : (
                                <div className="flex aspect-[4/3] items-center justify-center bg-stone-100 p-5 text-center text-sm text-stone-500 dark:bg-stone-900">{content || "暂无封面"}</div>
                            )}
                            <div className="p-4">
                                <Typography.Text strong ellipsis className="block">
                                    {title || "未命名资产"}
                                </Typography.Text>
                                <div className="mt-2 flex flex-wrap gap-1.5">
                                    {tags.length ? (
                                        tags.map((tag) => (
                                            <Tag key={tag} className="m-0">
                                                {tag}
                                            </Tag>
                                        ))
                                    ) : (
                                        <Tag className="m-0">未打标签</Tag>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
                <input
                    ref={coverInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(event) => {
                        void readCoverFile(event.target.files?.[0]);
                        event.target.value = "";
                    }}
                />
                <input
                    ref={imageInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(event) => {
                        void readImageFile(event.target.files?.[0]);
                        event.target.value = "";
                    }}
                />
            </Modal>

            <AssetDrawer asset={previewAsset} onClose={() => setPreviewAsset(null)} onCopy={copyAssetText} onDownload={downloadImage} />

            <input ref={assetInputRef} type="file" accept="application/zip,.zip" className="hidden" onChange={(event) => void importAssetZip(event.target.files?.[0])} />

            <Modal title="删除资产" open={Boolean(deletingAsset)} onCancel={() => !deleteBusy && setDeletingAsset(null)} onOk={confirmDelete} confirmLoading={deleteBusy} okText="删除" okButtonProps={{ danger: true }} cancelText="取消">
                确定删除「{deletingAsset?.title}」吗？这会移除收藏记录，不会直接删除仍被画布或历史记录使用的原文件。释放空间请使用「存储管理」。
            </Modal>
        </div>
    );
}

/** 画轴卡片:封面 + hover 浮现操作层 + 落款条 */
function AssetScrollCard({ cloudState, asset, onOpen, onEdit, onCopy, onDownload, onDelete }: { cloudState: LibraryState; asset: Asset; onOpen: () => void; onEdit: () => void; onCopy: (asset: Asset) => void; onDownload: (asset: Asset) => void; onDelete: () => void }) {
    const cover = assetCardImageUrl(asset);
    const summary = assetSummary(asset);
    const actions: { key: string; label: string; icon: typeof Eye; run: () => void; danger?: boolean }[] = [
        { key: "open", label: "查看", icon: Eye, run: onOpen },
        ...(asset.kind !== "video" ? [{ key: "edit", label: "编辑", icon: PencilLine, run: onEdit }] : []),
        ...(asset.kind === "text" ? [{ key: "copy", label: "复制", icon: Copy, run: () => void onCopy(asset) }] : []),
        ...(asset.kind === "image" || asset.kind === "video" ? [{ key: "download", label: "下载", icon: Download, run: () => onDownload(asset) }] : []),
        { key: "delete", label: "删除", icon: Trash2, run: onDelete, danger: true },
    ];

    return (
        <div className="shj-panel group overflow-hidden !rounded-lg">
            <div className="relative">
                <button type="button" className="block w-full text-left" onClick={onOpen}>
                    {cover ? (
                        <DeferredImage
                            src={cover}
                            alt={asset.title}
                            rootMargin="240px 0px"
                            className="aspect-[4/3] w-full object-cover transition duration-500 group-hover:scale-[1.03]"
                            onLoad={(event) => void backfillAssetThumbnail(asset, event.currentTarget)}
                        />
                    ) : (
                        <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#17171d] text-sm leading-6 text-[#c9c4b9]"><div className="absolute inset-0 flex items-center justify-center p-5"><p className="line-clamp-5 break-words">{asset.kind === "text" ? asset.data.content : "暂无封面"}</p></div></div>
                    )}
                </button>
                <div className="pointer-events-none absolute inset-0 flex items-end justify-end gap-2 bg-gradient-to-t from-[#0e0e12]/85 via-transparent to-transparent p-3 opacity-100 transition-opacity duration-300 md:items-center md:justify-center md:bg-[#0e0e12]/74 md:opacity-0 md:backdrop-blur-[2px] md:group-focus-within:opacity-100 md:group-hover:opacity-100">
                    {actions.map((action) => {
                        const ActionIcon = action.icon;
                        return (
                            <button
                                type="button"
                                key={action.key}
                                title={action.label}
                                aria-label={action.label}
                                className={cn(
                                    "pointer-events-auto grid size-11 place-items-center rounded-md border bg-[#17171d]/90 transition-colors md:size-10",
                                    action.danger ? "border-[rgb(216_64_42/0.5)] text-[#ee5038] hover:bg-[#d8402a] hover:text-[#fff7ee]" : "border-[rgb(237_237_230/0.28)] text-[#edede6] hover:border-[#c9a86a]/70 hover:text-[#c9a86a]",
                                )}
                                onClick={action.run}
                            >
                                <ActionIcon className="size-4" />
                            </button>
                        );
                    })}
                </div>
            </div>
            {/* 落款条 */}
            <button type="button" className="block w-full p-4 text-left" onClick={onOpen}>
                <div className="flex items-start justify-between gap-3">
                    <h2 className="font-display line-clamp-1 text-sm tracking-[0.05em] text-[#edede6]">{asset.title}</h2>
                    <span className="shrink-0 rounded border border-[rgb(237_237_230/0.18)] px-1.5 py-0.5 text-[11px] text-[#8a8a96]">{kindLabels[asset.kind]}</span>
                </div>
                <p className="mt-2 line-clamp-2 min-h-[2rem] text-xs leading-4 text-[#8a8a96]">{summary}</p>
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-[#8a8a96]/80">{asset.source || "未标注来源"}</span>
                    {(asset.tags || []).slice(0, 2).map((tag) => (
                        <span key={tag} className="rounded border border-[rgb(201_168_106/0.3)] px-1.5 py-0.5 text-[11px] text-[#c9a86a]">
                            {tag}
                        </span>
                    ))}
                </div>
            </button>
            <AssetSyncStatus library={cloudState} assetId={asset.id} className="px-4 pb-4" />
        </div>
    );
}

function AssetDrawer({ asset, onClose, onCopy, onDownload }: { asset: Asset | null; onClose: () => void; onCopy: (asset: Asset) => void; onDownload: (asset: Asset) => void }) {
    const navigate = useNavigate();
    const sourcePrompt = typeof asset?.metadata?.prompt === "string" ? asset.metadata.prompt : "";
    const continueImage = (path: string) => {
        if (asset?.kind !== "image") return;
        navigate(path, { state: creativeImageTransferState({ id: `asset:${asset.id}:${Date.now()}`, source: "image-workbench", ownerUserId: useUserStore.getState().user?.id || "", title: asset.title, prompt: sourcePrompt, ...asset.data }) });
    };
    const cover = asset ? assetOriginalImageUrl(asset) : "";
    return (
        <Drawer title="资产详情" open={Boolean(asset)} size="large" onClose={onClose}>
            {asset ? (
                <div className="space-y-5">
                    {cover ? (
                        <Image src={cover} alt={asset.title} className="rounded-lg" />
                    ) : (
                        <div className="rounded-lg border border-stone-200 bg-stone-50 p-5 text-sm leading-6 text-stone-600 dark:border-stone-800 dark:bg-stone-900 dark:text-stone-300">{asset.kind === "text" ? asset.data.content : "暂无封面"}</div>
                    )}
                    <div>
                        <Typography.Title level={4} className="!mb-2">
                            {asset.title}
                        </Typography.Title>
                        <Space size={[4, 4]} wrap>
                            <Tag>{asset.kind === "image" ? "图片" : asset.kind === "video" ? "视频" : "文本"}</Tag>
                            {(asset.tags || []).map((tag) => (
                                <Tag key={tag}>{tag}</Tag>
                            ))}
                        </Space>
                    </div>
                    <div className="rounded-lg border border-stone-200 p-4 dark:border-stone-800">
                        <Typography.Text type="secondary" className="block text-xs">
                            内容
                        </Typography.Text>
                        {asset.kind === "text" ? (
                            <Typography.Paragraph className="mt-2 whitespace-pre-wrap">{asset.data.content}</Typography.Paragraph>
                        ) : asset.kind === "video" ? (
                            <video src={asset.data.url} controls className="mt-2 aspect-video w-full rounded-lg bg-black" />
                        ) : (
                            <Typography.Text className="mt-2 block">
                                {formatAssetMeta(asset.data)}
                            </Typography.Text>
                        )}
                    </div>
                    {asset.note ? (
                        <div>
                            <Typography.Text type="secondary">备注</Typography.Text>
                            <Typography.Paragraph className="mt-1">{asset.note}</Typography.Paragraph>
                        </div>
                    ) : null}
                    {sourcePrompt ? <div><Typography.Text type="secondary">原始提示词</Typography.Text><Typography.Paragraph copyable className="mt-2 whitespace-pre-wrap">{sourcePrompt}</Typography.Paragraph></div> : null}
                    <Space wrap>
                        {asset.kind === "image" ? <><Button onClick={() => continueImage("/canvas?mode=transfer")}>放入画布</Button><Button onClick={() => continueImage("/color-alchemy")}>前往灵彩调色</Button></> : null}
                        {asset.kind === "text" ? (
                            <Button type="primary" icon={<Copy className="size-4" />} onClick={() => onCopy(asset)}>
                                复制文本
                            </Button>
                        ) : null}
                        {asset.kind === "image" || asset.kind === "video" ? (
                            <Button type="primary" icon={<Download className="size-4" />} onClick={() => onDownload(asset)}>
                                {asset.kind === "video" ? "下载视频" : "下载图片"}
                            </Button>
                        ) : null}
                    </Space>
                </div>
            ) : null}
        </Drawer>
    );
}

function assetSummary(asset: Asset) {
    if (asset.kind === "text") return asset.data.content;
    return formatAssetMeta(asset.data);
}

function formatAssetMeta(data: { width?: number; height?: number; bytes?: number; mimeType?: string }) {
    return [data.width ? `${data.width}x${data.height}` : "", data.bytes ? formatBytes(data.bytes) : "", formatMimeLabel(data.mimeType)].filter(Boolean).join(" · ");
}

const MIME_SUBTYPE_LABELS: Record<string, string> = { jpeg: "JPG", "svg+xml": "SVG", quicktime: "MOV", "x-icon": "ICO" };

function formatMimeLabel(mimeType?: string) {
    const subtype = String(mimeType || "").split("/")[1] || "";
    return subtype ? (MIME_SUBTYPE_LABELS[subtype] || subtype).toUpperCase() : "";
}

function assetSearchText(asset: Asset) {
    return [asset.title, asset.source || "", asset.note || "", (asset.tags || []).join(" "), asset.kind === "text" ? asset.data.content : asset.data.mimeType].join(" ").toLowerCase();
}
