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

test("user audit changes report stage, quota and status without copying either message", () => {
  const state = (value: number) => JSON.stringify({
    profile: {
      realmName: "斗之气", stageName: value ? "二段" : "一段", currentXp: value, totalXp: value,
      proxyQuota: { dailyLimitOverride: value || null, unlimitedOverride: false },
      capabilities: ["private"], internalNote: "private-note-" + value, publicMessage: "private-message-" + value,
    },
    user: { status: value ? "DISABLED" : "NORMAL" },
  });
  const summary = auditSummary({ action: "cultivation.user.update", before_json: state(0), after_json: state(15) });
  const json = JSON.stringify(summary);
  for (const text of ["一段", "二段", "0 → 15", "跟随境界 → 15 次", "正常 → 停用", "内部备注", "公开留言"]) expect(json).toContain(text);
  expect(json).not.toMatch(/private|before_json|after_json/);
});

test("config audit changes whitelist public counts and honor zero and unlimited", () => {
  const check = (kind: string, before: object, after: object) => JSON.stringify(auditSummary({
    action: "cultivation." + kind + ".update",
    before_json: JSON.stringify({ ...before, secret: "secret123" }),
    after_json: JSON.stringify({ ...after, token: "secret123" }),
  }));
  const realm = check("realm", { name: "斗者", daily_limit: 18 }, { name: "斗者", daily_limit: null });
  const reward = check("rewards", { "xp.hd": 18 }, { "xp.hd": 0 });
  const cap = check("capability", { label: "参考图" }, { label: "参考图", stages: { a: true, b: false } });
  expect(realm).toContain("18 次 → 不限次");
  expect(reward).toContain("高清生成 18 → 0");
  expect(cap).toContain("新增 1 个阶段");
  expect(cap).toContain("移除 1 个阶段");
  expect([realm, reward, cap].join("")).not.toContain("secret123");
});
