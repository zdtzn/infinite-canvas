import { saveAs } from "file-saver";

import { nanoid } from "nanoid";
import { useUserStore } from "@/stores/use-user-store";
import { runWithConcurrency } from "@/lib/async-pool";
import { checkCanvasArchive, createZip, readZip } from "@/lib/zip";
import { deleteStoredMedia, getMediaBlob, setMediaBlob } from "@/services/file-storage";
import { deleteStoredImages, getImageBlob, setImageBlob } from "@/services/image-storage";
import type { CanvasExportAsset, CanvasExportFile } from "@/types/canvas-export";
import { normalizeCanvasProject, type CanvasProject } from "@/stores/canvas/use-canvas-store";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

const isMediaKey = (key: unknown): key is string => typeof key === "string" && /^(image|video|audio|file|media):.+/.test(key);

// Both collection and remapping must walk the same fields, including old
// snapshots and references that are not represented by a visible node.
function visitMedia(value: unknown, map: (key: string, preview: boolean) => string | undefined) {
    if (!value || typeof value !== "object") return;
    const record = value as Record<string, unknown>;
    for (const [name, item] of Object.entries(record)) {
        if (["storageKey", "thumbnailKey", "colorAlchemySourceKey"].includes(name) && isMediaKey(item)) {
            const next = map(item, name === "thumbnailKey");
            if (next !== item) {
                record[name] = next;
                if (name === "thumbnailKey") delete record.thumbnailUrl;
            }
        } else if (name === "references" && Array.isArray(item)) {
            item.forEach((entry, i) => {
                if (isMediaKey(entry)) {
                    const next = map(entry, false);
                    if (next !== entry) item[i] = next;
                }
                else visitMedia(entry, map);
            });
        } else visitMedia(item, map);
    }
}

export function canvasMediaKeys(project: CanvasProject) {
    const keys = new Map<string, boolean>();
    visitMedia(project, (key, preview) => {
        keys.set(key, Boolean(keys.get(key)) || !preview);
        return key;
    });
    return keys;
}

function checkOwner(owner: string) {
    if (owner !== (useUserStore.getState().user?.id || "")) throw new Error("账号已切换，本次画布传输已停止");
}

export async function createCanvasArchive(projects: CanvasProject[]) {
    const owner = useUserStore.getState().user?.id || "";
    const zipFiles: { name: string; data: Blob }[] = [];
    const assets = new Map<string, CanvasExportAsset>();
    const exportedProjects: CanvasExportFile["projects"] = [];
    let total = 0;
    for (const project of projects) {
        const entries = [...canvasMediaKeys(project)];
        const files = await runWithConcurrency(entries, 4, async ([storageKey, required], index) => {
            checkOwner(owner);
            const cached = assets.get(storageKey);
            if (cached) return cached;
            const blob = await (storageKey.startsWith("image:") ? getImageBlob(storageKey, owner) : getMediaBlob(storageKey, owner)).catch(() => null);
            if (!blob?.size) {
                if (!required) return null;
                throw new Error(`“${project.title}”缺少素材或参考文件（${storageKey}），请检查原图和网络后重新导出`);
            }
            total += blob.size;
            checkCanvasArchive([blob.size], total);
            const path = `projects/${exportedProjects.length}/files/${index}.${fileExtension(blob.type, storageKey)}`;
            const asset = { storageKey, path, mimeType: blob.type || "application/octet-stream", bytes: blob.size };
            assets.set(storageKey, asset);
            zipFiles.push({ name: path, data: blob });
            return asset;
        });
        exportedProjects.push({ project, files: files.filter((item): item is CanvasExportAsset => item !== null) });
    }
    const data: CanvasExportFile = { app: "infinite-canvas", version: 3, exportedAt: new Date().toISOString(), projects: exportedProjects };
    const manifest = new Blob([JSON.stringify(data)]);
    checkCanvasArchive([manifest.size, ...zipFiles.map((f) => f.data.size)], total + manifest.size);
    const zip = await createZip([{ name: "projects.json", data: manifest }, ...zipFiles]);
    checkCanvasArchive([], zip.size);
    checkOwner(owner);
    return zip;
}

export async function exportCanvasProjects(projects: CanvasProject[], fileName = "无限画布") {
    saveAs(await createCanvasArchive(projects), `${safeFileName(fileName)}.zip`);
}

export async function readCanvasArchive(file: Blob) {
    const owner = useUserStore.getState().user?.id || "";
    const zip = await readZip(file, "canvas");
    const manifest = zip.get("projects.json");
    if (!manifest) throw new Error("这不是有效的画布压缩包，请重新导出后再导入");
    const data = JSON.parse(await manifest.text()) as CanvasExportFile;
    if (data?.app !== "infinite-canvas" || !Array.isArray(data.projects) || !data.projects.length || data.version > 3) throw new Error("画布包版本或内容无效");
    const blobs = new Map<string, Blob>();
    const projects = data.projects.map((item) => {
        const project = normalizeCanvasProject(item?.project);
        if (!project || !Array.isArray(item.project.nodes) || !Array.isArray(item.files)) throw new Error("画布包缺少节点或素材清单");
        const byKey = new Map(item.files.map((asset) => [asset.storageKey, asset]));
        for (const [key, required] of canvasMediaKeys(project)) {
            const entry = byKey.get(key);
            if (!entry && !required) continue; // older v3 archives omitted derived thumbnails
            const blob = entry && zip.get(entry.path);
            if (!entry || !blob?.size || blob.size !== entry.bytes) throw new Error(`“${project.title}”的素材或参考文件缺失或损坏（${key}），未导入画布`);
            blobs.set(key, blob.slice(0, blob.size, entry.mimeType));
        }
        return project;
    });
    // Validate the entire package before writing. Imported files cannot replace
    // a different version of an existing asset under the same key.
    const keys = new Map<string, string>();
    try {
        for (const [source, blob] of blobs) {
            checkOwner(owner);
            const key = `${source.split(":")[0]}:${nanoid()}`;
            await (key.startsWith("image:") ? setImageBlob(key, blob, owner) : setMediaBlob(key, blob, owner));
            keys.set(source, key);
        }
        checkOwner(owner);
        projects.forEach((project) => visitMedia(project, (source) => keys.get(source)));
        return projects;
    } catch (error) {
        const saved = [...keys.values()];
        await Promise.allSettled([deleteStoredImages(saved.filter(k => k.startsWith("image:")), owner), deleteStoredMedia(saved.filter(k => !k.startsWith("image:")), owner)]);
        throw error;
    }
}

export async function exportCanvasNodes(nodes: CanvasNodeData[], fileName = "画布元素") {
    const zipFiles: { name: string; data: BlobPart }[] = [];
    const used = new Set<string>();
    const uniqueName = (base: string, ext: string) => {
        const safe = safeFileName(base) || "元素";
        let name = `${safe}.${ext}`;
        for (let i = 1; used.has(name); i += 1) name = `${safe}-${i}.${ext}`;
        used.add(name);
        return name;
    };

    await Promise.all(
        nodes.map(async (node) => {
            const title = node.title || node.type;
            const storageKey = node.metadata?.storageKey || "";
            if (storageKey) {
                const blob = storageKey.startsWith("image:") ? await getImageBlob(storageKey) : await getMediaBlob(storageKey);
                if (blob) return void zipFiles.push({ name: uniqueName(title, fileExtension(blob.type, storageKey)), data: blob });
            }
            if (node.type === CanvasNodeType.Text) return void zipFiles.push({ name: uniqueName(title, "txt"), data: node.metadata?.content || node.metadata?.prompt || "" });
            const content = node.metadata?.content;
            if (content && content.startsWith("data:")) {
                const blob = await (await fetch(content)).blob();
                return void zipFiles.push({ name: uniqueName(title, fileExtension(blob.type, storageKey)), data: blob });
            }
            zipFiles.push({ name: uniqueName(title, "json"), data: JSON.stringify(node, null, 2) });
        }),
    );

    const zip = await createZip(zipFiles);
    saveAs(zip, `${safeFileName(fileName)}.zip`);
}

function safeFileName(value: string) {
    return value.replace(/[\\/:*?"<>|]/g, "_");
}

function fileExtension(mimeType: string, storageKey: string) {
    if (mimeType.includes("png")) return "png";
    if (mimeType.includes("jpeg")) return "jpg";
    if (mimeType.includes("webp")) return "webp";
    if (mimeType.includes("gif")) return "gif";
    if (mimeType.includes("mp4")) return "mp4";
    if (mimeType.includes("webm")) return "webm";
    if (mimeType.includes("mpeg") || mimeType.includes("mp3")) return "mp3";
    if (mimeType.includes("wav")) return "wav";
    if (mimeType.includes("ogg")) return "ogg";
    return storageKey.startsWith("image:") ? "png" : "bin";
}
