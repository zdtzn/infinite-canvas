import { Button, Drawer, Input, Tag } from "antd";
import { useEffect, useRef, useState } from "react";

import { useCopyText } from "@/hooks/use-copy-text";
import { friendlyErrorMessage } from "@/lib/friendly-error";
import { diagnoseGeneration, fetchAdminCultivationUser, type CultivationProfile } from "@/services/server-api";
import { useUserStore } from "@/stores/use-user-store";
import { compensableAmount, supportNumber, type GenerationDiagnosis } from "../../../../../../shared/image-diagnostics";
import { ImageBalanceModal } from "./image-balance-modal";

const blank = "未记录";
const outcomeLabels = { queued: "排队中", running: "生成中", failed: "失败", canceled: "已取消", succeeded: "已成图" };
const statusLabels = { reserved: "预占中", refunded: "已退还", settled: "已结算" };
const deliveryLabels = { accepted: "已受理", rejected: "明确拒绝", unknown: "结果待确认" };

function nextAction(row: GenerationDiagnosis) {
    const state = row.outcome;
    if (state?.unconfirmed || state?.dispatch?.attempts.some((item) => item.status === "unknown"))
        return "渠道结果尚未确认。请查询原任务，避免重新提交或重复扣费。";
    if (row.status === "reserved") return "任务尚未结算，请稍后重新核对。";
    if (row.compensation) return "此任务已经补发，请核对管理记录。";
    if (row.success && row.failed) return "请保留已成图的作品。核对退还后，仅处理失败项。";
    if (row.status === "refunded") return "本笔预占已退还。核对渠道记录、参考图与配置后再决定是否新建任务。";
    if (row.success) return "如作品未显示，请先查原任务的归档与保存状态，避免重复生成。";
    return "缺少完整的处理记录，请结合用户主动提供的预检摘要核对。";
}

export function JobDiagnosis({ jobId, userId }: { jobId?: string; userId?: string }) {
    const admin = useUserStore((state) => state.user?.id);
    const [query, setQuery] = useState(jobId || "");
    const [data, setData] = useState<GenerationDiagnosis>();
    const [target, setTarget] = useState<CultivationProfile>();
    const [error, setError] = useState("");
    const [pending, setPending] = useState(false);
    const request = useRef(0);
    const copy = useCopyText();
    useEffect(() => {
        setQuery(jobId || "");
        setData(undefined);
        setTarget(undefined);
        setError("");
        setPending(false);
        return () => { request.current++; };
    }, [admin, jobId, userId]);
    const close = () => {
        request.current++;
        setData(undefined);
        setTarget(undefined);
        setError("");
        setPending(false);
    };
    const lookup = async (value: string, forCredit = false) => {
        if (!admin || !value.trim() || pending) return;
        const seq = ++request.current;
        const current = () => request.current === seq && useUserStore.getState().user?.id === admin;
        setError("");
        setPending(true);
        try {
            const row = await diagnoseGeneration(value.trim(), admin);
            if (!current()) return;
            if (userId && row.userId !== userId) {
                setError("该编号不属于当前用户。请核对编号，或清除用户筛选后查单。");
                return;
            }
            setData(row);
            if (forCredit && compensableAmount(row)) {
                const user = await fetchAdminCultivationUser(row.userId);
                if (!current()) return;
                setTarget(user);
            }
        } catch (failure) {
            if (current()) setError(friendlyErrorMessage(failure));
        } finally {
            if (current()) setPending(false);
        }
    };
    const trace = data?.outcome?.dispatch;
    return <>
        {jobId ? <Button className="mt-4" loading={pending} onClick={() => void lookup(jobId)}>核对这笔任务</Button> :
            <form className="admin-lookup flex items-center gap-2" onSubmit={(event) => { event.preventDefault(); void lookup(query); }}>
                <Input allowClear disabled={pending} aria-label="支持编号或完整任务编号" maxLength={128} placeholder="支持编号或完整任务编号" value={query}
                    onChange={(event) => { setError(""); setQuery(event.target.value); }} />
                <Button type="primary" htmlType="submit" loading={pending} disabled={!query.trim()}>查单</Button>
            </form>}
        {error && !data && <p className="mb-3 text-sm" role="alert">{error}</p>}
        <Drawer title="任务核对" open={Boolean(data)} onClose={close} size={550} rootClassName="cultivation-admin-overlay cultivation-admin-drawer" destroyOnHidden>
            {data && <div className="space-y-5 break-words text-sm leading-6">
                <section>
                    <div className="flex flex-wrap items-center gap-2">
                        <strong className="break-all">{supportNumber(data.jobId)}</strong>
                        <Button size="small" onClick={() => copy(supportNumber(data.jobId))}>复制支持编号</Button>
                    </div>
                    <p className="mt-2 break-all">{data.displayName || "用户"} · UID {data.userId}</p>
                    <p className="break-all">{data.model} · {data.channelId}</p>
                    <p className="text-xs text-muted-foreground">{new Date(data.created).toLocaleString("zh-CN")} · {data.outcome?.route === "image" ? "丹青台" : data.outcome?.route === "canvas" ? "画布" : "来源未记录"}</p>
                </section>
                <section>
                    <h3 className="mb-2 font-semibold">参考图送达</h3>
                    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        {([["用户选图", trace?.selected], ["本机准备", trace?.prepared], ["站内收到", trace?.received], ["站内读取", trace?.loaded]] as const).map(([label, value]) =>
                            <div key={label} className="rounded-lg border border-current/10 p-2"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 font-medium">{value ?? blank}</dd></div>)}
                    </dl>
                    {trace?.attempts.length ? trace.attempts.map((attempt, index) => <div key={index} className="mt-3">
                        <Tag color={attempt.status === "accepted" ? "success" : "warning"}>{deliveryLabels[attempt.status]}</Tag>
                        组装 {attempt.order.length} 张{attempt.field !== "none" ? ` · ${attempt.field} · ${attempt.order.join(" → ")}` : ""} · {new Date(attempt.at).toLocaleTimeString("zh-CN")}
                    </div>) : <p className="mt-2">渠道请求 · {blank}</p>}
                    <p className="mt-2 text-xs leading-5 text-muted-foreground">前两项由客户端上报。组装顺序按收到的图片编号记录，受理情况无法证明模型实际采用了哪些图。</p>
                </section>
                <section>
                    <h3 className="font-semibold">任务与结算</h3>
                    <p>{data.outcome ? outcomeLabels[data.outcome.state] : blank} · {statusLabels[data.status]} · 请求 {data.requested} 张{data.status !== "reserved" && ` · 成功 ${data.success} · 失败 ${data.failed}`}</p>
                    {data.paid + data.free === data.requested ? <><p>灵卷预占 {data.paid} · 自动退还 {data.refunded} · 实扣 {data.status === "reserved" ? "待结算" : data.paid - data.refunded} · 人工补发 {data.compensation}</p>
                    <p className="text-xs text-muted-foreground">免扣额度 {data.free} 张</p></> : <p>灵卷明细 · 未记录</p>}
                    <p className="text-xs text-muted-foreground">{data.settled ? "结算时间 " + new Date(data.settled).toLocaleString("zh-CN") : ""}</p>
                    <p className="mt-3 rounded-lg bg-current/5 p-3">{nextAction(data)}</p>
                </section>
                <details className="break-all text-xs leading-6">
                    <summary className="cursor-pointer text-sm">关联编号</summary>
                    <p>客户端批次　{trace?.batchId || blank}</p>
                    <p>单图位置　{trace?.slot ? `${trace.slot} / ${trace.slots}` : blank}</p>
                    <p>站内请求　{trace?.requestId || blank}</p>
                    <p>站内任务　{data.jobId}</p>
                    {data.outcome?.retryOf && <p>源任务　{data.outcome.retryOf}</p>}
                </details>
                <div className="flex flex-wrap gap-2">
                    <Button loading={pending} onClick={() => void lookup(data.jobId)}>重新核对</Button>
                    {compensableAmount(data) > 0 && <Button disabled={pending} onClick={() => void lookup(data.jobId, true)}>关联此单补发</Button>}
                </div>
                {error && <p role="alert">{error}</p>}
                <p className="text-xs text-muted-foreground">查阅已记入管理操作。仅显示站内记录，设备上的草稿和直连请求需用户主动提供摘要。</p>
            </div>}
            {target && data && <ImageBalanceModal user={target} source={data} onSaved={() => void lookup(data.jobId)} onClose={() => setTarget(undefined)} />}
        </Drawer>
    </>;
}
