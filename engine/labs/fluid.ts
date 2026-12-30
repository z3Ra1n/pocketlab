// 连通器：几根竖直管（截面可以不同）底部用细管连通，里面是同一种液体；每根管上方或通大气，或封着一段气体。
// 每一刻由静液压（同一液体内 p + ρgy 处处相等）、液体总体积不变、各段气体 pV = nRT 联立解出各管液面，
// 不用 AI 写的“液面差”“下降高度”结论。适用：U 形管封闭气体、铸造/压力机这类两容器连通、往开口端注液、加热、注气、关阀门。
import { type LabOut, type Prim, num, fixed, blend, ink, soft, blue, amber } from './common.ts';
import { dependencies } from '../expr.ts';
import type { Num } from '../sim.ts';

export type FluidSpec = {
  rho: Num; patm?: Num; g?: Num;
  // level：初始液面高度（绝对高度，可低于管底，表示液体只在连通细管里）；open：上端通大气；p：封闭气体初压强（省略则按静液压平衡算）
  columns: { id: string; S: Num; bottom?: Num; top: Num; level: Num; open?: boolean; p?: Num; T?: Num; x?: Num }[];
  steps?: { label?: string; duration?: Num; T?: Record<string, Num>; patm?: Num; level?: Record<string, Num>; inject?: string[]; pour?: Record<string, Num>; seal?: string[]; open?: string[] }[];
};

type Col = { id: string; S: number; bot: number; top: number; x: number; given: boolean };
type State = { t: number; y: number[]; p: number[]; nR: number[]; T: number[]; open: boolean[]; V: number; patm: number; label: string };

export function fluid(sp: FluidSpec, vars: Record<string, number>): LabOut {
  const rho = num(sp.rho, vars), g = num(sp.g, vars, vars.g ?? 10);
  const cols: Col[] = sp.columns.map((c, i) => ({ id: c.id, S: num(c.S, vars), bot: num(c.bottom, vars, 0), top: num(c.top, vars), x: c.x !== undefined ? num(c.x, vars) : i, given: c.x !== undefined }));
  const n = cols.length;
  if (n < 2) throw new Error('fluid 至少要两根连通的管（columns）');
  const liquid = (c: Col, y: number) => c.S * Math.max(0, y - c.bot);
  const gasV = (c: Col, y: number) => c.S * (c.top - Math.max(y, c.bot));
  let patm = num(sp.patm, vars, 1e5);
  const y0 = sp.columns.map((c) => num(c.level, vars)), open0 = sp.columns.map((c) => !!c.open), T0 = sp.columns.map((c) => num(c.T, vars, 300));
  y0.forEach((y, i) => { if (y > cols[i].top) throw new Error(`fluid：${cols[i].id} 的初始液面高于管顶`); });
  // 初始压强：开口管为大气压，给了 p 的照写；其余由同一液体内 p + ρgy 相等推出
  const given = sp.columns.map((c, i) => open0[i] ? patm : c.p !== undefined ? num(c.p, vars) : NaN);
  const ref = given.findIndex((p) => Number.isFinite(p));
  if (ref < 0) throw new Error('fluid：至少要有一根管开口（open:true）或写出封闭气体的初压强 p');
  const C0 = given[ref] + rho * g * y0[ref];
  const p0 = given.map((p, i) => Number.isFinite(p) ? p : C0 - rho * g * y0[i]);
  p0.forEach((p, i) => { if (Math.abs(p + rho * g * y0[i] - C0) > 1e-6 * Math.max(C0, 1)) throw new Error(`fluid：初态不平衡，${cols[i].id} 的压强 ${p} Pa 与液面高度对不上（同一液体内 p + ρgy 应相等，按 ${cols[ref].id} 算应为 ${C0 - rho * g * y0[i]} Pa）；初压强可以省略让引擎算`); });
  p0.forEach((p, i) => { if (p <= 0) throw new Error(`fluid：${cols[i].id} 的气体压强算出来不是正数，检查液面高度`); });
  const nR0 = p0.map((p, i) => open0[i] ? 0 : p * gasV(cols[i], y0[i]) / T0[i]);
  const hist: State[] = [{ t: 0, y: y0, p: p0, nR: nR0, T: T0, open: open0, V: cols.reduce((q, c, i) => q + liquid(c, y0[i]), 0), patm, label: '初态' }];
  const marks: { t: number; label: string }[] = [];
  let tNow = 0;
  for (const [k, step] of (sp.steps ?? []).entries()) {
    const D = num(step.duration, vars, 3), N = 60, s0 = hist.at(-1)!;
    const open = s0.open.slice(), nR = s0.nR.slice();
    for (const id of step.seal ?? []) { const i = cols.findIndex((c) => c.id === id); if (i < 0) throw new Error(`fluid 第 ${k + 1} 步 seal 里没有管 ${id}`); if (open[i]) { open[i] = false; nR[i] = s0.patm * gasV(cols[i], s0.y[i]) / s0.T[i]; } }
    for (const id of step.open ?? []) { const i = cols.findIndex((c) => c.id === id); if (i < 0) throw new Error(`fluid 第 ${k + 1} 步 open 里没有管 ${id}`); open[i] = true; nR[i] = 0; }
    const inj = (step.inject ?? []).map((id) => { const i = cols.findIndex((c) => c.id === id); if (i < 0) throw new Error(`fluid 第 ${k + 1} 步 inject 里没有管 ${id}`); if (open[i]) throw new Error(`fluid 第 ${k + 1} 步：${id} 是开口的，不能注气，先 seal`); return i; });
    const lev = Object.entries(step.level ?? {}).map(([id, e]) => { const i = cols.findIndex((c) => c.id === id); if (i < 0) throw new Error(`fluid 第 ${k + 1} 步 level 里没有管 ${id}`); return { i, e }; });
    if (lev.length !== inj.length) throw new Error(`fluid 第 ${k + 1} 步：规定了 ${lev.length} 根管的液面（level），就要有同样多段气体的量随之调整（inject，注气或抽气）；现在 inject 有 ${inj.length} 个`);
    const ownPa = typeof step.patm === 'string' && dependencies(step.patm).names.has('u');   // 写成含进度 u 的式子时按式子，写成数时匀速变到它
    const pa1 = step.patm !== undefined ? num(step.patm, { ...vars, u: 1 }) : s0.patm;
    let prev = { ...s0, open, nR };
    for (let q = 1; q <= N; q++) {
      const u = q / N, pa = ownPa ? num(step.patm, { ...vars, u }) : s0.patm + (pa1 - s0.patm) * u;
      const T = s0.T.map((t0, i) => { const e = step.T?.[cols[i].id]; return e === undefined ? t0 : num(e, { ...vars, u, T0: t0 }); });
      const V = s0.V + Object.entries(step.pour ?? {}).reduce((acc, [, e]) => acc + num(e, { ...vars, u }), 0);
      const target = lev.map(({ i, e }) => num(e, { ...vars, u, y0: s0.y[i] }));
      // 未知量：各管液面 y、基准 C = p + ρgy、注气管的 nR
      const pOf = (i: number, y: number, nRi: number) => open[i] ? pa : nRi * T[i] / gasV(cols[i], y);
      const F = (z: number[]) => {
        const y = z.slice(0, n), C = z[n], nRz = prev.nR.slice(); inj.forEach((i, j) => { nRz[i] = z[n + 1 + j]; });
        const r = y.map((yi, i) => (pOf(i, yi, nRz[i]) + rho * g * yi - C) / C0);
        r.push((cols.reduce((acc, c, i) => acc + liquid(c, y[i]), 0) - V) / Math.max(V, 1e-12));
        lev.forEach(({ i }, j) => r.push((y[i] - target[j]) / Math.max(1e-9, Math.abs(cols[i].top - cols[i].bot))));
        return r;
      };
      const z = [...prev.y, prev.p[0] + rho * g * prev.y[0], ...inj.map((i) => prev.nR[i])];
      const scale = z.map((v) => Math.max(1e-9, Math.abs(v) * 1e-7));
      for (let it = 0; it < 60; it++) {
        const r = F(z), m = z.length; if (Math.max(...r.map(Math.abs)) < 1e-12) break;
        const J = Array.from({ length: m }, () => new Array(m).fill(0));
        for (let c = 0; c < m; c++) { const zz = z.slice(); zz[c] += scale[c]; const rr = F(zz); for (let row = 0; row < m; row++) J[row][c] = (rr[row] - r[row]) / scale[c]; }
        const dz = solveLinear(J, r.map((v) => -v)); if (!dz) throw new Error(`fluid 第 ${k + 1} 步：方程无解（可能规定的液面与气体条件矛盾）`);
        let lam = 1; const norm = (v: number[]) => Math.max(...v.map(Math.abs)), r0 = norm(r);
        for (let back = 0; back < 20; back++) { const zt = z.map((v, c) => v + lam * dz[c]); const ok = zt.slice(0, n).every((y, i) => open[i] || y < cols[i].top) && norm(F(zt)) < r0; if (ok) { zt.forEach((v, c) => { z[c] = v; }); break; } lam /= 2; if (back === 19) zt.forEach((v, c) => { z[c] = v; }); }
      }
      const y = z.slice(0, n), nRn = prev.nR.slice(); inj.forEach((i, j) => { nRn[i] = z[n + 1 + j]; });
      if (Math.max(...F(z).map(Math.abs)) > 1e-8) throw new Error(`fluid 第 ${k + 1} 步：解不出平衡（液体可能溢出管口或气体被压没了）`);
      y.forEach((yi, i) => { if (!open[i] && yi >= cols[i].top - 1e-12) throw new Error(`fluid 第 ${k + 1} 步：${cols[i].id} 里的气体被压没了`); if (open[i] && yi > cols[i].top + 1e-9) throw new Error(`fluid 第 ${k + 1} 步：液体从 ${cols[i].id} 的管口溢出`); });
      const p = y.map((yi, i) => pOf(i, yi, nRn[i]));
      prev = { t: tNow + D * u, y, p, nR: nRn, T, open, V, patm: pa, label: step.label ?? '' };
      hist.push(prev);
    }
    tNow += D; marks.push({ t: tNow, label: step.label ?? `第${k + 1}步结束` });
  }
  const Ttot = tNow || 1, at = (t: number) => blend(hist, t);
  const width = Math.max(...cols.map((c) => Math.sqrt(c.S))), xs = layout(cols, width);
  const yMin = Math.min(...cols.map((c) => c.bot), ...hist.flatMap((h) => h.y)), yMax = Math.max(...cols.map((c) => c.top));
  const tubeY = yMin - (yMax - yMin) * .06;
  const frame = (t: number) => {
    const s = at(t), draw: Prim[] = [], vals: Record<string, number> = { patm: s.patm };
    const halfW = (c: Col) => Math.max(width * .12, Math.sqrt(c.S) * .5);
    // 连通细管
    draw.push({ k: 'line', p: [[xs[0], tubeY], [xs[n - 1], tubeY]], c: '#9aa7ad', w: 6 });
    cols.forEach((c, i) => {
      const x = xs[i], w = halfW(c), y = s.y[i];
      draw.push({ k: 'line', p: [[x, tubeY], [x, c.bot]], c: '#9aa7ad', w: 6 });
      if (y > c.bot) draw.push({ k: 'rect', x0: x - w, x1: x + w, y0: c.bot, y1: Math.min(y, c.top), fill: '#8fa3ad' });
      if (!s.open[i]) draw.push({ k: 'rect', x0: x - w, x1: x + w, y0: Math.max(y, c.bot), y1: c.top, fill: 'rgba(28,95,196,.12)' });
      draw.push({ k: 'line', p: s.open[i] ? [[x - w, c.top], [x - w, c.bot], [x + w, c.bot], [x + w, c.top]] : [[x - w, c.top], [x - w, c.bot], [x + w, c.bot], [x + w, c.top], [x - w, c.top]], c: ink, w: 3 });
      draw.push({ k: 'line', p: [[x - w * 1.25, y], [x + w * 1.25, y]], c: blue, w: 1.5, dash: [4, 3] });
      draw.push({ k: 'text', at: [x, c.top + (yMax - yMin) * .05], s: c.id, c: ink, size: 14, bold: true });
      draw.push({ k: 'text', at: [x, Math.max(y, c.bot) + (c.top - Math.max(y, c.bot)) / 2], s: s.open[i] ? '通大气' : `p = ${pv(s.p[i])}`, c: s.open[i] ? soft : ink, size: 12 });
      Object.assign(vals, { [`p_${c.id}`]: s.p[i], [`y_${c.id}`]: y, [`h_${c.id}`]: Math.max(0, y - c.bot), [`dy_${c.id}`]: y - hist[0].y[i], [`V_${c.id}`]: s.open[i] ? 0 : gasV(c, y), [`T_${c.id}`]: s.T[i], [`L_${c.id}`]: s.open[i] ? 0 : c.top - Math.max(y, c.bot) });
    });
    // 两管液面差（第一根减其余）
    for (let i = 1; i < n; i++) vals[`dh_${cols[0].id}_${cols[i].id}`] = s.y[0] - s.y[i];
    vals.Vliquid = s.V;
    if (s.label) draw.push({ k: 'text', at: [xs[0] - width, yMax + (yMax - yMin) * .12], s: s.label, c: amber, size: 13, align: 'left', bold: true });
    return { draw, vals };
  };
  const pad = width * 1.2, span = yMax - tubeY;
  return { name: '连通器', T: Ttot, view: [xs[0] - pad, tubeY - span * .08, xs[n - 1] + pad, yMax + span * .2], frame, marks, flat: true };
}

function layout(cols: Col[], width: number) {
  if (cols.every((c) => c.given))   // 都写了 x 就照写；否则按宽度排开
    return cols.map((c) => c.x);
  const out: number[] = []; let x = 0;
  cols.forEach((c, i) => { const w = Math.max(width * .12, Math.sqrt(c.S) * .5); if (i) x += w + width * .5; out.push(x); x += w; });
  return out;
}
const pv = (p: number) => p >= 1e4 ? `${(p / 1e5).toFixed(3).replace(/0+$/, '').replace(/\.$/, '')}×10⁵ Pa` : `${fixed(p, 2)} Pa`;
function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-300) return null; [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}
