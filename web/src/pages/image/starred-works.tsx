import { App, Button, Image, Modal } from "antd";
import { Star } from "lucide-react";
import { useEffect, useState } from "react";

import { ImageRecipePreview } from "@/components/image-recipe-preview";
import type { useWorkStars } from "@/hooks/use-work-stars";
import type { WorkRecipe } from "@/lib/work-recipe";
import { resolveImageUrl } from "@/services/image-storage";
import type { WorkStar } from "@/services/work-stars";

function StarImage({ item, preview = false }: { item: WorkStar; preview?: boolean }) {
    const [url, setUrl] = useState<string>();
    const [original, setOriginal] = useState(preview);
    const key = (!original && item.thumbnailKey) || item.storageKey;
    useEffect(() => {
        let active = true;
        setUrl(undefined);
        void resolveImageUrl(key).catch(() => "").then(src => {
            if (!active) return;
            if (!src && key !== item.storageKey) setOriginal(true);
            else setUrl(src);
        });
        return () => { active = false; };
    }, [key, item.storageKey]);
    const fail = () => {
        if (key !== item.storageKey) setOriginal(true);
        else setUrl("");
    };
    if (url === undefined) return <Star className="size-5" aria-hidden="true" />;
    if (!url) return <span role="status" className="px-2 text-center text-xs">{preview ? "原图暂不可用，仍可查看配方或取消星标。" : "缺图"}</span>;
    return preview ? (
        <Image alt="星标原作" src={url} onError={fail} rootClassName="max-w-full"
            style={{ maxHeight: "35svh", width: "100%", objectFit: "contain" }} />
    ) : <img loading="lazy" src={url} alt="" onError={fail} className="size-full object-cover" />;
}

export function StarredWorks({ stars, onReuse }: { stars: ReturnType<typeof useWorkStars>; onReuse?: (work: WorkRecipe) => void }) {
    const { items, ready, isError, refetch, change } = stars;
    const [open, setOpen] = useState(false);
    const [selected, setSelected] = useState("");
    const [pending, setPending] = useState(false);
    const selectedWork = items.find(item => item.id === selected) ?? items[0];
    const { message } = App.useApp();

    const remove = async (item: WorkStar) => {
        setPending(true);
        try {
            if (!await change({ remove: item.id })) return;
            setOpen(false);
            setSelected("");
            const undo = async () => {
                try {
                    if (await change({ add: item })) message.success({ content: "已恢复星标", key: "star-undo" });
                } catch { message.warning("请检查星标数量及本机存储后重试"); }
            };
            message.info({
                key: "star-undo", duration: 6,
                content: <>已取消星标，原作保留 <Button size="small" type="link" onClick={() => void undo()}>撤销</Button></>,
            });
        } catch { message.error("未能移除，请检查本机存储后重试"); }
        finally { setPending(false); }
    };

    return (
        <>
            <Button size="small" icon={<Star size={14} aria-hidden="true" />} onClick={() => setOpen(true)}>星标作品</Button>
            <Modal open={open} centered destroyOnHidden width={580} title="星标作品" onCancel={() => setOpen(false)}
                footer={selectedWork && !isError ? (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <Button loading={pending} type="text" onClick={() => void remove(selectedWork)}>取消星标</Button>
                        <Button type="primary" disabled={pending || !onReuse} onClick={() => {
                            setOpen(false);
                            onReuse?.(selectedWork.recipe);
                        }}>沿用这版起稿</Button>
                    </div>
                ) : null}>
                <p className="mb-3 text-xs text-muted-foreground">仅本机当前账号可见 · {ready ? `${items.length} / 6` : "最多 6 张"}</p>
                {isError ? <Button onClick={() => void refetch()}>重新读取星标作品</Button> : !selectedWork ? (
                    <p role="status">{ready ? "在生成结果下点「加星标」，即可在这里找回作品和配方。" : "正在读取星标作品…"}</p>
                ) : (
                    <div className="@container max-h-[64svh] space-y-3 overflow-y-auto">
                        <div className="grid w-fit grid-cols-3 gap-2 @min-[304px]:grid-cols-6" role="group" aria-label="选择星标作品">
                            {items.map((item, i) => (
                                <button type="button" key={item.id} onClick={() => setSelected(item.id)}
                                    aria-label={`第 ${i + 1} 张 · ${item.recipe.prompt.trim().slice(0, 32) || "未命名画卷"}`}
                                    aria-pressed={item.id === selectedWork.id}
                                    className="grid size-11 cursor-pointer place-items-center overflow-hidden rounded-md border-2 border-transparent bg-muted outline-ring focus-visible:outline-2 focus-visible:-outline-offset-4 aria-pressed:border-amber-600 @min-[376px]:size-14">
                                    <StarImage item={item} />
                                </button>
                            ))}
                        </div>
                        <div className="grid min-h-32 place-items-center rounded-lg bg-black/5 dark:bg-white/5">
                            <StarImage key={selectedWork.id} item={selectedWork} preview />
                        </div>
                        <p className="text-xs opacity-70">{selectedWork.recipe.version} · {selectedWork.width} × {selectedWork.height} · {new Date(selectedWork.createdAt).toLocaleDateString("zh-CN")}</p>
                        <ImageRecipePreview work={selectedWork.recipe} />
                    </div>
                )}
            </Modal>
        </>
    );
}
