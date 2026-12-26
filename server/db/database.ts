import { Database } from "bun:sqlite";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { extname, join } from "node:path";

import { decodeImageDataUrl } from "../lib/image-mime";
import {
  queryImageHistoryRecovery,
  type ImageHistoryRecoveryJob,
} from "../lib/image-history-recovery";
import { backfillPromptIndexMetadata } from "../lib/prompt-index";
import { LEGACY_PRODUCT_CAPABILITIES } from "../modules/cultivation/defaults";
import type {
  GenerationHistoryKind,
  ImageJobInput,
  ProjectTombstone,
  ServerState,
  StoredAsset,
  StoredGenerationHistoryItem,
  StoredGenerationHistoryTombstone,
  StoredImageJob,
  StoredImageReference,
  StoredLibraryAsset,
  StoredProject,
} from "../types";

export type AppDatabase = {
  queryImageHistoryRecovery(
    userId: string,
    jobs: ImageHistoryRecoveryJob[],
  ): Record<string, unknown>[];
  mode: "sqlite" | "legacy";
  loadState(): ServerState;
  saveState(state: ServerState): void;
  loadSetting(key: string): unknown | null;
  saveSetting(key: string, value: unknown): void;
  loadUserPreference(userId: string, key: string): unknown | null;
  saveUserPreference(userId: string, key: string, value: unknown): void;
  saveAsset(asset: StoredAsset): void;
  deleteAsset(userId: string, assetKey: string): void;
  loadAssetLibrary(userId: string): {
    initialized: boolean;
    items: StoredLibraryAsset[];
  };
  queryAssetLibrary(
    userId: string,
    options: {
      page: number;
      pageSize: number;
      keyword?: string;
      kind?: string;
      category?: string;
      folderId?: string;
      tags?: string[];
    },
  ): {
    initialized: boolean;
    items: StoredLibraryAsset[];
    page: number;
    pageSize: number;
    total: number;
    hasMore: boolean;
    facets: {
      categories: string[];
      tags: string[];
      uncategorized: number;
      total: number;
    };
  };
  replaceAssetLibrary(userId: string, items: StoredLibraryAsset[]): void;
  upsertAssetLibraryItem(userId: string, item: StoredLibraryAsset): void;
  deleteAssetLibraryItem(userId: string, assetId: string): void;
  loadGenerationHistory(
    userId: string,
    kind: GenerationHistoryKind,
  ): StoredGenerationHistoryItem[];
  queryGenerationHistory(
    userId: string,
    kind: GenerationHistoryKind,
    options: {
      page: number;
      pageSize: number;
      search?: string;
      model?: string;
      status?: "成功" | "失败";
      includeDeleted?: boolean;
    },
  ): {
    records: Array<
      | { type: "item"; item: StoredGenerationHistoryItem }
      | { type: "tombstone"; tombstone: StoredGenerationHistoryTombstone }
    >;
    page: number;
    pageSize: number;
    total: number;
    hasMore: boolean;
    models: string[];
  };
  upsertGenerationHistoryItems(
    userId: string,
    kind: GenerationHistoryKind,
    items: StoredGenerationHistoryItem[],
  ): void;
  loadGenerationHistoryTombstones(
    userId: string,
    kind: GenerationHistoryKind,
  ): StoredGenerationHistoryTombstone[];
  deleteGenerationHistoryItems(
    userId: string,
    kind: GenerationHistoryKind,
    tombstones: StoredGenerationHistoryTombstone[],
  ): void;
  deleteGenerationHistoryItem(
    userId: string,
    kind: GenerationHistoryKind,
    recordId: string,
  ): void;
  saveJob(job: StoredImageJob): void;
  deleteJob(jobId: string): void;
  saveProject(userId: string, projectId: string, project: StoredProject): void;
  deleteProjectWithTombstone(
    userId: string,
    projectId: string,
    tombstone: ProjectTombstone,
  ): void;
  countRows(table: string): number;
  pragma(name: string): string | number;
  transaction<T>(operation: () => T): T;
  raw: Database | null;
  close(): void;
};

export function openAppDatabase({ dataDir }: { dataDir: string }): AppDatabase {
  mkdirSync(dataDir, { recursive: true });
  const databasePath = join(dataDir, "app.sqlite");
  const statePath = join(dataDir, "state.json");
  const firstMigration = !existsSync(databasePath) && existsSync(statePath);
  let database: Database | null = null;
  try {
    database = new Database(databasePath, { create: true, strict: true });
    configure(database);
    createSchema(database);
    if (firstMigration) migrateLegacyState(database, dataDir, statePath);
    runMigrations(database);
    return sqliteStore(database);
  } catch (error) {
    database?.close();
    if (firstMigration)
      for (const suffix of ["-wal", "-shm", ""])
        rmSync(`${databasePath}${suffix}`, {
          force: true,
          maxRetries: 20,
          retryDelay: 50,
        });
    throw error;
  }
}

function configure(database: Database) {
  database.exec("PRAGMA journal_mode = WAL");
  database.exec("PRAGMA foreign_keys = ON");
  database.exec("PRAGMA busy_timeout = 5000");
  database.exec("PRAGMA synchronous = NORMAL");
}

function createSchema(database: Database) {
  database.exec(`
        CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS app_auth (id INTEGER PRIMARY KEY CHECK (id = 1), access_code_hash TEXT NOT NULL, session_secret TEXT NOT NULL, admin_user_id TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS users (
            user_id TEXT PRIMARY KEY, display_name TEXT NOT NULL, is_admin INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'NORMAL', created_at INTEGER NOT NULL, login_hash TEXT,
            internal_note TEXT NOT NULL DEFAULT '', public_message TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE IF NOT EXISTS channels (id TEXT NOT NULL, user_id TEXT NOT NULL, payload_json TEXT NOT NULL, PRIMARY KEY (user_id, id), FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE);
        CREATE TABLE IF NOT EXISTS assets (asset_key TEXT NOT NULL, user_id TEXT NOT NULL, mime_type TEXT NOT NULL, bytes INTEGER NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (user_id, asset_key), FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE);
        CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, payload_json TEXT NOT NULL, created_at INTEGER NOT NULL, FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE);
        CREATE TABLE IF NOT EXISTS projects (user_id TEXT NOT NULL, project_id TEXT NOT NULL, payload_json TEXT NOT NULL, revision INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (user_id, project_id), FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE);
        CREATE TABLE IF NOT EXISTS project_tombstones (user_id TEXT NOT NULL, project_id TEXT NOT NULL, revision INTEGER NOT NULL, deleted_at INTEGER NOT NULL, PRIMARY KEY (user_id, project_id), FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE);
        CREATE TABLE IF NOT EXISTS realms (id TEXT PRIMARY KEY, theme_key TEXT NOT NULL, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, color TEXT NOT NULL, icon_key TEXT NOT NULL, animation_preset TEXT NOT NULL, sort_order INTEGER NOT NULL, daily_limit INTEGER, max_concurrency INTEGER NOT NULL, promotion_policy TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);
        CREATE TABLE IF NOT EXISTS realm_stages (id TEXT PRIMARY KEY, realm_id TEXT NOT NULL, name TEXT NOT NULL, stage_order INTEGER NOT NULL UNIQUE, required_xp INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1, FOREIGN KEY (realm_id) REFERENCES realms(id));
        CREATE TABLE IF NOT EXISTS user_cultivation (user_id TEXT PRIMARY KEY, stage_id TEXT NOT NULL, current_xp INTEGER NOT NULL DEFAULT 0, total_xp INTEGER NOT NULL DEFAULT 0, daily_limit_override INTEGER, unlimited_quota INTEGER NOT NULL DEFAULT 0, pending_stage_id TEXT, started_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE, FOREIGN KEY (stage_id) REFERENCES realm_stages(id), FOREIGN KEY (pending_stage_id) REFERENCES realm_stages(id));
        CREATE TABLE IF NOT EXISTS cultivation_ledger (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, amount INTEGER NOT NULL, balance_after INTEGER NOT NULL, event_type TEXT NOT NULL, source_type TEXT NOT NULL, source_id TEXT NOT NULL, operator_user_id TEXT, reason TEXT NOT NULL DEFAULT '', metadata_json TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL, UNIQUE (user_id, source_type, source_id), FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE);
        CREATE TABLE IF NOT EXISTS daily_usage (user_id TEXT NOT NULL, usage_date TEXT NOT NULL, reserved_count INTEGER NOT NULL DEFAULT 0, used_count INTEGER NOT NULL DEFAULT 0, refunded_count INTEGER NOT NULL DEFAULT 0, successful_images INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, usage_date), FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE);
        CREATE TABLE IF NOT EXISTS generation_usage (job_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, usage_date TEXT NOT NULL, model TEXT NOT NULL, channel_id TEXT NOT NULL, reward_type TEXT NOT NULL DEFAULT 'standard', requested_count INTEGER NOT NULL, success_count INTEGER NOT NULL DEFAULT 0, fail_count INTEGER NOT NULL DEFAULT 0, duration_ms INTEGER NOT NULL DEFAULT 0, estimated_cost_micros INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, settled_at INTEGER, created_at INTEGER NOT NULL, FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE);
        CREATE TABLE IF NOT EXISTS capability_definitions (capability_key TEXT PRIMARY KEY, label TEXT NOT NULL, category TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);
        CREATE TABLE IF NOT EXISTS stage_capabilities (stage_id TEXT NOT NULL, capability_key TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (stage_id, capability_key), FOREIGN KEY (stage_id) REFERENCES realm_stages(id) ON DELETE CASCADE, FOREIGN KEY (capability_key) REFERENCES capability_definitions(capability_key) ON DELETE CASCADE);
        CREATE TABLE IF NOT EXISTS breakthrough_history (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, from_stage_id TEXT NOT NULL, to_stage_id TEXT NOT NULL, status TEXT NOT NULL, approved_by TEXT, reason TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, seen_at INTEGER, FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE);
        CREATE TABLE IF NOT EXISTS admin_audit_logs (id TEXT PRIMARY KEY, admin_user_id TEXT NOT NULL, target_user_id TEXT, action TEXT NOT NULL, reason TEXT NOT NULL, before_json TEXT NOT NULL DEFAULT '{}', after_json TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS login_logs (id TEXT PRIMARY KEY, user_id TEXT, display_name TEXT NOT NULL, result TEXT NOT NULL, ip_hash TEXT NOT NULL, ip_display TEXT NOT NULL, user_agent TEXT NOT NULL, created_at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS cultivation_settings (setting_key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS idx_jobs_user_created ON jobs(user_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_ledger_user_created ON cultivation_ledger(user_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_generation_user_created ON generation_usage(user_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_audit_created ON admin_audit_logs(created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_login_created ON login_logs(created_at DESC);
        INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (1, ${Date.now()});
  `);
}

function runMigrations(database: Database) {
  if (
    !database.query("SELECT 1 FROM schema_migrations WHERE version = 2").get()
  )
    database.transaction(() => {
      const emperorStage = database
        .query("SELECT id FROM realm_stages WHERE id = ?")
        .get("realm-dou-emperor-1");
      if (emperorStage) {
        database
          .query("UPDATE realm_stages SET name = ?, active = 1 WHERE id = ?")
          .run("斗帝", "realm-dou-emperor-1");
        database
          .query(
            "UPDATE realm_stages SET active = 0 WHERE realm_id = ? AND id <> ?",
          )
          .run("realm-dou-emperor", "realm-dou-emperor-1");
        database
          .query(
            "UPDATE user_cultivation SET stage_id = ? WHERE stage_id LIKE ? AND stage_id <> ?",
          )
          .run(
            "realm-dou-emperor-1",
            "realm-dou-emperor-%",
            "realm-dou-emperor-1",
          );
        database
          .query(
            "UPDATE user_cultivation SET pending_stage_id = NULL WHERE pending_stage_id LIKE ? AND pending_stage_id <> ?",
          )
          .run("realm-dou-emperor-%", "realm-dou-emperor-1");
      }
      database
        .query(
          "INSERT INTO schema_migrations(version, applied_at) VALUES (2, ?)",
        )
        .run(Date.now());
    })();

  if (
    !database.query("SELECT 1 FROM schema_migrations WHERE version = 3").get()
  )
    database.transaction(() => {
      const timestamp = Date.now();
      database
        .query(
          "UPDATE realms SET promotion_policy = 'auto' WHERE promotion_policy <> 'auto'",
        )
        .run();
      const stages = database
        .query(
          "SELECT s.id, s.stage_order, s.required_xp FROM realm_stages s JOIN realms r ON r.id = s.realm_id WHERE s.active = 1 AND r.active = 1 ORDER BY s.stage_order",
        )
        .all() as Array<{
        id: string;
        stage_order: number;
        required_xp: number;
      }>;
      const stageIndex = new Map(
        stages.map((stage, index) => [stage.id, index]),
      );
      const users = database
        .query(
          "SELECT user_id, stage_id, current_xp, pending_stage_id FROM user_cultivation",
        )
        .all() as Array<{
        user_id: string;
        stage_id: string;
        current_xp: number;
        pending_stage_id: string | null;
      }>;
      const updateUser = database.query(
        "UPDATE user_cultivation SET stage_id = ?, current_xp = ?, pending_stage_id = NULL, updated_at = ? WHERE user_id = ?",
      );
      const findPending = database.query(
        "SELECT id FROM breakthrough_history WHERE user_id = ? AND from_stage_id = ? AND to_stage_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1",
      );
      const completePending = database.query(
        "UPDATE breakthrough_history SET status = 'automatic', reason = ? WHERE id = ?",
      );
      const insertTransition = database.query(
        "INSERT INTO breakthrough_history(id, user_id, from_stage_id, to_stage_id, status, reason, created_at) VALUES (?, ?, ?, ?, 'automatic', ?, ?)",
      );

      for (const user of users) {
        let index = stageIndex.get(user.stage_id);
        let currentXp = Math.max(0, Number(user.current_xp));
        const transitions: Array<{ from: string; to: string }> = [];
        if (index !== undefined)
          while (
            stages[index + 1] &&
            currentXp >= Number(stages[index].required_xp)
          ) {
            const from = stages[index];
            const to = stages[index + 1];
            currentXp -= Number(from.required_xp);
            transitions.push({ from: from.id, to: to.id });
            index += 1;
          }
        const stageId = index === undefined ? user.stage_id : stages[index].id;
        if (
          stageId !== user.stage_id ||
          currentXp !== Number(user.current_xp) ||
          user.pending_stage_id
        )
          updateUser.run(stageId, currentXp, timestamp, user.user_id);

        for (const [transitionIndex, transition] of transitions.entries()) {
          const pending = findPending.get(
            user.user_id,
            transition.from,
            transition.to,
          ) as { id: string } | null;
          if (pending)
            completePending.run("升级制度已调整为自动升级", pending.id);
          else
            insertTransition.run(
              randomUUID(),
              user.user_id,
              transition.from,
              transition.to,
              "升级制度已调整为自动升级",
              timestamp + transitionIndex,
            );
        }
      }
      database
        .query(
          "UPDATE breakthrough_history SET status = 'superseded', reason = CASE WHEN reason = '' THEN ? ELSE reason END WHERE status = 'pending'",
        )
        .run("升级制度已调整为自动升级");
      database
        .query(
          "INSERT INTO schema_migrations(version, applied_at) VALUES (3, ?)",
        )
        .run(timestamp);
    })();

  if (
    !database.query("SELECT 1 FROM schema_migrations WHERE version = 4").get()
  )
    database.transaction(() => {
      database.exec(`
        CREATE TABLE IF NOT EXISTS asset_library_state (
          user_id TEXT PRIMARY KEY,
          initialized_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS asset_library_items (
          user_id TEXT NOT NULL,
          asset_id TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, asset_id),
          FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_asset_library_user_updated ON asset_library_items(user_id, updated_at DESC);
      `);
      database
        .query(
          "INSERT INTO schema_migrations(version, applied_at) VALUES (4, ?)",
        )
        .run(Date.now());
    })();

  if (
    !database.query("SELECT 1 FROM schema_migrations WHERE version = 5").get()
  )
    database.transaction(() => {
      database.exec(`
        CREATE TABLE IF NOT EXISTS generation_history_items (
          user_id TEXT NOT NULL,
          history_kind TEXT NOT NULL CHECK (history_kind IN ('image', 'video')),
          record_id TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, history_kind, record_id),
          FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_generation_history_user_kind_updated
          ON generation_history_items(user_id, history_kind, updated_at DESC);
      `);
      database
        .query(
          "INSERT INTO schema_migrations(version, applied_at) VALUES (5, ?)",
        )
        .run(Date.now());
    })();

  if (
    !database.query("SELECT 1 FROM schema_migrations WHERE version = 6").get()
  )
    database.transaction(() => {
      database.exec(`
        CREATE TABLE IF NOT EXISTS media_task_ownership (
          usage_id TEXT NOT NULL UNIQUE,
          user_id TEXT NOT NULL,
          channel_id TEXT NOT NULL,
          task_kind TEXT NOT NULL CHECK (task_kind IN ('video', 'content')),
          task_id TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          PRIMARY KEY (channel_id, task_kind, task_id),
          FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_media_task_user_created
          ON media_task_ownership(user_id, created_at DESC);
      `);
      database
        .query(
          "INSERT INTO schema_migrations(version, applied_at) VALUES (6, ?)",
        )
        .run(Date.now());
    })();

  if (
    !database.query("SELECT 1 FROM schema_migrations WHERE version = 7").get()
  )
    database.transaction(() => {
      database.exec(`
        ALTER TABLE media_task_ownership
          ADD COLUMN task_status TEXT NOT NULL DEFAULT 'active'
          CHECK (task_status IN ('active', 'finished'));
        ALTER TABLE media_task_ownership
          ADD COLUMN finished_at INTEGER;
        CREATE INDEX IF NOT EXISTS idx_media_task_user_status_created
          ON media_task_ownership(user_id, task_status, created_at DESC);
      `);
      database
        .query(
          "INSERT INTO schema_migrations(version, applied_at) VALUES (7, ?)",
        )
        .run(Date.now());
    })();

  if (
    !database.query("SELECT 1 FROM schema_migrations WHERE version = 8").get()
  )
    database.transaction(() => {
      database.exec(`
        CREATE TABLE IF NOT EXISTS generation_history_tombstones (
          user_id TEXT NOT NULL,
          history_kind TEXT NOT NULL CHECK (history_kind IN ('image', 'video')),
          record_id TEXT NOT NULL,
          deleted_at INTEGER NOT NULL,
          job_ids_json TEXT NOT NULL DEFAULT '[]',
          PRIMARY KEY (user_id, history_kind, record_id),
          FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_generation_history_tombstones_user_kind
          ON generation_history_tombstones(user_id, history_kind, deleted_at DESC);
      `);
      database
        .query(
          "INSERT INTO schema_migrations(version, applied_at) VALUES (8, ?)",
        )
        .run(Date.now());
    })();

  if (
    !database.query("SELECT 1 FROM schema_migrations WHERE version = 9").get()
  )
    database.transaction(() => {
      database.exec(`
        CREATE TABLE IF NOT EXISTS product_projects (
          user_id TEXT NOT NULL,
          project_id TEXT NOT NULL,
          title TEXT NOT NULL,
          platform TEXT NOT NULL,
          style_key TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('draft', 'analyzed', 'planned', 'completed')),
          source_asset_key TEXT NOT NULL,
          brand_name TEXT NOT NULL DEFAULT '',
          analysis_json TEXT NOT NULL DEFAULT '{}',
          plan_json TEXT NOT NULL DEFAULT '[]',
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, project_id),
          FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
          FOREIGN KEY (user_id, source_asset_key) REFERENCES assets(user_id, asset_key) ON DELETE RESTRICT
        );
        CREATE TABLE IF NOT EXISTS product_generations (
          user_id TEXT NOT NULL,
          generation_id TEXT NOT NULL,
          project_id TEXT NOT NULL,
          output_kind TEXT NOT NULL CHECK (output_kind IN ('basic_image', 'main_image', 'detail_page', 'selling_poster', 'scene_image')),
          page_index INTEGER NOT NULL DEFAULT 0,
          prompt TEXT NOT NULL,
          job_id TEXT,
          asset_key TEXT,
          status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'succeeded', 'failed', 'canceled')),
          error TEXT NOT NULL DEFAULT '',
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, generation_id),
          FOREIGN KEY (user_id, project_id) REFERENCES product_projects(user_id, project_id) ON DELETE CASCADE,
          FOREIGN KEY (user_id, asset_key) REFERENCES assets(user_id, asset_key) ON DELETE RESTRICT
        );
        CREATE TABLE IF NOT EXISTS product_templates (
          template_id TEXT PRIMARY KEY,
          platform TEXT NOT NULL,
          name TEXT NOT NULL,
          output_kind TEXT NOT NULL,
          style_key TEXT NOT NULL,
          aspect_ratio TEXT NOT NULL,
          prompt_template TEXT NOT NULL,
          active INTEGER NOT NULL DEFAULT 1,
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_product_projects_user_updated
          ON product_projects(user_id, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_product_generations_user_project_created
          ON product_generations(user_id, project_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_product_generations_user_job
          ON product_generations(user_id, job_id);
        CREATE INDEX IF NOT EXISTS idx_product_templates_platform_active
          ON product_templates(platform, active, sort_order);
      `);

      const insertCapability = database.query(
        "INSERT OR IGNORE INTO capability_definitions(capability_key, label, category) VALUES (?, ?, ?)",
      );
      const insertGrant = database.query(
        "INSERT OR IGNORE INTO stage_capabilities(stage_id, capability_key, enabled) SELECT s.id, ?, 1 FROM realm_stages s JOIN realms r ON r.id = s.realm_id WHERE r.sort_order >= ?",
      );
      for (const [
        key,
        label,
        category,
        minimumRealmSortOrder,
      ] of LEGACY_PRODUCT_CAPABILITIES) {
        insertCapability.run(key, label, category);
        insertGrant.run(key, minimumRealmSortOrder);
      }

      const timestamp = Date.now();
      const insertTemplate = database.query(
        "INSERT OR IGNORE INTO product_templates(template_id, platform, name, output_kind, style_key, aspect_ratio, prompt_template, active, sort_order, created_at, updated_at) VALUES (?, 'pinduoduo', ?, ?, ?, ?, ?, 1, ?, ?, ?)",
      );
      const templates = [
        [
          "pdd-main-clean",
          "清晰主图",
          "main_image",
          "clean",
          "1:1",
          "突出商品主体、背景干净、留白明确，适合拼多多商品主图",
          10,
        ],
        [
          "pdd-selling-poster",
          "卖点海报",
          "selling_poster",
          "value",
          "3:4",
          "围绕单一核心卖点建立清晰信息层级，保留商品真实结构",
          20,
        ],
        [
          "pdd-scene-lifestyle",
          "生活场景",
          "scene_image",
          "lifestyle",
          "4:3",
          "将商品自然置入真实使用场景，保持商品外观与包装信息一致",
          30,
        ],
        [
          "pdd-detail-clean",
          "详情页",
          "detail_page",
          "clean",
          "3:4",
          "纵向详情页构图，逐页说明材质、功能、细节与使用场景",
          40,
        ],
      ] as const;
      for (const template of templates)
        insertTemplate.run(...template, timestamp, timestamp);

      database
        .query(
          "INSERT INTO schema_migrations(version, applied_at) VALUES (9, ?)",
        )
        .run(timestamp);
    })();

  if (
    !database.query("SELECT 1 FROM schema_migrations WHERE version = 10").get()
  )
    database.transaction(() => {
      const timestamp = Date.now();
      database
        .query(
          "INSERT OR IGNORE INTO product_templates(template_id, platform, name, output_kind, style_key, aspect_ratio, prompt_template, active, sort_order, created_at, updated_at) VALUES (?, 'pinduoduo', ?, 'main_image', 'value', '1:1', ?, 1, 15, ?, ?)",
        )
        .run(
          "pdd-main-contrast-banner",
          "爆款撞色主图",
          "请为【{{productName}}】设计一张拼多多电商主图。版式参考零食集合店爆款主图的强转化信息结构，但必须依据实际商品品类选择场景与道具，不得生成零食或与商品无关的元素。画面包含完整清晰的商品展示图与 2-3 条已确认卖点文案；底部加入米白色与橙红撞色横幅；使用醒目大字号；左侧使用圆角卖点标签。文字必须清晰锐利、简体中文、无变形、无糊字，不使用复杂字体或过小字号。不得添加价格、折扣、限时、促销角标或未经确认的宣传承诺。视觉冲击力强，同时保持商品真实结构、颜色、包装文字与 Logo 一致。",
          timestamp,
          timestamp,
        );
      database
        .query(
          "INSERT INTO schema_migrations(version, applied_at) VALUES (10, ?)",
        )
        .run(timestamp);
    })();

  if (
    !database.query("SELECT 1 FROM schema_migrations WHERE version = 11").get()
  )
    database.transaction(() => {
      database.exec(`
        CREATE TABLE IF NOT EXISTS chat_conversations (
          user_id TEXT NOT NULL,
          conversation_id TEXT NOT NULL,
          title TEXT NOT NULL,
          channel_id TEXT NOT NULL DEFAULT '',
          model TEXT NOT NULL DEFAULT '',
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, conversation_id),
          FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS chat_messages (
          user_id TEXT NOT NULL,
          message_id TEXT NOT NULL,
          conversation_id TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
          content TEXT NOT NULL DEFAULT '',
          attachments_json TEXT NOT NULL DEFAULT '[]',
          status TEXT NOT NULL CHECK (status IN ('streaming', 'completed', 'failed')),
          error TEXT NOT NULL DEFAULT '',
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, message_id),
          FOREIGN KEY (user_id, conversation_id)
            REFERENCES chat_conversations(user_id, conversation_id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_chat_conversations_user_updated
          ON chat_conversations(user_id, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_chat_messages_user_conversation_created
          ON chat_messages(user_id, conversation_id, created_at ASC);
      `);
      database
        .query(
          "INSERT INTO schema_migrations(version, applied_at) VALUES (11, ?)",
        )
        .run(Date.now());
    })();

  if (
    !database.query("SELECT 1 FROM schema_migrations WHERE version = 12").get()
  )
    database.transaction(() => {
      database.exec(`
        CREATE TABLE IF NOT EXISTS color_alchemy_documents (
          user_id TEXT NOT NULL,
          document_id TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, document_id),
          FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_color_alchemy_documents_user_updated
          ON color_alchemy_documents(user_id, updated_at DESC);
      `);
      database
        .query(
          "INSERT INTO schema_migrations(version, applied_at) VALUES (12, ?)",
        )
        .run(Date.now());
    })();

  if (
    !database.query("SELECT 1 FROM schema_migrations WHERE version = 13").get()
  )
    database.transaction(() => {
      database.exec(`
        CREATE TABLE IF NOT EXISTS color_alchemy_document_tombstones (
          user_id TEXT NOT NULL,
          document_id TEXT NOT NULL,
          deleted_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, document_id),
          FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_color_alchemy_document_tombstones_user_deleted
          ON color_alchemy_document_tombstones(user_id, deleted_at DESC);
      `);
      database
        .query(
          "INSERT INTO schema_migrations(version, applied_at) VALUES (13, ?)",
        )
        .run(Date.now());
    })();

  if (
    !database.query("SELECT 1 FROM schema_migrations WHERE version = 14").get()
  )
    database.transaction(() => {
      database.exec(`
        CREATE TABLE IF NOT EXISTS user_preferences (
          user_id TEXT NOT NULL,
          preference_key TEXT NOT NULL,
          value_json TEXT NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, preference_key),
          FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_user_preferences_user_updated
          ON user_preferences(user_id, updated_at DESC);
      `);
      database
        .query(
          "INSERT INTO schema_migrations(version, applied_at) VALUES (14, ?)",
        )
        .run(Date.now());
    })();

  if (
    !database.query("SELECT 1 FROM schema_migrations WHERE version = 15").get()
  )
    database.transaction(() => {
      database.exec(`
        CREATE TABLE IF NOT EXISTS chat_usage (
          user_id TEXT NOT NULL,
          usage_date TEXT NOT NULL,
          request_count INTEGER NOT NULL DEFAULT 0,
          input_characters INTEGER NOT NULL DEFAULT 0,
          output_characters INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (user_id, usage_date),
          FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_chat_usage_user_date
          ON chat_usage(user_id, usage_date DESC);
      `);
      database
        .query(
          "INSERT INTO schema_migrations(version, applied_at) VALUES (15, ?)",
        )
        .run(Date.now());
    })();

  if (
    !database.query("SELECT 1 FROM schema_migrations WHERE version = 16").get()
  )
    database.transaction(() => {
      database.exec(`
        ALTER TABLE chat_conversations
          ADD COLUMN preset_id TEXT NOT NULL DEFAULT 'general';
      `);
      database
        .query(
          "INSERT INTO schema_migrations(version, applied_at) VALUES (16, ?)",
        )
        .run(Date.now());
    })();

  if (
    !database.query("SELECT 1 FROM schema_migrations WHERE version = 17").get()
  )
    database.transaction(() => {
      database.exec(`
        CREATE TABLE IF NOT EXISTS douqi_life_sessions (
          user_id TEXT NOT NULL,
          session_id TEXT NOT NULL,
          title TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('active', 'ended')),
          state_json TEXT NOT NULL,
          last_narrative TEXT NOT NULL DEFAULT '',
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, session_id),
          FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS douqi_life_messages (
          user_id TEXT NOT NULL,
          message_id TEXT NOT NULL,
          session_id TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('player', 'world')),
          kind TEXT NOT NULL CHECK (kind IN ('action', 'narrative', 'system')),
          content TEXT NOT NULL DEFAULT '',
          metadata_json TEXT NOT NULL DEFAULT '{}',
          status TEXT NOT NULL CHECK (status IN ('streaming', 'completed', 'failed')),
          error TEXT NOT NULL DEFAULT '',
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, message_id),
          FOREIGN KEY (user_id, session_id)
            REFERENCES douqi_life_sessions(user_id, session_id) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS douqi_life_saves (
          user_id TEXT NOT NULL,
          save_id TEXT NOT NULL,
          session_id TEXT NOT NULL,
          title TEXT NOT NULL,
          snapshot_json TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, save_id),
          FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
          FOREIGN KEY (user_id, session_id)
            REFERENCES douqi_life_sessions(user_id, session_id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_douqi_life_sessions_user_updated
          ON douqi_life_sessions(user_id, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_douqi_life_messages_user_session_created
          ON douqi_life_messages(user_id, session_id, created_at ASC);
        CREATE INDEX IF NOT EXISTS idx_douqi_life_saves_user_updated
          ON douqi_life_saves(user_id, updated_at DESC);
      `);
      database
        .query(
          "INSERT INTO schema_migrations(version, applied_at) VALUES (17, ?)",
        )
        .run(Date.now());
    })();

  if (
    !database.query("SELECT 1 FROM schema_migrations WHERE version = 18").get()
  )
    database.transaction(() => {
      database.exec(`
        ALTER TABLE douqi_life_saves
          ADD COLUMN save_kind TEXT NOT NULL DEFAULT 'manual'
          CHECK (save_kind IN ('auto', 'manual'));
        CREATE UNIQUE INDEX IF NOT EXISTS idx_douqi_life_saves_auto
          ON douqi_life_saves(user_id, session_id)
          WHERE save_kind = 'auto';
      `);
      database
        .query(
          "INSERT INTO schema_migrations(version, applied_at) VALUES (18, ?)",
        )
        .run(Date.now());
    })();

  if (
    !database.query("SELECT 1 FROM schema_migrations WHERE version = 19").get()
  )
    database.transaction(() => {
      database.exec(`
        ALTER TABLE users
          ADD COLUMN session_version INTEGER NOT NULL DEFAULT 1;
      `);
      database
        .query(
          "INSERT INTO schema_migrations(version, applied_at) VALUES (19, ?)",
        )
        .run(Date.now());
    })();

  if (
    !database.query("SELECT 1 FROM schema_migrations WHERE version = 20").get()
  )
    database.transaction(() => {
      database.exec(`
        CREATE TABLE IF NOT EXISTS product_batch_jobs (
          user_id TEXT NOT NULL,
          batch_id TEXT NOT NULL,
          project_id TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed', 'canceled')),
          total INTEGER NOT NULL,
          completed INTEGER NOT NULL DEFAULT 0,
          failed INTEGER NOT NULL DEFAULT 0,
          canceled INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, batch_id),
          FOREIGN KEY (user_id, project_id) REFERENCES product_projects(user_id, project_id) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS product_batch_items (
          user_id TEXT NOT NULL,
          batch_id TEXT NOT NULL,
          item_id TEXT NOT NULL,
          generation_id TEXT NOT NULL,
          job_id TEXT,
          status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'succeeded', 'failed', 'canceled')),
          error TEXT NOT NULL DEFAULT '',
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, batch_id, item_id),
          UNIQUE (user_id, batch_id, generation_id),
          FOREIGN KEY (user_id, batch_id) REFERENCES product_batch_jobs(user_id, batch_id) ON DELETE CASCADE,
          FOREIGN KEY (user_id, generation_id) REFERENCES product_generations(user_id, generation_id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_product_batch_jobs_user_updated
          ON product_batch_jobs(user_id, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_product_batch_items_user_job
          ON product_batch_items(user_id, job_id);
      `);
      database
        .query(
          "INSERT INTO schema_migrations(version, applied_at) VALUES (20, ?)",
        )
        .run(Date.now());
    })();

  if (
    !database.query("SELECT 1 FROM schema_migrations WHERE version = 21").get()
  )
    database.transaction(() => {
      database.exec(`
        CREATE TABLE IF NOT EXISTS chat_memories (
          user_id TEXT NOT NULL,
          memory_id TEXT NOT NULL,
          kind TEXT NOT NULL CHECK (kind IN ('summary', 'fact', 'preference', 'goal')),
          content TEXT NOT NULL,
          source_conversation_id TEXT NOT NULL DEFAULT '',
          pinned INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, memory_id),
          FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_chat_memories_user_updated
          ON chat_memories(user_id, pinned DESC, updated_at DESC);
      `);
      database
        .query(
          "INSERT INTO schema_migrations(version, applied_at) VALUES (21, ?)",
        )
        .run(Date.now());
    })();

  if (
    !database.query("SELECT 1 FROM schema_migrations WHERE version = 22").get()
  )
    database.transaction(() => {
      database.exec(`
        CREATE TABLE IF NOT EXISTS prompt_index (
          source_id TEXT NOT NULL,
          prompt_id TEXT NOT NULL,
          title TEXT NOT NULL,
          prompt TEXT NOT NULL,
          cover_url TEXT NOT NULL DEFAULT '',
          preview TEXT NOT NULL DEFAULT '',
          tags_json TEXT NOT NULL DEFAULT '[]',
          category TEXT NOT NULL DEFAULT '',
          github_url TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT '',
          updated_at TEXT NOT NULL DEFAULT '',
          indexed_at INTEGER NOT NULL,
          PRIMARY KEY (source_id, prompt_id)
        );
        CREATE TABLE IF NOT EXISTS prompt_index_status (
          source_id TEXT PRIMARY KEY,
          count INTEGER NOT NULL DEFAULT 0,
          last_success_at INTEGER,
          last_error TEXT NOT NULL DEFAULT '',
          updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_prompt_index_category_updated
          ON prompt_index(category, indexed_at DESC);
        CREATE INDEX IF NOT EXISTS idx_prompt_index_title
          ON prompt_index(title);
      `);
      database
        .query(
          "INSERT INTO schema_migrations(version, applied_at) VALUES (22, ?)",
        )
        .run(Date.now());
    })();

  if (
    !database.query("SELECT 1 FROM schema_migrations WHERE version = 23").get()
  )
    database.transaction(() => {
      const timestamp = Date.now();
      const retiredRealm = database
        .query("SELECT id FROM realms WHERE code = ?")
        .get("dou-zun-peak") as { id: string } | null;

      if (retiredRealm) {
        const bounds = database
          .query(
            "SELECT MIN(stage_order) AS first_order, MAX(stage_order) AS last_order FROM realm_stages WHERE realm_id = ?",
          )
          .get(retiredRealm.id) as {
          first_order: number | null;
          last_order: number | null;
        };
        const exactTarget = database
          .query(
            "SELECT s.id FROM realm_stages s JOIN realms r ON r.id = s.realm_id WHERE s.id = ? AND s.active = 1 AND r.active = 1",
          )
          .get("realm-half-saint-1") as { id: string } | null;
        const nextTarget =
          exactTarget ||
          (bounds.last_order == null
            ? null
            : (database
                .query(
                  "SELECT s.id FROM realm_stages s JOIN realms r ON r.id = s.realm_id WHERE s.realm_id <> ? AND s.active = 1 AND r.active = 1 AND s.stage_order > ? ORDER BY s.stage_order LIMIT 1",
                )
                .get(retiredRealm.id, bounds.last_order) as {
                id: string;
              } | null));
        const target =
          nextTarget ||
          (bounds.first_order == null
            ? null
            : (database
                .query(
                  "SELECT s.id FROM realm_stages s JOIN realms r ON r.id = s.realm_id WHERE s.realm_id <> ? AND s.active = 1 AND r.active = 1 AND s.stage_order < ? ORDER BY s.stage_order DESC LIMIT 1",
                )
                .get(retiredRealm.id, bounds.first_order) as {
                id: string;
              } | null));
        const assignedUsers = database
          .query(
            "SELECT COUNT(*) AS value FROM user_cultivation WHERE stage_id IN (SELECT id FROM realm_stages WHERE realm_id = ?)",
          )
          .get(retiredRealm.id) as { value: number };

        if (Number(assignedUsers.value) > 0 && !target)
          throw new Error(
            "Cannot retire dou-zun-peak without an active cultivation stage",
          );

        if (target)
          database
            .query(
              "UPDATE user_cultivation SET stage_id = ?, pending_stage_id = NULL, updated_at = ? WHERE stage_id IN (SELECT id FROM realm_stages WHERE realm_id = ?)",
            )
            .run(target.id, timestamp, retiredRealm.id);
        database
          .query(
            "UPDATE user_cultivation SET pending_stage_id = NULL, updated_at = ? WHERE pending_stage_id IN (SELECT id FROM realm_stages WHERE realm_id = ?)",
          )
          .run(timestamp, retiredRealm.id);
        database
          .query(
            "UPDATE breakthrough_history SET status = 'superseded', reason = CASE WHEN reason = '' THEN ? ELSE reason END WHERE status = 'pending' AND (from_stage_id IN (SELECT id FROM realm_stages WHERE realm_id = ?) OR to_stage_id IN (SELECT id FROM realm_stages WHERE realm_id = ?))",
          )
          .run("斗尊巅峰境界已退役", retiredRealm.id, retiredRealm.id);
        database
          .query("UPDATE realm_stages SET active = 0 WHERE realm_id = ?")
          .run(retiredRealm.id);
        database
          .query("UPDATE realms SET active = 0 WHERE id = ?")
          .run(retiredRealm.id);
      }

      database
        .query(
          "INSERT INTO schema_migrations(version, applied_at) VALUES (23, ?)",
        )
        .run(timestamp);
    })();

  if (
    !database.query("SELECT 1 FROM schema_migrations WHERE version = 24").get()
  )
    database.transaction(() => {
      database.exec(`
        CREATE TABLE IF NOT EXISTS system_announcements (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          summary TEXT NOT NULL DEFAULT '',
          content TEXT NOT NULL,
          type TEXT NOT NULL CHECK (type IN ('update', 'notice', 'maintenance')),
          status TEXT NOT NULL CHECK (status IN ('draft', 'published', 'archived')),
          pinned INTEGER NOT NULL DEFAULT 0,
          author_user_id TEXT NOT NULL,
          published_at INTEGER,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,
          FOREIGN KEY (author_user_id) REFERENCES users(user_id)
        );
        CREATE TABLE IF NOT EXISTS announcement_reads (
          user_id TEXT NOT NULL,
          announcement_id TEXT NOT NULL,
          read_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, announcement_id),
          FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
          FOREIGN KEY (announcement_id) REFERENCES system_announcements(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_announcements_status_published
          ON system_announcements(status, pinned DESC, published_at DESC);
        CREATE INDEX IF NOT EXISTS idx_announcement_reads_user
          ON announcement_reads(user_id, read_at DESC);
      `);
      database
        .query(
          "INSERT INTO schema_migrations(version, applied_at) VALUES (24, ?)",
        )
        .run(Date.now());
    })();

  if (
    !database.query("SELECT 1 FROM schema_migrations WHERE version = 25").get()
  )
    database.transaction(() => {
      database
        .query(
          "DELETE FROM stage_capabilities WHERE capability_key LIKE 'product.%'",
        )
        .run();
      database
        .query(
          "DELETE FROM capability_definitions WHERE capability_key LIKE 'product.%'",
        )
        .run();
      database
        .query(
          "INSERT INTO schema_migrations(version, applied_at) VALUES (25, ?)",
        )
        .run(Date.now());
    })();

  if (!database.query("SELECT 1 FROM schema_migrations WHERE version = 26").get())
    database.transaction(() => {
      database.exec(`
        CREATE TABLE wallet_balances (
          user_id TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
          image_balance INTEGER NOT NULL DEFAULT 0 CHECK (image_balance >= 0),
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE wallet_ledger (
          sequence INTEGER PRIMARY KEY AUTOINCREMENT,
          id TEXT NOT NULL UNIQUE,
          user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
          delta INTEGER NOT NULL,
          balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
          kind TEXT NOT NULL CHECK (kind IN ('admin_grant', 'reserve', 'refund')),
          source_id TEXT NOT NULL,
          package_id TEXT,
          operator_user_id TEXT,
          reason TEXT NOT NULL DEFAULT '',
          created_at INTEGER NOT NULL,
          UNIQUE (user_id, kind, source_id)
        );
        CREATE INDEX idx_wallet_ledger_user_created ON wallet_ledger(user_id, sequence DESC);
        CREATE UNIQUE INDEX idx_wallet_admin_grant_source ON wallet_ledger(source_id) WHERE kind = 'admin_grant';
        ALTER TABLE generation_usage ADD COLUMN free_count INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE generation_usage ADD COLUMN paid_count INTEGER NOT NULL DEFAULT 0;
        UPDATE generation_usage SET free_count = requested_count WHERE status = 'reserved';
      `);
      database
        .query(
          "INSERT INTO schema_migrations(version, applied_at) VALUES (26, ?)",
        )
        .run(Date.now());
    })();
  if (!database.query("SELECT 1 FROM schema_migrations WHERE version = 27").get())
    database.transaction(() => {
      database.exec("ALTER TABLE system_announcements ADD COLUMN style_json TEXT NOT NULL DEFAULT '{}'");
      database.query("INSERT INTO schema_migrations(version, applied_at) VALUES (27, ?)").run(Date.now());
    })();
  if (!database.query("SELECT 1 FROM schema_migrations WHERE version = 28").get())
    database.transaction(() => {
      const sequence = database.query("SELECT seq FROM sqlite_sequence WHERE name = 'wallet_ledger'").get() as { seq: number } | null;
      database.exec(`
        CREATE TABLE wallet_ledger_registration (
          sequence INTEGER PRIMARY KEY AUTOINCREMENT,
          id TEXT NOT NULL UNIQUE,
          user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
          delta INTEGER NOT NULL,
          balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
          kind TEXT NOT NULL CHECK (kind IN ('registration_grant', 'admin_grant', 'reserve', 'refund')),
          source_id TEXT NOT NULL,
          package_id TEXT,
          operator_user_id TEXT,
          reason TEXT NOT NULL DEFAULT '',
          created_at INTEGER NOT NULL,
          UNIQUE (user_id, kind, source_id)
        );
        INSERT INTO wallet_ledger_registration SELECT * FROM wallet_ledger;
        DROP TABLE wallet_ledger;
        ALTER TABLE wallet_ledger_registration RENAME TO wallet_ledger;
        CREATE INDEX idx_wallet_ledger_user_created ON wallet_ledger(user_id, sequence DESC);
        CREATE UNIQUE INDEX idx_wallet_admin_grant_source ON wallet_ledger(source_id) WHERE kind = 'admin_grant';
      `);
      if (sequence) {
        const updated = database.query("UPDATE sqlite_sequence SET seq = MAX(seq, ?) WHERE name = 'wallet_ledger'").run(sequence.seq);
        if (!updated.changes) database.query("INSERT INTO sqlite_sequence(name, seq) VALUES ('wallet_ledger', ?)").run(sequence.seq);
      }
      database.query("INSERT INTO schema_migrations(version, applied_at) VALUES (28, ?)").run(Date.now());
    })();
  if (!database.query("SELECT 1 FROM schema_migrations WHERE version = 29").get())
    database.transaction(() => {
      database.exec(`
        CREATE TABLE chat_turn_requests (
          user_id TEXT NOT NULL,
          request_id TEXT NOT NULL,
          conversation_id TEXT NOT NULL,
          signature TEXT NOT NULL,
          user_message_id TEXT NOT NULL,
          assistant_message_id TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, request_id),
          FOREIGN KEY (user_id, conversation_id)
            REFERENCES chat_conversations(user_id, conversation_id) ON DELETE CASCADE
        );
        CREATE INDEX idx_chat_turn_requests_conversation ON chat_turn_requests(user_id, conversation_id);
      `);
      database.query("INSERT INTO schema_migrations(version, applied_at) VALUES (29, ?)").run(Date.now());
    })();
  if (!database.query("SELECT 1 FROM schema_migrations WHERE version = 30").get())
    database.transaction(() => {
      database.exec(`
        ALTER TABLE prompt_index ADD COLUMN source_tags_json TEXT NOT NULL DEFAULT '[]';
        ALTER TABLE prompt_index ADD COLUMN media TEXT NOT NULL DEFAULT 'general';
        ALTER TABLE prompt_index ADD COLUMN requires_reference INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE prompt_index ADD COLUMN search_title TEXT;
        ALTER TABLE prompt_index ADD COLUMN search_text TEXT;
      `);
      backfillPromptIndexMetadata(database);
      database.query("INSERT INTO schema_migrations(version, applied_at) VALUES (30, ?)").run(Date.now());
    })();
  if (!database.query("SELECT 1 FROM schema_migrations WHERE version = 31").get())
    database.transaction(() => {
      database.exec(`
        CREATE TABLE generation_diagnostics (
          job_id TEXT PRIMARY KEY REFERENCES generation_usage(job_id) ON DELETE CASCADE,
          summary_json TEXT NOT NULL,
          adjustment_id TEXT UNIQUE
        );
      `);
      database.query("INSERT INTO schema_migrations(version, applied_at) VALUES (31, ?)").run(Date.now());
    })();
  if (!database.query("SELECT 1 FROM schema_migrations WHERE version = 32").get())
    database.transaction(() => {
      // A backward scan preserves created_at DESC, rowid DESC for tied events.
      // Keep per-user totals and the six most-used models in a covering index.
      database.exec(`
        CREATE INDEX idx_generation_recent ON generation_usage(created_at);
        CREATE INDEX idx_ledger_recent ON cultivation_ledger(created_at);
        CREATE INDEX idx_generation_settled_model ON generation_usage(user_id, model, success_count) WHERE status = 'settled';
      `);
      database.query("INSERT INTO schema_migrations(version, applied_at) VALUES (32, ?)").run(Date.now());
    })();
}

function migrateLegacyState(
  database: Database,
  dataDir: string,
  statePath: string,
) {
  const backupPath = `${statePath}.backup`;
  if (!existsSync(backupPath)) copyFileSync(statePath, backupPath);
  const state = normalizeState(
    JSON.parse(readFileSync(statePath, "utf8")) as ServerState,
  );
  const migrated = migrateJobReferences(state, dataDir);
  replaceState(database, migrated);
  const expected = {
    users: Object.keys(migrated.users).length,
    channels: Object.keys(migrated.channels).length,
    assets: Object.keys(migrated.assets).length,
    jobs: Object.keys(migrated.jobs).length,
    projects: Object.values(migrated.projects).reduce(
      (total, projects) => total + Object.keys(projects).length,
      0,
    ),
  };
  for (const [table, count] of Object.entries(expected)) {
    const actual = Number(
      (
        database.query(`SELECT COUNT(*) AS count FROM ${table}`).get() as {
          count: number;
        }
      ).count,
    );
    if (actual !== count)
      throw new Error(
        `Legacy migration count mismatch for ${table}: ${actual} !== ${count}`,
      );
  }
}

function migrateJobReferences(state: ServerState, dataDir: string) {
  for (const job of Object.values(state.jobs)) {
    job.input.references = job.input.references.map((reference, index) => {
      if (typeof reference !== "string" || !reference.startsWith("data:image/"))
        return reference;
      return persistReference(
        dataDir,
        job.input.userId,
        job.id,
        index,
        reference,
      );
    });
    if (
      typeof job.input.mask === "string" &&
      job.input.mask.startsWith("data:image/")
    )
      job.input.mask = persistReference(
        dataDir,
        job.input.userId,
        job.id,
        10_000,
        job.input.mask,
      );
  }
  return state;
}

export function persistReference(
  dataDir: string,
  userId: string,
  jobId: string,
  index: number,
  dataUrl: string,
): StoredImageReference {
  const { bytes, mimeType } = decodeImageDataUrl(dataUrl);
  const extension = mimeExtension(mimeType);
  const relativePath = join(
    "job-references",
    safeSegment(userId),
    safeSegment(jobId),
    `${index}.${extension}`,
  );
  const absolutePath = join(dataDir, relativePath);
  mkdirSync(
    join(dataDir, "job-references", safeSegment(userId), safeSegment(jobId)),
    { recursive: true },
  );
  writeFileSync(absolutePath, bytes);
  return {
    path: relativePath.replaceAll("\\", "/"),
    mimeType,
    bytes: bytes.byteLength,
  };
}

function sqliteStore(database: Database): AppDatabase {
  return {
    mode: "sqlite",
    raw: database,
    loadState: () => loadState(database),
    saveState: (state) => replaceState(database, state),
    loadSetting: (key) => {
      const row = database
        .query(
          "SELECT value_json FROM cultivation_settings WHERE setting_key = ?",
        )
        .get(key) as { value_json?: string } | null;
      if (!row?.value_json) return null;
      try {
        return JSON.parse(row.value_json);
      } catch {
        return null;
      }
    },
    saveSetting: (key, value) => {
      database
        .query(
          "INSERT INTO cultivation_settings(setting_key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(setting_key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at",
        )
        .run(key, JSON.stringify(value ?? null), Date.now());
    },
    loadUserPreference: (userId, key) => {
      const row = database
        .query(
          "SELECT value_json FROM user_preferences WHERE user_id = ? AND preference_key = ?",
        )
        .get(userId, key) as { value_json?: string } | null;
      if (!row?.value_json) return null;
      try {
        return JSON.parse(row.value_json);
      } catch {
        return null;
      }
    },
    saveUserPreference: (userId, key, value) => {
      database
        .query(
          "INSERT INTO user_preferences(user_id, preference_key, value_json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, preference_key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at",
        )
        .run(userId, key, JSON.stringify(value ?? null), Date.now());
    },
    saveAsset: (asset) =>
      database
        .query(
          "INSERT INTO assets(asset_key, user_id, mime_type, bytes, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, asset_key) DO UPDATE SET mime_type=excluded.mime_type, bytes=excluded.bytes, created_at=excluded.created_at",
        )
        .run(
          asset.key,
          asset.userId,
          asset.mimeType,
          asset.bytes,
          asset.createdAt,
        ),
    deleteAsset: (userId, assetKey) =>
      database
        .query("DELETE FROM assets WHERE user_id = ? AND asset_key = ?")
        .run(userId, assetKey),
    loadAssetLibrary: (userId) => {
      const initialized = Boolean(
        database
          .query("SELECT 1 FROM asset_library_state WHERE user_id = ?")
          .get(userId),
      );
      const items = database
        .query(
          "SELECT asset_id, payload_json, updated_at FROM asset_library_items WHERE user_id = ? ORDER BY updated_at DESC",
        )
        .all(userId) as Array<{
        asset_id: string;
        payload_json: string;
        updated_at: number;
      }>;
      return {
        initialized,
        items: items.map((item) => ({
          id: item.asset_id,
          payload: JSON.parse(item.payload_json),
          updatedAt: Number(item.updated_at),
        })),
      };
    },
    queryAssetLibrary: (userId, options) => {
      const initialized = Boolean(
        database
          .query("SELECT 1 FROM asset_library_state WHERE user_id = ?")
          .get(userId),
      );
      const pageSize = Math.max(
        1,
        Math.min(100, Math.floor(options.pageSize) || 24),
      );
      const requestedPage = Math.max(1, Math.floor(options.page) || 1);
      const conditions = ["user_id = ?"];
      const params: Array<string | number> = [userId];
      const kind = String(options.kind || "")
        .trim()
        .toLowerCase();
      const keyword = String(options.keyword || "")
        .trim()
        .toLowerCase();
      const tags = Array.from(
        new Set(
          (options.tags || [])
            .map((tag) => String(tag).trim().toLowerCase())
            .filter(Boolean),
        ),
      );
      if (kind && kind !== "all") {
        conditions.push("json_extract(payload_json, '$.kind') = ?");
        params.push(kind);
      }
      if (keyword) {
        conditions.push(
          "INSTR(LOWER(COALESCE(json_extract(payload_json, '$.title'), '') || ' ' || COALESCE(json_extract(payload_json, '$.category'), '') || ' ' || COALESCE(json_extract(payload_json, '$.source'), '') || ' ' || COALESCE(json_extract(payload_json, '$.note'), '') || ' ' || COALESCE((SELECT group_concat(value, ' ') FROM json_each(json_extract(payload_json, '$.tags'))), '') || ' ' || COALESCE(json_extract(payload_json, '$.data.content'), json_extract(payload_json, '$.data.mimeType'), '')), ?) > 0",
        );
        params.push(keyword);
      }
      if (options.category !== undefined) {
        conditions.push(
          "TRIM(COALESCE(json_extract(payload_json, '$.category'), '')) = ?",
        );
        params.push(options.category.trim());
      }
      if (options.folderId !== undefined) {
        conditions.push("COALESCE(json_extract(payload_json, '$.folderId'), '') = ?");
        params.push(options.folderId);
      }
      for (const tag of tags) {
        conditions.push(
          "EXISTS (SELECT 1 FROM json_each(COALESCE(json_extract(payload_json, '$.tags'), '[]')) WHERE LOWER(value) = ?)",
        );
        params.push(tag);
      }
      const where = conditions.join(" AND ");
      const totalRow = database
        .query(
          `SELECT COUNT(*) AS count FROM asset_library_items WHERE ${where}`,
        )
        .get(...params) as { count?: number } | null;
      const total = Number(totalRow?.count || 0);
      const page = Math.min(
        requestedPage,
        Math.max(1, Math.ceil(total / pageSize)),
      );
      const offset = (page - 1) * pageSize;
      const rows = database
        .query(
          `SELECT asset_id, payload_json, updated_at FROM asset_library_items WHERE ${where} ORDER BY updated_at DESC, asset_id ASC LIMIT ? OFFSET ?`,
        )
        .all(...params, pageSize, offset) as Array<{
        asset_id: string;
        payload_json: string;
        updated_at: number;
      }>;
      const categories = database
        .query(
          "SELECT DISTINCT TRIM(COALESCE(json_extract(payload_json, '$.category'), '')) AS value FROM asset_library_items WHERE user_id = ?",
        )
        .all(userId) as { value: string }[];
      const facetTags = database
        .query(
          "SELECT DISTINCT CAST(value AS TEXT) AS value FROM asset_library_items, json_each(json_extract(payload_json, '$.tags')) WHERE user_id = ? AND value != ''",
        )
        .all(userId) as { value: string }[];
      const counts = database
        .query(
          "SELECT COUNT(*) AS total, COALESCE(SUM(TRIM(COALESCE(json_extract(payload_json, '$.category'), '')) = ''), 0) AS uncategorized FROM asset_library_items WHERE user_id = ?",
        )
        .get(userId) as { total: number; uncategorized: number };
      return {
        initialized,
        facets: {
          categories: categories
            .map((x) => x.value)
            .filter(Boolean)
            .sort(),
          tags: facetTags.map((x) => x.value).sort(),
          ...counts,
        },
        items: rows.map((item) => ({
          id: item.asset_id,
          payload: JSON.parse(item.payload_json),
          updatedAt: Number(item.updated_at),
        })),
        page,
        pageSize,
        total,
        hasMore: page * pageSize < total,
      };
    },
    replaceAssetLibrary: (userId, items) =>
      database.transaction(() => {
        const now = Date.now();
        database
          .query(
            "INSERT INTO asset_library_state(user_id, initialized_at, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET updated_at=excluded.updated_at",
          )
          .run(userId, now, now);
        database
          .query("DELETE FROM asset_library_items WHERE user_id = ?")
          .run(userId);
        const insert = database.query(
          "INSERT INTO asset_library_items(user_id, asset_id, payload_json, updated_at) VALUES (?, ?, ?, ?)",
        );
        for (const item of items)
          insert.run(
            userId,
            item.id,
            JSON.stringify(item.payload),
            item.updatedAt,
          );
      })(),
    upsertAssetLibraryItem: (userId, item) =>
      database.transaction(() => {
        const now = Date.now();
        database
          .query(
            "INSERT INTO asset_library_state(user_id, initialized_at, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET updated_at=excluded.updated_at",
          )
          .run(userId, now, now);
        database
          .query(
            "INSERT INTO asset_library_items(user_id, asset_id, payload_json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, asset_id) DO UPDATE SET payload_json=excluded.payload_json, updated_at=excluded.updated_at",
          )
          .run(userId, item.id, JSON.stringify(item.payload), item.updatedAt);
      })(),
    deleteAssetLibraryItem: (userId, assetId) =>
      database.transaction(() => {
        const now = Date.now();
        database
          .query(
            "INSERT INTO asset_library_state(user_id, initialized_at, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET updated_at=excluded.updated_at",
          )
          .run(userId, now, now);
        database
          .query(
            "DELETE FROM asset_library_items WHERE user_id = ? AND asset_id = ?",
          )
          .run(userId, assetId);
      })(),
    queryImageHistoryRecovery: (userId, jobs) =>
      queryImageHistoryRecovery(database, userId, jobs),
    loadGenerationHistory: (userId, kind) =>
      (
        database
          .query(
            "SELECT record_id, payload_json, created_at, updated_at FROM generation_history_items WHERE user_id = ? AND history_kind = ? ORDER BY updated_at DESC LIMIT 5000",
          )
          .all(userId, kind) as Array<{
          record_id: string;
          payload_json: string;
          created_at: number;
          updated_at: number;
        }>
      ).map((item) => ({
        id: item.record_id,
        kind,
        payload: JSON.parse(item.payload_json),
        createdAt: Number(item.created_at),
        updatedAt: Number(item.updated_at),
      })),
    queryGenerationHistory: (userId, kind, options) => {
      const pageSize = Math.max(
        1,
        Math.min(200, Math.floor(options.pageSize) || 100),
      );
      const requestedPage = Math.max(1, Math.floor(options.page) || 1);
      const search = String(options.search || "").trim();
      const model = String(options.model || "").trim();
      const status =
        options.status === "成功" || options.status === "失败"
          ? options.status
          : undefined;
      const includeDeleted =
        options.includeDeleted !== false && !search && !model && !status;
      const modelExpression =
        "COALESCE(NULLIF(json_extract(payload_json, '$.model'), ''), NULLIF(json_extract(payload_json, '$.config.imageModel'), ''), NULLIF(json_extract(payload_json, '$.config.model'), ''), '')";
      const statusExpression =
        "CASE LOWER(COALESCE(NULLIF(json_extract(payload_json, '$.status'), ''), '')) WHEN '成功' THEN '成功' WHEN 'success' THEN '成功' WHEN 'succeeded' THEN '成功' WHEN '失败' THEN '失败' WHEN 'failure' THEN '失败' WHEN 'failed' THEN '失败' ELSE CASE WHEN CAST(COALESCE(json_extract(payload_json, '$.successCount'), 0) AS INTEGER) > 0 OR CAST(COALESCE(json_extract(payload_json, '$.imageCount'), 0) AS INTEGER) > 0 THEN '成功' ELSE '失败' END END";
      const where = ["user_id = ?", "history_kind = ?"];
      const parameters: Array<string | number> = [userId, kind];
      if (search) {
        const pattern = `%${escapeSqlLike(search)}%`;
        where.push(
          "(COALESCE(json_extract(payload_json, '$.prompt'), '') LIKE ? ESCAPE '\\' OR COALESCE(json_extract(payload_json, '$.title'), '') LIKE ? ESCAPE '\\')",
        );
        parameters.push(pattern, pattern);
      }
      if (model) {
        where.push(`${modelExpression} = ?`);
        parameters.push(model);
      }
      if (status) {
        where.push(`${statusExpression} = ?`);
        parameters.push(status);
      }
      const whereSql = where.join(" AND ");
      const itemCountRow = database
        .query(
          `SELECT COUNT(*) AS count FROM generation_history_items WHERE ${whereSql}`,
        )
        .get(...parameters) as { count?: number } | null;
      const tombstoneCount = includeDeleted
        ? Number(
            (
              database
                .query(
                  "SELECT COUNT(*) AS count FROM generation_history_tombstones WHERE user_id = ? AND history_kind = ?",
                )
                .get(userId, kind) as { count?: number } | null
            )?.count || 0,
          )
        : 0;
      const total = Number(itemCountRow?.count || 0) + tombstoneCount;
      const page = Math.min(
        requestedPage,
        Math.max(1, Math.ceil(total / pageSize)),
      );
      const offset = (page - 1) * pageSize;
      const rows = (
        includeDeleted
          ? database
              .query(
                `SELECT record_id, payload_json, created_at, updated_at, 0 AS is_tombstone
               FROM generation_history_items WHERE user_id = ? AND history_kind = ?
               UNION ALL
               SELECT record_id, NULL AS payload_json, deleted_at AS created_at, deleted_at AS updated_at, 1 AS is_tombstone
               FROM generation_history_tombstones WHERE user_id = ? AND history_kind = ?
               ORDER BY updated_at DESC LIMIT ? OFFSET ?`,
              )
              .all(userId, kind, userId, kind, pageSize, offset)
          : database
              .query(
                `SELECT record_id, payload_json, created_at, updated_at, 0 AS is_tombstone
               FROM generation_history_items WHERE ${whereSql}
               ORDER BY updated_at DESC LIMIT ? OFFSET ?`,
              )
              .all(...parameters, pageSize, offset)
      ) as Array<{
        record_id: string;
        payload_json: string | null;
        created_at: number;
        updated_at: number;
        is_tombstone: number;
      }>;
      const models = (
        database
          .query(
            `SELECT DISTINCT ${modelExpression} AS model
             FROM generation_history_items
             WHERE user_id = ? AND history_kind = ? AND ${modelExpression} <> ''
             ORDER BY model COLLATE NOCASE ASC LIMIT 200`,
          )
          .all(userId, kind) as Array<{ model?: string }>
      )
        .map((row) => String(row.model || "").trim())
        .filter(Boolean);
      return {
        records: rows.map((row) =>
          row.is_tombstone
            ? {
                type: "tombstone" as const,
                tombstone: {
                  id: row.record_id,
                  kind,
                  deletedAt: Number(row.updated_at),
                  jobIds: [],
                },
              }
            : {
                type: "item" as const,
                item: {
                  id: row.record_id,
                  kind,
                  payload: JSON.parse(row.payload_json || "{}"),
                  createdAt: Number(row.created_at),
                  updatedAt: Number(row.updated_at),
                },
              },
        ),
        page,
        pageSize,
        total,
        hasMore: page * pageSize < total,
        models,
      };
    },
    loadGenerationHistoryTombstones: (userId, kind) =>
      (
        database
          .query(
            "SELECT record_id, deleted_at, job_ids_json FROM generation_history_tombstones WHERE user_id = ? AND history_kind = ? ORDER BY record_id ASC",
          )
          .all(userId, kind) as Array<{
          record_id: string;
          deleted_at: number;
          job_ids_json: string;
        }>
      ).map((item) => ({
        id: item.record_id,
        kind,
        deletedAt: Number(item.deleted_at),
        jobIds: parseStringArray(item.job_ids_json),
      })),
    upsertGenerationHistoryItems: (userId, kind, items) =>
      database.transaction(() => {
        const upsert = database.query(
          "INSERT INTO generation_history_items(user_id, history_kind, record_id, payload_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, history_kind, record_id) DO UPDATE SET payload_json=excluded.payload_json, created_at=excluded.created_at, updated_at=excluded.updated_at WHERE excluded.updated_at >= generation_history_items.updated_at",
        );
        const tombstonedIds = new Set(
          (
            database
              .query(
                "SELECT record_id FROM generation_history_tombstones WHERE user_id = ? AND history_kind = ?",
              )
              .all(userId, kind) as Array<{ record_id: string }>
          ).map((item) => item.record_id),
        );
        for (const item of items) {
          if (tombstonedIds.has(item.id)) continue;
          upsert.run(
            userId,
            kind,
            item.id,
            JSON.stringify(item.payload),
            item.createdAt,
            item.updatedAt,
          );
        }
        database
          .query(
            "DELETE FROM generation_history_items WHERE rowid IN (SELECT rowid FROM generation_history_items WHERE user_id = ? AND history_kind = ? ORDER BY updated_at DESC LIMIT -1 OFFSET 5000)",
          )
          .run(userId, kind);
      })(),
    deleteGenerationHistoryItems: (userId, kind, tombstones) =>
      database.transaction(() => {
        const remove = database.query(
          "DELETE FROM generation_history_items WHERE user_id = ? AND history_kind = ? AND record_id = ?",
        );
        const loadExisting = database.query(
          "SELECT deleted_at, job_ids_json FROM generation_history_tombstones WHERE user_id = ? AND history_kind = ? AND record_id = ?",
        );
        const upsert = database.query(
          "INSERT INTO generation_history_tombstones(user_id, history_kind, record_id, deleted_at, job_ids_json) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, history_kind, record_id) DO UPDATE SET deleted_at = MAX(generation_history_tombstones.deleted_at, excluded.deleted_at), job_ids_json = excluded.job_ids_json",
        );
        for (const tombstone of tombstones) {
          const existing = loadExisting.get(userId, kind, tombstone.id) as {
            deleted_at: number;
            job_ids_json: string;
          } | null;
          const jobIds = Array.from(
            new Set([
              ...parseStringArray(existing?.job_ids_json),
              ...tombstone.jobIds,
            ]),
          );
          remove.run(userId, kind, tombstone.id);
          upsert.run(
            userId,
            kind,
            tombstone.id,
            Math.max(Number(existing?.deleted_at || 0), tombstone.deletedAt),
            JSON.stringify(jobIds),
          );
        }
      })(),
    deleteGenerationHistoryItem: (userId, kind, recordId) =>
      database
        .query(
          "DELETE FROM generation_history_items WHERE user_id = ? AND history_kind = ? AND record_id = ?",
        )
        .run(userId, kind, recordId),
    saveJob: (job) =>
      database
        .query(
          "INSERT INTO jobs(id, user_id, payload_json, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET user_id=excluded.user_id, payload_json=excluded.payload_json, created_at=excluded.created_at",
        )
        .run(job.id, job.input.userId, JSON.stringify(job), job.createdAt),
    deleteJob: (jobId) =>
      database.query("DELETE FROM jobs WHERE id = ?").run(jobId),
    saveProject: (userId, projectId, project) =>
      database
        .query(
          "INSERT INTO projects(user_id, project_id, payload_json, revision, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, project_id) DO UPDATE SET payload_json=excluded.payload_json, revision=excluded.revision, updated_at=excluded.updated_at",
        )
        .run(
          userId,
          projectId,
          JSON.stringify(project.project),
          project.revision,
          project.updatedAt,
        ),
    deleteProjectWithTombstone: (userId, projectId, tombstone) =>
      database.transaction(() => {
        database
          .query("DELETE FROM projects WHERE user_id = ? AND project_id = ?")
          .run(userId, projectId);
        database
          .query(
            "INSERT INTO project_tombstones(user_id, project_id, revision, deleted_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, project_id) DO UPDATE SET revision=excluded.revision, deleted_at=excluded.deleted_at",
          )
          .run(userId, projectId, tombstone.revision, tombstone.deletedAt);
      })(),
    countRows: (table) =>
      Number(
        (
          database
            .query(`SELECT COUNT(*) AS count FROM ${safeTable(table)}`)
            .get() as { count: number }
        ).count,
      ),
    pragma: (name) => {
      const row = database.query(`PRAGMA ${safePragma(name)}`).get() as Record<
        string,
        string | number
      >;
      return Object.values(row)[0];
    },
    transaction: (operation) => database.transaction(operation)(),
    close: () => database.close(),
  };
}

function replaceState(database: Database, state: ServerState) {
  // State snapshots created before project tombstones existed are still valid.
  // Treat the missing field as empty instead of failing an otherwise atomic write.
  const projectTombstones = state.projectTombstones || {};
  database.transaction(() => {
    database
      .query(
        "INSERT INTO app_auth(id, access_code_hash, session_secret, admin_user_id) VALUES (1, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET access_code_hash=excluded.access_code_hash, session_secret=excluded.session_secret, admin_user_id=excluded.admin_user_id WHERE app_auth.access_code_hash IS NOT excluded.access_code_hash OR app_auth.session_secret IS NOT excluded.session_secret OR app_auth.admin_user_id IS NOT excluded.admin_user_id",
      )
      .run(
        state.auth.accessCodeHash,
        state.auth.sessionSecret,
        state.auth.adminUserId,
      );
    const hasSessionVersion = (
      database.query("PRAGMA table_info(users)").all() as Array<{
        name: string;
      }>
    ).some((column) => column.name === "session_version");
    const insertUser = database.query(
      hasSessionVersion
        ? "INSERT INTO users(user_id, display_name, is_admin, status, created_at, login_hash, internal_note, public_message, session_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET display_name=excluded.display_name, is_admin=excluded.is_admin, status=excluded.status, login_hash=excluded.login_hash, internal_note=excluded.internal_note, public_message=excluded.public_message, session_version=excluded.session_version WHERE users.display_name IS NOT excluded.display_name OR users.is_admin IS NOT excluded.is_admin OR users.status IS NOT excluded.status OR users.login_hash IS NOT excluded.login_hash OR users.internal_note IS NOT excluded.internal_note OR users.public_message IS NOT excluded.public_message OR users.session_version IS NOT excluded.session_version"
        : "INSERT INTO users(user_id, display_name, is_admin, status, created_at, login_hash, internal_note, public_message) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET display_name=excluded.display_name, is_admin=excluded.is_admin, status=excluded.status, login_hash=excluded.login_hash, internal_note=excluded.internal_note, public_message=excluded.public_message WHERE users.display_name IS NOT excluded.display_name OR users.is_admin IS NOT excluded.is_admin OR users.status IS NOT excluded.status OR users.login_hash IS NOT excluded.login_hash OR users.internal_note IS NOT excluded.internal_note OR users.public_message IS NOT excluded.public_message",
    );
    for (const user of Object.values(state.users))
      insertUser.run(
        user.userId,
        user.displayName,
        user.admin ? 1 : 0,
        user.status || (user.disabled ? "DISABLED" : "NORMAL"),
        user.createdAt,
        user.loginHash || null,
        user.internalNote || "",
        user.publicMessage || "",
        ...(hasSessionVersion
          ? [
              Number.isInteger(Number(user.sessionVersion)) &&
              Number(user.sessionVersion) >= 1
                ? Number(user.sessionVersion)
                : 1,
            ]
          : []),
      );
    const insertChannel = database.query(
      "INSERT INTO channels(id, user_id, payload_json) VALUES (?, ?, ?) ON CONFLICT(user_id, id) DO UPDATE SET payload_json=excluded.payload_json WHERE channels.payload_json IS NOT excluded.payload_json",
    );
    for (const channel of Object.values(state.channels))
      insertChannel.run(channel.id, channel.userId, JSON.stringify(channel));
    const insertAsset = database.query(
      "INSERT INTO assets(asset_key, user_id, mime_type, bytes, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, asset_key) DO UPDATE SET mime_type=excluded.mime_type, bytes=excluded.bytes, created_at=excluded.created_at WHERE assets.mime_type IS NOT excluded.mime_type OR assets.bytes IS NOT excluded.bytes OR assets.created_at IS NOT excluded.created_at",
    );
    for (const asset of Object.values(state.assets))
      insertAsset.run(
        asset.key,
        asset.userId,
        asset.mimeType,
        asset.bytes,
        asset.createdAt,
      );
    const insertJob = database.query(
      "INSERT INTO jobs(id, user_id, payload_json, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET user_id=excluded.user_id, payload_json=excluded.payload_json, created_at=excluded.created_at WHERE jobs.user_id IS NOT excluded.user_id OR jobs.payload_json IS NOT excluded.payload_json OR jobs.created_at IS NOT excluded.created_at",
    );
    for (const job of Object.values(state.jobs))
      insertJob.run(
        job.id,
        job.input.userId,
        JSON.stringify(job),
        job.createdAt,
      );
    const insertProject = database.query(
      "INSERT INTO projects(user_id, project_id, payload_json, revision, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, project_id) DO UPDATE SET payload_json=excluded.payload_json, revision=excluded.revision, updated_at=excluded.updated_at WHERE projects.payload_json IS NOT excluded.payload_json OR projects.revision IS NOT excluded.revision OR projects.updated_at IS NOT excluded.updated_at",
    );
    for (const [userId, projects] of Object.entries(state.projects))
      for (const [projectId, project] of Object.entries(projects))
        insertProject.run(
          userId,
          projectId,
          JSON.stringify(project.project),
          project.revision,
          project.updatedAt,
        );
    const deleteChannel = database.query(
      "DELETE FROM channels WHERE user_id = ? AND id = ?",
    );
    for (const row of database
      .query("SELECT user_id, id FROM channels")
      .all() as Array<{ user_id: string; id: string }>)
      if (!state.channels[`${row.user_id}:${row.id}`])
        deleteChannel.run(row.user_id, row.id);
    const deleteAsset = database.query(
      "DELETE FROM assets WHERE user_id = ? AND asset_key = ?",
    );
    for (const row of database
      .query("SELECT user_id, asset_key FROM assets")
      .all() as Array<{ user_id: string; asset_key: string }>)
      if (!state.assets[`${row.user_id}:${row.asset_key}`])
        deleteAsset.run(row.user_id, row.asset_key);
    const deleteJob = database.query("DELETE FROM jobs WHERE id = ?");
    for (const row of database.query("SELECT id FROM jobs").all() as Array<{
      id: string;
    }>)
      if (!state.jobs[row.id]) deleteJob.run(row.id);
    const deleteProject = database.query(
      "DELETE FROM projects WHERE user_id = ? AND project_id = ?",
    );
    for (const row of database
      .query("SELECT user_id, project_id FROM projects")
      .all() as Array<{ user_id: string; project_id: string }>)
      if (!state.projects[row.user_id]?.[row.project_id])
        deleteProject.run(row.user_id, row.project_id);
    const insertProjectTombstone = database.query(
      "INSERT INTO project_tombstones(user_id, project_id, revision, deleted_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, project_id) DO UPDATE SET revision=excluded.revision, deleted_at=excluded.deleted_at WHERE project_tombstones.revision IS NOT excluded.revision OR project_tombstones.deleted_at IS NOT excluded.deleted_at",
    );
    for (const [userId, tombstones] of Object.entries(projectTombstones))
      for (const [projectId, tombstone] of Object.entries(tombstones))
        insertProjectTombstone.run(
          userId,
          projectId,
          tombstone.revision,
          tombstone.deletedAt,
        );
    const deleteProjectTombstone = database.query(
      "DELETE FROM project_tombstones WHERE user_id = ? AND project_id = ?",
    );
    for (const row of database
      .query("SELECT user_id, project_id FROM project_tombstones")
      .all() as Array<{ user_id: string; project_id: string }>)
      if (!projectTombstones[row.user_id]?.[row.project_id])
        deleteProjectTombstone.run(row.user_id, row.project_id);
    const deleteUser = database.query("DELETE FROM users WHERE user_id = ?");
    for (const row of database
      .query("SELECT user_id FROM users")
      .all() as Array<{ user_id: string }>)
      if (!state.users[row.user_id]) deleteUser.run(row.user_id);
  })();
}

function loadState(database: Database): ServerState {
  const auth = (database
    .query(
      "SELECT access_code_hash, session_secret, admin_user_id FROM app_auth WHERE id = 1",
    )
    .get() as {
    access_code_hash: string;
    session_secret: string;
    admin_user_id: string;
  } | null) || {
    access_code_hash: "",
    session_secret: crypto.randomUUID(),
    admin_user_id: "",
  };
  const users: ServerState["users"] = {};
  for (const row of database.query("SELECT * FROM users").all() as Array<
    Record<string, unknown>
  >)
    users[String(row.user_id)] = {
      userId: String(row.user_id),
      displayName: String(row.display_name),
      admin: Boolean(row.is_admin),
      sessionVersion: Number(row.session_version || 1),
      status: String(row.status) as "NORMAL" | "DISABLED" | "BANNED",
      disabled: row.status !== "NORMAL",
      createdAt: Number(row.created_at),
      loginHash: row.login_hash ? String(row.login_hash) : undefined,
      internalNote: String(row.internal_note || ""),
      publicMessage: String(row.public_message || ""),
    };
  const channels: ServerState["channels"] = {};
  for (const row of database
    .query("SELECT payload_json FROM channels")
    .all() as Array<{ payload_json: string }>) {
    const channel = JSON.parse(row.payload_json);
    channels[`${channel.userId}:${channel.id}`] = channel;
  }
  const assets: ServerState["assets"] = {};
  for (const row of database.query("SELECT * FROM assets").all() as Array<
    Record<string, unknown>
  >)
    assets[`${row.user_id}:${row.asset_key}`] = {
      key: String(row.asset_key),
      userId: String(row.user_id),
      mimeType: String(row.mime_type),
      bytes: Number(row.bytes),
      createdAt: Number(row.created_at),
    };
  const jobs: ServerState["jobs"] = {};
  for (const row of database
    .query("SELECT payload_json FROM jobs")
    .all() as Array<{ payload_json: string }>) {
    const job = JSON.parse(row.payload_json) as StoredImageJob;
    jobs[job.id] = job;
  }
  const projects: ServerState["projects"] = {};
  for (const row of database.query("SELECT * FROM projects").all() as Array<
    Record<string, unknown>
  >)
    (projects[String(row.user_id)] ||= {})[String(row.project_id)] = {
      project: JSON.parse(String(row.payload_json)),
      revision: Number(row.revision),
      updatedAt: Number(row.updated_at),
    };
  const projectTombstones: ServerState["projectTombstones"] = {};
  for (const row of database
    .query("SELECT * FROM project_tombstones")
    .all() as Array<Record<string, unknown>>)
    (projectTombstones[String(row.user_id)] ||= {})[String(row.project_id)] = {
      revision: Number(row.revision),
      deletedAt: Number(row.deleted_at),
    };
  return {
    version: 1,
    auth: {
      accessCodeHash: auth.access_code_hash,
      sessionSecret: auth.session_secret,
      adminUserId: auth.admin_user_id,
    },
    users,
    channels,
    assets,
    jobs,
    projects,
    projectTombstones,
  };
}

function normalizeState(state: ServerState): ServerState {
  state.users ||= {};
  state.channels ||= {};
  state.assets ||= {};
  state.jobs ||= {};
  state.projects ||= {};
  state.projectTombstones ||= {};
  return state;
}

function parseStringArray(value?: string) {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => String(item || "").trim()).filter(Boolean);
  } catch {
    return [];
  }
}

function escapeSqlLike(value: string) {
  return value.replace(/[\\%_]/g, "\\$&");
}

function safeSegment(value: string) {
  return value.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 160) || "item";
}

function safeTable(value: string) {
  if (!/^[a-z_]+$/i.test(value)) throw new Error("Invalid table name");
  return value;
}

function safePragma(value: string) {
  if (!/^[a-z_]+$/i.test(value)) throw new Error("Invalid pragma name");
  return value;
}

function mimeExtension(mimeType: string) {
  return (
    (
      {
        "image/jpeg": "jpg",
        "image/png": "png",
        "image/webp": "webp",
        "image/avif": "avif",
      } as Record<string, string>
    )[mimeType] ||
    extname(mimeType) ||
    "bin"
  );
}
