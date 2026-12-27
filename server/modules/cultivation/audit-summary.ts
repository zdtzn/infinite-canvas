import { imperialIntensityLabels, type ImperialEffects } from "../../../shared/imperial-settings";

type Row = Record<string, unknown>;
const object = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
const label = (value: unknown) => typeof value === "string" ? value.trim().slice(0, 64) : "";
const number = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
const limit = (value: unknown) => value === null ? "不限次" : number(value) !== undefined ? value + " 次" : "";
const onOff = (active: unknown) => active === 1 || active === true ? "开启" : active === 0 || active === false ? "关闭" : "";

function snapshot(value: unknown) {
  if (typeof value === "string") {
    try { return object(JSON.parse(value)); } catch { /* Older rows can be incomplete. */ }
  }
  return {};
}

function personalQuota(profile: Row) {
  const raw = object(profile.proxyQuota);
  if (raw.unlimitedOverride) return "单独不限次";
  return raw.dailyLimitOverride === null ? "跟随境界" : limit(raw.dailyLimitOverride);
}

// Only the named business values below may leave the server. Never include raw
// snapshots, note bodies, model credentials, prompts or unrecognized fields.
function describeChanges(action: unknown, before: Row, after: Row) {
  const lines: string[] = [];
  const change = (title: string, a?: string | number, b?: string | number) => {
    if (b !== undefined && b !== "" && b !== a)
      lines.push(title + " " + (a === undefined || a === "" ? "" : a + " → ") + b);
  };
  switch (action) {
    case "cultivation.user.update": {
      const a = object(before.profile), b = object(after.profile);
      const status = (state: Row) => ({ NORMAL: "正常", DISABLED: "停用", BANNED: "封禁" } as Record<string, string>)[label(object(state.user).status)];
      const stage = (profile: Row) => [...new Set([label(profile.realmName), label(profile.stageName)])].filter(Boolean).join(" · ");
      change("账号", status(before), status(after));
      change("阶段", stage(a), stage(b));
      change("当前修为", number(a.currentXp), number(b.currentXp));
      change("累计修为", number(a.totalXp), number(b.totalXp));
      change("其他服务", personalQuota(a), personalQuota(b));
      if (a.internalNote !== b.internalNote) lines.push("已更新内部备注");
      if (a.publicMessage !== b.publicMessage) lines.push("已更新公开留言");
      break;
    }
    case "cultivation.realm.update":
    case "cultivation.stage.update": {
      const realm = action === "cultivation.realm.update";
      change(realm ? "境界" : "阶段", label(before.name), label(after.name));
      change("状态", onOff(before.active), onOff(after.active));
      change("每日额度", limit(before.daily_limit), limit(after.daily_limit));
      change("最大并发", number(before.max_concurrency), number(after.max_concurrency));
      change("升级门槛", number(before.required_xp), number(after.required_xp));
      if (["color", "icon_key", "animation_preset"].some(key => before[key] !== after[key])) lines.push("已更新外观或反馈");
      if (Array.isArray(before.capabilities) && Array.isArray(after.capabilities)) {
        const old = new Set(before.capabilities), next = new Set(after.capabilities);
        const added = [...next].filter(key => !old.has(key)).length;
        const removed = [...old].filter(key => !next.has(key)).length;
        if (added || removed) lines.push(`能力新增 ${added} 项，移除 ${removed} 项`);
      }
      if (before.name === after.name && label(after.name) && lines.length) lines.unshift(label(after.name));
      break;
    }
    case "cultivation.capability.update": {
      const stages = Object.values(object(after.stages));
      const name = label(after.label) || "能力";
      change(name, onOff(before.active), onOff(after.active));
      const added = stages.filter(v => v === true).length, removed = stages.filter(v => v === false).length;
      if (added || removed) lines.push(`${name} 新增 ${added} 个阶段，移除 ${removed} 个阶段`);
      break;
    }
    case "cultivation.imperial.update": {
      const intensity = (value: unknown) => typeof value === "string" && Object.hasOwn(imperialIntensityLabels, value)
        ? imperialIntensityLabels[value as ImperialEffects] : undefined;
      change("帝临模式", onOff(before.enabled), onOff(after.enabled));
      change("入场礼遇", onOff(before.welcome), onOff(after.welcome));
      change("动效强度", intensity(before.intensity), intensity(after.intensity));
      break;
    }
    case "cultivation.rewards.update":
      for (const [key, name] of Object.entries({ "xp.standard": "普通生成", "xp.hd": "高清生成", "xp.inpaint": "局部重绘", "xp.outpaint": "扩图" }))
        change(name, number(before[key]), number(after[key]));
  }
  return lines.join("\n");
}

export function auditSummary(row: unknown) {
  const record = object(row);
  const { id, admin_user_id, admin_name, target_user_id, target_name, action, reason, created_at } = record;
  const summary = { id, admin_user_id, admin_name, target_user_id, target_name, action, reason, created_at };
  const from = snapshot(record.before_json), to = snapshot(record.after_json);
  if (action !== "cultivation.user.image_balance") {
    const changes = describeChanges(action, from, to);
    return changes ? { ...summary, changes } : summary;
  }
  const before = number(from.imageBalance), after = number(to.imageBalance);
  if (before === undefined || after === undefined) return summary;
  const sourceId = to.sourceJobId;
  return {
    ...summary, before_balance: before, after_balance: after, balance_delta: after - before,
    ...(typeof sourceId === "string" && /^[0-9a-f]{64}$/.test(sourceId) ? { source_job_id: sourceId } : {}),
  };
}
