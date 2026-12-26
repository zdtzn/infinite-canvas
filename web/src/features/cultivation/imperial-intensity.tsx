import { Segmented } from "antd";
import { useImperialMode } from "./imperial-mode";
import type { ImperialEffects } from "./imperial-events";

export function ImperialIntensity() {
    const { intensity, setImperialIntensity, isImperialMode, reducedMotion } = useImperialMode();
    return (
        <div className="imperial-intensity">
            <div className="mb-2 text-sm font-medium">动效强度</div>
            <Segmented<ImperialEffects>
                block
                aria-label="动效强度"
                value={intensity}
                onChange={setImperialIntensity}
                options={[
                    { label: "盛典", value: "full" },
                    { label: "日常", value: "daily" },
                    { label: "静默", value: "silent" },
                ]}
            />
            <p className="mt-2 text-xs leading-5 opacity-80" role="status">
                {reducedMotion
                    ? "系统已减少动态效果，当前使用静默。"
                    : !isImperialMode
                      ? "打开帝境外观后生效，身份与额度不变。"
                      : intensity === "full"
                        ? "晋升斗帝时播放一次完整登临，可在命宫重温。每天首次进入播放帝印归位，生成时星环持续运转。"
                        : intensity === "daily"
                          ? "每日首次进入仅显示短版帝印，生成时保留轻量星环。可在命宫重温登临。"
                          : "保留身份与任务状态，关闭专属动效。"}
            </p>
        </div>
    );
}
