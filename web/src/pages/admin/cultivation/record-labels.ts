import { balancePreview } from "./components/balance-adjustment";
import type { AdminRecordKind } from "./navigation";

export function formatDuration(value: unknown) {
    const milliseconds = Number(value);
    if (!Number.isFinite(milliseconds) || milliseconds <= 0) return "-";
    return milliseconds >= 60_000 ? `${(milliseconds / 60_000).toFixed(1)} 分` : `${(milliseconds / 1000).toFixed(1)} 秒`;
}

export function formatTimestamp(value: unknown) {
    const timestamp = Number(value);
    if (!Number.isFinite(timestamp) || timestamp <= 0) return "-";
    return new Date(timestamp).toLocaleString("zh-CN", { hour12: false });
}

export function sourceTypeLabel(value: string) {
    return ({ generation: "图片生成", admin: "管理员调整" } as Record<string, string>)[value] || value || "-";
}

export function auditActionLabel(value: string) {
    return (
        (
            {
                "cultivation.user.update": "调整用户信息",
                "cultivation.job.diagnosis": "核对生成任务",
                "cultivation.user.image_balance": "调整灵卷余额",
                "cultivation.breakthrough.approve": "历史人工突破",
                "cultivation.realm.update": "更新境界规则",
                "cultivation.stage.update": "更新阶段规则",
                "cultivation.capability.update": "调整能力配置",
                "cultivation.imperial.update": "调整斗帝礼遇",
                "cultivation.rewards.update": "更新修为奖励",
                "announcement.create": "创建系统公告",
                "announcement.publish": "发布系统公告",
                "announcement.update": "更新系统公告",
                "announcement.archive": "归档系统公告",
            } as Record<string, string>
        )[value] ||
        value ||
        "-"
    );
}

export function loginResultLabel(value: string) {
    return (
        (
            {
                success: "登录成功",
                "setup-success": "初始化成功",
                disabled: "账号已停用",
                "invalid-access-code": "访问口令错误",
                "invalid-personal-code": "个人密码错误",
            } as Record<string, string>
        )[value] ||
        value ||
        "-"
    );
}


export type LogRow = Record<string, unknown>;
export const recordKinds = {
    usage: "生成用量", wallet: "灵卷流水", ledger: "修为流水",
    "audit-logs": "管理操作", "login-logs": "登录安全", breakthroughs: "突破记录",
} satisfies Record<AdminRecordKind, string>;

const breakthroughs: Record<string, string> = { pending: "历史待处理", approved: "历史人工突破", automatic: "自动突破", superseded: "已自动化解" };
const signed = (v: unknown) => Number(v).toLocaleString("zh-CN", { signDisplay: "exceptZero" });
const reason = (row: LogRow) => String(row.reason || "");

export function recordSummary(kind: AdminRecordKind, row: LogRow): { title: string; subtitle: string; state: string; detail: string; tone?: string } {
    switch (kind) {
        case "usage": {
            const active = row.status === "reserved";
            const returned = row.status === "refunded";
            const failed = Number(row.fail_count);
            const success = Number(row.success_count);
            const paid = Number(row.paid_count);
            const refunded = Number(row.refunded_count);
            const total = Number(row.requested_count);
            const complete = paid + Number(row.free_count) === total && refunded >= 0 && refunded <= paid;
            const state = active ? "预占中" : returned ? "已退还" : failed > 0 ? success ? "部分成功" : "未成图" : "已结算";
            const detail = !complete ? "灵卷明细未记录" : !paid ? "未扣灵卷" : active ? `预占 ${paid} 灵卷` :
                `实扣 ${paid - refunded} 灵卷` + (refunded ? ` · 退还 ${refunded}` : "");
            const counts = !active && (success || failed) ? ` · 成功 ${success} · 失败 ${failed}` : "";
            return {
                title: String(row.model || "未记录模型"), state, detail,
                subtitle: `请求 ${total}${counts}` + (row.duration_ms ? " · " + formatDuration(row.duration_ms) : ""),
                tone: active ? "pending" : returned || failed ? "attention" : "good",
            };
        }
        case "wallet": {
            const titles: Record<string, string> = {
                registration_grant: "注册赠送", reserve: "生成预占", refund: "自动退还",
                admin_grant: Number(row.delta) < 0 ? "管理员扣减" : row.job_id ? "关联补发" : "管理员调整",
            };
            return {
                title: titles[String(row.kind)] || "灵卷调整", subtitle: reason(row) || String(row.operator_name || "系统结算"),
                state: signed(row.delta) + " 灵卷", detail: `余额 ${row.balance_after} 灵卷`, tone: Number(row.delta) > 0 ? "good" : undefined,
            };
        }
        case "ledger":
            return {
                title: sourceTypeLabel(String(row.source_type)), subtitle: reason(row), state: signed(row.amount) + " 修为",
                detail: `累计 ${row.balance_after} 修为`, tone: Number(row.amount) > 0 ? "good" : undefined,
            };
        case "audit-logs":
            return {
                title: auditActionLabel(String(row.action)), subtitle: String(row.changes || reason(row)).replaceAll("\n", " · "),
                state: String(row.admin_name || row.admin_user_id || "管理员"),
                detail: typeof row.before_balance === "number" && typeof row.after_balance === "number"
                    ? "灵卷变动 " + balancePreview(row.before_balance, row.after_balance) : "操作人",
            };
        case "login-logs":
            return {
                title: loginResultLabel(String(row.result)), subtitle: String(row.user_agent || ""),
                state: String(row.ip_display || "未记录"), detail: "脱敏 IP", tone: String(row.result).endsWith("success") ? "good" : "attention",
            };
        case "breakthroughs":
            return {
                title: `${row.from_stage || "初始"} → ${row.to_stage || "未记录"}`, subtitle: reason(row),
                state: breakthroughs[String(row.status)] || "未记录", detail: String(row.approved_name || ""),
            };
    }
}

export function recordDetails(kind: AdminRecordKind, row: LogRow) {
    const fields: Record<string, string> = {
        created_at: "创建时间", settled_at: "结算时间", display_name: "用户", user_id: "用户 UID", target_name: "目标用户",
        target_user_id: "目标 UID", admin_name: "管理员", admin_user_id: "管理员 UID", operator_name: "操作人",
        operator_user_id: "操作人 UID", changes: "变更明细", reason: "原因", model: "模型", channel_id: "渠道", requested_count: "请求数量",
        success_count: "成功数量", fail_count: "失败数量", duration_ms: "耗时", free_count: "免扣额度", paid_count: "预占灵卷",
        refunded_count: "退还灵卷", balance_after: kind === "wallet" ? "灵卷余额" : "累计修为", delta: "灵卷变动", amount: "修为变化",
        before_balance: "调整前灵卷", after_balance: "调整后灵卷", balance_delta: "灵卷变动", ip_display: "脱敏 IP",
        user_agent: "设备", from_stage: "原阶段", to_stage: "目标阶段", approved_name: "审核人", approved_by: "审核人 UID",
        job_id: "任务编号", source_job_id: "关联原任务", source_id: "来源编号", id: "记录编号",
    };
    return Object.entries(fields).filter(([key]) => row[key] != null && row[key] !== "")
        .map(([key, label]) => ({
            key, label, value: key.endsWith("_at") ? formatTimestamp(row[key]) : key === "duration_ms" ? formatDuration(row[key]) : String(row[key]),
        }));
}
