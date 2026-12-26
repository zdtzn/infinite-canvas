import { PI, T, clamp, step, smooth, cubic, compact, seeds, line, ring, glow, diamond, star, dust, flare, mandala, type Layer } from "./imperial-paint";

const realms = ["斗之气", "斗者", "斗师", "大斗师", "斗灵", "斗王", "斗皇", "斗宗", "斗尊", "半圣", "斗圣"];
function pathOrbit(c: CanvasRenderingContext2D, w: number, h: number, cx: number, cy: number, t: number, compactMode: boolean, still: boolean) {
    const y0 = h * (compactMode ? 0.42 : 0.48),
        rx = Math.min(w * (cx < w * 0.4 ? 0.215 : compactMode ? 0.418 : 0.376), h * 0.89),
        ry = h * (compactMode ? 0.343 : 0.417),
        stepA = compactMode ? 0.42 : 0.426;
    const xy = (a: number, rr = 1) => [cx + Math.sin(a) * rx * rr, y0 - Math.cos(a) * ry * rr];
    c.save();
    for (const [i, col] of [
        [1.06, "#eabb6a3d"],
        [1.028, "#fff1c43a"],
        [1, "#ffc476a3"],
        [0.985, "#ffe6b341"],
    ] as const) {
        ring(c, cx, y0, rx * i, ry * i, 0, col, 0.8, -PI / 2 - 2.35, -PI / 2 + 2.35);
    }
    for (let j = -75; j <= 75; j++) {
        const a = j * 0.03;
        line(c, [xy(a, 1.028), xy(a, j % 5 === 0 ? 1.061 : 1.04)], j % 5 === 0 ? "#ffe3a46a" : "#ffdf9c45", 0.85);
    }
    c.restore();
    c.textAlign = "center";
    c.textBaseline = "middle";
    const launch = step(620, 1430, t);
    for (let i = 0; i < 11; i++) {
        const a = (i - 5) * stepA,
            [x, y] = xy(a),
            k = still ? 1 : smooth(step(30 + i * 72, 225 + i * 72, t));
        if (!k) continue;
        const beat = still ? 0 : Math.sin(PI * step(130 + i * 72, 780 + i * 72, t));
        c.save();
        c.globalAlpha = k;
        const size = compactMode ? 3 : 4.6;
        glow(c, x, y, 26 + 30 * beat, 0.52);
        ring(c, x, y, size * 2.1, size * 2.1, 0, "#f5c57899", 0.95);
        c.strokeStyle = "#fdd994";
        diamond(c, x, y, size * 1.24);
        star(c, x, y, size + beat * 5, 1);
        if (cx > w * 0.4 && (!compactMode || h > 460)) {
            const sign = i === 5 && compactMode ? 1 : -1;
            const ty = y + sign * (compactMode ? 17 : 22),
                aw = compactMode ? 38 : 54;
            c.save();
            c.translate(x, ty);
            c.scale(1, compactMode ? 0.55 : 0.44);
            const g = c.createRadialGradient(0, 0, 1, 0, 0, aw * 0.76);
            g.addColorStop(0, "#060813ed");
            g.addColorStop(0.5, "#050811a6");
            g.addColorStop(1, "#06081300");
            c.fillStyle = g;
            c.fillRect(-aw, -aw, aw * 2, aw * 2);
            c.restore();
            c.fillStyle = "#f7e3bb";
            c.shadowColor = "#000";
            c.shadowBlur = 5;
            c.font = "600 " + (compactMode ? 11 : 14) + 'px "Songti SC","STSong",serif';
            c.fillText(realms[i], x, ty);
            c.shadowBlur = 0;
        }
        c.restore();
        if (launch > 0 && t < 1640) {
            const s = step(550 + i * 40, 1420 + i * 19, t);
            if (s <= 0 || s >= 1) continue;
            const xy2 = (f: number) => {
                const d = Math.hypot(x - cx, y - cy),
                    phi = Math.atan2(y - cy, x - cx),
                    g = phi + 1.23 * Math.pow(f, 1.7);
                return [cx + Math.cos(g) * d * (1 - f * f), cy + Math.sin(g) * d * (1 - f * f)];
            };
            for (let q = 1; q <= 22; q++) {
                const f = clamp(s - (q - 1) * 0.014),
                    j = clamp(f - 0.014);
                if (f > 0) line(c, [xy2(j), xy2(f)], "rgba(255,221,148," + (1 - q / 23) * 0.88 + ")", 0.4 + (1 - q / 23) * 1.6);
            }
            const [xx, yy] = xy2(s);
            star(c, xx, yy, 5, 0.92);
            glow(c, xx, yy, 26, 0.85);
        }
    }
}
function coronation(c: CanvasRenderingContext2D, w: number, h: number, x: number, y: number, r: number, t: number) {
    if (t < 200 || t >= 2780) return;
    const a = step(180, 2780, t),
        b = step(720, 2220, t),
        s = Math.sin(a * PI),
        u = cubic(b),
        intensity = s ** 1.35;
    c.save();
    c.globalCompositeOperation = "lighter";
    // Project a set of orbits crossing the throne. Depth controls line width and light.
    const cx = x,
        cy = y + 0.46 * r,
        base = Math.min(w * 0.42, h * 0.65),
        tilt = 0.4 + 0.45 * Math.sin(Math.PI * a);
    const size = base * (0.44 + 0.38 * u + 0.24 * Math.cos(T * a));
    for (let j = 0; j < 3; j++) {
        let last: number[] | undefined;
        const roll = (j - 1) * (0.34 - 0.22 * u) + 0.09 * Math.sin(j * 2 + 4 * a);
        for (let n = 0; n <= 100; n++) {
            const phase = (n * T) / 100 + (j * T) / 3 + (j === 1 ? 1 : -1) * (0.3 + u * 3.1);
            const R = size * (0.95 - 0.1 * j),
                px = R * Math.sin(phase),
                py = R * Math.cos(phase) * Math.sin(tilt * 0.48),
                z = Math.cos(phase) * Math.cos(tilt * 0.48),
                projection = 1 / (1 - 0.19 * z);
            const A = [cx + projection * (px * Math.cos(roll) - py * Math.sin(roll)), cy + projection * (px * Math.sin(roll) + py * Math.cos(roll))];
            if (last) {
                const alpha = intensity * (0.16 + 0.32 * (n / 100) ** 4) * (0.74 + 0.25 * z);
                line(c, [last, A], "rgba(249,201,109," + alpha + ")", 0.6 + (z + 1) * 0.46);
            }
            if (n === 100) star(c, A[0], A[1], 5 * projection, intensity * 0.87);
            last = A;
        }
    }
    const reach = Math.min(w * 0.55, h * 0.82);
    for (let i = 0; i < 40; i++) {
        const [f, d, k, b, a] = seeds[i],
            ang = ((i + f) * T) / 40 + t * 0.0001,
            alpha = 0.043 * intensity * (0.5 + 1.4 * b);
        const len = (0.46 + k * 0.78) * reach;
        c.save();
        c.translate(x, y);
        c.rotate(ang);
        const grad = c.createLinearGradient(0, 0, len, 0);
        grad.addColorStop(0, "rgba(255,226,154," + alpha * 2.7 + ")");
        grad.addColorStop(1, "rgba(228,138,52,0)");
        c.fillStyle = grad;
        c.beginPath();
        c.moveTo(0, 0);
        c.lineTo(len, 12 + d * 64);
        c.lineTo(len, 0);
        c.fill();
        c.restore();
    }
    const crest = step(480, 1820, t),
        mid = Math.sin(PI * crest),
        level = y + 0.72 * r;
    c.globalAlpha = mid * 0.68;
    for (let i = 0; i < 5; i++) {
        const v = (i + 1) / 6,
            width = r * (0.5 + v) * (1 - 0.42 * crest);
        ring(c, x, level + i * 6, width, width * 0.2, 0, "#ecc88898", 0.85);
        const angle = 5.4 * crest + i * 2.4;
        star(c, x + Math.cos(angle) * width, level + i * 6 + Math.sin(angle) * width * 0.2, 3, 0.95);
    }
    c.restore();
}

export type CoronationStage = {
    sky: Layer;
    lightLayer: Layer;
    eclipse: HTMLElement;
    title: HTMLElement;
    emblem: HTMLElement;
    cx: number;
    cy: number;
    r: number;
};
export function drawCoronation(stage: CoronationStage, ms: number, final = false) {
    const {
        sky: { c, w, h },
        lightLayer: { c: front },
        cx,
        cy,
        r,
        eclipse,
        title,
        emblem,
    } = stage;
    c.clearRect(0, 0, w, h);
    front.clearRect(0, 0, w, h);
    const t = ms / 1000,
        small = compact();
    const light = final ? 1 : smooth(step(990, 2110, ms)),
        show = final ? 1 : smooth(step(1250, 1810, ms)),
        text = final ? 1 : cubic(step(1890, 2680, ms));
    eclipse.style.opacity = String((1 - light) * 0.88);
    emblem.style.opacity = String(show);
    title.style.opacity = String(text);
    title.style.transform = "translateY(" + (1 - text) * 16 + "px)";
    dust(c, w, h, t, 0.95);
    c.save();
    c.globalAlpha = final ? 1 : step(0, 400, ms);
    pathOrbit(c, w, h, cx, cy, ms, small, final);
    c.restore();
    const radius = r * 0.94;
    c.save();
    const theme = c.createRadialGradient(cx, cy, r * 0.3, cx, cy, r * 1.54);
    theme.addColorStop(0, "#050812fe");
    theme.addColorStop(0.37, "#080c16dc");
    theme.addColorStop(0.64, "#10142476");
    theme.addColorStop(1, "#080c1600");
    c.fillStyle = theme;
    c.fillRect(cx - 1.55 * r, cy - 1.55 * r, 3.1 * r, 3.1 * r);
    c.restore();
    mandala(c, cx, cy, radius, (final ? 1 : cubic(step(0, 3200, ms))) * 1.45, final ? 0.94 : 0.12 + 0.82 * smooth(step(0, 1350, ms)));
    if (final) {
        glow(c, cx, cy, r * 1.31, 0.24);
        return;
    }
    coronation(c, w, h, cx, cy, r, ms);
    const burst = step(1390, 2700, ms),
        force = Math.sin(PI * step(740, 2120, ms));
    c.save();
    c.globalCompositeOperation = "lighter";
    if (ms < 1810) {
        const a = smooth(step(0, 1370, ms));
        ring(c, cx, cy, r * (1.07 - 0.69 * a), r * (1.07 - 0.69 * a), 0, "rgba(247,183,68," + Math.sin(a * PI) + ")", 2.2);
        glow(c, cx, cy, r * 0.95, force * 0.78);
        for (let i = 0; i < (small ? 65 : 128); i++) {
            const [x, y, d, f, g] = seeds[i],
                p = step(10 + 960 * y, 1420 + 180 * g, ms);
            if (p <= 0 || p >= 1) continue;
            const ang = x * T + 2.8 * p,
                dist = (1 - p) * (1 - p) * (r * 3 + w * 0.32),
                X = cx + Math.cos(ang) * dist,
                Y = cy + Math.sin(ang) * dist * 0.8;
            c.fillStyle = i % 4 ? "#ffcb76" : "#d1e5ff";
            c.globalAlpha = Math.sin(p * PI);
            c.fillRect(X, Y, 1 + 2 * d, 1 + 2 * d);
        }
    }
    c.restore();
    if (burst > 0 && burst < 1) {
        c.save();
        c.globalCompositeOperation = "lighter";
        c.globalAlpha = (1 - burst) * 0.72;
        for (let j = 0; j < 3; j++) {
            let s = cubic(step(j * 0.075, 1, burst)),
                rx = r * 0.36 + s * Math.max(w * 0.7, h * 0.79);
            const ry = rx * (j === 2 ? 0.48 : 0.77);
            ring(c, cx, cy, rx, ry, 0, "#f5b866e8", j === 0 ? 2 : 1);
            ring(c, cx, cy, rx * 0.985, ry * 0.985, 0, "#f3dcae99", 1);
            ring(c, cx, cy, rx * 0.994, ry * 0.994, 0, "#f5b86632", 9);
        }
        for (let i = 0; i < (small ? 89 : 220); i++) {
            const [x, y, d, f, g] = seeds[i],
                ang = x * T,
                len = r * 0.34 + (0.34 + y) * Math.min(w, h) * cubic(burst),
                z = len * (1 - 0.2 * (1 - burst) * f),
                uy = Math.sin(ang) * 0.72,
                ux = Math.cos(ang);
            line(
                c,
                [
                    [cx + z * ux, cy + z * uy],
                    [cx + len * ux, cy + len * uy],
                ],
                i % 5 ? "#ffc26d" : "#a9dcff",
                0.5 + d * 1.7,
            );
        }
        c.restore();
    }
    flare(front, cx, cy, w * 0.48, force ** 3 * 0.92);
    if (ms > 1600 && ms < 2870) {
        const k = step(1600, 2870, ms),
            pos = -Math.PI / 2 + T * cubic(k);
        star(front, cx + Math.cos(pos) * radius * 1.13, cy + Math.sin(pos) * radius * 1.13, 9, Math.sin(PI * k));
    }
    const cross = step(1990, 2780, ms);
    if (cross > 0 && cross < 1) flare(front, cx + (cross - 0.5) * r * 2, h * 0.622, 110, Math.sin(cross * PI) * 0.78);
}
