import assert from "node:assert/strict";
import { test } from "node:test";
import { downloadAccountExport, fetchAnnouncements, fetchServerAssetBlob, fetchServerJobs, markAnnouncementRead, serverRequest, ServerRequestError, ServerTransportError, uploadProfileAvatar, uploadServerAsset, waitForServerJob, type ServerJobProgress } from "./server-api";
import { useUserStore } from "@/stores/use-user-store";

async function withTransport(run: () => Promise<void>) {
    const previousWindow = globalThis.window;
    const previousFetch = globalThis.fetch;
    globalThis.window = {
        setTimeout: (fn: TimerHandler, ms?: number) => setTimeout(fn as () => void, [800, 1200, 1600, 1800].includes(ms || 0) ? 1 : ms),
        clearTimeout,
        dispatchEvent: () => true,
    } as unknown as Window & typeof globalThis;
    try {
        await run();
    } finally {
        globalThis.fetch = previousFetch;
        globalThis.window = previousWindow;
    }
}

test("late authentication failures never sign out a replacement session, even for the same account", () =>
    withTransport(async () => {
        const previous = useUserStore.getState();
        const login = (id: string) => previous.setSession({ id, username: id, displayName: id, avatarUrl: "" });
        const invalid: string[] = [];
        window.dispatchEvent = (event) => { invalid.push(event.type); return true; };
        const file = new File(["fixture"], "photo.png", { type: "image/png" });
        try {
            for (const status of [401, 403]) {
                globalThis.fetch = (async () => Response.json({ error: { message: "当前账号已停用" } }, { status })) as typeof fetch;
                for (const request of [
                    () => serverRequest("/api/cultivation/me"), () => uploadProfileAvatar(file),
                    () => uploadServerAsset(file, "image"), () => fetchServerAssetBlob("asset"), () => downloadAccountExport(),
                ]) {
                    for (const next of ["bob", "alice"]) {
                        login("alice");
                        const pending = request();
                        previous.clearSession();
                        login(next);
                        await assert.rejects(pending, { status });
                        assert.deepEqual(invalid, []);
                    }
                    await assert.rejects(request(), { status });
                    assert.deepEqual(invalid.splice(0), ["canvas:auth-invalid"]);
                }
            }
        } finally {
            useUserStore.setState(previous);
        }
    }));

test("server errors preserve stable business codes independently of display wording", () =>
    withTransport(async () => {
        globalThis.fetch = (async () => Response.json({ error: { message: "次数发生变化", code: "WALLET_BALANCE_CONFLICT" }, requestId: "request-code-fixture" }, { status: 409 })) as typeof fetch;
        await assert.rejects(serverRequest("/api/code-fixture"), (error: unknown) => {
            assert(error instanceof ServerRequestError);
            assert.equal(error.code, "WALLET_BALANCE_CONFLICT");
            assert.equal(error.status, 409);
            assert.equal(error.requestId, "request-code-fixture");
            return true;
        });
        globalThis.fetch = (async () => Response.json({ error: { message: "其他拒绝", code: { unexpected: true } } }, { status: 429 })) as typeof fetch;
        await assert.rejects(serverRequest("/api/code-fixture"), (error: unknown) => {
            assert(error instanceof ServerRequestError);
            assert.equal(error.code, undefined);
            return true;
        });
    }));

test("announcement requests keep the captured account and request newest ordering only when selected", () =>
    withTransport(async () => {
        const previousUser = useUserStore.getState().user;
        const calls: Array<{ url: string; method: string; owner: string | null }> = [];
        globalThis.fetch = (async (url, init) => {
            calls.push({ url: String(url), method: init?.method || "GET", owner: new Headers(init?.headers).get("X-Expected-User-Id") });
            return Response.json({ items: [], unreadCount: 0 });
        }) as typeof fetch;
        try {
            useUserStore.setState({ user: { id: "bob", username: "Bob", displayName: "Bob", avatarUrl: "" } });
            await fetchAnnouncements({ pageSize: 1, unreadOnly: true, sort: "newest" }, "alice");
            await markAnnouncementRead("notice/one", "alice");
            await fetchAnnouncements();
            await markAnnouncementRead("notice-two");
            assert.deepEqual(calls, [
                { url: "/api/announcements?page=1&pageSize=1&unreadOnly=true&sort=newest", method: "GET", owner: "alice" },
                { url: "/api/announcements/notice%2Fone/read", method: "POST", owner: "alice" },
                { url: "/api/announcements?page=1&pageSize=20", method: "GET", owner: "bob" },
                { url: "/api/announcements/notice-two/read", method: "POST", owner: "bob" },
            ]);
        } finally {
            useUserStore.setState({ user: previousUser });
        }
    }));

test("task discovery is an account-scoped read and can be canceled without canceling generation", () =>
    withTransport(async () => {
        const calls: string[] = [];
        const controller = new AbortController();
        let started!: () => void;
        const ready = new Promise<void>((resolve) => { started = resolve; });
        globalThis.fetch = (async (url, init) => {
            calls.push(`${init?.method || "GET"} ${url}`);
            assert.equal(new Headers(init?.headers).get("X-Expected-User-Id"), "original-owner");
            started();
            return new Promise<Response>((_resolve, reject) => {
                init!.signal!.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
            });
        }) as typeof fetch;
        const request = fetchServerJobs("original-owner", controller.signal);
        await ready;
        controller.abort();
        await assert.rejects(request, { name: "AbortError" });
        assert.deepEqual(calls, ["GET /api/jobs"]);
    }));

test("server deadline includes response body, not just headers", () =>
    withTransport(async () => {
        globalThis.fetch = (async (_url, init) =>
            new Response(
                new ReadableStream({
                    start(controller) {
                        init!.signal!.addEventListener("abort", () => controller.error(new DOMException("Aborted", "AbortError")), { once: true });
                    },
                }),
            )) as typeof fetch;
        await assert.rejects(serverRequest("/body", { timeoutMs: 20, expectedUserId: "test-owner" }), (error: unknown) => error instanceof ServerTransportError && /超时/.test(error.message));
    }));

test("job polling survives network and temporary server errors without resubmitting", () =>
    withTransport(async () => {
        const requests: Array<{ url: string; method: string }> = [];
        globalThis.fetch = (async (url, init) => {
            requests.push({ url: String(url), method: init?.method || "GET" });
            assert.equal(new Headers(init?.headers).get("X-Expected-User-Id"), "owner");
            if (requests.length === 1) throw new TypeError("Failed to fetch");
            if (requests.length === 2) return Response.json({ error: "temporarily unavailable" }, { status: 503 });
            return Response.json({ job: { id: "original-job", status: "succeeded" } });
        }) as typeof fetch;
        const progress: ServerJobProgress[] = [];
        const result = await waitForServerJob("original-job", { expectedUserId: "owner", onProgress: (value) => progress.push(value) });
        assert.deepEqual(progress, [
            { jobId: "original-job", phase: undefined, reconnecting: true },
            { jobId: "original-job", phase: "completed", reconnecting: false },
        ]);
        assert.equal(result.id, "original-job");
        assert.deepEqual(
            requests,
            Array.from({ length: 3 }, () => ({ url: "/api/jobs/original-job", method: "GET" })),
        );
    }));

test("job polling does not retry authentication, permission, or missing-job errors", () =>
    withTransport(async () => {
        for (const status of [401, 403, 404]) {
            let calls = 0;
            globalThis.fetch = (async () => {
                calls++;
                return Response.json({ error: "denied" }, { status });
            }) as typeof fetch;
            await assert.rejects(waitForServerJob("missing", { expectedUserId: "owner" }), (error: unknown) => error instanceof ServerRequestError && error.status === status);
            assert.equal(calls, 1);
        }
    }));

test("progress reports only phase and connection changes, preserving the original job", () =>
    withTransport(async () => {
        const phases = ["queued", "queued", "submitting", "waiting_upstream", "offline", "offline", "waiting_upstream", "waiting_upstream", "persisting", "completed"];
        const progress: ServerJobProgress[] = [];
        let calls = 0;
        globalThis.fetch = (async (url, init) => {
            assert.equal(String(url), "/api/jobs/same-job");
            assert.equal(init?.method || "GET", "GET");
            const phase = phases[calls++];
            if (phase === "offline") throw new TypeError("offline");
            return Response.json({ job: { id: "same-job", phase, status: phase === "completed" ? "succeeded" : phase === "queued" ? "queued" : "running" } });
        }) as typeof fetch;
        await waitForServerJob("same-job", { onProgress: (value) => progress.push(value) });
        assert.equal(calls, phases.length);
        assert.deepEqual(progress.map(({ phase, reconnecting }) => [phase, reconnecting]), [
            ["queued", false], ["submitting", false], ["waiting_upstream", false],
            ["waiting_upstream", true], ["waiting_upstream", false], ["persisting", false], ["completed", false],
        ]);
        const next: ServerJobProgress[] = [];
        globalThis.fetch = (async () => Response.json({ job: { id: "next-job", status: "succeeded" } })) as typeof fetch;
        await waitForServerJob("next-job", { onProgress: (value) => next.push(value) });
        assert.deepEqual(next, [{ jobId: "next-job", phase: "completed", reconnecting: false }]);
    }));

test("running image previews update without completing, archiving, or resubmitting the task", () =>
    withTransport(async () => {
        const preview = { id: "preview", dataUrl: "https://images.example.com/preview.png", bytes: 10, durationMs: 1000, mimeType: "image/png", persisted: false };
        const sizedPreview = { ...preview, width: 1254, height: 1254 };
        const finalImage = { ...sizedPreview, id: "final", dataUrl: "/api/job-files/preview-job/final.png", persisted: true };
        const lastPoll = Promise.withResolvers<void>();
        const finalResponse = Promise.withResolvers<Response>();
        const calls: string[] = [];
        const progress: ServerJobProgress[] = [];
        globalThis.fetch = (async (url, init) => {
            calls.push(`${init?.method || "GET"} ${url}`);
            const attempt = calls.length;
            if (attempt === 4) throw new TypeError("offline");
            if (attempt === 6) {
                lastPoll.resolve();
                return finalResponse.promise;
            }
            return Response.json({ job: { id: "preview-job", status: "running", phase: "waiting_upstream", ...(attempt === 5 ? {} : { previewImages: [attempt === 3 ? sizedPreview : preview] }) } });
        }) as typeof fetch;
        let completed = false;
        const pending = waitForServerJob("preview-job", { expectedUserId: "owner", onProgress: (value) => progress.push(value) }).then((job) => { completed = true; return job; });
        await lastPoll.promise;
        assert.equal(completed, false);
        assert.deepEqual(progress.map(({ reconnecting, previewImage }) => [reconnecting, previewImage?.width]), [
            [false, undefined], [false, 1254], [true, 1254], [false, 1254],
        ]);
        assert.equal(progress[0].previewImage?.dataUrl, preview.dataUrl);
        assert.equal(progress.at(-1)?.previewImage?.dataUrl, preview.dataUrl);
        assert.deepEqual(calls, Array(6).fill("GET /api/jobs/preview-job"));
        finalResponse.resolve(Response.json({ job: { id: "preview-job", status: "succeeded", previewImages: [preview], result: { images: [finalImage] } } }));
        const result = await pending;
        assert.equal(completed, true);
        assert.equal(result.result?.images[0].dataUrl, finalImage.dataUrl);
        assert.equal(progress.at(-1)?.previewImage, undefined);
        assert.deepEqual(calls, Array(6).fill("GET /api/jobs/preview-job"));
    }));

test("failed and canceled tasks discard previews without reporting a successful image", () =>
    withTransport(async () => {
        for (const status of ["failed", "canceled"]) {
            const preview = { id: "preview", dataUrl: "https://images.example.com/unfinished.png", bytes: 1, durationMs: 1, mimeType: "image/png", persisted: false };
            const progress: ServerJobProgress[] = [];
            let calls = 0;
            globalThis.fetch = (async (_url, init) => {
                assert.equal(init?.method || "GET", "GET");
                return Response.json({ job: { id: "unfinished", status: ++calls === 1 ? "running" : status, previewImages: [preview], error: "fixture failed" } });
            }) as typeof fetch;
            await assert.rejects(waitForServerJob("unfinished", { onProgress: (value) => progress.push(value) }), status === "canceled" ? { name: "AbortError" } : /fixture failed/);
            assert.equal(calls, 2);
            assert.equal(progress[0].previewImage?.dataUrl, preview.dataUrl);
            assert.equal(progress.at(-1)?.previewImage, undefined);
        }
    }));

test("an aborted response cannot emit a late progress update", () =>
    withTransport(async () => {
        const controller = new AbortController();
        const progress: ServerJobProgress[] = [];
        globalThis.fetch = (async () => {
            controller.abort();
            return Response.json({ job: { id: "late", status: "succeeded", phase: "completed" } });
        }) as typeof fetch;
        await assert.rejects(waitForServerJob("late", { signal: controller.signal, onProgress: (value) => progress.push(value) }), { name: "AbortError" });
        assert.deepEqual(progress, []);
    }));

test("cancel interrupts an in-flight polling read immediately", () =>
    withTransport(async () => {
        const controller = new AbortController();
        globalThis.fetch = ((_url, init) =>
            new Promise((_resolve, reject) => {
                init!.signal!.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
                queueMicrotask(() => controller.abort());
            })) as typeof fetch;
        await assert.rejects(waitForServerJob("cancel-me", { expectedUserId: "owner", signal: controller.signal }), { name: "AbortError" });
    }));

test("cancel interrupts retry backoff and does not issue another request", () =>
    withTransport(async () => {
        const controller = new AbortController();
        let calls = 0;
        globalThis.fetch = (async () => {
            calls++;
            setTimeout(() => controller.abort(), 0);
            throw new TypeError("offline");
        }) as typeof fetch;
        await assert.rejects(waitForServerJob("cancel-me", { expectedUserId: "owner", signal: controller.signal }), { name: "AbortError" });
        assert.equal(calls, 1);
    }));
