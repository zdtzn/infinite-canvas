import { useQuery } from "@tanstack/react-query";
import { App, Button, ConfigProvider, Result, Select } from "antd";
import { Activity, ArrowLeft, Bell, BookOpenCheck, ChevronRight, Crown, LayoutDashboard, RefreshCw, ScrollText, Search, ShieldCheck, Sparkles, Users } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";

import { getAdminAntThemeConfig } from "@/lib/app-theme";
import { fetchAdminCultivationUser, fetchCultivationConfiguration, type AdminCultivationUser } from "@/services/server-api";
import { useThemeStore } from "@/stores/use-theme-store";
import { useUserStore } from "@/stores/use-user-store";
import { AnnouncementAdminPanel } from "./announcement-admin-panel";
import { useAdminParams } from "./components/admin-tools";
import { ConfigurationPanel } from "./components/configuration-panel";
import { ImperialSettingsPanel } from "./components/imperial-settings-panel";
import { ImageBalanceModal } from "./components/image-balance-modal";
import { RecordsPanel } from "./components/records-panel";
import { MonitoringPanel, OverviewPanel } from "./components/system-panels";
import { UserDrawer } from "./components/user-drawer";
import { UsersPanel, type OpenUser, type UserAction } from "./components/users-panel";
import { resolveAdminSection, type AdminSectionKey } from "./navigation";
import "./admin.css";

const sections = [
    { key: "users", group: "日常管理", label: "用户与分配", icon: Users },
    { key: "records", group: "日常管理", label: "使用记录", icon: ScrollText },
    { key: "announcements", group: "日常管理", label: "公告管理", icon: Bell },
    { key: "rules", group: "规则配置", label: "成长规则", icon: BookOpenCheck },
    { key: "capabilities", group: "规则配置", label: "能力与额度", icon: ShieldCheck },
    { key: "imperial", group: "规则配置", label: "斗帝礼遇", icon: Crown },
    { key: "overview", group: "系统检查", label: "系统概况", icon: LayoutDashboard },
    { key: "monitoring", group: "系统检查", label: "运行监控", icon: Activity },
] as const;
const clearRecords = { user: null, p: null, days: null, result: null, q: null, match: null, record: null };

export default function AdminCultivationPage() {
    const theme = useThemeStore((state) => state.theme);
    const account = useUserStore((state) => state.user);
    return <ConfigProvider theme={getAdminAntThemeConfig(theme === "dark")}>
        <App className="cultivation-admin-scope h-full min-h-0">
            {account?.admin ? <AdminCultivationContent key={account.id} /> : <Result status="403" title="无权访问" subTitle="只有管理员可以进入掌教殿。" />}
        </App>
    </ConfigProvider>;
}

function AdminCultivationContent() {
    const { params, update } = useAdminParams();
    const active = resolveAdminSection(params.get("tab"));
    const section = sections.find((item) => item.key === active)!;
    const { message } = App.useApp();
    const [editor, setEditor] = useState<{ user: AdminCultivationUser; action: Exclude<UserAction, "records">; revision: number }>();
    const [focus, setFocus] = useState(0);
    const position = useRef(0);
    useEffect(() => setEditor(undefined), [active]);
    const config = useQuery({ queryKey: ["admin", "cultivation", "config"], queryFn: fetchCultivationConfiguration });
    const navigate = (key: AdminSectionKey) => {
        if (key === active) return;
        update({ tab: key === "users" ? null : key, tool: null, ...clearRecords }, true);
    };
    const open: OpenUser = (user, action) => {
        if (action === "records") {
            setEditor(undefined);
            update({ tab: "records", ...clearRecords, user: user.userId }, active !== "records");
        } else setEditor((previous) => ({ action, user, revision: (previous?.revision || 0) + 1 }));
    };
    const openById = async (id: string) => {
        try { open(await fetchAdminCultivationUser(id), "account"); }
        catch { message.error("未找到用户，请核对用户编号"); }
    };
    const findUser = () => {
        navigate("users");
        setFocus((i) => i + 1);
    };
    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k" || event.isComposing) return;
            if (editor || document.querySelector(".ant-drawer-open, .ant-modal-wrap:not([style*='display: none']), dialog[open]")) return;
            event.preventDefault();
            findUser();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [params, editor]);

    return <main className="cultivation-admin-page h-full min-h-0 overflow-hidden">
        <div className="cultivation-admin-shell">
            <aside className="cultivation-admin-sidebar">
                <div className="admin-brand"><Sparkles className="size-5" aria-hidden /><strong className="font-brush">掌教殿</strong></div>
                <nav aria-label="掌教殿管理导航">
                    {sections.map(({ key, icon: Icon, group, label }, i) => <div key={key}>
                        {sections[i - 1]?.group !== group && <p>{group}</p>}
                        <button type="button" aria-current={key === active ? "page" : undefined} onClick={() => navigate(key)}>
                            <Icon className="size-[17px]" aria-hidden />{label}
                            {key === active && <ChevronRight className="ml-auto size-4" aria-hidden />}
                        </button>
                    </div>)}
                </nav>
                <Link to="/cultivation"><ArrowLeft className="size-4" />返回命宫</Link>
            </aside>
            <div className="cultivation-admin-workspace">
                <header className="cultivation-admin-header">
                    <h1>{section.label}</h1>
                    <div className="admin-mobile-select">
                        <Select value={active} aria-label="选择管理区域" onChange={navigate} options={sections.map(({ key, label }) => ({ value: key, label }))} />
                    </div>
                    <div className="admin-header-actions">
                        {(active === "rules" || active === "capabilities" || active === "imperial") &&
                            <Button type="text" aria-label="刷新配置" icon={<RefreshCw className="size-4" />} loading={config.isFetching} onClick={() => void config.refetch()} />}
                        <button type="button" className="admin-find" onClick={findUser}>
                            <Search className="size-4" />查找用户<kbd>⌘ / Ctrl K</kbd>
                        </button>
                    </div>
                </header>
                <div className="cultivation-admin-content" key={active}>
                    {active === "users" && <UsersPanel config={config.data} onOpen={open} focus={focus} position={position} />}
                    {active === "records" && <RecordsPanel onOpen={open} onBack={() => navigate("users")} />}
                    {(active === "rules" || active === "capabilities") &&
                        <ConfigurationPanel section={active} config={config.data} error={config.isError} retry={config.refetch} />}
                    {active === "imperial" && <ImperialSettingsPanel current={config.data?.imperial} error={config.isError || (config.isSuccess && !config.data.imperial)} retry={config.refetch} />}
                    {active === "announcements" && <AnnouncementAdminPanel />}
                    {active === "monitoring" && <MonitoringPanel />}
                    {active === "overview" && <OverviewPanel onOpenUser={openById} onNavigate={navigate}
                        onOpenAuditRecords={() => update({ ...clearRecords, tab: "records", record: "audit-logs" }, true)} />}
                </div>
            </div>
        </div>
        {editor && (editor.action === "balance" ?
            <ImageBalanceModal key={editor.user.userId} user={editor.user} onClose={() => setEditor(undefined)} /> :
            <UserDrawer key={editor.revision} user={editor.user} tab={editor.action} onOpen={open}
                config={config.data} onClose={() => setEditor(undefined)} />)}
    </main>;
}
