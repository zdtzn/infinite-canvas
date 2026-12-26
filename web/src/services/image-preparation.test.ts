import { expect, test } from "bun:test";
import { prepareReferences, preparationReport, PreparationFailure } from "./image-preparation";

test("reports exact unprepared slots without copying private contents or submitting partial files", async () => {
    let sends = 0;
    const error = await prepareReferences(["private", "x", "z"], async (_, i) => {
        if (i === 1) throw new Error("secret");
        return "data:image/png;private";
    }).then(() => ++sends, (error) => error);
    expect(sends).toBe(0);
    expect(error).toBeInstanceOf(PreparationFailure);
    const report = preparationReport(3, error.failed, "站内转发");
    expect(report).toContain("已准备 2");
    expect(report).toContain("缺失 2");
    expect(report).toContain("未提交");
    expect(report).not.toMatch(/private|secret/);
    expect(await prepareReferences([3, 1, 2], async (i) => i)).toEqual([3, 1, 2]);
});
