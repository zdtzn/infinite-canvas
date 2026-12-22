import { unzip, zipSync } from "fflate";

type ZipFile = {
    name: string;
    data: BlobPart;
};

const MAX_ZIP_BYTES = 32 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 1_000;
const MAX_ZIP_EXPANDED_BYTES = 128 * 1024 * 1024;
const MAX_ZIP_ENTRY_BYTES = 32 * 1024 * 1024;

export async function createZip(files: ZipFile[]) {
    const entries = await Promise.all(
        files.map(async (file) => {
            const data = new Uint8Array(await new Blob([file.data]).arrayBuffer());
            return [file.name, data] as const;
        }),
    );
    return new Blob([zipSync(Object.fromEntries(entries), { level: 0 })], { type: "application/zip" });
}

// Canvas archives produced here use STORE. Larger packages only get the
// extended budget for uncompressed entries with an exact byte count.
const CANVAS_BYTES = 256 * 1024 * 1024;
const CANVAS_ENTRY_BYTES = 128 * 1024 * 1024;

export function checkCanvasArchive(sizes: number[], total: number) {
    if (sizes.length > MAX_ZIP_ENTRIES || sizes.some((size) => size > CANVAS_ENTRY_BYTES) || total > CANVAS_BYTES) {
        throw new Error("画布包最多 256 MB、单文件 128 MB、共 1000 个文件。请分批导出或减少大素材。");
    }
}

export async function readZip(file: Blob, kind?: "canvas") {
    const large = kind === "canvas" && file.size > MAX_ZIP_BYTES;
    if (large) checkCanvasArchive([], file.size);
    if (!large && file.size > MAX_ZIP_BYTES) throw new Error("压缩包不能超过 32 MB");
    const entries = await unzipAsync(new Uint8Array(await file.arrayBuffer()), large);
    const names = Object.keys(entries);
    if (names.length > MAX_ZIP_ENTRIES) throw new Error("压缩包文件数量过多");
    let total = 0;
    for (const [name, data] of Object.entries(entries)) {
        if (!isSafeZipPath(name)) throw new Error("压缩包包含不安全路径");
        if (data.byteLength > (large ? CANVAS_ENTRY_BYTES : MAX_ZIP_ENTRY_BYTES)) throw new Error("压缩包中存在过大的文件");
        total += data.byteLength;
        if (total > (large ? CANVAS_BYTES : MAX_ZIP_EXPANDED_BYTES)) throw new Error("压缩包解压后内容过大");
    }
    return new Map(
        Object.entries(entries).map(([name, data]) => {
            const copy = Uint8Array.from(data);
            return [name, new Blob([copy.buffer])];
        }),
    );
}

function unzipAsync(data: Uint8Array, large: boolean) {
    return new Promise<Record<string, Uint8Array>>((resolve, reject) => {
        let total = 0;
        const seen = new Set<string>();
        let problem = "";
        unzip(data, { filter: (entry) => {
            if (problem) return false;
            total += entry.originalSize;
            if (large && (entry.compression !== 0 || entry.size !== entry.originalSize)) problem = "超过 32 MB 的画布包仅支持原样导入，请使用画布直接导出的 ZIP";
            else if (entry.originalSize > (large ? CANVAS_ENTRY_BYTES : MAX_ZIP_ENTRY_BYTES) || total > (large ? CANVAS_BYTES : MAX_ZIP_EXPANDED_BYTES)) problem = "压缩包解压后内容过大";
            else if (seen.size >= MAX_ZIP_ENTRIES) problem = "压缩包文件数量过多";
            else if (!isSafeZipPath(entry.name) || seen.has(entry.name)) problem = "压缩包包含无效或重复的文件路径";
            seen.add(entry.name);
            return !problem;
        } }, (error, entries) => {
            if (problem) return reject(new Error(problem));
            if (error) reject(error);
            else resolve(entries);
        });
    });
}

function isSafeZipPath(name: string) {
    return Boolean(name) && !name.startsWith("/") && !name.startsWith("\\") && !name.split(/[\\/]+/).includes("..");
}
