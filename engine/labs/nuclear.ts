// 原子核：放射性衰变（含衰变链）、核反应方程的质量数/电荷数守恒、质量亏损放出的能量。
// 衰变按 N = N0·(1/2)^(t/T½) 解析计算（衰变链按贝特曼公式逐级算）；点阵里每个原子的衰变时刻按指数分布的分位数分配，
// 任一时刻还没衰变的点数正好等于理论值（取整）。核反应左右两边 A、Z 不守恒时报错，告诉 AI 哪边对不上。
import { type LabOut, type NuclidePart, type Prim, num, fixed, ink, soft, red, blue, amber, green, violet } from './common.ts';
import type { Num } from '../sim.ts';

type Nuc = [string, number, number];   // [符号, 质量数 A, 电荷数 Z]
export type NuclearSpec = {
  duration?: Num; dots?: number;
  species?: { id: string; N0?: Num; m0?: Num; half?: Num; to?: string; A?: number; Z?: number }[];   // half 省略表示稳定；to 是衰变产物（衰变链）
  reaction?: { left: Nuc[]; right: Nuc[]; masses?: Record<string, Num>; unit?: 'u' | 'kg' };      // masses 按符号给静质量；u 时 1 u = 931.5 MeV
};
const COLORS = [blue, red, green, amber, violet, '#3d7fb8'];
const LN2 = Math.LN2;

/** 衰变链：开头有 1 份，过 t 时间后每一级各剩多少。
 *  第 n 级 = λ₀…λₙ₋₁·(−1)ⁿ·f[λ₀,…,λₙ]，f(x)=e^(−xt) 的差商；几个 λ 很接近（或相等）时差商改用级数，快慢差多少个数量级都算得准 */
function decayed(L: number[], t: number): number[] {
  const divided = (z: number[]): number => {   // z 从小到大
    const n = z.length - 1; if (!n) return Math.exp(-z[0]);
    if (z[n] - z[0] > 1) return (divided(z.slice(1)) - divided(z.slice(0, n))) / (z[n] - z[0]);
    const c = z[0], x = z.map((v) => v - c); let h = Array(n + 1).fill(1) as number[], f = 1; for (let k = 1; k <= n; k++) f *= -1 / k;
    let sum = f; for (let k = 1; k <= 30; k++) { h = h.map((v, i) => v * x[i]); for (let i = 1; i <= n; i++) h[i] += h[i - 1]; f *= -1 / (n + k); sum += f * h[n]; }
    return Math.exp(-c) * sum;
  };
  return L.map((_, n) => Math.max(0, L.slice(0, n).reduce((p, x) => -p * x * t, 1) * divided(L.slice(0, n + 1).map((x) => x * t).sort((a, b) => a - b))));
}
export function nuclear(sp: NuclearSpec, vars: Record<string, number>): LabOut {
  const S = (sp.species ?? []).map((s) => ({ id: s.id, N0: num(s.N0, vars, 0), m0: s.m0 === undefined ? undefined : num(s.m0, vars), half: s.half === undefined ? Infinity : num(s.half, vars), to: s.to, A: s.A, Z: s.Z }));
  for (const s of S) { if (!(s.half > 0)) throw new Error(`原子核：${s.id} 的半衰期必须大于 0`); if (s.to && !S.some((x) => x.id === s.to)) throw new Error(`原子核：${s.id} 的衰变产物 ${s.to} 不在 species 里`); }
  const byId = new Map(S.map((s) => [s.id, s]));
  // 核反应方程：A、Z 守恒检查，质量亏损算能量
  let Q: number | undefined, dm: number | undefined, AZ: Record<string, number> = {};
  if (sp.reaction) {
    const sum = (list: Nuc[], k: 1 | 2) => list.reduce((s, n) => s + n[k], 0), L = sp.reaction.left, R = sp.reaction.right;
    const dA = sum(L, 1) - sum(R, 1), dZ = sum(L, 2) - sum(R, 2);
    AZ = { A_in: sum(L, 1), A_out: sum(R, 1), Z_in: sum(L, 2), Z_out: sum(R, 2) };
    if (dA || dZ) throw new Error(`原子核：核反应方程不守恒——左边质量数 ${sum(L, 1)}、电荷数 ${sum(L, 2)}，右边质量数 ${sum(R, 1)}、电荷数 ${sum(R, 2)}；请检查各粒子的 A、Z（中子 [n,1,0]，质子 [p,1,1]，α [He,4,2]，β⁻ [e,0,-1]，β⁺ [e,0,1]，γ [γ,0,0]）`);
    const ms = sp.reaction.masses;
    if (ms) {
      const mass = (n: Nuc) => { if (ms[n[0]] === undefined) throw new Error(`原子核：masses 里没有 ${n[0]} 的质量`); return num(ms[n[0]], vars); };
      dm = L.reduce((s, n) => s + mass(n), 0) - R.reduce((s, n) => s + mass(n), 0);
      Q = (sp.reaction.unit ?? 'u') === 'u' ? dm * 931.5 : dm * (2.99792458e8) ** 2 / 1.602176634e-13;   // MeV
    }
  }
  const maxHalf = Math.max(...S.filter((s) => Number.isFinite(s.half)).map((s) => s.half), 0);
  const T = num(sp.duration, vars, maxHalf ? 4 * maxHalf : 1);
  // 贝特曼：每种母核的初始量沿衰变链传下去
  const lam = (s: (typeof S)[number]) => Number.isFinite(s.half) ? LN2 / s.half : 0;
  const amount = (t: number): Record<string, number> => {
    const out: Record<string, number> = Object.fromEntries(S.map((s) => [s.id, 0]));
    for (const root of S) { if (!root.N0) continue; const chain = [root]; while (chain.at(-1)!.to && chain.length < 12) chain.push(byId.get(chain.at(-1)!.to!)!);
      const L = chain.map(lam);
      decayed(L, t).forEach((v, n) => { out[chain[n].id] += root.N0 * v; }); }
    return out;
  };
  // 点阵：只画第一个有初始量的母核（链上的产物换颜色）
  const root = S.find((s) => s.N0 > 0), nDots = Math.max(16, Math.min(400, Math.round(sp.dots ?? 196))), side = Math.ceil(Math.sqrt(nDots));
  const chain = root ? (() => { const c = [root]; while (c.at(-1)!.to && c.length < 12) c.push(byId.get(c.at(-1)!.to!)!); return c; })() : [];
  // 每个点在链上各级的停留时间按分位数分配，再打乱位置（固定种子），保证每一刻各级的点数等于理论比例
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const shuffle = () => { const a = Array.from({ length: nDots }, (_, i) => i); for (let i = nDots - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };   // 均匀洗牌：衰变的点在点阵里随机分布
  const stageTimes = chain.map((c) => { const order = shuffle(); return Array.from({ length: nDots }, (_, i) => { const q = (order[i] + .5) / nDots; return lam(c) ? -Math.log(1 - q) / lam(c) : Infinity; }); });
  const dotStage = (i: number, t: number) => { let acc = 0; for (let k = 0; k < chain.length; k++) { acc += stageTimes[k][i]; if (t < acc) return k; } return chain.length; };   // 链走完（衰变成没列出的产物）算单独一级，画灰色
  const react = !root && sp.reaction ? reactionScene(sp.reaction, Q) : undefined;   // 只有核反应方程、没有大量原子核要数：画反应过程
  const frame = (t: number) => {
    const N = amount(t), d: Prim[] = [], vals: Record<string, number> = {};
    for (const s of S) {
      vals[`N_${s.id}`] = N[s.id]; vals[`half_${s.id}`] = s.half; vals[`lambda_${s.id}`] = lam(s); vals[`A_${s.id}`] = lam(s) * N[s.id];   // 活度：单位时间衰变数
      const total = S.reduce((a, x) => a + (x.N0 || 0), 0); if (s.N0) vals[`frac_${s.id}`] = N[s.id] / s.N0; if (s.m0 !== undefined && s.N0) vals[`m_${s.id}`] = s.m0 * N[s.id] / s.N0; void total;
    }
    if (root) { vals.decayed = root.N0 - N[root.id]; vals.n_half = Number.isFinite(root.half) ? t / root.half : 0; }
    if (Q !== undefined) { vals.Q = Q; vals.dm = dm!; } Object.assign(vals, AZ);
    vals.t = t;
    if (react) return { draw: react(T > 0 ? t / T : 1), vals };
    // 点阵（左边）
    if (root) {
      const shown = [...chain.map(() => 0), 0];
      for (let i = 0; i < nDots; i++) { const k = dotStage(i, t), x = (i % side) / side, y = Math.floor(i / side) / side; shown[k]++; d.push({ k: 'circle', at: [x * .9 + .05, .95 - y * .9], rp: Math.max(2.5, 150 / side / 2.4), fill: k === chain.length ? '#d8d2c4' : COLORS[k % COLORS.length], c: '#00000033', w: .6 }); }
      chain.forEach((c, k) => d.push({ k: 'text', at: [1.08, .9 - k * .08], s: `${c.id}：${fixed(N[c.id] / (root.N0 || 1) * 100, 1)}%`, c: COLORS[k % COLORS.length], size: 13.5, align: 'left', bold: k === 0 }));
      const tail = chain.at(-1)!; if (Number.isFinite(tail.half)) d.push({ k: 'text', at: [1.08, .9 - chain.length * .08], s: `灰点：${tail.id} 已衰变`, c: '#9a937f', size: 12.5, align: 'left' });
      if (Number.isFinite(root.half)) d.push({ k: 'text', at: [1.08, .9 - chain.length * .08 - .12], s: `已过 ${fixed(t / root.half, 2)} 个半衰期`, c: soft, size: 13, align: 'left' });
    }
    if (sp.reaction) d.push({ k: 'nuclide', at: [.8, -.1], parts: equation(sp.reaction, Q), size: 16 });
    return { draw: d, vals };
  };
  const marks: { t: number; label: string }[] = [];
  for (const s of S) if (Number.isFinite(s.half) && s.N0) for (let k = 1; k * s.half <= T + 1e-12 && k <= 8; k++) marks.push({ t: k * s.half, label: `${s.id} 第${k}个半衰期` });
  const plot = root ? { x: 't', y: `N_${root.id}`, pts: Array.from({ length: 121 }, (_, i) => { const t = T * i / 120; return [t, amount(t)[root.id], t] as [number, number, number]; }) } : undefined;
  return { name: '原子核', T, view: react ? [-7, -2.9, 7, 2.9] : [-.05, -.2, 1.65, 1.05], frame, marks: marks.sort((a, b) => a.t - b.t), plot, flat: true, foot: react ? 80 : undefined };
}

// ---------- 核反应的画面 ----------
const SAME: Record<string, string> = { D: 'H', T: 'H', d: 'H', t: 'H', p: 'H', 氘: 'H', 氚: 'H', 质子: 'H', α: 'He', alpha: 'He', 中子: 'n' };
/** 课本写法：氘写 ²₁H，质子写 ¹₁H，电子写 ⁰₋₁e；AI 常把质量数写进名字（Y89），去掉。题目里待求的 X、Y 保持原样 */
function symbolOf([s, A, Z]: Nuc): string {
  if (/^[XYZ]$/.test(s)) return s;
  if (A === 0) return Math.abs(Z) === 1 ? 'e' : /γ|gamma|光子/i.test(s) ? 'γ' : /^(ν|nu|v|中微子|neutrino)/i.test(s) ? 'ν' : s;
  const bare = s.replace(/[\d⁰¹²³⁴-⁹₀-₉^_{}()+\-]/g, '') || s; return SAME[bare] ?? bare;
}
/** 相同的粒子合写成“3 ¹₀n” */
const grouped = (list: Nuc[]) => { const out: { s: string; A: number; Z: number; n: number }[] = []; for (const q of list) { const s = symbolOf(q), had = out.find((g) => g.s === s && g.A === q[1] && g.Z === q[2]); if (had) had.n++; else out.push({ s, A: q[1], Z: q[2], n: 1 }); } return out; };
const writeSide = (list: Nuc[]): NuclidePart[] => grouped(list).flatMap((g, i): NuclidePart[] => [...(i ? [' + '] : []), g.A || g.Z ? g : { s: g.s, n: g.n }]);   // γ、中微子不标数
const equation = (r: NonNullable<NuclearSpec['reaction']>, Q?: number): NuclidePart[] => [...writeSide(r.left), ' → ', ...writeSide(r.right), ...(Q !== undefined && Q > 0 ? [` + ${fixed(Q, 2)} MeV`] : [])];   // 放出的能量照课本写在方程末尾
/** 两边的数各写成加法：238 = 206 + 8×4 + 6×0，学生能看到未知核是怎么定出来的 */
const tally = (r: NonNullable<NuclearSpec['reaction']>, k: 'A' | 'Z') => { const side = (l: Nuc[]) => grouped(l).map((g) => { const v = g[k] < 0 ? `(−${-g[k]})` : String(g[k]); return g.n > 1 ? `${g.n}×${v}` : v; }).join(' + '); return `${side(r.left)} = ${side(r.right)}`; };

/** 反应物靠近 → 合成一团 → 生成物飞开。p 从 0 到 1，和题目给的时长无关 */
function reactionScene(r: NonNullable<NuclearSpec['reaction']>, Q?: number): (p: number) => Prim[] {
  const A = r.left.reduce((s, q) => s + q[1], 0), Z = r.left.reduce((s, q) => s + q[2], 0), size = (a: number) => 1.12 * Math.cbrt(Math.max(1, a)) + .4;   // 一团核子的半径，单位是核子半径
  const unit = Math.min(.36, 1.5 / size(A)), C = [0, 0], decay = r.left.length === 1;
  // 站位：一个就在中间；两个左右相对；更多时最重的两个左右相对，其余分在上下。有一个特别重时它留在中间，轻的往四周飞
  const places = (list: Nuc[]): number[][] => {
    const n = list.length, order = list.map((_, i) => i).sort((a, b) => list[b][1] - list[a][1]), out: number[][] = [], heavy = list[order[0]][1], next = n > 1 ? list[order[1]][1] : 0;
    const put = (i: number, deg: number, k = 1) => { const q = deg * Math.PI / 180; out[i] = [C[0] + 5 * k * Math.cos(q), C[1] + 2.15 * k * Math.sin(q)]; };
    if (n === 1) { out[0] = [...C]; return out; }
    if (n > 2 && heavy >= 6 * Math.max(1, next)) {   // 轻的沿椭圆隔同样远排开，正下方留给中间那个核的名字
      const path = Array.from({ length: 281 }, (_, i) => { const q = (90 - 140 + i) * Math.PI / 180; return [C[0] + 5 * Math.cos(q), C[1] + 2.15 * Math.sin(q)]; }), len = [0]; for (let i = 1; i < path.length; i++) len.push(len[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
      out[order[0]] = [...C]; order.slice(1).forEach((i, k) => { const s = len.at(-1)! * (n > 2 ? k / (n - 2) : .5); out[i] = path[Math.max(0, len.findIndex((v) => v >= s - 1e-9))]; }); return out;
    }
    put(order[0], 180, heavy >= 6 * Math.max(1, next) ? .55 : .85); put(order[1], 0, .95);
    const rest = order.slice(2), top = Math.ceil(rest.length / 2); rest.forEach((i, k) => k < top ? put(i, 180 * (k + 1) / (top + 1)) : put(i, -180 * (k - top + 1) / (rest.length - top + 1)));
    return out;
  };
  const from = places(r.left), to = places(r.right), ease = (x: number) => { const u = Math.max(0, Math.min(1, x)); return u * u * (3 - 2 * u); }, out = (x: number) => 1 - (1 - Math.max(0, Math.min(1, x))) ** 2.2;
  const HIT = decay ? .24 : .3, SPLIT = .4, hex = (a: number) => Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, '0');
  // 粒子太多时同一种只标最高的那个，其余看方程里的个数
  const named = (list: Nuc[], pos: number[][]) => list.map((q, i) => list.length <= 6 || !list.some((o, j) => j !== i && symbolOf(o) === symbolOf(q) && o[1] === q[1] && (pos[j][1] > pos[i][1] + 1e-9 || (pos[j][1] >= pos[i][1] - 1e-9 && j < i))));
  const nameL = named(r.left, from), nameR = named(r.right, to);
  const particle = (q: Nuc, at: number[], label: boolean): Prim[] => {
    const [name, a, z] = q, s = symbolOf(q), d: Prim[] = [], up = at[1] > C[1] + .5, low = at[1] < C[1] - .5; let half = .25;   // 上半边的名字写在粒子上方，下半边写在朝中间的那一侧（下面是方程），中间一排写在下方
    if (a > 0) { d.push({ k: 'nucleus', at, r: unit, A: a, Z: z }); half = unit * size(a); }
    else if (z) { d.push({ k: 'nucleus', at, r: unit * .7, A: 0, Z: z }); half = .3; }
    else if (s === 'γ') d.push({ k: 'line', p: Array.from({ length: 33 }, (_, i) => [at[0] - .8 + i * .05, at[1] + .16 * Math.sin(i * Math.PI / 4)]), c: violet, w: 2 });
    else d.push({ k: 'circle', at, rp: 5, fill: '#ffffff00', c: soft, w: 1.6 });
    if (label) d.push({ k: 'nuclide', ...(low ? at[0] > .5 ? { at: [at[0] - half, at[1]], side: 'l' as const, dx: -5, dy: 6 } : { at: [at[0] + half, at[1]], side: 'r' as const, dx: 5, dy: 6 } : { at: [at[0], at[1] + (up ? half : -half)], dy: up ? -9 : 20 }), parts: [a || z ? { s, A: a, Z: z } : { s: s || name }], size: 17 });
    return d;
  };
  const leftText = [...writeSide(r.left), ' → ?'], fullText = equation(r, Q), notes = [`质量数 ${tally(r, 'A')}`, `电荷数 ${tally(r, 'Z')}`, ...(Q !== undefined && Q < 0 ? [`吸收 ${fixed(-Q, 2)} MeV`] : [])];
  return (p) => {
    const d: Prim[] = [], glow = p < HIT ? 0 : p < SPLIT ? (p - HIT) / (SPLIT - HIT) : Math.max(0, 1 - (p - SPLIT) / .22), R = unit * size(A);
    [['质子', 1], ['中子', 0]].forEach(([label, z], i) => d.push({ k: 'nucleus', at: [-6.6, 2.7 - i * .75], r: .17, A: 1, Z: +z, label: String(label) }));
    if (glow > 0) { d.push({ k: 'circle', at: C, r: R * (1.15 + .35 * glow), fill: `${amber}${hex(.28 * glow)}` }); if (p >= SPLIT) d.push({ k: 'circle', at: C, r: R * 1.4 + 2.4 * (1 - glow), c: `${amber}${hex(.7 * glow)}`, w: 2.4 }); }
    if (p < HIT) { const u = decay ? 0 : ease((p - .08) / (HIT - .08)) ** 1.4; r.left.forEach((q, i) => d.push(...particle(q, [from[i][0] + (C[0] - from[i][0]) * u, from[i][1] + (C[1] - from[i][1]) * u], nameL[i] && u < .6))); }
    else if (p < SPLIT) { const k = (p - HIT) / (SPLIT - HIT), wob = .07 * k; if (A > 0) d.push({ k: 'nucleus', at: [C[0] + wob * Math.sin(k * 38), C[1] + wob * Math.cos(k * 31)], r: unit, A, Z }); if (decay) d.push({ k: 'nuclide', at: [C[0], C[1] - R], dy: 20, parts: [{ s: symbolOf(r.left[0]), A, Z }], size: 17 }); }
    else { const u = out((p - SPLIT) / .32); r.right.forEach((q, i) => d.push(...particle(q, [C[0] + (to[i][0] - C[0]) * u, C[1] + (to[i][1] - C[1]) * u], nameR[i] && u > (r.right.length > 6 ? .8 : .45)))); }
    d.push(p < SPLIT ? { k: 'nuclide', at: [0, -2.9], foot: true, parts: leftText, size: 19 } : { k: 'nuclide', at: [0, -2.9], foot: true, parts: fullText, notes, size: 19 });
    return d;
  };
}
