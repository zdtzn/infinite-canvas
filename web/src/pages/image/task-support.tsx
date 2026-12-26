import { Button, Modal } from "antd";
import { useState } from "react";

import { PUBLIC_MODE } from "@/constant/runtime-config";
import { useCopyText } from "@/hooks/use-copy-text";
import { preparationReport } from "@/services/image-preparation";
import type { GenerationResult } from "@/services/image-generation-runtime";
import { supportNumber } from "../../../../shared/image-diagnostics";

const route = PUBLIC_MODE ? "站内转发" : "浏览器直连";

export function CopyDraftReport({ files }: { files: { dataUrl: string }[] }) {
    const copyText = useCopyText();
    return <button type="button" className="ml-2 underline" onClick={() => {
        const missing = files.flatMap((item, i) => !item.dataUrl ? [i + 1] : []);
        copyText(preparationReport(files.length, missing, route), "已复制脱敏预检摘要");
    }}>复制预检摘要</button>;
}

export function TaskSupport({ results, historyIds, count }: { results: GenerationResult[]; historyIds?: string[]; count: number }) {
    const [open, setOpen] = useState(false);
    const copyText = useCopyText();
    const ids = historyIds ? [...new Set([...historyIds, ...results.map((item) => item.image?.serverJobId)].filter((id): id is string => Boolean(id)))] : [];
    const rows = historyIds ? ids.map((id) => ({ id, serverJobId: id }) as GenerationResult) : results;
    return <>
        <Button type="text" size="small" onClick={() => setOpen(true)}>任务诊断</Button>
        <Modal open={open} title="任务诊断" onCancel={() => setOpen(false)} footer={null} width={470}>
            <p className="mb-3 text-sm">{route} · {PUBLIC_MODE ? "将支持编号提供给管理员，可核对站内收图、渠道受理和灵卷结算。" : "仅可查看本机记录，站内无法核对渠道处理和费用。"}</p>
            {rows.length ? rows.map((row, index) => {
                const id = row.serverJobId || row.image?.serverJobId;
                const status = row.unprepared ? preparationReport(count, row.unprepared, route)
                    : `丹青台 · ${route} · ${({ pending: "进行中", success: "已成图", failed: "失败", canceled: "已取消" })[row.status] || "未记录"} · 站内编号未记录`;
                return <div className="space-y-1 border-t border-current/10 py-3" key={row.id}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-muted-foreground">{historyIds ? "关联任务" : `第 ${index + 1} 张`}</span>
                        {id ? <code className="select-text break-all font-semibold">{supportNumber(id)}</code> : null}
                        <Button size="small" onClick={() => copyText(id ? supportNumber(id) : status, id ? "已复制支持编号" : "已复制脱敏摘要")}>{id ? "复制支持编号" : "复制脱敏摘要"}</Button>
                    </div>
                    {id ? <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">完整任务编号</summary><button type="button" className="mt-1 break-all text-left underline" onClick={() => copyText(id, "已复制完整任务编号")}>{id}</button></details>
                        : <p className="whitespace-pre-line text-xs">{status}{!row.unprepared && PUBLIC_MODE ? "。请先查原任务，避免重复扣费。" : ""}</p>}
                </div>;
            }) : <p>历史任务编号未记录。</p>}
            <p className="mt-2 text-xs leading-5 text-muted-foreground">复制内容不含图片、提示词和密钥。本地 Agent 的执行详情仅在对应设备上可查。</p>
        </Modal>
    </>;
}
