import { useEffect, useState } from "react";
import { resolveImageUrl } from "@/services/image-storage";
import type { WorkRecipe } from "@/lib/work-recipe";

function ReferenceTile({ reference, index }: { reference: WorkRecipe["references"][number]; index: number }) {
    const { storageKey, thumbnailKey, alias, name } = reference;
    const [url, setUrl] = useState("");
    const [original, setOriginal] = useState(false);
    const key = (!original && thumbnailKey) || storageKey;
    useEffect(() => {
        let active = true;
        setUrl("");
        if (key) void resolveImageUrl(key).then(src => { if (active) setUrl(src); }).catch(() => {});
        return () => { active = false; };
    }, [key]);
    return (
        <li className="min-w-0" title={alias || name}>
            <div className="relative flex aspect-square items-center justify-center overflow-hidden rounded-md border bg-black/5">
                {url ? <img src={url} className="size-full object-cover" alt={`图片${index + 1} ${alias || name}`} loading="lazy"
                    onError={() => { setUrl(""); setOriginal(true); }} /> : <span className="text-xs opacity-75">待补</span>}
                <span className="absolute top-0 left-0 rounded-br bg-black/70 px-1.5 text-[11px] text-white">{index + 1}</span>
            </div>
            <div className="mt-1 truncate text-center text-xs opacity-75">{alias || name}</div>
        </li>
    );
}

export function ImageRecipePreview({ work }: { work: WorkRecipe }) {
    const { config, references, prompt } = work;
    return (
        <div className="min-w-0 space-y-2 text-sm">
            {config && <p className="text-xs break-all opacity-75">{[config.imageModel.split("::").at(-1), config.size, config.imageQuality, `${config.count} 张`].filter(Boolean).join(" · ")}</p>}
            <p className="max-h-32 overflow-auto rounded-md bg-black/5 p-2.5 leading-6 break-words whitespace-pre-wrap dark:bg-white/5">{prompt || "这个版本没有记录提示词"}</p>
            {references.length ? (
                <>
                    <p className="text-xs opacity-70">参考图 {references.length} 张 · 按提交顺序</p>
                    <ol className="grid grid-cols-[repeat(auto-fill,minmax(56px,1fr))] gap-2">
                        {references.map((reference, i) => <ReferenceTile key={`${reference.id}:${reference.storageKey}`} reference={reference} index={i} />)}
                    </ol>
                </>
            ) : <p className="text-xs opacity-65">没有记录参考图</p>}
            {work.hasMask && <p className="text-xs text-amber-700 dark:text-amber-300">原作含局部编辑。起稿仅带入提示词和参考图，选区需重新标注。</p>}
        </div>
    );
}
