import { defaultImperialSettings, imperialIntensityLabels, sameImperialSettings, type ImperialSettings } from "../../../shared/imperial-settings";
import { compensableAmount, type GenerationOutcome } from "../../../shared/image-diagnostics";
import { findSupportJobs, readDiagnosis } from "./generation-diagnosis";
import { Database } from "bun:sqlite";
import { createHash, randomUUID } from "node:crypto";

import {
  DEFAULT_CAPABILITIES,
  DEFAULT_REALMS,
  requiredXp,
  stageLabel,
} from "./defaults";
import {
  advanceProgress,
  requiredCapabilityKeys,
  type ProgressStage,
} from "./policy";

export class CultivationError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly code = "CULTIVATION_ERROR",
  ) {
    super(message);
  }
}

type RecordFilters = { days?: number; result?: string; keyword?: string; model?: string };
type UserFilters = { userId?: string; status?: string; realmId?: string };

function searchPattern(value: string) {
  return `%${value.trim().replace(/[\\%_]/g, "\\$&")}%`;
}

type ServiceOptions = { now?: () => Date; timeZone?: string };
const RETIRED_REALM_CODE = "dou-zun-peak";

type ReservationInput = {
  kind?: "image" | "proxy";
  jobId: string;
  userId: string;
  channelId: string;
  model: string;
  count: number;
  quality?: string;
  referenceCount: number;
  hasMask: boolean;
  operation?: "standard" | "inpaint" | "outpaint";
  activeJobs: number;
  allowPaidImages?: boolean;
};
export const WALLET_PACKAGES = [
  { id: "qiling", name: "启灵卷", priceFen: 600, images: 40 },
  { id: "juling", name: "聚灵卷", priceFen: 1500, images: 100 },
  { id: "wanxiang", name: "万象卷", priceFen: 4500, images: 300 },
] as const;
export type CultivationUserUpdate = {
  expectedResult?: {
    stageId?: string; currentXp?: number; capabilities?: string[];
    proxyDailyLimit?: number | null; maxConcurrency?: number;
  };
  expected?: Partial<Record<"stageId" | "currentXp" | "dailyLimitOverride" | "unlimited" | "status" | "internalNote" | "publicMessage", string | number | boolean | null>>;
  stageId?: string;
  currentXp?: number;
  xpDelta?: number;
  dailyLimitOverride?: number | null;
  unlimited?: boolean;
  status?: "NORMAL" | "DISABLED" | "BANNED";
  internalNote?: string;
  publicMessage?: string;
};
export type CultivationImageBalanceUpdate = {
  imageBalance: number;
  expectedImageBalance: number;
  adjustmentId: string;
  sourceJobId?: string;
  reason?: string;
};
function isImperialSettings(value: unknown): value is ImperialSettings {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== 3) return false;
  const { enabled, welcome, intensity } = value as Partial<ImperialSettings>;
  return typeof enabled === "boolean" && typeof welcome === "boolean" &&
    typeof intensity === "string" && Object.hasOwn(imperialIntensityLabels, intensity);
}

type RuleGuard = { expected?: Record<string, unknown> };

function checkRule({ name, active, expected }: RuleGuard & { name?: string; active?: boolean }, current: Record<string, unknown>) {
  if (name !== undefined && (typeof name !== "string" || !name.trim() || name.trim().length > 32))
    throw new CultivationError("请填写 1 至 32 个字的名称");
  if (active !== undefined && typeof active !== "boolean")
    throw new CultivationError("开关状态无效");
  if (expected === undefined) return;
  if (!expected || typeof expected !== "object" || Array.isArray(expected))
    throw new CultivationError("请重新读取配置后再保存");
  for (const [key, value] of Object.entries(expected)) {
    if (!Object.hasOwn(current, key) || current[key] !== value)
      throw new CultivationError("配置已变化，请重新读取后核对", 409, "RULE_EDIT_CONFLICT");
  }
}

export type CultivationRealmUpdate = RuleGuard & {
  name?: string;
  color?: string;
  iconKey?: string;
  animationPreset?: string;
  dailyLimit?: number | null;
  maxConcurrency?: number;
  active?: boolean;
};
export type CultivationStageUpdate = RuleGuard & {
  name?: string;
  requiredXp?: number;
  active?: boolean;
  capabilities?: string[];
  expectedCapabilities?: string[];
};
export type CultivationCapabilityUpdate = RuleGuard & { active?: boolean; label?: string; stages?: Record<string, boolean> };

export function createCultivationService(
  database: Database,
  options: ServiceOptions = {},
) {
  const now = options.now || (() => new Date());
  const timeZone = options.timeZone || "Asia/Shanghai";
  seedDefaults(database);

  function ensureUser(userId: string, isAdmin: boolean) {
    const existing = database
      .query("SELECT user_id FROM user_cultivation WHERE user_id = ?")
      .get(userId);
    if (existing) return;
    const stage = database
      .query(
        `SELECT s.id FROM realm_stages s JOIN realms r ON r.id = s.realm_id WHERE s.active = 1 AND r.active = 1 ORDER BY s.stage_order ${isAdmin ? "DESC" : "ASC"} LIMIT 1`,
      )
      .get() as { id: string } | null;
    if (!stage)
      throw new CultivationError(
        "当前没有可用的修炼阶段，请联系管理员检查境界配置",
        503,
        "NO_ACTIVE_STAGE",
      );
    const timestamp = now().getTime();
    database
      .query(
        "INSERT INTO user_cultivation(user_id, stage_id, current_xp, total_xp, unlimited_quota, started_at, updated_at) VALUES (?, ?, 0, 0, ?, ?, ?)",
      )
      .run(userId, stage.id, isAdmin ? 1 : 0, timestamp, timestamp);
  }

  function getProfile(userId: string) {
    const row = profileRow(database, userId);
    if (!row)
      throw new CultivationError("修炼信息不存在", 404, "PROFILE_NOT_FOUND");
    const date = dateKey(now(), timeZone);
    const usage = (database
      .query(
        "SELECT reserved_count, used_count, successful_images FROM daily_usage WHERE user_id = ? AND usage_date = ?",
      )
      .get(userId, date) as {
      reserved_count: number;
      used_count: number;
      successful_images: number;
    } | null) || { reserved_count: 0, used_count: 0, successful_images: 0 };
    const proxyDailyLimit =
      row.daily_limit_override == null
        ? row.daily_limit == null
          ? null
          : Number(row.daily_limit)
        : Number(row.daily_limit_override);
    const proxyUnlimited = Boolean(row.unlimited_quota) || proxyDailyLimit == null;
    const isAdmin = Boolean(row.is_admin);
    const isEmperor = !isAdmin && row.realm_code === "dou-emperor";
    const dailyLimit = isEmperor ? null : isAdmin ? proxyDailyLimit : 0;
    const unlimited = isEmperor || (isAdmin && proxyUnlimited);
    const nextStage = database
      .query(
        "SELECT s.id, s.name FROM realm_stages s JOIN realms r ON r.id = s.realm_id WHERE s.active = 1 AND r.active = 1 AND s.stage_order > ? ORDER BY s.stage_order LIMIT 1",
      )
      .get(Number(row.stage_order)) as { id: string; name: string } | null;
    const totalImages = Number(
      (
        database
          .query(
            "SELECT COALESCE(SUM(success_count), 0) AS value FROM generation_usage WHERE user_id = ? AND status = 'settled'",
          )
          .get(userId) as { value: number }
      ).value,
    );
    const activeDays = Number(
      (
        database
          .query(
            "SELECT COUNT(*) AS value FROM daily_usage WHERE user_id = ? AND successful_images > 0",
          )
          .get(userId) as { value: number }
      ).value,
    );
    const modelUsage = (
      database
        .query(
          `SELECT model, COUNT(*) AS jobs, COALESCE(SUM(success_count), 0) AS images
           FROM generation_usage
           WHERE user_id = ? AND status = 'settled' AND success_count > 0
           GROUP BY model
           ORDER BY images DESC, jobs DESC, model ASC
           LIMIT 6`,
        )
        .all(userId) as Array<{
        model: string;
        jobs: number;
        images: number;
      }>
    ).map((item) => ({
      model: String(item.model),
      jobs: Number(item.jobs),
      images: Number(item.images),
    }));
    const capabilities = (
      database
        .query(
          "SELECT sc.capability_key FROM stage_capabilities sc JOIN capability_definitions cd ON cd.capability_key = sc.capability_key WHERE sc.stage_id = ? AND sc.enabled = 1 AND cd.active = 1 ORDER BY sc.capability_key",
        )
        .all(String(row.stage_id)) as Array<{ capability_key: string }>
    ).map((item) => item.capability_key);
    const proxyRemaining = proxyUnlimited
      ? null
      : Math.max(
          0,
          Number(proxyDailyLimit) -
            Number(usage.used_count) -
            Number(usage.reserved_count),
        );
    const breakthrough = database
      .query(
        `SELECT h.id, h.from_stage_id, h.to_stage_id, h.status, f.name AS from_stage_name, t.name AS to_stage_name, f.realm_id AS from_realm_id, t.realm_id AS to_realm_id FROM breakthrough_history h JOIN realm_stages f ON f.id = h.from_stage_id JOIN realm_stages t ON t.id = h.to_stage_id WHERE h.user_id = ? AND h.seen_at IS NULL AND h.status IN ('automatic', 'approved') ORDER BY h.created_at DESC LIMIT 1`,
      )
      .get(userId) as Record<string, unknown> | null;
    return {
      userId,
      displayName: String(row.display_name),
      realmId: String(row.realm_id),
      realmName: String(row.realm_name),
      stageId: String(row.stage_id),
      stageName: String(row.stage_name),
      stageOrder: Number(row.stage_order),
      color: String(row.color),
      iconKey: String(row.icon_key),
      animationPreset: String(row.animation_preset),
      currentXp: Number(row.current_xp),
      totalXp: Number(row.total_xp),
      requiredXp: Number(row.required_xp),
      xpToNext: nextStage
        ? Math.max(0, Number(row.required_xp) - Number(row.current_xp))
        : 0,
      nextStageName: nextStage?.name || null,
      pendingStageId: row.pending_stage_id
        ? String(row.pending_stage_id)
        : null,
      dailyLimit,
      dailyLimitOverride:
        !isAdmin || row.daily_limit_override == null
          ? null
          : Number(row.daily_limit_override),
      unlimited,
      usedToday: Number(usage.used_count),
      reservedToday: Number(usage.reserved_count),
      remainingToday: isEmperor ? null : isAdmin ? proxyRemaining : 0,
      todaySuccessfulImages: Number(usage.successful_images),
      proxyQuota: {
        dailyLimit: proxyDailyLimit,
        dailyLimitOverride: row.daily_limit_override == null ? null : Number(row.daily_limit_override),
        unlimitedOverride: Boolean(row.unlimited_quota),
        unlimited: proxyUnlimited,
        remainingToday: proxyRemaining,
        usedToday: Number(usage.used_count),
        reservedToday: Number(usage.reserved_count),
      },
      paidImages: walletBalance(userId),
      maxConcurrency: Number(row.max_concurrency),
      capabilities,
      totalImages,
      activeDays,
      modelUsage,
      publicMessage: String(row.public_message || ""),
      internalNote: String(row.internal_note || ""),
      breakthrough: breakthrough
        ? {
            id: String(breakthrough.id),
            fromRealmId: String(breakthrough.from_realm_id),
            toRealmId: String(breakthrough.to_realm_id),
            toStageId: String(breakthrough.to_stage_id),
            fromStageName: String(breakthrough.from_stage_name),
            toStageName: String(breakthrough.to_stage_name),
            status: String(breakthrough.status),
          }
        : null,
    };
  }

  function walletBalance(userId: string) {
    const row = database.query("SELECT image_balance FROM wallet_balances WHERE user_id = ?").get(userId) as { image_balance: number } | null;
    return Number(row?.image_balance || 0);
  }

  function adjustWallet(userId: string, delta: number, kind: "registration_grant" | "admin_grant" | "reserve" | "refund", sourceId: string, packageId: string | null = null, operatorUserId: string | null = null, reason = "") {
    database.query("INSERT OR IGNORE INTO wallet_balances(user_id, image_balance, updated_at) VALUES (?, 0, ?)").run(userId, now().getTime());
    const changed = database.query("UPDATE wallet_balances SET image_balance = image_balance + ?, updated_at = ? WHERE user_id = ? AND image_balance + ? >= 0").run(delta, now().getTime(), userId, delta);
    if (!changed.changes) throw new CultivationError("付费生图次数不足", 402, "WALLET_INSUFFICIENT");
    const balance = walletBalance(userId);
    database.query("INSERT INTO wallet_ledger(id, user_id, delta, balance_after, kind, source_id, package_id, operator_user_id, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(randomUUID(), userId, delta, balance, kind, sourceId, packageId, operatorUserId, reason, now().getTime());
  }

  function getWallet(userId: string, page = 1, pageSize = 20) {
    const total = (database.query("SELECT COUNT(*) AS count FROM wallet_ledger WHERE user_id = ?").get(userId) as { count: number }).count;
    const items = database.query("SELECT id, delta, balance_after AS balanceAfter, kind, source_id AS sourceId, package_id AS packageId, created_at AS createdAt FROM wallet_ledger WHERE user_id = ? ORDER BY sequence DESC LIMIT ? OFFSET ?")
      .all(userId, pageSize, (page - 1) * pageSize);
    return { balance: walletBalance(userId), packages: WALLET_PACKAGES, paymentEnabled: false, items, page, pageSize, total };
  }

  function grantRegistrationImages(userId: string) {
    return database.transaction(() => {
      if (!database.query("SELECT 1 FROM wallet_ledger WHERE user_id = ? AND kind = 'registration_grant'").get(userId))
        adjustWallet(userId, 6, "registration_grant", "registration", null, null, "新注册赠送6次生图额度");
      return walletBalance(userId);
    })();
  }

  function grantWalletPackage(adminUserId: string, userId: string, packageId: string, sourceId: string, reason: string) {
    const selected = WALLET_PACKAGES.find((item) => item.id === packageId);
    if (!selected) throw new CultivationError("灵卷套餐不存在", 400, "WALLET_PACKAGE_INVALID");
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(sourceId)) throw new CultivationError("发放请求编号无效", 400, "WALLET_SOURCE_INVALID");
    if (!reason.trim() || reason.length > 300) throw new CultivationError("请填写发放原因（最多 300 字）", 400, "WALLET_REASON_REQUIRED");
    return database.transaction(() => {
      if (!database.query("SELECT 1 FROM users WHERE user_id = ?").get(userId)) throw new CultivationError("用户不存在", 404, "USER_NOT_FOUND");
      const existing = database.query("SELECT user_id, package_id, operator_user_id FROM wallet_ledger WHERE kind = 'admin_grant' AND source_id = ?").get(sourceId) as { user_id: string; package_id: string; operator_user_id: string } | null;
      if (existing) {
        if (existing.user_id !== userId || existing.package_id !== packageId || existing.operator_user_id !== adminUserId) throw new CultivationError("发放请求编号已用于其他操作", 409, "WALLET_SOURCE_CONFLICT");
        return getWallet(userId, 1, 5);
      }
      adjustWallet(userId, selected.images, "admin_grant", sourceId, packageId, adminUserId, reason.trim());
      return getWallet(userId, 1, 5);
    })();
  }

  function setImageBalance(adminUserId: string, userId: string, input: CultivationImageBalanceUpdate) {
    if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some((key) => !["imageBalance", "expectedImageBalance", "adjustmentId", "reason", "sourceJobId"].includes(key)))
      throw new CultivationError("生图次数调整参数无效", 400, "WALLET_ADJUSTMENT_INVALID");
    if (!Number.isSafeInteger(input.imageBalance) || input.imageBalance < 0 || !Number.isSafeInteger(input.expectedImageBalance) || input.expectedImageBalance < 0)
      throw new CultivationError("生图次数必须为非负安全整数", 400, "WALLET_BALANCE_INVALID");
    if (typeof input.adjustmentId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.adjustmentId))
      throw new CultivationError("调整请求编号无效", 400, "WALLET_SOURCE_INVALID");
    if (input.reason !== undefined && (typeof input.reason !== "string" || input.reason.length > 300))
      throw new CultivationError("调整说明最多 300 字", 400, "WALLET_REASON_INVALID");
    if (input.sourceJobId !== undefined && (typeof input.sourceJobId !== "string" || !/^[0-9a-f]{64}$/.test(input.sourceJobId) || !input.reason?.trim()))
      throw new CultivationError("补发需要有效的原任务和原因");
    const reason = normalizeAdminAdjustmentReason(input.reason || "");
    const delta = input.imageBalance - input.expectedImageBalance;
    return database.transaction(() => {
      const existing = database.query("SELECT user_id, package_id, operator_user_id, delta, balance_after, reason FROM wallet_ledger WHERE kind = 'admin_grant' AND source_id = ?").get(input.adjustmentId) as { user_id: string; package_id: string | null; operator_user_id: string; delta: number; balance_after: number; reason: string } | null;
      if (existing) {
        const linked = database.query("SELECT job_id FROM generation_diagnostics WHERE adjustment_id = ?").get(input.adjustmentId) as { job_id: string } | null;
        if (linked?.job_id !== input.sourceJobId || existing.user_id !== userId || existing.package_id !== null || existing.operator_user_id !== adminUserId || existing.delta !== delta || existing.balance_after !== input.imageBalance || existing.reason !== reason)
          throw new CultivationError("调整请求编号已用于其他操作", 409, "WALLET_SOURCE_CONFLICT");
        return getProfile(userId);
      }
      if (!database.query("SELECT 1 FROM users WHERE user_id = ?").get(userId)) throw new CultivationError("用户不存在", 404, "USER_NOT_FOUND");
      const balance = walletBalance(userId);
      if (balance !== input.expectedImageBalance)
        throw new CultivationError("生图可用次数已变化，请刷新后重新调整", 409, "WALLET_BALANCE_CONFLICT");
      ensureUser(userId, false);
      if (input.sourceJobId) {
        const row = readDiagnosis(database, input.sourceJobId);
        if (!row || row.userId !== userId || delta <= 0 || delta > compensableAmount(row))
          throw new CultivationError("原任务尚未核实、已补发或超过实扣数量，请重新查单", 409, "WALLET_SOURCE_CONFLICT");
        const updated = database.query("UPDATE generation_diagnostics SET adjustment_id = ? WHERE job_id = ? AND adjustment_id IS NULL").run(input.adjustmentId, input.sourceJobId);
        if (updated.changes !== 1) throw new CultivationError("原任务已有补发记录", 409, "WALLET_SOURCE_CONFLICT");
      }
      // A zero-delta entry also records the intent so retries cannot reset later usage.
      adjustWallet(userId, delta, "admin_grant", input.adjustmentId, null, adminUserId, reason);
      audit(database, adminUserId, userId, "cultivation.user.image_balance", reason, { imageBalance: balance }, { imageBalance: input.imageBalance, sourceJobId: input.sourceJobId }, now().getTime());
      return getProfile(userId);
    })();
  }

  function reserveGeneration(input: ReservationInput) {
    const operation = database.transaction(() => {
      ensureUser(input.userId, false);
      const existing = database
        .query("SELECT status FROM generation_usage WHERE job_id = ?")
        .get(input.jobId) as { status: string } | null;
      if (existing) return getProfile(input.userId);
      const profile = getProfile(input.userId);
      if (input.activeJobs >= profile.maxConcurrency)
        throw new CultivationError(
          `当前境界最多同时生成 ${profile.maxConcurrency} 个任务`,
          429,
          "CONCURRENCY_LIMIT",
        );
      const required = requiredCapabilityKeys({
        model: input.model,
        quality: input.quality,
        references: input.referenceCount,
        hasMask: input.hasMask,
        operation: input.operation,
      });
      const granted = new Set(
        (
          database
            .query(
              "SELECT sc.capability_key FROM stage_capabilities sc JOIN capability_definitions cd ON cd.capability_key = sc.capability_key WHERE sc.stage_id = ? AND sc.enabled = 1 AND cd.active = 1",
            )
            .all(profile.stageId) as Array<{ capability_key: string }>
        ).map((item) => item.capability_key),
      );
      const missing = required.filter((key) => !granted.has(key));
      if (missing.length)
        throw new CultivationError(
          `当前境界尚未掌握此能力：${missing.join(", ")}`,
          403,
          "CAPABILITY_REQUIRED",
        );
      const quota = input.kind === "proxy" ? profile.proxyQuota : profile;
      const freeCount = quota.remainingToday === null ? input.count : Math.min(input.count, quota.remainingToday);
      const paidCount = input.count - freeCount;
      if (paidCount && (input.kind === "proxy" || !input.allowPaidImages))
        throw new CultivationError(
          input.kind === "proxy" ? "今日服务额度已经耗尽" : "生图需要使用灵卷，请确认付费生图",
          429,
          "DAILY_QUOTA_EXHAUSTED",
        );
      if (paidCount && profile.paidImages < paidCount)
        throw new CultivationError(
          "灵卷余额不足，请先补充灵卷后再生图",
          402,
          "WALLET_INSUFFICIENT",
        );
      const date = dateKey(now(), timeZone);
      if (freeCount) database
        .query(
          "INSERT INTO daily_usage(user_id, usage_date, reserved_count) VALUES (?, ?, ?) ON CONFLICT(user_id, usage_date) DO UPDATE SET reserved_count = reserved_count + excluded.reserved_count",
        )
        .run(input.userId, date, freeCount);
      if (paidCount) adjustWallet(input.userId, -paidCount, "reserve", input.jobId);
      const rewardType =
        input.operation === "inpaint" || input.hasMask
          ? "inpaint"
          : input.operation === "outpaint"
            ? "outpaint"
            : input.quality === "high"
              ? "hd"
              : "standard";
      database
        .query(
          "INSERT INTO generation_usage(job_id, user_id, usage_date, model, channel_id, reward_type, requested_count, free_count, paid_count, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'reserved', ?)",
        )
        .run(
          input.jobId,
          input.userId,
          date,
          input.model,
          input.channelId,
          rewardType,
          input.count,
          freeCount,
          paidCount,
          now().getTime(),
        );
      return getProfile(input.userId);
    });
    return operation();
  }

  function settleGeneration(input: {
    jobId: string;
    successCount: number;
    failCount: number;
    durationMs: number;
  }) {
    return database.transaction(() => {
      const usage = database
        .query("SELECT * FROM generation_usage WHERE job_id = ?")
        .get(input.jobId) as Record<string, unknown> | null;
      if (!usage || usage.status !== "reserved")
        return usage ? getProfile(String(usage.user_id)) : null;
      const requested = Number(usage.requested_count);
      const success = Math.max(
        0,
        Math.min(requested, Math.floor(input.successCount)),
      );
      const failed = requested - success;
      const freeCount = Number(usage.free_count);
      const paidCount = Number(usage.paid_count);
      const freeSuccess = Math.min(success, freeCount);
      const paidRefund = paidCount - (success - freeSuccess);
      if (paidRefund) adjustWallet(String(usage.user_id), paidRefund, "refund", input.jobId);
      database.query("INSERT OR IGNORE INTO daily_usage(user_id, usage_date) VALUES (?, ?)").run(String(usage.user_id), String(usage.usage_date));
      database
        .query(
          "UPDATE daily_usage SET reserved_count = MAX(0, reserved_count - ?), used_count = used_count + ?, refunded_count = refunded_count + ?, successful_images = successful_images + ? WHERE user_id = ? AND usage_date = ?",
        )
        .run(
          freeCount,
          freeSuccess,
          freeCount - freeSuccess,
          success,
          String(usage.user_id),
          String(usage.usage_date),
        );
      database
        .query(
          "UPDATE generation_usage SET success_count = ?, fail_count = ?, duration_ms = ?, status = 'settled', settled_at = ? WHERE job_id = ?",
        )
        .run(
          success,
          failed,
          Math.max(0, input.durationMs),
          now().getTime(),
          input.jobId,
        );
      if (success > 0) {
        const reward =
          settingNumber(database, `xp.${String(usage.reward_type)}`, 0) *
          success;
        if (reward > 0)
          awardXp(
            database,
            String(usage.user_id),
            reward,
            "generation",
            input.jobId,
            "生成图片成功",
            now().getTime(),
          );
      }
      return getProfile(String(usage.user_id));
    })();
  }

  function refundGeneration(jobId: string, reason: string) {
    return database.transaction(() => {
      const usage = database
        .query("SELECT * FROM generation_usage WHERE job_id = ?")
        .get(jobId) as Record<string, unknown> | null;
      if (!usage || usage.status !== "reserved")
        return usage ? getProfile(String(usage.user_id)) : null;
      refundReservedUsage(usage);
      return getProfile(String(usage.user_id));
    })();
  }

  function consumeGeneration(jobId: string, durationMs = 0) {
    return database.transaction(() => {
      const usage = database
        .query("SELECT * FROM generation_usage WHERE job_id = ?")
        .get(jobId) as Record<string, unknown> | null;
      if (!usage || usage.status !== "reserved")
        return usage ? getProfile(String(usage.user_id)) : null;
      const freeCount = Number(usage.free_count);
      const paidCount = Number(usage.paid_count);
      if (paidCount)
        adjustWallet(String(usage.user_id), paidCount, "refund", jobId);
      if (freeCount) database
        .query(
          "UPDATE daily_usage SET reserved_count = MAX(0, reserved_count - ?), used_count = used_count + ? WHERE user_id = ? AND usage_date = ?",
        )
        .run(
          freeCount,
          freeCount,
          String(usage.user_id),
          String(usage.usage_date),
        );
      database
        .query(
          "UPDATE generation_usage SET success_count = 0, fail_count = 0, duration_ms = ?, status = 'settled', settled_at = ? WHERE job_id = ? AND status = 'reserved'",
        )
        .run(Math.max(0, durationMs), now().getTime(), jobId);
      return getProfile(String(usage.user_id));
    })();
  }

  function getGenerationUsage(jobId: string) {
    const usage = database
      .query(
        "SELECT job_id, user_id, status, requested_count, success_count, created_at, settled_at FROM generation_usage WHERE job_id = ?",
      )
      .get(jobId) as Record<string, unknown> | null;
    return usage
      ? {
          jobId: String(usage.job_id),
          userId: String(usage.user_id),
          status: String(usage.status),
          requestedCount: Number(usage.requested_count),
          successCount: Number(usage.success_count),
          createdAt: Number(usage.created_at),
          settledAt: usage.settled_at == null ? null : Number(usage.settled_at),
        }
      : null;
  }

  function reconcileReservations(activeJobIds: Iterable<string>) {
    const activeJobs = new Set(activeJobIds);
    return database.transaction(() => {
      const orphaned: string[] = [];
      const reservations = database
        .query("SELECT * FROM generation_usage WHERE status = 'reserved'")
        .all() as Array<Record<string, unknown>>;
      for (const usage of reservations) {
        const jobId = String(usage.job_id);
        if (activeJobs.has(jobId)) continue;
        refundReservedUsage(usage);
        orphaned.push(jobId);
      }
      return orphaned;
    })();
  }

  function refundReservedUsage(usage: Record<string, unknown>) {
    const freeCount = Number(usage.free_count);
    const paidCount = Number(usage.paid_count);
    if (paidCount) adjustWallet(String(usage.user_id), paidCount, "refund", String(usage.job_id));
    if (freeCount) database
      .query(
        "UPDATE daily_usage SET reserved_count = MAX(0, reserved_count - ?), refunded_count = refunded_count + ? WHERE user_id = ? AND usage_date = ?",
      )
      .run(
        freeCount,
        freeCount,
        String(usage.user_id),
        String(usage.usage_date),
      );
    database
      .query(
        "UPDATE generation_usage SET fail_count = requested_count, status = 'refunded', settled_at = ? WHERE job_id = ? AND status = 'reserved'",
      )
      .run(now().getTime(), String(usage.job_id));
  }

  function getConfiguration() {
    const realms = (
      database
        .query("SELECT * FROM realms WHERE code <> ? ORDER BY sort_order")
        .all(RETIRED_REALM_CODE) as Array<Record<string, unknown>>
    ).map((realm) => ({
      id: String(realm.id),
      code: String(realm.code),
      name: String(realm.name),
      color: String(realm.color),
      iconKey: String(realm.icon_key),
      animationPreset: String(realm.animation_preset),
      sortOrder: Number(realm.sort_order),
      dailyLimit: realm.daily_limit == null ? null : Number(realm.daily_limit),
      maxConcurrency: Number(realm.max_concurrency),
      promotionPolicy: String(realm.promotion_policy),
      active: Boolean(realm.active),
      stages: (
        database
          .query(
            "SELECT * FROM realm_stages WHERE realm_id = ? AND (active = 1 OR ? <> 'dou-emperor') ORDER BY stage_order",
          )
          .all(String(realm.id), String(realm.code)) as Array<
          Record<string, unknown>
        >
      ).map((stage) => ({
        id: String(stage.id),
        name: String(stage.name),
        order: Number(stage.stage_order),
        requiredXp: Number(stage.required_xp),
        active: Boolean(stage.active),
        capabilities: (
          database
            .query(
              "SELECT capability_key FROM stage_capabilities WHERE stage_id = ? AND enabled = 1 ORDER BY capability_key",
            )
            .all(String(stage.id)) as Array<{ capability_key: string }>
        ).map((item) => item.capability_key),
      })),
    }));
    const capabilities = (
      database
        .query(
          "SELECT capability_key AS key, label, category, active FROM capability_definitions ORDER BY category, capability_key",
        )
        .all() as Array<{
        key: string;
        label: string;
        category: string;
        active: number;
      }>
    ).map((item) => ({ ...item, active: Boolean(item.active) }));
    return { realms, capabilities, rewards: readRewards(), imperial: readImperialSettings() };
  }

  function readImperialSettings(): ImperialSettings {
    const row = database.query("SELECT value_json FROM cultivation_settings WHERE setting_key = 'imperial.presentation'").get() as
      { value_json: string } | null;
    if (row) {
      try {
        const settings: unknown = JSON.parse(row.value_json);
        if (isImperialSettings(settings)) return settings;
      } catch {
        // A damaged presentation setting must not block sign-in.
      }
    }
    return { ...defaultImperialSettings };
  }

  function updateImperialSettings(adminUserId: string, input: unknown) {
    if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length !== 3)
      throw new CultivationError("请核对斗帝礼遇设置");
    const { settings, expected, reason } = input as Record<string, unknown>;
    if (!isImperialSettings(settings) || !isImperialSettings(expected) || typeof reason !== "string" || reason.length > 200)
      throw new CultivationError("请核对斗帝礼遇设置");
    requireReason(reason);
    database.transaction(() => {
      const before = readImperialSettings();
      checkRule({ expected }, before);
      if (sameImperialSettings(settings, before)) return;
      const timestamp = now().getTime();
      database.query(
        "INSERT INTO cultivation_settings(setting_key, value_json, updated_at) VALUES ('imperial.presentation', ?, ?) ON CONFLICT(setting_key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at",
      ).run(JSON.stringify(settings), timestamp);
      audit(database, adminUserId, null, "cultivation.imperial.update", reason.trim(), before, settings, timestamp);
    })();
    return getConfiguration();
  }

  function readRewards(): Record<string, number> {
    const rows = database.query("SELECT setting_key, value_json FROM cultivation_settings WHERE setting_key LIKE 'xp.%'").all() as
      Array<{ setting_key: string; value_json: string }>;
    return Object.fromEntries(rows.map((row) => [row.setting_key, JSON.parse(row.value_json)]));
  }

  function updateUser(
    adminUserId: string,
    userId: string,
    input: CultivationUserUpdate,
    reason: string,
  ) {
    if ([input.currentXp, input.xpDelta, input.dailyLimitOverride ?? undefined].some((v) => v !== undefined && !Number.isSafeInteger(v)) ||
        (input.dailyLimitOverride != null && input.dailyLimitOverride < 0) || (input.currentXp !== undefined && input.currentXp < 0) ||
        (input.status !== undefined && !["NORMAL", "DISABLED", "BANNED"].includes(input.status)) ||
        (input.unlimited !== undefined && typeof input.unlimited !== "boolean") ||
        [input.publicMessage, input.internalNote].some((v) => v !== undefined && (typeof v !== "string" || v.length > 500)))
      throw new CultivationError("请检查账号状态、修为、服务额度和留言内容");
    const adjustmentReason = normalizeAdminAdjustmentReason(reason);
    return database.transaction(() => {
      const targetUser = database
        .query("SELECT is_admin FROM users WHERE user_id = ?")
        .get(userId) as { is_admin: number } | null;
      if (!targetUser)
        throw new CultivationError("用户不存在", 404, "USER_NOT_FOUND");
      if (targetUser.is_admin && input.status && input.status !== "NORMAL")
        throw new CultivationError(
          "不能停用管理员账号",
          400,
          "ADMIN_STATUS_PROTECTED",
        );
      ensureUser(userId, false);
      const before = {
        profile: getProfile(userId),
        user: database
          .query(
            "SELECT status, internal_note, public_message FROM users WHERE user_id = ?",
          )
          .get(userId),
      };
      if (input.expected) {
        const { profile, user } = before;
        const actual: typeof input.expected = {
          stageId: profile.stageId,
          currentXp: profile.currentXp,
          dailyLimitOverride: profile.proxyQuota.dailyLimitOverride,
          unlimited: profile.proxyQuota.unlimitedOverride,
          status: (user as { status: string }).status,
          internalNote: profile.internalNote,
          publicMessage: profile.publicMessage,
        };
        for (const field of Object.keys(input.expected) as (keyof typeof actual)[]) {
          if (actual[field] !== input.expected[field])
            throw new CultivationError("用户信息已变化，请重新读取后再核对调整", 409, "USER_EDIT_CONFLICT");
        }
      }
      if (input.stageId !== undefined) {
        const target = database
          .query(
            "SELECT s.id FROM realm_stages s JOIN realms r ON r.id = s.realm_id WHERE s.id = ? AND s.active = 1 AND r.active = 1",
          )
          .get(input.stageId);
        if (!target)
          throw new CultivationError(
            "目标修炼阶段不存在或未启用",
            409,
            "STAGE_INACTIVE",
          );
        database
          .query(
            "UPDATE user_cultivation SET stage_id = ?, pending_stage_id = NULL, updated_at = ? WHERE user_id = ?",
          )
          .run(input.stageId, now().getTime(), userId);
      }
      if (input.currentXp !== undefined)
        adjustXp(
          database,
          userId,
          Math.max(0, Math.floor(input.currentXp)) - before.profile.currentXp,
          adminUserId,
          adjustmentReason,
          now().getTime(),
        );
      if (input.dailyLimitOverride !== undefined)
        database
          .query(
            "UPDATE user_cultivation SET daily_limit_override = ?, updated_at = ? WHERE user_id = ?",
          )
          .run(
            input.dailyLimitOverride == null
              ? null
              : Math.max(0, Math.floor(input.dailyLimitOverride)),
            now().getTime(),
            userId,
          );
      if (input.unlimited !== undefined)
        database
          .query(
            "UPDATE user_cultivation SET unlimited_quota = ?, updated_at = ? WHERE user_id = ?",
          )
          .run(input.unlimited ? 1 : 0, now().getTime(), userId);
      if (
        input.status !== undefined ||
        input.internalNote !== undefined ||
        input.publicMessage !== undefined
      ) {
        const user = database
          .query(
            "SELECT status, internal_note, public_message FROM users WHERE user_id = ?",
          )
          .get(userId) as Record<string, unknown>;
        database
          .query(
            "UPDATE users SET status = ?, internal_note = ?, public_message = ? WHERE user_id = ?",
          )
          .run(
            String(input.status || user.status || "NORMAL"),
            String(input.internalNote ?? user.internal_note ?? ""),
            String(input.publicMessage ?? user.public_message ?? ""),
            userId,
          );
      }
      if (input.xpDelta)
        adjustXp(
          database,
          userId,
          Math.trunc(input.xpDelta),
          adminUserId,
          adjustmentReason,
          now().getTime(),
        );
      if (input.currentXp !== undefined || input.xpDelta)
        applyAutomaticPromotion(database, userId, now().getTime());
      const after = {
        profile: getProfile(userId),
        user: database
          .query(
            "SELECT status, internal_note, public_message FROM users WHERE user_id = ?",
          )
          .get(userId),
      };
      // A rule can change without modifying the user row. Check the effective
      // outcome in the same transaction as XP, ledger and stage transitions.
      const preview = input.expectedResult;
      if (preview !== undefined) {
        const profile = after.profile;
        const limit = profile.proxyQuota.unlimited ? null : profile.proxyQuota.dailyLimit;
        if (!preview || typeof preview !== "object" || Array.isArray(preview) ||
          (preview.stageId !== undefined && preview.stageId !== profile.stageId) ||
          (preview.currentXp !== undefined && preview.currentXp !== profile.currentXp) ||
          (preview.proxyDailyLimit !== undefined && preview.proxyDailyLimit !== limit) ||
          (preview.maxConcurrency !== undefined && preview.maxConcurrency !== profile.maxConcurrency) ||
          (preview.capabilities !== undefined && (!Array.isArray(preview.capabilities) ||
            JSON.stringify([...preview.capabilities].sort()) !== JSON.stringify(profile.capabilities))))
          throw new CultivationError("当前规则或用户权益与预览不一致，本次更改未保存。请重新读取并核对。", 409, "USER_EDIT_CONFLICT");
      }
      audit(
        database,
        adminUserId,
        userId,
        "cultivation.user.update",
        adjustmentReason,
        before,
        after,
        now().getTime(),
      );
      return after.profile;
    })();
  }

  function markBreakthroughSeen(userId: string, breakthroughId: string) {
    database
      .query(
        "UPDATE breakthrough_history SET seen_at = ? WHERE id = ? AND user_id = ?",
      )
      .run(now().getTime(), breakthroughId, userId);
  }

  function updateRealm(
    adminUserId: string,
    realmId: string,
    input: CultivationRealmUpdate,
    reason: string,
  ) {
    requireReason(reason);
    return database.transaction(() => {
      const before = database
        .query("SELECT * FROM realms WHERE id = ?")
        .get(realmId) as Record<string, unknown> | null;
      if (!before)
        throw new CultivationError("境界不存在", 404, "REALM_NOT_FOUND");
      checkRule(input, {
        name: before.name, active: Boolean(before.active), dailyLimit: before.daily_limit, maxConcurrency: before.max_concurrency,
        color: before.color, iconKey: before.icon_key, animationPreset: before.animation_preset,
      });
      if (input.active === false && Boolean(before.active)) {
        const usage = database
          .query(
            "SELECT COUNT(*) AS value FROM user_cultivation uc JOIN realm_stages current_stage ON current_stage.id = uc.stage_id LEFT JOIN realm_stages pending_stage ON pending_stage.id = uc.pending_stage_id WHERE current_stage.realm_id = ? OR pending_stage.realm_id = ?",
          )
          .get(realmId, realmId) as { value: number };
        if (Number(usage.value) > 0)
          throw new CultivationError(
            "该境界正在使用或等待突破，不能停用",
            409,
            "REALM_IN_USE",
          );
      }
      if ((input.dailyLimit != null && (!Number.isSafeInteger(input.dailyLimit) || input.dailyLimit < 0)) ||
          (input.maxConcurrency !== undefined && (!Number.isSafeInteger(input.maxConcurrency) || input.maxConcurrency < 1)))
        throw new CultivationError("每日额度必须为非负整数，并发上限必须为正整数");
      const dailyLimit =
        input.dailyLimit === undefined
          ? before.daily_limit
          : input.dailyLimit == null
            ? null
            : Math.max(0, Math.floor(input.dailyLimit));
      const maxConcurrency =
        input.maxConcurrency === undefined
          ? before.max_concurrency
          : Math.max(1, Math.floor(input.maxConcurrency));
      database
        .query(
          "UPDATE realms SET name=?, color=?, icon_key=?, animation_preset=?, daily_limit=?, max_concurrency=?, promotion_policy='auto', active=? WHERE id=?",
        )
        .run(
          input.name?.trim() ?? String(before.name ?? ""),
          String(input.color ?? before.color ?? ""),
          String(input.iconKey ?? before.icon_key ?? ""),
          String(input.animationPreset ?? before.animation_preset ?? ""),
          dailyLimit == null ? null : Number(dailyLimit),
          Number(maxConcurrency),
          input.active === undefined
            ? Number(before.active)
            : input.active
              ? 1
              : 0,
          realmId,
        );
      const after = database
        .query("SELECT * FROM realms WHERE id = ?")
        .get(realmId);
      audit(
        database,
        adminUserId,
        null,
        "cultivation.realm.update",
        reason,
        before,
        after,
        now().getTime(),
      );
      return getConfiguration();
    })();
  }

  function updateStage(
    adminUserId: string,
    stageId: string,
    input: CultivationStageUpdate,
    reason: string,
  ) {
    requireReason(reason);
    return database.transaction(() => {
      const before = database
        .query("SELECT * FROM realm_stages WHERE id = ?")
        .get(stageId) as Record<string, unknown> | null;
      if (!before)
        throw new CultivationError("阶段不存在", 404, "STAGE_NOT_FOUND");
      checkRule(input, { name: before.name, active: Boolean(before.active), requiredXp: before.required_xp });
      const stageCapabilities = () => (
        database
          .query("SELECT capability_key FROM stage_capabilities WHERE stage_id = ? AND enabled = 1 ORDER BY capability_key")
          .all(stageId) as Array<{ capability_key: string }>
      ).map((item) => item.capability_key);
      before.capabilities = stageCapabilities();
      if (input.requiredXp !== undefined && (!Number.isSafeInteger(input.requiredXp) || input.requiredXp < 0))
        throw new CultivationError("升级所需修为必须为非负整数");
      if (input.capabilities !== undefined) {
        const keys = database.query("SELECT capability_key FROM capability_definitions").all() as { capability_key: string }[];
        const allowed = new Set(keys.map((item) => item.capability_key));
        // Older clients may include retired keys alongside valid ones. Only an
        // explicit [] may clear the stage. Editors using a snapshot must reload.
        const keysToAssign = input.capabilities;
        if (!Array.isArray(keysToAssign) ||
          keysToAssign.some((key) => typeof key !== "string") ||
          (keysToAssign.length && !keysToAssign.some((key) => allowed.has(key))) ||
          (input.expectedCapabilities !== undefined && keysToAssign.some((key) => !allowed.has(key))))
          throw new CultivationError("阶段能力列表包含无效值，请重新读取");
      }
      if (input.expectedCapabilities !== undefined && !Array.isArray(input.expectedCapabilities))
        throw new CultivationError("原有能力列表无效");
      if (input.expectedCapabilities && JSON.stringify(before.capabilities) !== JSON.stringify([...input.expectedCapabilities].sort()))
        throw new CultivationError("阶段能力已变化，请重新读取后核对", 409, "STAGE_EDIT_CONFLICT");
      if (input.active === false && Boolean(before.active)) {
        const usage = database
          .query(
            "SELECT COUNT(*) AS value FROM user_cultivation WHERE stage_id = ? OR pending_stage_id = ?",
          )
          .get(stageId, stageId) as { value: number };
        if (Number(usage.value) > 0)
          throw new CultivationError(
            "该阶段正在使用或等待突破，不能停用",
            409,
            "STAGE_IN_USE",
          );
      }
      database
        .query(
          "UPDATE realm_stages SET name=?, required_xp=?, active=? WHERE id=?",
        )
        .run(
          input.name?.trim() ?? String(before.name ?? ""),
          input.requiredXp === undefined
            ? Number(before.required_xp)
            : Math.max(0, Math.floor(input.requiredXp)),
          input.active === undefined
            ? Number(before.active)
            : input.active
              ? 1
              : 0,
          stageId,
        );
      if (input.capabilities !== undefined) {
        database
          .query("DELETE FROM stage_capabilities WHERE stage_id = ?")
          .run(stageId);
        const insert = database.query(
          "INSERT INTO stage_capabilities(stage_id, capability_key, enabled) SELECT ?, capability_key, 1 FROM capability_definitions WHERE capability_key = ?",
        );
        for (const key of [...new Set(input.capabilities)])
          insert.run(stageId, key);
      }
      const after = {
        ...database.query("SELECT * FROM realm_stages WHERE id = ?").get(stageId) as Record<string, unknown>,
        capabilities: stageCapabilities(),
      };
      audit(
        database,
        adminUserId,
        null,
        "cultivation.stage.update",
        reason,
        before,
        after,
        now().getTime(),
      );
      return getConfiguration();
    })();
  }

  function updateRewards(
    adminUserId: string,
    rewards: Record<string, number>,
    reason: string,
    expected?: Record<string, number>,
  ) {
    requireReason(reason);
    const allowed = ["xp.standard", "xp.hd", "xp.inpaint", "xp.outpaint"];
    if (!rewards || typeof rewards !== "object" || Array.isArray(rewards) || !Object.keys(rewards).length ||
        Object.keys(rewards).some((key) => !allowed.includes(key)))
      throw new CultivationError("请核对修为奖励项目");
    if (allowed.some((key) => rewards[key] !== undefined && (!Number.isSafeInteger(rewards[key]) || rewards[key] < 0)))
      throw new CultivationError("每张图片的修为奖励必须为非负整数");
    const timestamp = now().getTime();
    database.transaction(() => {
      const before = readRewards();
      checkRule({ expected }, before);
      const statement = database.query(
        "INSERT INTO cultivation_settings(setting_key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(setting_key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at",
      );
      for (const key of allowed)
        if (rewards[key] !== undefined)
          statement.run(
            key,
            JSON.stringify(Math.max(0, Math.floor(rewards[key]))),
            timestamp,
          );
      audit(
        database,
        adminUserId,
        null,
        "cultivation.rewards.update",
        reason,
        Object.fromEntries(Object.keys(rewards).map((key) => [key, before[key]])),
        rewards,
        timestamp,
      );
    })();
    return getConfiguration();
  }

  function updateCapability(
    adminUserId: string,
    capabilityKey: string,
    input: CultivationCapabilityUpdate,
    reason: string,
  ) {
    requireReason(reason);
    return database.transaction(() => {
      const read = () => database.query("SELECT * FROM capability_definitions WHERE capability_key = ?")
        .get(capabilityKey) as Record<string, unknown> | null;
      const before = read();
      if (!before) throw new CultivationError("能力不存在", 404, "CAPABILITY_NOT_FOUND");
      checkRule(input, { active: Boolean(before.active), label: before.label });
      const previous: Record<string, boolean> = {};
      // Change only explicitly toggled stages. Concurrent changes to other capabilities
      // are never overwritten by a stale copy of the entire matrix.
      if (input.stages !== undefined) {
        if (!input.stages || typeof input.stages !== "object" || Array.isArray(input.stages))
          throw new CultivationError("请核对阶段分配");
        const status = database.query(`SELECT COALESCE(sc.enabled, 0) AS enabled
          FROM realm_stages s JOIN realms r ON r.id = s.realm_id
          LEFT JOIN stage_capabilities sc ON sc.stage_id = s.id AND sc.capability_key = ?
          WHERE s.id = ? AND r.code <> ?`);
        const assign = database.query(`INSERT INTO stage_capabilities(stage_id, capability_key, enabled) VALUES (?, ?, ?)
          ON CONFLICT(stage_id, capability_key) DO UPDATE SET enabled = excluded.enabled`);
        for (const [stageId, enabled] of Object.entries(input.stages)) {
          const row = status.get(capabilityKey, stageId, RETIRED_REALM_CODE) as { enabled: number } | null;
          if (!row || typeof enabled !== "boolean") throw new CultivationError("阶段不存在或分配值无效");
          if (Boolean(row.enabled) === enabled) throw new CultivationError("阶段分配已变化，请重新读取后核对", 409, "STAGE_EDIT_CONFLICT");
          previous[stageId] = Boolean(row.enabled);
          assign.run(stageId, capabilityKey, Number(enabled));
        }
      }
      if (input.active !== undefined || input.label !== undefined)
        database.query("UPDATE capability_definitions SET label = ?, active = ? WHERE capability_key = ?")
          .run(String(input.label ?? before.label), Number(input.active ?? before.active), capabilityKey);
      audit(database, adminUserId, null, "cultivation.capability.update", reason,
        { ...before, stages: previous }, { ...read(), stages: input.stages }, now().getTime());
      return getConfiguration();
    })();
  }

  function listUsers(page = 1, pageSize = 20, search = "", filters: UserFilters = {}) {
    const safeSize = Math.max(1, Math.min(50, Math.floor(pageSize)));
    const safePage = Math.max(1, Math.floor(page));
    const term = search.trim();
    const clauses: string[] = [];
    const params: string[] = [];
    if (filters.userId) {
      clauses.push("u.user_id = ?");
      params.push(filters.userId);
    }
    if (term) {
      clauses.push("(u.display_name LIKE ? ESCAPE '\\' OR u.user_id LIKE ? ESCAPE '\\')");
      params.push(searchPattern(term), searchPattern(term));
    }
    if (filters.status) {
      clauses.push("u.status = ?");
      params.push(filters.status);
    }
    if (filters.realmId) {
      clauses.push("s.realm_id = ?");
      params.push(filters.realmId);
    }
    const from = "FROM users u" + (filters.realmId
      ? " JOIN user_cultivation c ON c.user_id = u.user_id JOIN realm_stages s ON s.id = c.stage_id" : "")
      + (clauses.length ? " WHERE " + clauses.join(" AND ") : "");
    const order = (term ? "(u.user_id = ?) DESC, (u.display_name = ?) DESC, " : "") + "u.created_at DESC, u.user_id";
    const rows = database.query(`SELECT u.user_id, u.status, u.is_admin ${from} ORDER BY ${order} LIMIT ? OFFSET ?`)
      .all(...params, ...(term ? [term, term] : []), safeSize, (safePage - 1) * safeSize) as {
        user_id: string; status: string; is_admin: number;
      }[];
    const { total } = database.query(`SELECT COUNT(*) AS total ${from}`).get(...params) as { total: number };
    return {
      items: rows.map((row) => ({ ...getProfile(row.user_id), status: row.status, isAdmin: Boolean(row.is_admin) })),
      page: safePage,
      pageSize: safeSize,
      total,
    };
  }

  // Keep list and count queries on the same conditions, including on later pages.
  function recordFilter(alias: string, userId: string | null, filters: RecordFilters) {
    const clauses: string[] = [];
    const params: Array<string | number> = [];
    if (userId) {
      clauses.push(alias + (alias === "a." ? "target_user_id" : "user_id") + " = ?");
      params.push(userId);
    }
    if (filters.days && [1, 7, 30].includes(filters.days)) {
      clauses.push(alias + "created_at >= ?");
      params.push(now().getTime() - filters.days * 86_400_000);
    }
    if (alias === "g." && filters.model) {
      clauses.push("g.model = ?");
      params.push(filters.model);
    } else if (alias === "g." && filters.keyword?.trim()) {
      const pattern = searchPattern(filters.keyword);
      clauses.push("(g.model LIKE ? ESCAPE '\\' OR g.channel_id LIKE ? ESCAPE '\\' OR g.job_id LIKE ? ESCAPE '\\')");
      params.push(pattern, pattern, pattern);
    }
    if (alias === "g." && filters.result === "issues") {
      clauses.push("(g.status = 'refunded' OR g.fail_count > 0)");
    } else if (filters.result && (alias === "g." || alias === "w.")) {
      clauses.push(alias === "g." ? "g.status = ?" : "w.kind = ?");
      params.push(filters.result);
    }
    return [clauses.length ? "WHERE " + clauses.join(" AND ") : "", params] as const;
  }

  function listWalletLedger(userId: string | null, page = 1, pageSize = 20, filters: RecordFilters = {}) {
    return paginatedQuery(
      database,
      `SELECT w.id, w.user_id, w.kind, w.delta, w.balance_after, w.created_at, w.reason,
        u.display_name, operator.display_name AS operator_name,
        CASE WHEN w.kind IN ('reserve', 'refund') THEN w.source_id ELSE d.job_id END AS job_id
       FROM wallet_ledger w
       LEFT JOIN users u ON u.user_id = w.user_id
       LEFT JOIN users operator ON operator.user_id = w.operator_user_id
       LEFT JOIN generation_diagnostics d ON w.kind = 'admin_grant' AND d.adjustment_id = w.source_id`,
      "wallet_ledger w",
      ...recordFilter("w.", userId, filters),
      "w.sequence",
      page,
      pageSize,
    );
  }

  function listLedger(userId: string | null, page = 1, pageSize = 20, filters: RecordFilters = {}) {
    return paginatedQuery(
      database,
      `SELECT l.id, l.user_id, u.display_name, l.amount, l.balance_after, l.event_type,
        l.source_type, l.source_id, l.operator_user_id, l.reason, l.created_at
       FROM cultivation_ledger l
       LEFT JOIN users u ON u.user_id = l.user_id`,
      "cultivation_ledger l",
      ...recordFilter("l.", userId, filters),
      "l.created_at",
      page,
      pageSize,
    );
  }

  function recordGenerationOutcome(jobId: string, outcome: GenerationOutcome) {
    database.query(`
      INSERT INTO generation_diagnostics(job_id, summary_json)
      SELECT job_id, ? FROM generation_usage WHERE job_id = ?
      ON CONFLICT(job_id) DO UPDATE SET summary_json = excluded.summary_json
    `).run(JSON.stringify(outcome), jobId);
  }

  function diagnoseGeneration(adminUserId: string, query: string) {
    if (typeof query !== "string" || !/^[a-zA-Z0-9_:-]{8,128}$/.test(query)) throw new CultivationError("请粘贴完整支持编号或任务编号");
    let id = query;
    if (/^DQ-/i.test(query)) {
      if (!/^DQ-[a-f0-9]{16}$/i.test(query)) throw new CultivationError("请粘贴完整支持编号");
      const jobs = findSupportJobs(database, query);
      if (jobs.length > 1) throw new CultivationError("支持编号有重合，请提供完整任务编号");
      id = jobs[0]?.job_id || "";
    }
    const row = readDiagnosis(database, id);
    if (!row) throw new CultivationError("未查到对应使用记录，请核对编号和提交方式", 404);
    audit(database, adminUserId, row.userId, "cultivation.job.diagnosis", "核对任务 " + row.jobId, null, null, now().getTime());
    return row;
  }

  function listGenerationUsage(userId: string | null, page = 1, pageSize = 20, filters: RecordFilters = {}) {
    return paginatedQuery(
      database,
      `SELECT g.*, u.display_name, COALESCE(r.delta, 0) AS refunded_count
       FROM generation_usage g
       LEFT JOIN users u ON u.user_id = g.user_id
       LEFT JOIN wallet_ledger r ON r.user_id = g.user_id AND r.kind = 'refund' AND r.source_id = g.job_id`,
      "generation_usage g",
      ...recordFilter("g.", userId, filters),
      "g.created_at",
      page,
      pageSize,
    );
  }

  function listChannelMetrics(days = 7) {
    const safeDays = Math.max(1, Math.min(30, Math.floor(days)));
    const since = now().getTime() - safeDays * 24 * 60 * 60_000;
    const rows = database
      .query(
        `SELECT user_id, channel_id,
                COUNT(*) AS total_jobs,
                SUM(CASE WHEN status = 'settled' THEN 1 ELSE 0 END) AS settled_jobs,
                SUM(CASE WHEN status = 'refunded' THEN 1 ELSE 0 END) AS refunded_jobs,
                SUM(CASE WHEN status = 'reserved' THEN 1 ELSE 0 END) AS active_jobs,
                SUM(requested_count) AS requested_images,
                SUM(success_count) AS success_images,
                SUM(fail_count) AS failed_images,
                ROUND(AVG(CASE WHEN status = 'settled' AND duration_ms > 0 THEN duration_ms END)) AS avg_duration_ms,
                MAX(created_at) AS last_used_at
         FROM generation_usage
         WHERE created_at >= ?
         GROUP BY user_id, channel_id
         ORDER BY last_used_at DESC`,
      )
      .all(since) as Array<Record<string, unknown>>;
    const durationRows = database
      .query(
        "SELECT user_id, channel_id, duration_ms FROM generation_usage WHERE created_at >= ? AND status = 'settled' AND duration_ms > 0",
      )
      .all(since) as Array<Record<string, unknown>>;
    const durationsByChannel = new Map<string, number[]>();
    for (const durationRow of durationRows) {
      const key = `${String(durationRow.user_id)}:${String(durationRow.channel_id)}`;
      const duration = Number(durationRow.duration_ms || 0);
      if (!Number.isFinite(duration) || duration <= 0) continue;
      const durations = durationsByChannel.get(key) || [];
      durations.push(duration);
      durationsByChannel.set(key, durations);
    }
    return rows.map((row) => ({
      userId: String(row.user_id),
      channelId: String(row.channel_id),
      totalJobs: Number(row.total_jobs || 0),
      settledJobs: Number(row.settled_jobs || 0),
      refundedJobs: Number(row.refunded_jobs || 0),
      activeJobs: Number(row.active_jobs || 0),
      requestedImages: Number(row.requested_images || 0),
      successImages: Number(row.success_images || 0),
      failedImages: Number(row.failed_images || 0),
      avgDurationMs: Number(row.avg_duration_ms || 0),
      p95DurationMs: percentile95(
        durationsByChannel.get(
          `${String(row.user_id)}:${String(row.channel_id)}`,
        ) || [],
      ),
      lastUsedAt: Number(row.last_used_at || 0),
    }));
  }

  function listAuditLogs(page = 1, pageSize = 20, userId: string | null = null, filters: RecordFilters = {}) {
    return paginatedQuery(
      database,
      `SELECT a.*, admin.display_name AS admin_name, target.display_name AS target_name
       FROM admin_audit_logs a
       LEFT JOIN users admin ON admin.user_id = a.admin_user_id
       LEFT JOIN users target ON target.user_id = a.target_user_id`,
      "admin_audit_logs a",
      ...recordFilter("a.", userId, filters),
      "a.created_at",
      page,
      pageSize,
    );
  }

  function listLoginLogs(page = 1, pageSize = 20, userId: string | null = null, filters: RecordFilters = {}) {
    return paginatedQuery(
      database,
      "SELECT id, user_id, display_name, result, ip_display, user_agent, created_at FROM login_logs",
      "login_logs",
      ...recordFilter("", userId, filters),
      "created_at",
      page,
      pageSize,
    );
  }

  function listBreakthroughs(userId: string | null, page = 1, pageSize = 20, filters: RecordFilters = {}) {
    return paginatedQuery(
      database,
      `SELECT h.*, u.display_name, source.name AS from_stage, target.name AS to_stage, approver.display_name AS approved_name
       FROM breakthrough_history h
       LEFT JOIN users u ON u.user_id = h.user_id
       LEFT JOIN realm_stages source ON source.id = h.from_stage_id
       LEFT JOIN realm_stages target ON target.id = h.to_stage_id
       LEFT JOIN users approver ON approver.user_id = h.approved_by`,
      "breakthrough_history h",
      ...recordFilter("h.", userId, filters),
      "h.created_at",
      page,
      pageSize,
    );
  }

  function recordLogin(input: {
    userId?: string;
    displayName: string;
    result: string;
    ip: string;
    userAgent: string;
    secret: string;
  }) {
    const hash = createHash("sha256")
      .update(`${input.secret}:${input.ip}`)
      .digest("hex");
    database
      .query(
        "INSERT INTO login_logs(id, user_id, display_name, result, ip_hash, ip_display, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        randomUUID(),
        input.userId || null,
        input.displayName.slice(0, 64),
        input.result.slice(0, 64),
        hash,
        maskIp(input.ip),
        input.userAgent.slice(0, 300),
        now().getTime(),
      );
  }

  return {
    ensureUser,
    getProfile,
    getWallet,
    grantRegistrationImages,
    grantWalletPackage,
    setImageBalance,
    reserveGeneration,
    settleGeneration,
    refundGeneration,
    consumeGeneration,
    getGenerationUsage,
    reconcileReservations,
    getConfiguration,
    readImperialSettings,
    updateImperialSettings,
    updateUser,
    markBreakthroughSeen,
    updateRealm,
    updateStage,
    updateRewards,
    updateCapability,
    listUsers,
    listWalletLedger,
    listLedger,
    listGenerationUsage,
    diagnoseGeneration,
    recordGenerationOutcome,
    listChannelMetrics,
    listAuditLogs,
    listLoginLogs,
    listBreakthroughs,
    recordLogin,
  };
}

function seedDefaults(database: Database) {
  database.transaction(() => {
    const insertRealm = database.query(
      "INSERT OR IGNORE INTO realms(id, theme_key, code, name, color, icon_key, animation_preset, sort_order, daily_limit, max_concurrency, promotion_policy) VALUES (?, 'doupo-default', ?, ?, ?, ?, 'minimal-line', ?, ?, ?, ?)",
    );
    const insertStage = database.query(
      "INSERT OR IGNORE INTO realm_stages(id, realm_id, name, stage_order, required_xp) VALUES (?, ?, ?, ?, ?)",
    );
    const createdStages: Array<{
      id: string;
      stageOrder: number;
      realmSortOrder: number;
    }> = [];
    let stageOrder = 1;
    for (const [realmIndex, realm] of DEFAULT_REALMS.entries()) {
      const realmId = `realm-${realm.code}`;
      insertRealm.run(
        realmId,
        realm.code,
        realm.name,
        realm.color,
        realm.iconKey,
        realmIndex + 1,
        realm.dailyLimit,
        realm.maxConcurrency,
        realm.promotionPolicy,
      );
      for (
        let stageIndex = 1;
        stageIndex <= realm.stageCount;
        stageIndex += 1
      ) {
        const stageId = `${realmId}-${stageIndex}`;
        const result = insertStage.run(
          stageId,
          realmId,
          stageLabel(realm, stageIndex),
          stageOrder,
          requiredXp(realmIndex, stageIndex),
        );
        if (result.changes > 0)
          createdStages.push({
            id: stageId,
            stageOrder,
            realmSortOrder: realmIndex + 1,
          });
        stageOrder += 1;
      }
    }
    const insertCapability = database.query(
      "INSERT OR IGNORE INTO capability_definitions(capability_key, label, category) VALUES (?, ?, ?)",
    );
    for (const capability of DEFAULT_CAPABILITIES)
      insertCapability.run(...capability);
    const insertGrant = database.query(
      "INSERT OR IGNORE INTO stage_capabilities(stage_id, capability_key, enabled) VALUES (?, ?, 1)",
    );
    for (const stage of createdStages) {
      for (const key of [
        "generation.references",
        "model.gpt-image",
        "model.gemini",
        "model.flux",
      ])
        insertGrant.run(stage.id, key);
      if (stage.stageOrder >= 19) insertGrant.run(stage.id, "generation.hd");
      if (stage.stageOrder >= 28)
        for (const key of ["generation.inpaint", "generation.outpaint"])
          insertGrant.run(stage.id, key);
      if (stage.stageOrder >= 37)
        for (const key of ["feature.lora", "feature.controlnet"])
          insertGrant.run(stage.id, key);
    }
    const insertSetting = database.query(
      "INSERT OR IGNORE INTO cultivation_settings(setting_key, value_json, updated_at) VALUES (?, ?, ?)",
    );
    for (const [key, value] of Object.entries({
      "xp.standard": 10,
      "xp.hd": 18,
      "xp.inpaint": 12,
      "xp.outpaint": 12,
    }))
      insertSetting.run(key, JSON.stringify(value), Date.now());
  })();
}

function awardXp(
  database: Database,
  userId: string,
  amount: number,
  sourceType: string,
  sourceId: string,
  reason: string,
  timestamp: number,
) {
  const existing = database
    .query(
      "SELECT id FROM cultivation_ledger WHERE user_id = ? AND source_type = ? AND source_id = ?",
    )
    .get(userId, sourceType, sourceId);
  if (existing) return;
  const cultivation = database
    .query(
      "SELECT stage_id, current_xp, total_xp, pending_stage_id FROM user_cultivation WHERE user_id = ?",
    )
    .get(userId) as {
    stage_id: string;
    current_xp: number;
    total_xp: number;
    pending_stage_id: string | null;
  };
  const advanced = advanceProgress(
    {
      stageId: cultivation.stage_id,
      currentXp: cultivation.current_xp + amount,
      pendingStageId: null,
    },
    automaticProgressStages(database),
  );
  const totalXp = cultivation.total_xp + amount;
  database
    .query(
      "UPDATE user_cultivation SET stage_id = ?, current_xp = ?, total_xp = ?, pending_stage_id = ?, updated_at = ? WHERE user_id = ?",
    )
    .run(
      advanced.stageId,
      advanced.currentXp,
      totalXp,
      advanced.pendingStageId,
      timestamp,
      userId,
    );
  database
    .query(
      "INSERT INTO cultivation_ledger(id, user_id, amount, balance_after, event_type, source_type, source_id, reason, created_at) VALUES (?, ?, ?, ?, 'XP_GAIN', ?, ?, ?, ?)",
    )
    .run(
      randomUUID(),
      userId,
      amount,
      totalXp,
      sourceType,
      sourceId,
      reason,
      timestamp,
    );
  recordProgressTransitions(database, userId, advanced.transitions, timestamp);
}

function applyAutomaticPromotion(
  database: Database,
  userId: string,
  timestamp: number,
) {
  const cultivation = database
    .query(
      "SELECT stage_id, current_xp, pending_stage_id FROM user_cultivation WHERE user_id = ?",
    )
    .get(userId) as {
    stage_id: string;
    current_xp: number;
    pending_stage_id: string | null;
  } | null;
  if (!cultivation) return;
  const advanced = advanceProgress(
    {
      stageId: cultivation.stage_id,
      currentXp: cultivation.current_xp,
      pendingStageId: null,
    },
    automaticProgressStages(database),
  );
  if (
    advanced.stageId === cultivation.stage_id &&
    advanced.currentXp === cultivation.current_xp &&
    !cultivation.pending_stage_id
  )
    return;
  database
    .query(
      "UPDATE user_cultivation SET stage_id = ?, current_xp = ?, pending_stage_id = NULL, updated_at = ? WHERE user_id = ?",
    )
    .run(advanced.stageId, advanced.currentXp, timestamp, userId);
  recordProgressTransitions(database, userId, advanced.transitions, timestamp);
}

function automaticProgressStages(database: Database): ProgressStage[] {
  return (
    database
      .query(
        "SELECT s.id, s.realm_id, s.stage_order, s.required_xp FROM realm_stages s JOIN realms r ON r.id = s.realm_id WHERE s.active = 1 AND r.active = 1 ORDER BY s.stage_order",
      )
      .all() as Array<{
      id: string;
      realm_id: string;
      stage_order: number;
      required_xp: number;
    }>
  ).map((stage) => ({
    id: stage.id,
    realmId: stage.realm_id,
    order: stage.stage_order,
    requiredXp: stage.required_xp,
    promotionPolicy: "auto",
  }));
}

function recordProgressTransitions(
  database: Database,
  userId: string,
  transitions: Array<{
    from: string;
    to: string;
    status: "automatic" | "pending";
  }>,
  timestamp: number,
) {
  const insertTransition = database.query(
    "INSERT INTO breakthrough_history(id, user_id, from_stage_id, to_stage_id, status, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  );
  for (const [index, transition] of transitions.entries())
    insertTransition.run(
      randomUUID(),
      userId,
      transition.from,
      transition.to,
      transition.status,
      timestamp + index,
    );
}

function adjustXp(
  database: Database,
  userId: string,
  amount: number,
  adminUserId: string,
  reason: string,
  timestamp: number,
) {
  const current = database
    .query(
      "SELECT current_xp, total_xp FROM user_cultivation WHERE user_id = ?",
    )
    .get(userId) as { current_xp: number; total_xp: number };
  // Older absolute edits could leave available XP missing from the cumulative total.
  const repairedTotal = Math.max(current.total_xp, current.current_xp);
  const nextCurrent = Math.max(0, current.current_xp + amount);
  const applied = nextCurrent - current.current_xp;
  const nextTotal = repairedTotal + applied;
  if (!Number.isSafeInteger(nextCurrent) || !Number.isSafeInteger(nextTotal))
    throw new CultivationError("修为超出可调整范围");
  database
    .query(
      "UPDATE user_cultivation SET current_xp = ?, total_xp = ?, updated_at = ? WHERE user_id = ?",
    )
    .run(nextCurrent, nextTotal, timestamp, userId);
  const insert = database.query(
    "INSERT INTO cultivation_ledger(id, user_id, amount, balance_after, event_type, source_type, source_id, operator_user_id, reason, created_at) VALUES (?, ?, ?, ?, 'XP_ADJUST', 'admin', ?, ?, ?, ?)",
  );
  for (const entry of [
    { amount: repairedTotal - current.total_xp, balance: repairedTotal, reason: "补齐历史当前修为对应的累计修为" },
    { amount: applied, balance: nextTotal, reason },
  ]) {
    if (!entry.amount) continue;
    insert.run(
      randomUUID(),
      userId,
      entry.amount,
      entry.balance,
      randomUUID(),
      adminUserId,
      entry.reason,
      timestamp,
    );
  }
}

function audit(
  database: Database,
  adminUserId: string,
  targetUserId: string | null,
  action: string,
  reason: string,
  before: unknown,
  after: unknown,
  timestamp: number,
) {
  database
    .query(
      "INSERT INTO admin_audit_logs(id, admin_user_id, target_user_id, action, reason, before_json, after_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .run(
      randomUUID(),
      adminUserId,
      targetUserId,
      action,
      reason,
      JSON.stringify(before || {}),
      JSON.stringify(after || {}),
      timestamp,
    );
}

function requireReason(reason: string) {
  if (reason.trim().length < 2)
    throw new CultivationError("请填写调整原因", 400, "REASON_REQUIRED");
}

function normalizeAdminAdjustmentReason(reason: string) {
  return reason.trim() || "管理员直接调整";
}

function paginatedQuery(
  database: Database,
  selectFrom: string,
  countFrom: string,
  where: string,
  params: Array<string | number>,
  orderColumn: string,
  page: number,
  pageSize: number,
) {
  if (!/^[a-z_.\s]+$/i.test(orderColumn))
    throw new Error("Invalid order column");
  const safePage = Math.max(1, Math.floor(page));
  const safeSize = Math.max(1, Math.min(50, Math.floor(pageSize)));
  const tieBreak = orderColumn.endsWith("created_at") ? ", " + orderColumn.replace("created_at", "rowid") + " DESC" : "";
  const items = database
    .query(
      `${selectFrom} ${where} ORDER BY ${orderColumn} DESC${tieBreak} LIMIT ? OFFSET ?`,
    )
    .all(...params, safeSize, (safePage - 1) * safeSize);
  const total = Number(
    (
      database
        .query(`SELECT COUNT(*) AS value FROM ${countFrom} ${where}`)
        .get(...params) as { value: number }
    ).value,
  );
  return { items, page: safePage, pageSize: safeSize, total };
}

function maskIp(ip: string) {
  if (ip.includes(":")) return `${ip.split(":").slice(0, 3).join(":")}:*`;
  const parts = ip.split(".");
  return parts.length === 4 ? `${parts[0]}.${parts[1]}.*.*` : "unknown";
}

function percentile95(values: number[]) {
  if (!values.length) return 0;
  const sorted = values.slice().sort((left, right) => left - right);
  return (
    sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)] ||
    0
  );
}

function profileRow(database: Database, userId: string) {
  return database
    .query(
      `
        SELECT u.display_name, u.is_admin, u.internal_note, u.public_message, c.*, s.realm_id, s.name AS stage_name, s.stage_order, s.required_xp,
               r.code AS realm_code, r.name AS realm_name, r.color, r.icon_key, r.animation_preset, r.daily_limit, r.max_concurrency
        FROM user_cultivation c
        JOIN users u ON u.user_id = c.user_id
        JOIN realm_stages s ON s.id = c.stage_id
        JOIN realms r ON r.id = s.realm_id
        WHERE c.user_id = ?
    `,
    )
    .get(userId) as Record<string, unknown> | null;
}

function settingNumber(database: Database, key: string, fallback: number) {
  const row = database
    .query("SELECT value_json FROM cultivation_settings WHERE setting_key = ?")
    .get(key) as { value_json: string } | null;
  if (!row) return fallback;
  const value = Number(JSON.parse(row.value_json));
  return Number.isFinite(value) ? value : fallback;
}

function dateKey(date: Date, timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}
