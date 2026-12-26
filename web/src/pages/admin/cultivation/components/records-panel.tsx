import { useQuery } from "@tanstack/react-query";
import { Button, Drawer, Empty, Select, Spin } from "antd";
import { ArrowLeft, ChevronDown, ChevronRight, Copy, Plus, RefreshCw, UserRound, Users } from "lucide-react";
import { useLayoutEffect, useEffect, useRef, useState } from "react";

import { cultivationStageLabel } from "@/features/cultivation/utils";
import { useCopyText } from "@/hooks/use-copy-text";
import { fetchAdminCultivationUser, fetchAdminCultivationUsers, fetchCultivationLog, type AdminCultivationUser } from "@/services/server-api";
import { resolveAdminRecordKind, type AdminRecordKind } from "../navigation";
import { formatTimestamp, recordDetails, recordKinds, recordSummary, type LogRow } from "../record-labels";
import { AdminSearch, LoadError, PageBar, useAdminParams } from "./admin-tools";
import { JobDiagnosis } from "./job-diagnosis";
import { shortUserId, UserIdentity } from "./user-identity";
import type { OpenUser } from "./users-panel";

const results = {
    usage: { reserved: "预占中", settled: "已结算", refunded: "已退还", issues: "含失败或退还" },
    wallet: { admin_grant: "管理员调整", reserve: "生成预占", refund: "自动退还", registration_grant: "注册赠送" },
};
const dates = [{ value: "", label: "全部时间" }, { value: "1", label: "近 24 小时" }, { value: "7", label: "近 7 天" }, { value: "30", label: "近 30 天" }];
const ownerId = (row: LogRow) => String(row.user_id || row.target_user_id || "");
const ownerName = (row: LogRow) => String(row.display_name || row.target_name || (!ownerId(row) && row.action ? "系统规则" : "未知用户"));

function FindUser({ onSelect }: { onSelect: (id: string) => void }) {
    const [open, setOpen] = useState(false);
    const [input, setInput] = useState("");
    const [search, setSearch] = useState("");
    useEffect(() => {
        const timeout = window.setTimeout(() => setSearch(input.trim()), 250);
        return () => window.clearTimeout(timeout);
    }, [input]);
    const users = useQuery({
        queryKey: ["admin", "cultivation", "find-user", search],
        queryFn: () => fetchAdminCultivationUsers(1, 20, search),
        enabled: open,
    });
    const typing = input.trim() !== search;
    return <Select aria-label="按用户查记录" value={null} placeholder="按昵称或 UID 查用户" prefix={<UserRound className="size-4" />}
        onOpenChange={setOpen} onChange={onSelect} loading={users.isFetching}
        showSearch={{ filterOption: false, onSearch: setInput }} notFoundContent={typing || users.isFetching ? "正在查找…" : users.isError ? "用户读取失败" : "未找到匹配用户"}
        options={typing ? [] : users.data?.items.map((u) => ({ value: u.userId, label: <span className="flex items-center justify-between gap-2"><span className="truncate">{u.displayName}</span><span className="shrink-0 text-xs">UID {shortUserId(u.userId)}</span></span>, title: u.displayName + " · " + u.userId }))} />;
}

function UserRecords({ user, onOpen, onClear, model, selectedModel }: {
    user: AdminCultivationUser; onOpen: OpenUser; onClear: () => void;
    model: (keyword: string) => void; selectedModel: string;
}) {
    const copy = useCopyText();
    const [expanded, setExpanded] = useState(false);
    return <section className="admin-record-owner" data-expanded={expanded}>
        <div className="admin-owner">
            <UserIdentity large user={user} />
            <button className="admin-copy" type="button" title="复制完整 UID" aria-label="复制完整 UID" onClick={() => copy(user.userId)}><Copy className="size-4" /></button>
            <button type="button" className="admin-usage-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
                {expanded ? "收起概况" : "使用概况"} <ChevronDown className="size-4" />
            </button>
            <div className="admin-record-stats">
                <div>当前阶段<strong>{cultivationStageLabel(user.realmName, user.stageName)}</strong></div>
                <div>今日出图<strong>{user.todaySuccessfulImages ?? 0} 张</strong></div>
                <div>累计出图<strong>{user.totalImages} 张</strong></div>
                <div>{user.unlimited ? "生图不限次" : "可用灵卷"}<strong>{user.paidImages} 灵卷</strong></div>
            </div>
            <div className="admin-row-actions">
                <Button className="admin-assign" icon={<Plus className="size-4" />} onClick={() => onOpen(user, "balance")}>分配灵卷</Button>
                <Button type="text" onClick={() => onOpen(user, "account")}>管理</Button>
                <Button type="text" onClick={onClear} icon={<Users className="size-4" />} aria-label="清除用户筛选">全部用户</Button>
            </div>
        </div>
        {user.modelUsage.length > 0 && <div className="admin-models">
            <span>常用模型 · 累计出图</span>
            {user.modelUsage.map((row) => <button key={row.model} type="button" aria-pressed={selectedModel === row.model}
                onClick={() => model(selectedModel === row.model ? "" : row.model)}>{row.model}　{row.images} 张</button>)}
        </div>}
    </section>;
}

export function RecordsPanel({ onOpen, onBack }: { onOpen: OpenUser; onBack: () => void }) {
    const { params, update } = useAdminParams();
    const kind = resolveAdminRecordKind(params.get("record"));
    const userId = params.get("user") || "";
    const page = Math.max(1, parseInt(params.get("p") || "", 10) || 1);
    const search = kind === "usage" ? params.get("q") || "" : "";
    const model = params.get("match") === "model" ? search : "";
    const keyword = model ? "" : search.slice(0, 128);
    const choices = kind === "wallet" || kind === "usage" ? results[kind] : undefined;
    const result = choices && Object.hasOwn(choices, params.get("result") || "") ? params.get("result")! : "";
    const days = dates.find((item) => item.value === params.get("days"))?.value || "";
    const filter = (values: Record<string, string | null>) => update({ p: null, ...values });
    const select = (record: string, q = "") => filter({ record, q, match: q ? "model" : null, result: null });
    const [selected, setSelected] = useState<LogRow | null>(null);
    const user = useQuery({
        queryKey: ["admin", "cultivation", "person", userId], enabled: Boolean(userId),
        queryFn: () => fetchAdminCultivationUser(userId), retry: false,
    });
    const logs = useQuery({
        queryKey: ["admin", "cultivation", "records", kind, userId, page, days, result, keyword, model],
        queryFn: () => fetchCultivationLog<LogRow>(kind, page, 20, userId, { days, result, keyword, model }),
    });
    const root = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        setSelected(null);
        const scroller = root.current?.closest(".cultivation-admin-content");
        if (scroller) scroller.scrollTop = 0;
    }, [kind, userId, page, days, result, keyword, model]);
    const clear = () => filter({ user: null });
    const refresh = () => { void logs.refetch(); if (userId) void user.refetch(); };
    return <div className="admin-records" ref={root}>
        <div className="admin-record-top">
            {userId ? <Button type="text" onClick={onBack} icon={<ArrowLeft className="size-4" />}>返回用户列表</Button> :
                <FindUser onSelect={(user) => filter({ user })} />}
            <JobDiagnosis userId={userId} />
        </div>
        {userId && (user.data ? <UserRecords key={userId} user={user.data} onOpen={onOpen} onClear={clear} selectedModel={model} model={(value) => select("usage", value)} /> :
            <div className="admin-owner break-all text-sm">{user.isError ? "无法读取用户信息" : "正在读取用户"} · UID {userId}
                <Button onClick={clear}>清除用户筛选</Button></div>)}
        <nav className="admin-tabs admin-record-tabs" aria-label="使用记录分类">
            {Object.entries(recordKinds).map(([key, label]) => <button type="button" key={key} aria-pressed={key === kind}
                onClick={() => { if (kind !== key) select(key); }}>{label}</button>)}
        </nav>
        <div className="admin-record-filters">
            {kind === "usage" && <AdminSearch key={userId} placeholder="筛选模型、渠道或任务编号" value={model || keyword}
                scope={model ? "仅此模型" : undefined} onChange={(q) => filter({ q, match: model && q === model ? "model" : null })} />}
            <Select aria-label="时间范围" value={days} options={dates} onChange={(days) => filter({ days })} />
            {choices && <Select aria-label="记录类型" value={result} onChange={(result) => filter({ result })}
                options={[{ value: "", label: kind === "usage" ? "全部状态" : "全部类型" }, ...Object.entries(choices).map(([value, label]) => ({ value, label }))]} />}
            {(days || result || keyword || model) && <Button type="text" onClick={() => filter({ days: null, result: null, q: null, match: null })}>重置</Button>}
            <div className="admin-toolbar-count"><span role="status">{logs.data ? `共 ${logs.data.total} 条` : ""}</span>
                <Button aria-label="刷新记录" type="text" loading={logs.isFetching} icon={<RefreshCw className="size-4" />} onClick={refresh} />
            </div>
        </div>
        {logs.isError ? <LoadError retry={refresh} /> : !logs.data ? <div className="py-10 text-center"><Spin /></div> :
            <div className="admin-journal">
                {logs.data.items.map((row) => {
                    const line = recordSummary(kind, row);
                    const id = ownerId(row);
                    return <div key={String(row.id || row.job_id)} className="admin-entry">
                        <button type="button" className="admin-entry-name" disabled={!id || userId === id} title={ownerName(row) + " " + id}
                            onClick={() => filter({ user: id })}>
                            <strong>{ownerName(row)}</strong><small>{id ? "UID " + shortUserId(id) : ""}</small>
                        </button>
                        <button type="button" className="admin-entry-body" onClick={() => setSelected(row)}>
                            <span className="admin-entry-main"><strong>{line.title}</strong><small>{line.subtitle}</small></span>
                            <span className="admin-entry-result"><strong data-tone={line.tone}>{line.state}</strong><small>{line.detail}</small></span>
                            <time>{formatTimestamp(row.created_at)}</time>
                            <ChevronRight className="size-4 text-muted-foreground" />
                        </button>
                    </div>;
                })}
                {!logs.data.items.length && <Empty className="py-10" image={Empty.PRESENTED_IMAGE_SIMPLE} description={`没有符合条件的${recordKinds[kind]}`}>
                    {page > 1 && <Button onClick={() => filter({})}>回到第一页</Button>}
                </Empty>}
            </div>}
        <PageBar total={logs.data?.total ?? 0} page={page} onPage={(p) => filter({ p: String(p) })} />
        {selected && <RecordDetail kind={kind} row={selected} onClose={() => setSelected(null)} onPerson={(user) => { setSelected(null); filter({ user }); }} />}
    </div>;
}

function RecordDetail({ kind, row, onClose, onPerson }: { kind: AdminRecordKind; row: LogRow; onClose: () => void; onPerson: (userId: string) => void }) {
    const line = recordSummary(kind, row);
    const job = String(row.job_id || row.source_job_id || "");
    const copy = useCopyText();
    return <Drawer title={recordKinds[kind] + "详情"} open size={510} rootClassName="cultivation-admin-overlay cultivation-admin-drawer" onClose={onClose}>
        <div className="admin-impact break-all">
            <strong>{line.title} · {line.state}</strong><p>{line.detail}</p>
        </div>
        <div className="mb-5 flex flex-wrap items-end gap-2">
            {ownerId(row) && <Button onClick={() => onPerson(ownerId(row))}>查看该用户记录</Button>}
            {job && <JobDiagnosis jobId={job} userId={ownerId(row)} />}
        </div>
        <dl className="admin-detail">
            {recordDetails(kind, row).map(({ key, label, value }) => <div key={key}>
                <dt>{label}</dt><dd className={key === "changes" ? "whitespace-pre-line" : undefined}>{value}
                    {key.endsWith("_id") && <Button type="text" size="small" icon={<Copy className="size-3.5" />} aria-label={"复制" + label} onClick={() => copy(value)} />}
                </dd>
            </div>)}
        </dl>
    </Drawer>;
}
