import { useEffect, useRef, useState } from "react";
import { App, Button, Input, Modal, Popconfirm } from "antd";
import { BookmarkPlus, Trash2 } from "lucide-react";
import { COLOR_PRESETS } from "@/features/color-alchemy/presets";
import type { ColorSettings } from "@/features/color-alchemy/types";
import { addRecipe, deleteRecipe, listRecipes, type ColorRecipe } from "./recipe-storage";

export function RecipeBook({ owner, settings, onApply, onClose }: { owner: string; settings: ColorSettings; onApply: (value: ColorSettings) => void; onClose: () => void }) {
    const [items, setItems] = useState<ColorRecipe[]>([]);
    const [name, setName] = useState("");
    const [waiting, setWaiting] = useState(true);
    const [error, setError] = useState("");
    const { message } = App.useApp();
    const mounted = useRef(false);

    useEffect(() => {
        let current = true;
        mounted.current = true;
        void listRecipes(owner)
            .then((result) => {
                if (current) setItems(result);
            })
            .catch(() => {
                if (current) setError("无法读取本机配方。请检查浏览器的本地存储权限。");
            })
            .finally(() => {
                if (current) setWaiting(false);
            });
        return () => {
            current = false;
            mounted.current = false;
        };
    }, [owner]);

    const save = async () => {
        if (waiting || !name.trim()) return;
        setWaiting(true);
        try {
            const item = await addRecipe(owner, name, settings);
            if (!mounted.current) return;
            setItems((list) => [item, ...list]);
            setName("");
            message.success("已保存到本机配方");
        } catch {
            if (mounted.current) message.error("未能保存，请检查本机存储空间");
        } finally {
            if (mounted.current) setWaiting(false);
        }
    };
    const remove = async (item: ColorRecipe) => {
        try {
            await deleteRecipe(owner, item.id);
            if (mounted.current) setItems((list) => list.filter((row) => row.id !== item.id));
        } catch {
            if (mounted.current) message.error("删除失败，配方仍保留在本机");
        }
    };
    return (
        <Modal title="我的配方" centered open footer={null} onCancel={onClose} width={490} rootClassName="lc-overlay">
            <p className="lc-note">只保存调色参数，不包含图片。配方仅限此账号在当前浏览器使用。</p>
            <form
                className="lc-save-recipe"
                onSubmit={(event) => {
                    event.preventDefault();
                    void save();
                }}
            >
                <Input aria-label="配方名称" maxLength={32} placeholder="为当前效果命名" disabled={waiting || !!error} value={name} onChange={(event) => setName(event.target.value)} />
                <Button type="primary" htmlType="submit" icon={<BookmarkPlus size={16} />} disabled={waiting || !name.trim() || !!error}>
                    保存配方
                </Button>
            </form>
            {!!error && <p role="alert">{error}</p>}
            {items.length > 0 ? <p className="lc-note">套用会替换当前调整，可撤销。</p> : !waiting && !error && <p className="lc-recipe-empty">还没有配方。保存后，换一张图也能套用。</p>}
            <div className="lc-recipe-list thin-scrollbar">
                {items.map((item) => {
                    const preset = COLOR_PRESETS.find((p) => p.id === item.settings.preset);
                    return (
                        <div key={item.id}>
                            <div>
                                <strong>{item.name}</strong>
                                <span>
                                    {preset?.name || "自定义"}
                                    {item.settings.lutId ? " + 胶片" : ""} · 曝光 {Math.round(item.settings.exposure)} · 色温 {Math.round(item.settings.temperature)}
                                </span>
                            </div>
                            <Button onClick={() => onApply(item.settings)}>套用</Button>
                            <Popconfirm title="删除本机配方？" description="不会改变已套用配方的草稿。" okText="删除" cancelText="取消" onConfirm={() => remove(item)} okButtonProps={{ danger: true }}>
                                <button type="button" aria-label={`删除配方 ${item.name}`} className="color-toolbar-icon">
                                    <Trash2 size={16} />
                                </button>
                            </Popconfirm>
                        </div>
                    );
                })}
            </div>
        </Modal>
    );
}
