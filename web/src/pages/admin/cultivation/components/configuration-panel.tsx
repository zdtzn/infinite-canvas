import { Button, Empty, Select, Spin, Switch } from "antd";
import { ArrowRight, ChevronLeft, ChevronRight, Eye, Pencil, ShieldCheck } from "lucide-react";
import { useState, type ReactNode } from "react";

import { cultivationRealmHero } from "@/features/cultivation/realm-hero";
import type { CultivationConfiguration, CultivationRealmConfig, CultivationStageConfig } from "@/services/server-api";
import { animationOptions, capabilityCategoryLabel, groupCapabilities, previewRealm, quotaLabel, rewards } from "../rule-tools";
import { LoadError, useAdminParams } from "./admin-tools";
import { CapabilityEditor, RealmEditor, RewardEditor, StageEditor } from "./rule-editors";

type Capability = CultivationConfiguration["capabilities"][number];
type Rule = { type: "reward" } | { type: "realm" | "quota"; realm: CultivationRealmConfig } |
    { type: "stage"; realm: CultivationRealmConfig; stage: CultivationStageConfig } |
    { type: "assign" | "toggle"; capability: Capability };
type Edit = (rule: Rule) => void;
const tabs = {
    rules: [["growth", "境界与阶段"], ["rewards", "修为奖励"]],
    capabilities: [["access", "能力分配"], ["quota", "额度与并发"], ["rewards", "修为奖励"]],
};

export function ConfigurationPanel({ section, config, error, retry }: {
    section: keyof typeof tabs; config?: CultivationConfiguration; error: boolean; retry: () => void;
}) {
    const { params, update } = useAdminParams();
    const [editing, setEditing] = useState<{ rule: Rule; initial: CultivationConfiguration }>();
    const options = tabs[section];
    const current = options.find(([key]) => key === params.get("tool"))?.[0] || options[0][0];
    if (error && !editing) return <LoadError retry={retry} text="未能读取配置，已暂停编辑" />;
    if (!config) return <div className="py-12 text-center"><Spin /></div>;
    const edit: Edit = (rule) => setEditing({ rule, initial: config });
    const close = () => setEditing(undefined);
    const { realms } = config;
    const idx = Math.max(0, realms.findIndex((r) => r.id === params.get("level")));
    const rule = editing?.rule;
    const initial = editing?.initial || config;
    const select = (level: string) => update({ level });
    return <div className="admin-rules">
        <div className="admin-setting-head">
            <nav className="admin-tabs" aria-label="配置分类">
                {options.map(([key, label]) => <button type="button" aria-pressed={current === key} key={key} onClick={() => update({ tool: key })}>{label}</button>)}
            </nav>
            <Button type="text" className="admin-jump" onClick={() => update({ tab: section === "rules" ? "capabilities" : "rules", tool: null }, true)}>
                {section === "rules" ? "能力与额度" : "成长规则"}<ArrowRight className="size-4" />
            </Button>
        </div>
        {current === "growth" && (realms[idx] ? <>
            <div className="admin-levels" aria-label="境界列表">
                {realms.map((realm, i) => <button key={realm.id} aria-pressed={i === idx} type="button" onClick={() => select(realm.id)} title={realm.name}>
                    <img alt="" src={cultivationRealmHero(realm.id).badgeSrc} decoding="async" /><span>{realm.name}{!realm.active && " · 停"}</span>
                </button>)}
            </div>
            <div className="admin-level-picker">
                <Button disabled={idx === 0} aria-label="上一个境界" onClick={() => select(realms[idx - 1].id)} icon={<ChevronLeft className="size-4" />} />
                <Select virtual={false} aria-label="选择境界" value={realms[idx].id} onChange={select} options={realms.map((r, i) =>
                    ({ value: r.id, label: `${i + 1} / ${realms.length}　${r.name}${r.active ? "" : "（停用）"}` }))} />
                <Button disabled={idx === realms.length - 1} aria-label="下一个境界" onClick={() => select(realms[idx + 1].id)} icon={<ChevronRight className="size-4" />} />
            </div>
            <Growth realm={realms[idx]} config={config} edit={edit} />
        </> : <Empty description="暂无境界配置" />)}
        {current === "access" && <Capabilities config={config} edit={edit} />}
        {current === "quota" && <section>
            <SectionTitle title="各境界默认额度" detail="每日额度用于其他服务，并发上限限制同时运行的任务数。个人单独设置优先。" />
            <div className="admin-quotas">
                {realms.map((realm) => <button key={realm.id} type="button" aria-label={`编辑 ${realm.name} 的额度与并发`}
                    onClick={() => edit({ type: "quota", realm })}>
                    <img src={cultivationRealmHero(realm.id).badgeSrc} alt="" />
                    <span><strong>{realm.name}</strong><small>{realm.active ? `${realm.stages.length} 阶段` : "已停用"}</small></span>
                    <span><small>每日额度</small><strong>{quotaLabel(realm.dailyLimit)}</strong></span>
                    <span><small>并发</small><strong>{realm.maxConcurrency} 个</strong></span>
                    <Pencil className="size-4 text-muted-foreground" />
                </button>)}
            </div>
        </section>}
        {current === "rewards" && <section>
            <SectionTitle title="成功出图奖励" detail="按实际成功张数结算，每张图片仅采用一种奖励。" action={
                <Button type="primary" icon={<Pencil className="size-4" />} onClick={() => edit({ type: "reward" })}>编辑奖励</Button>} />
            <div className="admin-rewards">
                {rewards.map(([key, label]) => <div key={key}>
                    <span>{label}</span><strong>{config.rewards[key]} <small>修为 / 张</small></strong>
                </div>)}
            </div>
            <p className="admin-note">局部重绘和扩图使用各自的奖励。其他图片按生成质量区分高清和普通。</p>
        </section>}
        {rule?.type === "stage" && <StageEditor config={initial} stage={rule.stage} realm={rule.realm} onClose={close} />}
        {(rule?.type === "realm" || rule?.type === "quota") && <RealmEditor realm={rule.realm} quotaOnly={rule.type === "quota"} onClose={close} />}
        {rule?.type === "reward" && <RewardEditor config={initial} onClose={close} />}
        {(rule?.type === "assign" || rule?.type === "toggle") &&
            <CapabilityEditor config={initial} capability={rule.capability} toggle={rule.type === "toggle"} onClose={close} />}
    </div>;
}

function SectionTitle({ title, detail, action }: { title: string; detail: string; action?: ReactNode }) {
    return <div className="admin-heading">
        <div><h2>{title}</h2><p>{detail}</p></div>{action}
    </div>;
}

function Growth({ config, realm, edit }: { config: CultivationConfiguration; realm: CultivationRealmConfig; edit: Edit }) {
    const hero = cultivationRealmHero(realm.id);
    const active = realm.stages.filter((stage) => stage.active);
    const last = config.realms.filter((r) => r.active).flatMap((r) => r.stages.filter((s) => s.active)).at(-1);
    return <>
        <section className="admin-growth">
            <img className="admin-landscape" src={hero.imageSrc} alt="" style={{ objectPosition: hero.imagePosition }} />
            <img className="admin-emblem" src={hero.badgeSrc} alt="" />
            <div className="admin-level-meta">
                <h2>{realm.name} <span>{realm.active ? `已启用 ${active.length} / ${realm.stages.length} 阶段` : "已停用"}</span></h2>
                <p>其他服务 {realm.dailyLimit === null ? "不限次" : realm.dailyLimit + " 次 / 日"}　·　并发 {realm.maxConcurrency} 个
                    <span>　·　{animationOptions.find((o) => o.value === realm.animationPreset)?.label || "默认反馈"}</span></p>
            </div>
            <div className="admin-growth-actions">
                <Button icon={<Eye className="size-4" />} onClick={() => previewRealm(realm)}>预览突破</Button>
                <Button type="primary" icon={<Pencil className="size-4" />} onClick={() => edit({ type: "realm", realm })}>编辑境界</Button>
            </div>
        </section>
        <SectionTitle title="阶段与升级门槛" detail="选择阶段可修改所需修为、启用状态和已分配的能力。" />
        <div className="admin-stages">
            {realm.stages.map((stage) => {
                const allowed = config.capabilities.filter((cap) => stage.capabilities.includes(cap.key) && cap.active);
                const max = last?.id === stage.id;
                const count = Math.ceil(stage.requiredXp / config.rewards["xp.standard"]);
                return <button key={stage.id} type="button" aria-label={`编辑 ${realm.name} ${stage.name}`}
                    onClick={() => edit({ type: "stage", realm, stage })}>
                    <span><strong>{stage.name}</strong><small>{stage.active && realm.active ? "已启用" : "已停用"}</small></span>
                    <span><strong>{max ? "最高阶段" : `${stage.requiredXp.toLocaleString()} 修为`}</strong>
                        <small>{max ? "无需升级" : Number.isFinite(count) ? `约 ${count} 张普通图` : "普通图无奖励"}</small></span>
                    <span><strong>已开放 {stage.active && realm.active ? allowed.length : 0} 项</strong>
                        <small title={allowed.map((c) => c.label).join("、")}>{allowed.map((c) => c.label).join("、") || "暂无已开放能力"}</small></span>
                    <Pencil className="size-4 text-muted-foreground" />
                </button>;
            })}
        </div>
    </>;
}

function Capabilities({ config, edit }: { config: CultivationConfiguration; edit: Edit }) {
    const stages = config.realms.flatMap((realm) => realm.stages);
    const enabled = config.capabilities.filter((item) => item.active).length;
    return <section>
        <SectionTitle title={`全局已开启 ${enabled} / ${config.capabilities.length} 项`} detail="先设置全局开关，再给需要的阶段分配。关闭开关会保留各阶段的勾选。" />
        <div className="admin-cap-groups">
            {groupCapabilities(config.capabilities).sort(([a], [b]) => b.localeCompare(a)).map(([category, items]) => <section key={category}>
                <h3><ShieldCheck className="size-4" />{capabilityCategoryLabel(category)}</h3>
                {items.map((item) => {
                    const assigned = stages.filter((s) => s.capabilities.includes(item.key)).length;
                    return <div className="admin-capability" key={item.key}>
                        <div>
                            <strong>{item.label}</strong>
                            <Switch aria-label={`${item.active ? "关闭" : "启用"} ${item.label}`} checked={item.active} onChange={() => edit({ type: "toggle", capability: item })} />
                        </div>
                        <div>
                            <span>{item.active ? "已开启" : "已关闭"} · 已分配 {assigned} / {stages.length} 阶段</span>
                            <Button type="text" aria-label={`分配 ${item.label} 的阶段`} onClick={() => edit({ type: "assign", capability: item })}>分配阶段<ChevronRight className="size-4" /></Button>
                        </div>
                    </div>;
                })}
                {category === "feature" && <p className="admin-note">创作工具还需模型和渠道支持。分配仅保存能力标记。</p>}
            </section>)}
        </div>
    </section>;
}
