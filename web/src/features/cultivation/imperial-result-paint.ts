import { PI, T, step, cubic, lerp, smooth, mandala, glow, line, ring, star, seeds, type Layer } from "./imperial-paint";

export function drawResult({ c, w, h }: Layer, ms: number, end: number, count: number, subtle: boolean, aspectRatio?: number) {
    c.clearRect(0, 0, w, h);
    c.globalAlpha = 1;
    c.globalCompositeOperation = "source-over";
    const x = w / 2,
        y = h * 0.5,
        r = Math.min(w * 0.32, h * 0.325, 215),
        p = ms / end,
        a = ms / 1000;
    if (aspectRatio) {
        const glowPower = Math.sin(Math.PI * Math.pow(p, 0.68)),
            hh = Math.min(w / aspectRatio, h),
            ww = hh * aspectRatio;
        if (!(ww && hh)) return;
        c.globalAlpha = glowPower;
        c.globalCompositeOperation = "lighter";
        const x0 = x - ww / 2 + 3,
            y0 = y - hh / 2 + 3;
        for (const dx of [-1, 1])
            for (const dy of [-1, 1]) {
                const u = dx === 1 ? x0 : 2 * x - x0,
                    v = dy === 1 ? y0 : 2 * y - y0,
                    f = cubic(p);
                line(
                    c,
                    [
                        [u + dx * (ww / 2 - 3) * f, v],
                        [u, v],
                        [u, v + dy * (hh / 2 - 3) * f],
                    ],
                    "#ffd28a",
                    2,
                );
                star(c, u + dx * (ww / 2 - 3) * f, v, 6, 0.9);
                star(c, u, v + dy * (hh / 2 - 3) * f, 5, 0.9);
            }
        return;
    }

    if (subtle) {
        glow(c, x, y, r * 1.2, Math.max(0, 0.42 * (1 - p)));
        const orbit = r * 1.06;
        c.globalAlpha = smooth(p);
        ring(c, x, y, orbit, orbit, 0, "#edc88054", 1);
        ring(c, x, y, orbit, orbit, 0, "#ffe2a5b0", 1.3, -0.95, 0);
        star(c, x + orbit, y, 4);
        star(c, x - orbit, y, 2.8, 0.65);
        return;
    }
    const arrival = cubic(step(0, 520, ms));
    c.globalAlpha = 0.22 + 0.78 * arrival;
    mandala(c, x, y, r * (0.75 + 0.17 * arrival), a * 0.29, 0.88);
    c.globalCompositeOperation = "lighter";
    for (let i = 0; i < 3; i++) {
        const tilt = (i * PI) / 3 + a * 0.14;
        ring(c, x, y, r * 1.35, r * 0.69, tilt, "#ffd99968", 0.9);
        const u = (i * T) / 3 + a * 1.72,
            dx = Math.cos(u) * r * 1.35,
            dy = Math.sin(u) * r * 0.69;
        star(c, x + dx * Math.cos(tilt) - dy * Math.sin(tilt), y + dx * Math.sin(tilt) + dy * Math.cos(tilt), 3);
    }
    for (let i = 0; i < count; i++) {
        const u = (i * T) / count + a * 0.33 - PI / 2;
        const f = smooth(step(0, 690, ms));
        const dx = lerp(-x - 20, r * 1.06 * Math.cos(u), f),
            dy = lerp((h * (i + 1)) / (count + 1) - y, 1.06 * r * Math.sin(u), f);
        glow(c, x + dx, y + dy, 34, 0.65);
        star(c, x + dx, y + dy, 6);
    }
    const strength = 1 - step(0.58, 1, p);
    const particles = w < 380 ? 32 : 65;
    for (let i = 0; i < particles; i++) {
        const [b, , k, e] = seeds[i],
            u = T * b + a * 0.32,
            q = (k + a * 0.15) % 1,
            s = r * (1.04 + q * 0.7);
        c.globalAlpha = (1 - q) * strength;
        c.fillStyle = i % 4 ? "#ffd499" : "#9fcaff";
        c.fillRect(x + s * Math.cos(u), y + s * Math.sin(u), 1 + e * 1.3, 1 + e * 1.3);
    }
}
