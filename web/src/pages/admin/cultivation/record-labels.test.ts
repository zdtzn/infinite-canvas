import { expect, test } from "bun:test";
import { recordSummary, recordDetails } from "./record-labels";

test("usage distinguishes reservations, free jobs, missing data and partial refunds", () => {
    const row = { model: "model", status: "settled", requested_count: 3, success_count: 2, fail_count: 1, paid_count: 3, free_count: 0, refunded_count: 1 };
    expect(recordSummary("usage", row)).toMatchObject({ state: "部分成功", detail: "实扣 2 灵卷 · 退还 1" });
    expect(recordSummary("usage", { ...row, status: "reserved" })).toMatchObject({ state: "预占中", detail: "预占 3 灵卷" });
    expect(recordSummary("usage", { ...row, paid_count: 0, free_count: 3, refunded_count: 0 }).detail).toBe("未扣灵卷");
    expect(recordSummary("usage", { ...row, paid_count: 0 }).detail).toBe("灵卷明细未记录");
    expect(recordSummary("usage", { ...row, status: "refunded", success_count: 0, fail_count: 3, refunded_count: 3 }).state).toBe("已退还");
});

test("record details show the relevant business values without raw private fields", () => {
    const row = { kind: "admin_grant", balance_after: 3, delta: -1, job_id: "x", ip_hash: "private", metadata_json: "private", before_json: "private" };
    expect(recordSummary("wallet", row).title).toBe("管理员扣减");
    const details = JSON.stringify(recordDetails("wallet", row));
    expect(details).toContain("灵卷余额");
    expect(details).not.toContain("private");
    expect(recordSummary("wallet", { ...row, delta: 4 }).title).toBe("关联补发");
    expect(recordSummary("audit-logs", { action: "cultivation.user.image_balance", before_balance: 3, after_balance: 0 }).detail).toContain("3 → 0");
});
