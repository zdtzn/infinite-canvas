type Size = { width: number; height: number };

// Only used on a blank canvas. The composer stays at screen scale, regardless of zoom.
export function firstConfigView(view: Size, node: Size, center: { x: number; y: number }, compact = view.width < 640) {
    const toolbar = view.width < 1032 ? 160 : 84;
    const panel = compact ? 200 : 284;
    const top = 120;
    const bottom = view.height - toolbar - panel;
    const k = Math.max(0.65, Math.min(1, (view.width - 24) / node.width, (bottom - top) / node.height));
    const y = Math.min(view.height / 2, Math.max(top + node.height * k / 2, (top + bottom) / 2));
    return { x: view.width / 2 - center.x * k, y: y - center.y * k, k };
}
