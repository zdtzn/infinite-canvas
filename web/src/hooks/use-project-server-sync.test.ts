import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { isRejectedProjectSave, shouldUploadLocalProject } from "./use-project-server-sync";
import { ServerRequestError, ServerTransportError } from "@/services/server-api";
import type { CanvasProject } from "@/stores/canvas/use-canvas-store";

function project(updatedAt: string, serverRevision?: number): CanvasProject {
    return {
        id: "project-1",
        title: "Project",
        createdAt: "2026-07-23T00:00:00.000Z",
        updatedAt,
        ...(serverRevision === undefined ? {} : { serverRevision }),
        nodes: [],
        connections: [],
        chatSessions: [],
        activeChatId: null,
        backgroundMode: "lines",
        showImageInfo: false,
        viewport: { x: 0, y: 0, k: 1 },
        snapshots: [],
    };
}

describe("project server sync", () => {
    test("document rejections stop automatic retries but timeouts, rate limits and outages can recover", () => {
        for (const status of [400, 403, 413, 422]) assert.equal(isRejectedProjectSave(new ServerRequestError("rejected", status)), true);
        for (const status of [408, 429, 500, 503]) assert.equal(isRejectedProjectSave(new ServerRequestError("temporary", status)), false);
        assert.equal(isRejectedProjectSave(new ServerTransportError("offline")), false);
    });

    const remote = {
        project: project("2026-07-23T01:00:00.000Z"),
        revision: 4,
        updatedAt: Date.parse("2026-07-23T01:00:01.000Z"),
    };

    test("does not upload an unchanged project with the same revision", () => {
        assert.equal(shouldUploadLocalProject(project("2026-07-23T01:00:00.000Z", 4), remote, remote.project), false);
    });

    test("uploads an offline local edit with the same server revision", () => {
        assert.equal(shouldUploadLocalProject(project("2026-07-23T02:00:00.000Z", 4), remote, remote.project), true);
    });

    test("keeps the remote project when its revision is newer", () => {
        assert.equal(shouldUploadLocalProject(project("2026-07-23T03:00:00.000Z", 3), remote, remote.project), false);
    });

    test("an explicit pending edit takes precedence over client clock skew at the same server revision", () => {
        assert.equal(shouldUploadLocalProject({ ...project("2026-07-23T00:00:00.000Z", 4), pendingSync: true }, remote, remote.project), true);
        assert.equal(shouldUploadLocalProject({ ...project("2026-07-23T03:00:00.000Z", 4), pendingSync: false }, remote, remote.project), false);
    });

    test("stays independent from router context because it runs above RouterProvider", () => {
        const source = readFileSync(new URL("./use-project-server-sync.ts", import.meta.url), "utf8");
        assert.doesNotMatch(source, /from ["']react-router-dom["']/);
    });
});
