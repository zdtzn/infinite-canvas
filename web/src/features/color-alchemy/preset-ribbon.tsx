import { type ReactNode, memo, useEffect, useMemo, useRef, useState } from "react";
import { Bookmark, Check, ChevronDown, ChevronLeft, ChevronRight, Film } from "lucide-react";
import { Dropdown } from "antd";
import { applyColorPreset, COLOR_PRESETS, QUICK_COLOR_PRESETS } from "./presets";
import { COLOR_PRESET_CATEGORIES, type ColorPreset, type ColorPresetCategory } from "./types";
import { useColorThumbnails } from "./color-sample-renderer";

export const showcasePresets = ["east-jade", "east-cinnabar", "photo-daylight", "cinema-steel", "retro-film", "mono-ink"].map((id) => COLOR_PRESETS.find((p) => p.id === id)!);
const groups = ["常用", "全部", ...COLOR_PRESET_CATEGORIES] as const;

type RibbonProps = {
    sample: ImageData | null;
    presets: ColorPreset[];
    selected: string | null;
    onSelect: (preset: ColorPreset) => void;
};

export function PresetThumbnails({ sample, selected, presets, onSelect }: RibbonProps) {
    const row = useRef<HTMLDivElement>(null);
    const looks = useMemo(() => presets.map((preset) => applyColorPreset(preset, 100)), [presets]);
    useColorThumbnails(row, sample, looks);
    useEffect(() => {
        if (row.current) row.current.scrollTo({ left: 0, top: 0, behavior: "instant" });
    }, [presets, row]);
    useEffect(() => {
        const item = row.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
        if (item?.offsetWidth && !item.closest(".lc-showcase")) {
            item.scrollIntoView({ block: "nearest", inline: "nearest" });
        }
    }, [selected, presets, row]);
    return (
        <div className="lc-thumbnails" ref={row} role="group" aria-label="风格预览">
            {presets.map((preset) => (
                <button key={preset.id} type="button" title={preset.description} aria-pressed={selected === preset.id} onClick={() => onSelect(preset)}>
                    <span className="lc-mini">
                        <canvas aria-hidden="true" />
                        {selected === preset.id && (
                            <i>
                                <Check size={12} strokeWidth={3} />
                            </i>
                        )}
                    </span>
                    <span>{preset.name}</span>
                </button>
            ))}
        </div>
    );
}

export const PresetRibbon = memo(function PresetRibbon({
    sample,
    selected,
    strength,
    onSelect,
    onFilm,
    onRecipes,
}: Omit<RibbonProps, "presets"> & {
    strength?: ReactNode;
    onFilm: () => void;
    onRecipes: () => void;
}) {
    const [category, setCategory] = useState<"全部" | "常用" | ColorPresetCategory>("常用");
    const presets = useMemo(() => {
        if (category === "常用") return [...QUICK_COLOR_PRESETS, ...showcasePresets];
        if (category === "全部") return COLOR_PRESETS;
        return COLOR_PRESETS.filter((p) => p.category === category);
    }, [category]);
    const wrap = useRef<HTMLElement>(null);
    const [scroll, setScroll] = useState({ prev: false, next: true });
    useEffect(() => {
        const row = wrap.current?.querySelector(".lc-thumbnails");
        if (!row) return;
        const measure = () => {
            const prev = row.scrollLeft > 1;
            const next = row.scrollLeft + row.clientWidth < row.scrollWidth - 1;
            setScroll((old) => (old.prev === prev && old.next === next ? old : { prev, next }));
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(row);
        row.addEventListener("scroll", measure);
        return () => {
            observer.disconnect();
            row.removeEventListener("scroll", measure);
        };
    }, [presets]);
    const move = (direction: number) => {
        const row = wrap.current?.querySelector(".lc-thumbnails");
        if (row) row.scrollBy({ left: direction * Math.max(row.clientWidth - 100, 100) });
    };
    return (
        <section className="lc-ribbon" ref={wrap} aria-label="风格与配方">
            <div className="lc-ribbon-head">
                <Dropdown
                    trigger={["click"]}
                    menu={{
                        selectedKeys: [category],
                        items: groups.map((key) => ({ key, label: key === "全部" ? "全部风格" : key, onClick: () => setCategory(key) })),
                    }}
                >
                    <button type="button" className="lc-filter" aria-label={`风格分类，${category}`}>
                        {category}风格 <ChevronDown size={14} />
                    </button>
                </Dropdown>
                <button type="button" onClick={onFilm}>
                    <Film size={15} />
                    胶片库
                </button>
                <button type="button" onClick={onRecipes}>
                    <Bookmark size={15} />
                    我的配方
                </button>
                <span className="lc-ribbon-hint">切换风格会替换调整，可撤销</span>
                <div className="lc-strip-nav">
                    <button type="button" aria-label="上一组风格" disabled={!scroll.prev} onClick={() => move(-1)}>
                        <ChevronLeft size={16} />
                    </button>
                    <button type="button" aria-label="下一组风格" disabled={!scroll.next} onClick={() => move(1)}>
                        <ChevronRight size={16} />
                    </button>
                </div>
            </div>
            {strength}
            <PresetThumbnails sample={sample} presets={presets} selected={selected} onSelect={onSelect} />
        </section>
    );
});
