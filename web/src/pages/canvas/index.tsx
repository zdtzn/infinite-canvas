import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { App, Button, Dropdown, Input } from "antd";
import { Download, FileUp, Plus } from "lucide-react";

import { recentCanvasId } from "@/lib/canvas/recent-project";
import { latestCanvasForList } from "./hooks/use-canvas-project-lock";
import { CanvasDeleteProjectsDialog } from "@/components/canvas/canvas-delete-projects-dialog";
import { CanvasProjectCard } from "@/components/canvas/canvas-project-card";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { useCanvasUiStore } from "@/stores/canvas/use-canvas-ui-store";
import { useImperialLoadingText } from "@/features/cultivation/imperial-mode";
import { readCreativeImageTransfer } from "@/lib/creative-image-transfer";
import { userFacingErrorMessage } from "@/lib/friendly-error";
import { PUBLIC_MODE } from "@/constant/runtime-config";
import { useUserStore } from "@/stores/use-user-store";
import { hasAgentUrlBootstrap, requestsAgentSetup } from "@/lib/agent/agent-url-bootstrap";

export default function CanvasPage() {
    const [keyword, setKeyword] = useState("");
    const { message } = App.useApp();
    const location = useLocation();
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const inputRef = useRef<HTMLInputElement>(null);
    const autoOpenRef = useRef(false);
    const hydrated = useCanvasStore((state) => state.hydrated);
    const projects = useCanvasStore((state) => state.projects);
    const visibleProjects = projects.filter((project) => project.title.toLocaleLowerCase().includes(keyword.trim().toLocaleLowerCase()));
    const createProject = useCanvasStore((state) => state.createProject);
    const importProject = useCanvasStore((state) => state.importProject);
    const selectedIds = useCanvasUiStore((state) => state.selectedProjectIds);
    const setDeleteIds = useCanvasUiStore((state) => state.setDeleteProjectIds);
    const loadingLabel = useImperialLoadingText("正在加载画布...", "canvas-list");

    const mode = searchParams.get("mode");
    const userId = useUserStore((state) => state.user?.id || "");
    const imageTransfer = readCreativeImageTransfer(location.state, PUBLIC_MODE ? userId : undefined);
    const owner = useCanvasStore((state) => state.ownerUserId);
    const server = useCanvasStore((state) => state.serverProjectsStatus);
    const accountReady = !PUBLIC_MODE || Boolean(userId && owner === userId);
    const transferMode = mode === "transfer" && Boolean(imageTransfer);
    const needsList = mode === "recent" || transferMode;
    const listStatus = PUBLIC_MODE ? (accountReady && server?.userId === userId ? server.status : "loading") : "ready";
    const agentMode = requestsAgentSetup(searchParams) || hasAgentUrlBootstrap(location.hash);
    const agentQuery = agentMode ? `?${searchParams.toString()}` : "";
    const enterProject = (id: string) => {
        const agentHash = hasAgentUrlBootstrap(location.hash) ? location.hash : "";
        navigate(`/canvas/${id}${agentQuery}${agentHash}`, { replace: Boolean(agentHash) || mode === "new" || needsList, ...(imageTransfer ? { state: location.state } : {}) });
    };
    const createAndEnter = () => enterProject(createProject(`无限画布 ${projects.length + 1}`));
    const importCanvas = async (file?: File) => {
        if (!file) return;
        try {
            const { readCanvasArchive } = await import("@/lib/canvas/canvas-export");
            const restored = await readCanvasArchive(file);
            restored.forEach(importProject);
            message.success(`已导入 ${restored.length} 个画布`);
        } catch (error) {
            message.error(userFacingErrorMessage(error, "画布导入失败，请选择有效的画布压缩包"));
        } finally {
            if (inputRef.current) inputRef.current.value = "";
        }
    };

    const exportSelectedProjects = async () => {
        try {
            const { exportCanvasProjects } = await import("@/lib/canvas/canvas-export");
            const latest = await Promise.all(selectedIds.map((id) => latestCanvasForList(id)));
            await exportCanvasProjects(latest, `无限画布-${latest.length}个项目`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "导出失败，请重试");
        }
    };

    useEffect(() => {
        if (!hydrated || !accountReady || autoOpenRef.current || (mode !== "new" && !needsList)) return;
        if (needsList && listStatus !== "ready") return;
        autoOpenRef.current = true;
        const id = needsList ? recentCanvasId(projects, owner) : undefined;
        if (mode === "recent" && !id && !agentMode) {
            navigate("/canvas", { replace: true });
            message.info("还没有画布，请新建或导入一份作品");
            return;
        }
        enterProject(id || createProject(`无限画布 ${projects.length + 1}`));
    }, [accountReady, createProject, hydrated, listStatus, mode, needsList, owner, projects]);

    if (hydrated && needsList && listStatus === "error") {
        const cached = recentCanvasId(projects, owner);
        return <main className="flex h-full flex-col items-center justify-center gap-4">
            <p role="alert">未能获取最近的云端画布，请检查网络后重试。</p>
            <Button onClick={() => window.dispatchEvent(new Event("canvas:reload-projects"))}>重新加载列表</Button>
            {cached && <Button onClick={() => enterProject(cached)}>打开本机最近的草稿</Button>}
            <Button onClick={() => navigate("/canvas", { replace: true })}>返回画布列表</Button>
        </main>;
    }
    if (hydrated && (mode === "new" || mode === "recent" || transferMode)) return <main className="flex h-full items-center justify-center bg-background text-sm text-stone-500">正在打开画布...</main>;

    return (
        <main className="h-full overflow-auto bg-background text-foreground">
            {/* ── 洞天 · 场景阁头(仅 UI,逻辑不变) ── */}
            <section className="relative overflow-hidden">
                <img src="/images/ref/energy-vortex-1.webp" alt="" aria-hidden className="absolute inset-0 h-full w-full object-cover" />
                <div className="absolute inset-0 bg-gradient-to-b from-[#0e0e12]/80 via-[#0e0e12]/60 to-[#0e0e12]" aria-hidden />
                <div className="relative mx-auto flex w-full max-w-6xl flex-wrap items-end justify-between gap-4 px-6 pb-10 pt-14">
                    <div>
                        <p className="shj-hero-eyebrow">Dong Tian</p>
                        <h1 className="font-brush mt-4 text-5xl text-[#edede6] [text-shadow:0_2px_24px_rgb(0_0_0/0.6)] sm:text-6xl">洞天</h1>
                        <p className="font-display mt-3 text-sm tracking-[0.15em] text-[#edede6]/70">{projects.length ? `${projects.length} 方天地,各自生长` : "一方属于你的天地,由此而开"}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        {selectedIds.length ? (
                            <>
                                <Button disabled={!hydrated} icon={<Download className="size-4" />} onClick={() => void exportSelectedProjects()}>
                                    导出选中
                                </Button>
                                <Button disabled={!hydrated} onClick={() => setDeleteIds(selectedIds)}>
                                    删除选中
                                </Button>
                            </>
                        ) : null}
                        {projects.length ? (
                            <Dropdown trigger={["click"]} menu={{ items: [{ key: "delete-all", label: "删除全部画布", danger: true, onClick: () => setDeleteIds(projects.map((project) => project.id)) }] }}>
                                <Button disabled={!hydrated}>更多操作</Button>
                            </Dropdown>
                        ) : null}
                        <Button disabled={!hydrated} icon={<FileUp className="size-4" />} onClick={() => inputRef.current?.click()}>
                            导入画布
                        </Button>
                        <Button disabled={!hydrated} type="primary" icon={<Plus className="size-4" />} onClick={createAndEnter}>
                            新建画布
                        </Button>
                    </div>
                </div>
            </section>

            <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-6 py-10">
                {hydrated && projects.length > 0 && <Input.Search value={keyword} onChange={(event) => setKeyword(event.target.value)} allowClear placeholder="搜索画布名称" aria-label="搜索画布名称" className="max-w-md" />}
                {!hydrated ? (
                    <section className="imperial-route-loading flex min-h-[360px] items-center justify-center border-y border-[rgb(237_237_230/0.1)] text-sm text-[#8a8a96]">{loadingLabel}</section>
                ) : projects.length ? (
                    <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
                        {visibleProjects.map((project) => (
                            <CanvasProjectCard key={project.id} project={project} />
                        ))}
                        {!visibleProjects.length && <div className="col-span-full py-12 text-center text-sm text-stone-400">没有找到匹配的画布。<Button type="link" onClick={() => setKeyword("")}>清除搜索</Button></div>}
                    </div>
                ) : (
                    <section className="flex min-h-[360px] flex-col items-center justify-center border-y border-[rgb(237_237_230/0.1)] text-center">
                        <h2 className="font-brush text-3xl text-[#edede6]">洞天未开</h2>
                        <p className="font-display mt-3 text-sm tracking-[0.1em] text-[#8a8a96]">新建一个画布,便可独辟一方天地,节点、连线皆由你定。</p>
                        <button
                            type="button"
                            onClick={createAndEnter}
                            className="shj-cta-glow mt-8 inline-flex items-center gap-2 rounded-md bg-cta px-7 py-3.5 text-sm font-medium tracking-[0.2em] text-cta-foreground transition-colors duration-300 hover:bg-cta/90"
                        >
                            <Plus className="size-4" />
                            开辟洞天
                        </button>
                    </section>
                )}
            </div>

            <input ref={inputRef} type="file" accept="application/zip,.zip" className="hidden" onChange={(event) => void importCanvas(event.target.files?.[0])} />
            <CanvasDeleteProjectsDialog />
        </main>
    );
}
