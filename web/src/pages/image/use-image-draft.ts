import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { applyDraftSettings, assignAliases, cleanRecipeConfig, type ImageRecipe, type RecipeConfig } from "@/lib/image-recipe";
import { missingImageReferenceNumbers } from "@/lib/image-reference-prompt";
import { getImageGenerationSnapshot } from "@/services/image-generation-runtime";
import { clearDraftReload, loadTabDraft, readRecipe, saveRecipe, serializeRecipe, stageDraftReload, type StoredRecipe } from "@/services/image-recipes";
import { resolveImageUrl } from "@/services/image-storage";
import { generationPreferencesFromConfig, useConfigStore, type AiConfig } from "@/stores/use-config-store";
import { useWorkbenchAgentStore } from "@/stores/use-workbench-agent-store";

const blank: ImageRecipe = { prompt: "", references: [], review: {} };
type State = { recipe: ImageRecipe; config: RecipeConfig };
type SaveState = "读取草稿中…" | "已恢复本机草稿" | "草稿保存在本机" | "正在保存…" | "草稿已存本机" | "本机保存失败" | "读取失败，原稿保留";

export function useImageDraft(owner: string, defaults: AiConfig) {
    const [pinned, setPinned] = useState<RecipeConfig>();
    const config = useMemo(() => applyDraftSettings(defaults, pinned), [defaults, pinned]);
    const fields = useMemo(() => {
        // While channels load, the bundled demo model is a placeholder, not a user selection.
        const { imageModel } = generationPreferencesFromConfig(config, true);
        return { ...cleanRecipeConfig(config), model: imageModel, imageModel };
    }, [config]);
    const [recipe, setRecipe] = useState(blank);
    const [backup, setBackup] = useState<State>();
    const [status, setStatus] = useState<SaveState>("读取草稿中…");
    const [attempt, setAttempt] = useState(0);
    const [key, setKey] = useState("");
    const [submitted, setSubmitted] = useState<{ recipe: ImageRecipe; settings?: string }>();
    const current = useRef<State>({ recipe, config: fields });
    const pending = useRef<StoredRecipe | undefined>(undefined);
    const unsaved = useRef<StoredRecipe | undefined>(undefined);
    const revision = useRef(0);
    const last = useRef<{ recipe: ImageRecipe; settings: string; sent: boolean } | undefined>(undefined);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const ready = status !== "读取草稿中…";

    useLayoutEffect(() => { current.current = { recipe, config: fields }; }, [recipe, fields]);

    useLayoutEffect(() => {
        if (!owner || !pinned) return;
        // The site tool must see the same count as the user. No prompt or reference data is shared.
        const active = { owner, settings: pinned };
        useWorkbenchAgentStore.setState({ activeImageSettings: active });
        return () => {
            if (useWorkbenchAgentStore.getState().activeImageSettings === active) {
                useWorkbenchAgentStore.setState({ activeImageSettings: null });
            }
        };
    }, [owner, pinned]);

    const adoptAccountSettings = useCallback(() => setPinned(undefined), []);
    const updateConfig = useCallback(<K extends keyof AiConfig>(key: K, value: AiConfig[K]) => {
        // Only explicit edits update the account preference. Loading a local recipe never writes it to the cloud.
        useConfigStore.getState().updateConfig(key, value);
        setPinned((settings) => settings && Object.hasOwn(settings, key) ? { ...settings, [key]: value } : settings);
    }, []);

    const remember = useCallback(() => setBackup(current.current), []);

    const replace = useCallback((next: ImageRecipe, settings?: RecipeConfig) => {
        remember();
        setRecipe({ ...next, references: assignAliases(next.references) });
        if (settings) setPinned(cleanRecipeConfig(settings));
    }, [remember]);

    useEffect(() => {
        let active = true;
        if (!owner) return;
        void loadTabDraft(owner, true).then(async ({ key, data, unsaved: interrupted }) => {
            const job = getImageGenerationSnapshot();
            const initial = data ? await readRecipe(data, resolveImageUrl) : job
                ? { prompt: job.prompt, references: assignAliases(job.references), review: {} }
                : blank;
            if (!active) return;
            if (attempt) remember();
            const settings = data ? data.config : job?.snapshot && {
                ...cleanRecipeConfig(job.snapshot.config), count: String(job.results.length || 1),
            };
            setPinned(settings && (initial.prompt || initial.references.length) ? cleanRecipeConfig(settings) : undefined);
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
    }, [owner, attempt, remember]);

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
        const active = Boolean(recipe.prompt || recipe.references.length);
        if (active && (!pinned || (!pinned.imageModel && fields.imageModel))) setPinned(fields);
        if (!active && pinned) setPinned(undefined);
        const settings = JSON.stringify(fields);
        const previous = last.current;
        const sent = submitted?.recipe === recipe && (!submitted.settings || submitted.settings === settings);
        const snapshot = { recipe, settings, sent };
        last.current = snapshot;
        if (!previous || previous.recipe === recipe && previous.settings === settings && previous.sent === sent) return;
        revision.current++;
        pending.current = serializeRecipe(recipe, fields, sent);
        unsaved.current = pending.current;
        setStatus("正在保存…");
        clearTimeout(timer.current);
        if (previous.recipe.references !== recipe.references || !recipe.prompt || !previous.recipe.prompt || previous.sent !== sent) flush();
        else timer.current = setTimeout(flush, 160);
    }, [recipe, fields, key, submitted, flush, pinned]);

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
        setPinned(backup.config);
        setBackup(undefined);
    };
    const retry = () => {
        if (key) flush();
        else {
            setStatus("读取草稿中…");
            setAttempt((value) => value + 1);
        }
    };
    return { recipe, config, updateConfig, adoptAccountSettings, setRecipe, setPrompt, replace, remember, undo: backup && undo, ready, key, status, retry, markSubmitted: () => setSubmitted({ recipe, settings: JSON.stringify(fields) }) };
}
