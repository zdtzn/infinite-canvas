import { normalizeMediaFile } from "./canvas/media-file";

export function getClipboardImageFiles(data: DataTransfer | null | undefined): File[] {
    if (!data) return [];
    const images: File[] = [];
    for (const item of Array.from(data.items || [])) {
        const file = item.getAsFile();
        if (!file) continue;
        const image = normalizeMediaFile(file);
        if (image.type.startsWith("image/")) images.push(image);
        else if ((!image.type || image.type === "application/octet-stream") && item.type.startsWith("image/")) {
            images.push(new File([file], file.name, { type: item.type, lastModified: file.lastModified }));
        }
    }
    if (images.length) return images;
    return Array.from(data.files || []).map(normalizeMediaFile).filter((file) => file.type.startsWith("image/"));
}
