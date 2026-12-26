import { useMutation, useQueryClient } from "@tanstack/react-query";
import { App, Button, Drawer, Form, Input, Segmented, Select } from "antd";
import { Copy, History, Plus } from "lucide-react";
import { useState } from "react";

import { cultivationStageLabel } from "@/features/cultivation/utils";
import { useCopyText } from "@/hooks/use-copy-text";
import { friendlyErrorMessage } from "@/lib/friendly-error";
import { fetchAdminCultivationUser, fetchCultivationConfiguration, ServerRequestError, updateAdminCultivationUser, type AdminCultivationUser, type CultivationConfiguration } from "@/services/server-api";
import { buildCultivationUserPatch, expectedUserValues, previewUserProgress, type CultivationUserFormValues } from "../user-update";
import { IntegerField, useEditorGuard } from "./admin-tools";
import { UserIdentity } from "./user-identity";
import { accountStatusOptions, type OpenUser, type UserAction } from "./users-panel";

type Tab = Exclude<UserAction, "balance" | "records">;
type QuotaMode = "inherit" | "custom" | "unlimited";
const statusLabel = (status?: string) => accountStatusOptions.find((o) => o.value === status)?.label;
const quotaLabel = (n: number | null | undefined) => n === null ? "不限次" : n === undefined ? "待填写" : n.toLocaleString() + " 次 / 日";

export function UserDrawer({ user, tab, config, onOpen, onClose }: {
    user: AdminCultivationUser; tab: Tab; config?: CultivationConfiguration; onOpen: OpenUser; onClose: () => void;
}) {
    const { modal, message } = App.useApp();
    const client = useQueryClient();
    const copy = useCopyText();
    const quota = user.proxyQuota;
    const initial: CultivationUserFormValues = {
        stageId: user.stageId, currentXp: user.currentXp, xpDelta: 0,
        dailyLimitOverride: quota?.dailyLimitOverride ?? null, unlimited: quota?.unlimitedOverride ?? false,
        status: user.status, internalNote: user.internalNote || "", publicMessage: user.publicMessage || "",
    };
    const [view, setView] = useState(tab);
    const [values, set] = useState(initial);
    const [relative, setRelative] = useState(true);
    const [mode, setMode] = useState<QuotaMode>(initial.unlimited ? "unlimited" : initial.dailyLimitOverride == null ? "inherit" : "custom");
    const change = (patch: Partial<CultivationUserFormValues>) => set((v) => ({ ...v, ...patch }));
    const patch = buildCultivationUserPatch(initial, values);
    const expected = expectedUserValues(initial, patch);
    const dirty = Object.keys(expected).length > 0;
    const realms = config?.realms || [];
    const findRealm = (id: string) => realms.find((r) => r.stages.some((s) => s.id === id));
    const realm = findRealm(values.stageId);
    const progress = previewUserProgress(realms, initial, patch);
    const projected = findRealm(progress.stageId);
    const stage = projected?.stages.find((s) => s.id === progress.stageId);
    const nextLabel = projected && stage ? cultivationStageLabel(projected.name, stage.name) : "待核对";
    const effectiveQuota = values.unlimited ? null : values.dailyLimitOverride ?? projected?.dailyLimit;
    const unlocked = config?.capabilities.filter((c) => c.active && stage?.capabilities.includes(c.key)) || [];
    const currentXpValid = Number.isSafeInteger(values.currentXp) && values.currentXp! >= 0 && Number.isSafeInteger(values.xpDelta)
        && Number.isSafeInteger(progress.currentXp);
    const quotaValid = mode !== "custom" || (values.dailyLimitOverride != null && Number.isSafeInteger(values.dailyLimitOverride) && values.dailyLimitOverride >= 0);
    const sensitive = patch.status && patch.status !== "NORMAL";
    const affectsGrowth = "stageId" in expected;
    const affectsAccess = affectsGrowth || "unlimited" in expected;
    const valid = dirty && quotaValid && currentXpValid && (!affectsAccess || Boolean(stage));
    const expectedResult = affectsAccess ? {
        proxyDailyLimit: effectiveQuota,
        maxConcurrency: projected?.maxConcurrency,
        ...(affectsGrowth && { stageId: progress.stageId, currentXp: progress.currentXp, capabilities: unlocked.map((c) => c.key) }),
    } : undefined;
    const [error, setError] = useState("");
    const [conflict, setConflict] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const save = useMutation({
        mutationFn: () => updateAdminCultivationUser(user.userId, { ...patch, expected, expectedResult }),
        onSuccess: ({ profile }) => {
            void client.invalidateQueries({ queryKey: ["admin", "cultivation"] });
            void client.invalidateQueries({ queryKey: ["cultivation", "profile"] });
            message.success(`已保存 ${user.displayName} 的更改${"currentXp" in expected ? " · " + cultivationStageLabel(profile.realmName, profile.stageName) : ""}`);
            onClose();
        },
        onError: (err) => {
            setConflict(err instanceof ServerRequestError && (err.code === "USER_EDIT_CONFLICT" || err.code === "STAGE_INACTIVE"));
            setError(err instanceof ServerRequestError ? err.message : "保存结果尚未确认，请先核对使用记录，避免重复调整。");
        },
    });
    const busy = save.isPending || refreshing;
    const leave = useEditorGuard(dirty || Boolean(values.reason?.trim()), busy);
    const reload = async () => {
        setRefreshing(true);
        try {
            const [next, rules] = await Promise.all([
                fetchAdminCultivationUser(user.userId),
                affectsAccess ? fetchCultivationConfiguration() : undefined,
            ]);
            if (rules) client.setQueryData(["admin", "cultivation", "config"], rules);
            onOpen(next, view);
        } catch (err) {
            setError(friendlyErrorMessage(err));
        } finally {
            setRefreshing(false);
        }
    };
    const submit = () => {
        if (!valid || busy || conflict) return;
        if (!sensitive) return save.mutate();
        modal.confirm({
            rootClassName: "cultivation-admin-overlay", icon: null,
            title: patch.status === "BANNED" ? "确认封禁该账号？" : "确认停用该账号？",
            content: <p className="break-all">{user.displayName}（UID {user.userId}）将无法继续登录和创建任务。操作会写入管理记录。</p>,
            okText: "确认更改", cancelText: "取消", okButtonProps: { danger: true }, onOk: () => save.mutate(),
        });
    };
    return <Drawer open title="用户管理" rootClassName="cultivation-admin-overlay cultivation-admin-drawer"
        size={540} onClose={() => leave(onClose)} closable={!busy} keyboard={!busy} mask={{ closable: !busy }}
        footer={<>
            {error && <div role="alert" className="admin-error mb-2">{error}
                {conflict && <Button onClick={() => leave(() => void reload())} loading={refreshing}>重新读取</Button>}
            </div>}
            <div className="admin-savebar">
                <span>{!quotaValid ? "请填写有效的每日额度" : !currentXpValid ? "请填写有效的整数修为" : dirty ? "修改将写入管理记录" : "尚未修改"}</span>
                <Button onClick={() => leave(onClose)} disabled={busy}>取消</Button>
                <Button type="primary" disabled={!valid || conflict || refreshing} loading={save.isPending} onClick={submit}>保存更改</Button>
            </div>
        </>}>
        <div className="admin-owner">
            <UserIdentity large user={user} />
            <div className="ml-auto flex flex-wrap gap-2">
                <Button icon={<Plus className="size-4" />} onClick={() => leave(() => onOpen(user, "balance"))}>分配灵卷</Button>
                <Button icon={<History className="size-4" />} onClick={() => leave(() => onOpen(user, "records"))}>记录</Button>
            </div>
        </div>
        <button className="mt-2 flex items-center gap-2 break-all text-left text-xs text-muted-foreground" type="button" onClick={() => void copy(user.userId)}>
            完整 UID　{user.userId}<Copy className="size-3.5 shrink-0" />
        </button>
        <div className="admin-inline-stats">
            <div>灵卷余额<strong>{user.paidImages ?? 0} 灵卷</strong></div>
            <div>生图权限<strong>{user.unlimited ? "生图不限次" : user.isAdmin ? "按日额度" : "按灵卷生图"}</strong></div>
            <div>今日 / 累计出图<strong>{user.todaySuccessfulImages ?? 0} / {user.totalImages} 张</strong></div>
        </div>
        <Segmented<Tab> block value={view} onChange={setView} aria-label="用户管理分类"
            options={[{ label: "服务额度", value: "quota" }, { label: "境界与修为", value: "growth" }, { label: "账号与留言", value: "account" }]} />
        <Form layout="vertical" className="admin-edit-form" disabled={busy} onFinish={submit}>
            {view === "quota" && <section>
                <h3>其他服务每日额度</h3>
                <p className="admin-note">{user.isAdmin ? "该账号为管理员，日额度也参与管理员生图计费。" : "用于视频等其他服务，调整后不改变生图权限和灵卷余额。"}</p>
                <p className="mb-4 text-sm">今日已用 {quota?.usedToday ?? 0} 次 · 预占 {quota?.reservedToday ?? 0} 次 · {quota?.unlimited ? "不限次" : `剩余 ${quota?.remainingToday ?? 0} 次`}</p>
                <Segmented<QuotaMode> block value={mode} aria-label="额度来源" onChange={(next) => {
                    setMode(next);
                    change({ unlimited: next === "unlimited", dailyLimitOverride: next === "inherit" ? null :
                        next === "unlimited" ? initial.dailyLimitOverride : initial.dailyLimitOverride ?? projected?.dailyLimit ?? undefined });
                }} options={[{ value: "inherit", label: "跟随境界" }, { value: "custom", label: "指定额度" }, { value: "unlimited", label: "不限次" }]} />
                {mode === "custom" ? <div className="mt-4">
                    <IntegerField aria-label="其他服务每日额度覆盖" value={values.dailyLimitOverride} onChange={(value) => change({ dailyLimitOverride: value })}
                        placeholder="输入每日次数，0 表示停用" suffix="次 / 日" style={{ width: "100%" }} status={quotaValid ? undefined : "error"} />
                    <div className="admin-presets">{[0, 10, 30, 50, 100].map((n) =>
                        <Button key={n} onClick={() => change({ dailyLimitOverride: n })}>{n} 次</Button>)}</div>
                </div> : <p className="mt-4 text-sm">{mode === "inherit" ? `跟随${projected?.name || "当前境界"}，默认${quotaLabel(projected?.dailyLimit)}。` : "仅此用户不限次，境界的默认规则保持不变。"}</p>}
                <p className="admin-note">并发上限由境界决定，当前为 {projected?.maxConcurrency ?? user.maxConcurrency} 个任务。</p>
            </section>}
            {view === "growth" && <section>
                <h3>境界与阶段</h3>
                <div className="mb-4 grid grid-cols-2 gap-2">
                    <Select virtual={false} aria-label="分配境界" value={realm?.id} placeholder={user.realmName} disabled={!config}
                        options={realms.map((r) => ({ value: r.id, label: r.name, disabled: !r.active || !r.stages.some((s) => s.active) }))}
                        onChange={(id) => {
                            const stage = realms.find((r) => r.id === id)?.stages.find((s) => s.active);
                            if (stage) change({ stageId: stage.id });
                        }} />
                    <Select virtual={false} aria-label="分配阶段" value={values.stageId} disabled={!realm} onChange={(stageId) => change({ stageId })}
                        options={realm?.stages.map((s) => ({ value: s.id, label: s.name, disabled: !s.active }))} />
                </div>
                <h3>修为调整</h3>
                <p className="admin-note">当前修为 {user.currentXp}，{user.nextStageName ? `距离下一阶段还需 ${user.xpToNext}。` : "已达最高阶段。"}只调阶段会保留现有修为，修改修为时自动结算升级。</p>
                <Segmented block value={relative ? "1" : "0"} aria-label="修为调整方式"
                    options={[{ label: "增加或扣除", value: "1" }, { label: "直接设置", value: "0" }]}
                    onChange={(v) => { setRelative(v === "1"); change({ xpDelta: 0, currentXp: user.currentXp }); }} />
                <IntegerField key={String(relative)} aria-label={relative ? "修为增减" : "当前阶段修为"} value={relative ? values.xpDelta : values.currentXp}
                    onChange={(v) => change(relative ? { xpDelta: v ?? undefined } : { currentXp: v ?? undefined })}
                    signed={relative} style={{ width: "100%", marginTop: 12 }} status={currentXpValid ? undefined : "error"} suffix="修为" />
                {relative && <div className="admin-presets">{[-10, 10, 50, 100].map((n) =>
                    <Button key={n} onClick={() => change({ xpDelta: n })}>{n > 0 ? "+" : ""}{n}</Button>)}</div>}
                <p className="admin-note">预计可用 {unlocked.length} 项能力 · {unlocked.map((c) => c.label).join("、") || "暂无"}</p>
            </section>}
            {view === "account" && <section>
                <Form.Item label="账号状态" extra={user.isAdmin ? "管理员账号受保护" : "停用或封禁后不能登录和创建任务"}>
                    <Select virtual={false} aria-label="账号状态" disabled={busy || user.isAdmin} value={values.status} options={accountStatusOptions} onChange={(status) => change({ status })} />
                </Form.Item>
                <Form.Item label="内部备注 · 仅管理员可见"><Input.TextArea aria-label="内部备注" rows={2} maxLength={500} showCount value={values.internalNote}
                    onChange={(e) => change({ internalNote: e.target.value })} /></Form.Item>
                <Form.Item label="公开留言 · 用户在命宫可见"><Input.TextArea aria-label="公开留言" rows={2} maxLength={500} showCount value={values.publicMessage}
                    onChange={(e) => change({ publicMessage: e.target.value })} /></Form.Item>
            </section>}
            {dirty && <div role="status" className="admin-impact">
                <strong>本次更改 · {user.displayName}</strong>
                {"currentXp" in expected && currentXpValid && <>
                    <p>{cultivationStageLabel(user.realmName, user.stageName)}（{user.currentXp}） → {nextLabel}（{progress.currentXp}）</p>
                    {!user.isAdmin && <p>生图{projected?.code === "dou-emperor" ? "不限次" : "按灵卷计费"} · 灵卷余额不变</p>}
                </>}
                {quotaValid && ("unlimited" in expected || projected?.id !== user.realmId) &&
                    <p>其他服务　{quotaLabel(quota?.unlimited ? null : quota?.dailyLimit)} → {quotaLabel(effectiveQuota)}
                        {mode === "inherit" ? "（跟随境界）" : "（单独设置）"}</p>}
                {patch.status && <p>账号　{statusLabel(user.status)} → {statusLabel(patch.status)}</p>}
                {"publicMessage" in patch && <p>{patch.publicMessage ? "将更新用户可见的留言" : "将清空公开留言"}</p>}
                {"internalNote" in patch && <p>{patch.internalNote ? "将更新内部备注" : "将清空内部备注"}</p>}
            </div>}
            <Form.Item label="调整说明（选填）"><Input maxLength={300} value={values.reason} onChange={(e) => change({ reason: e.target.value })} aria-label="调整说明" placeholder="记录本次更改的原因" /></Form.Item>
        </Form>
    </Drawer>;
}
