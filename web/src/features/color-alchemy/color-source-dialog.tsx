import { useMemo, useState } from "react";
import { Button, Empty, Input, Modal, Tabs } from "antd";
import { Image as ImageIcon, Search } from "lucide-react";

import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { useAssetStore } from "@/stores/use-asset-store";
import { CanvasNodeType } from "@/types/canvas";
import type { ColorAlchemySource } from "./types";
import { ColorSourceImage } from "./color-source-image";

type DialogColorSource = ColorAlchemySource & {
    preview: string;
    previewStorageKey?: string;
    group: string;
};

const PAGE_SIZE = 36;

export function ColorSourceDialog({ open, initialTab, reference, onSelect, onClose }: { open: boolean; initialTab: "assets" | "canvas"; reference: boolean; onSelect: (source: ColorAlchemySource) => void; onClose: () => void }) {
    const assets = useAssetStore((state) => state.assets);
    const serverAssetHasMore = useAssetStore((state) => state.serverAssetHasMore);
    const serverAssetLoading = useAssetStore((state) => state.serverAssetLoading);
    const loadMoreServerAssets = useAssetStore((state) => state.loadMoreServerAssets);
    const projects = useCanvasStore((state) => state.projects);
    const [keyword, setKeyword] = useState("");
    const [limit, setLimit] = useState(PAGE_SIZE);

    const assetSources = useMemo(
        () =>
            assets
                .filter((asset) => asset.kind === "image")
                .map((asset) => ({
                    key: `asset:${asset.id}`,
                    title: asset.title || "未命名作品",
                    url: asset.data.dataUrl,
                    storageKey: asset.data.storageKey,
                    width: asset.data.width,
                    height: asset.data.height,
                    mimeType: asset.data.mimeType,
                    preview: asset.data.thumbnailUrl || asset.coverUrl || asset.data.dataUrl,
                    previewStorageKey: asset.data.thumbnailKey || asset.data.storageKey,
                    group: "藏卷阁",
                })),
        [assets],
    );
    const canvasSources = useMemo(
        () =>
            projects.flatMap((project) =>
                project.nodes
                    .filter((node) => node.type === CanvasNodeType.Image && !node.metadata?.uploading && Boolean(node.metadata?.content))
                    .map((node) => ({
                        key: node.metadata?.storageKey || `canvas:${project.id}:${node.id}`,
                        title: node.title || "画布图片",
                        url: node.metadata!.content!,
                        storageKey: node.metadata?.storageKey,
                        width: node.metadata?.naturalWidth,
                        height: node.metadata?.naturalHeight,
                        mimeType: node.metadata?.mimeType,
                        preview: node.metadata!.thumbnailUrl || node.metadata!.content!,
                        previewStorageKey: node.metadata?.thumbnailKey || node.metadata?.storageKey,
                        group: project.title,
                        origin: { route: `/canvas/${project.id}`, projectId: project.id, nodeId: node.id },
                    })),
            ),
        [projects],
    );

    const filtered = (sources: DialogColorSource[]) => {
        const query = keyword.trim().toLowerCase();
        return query ? sources.filter((source) => `${source.title} ${source.group}`.toLowerCase().includes(query)) : sources;
    };

    const renderSources = (sources: DialogColorSource[], canLoadMore = false) => {
        const visible = filtered(sources);
        return (
            <div key={keyword} className="lc-library-scroll thin-scrollbar space-y-4">
                {visible.length ? (
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                        {visible.slice(0, limit).map(({ preview, previewStorageKey, group, ...source }) => (
                            <button
                                key={source.origin ? `${source.origin.projectId}:${source.origin.nodeId}` : source.key}
                                type="button"
                                className="group lc-library-item"
                                aria-label={`${reference ? "作为参考" : "开始调色"} · ${source.title} · ${group}`}
                                onClick={() => {
                                    onSelect(source);
                                    onClose();
                                }}
                            >
                                <div className="relative aspect-[4/3] overflow-hidden">
                                    <ColorSourceImage source={{ storageKey: previewStorageKey, url: preview }} alt={source.title} loading="lazy" decoding="async" className="h-full w-full object-contain" />
                                    <div className="absolute inset-0 grid place-items-center bg-black/0 text-xs font-medium text-white opacity-0 transition group-hover:bg-black/45 group-hover:opacity-100">{reference ? "作为参考" : "开始调色"}</div>
                                </div>
                                <div className="p-2.5">
                                    <div className="truncate text-sm font-medium">{source.title}</div>
                                    <div className="lc-muted lc-library-detail mt-1 text-xs">
                                        <span>{group}</span>
                                        {source.width && source.height ? (
                                            <span>
                                                {source.width} × {source.height}
                                            </span>
                                        ) : null}
                                    </div>
                                </div>
                            </button>
                        ))}
                    </div>
                ) : (
                    <Empty image={<ImageIcon className="mx-auto size-10 text-stone-300" />} description={keyword.trim() ? "当前列表没有匹配的图片" : "这里还没有可用图片"} className="py-8" />
                )}
                {visible.length > limit ? (
                    <div className="flex justify-center">
                        <Button onClick={() => setLimit((n) => n + PAGE_SIZE)}>显示更多图片</Button>
                    </div>
                ) : canLoadMore && serverAssetHasMore ? (
                    <div className="flex justify-center">
                        <Button size="small" loading={serverAssetLoading} onClick={() => void loadMoreServerAssets()}>
                            加载更多作品
                        </Button>
                    </div>
                ) : null}
            </div>
        );
    };

    return (
        <Modal title={reference ? "选择借色参考图" : "选择调色图片"} rootClassName="lc-overlay" open={open} centered footer={null} width={890} destroyOnHidden onCancel={onClose}>
            <Input
                prefix={<Search className="size-4 text-stone-400" />}
                placeholder="搜索图片或画布名称"
                aria-label="搜索图片或画布名称"
                value={keyword}
                allowClear
                onChange={(event) => {
                    setKeyword(event.target.value);
                    setLimit(PAGE_SIZE);
                }}
                className="mb-4"
            />
            <Tabs
                key={initialTab}
                defaultActiveKey={initialTab}
                onChange={() => setLimit(PAGE_SIZE)}
                items={[
                    { key: "assets", label: `藏卷阁 ${assetSources.length}`, children: renderSources(assetSources, true) },
                    { key: "canvas", label: `画布图片 ${canvasSources.length}`, children: renderSources(canvasSources) },
                ]}
            />
        </Modal>
    );
}
