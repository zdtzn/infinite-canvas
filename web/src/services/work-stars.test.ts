import { expect, test } from "bun:test";
import { starChange, createStar, persistStarChange, type WorkStar, type StarStore } from "./work-stars";
import { workRecipe } from "@/lib/work-recipe";

function star(id: string) {
    return createStar({ id, dataUrl: "data:image/png;base64,private", storageKey: "image:" + id, serverJobId: "job-" + id, bytes: 20, width: 320, height: 160, durationMs: 32 },
        workRecipe("云海", undefined, [], "第 2 张"), "log-" + id);
}

test("a star links one saved version without persisting the returned image or marking other jobs", () => {
    const a = star("a");
    expect(JSON.stringify(a)).not.toContain("private");
    expect(a.recipe.version).toBe("第 2 张");
    expect(() => createStar({ ...a, dataUrl: "", durationMs: 0, bytes: 0, persisted: false }, a.recipe)).toThrow();
    expect(starChange([a], { add: a })).toHaveLength(1);
    expect(starChange([a], { remove: "a" })).toEqual([]);
    expect(starChange([a, star("b"), star("c")], { deleted: { logs: ["log-a"], images: [], jobs: ["job-b"] } }).map(s => s.id)).toEqual(["c"]);
    expect(starChange([a], { deleted: { logs: [], images: ["a"], jobs: [] } })).toEqual([]);
});

test("a full six-star shelf cannot silently evict a user's work", () => {
    const all = Array.from({ length: 6 }, (_, i) => star(String(i)));
    expect(() => starChange(all, { add: star("new") })).toThrow("6");
    expect(starChange(all, { add: all[2] })).toHaveLength(6);
    expect(starChange(starChange(all, { remove: "1" }), { add: star("new") })[0].id).toBe("new");
});

test("serialized concurrent additions stay separate for each account", async () => {
    const rows = new Map<string, WorkStar[]>();
    const store: StarStore = {
        read: async key => rows.get(key) || [],
        write: async (key, values) => { await Bun.sleep(4); rows.set(key, values); },
    };
    const save = (owner: string, id: string) => persistStarChange(owner, { add: star(id) }, () => true, store);
    await Promise.all([save("a", "one"), save("a", "two"), save("b", "three")]);
    expect([...rows.values()].map(list => list.length).sort()).toEqual([1, 2]);
    expect(await persistStarChange("a", { remove: "one" }, () => false, store)).toBeNull();
    expect([...rows.values()].flat().map(row => row.id).sort()).toEqual(["one", "three", "two"]);
});
