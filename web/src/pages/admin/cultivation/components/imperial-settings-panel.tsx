import { useMutation, useQueryClient } from "@tanstack/react-query";
import { App, Button, Input, Spin, Switch } from "antd";
import { RotateCcw } from "lucide-react";
import { useState } from "react";

import { defaultImperialSettings, DOU_EMPEROR_REALM_ID, imperialIntensityLabels, sameImperialSettings, type ImperialEffects, type ImperialSettings } from "../../../../../../shared/imperial-settings";
import { ImperialEmblem } from "@/features/cultivation/imperial-emblem";
import { cultivationProfileQueryKeyFor } from "@/features/cultivation/queries";
import { fetchCultivationConfiguration, ServerRequestError, updateImperialSettings, type CultivationProfile } from "@/services/server-api";
import { useUserStore } from "@/stores/use-user-store";
import { LoadError, useEditorGuard } from "./admin-tools";

const configKey = ["admin", "cultivation", "config"] as const;
const motionCopy = {
    full: "完整星轨、登临仪式与创作特效",
    daily: "简短亮印与轻量创作反馈",
    silent: "保留帝境画面，停用专属动效",
};
const intensities = Object.keys(imperialIntensityLabels) as ImperialEffects[];

export function ImperialSettingsPanel({ current, error, retry }: { current?: ImperialSettings; error: boolean; retry: () => void }) {
    const { message } = App.useApp();
    const client = useQueryClient();
    const account = useUserStore((state) => state.user?.id);
    const sessionRevision = useUserStore((state) => state.sessionRevision);
    const [edit, setEdit] = useState<{ original: ImperialSettings; draft: ImperialSettings }>();
    const [reason, setReason] = useState("");
    const [reloading, setReloading] = useState(false);
    const reset = () => {
        setEdit(undefined);
        setReason("");
        mutation.reset();
    };
    const mutation = useMutation({
        mutationFn: ({ draft, original, reason, userId }: { draft: ImperialSettings; original: ImperialSettings; reason: string; userId: string }) =>
            updateImperialSettings(draft, original, reason, userId),
        onSuccess: async (data, { userId }) => {
            if (useUserStore.getState().sessionRevision !== sessionRevision) return;
            const profileKey = cultivationProfileQueryKeyFor(userId);
            // An invalidation alone would reuse a still-pending first profile read.
            await Promise.all([client.cancelQueries({ queryKey: configKey }), client.cancelQueries({ queryKey: profileKey })]);
            const current = useUserStore.getState();
            if (current.sessionRevision !== sessionRevision || current.user?.id !== userId) return;
            client.setQueryData(configKey, data);
            if (current.user.realmId === DOU_EMPEROR_REALM_ID) {
                useUserStore.setState({ user: { ...current.user, imperial: data.imperial } });
            }
            client.setQueryData<CultivationProfile>(profileKey, (profile) =>
                profile?.realmId === DOU_EMPEROR_REALM_ID ? { ...profile, imperial: data.imperial } : profile);
            void client.invalidateQueries({ queryKey: profileKey });
            void client.invalidateQueries({ queryKey: ["admin", "cultivation", "audit-logs"] });
            void client.invalidateQueries({ queryKey: ["admin", "cultivation", "records", "audit-logs"] });
            reset();
            message.success("斗帝礼遇已保存，用户下次刷新修炼信息时生效");
        },
    });
    const dirty = !!edit && !sameImperialSettings(edit.original, edit.draft);
    const busy = mutation.isPending || reloading;
    const leave = useEditorGuard(dirty || !!reason.trim(), busy);
    if (!current) return error ? <LoadError retry={retry} text="暂时无法读取斗帝礼遇" /> : <div className="py-12 text-center"><Spin /></div>;

    const draft = edit?.draft ?? current;
    const change = (values: Partial<ImperialSettings>) => {
        const next = { ...draft, ...values };
        const original = edit?.original ?? current;
        setEdit(sameImperialSettings(next, original) ? undefined : { original, draft: next });
    };
    const conflict = (mutation.error instanceof ServerRequestError && mutation.error.code === "RULE_EDIT_CONFLICT")
        || (edit && !sameImperialSettings(edit.original, current));
    const reload = () => leave(async () => {
        setReloading(true);
        try {
            await client.fetchQuery({ queryKey: configKey, queryFn: fetchCultivationConfiguration, staleTime: 0 });
            reset();
        } catch {
            message.error("暂时无法读取配置，请稍后重试");
        } finally {
            setReloading(false);
        }
    });
    const enabled = draft.enabled;
    const silent = draft.intensity === "silent";
    const welcome = enabled && !silent && draft.welcome;
    const currentDescription = current.enabled
        ? `帝境首页 · ${imperialIntensityLabels[current.intensity]} · ${current.welcome && current.intensity !== "silent" ? "每日入场" : "无入场动画"}`
        : "常规首页 · 无专属动效";
    return <div className="admin-imperial">
        <section className="cultivation-admin-panel admin-imperial-form">
            <div className="admin-imperial-heading">
                <div><h2>全站斗帝</h2><small>仅调整展示，不改变境界、能力和生图额度。</small></div>
                <Button icon={<RotateCcw size={14} />} disabled={busy || sameImperialSettings(draft, defaultImperialSettings)}
                    onClick={() => change(defaultImperialSettings)}>恢复默认</Button>
            </div>
            <div className="admin-imperial-row">
                <div><label htmlFor="imperial-enabled">帝临模式</label><small>启用帝境首页、金色标识和专属创作反馈。</small></div>
                <Switch id="imperial-enabled" checked={enabled} disabled={busy} onChange={(value) => change({ enabled: value })} />
            </div>
            <div className="admin-imperial-row">
                <div><label htmlFor="imperial-welcome">入场礼遇</label>
                    <small>{!enabled ? "开启帝临模式后恢复原设置。" : silent ? "静默时暂停播放，保留当前设置。" : "每日首次进入时播放一次，刷新不重复。"}</small></div>
                <Switch id="imperial-welcome" checked={draft.welcome} disabled={busy || !enabled || silent} onChange={(value) => change({ welcome: value })} />
            </div>
            <fieldset disabled={busy || !enabled}>
                <legend>动效强度</legend>
                <div className="admin-imperial-choices">
                    {intensities.map((key) => <label key={key}>
                        <input type="radio" name="imperial-intensity" value={key} aria-label={imperialIntensityLabels[key]}
                            checked={draft.intensity === key} onChange={() => change({ intensity: key })} />
                        {imperialIntensityLabels[key]}
                    </label>)}
                </div>
                <small>{!enabled ? "模式已关闭，名牌和命宫仍可查看。" : motionCopy[draft.intensity]}。系统开启「减少动态效果」时优先静态展示。</small>
            </fieldset>
            <label htmlFor="imperial-reason">修改原因</label>
            <Input.TextArea id="imperial-reason" value={reason} disabled={busy} onChange={(event) => setReason(event.target.value)}
                placeholder="填写至少 2 个字，供管理记录核对" rows={2} maxLength={200} />
            {(conflict || error || mutation.isError) && <div className="admin-error" role="alert">
                {conflict ? "设置已被其他管理员修改。草稿仍在，请重新读取后核对。" : error ? "读取最新设置失败，已暂停保存。" : mutation.error?.message || "保存失败，请重试"}
                {(conflict || error) && <Button onClick={reload} loading={reloading}>重新读取</Button>}
            </div>}
            <div className="admin-imperial-actions">
                <small role="status">{!dirty ? "尚未修改" : reason.trim().length < 2 ? "待保存，请填写修改原因" : "保存后全站生效"}</small>
                <Button disabled={busy || (!edit && !reason)} onClick={() => leave(reset)}>取消</Button>
                <Button type="primary" loading={mutation.isPending} disabled={busy || !account || error || conflict || !dirty || reason.trim().length < 2}
                    onClick={() => { if (edit && account) mutation.mutate({ ...edit, reason: reason.trim(), userId: account }); }}>保存更改</Button>
            </div>
        </section>
        <aside className="cultivation-admin-panel admin-imperial-preview">
            <div className="admin-imperial-scene" data-enabled={enabled}>
                <span>{dirty ? "未保存预览" : "名牌预览"}</span>
                <ImperialEmblem key={enabled ? draft.intensity : "off"} effects={enabled ? draft.intensity : "silent"} />
                <strong className="font-display">诸天至尊</strong>
                <p>{enabled ? `${imperialIntensityLabels[draft.intensity]} · ${welcome ? "每日入场" : "无入场动画"}` : "常规首页 · 静态名牌"}</p>
            </div>
            <div><h3>当前生效</h3><p>{currentDescription}</p>
                <small>设置随修炼信息更新。已打开页面的用户也可以刷新立即查看。</small></div>
        </aside>
    </div>;
}
