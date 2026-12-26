import { PI, step, smooth, lerp, clamp, line, star, dust, mandala, glow, type Layer } from "./imperial-paint";

export function drawArrival(
    { c, w, h }: Layer,
    ms: number,
    seal: HTMLImageElement,
    cx: number,
    cy: number,
    r: number,
    tx: number,
    ty: number,
) {
    c.clearRect(0, 0, w, h);
    const t = ms / 1000;
    const f = step(0, 900, ms);
    dust(c, w, h, t, 0.65);
    mandala(c, cx, cy, r * 0.69, 0.5 * f, Math.sin(f * PI) * 0.78);
    const point = (k: number) => {
        const u = smooth(k);
        return [cx + (tx - cx) * u, cy + (ty - cy) * u + Math.sin(PI * u) * h * 0.18];
    };
    for (let j = 0; j < 39; j++) {
        const a = clamp(f - j * 0.007),
            b = clamp(f - (j + 1) * 0.007);
        if (!a) continue;
        line(c, [point(a), point(b)], "rgba(255,226,148," + (1 - j / 39) * 0.91 + ")", 1.1 + (1 - j / 40) * 1.7);
    }
    const [u, v] = point(f);
    glow(c, u, v, 32 + 50 * (1 - f), 0.8);
    star(c, u, v, 7, 0.9);
    const size = lerp(r * 0.84, 27, smooth(f));
    c.globalAlpha = smooth(step(0, 0.16, f));
    if (seal.complete && seal.naturalWidth) c.drawImage(seal, u - size / 2, v - size / 2, size, size);
    c.globalAlpha = 1;
    return;
}
