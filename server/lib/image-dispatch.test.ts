import { test, expect } from "bun:test";
import { newDispatch, recordForm, recordParts, recordReferences, summarizeDispatch } from "./image-dispatch";

const client = { selected: 3, prepared: 3, batchId: "batch-0123456789", slot: 1, slots: 4, prompt: "private", secret: "forbidden", attempts: [{ status: "accepted" }] };
test("trusted server counts and actual array order cannot be overwritten by client metadata", () => {
    const trace = newDispatch("request-a", 3, client);
    expect(trace.attempts).toHaveLength(0);
    const images = ["private1", "private2", "private3"];
    recordReferences(trace, "images", images, [images[1], images[0], images[2]]);
    const summary = summarizeDispatch(trace);
    expect(summary?.received).toBe(3);
    expect(summary?.attempts[0].order).toEqual([2, 1, 3]);
    expect(summary?.attempts[0].status).toBe("unknown");
    expect(JSON.stringify(summary)).not.toMatch(/private|forbidden/);
});
test("multipart records only image slots, ignores mask and never retains filenames", () => {
    const trace = newDispatch("request-b", 2, { ...client, selected: 2, prepared: 2 });
    const form = new FormData();
    for (const id of [1, 2]) form.append("image[]", new Blob(["private"]), "reference-" + id + ".png");
    form.set("mask", new Blob(["private"]), "mask.png");
    recordForm(trace, form);
    expect(trace.attempts[0].order).toEqual([1, 2]);
    expect(JSON.stringify(trace)).not.toMatch(/private|mask|\.png/);
});
test("parts count inline data and omitted inputs stop before dispatch", () => {
    const trace = newDispatch("r", 2, { ...client, batchId: "private://bad", prepared: 100 });
    expect(trace.prepared).toBeUndefined();
    expect(trace.batchId).toBeUndefined();
    recordParts(trace, "inlineData", [{ text: "private" }, { inlineData: {} }, { inlineData: {} }]);
    expect(trace.attempts[0].order).toEqual([1, 2]);
    expect(() => recordParts(trace, "image_url", [{ type: "image_url" }])).toThrow("数量");
    expect(trace.attempts).toHaveLength(1);
    expect(summarizeDispatch(undefined)).toBeUndefined();
});
test("duplicate source files preserve distinct consecutive slots", () => {
    const trace = newDispatch("r", 2);
    recordReferences(trace, "image", ["x", "x"], ["x", "x"]);
    expect(trace.attempts[0].order).toEqual([1, 2]);
});
