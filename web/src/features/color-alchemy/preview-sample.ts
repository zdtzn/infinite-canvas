import { extractColorAnalysis } from "./color-engine";

export function sampleFrame(source: HTMLCanvasElement | HTMLImageElement, edge = 168) {
    const width = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
    const height = source instanceof HTMLImageElement ? source.naturalHeight : source.height;
    if (!width || !height) return null;
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, edge / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

export function measurePreview(sample: ImageData) {
    const channels = [new Uint32Array(128), new Uint32Array(128), new Uint32Array(128)];
    let dark = 0,
        bright = 0,
        count = 0;
    const data = sample.data;
    for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 128) continue;
        const r = data[i],
            g = data[i + 1],
            b = data[i + 2];
        channels[0][r >> 1]++;
        channels[1][g >> 1]++;
        channels[2][b >> 1]++;
        if (Math.max(r, g, b) <= 3) dark++;
        if (Math.min(r, g, b) >= 252) bright++;
        count++;
    }
    if (!count) return null;
    const percent = (n: number) => Math.round((n * 1000) / count) / 10;
    const peak = Math.max(1, ...channels.map((values) => Math.max(...values)));
    const paths = channels.map((values) => {
        const points = Array.from(values, (value, i) => `${i} ${(60 - Math.sqrt(value / peak) * 58).toFixed(1)}`);
        return `M0 60 L${points.join(" L")} L127 60 Z`;
    });
    return { paths, dark: percent(dark), bright: percent(bright), analysis: extractColorAnalysis(sample) };
}

export type PreviewStats = ReturnType<typeof measurePreview>;
