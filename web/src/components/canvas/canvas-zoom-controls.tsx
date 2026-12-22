import { Compass, Focus } from "lucide-react";
import { Button, Tooltip } from "antd";

import { canvasThemes } from "@/lib/canvas-theme";
import { MIN_CANVAS_SCALE } from "@/types/canvas";
import { useThemeStore } from "@/stores/use-theme-store";

type CanvasZoomControlsProps = {
    scale: number;
    onScaleChange: (scale: number) => void;
    onReset: () => void;
    isMiniMapOpen: boolean;
    onToggleMiniMap: () => void;
};

export function CanvasZoomControls({ scale, onScaleChange, onReset, isMiniMapOpen, onToggleMiniMap }: CanvasZoomControlsProps) {
    const colorTheme = useThemeStore((state) => state.theme);
    const theme = canvasThemes[colorTheme];
    const activeStyle = { background: theme.toolbar.activeBg, color: theme.toolbar.activeText };

    return (
        <div className="@container/canvas-zoom pointer-events-none absolute bottom-24 left-4 right-4 z-50" onMouseDown={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()}>
            <div
                className="canvas-liquid-glass canvas-liquid-glass-surface canvas-animate-blur-fade-up pointer-events-auto flex h-14 w-fit items-center gap-1 rounded-xl px-2 @min-[1000px]/canvas-zoom:translate-y-[76px]"
                style={{ color: theme.toolbar.item, animationDelay: "360ms" }}
            >
                <Tooltip title={isMiniMapOpen ? "关闭小地图" : "打开小地图"}>
                    <Button
                        type="text"
                        className="!h-11 !w-11 !min-w-11 !p-0 @min-[640px]/canvas-zoom:!h-8 @min-[640px]/canvas-zoom:!w-8 @min-[640px]/canvas-zoom:!min-w-8"
                        style={isMiniMapOpen ? activeStyle : { color: theme.toolbar.item }}
                        icon={<Compass className="size-4" />}
                        onClick={onToggleMiniMap}
                        aria-label={isMiniMapOpen ? "关闭小地图" : "打开小地图"}
                    />
                </Tooltip>
                <Tooltip title="重置视图">
                    <Button
                        type="text"
                        className="!h-11 !w-11 !min-w-11 !p-0 @min-[640px]/canvas-zoom:!h-8 @min-[640px]/canvas-zoom:!w-8 @min-[640px]/canvas-zoom:!min-w-8"
                        style={{ color: theme.toolbar.item }}
                        icon={<Focus className="size-4" />}
                        onClick={onReset}
                        aria-label="重置视图"
                    />
                </Tooltip>
                <Tooltip title="放大/缩小画布">
                    <input
                        type="range"
                        min={MIN_CANVAS_SCALE * 100}
                        max="500"
                        step="1"
                        value={Math.round(scale * 100)}
                        className="hidden w-24 @min-[640px]/canvas-zoom:block"
                        style={{ accentColor: theme.node.activeStroke }}
                        onChange={(event) => onScaleChange(Number(event.target.value) / 100)}
                        aria-label="放大/缩小画布"
                    />
                </Tooltip>
                <span className="w-10 text-right text-xs tabular-nums" style={{ color: theme.node.muted }}>
                    {Math.round(scale * 100)}%
                </span>
            </div>
        </div>
    );
}
