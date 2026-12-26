import { previewCultivationBreakthrough } from "@/features/cultivation/breakthrough-overlay";
import { cultivationStageLabel } from "@/features/cultivation/utils";
import type { CultivationConfiguration, CultivationRealmConfig } from "@/services/server-api";

export const iconOptions = [
    ["Aperture", "光圈"],
    ["Sparkles", "星芒"],
    ["CircleDot", "圆点"],
    ["Diamond", "菱形"],
    ["Gauge", "刻度"],
    ["Hexagon", "六边形"],
    ["Infinity", "无限"],
    ["Orbit", "轨道"],
    ["Shield", "护盾"],
    ["Crown", "冠冕"],
    ["Star", "星形"],
    ["Sun", "日曜"],
    ["Waves", "波纹"],
] as const;

export const animationOptions = [
    { value: "minimal-line", label: "简洁位移" },
    { value: "soft-flare", label: "柔和强调" },
    { value: "digital-ring", label: "数字环" },
];

export const rewards = [
    ["xp.standard", "普通生成"], ["xp.hd", "高清生成"], ["xp.inpaint", "局部重绘"], ["xp.outpaint", "扩图"],
] as const;

export function previewRealm(realm: CultivationRealmConfig, name = realm.name, animationPreset = realm.animationPreset) {
    const stages = realm.stages.filter((stage) => stage.active);
    previewCultivationBreakthrough({
        fromStageName: stages.length < 2 ? "上一阶段" : cultivationStageLabel(name, stages[0].name),
        toStageName: cultivationStageLabel(name, (stages[1] || stages[0])?.name || name),
        animationPreset,
    });
}

export const quotaLabel = (value: number | null) => value === null ? "不限次" : value.toLocaleString() + " 次";

export function capabilityCategoryLabel(category: string) {
    return ({ generation: "生成控制", model: "模型权限", feature: "创作工具" } as Record<string, string>)[category] || category;
}

export function groupCapabilities(capabilities: CultivationConfiguration["capabilities"]) {
    const groups = new Map<string, CultivationConfiguration["capabilities"]>();
    for (const capability of capabilities) groups.set(capability.category, [...(groups.get(capability.category) || []), capability]);
    return Array.from(groups.entries());
}
