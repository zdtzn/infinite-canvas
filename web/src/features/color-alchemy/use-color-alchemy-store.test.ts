import { beforeEach, describe, expect, test } from "bun:test";

import { createDefaultColorSettings } from "./settings";
import type { ColorAlchemyDocument } from "./types";
import { MAX_DOCUMENTS, useColorAlchemyStore } from "./use-color-alchemy-store";

describe("Color Alchemy store", () => {
    beforeEach(() => {
        useColorAlchemyStore.setState({ ownerUserId: "", activeDocumentId: null, documents: [], hydrated: true });
    });

    test("removes the last draft and permits reopening the same image", () => {
        const source = { key: "image:a", title: "A", url: "/a.png" };
        const id = useColorAlchemyStore.getState().openSource(source);
        useColorAlchemyStore.getState().removeDocument(id);
        expect(useColorAlchemyStore.getState().documents).toHaveLength(0);
        expect(useColorAlchemyStore.getState().activeDocumentId).toBeNull();
        const reopened = useColorAlchemyStore.getState().openSource(source);
        expect(reopened).not.toBe(id);
        expect(useColorAlchemyStore.getState().activeDocumentId).toBe(reopened);
    });

    test("selects the remaining draft when the active image is removed", () => {
        const first = useColorAlchemyStore.getState().openSource({ key: "image:a", title: "A", url: "/a.png" });
        const second = useColorAlchemyStore.getState().openSource({ key: "image:b", title: "B", url: "/b.png" });
        useColorAlchemyStore.getState().removeDocument(second);
        expect(useColorAlchemyStore.getState().activeDocumentId).toBe(first);
        expect(useColorAlchemyStore.getState().documents.map((item) => item.id)).toEqual([first]);
    });

    test("isolates working documents when the website account changes", () => {
        const store = useColorAlchemyStore.getState();
        store.prepareForUser("user-a");
        store.openSource({ key: "image:a", title: "A", url: "/a.png" });
        expect(useColorAlchemyStore.getState().documents).toHaveLength(1);
        useColorAlchemyStore.getState().prepareForUser("user-b");
        expect(useColorAlchemyStore.getState().documents).toHaveLength(0);
        expect(useColorAlchemyStore.getState().ownerUserId).toBe("user-b");
    });

    test("keeps non-destructive settings history for undo and redo", () => {
        useColorAlchemyStore.getState().prepareForUser("user-a");
        const id = useColorAlchemyStore.getState().openSource({ key: "image:a", title: "A", url: "/a.png" });
        const edited = { ...createDefaultColorSettings(), exposure: 24 };
        useColorAlchemyStore.getState().replaceSettings(id, edited, true);
        expect(useColorAlchemyStore.getState().documents[0].settings.exposure).toBe(24);
        useColorAlchemyStore.getState().undo(id);
        expect(useColorAlchemyStore.getState().documents[0].settings.exposure).toBe(0);
        useColorAlchemyStore.getState().redo(id);
        expect(useColorAlchemyStore.getState().documents[0].settings.exposure).toBe(24);
    });

    test("restores the latest confirmed settings before undoing history", () => {
        useColorAlchemyStore.getState().prepareForUser("user-a");
        const id = useColorAlchemyStore.getState().openSource({ key: "image:a", title: "A", url: "/a.png" });
        useColorAlchemyStore.getState().replaceSettings(id, { ...createDefaultColorSettings(), exposure: 24 }, true);
        useColorAlchemyStore.getState().replaceSettings(id, { ...createDefaultColorSettings(), exposure: 41 });

        useColorAlchemyStore.getState().undo(id);
        expect(useColorAlchemyStore.getState().documents[0].settings.exposure).toBe(24);
        useColorAlchemyStore.getState().undo(id);
        expect(useColorAlchemyStore.getState().documents[0].settings.exposure).toBe(0);
    });

    test("creates independent adjustment drafts for the same source image", () => {
        useColorAlchemyStore.getState().prepareForUser("user-a");
        const first = useColorAlchemyStore.getState().openSource({ key: "image:a", title: "A", url: "/a.png" });
        useColorAlchemyStore.getState().replaceSettings(first, { ...createDefaultColorSettings(), exposure: 24 }, true);
        const second = useColorAlchemyStore.getState().openSource({ key: "image:a", title: "A2", url: "/a-new.png" });

        expect(second).not.toBe(first);
        expect(useColorAlchemyStore.getState().documents).toHaveLength(2);
        expect(useColorAlchemyStore.getState().documents.find((document) => document.id === first)?.settings.exposure).toBe(24);
    });

    test("an incoming source cannot evict an existing draft at capacity", () => {
        const store = useColorAlchemyStore.getState();
        const source = { key: "image:a", title: "A", url: "/a.png" };
        const ids = Array.from({ length: MAX_DOCUMENTS }, () => store.openSource(source));
        const next = store.openSource({ ...source, origin: { projectId: "board", nodeId: "node", route: "/canvas/board" } });
        expect(next).toBeNull();
        expect(useColorAlchemyStore.getState().documents.map((doc) => doc.id)).toEqual(ids.slice().reverse());
        expect(useColorAlchemyStore.getState().activeDocumentId).toBe(ids.at(-1)!);
        store.removeDocument(ids[0]!);
        expect(store.openSource(source)).toBeTruthy();
    });

    test("merging a full cloud library keeps a local-only practice draft accessible", () => {
        const local = { ...document("local", "2026-07-01T00:00:00.000Z"), source: { key: "sample", title: "样片", url: "/a.webp" } };
        useColorAlchemyStore.setState({ ownerUserId: "user-a", activeDocumentId: local.id, documents: [local] });
        const cloud = Array.from({ length: MAX_DOCUMENTS }, (_, i) => document(String(i), "2026-08-01T00:00:00.000Z"));
        useColorAlchemyStore.getState().mergeDocuments(cloud);
        expect(useColorAlchemyStore.getState().activeDocumentId).toBe(local.id);
        expect(useColorAlchemyStore.getState().documents).toHaveLength(MAX_DOCUMENTS + 1);
    });

    test("keeps the newest cloud or local draft version during merge", () => {
        const older = document("draft", "2026-08-01T00:00:00.000Z");
        const newer = { ...older, source: { ...older.source, title: "更新后的草稿" }, updatedAt: "2026-08-02T00:00:00.000Z" };
        useColorAlchemyStore.setState({ ownerUserId: "user-a", activeDocumentId: older.id, documents: [older] });

        useColorAlchemyStore.getState().mergeDocuments([{ ...older, source: { ...older.source, title: "旧的云端草稿" }, updatedAt: "2026-07-31T00:00:00.000Z" }]);
        expect(useColorAlchemyStore.getState().documents[0].source.title).toBe("A");

        useColorAlchemyStore.getState().mergeDocuments([newer]);
        expect(useColorAlchemyStore.getState().documents[0].source.title).toBe("更新后的草稿");
    });
});

function document(id: string, updatedAt: string): ColorAlchemyDocument {
    const settings = createDefaultColorSettings();
    return {
        id,
        source: { key: "image:a", title: "A", url: "/a.png", storageKey: "image:a" },
        settings,
        history: [settings],
        historyIndex: 0,
        createdAt: "2026-08-01T00:00:00.000Z",
        updatedAt,
    };
}
