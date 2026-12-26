import { expect, test } from "bun:test";
import { auditSummary } from "./audit-summary";

const record = { action: "cultivation.user.image_balance", reason: "更正", before_json: '{"imageBalance":6,"secret":"private"}', after_json: '{"imageBalance":9}', admin_name: "管理", target_user_id: "target", unrelated: "private" };
test("audit views expose only explicit balance values for wallet actions", () => {
    expect(auditSummary(record)).toMatchObject({ before_balance: 6, after_balance: 9, balance_delta: 3, reason: "更正" });
    for (const data of [record, { ...record, action: "cultivation.user.update" }, { ...record, before_json: "malformed" }]) {
        const summary = auditSummary(data);
        expect(JSON.stringify(summary)).not.toMatch(/private|before_json|after_json|unrelated/);
        if (data !== record) expect(summary).not.toHaveProperty("balance_delta");
    }
});
