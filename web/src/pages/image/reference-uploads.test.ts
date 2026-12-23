import { expect, test } from "bun:test";
import { ReferenceUploads } from "./reference-uploads";

test("rapid additions upload in parallel but append in selection order, even when the first upload is slow", async () => {
    const pending: number[] = [];
    const queue = new ReferenceUploads((total) => pending.push(total));
    const started: string[] = [];
    const added: string[] = [];
    let release!: () => void;
    const first = new Promise<void>((resolve) => { release = resolve; });
    const add = (name: string) => queue.append([async () => {
        started.push(name);
        if (name === "first") await first;
        return name;
    }], (results) => {
        for (const result of results) if (result.status === "fulfilled") added.push(result.value);
    });
    const requests = [add("first"), add("second"), add("third")];
    expect(started).toEqual(["first", "second", "third"]);
    expect(queue.reserved).toBe(3);
    release();
    await Promise.all(requests);
    expect(added).toEqual(["first", "second", "third"]);
    expect(pending.at(-1)).toBe(0);
});

test("starting a new draft releases the limit and discards late results without blocking the next draft", async () => {
    const queue = new ReferenceUploads(() => {});
    const added: string[] = [];
    let release!: (value: string) => void;
    const previous = queue.append([() => new Promise<string>((resolve) => { release = resolve; })], () => added.push("old"));
    queue.reset();
    expect(queue.reserved).toBe(0);
    await queue.append([async () => "new", async () => { throw Error("broken"); }], (results) => {
        for (const result of results) added.push(result.status === "fulfilled" ? result.value : result.status);
    });
    release("old");
    await previous;
    expect(added).toEqual(["new", "rejected"]);
    expect(queue.reserved).toBe(0);
});

test("replacements keep the submit guard active without reserving extra reference slots", async () => {
    let pending = 0;
    const queue = new ReferenceUploads((count) => { pending = count; });
    const original = ["first"];
    const replacement = queue.replace(async () => "replacement", (result) => {
        if (result.status === "fulfilled") original[0] = result.value;
    });
    expect(queue.reserved).toBe(0);
    expect(pending).toBe(1);
    await replacement;
    expect(original).toEqual(["replacement"]);
    expect(pending).toBe(0);
});
