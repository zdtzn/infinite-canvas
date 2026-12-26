import { useQuery } from "@tanstack/react-query";
import { Button, Tag, Tooltip } from "antd";
import { Activity, ArrowUpRight, Bell, BookOpenCheck, CheckCircle2, ChevronRight, CircleAlert, CircleGauge, Database, RefreshCw, ScrollText, ServerCog, Settings2, ShieldCheck, TrendingUp, Users } from "lucide-react";
import type { ReactNode } from "react";

import { cultivationRealmHero } from "@/features/cultivation/realm-hero";
import { cultivationStageLabel } from "@/features/cultivation/utils";
import { friendlyErrorMessage } from "@/lib/friendly-error";
import { formatBytes } from "@/lib/image-utils";
import { fetchAdminChannelMetrics, fetchAdminCultivationUsers, fetchAdminMetrics, fetchCultivationConfiguration, fetchCultivationLog, type AdminChannelMetric, type AdminMetrics } from "@/services/server-api";
import type { AdminSectionKey } from "../navigation";
import { auditActionLabel, formatDuration, formatTimestamp, type LogRow } from "../record-labels";
import { ModelCoverage } from "./model-coverage";
import { PerformancePanel } from "./performance-panel";
import { UserIdentity } from "./user-identity";

export function OverviewPanel({ onOpenUser, onNavigate, onOpenAuditRecords }: { onOpenUser: (userId: string) => void; onNavigate: (section: AdminSectionKey) => void; onOpenAuditRecords: () => void }) {
    const system = useQuery({ queryKey: ["admin", "metrics"], queryFn: fetchAdminMetrics, refetchInterval: 30_000 });
    const channels = useQuery({ queryKey: ["admin", "channels", "metrics", 7], queryFn: () => fetchAdminChannelMetrics(7), refetchInterval: 30_000 });
    const config = useQuery({ queryKey: ["admin", "cultivation", "config"], queryFn: fetchCultivationConfiguration });
    const users = useQuery({ queryKey: ["admin", "cultivation", "users", "overview"], queryFn: () => fetchAdminCultivationUsers(1, 5, "") });
    const audits = useQuery({ queryKey: ["admin", "cultivation", "audit-logs", 1, 6, "overview"], queryFn: () => fetchCultivationLog<LogRow>("audit-logs", 1, 6) });
    const jobs = system.data?.jobs;
    const activeJobs = jobs ? (jobs.queued ?? 0) + (jobs.running ?? 0) : undefined;
    const channelItems = channels.data?.items || [];
    const channelIssues = channelItems.filter((channel) => channel.status === "degraded" || channel.status === "unavailable");
    const realms = (config.data?.realms || []).filter((realm) => realm.active).sort((left, right) => left.sortOrder - right.sortOrder);
    const enabledCapabilities = config.data?.capabilities.filter((capability) => capability.active).length;
    const failedJobs = jobs ? jobs.failed ?? 0 : undefined;

    return (
        <div className="cultivation-admin-dashboard">
            <div className="cultivation-monitoring-freshness" role="status">
                <span>当前服务实例 · {system.isError ? "读取失败，请刷新重试" : system.dataUpdatedAt ? `最近读取 ${formatTimestamp(system.dataUpdatedAt)}` : "正在读取数据…"}</span>
                <Button type="text" onClick={() => void Promise.all([system.refetch(), channels.refetch(), users.refetch(), audits.refetch(), config.refetch()])}
                    icon={<RefreshCw className="size-4" />}>刷新数据</Button>
            </div>

            <section className="cultivation-admin-metric-strip cultivation-overview-metrics">
                <AdminMetric icon={<Users className="size-4" />} label="用户总数" value={formatMetricValue(system.data?.users)} delta="平台账户" />
                <AdminMetric icon={<ServerCog className="size-4" />} label="接入渠道" value={formatMetricValue(system.data?.channels)} delta="已配置" />
                <AdminMetric icon={<Activity className="size-4" />} label="运行中任务" value={formatMetricValue(activeJobs)} tone={activeJobs ? "active" : undefined} delta="队列 + 执行" />
                <AdminMetric icon={<CheckCircle2 className="size-4" />} label="累计完成" value={formatMetricValue(jobs?.succeeded)} delta="生成任务" />
                <AdminMetric icon={<CircleAlert className="size-4" />} label="累计失败" value={formatMetricValue(failedJobs)} tone={failedJobs ? "danger" : undefined} delta="需要关注" />
                <AdminMetric icon={<ShieldCheck className="size-4" />} label="开放能力" value={formatMetricValue(enabledCapabilities)} delta="全局开关" />
            </section>

            <section className="cultivation-admin-dashboard-grid cultivation-admin-dashboard-grid-main">
                <div className="cultivation-admin-panel cultivation-admin-realm-panel">
                    <div className="cultivation-admin-panel-header">
                        <div>
                            <h2>境界体系</h2>
                            <p>当前已启用的修炼层级与阶段规模。</p>
                        </div>
                        <Button type="text" icon={<ArrowUpRight className="size-4" />} onClick={() => onNavigate("rules")}>
                            查看详情
                        </Button>
                    </div>
                    <div className="cultivation-admin-realm-rail">
                        {realms.map((realm, index) => {
                            const realmHero = cultivationRealmHero(realm.id);
                            return (
                                <div key={realm.id} className="cultivation-admin-realm-node">
                                    <div className="cultivation-admin-realm-node-badge" aria-hidden="true">
                                        <img src={realmHero.badgeSrc} alt="" loading="lazy" decoding="async" />
                                    </div>
                                    <div className="cultivation-admin-realm-node-copy">
                                        <span className="cultivation-admin-realm-node-order">{String(index + 1).padStart(2, "0")}</span>
                                        <strong>{realm.name}</strong>
                                        <span>{realm.stages.filter((stage) => stage.active).length} 个阶段</span>
                                    </div>
                                    <div className="cultivation-admin-realm-node-aura" aria-hidden="true">
                                        <img src={realmHero.auraSrc} alt="" loading="lazy" decoding="async" />
                                    </div>
                                </div>
                            );
                        })}
                        {!config.isLoading && !realms.length ? <AdminEmptyLine text="暂无已启用境界配置" /> : null}
                    </div>
                    <div className="cultivation-admin-panel-footnote">
                        <span>
                            <Database className="size-3.5" />
                            {config.isError ? "读取配置失败" : config.isLoading ? "正在读取" : "已启用境界"}
                        </span>
                        <span>
                            {realms.length} 个境界 · {realms.reduce((total, realm) => total + realm.stages.filter((s) => s.active).length, 0)} 个阶段
                        </span>
                    </div>
                </div>

                <div className="cultivation-admin-panel cultivation-admin-quick-panel">
                    <div className="cultivation-admin-panel-header">
                        <div>
                            <h2>快捷管理</h2>
                            <p>常用配置入口。</p>
                        </div>
                    </div>
                    <div className="cultivation-admin-quick-grid">
                        <OverviewQuickLink icon={<ScrollText className="size-4" />} title="使用记录" detail="查单、灵卷与登录" onClick={() => onNavigate("records")} />
                        <OverviewQuickLink icon={<Users className="size-4" />} title="用户管理" detail="境界、修为、额度" onClick={() => onNavigate("users")} />
                        <OverviewQuickLink icon={<BookOpenCheck className="size-4" />} title="成长规则" detail="阶段与突破反馈" onClick={() => onNavigate("rules")} />
                        <OverviewQuickLink icon={<ShieldCheck className="size-4" />} title="能力与额度" detail="开放能力与奖励" onClick={() => onNavigate("capabilities")} />
                        <OverviewQuickLink icon={<Bell className="size-4" />} title="公告管理" detail="发布平台通知" onClick={() => onNavigate("announcements")} />
                        <OverviewQuickLink icon={<ServerCog className="size-4" />} title="运行监控" detail="渠道与服务状态" onClick={() => onNavigate("monitoring")} />
                    </div>
                </div>
            </section>

            <section className="cultivation-admin-dashboard-grid cultivation-admin-dashboard-grid-bottom">
                <div className="cultivation-admin-panel">
                    <div className="cultivation-admin-panel-header">
                        <div>
                            <h2>任务与服务</h2>
                            <p>当前实例的累计数据与最近一次状态。</p>
                        </div>
                        <Button type="text" icon={<ArrowUpRight className="size-4" />} onClick={() => onNavigate("monitoring")}>
                            打开监控
                        </Button>
                    </div>
                    <div className="cultivation-admin-pulse-list">
                        <OverviewPulse icon={<TrendingUp className="size-4" />} label="任务处理" value={`${formatMetricValue(jobs?.succeeded)} 完成`} detail={`${formatMetricValue(activeJobs)} 条正在处理`} tone="good" />
                        <OverviewPulse icon={<ServerCog className="size-4" />} label="服务运行" value={formatUptime(system.data?.uptimeSeconds)} detail={system.data ? `内存 ${formatBytes(system.data.memory.rss)}` : "等待数据"} />
                        <OverviewPulse
                            icon={<CircleAlert className="size-4" />}
                            label="异常渠道"
                            value={formatMetricValue(channels.data ? channelIssues.length : undefined)}
                            detail={channels.isError ? "读取失败，请刷新重试" : !channels.data ? "正在读取渠道状态" : channelIssues.length ? "请前往运行监控处理" : "当前没有异常渠道"}
                            tone={channels.data ? channelIssues.length ? "warning" : "good" : undefined}
                        />
                    </div>
                </div>

                <div className="cultivation-admin-panel">
                    <div className="cultivation-admin-panel-header">
                        <div>
                            <h2>最近管理动态</h2>
                            <p>规则和用户变更记录。</p>
                        </div>
                        <Button type="text" icon={<ArrowUpRight className="size-4" />} onClick={onOpenAuditRecords}>
                            全部记录
                        </Button>
                    </div>
                    <div className="cultivation-audit-list">
                        {(audits.data?.items || []).map((row) => {
                            const targetName = String(row.target_name || "").trim();
                            return (
                                <div key={String(row.id || JSON.stringify(row))}>
                                    <div className="cultivation-audit-icon">
                                        <Settings2 className="size-4" aria-hidden="true" />
                                    </div>
                                    <div className="min-w-0 flex-1">
                                        <div className="truncate text-sm font-medium">{auditActionLabel(String(row.action || ""))}</div>
                                        <div className="mt-1 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                                            {targetName ? (
                                                <button type="button" className="cultivation-log-user" onClick={() => onOpenUser(String(row.target_user_id || ""))}>
                                                    {targetName}
                                                </button>
                                            ) : (
                                                <span>系统规则</span>
                                            )}
                                            <span>·</span>
                                            <span className="truncate">{formatTimestamp(row.created_at)}</span>
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                        {!audits.isLoading && !audits.data?.items.length ? <AdminEmptyLine text="暂无管理操作记录" /> : null}
                    </div>
                </div>
            </section>

            <section className="cultivation-admin-panel cultivation-admin-recent-users">
                <div className="cultivation-admin-panel-header">
                    <div>
                        <h2>修炼者概览</h2>
                        <p>快速查看最近用户的境界与成长进度。</p>
                    </div>
                    <Button type="text" icon={<ArrowUpRight className="size-4" />} onClick={() => onNavigate("users")}>
                        查看全部用户
                    </Button>
                </div>
                <div className="cultivation-admin-user-strip">
                    {(users.data?.items || []).map((user) => (
                        <button type="button" key={user.userId} className="cultivation-admin-user-card" onClick={() => onOpenUser(user.userId)}>
                            <UserIdentity user={user} />
                            <span>{cultivationStageLabel(user.realmName, user.stageName)}</span>
                        </button>
                    ))}
                    {!users.isLoading && !users.data?.items.length ? <AdminEmptyLine text="暂无用户数据" /> : null}
                </div>
            </section>
        </div>
    );
}

function OverviewQuickLink({ icon, title, detail, onClick }: { icon: ReactNode; title: string; detail: string; onClick: () => void }) {
    return (
        <button type="button" className="cultivation-admin-quick-link" onClick={onClick}>
            <span className="cultivation-admin-quick-icon">{icon}</span>
            <span className="min-w-0">
                <strong>{title}</strong>
                <small>{detail}</small>
            </span>
            <ChevronRight className="ml-auto size-4" aria-hidden="true" />
        </button>
    );
}

function OverviewPulse({ icon, label, value, detail, tone }: { icon: ReactNode; label: string; value: string; detail: string; tone?: "good" | "warning" }) {
    return (
        <div className={`cultivation-admin-pulse-row ${tone ? `is-${tone}` : ""}`}>
            <span className="cultivation-admin-pulse-icon">{icon}</span>
            <div className="min-w-0 flex-1">
                <span>{label}</span>
                <strong>{value}</strong>
            </div>
            <small>{detail}</small>
        </div>
    );
}

export function MonitoringPanel() {
    const channels = useQuery({
        queryKey: ["admin", "channels", "metrics", 7],
        queryFn: () => fetchAdminChannelMetrics(7),
        refetchInterval: 30_000,
    });
    const system = useQuery({
        queryKey: ["admin", "metrics"],
        queryFn: fetchAdminMetrics,
        refetchInterval: 30_000,
    });
    const backup = system.data?.backup;
    const jobs = system.data?.jobs;
    const activeJobs = jobs ? (jobs.queued ?? 0) + (jobs.running ?? 0) : undefined;
    const channelItems = channels.data?.items || [];
    const abnormalChannels = channelItems.filter((channel) => channel.status === "degraded" || channel.status === "unavailable").length;

    return (
        <div className="space-y-5">
            <section className="cultivation-admin-panel">
                <div className="cultivation-admin-metric-strip">
                    <AdminMetric label="运行中任务" value={formatMetricValue(activeJobs)} tone={activeJobs ? "active" : undefined} />
                    <AdminMetric label="正常渠道" value={formatMetricValue(channels.data ? channelItems.length - abnormalChannels : undefined)} />
                    <AdminMetric label="异常渠道" value={formatMetricValue(channels.data ? abnormalChannels : undefined)} tone={abnormalChannels ? "warning" : undefined} />
                    <AdminMetric label="服务运行时间" value={formatUptime(system.data?.uptimeSeconds)} />
                    <AdminMetric label="内存占用" value={system.data ? formatBytes(system.data.memory.rss) : "—"} />
                </div>
                <div className="cultivation-monitoring-freshness" role={system.isError || channels.isError ? "alert" : "status"}>
                    <span>{system.isError || channels.isError ? "部分数据读取失败，已有数据为上次快照。" : system.isFetching || channels.isFetching ? "正在读取运行状态…" : `最近读取 ${formatTimestamp(Math.max(system.dataUpdatedAt, channels.dataUpdatedAt))}`}</span>
                    {system.isError || channels.isError ? <Button onClick={() => void Promise.all([system.refetch(), channels.refetch()])}>重试读取</Button> : null}
                </div>
            </section>
            <ModelCoverage />
            <section className="cultivation-admin-panel">
                <div className="cultivation-admin-panel-header">
                    <div>
                        <h2>渠道状态</h2>
                        <p>最近 7 天的成功率、平均耗时、运行任务和错误摘要。</p>
                    </div>
                    <Tooltip title="刷新渠道与备份状态">
                        <Button type="text" icon={<RefreshCw className={`size-4 ${channels.isFetching || system.isFetching ? "animate-spin" : ""}`} />} aria-label="刷新渠道状态" onClick={() => void Promise.all([channels.refetch(), system.refetch()])} />
                    </Tooltip>
                </div>
                <div className="admin-service-list">
                    {channelItems.map((row) => <details key={row.userId + ":" + row.channelId}>
                        <summary>
                            <strong>{row.channelName}</strong><ChannelStatusTag status={row.status} />
                            <span>成功率 {row.successRate === null ? "—" : row.successRate + "%"}</span>
                            <span>{row.activeJobs} 个运行中</span>
                            <ChevronRight className="size-4" />
                        </summary>
                        <div>
                            <span>归属　{row.ownerName}</span><span>地址　{row.host}</span>
                            <span>图片　{row.successImages} 成功 / {row.failedImages} 失败</span>
                            <span>平均耗时　{formatDuration(row.avgDurationMs)}</span><span>P95 耗时　{formatDuration(row.p95DurationMs)}</span>
                            <span>最近使用　{row.lastUsedAt ? formatTimestamp(row.lastUsedAt) : "尚未使用"}</span>
                            {row.lastError && <span className="admin-error">最近错误　{friendlyErrorMessage(row.lastError)}</span>}
                        </div>
                    </details>)}
                    {!channelItems.length && <AdminEmptyLine text={channels.isError ? "渠道状态加载失败" : channels.isFetching ? "正在读取…" : "暂无渠道"} />}
                </div>
            </section>

            <section className="cultivation-admin-panel">
                <div className="cultivation-admin-section-heading">
                    <div>
                        <h2>系统维护</h2>
                        <p>查看数据备份和无主资源清理状态。</p>
                    </div>
                </div>
                <div className="cultivation-maintenance-list">
                    <MaintenanceRow icon={<ShieldCheck className="size-4" />} title="自动备份" status={system.isError || backup?.lastError ? "error" : backup?.enabled ? "healthy" : "disabled"} detail={backupSummary(system.data?.backup, system.isError)} />
                    <MaintenanceRow
                        icon={<CircleGauge className="size-4" />}
                        title="资源清理"
                        status={system.data?.assetGc.lastError ? "error" : system.data?.assetGc.enabled ? "healthy" : "disabled"}
                        detail={assetGcSummary(system.data?.assetGc, system.isError)}
                    />
                </div>
            </section>
            <PerformancePanel />
        </div>
    );
}

function AdminMetric({ label, value, tone, icon, delta }: { label: string; value: string; tone?: "active" | "warning" | "danger"; icon?: ReactNode; delta?: string }) {
    return (
        <div className={`cultivation-admin-metric ${tone ? `is-${tone}` : ""}`}>
            <div className="cultivation-admin-metric-label">
                {icon ? <span className="cultivation-admin-metric-icon">{icon}</span> : null}
                <span>{label}</span>
            </div>
            <strong>{value}</strong>
            {delta ? <small>{delta}</small> : null}
        </div>
    );
}

function AdminEmptyLine({ text }: { text: string }) {
    return (
        <div className="cultivation-admin-empty-line">
            <ShieldCheck className="size-4" aria-hidden="true" />
            <span>{text}</span>
        </div>
    );
}

function MaintenanceRow({ icon, title, status, detail }: { icon: ReactNode; title: string; status: "healthy" | "disabled" | "error"; detail: string }) {
    const labels = {
        healthy: { text: "正常", color: "green" },
        disabled: { text: "未启用", color: undefined },
        error: { text: "需处理", color: "red" },
    } as const;
    const label = labels[status];
    return (
        <div>
            <div className="cultivation-maintenance-icon">{icon}</div>
            <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                    <span className="font-medium">{title}</span>
                    <Tag color={label.color}>{label.text}</Tag>
                </div>
                <p>{detail}</p>
            </div>
        </div>
    );
}

function ChannelStatusTag({ status }: { status: AdminChannelMetric["status"] }) {
    const labels: Record<AdminChannelMetric["status"], { label: string; color?: string }> = {
        idle: { label: "未使用" },
        active: { label: "运行中", color: "processing" },
        healthy: { label: "正常", color: "green" },
        degraded: { label: "需关注", color: "orange" },
        unavailable: { label: "异常", color: "red" },
    };
    const item = labels[status];
    return <Tag color={item.color}>{item.label}</Tag>;
}

function formatMetricValue(value: unknown) {
    const number = Number(value);
    return Number.isFinite(number) ? number.toLocaleString("zh-CN") : "—";
}

function formatUptime(value: unknown) {
    const seconds = Number(value);
    if (!Number.isFinite(seconds) || seconds < 0) return "—";
    const days = Math.floor(seconds / 86_400);
    const hours = Math.floor((seconds % 86_400) / 3_600);
    if (days) return `${days} 天 ${hours} 小时`;
    const minutes = Math.floor(seconds / 60);
    return hours ? `${hours} 小时 ${minutes % 60} 分` : `${minutes} 分钟`;
}

function backupSummary(backup: AdminMetrics["backup"] | undefined, loadingError: boolean) {
    if (loadingError) return "备份状态读取失败，请刷新后重试。";
    if (!backup?.enabled) return "自动备份当前未启用。";
    if (backup.lastError) return `最近备份失败：${backup.lastError}`;
    if (!backup.lastCompletedAt) return "自动备份已启用，正在等待首次一致性快照。";
    return `最近完成于 ${formatTimestamp(backup.lastCompletedAt)}${backup.lastBytes ? `，大小 ${formatBytes(backup.lastBytes)}` : ""}，保留 ${backup.retentionCount} 份。`;
}

function assetGcSummary(assetGc: AdminMetrics["assetGc"] | undefined, loadingError: boolean) {
    if (loadingError) return "资源清理状态读取失败，请刷新后重试。";
    if (!assetGc?.enabled) return "无主资源自动清理当前未启用。";
    if (assetGc.lastError) return `最近清理失败：${assetGc.lastError}`;
    if (assetGc.running) return "正在清理无主资源。";
    if (!assetGc.lastCompletedAt) return "自动清理已启用，正在等待首次执行。";
    return `最近完成于 ${formatTimestamp(assetGc.lastCompletedAt)}，移除 ${assetGc.lastRemovedAssets} 条资源记录和 ${assetGc.lastRemovedFiles} 个文件。`;
}
