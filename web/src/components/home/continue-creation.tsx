import { Modal } from "antd";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Link, useNavigate } from "react-router-dom";
import { PUBLIC_MODE } from "@/constant/runtime-config";
import { recentCanvasId } from "@/lib/canvas/recent-project";
import { isImageSubmissionUnconfirmed } from "@/lib/friendly-error";
import { getImageGenerationJobsSnapshot, subscribeImageGeneration } from "@/services/image-generation-runtime";
import { loadTabDraft } from "@/services/image-recipes";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { useUserStore } from "@/stores/use-user-store";

const examples = [
    ["山海远景", "黎明的云海翻过远山，近景是一株古松，暖金的光线透过薄雾，水墨长卷，留白。"],
    ["静物光影", "青釉瓷瓶和一枝白梅，窗棂的影子落在木桌上，低饱和，柔和的侧光，细腻的质感。"],
    ["雨夜街景", "夜雨初歇的巷口，一辆自行车停在街灯下，湿润的石板映出橘色灯光，电影感广角。"],
];

const when = (time: number) => new Date(time).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

export function ContinueCreation({ className }: { className: string }) {
    const navigate = useNavigate();
    const owner = useUserStore((state) => PUBLIC_MODE ? state.user?.id || "" : "local");
    const [draft, setDraft] = useState<{ owner: string; at: number }>();
    const [examplesOpen, setExamplesOpen] = useState(false);
    const jobs = useSyncExternalStore(subscribeImageGeneration, getImageGenerationJobsSnapshot, getImageGenerationJobsSnapshot);
    const uncertain = jobs.find((job) => job.results.some((item) => isImageSubmissionUnconfirmed(item.error)));
    const active = uncertain || jobs.find((job) => job.status === "running");
    const projects = useCanvasStore((state) => state.projects);
    const projectOwner = useCanvasStore((state) => state.ownerUserId);
    const ready = useCanvasStore((state) => state.hydrated && (!PUBLIC_MODE || (state.serverProjectsStatus?.userId === owner && state.serverProjectsStatus.status === "ready")));
    const latest = !PUBLIC_MODE || projectOwner === owner ? recentCanvasId(projects, projectOwner) : undefined;
    const project = projects.find((item) => item.id === latest);

    useEffect(() => {
        let live = true;
        if (!owner) return;
        void loadTabDraft(owner).then(({ data }) => {
            if (live && data && !data.submitted && (data.prompt.trim() || data.references.length)) setDraft({ owner, at: data.updatedAt });
        }).catch(() => {});
        return () => { live = false; };
    }, [owner]);

    if (active) return <Link className={className} to="/image" state={{ imageTask: active.id }}>
        <Label title={uncertain ? "核对待确认任务" : "查看生成任务"} detail={`丹青台 · ${when(active.startedAt)}`} />
    </Link>;
    if (draft?.owner === owner) return <Link className={className} to="/image">
        <Label title="继续丹青台草稿" detail={`本机 · ${when(draft.at)}`} />
    </Link>;
    if (project || !ready) return <Link className={className} to="/canvas?mode=recent">
        <Label title="继续最近项目" detail={project && `${project.title} · ${when(Date.parse(project.updatedAt))}`} />
    </Link>;
    return <>
        <button type="button" className={className} onClick={() => setExamplesOpen(true)}>开始第一幅画</button>
        <Modal open={examplesOpen} title="选一份示例起稿" footer={null} onCancel={() => setExamplesOpen(false)}>
            <p className="mb-4 text-sm text-muted-foreground">将示例填入丹青台，你可以继续修改。点击生成前不占用额度。</p>
            <div className="grid gap-2">{examples.map(([title, prompt]) => (
                <button type="button" key={title} className="rounded-lg border border-border p-3 text-left hover:bg-muted" onClick={() => navigate("/image", { state: { promptTransfer: prompt } })}>
                    <span className="text-sm font-semibold">{title}</span>
                    <span className="mt-1 block text-xs leading-5 text-muted-foreground">{prompt}</span>
                </button>
            ))}</div>
        </Modal>
    </>;
}

function Label({ title, detail }: { title: string; detail?: string }) {
    return <span className="flex min-w-0 flex-col items-center gap-1 leading-5">
        {title}
        {detail && <small className="max-w-48 truncate text-[11px] leading-4 tracking-normal opacity-80">{detail}</small>}
    </span>;
}
