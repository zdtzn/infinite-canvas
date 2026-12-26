export class PreparationFailure extends Error {
    constructor(readonly failed: number[]) {
        super(`图片${failed.join("、")}准备失败，本次未提交。请补图后重试`);
    }
}

export async function prepareReferences<T, R>(values: T[], load: (item: T, index: number) => Promise<R> | R) {
    const failed: number[] = [];
    const prepared = await Promise.all(values.map(async (item, index) => {
        try {
            const value = await load(item, index);
            if (!value) throw new Error();
            return value;
        } catch (error) {
            if (error instanceof DOMException && error.name === "AbortError") throw error;
            failed.push(index + 1);
        }
    }));
    if (failed.length) throw new PreparationFailure(failed.sort((a, b) => a - b));
    return prepared as Awaited<R>[];
}

export function preparationReport(count: number, failed: number[], route: string) {
    return `丹青台 · ${route} · 本机预检\n选择 ${count} · 已准备 ${count - failed.length} · 缺失 ${failed.join("、") || "无"}\n本次未提交 · 服务端及渠道未记录`;
}
