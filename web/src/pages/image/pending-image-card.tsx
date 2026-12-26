import { Button } from "antd";
import { LoaderCircle } from "lucide-react";
import { useState, type ReactNode } from "react";

import { ImperialSeal } from "@/features/cultivation/imperial-seal";
import { IMAGE_RECONNECT_NOTICE, imageGenerationProgressLabel } from "@/lib/image-generation-progress";
import type { GenerationResult } from "@/services/image-generation-runtime";

export function PendingImageCard({ result, onCancel, effect, references = 0 }: {
    result: GenerationResult;
    onCancel: () => void;
    effect?: ReactNode;
    references?: number;
}) {
    const [failedPreviewUrl, setFailedPreviewUrl] = useState<string>();
    const preview = result.progress?.previewImage;
    const previewUrl = preview?.recoveryUrl || preview?.dataUrl;
    const showPreview = !!previewUrl && previewUrl !== failedPreviewUrl;
    if (effect && !showPreview && !result.cancelError) {
        return (
            <div className="@container/pending relative flex aspect-square flex-col items-center justify-center overflow-hidden rounded-lg border border-[#866936] bg-[#08090d] text-center text-[#fff3db]">
                <img src="/images/ref/danqing-results-cosmos.webp" alt="" className="pointer-events-none absolute inset-0 size-full object-cover object-[50%_60%] opacity-65" />
                {effect}
                <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_50%_45%_at_center,#050613f2_3%,#090916ad_46%,transparent_80%)]" />
                <div className="relative flex flex-col items-center gap-1 @min-[380px]/pending:gap-2">
                    <ImperialSeal decorative className="size-11 drop-shadow-[0_0_18px_#e4b85c55] @min-[380px]/pending:size-16" />
                    <span role="status" className="font-serif text-xl font-semibold tracking-[.14em] @min-[380px]/pending:text-3xl">{imageGenerationProgressLabel(result.progress)}</span>
                    <span className="text-xs text-[#ede9e0] @min-[380px]/pending:text-sm">{references ? `已送出 ${references} 张参考图` : "任务已受理"}</span>
                </div>
                <div className="absolute bottom-[6%]">
                    <Button onClick={onCancel} style={{ minHeight: 40, color: "#fff", background: "#11111bdb", borderColor: "#ffffff59" }}>取消这张</Button>
                </div>
            </div>
        );
    }
    return (
        <div className={showPreview ? "overflow-hidden rounded-lg border border-stone-200 bg-stone-50 dark:border-stone-800 dark:bg-stone-900" : "relative aspect-square overflow-hidden rounded-lg border border-dashed border-stone-300 bg-stone-50 dark:border-stone-700 dark:bg-stone-900"}>
            {showPreview ? (
                <img src={previewUrl} onError={() => setFailedPreviewUrl(previewUrl)} alt="生成预览" className="aspect-square w-full object-contain" loading="eager" decoding="async" fetchPriority="high" />
            ) : (
                <div
                    className="absolute inset-0 opacity-60"
                    style={{
                        backgroundImage: "radial-gradient(circle, rgba(120,113,108,0.35) 1.4px, transparent 1.6px)",
                        backgroundSize: "16px 16px",
                    }}
                />
            )}
            <div className={`${showPreview ? "border-t border-stone-200 dark:border-stone-800" : "absolute inset-0"} flex flex-col items-center justify-center gap-3 p-4 text-center text-sm text-stone-500 dark:text-stone-400`}>
                <LoaderCircle className={`${showPreview ? "size-4" : "size-6"} motion-safe:animate-spin`} />
                <span role="status">{result.cancelRequested ? "正在取消…" : imageGenerationProgressLabel(result.progress, result.startedAt ? "生成中" : "排队中")}</span>
                {result.progress?.reconnecting ? <p role="status" className="text-xs">{IMAGE_RECONNECT_NOTICE}</p> : null}
                {result.cancelError ? (
                    <details className="w-full min-w-0 text-xs">
                        <summary className="min-h-11 cursor-pointer py-1">
                            <span role="alert" className="text-red-500">取消未成功，任务仍在继续，请稍后重试</span>
                            <span className="ml-1">查看详情</span>
                        </summary>
                        <p className="max-h-24 overflow-y-auto break-words whitespace-pre-wrap text-left">{result.cancelError}</p>
                    </details>
                ) : null}
                <Button onClick={onCancel} disabled={result.cancelRequested}>
                    {result.cancelRequested ? "正在取消" : "取消这张"}
                </Button>
            </div>
        </div>
    );
}
