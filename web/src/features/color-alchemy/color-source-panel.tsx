import { ImagePlus, Images, Layers3, Trash2 } from "lucide-react";

import { useAssetStore } from "@/stores/use-asset-store";
import type { ColorAlchemyDocument, ColorAlchemySource } from "./types";
import { ColorSourceImage } from "./color-source-image";
import { MAX_DOCUMENTS } from "./use-color-alchemy-store";
import { COLOR_PRESETS } from "./presets";

export function ColorSourcePanel({
    document,
    documents,
    onSelectDocument,
    onUpload,
    onOpenAssets,
    onOpenCanvas,
    onSelectSource,
    onRemoveDocument,
    busy,
}: {
    document: ColorAlchemyDocument;
    documents: ColorAlchemyDocument[];
    onSelectDocument: (id: string) => void;
    onUpload: () => void;
    onOpenAssets: () => void;
    onOpenCanvas: () => void;
    onSelectSource: (source: ColorAlchemySource) => void;
    onRemoveDocument: (id: string) => void;
    busy: boolean;
}) {
    const assets = useAssetStore((state) => state.assets);
    const recent = assets.filter((asset) => asset.kind === "image").slice(0, 6);

    return (
        <aside className="color-alchemy-source-panel thin-scrollbar">
            <div className="lc-add-sources">
                <button type="button" className="lc-action" disabled={busy} onClick={onUpload}>
                    <ImagePlus size={18} />
                    {busy ? "载入中" : "本地图片"}
                </button>
                <button type="button" className="lc-action" disabled={busy} onClick={onOpenAssets}>
                    <Images size={18} />
                    藏卷阁
                </button>
                <button type="button" className="lc-action" disabled={busy} onClick={onOpenCanvas}>
                    <Layers3 size={18} />
                    无限画布
                </button>
            </div>
            <div className="lc-section-heading">
                <h3>调色草稿</h3>
                <span>
                    {documents.length} / {MAX_DOCUMENTS}
                </span>
            </div>
            <p className="lc-note">{documents.length >= MAX_DOCUMENTS ? `添加前请清理至 ${MAX_DOCUMENTS} 份以下。删除草稿不会删除原图。` : "同一原图可多次导入，分别保留调整。"}</p>
            <div className="lc-draft-list">
                {documents.map((item) => {
                    const preset = COLOR_PRESETS.find((p) => p.id === item.settings.preset);
                    const current = item.id === document.id;
                    const detail = item.settings.lutId ? "胶片" : preset?.name || (item.historyIndex > 0 ? "自定义" : "原始");
                    return (
                        <div className="lc-draft-row" key={item.id} data-current={current}>
                            <button type="button" aria-pressed={current} onClick={() => onSelectDocument(item.id)} disabled={busy}>
                                <ColorSourceImage source={item.source} loading="lazy" decoding="async" alt="" />
                                <span>
                                    <strong>{item.source.title}</strong>
                                    <small>
                                        {detail}
                                        {!item.source.storageKey && " · 仅本机"} · {new Date(item.updatedAt).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })}
                                    </small>
                                </span>
                            </button>
                            <button type="button" className="color-toolbar-icon" aria-label={`删除草稿 ${item.source.title}`} onClick={() => onRemoveDocument(item.id)} disabled={busy}>
                                <Trash2 size={16} />
                            </button>
                        </div>
                    );
                })}
            </div>
            {recent.length > 0 && (
                <>
                    <div className="lc-section-heading">
                        <h3>最近收藏</h3>
                        <button type="button" onClick={onOpenAssets}>
                            全部作品
                        </button>
                    </div>
                    <div className="lc-recent-grid">
                        {recent.map(({ data, title, id, coverUrl }) => (
                            <button
                                key={id}
                                type="button"
                                title={title}
                                disabled={busy}
                                onClick={() => onSelectSource({ key: `asset:${id}`, title, url: data.dataUrl, storageKey: data.storageKey, width: data.width, height: data.height, mimeType: data.mimeType })}
                            >
                                <ColorSourceImage source={{ storageKey: data.thumbnailKey || data.storageKey, url: data.thumbnailUrl || coverUrl || data.dataUrl }} loading="lazy" decoding="async" alt={title} />
                            </button>
                        ))}
                    </div>
                </>
            )}
        </aside>
    );
}
