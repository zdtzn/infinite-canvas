import type { GeneratedImage } from "@/services/image-generation-runtime";
import type { UploadedImage } from "@/services/image-storage";

// A job file can already be durable when copying it into the user's library fails.
// Keep each original and settle the other images independently.
export async function saveResultAsset(image: GeneratedImage, upload: () => Promise<UploadedImage>): Promise<GeneratedImage> {
    if (image.persisted === false || image.storageKey) return image;
    try {
        const { url, ...asset } = await upload();
        return { ...image, ...asset, dataUrl: url, assetSave: undefined, archiveError: undefined };
    } catch {
        return { ...image, assetSave: "failed" };
    }
}
