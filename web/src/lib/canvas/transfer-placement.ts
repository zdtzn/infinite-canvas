import { MIN_CANVAS_SCALE, type Position, type ViewportTransform } from "@/types/canvas";

type Size = { width: number; height: number };
type Box = Size & { position: Position };

// The desktop layers panel slides in after navigation. Its border takes one extra pixel.
export function canvasTransferWidth(screenWidth: number, panel: { panelOpen: boolean; width: number }) {
    return panel.panelOpen && screenWidth >= 768 ? screenWidth - panel.width - 1 : screenWidth;
}

// Prefer the source of an edited version. Other transfers use the work at the focus point.
export function transferPlacement(view: Size, camera: ViewportTransform, nodes: Box[], size: Size, source?: Box) {
    const { width, height } = size;
    const portrait = view.width < 720;
    const gap = portrait ? 88 : 56;
    const x = (view.width / 2 - camera.x) / camera.k;
    const y = (view.height / 2 - camera.y) / camera.k;
    const center = nodes.length ? { x: x - width / 2, y: y - height / 2 } : { x: -width / 2, y: -height / 2 };
    const overlaps = (p: Position, n: Box) =>
        p.x < n.position.x + n.width + 24 && p.x + width + 24 > n.position.x &&
        p.y < n.position.y + n.height + 24 && p.y + height + 24 > n.position.y;
    const anchor = source ?? nodes.findLast(n => overlaps(center, n));
    let position = center;
    if (anchor) {
        const right = { x: anchor.position.x + anchor.width + gap, y: anchor.position.y + (anchor.height - height) / 2 };
        const below = { x: anchor.position.x + (anchor.width - width) / 2, y: anchor.position.y + anchor.height + gap };
        const choices = portrait ? [below, right] : [right, below];
        choices.push({ ...right, x: anchor.position.x - gap - width }, { ...below, y: anchor.position.y - gap - height });
        position = choices.find(p => !nodes.some(node => overlaps(p, node))) || {
            x: nodes.reduce((edge, node) => Math.max(edge, node.position.x + node.width), right.x) + gap, y: center.y,
        };
    }

    const top = 120, bottom = view.width < 1032 ? 155 : 88;
    const room = Math.max(80, view.height - top - bottom);
    const scale = (w: number, h: number) => Math.max(MIN_CANVAS_SCALE, Math.min(1, (view.width - 44) / w, room / h));
    let k = scale(width, height);
    let cx = position.x + width / 2, cy = position.y + height / 2;
    if (anchor) {
        const left = Math.min(position.x, anchor.position.x);
        const up = Math.min(position.y, anchor.position.y);
        const w = Math.max(position.x + width, anchor.position.x + anchor.width) - left;
        const h = Math.max(position.y + height, anchor.position.y + anchor.height) - up;
        const both = scale(w, h);
        if (both >= k * 0.4) {
            k = both;
            cx = left + w / 2;
            cy = up + h / 2;
        }
    }
    return { position, viewport: { x: view.width / 2 - cx * k, y: top + room / 2 - cy * k, k } };
}
