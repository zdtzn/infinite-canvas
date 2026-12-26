import { memo, useState } from "react";
import { ChartNoAxesColumn, ChevronDown, WandSparkles } from "lucide-react";
import { useCopyText } from "@/hooks/use-copy-text";
import type { PreviewStats } from "./preview-sample";

export const PreviewScopes = memo(function PreviewScopes({ stats, disabled, onApply }: { stats: PreviewStats; disabled: boolean; onApply: () => void }) {
    const copy = useCopyText();
    const [expanded, setExpanded] = useState(() => typeof window === "undefined" || window.matchMedia("(min-width: 1024px)").matches);
    const colors = stats?.analysis.palette.colors.filter((c) => c.weight > 0) || [];
    return (
        <section className="lc-scopes" aria-label="调色结果分析">
            <header>
                <h3>
                    <button type="button" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
                        {!expanded && <ChartNoAxesColumn size={15} />}
                        直方图 <small>调整后</small>
                        <ChevronDown size={14} />
                    </button>
                </h3>
                <button type="button" className="lc-auto" disabled={disabled} onClick={onApply} title="根据原图明暗和色偏在本地校正，可撤销">
                    <WandSparkles size={14} />
                    自动校正
                </button>
            </header>
            <div hidden={!expanded}>
                <div className="lc-histogram">
                    {stats ? (
                        <svg viewBox="0 0 127 60" role="img" aria-label="调色后红绿蓝通道直方图" preserveAspectRatio="none">
                            {stats.paths.map((path, i) => (
                                <path key={i} d={path} fill={["#fe7261", "#56ce9a", "#609af5"][i]} />
                            ))}
                        </svg>
                    ) : (
                        <span>{disabled ? "正在读取画面…" : "无可见采样"}</span>
                    )}
                </div>
                <div className="lc-meter" title="按调整后的预览采样估算。三个通道均不高于 3 或不低于 252 的像素占比。">
                    <span>近黑 {stats ? `${stats.dark}%` : "—"}</span>
                    <div aria-label="点击复制调整后的色值">
                        {colors.map(({ hex }, index) => (
                            <button type="button" key={index} style={{ background: hex }} aria-label={`复制调整后色值 ${hex}`} title={`复制 ${hex}`} onClick={() => copy(hex, `已复制 ${hex}`)} />
                        ))}
                    </div>
                    <span>近白 {stats ? `${stats.bright}%` : "—"}</span>
                </div>
            </div>
        </section>
    );
});
