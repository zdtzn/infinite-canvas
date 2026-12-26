import { useQuery } from "@tanstack/react-query";
import { Button, Dropdown, Empty, Select, Spin, Tooltip } from "antd";
import { BookOpen, ChevronDown, Gauge, History, Plus, RefreshCw, UserRoundCog } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";

import { cultivationRealmHero } from "@/features/cultivation/realm-hero";
import { cultivationStageLabel } from "@/features/cultivation/utils";
import { fetchAdminCultivationUsers, type AdminCultivationUser, type CultivationConfiguration } from "@/services/server-api";
import { AdminSearch, LoadError, PageBar, useAdminParams } from "./admin-tools";
import { UserIdentity } from "./user-identity";

export type UserAction = "balance" | "quota" | "growth" | "account" | "records";
export type OpenUser = (user: AdminCultivationUser, action: UserAction) => void;

export const accountStatusOptions = [
    { value: "NORMAL", label: "正常" },
    { value: "DISABLED", label: "已停用" },
    { value: "BANNED", label: "已封禁" },
];

export function UsersPanel({ config, focus, onOpen, position }: {
    config?: CultivationConfiguration; focus: number; onOpen: OpenUser; position: RefObject<number>;
}) {
    const { params, update } = useAdminParams();
    const search = params.get("search") || "";
    const realmId = params.get("realm") || "";
    const status = params.get("status") || "";
    const page = Math.max(1, parseInt(params.get("page") || "", 10) || 1);
    const [typing, setTyping] = useState(false);
    const root = useRef<HTMLDivElement>(null);
    const users = useQuery({
        queryKey: ["admin", "cultivation", "users", page, search, realmId, status],
        queryFn: () => fetchAdminCultivationUsers(page, 20, search, { realmId, status }),
    });
    const filter = (changes: Record<string, string | null>) => {
        position.current = 0;
        update({ page: null, ...changes });
    };
    useLayoutEffect(() => {
        const scroller = root.current?.closest(".cultivation-admin-content");
        if (!scroller || !users.data) return;
        scroller.scrollTop = position.current;
        const scroll = () => { position.current = scroller.scrollTop; };
        scroller.addEventListener("scroll", scroll);
        return () => scroller.removeEventListener("scroll", scroll);
    }, [position, page, search, realmId, status, Boolean(users.data)]);

    const filtered = search || realmId || status;
    return <div ref={root} className="admin-users">
        <div className="admin-toolbar">
            <AdminSearch value={search} busy={setTyping} placeholder="搜索昵称或 UID" focus={focus} onChange={(search) => filter({ search })} />
            <Select virtual={false} aria-label="按境界筛选" value={realmId} onChange={(realm) => filter({ realm })}
                options={[{ value: "", label: "全部境界" }, ...(config?.realms || []).map((r) => ({ value: r.id, label: r.name }))]} />
            <Select aria-label="按状态筛选" value={status} onChange={(status) => filter({ status })}
                options={[{ value: "", label: "全部状态" }, ...accountStatusOptions]} />
            {filtered && <Button type="text" onClick={() => filter({ realm: null, status: null, search: null })}>重置</Button>}
            <div className="admin-toolbar-count">
                <span role="status">{users.data && !typing ? `${filtered ? "找到" : "共"} ${users.data.total.toLocaleString()} 位用户` : "查询中…"}</span>
                <Tooltip title="刷新用户"><Button aria-label="刷新用户" type="text" icon={<RefreshCw className="size-4" />}
                    loading={users.isFetching} onClick={() => void users.refetch()} /></Tooltip>
            </div>
        </div>
        {users.isError ? <LoadError retry={users.refetch} /> : users.isLoading ? <div className="py-12 text-center"><Spin /></div> :
            <div inert={typing} className={typing ? "opacity-50" : undefined}>
                <div className="admin-directory" role="list" aria-label="用户列表">
                    <div className="admin-person admin-person-head" aria-hidden="true">
                        <span>用户 / 状态</span><span>境界与修为</span><span>灵卷 / 生图权限</span><span>其他服务</span>
                        <span>出图量</span><span>操作</span>
                    </div>
                    {users.data?.items.map((user) => <UserRow key={user.userId} user={user} onOpen={onOpen} />)}
                    {!users.data?.items.length && <Empty className="py-9" image={Empty.PRESENTED_IMAGE_SIMPLE} description={page > 1 ? "本页已无用户" : filtered ? "没有符合条件的用户" : "暂无用户"}>
                        {page > 1 && <Button onClick={() => filter({})}>回到第一页</Button>}
                    </Empty>}
                </div>
                <PageBar total={users.data?.total ?? 0} page={page} onPage={(p) => filter({ page: p > 1 ? String(p) : null })} />
            </div>}
    </div>;
}

function UserRow({ user, onOpen }: { user: AdminCultivationUser; onOpen: OpenUser }) {
    const name = user.displayName;
    const quota = user.proxyQuota;
    const stage = cultivationStageLabel(user.realmName, user.stageName);
    const open = (action: UserAction) => onOpen(user, action);
    return <div role="listitem" className="admin-person" data-user-id={user.userId}>
        <div className="admin-person-title">
            <button type="button" title={name + " · " + user.userId} onClick={() => open("account")} className="min-w-0 text-left">
                <UserIdentity user={user} />
            </button>
            <span className="admin-state" data-status={user.status}>{user.isAdmin ? "管理员" : accountStatusOptions.find((i) => i.value === user.status)?.label || user.status}</span>
        </div>
        <button type="button" className="admin-person-stage" aria-label={`调整 ${name} 的境界与修为`} onClick={() => open("growth")}>
            <img loading="lazy" decoding="async" alt="" src={cultivationRealmHero(user.realmId).badgeSrc} />
            <span><strong title={stage}>{stage}</strong><small>{user.nextStageName ? `${user.currentXp} / ${user.requiredXp}` : "已达顶峰"}</small></span>
        </button>
        <div className="admin-person-credit">
            <strong>{(user.paidImages ?? 0).toLocaleString()} <span>灵卷</span></strong>
            <small>{user.unlimited ? "生图不限次" : user.isAdmin ? `今日剩 ${user.remainingToday} 次` : "按灵卷生图"}</small>
        </div>
        <button type="button" className="admin-person-quota" aria-label={`设置 ${name} 的服务额度`} onClick={() => open("quota")}>
            <strong>{!quota ? "未读取" : quota.unlimited ? "不限次" : `剩 ${quota.remainingToday} / ${quota.dailyLimit}`}</strong>
            <small><span className="admin-quota-source">{quota?.unlimitedOverride || quota?.dailyLimitOverride != null ? "单独设置" : "跟随境界"}</span><span className="admin-quota-mobile">其他服务</span> · {user.maxConcurrency} 并发</small>
        </button>
        <button type="button" className="admin-person-count" aria-label={`查看 ${name} 的生成用量`} onClick={() => open("records")}>
            <strong>今日 {user.todaySuccessfulImages ?? 0} 张</strong><small>累计 {user.totalImages.toLocaleString()} 张</small>
        </button>
        <div className="admin-row-actions">
            <Button className="admin-assign" aria-label={`调整 ${name} 的灵卷余额`} icon={<Plus className="size-4" aria-hidden />} onClick={() => open("balance")}>分配灵卷</Button>
            <Button type="text" aria-label={`查看 ${name} 的使用记录`} icon={<History className="size-4" aria-hidden />} onClick={() => open("records")}>记录</Button>
            <Dropdown trigger={["click"]} placement="bottomRight" menu={{
                onClick: ({ key }) => open(key as UserAction),
                items: [
                    { key: "quota", label: "分配服务额度", icon: <Gauge className="size-4" /> },
                    { key: "growth", label: "境界与修为", icon: <BookOpen className="size-4" /> },
                    { key: "account", label: "账号与留言", icon: <UserRoundCog className="size-4" /> },
                ],
            }}>
                <Button type="text" title="服务额度、境界与账号设置" aria-label={`管理 ${name}`}>管理<ChevronDown className="size-3.5" aria-hidden /></Button>
            </Dropdown>
        </div>
    </div>;
}
