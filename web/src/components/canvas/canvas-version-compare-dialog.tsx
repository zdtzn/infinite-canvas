import { Button, Modal, Segmented } from "antd";
import { ArrowRight, GitCompare, GripVertical } from "lucide-react";
import { useState } from "react";
import { ImageRecipePreview } from "@/components/image-recipe-preview";
import { fromNode, type WorkRecipe } from "@/lib/work-recipe";
import { useThemeStore } from "@/stores/use-theme-store";
import { canvasThemes } from "@/lib/canvas-theme";
import type { CanvasNodeData } from "@/types/canvas";

const labels = ["甲", "乙"];

function Wipe({ nodes }: { nodes: CanvasNodeData[] }) {
    const [percent, setPercent] = useState(50);
    const aspect = Math.max(0.55, Math.min(2.4, ...nodes.map(node =>
        (node.metadata?.naturalWidth || node.width || 1) / (node.metadata?.naturalHeight || node.height || 1),
    )));
    return (
        <div className="relative mx-auto mb-4 overflow-hidden rounded-xl border bg-black/10 focus-within:ring-2 focus-within:ring-inset focus-within:ring-primary"
            style={{ aspectRatio: aspect, width: `min(100%, ${43 * aspect}svh, ${420 * aspect}px)` }}>
            {nodes.map((node, i) => (
                <div key={node.id} className="absolute inset-0 bg-stone-100 dark:bg-stone-900"
                    style={i ? { clipPath: `inset(0 0 0 ${percent}%)` } : undefined}>
                    <img src={node.metadata?.content} alt={`版本${labels[i]} · ${node.title}`} className="size-full select-none object-contain" draggable={false} />
                </div>
            ))}
            <div className="absolute inset-x-3 top-3 flex justify-between">
                {labels.map(label => <span key={label} className="rounded bg-black/70 px-2 py-1 text-xs text-white">{label}</span>)}
            </div>
            <div className="absolute inset-y-0 flex w-0.5 items-center justify-center bg-white shadow" style={{ left: `${percent}%` }}>
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full border border-white/70 bg-black/75 text-white"><GripVertical className="size-4" /></span>
            </div>
            <input aria-label="左右滑动比较版本" aria-valuetext={`甲 ${percent}%，乙 ${100 - percent}%`}
                type="range" min={0} max={100} value={percent}
                onChange={event => setPercent(Number(event.target.value))}
                className="absolute inset-0 m-0 size-full cursor-ew-resize touch-pan-y opacity-0" />
        </div>
    );
}

export function CanvasVersionCompareDialog({ nodes: available, selectedIds, open, onClose, onAdopt }: {
    nodes: CanvasNodeData[];
    selectedIds?: ReadonlySet<string>;
    open: boolean;
    onClose: () => void;
    onAdopt?: (work: WorkRecipe) => void;
}) {
    const theme = canvasThemes[useThemeStore(state => state.theme)];
    const [mode, setMode] = useState("并排");
    const [chosen, setChosen] = useState(() => {
        const selected = available.filter(node => selectedIds?.has(node.id) ?? available.length === 2);
        return selected.length <= 2 ? selected.map(node => node.id) : [];
    });
    const [picking, setPicking] = useState(chosen.length !== 2);
    const nodes = chosen.flatMap(id => available.find(node => node.id === id) || []);
    if (picking || nodes.length !== 2) {
        const ids = nodes.map(node => node.id);
        return (
            <Modal open={open} centered destroyOnHidden title="选择两张图片比较" width={620} onCancel={onClose}
                okText="比较这两版" okButtonProps={{ disabled: ids.length !== 2 }} onOk={() => setPicking(false)} cancelText="取消">
                <p className="mb-3 text-sm opacity-75">已选 {ids.length} / 2，按点选顺序标记甲、乙。再次点击可取消。</p>
                <div className="grid max-h-[58svh] grid-cols-2 gap-3 overflow-y-auto p-1 sm:grid-cols-3">
                    {available.map((node, i) => {
                        const index = ids.indexOf(node.id);
                        const selected = index !== -1;
                        const title = node.title || `图片 ${i + 1}`;
                        return (
                            <button type="button" key={node.id} aria-pressed={selected} aria-label={`选择版本 ${i + 1} ${title}`}
                                disabled={!selected && ids.length === 2}
                                onClick={() => setChosen(selected ? ids.filter(id => id !== node.id) : [...ids, node.id])}
                                style={{ borderColor: selected ? theme.toolbar.activeText : theme.node.stroke, background: selected ? theme.toolbar.activeBg : theme.node.panel }}
                                className="relative min-w-0 rounded-lg border p-2 text-left disabled:opacity-55">
                                <img loading="lazy" src={node.metadata?.thumbnailUrl || node.metadata?.content} alt="" className="aspect-[4/3] w-full rounded object-contain" />
                                {selected && <span className="absolute top-2 left-2 rounded bg-black/75 px-2 py-1 text-sm text-white">{labels[index]}</span>}
                                <span className="mt-2 block truncate text-xs">{i + 1} · {title}</span>
                            </button>
                        );
                    })}
                </div>
            </Modal>
        );
    }
    const canWipe = nodes.every(node => node.metadata?.content);
    const wipe = mode === "滑动" && canWipe;
    return (
        <Modal title={<span className="inline-flex items-center gap-2"><GitCompare className="size-4" />版本比较</span>} open={open} onCancel={onClose} footer={null} width={980} centered destroyOnHidden>
            <div className="max-h-[75svh] overflow-y-auto">
                {canWipe && <div className="mb-3 flex flex-wrap items-center gap-3">
                    <Segmented options={["并排", "滑动"]} value={mode} onChange={setMode} />
                    <Button type="text" size="small" onClick={() => setPicking(true)}>重选图片</Button>
                    <span className="text-xs opacity-70">{wipe ? "拖动分隔线或用方向键比较" : "选一个版本带回丹青台，不会自动生成"}</span>
                </div>}
                {wipe && <Wipe nodes={nodes} />}
                <div className="grid gap-5 md:grid-cols-2">
                    {nodes.map((node, i) => {
                        const work = fromNode(node, `版本${labels[i]}`);
                        const meta = node.metadata;
                        return (
                            <section key={node.id} className="min-w-0 space-y-2.5">
                                <div className="flex items-center gap-2 text-sm">
                                    <strong className="shrink-0 rounded-md border px-2 py-0.5 font-serif">{labels[i]}</strong>
                                    <span className="min-w-0 truncate font-medium" title={node.title}>{node.title || "未命名版本"}</span>
                                    <span className="ml-auto shrink-0 text-xs opacity-70">{meta?.isPrimaryVersion ? "主版本" : work.version}</span>
                                </div>
                                {!wipe && <div className="grid h-[min(34svh,340px)] place-items-center overflow-hidden rounded-xl border" style={{ borderColor: theme.node.stroke, background: theme.node.panel }}>
                                    {meta?.content ? <img src={meta.content} alt={node.title} className="block size-full min-h-0 object-contain" /> : <span className="text-xs opacity-60">暂无图片</span>}
                                </div>}
                                <div className="flex flex-wrap items-center gap-2 text-xs opacity-70">
                                    <span>{Math.round(meta?.naturalWidth || node.width)} × {Math.round(meta?.naturalHeight || node.height)}</span>
                                    {meta?.danqingOrigin ? <span>来自丹青台 · {meta.danqingOrigin.version}</span> : meta?.derivedFromNodeId ? <span>基于其他节点</span> : null}
                                </div>
                                <ImageRecipePreview work={work} />
                                {onAdopt && <Button block disabled={!work.prompt && !work.references.length} onClick={() => onAdopt(work)} icon={<ArrowRight className="size-4" />}>沿用{labels[i]}起稿</Button>}
                            </section>
                        );
                    })}
                </div>
            </div>
        </Modal>
    );
}
