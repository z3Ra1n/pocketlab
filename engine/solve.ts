// 读题目 JSON：代入参数，按"条件"反解未知数，再在指定事件时刻算出每一问，和参考答案比对。
// 每一问可以改条件（with）、带自己的未知数和条件——这时为这一问单独再算一遍。

import { evaluate, evaluateBoolean, dependencies, isBooleanExpression, mentions, parseExpression, sourceOf, SNAP_ARITY, type Env, type Expr, type Rounded } from './expr.ts';
import { sampleAt, timelineFrames } from '../player/timeline.ts';
import { exactSnap } from './labs/common.ts';
import { simulate, findEvent as findRecorded, type SceneSpec, type EventSpec, type SimResult, type Snapshot, type Num } from './sim.ts';
import { nice, same, sameAnswer } from './num.ts';
import { roundedMatch, literals, askedUnit, CLOSE } from './rounding.ts';
import { droppedOf, lostConditions } from './salvage.ts';
import { diagnose, repairPrompt, verdictOf, type StepResult } from './check.ts';
import { checkBasis, type Basis } from './basis.ts';
import { validate, formatRepair } from './validate.ts';
import { expressionSource, verificationCounts, type Source } from './source.ts';

export type Param = number | string | [Num, string?, string?];  // 值，或 [值, 单位, 题目原文]
type Unknowns = Record<string, { range: [Num, Num] }>;
type Times = Record<string, EventSpec>;          // 把某些事件的时刻取成变量，例如 {"t1": {...}, "t2": {...}}
type Vals = Record<string, { at: EventSpec; expr: string }>;  // 把某事件时刻某量的值取成变量，例如第 1 次碰撞时的路程
// eq：在某事件时刻某式子等于 0；just：某事件"恰好发生 / 恰好不发生"的分界（只能有一个未知数）
export type Condition = { at?: EventSpec; eq?: string; just?: EventSpec; times?: Times; vals?: Vals; say?: string };
export type Ask = {
  option?: { label: string; text: string; correct?: boolean; claim?: string };   // 选择题：一个选项是一项
  think?: string[]; unit?: string; answerText?: string;         // 两三句思路；答案原文，用于不便写成表达式的答案
  focus?: { body: string; label?: string };                     // 所求量画在哪个物体上
  plot?: { x: string; y: string; xLabel?: string; yLabel?: string };   // 这一问要看的关系图：选项是图像时用
  id: string; text: string; at?: EventSpec; expr?: string; times?: Times; vals?: Vals; answer?: Num; unit?: string;
  with?: Record<string, Num>; unknowns?: Unknowns; conditions?: Condition[];
  scene?: SceneSpec;                         // 无法连接的确定阶段，可按问给独立场景，不伪造中间过程
  predict?: Predict;
  keep?: Keep[];                             // 考点：必须画准并标出真实数值的角度、长度、间距
};
/** 考点标注：angle 是某段直轨道的倾角，length 是木板或直轨道的长度，gap 是两个物体之间的距离 */
export type Keep = { angle?: string; length?: string; gap?: [string, string] };
/** 播放前先让学生预测：一道选择题，answer 是正确选项的序号（从 1 开始） */
export type Predict = { q: string; options: string[]; answer: number };
/** 解题过程的一步：讲解、公式，以及可选的核对项（在某事件时刻用 expr 算，应等于 value） */
export type Show = { forces?: string[]; span?: string[]; gap?: [string, string]; label?: string };
export type Step = { say: string; tex?: string; at?: EventSpec; show?: Show; basis?: Basis; check?: { at?: EventSpec; times?: Times; vals?: Vals; expr: string; value: Num } };
export type Problem = {
  story?: string[];                              // 可选的过程地图文字，不参与求解
  idea?: string;                                 // 一两句话说清这题的核心
  spec: string; title?: string; stem?: string; view?: '2d' | '3d';
  model?: { from: string; to: string }[];        // 情景到物理模型的对应：运动员 → 质点
  unsupported?: string;
  constants?: Record<string, Num>;
  params?: Record<string, Param>;
  samples?: Record<string, number>[];            // 第二组示例值；第一组仍写在 params
  unknowns?: Unknowns;
  scene: SceneSpec;
  conditions?: Condition[];
  asks: Ask[];
  solution?: Record<string, Step[]>;             // 按小问 id 分组的解题过程（学生的 AI 写，或官方答案整理）
};

export type PlotContext = { vars: Record<string, number>; times?: Times; vals?: Vals; at?: EventSpec; window: [number, number] };
// rounded：答案是约数，按写出的位数四舍五入后一致；close：和引擎只差这么一点（多半是取近似），不算错也不算核验
export type AskResult = { verified?: boolean; answerMatch?: boolean | null; rounded?: boolean; close?: number; valueSource?: Source; claimValue?: boolean; claimOk?: boolean | null; claimSource?: Source; plotError?: string; plotSource?: Source; plotContext?: PlotContext; plotData?: [number, number, number][]; id: string; text: string; value: number; shown: string; answer?: number; ok: boolean | null; source?: Source; t?: number; error?: string; sim?: SimResult; times?: Record<string, number>; steps?: StepResult[]; span?: [number, number] };
/** 已核验：有参考答案，且答案与过程全部对上；引擎复核一致：没有参考答案，过程与引擎一致；有问题：有对不上的 */
export type Label = '已核验' | '引擎算出，未对照答案' | '按 AI 方程/自定义量算出，未核验物理' | 'AI 给出，未核验' | '引擎复核一致' | '部分核验' | '仅代数，未模拟验证' | '有问题' | '超出引擎能力，未经验证';
export type SampleResult = { counts?: ReturnType<typeof verificationCounts>; vars: Record<string, number>; sim?: SimResult; asks: AskResult[]; residual: number; label: Label; repair: string; advice?: string };   // advice：能看，但还可以改进的地方
export type SampleReport = Omit<SampleResult, 'sim'> & { sim?: SimResult; error?: string };
export type Solved = SampleResult & { samples?: SampleReport[]; pending?: boolean };

const paramValue = (p: Param): Num => (Array.isArray(p) ? p[0] : p);

/** 快照里的取值函数：x(B)、cx(B)、vx(A)、v(A)、dx(B)、rel(A)、angle(A)、KE(A)、Q()、Q(A,B)、path(A, 轨道) */
function snapFns(s: Snapshot, start: Snapshot, masses: Record<string, number>, g: number, stages: SimResult['stages'] = []): Env['fns'] {
  const b = (id: number | string) => {
    const r = s.bodies[String(id)];
    if (!r) throw new Error(`没有物体 ${id}`);
    return r;
  };
  const b0 = (id: number | string) => start.bodies[String(id)];
  const sumBy = (rec: Record<string, number>, a?: number | string, c?: number | string) =>
    Object.entries(rec).reduce((q, [k, v]) => {
      const [p, r] = k.split('|');
      if (a === undefined || (c === undefined && (p === String(a) || r === String(a))) || (p === String(a) && r === String(c)) || (r === String(a) && p === String(c))) return q + v;
      return q;
    }, 0);
  return {
    F_drive: (id) => { const F = b(id).driveF; if (F === undefined) throw new Error(`物体 ${id} 未声明 drive`); return F; },
    P_drive: (id) => { const P = b(id).driveP; if (P === undefined) throw new Error(`物体 ${id} 未声明 drive`); return P; },
    x: (id) => b(id).x, y: (id) => b(id).y, cx: (id) => b(id).cx,
    vx: (id) => b(id).vx, vy: (id) => b(id).vy, v: (id) => Math.hypot(b(id).vx, b(id).vy),
    dx: (id) => b(id).x - b0(id).x, dy: (id) => b(id).y - b0(id).y,
    rel: (id) => b(id).rel ?? NaN,
    // 沿轨道的加速度：取这一时刻之前那一段的；那一段没有（比如刚从圆弧滑上木板）就取之后那一段的
    a: (id) => b(id).a ?? b(id).af ?? stages.find((st) => Math.abs(st.t0 - s.t) < 1e-9 && st.acc[String(id)] !== undefined)?.acc[String(id)] ?? NaN,
    N: (id) => b(id).N ?? NaN,                    // 圆弧对物体的支持力（指向圆心为正）
    polar: (id) => { const a = (Math.atan2(b(id).y, b(id).x) * 180) / Math.PI; return a < -1e-9 ? a + 360 : a; },  // 绕原点的方位角（度，0–360）
    angle: (id) => (Math.atan2(-b(id).vy, Math.abs(b(id).vx)) * 180) / Math.PI,  // 速度与水平方向夹角（向下为正，度）
    KE: (id) => 0.5 * masses[String(id)] * (b(id).vx ** 2 + b(id).vy ** 2),
    PE: (id) => masses[String(id)] * g * b(id).y,
    z: (id) => b(id).z ?? 0,
    I: (id) => { const r = s.circuit?.I[String(id)]; if (r === undefined) throw new Error(`电路里没有元件 ${id}`); return Math.abs(r); },
    Is: (id) => { const r = s.circuit?.Is?.[String(id)]; if (r === undefined) throw new Error(`电路里没有元件 ${id}`); return r; },
    U: (id) => { const r = s.circuit?.U[String(id)]; if (r === undefined) throw new Error(`电路里没有元件 ${id}`); return Math.abs(r); },
    P: (id) => { const c = s.circuit; if (!c || c.I[String(id)] === undefined) throw new Error(`电路里没有元件 ${id}`); return Math.abs(c.I[String(id)] * c.U[String(id)]); },
    val: (id) => { const r = s.vals?.[String(id)]; if (r === undefined) throw new Error(`这一刻没有量 ${id}，可用的有：${Object.keys(s.vals ?? {}).slice(0, 30).join('、')}`); return r; },
    Vn: (id) => { const r = s.circuit?.V[String(id)]; if (r === undefined) throw new Error(`电路里没有节点 ${id}`); return r; },
    T: (id?) => { const r = s.ropes ?? {}; const k = id === undefined ? Object.keys(r)[0] : String(id); if (!(k in r)) throw new Error(`没有绳 ${id ?? ''}`); return r[k]; },
    Q: (a?, c?) => a === undefined ? sumBy(s.heat) - (s.heat['爆炸'] ?? 0) : sumBy(s.heat, a, c) + sumBy(s.lost ?? {}, a, c),   // 爆炸释放的能量不算生热，单独用 Q(爆炸) 读   // 指定物体时把它们相碰损失的能量也算上
    count: (a?, c?) => sumBy(s.counts, a, c),
    Ep: (id) => s.springs[String(id)]?.Ep ?? NaN,   // 弹簧弹性势能
    Fs: (id) => s.springs[String(id)]?.F ?? NaN,    // 弹簧弹力（拉为正）
    path: (a, c) => sumBy(s.path, a, c),
    // 某物体所受某个力（或全部力）从开始累计的功、冲量。力按名字（重力、支持力、滑动摩擦力、绳的拉力、弹力、电场力……）或施力者 id 选；不写或写“合力”是全部力，碰撞等瞬时作用记为“碰撞”
    W: (a, n?) => ledgerSum(s, a, n, (w) => w, 'work'),
    Ix: (a, n?) => ledgerSum(s, a, n, (q) => q[0], 'imp'),
    Iy: (a, n?) => ledgerSum(s, a, n, (q) => q[1], 'imp'),
  };
}

/** 力的名字或施力者是否对得上：key 是“力名@施力者” */
export function forceKeyMatches(key: string, n?: number | string) {
  if (n === undefined || n === '合力') return true;
  const i = key.lastIndexOf('@'), name = key.slice(0, i), by = key.slice(i + 1), q = String(n);
  // “摩擦力”包括静摩擦和滑动摩擦；轨道的 resistance 记在滑动摩擦力里，叫“阻力”也对得上
  return name === q || by === q || key === q || q === '摩擦力' && /^(滑动|静)摩擦力$/.test(name) || q === '阻力' && name === '滑动摩擦力' || q === '外力' && by === '外界' && name !== '驱动力';
}
function ledgerSum(s: Snapshot, a: number | string, n: number | string | undefined, pick: (x: any) => number, kind: 'work' | 'imp') {
  const book = s[kind]; if (!book) throw new Error('这一刻没有记功和冲量（内部错误：模拟时没有打开 work）');
  return Object.entries(book[String(a)] ?? {}).reduce((q, [k, v]) => forceKeyMatches(k, n) ? q + pick(v) : q, 0);
}
/** 用到 W、Ix、Iy 或依据检查时，模拟要记每个力的功和冲量 */
export const usesWork = (P: Problem) => /\b(W|Ix|Iy)\s*\(|"law"\s*:/.test(JSON.stringify([P.asks, P.solution, P.conditions]));
/** 已知量可以互相引用，书写顺序不影响结果（R 用到写在后面的 Rn；某问把 n 改成另一个已知量）。hidden：还不知道的量，用到它们的也算不出，一并加进去 */
function evalGiven(P: Problem, vars: Record<string, number>, given: Set<string>, hidden?: Set<string>) {
  for (const list of [P.constants ?? {}, P.params ?? {}]) {
    const todo = new Map<string, Num>(); for (const [k, v] of Object.entries(list)) if (list === P.constants || !given.has(k)) todo.set(k, paramValue(v));
    const get = (k: string) => {
      const v = todo.get(k)!; todo.delete(k);
      const names = typeof v === 'string' ? [...dependencies(v).names] : []; for (const n of names) if (todo.has(n)) get(n);
      if (hidden && names.some((n) => hidden.has(n))) hidden.add(k); else vars[k] = evaluate(v, { vars });
    };
    for (const k of Object.keys(list)) if (todo.has(k)) get(k);
  }
}
function baseVars(P: Problem, unknown: Record<string, number>) {
  const vars: Record<string, number> = { g: 9.8, ...unknown };
  evalGiven(P, vars, new Set(Object.keys(unknown)));
  return vars;
}

const usesLaw = (P: Problem) => /"law"\s*:/.test(JSON.stringify(P.solution ?? {}));
const usesWhen = (P: Problem) => /"event":"when"/.test(JSON.stringify([P.asks, P.conditions]));
function run(P: Problem, unknown: Record<string, number>, sample = 0, stopAfter?: EventSpec[], partial = false, visuals = true) {
  const vars = baseVars(P, unknown);
  const times = new Set<number>();
  const scan = (x: unknown) => {
    if (!x || typeof x !== 'object') return;
    const v = x as EventSpec;
    if (v.event === 'time' && v.t !== undefined) times.add(evaluate(v.t, { vars }));
    for (const v of Object.values(x)) scan(v);
  };
  // 每问另改条件或反解的参数，只在该问的情景中求值。
  const asks = P.asks.filter((a) => !a.with && !a.unknowns && !a.conditions && !a.scene);
  scan({ scene: P.scene, conditions: P.conditions, asks, steps: asks.flatMap((a) => solutionFor(P, a.id) ?? []) });
  // 用到“某量到达某值”时要有足够密的采样才找得准
  const fine = sample || (usesLaw(P) ? evaluate(P.scene.tMax ?? 30, { vars }) / 600 : usesWhen(P) ? Math.max(1e-4, evaluate(P.scene.tMax ?? 30, { vars }) / 1500) : asks.some((a) => a.plot) ? evaluate(P.scene.tMax ?? 30, { vars }) / 300 : 0);
  // 撤力、施力、点火、停止写成 when 时，模拟过程中按快照求 expr
  const masses = Object.fromEntries((P.scene.bodies ?? []).map((b) => [b.id, evaluate(b.m, { vars })]));
  const whenValue = (expr: string, s: Snapshot, start: Snapshot) => evaluate(expr, { vars: { ...vars, t: s.t }, fns: snapFns(s, start, masses, vars.g) });
  return { vars, sim: simulate(P.scene, vars, { partial, forces: visuals, sample: fine, stopAfter, times: [...times], whenValue, work: usesWork(visuals || P.scene.ropes?.length ? P : { ...P, asks: [], solution: {} }) }) };   // 反解试算只读条件：条件不用功和冲量就不积分
}

/** 条件用到的全部事件；有条件取的是结束时刻（没写 at 或写 end）时返回 undefined，只能算完整过程 */
function eventsOf(conds: Condition[]): EventSpec[] | undefined {
  const out: EventSpec[] = [];
  for (const c of conds) {
    const specs = [c.at ?? c.just, ...Object.values(c.times ?? {}), ...Object.values(c.vals ?? {}).map((v) => v.at)];
    if (specs.some((sp) => !sp || sp.event === 'end' || sp.event === 'when')) return undefined;
    out.push(...(specs as EventSpec[]));
  }
  return out;
}

/** 关系图的点：在这一问的时段内逐帧取值 */
export function plotPoints(P: Problem, vars: Record<string, number>, sim: SimResult, plot: NonNullable<Ask['plot']>, w0: number, w1: number, context?: PlotContext): [number, number, number][] {
  vars = context?.vars ?? vars;
  const list = sim.samples.filter((s) => s.t >= w0 - 1e-9 && s.t <= w1 + 1e-9), step = Math.max(1, Math.floor(list.length / 240)), out: [number, number, number][] = [];
  for (let i = 0; i < list.length; i += step) {
    const e = { type: 'plot', a: '', t: list[i].t, snap: list[i] }, x = evalOn(P, vars, sim, e, plot.x, context?.times, context?.vals), y = evalOn(P, vars, sim, e, plot.y, context?.times, context?.vals);
    if (Number.isFinite(x.value) && Number.isFinite(y.value)) out.push([x.value, y.value, list[i].t]);
  }
  return out;
}

/**
 * 所给答案是 0 时没有相对尺度：拿这个量在整个过程中的最大幅度当尺度，误差在其千分之一内算一致（和非零答案的相对 1e-3 同一口径）。
 * 例：粒子几乎贴着边界射出，横坐标对纵坐标的微小数值误差很敏感，2 m 尺度的场里读出 -0.0013 m 仍是“射在 y 轴上”。
 * 整个过程都接近 0 的量（如平衡时的合力）尺度也接近 0，仍按绝对 1e-6 判。
 */
function zeroMatches(P: Problem, vars: Record<string, number>, sim: SimResult, expr: string, engine: number, times?: Times, vals?: Vals, at?: EventSpec): boolean {
  if (!Number.isFinite(engine)) return false;
  // 数值噪声一般不到 1e-8；但题目里有很小的量时（速度 0.0001、电荷 1e-19），平方、立方以后这么小的数也可能是真的结果。拿题里最小的数的三次方当尺度，小到它的百万分之一才当噪声
  const smallest = Math.min(1, ...(JSON.stringify([P.scene, P.params, P.constants]).match(/\d+(?:\.\d+)?(?:e-?\d+)?/gi) ?? []).map(Number).filter((x) => x > 0));
  // 两个读数相减得 0（两处电压相等）：和读数本身的大小比
  const parts: number[] = [], split = (e: Expr): void => { if (e.kind === 'binary' && (e.op === '+' || e.op === '-')) { split(e.left); split(e.right); } else if (e.kind === 'unary') split(e.arg); else try { parts.push(Math.abs(evalAt(P, vars, sim, at, sourceOf(e), times, vals).value)); } catch { /* 这一项单独算不出 */ } };
  if (Math.abs(engine) <= 1e-8) { const ast = parseExpression(expr); if (ast.kind === 'binary' && (ast.op === '+' || ast.op === '-')) split(ast); }
  return engine === 0 || Math.abs(engine) <= Math.min(1e-8, 1e-6 * smallest ** 3) || parts.length > 1 && Math.abs(engine) <= 1e-7 * Math.max(...parts.filter(Number.isFinite)) || Math.abs(engine) <= 1e-3 * amplitude(P, vars, sim, expr, times, vals);
}
/** 所给答案是 0，引擎读出一个极小但说不清是不是噪声的数：不算错，也不算核验 */
const faint = (claimed: number, engine: number) => claimed === 0 && Math.abs(engine) <= 1e-6;
/** 用汉字写的数：走了四米、十二秒、半圈 */
function spoken(text: unknown): number[] {
  const D = '零一二三四五六七八九', one = (c: string) => c === '两' ? 2 : D.indexOf(c);
  return [...String(text ?? '').matchAll(/[零一二两三四五六七八九十百]+|半/g)].map(([w]) => {
    if (w === '半') return .5; let sum = 0, n = 0;
    for (const c of w) if (c === '十' || c === '百') { sum += (n || 1) * (c === '十' ? 10 : 100); n = 0; } else n = one(c);
    return sum + n;
  });
}
/** 反解出来的量：条件里直接写着答案那个数，题目里却没有这个数，等于把答案抄进了条件 */
function copied(P: Problem, a: Ask, answer: number, vars: Record<string, number>): boolean {
  if (!answer || !a.expr || !Object.keys(P.unknowns ?? {}).some((k) => dependencies(a.expr!).names.has(k))) return false;
  const near = (x: number) => Math.abs(Math.abs(x) - Math.abs(answer)) <= 1e-6 * Math.abs(answer), shown = (x: number) => { const p = Math.log10(Math.abs(x / answer)); return Math.abs(p - Math.round(p)) < 1e-6; };
  const given: number[] = [], walk = (e: Expr) => { if (e.kind === 'number') given.push(e.value); else if (e.kind === 'name') { if (!(e.name in (P.unknowns ?? {})) && e.name in vars) given.push(vars[e.name]); } else if (e.kind === 'unary') walk(e.arg); else if (e.kind === 'binary') { walk(e.left); walk(e.right); } else if (e.kind === 'call') e.args.forEach(walk); };
  for (const c of P.conditions ?? []) if (c.eq) try { walk(parseExpression(c.eq)); } catch { /* 读不懂的条件在别处报错 */ }
  return given.some(near) && ![P.stem, ...P.asks.flatMap((q) => [q.text, q.option?.text])].flatMap((x) => [...literals(x).map((l) => l.value), ...spoken(x)]).some(shown);
}
/** 一个量在整个过程中的最大幅度 */
function amplitude(P: Problem, vars: Record<string, number>, sim: SimResult, expr: string, times?: Times, vals?: Vals): number {
  const list = sim.samples ?? [], step = Math.max(1, Math.floor(list.length / 240));
  let scale = 0;
  for (let i = 0; i < list.length; i += step) {
    try { const v = evalOn(P, vars, sim, { type: 'plot', a: '', t: list[i].t, snap: list[i] } as SimResult['events'][number], expr, times, vals).value; if (Number.isFinite(v)) scale = Math.max(scale, Math.abs(v)); } catch { /* 个别时刻读不出时跳过 */ }
  }
  return scale;
}

/** when 查询时补上驱动读数、各力的功和冲量的插值（sampleAt 只管位置和速度）；播放器保持原样，事件处仍严格区分左右极限。 */
function sampleDrivenAt(sim: SimResult, t: number): Snapshot {
  const s = sampleAt(sim, t), frames = timelineFrames(sim); let lo = 0, hi = frames.length - 1;
  if (t <= frames[lo].t || t >= frames[hi].t) return s;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (frames[mid].t <= t) lo = mid; else hi = mid; }
  if (t === frames[lo].t || t === frames[hi].t) return s;
  const a = frames[lo].after, b = frames[hi].before, k = (t - a.t) / (b.t - a.t), mix = (x = 0, y = 0) => x + (y - x) * k;
  const bodies = { ...s.bodies };
  for (const [id, p] of Object.entries(a.bodies)) if (p.driveF !== undefined) { const q = b.bodies[id] ?? p; bodies[id] = { ...bodies[id], driveF: mix(p.driveF, q.driveF), driveP: mix(p.driveP, q.driveP) }; }
  const work: NonNullable<Snapshot['work']> = {}, imp: NonNullable<Snapshot['imp']> = {};
  for (const id of new Set([...Object.keys(a.work ?? {}), ...Object.keys(b.work ?? {})])) {
    work[id] = {}; for (const n of new Set([...Object.keys(a.work?.[id] ?? {}), ...Object.keys(b.work?.[id] ?? {})])) work[id][n] = mix(a.work?.[id]?.[n], b.work?.[id]?.[n]);
  }
  for (const id of new Set([...Object.keys(a.imp ?? {}), ...Object.keys(b.imp ?? {})])) {
    imp[id] = {}; for (const n of new Set([...Object.keys(a.imp?.[id] ?? {}), ...Object.keys(b.imp?.[id] ?? {})])) imp[id][n] = [mix(a.imp?.[id]?.[n]?.[0], b.imp?.[id]?.[n]?.[0]), mix(a.imp?.[id]?.[n]?.[1], b.imp?.[id]?.[n]?.[1])];
  }
  return { ...s, bodies, ...(a.work || b.work ? { work, imp } : {}) };
}

/** 某个量到达某值的时刻：{event:"when", expr:"…", dir?:1|-1, n?:第几次}。expr 穿过 0 的时刻就是事件，通用于所有场景。 */
const crossings = new WeakMap<SimResult, Map<string, SimResult['events']>>();
/** 找穿过 0 的时刻时每一刻的值：同一个式子先后找“变大到”“变小到”时不重算 */
const valued = new WeakMap<SimResult, Map<string, Map<number, number>>>();
/** 找穿过 0 的时刻时等分取的值（t, 值），找“刚好碰到 0”时接着用，不再扫一遍 */
const scanned = new WeakMap<SimResult, Map<string, [number, number][]>>();
let scope: { P: Problem; vars: Record<string, number> } | undefined;
/** 任意时刻的快照 */
function snapper(sim: SimResult): (t: number) => Snapshot {
  const exact = exactSnap.get(sim), driven = !!sim.start.work || Object.values(sim.start.bodies).some((b) => b.driveF !== undefined);
  return (t) => exact ? exact(t) : driven ? sampleDrivenAt(sim, t) : sampleAt(sim, t);
}
function crossingsOf(sim: SimResult, expr: string, dir?: number) {
  const key = `${expr}|${dir ?? 0}`; let table = crossings.get(sim); if (!table) crossings.set(sim, table = new Map());
  const hit = table.get(key); if (hit) return hit;
  const snapAt = snapper(sim);
  let all = valued.get(sim); if (!all) valued.set(sim, all = new Map()); let known = all.get(expr); if (!known) all.set(expr, known = new Map());
  const value = (t: number) => { let v = known.get(t); if (v !== undefined) return v; try { v = evalOn(scope!.P, scope!.vars, sim, { type: 'when', a: '', t, snap: snapAt(t) }, expr).value; } catch { v = NaN; } known.set(t, v); return v; };
  const N = 1200, T = sim.end.t, out: SimResult['events'] = [];
  const cross = (t0: number, v0: number, t1: number, v1: number) => {
    if (Number.isFinite(v0) && Number.isFinite(v1) && v0 * v1 <= 0 && v0 !== v1 && !(dir && Math.sign(v1 - v0) !== dir) && !(v0 === 0 && out.length)) {
      let a = t0, b = t1, fa = v0; for (let k = 0; k < 40; k++) { const m = (a + b) / 2, fm = value(m); if (fa * fm <= 0) b = m; else { a = m; fa = fm; } }
      out.push({ type: 'when', a: '', t: b, snap: snapAt(b) });
    }
  };
  // 一格里两端同号，但两端和中点定出的二次式在格内越过 0：可能一格内穿过 0 两次（短暂满足条件），继续细分找出来
  const scan = (t0: number, v0: number, t1: number, v1: number, depth: number) => {
    if (!(Number.isFinite(v0) && Number.isFinite(v1)) || v0 * v1 <= 0 || depth >= 16) { cross(t0, v0, t1, v1); return; }
    const tm = (t0 + t1) / 2, vm = value(tm); if (!Number.isFinite(vm)) return;
    if (vm * v0 <= 0) { scan(t0, v0, tm, vm, depth + 1); scan(tm, vm, t1, v1, depth + 1); return; }
    const B = 4 * vm - 3 * v0 - v1, C = 2 * v1 + 2 * v0 - 4 * vm, u = C ? -B / (2 * C) : -1;
    if (!(u > 0 && u < 1) || (v0 + B * u + C * u * u) * v0 > 0) return;
    scan(t0, v0, tm, vm, depth + 1); scan(tm, vm, t1, v1, depth + 1);
  };
  const grid: [number, number][] = Array.from({ length: N + 1 }, (_, i) => [T * i / N, value(T * i / N)]), at = (i: number) => grid[Math.min(N, Math.max(0, i))][1];
  // 离 0 比附近的弯折大得多的一格，格内不可能降到 0 又回来，不用再取中点细看
  const bend = (i: number) => i < 1 || i >= N ? 0 : Math.abs(at(i - 1) - 2 * at(i) + at(i + 1));
  for (let i = 1; i <= N; i++) { const [t0, v0] = grid[i - 1], [t1, v1] = grid[i]; if (v0 * v1 > 0 && Math.min(Math.abs(v0), Math.abs(v1)) > 3 * Math.max(bend(i - 1), bend(i))) continue; scan(t0, v0, t1, v1, 0); }
  const v0 = at(N), last = at(N - 1), scale = grid.reduce((m, [, v]) => Math.abs(v) > m ? Math.abs(v) : m, 0);
  // 过程正好停在这个量到零的那一刻（scene.until 写的就是它）：停下的位置可能还差一点点没越过零，这一刻也算
  if (Math.abs(v0) <= 1e-6 * scale && Math.abs(last) > 10 * Math.abs(v0) && Math.abs(last) > 1e-6 * scale && !(dir && Math.sign(-last) !== dir) && !(out.length && T - out.at(-1)!.t < T / N)) out.push({ type: 'when', a: '', t: T, snap: sim.end });
  let grids = scanned.get(sim); if (!grids) scanned.set(sim, grids = new Map()); grids.set(expr, grid);
  table.set(key, out); return out;
}
/** 答案里用到的、在 vals 里定义成读数的字母 */
function lettersOf(a: Ask, known: Record<string, number>): string[] {
  if (typeof a.answer !== 'string' || !a.vals) return [];
  try { return [...dependencies(a.answer).names].filter((n) => a.vals![n] !== undefined && !(n in known)); } catch { return []; }
}
/** 答案的式子和 expr 是不是同一回事：把每个读数都换成随便取的数，两边还相等，就只是换了写法，相等说明不了答案对 */
function sameThing(a: Ask, vars: Record<string, number>): boolean {
  const when = (sp: EventSpec | undefined) => JSON.stringify(sp ?? 'end'), draw = (key: string) => { let h = 7; for (const ch of key) h = (h * 31 + ch.codePointAt(0)!) % 1000003; return .6 + h / 1000003; };
  const read = (expr: string, at: EventSpec | undefined, depth = 0): number => {
    if (depth > 8) return NaN; const names = dependencies(expr).names, own: Record<string, number> = { t: draw(when(at)) };
    for (const [k, sp] of Object.entries(a.times ?? {})) own[k] = draw(when(sp));
    for (const [k, v] of Object.entries(a.vals ?? {})) if (names.has(k)) own[k] = read(v.expr, v.at ?? at, depth + 1);
    const fns = Object.fromEntries(Object.keys(SNAP_ARITY).map((name) => [name, (...args: (number | string)[]) => { const last = String(args.at(-1)), sp = args.length > 1 ? a.times?.[last] : undefined; return draw(`${name}(${(sp ? args.slice(0, -1) : args).join()})@${when(sp ?? at)}`); }]));
    return evaluate(expr, { vars: { ...own, ...vars }, fns });
  };
  try { const x = read(a.expr!, a.at), y = read(String(a.answer), a.at); return !(Math.abs(x - y) > 1e-9 * Math.max(1, Math.abs(x))); } catch { return true; }
}
function findEvent(sim: SimResult, sp: EventSpec) {
  const e = eventOf(sim, sp);
  // 带电粒子、自写方程、电路等在碰撞、突变、拨开关的那一刻记的是突变后的样子：要“碰前”就取紧挨着它的前一刻
  if (e && sp.phase === 'before' && !e.before) { const exact = exactSnap.get(sim); if (exact) return { ...e, snap: exact(Math.max(0, e.t - 1e-9 * sim.end.t)) }; }
  return e;
}
function eventOf(sim: SimResult, sp: EventSpec): SimResult['events'][number] | undefined {
  if (sp.event !== 'when') return findRecorded(sim, sp);
  const all = crossingsOf(sim, sp.expr ?? '0', sp.dir), n = sp.n ?? 1;
  return all[n - 1] ?? (n === all.length + 1 ? touchOf(sim, sp.expr ?? '0', sp.dir, all.at(-1)?.t ?? 0) : undefined);
}
/** 没有越过 0、但刚好碰到 0 的时刻（恰好到达又折回、恰好停在那里）：离 0 不到全程幅度的百万分之一就算到了 */
function touchOf(sim: SimResult, expr: string, dir: number | undefined, after: number): SimResult['events'][number] | undefined {
  const key = `${expr}|${dir ?? 0}|碰${after}`; let table = crossings.get(sim); if (!table) crossings.set(sim, table = new Map());
  const hit = table.get(key); if (hit) return hit[0];
  const snapAt = snapper(sim), value = (t: number) => { try { return evalOn(scope!.P, scope!.vars, sim, { type: 'when', a: '', t, snap: snapAt(t) }, expr).value; } catch { return NaN; } };
  // 事件记录的那一刻（停下、碰撞）是准的，和等分的时刻一起看
  const T = sim.end.t, grid = new Map(scanned.get(sim)!.get(expr)!), times = [...new Set([...grid.keys(), ...sim.events.map((e) => e.t)])].filter((t) => t >= after).sort((a, b) => a - b), v = times.map((t) => grid.get(t) ?? value(t));
  const scale = Math.max(0, ...v.filter(Number.isFinite).map(Math.abs)), out: SimResult['events'] = [];
  for (let i = 1, far = false; i < times.length && !out.length; i++) {
    if (Math.abs(v[i - 1]) > 1e-3 * scale) far = true;
    if (!far || !Number.isFinite(v[i]) || (dir && Math.sign(-v[i - 1]) !== dir) || Math.abs(v[i]) > Math.abs(v[i - 1]) || Math.abs(v[i + 1] ?? Infinity) < Math.abs(v[i])) continue;
    // 前后一格只变了这么一点，格内不可能再降到 0（一直不变的一段也在这里跳过），不用细找
    if (Math.abs(v[i]) > 1e-6 * scale + 3 * (Math.max(Math.abs(v[i - 1]), Math.abs(v[i + 1] ?? 0)) - Math.abs(v[i]))) continue;
    let a = times[i - 1], b = times[i + 1] ?? T, best = times[i], low = Math.abs(v[i]);
    for (let k = 0; k < 60 && low > 1e-6 * scale && b > a; k++) { const p = a + (b - a) / 3, q = b - (b - a) / 3, x = Math.abs(value(p)), y = Math.abs(value(q)); if (x < low) { low = x; best = p; } if (y < low) { low = y; best = q; } if (x < y) b = q; else a = p; }
    if (low <= 1e-6 * scale) out.push({ type: 'when', a: '', t: best, snap: snapAt(best) });
  }
  table.set(key, out); return out[0];
}

/** 取值时用到的事件里，哪一个没有发生：先看取值时刻，再看式子里的 times、vals 别名 */
function missingEvent(sim: SimResult, at: EventSpec | undefined, expr: string, times?: Times, vals?: Vals, seen = new Set<string>()): string {
  // “某个量到达某值时”从没发生，可能是判断式里的量根本不存在：把这个原因说出来，不让人去查物理过程
  const named = (sp: EventSpec) => { let why = ''; if (sp.event === 'when' && !sim.failure) for (const e of [sim.events[0], sim.events.at(-1)!]) try { evalOn(scope!.P, scope!.vars, sim, e, sp.expr ?? '0'); why = ''; break; } catch (x) { why = `。判断式算不出：${(x as Error).message}`; } return JSON.stringify(sp) + why; };
  if (at && !findEvent(sim, at)) return named(at);
  for (const n of dependencies(expr).names) {
    if (times?.[n] && !findEvent(sim, times[n])) return `${n} = ${named(times[n])}`;
    if (vals?.[n] && !seen.has(n)) { seen.add(n); const q = missingEvent(sim, vals[n].at, vals[n].expr, times, vals, seen); if (q) return q; }
  }
  return '';
}

function evalAt(P: Problem, vars: Record<string, number>, sim: SimResult, at: EventSpec | undefined, expr: string, times?: Times, vals?: Vals, boolean: boolean | Rounded = false, active = new Set<string>()): { value: number; t?: number; missing: boolean } {
  scope = { P, vars };
  // 中止不是 end：只允许明确指向已完成事件，或与终态无关的代数量。
  if (sim.failure && (!at || at.event === 'end') && (SNAP_FN.test(expr) || dependencies(expr).names.has('t'))) throw new Error(sim.failure.message);
  const e = at ? findEvent(sim, at) : sim.failure ? sim.events[0] : sim.events[sim.events.length - 1];
  if (!e && sim.failure) throw new Error(sim.failure.message);
  return evalOn(P, vars, sim, e, expr, times, vals, boolean, active);
}

function evalOn(P: Problem, vars: Record<string, number>, sim: SimResult, e: SimResult['events'][number] | undefined, expr: string, times?: Times, vals?: Vals, boolean: boolean | Rounded = false, active = new Set<string>()): { value: number; t?: number; missing: boolean } {
  scope = { P, vars };
  if (!e) return { value: NaN, t: undefined, missing: true };
  const extra: Record<string, number> = { t: e.t };
  const dependency = dependencies(expr), used = dependency.names;
  for (const [k, spec] of Object.entries(times ?? {})) {
    if (!used.has(k)) continue;
    const te = findEvent(sim, spec);
    if (!te) { if (sim.failure) throw new Error(sim.failure.message); return { value: NaN, t: undefined, missing: true }; }
    extra[k] = te.t;
  }
  for (const [k, v] of Object.entries(vals ?? {})) {
    if (!used.has(k)) continue;
    if (active.has(k)) throw new Error(`vals 别名循环引用：${[...active, k].join(' → ')}`);
    active.add(k);
    let r: ReturnType<typeof evalAt>; try { r = evalAt(P, vars, sim, v.at, v.expr, times, vals, false, active); } finally { active.delete(k); }
    if (r.missing) return { value: NaN, t: undefined, missing: true };
    extra[k] = r.value;
  }
  const masses = Object.fromEntries(sim.geo.bodies.map((b) => [b.id, b.m]));
  const base = snapFns(e.snap, sim.start, masses, vars.g, sim.stages), fns: NonNullable<Env['fns']> = { ...base };
  for (const name of dependency.calls) { const fn = base?.[name]; if (!fn) continue; fns[name] = (...args) => {
    const n = SNAP_ARITY[name];
    if (['W', 'Ix', 'Iy'].includes(name)) {
      const id = String(args[0]); if (!sim.geo.bodies.some((b) => b.id === id)) throw new Error(`${name}() 引用的物体 ${id} 不存在`);
      if (args.length === 2 && times?.[String(args[1])]) throw new Error(`${name}() 的第二个参数 ${args[1]} 是时刻别名；要读全部力在该时刻的累计值写 ${name}(${id},合力,${args[1]})`);
      if (args.length >= 2) {
        const names = new Set<string>(); if (P.scene.bodies?.some((b) => b.id === id && b.drive)) { names.add('驱动力'); names.add('外界'); } for (const e of sim.events) for (const k of Object.keys(e.snap.work?.[id] ?? {})) { names.add(k.slice(0, k.lastIndexOf('@'))); names.add(k.slice(k.lastIndexOf('@') + 1)); }
        if (args[1] !== '合力' && ![...names].some((k) => forceKeyMatches(`${k}@`, args[1]) || k === String(args[1]))) throw new Error(`${name}(${id},${args[1]})：${id} 在过程中没有受到叫 ${args[1]} 的力，受到的有：${[...names].filter(Boolean).join('、') || '无'}`);
      }
    }
    if (['Q', 'path', 'count'].includes(name)) {
      const bodies = new Set(sim.geo.bodies.map((b) => b.id)), surfaces = new Set(sim.geo.surfaces.map((b) => b.id));
      for (let i = 0; i < Math.min(n, args.length); i++) {
        const id = String(args[i]); if (args.length <= n && times?.[id]) throw new Error(`${name}() 的对象参数与时刻别名 ${id} 有歧义，请用 vals 的 at 转发`);
        const valid = name === 'path' ? (i === 0 ? bodies : surfaces).has(id) : bodies.has(id) || surfaces.has(id) || name === 'Q' && (id === '碰撞' || id === '爆炸');
        if (!valid) throw new Error(`${name}() 引用的对象 ${id} 不存在`);
      }
    }
    if (args.length <= n) return fn(...args);
    if (args.length !== n + 1) throw new Error(`${name}() 参数个数不对`);
    const alias = args[n], sp = typeof alias === 'string' ? times?.[alias] : undefined;
    if (!sp) throw new Error(`${name}() 的时刻参数必须是 asks.times 中声明的事件别名，如 v(A,t1)`);
    const selected = findEvent(sim, sp); if (!selected) throw new Error(sim.failure?.message ?? `事件别名 ${alias} 没有发生`);
    return snapFns(selected.snap, sim.start, masses, vars.g, sim.stages)![name](...args.slice(0, n));
  }; }
  const env = { vars: { ...vars, ...extra }, fns }, value = boolean ? +evaluateBoolean(expr, env, (src) => amplitude(P, vars, sim, src, times, vals), typeof boolean === 'function' ? boolean : undefined) : evaluate(expr, env);
  if (!Number.isFinite(value)) throw new Error(`取值 ${expr} 不是有限数值，请检查除零、根号及事件时刻`);
  return { value, t: e.t, missing: false };
}

/** expr 里有没有取某一时刻的量（快照里的取值函数） */
const SNAP_FN = /\b(val|z|T|Is|I|U|P|Vn|x|y|cx|vx|vy|v|dx|dy|rel|a|N|polar|angle|KE|PE|Q|Ep|Fs|path|count|W|Ix|Iy|F_drive|P_drive)\s*\(/;
const CUMULATIVE = /\b(Q|path|dx|dy|count|W|Ix|Iy)\s*\(/;

/** 过程实际结束的时刻：到时长上限时物体若早已全部停下，就截到最后一次转折 */
function settledEnd(sim: SimResult): number {
  const moving = Object.values(sim.end.bodies).some((b) => Math.hypot(b.vx, b.vy) > 1e-6);
  const evs = sim.events.filter((e) => e.type !== 'end');
  return moving || !evs.length ? sim.end.t : Math.max(...evs.map((e) => e.t));
}

/** 一处取值用到的全部事件时刻：at（没写或写 end 时，取 expr 最后一次变化的时刻）、times 里的、vals 里的 */
function usedTimes(P: Problem, vars: Record<string, number>, sim: SimResult, at: EventSpec | undefined, expr: string, times?: Times, vals?: Vals): number[] {
  const ts: number[] = [];
  const add = (sp: EventSpec | undefined, ex: string) => {
    if (sp && sp.event !== 'end') { const e = findEvent(sim, sp); if (e) ts.push(e.t); return; }
    if (!SNAP_FN.test(ex)) return;                              // 不取任何时刻的量（常量 v0，或只用 times、vals 里的时刻和值）
    ts.push(settleTime(P, vars, sim, ex, times, vals));
    if (CUMULATIVE.test(ex) && !times && !vals) ts.push(0);       // 生热、路程、位移是从开始累积的
  };
  add(at, expr);
  for (const sp of Object.values(times ?? {})) add(sp, '0');
  for (const v of Object.values(vals ?? {})) add(v.at, v.expr);
  return ts;
}

/** "结束时"的量最后一次变化的时刻：从后往前看各事件时刻的值，直到和结束时的值不同为止 */
function settleTime(P: Problem, vars: Record<string, number>, sim: SimResult, expr: string, times?: Times, vals?: Vals): number {
  const evs = sim.events;
  const at = (i: number) => { try { return evalOn(P, vars, sim, evs[i], expr, times, vals).value; } catch { return NaN; } };
  const last = at(evs.length - 1);
  if (!Number.isFinite(last)) return sim.end.t;
  let k = evs.length - 1;
  while (k > 0) { const v = at(k - 1); if (!(Math.abs(v - last) <= 1e-9 * Math.max(1, Math.abs(last)))) break; k--; }
  return evs[k].t;
}

/** 这一问播放的时段：从用到的最早事件到最晚事件（问题本身、各步核对项都算）。
 *  求反解出的量（如 L、λ，expr 里不取任何时刻的值）取它所用条件的事件时刻；只用到一个时刻时从开始播到它 */
function spanOf(P: Problem, vars: Record<string, number>, sim: SimResult, a: Ask, steps: Step[]): [number, number] {
  const conds = P.conditions ?? [];
  const timeless = !a.at && !a.times && !a.vals && !SNAP_FN.test(a.option?.claim ?? a.expr ?? '');
  const own = timeless && !a.option?.claim && conds.some((c) => c.at || c.just)
    // "恰好发生 / 不发生"的分界：那个事件在解出的结果里可能不出现，播到运动结束
    ? conds.flatMap((c) => [...(c.at ? usedTimes(P, vars, sim, c.at, c.eq ?? '0', c.times, c.vals) : []), ...(c.just ? [findEvent(sim, c.just)?.t ?? settledEnd(sim)] : [])])
    : usedTimes(P, vars, sim, a.at, a.option?.claim ?? a.expr ?? '0', a.times, a.vals);
  const stepTs = [...steps.flatMap((st) => { const e = st.at ? findEvent(sim, st.at) : undefined; return e ? [e.t] : []; }), ...steps.flatMap((st) => (st.check ? usedTimes(P, vars, sim, st.check.at, st.check.expr, { ...a.times, ...st.check.times }, { ...a.vals, ...st.check.vals }) : []))].filter(Number.isFinite);
  const ownTs = own.filter(Number.isFinite), ts = [...ownTs, ...stepTs];
  const end = settledEnd(sim);
  if (!ts.length) return [0, end];
  let lo = Math.min(...ts); const hi = Math.max(...ts);
  // 最早的时刻来自讲解步骤：步骤讲的是“到这一刻为止”的过程，从这一段的开头播起
  if (stepTs.length && Math.min(...stepTs) <= lo + 1e-9 && (!ownTs.length || Math.min(...stepTs) < Math.min(...ownTs) - 1e-9)) lo = Math.max(0, ...sim.events.filter((e) => e.type !== 'time' && e.t < lo - 1e-9).map((e) => e.t));
  // 由已知条件反解出来的量（求直径、质量）：条件说的是整个过程，从头播，学生先看到前因
  if (own !== undefined && timeless && conds.some((c) => c.at || c.just) && hi > 1e-6) return [0, hi];
  if (hi - lo > 1e-6) return [lo, hi];
  if (hi > 1e-6) return [0, hi];
  // 只用到开始时刻（如开始时的加速度）：播到第一次转折
  const next = sim.events.find((e) => e.t > 1e-6);
  return [0, next ? next.t : end];
}

// 反解保留原有采样时刻与插值，只关闭表达式无法访问的画面受力清单。
function residuals(P: Problem, u: Record<string, number>): number[] {
  try {
    const { vars, sim } = run(P, u, 0, eventsOf(P.conditions ?? []), false, false);
    return (P.conditions ?? []).map((c) => evalAt(P, vars, sim, c.at, c.eq!, c.times, c.vals).value);
  } catch { return (P.conditions ?? []).map(() => NaN); }
}

/** 求好的未知量，可以存成文件。核对时要用：scale 是各条件归一用的大小；other 是“恰好”类分界另一侧的取值 */
export type SolvedUnknowns = { values: Record<string, number>; determined: string[]; custom?: string[]; scale?: number[]; other?: number };
/** 题库题的未知量提前求好存起来（tools/求解.ts），打开时只核对一遍：反解要试算几百次，最慢的题要等半分钟 */
export type UnknownStore = { get(key: string): SolvedUnknowns | undefined; set?(key: string, value: SolvedUnknowns): void };
type Found = { values: Record<string, number>; determined: Set<string>; customDetermined: Set<string>; scale?: number[]; other?: number };
/** 条件有几组解。只看条件分不出是哪一组；能用答案认出来时照样演示，但不算核验（见 solveSingle） */
class ManyRoots extends Error { roots: Record<string, number>[]; rest: Problem['conditions'] = []; constructor(message: string, roots: Record<string, number>[]) { super(message); this.roots = roots; } }
/** 决定未知量的全部输入。文字、答案和解答改了不影响 */
export const unknownsKey = (P: Problem) => { let h = 2166136261; for (const c of JSON.stringify([P.constants, P.params, P.unknowns, P.conditions, P.scene])) { h ^= c.codePointAt(0)!; h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
/** 存好的值代回去模拟：条件仍然成立（“恰好”类：分界一侧发生、另一侧不发生）才采用，否则照常求解 */
function stillHolds(P: Problem, k: SolvedUnknowns): boolean {
  const names = Object.keys(P.unknowns ?? {});
  if (names.length !== Object.keys(k.values).length || names.some((n) => !Number.isFinite(k.values[n]))) return false;
  const just = P.conditions?.find((c) => c.just)?.just;
  try {
    if (!just) { const r = residuals(P, k.values); return r.length > 0 && r.every((v, i) => same(v / (k.scale?.[i] || 1), 0)); }
    const happens = (x: number) => { const r = run(P, { [names[0]]: x }, 0, [just], false, false); scope = { P, vars: r.vars }; return !!findEvent(r.sim, just); };
    return k.other !== undefined && happens(k.values[names[0]]) && !happens(k.other);
  } catch { return false; }
}

/** 反解未知数。range 只是搜索范围：真实解落在外面一点时（字母题换了第二组数值、AI 估得偏窄），放宽 4 倍再找一次；还不行就报原来的错 */
function solveUnknowns(P: Problem): Found {
  try { return solveWithin(P, 1); }
  catch (e) {
    if (!/残差未收敛|找不到有效条件|两端事件是否发生的情况相同/.test((e as Error).message)) throw e;
    try { return solveWithin(P, 4); } catch { throw e; }
  }
}
/** 未知数多于 3 个：先试出每个条件和哪几个未知数有关，能分批（每批不超过 3 个）就逐批求；分不开的照旧不求 */
function solveInStages(P: Problem): Found {
  const all = P.unknowns ?? {}, names = Object.keys(all), conds = P.conditions ?? [];
  if (names.length <= 3 || conds.some((c) => c.just || !c.eq)) return solveUnknowns(P);
  const known: Record<string, number> = { g: 9.8 }; evalGiven(P, known, new Set(names), new Set(names));
  const range = names.map((n) => all[n].range.map((v) => evaluate(v, { vars: known })) as [number, number]), at = (i: number, f: number) => range[i][0] + (range[i][1] - range[i][0]) * f;
  const needs = conds.map(() => new Set<string>()), differ = (a: number, b: number) => Number.isFinite(a) !== Number.isFinite(b) || Math.abs(a - b) > 1e-9 * Math.max(1e-12, Math.abs(a), Math.abs(b));
  for (const f of [.31, .57, .74]) {
    const base = Object.fromEntries(names.map((n, i) => [n, at(i, f)])), r0 = residuals(P, base);
    names.forEach((n, i) => { for (const q of [.13, .88]) residuals(P, { ...base, [n]: at(i, q) }).forEach((r, k) => { if (differ(r, r0[k])) needs[k].add(n); }); });
  }
  const values: Record<string, number> = {}, determined = new Set<string>(), customDetermined = new Set<string>(), scale: number[] = conds.map(() => 1), used = new Set<number>();
  const pick = (list: string[], size: number, from = 0): string[][] => size ? list.slice(from).flatMap((n, i) => pick(list, size - 1, from + i + 1).map((q) => [n, ...q])) : [[]];
  while (Object.keys(values).length < names.length) {
    const left = names.filter((n) => !(n in values));
    const group = [1, 2, 3].flatMap((size) => pick(left, size).map((U) => ({ U, own: conds.map((_, k) => k).filter((k) => !used.has(k) && [...needs[k]].some((n) => U.includes(n)) && [...needs[k]].every((n) => n in values || U.includes(n))) })).filter((q) => q.own.length >= size))[0];
    if (!group) throw new Error('最多同时反解 3 个未知数；请补充已知量或拆分独立阶段，不能把有限搜索当作高维唯一性证明');
    const fixed = Object.fromEntries(left.filter((n) => !group.U.includes(n)).map((n) => [n, at(names.indexOf(n), .5)]));
    let got: Found;
    try { got = solveUnknowns({ ...P, params: { ...P.params, ...values, ...fixed }, unknowns: Object.fromEntries(group.U.map((n) => [n, all[n]])), conditions: group.own.map((k) => conds[k]) }); }
    catch (e) { if (e instanceof ManyRoots) { e.roots = e.roots.map((r) => ({ ...values, ...r })); e.rest = conds.filter((_, k) => !used.has(k) && !group.own.includes(k)); } throw e; }
    Object.assign(values, got.values); got.determined.forEach((n) => determined.add(n)); got.customDetermined.forEach((n) => customDetermined.add(n));
    group.own.forEach((k, i) => { used.add(k); scale[k] = got.scale?.[i] || 1; });
  }
  if (residuals(P, values).some((r, k) => !same(r / scale[k], 0))) throw new Error('给定范围内条件残差未收敛，未知数没有求出：分批求出的值代回去不能满足全部条件。请检查条件是否互相矛盾');
  return { values, determined, customDetermined, scale };
}
/** 先在范围里粗扫，再用阻尼最小二乘（LM）细化；"恰好"类条件用二分 */
function solveWithin(P: Problem, widen: number): Found {
  const names = Object.keys(P.unknowns ?? {});
  if (names.length > 3) throw new Error('最多同时反解 3 个未知数；请补充已知量或拆分独立阶段，不能把有限搜索当作高维唯一性证明');
  if (!names.length) return { values: {}, determined: new Set(), customDetermined: new Set() };
  const known: Record<string, number> = { g: 9.8 };
  evalGiven(P, known, new Set(names), new Set(names));
  const ranges = names.map((n): [number, number] => {
    const [lo, hi] = P.unknowns![n].range.map((v) => evaluate(v, { vars: known }));
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo >= hi) throw new Error(`unknowns.${n}.range 必须由已知参数给出有限且递增的范围`);
    if (widen === 1) return [lo, hi];
    return lo > 0 ? [lo / widen, hi * widen] : hi < 0 ? [lo * widen, hi / widen] : [lo - (hi - lo), hi + (hi - lo)];
  });
  const just = P.conditions?.find((c) => c.just);
  if (just) {
    if (names.length !== 1) throw new Error('"恰好"类条件目前只支持一个未知数');
    const [lo0, hi0] = ranges[0];
    const happens = (x: number) => { try { const r = run(P, { [names[0]]: x }, 0, [just.just!], false, false); scope = { P, vars: r.vars }; return !!findEvent(r.sim, just.just!); } catch (e) { throw new Error(`临界试算 ${names[0]}=${x} 失败：${(e as Error).message}。这不等于事件未发生；请修正场景或范围`); } };
    let lo = lo0, hi = hi0;
    const hLo = happens(lo), hHi = happens(hi);
    if (hLo === hHi) throw new Error(`unknowns.${names[0]}.range 两端事件是否发生的情况相同，找不到"恰好"的分界；请让范围两端分别发生和不发生 ${JSON.stringify(just.just)}，并检查 tMax 与 until`);
    for (let it = 0; it < 45; it++) { const mid = (lo + hi) / 2; if (happens(mid) === hLo) lo = mid; else hi = mid; }
    // 保留发生侧的夹逼端点，才能在临界事件处读数；区间宽度已收敛至浮点精度。
    const source = expressionSource(P, 't', just.just);
    return { values: { [names[0]]: hLo ? lo : hi }, determined: new Set(source === 'engine' ? names : []), customDetermined: new Set(source === 'custom' ? names : []), other: hLo ? hi : lo };
  }
  if ((P.conditions ?? []).filter((c) => c.eq).length < names.length) throw new Error('未知数未由足够的条件决定，不能作为引擎反解结果');
  const norm = (r: number[]) => (r.some((x) => !Number.isFinite(x)) ? Infinity : Math.hypot(...r));
  const G = names.length === 1 ? 40 : names.length === 2 ? 16 : 7;
  const scanned: { x: number; value: number }[] = [];
  let best: number[] = ranges.map(([a, b]) => (a + b) / 2), bestN = Infinity;
  const grid: { x: number[]; r: number[] }[] = [], residualCache = new Map<string, number[]>();
  const raw = (x: number[]) => { const key = JSON.stringify(x); if (!residualCache.has(key)) residualCache.set(key, residuals(P, Object.fromEntries(names.map((nm, i) => [nm, x[i]])))); return residualCache.get(key)!; };
  for (let c = 0; c < G ** names.length; c++) {
    let k = c;
    const x = ranges.map(([a, b]) => { const i = k % G; k = Math.floor(k / G); return a + ((b - a) * (i + 0.5)) / G; });
    grid.push({ x, r: raw(x) });
  }
  // 每个条件按它在范围内的典型大小（粗扫残差绝对值的中位数）归一：条件整体乘一个常数不改变反解结果和多根判断
  // 本来是 0、只剩计算误差的点（活塞顶住以后剩下的体积）不算进典型大小
  const scale = (grid[0]?.r ?? []).map((_, i) => { const all = grid.map((g) => Math.abs(g.r[i])).filter(Number.isFinite), top = Math.max(0, ...all), v = all.filter((y) => y > 1e-12 * top).sort((p, q) => p - q); return v.length ? v[Math.floor(v.length / 2)] : 1; });
  const unit = (r: number[]) => r.map((v, i) => v / (scale[i] || 1));
  for (const g of grid) {
    const residual = unit(g.r);
    if (names.length === 1 && residual.length === 1) scanned.push({ x: g.x[0], value: residual[0] });
    const n = norm(residual);
    if (n < bestN) { bestN = n; best = g.x; }
  }
  const explain = (values: number[]) => {
    const u = Object.fromEntries(names.map((n, i) => [n, values[i]]));
    try {
      const { vars, sim } = run(P, u, 0, eventsOf(P.conditions ?? []), false, false);
      return (P.conditions ?? []).map((c, i) => {
        try { const r = evalAt(P, vars, sim, c.at, c.eq!, c.times, c.vals); return `条件${i + 1} ${JSON.stringify(c.at ?? { event: 'end' })}：${r.missing ? '所用事件未发生' : `残差 ${r.value}`}`; }
        catch (e) { return `条件${i + 1}：${(e as Error).message}`; }
      }).join('；');
    } catch (e) { return `试算 ${JSON.stringify(u)} 失败：${(e as Error).message}`; }
  };
  if (!Number.isFinite(bestN)) throw new Error(`在给定范围里找不到有效条件。${explain(best).replace(/[。；]+$/, '')}。请检查事件名字、n、轨道接续、初始状态及 tMax/until；不要把答案写回条件`);
  const F = (x: number[]) => unit(raw(x));
  const refine = (seed: number[], fn = F, iterations = 60) => {
  let x = seed.slice(), lambda = 1e-3, r = fn(x), stuck = 0;
  // 残差已经小到分辨极限、连试几次都不再变小：再走下去只是白白多模拟几十次
  for (let it = 0; it < iterations && norm(r) > 1e-11 && !(stuck >= 4 && norm(r) < 1e-9); it++) {
    const J = names.map((_, j) => {
      const h = 1e-7 * Math.max(1, Math.abs(x[j]));
      const xp = x.slice(); xp[j] += h;
      return fn(xp).map((v, i) => (v - r[i]) / h);
    });
    const m = names.length;
    const A = Array.from({ length: m }, (_, a) => Array.from({ length: m }, (_, b) => r.reduce((s, _v, i) => s + J[a][i] * J[b][i], 0) + (a === b ? lambda : 0)));
    const gr = names.map((_, a) => r.reduce((s, v, i) => s + J[a][i] * v, 0));
    const d = solveLin(A, gr.map((v) => -v));
    if (!d) break;
    const xn = x.map((v, i) => Math.max(ranges[i][0], Math.min(ranges[i][1], v + d[i])));
    const rn = fn(xn);
    if (norm(rn) < norm(r)) { x = xn; r = rn; lambda = Math.max(1e-12, lambda / 10); stuck = 0; } else { lambda *= 10; stuck++; }
  }
  return { x, r };
  };
  // 各未知数的单位、大小可以差很多（R0 一百多、E0 三十几）：上面的阻尼按原单位加，遇到这种题会走得很慢。没收敛时改按“占范围的几分之几”走一遍
  const refineScaled = (seed: number[]) => {
    const width = ranges.map(([a, b]) => b - a), clampTo = (v: number, j: number) => Math.max(ranges[j][0], Math.min(ranges[j][1], v));
    let x = seed.slice(), r = F(x), lambda = 1e-3;
    for (let it = 0; it < 80 && norm(r) > 1e-11; it++) {
      const J = names.map((_, j) => { const xp = x.slice(), h = (x[j] + 1e-6 * width[j] > ranges[j][1] ? -1 : 1) * 1e-6 * width[j]; xp[j] += h; return F(xp).map((v, i) => (v - r[i]) / h * width[j]); });
      const A = names.map((_, a) => names.map((_, b) => r.reduce((s, _v, i) => s + J[a][i] * J[b][i], 0) * (a === b ? 1 + lambda : 1))), d = solveLin(A, names.map((_, a) => -r.reduce((s, v, i) => s + J[a][i] * v, 0)));
      if (!d) break;
      const xn = x.map((v, j) => clampTo(v + d[j] * width[j], j)), rn = F(xn);
      if (norm(rn) < norm(r)) { x = xn; r = rn; lambda = Math.max(1e-12, lambda / 10); } else if ((lambda *= 10) > 1e9) break;
    }
    return { x, r };
  };
  const settled = (r: number[]) => r.length > 0 && r.every((v) => Number.isFinite(v) && same(v, 0));
  /** “刚好到顶、刚好离开”：过了那一刻条件一直成立（活塞顶住以后再加热位置也不变），能区分的只有开始成立的分界，取它。
   *  条件成立的一整段要连到范围的一头，另一头不成立而且没有别的根；中间一段成立（有两个分界）照旧当多解 */
  const threshold = (): number[] | undefined => {
    if (names.length !== 1 || !scanned.length) return undefined;
    const flat = (v: number) => Math.abs(v) <= 1e-9, on = scanned.map((q) => flat(q.value)), k = on.filter(Boolean).length; if (k < 3 || k === on.length || scanned.some((q) => !Number.isFinite(q.value))) return undefined;
    const tail = on.lastIndexOf(false) === on.length - 1 - k, head = on.indexOf(false) === k; if (tail === head) return undefined;
    const rest = scanned.filter((_, i) => !on[i]); if (rest.some((q) => q.value * rest[0].value < 0)) return undefined;
    let [no, yes] = tail ? [scanned[on.length - 1 - k].x, scanned[on.length - k].x] : [scanned[k].x, scanned[k - 1].x];
    for (let it = 0; it < 48 && Math.abs(yes - no) > 1e-13 * Math.max(Math.abs(yes), Math.abs(no)); it++) { const mid = (no + yes) / 2, v = F([mid])[0]; if (!Number.isFinite(v)) return undefined; if (flat(v)) yes = mid; else no = mid; }
    return [yes];
  };
  const edge = threshold();
  if (edge) {
    const from = (P.conditions ?? []).filter((c) => c.eq).map((c) => expressionSource(P, c.eq!, c.at, c.times, c.vals)), custom = from.includes('custom');
    return { values: { [names[0]]: edge[0] }, determined: new Set(!custom && from.includes('engine') ? names : []), customDetermined: new Set(custom ? names : []), scale };
  }
  let { x, r } = refine(best);
  if (!settled(r)) for (const seed of [x, best, ...grid.map((g) => ({ g, n: norm(unit(g.r)) })).filter((q) => Number.isFinite(q.n)).sort((a, b) => a.n - b.n).slice(1, 4).map((q) => q.g.x)]) { const again = refineScaled(seed); if (norm(again.r) < norm(r)) ({ x, r } = again); if (settled(r)) break; }
  if (!r.length || r.some((v) => !Number.isFinite(v) || !same(v, 0))) throw new Error(`给定范围内条件残差未收敛，未知数没有求出。${explain(x)}。请检查条件符号、单位和物理可行性；range 要覆盖真实解，不能用答案替代条件`);
  if (names.length > 1) {
    // 粗扫已经覆盖全范围：选各残差盆地和远处种子，多起点复用缓存，额外试算限额避免反解耗时失控。
    const distance = (a: number[], b: number[]) => Math.max(...a.map((v, j) => Math.abs(v - b[j]) / (ranges[j][1] - ranges[j][0])));
    const scores = grid.map((g) => norm(unit(g.r))), seeds: number[][] = [];
    grid.forEach((g, i) => {
      if (!Number.isFinite(scores[i]) || distance(g.x, best) < 1e-12) return;
      let stride = 1;
      const local = names.every(() => { const pos = Math.floor(i / stride) % G, a = pos ? scores[i - stride] : Infinity, b = pos + 1 < G ? scores[i + stride] : Infinity; stride *= G; return scores[i] <= a && scores[i] <= b; });
      if (local) seeds.push(g.x);
    });
    seeds.sort((a, b) => norm(F(a)) - norm(F(b)));
    const far = grid.filter((g, i) => Number.isFinite(scores[i])).sort((a, b) => distance(b.x, x) - distance(a.x, x))[0]?.x;
    if (far && !seeds.some((s) => distance(s, far) < 1e-12)) seeds.push(far);
    const roots = [x]; let extra = 0;
    const limited = (p: number[]) => { const key = JSON.stringify(p); if (!residualCache.has(key) && ++extra > 48) return (P.conditions ?? []).map(() => NaN); return F(p); };
    for (const seed of seeds.slice(0, 4)) {
      const candidate = refine(seed, limited, 18), apart = Math.min(...roots.map((root) => distance(root, candidate.x)));
      // 两次求出的数只差范围的万分之一以内：同一个解，只是有一次收敛得粗一些，取更准的那次
      if (norm(candidate.r) <= 1e-10 && apart > 1e-6 && apart <= 1e-4) { if (norm(candidate.r) < norm(r)) { ({ x, r } = candidate); roots[0] = x; } }
      else if (norm(candidate.r) <= 1e-10 && apart > 1e-6) {
        roots.push(candidate.x);
        throw new ManyRoots(`给定范围内条件存在多解（多个根）：${JSON.stringify(roots.map((p) => Object.fromEntries(names.map((name, j) => [name, p[j]]))))}；可能条件不独立或存在多个孤立解，请补充独立条件、事件先后或缩窄范围，不能任取一支作为已核验答案`, roots.map((p) => Object.fromEntries(names.map((name, j) => [name, p[j]]))));
      }
      if (extra >= 48) break;
    }
  }
  // 不过零的切触根也可能多解。从粗扫的各个残差极小点独立求根，不能只保留最优种子的一支。
  for (let i = 1; i + 1 < scanned.length; i++) {
    const seed = scanned[i];
    if (!Number.isFinite(seed.value) || Math.abs(seed.value) > Math.abs(scanned[i - 1].value) || Math.abs(seed.value) > Math.abs(scanned[i + 1].value)) continue;
    let other = seed.x;
    for (let it = 0; it < 60; it++) {
      const value = F([other])[0]; if (!Number.isFinite(value) || Math.abs(value) <= 1e-11) break;
      const h = 1e-7 * Math.max(1, Math.abs(other)), derivative = (F([other + h])[0] - value) / h;
      if (!Number.isFinite(derivative) || derivative === 0) break;
      let accepted = false;
      for (let back = 0; back < 30; back++) {
        const trial = Math.max(ranges[0][0], Math.min(ranges[0][1], other - value / derivative / 2 ** back)), next = F([trial])[0];
        if (Number.isFinite(next) && Math.abs(next) < Math.abs(value)) { other = trial; accepted = true; break; }
      }
      if (!accepted) break;
    }
    if (same(F([other])[0], 0) && !same(other, x[0])) throw new ManyRoots(`给定范围内条件存在多个根（${names[0]}=${other} 或 ${x[0]}）；请补充事件先后条件或缩窄范围，不能任取一支作为已核验答案`, [{ [names[0]]: other }, { [names[0]]: x[0] }]);
  }
  // 标量方程的粗扫若另有过零分支，不能把其中任意一个根当作唯一反解。
  for (let i = 1; i < scanned.length; i++) {
    const a = scanned[i - 1], b = scanned[i];
    if (!Number.isFinite(a.value) || !Number.isFinite(b.value) || a.value * b.value >= 0 || (x[0] >= a.x && x[0] <= b.x)) continue;
    let lo = a.x, hi = b.x, left = a.value, valid = true;
    for (let it = 0; it < 45; it++) {
      const mid = (lo + hi) / 2, value = F([mid])[0];
      if (!Number.isFinite(value)) { valid = false; break; }
      if (Math.sign(value) === Math.sign(left)) { lo = mid; left = value; } else hi = mid;
    }
    const other = (lo + hi) / 2;
    if (valid && same(F([other])[0], 0) && !same(other, x[0])) throw new ManyRoots(`给定范围内条件存在多个根（${names[0]}=${other} 或 ${x[0]}）；请补充事件先后条件或缩窄范围，不能任取一支作为已核验答案`, [{ [names[0]]: other }, { [names[0]]: x[0] }]);
  }
  for (let j = 0; j < names.length; j++) {
    const h = 1e-4 * (ranges[j][1] - ranges[j][0]);
    const changes = [-1, 1].some((sign) => {
      const xp = x.slice(); xp[j] = Math.max(ranges[j][0], Math.min(ranges[j][1], x[j] + sign * h));
      const shifted = F(xp);
      return shifted.some((v, k) => Number.isFinite(v) && !same(v, r[k]));
    });
    if (!changes) throw new Error(`条件不能在核对精度内分辨未知数 ${names[j]}，可能是守恒恒等式或没有有效条件`);
  }
  const J = names.map((_, j) => {
    const h = 1e-7 * Math.max(1, Math.abs(x[j])), xp = x.slice(); xp[j] += h;
    return F(xp).map((v, i) => (v - r[i]) / h);
  });
  const scaled = J.map((col) => { const scale = Math.max(...col.map(Math.abs)); return col.map((v) => scale ? v / scale : 0); });
  const gram = names.map((_, a) => names.map((_, b) => scaled[a].reduce((s, v, k) => s + v * scaled[b][k], 0)));
  // 列归一化后检查独立性，拒绝恒等式和缺条件。此阈值只判矩阵秩，不改答案核对容差。
  const rank = gram.map((row) => row.slice());
  for (let k = 0; k < names.length; k++) {
    let p = k; for (let j = k + 1; j < names.length; j++) if (Math.abs(rank[j][k]) > Math.abs(rank[p][k])) p = j;
    if (!Number.isFinite(rank[p][k]) || Math.abs(rank[p][k]) < 1e-9) throw new Error('条件不独立，未知数未被唯一决定');
    [rank[k], rank[p]] = [rank[p], rank[k]];
    for (let j = k + 1; j < names.length; j++) { const f = rank[j][k] / rank[k][k]; for (let q = k; q < names.length; q++) rank[j][q] -= f * rank[k][q]; }
  }
  const determined = new Set<string>(), customDetermined = new Set<string>();
  (P.conditions ?? []).forEach((c, k) => {
    if (!c.eq) return;
    const source = expressionSource(P, c.eq, c.at, c.times, c.vals); if (source !== 'engine' && source !== 'custom') return;
    const response = solveLin(gram, scaled.map((col) => col[k]));
    response?.forEach((v, j) => { if (Math.abs(v) > 1e-9) (source === 'engine' ? determined : customDetermined).add(names[j]); });
  });
  for (const k of customDetermined) determined.delete(k);
  return { values: Object.fromEntries(names.map((nm, i) => [nm, x[i]])), determined, customDetermined, scale };
}

/** 一问所在的"情景"：题目本身，或者这一问改了条件、带了自己的未知数 */
function scenarioOf(P: Problem, a: Ask): Problem {
  if (!a.with && !a.unknowns && !a.conditions && !a.scene) return P;
  const params = { ...(P.params ?? {}) };
  for (const [k, v] of Object.entries(a.with ?? {})) {
    const old = params[k];   // "m1":"2*m1" 指原来的 2 倍
    params[k] = typeof v === 'string' && old !== undefined && dependencies(v).names.has(k) ? sourceOf(parseExpression(v), { [k]: parseExpression(paramValue(old)) }) : v;
  }
  const inherited = { ...(a.scene ? {} : P.unknowns) };
  for (const k of Object.keys(a.with ?? {})) delete inherited[k];
  return { ...P, params, scene: a.scene ?? P.scene, unknowns: a.unknowns ?? inherited, conditions: a.conditions ?? (a.scene ? [] : P.conditions),
    asks: [{ ...a, scene: undefined, with: undefined, unknowns: undefined, conditions: undefined }], solution: { [a.id]: solutionFor(P, a.id) ?? [] } };
}

/** 这一问的解题过程：编号完全一致优先；AI 常把 (1a)(1b) 的过程统一写在 "1" 下，这时按前缀归给该组的第一问 */
export function solutionFor(P: Problem, id: string): Step[] | undefined {
  const sol = P.solution ?? {};
  if (sol[id]) return sol[id];
  const key = Object.keys(sol).find((k) => !P.asks.some((a) => a.id === k) && id.startsWith(k));
  if (!key) return undefined;
  const first = P.asks.find((a) => a.id.startsWith(key));
  return first?.id === id ? sol[key] : undefined;
}

/** “第几次”写成含已知量的式子时（第 k 次碰撞），按当前数值换成整数 */
function countsFilled(P: Problem): Problem {
  if (!/"n":"/.test(JSON.stringify([P.scene, P.conditions, P.asks, P.solution]))) return P;
  const Q = structuredClone(P), base = (() => { try { return baseVars(P, {}); } catch { return { g: 9.8 } as Record<string, number>; } })();
  const fill = (x: unknown, vars: Record<string, number>): void => {
    if (!x || typeof x !== 'object') return;
    const e = x as { event?: unknown; n?: unknown };
    if (typeof e.event === 'string' && typeof e.n === 'string') { try { const n = evaluate(e.n, { vars }); if (Math.abs(n - Math.round(n)) < 1e-9 && n >= 1) e.n = Math.round(n); } catch { /* 算不出就留着，由事件查找说明 */ } }
    Object.values(x).forEach((v) => fill(v, vars));
  };
  fill([Q.scene, Q.conditions], base);
  for (const a of Q.asks) { const vars = { ...base }; for (const [k, v] of Object.entries(a.with ?? {})) try { vars[k] = evaluate(paramValue(v as Param), { vars }); } catch { /* 同上 */ } fill(a, vars); fill(solutionFor(Q, a.id), vars); }
  return Q;
}
/** 回复里给出的未知量的值：写在 params 里的，或某一问的 expr 就是它、有答案的 */
function claimedRoot(P: Problem): Record<string, number> | undefined {
  const names = Object.keys(P.unknowns ?? {}), vars: Record<string, number> = { g: 9.8 }, out: Record<string, number> = {}; if (!names.length) return undefined;
  for (const [k, v] of Object.entries({ ...P.constants, ...P.params })) try { vars[k] = evaluate(paramValue(v as Param), { vars }); } catch { /* 依赖未知量的已知式子，不需要 */ }
  for (let round = 0; round < 2; round++) for (const n of names) if (!(n in out)) {
    const source = P.params?.[n] !== undefined ? paramValue(P.params[n]) : P.asks.find((a) => a.expr?.trim() === n && a.answer !== undefined && typeof a.answer !== 'boolean')?.answer;
    try { const v = source === undefined ? NaN : evaluate(source as Num, { vars }); if (Number.isFinite(v)) out[n] = vars[n] = v; } catch { /* 下一轮再试 */ }
  }
  return names.every((n) => n in out) ? out : undefined;
}
/** 回复里给的那组值是不是真的满足全部条件：先在它附近 2% 内求一次，求不出再直接代回去看 */
function rootNear(P: Problem, claimed: Record<string, number>): Record<string, number> | undefined {
  const at = (f: (n: string, v: number) => number) => Object.fromEntries(Object.entries(claimed).map(([n, v]) => [n, f(n, v)]));
  const Q = countsFilled(P);
  try { return solveInStages({ ...Q, unknowns: Object.fromEntries(Object.entries(claimed).map(([n, v]) => { const d = Math.max(Math.abs(v) * .02, 1e-12); return [n, { range: [v - d, v + d] as [Num, Num] }]; })) }).values; } catch { /* 往下直接代回 */ }
  if (Q.conditions?.some((c) => c.just)) return undefined;
  const r = residuals(Q, claimed), around = [.5, .8, 1.25, 2].map((k) => residuals(Q, at((_, v) => v * k)));
  return r.length && r.every((v, i) => Math.abs(v) <= 1e-4 * Math.max(0, ...around.map((q) => Math.abs(q[i])).filter(Number.isFinite))) ? claimed : undefined;
}
/** 条件有几组解，或求出的那一组和答案对不上、而答案那一组也满足全部条件：用和答案一致的一组演示，不算核验 */
function solveSingle(P: Problem, sample = 0, store?: UnknownStore): SampleResult {
  let first: SampleResult | undefined, error: unknown;
  try { first = solveOnce(countsFilled(P), sample, store); } catch (e) { error = e; }
  if (first && !first.asks.some((a) => a.ok === false && a.source !== 'unavailable')) return first;
  const claimed = claimedRoot(P), known = first && claimed && Object.keys(claimed).every((n) => same(first!.vars[n], claimed[n]));
  const names = Object.keys(P.unknowns ?? {}), roots = error instanceof ManyRoots ? [...error.roots] : [], own = claimed && !known ? rootNear(P, claimed) : undefined;
  if (own && !roots.some((r) => Object.keys(r).every((n) => Math.abs(r[n] - own[n]) <= 1e-6 * Math.abs(own[n])))) roots.push(own);
  // 每一组解各代进去算一遍：和全部答案都对得上才用。几组都对得上时，取未知数的值就出现在答案里的那一组；还分不清就照旧报错
  const fits = roots.flatMap((root) => { try {
    const left = Object.fromEntries(Object.entries(P.unknowns ?? {}).filter(([n]) => !(n in root))), rest = Object.keys(left).length && error instanceof ManyRoots ? error.rest : [];
    const r = solveOnce(countsFilled({ ...P, params: { ...P.params, ...root }, unknowns: left, conditions: rest }), sample); if (!r.asks.some((a) => a.answerMatch === true) || r.asks.some((a) => a.ok === false)) return [];
    return [{ r, hits: r.asks.filter((a) => a.answer !== undefined && names.some((n) => Math.abs(a.answer! - r.vars[n]) <= .02 * Math.abs(r.vars[n]))).length }];
  } catch { return []; } }).sort((a, b) => b.hits - a.hits);
  if (!fits.length || fits.length > 1 && fits[0].hits === fits[1].hits) { if (first) return first; throw error; }
  const why = error instanceof Error ? error.message.split('；')[0] : '满足条件的不止一组解';
  return { ...fits[0].r, asks: fits[0].r.asks.map((a) => ({ ...a, verified: false, ok: null, claimOk: a.claimOk === false ? false : null })), label: 'AI 给出，未核验', repair: '', advice: `${why}。网站取了和答案一致的那一组来演示，没有算作核验；想让引擎核验，请补充能区分它们的条件（事件先后），或缩窄 unknowns 的 range` };
}
function solveOnce(P: Problem, sample = 0, store?: UnknownStore): SampleResult {
  const cache = new Map<string, { vars: Record<string, number>; sim: SimResult; residual: number; P: Problem; determined: Set<string>; customDetermined: Set<string> }>();
  const keyOf = (Q: Problem) => JSON.stringify([Q.scene, Q.params, Q.unknowns, Q.conditions, Q.asks, Q.solution]);
  const unknownCache = new Map<string, Found>();
  const unknownsOf = (Q: Problem) => {
    const key = keyOf(Q);
    if (!unknownCache.has(key)) {
      const id = store && Object.keys(Q.unknowns ?? {}).length ? unknownsKey(Q) : undefined, saved = id && store!.get(id);
      const u: Found = saved && stillHolds(Q, saved) ? { ...saved, determined: new Set(saved.determined), customDetermined: new Set(saved.custom) } : solveInStages(Q);
      if (id) store!.set?.(id, { values: u.values, determined: [...u.determined], ...(u.customDetermined.size ? { custom: [...u.customDetermined] } : {}), ...(u.scale ? { scale: u.scale } : {}), ...(u.other !== undefined ? { other: u.other } : {}) });
      unknownCache.set(key, u);
    }
    return unknownCache.get(key)!;
  };
  // 顶层可以只声明范围，而把实际条件放在某问。基础展示也必须用这些明确条件求值，不能填范围中点。
  const sharedNames = Object.keys(P.unknowns ?? {});
  if (sharedNames.length && !P.conditions?.length) {
    const candidates = P.asks.filter((a) => a.conditions?.length && !a.scene && sharedNames.every((k) => k in (a.unknowns ?? P.unknowns ?? {})));
    if (!candidates.length) throw new Error('共享未知数没有顶层条件，也没有小问条件，不能填任意演示值');
    const sources = candidates.map((a) => unknownsOf(scenarioOf(P, a)));
    if (P.asks.some((a) => !a.scene && !a.unknowns && !a.conditions && (a.expr || a.option?.claim))) for (const values of sources.slice(1)) for (const k of sharedNames) if (!same(values.values[k], sources[0].values[k])) throw new Error(`各问对共享未知数 ${k} 给出冲突值，请把范围与条件放到各问 unknowns/conditions`);
    unknownCache.set(keyOf(P), { values: sources[0].values, determined: new Set(sharedNames.filter((k) => sources.every((s) => s.determined.has(k)))), customDetermined: new Set(sharedNames.filter((k) => sources.some((s) => s.customDetermined.has(k)))) });
  }
  const solveScenario = (Q: Problem, every = 0) => {
    const key = `${every}|${keyOf(Q)}`;
    if (!cache.has(key)) {
      const u = unknownsOf(Q);
      const { vars, sim } = run(Q, u.values, every || sample, undefined, true);
      const residual = Math.hypot(...(Q.conditions ?? []).filter((c) => c.eq).map((c) => evalAt(Q, vars, sim, c.at, c.eq!, c.times, c.vals).value));
      cache.set(key, { vars, sim, residual, P: Q, determined: u.determined, customDetermined: u.customDetermined });
    }
    return cache.get(key)!;
  };
  const main = solveScenario(P);
  type Scenario = ReturnType<typeof solveScenario>;
  /** 改了一个条件再问（with）：顶层反解出来的量（玻璃的折射率、阻力系数）沿用原来的值，只换这个条件 */
  const kept = (a: Ask, every = 0): Scenario | undefined => {
    if (!a.with || a.unknowns || a.conditions || a.scene) return undefined;
    const names = Object.keys(P.unknowns ?? {}).filter((k) => !(k in a.with!)); if (!names.length) return undefined;
    const Q = scenarioOf(P, a), S = solveScenario({ ...Q, params: { ...Q.params, ...Object.fromEntries(names.map((k) => [k, main.vars[k]])) }, unknowns: {}, conditions: [] }, every);
    return { ...S, determined: main.determined, customDetermined: main.customDetermined };
  };
  const used = new Map<string, Scenario>();
  const askOf = (a: Ask, every = 0, keep = false): AskResult => {
    try {
      const S = keep ? kept(a, every)! : solveScenario(scenarioOf(P, a), every); scope = { P: S.P, vars: S.vars }; used.set(a.id, S);
      const read = a.expr ? evalAt(S.P, S.vars, S.sim, a.at, a.expr, a.times, a.vals) : { value: NaN, t: undefined, missing: false }, { t, missing } = read; let value = read.value;
      const times = Object.fromEntries(Object.entries(a.times ?? {}).map(([k, sp]) => [k, findEvent(S.sim, sp)?.t ?? NaN]));
      if (missing) return { id: a.id, text: a.text, value: NaN, shown: '—', ok: false, source: 'unavailable', error: `事件没有发生：${missingEvent(S.sim, a.at, a.expr!, a.times, a.vals)}` };
      let valueSource = a.expr ? expressionSource(S.P, a.expr, a.at, a.times, a.vals, S.determined, S.customDetermined) : 'ai' as Source;   // 没写 expr 的小问（读数、接线、文字答案）什么都没算，是 AI 给出，不是代数核对
      const claim = a.option?.claim, claimSource = a.option ? claim ? expressionSource(S.P, claim, a.at, a.times, a.vals, S.determined, S.customDetermined) : 'ai' : undefined;
      const cr = claim ? evalAt(S.P, S.vars, S.sim, a.at, claim, a.times, a.vals, true) : undefined;
      if (cr?.missing) throw new Error(`选项判断式的事件没有发生：${missingEvent(S.sim, a.at, claim!, a.times, a.vals)}`);
      // 说法对、但选项里写的是约数（“约为 1.5×10⁻⁷ m”）：和答案同一口径，四舍五入后一致就算成立
      const about: Rounded = (written, v) => roundedMatch(written, v, String(written), [a.option!.text, a.text, S.P.stem]) === 'yes';
      // 按约数才成立的说法，标“对”算一致；标“错”时说不清它错在数值还是别处，不算核验。不能让 AI 标什么都通过
      const rounded1 = cr ? !!evalAt(S.P, S.vars, S.sim, a.at, claim!, a.times, a.vals, about).value : false, loose = !!cr && !!cr.value !== rounded1;
      const claimValue = cr ? loose && a.option!.correct !== undefined ? a.option!.correct : !!cr.value : undefined, claimOk = claimValue === undefined || a.option?.correct === undefined || loose && a.option.correct !== rounded1 ? null : claimValue === a.option.correct;
      // 问的是给定的量（Rx），答案是各个读数的式子（Uc/Ic−Ud/Id）：读数来自模拟，核对的就是这个式子
      if (valueSource === 'algebra' && typeof a.answer === 'string' && lettersOf(a, { ...times, ...S.vars, t: 0 }).length) valueSource = expressionSource(S.P, a.answer, a.at, a.times, a.vals, S.determined, S.customDetermined);
      if (valueSource === 'engine' && a.answer !== undefined && numberOnly(a.answer) && copied(S.P, a, +evaluate(a.answer as string | number, { vars: {} }), S.vars)) valueSource = 'custom';
      const source = claimSource ?? valueSource;
      // 答案可以是时间的函数（“写出功率随时间 t 变化的关系”）：t 取这一问的时刻，times 别名取各自时刻；同名参数优先
      const readings = a.expr ? lettersOf(a, { ...times, ...S.vars, t: 0 }) : [];   // 答案“用 U、I 表示”：字母是 vals 里的读数
      let answer: number | undefined;
      if (a.expr && a.answer !== undefined && !(readings.length && sameThing(a, S.vars))) try {
        answer = readings.length ? evalAt(S.P, S.vars, S.sim, a.at, String(a.answer), a.times, a.vals).value : evaluate(a.answer, { vars: { ...(t !== undefined ? { t } : {}), ...times, ...S.vars } });
      } catch (e) { if (!/没有定义/.test((e as Error).message)) throw e; }   // 答案里的字母哪里都没给数：没法对照，这一问照常显示引擎算得的数，不算错也不算核验
      if (answer !== undefined && !Number.isFinite(answer)) throw new Error('answer 不是有限数值，请检查字母公式的定义域');
      const sol = solutionFor(P, a.id) ?? [], said = [a.answerText, a.text, S.P.stem];   // 哪里说明了结果是约数
      const steps = sol.map((st): StepResult => {
        const atT = st.at ? findEvent(S.sim, st.at)?.t : undefined;
        const frameAt = st.at ?? st.check?.at, phase = frameAt?.phase ?? (frameAt?.event === 'collide' ? 'before' : frameAt?.event === 'collided' ? 'after' : 'at');
        const frameEvent = frameAt ? findEvent(S.sim, phase === 'at' ? frameAt : { ...frameAt, phase }) : undefined;
        const frame = frameEvent ? { t: frameEvent.t, phase, snapshot: frameEvent.snap } : undefined, after = phase === 'after';
        const basis = st.basis ? (() => { try { return checkBasis(S.sim, st.basis!, (sp) => findEvent(S.sim, sp), st.at); } catch (e) { return { law: st.basis!.law, obj: st.basis!.obj ?? [], title: String(st.basis!.law), ok: false, text: `依据写得不对：${(e as Error).message}` }; } })() : undefined;
        const withBasis = (r: StepResult): StepResult => {
          if (!basis) return r;
          // 依据不成立：这一步有问题；依据成立且没写 check：这一步由引擎核验
          if (basis.ok === false) return { ...r, basis, verdict: 'bad', verified: false, reason: r.reason ?? `依据不成立：${basis.text}` };
          if (basis.ok && !st.check) return { ...r, basis, verdict: 'ok', source: 'engine', verified: true };
          return { ...r, basis, verified: !!r.verified && basis.ok !== false };
        };
        const plain: StepResult = { say: st.say, tex: st.tex, verdict: 'skip', source: 'ai', verified: false, t: atT ?? basis?.t1, after, frame, show: st.show };
        if (!st.check) return withBasis(plain);
        const r = checkStep(S.P, S.vars, S.sim, a, st, said, S.determined, S.customDetermined);
        // 核对项读不懂、没法比：这一步只当讲解，不算对也不算错。模拟自己中止了才算有问题
        if ('note' in r) return withBasis(S.sim.failure && r.note === S.sim.failure.message ? { ...plain, verdict: 'bad', source: 'unavailable', error: r.note, reason: '模拟已中止，这一步依赖未完成的过程' } : { ...plain, note: r.note });
        return withBasis({ ...plain, ...r, t: atT ?? r.t, after: after || (!st.at && st.check.at?.event === 'collided') });
      });
      // 问的是“大小”，读出来的是另一个正方向下的负值：比绝对值
      if (answer !== undefined && value < 0 && answer > 0 && asksSize(a.text, a.answerText) && (sameAnswer(answer, -value) || roundedMatch(answer, -value, a.answer, said, sol.flatMap((st) => [st.say, st.tex])) === 'yes')) value = -value;
      // 问的是“大小”，答案却写成负数（没有同时问方向）：拿大小去比，负的答案对不上
      if (answer !== undefined && value < 0 && answer < 0 && !difference(a.expr) && asksSize(a.text) && !/方向|正负|正方向/.test(a.text ?? '')) value = -value;
      const exact = answer === undefined ? null : answer !== 0 && sameAnswer(answer, value) && Math.abs(answer - value) <= askedUnit(answer, said) || (answer === 0 && !!a.expr && zeroMatches(S.P, S.vars, S.sim, a.expr, value, a.times, a.vals, a.at));
      const near = exact === false ? roundedMatch(answer!, value, a.answer, said, sol.flatMap((st) => [st.say, st.tex])) : 'no';
      // 错误的选项，answer 常写成选项自己说的那个（错的）数：和引擎对不上正说明这个选项错了，不算答案有误
      const theirs = exact === false && near !== 'yes' && a.option?.correct === false && claimOk !== false;
      const close = exact === false && near !== 'yes' && !theirs ? faint(answer!, value) ? 0 : closeTo(answer!, value, near) : undefined;
      const answerMatch = theirs || close !== undefined ? null : near === 'yes' ? true : exact, match = a.option ? answerMatch === false ? false : claimOk : answerMatch;
      const ok = match === false ? false : source === 'engine' ? match : null, verified = source === 'engine' && ok === true;
      const plotSources = a.plot ? [a.plot.x, a.plot.y].map((e) => expressionSource(S.P, e, a.at, a.times, a.vals, S.determined, S.customDetermined)) : [], plotSource = plotSources.includes('custom') ? 'custom' : plotSources.includes('engine') ? 'engine' : 'algebra';
      const span = spanOf(S.P, S.vars, S.sim, a, sol), plotContext: PlotContext | undefined = a.plot ? { vars: S.vars, at: a.at, times: a.times, vals: a.vals, window: span } : undefined;
      let plotData: [number, number, number][] | undefined, plotError: string | undefined;
      if (a.plot) try { plotData = plotPoints(S.P, S.vars, S.sim, a.plot, span[0], span[1], plotContext); if (!plotData.length) throw new Error('该问时间窗内没有可用的关系图采样点'); } catch (e) { plotError = `关系图无法生成：${(e as Error).message}`; }
      return { id: a.id, text: a.text, value, shown: a.expr ? nice(value) : claimValue !== undefined ? claimValue ? '命题成立' : '命题不成立' : String(a.answer ?? '见解答'), answer: theirs ? undefined : answer, answerMatch, ...(near === 'yes' ? { rounded: true } : close !== undefined ? { close } : {}), valueSource, source, ok, verified,
        ...(a.option ? { claimValue, claimOk, claimSource } : {}), t: cr?.t ?? t, sim: S.sim, times, steps, span, plotContext, plotSource: a.plot ? plotError ? 'unavailable' : plotSource : undefined, plotError, plotData };

    } catch (e) { return { id: a.id, text: a.text, value: NaN, shown: '—', ok: false, verified: false, source: 'unavailable', ...(a.option ? { claimSource: 'unavailable' as const, claimOk: null } : {}), error: (e as Error).message }; }
  };
  /** 沿用原来的值，还是按新条件重新反解（改了高度以后要多大的 v₀），写法上分不出来：问的就是那个量时先重新求，否则先沿用；这种理解和答案对不上、另一种对得上时用另一种 */
  const askBy = (a: Ask): [AskResult, boolean] => {
    let able = false; try { able = !!kept(a); } catch { able = !!a.with; }
    if (!able) return [askOf(a), false];
    const reads = [a.expr, a.option?.claim, ...Object.values(a.vals ?? {}).map((v) => v.expr)].some((e) => { try { return !!e && Object.keys(P.unknowns ?? {}).some((k) => dependencies(e).names.has(k)); } catch { return false; } });
    const wrong = (r: AskResult) => r.error ? 3 : r.ok === false || r.answerMatch === false || r.claimOk === false ? 2 : r.close !== undefined ? 1 : 0;
    const first = askOf(a, 0, !reads); if (!wrong(first)) return [first, !reads];
    const second = askOf(a, 0, reads); if (wrong(second) < wrong(first)) return [second, reads];
    return [askOf(a, 0, !reads), !reads];
  };
  const asks = P.asks.map((a) => {
    const [r, keep] = askBy(a), end = r.sim?.end.t ?? 0;
    // “某量到达某值”的时刻是在相邻两条记录之间插值找的：过程只占 tMax 的一小段时记录偏稀，差一点对不上就加密重算，用准的那份
    if (!closeCall(r) || !end || r.sim!.failure || exactSnap.has(r.sim!) || !/"event":"when"/.test(JSON.stringify([a, solutionFor(P, a.id) ?? []]))) return r;
    const fine = askOf(a, end / 4000, keep), faults = (x: AskResult) => +(x.ok === false || x.close !== undefined) + (x.steps ?? []).filter((s) => s.verdict === 'bad' || s.close !== undefined).length;
    return !fine.error && faults(fine) < faults(r) ? fine : r;
  });
  const label = labelOf(asks);
  const basisRepair = asks.flatMap((a) => (a.steps ?? []).map((s, i) => s.basis?.ok === false ? `- 第 (${a.id}) 问第 ${i + 1} 步写的依据「${s.basis.title}」在引擎里不成立：${s.basis.text}。请换成这段过程真正成立的规律（例如有摩擦时用能量守恒或动能定理，有外力冲量时分方向看或用动量定理），或改正研究对象、过程起止事件。` : '').filter(Boolean)).join('\n');
  const stepRepair = repairPrompt(asks.flatMap((a) => (a.steps ?? []).map((step, index) => ({ askId: a.id, askText: a.text, index, step })).filter((x) => x.step.verdict === 'bad' && x.step.claimed !== undefined && x.step.basis?.ok !== false)));
  // 判断式和 correct 对不上：把两边算出的数一起说出来，才看得出是取错了时刻、方向，还是判断式没照选项原文写
  const claimRepair = asks.flatMap((a, i) => { const o = P.asks[i].option; if (a.claimOk !== false || !o?.claim) return [];
    const S = used.get(P.asks[i].id), sides = S ? claimSides(S.P, S.vars, S.sim, P.asks[i]) : '';
    return [`- 第 (${a.id}) 问：选项的判断式「${o.claim}」按${a.claimSource === 'engine' ? '引擎的模拟' : '你写的方程'}得出 ${a.claimValue ? '真' : '假'}${sides ? `（${sides}）` : ''}，correct 写的却是 ${o.correct}。先看判断式是不是照选项原文写的（选项说错了，判断式也照错的写，correct 写 false，不要把正确结论写进去）；再看取的时刻、正方向和场景。`]; }).join('\n');
  return { vars: main.vars, sim: main.sim, asks, residual: main.residual, label, repair: [stepRepair, basisRepair, claimRepair].filter(Boolean).join('\n'), counts: verificationCounts(asks) };
}

/** 有一处“只差一点”（5% 以内）对不上 */
const closeCall = (r: AskResult) => { const near = (x?: number, y?: number) => x !== undefined && y !== undefined && Math.abs(x - y) <= .05 * Math.max(Math.abs(x), Math.abs(y)); return (r.answerMatch === false && near(r.answer, r.value)) || r.close !== undefined || r.claimOk === false || (r.steps ?? []).some((s) => s.close !== undefined || s.verdict === 'bad' && near(s.claimed, s.engine)); };
/** 差多少（占较大者的比例）；差得太多时是 undefined */
const closeTo = (claimed: number, engine: number, near: string) => { const gap = Math.abs(claimed - engine) / Math.max(Math.abs(claimed), Math.abs(engine)); return near === 'unsaid' || gap <= CLOSE ? gap : undefined; };
/** 问的是大小（速度大小、多大的力），方向另外用文字说 */
const asksSize = (...said: unknown[]) => said.some((x) => /大小|速率|多大/.test(String(x ?? '')));
/** 两个量相减（甲的速度大小减乙的）：负号有意义 */
const difference = (e?: string) => { try { const x = parseExpression(e ?? '0'); return x.kind === 'binary' && (x.op === '-' || x.op === '+'); } catch { return false; } };
/** 判断式里每个比较两边的数值，给修改提示用 */
function claimSides(P: Problem, vars: Record<string, number>, sim: SimResult, a: Ask): string {
  const out: string[] = [], show = (e: Expr) => { const s = sourceOf(e).replace(/^\((.*)\)$/, (m, q: string) => { let d = 0; for (const c of q) { if (c === '(') d++; if (c === ')' && --d < 0) return m; } return q; }); if (e.kind === 'number') return ''; try { return `${s} = ${nice(evalAt(P, vars, sim, a.at, sourceOf(e), a.times, a.vals).value)}`; } catch { return ''; } };
  const walk = (e: Expr): void => { if (e.kind === 'unary') walk(e.arg); else if (e.kind === 'binary' && ['&&', '||'].includes(e.op)) { walk(e.left); walk(e.right); } else if (e.kind === 'binary') out.push(show(e.left), show(e.right)); else if (e.kind === 'call') e.args.slice(0, 2).forEach((x) => out.push(show(x))); };
  try { walk(parseExpression(a.option!.claim!)); } catch { return ''; }
  return [...new Set(out.filter(Boolean))].slice(0, 6).join('，');
}

/** 解题步骤里写的结果和引擎核对。写了 check.at 就取那一刻；没写时依次看过程结束、这一步、这一问的时刻，哪一刻对得上就是哪一刻。
 *  value 可以是式子、真假，也可以是引擎的另一个量（两边都由模拟读出，核对的是这条关系成立）。返回 note 表示这一项没法核对。 */
function checkStep(P: Problem, vars: Record<string, number>, sim: SimResult, a: Ask, st: Step, said: (string | undefined)[], determined?: Set<string>, customDetermined?: Set<string>): Partial<StepResult> | { note: string } {
  const c = st.check!, times = { ...a.times, ...c.times }, vals = { ...a.vals, ...c.vals };
  let boolean: boolean, live: boolean, moments: (EventSpec | undefined)[];
  try {
    const left = parseExpression(c.expr), right = parseExpression(c.value), reads = (e: string) => [...dependencies(e).calls].some((f) => Object.hasOwn(SNAP_ARITY, f)), names = [...dependencies(c.value).names];
    boolean = isBooleanExpression(left);
    if (reads(c.expr) && sourceOf(left) === sourceOf(right)) return { note: '两边写的是同一个式子，没有东西可以核对' };
    if (boolean !== (typeof c.value === 'boolean' || isBooleanExpression(right)) && !(boolean && (c.value === 1 || c.value === 0))) return { note: '一边是判断、一边是数，没法核对' };
    live = reads(String(c.value)) || names.some((n) => !(n in vars) && (n === 't' || n in times || n in vals));
    moments = c.at || !(reads(c.expr) || dependencies(c.expr).names.has('t')) ? [c.at] : [undefined, st.at, a.at].filter((m, i) => !i || m);
  } catch (e) { return { note: (e as Error).message }; }
  let best: Partial<StepResult> | undefined, note = '';
  for (const at of moments) try {
    const q = live ? evalAt(P, vars, sim, at, String(c.value), times, vals, false) : undefined, claimed = q ? q.value : +evaluate(c.value, { vars });
    const r = evalAt(P, vars, sim, at, c.expr, times, vals, boolean);
    if (r.missing || q?.missing) { best ??= { verdict: 'bad', source: 'unavailable', claimed, engine: NaN, reason: `这一步核对用的事件在过程中没有发生：${missingEvent(sim, at, r.missing ? c.expr : String(c.value), times, vals)}` }; continue; }
    if (!Number.isFinite(claimed)) throw new Error('check.value 不是有限数值，请检查字母公式的定义域');
    let source = expressionSource(P, c.expr, at, times, vals, determined, customDetermined);
    if (source === 'algebra' && live) source = expressionSource(P, String(c.value), at, times, vals, determined, customDetermined);
    let match = boolean ? !!claimed === !!r.value : claimed !== 0 && verdictOf(claimed, r.value) === 'ok' && Math.abs(claimed - r.value) <= (live ? Infinity : askedUnit(claimed, [st.say, st.tex])) || Math.abs(claimed) <= (live ? 1e-9 : 0) && zeroMatches(P, vars, sim, c.expr, r.value, times, vals, at);
    // 正方向取反了、说的是“大小”：比绝对值
    const back = !match && !boolean && r.value < 0 && claimed > 0 && asksSize(st.say, st.tex, a.text) && (verdictOf(claimed, -r.value) === 'ok' || roundedMatch(claimed, -r.value, c.value, said, [st.say, st.tex]) === 'yes') ? -r.value : undefined;
    if (back !== undefined) { r.value = back; match = verdictOf(claimed, back) === 'ok'; }
    const near = match || boolean ? 'no' : roundedMatch(claimed, r.value, c.value, said, [st.say, st.tex]);
    if (near === 'yes') match = true;
    const close = match || boolean ? undefined : faint(claimed, r.value) ? 0 : closeTo(claimed, r.value, near);
    if (close !== undefined) { if (!best || best.verdict === 'bad') best = { verdict: 'skip', source: 'ai', verified: false, claimed, engine: r.value, t: r.t, close }; continue; }
    const found: Partial<StepResult> = { verdict: !match ? 'bad' : source === 'algebra' || source === 'custom' ? source : 'ok', verified: source === 'engine' && match, source, claimed, engine: r.value, t: r.t,
      rounded: near === 'yes' || undefined, reason: match ? undefined : boolean ? `引擎算出来这个判断${r.value ? '成立' : '不成立'}` : diagnose(claimed, r.value) };
    if (match) return found;
    if (!best || best.source === 'unavailable') best = found;   // 某一刻只差一点的，比另一刻差得多的更像它说的那一刻
  } catch (e) { note ||= (e as Error).message; }
  return best ?? { note };
}

function labelOf(asks: AskResult[]): Label {
  if (asks.some((a) => a.ok === false || a.steps?.some((s) => s.verdict === 'bad'))) return '有问题';
  const all = [...asks, ...asks.flatMap((a) => a.steps ?? [])];
  if (asks.every((a) => a.verified) && asks.every((a) => (a.steps ?? []).every((s) => s.verified))) return '已核验';
  if (all.some((a) => a.source === 'engine' && a.verified)) return '部分核验';
  if (all.some((a) => a.source === 'custom')) return '按 AI 方程/自定义量算出，未核验物理';
  if (all.some((a) => a.source === 'ai')) return 'AI 给出，未核验';
  if (all.some((a) => a.source === 'engine')) return '引擎算出，未对照答案';
  return '仅代数，未模拟验证';
}

/** 两组独立反解、模拟、核对。动画只保留第一组采样。 */
export function solveProblem(P: Problem, sample = 0, store?: UnknownStore): Solved {
  let result: Solved | undefined;
  for (const current of solveProgressively(P, sample, store)) result = current;
  return result!;
}

/** 先发布第一组，再完整核对第二组。生成器暂停点允许 worker 立即把动画送回页面。 */
export function* solveProgressively(P: Problem, sample = 0, store?: UnknownStore): Generator<Solved> {
  const unsure = lostConditions(droppedOf(P)).length > 0;
  for (const S of solveGroups(P, sample, store)) {
    if (!unsure) { yield S; continue; }
    // 有条件没生效：动画照常看，核验标记全部收回
    const asks = S.asks.map((a) => ({ ...a, verified: false, ok: a.ok === false ? false : null, steps: a.steps?.map((s) => ({ ...s, verified: false, ...(s.source === 'engine' && s.verdict === 'ok' ? { verdict: 'skip' as const, source: 'ai' as const } : {}) })) }));
    yield { ...S, asks, counts: verificationCounts(asks), label: S.label === '有问题' ? S.label : labelOf(asks) };
  }
}
function* solveGroups(P: Problem, sample: number, store?: UnknownStore): Generator<Solved> {
  const errors = validate(P);
  if (errors.length) throw new Error(formatRepair(errors));
  if (P.unsupported) { yield { vars: {}, asks: (P.asks ?? []).map((a) => ({ id: a.id, text: a.text, value: NaN, shown: String(a.answer ?? '见解答'), ok: null, source: 'unsupported', steps: (solutionFor(P, a.id) ?? []).map((st) => ({ say: st.say, tex: st.tex, verdict: 'skip', source: 'unsupported' })) })), residual: NaN, label: '超出引擎能力，未经验证', repair: '' }; return; }
  const first = solveSingle(P, sample, store);
  if (!P.samples?.length) { yield first; return; }
  const pendingAsks = first.asks.map((a) => ({ ...a, verified: false, ok: a.ok === false ? false : null, claimOk: a.claimOk === false ? false : null }));
  yield { ...first, asks: pendingAsks, counts: verificationCounts(pendingAsks), samples: [first], pending: true, label: first.label === '已核验' || first.label === '引擎复核一致' ? '部分核验' : first.label };
  const params = { ...P.params };
  for (const [k, v] of Object.entries(P.samples[0])) params[k] = v;
  let second: SampleReport;
  try { second = solveSingle({ ...P, params }, 0, store); }
  catch (e) {
    // 第二组数值跑不起来（多半是这组数取得不合理）：动画和第一组的核对照常给出，只是不能算核验过
    const error = (e as Error).message, asks = first.asks.map((a) => ({ ...a, verified: false, ok: a.ok === false ? false : null, claimOk: a.claimOk === false ? false : null, steps: a.steps?.map((s) => ({ ...s, verified: false })) }));
    second = { vars: {}, residual: NaN, error, label: '有问题', repair: `第二组运行失败：${error}`, asks: P.asks.map((a) => ({ id: a.id, text: a.text, value: NaN, shown: '—', ok: false, source: 'unavailable', error })) };
    yield { ...first, asks, counts: verificationCounts(asks), samples: [first, second], label: first.label === '有问题' ? '有问题' : 'AI 给出，未核验', repair: [first.repair && `第一组：\n${first.repair}`, `第二组：\n${second.repair}`].filter(Boolean).join('\n') };
    return;
  }
  // 两组数一起变、或有的字母没变时（m、u 都从 2 变 3），漏写、错写字母的式子也可能碰巧两组都对。引擎把这些字母各改一点点（比例互不相同）再算一遍，还一致才算核验过
  const letters = Object.entries(P.params ?? {}).filter(([k, v]) => Array.isArray(v) && typeof v[0] === 'number' && v[0] !== 0 && String(v[2] ?? '').includes('数值任取') && Number.isFinite(second.vars[k])).map(([k]) => k);
  const grew = letters.map((k) => Math.log(Math.abs(second.vars[k] / first.vars[k]))), tied = letters.filter((_, i) => Math.abs(grew[i]) < 1e-9 || !Number.isFinite(grew[i]) || grew.some((g, j) => j !== i && Math.abs(Math.abs(grew[i]) - Math.abs(g)) < 1e-9)), stuck = tied.filter((k) => second.vars[k] === first.vars[k]);
  // 从头到尾没用到字母的问（比是 1:4）没有“漏写字母”的事；题目规定成比例的量一起变时，它本来就该不变
  const uses = (a: Ask) => [a.answer, a.option?.claim, a.expr].some((e) => { try { return typeof e === 'string' && mentions(e, letters); } catch { return false; } });
  const loose = new Set(tied.length ? P.asks.filter((a, i) => (stuck.length || uses(a)) && first.asks[i].verified && second.asks[i].verified).map((a) => a.id) : []);
  const again = (which: string[], by: number) => { try {
    const third = solveSingle({ ...P, params: { ...P.params, ...Object.fromEntries(which.map((k, i) => [k, [first.vars[k] * (1 + by * (.023 + .014 * i)), ...(P.params![k] as unknown[]).slice(1)]])) } as Problem['params'] }, 0, store);
    P.asks.forEach((a, i) => { if (third.asks[i].verified && (which.length === tied.length || !uses(a))) loose.delete(a.id); });
  } catch { /* 改了以后过程不成立，说明不了什么 */ } };
  if (stuck.length && stuck.length < tied.length && P.asks.some((a) => loose.has(a.id) && !uses(a))) again(stuck, 1);
  for (const by of [1, -1]) if (loose.size) again(tied, by);
  const asks = first.asks.map((a, i) => ({ ...a,
    claimValue: a.claimValue, claimOk: a.claimOk === false || second.asks[i].claimOk === false ? false : a.claimOk === true && second.asks[i].claimOk === true ? true : null,
    verified: !!a.verified && !!second.asks[i].verified && !loose.has(a.id), close: a.close ?? second.asks[i].close,
    answerMatch: a.answerMatch === false || second.asks[i].answerMatch === false ? false : a.answerMatch === true && second.asks[i].answerMatch === true ? true : null,
    claimSource: a.claimSource === 'custom' || second.asks[i].claimSource === 'custom' ? 'custom' as const : a.claimSource,
    source: a.source === 'unavailable' || second.asks[i].source === 'unavailable' ? 'unavailable' as const : a.source === 'custom' || second.asks[i].source === 'custom' ? 'custom' as const : a.source === 'algebra' || second.asks[i].source === 'algebra' ? 'algebra' as const : a.source,
    error: [a.error && `第一组：${a.error}`, second.asks[i].error && `第二组：${second.asks[i].error}`].filter(Boolean).join('；') || undefined,
    ok: a.ok === false || second.asks[i].ok === false ? false : a.ok === true && second.asks[i].ok === true && !loose.has(a.id) ? true : null,
    // 字母题的步骤只写了一个数：它说的是第一组数值下的结果，第二组对不上不算错，但也不算核验过
    steps: a.steps?.map((st, j) => second.asks[i].steps?.[j]?.verdict === 'bad' && st.verdict !== 'bad' && numberOnly(solutionFor(P, a.id)?.[j]?.check?.value) && second.asks[i].steps![j].basis?.ok !== false
      ? { ...st, verified: false } : second.asks[i].steps?.[j]?.verdict === 'bad'
      ? { ...second.asks[i].steps![j], t: st.t, frame: st.frame, reason: `第二组：${second.asks[i].steps![j].reason ?? '核对失败'}` }
      : st.verdict === 'ok' && ['algebra', 'custom'].includes(second.asks[i].steps?.[j]?.source ?? '') ? { ...st, source: second.asks[i].steps![j].source, verdict: second.asks[i].steps![j].verdict, verified: false } : st),
  }));
  yield { ...first, asks, counts: verificationCounts(asks), samples: [first, second],
    label: first.label === '有问题' ? '有问题' : labelOf(asks),
    repair: [first.repair && `第一组：\n${first.repair}`, second.repair && `第二组：\n${second.repair}`].filter(Boolean).join('\n') };
}

const numberOnly = (x: unknown) => typeof x === 'number' || typeof x === 'string' && !!x.trim() && (() => { try { const d = dependencies(x); return !d.calls.size && [...d.names].every((n) => n === 'pi'); } catch { return false; } })();

function solveLin(A: number[][], b: number[]): number[] | null {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-300) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const k = M[r][c] / M[c][c]; for (let j = c; j <= n; j++) M[r][j] -= k * M[c][j]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}
