import { App } from "antd";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { assignAliases, cleanRecipeConfig, type ImageRecipe, type RecipeConfig } from "@/lib/image-recipe";
import { missingImageReferenceNumbers } from "@/lib/image-reference-prompt";
import { getImageGenerationSnapshot } from "@/services/image-generation-runtime";
import { clearDraftReload, loadTabDraft, readRecipe, saveRecipe, serializeRecipe, stageDraftReload, type StoredRecipe } from "@/services/image-recipes";
import { resolveImageUrl } from "@/services/image-storage";
import { resolveImageModelSettings } from "@/stores/image-model-settings";
import { selectableModelsByCapability, useConfigStore, type AiConfig } from "@/stores/use-config-store";

const blank: ImageRecipe = { prompt: "", references: [], review: {} };
type State = { recipe: ImageRecipe; config: RecipeConfig };
type SaveState = "读取草稿中…" | "已恢复本机草稿" | "草稿保存在本机" | "正在保存…" | "草稿已存本机" | "本机保存失败" | "读取失败，原稿保留";

export function useImageDraft(owner: string, config: AiConfig) {
    const { message } = App.useApp();
    const [recipe, setRecipe] = useState(blank);
    const [backup, setBackup] = useState<State>();
    const [status, setStatus] = useState<SaveState>("读取草稿中…");
    const [attempt, setAttempt] = useState(0);
    const [key, setKey] = useState("");
    const [submitted, setSubmitted] = useState<{ recipe: ImageRecipe; settings?: string }>();
    const current = useRef({ recipe, config });
    const pending = useRef<StoredRecipe | undefined>(undefined);
    const unsaved = useRef<StoredRecipe | undefined>(undefined);
    const revision = useRef(0);
    const last = useRef<{ recipe: ImageRecipe; settings: string; sent: boolean } | undefined>(undefined);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const ready = status !== "读取草稿中…";

    useLayoutEffect(() => { current.current = { recipe, config }; }, [recipe, config]);

    const restoreConfig = useCallback((input: RecipeConfig) => {
        const base = current.current.config;
        const available = selectableModelsByCapability(base, "image");
        const model = available.includes(input.imageModel) ? input.imageModel : base.imageModel;
        if (input.imageModel && input.imageModel !== model) message.warning("原模型已不可用，已保留当前模型，请核对参数");
        const restored = resolveImageModelSettings({ ...base, ...input, model, imageModel: model }, model, 10).config;
        const { updateConfig } = useConfigStore.getState();
        for (const field of ["imageModel", "quality", "imageQuality", "imageOutputFormat", "size", "count", "background"] as const) {
            if ((field === "background" || restored[field]) && restored[field] !== base[field]) updateConfig(field, restored[field]);
        }
    }, [message]);

    const remember = useCallback(() => {
        const { recipe, config } = current.current;
        setBackup({ recipe, config: cleanRecipeConfig(config) });
    }, []);

    const replace = useCallback((next: ImageRecipe, settings?: RecipeConfig) => {
        remember();
        setRecipe({ ...next, references: assignAliases(next.references) });
        if (settings) restoreConfig(settings);
    }, [remember, restoreConfig]);

    useEffect(() => {
        let active = true;
        if (!owner) return;
        void loadTabDraft(owner).then(async ({ key, data, unsaved: interrupted }) => {
            const job = getImageGenerationSnapshot();
            const initial = data ? await readRecipe(data, resolveImageUrl) : job
                ? { prompt: job.prompt, references: assignAliases(job.references), review: {} }
                : blank;
            if (!active) return;
            if (data && (data.prompt || data.references.length)) restoreConfig(data.config);
            if (attempt) remember();
            setRecipe(initial);
            setSubmitted((data ? data.submitted : job) ? { recipe: initial, settings: data && JSON.stringify(data.config) } : undefined);
            if (interrupted && data) {
                pending.current = data;
                unsaved.current = data;
                setStatus("本机保存失败");
            } else setStatus(data && (data.prompt || data.references.length) ? "已恢复本机草稿" : "草稿保存在本机");
            setKey(key);
        }).catch(() => { if (active) setStatus("读取失败，原稿保留"); });
        return () => { active = false; };
    }, [owner, attempt, remember, restoreConfig]);

    const flush = useCallback(() => {
        clearTimeout(timer.current);
        const data = pending.current;
        if (!data || !key) return;
        pending.current = undefined;
        const version = revision.current;
        void saveRecipe(key, data).then(() => {
            clearDraftReload(key, data);
            if (version !== revision.current) return;
            unsaved.current = undefined;
            setStatus("草稿已存本机");
        }).catch(() => {
            if (version !== revision.current) return;
            pending.current = data;
            setStatus("本机保存失败");
        });
    }, [key]);

    useLayoutEffect(() => {
        if (!key) return;
        const settings = JSON.stringify(cleanRecipeConfig(config));
        const previous = last.current;
        const sent = submitted?.recipe === recipe && (!submitted.settings || submitted.settings === settings);
        const snapshot = { recipe, settings, sent };
        last.current = snapshot;
        if (!previous || previous.recipe === recipe && previous.settings === settings && previous.sent === sent) return;
        revision.current++;
        pending.current = serializeRecipe(recipe, config, sent);
        unsaved.current = pending.current;
        setStatus("正在保存…");
        clearTimeout(timer.current);
        if (previous.recipe.references !== recipe.references || !recipe.prompt || !previous.recipe.prompt || previous.sent !== sent) flush();
        else timer.current = setTimeout(flush, 160);
    }, [recipe, config, key, submitted, flush]);

    useLayoutEffect(() => {
        if (!key) return;
        const stage = () => !unsaved.current || stageDraftReload(key, unsaved.current);
        const protect = (event: BeforeUnloadEvent) => {
            if (stage()) return;
            event.preventDefault();
            event.returnValue = true;
        };
        const onHide = () => { stage(); flush(); };
        const onVisibility = () => { if (document.hidden) onHide(); };
        window.addEventListener("beforeunload", protect);
        window.addEventListener("pagehide", onHide);
        document.addEventListener("visibilitychange", onVisibility);
        return () => {
            window.removeEventListener("beforeunload", protect);
            window.removeEventListener("pagehide", onHide);
            document.removeEventListener("visibilitychange", onVisibility);
            onHide();
        };
    }, [flush, key]);

    const setPrompt = useCallback((prompt: string) => setRecipe((value) => {
        if (!Object.keys(value.review).length) return { ...value, prompt };
        const mentioned = missingImageReferenceNumbers(prompt, 0);
        const review = Object.fromEntries(Object.entries(value.review).filter(([number]) => mentioned.includes(Number(number))));
        return { ...value, prompt, review };
    }), []);

    const undo = () => {
        if (!backup) return;
        setRecipe(backup.recipe);
        restoreConfig(backup.config);
        setBackup(undefined);
    };
    const retry = () => {
        if (key) flush();
        else {
            setStatus("读取草稿中…");
            setAttempt((value) => value + 1);
        }
    };
    return { recipe, setRecipe, setPrompt, replace, remember, undo: backup && undo, ready, key, status, retry, markSubmitted: () => setSubmitted({ recipe, settings: JSON.stringify(cleanRecipeConfig(config)) }) };
}
