import { App, Button, Input, Modal, Popconfirm } from "antd";
import { BookMarked, Check, Pencil, Plus, Undo2 } from "lucide-react";
import { nanoid } from "nanoid";
import { useEffect, useState } from "react";
import { changeRecipeReferences, removeRecipeReference, renameRecipeReference, resolveReferences, type ImageRecipe, type RecipeReference } from "@/lib/image-recipe";
import { imageRecipeStore, listRecipes, readRecipe, recipeKey, removeOtherDraft, saveRecipe, serializeRecipe } from "@/services/image-recipes";
import { resolveImageUrl } from "@/services/image-storage";
import type { AiConfig } from "@/stores/use-config-store";
import type { useImageDraft } from "./use-image-draft";

type Draft = ReturnType<typeof useImageDraft>;

export function DraftTools({ draft, owner, config, busy, onNew }: {
    draft: Draft; owner: string; config: AiConfig; busy: boolean; onNew: () => void;
}) {
    const { message } = App.useApp();
    const [open, setOpen] = useState(false);
    const [title, setTitle] = useState("");
    const [revision, setRevision] = useState(0);
    const [loading, setLoading] = useState(false);
    const [items, setItems] = useState<Awaited<ReturnType<typeof listRecipes>>>([]);
    const [others, setOthers] = useState<typeof items>([]);
    const { references } = draft.recipe;
    const failed = draft.status.includes("失败");

    useEffect(() => {
        if (!open) return;
        let active = true;
        void Promise.all([listRecipes(owner, "group"), listRecipes(owner, "draft")]).then(([groups, drafts]) => {
            if (!active) return;
            setItems(groups);
            setOthers(drafts.filter((item) => item.key !== draft.key && (item.data.prompt || item.data.references.length)));
        }).catch(() => { if (active) message.error("无法读取本机记录，请检查浏览器存储"); });
        return () => { active = false; };
    }, [open, revision, owner, draft.key, message]);

    const run = async (task: () => Promise<void>) => {
        setLoading(true);
        try {
            await task();
            setRevision((value) => value + 1);
        } catch {
            message.error("本机操作失败，请检查可用空间或浏览器权限");
        } finally { setLoading(false); }
    };

    const save = () => run(async () => {
        await saveRecipe(recipeKey(owner, "group", nanoid()), serializeRecipe({ prompt: "", references, review: {} }, config, false, title.trim()));
        setTitle("");
        message.success("参考组合已存本机");
    });
    const remove = (item: typeof items[number], isDraft: boolean) => run(async () => {
        if (!isDraft) return imageRecipeStore.removeItem(item.key);
        const result = await removeOtherDraft(item.key, item.data);
        if (result === "busy") message.warning("另一标签页正在使用这份草稿，请先关闭该页再删除");
        if (result === "changed") message.warning("这份草稿已有更新，本次未删除。请核对新内容。");
    });

    const load = (item: typeof items[number], isDraft: boolean) => run(async () => {
        const next = await readRecipe(item.data, resolveImageUrl);
        if (isDraft) draft.replace(next, item.data.config);
        else {
            // Keep existing mentions visible even when the group has no matching role.
            const missing = references.filter((old) => !next.references.some((slot) => slot.alias === old.alias)
                && removeRecipeReference(draft.recipe, old.id).references.length === references.length);
            const slots = [...next.references, ...missing.map(({ id, alias, name, type }) => ({ id, alias, name, type, dataUrl: "" }))];
            draft.replace(changeRecipeReferences(draft.recipe, slots.map((slot) => ({ ...slot, id: nanoid() }))));
        }
        setOpen(false);
        message.info(isDraft ? "已复制到当前起稿区" : "已换用参考组合，请核对图片与提示词");
    });

    return (
        <>
            <div className="mb-3 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                <span role="status" className={failed ? "text-amber-700 dark:text-amber-400" : ""}>{draft.status}</span>
                {failed && <Button size="small" onClick={draft.retry}>重试</Button>}
                <div className="ml-auto flex flex-wrap items-center">
                    {draft.undo && <Button type="text" size="small" disabled={busy} onClick={draft.undo} icon={<Undo2 className="size-3.5" />}>撤销</Button>}
                    <Button type="text" size="small" disabled={busy} onClick={() => setOpen(true)} icon={<BookMarked className="size-3.5" />}>参考组合</Button>
                    <Button type="text" size="small" disabled={busy} onClick={onNew} icon={<Plus className="size-3.5" />}>新作</Button>
                </div>
            </div>
            <Modal open={open} title="参考组合与其他草稿" footer={null} onCancel={() => setOpen(false)}>
                <p className="mb-3 text-xs leading-5 text-muted-foreground">仅存于本浏览器的当前账号。组合按顺序保存图片和名称，不包含提示词。换用后可撤销。</p>
                <div className="flex gap-2">
                    <Input maxLength={30} placeholder="组合名称，如云海人物" value={title} onChange={(e) => setTitle(e.target.value)} />
                    <Button type="primary" disabled={busy || !title.trim() || !references.length || references.some((item) => !item.storageKey || !item.dataUrl)} loading={loading} onClick={save}>保存当前组合</Button>
                </div>
                <div className="mt-3 max-h-[55dvh] overflow-y-auto">
                    {[items, others].map((group, index) => (
                        <section key={index}>
                            <h3 className="mt-4 text-sm font-medium">{index ? "其他标签页的本机草稿" : "我的组合"} · {group.length}</h3>
                            {group.map((item) => (
                                <div key={item.key} className="flex items-center gap-1 border-b border-border py-3">
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate">{item.data.title || item.data.prompt || "未命名草稿"}</p>
                                        <p className="truncate text-xs text-muted-foreground">{index ? new Date(item.data.updatedAt).toLocaleString("zh-CN") : item.data.references.map((slot) => "@" + slot.alias).join(" · ")} · {item.data.references.length} 张</p>
                                    </div>
                                    <Button size="small" disabled={busy || loading} onClick={() => load(item, !!index)}>{index ? "复制起稿" : "换用"}</Button>
                                    <Popconfirm title={index ? "删除这份本机草稿？" : "删除组合？原图仍保留。"} okText="删除" cancelText="取消" onConfirm={() => remove(item, Boolean(index))}>
                                        <Button size="small" type="text" danger disabled={loading}>删除</Button>
                                    </Popconfirm>
                                </div>
                            ))}
                        </section>
                    ))}
                </div>
            </Modal>
        </>
    );
}

export function ReferenceBindings({ draft, onInsert, busy }: { draft: Draft; onInsert: (text: string) => void; busy: boolean }) {
    const { recipe } = draft;
    const { message } = App.useApp();
    const [rename, setRename] = useState<RecipeReference>();
    const [name, setName] = useState("");
    const resolved = resolveReferences(recipe);
    if (!recipe.references.length && !Object.keys(recipe.review).length) return null;

    const commit = () => {
        if (!rename) return;
        const next = renameRecipeReference(recipe, rename.id, name.trim());
        if (!next) return message.warning("名称不可重复，请用 1 至 12 个汉字、字母、数字、下划线或短横线");
        draft.replace(next);
        setRename(undefined);
    };
    return (
        <div className="mt-2 space-y-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
                {recipe.references.map((item, index) => (
                    <div key={item.id} className="flex min-w-0 items-center rounded-md border border-border">
                        <button type="button" className="min-w-0 truncate px-2 py-1.5 text-left hover:text-primary" aria-label={`插入 @${item.alias}（图片${index + 1}）`} onClick={() => onInsert("@" + item.alias)}>
                            <span className="mr-1 text-muted-foreground">{index + 1}</span>@{item.alias}
                        </button>
                        <button type="button" disabled={busy} className="px-1.5 py-2 text-muted-foreground hover:text-primary" aria-label={"命名图片" + (index + 1)} onClick={() => { setName(item.alias || ""); setRename(item); }}>
                            <Pencil className="size-3" />
                        </button>
                    </div>
                ))}
            </div>
            {resolved !== recipe.prompt && (
                <details className="text-muted-foreground">
                    <summary className="cursor-pointer">发送预览 · 按当前顺序转换编号</summary>
                    <p className="mt-1 max-h-36 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted p-2 leading-5">{resolved}</p>
                </details>
            )}
            {!!Object.keys(recipe.review).length && <ReviewNumbers recipe={recipe} onAccept={() => draft.setRecipe({ ...recipe, review: {} })} />}
            <Modal title="命名参考图" open={!!rename} okText="保存" cancelText="取消" onOk={commit} onCancel={() => setRename(undefined)} okButtonProps={{ disabled: busy }}>
                <Input prefix="@" placeholder="例如 云海" value={name} maxLength={12} onChange={(event) => setName(event.target.value)} onPressEnter={commit} />
                <p className="mt-2 text-xs text-muted-foreground">已插入的名称会一同更新。发送时按最新图片顺序编号。</p>
            </Modal>
        </div>
    );
}

function ReviewNumbers({ recipe, onAccept }: { recipe: ImageRecipe; onAccept: () => void }) {
    const thumbnail = (slot?: RecipeReference) => slot?.dataUrl
        ? <img src={slot.thumbnailUrl || slot.dataUrl} className="size-9 rounded object-cover" alt={slot.name} />
        : <span>缺图</span>;
    return (
        <div role="alert" className="space-y-2 rounded-md border border-amber-500/40 p-2 text-amber-800 dark:text-amber-300">
            <p>手写编号对应的图片已变化，请核对。提示词原文已保留。</p>
            {Object.entries(recipe.review).map(([number, old]) => (
                <div key={number} className="flex flex-wrap items-center gap-2">
                    图片{number}　原图 {thumbnail(old)} → 现在 {thumbnail(recipe.references[Number(number) - 1])}
                </div>
            ))}
            <Button size="small" icon={<Check className="size-3.5" />} onClick={onAccept}>已核对当前编号</Button>
        </div>
    );
}
