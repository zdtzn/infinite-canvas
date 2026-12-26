import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { LoaderCircle, Search, X } from "lucide-react";
import { userFacingErrorMessage } from "@/lib/friendly-error";

import { useColorThumbnails } from "./color-sample-renderer";
import type { ColorSettings } from "./types";
import { filmLutCategoryLabel, loadFilmLutCatalog, staticFilmLutUrl, type FilmLutEntry } from "./film-lut";

const INITIAL_VISIBLE_COUNT = 48;

export function FilmLutLibrary({ sample, settings, onApplyLut }: { sample: ImageData | null; settings: ColorSettings; onApplyLut: (lutFile: string | null) => void }) {
    const activeLutId = settings.lutId;
    const [previewPhoto, setPreviewPhoto] = useState(false);
    const [catalog, setCatalog] = useState<FilmLutEntry[]>([]);
    const [category, setCategory] = useState("全部");
    const [query, setQuery] = useState("");
    const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_COUNT);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [attempt, setAttempt] = useState(0);
    const list = useRef<HTMLDivElement>(null);
    const deferredQuery = useDeferredValue(query.trim().toLowerCase());

    useEffect(() => {
        let active = true;
        setLoading(true);
        setError("");
        void loadFilmLutCatalog()
            .then((items) => {
                if (active) setCatalog(items);
            })
            .catch((reason) => {
                if (active) setError(reason instanceof Error ? reason.message : "胶片滤镜清单加载失败");
            })
            .finally(() => {
                if (active) setLoading(false);
            });
        return () => {
            active = false;
        };
    }, [attempt]);

    const categories = useMemo(() => ["全部", ...Array.from(new Set(catalog.map((item) => item.category)))], [catalog]);
    const filtered = useMemo(
        () =>
            catalog.filter((item) => {
                if (category !== "全部" && item.category !== category) return false;
                return !deferredQuery || `${item.name} ${item.category} ${filmLutCategoryLabel(item.category)}`.toLowerCase().includes(deferredQuery);
            }),
        [catalog, category, deferredQuery],
    );
    const visible = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);
    const looks = useMemo(() => (previewPhoto ? visible.map(({ lutFile }) => ({ ...settings, lutId: lutFile, lutIntensity: 100, preset: null })) : []), [previewPhoto, visible, settings]);
    useColorThumbnails(list, sample, looks);

    useEffect(() => {
        setVisibleCount(INITIAL_VISIBLE_COUNT);
        if (list.current) list.current.scrollTop = 0;
    }, [category, deferredQuery]);

    return (
        <div ref={list} className="thin-scrollbar lc-films">
            <header className="sticky top-0 z-10 space-y-2 pb-3">
                <div className="flex items-center justify-between gap-2 text-xs lc-muted">
                    <span role="status">{catalog.length ? `${filtered.length} 款胶片滤镜` : "胶片滤镜"}</span>
                    <button type="button" aria-pressed={previewPhoto} disabled={!sample} className="lc-film-switch" onClick={() => setPreviewPhoto((value) => !value)}>
                        <i aria-hidden />
                        用当前图试色
                    </button>
                </div>
                <label className="flex h-10 items-center gap-2 px-2.5 lc-muted">
                    <Search size={16} />
                    <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索名称或分类" aria-label="搜索胶片名称或分类" className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
                </label>
                <div className="lc-film-categories thin-scrollbar">
                    {categories.map((item) => (
                        <button key={item} type="button" aria-pressed={category === item} onClick={() => setCategory(item)}>
                            {item === "全部" ? item : filmLutCategoryLabel(item)}
                        </button>
                    ))}
                </div>
            </header>

            {activeLutId && (
                <button type="button" className="lc-action mb-3 w-full" onClick={() => onApplyLut(null)}>
                    <X size={14} />
                    清除当前胶片
                </button>
            )}
            {loading ? (
                <div className="flex items-center justify-center gap-2 py-12 text-xs lc-muted">
                    <LoaderCircle className="size-4 animate-spin" />
                    正在展开胶片滤镜
                </div>
            ) : error ? (
                <div className="space-y-2 px-3 py-4 text-sm">
                    <p role="status">{userFacingErrorMessage(error, "暂时无法读取胶片滤镜，请重试")}</p>
                    <button type="button" className="lc-action" onClick={() => setAttempt((value) => value + 1)}>
                        重新加载
                    </button>
                    <details>
                        <summary className="min-h-11 cursor-pointer py-3">查看详情</summary>
                        <p className="max-h-32 overflow-y-auto whitespace-pre-wrap break-words">{error}</p>
                    </details>
                </div>
            ) : visible.length ? (
                <>
                    <div className="grid grid-cols-2 gap-2">
                        {visible.map((item) => {
                            const selected = item.lutFile === activeLutId;
                            return (
                                <button key={item.lutFile} type="button" aria-pressed={selected} className="group lc-film-tile" onClick={() => onApplyLut(item.lutFile)}>
                                    <div className="relative aspect-[4/3] overflow-hidden bg-black/25">
                                        {previewPhoto ? (
                                            <>
                                                <canvas className="lc-film-preview" aria-hidden="true" />
                                                <span aria-hidden="true" className="lc-film-placeholder" />
                                            </>
                                        ) : (
                                            <img src={staticFilmLutUrl(item.thumbnail)} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
                                        )}
                                        {selected ? <span className="absolute right-1.5 top-1.5 rounded bg-[#d7b46a] px-1.5 py-0.5 text-[9px] font-semibold text-[#17130c]">已选</span> : null}
                                    </div>
                                    <div className="truncate px-2 py-1.5 text-xs" title={item.name}>
                                        {item.name}
                                    </div>
                                </button>
                            );
                        })}
                    </div>
                    {visible.length < filtered.length ? (
                        <button type="button" className="lc-action mt-3 w-full" onClick={() => setVisibleCount((value) => value + INITIAL_VISIBLE_COUNT)}>
                            加载更多
                        </button>
                    ) : null}
                </>
            ) : (
                <div className="py-12 text-center text-sm lc-muted">没有找到匹配的胶片滤镜</div>
            )}
        </div>
    );
}
