import { App, Modal } from "antd";
import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ImageRecipePreview } from "@/components/image-recipe-preview";
import { PUBLIC_MODE } from "@/constant/runtime-config";
import { readRecipe } from "@/services/image-recipes";
import { resolveImageUrl } from "@/services/image-storage";
import { takeTransfer } from "@/services/work-transfer";
import { useUserStore } from "@/stores/use-user-store";
import type { ImageRecipe, RecipeConfig } from "@/lib/image-recipe";
import type { WorkRecipe } from "@/lib/work-recipe";

export function useWorkTransfer(owner: string, ready: boolean, adoptText: (text: string) => void, apply: (recipe: ImageRecipe, config?: RecipeConfig) => void) {
    const { message } = App.useApp();
    const location = useLocation();
    const navigate = useNavigate();
    const consumed = useRef("");
    const [preview, setPreview] = useState<Extract<ReturnType<typeof takeTransfer>, { kind: "recipe" }>>();
    const [loading, setLoading] = useState(false);
    const active = useRef(false);
    useEffect(() => {
        active.current = true;
        return () => { active.current = false; };
    }, [owner]);

    useEffect(() => {
        if (!ready || !location.state?.workTransfer || consumed.current === location.key) return;
        consumed.current = location.key;
        const value = takeTransfer(owner, location.state);
        const { workTransfer: _ticket, ...rest } = location.state;
        navigate(`${location.pathname}${location.search}${location.hash}`, { replace: true, state: rest });
        if (!value) message.info("起稿内容已过期或账号已切换，当前草稿已保留");
        else if (value.kind === "excerpt") adoptText(value.prompt);
        else setPreview(value);
    }, [adoptText, location, message, navigate, owner, ready]);

    async function accept() {
        if (!preview || loading) return;
        const { work } = preview;
        setLoading(true);
        try {
            const next = await readRecipe({ ...work, review: [] }, resolveImageUrl);
            if (!active.current || (PUBLIC_MODE && useUserStore.getState().user?.id !== owner)) return;
            apply(next, work.config);
            setPreview(undefined);
            message.success("已带入配方，可撤销。核对后再生成");
        } catch {
            message.error("配方暂时无法读取，当前草稿已保留");
        } finally {
            setLoading(false);
        }
    }

    const dialog = preview && (
        <Modal open title={`沿用${preview.source}配方 · ${preview.work.version}`} okText="带入草稿" cancelText="保留当前草稿"
            onOk={accept} onCancel={() => { if (!loading) setPreview(undefined); }} confirmLoading={loading}
            cancelButtonProps={{ disabled: loading }} width={520} centered>
            <div className="max-h-[60svh] space-y-3 overflow-auto">
                <p className="leading-6">将替换当前提示词和参考组，可撤销。不会自动生成或扣费。缺失的图片会保留原位，补齐后再提交。</p>
                <ImageRecipePreview work={preview.work} />
            </div>
        </Modal>
    );
    const previewStar = ready ? (work: WorkRecipe) => setPreview({ kind: "recipe", work, source: "星标作品" }) : undefined;
    return { dialog, previewStar };
}
