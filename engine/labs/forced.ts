// 受迫振动与共振：弹簧振子（或单摆小角度）受周期性驱动力，m x'' + c x' + k x = F0 cos(2π f t)。
// 数值积分得到振动过程；另按稳态解析式给出振幅随驱动频率的曲线（共振曲线），都由引擎算，不用 AI 写的结论。
import { type LabOut, type Prim, num, fixed, ink, soft, blue, red, amber } from './common.ts';
import type { Num } from '../sim.ts';

export type ForcedSpec = { m: Num; k?: Num; f0?: Num; c?: Num; F0: Num; f: Num; duration?: Num; x0?: Num; v0?: Num; fmax?: Num };   // f 可含 t（扫频）；给 f0 时 k = m(2πf0)²

export function forced(sp: ForcedSpec, vars: Record<string, number>): LabOut {
  const m = num(sp.m, vars), k = sp.k !== undefined ? num(sp.k, vars) : m * (2 * Math.PI * num(sp.f0, vars, 1)) ** 2, c = num(sp.c, vars, 0), F0 = num(sp.F0, vars);
  if (!(m > 0) || !(k > 0)) throw new Error('受迫振动：m 和 k（或固有频率 f0）要为正');
  const f0 = Math.sqrt(k / m) / (2 * Math.PI), fd = (t: number) => num(sp.f, vars, 0, t);
  const T = num(sp.duration, vars, 20 / Math.max(f0, fd(0), 1e-9));
  const ampAt = (f: number) => { const w = 2 * Math.PI * f; return F0 / Math.hypot(k - m * w * w, c * w); };
  // 驱动力的相位按 ∫f dt 累积，扫频时也连续
  const N = Math.max(4000, Math.ceil(T * Math.max(f0, fd(0), fd(T)) * 200)), h = T / N;
  const xs: number[] = [num(sp.x0, vars)], vs: number[] = [num(sp.v0, vars)], ph: number[] = [0];
  const acc = (x: number, v: number, phase: number) => (F0 * Math.cos(phase) - c * v - k * x) / m;
  for (let i = 0; i < N; i++) {
    const t = i * h, x = xs[i], v = vs[i], p = ph[i], w0 = 2 * Math.PI * fd(t), wm = 2 * Math.PI * fd(t + h / 2), w1 = 2 * Math.PI * fd(t + h);
    const pm = p + wm * h / 2 * 0 + (w0 + wm) / 2 * h / 2, p1 = p + (w0 + 4 * wm + w1) / 6 * h;
    const k1x = v, k1v = acc(x, v, p), k2x = v + k1v * h / 2, k2v = acc(x + k1x * h / 2, v + k1v * h / 2, pm), k3x = v + k2v * h / 2, k3v = acc(x + k2x * h / 2, v + k2v * h / 2, pm), k4x = v + k3v * h, k4v = acc(x + k3x * h, v + k3v * h, p1);
    xs.push(x + h / 6 * (k1x + 2 * k2x + 2 * k3x + k4x)); vs.push(v + h / 6 * (k1v + 2 * k2v + 2 * k3v + k4v)); ph.push(p1);
  }
  const idx = (t: number) => Math.max(0, Math.min(N, Math.round(t / h)));
  // 最近几个周期里实测的振动频率（相邻同向过零的平均间隔）和振幅
  const measured = (t: number) => {
    const i1 = idx(t), win = Math.max(3 / Math.max(fd(t), 1e-9), 3 / f0), i0 = Math.max(0, idx(t - win)); const ups: number[] = []; let A = 0;
    for (let i = i0 + 1; i <= i1; i++) { if (xs[i - 1] < 0 && xs[i] >= 0) ups.push((i - 1 + -xs[i - 1] / (xs[i] - xs[i - 1])) * h); A = Math.max(A, Math.abs(xs[i])); }
    return { f: ups.length >= 2 ? (ups.length - 1) / (ups.at(-1)! - ups[0]) : NaN, A };
  };
  const fTop = num(sp.fmax, vars, 2.5 * Math.max(f0, fd(0))), curve: number[][] = []; for (let i = 0; i <= 200; i++) { const f = fTop * i / 200; curve.push([f, ampAt(f)]); }
  const peak = c > 0 && k / m - c * c / (2 * m * m) > 0 ? Math.sqrt(k / m - c * c / (2 * m * m)) / (2 * Math.PI) : f0;   // 振幅最大的驱动频率（有阻尼时略低于 f0）
  const Amax = Math.max(...curve.map((p) => p[1]).filter(Number.isFinite), ...xs.map(Math.abs)) || 1;
  const frame = (t: number) => {
    const i = idx(t), x = xs[i], f = fd(t), me = measured(t), draw: Prim[] = [], vals: Record<string, number> = { f0, f, x, v: vs[i], A_steady: ampAt(f), A: me.A, fx: me.f, fpeak: peak, k, m, c, F: F0 * Math.cos(ph[i]) };
    const sc = 1 / Amax;   // 左边：振子；右边：共振曲线
    draw.push({ k: 'line', p: [[-2.2, -1.3], [-2.2, 1.3]], c: ink, w: 3 });
    const coils: number[][] = []; for (let q = 0; q <= 24; q++) coils.push([-2.2 + (1.6 + x * sc * .5) * q / 24, q % 2 ? .12 : -.12]);
    draw.push({ k: 'line', p: coils, c: soft, w: 1.6 }, { k: 'rect', x0: -0.6 + x * sc * .5, x1: -0.2 + x * sc * .5, y0: -.25, y1: .25, fill: '#c4a877', c: ink, w: 1.5 });
    draw.push({ k: 'text', at: [-1.2, -1.1], s: `驱动 f = ${fixed(f, 3)} Hz　固有 f₀ = ${fixed(f0, 3)} Hz`, c: ink, size: 13 });
    const gx = (fq: number) => 0.4 + 2.4 * fq / fTop, gy = (A: number) => -1.1 + 2.2 * A / Amax;
    draw.push({ k: 'line', p: [[gx(0), gy(0)], [gx(fTop), gy(0)]], c: soft, w: 1 }, { k: 'line', p: [[gx(0), gy(0)], [gx(0), gy(Amax)]], c: soft, w: 1 });
    draw.push({ k: 'line', p: curve.filter((p) => Number.isFinite(p[1]) && p[1] <= Amax * 1.01).map((p) => [gx(p[0]), gy(p[1])]), c: blue, w: 2.2 });
    draw.push({ k: 'line', p: [[gx(f0), gy(0)], [gx(f0), gy(Amax)]], c: amber, w: 1, dash: [4, 3] }, { k: 'text', at: [gx(f0), gy(0) - .12], s: 'f₀', c: amber, size: 12 });
    if (Number.isFinite(ampAt(f)) && ampAt(f) <= Amax * 1.01) draw.push({ k: 'circle', at: [gx(f), gy(ampAt(f))], rp: 6, fill: red, c: ink });
    draw.push({ k: 'text', at: [gx(fTop / 2), gy(Amax) + .12], s: '振幅–驱动频率（共振曲线）', c: ink, size: 12 });
    return { draw, vals };
  };
  const marks = [{ t: T, label: '结束' }];
  return { name: '受迫振动', T, view: [-2.5, -1.5, 3, 1.5], frame, marks, flat: true, plot: { x: 't', y: 'x', pts: Array.from({ length: 401 }, (_, q) => { const t = T * q / 400; return [t, xs[idx(t)], t] as [number, number, number]; }) } };
}
