import { useMutation, useQueryClient } from "@tanstack/react-query";
import { App, Button, Checkbox, Drawer, Form, Input, Select, Switch } from "antd";
import { Eye } from "lucide-react";
import { useState, type ReactNode } from "react";

import { RealmIcon } from "@/features/cultivation/realm-icon";
import { cultivationAccentColor, cultivationStageLabel } from "@/features/cultivation/utils";
import { fetchCultivationConfiguration, ServerRequestError, updateCultivationCapability, updateCultivationRealm, updateCultivationRewards, updateCultivationStage,
    type CultivationConfiguration, type CultivationRealmConfig, type CultivationStageConfig } from "@/services/server-api";
import { animationOptions, capabilityCategoryLabel, groupCapabilities, iconOptions, previewRealm, quotaLabel, rewards } from "../rule-tools";
import { IntegerField, useEditorGuard } from "./admin-tools";

type Capability = CultivationConfiguration["capabilities"][number];
type EditorProps = { config: CultivationConfiguration; onClose: () => void };
const integer = (value: number | null, min = 0) => value != null && Number.isSafeInteger(value) && value >= min;

function RuleEditor({ title, children, impact, dirty, valid = true, onClose, save, button = "保存更改", danger }: {
    title: string; children?: ReactNode; impact: ReactNode; dirty: boolean; valid?: boolean;
    onClose: () => void; save: (reason: string) => Promise<CultivationConfiguration>; button?: string; danger?: boolean;
}) {
    const { message } = App.useApp();
    const client = useQueryClient();
    const [reason, setReason] = useState("");
    const mutation = useMutation({
        mutationFn: () => save(reason.trim()),
        onSuccess: (data) => {
            client.setQueryData(["admin", "cultivation", "config"], data);
            void client.invalidateQueries({ queryKey: ["admin", "cultivation"], predicate: (q) => q.queryKey[2] !== "config" });
            void client.invalidateQueries({ queryKey: ["cultivation", "profile"] });
            message.success("配置已保存");
            onClose();
        },
    });
    const [refreshing, setRefreshing] = useState(false);
    const conflict = mutation.error instanceof ServerRequestError && ["STAGE_EDIT_CONFLICT", "RULE_EDIT_CONFLICT"].includes(mutation.error.code || "");
    const busy = mutation.isPending || refreshing;
    const leave = useEditorGuard(Boolean((dirty && children) || reason.trim()), busy);
    const close = () => leave(onClose);
    const reload = async () => {
        setRefreshing(true);
        try {
            await client.fetchQuery({ queryKey: ["admin", "cultivation", "config"], queryFn: fetchCultivationConfiguration, staleTime: 0 });
            onClose();
        } catch {
            message.error("暂时无法读取配置，请稍后重试");
        } finally {
            setRefreshing(false);
        }
    };
    const hint = !dirty ? "尚未修改" : !valid ? "请检查填写的数值或名称" : reason.trim().length < 2 ? "请填写原因，至少 2 个字" : "操作会写入管理记录";
    return <Drawer open title={title} size={540} onClose={close} keyboard={!busy} mask={{ closable: !busy }} closable={!busy}
        rootClassName="cultivation-admin-overlay cultivation-admin-drawer"
        footer={<>
            {mutation.isError && <div role="alert" className="admin-error">{mutation.error.message || "保存失败，请重试"}
                {conflict && <Button onClick={() => leave(() => void reload())} loading={refreshing}>重新读取</Button>}
            </div>}
            <div className="admin-savebar">
                <span>{hint}</span>
                <Button disabled={busy} onClick={close}>取消</Button>
                <Button type="primary" danger={danger} loading={mutation.isPending} disabled={busy || conflict || !valid || !dirty || reason.trim().length < 2}
                    onClick={() => mutation.mutate()}>{button}</Button>
            </div>
        </>}>
        <Form layout="vertical" disabled={busy} className="admin-rule-form">
            {children}
            <div className="admin-impact" role="status">{impact}</div>
            <Form.Item label="修改原因" required>
                <Input.TextArea aria-label="修改原因" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300}
                    rows={2} placeholder="说明修改原因，便于日后核对" showCount />
            </Form.Item>
        </Form>
    </Drawer>;
}

// Only send fields the operator actually changed. A stale form cannot reset
// unrelated settings just because the data refreshed in another tab.
function differences<T extends object>(initial: T, next: T) {
    const changed = Object.entries(next).filter(([key, value]) => value !== initial[key as keyof T]);
    const patch: Record<string, unknown> = Object.fromEntries(changed);
    if (changed.length) patch.expected = Object.fromEntries(changed.map(([key]) => [key, initial[key as keyof T]]));
    return patch;
}

export function RealmEditor({ realm, onClose, quotaOnly = false }: {
    realm: CultivationRealmConfig; onClose: () => void; quotaOnly?: boolean;
}) {
    const { name, dailyLimit, maxConcurrency, active, iconKey, color, animationPreset } = realm;
    const initial = { name, dailyLimit, maxConcurrency: maxConcurrency as number | null, active, iconKey, color, animationPreset };
    const [form, set] = useState(initial);
    const [unlimited, setUnlimited] = useState(dailyLimit === null);
    const patch = differences(initial, { ...form, dailyLimit: unlimited ? null : form.dailyLimit, name: form.name.trim() });
    const valid = Boolean(form.name.trim()) && integer(form.maxConcurrency, 1) && (unlimited || integer(form.dailyLimit));
    return <RuleEditor title={`${quotaOnly ? "额度与并发" : "编辑境界"} · ${name}`} onClose={onClose}
        dirty={Boolean(Object.keys(patch).length) || unlimited !== (dailyLimit === null)} valid={valid} danger={!form.active && active}
        impact={<>
            <strong>生效范围 · {name} 下 {realm.stages.length} 个阶段</strong>
            <p>其他服务每日额度　{quotaLabel(dailyLimit)} → {unlimited ? "不限次" : form.dailyLimit ?? "待填写"}</p>
            <p>并发上限　{maxConcurrency} → {form.maxConcurrency ?? "待填写"}</p>
            {form.active !== active && <p>{form.active ? "重新启用境界" : "停用后不再分配此境界，已有用户时无法停用。"}</p>}
            <p>保留用户单独设置的服务额度，不改变灵卷余额。</p>
        </>}
        save={(reason) => updateCultivationRealm(realm.id, { ...patch, reason })}>
        <h3>其他服务每日额度</h3>
        <p className="admin-note">设置视频等服务的每日上限。普通用户的生图仍按灵卷计费，斗帝生图不限次。</p>
        <div className="admin-toggle-line">
            <IntegerField aria-label="其他服务每日额度" disabled={unlimited || undefined} value={unlimited ? null : form.dailyLimit}
                placeholder={unlimited ? "不限次" : "输入每日额度"} style={{ width: "100%" }} suffix="次 / 日"
                status={!unlimited && !integer(form.dailyLimit) ? "error" : undefined} onChange={(v) => set({ ...form, dailyLimit: v })} />
            <span>不限次</span><Switch aria-label="其他服务不限次" checked={unlimited} onChange={setUnlimited} />
        </div>
        <Form.Item label="最大并发任务" extra="单个用户可以同时运行的任务数量" required>
            <IntegerField aria-label="最大并发任务" style={{ width: "100%" }} suffix="个任务"
                value={form.maxConcurrency} status={integer(form.maxConcurrency, 1) ? undefined : "error"} onChange={(v) => set({ ...form, maxConcurrency: v })} />
        </Form.Item>
        {!quotaOnly && <>
            <div className="admin-rule-title">
                <h3>境界与外观</h3>
                <span className="flex items-center gap-2" style={{ color: cultivationAccentColor(form.color) }}>
                    <RealmIcon iconKey={form.iconKey} className="size-5" />{form.name}
                </span>
            </div>
            <div className="admin-toggle-line">
                <Input aria-label="境界名称" maxLength={32} value={form.name} placeholder="境界名称" onChange={(e) => set({ ...form, name: e.target.value })} />
                <span>启用</span><Switch aria-label="启用境界" checked={form.active} onChange={(v) => set({ ...form, active: v })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
                <Form.Item label="境界颜色"><Input type="color" aria-label="境界颜色" value={form.color} onChange={(e) => set({ ...form, color: e.target.value })} /></Form.Item>
                <Form.Item label="境界标记">
                    <Select virtual={false} aria-label="境界标记" value={form.iconKey} onChange={(v) => set({ ...form, iconKey: v })}
                        options={iconOptions.map(([value, label]) => ({ value, label: <span className="flex items-center gap-2"><RealmIcon iconKey={value} className="size-4" />{label}</span> }))} />
                </Form.Item>
            </div>
            <Form.Item label="突破反馈">
                <div className="flex gap-2">
                    <Select virtual={false} aria-label="突破反馈" style={{ flex: 1 }} options={animationOptions} value={form.animationPreset} onChange={(v) => set({ ...form, animationPreset: v })} />
                    <Button icon={<Eye className="size-4" />} onClick={() => previewRealm(realm, form.name, form.animationPreset)}>预览反馈</Button>
                </div>
            </Form.Item>
        </>}
    </RuleEditor>;
}

export function StageEditor({ stage, realm, config, onClose }: EditorProps & { stage: CultivationStageConfig; realm: CultivationRealmConfig }) {
    const { name, requiredXp, active, capabilities } = stage;
    const initial = { name, requiredXp: requiredXp as number | null, active };
    const [form, set] = useState(initial);
    const [keys, setKeys] = useState(capabilities);
    const patch = differences(initial, { ...form, name: form.name.trim() });
    const changed = config.capabilities.filter((c) => keys.includes(c.key) !== capabilities.includes(c.key));
    if (changed.length) { patch.capabilities = keys; patch.expectedCapabilities = capabilities; }
    const label = cultivationStageLabel(realm.name, name);
    return <RuleEditor title={`编辑阶段 · ${label}`} onClose={onClose} dirty={Boolean(Object.keys(patch).length)}
        valid={integer(form.requiredXp) && Boolean(form.name.trim())} danger={!form.active && active}
        save={(reason) => updateCultivationStage(stage.id, { ...patch, reason })}
        impact={<>
            <strong>生效范围 · {label}</strong>
            <p>升级所需修为　{requiredXp} → {form.requiredXp ?? "待填写"}</p>
            {form.requiredXp === 0 && <p>设为 0 后，下一次结算修为时可直接进入下一个已启用阶段。</p>}
            {active !== form.active && <p>{form.active ? "启用此阶段" : "停止分配此阶段，有用户使用时无法停用。"}</p>}
            {changed.map((c) => <p key={c.key}>{keys.includes(c.key) ? "新增" : "移除"} {c.label}{c.active ? "" : "（总开关已关闭）"}</p>)}
        </>}>
        <h3>阶段设置</h3>
        <div className="admin-toggle-line">
            <Input aria-label="阶段名称" maxLength={32} value={form.name} onChange={(e) => set({ ...form, name: e.target.value })} />
            <span>启用</span><Switch aria-label="启用阶段" checked={form.active} onChange={(active) => set({ ...form, active })} />
        </div>
        <Form.Item label="升级所需修为" extra="填入从本阶段升到下一阶段的修为，后续结算生效" required>
            <IntegerField aria-label="升级所需修为" value={form.requiredXp} style={{ width: "100%" }}
                onChange={(v) => set({ ...form, requiredXp: v })} status={integer(form.requiredXp) ? undefined : "error"} />
        </Form.Item>
        <h3>阶段能力</h3>
        {groupCapabilities(config.capabilities).map(([category, items]) => <fieldset key={category} className="admin-checks">
            <legend>{capabilityCategoryLabel(category)}</legend>
            {items.map((item) => <Checkbox key={item.key} checked={keys.includes(item.key)} onChange={(e) =>
                setKeys(e.target.checked ? [...keys, item.key] : keys.filter((key) => key !== item.key))}>
                {item.label}{!item.active && "（全局已关）"}
            </Checkbox>)}
        </fieldset>)}
    </RuleEditor>;
}

export function RewardEditor({ config, onClose }: EditorProps) {
    const [current, set] = useState<Record<string, number | null>>(config.rewards);
    const changed = rewards.filter(([key]) => config.rewards[key] !== current[key]);
    return <RuleEditor title="编辑修为奖励" onClose={onClose} dirty={Boolean(changed.length)} valid={rewards.every(([key]) => integer(current[key]))}
        save={(reason) => updateCultivationRewards(
            Object.fromEntries(changed.map(([key]) => [key, current[key]!])), reason,
            Object.fromEntries(changed.map(([key]) => [key, config.rewards[key]])),
        )}
        impact={<>
            <strong>生效范围 · 全部境界后续结算的成功图片</strong>
            {changed.map(([key, label]) => <p key={key}>{label}　{config.rewards[key]} → {current[key] ?? "待填写"}</p>)}
            <p>既有修为、阶段门槛和灵卷计费保持不变。</p>
        </>}>
        <h3>每成功一张获得的修为</h3>
        <p className="admin-note">仅奖励成功出图的部分。设为 0 将停止该项奖励。</p>
        <div className="grid grid-cols-2 gap-x-3">
            {rewards.map(([key, label]) => <Form.Item label={label} key={key} required>
                <IntegerField aria-label={label} value={current[key]} style={{ width: "100%" }}
                    status={integer(current[key]) ? undefined : "error"} onChange={(v) => set({ ...current, [key]: v })} />
            </Form.Item>)}
        </div>
    </RuleEditor>;
}

export function CapabilityEditor({ config, capability, onClose, toggle }: EditorProps & { capability: Capability; toggle: boolean }) {
    const { label, key, active } = capability;
    const stages = config.realms.flatMap((realm) => realm.stages);
    const assigned = stages.filter((stage) => stage.capabilities.includes(key));
    const [enabled, set] = useState(() => new Set(assigned.map((stage) => stage.id)));
    const added = stages.filter((s) => enabled.has(s.id) && !s.capabilities.includes(key));
    const removed = assigned.filter((s) => !enabled.has(s.id));
    const changes = Object.fromEntries([...added, ...removed].map((s) => [s.id, enabled.has(s.id)]));
    const title = toggle ? active ? "停用能力" : "启用能力" : "分配阶段";
    const select = (ids: string[], checked: boolean) => {
        const next = new Set(enabled);
        for (const id of ids) {
            if (checked) next.add(id);
            else next.delete(id);
        }
        set(next);
    };
    return <RuleEditor title={`${title} · ${label}`} button={toggle ? active ? "确认停用" : "确认启用" : "保存分配"}
        onClose={onClose} dirty={toggle || Boolean(added.length || removed.length)} danger={toggle && active}
        save={(reason) => updateCultivationCapability(key, toggle ? { active: !active, expected: { active }, reason } : { stages: changes, reason })}
        impact={toggle ? <>
            <strong>生效范围 · 全局开关</strong><p>{label} · 当前有 {assigned.length} 个阶段分配了此能力。</p>
            <p>{active ? "保存后将停用此能力。各阶段的分配保留，再次启用后生效。" : "启用后，已分配且处于启用状态的阶段将开放此能力。"}</p>
        </> : <>
            <strong>生效范围 · {label}　{assigned.length} → {enabled.size} 个阶段</strong>
            <p>新增 {added.length} 个，移除 {removed.length} 个。其他能力和全局开关保持不变。</p>
            {!active && <p>总开关已关闭，分配将在重新启用后生效。</p>}
        </>}>
        {!toggle && <>
            <h3>按境界或单个阶段分配</h3>
            <p className="admin-note">左侧可整境选择，展开后能逐个阶段勾选。停用的境界或阶段仅保存分配。</p>
            {config.realms.map((realm) => {
                const selected = realm.stages.filter((s) => enabled.has(s.id)).length;
                return <div className="admin-matrix" key={realm.id}>
                    <Checkbox aria-label={`全选${realm.name}`} checked={selected === realm.stages.length}
                        indeterminate={selected > 0 && selected < realm.stages.length} onChange={(e) => select(realm.stages.map((s) => s.id), e.target.checked)} />
                    <details>
                        <summary>{realm.name}{!realm.active && "（停用）"}<span>{selected} / {realm.stages.length} 阶段</span></summary>
                        <div className="admin-stage-pick">
                            {realm.stages.map((stage) => <Checkbox key={stage.id} checked={enabled.has(stage.id)}
                                onChange={(e) => select([stage.id], e.target.checked)}>{stage.name}{!stage.active && "（停用）"}</Checkbox>)}
                        </div>
                    </details>
                </div>;
            })}
        </>}
    </RuleEditor>;
}
