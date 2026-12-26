// The timelines share a seeded sky. Canvas pixels are bounded independently of screen DPR.
const compact = () => innerWidth <= 760;
const PI = Math.PI,
    T = PI * 2,
    clamp = (t: number) => Math.max(0, Math.min(1, t)),
    lerp = (a: number, b: number, t: number) => a + (b - a) * t,
    step = (a: number, b: number, t: number) => clamp((t - a) / (b - a)),
    smooth = (t: number) => t * t * (3 - 2 * t),
    cubic = (t: number) => 1 - (1 - t) ** 3;
function generator(seed: number) {
    return () => {
        seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
        return seed / 4294967296;
    };
}
const rand = generator(2906);
const seeds = Array.from({ length: 260 }, () => [rand(), rand(), rand(), rand(), rand()]);
function makeLayer(el: HTMLCanvasElement, ratio = 1.7) {
    const w = el.clientWidth,
        h = el.clientHeight,
        dpr = Math.min(devicePixelRatio || 1, ratio, Math.sqrt(2400000 / Math.max(w * h, 1)));
    if (!(w && h)) return null;
    const pw = Math.round(w * dpr),
        ph = Math.round(h * dpr);
    if (el.width !== pw || el.height !== ph) {
        el.width = pw;
        el.height = ph;
    }
    const c = el.getContext("2d");
    if (!c) return null;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    return { c, w, h };
}
function line(c: CanvasRenderingContext2D, pts: number[][], col: string, width = 1) {
    c.beginPath();
    c.lineWidth = width;
    c.strokeStyle = col;
    pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
    c.stroke();
}
function ring(
    c: CanvasRenderingContext2D,
    x: number,
    y: number,
    rx: number,
    ry: number,
    a: number,
    col: string,
    stroke = 1,
    from = 0,
    end = T,
) {
    if (rx <= 0 || ry <= 0) return;
    c.strokeStyle = col;
    c.lineWidth = stroke;
    c.beginPath();
    c.ellipse(x, y, rx, ry, a, from, end);
    c.stroke();
}
function glow(c: CanvasRenderingContext2D, x: number, y: number, r: number, alpha = 1, warm = true) {
    if (r <= 0 || alpha <= 0) return;
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, warm ? "rgba(255,247,204," + alpha + ")" : "rgba(210,244,255," + alpha + ")");
    g.addColorStop(0.22, warm ? "rgba(255,193,85," + alpha * 0.45 + ")" : "rgba(98,173,255," + alpha * 0.5 + ")");
    g.addColorStop(1, warm ? "rgba(228,124,10,0)" : "rgba(61,94,255,0)");
    c.fillStyle = g;
    c.fillRect(x - r, y - r, 2 * r, 2 * r);
}
function star(c: CanvasRenderingContext2D, x: number, y: number, r: number, alpha = 1) {
    if (alpha < 0.01) return;
    c.save();
    c.translate(x, y);
    c.globalAlpha *= alpha;
    glow(c, 0, 0, 5 * r, 0.7);
    c.fillStyle = "#fff5c8";
    c.beginPath();
    for (let i = 0; i < 8; i++) {
        const a = (T * i) / 8,
            v = (i % 2 ? 0.23 : 1) * r;
        c.lineTo(v * 1.15 * Math.cos(a), v * 1.7 * Math.sin(a));
    }
    c.closePath();
    c.fill();
    c.restore();
}
function diamond(c: CanvasRenderingContext2D, x: number, y: number, r: number, rotation = 0) {
    c.save();
    c.translate(x, y);
    c.rotate(rotation + PI / 4);
    c.strokeRect(-r, -r, 2 * r, 2 * r);
    c.restore();
}
function flare(c: CanvasRenderingContext2D, x: number, y: number, rx: number, alpha = 1) {
    if (alpha < 0.001) return;
    c.save();
    c.translate(x, y);
    c.scale(1, 0.035);
    glow(c, 0, 0, rx, alpha);
    c.restore();
    star(c, x, y, 7 + 10 * alpha, alpha);
}
function dust(c: CanvasRenderingContext2D, w: number, h: number, t: number, power = 1) {
    c.save();
    let max = compact() ? 66 : 150;
    for (let i = 0; i < max; i++) {
        const [a, b, d, e, f] = seeds[i],
            x = a * w + Math.cos(t * 0.8 + e * 6) * d * 7,
            y = ((b - t * (d + 0.2) * 0.016 + 2) % 1) * h;
        const k = power * (0.35 + 0.5 * (0.5 + 0.5 * Math.sin(a * 57 + t * 3)));
        c.globalAlpha = k;
        c.fillStyle = f > 0.6 ? "#c6d9ff" : "#ffe2a3";
        if (i % 13 === 1) star(c, x, y, d * 2 + 1, 0.85);
        else c.fillRect(x, y, d * 1.3 + 0.5, d * 1.6 + 0.5);
    }
    c.restore();
}
function mandala(c: CanvasRenderingContext2D, x: number, y: number, r: number, angle: number, power = 1) {
    c.save();
    c.translate(x, y);
    c.rotate(angle);
    c.globalAlpha *= power;
    for (const [i, a, lw] of [
        [1.09, 0.71, 1],
        [1.13, 0.47, 0.65],
        [1.2, 0.63, 1],
        [1.22, 0.45, 0.65],
        [1.38, 0.2, 0.7],
    ]) {
        ring(c, 0, 0, r * i, r * i, 0, "rgba(250,207,128," + a + ")", lw);
    }
    c.strokeStyle = "#ffe5a77a";
    c.lineWidth = 0.8;
    for (let i = 0; i < 144; i++) {
        const g = (i * T) / 144,
            u = Math.cos(g),
            v = Math.sin(g),
            z = i % 12 === 0 ? 0.125 : i % 3 === 0 ? 0.05 : 0.018;
        line(
            c,
            [
                [u * r * 1.14, v * r * 1.14],
                [u * r * (1.14 + z), v * r * (1.14 + z)],
            ],
            "#ffe8aa8a",
            i % 12 === 0 ? 1.2 : 0.6,
        );
        if (i % 12 === 0) {
            diamond(c, u * r * 1.3, v * r * 1.3, 3.8, g);
            star(c, u * r * 1.3, v * r * 1.3, 2.5, 0.9);
        }
    }
    c.rotate(-angle * 1.72);
    for (let i = 0; i < 6; i++) {
        let a = (i * T) / 6;
        ring(c, 0, 0, r * 1.31, r * 1.31, 0, "#ffe6a480", 1, a, a + 0.58);
        let f = a + 0.61;
        star(c, Math.cos(f) * r * 1.31, Math.sin(f) * r * 1.31, 2, 0.85);
    }
    c.restore();
}

export { PI, T, step, smooth, cubic, lerp, clamp, seeds, compact, makeLayer, line, glow, star, diamond, flare, ring, dust, mandala };
export type Layer = NonNullable<ReturnType<typeof makeLayer>>;

// Stop at a real time limit. Hidden tabs finish immediately and never catch up later.
export function playTimeline(duration: number, draw: (ms: number) => void, done: () => void) {
    const start = performance.now();
    let frame = 0;
    function stop() {
        cancelAnimationFrame(frame);
        document.removeEventListener("visibilitychange", onVisibility);
    }
    function finish() {
        stop();
        done();
    }
    function onVisibility() {
        if (document.hidden) finish();
    }
    function tick(now: number) {
        const elapsed = Math.max(0, now - start);
        if (document.hidden || elapsed >= duration) return finish();
        draw(elapsed);
        frame = requestAnimationFrame(tick);
    }
    document.addEventListener("visibilitychange", onVisibility);
    tick(start);
    return stop;
}
