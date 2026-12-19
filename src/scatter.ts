import type { Channel } from './parser.ts';

// Turbo-ish colour ramp stops (low → high).
const RAMP = ['#3b4cc0', '#4cc9f0', '#a3e635', '#facc15', '#ff7a1a', '#e0245e'];

export interface ScatterInput {
  x: Channel;
  y: Channel;
  z?: Channel;
  from: number;
  to: number;
}

export function drawScatter(canvas: HTMLCanvasElement, { x, y, z, from, to }: ScatterInput) {
  const dpr = devicePixelRatio || 1;
  const W = canvas.clientWidth;
  const H = canvas.clientHeight;
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, W, H);

  const pad = { l: 64, r: 16, t: 24, b: 44 };
  const pw = W - pad.l - pad.r;
  const ph = H - pad.t - pad.b;

  const xr = extent(x.data, from, to);
  const yr = extent(y.data, from, to);
  const zr = z ? extent(z.data, from, to) : null;
  const xt = niceTicks(xr[0], xr[1], Math.max(3, Math.floor(pw / 90)));
  const yt = niceTicks(yr[0], yr[1], Math.max(3, Math.floor(ph / 50)));
  const [x0, x1] = [xt[0], xt[xt.length - 1]];
  const [y0, y1] = [yt[0], yt[yt.length - 1]];
  const sx = (v: number) => pad.l + ((v - x0) / (x1 - x0 || 1)) * pw;
  const sy = (v: number) => pad.t + ph - ((v - y0) / (y1 - y0 || 1)) * ph;

  // grid + axes
  ctx.font = '11px ui-monospace, Menlo, monospace';
  ctx.strokeStyle = '#20242b';
  ctx.fillStyle = '#8a919c';
  ctx.lineWidth = 1;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (const t of xt) {
    const px = Math.round(sx(t)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(px, pad.t);
    ctx.lineTo(px, pad.t + ph);
    ctx.stroke();
    ctx.fillText(fmt(t), px, pad.t + ph + 6);
  }
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (const t of yt) {
    const py = Math.round(sy(t)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(pad.l, py);
    ctx.lineTo(pad.l + pw, py);
    ctx.stroke();
    ctx.fillText(fmt(t), pad.l - 8, py);
  }
  ctx.fillStyle = '#e6e8eb';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(`${x.name}${x.unit ? ` (${x.unit})` : ''}`, pad.l + pw / 2, H - 4);
  ctx.save();
  ctx.translate(14, pad.t + ph / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textBaseline = 'middle';
  ctx.fillText(`${y.name}${y.unit ? ` (${y.unit})` : ''}`, 0, 0);
  ctx.restore();

  // points
  const ramp = RAMP.map(hexToRgb);
  ctx.globalAlpha = 0.7;
  for (let i = from; i <= to; i++) {
    const t = zr && z ? (z.data[i] - zr[0]) / (zr[1] - zr[0] || 1) : -1;
    ctx.fillStyle = t < 0 ? '#ff7a1a' : rampColor(ramp, t);
    ctx.fillRect(sx(x.data[i]) - 1.5, sy(y.data[i]) - 1.5, 3, 3);
  }
  ctx.globalAlpha = 1;

  return {
    zRange: zr,
    gradientCss: `linear-gradient(to top, ${RAMP.join(', ')})`,
  };
}

function extent(a: Float32Array, from: number, to: number): [number, number] {
  let mn = Infinity;
  let mx = -Infinity;
  for (let i = from; i <= to; i++) {
    const v = a[i];
    if (v < mn) mn = v;
    if (v > mx) mx = v;
  }
  if (!isFinite(mn)) return [0, 1];
  if (mn === mx) return [mn - (Math.abs(mn) * 0.1 || 1), mx + (Math.abs(mx) * 0.1 || 1)];
  return [mn, mx];
}

function niceTicks(min: number, max: number, count: number): number[] {
  const span = max - min;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) ?? 10 * mag;
  const start = Math.floor(min / step) * step;
  const out: number[] = [];
  for (let v = start; v <= max + step * 0.999; v += step) out.push(+v.toPrecision(10));
  return out;
}

function fmt(v: number) {
  return String(+v.toPrecision(6));
}

function hexToRgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

function rampColor(ramp: [number, number, number][], t: number): string {
  t = Math.min(1, Math.max(0, t)) * (ramp.length - 1);
  const i = Math.min(ramp.length - 2, Math.floor(t));
  const f = t - i;
  const a = ramp[i];
  const b = ramp[i + 1];
  return `rgb(${a[0] + (b[0] - a[0]) * f | 0},${a[1] + (b[1] - a[1]) * f | 0},${a[2] + (b[2] - a[2]) * f | 0})`;
}
