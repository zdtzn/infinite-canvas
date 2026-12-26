import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { App, Button, Drawer, Empty, Form, Input, Result, Segmented, Select, Switch, Table, Tag, Tooltip } from "antd";
import type { ColumnsType } from "antd/es/table";
import { Archive, Bell, Edit3, Plus, RefreshCw, Monitor, Smartphone } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useBeforeUnload, useBlocker } from "react-router-dom";

import { useUserStore } from "@/stores/use-user-store";
import { AnnouncementCard } from "@/pages/announcements";
import { DEFAULT_ANNOUNCEMENT_STYLE, normalizeAnnouncementStyle } from "@/lib/announcement-style";
import { AnnouncementStyleFields } from "./components/announcement-style-fields";
import { announcementFormSnapshot } from "./announcement-form";
import { createAdminAnnouncement, fetchAdminAnnouncements, updateAdminAnnouncement, type AnnouncementInput, type AnnouncementStatus, type AnnouncementType, type SystemAnnouncement } from "@/services/server-api";

type AnnouncementFormValues = AnnouncementInput;

const typeOptions: Array<{ value: AnnouncementType; label: string }> = [
    { value: "update", label: "功能更新" },
    { value: "notice", label: "平台通知" },
    { value: "maintenance", label: "维护提醒" },
];

const statusOptions: Array<{ value: AnnouncementStatus; label: string }> = [
    { value: "draft", label: "草稿" },
    { value: "published", label: "已发布" },
    { value: "archived", label: "已归档" },
];

export function AnnouncementAdminPanel() {
    const { message, modal } = App.useApp();
    const queryClient = useQueryClient();
    const [form] = Form.useForm<AnnouncementFormValues>();
    const selectedStatus = Form.useWatch("status", form);
    const values = Form.useWatch([], { form, preserve: true }) as Partial<AnnouncementFormValues> | undefined;
    const [page, setPage] = useState(1);
    const [search, setSearch] = useState("");
    const [searchDraft, setSearchDraft] = useState("");
    const [type, setType] = useState<AnnouncementType | "">("");
    const [status, setStatus] = useState<AnnouncementStatus | "">("");
    const [drawerOpen, setDrawerOpen] = useState(false);
    const author = useUserStore((state) => state.user);
    const [previewDevice, setPreviewDevice] = useState<"adaptive" | "mobile">("adaptive");
    const [editing, setEditing] = useState<SystemAnnouncement | null>(null);
    const openingSnapshot = useRef("");
    const submitting = useRef(false);
    const query = useQuery({
        queryKey: ["admin", "announcements", page, search, type, status],
        queryFn: () => fetchAdminAnnouncements({ page, pageSize: 20, search, type, status }),
    });
    const saveMutation = useMutation({
        mutationFn: ({ id, values }: { id?: string; values: AnnouncementFormValues }) => (id ? updateAdminAnnouncement(id, values) : createAdminAnnouncement(values)),
        onSuccess: ({ item }) => {
            setDrawerOpen(false);
            void queryClient.invalidateQueries({ queryKey: ["admin", "announcements"] });
            void queryClient.invalidateQueries({ queryKey: ["announcements"] });
            message.success(item.status === "published" ? "公告已发布" : item.status === "archived" ? "公告已归档" : "公告草稿已保存");
        },
        onError: (error) => { message.error(error instanceof Error ? error.message : "公告保存失败"); },
    });
    const archiveMutation = useMutation({
        mutationFn: (id: string) => updateAdminAnnouncement(id, { status: "archived" }),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: ["admin", "announcements"] });
            void queryClient.invalidateQueries({ queryKey: ["announcements"] });
            message.success("公告已归档");
        },
        onError: (error) => message.error(error instanceof Error ? error.message : "公告归档失败"),
    });

    useEffect(() => setPage(1), [search, type, status]);

    const formStatusOptions = editing?.status === "archived" ? statusOptions.map((option) => (option.value === "archived" ? { ...option, disabled: true } : option)) : statusOptions.filter((option) => option.value !== "archived");
    const hasUnsavedChanges = () => drawerOpen && announcementFormSnapshot(form.getFieldsValue(true)) !== openingSnapshot.current;
    const dirty = hasUnsavedChanges();
    const submitLabel = selectedStatus === "published" ? (editing?.status === "published" ? "保存修改" : "发布公告") : selectedStatus === "draft" ? "保存草稿" : "保存修改";
    const blocker = useBlocker(({ currentLocation, nextLocation }) => drawerOpen && (hasUnsavedChanges() || saveMutation.isPending) && (currentLocation.pathname !== nextLocation.pathname || new URLSearchParams(nextLocation.search).get("tab") !== "announcements"));
    useBeforeUnload((event) => {
        if (drawerOpen && (hasUnsavedChanges() || saveMutation.isPending)) {
            event.preventDefault();
            event.returnValue = "";
        }
    });

    useEffect(() => {
        if (blocker.state !== "blocked") return;
        if (saveMutation.isPending) {
            message.info("公告正在保存，请稍候再离开");
            blocker.reset();
            return;
        }
        const confirmation = modal.confirm({
            title: "放弃未保存的公告？",
            content: "离开后，本次修改不会保存。",
            okText: "放弃修改并离开",
            cancelText: "继续编辑",
            onOk: () => blocker.proceed(),
            onCancel: () => blocker.reset(),
        });
        return () => confirmation.destroy();
    }, [blocker, saveMutation.isPending, message, modal]);

    const openCreate = () => {
        form.resetFields();
        setEditing(null);
        const nextValues: AnnouncementFormValues = { title: "", summary: "", content: "", type: "notice", status: "draft", pinned: false, style: normalizeAnnouncementStyle(null) };
        openingSnapshot.current = announcementFormSnapshot(nextValues);
        form.setFieldsValue(nextValues);
        setDrawerOpen(true);
    };

    const openEdit = (item: SystemAnnouncement) => {
        form.resetFields();
        setEditing(item);
        const nextValues: AnnouncementFormValues = {
            title: item.title,
            summary: item.summary,
            content: item.content,
            type: item.type,
            status: item.status,
            pinned: item.pinned,
            style: normalizeAnnouncementStyle(item.style),
        };
        openingSnapshot.current = announcementFormSnapshot(nextValues);
        form.setFieldsValue(nextValues);
        setDrawerOpen(true);
    };

    const closeDrawer = () => {
        if (saveMutation.isPending) return;
        if (announcementFormSnapshot(form.getFieldsValue(true)) === openingSnapshot.current) {
            setDrawerOpen(false);
            return;
        }
        modal.confirm({
            title: "放弃未保存的公告？",
            content: "关闭后，本次修改不会保存。",
            okText: "放弃修改",
            cancelText: "继续编辑",
            onOk: () => {
                setDrawerOpen(false);
                form.resetFields();
            },
        });
    };

    const submit = async () => {
        if (submitting.current || saveMutation.isPending || !dirty) return;
        submitting.current = true;
        let confirming = false;
        try {
            const values = await form.validateFields();
            const save = () => saveMutation.mutateAsync({ id: editing?.id, values });
            if (values.status === "published" && editing?.status !== "published") {
                confirming = true;
                modal.confirm({
                    title: editing ? "发布这条公告？" : "立即发布公告？",
                    content: "发布后，用户登录时会自动看到未读公告，确认“我知道了”后不再提醒，也可以稍后在顶部公告入口阅读。",
                    okText: "确认发布",
                    cancelText: "继续编辑",
                    onOk: save,
                    afterClose: () => { submitting.current = false; },
                });
                return;
            }
            await save();
        } finally {
            if (!confirming) submitting.current = false;
        }
    };

    const columns: ColumnsType<SystemAnnouncement> = [
        {
            title: "公告",
            key: "announcement",
            width: 330,
            render: (_value, item) => (
                <div className="announcement-admin-title-cell">
                    <div>
                        <strong>{item.title}</strong>
                        {item.pinned ? <Tag color="gold">置顶</Tag> : null}
                    </div>
                    <span>{item.summary || item.content.slice(0, 90)}</span>
                </div>
            ),
        },
        { title: "类型", dataIndex: "type", key: "type", width: 110, render: (value: AnnouncementType) => <AnnouncementTypeTag type={value} /> },
        { title: "状态", dataIndex: "status", key: "status", width: 100, render: (value: AnnouncementStatus) => <AnnouncementStatusTag status={value} /> },
        { title: "发布人", dataIndex: "authorName", key: "authorName", width: 120, ellipsis: true },
        { title: "时间", key: "time", width: 185, render: (_value, item) => <div><div className="text-xs text-muted-foreground">{item.publishedAt ? "发布于" : "更新于"}</div><time dateTime={new Date(item.publishedAt || item.updatedAt).toISOString()}>{formatTimestamp(item.publishedAt || item.updatedAt)}</time></div> },
        {
            title: "操作",
            key: "actions",
            width: 200,
            fixed: "right",
            render: (_value, item) => (
                <div className="announcement-admin-actions">
                    <Tooltip title="编辑公告">
                        <Button type="text" style={{ minHeight: 44 }} icon={<Edit3 className="size-4" />} aria-label={`编辑 ${item.title}`} onClick={() => openEdit(item)}>编辑</Button>
                    </Tooltip>
                    {item.status !== "archived" ? (
                        <Tooltip title="归档公告">
                            <Button
                                type="text"
                                style={{ minHeight: 44 }}
                                danger
                                icon={<Archive className="size-4" />}
                                loading={archiveMutation.isPending && archiveMutation.variables === item.id}
                                disabled={archiveMutation.isPending}
                                aria-label={`归档 ${item.title}`}
                                onClick={() =>
                                    modal.confirm({
                                        title: "归档这条公告？",
                                        content: "归档后用户端不再展示，但管理记录会保留。",
                                        okText: "确认归档",
                                        cancelText: "取消",
                                        onOk: () => archiveMutation.mutateAsync(item.id),
                                    })
                                }
                            >归档</Button>
                        </Tooltip>
                    ) : null}
                </div>
            ),
        },
    ];

    return (
        <section className="cultivation-admin-panel announcement-admin-panel">
            <div className="cultivation-admin-panel-header">
                <div>
                    <p>先写公告内容，确认预览后再发布。</p>
                </div>
                <Button type="primary" icon={<Plus className="size-4" />} onClick={openCreate}>
                    新建公告
                </Button>
            </div>

            <div className="announcement-admin-toolbar">
                <Input.Search
                    allowClear
                    value={searchDraft}
                    placeholder="搜索标题或正文…"
                    onChange={(event) => {
                        setSearchDraft(event.target.value);
                        if (!event.target.value) setSearch("");
                    }}
                    onSearch={(value) => setSearch(value.trim())}
                />
                <Select allowClear value={type || undefined} placeholder="全部类型" options={typeOptions} onChange={(value) => setType(value || "")} />
                <Select allowClear value={status || undefined} placeholder="全部状态" options={statusOptions} onChange={(value) => setStatus(value || "")} />
                <Tooltip title="刷新公告列表">
                    <Button type="text" shape="circle" icon={<RefreshCw className={`size-4 ${query.isFetching ? "animate-spin" : ""}`} />} aria-label="刷新公告列表" onClick={() => query.refetch()} />
                </Tooltip>
            </div>

            {query.isError ? <div role="alert"><Result status="error" title="公告列表加载失败" subTitle="暂时无法读取公告，请重试。" extra={<Button loading={query.isFetching} onClick={() => void query.refetch()}>重新加载公告</Button>} /></div> : <Table<SystemAnnouncement>
                className="cultivation-admin-table"
                rowKey="id"
                loading={query.isFetching}
                dataSource={query.data?.items || []}
                columns={columns}
                scroll={{ x: 1050 }}
                locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无匹配公告" /> }}
                pagination={{ current: page, pageSize: 20, total: query.data?.total || 0, showSizeChanger: false, onChange: setPage, showTotal: (total) => `共 ${total} 条公告` }}
                onRow={(item) => ({ onDoubleClick: () => openEdit(item) })}
            />}

            <Drawer
                title={editing ? "编辑公告" : "新建公告"}
                width={1360}
                className="announcement-editor-drawer"
                rootClassName="cultivation-admin-overlay"
                open={drawerOpen}
                destroyOnHidden
                onClose={closeDrawer}
                footer={
                    <div className="announcement-admin-drawer-footer">
                        <span aria-live="polite">{saveMutation.isPending ? "正在保存…" : dirty ? "有未保存的更改" : "尚未修改"} · {editing?.status === "published" ? "仅改样式保留已读；修改标题或正文等内容会重新提醒" : "可以先保存草稿，再确认发布"}</span>
                        <div>
                            <Button disabled={saveMutation.isPending} onClick={closeDrawer}>取消</Button>
                            <Button type="primary" disabled={!dirty} loading={saveMutation.isPending} onClick={() => void submit().catch(() => { /* Field validation or the mutation already displays the error. */ })}>
                                {submitLabel}
                            </Button>
                        </div>
                    </div>
                }
            >
                <div className="announcement-editor-layout">
                <Form form={form} layout="vertical" disabled={saveMutation.isPending} initialValues={{ type: "notice", status: "draft", pinned: false, style: normalizeAnnouncementStyle(null) }}>
                    <Form.Item
                        name="title"
                        label="公告标题"
                        rules={[
                            { required: true, message: "请输入公告标题" },
                            { min: 2, message: "标题至少 2 个字符" },
                        ]}
                    >
                        <Input maxLength={120} showCount placeholder="例如：无限画布 2.4 功能更新" />
                    </Form.Item>
                    <Form.Item
                        name="content"
                        label="公告正文"
                        rules={[
                            { required: true, message: "请输入公告正文" },
                            { min: 2, message: "正文至少 2 个字符" },
                        ]}
                        extra="直接输入文字，空行可以分段。"
                    >
                        <Input.TextArea rows={7} maxLength={8000} showCount placeholder="填写公告正文…" />
                    </Form.Item>
                    <Form.Item name="summary" label="简短摘要" extra="用于自动提醒中快速说明重点。">
                        <Input maxLength={240} showCount placeholder="用一句话说明这次公告的核心内容" />
                    </Form.Item>
                    <p role="status" className="mb-3 text-sm">可见范围 · {selectedStatus === "published" ? "全站登录用户可见，未读用户会收到提醒" : "仅管理员可见，用户端不展示"}</p>
                    <details className="mb-6">
                        <summary className="cursor-pointer text-base font-semibold">发布设置 · {statusOptions.find((option) => option.value === (selectedStatus || editing?.status || "draft"))?.label}</summary>
                        <div className="announcement-admin-form-grid mt-4">
                            <Form.Item name="type" label="公告类型" rules={[{ required: true, message: "请选择公告类型" }]}>
                                <Select options={typeOptions} />
                            </Form.Item>
                            <Form.Item name="status" label="公告状态" extra={editing?.status === "published" && selectedStatus === "draft" ? "保存为草稿后，用户端将不再展示这条公告。" : undefined} rules={[{ required: true, message: "请选择公告状态" }]}>
                                <Select options={formStatusOptions} />
                            </Form.Item>
                        </div>
                        <Form.Item name="pinned" label="置顶公告" valuePropName="checked" extra="置顶公告会优先出现在系统公告顶部。">
                            <Switch />
                        </Form.Item>
                    </details>
                    <details className="mb-6">
                        <summary className="cursor-pointer text-base font-semibold">文字样式</summary>
                        <div className="announcement-style-actions my-3">
                            <Button size="small" onClick={() => form.setFieldsValue({ style: { title: { color: DEFAULT_ANNOUNCEMENT_STYLE.title.color }, body: { color: DEFAULT_ANNOUNCEMENT_STYLE.body.color } } })}>使用月宫配色</Button>
                            <Button size="small" onClick={() => form.setFieldsValue({ style: normalizeAnnouncementStyle(null) })}>恢复默认样式</Button>
                        </div>
                        <p className="announcement-style-hint">仅对这条公告生效。手机字号会适度缩小；字体优先使用设备已有字形。</p>
                        <AnnouncementStyleFields />
                    </details>
                </Form>
                <aside className="announcement-editor-preview" aria-label="公告实时预览">
                    <div className="announcement-preview-toolbar">
                        <h3>实时预览</h3>
                        <Segmented aria-label="预览尺寸" value={previewDevice} onChange={(value) => setPreviewDevice(value as "adaptive" | "mobile")} options={[
                            { value: "adaptive", label: <span><Monitor className="size-4" aria-hidden="true" />自适应</span> },
                            { value: "mobile", label: <span><Smartphone className="size-4" aria-hidden="true" />手机</span> },
                        ]} />
                    </div>
                    <p className="announcement-style-hint">与「仙尊告示」使用相同卷轴与排版。手机预览最大宽度 390px，窄屏会继续适配。</p>
                    <div className={`announcement-preview${previewDevice === "mobile" ? " is-mobile" : ""}`}>
                        <div className="announcements-scroll">
                        <AnnouncementCard item={{
                            id: "preview", title: values?.title || "公告标题", summary: values?.summary || "", content: values?.content || "填写公告正文，在这里查看文字效果。",
                            type: values?.type || "notice", status: values?.status || "draft", pinned: values?.pinned || false,
                            style: previewStyle(values?.style), authorUserId: editing?.authorUserId || "", authorName: editing?.authorName || author?.displayName || "系统管理员",
                            publishedAt: editing?.publishedAt || null, createdAt: editing?.createdAt || Date.now(), updatedAt: Date.now(), isRead: true,
                        }} reading={false} onRead={() => {}} />
                        </div>
                    </div>
                </aside>
                </div>
            </Drawer>
        </section>
    );
}

function AnnouncementTypeTag({ type }: { type: AnnouncementType }) {
    const item = typeOptions.find((option) => option.value === type);
    return <Tag color={type === "maintenance" ? "volcano" : type === "update" ? "gold" : undefined}>{item?.label || type}</Tag>;
}

function AnnouncementStatusTag({ status }: { status: AnnouncementStatus }) {
    const detail = {
        draft: { label: "草稿", color: "default" },
        published: { label: "已发布", color: "green" },
        archived: { label: "已归档", color: "default" },
    } as const;
    const item = detail[status];
    return <Tag color={item.color}>{item.label}</Tag>;
}

function formatTimestamp(value: number) {
    return new Date(value).toLocaleString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
}

function previewStyle(style: AnnouncementFormValues["style"]) {
    try { return normalizeAnnouncementStyle(style); }
    catch { return normalizeAnnouncementStyle(null); }
}
