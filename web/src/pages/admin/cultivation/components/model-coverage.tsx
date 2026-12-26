import { Button, Tag } from "antd";
import { modelPreflight, selectableModelsByCapability, useConfigStore, useEffectiveConfig } from "@/stores/use-config-store";

const pages = [
    ["image", "图像", "丹青台、画布生图"],
    ["video", "视频", "流光阁、画布视频"],
    ["text", "文本", "问道台、画布对话"],
    ["audio", "音频", "画布音频"],
] as const;

export function ModelCoverage() {
    const config = useEffectiveConfig();
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    return <section className="cultivation-admin-panel">
        <div className="cultivation-admin-panel-header">
            <div><h2>模型配置预检</h2><p>基于当前加载的渠道和凭据检查。上游可用性请结合下方运行记录判断。</p></div>
            <Button onClick={() => openConfigDialog(false, "channels")}>配置渠道</Button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {pages.map(([type, title, tools]) => {
                const models = selectableModelsByCapability(config, type);
                const ready = models.filter((id) => !modelPreflight(config, id, type)).length;
                return <div key={type} className="rounded-xl border border-current/10 p-3 text-sm">
                    <strong>{title}</strong> <Tag color={ready && ready === models.length ? "success" : "warning"}>{ready} / {models.length} 匹配</Tag>
                    <p className="mt-2">{tools}</p>
                    <p className="mt-1 text-xs opacity-75">{!models.length ? "尚未配置对应模型" : ready < models.length ? `${models.length - ready} 个模型缺少地址或凭据` : "配置匹配"}</p>
                </div>;
            })}
        </div>
    </section>;
}
