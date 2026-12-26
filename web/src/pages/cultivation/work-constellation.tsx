import { App, Button, Image, Modal } from "antd";
import { ArrowUpRight, Star } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { ImageRecipePreview } from "@/components/image-recipe-preview";
import { useWorkStars } from "@/hooks/use-work-stars";
import { resolveImageUrl } from "@/services/image-storage";
import { issueTransfer } from "@/services/work-transfer";
import type { WorkStar } from "@/services/work-stars";
import "./work-constellation.css";

function StarImage({ item, preview = false }: { item: WorkStar; preview?: boolean }) {
    const [url, setUrl] = useState<string>();
    const [original, setOriginal] = useState(preview);
    const key = !original && item.thumbnailKey || item.storageKey;
    useEffect(() => {
        let active = true;
        setUrl(undefined);
        void resolveImageUrl(key).then(src => { if (active) setUrl(src); }).catch(() => { if (active) setUrl(""); });
        return () => { active = false; };
    }, [key]);
    const fail = () => {
        if (key !== item.storageKey) setOriginal(true);
        else setUrl("");
    };
    if (url === undefined) return <Star className="size-5" aria-hidden="true" />;
    if (!url) return <span role="status" className="px-2 text-center text-xs">{preview ? "原图暂不可用，请在保存原作的设备核对素材。仍可查看配方或熄灭命星。" : "缺图"}</span>;
    return preview ? (
        <Image alt="命星原作" src={url} onError={fail} rootClassName="max-w-full"
            style={{ maxHeight: "35svh", width: "100%", objectFit: "contain" }} />
    ) : <img loading="lazy" src={url} alt="" onError={fail} className="size-full object-cover" />;
}

export function WorkConstellation({ owner }: { owner: string }) {
    const { items, ready, isError, refetch, change } = useWorkStars(owner, true);
    const [selected, setSelected] = useState("");
    const [pending, setPending] = useState(false);
    const selectedWork = items.find(item => item.id === selected);
    const { message } = App.useApp();
    const navigate = useNavigate();

    const remove = async (item: WorkStar) => {
        setPending(true);
        try {
            if (!await change({ remove: item.id })) return;
            setSelected("");
            const undo = async () => {
                try {
                    if (await change({ add: item })) message.success({ content: "命星已重新点亮", key: "star-undo" });
                } catch { message.warning("请检查命星数量及本机存储后重试"); }
            };
            message.info({
                key: "star-undo", duration: 6,
                content: <>已熄灭，原作保留 <Button size="small" type="link" onClick={() => void undo()}>撤销</Button></>,
            });
        } catch { message.error("未能移除，请检查本机存储后重试"); }
        finally { setPending(false); }
    };

    return (
        <section className="dep-constellation" aria-labelledby="art-stars-title">
            <header>
                <div>
                    <h2 id="art-stars-title" className="font-display">命星图 <small>{ready ? `${items.length} / 6` : ""}</small></h2>
                    <p>仅本机当前账号可见 · 在丹青台成图后点亮命星</p>
                </div>
                <Link to="/image">前往丹青台 <ArrowUpRight size={16} aria-hidden /></Link>
            </header>
            {isError ? <Button onClick={() => void refetch()}>重新读取本机命星</Button> : (
                <div className="dep-constellation-grid">
                    {Array.from({ length: 6 }, (_, i) => {
                        const item = items[i];
                        if (!item) return <div key={i} aria-hidden="true" className="dep-unlit-star"><Star size={15} /></div>;
                        const title = item.recipe.prompt.trim().slice(0, 32) || "未命名画卷";
                        return (
                            <button type="button" key={item.id} onClick={() => setSelected(item.id)}
                                aria-label={`查看命星 ${i + 1} · ${title}`} title={title}>
                                <span className="dep-art-star"><StarImage item={item} /></span>
                                <span>{title}</span>
                            </button>
                        );
                    })}
                </div>
            )}
            {selectedWork && (
                <Modal open centered width={580} title={`命星 · ${selectedWork.recipe.version}`} onCancel={() => setSelected("")} footer={
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <Button loading={pending} type="text" onClick={() => void remove(selectedWork)}>熄灭命星</Button>
                        <Button type="primary" disabled={pending} onClick={() => navigate("/image", {
                            state: issueTransfer(owner, { kind: "recipe", work: selectedWork.recipe, source: "命星" }),
                        })}>沿用这版起稿</Button>
                    </div>
                }>
                    <div className="max-h-[67svh] space-y-3 overflow-y-auto">
                        <div className="grid min-h-32 place-items-center rounded-lg bg-black/5 dark:bg-white/5">
                            <StarImage key={selectedWork.id} item={selectedWork} preview />
                        </div>
                        <p className="text-xs opacity-70">{selectedWork.width} × {selectedWork.height} · {new Date(selectedWork.createdAt).toLocaleDateString("zh-CN")} 点亮</p>
                        <ImageRecipePreview work={selectedWork.recipe} />
                    </div>
                </Modal>
            )}
        </section>
    );
}
