import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openAppDatabase } from "./database";

const directories: string[] = [];

afterEach(() => {
  while (directories.length) {
    try {
      rmSync(directories.pop()!, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 50,
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EBUSY") throw error;
    }
  }
});

describe("SQLite application database", () => {
  test("adds indexes for recent records and per-user model totals without rebuilding existing usage", () => {
    const dataDir = mkdtempSync(join(tmpdir(), "canvas-db-"));
    directories.push(dataDir);
    const db = openAppDatabase({ dataDir });
    try {
      db.raw!.exec(`
        DROP INDEX IF EXISTS idx_generation_recent;
        DROP INDEX IF EXISTS idx_ledger_recent;
        DROP INDEX IF EXISTS idx_generation_settled_model;
        DELETE FROM schema_migrations WHERE version = 32;
        INSERT INTO users(user_id, display_name, created_at) VALUES ('prior', 'Existing', 1);
        INSERT INTO generation_usage(job_id, user_id, usage_date, model, channel_id, requested_count, status, created_at)
          VALUES ('existing', 'prior', '2026-10-01', '原模型', 'studio', 2, 'reserved', 1);
      `);
    } finally {
      db.close();
    }
    for (let i = 0; i < 2; i++) {
      const reopened = openAppDatabase({ dataDir });
      try {
        const sql = reopened.raw!;
        expect(sql.query("SELECT model, requested_count, status FROM generation_usage WHERE job_id = 'existing'").get())
          .toEqual({ model: "原模型", requested_count: 2, status: "reserved" });
        expect(sql.query("SELECT name FROM sqlite_master WHERE type='index' AND name IN ('idx_generation_recent', 'idx_ledger_recent', 'idx_generation_settled_model')").all()).toHaveLength(3);
      } finally {
        reopened.close();
      }
    }
  });

  test("adds durable chat operation ids without altering existing conversations or messages", () => {
    const dataDir = mkdtempSync(join(tmpdir(), "canvas-db-"));
    directories.push(dataDir);
    const db = openAppDatabase({ dataDir });
    try {
      db.raw!.exec(`
        DROP TABLE chat_turn_requests;
        DELETE FROM schema_migrations WHERE version = 29;
        INSERT INTO users(user_id, display_name, created_at) VALUES ('existing-chat-user', 'Existing', 1);
        INSERT INTO chat_conversations(user_id, conversation_id, title, preset_id, created_at, updated_at)
          VALUES ('existing-chat-user', 'existing-conversation', '保留的对话', 'default', 1, 1);
        INSERT INTO chat_messages(user_id, message_id, conversation_id, role, content, status, created_at, updated_at)
          VALUES ('existing-chat-user', 'existing-message', 'existing-conversation', 'user', '保留的问题', 'completed', 1, 1);
      `);
    } finally {
      db.close();
    }
    const upgraded = openAppDatabase({ dataDir });
    try {
      expect(upgraded.raw!.query("SELECT content FROM chat_messages WHERE message_id = 'existing-message'").get()).toEqual({ content: "保留的问题" });
      expect(upgraded.raw!.query("SELECT title FROM chat_conversations WHERE conversation_id = 'existing-conversation'").get()).toEqual({ title: "保留的对话" });
      expect(upgraded.raw!.query("SELECT version FROM schema_migrations WHERE version = 29").get()).toEqual({ version: 29 });
      const insert = upgraded.raw!.query("INSERT INTO chat_turn_requests VALUES ('existing-chat-user', 'operation-id', 'existing-conversation', 'signature', 'existing-message', 'assistant-message', 1)");
      insert.run();
      expect(() => insert.run()).toThrow();
      upgraded.raw!.query("DELETE FROM chat_conversations WHERE conversation_id = 'existing-conversation'").run();
      expect(upgraded.raw!.query("SELECT COUNT(*) AS count FROM chat_turn_requests").get()).toEqual({ count: 0 });
      expect(upgraded.raw!.query("PRAGMA foreign_key_check").all()).toEqual([]);
    } finally {
      upgraded.close();
    }
    const reopened = openAppDatabase({ dataDir });
    reopened.close();
  });

  test("extends registration-grant ledger kinds without changing existing balances, history or sequences", () => {
    const dataDir = mkdtempSync(join(tmpdir(), "canvas-db-"));
    directories.push(dataDir);
    const db = openAppDatabase({ dataDir });
    try {
      const definition = (db.raw!.query("SELECT sql FROM sqlite_master WHERE name = 'wallet_ledger'").get() as { sql: string }).sql.replace("'registration_grant', ", "");
      db.raw!.exec(`DROP TABLE wallet_ledger; ${definition};
        CREATE INDEX idx_wallet_ledger_user_created ON wallet_ledger(user_id, sequence DESC);
        CREATE UNIQUE INDEX idx_wallet_admin_grant_source ON wallet_ledger(source_id) WHERE kind = 'admin_grant';
        INSERT INTO users(user_id, display_name, created_at) VALUES ('existing', 'Existing', 1);
        INSERT INTO wallet_balances VALUES ('existing', 37, 1);
        INSERT INTO wallet_ledger(sequence, id, user_id, delta, balance_after, kind, source_id, created_at) VALUES
          (7, 'old-grant', 'existing', 40, 40, 'admin_grant', 'existing-package', 1),
          (8, 'old-reserve', 'existing', -3, 37, 'reserve', 'existing-job', 1),
          (100, 'removed', 'existing', 0, 37, 'refund', 'removed-job', 1);
        DELETE FROM wallet_ledger WHERE sequence = 100;
        DELETE FROM schema_migrations WHERE version = 28;`);
    } finally {
      db.close();
    }
    const upgraded = openAppDatabase({ dataDir });
    try {
      expect(upgraded.raw!.query("SELECT image_balance FROM wallet_balances WHERE user_id = 'existing'").get()).toEqual({ image_balance: 37 });
      expect(upgraded.raw!.query("SELECT sequence, id, delta FROM wallet_ledger ORDER BY sequence").all()).toEqual([{ sequence: 7, id: "old-grant", delta: 40 }, { sequence: 8, id: "old-reserve", delta: -3 }]);
      expect(upgraded.raw!.query("SELECT 1 FROM wallet_ledger WHERE kind = 'registration_grant'").get()).toBeNull();
      upgraded.raw!.query("INSERT INTO wallet_ledger(id, user_id, delta, balance_after, kind, source_id, created_at) VALUES ('new-registration-grant', 'existing', 6, 43, 'registration_grant', 'registration', 1)").run();
      expect(upgraded.raw!.query("SELECT sequence FROM wallet_ledger WHERE id = 'new-registration-grant'").get()).toEqual({ sequence: 101 });
      expect(() => upgraded.raw!.query("INSERT INTO wallet_ledger(id, user_id, delta, balance_after, kind, source_id, created_at) VALUES ('duplicate', 'existing', 6, 43, 'registration_grant', 'registration', 1)").run()).toThrow();
      expect(upgraded.raw!.query("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_wallet_%' ORDER BY name").all()).toEqual([{ name: "idx_wallet_admin_grant_source" }, { name: "idx_wallet_ledger_user_created" }]);
    } finally {
      upgraded.close();
    }
  });

  test("upgrades pre-wallet reservations as free usage", () => {
    const dataDir = mkdtempSync(join(tmpdir(), "canvas-db-"));
    directories.push(dataDir);
    const db = openAppDatabase({ dataDir });
    try {
      db.raw!.query(
        "INSERT INTO users(user_id, display_name, created_at) VALUES ('legacy', 'Legacy', 1)",
      ).run();
      db.raw!.exec(`
        DELETE FROM schema_migrations WHERE version IN (26, 28);
        DROP TABLE wallet_ledger;
        DROP TABLE wallet_balances;
        ALTER TABLE generation_usage DROP COLUMN paid_count;
        ALTER TABLE generation_usage DROP COLUMN free_count;
        INSERT INTO daily_usage(user_id, usage_date, reserved_count) VALUES ('legacy', '2026-09-25', 2);
        INSERT INTO generation_usage(job_id, user_id, usage_date, model, channel_id, requested_count, status, created_at)
        VALUES ('legacy-job', 'legacy', '2026-09-25', 'gpt-image-2', 'old-channel', 2, 'reserved', 1);
      `);
    } finally {
      db.close();
    }
    const upgraded = openAppDatabase({ dataDir });
    try {
      expect(
        upgraded
          .raw!.query(
            "SELECT free_count, paid_count FROM generation_usage WHERE job_id = 'legacy-job'",
          )
          .get(),
      ).toEqual({ free_count: 2, paid_count: 0 });
      expect(
        upgraded
          .raw!.query("SELECT COUNT(*) AS count FROM wallet_ledger")
          .get(),
      ).toEqual({ count: 0 });
    } finally {
      upgraded.close();
    }
  });

  test("filters categories and all tags before pagination with full owner facets", () => {
    const dataDir = mkdtempSync(join(tmpdir(), "canvas-db-"));
    directories.push(dataDir);
    const db = openAppDatabase({ dataDir });
    db.raw!.query(
      "INSERT INTO users(user_id, display_name, created_at) VALUES ('a', 'A', 1), ('b', 'B', 1)",
    ).run();
    const item = (
      id: string,
      category?: string,
      tags = ["参考", "Portrait"],
      updatedAt = 1,
    ) => ({
      id,
      updatedAt,
      payload: {
        id,
        kind: "text",
        title: id,
        category,
        tags,
        data: { content: "旧内容" },
      },
    });
    try {
      db.replaceAssetLibrary("a", [
        item("old"),
        item("empty", " "),
        item("one", "人像", undefined, 3),
        item("two", "人像", undefined, 2),
        item("other", "风景", ["风景"], 4),
      ]);
      db.replaceAssetLibrary("b", [item("private", "私密", ["私密"])]);
      const first = db.queryAssetLibrary("a", {
        page: 1,
        pageSize: 1,
        category: "人像",
        tags: ["参考", "portrait"],
      });
      expect(first.total).toBe(2);
      expect(first.items.map((x) => x.id)).toEqual(["one"]);
      expect(first.facets).toEqual({
        categories: ["人像", "风景"],
        tags: ["Portrait", "参考", "风景"],
        uncategorized: 2,
        total: 5,
      });
      expect(
        db
          .queryAssetLibrary("a", { page: 2, pageSize: 1, category: "人像" })
          .items.map((x) => x.id),
      ).toEqual(["two"]);
      expect(
        db.queryAssetLibrary("a", { page: 1, pageSize: 10, category: "" })
          .total,
      ).toBe(2);
      expect(
        db.queryAssetLibrary("a", {
          page: 99,
          pageSize: 1,
          category: "不存在",
        }),
      ).toMatchObject({ items: [], total: 0, page: 1, facets: first.facets });
      expect(
        db.queryAssetLibrary("b", { page: 1, pageSize: 10 }).facets.categories,
      ).toEqual(["私密"]);
      db.upsertAssetLibraryItem("a", item("one", "风景"));
      expect(
        db.queryAssetLibrary("a", { page: 1, pageSize: 10, category: "人像" })
          .total,
      ).toBe(1);
      expect(
        db.loadAssetLibrary("a").items.find((x) => x.id === "old")?.payload
          .data,
      ).toEqual({ content: "旧内容" });
    } finally {
      db.close();
    }
  });
  test("migrates legacy state atomically and stores reference images as files", () => {
    const dataDir = mkdtempSync(join(tmpdir(), "canvas-db-"));
    directories.push(dataDir);
    const reference =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9JdVQAAAAASUVORK5CYII=";
    writeFileSync(
      join(dataDir, "state.json"),
      JSON.stringify({
        version: 1,
        auth: {
          accessCodeHash: "hash",
          sessionSecret: "secret",
          adminUserId: "admin",
        },
        users: {
          admin: {
            userId: "admin",
            displayName: "Admin",
            admin: true,
            createdAt: 1,
          },
        },
        channels: {},
        assets: {},
        jobs: {
          job1: {
            id: "job1",
            status: "queued",
            createdAt: 2,
            input: {
              userId: "admin",
              channelId: "channel",
              apiFormat: "openai",
              model: "gpt-image-1",
              prompt: "test",
              count: 1,
              references: [reference],
            },
          },
        },
        projects: {
          admin: {
            project1: {
              project: { id: "project1" },
              revision: 1,
              updatedAt: 3,
            },
          },
        },
      }),
    );

    const store = openAppDatabase({ dataDir });
    try {
      const state = store.loadState();
      const storedReference = state.jobs.job1.input.references[0];

      expect(store.mode).toBe("sqlite");
      expect(
        store.queryImageHistoryRecovery("admin", [
          {
            id: "job1",
            prompt: "test",
            model: "channel::gpt-image-1",
            createdAt: 2,
            imageIds: [],
          },
        ]),
      ).toEqual([]);
      expect(state.users.admin.displayName).toBe("Admin");
      expect(Object.keys(state.projects.admin)).toEqual(["project1"]);
      expect(storedReference).toMatchObject({ mimeType: "image/png" });
      if (typeof storedReference === "string")
        throw new Error("Reference was not migrated");
      expect(readFileSync(join(dataDir, storedReference.path))).toEqual(
        Buffer.from(reference.split(",")[1], "base64"),
      );
      expect(store.countRows("users")).toBe(1);
      expect(store.countRows("jobs")).toBe(1);
      expect(store.countRows("projects")).toBe(1);
      expect(Bun.file(join(dataDir, "state.json.backup")).size).toBeGreaterThan(
        0,
      );
    } finally {
      store.close();
    }
  });

  test("enables WAL, foreign keys and busy timeout", () => {
    const dataDir = mkdtempSync(join(tmpdir(), "canvas-db-"));
    directories.push(dataDir);
    const store = openAppDatabase({ dataDir });

    expect(store.pragma("journal_mode").toLowerCase()).toBe("wal");
    expect(Number(store.pragma("foreign_keys"))).toBe(1);
    expect(Number(store.pragma("busy_timeout"))).toBeGreaterThanOrEqual(5_000);
    store.close();
  });

  test("persists shared application settings without changing user state", () => {
    const dataDir = mkdtempSync(join(tmpdir(), "canvas-db-"));
    directories.push(dataDir);
    const store = openAppDatabase({ dataDir });
    try {
      store.saveSetting("app.prompt-sources", [
        { id: "custom", enabled: true },
      ]);
      expect(store.loadSetting("app.prompt-sources")).toEqual([
        { id: "custom", enabled: true },
      ]);
      expect(store.loadState().users).toEqual({});
    } finally {
      store.close();
    }
  });

  test("creates the latest product, chat, announcement, color alchemy and dou qi life tables", () => {
    const dataDir = mkdtempSync(join(tmpdir(), "canvas-db-"));
    directories.push(dataDir);
    const store = openAppDatabase({ dataDir });

    try {
      const tables = (
        store
          .raw!.query(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'product_%' ORDER BY name",
          )
          .all() as Array<{ name: string }>
      ).map((item) => item.name);
      const migration = store
        .raw!.query("SELECT MAX(version) AS version FROM schema_migrations")
        .get() as { version: number };

      expect(tables).toEqual([
        "product_batch_items",
        "product_batch_jobs",
        "product_generations",
        "product_projects",
        "product_templates",
      ]);
      const universalTemplate = store
        .raw!.query(
          "SELECT name, output_kind, style_key, aspect_ratio, prompt_template FROM product_templates WHERE template_id = ?",
        )
        .get("pdd-main-contrast-banner") as {
        name: string;
        output_kind: string;
        style_key: string;
        aspect_ratio: string;
        prompt_template: string;
      };

      const chatTables = (
        store
          .raw!.query(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'chat_%' ORDER BY name",
          )
          .all() as Array<{ name: string }>
      ).map((item) => item.name);

      const colorAlchemyTables = (
        store
          .raw!.query(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'color_alchemy_documents'",
          )
          .all() as Array<{ name: string }>
      ).map((item) => item.name);
      const colorAlchemyIndex = store
        .raw!.query(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_color_alchemy_documents_user_updated'",
        )
        .get() as { name: string } | null;
      const colorAlchemyTombstoneTables = (
        store
          .raw!.query(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'color_alchemy_document_tombstones'",
          )
          .all() as Array<{ name: string }>
      ).map((item) => item.name);
      const colorAlchemyTombstoneIndex = store
        .raw!.query(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_color_alchemy_document_tombstones_user_deleted'",
        )
        .get() as { name: string } | null;

      expect(Number(migration.version)).toBeGreaterThanOrEqual(25);
      expect(
        store
          .raw!.query(
            "SELECT COUNT(*) AS count FROM capability_definitions WHERE capability_key LIKE 'product.%'",
          )
          .get(),
      ).toEqual({ count: 0 });
      const userPreferenceTables = (
        store
          .raw!.query(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'user_preferences'",
          )
          .all() as Array<{ name: string }>
      ).map((item) => item.name);
      const userPreferenceIndex = store
        .raw!.query(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_user_preferences_user_updated'",
        )
        .get() as { name: string } | null;
      expect(Number(migration.version)).toBeGreaterThanOrEqual(16);
      expect(userPreferenceTables).toEqual(["user_preferences"]);
      expect(userPreferenceIndex?.name).toBe(
        "idx_user_preferences_user_updated",
      );
      expect(chatTables).toEqual([
        "chat_conversations",
        "chat_memories",
        "chat_messages",
        "chat_turn_requests",
        "chat_usage",
      ]);
      const announcementTables = (
        store
          .raw!.query(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('system_announcements', 'announcement_reads') ORDER BY name",
          )
          .all() as Array<{ name: string }>
      ).map((item) => item.name);
      expect(announcementTables).toEqual([
        "announcement_reads",
        "system_announcements",
      ]);
      const douQiTables = (
        store
          .raw!.query(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'douqi_life_%' ORDER BY name",
          )
          .all() as Array<{ name: string }>
      ).map((item) => item.name);
      expect(douQiTables).toEqual([
        "douqi_life_messages",
        "douqi_life_saves",
        "douqi_life_sessions",
      ]);
      expect(Number(migration.version)).toBeGreaterThanOrEqual(24);
      for (const index of [
        "idx_douqi_life_sessions_user_updated",
        "idx_douqi_life_messages_user_session_created",
        "idx_douqi_life_saves_user_updated",
      ]) {
        expect(
          store
            .raw!.query(
              "SELECT name FROM sqlite_master WHERE type = 'index' AND name = ?",
            )
            .get(index),
        ).toEqual({ name: index });
      }
      const chatConversationPresetColumn = (
        store
          .raw!.query("PRAGMA table_info(chat_conversations)")
          .all() as Array<{ name: string; dflt_value: string | null }>
      ).find((column) => column.name === "preset_id");
      expect(chatConversationPresetColumn?.dflt_value).toBe("'general'");
      const douQiSaveKindColumn = (
        store.raw!.query("PRAGMA table_info(douqi_life_saves)").all() as Array<{
          name: string;
          dflt_value: string | null;
        }>
      ).find((column) => column.name === "save_kind");
      expect(douQiSaveKindColumn?.dflt_value).toBe("'manual'");
      expect(
        store
          .raw!.query(
            "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_douqi_life_saves_auto'",
          )
          .get(),
      ).toEqual({ name: "idx_douqi_life_saves_auto" });
      expect(colorAlchemyTables).toEqual(["color_alchemy_documents"]);
      expect(colorAlchemyIndex?.name).toBe(
        "idx_color_alchemy_documents_user_updated",
      );
      expect(colorAlchemyTombstoneTables).toEqual([
        "color_alchemy_document_tombstones",
      ]);
      expect(colorAlchemyTombstoneIndex?.name).toBe(
        "idx_color_alchemy_document_tombstones_user_deleted",
      );
      expect(universalTemplate).toMatchObject({
        name: "爆款撞色主图",
        output_kind: "main_image",
        style_key: "value",
        aspect_ratio: "1:1",
      });
      expect(universalTemplate.prompt_template).toContain(
        "【{{productName}}】",
      );
      expect(universalTemplate.prompt_template).toContain("不得添加价格");
    } finally {
      store.close();
    }
  });

  test("isolates user preferences by account", () => {
    const dataDir = mkdtempSync(join(tmpdir(), "canvas-db-"));
    directories.push(dataDir);
    const store = openAppDatabase({ dataDir });
    try {
      store
        .raw!.query(
          "INSERT INTO users(user_id, display_name, created_at) VALUES (?, ?, ?), (?, ?, ?)",
        )
        .run("alice", "Alice", 1, "bob", "Bob", 2);
      store.saveUserPreference("alice", "system-prompt", "Alice prompt");
      store.saveUserPreference("bob", "system-prompt", "Bob prompt");

      expect(store.loadUserPreference("alice", "system-prompt")).toBe(
        "Alice prompt",
      );
      expect(store.loadUserPreference("bob", "system-prompt")).toBe(
        "Bob prompt",
      );
      expect(store.loadUserPreference("alice", "missing")).toBeNull();
    } finally {
      store.close();
    }
  });

  test("persists hot-path assets, jobs and projects without replacing the full state", () => {
    const dataDir = mkdtempSync(join(tmpdir(), "canvas-db-"));
    directories.push(dataDir);
    const store = openAppDatabase({ dataDir });
    try {
      const state = store.loadState();
      state.users.user = {
        userId: "user",
        displayName: "User",
        createdAt: 1,
      };
      store.saveState(state);

      store.saveAsset({
        key: "image:one",
        userId: "user",
        mimeType: "image/png",
        bytes: 123,
        createdAt: 2,
      });
      store.saveJob({
        id: "job-one",
        status: "succeeded",
        createdAt: 3,
        finishedAt: 4,
        input: {
          userId: "user",
          channelId: "channel",
          apiFormat: "openai",
          model: "gpt-image-1",
          prompt: "test",
          count: 1,
          references: [],
        },
        result: {
          images: [],
          successCount: 1,
          failCount: 0,
          durationMs: 1,
        },
      });
      store.saveProject("user", "project-one", {
        project: { id: "project-one", nodes: [] },
        revision: 1,
        updatedAt: 5,
      });

      expect(store.loadState()).toMatchObject({
        assets: {
          "user:image:one": {
            key: "image:one",
            bytes: 123,
          },
        },
        jobs: {
          "job-one": {
            status: "succeeded",
          },
        },
        projects: {
          user: {
            "project-one": {
              revision: 1,
            },
          },
        },
      });

      store.deleteProjectWithTombstone("user", "project-one", {
        revision: 2,
        deletedAt: 6,
      });
      store.deleteAsset("user", "image:one");
      store.deleteJob("job-one");

      const cleaned = store.loadState();
      expect(cleaned.assets).toEqual({});
      expect(cleaned.jobs).toEqual({});
      expect(cleaned.projects.user).toBeUndefined();
      expect(cleaned.projectTombstones.user?.["project-one"]).toEqual({
        revision: 2,
        deletedAt: 6,
      });
    } finally {
      store.close();
    }
  });

  test("persists isolated asset-library catalogs, including an intentionally empty catalog", () => {
    const dataDir = mkdtempSync(join(tmpdir(), "canvas-db-"));
    directories.push(dataDir);
    const store = openAppDatabase({ dataDir });
    try {
      const state = store.loadState();
      state.users.alice = {
        userId: "alice",
        displayName: "Alice",
        createdAt: 1,
      };
      state.users.bob = {
        userId: "bob",
        displayName: "Bob",
        createdAt: 2,
      };
      store.saveState(state);

      expect(store.loadAssetLibrary("alice")).toEqual({
        initialized: false,
        items: [],
      });
      store.replaceAssetLibrary("alice", [
        {
          id: "asset-a",
          payload: { id: "asset-a", kind: "text", title: "Alice only" },
          updatedAt: 10,
        },
      ]);
      store.upsertAssetLibraryItem("bob", {
        id: "asset-b",
        payload: { id: "asset-b", kind: "text", title: "Bob only" },
        updatedAt: 11,
      });

      expect(store.loadAssetLibrary("alice").items).toHaveLength(1);
      expect(store.loadAssetLibrary("alice").items[0].payload.title).toBe(
        "Alice only",
      );
      expect(store.loadAssetLibrary("bob").items[0].payload.title).toBe(
        "Bob only",
      );

      store.deleteAssetLibraryItem("alice", "asset-a");
      expect(store.loadAssetLibrary("alice")).toEqual({
        initialized: true,
        items: [],
      });
      expect(store.loadAssetLibrary("bob").items).toHaveLength(1);
    } finally {
      store.close();
    }
  });

  test("persists generation history per user and media kind", () => {
    const dataDir = mkdtempSync(join(tmpdir(), "canvas-db-"));
    directories.push(dataDir);
    const store = openAppDatabase({ dataDir });
    try {
      const state = store.loadState();
      state.users.alice = {
        userId: "alice",
        displayName: "Alice",
        createdAt: 1,
      };
      state.users.bob = {
        userId: "bob",
        displayName: "Bob",
        createdAt: 2,
      };
      store.saveState(state);

      store.upsertGenerationHistoryItems("alice", "image", [
        {
          id: "history-a",
          kind: "image",
          payload: { id: "history-a", prompt: "Alice image" },
          createdAt: 10,
          updatedAt: 9_999_999_999_999,
        },
        {
          id: "history-keep",
          kind: "image",
          payload: { id: "history-keep", prompt: "Alice keeps this" },
          createdAt: 11,
          updatedAt: 12,
        },
      ]);
      store.upsertGenerationHistoryItems("alice", "video", [
        {
          id: "history-v",
          kind: "video",
          payload: { id: "history-v", prompt: "Alice video" },
          createdAt: 12,
          updatedAt: 13,
        },
      ]);
      store.upsertGenerationHistoryItems("bob", "image", [
        {
          id: "history-b",
          kind: "image",
          payload: { id: "history-b", prompt: "Bob image" },
          createdAt: 14,
          updatedAt: 15,
        },
      ]);

      expect(store.loadGenerationHistory("alice", "image")).toHaveLength(2);
      expect(
        store.loadGenerationHistory("alice", "video")[0].payload.prompt,
      ).toBe("Alice video");
      expect(
        store.loadGenerationHistory("bob", "image")[0].payload.prompt,
      ).toBe("Bob image");

      store.deleteGenerationHistoryItems("alice", "image", [
        {
          id: "history-a",
          kind: "image",
          deletedAt: 20,
          jobIds: ["job-a"],
        },
        {
          id: "history-missing",
          kind: "image",
          deletedAt: 20,
          jobIds: [],
        },
      ]);
      expect(
        store.loadGenerationHistory("alice", "image").map((item) => item.id),
      ).toEqual(["history-keep"]);
      expect(store.loadGenerationHistoryTombstones("alice", "image")).toEqual([
        {
          id: "history-a",
          kind: "image",
          deletedAt: 20,
          jobIds: ["job-a"],
        },
        {
          id: "history-missing",
          kind: "image",
          deletedAt: 20,
          jobIds: [],
        },
      ]);

      store.upsertGenerationHistoryItems("alice", "image", [
        {
          id: "history-a",
          kind: "image",
          payload: { id: "history-a", prompt: "Stale resurrection" },
          createdAt: 10,
          updatedAt: 10_000_000_000_000,
        },
      ]);
      expect(
        store.loadGenerationHistory("alice", "image").map((item) => item.id),
      ).toEqual(["history-keep"]);
      expect(store.loadGenerationHistory("bob", "image")).toHaveLength(1);
      expect(
        store.raw
          ?.query("SELECT 1 FROM schema_migrations WHERE version = 8")
          .get(),
      ).toBeTruthy();
    } finally {
      store.close();
    }
  });

  test("filters active generation history before paginating", () => {
    const dataDir = mkdtempSync(join(tmpdir(), "canvas-db-"));
    directories.push(dataDir);
    const store = openAppDatabase({ dataDir });
    try {
      const state = store.loadState();
      state.users.alice = {
        userId: "alice",
        displayName: "Alice",
        createdAt: 1,
      };
      store.saveState(state);

      store.upsertGenerationHistoryItems("alice", "image", [
        {
          id: "history-orange-success",
          kind: "image",
          payload: {
            id: "history-orange-success",
            prompt: "orange product photo",
            model: "channel-a::gpt-image-2",
            status: "succeeded",
          },
          createdAt: 10,
          updatedAt: 40,
        },
        {
          id: "history-blue-failure",
          kind: "image",
          payload: {
            id: "history-blue-failure",
            prompt: "blue city",
            model: "channel-b::seedream",
            status: "失败",
          },
          createdAt: 20,
          updatedAt: 30,
        },
        {
          id: "history-orange-failure",
          kind: "image",
          payload: {
            id: "history-orange-failure",
            title: "Orange shop poster",
            prompt: "retail poster",
            config: { imageModel: "channel-a::gpt-image-2" },
            status: "失败",
          },
          createdAt: 30,
          updatedAt: 20,
        },
      ]);
      store.deleteGenerationHistoryItems("alice", "image", [
        {
          id: "history-deleted",
          kind: "image",
          deletedAt: 50,
          jobIds: [],
        },
      ]);

      const filtered = store.queryGenerationHistory("alice", "image", {
        page: 1,
        pageSize: 18,
        search: "orange",
        model: "channel-a::gpt-image-2",
        status: "失败",
        includeDeleted: false,
      });
      expect(filtered.total).toBe(1);
      expect(
        filtered.records.map((record) =>
          record.type === "item" ? record.item.id : record.tombstone.id,
        ),
      ).toEqual(["history-orange-failure"]);
      expect(filtered.models).toEqual([
        "channel-a::gpt-image-2",
        "channel-b::seedream",
      ]);

      const legacySuccess = store.queryGenerationHistory("alice", "image", {
        page: 1,
        pageSize: 18,
        status: "成功",
        includeDeleted: false,
      });
      expect(
        legacySuccess.records.map((record) =>
          record.type === "item" ? record.item.id : record.tombstone.id,
        ),
      ).toEqual(["history-orange-success"]);

      const activePage = store.queryGenerationHistory("alice", "image", {
        page: 2,
        pageSize: 2,
        includeDeleted: false,
      });
      expect(activePage.total).toBe(3);
      expect(activePage.page).toBe(2);
      expect(
        activePage.records.map((record) =>
          record.type === "item" ? record.item.id : record.tombstone.id,
        ),
      ).toEqual(["history-orange-failure"]);

      const syncPage = store.queryGenerationHistory("alice", "image", {
        page: 1,
        pageSize: 10,
      });
      expect(syncPage.total).toBe(4);
      expect(syncPage.records[0]?.type).toBe("tombstone");
    } finally {
      store.close();
    }
  });

  test("accepts state snapshots created before project tombstones existed", () => {
    const dataDir = mkdtempSync(join(tmpdir(), "canvas-db-"));
    directories.push(dataDir);
    const store = openAppDatabase({ dataDir });
    try {
      const legacyState = store.loadState() as ReturnType<
        typeof store.loadState
      > & {
        projectTombstones?: ReturnType<
          typeof store.loadState
        >["projectTombstones"];
      };
      delete legacyState.projectTombstones;

      expect(() => store.saveState(legacyState)).not.toThrow();
      expect(store.loadState().projectTombstones).toEqual({});
    } finally {
      store.close();
    }
  });

  test("normalizes legacy Dou Emperor stars into one terminal stage", () => {
    const dataDir = mkdtempSync(join(tmpdir(), "canvas-db-"));
    directories.push(dataDir);
    const store = openAppDatabase({ dataDir });
    const database = store.raw;
    if (!database) throw new Error("Expected SQLite database");
    try {
      database
        .query(
          "INSERT INTO realms(id, theme_key, code, name, color, icon_key, animation_preset, sort_order, daily_limit, max_concurrency, promotion_policy) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
          "realm-dou-emperor",
          "doupo-default",
          "dou-emperor",
          "斗帝",
          "#111827",
          "Infinity",
          "minimal-line",
          13,
          null,
          2,
          "boundary_manual",
        );
      database
        .query(
          "INSERT INTO realm_stages(id, realm_id, name, stage_order, required_xp, active) VALUES (?, ?, ?, ?, ?, 1)",
        )
        .run("realm-dou-emperor-1", "realm-dou-emperor", "一星", 1, 100);
      database
        .query(
          "INSERT INTO realm_stages(id, realm_id, name, stage_order, required_xp, active) VALUES (?, ?, ?, ?, ?, 1)",
        )
        .run("realm-dou-emperor-2", "realm-dou-emperor", "二星", 2, 200);
      database
        .query(
          "INSERT INTO users(user_id, display_name, is_admin, status, created_at) VALUES (?, ?, 0, 'NORMAL', ?)",
        )
        .run("emperor", "Emperor", 1);
      database
        .query(
          "INSERT INTO user_cultivation(user_id, stage_id, current_xp, total_xp, unlimited_quota, pending_stage_id, started_at, updated_at) VALUES (?, ?, 0, 0, 1, ?, 1, 1)",
        )
        .run("emperor", "realm-dou-emperor-2", "realm-dou-emperor-2");
      database.query("DELETE FROM schema_migrations WHERE version = 2").run();
    } finally {
      store.close();
    }

    const reopened = openAppDatabase({ dataDir });
    try {
      const database = reopened.raw;
      if (!database) throw new Error("Expected SQLite database");
      expect(
        database
          .query("SELECT name FROM realm_stages WHERE id = ?")
          .get("realm-dou-emperor-1"),
      ).toMatchObject({ name: "斗帝" });
      expect(
        database
          .query("SELECT active FROM realm_stages WHERE id = ?")
          .get("realm-dou-emperor-2"),
      ).toMatchObject({ active: 0 });
      expect(
        database
          .query(
            "SELECT stage_id, pending_stage_id FROM user_cultivation WHERE user_id = ?",
          )
          .get("emperor"),
      ).toMatchObject({
        stage_id: "realm-dou-emperor-1",
        pending_stage_id: null,
      });
    } finally {
      reopened.close();
    }
  });

  test("retires the legacy peak Dou Zun realm without losing user progress", () => {
    const dataDir = mkdtempSync(join(tmpdir(), "canvas-db-"));
    directories.push(dataDir);
    const store = openAppDatabase({ dataDir });
    const database = store.raw;
    if (!database) throw new Error("Expected SQLite database");
    try {
      const insertRealm = database.query(
        "INSERT INTO realms(id, theme_key, code, name, color, icon_key, animation_preset, sort_order, daily_limit, max_concurrency, promotion_policy, active) VALUES (?, 'doupo-default', ?, ?, '#111827', 'Star', 'minimal-line', ?, 200, 2, 'auto', 1)",
      );
      insertRealm.run("realm-dou-zun-peak", "dou-zun-peak", "斗尊巅峰", 10);
      insertRealm.run("realm-half-saint", "half-saint", "半圣", 11);

      const insertStage = database.query(
        "INSERT INTO realm_stages(id, realm_id, name, stage_order, required_xp, active) VALUES (?, ?, ?, ?, ?, 1)",
      );
      insertStage.run(
        "realm-dou-zun-peak-1",
        "realm-dou-zun-peak",
        "一转",
        90,
        3_250,
      );
      insertStage.run(
        "realm-dou-zun-peak-2",
        "realm-dou-zun-peak",
        "二转",
        91,
        3_325,
      );
      insertStage.run(
        "realm-half-saint-1",
        "realm-half-saint",
        "半圣",
        100,
        3_600,
      );
      database
        .query(
          "INSERT INTO users(user_id, display_name, is_admin, status, created_at) VALUES ('peak-user', 'Peak User', 0, 'NORMAL', 1)",
        )
        .run();
      database
        .query(
          "INSERT INTO user_cultivation(user_id, stage_id, current_xp, total_xp, unlimited_quota, pending_stage_id, started_at, updated_at) VALUES ('peak-user', 'realm-dou-zun-peak-1', 77, 999, 0, 'realm-dou-zun-peak-2', 1, 1)",
        )
        .run();
      database
        .query(
          "INSERT INTO breakthrough_history(id, user_id, from_stage_id, to_stage_id, status, reason, created_at) VALUES ('peak-pending', 'peak-user', 'realm-dou-zun-peak-1', 'realm-dou-zun-peak-2', 'pending', '', 1)",
        )
        .run();
      database.query("DELETE FROM schema_migrations WHERE version = 23").run();
    } finally {
      store.close();
    }

    const reopened = openAppDatabase({ dataDir });
    try {
      const database = reopened.raw;
      if (!database) throw new Error("Expected SQLite database");
      expect(
        database
          .query(
            "SELECT stage_id, current_xp, total_xp, pending_stage_id FROM user_cultivation WHERE user_id = 'peak-user'",
          )
          .get(),
      ).toEqual({
        stage_id: "realm-half-saint-1",
        current_xp: 77,
        total_xp: 999,
        pending_stage_id: null,
      });
      expect(
        database
          .query("SELECT active FROM realms WHERE id = 'realm-dou-zun-peak'")
          .get(),
      ).toEqual({ active: 0 });
      expect(
        database
          .query(
            "SELECT DISTINCT active FROM realm_stages WHERE realm_id = 'realm-dou-zun-peak'",
          )
          .all(),
      ).toEqual([{ active: 0 }]);
      expect(
        database
          .query(
            "SELECT status, reason FROM breakthrough_history WHERE id = 'peak-pending'",
          )
          .get(),
      ).toEqual({
        status: "superseded",
        reason: "斗尊巅峰境界已退役",
      });
      expect(
        database
          .query(
            "SELECT 1 AS applied FROM schema_migrations WHERE version = 23",
          )
          .get(),
      ).toEqual({ applied: 1 });
    } finally {
      reopened.close();
    }
  });

  test("converts existing approval-based cultivation progress to automatic promotion", () => {
    const dataDir = mkdtempSync(join(tmpdir(), "canvas-db-"));
    directories.push(dataDir);
    const store = openAppDatabase({ dataDir });
    const database = store.raw;
    if (!database) throw new Error("Expected SQLite database");
    try {
      const insertRealm = database.query(
        "INSERT INTO realms(id, theme_key, code, name, color, icon_key, animation_preset, sort_order, daily_limit, max_concurrency, promotion_policy) VALUES (?, 'test', ?, ?, '#111827', 'Star', 'minimal-line', ?, 10, 1, ?)",
      );
      insertRealm.run(
        "realm-test-novice",
        "test-novice",
        "初境",
        1,
        "boundary_manual",
      );
      insertRealm.run("realm-test-adept", "test-adept", "进境", 2, "manual");
      const insertStage = database.query(
        "INSERT INTO realm_stages(id, realm_id, name, stage_order, required_xp, active) VALUES (?, ?, ?, ?, ?, 1)",
      );
      insertStage.run(
        "stage-test-novice-1",
        "realm-test-novice",
        "一段",
        1,
        100,
      );
      insertStage.run("stage-test-adept-1", "realm-test-adept", "一星", 2, 120);
      insertStage.run("stage-test-adept-2", "realm-test-adept", "二星", 3, 200);
      database
        .query(
          "INSERT INTO users(user_id, display_name, is_admin, status, created_at) VALUES ('legacy-user', 'Legacy User', 0, 'NORMAL', 1)",
        )
        .run();
      database
        .query(
          "INSERT INTO user_cultivation(user_id, stage_id, current_xp, total_xp, unlimited_quota, pending_stage_id, started_at, updated_at) VALUES ('legacy-user', 'stage-test-novice-1', 230, 230, 0, 'stage-test-adept-1', 1, 1)",
        )
        .run();
      database
        .query(
          "INSERT INTO breakthrough_history(id, user_id, from_stage_id, to_stage_id, status, created_at) VALUES ('legacy-pending', 'legacy-user', 'stage-test-novice-1', 'stage-test-adept-1', 'pending', 1)",
        )
        .run();
      database.query("DELETE FROM schema_migrations WHERE version = 3").run();
    } finally {
      store.close();
    }

    const reopened = openAppDatabase({ dataDir });
    try {
      const database = reopened.raw;
      if (!database) throw new Error("Expected SQLite database");
      expect(
        database
          .query(
            "SELECT DISTINCT promotion_policy FROM realms ORDER BY promotion_policy",
          )
          .all(),
      ).toEqual([{ promotion_policy: "auto" }]);
      expect(
        database
          .query(
            "SELECT stage_id, current_xp, pending_stage_id FROM user_cultivation WHERE user_id = 'legacy-user'",
          )
          .get(),
      ).toEqual({
        stage_id: "stage-test-adept-2",
        current_xp: 10,
        pending_stage_id: null,
      });
      expect(
        database
          .query(
            "SELECT from_stage_id, to_stage_id, status FROM breakthrough_history WHERE user_id = 'legacy-user' ORDER BY created_at, from_stage_id",
          )
          .all(),
      ).toEqual([
        {
          from_stage_id: "stage-test-novice-1",
          to_stage_id: "stage-test-adept-1",
          status: "automatic",
        },
        {
          from_stage_id: "stage-test-adept-1",
          to_stage_id: "stage-test-adept-2",
          status: "automatic",
        },
      ]);
    } finally {
      reopened.close();
    }
  });

  test("fails closed and preserves the legacy state when the first SQLite migration fails", () => {
    const dataDir = mkdtempSync(join(tmpdir(), "canvas-db-"));
    directories.push(dataDir);
    const reference =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9JdVQAAAAASUVORK5CYII=";
    writeFileSync(
      join(dataDir, "state.json"),
      JSON.stringify({
        version: 1,
        auth: {
          accessCodeHash: "hash",
          sessionSecret: "secret",
          adminUserId: "user",
        },
        users: { user: { userId: "user", displayName: "User", createdAt: 1 } },
        channels: {},
        assets: {},
        jobs: {
          job1: {
            id: "job1",
            status: "queued",
            createdAt: 2,
            input: {
              userId: "user",
              channelId: "channel",
              apiFormat: "openai",
              model: "gpt-image-1",
              prompt: "test",
              count: 1,
              references: [reference],
            },
          },
        },
        projects: {},
      }),
    );
    writeFileSync(join(dataDir, "job-references"), "blocks directory creation");

    expect(() => openAppDatabase({ dataDir })).toThrow();
    expect(
      JSON.parse(readFileSync(join(dataDir, "state.json"), "utf8")),
    ).toMatchObject({ jobs: { job1: { input: { references: [reference] } } } });
    expect(existsSync(join(dataDir, "app.sqlite"))).toBe(false);
  });
});
