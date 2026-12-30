// 通用运动方程：其他模块装不下的题，由 AI 写状态量、变化率和“碰到什么就怎样”，引擎负责积分和找事件时刻。
// 这是最后的通用手段：方程是 AI 写的，积分和时序是引擎算的。
import { bound, compiled, evaluate, parseExpression, sourceOf, type Expr } from '../expr.ts';
import { type LabOut, type Prim, ink, soft, red, blue, amber, green } from './common.ts';
import type { Num } from '../sim.ts';

type P2 = [Num, Num];
type Shape = { point?: P2; label?: string; color?: string; size?: number; line?: P2[]; kind?: string; arrow?: [P2, P2]; rect?: [Num, Num, Num, Num]; circle?: [Num, Num, Num]; fill?: string; B?: Num; E?: P2; text?: P2; s?: string; trail?: P2; when?: Num; arc?: { center: P2; radius: Num; from: Num; to: Num } };
export type OdeSpec = {
  state: Record<string, Num>; rates: Record<string, Num>; vals?: Record<string, Num>;
  events?: { name?: string; when: Num; dir?: 1 | -1; guard?: Num; set?: Record<string, Num>; stop?: boolean; once?: boolean }[];   // guard：穿过 0 的那一刻这个条件也要成立才算
  duration?: Num; steps?: number; draw?: Shape[]; view?: [Num, Num, Num, Num]; plot?: { x: string; y: string };
};
const colors: Record<string, string> = { v: blue, F: amber, red, blue, amber, green, ink, soft };
/** 式子里出现的全部名字（含函数参数里的） */
function namesIn(src: Num): Set<string> {
  const out = new Set<string>(); if (typeof src === 'number') return out;
  const walk = (e: Expr) => { if (e.kind === 'name') out.add(e.name); else if (e.kind === 'unary') walk(e.arg); else if (e.kind === 'binary') { walk(e.left); walk(e.right); } else if (e.kind === 'call') e.args.forEach(walk); };
  walk(parseExpression(src)); return out;
}
/** 变化率里按状态分段的分界（if(z<0, …)、sign(v)）：左边减右边，变号的那一刻就是换段。只和时间比较的由 timeCuts 处理 */
function stateSwitches(rates: Num[], vals: Record<string, Num>, states: string[]): Num[] {
  const out = new Map<string, true>(), moving = new Set(states), seen = new Set<string>();
  for (let grew = true; grew;) { grew = false; for (const [k, v] of Object.entries(vals)) if (!moving.has(k) && [...namesIn(v)].some((n) => moving.has(n))) { moving.add(k); grew = true; } }
  const walk = (e: Expr) => {
    if (e.kind === 'name') { if (Object.hasOwn(vals, e.name) && !states.includes(e.name) && !seen.has(e.name)) { seen.add(e.name); const v = vals[e.name]; if (typeof v === 'string') walk(parseExpression(v)); } return; }
    if (e.kind === 'unary') walk(e.arg);
    else if (e.kind === 'binary') { walk(e.left); walk(e.right); if (['<', '>', '<=', '>='].includes(e.op)) { const g = `${sourceOf(e.left)}-${sourceOf(e.right)}`; if ([...namesIn(g)].some((n) => moving.has(n))) out.set(g, true); } }
    else if (e.kind === 'call') { e.args.forEach(walk); if (e.name === 'sign' && e.args.length === 1) { const g = sourceOf(e.args[0]); if ([...namesIn(g)].some((n) => moving.has(n))) out.set(g, true); } }
  };
  for (const x of rates) if (typeof x === 'string') walk(parseExpression(x));
  return [...out.keys()];
}
/** 变化率里按时间分段的时刻（if(t<t1, …)）：步长在这里切开，分段两侧不混在同一步里 */
function timeCuts(list: Num[], vars: Record<string, number>, T: number): number[] {
  const out = new Set<number>();
  const walk = (e: Expr) => {
    if (e.kind === 'unary') walk(e.arg); else if (e.kind === 'call') e.args.forEach(walk);
    else if (e.kind === 'binary') {
      walk(e.left); walk(e.right);
      if (!['<', '>', '<=', '>=', '==', '!='].includes(e.op)) return;
      for (const [a, b] of [[e.left, e.right], [e.right, e.left]]) if (a.kind === 'name' && a.name === 't') try { const v = compiled(sourceOf(b))({ vars }); if (v > 0 && v < T) out.add(v); } catch { /* 和状态量比较的，不是固定时刻 */ }
    }
  };
  for (const x of list) if (typeof x === 'string') walk(parseExpression(x));
  return [...out].sort((a, b) => a - b);
}
/** “第一次到最低点”“第三次到最低点”写成两个事件，判断式一样、都只记一次：不是同一时刻的两个名字，是先后几次，按书写顺序一次记一个 */
const nth = (a: NonNullable<OdeSpec['events']>[number], b: NonNullable<OdeSpec['events']>[number]) => {
  const bare = (x: unknown) => String(x ?? '').replace(/\s/g, ''), kind = (n?: string) => bare(n).replace(/第[一二三四五六七八九十\d]+次/, '');
  return !!a.once && !!b.once && bare(a.when) === bare(b.when) && (a.dir ?? 0) === (b.dir ?? 0) && bare(a.guard) === bare(b.guard) && a.name !== b.name && kind(a.name) !== bare(a.name) && kind(a.name) === kind(b.name);
};
/** 没写 draw：位置类的状态量（x、y，或 xA、yA 这样成对的）各画一个点，只有一个坐标的画在轴上 */
function pointsOf(names: string[]): Shape[] {
  const at = (axis: string, tail: string) => names.find((n) => n.toLowerCase() === axis + tail.toLowerCase()), done = new Set<string>(), out: Shape[] = [];
  for (const n of names) {
    const m = /^([xy])(.{0,3})$/i.exec(n) ?? /^([zsh])((?:_?[A-Z0-9\u4e00-\u9fa5].*|_.+)?)$/.exec(n); if (!m || done.has(m[2].toLowerCase())) continue;
    const tail = m[2], x = at('x', tail) ?? at('s', tail), y = at('y', tail) ?? at('h', tail) ?? at('z', tail); done.add(tail.toLowerCase());
    out.push({ point: [x ?? 0, y ?? 0], label: tail.replace(/^_/, '') || undefined, color: ['red', 'blue', 'green', 'amber'][out.length % 4], trail: x && y ? [x, y] : undefined });
  }
  return out;
}
/** 画图项里画不出的（坐标写法不对、用到没有的名字）：第几项、为什么。画图不影响计算，这些项在网页上跳过 */
export function badShapes(spec: OdeSpec, vars: Record<string, number>): [number, string][] {
  const env: Record<string, number> = { ...vars, t: 0 }, set = (list: Record<string, Num> | undefined) => { for (const [k, v] of Object.entries(list ?? {})) try { env[k] = evaluate(v, { vars: env }); } catch { /* 用到写在后面的量，下一轮再算 */ } };
  set(spec.state); for (let i = 0; i < 3; i++) set(spec.vals); for (const k of Object.keys(spec.state ?? {})) set({ [k]: spec.state[k] });
  const n = (x: unknown) => { if (typeof x !== 'number' && typeof x !== 'string') throw new Error('坐标要写成数或式子'); evaluate(x as Num, { vars: env }); }, some = (x: unknown, k: number) => { if (!Array.isArray(x) || x.length < k) throw new Error(`坐标要写成 ${k} 个数`); x.slice(0, k).forEach(n); };
  const out: [number, string][] = [];
  (Array.isArray(spec.draw) ? spec.draw : []).forEach((q, i) => {
    try {
      for (const p of [q.point, q.text, q.trail, q.E]) if (p !== undefined) some(p, 2);
      if (q.line !== undefined) { if (!Array.isArray(q.line) || q.line.length < 2) throw new Error('line 要写成 [[x1,y1],[x2,y2]]'); q.line.forEach((p) => some(p, 2)); }
      if (q.arrow !== undefined) { if (!Array.isArray(q.arrow) || q.arrow.length !== 2) throw new Error('arrow 要写成 [[起点x,起点y],[dx,dy]]'); q.arrow.forEach((p) => some(p, 2)); }
      if (q.rect !== undefined) some(q.rect, 4); if (q.circle !== undefined) some(q.circle, 3); if (q.arc !== undefined) { some(q.arc.center, 2); [q.arc.radius, q.arc.from, q.arc.to].forEach(n); }
      for (const x of [q.when, q.B]) if (x !== undefined) n(x);
    } catch (e) { out.push([i, (e as Error).message]); }
  });
  return out;
}
export function ode(spec: OdeSpec, vars: Record<string, number>): LabOut {
  const bad = new Set(badShapes(spec, vars).map(([i]) => i)), good = Array.isArray(spec.draw) ? spec.draw.filter((_, i) => !bad.has(i)) : [];
  const drawn = good.length ? good : pointsOf(Object.keys(spec.state)), first = Object.keys(spec.state)[0];
  const sp = { ...spec, draw: drawn, plot: spec.plot ?? (spec.draw?.length || !first ? undefined : { x: 't', y: first }) };
  const names = Object.keys(sp.state), T = evaluate(sp.duration ?? 10, { vars }), N = Math.max(2000, Math.min(200000, sp.steps ?? 40000)), h = T / N;
  // 每一步要求值几十次：已知量、时间、派生量和状态放在同一个对象里，每次只改会变的几项；式子先编译好
  const E: Record<string, number> = { ...vars }, envObj = { vars: E }, n = names.length;
  const derived = Object.entries(sp.vals ?? {}).map(([k, e]) => ({ k, e, own: !names.includes(k), f: compiled(e), used: namesIn(e) }));
  // 派生量按书写顺序算。写在前面的式子用到后面才算的量（或它自己）时，指的是同名的已知量，所以每次先还原
  const early = derived.filter((d, i) => d.own && derived.slice(0, i + 1).some((q) => q.used.has(d.k))).map((d) => d.k);
  let lastS: number[] | undefined, lastT = NaN;
  const load = (s: number[], t: number) => {
    if (s === lastS && t === lastT) return envObj;   // 状态数组从不原地修改，同一个数组、同一时刻就不用重装
    lastS = undefined;   // 中途报错时不留下“已装好”的记录
    for (const k of early) if (k in vars) E[k] = vars[k]; else delete E[k];
    E.t = t; for (let i = 0; i < n; i++) E[names[i]] = s[i];
    for (const d of derived) { const v = d.f(envObj); if (d.own) E[d.k] = v; }   // 和状态重名时，以状态为准
    lastS = s; lastT = t; return envObj;
  };
  // 积分时每步求值几十次，不按名字找：状态、时间、派生量按位置放进数组，已知量直接代成数。派生量只看得到写在它前面的派生量，和 load 一样
  const slot = new Map<string, number>([['t', n], ...names.map((k, i): [string, number] => [k, i])]), S = new Float64Array(n + 1 + derived.length);
  const chain = derived.map((d, j) => { const q = { f: bound(d.e, vars, slot), at: d.own ? n + 1 + j : -1 }; if (d.own) slot.set(d.k, q.at); return q; });
  let putS: number[] | undefined, putT = NaN;
  const put = (s: number[], t: number) => {
    if (s === putS && t === putT) return S;
    putS = undefined; S[n] = t; for (let i = 0; i < n; i++) S[i] = s[i];
    for (const d of chain) { const v = d.f(S); if (d.at >= 0) S[d.at] = v; }
    putS = s; putT = t; return S;
  };
  const rates = names.map((k) => bound(sp.rates[k] ?? 0, vars, slot));
  const f = (s: number[], t: number) => { const e = put(s, t), out = new Array<number>(n); for (let i = 0; i < n; i++) out[i] = rates[i](e); return out; };
  const add = (a: number[], b: number[], c: number) => { const out = new Array<number>(n); for (let i = 0; i < n; i++) out[i] = a[i] + b[i] * c; return out; };
  // 首尾两次求变化率都往步内收一点：步长正好在 t=t1 切开时，t<t1 这类分段式两侧各用自己那一段
  const rk = (s: number[], t: number, dt: number) => { const k1 = f(s, t + dt * 1e-9), k2 = f(add(s, k1, dt / 2), t + dt / 2), k3 = f(add(s, k2, dt / 2), t + dt / 2), k4 = f(add(s, k3, dt), t + dt * (1 - 1e-9)); return s.map((x, i) => x + (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]) * dt / 6); };
  const ev = (sp.events ?? []).map((e, i, all) => ({ ...e, fired: 0, wait: all.slice(0, i).filter((q) => nth(q, e)).length, f: bound(e.when, vars, slot) })), g = (e: typeof ev[number], s: number[], t: number) => e.f(put(s, t));
  const signs = (s: number[], t: number) => ev.map((e) => e.once && e.fired ? NaN : g(e, s, t));   // 每个事件的判断式在这一刻的值
  let s = names.map((k) => evaluate(sp.state[k], { vars })), t = 0, stop = false; const hist: { t: number; s: number[] }[] = [{ t, s }], marks: { t: number; label: string }[] = [], stride = Math.max(1, Math.floor(N / 2400));
  // 按时间推进：事件切步后，本步剩下的时间下一轮接着走，不会少算；总时长一定走满 T
  let before: number[] | undefined;   // 上一步没碰到事件时，上一步末尾的判断值就是这一步开头的
  let older: number[] | undefined;    // 再早一步的判断值，看这一刻是不是“刚好碰到又离开”
  const cuts = timeCuts([...Object.values(sp.rates), ...Object.values(sp.vals ?? {})], vars, T), size = ev.map(() => 0), last = ev.map(() => -Infinity);
  // 走到分段的分界（粒子跨过 z=0 换了磁场）时也切开步长。同一个分界刚切过就先走满一步，摩擦力在 v=0 附近来回换向时不会停在原地
  const turns = stateSwitches(Object.values(sp.rates), sp.vals ?? {}, names).map((x) => bound(x, vars, slot)), rest = turns.map(() => -Infinity);
  const sides = (s: number[], t: number) => { const e = put(s, t); return turns.map((q) => q(e)); };
  let side: number[] | undefined;
  // 带摩擦换向的式子走到共速时，相对速度会停在 0 上来回抖：到达的那一刻要记一次，之后抖动不再记，离开 0 以后才重新算
  const still = ev.map(() => false), was = ev.map(() => NaN);
  const fire = (e: typeof ev[number]) => {
    if (turns.length) still[ev.indexOf(e)] = true;
    if (e.guard !== undefined && !evaluate(e.guard, load(s, t))) return;
    if (e.wait) { e.wait--; last[ev.indexOf(e)] = t; return; }
    e.fired++; last[ev.indexOf(e)] = t; if (e.name) marks.push({ t, label: e.name });
    if (e.set) { hist.push({ t, s }); const now = load(s, t); const out = [...s]; for (const [k, x] of Object.entries(e.set)) { const j = names.indexOf(k); if (j >= 0) out[j] = evaluate(x, now); } s = out; hist.push({ t, s }); }   // 突变前后各记一条，事件前的读数不会被插值成突变后的值
    if (e.stop) stop = true;
  };
  for (let i = 1; t < T - h * 1e-9 && !stop && i <= N * 4; i++) {
    const cut = cuts.find((c) => c > t + h * 1e-9), whole = cut !== undefined && cut <= t + h ? cut - t : Math.min(h, T - t);
    let next = rk(s, t, whole), dt = whole;
    const from = before ?? signs(s, t), to = signs(next, t + whole), hits: { e: typeof ev[number]; at: number }[] = [];
    for (let q = 0; q < ev.length; q++) {
      const e = ev[q], a = from[q], b = to[q]; if (e.once && e.fired) continue;
      size[q] = Math.max(size[q], Math.abs(a) || 0);
      // 刚好碰到 0 又离开（恰好相切、恰好到达又折回），数值上可能差一点点没越过：在离 0 最近的这一刻记
      const z = older?.[q]; if (z !== undefined && a * z > 0 && a * b > 0 && Math.abs(a) < Math.abs(z) && Math.abs(a) <= Math.abs(b) && Math.abs(a) <= 1e-6 * size[q] && !(e.dir && Math.sign(-a) !== e.dir)) { hits.push({ e, at: 0 }); continue; }
      if (turns.length) {
        const moved = Math.abs(a - was[q]); was[q] = a; if (Math.abs(a) > 4 * moved) still[q] = false; if (still[q]) continue;
        // 照这一步开头的变化率走会越过 0，走完却没越过：是一越过就被反向的摩擦力拉了回来，也就是正好停在 0 上
        if (a * b > 0 && !(Math.abs(a) > 2 * moved) && !(e.dir && Math.sign(-a) !== e.dir)) {
          const lead = f(s, t + whole * 1e-9), ahead = (m: number) => g(e, add(s, lead, m), t + m); if (!(a * ahead(whole) < 0)) continue;
          let lo = 0, hi = whole; for (let r = 0; r < 50; r++) { const m = (lo + hi) / 2; if (ahead(m) * a > 0) lo = m; else hi = m; }
          hits.push({ e, at: hi }); continue;
        }
      }
      if (a === 0 || a * b > 0 || (e.dir && Math.sign(b - a) !== e.dir)) continue;
      let lo = 0, hi = whole; for (let r = 0; r < 50; r++) { const m = (lo + hi) / 2, c = g(e, rk(s, t, m), t + m); if (c * a > 0) lo = m; else hi = m; }
      hits.push({ e, at: hi });
    }
    if (hits.length) { dt = Math.min(...hits.map((x) => x.at)); next = dt ? rk(s, t, dt) : s; }
    let turned = -1;
    if (turns.length && dt > 0) {
      const a = side ?? sides(s, t), b = sides(next, t + dt);
      for (let q = 0; q < turns.length; q++) {
        if (!(a[q] * b[q] < 0) || t < rest[q]) continue;
        let lo = 0, hi = dt; for (let r = 0; r < 50; r++) { const m = (lo + hi) / 2, v = turns[q](put(rk(s, t, m), t + m)); if (v * a[q] > 0) lo = m; else hi = m; }
        if (hi < dt * (1 - 1e-9)) { dt = hi; turned = q; }
      }
      if (turned >= 0) { next = rk(s, t, dt); rest[turned] = t + dt + h * .5; for (let q = hits.length - 1; q >= 0; q--) if (hits[q].at > dt + h * 1e-7) hits.splice(q, 1); side = undefined; } else side = hits.length ? undefined : b;
    }
    older = hits.length ? undefined : from; before = hits.length || turned >= 0 ? undefined : to; s = next; t = !hits.length && turned < 0 && cut !== undefined && whole === cut - t ? cut : t + dt;
    // 同一时刻可能有几个事件（第九次经过 x 轴，也正是两粒子相遇），都要记
    for (const x of hits) if (!stop && x.at <= dt + h * 1e-7) fire(x.e);
    if (i % stride === 0 || hits.length) hist.push({ t, s });
  }
  // 过程结束时正好到达（时长就写成走完的时间）：差一点点没越过 0 也算
  if (!stop) { const end = signs(s, t); ev.forEach((e, q) => { const a = end[q], z = (older ?? before)?.[q]; if ((e.once && e.fired) || t - last[q] < 3 * h || !(Math.abs(a) <= 1e-6 * size[q]) || (z !== undefined && Math.abs(z) < Math.abs(a)) || (e.dir && a !== 0 && Math.sign(-a) !== e.dir)) return; fire(e); }); }
  if (hist.at(-1)!.t < t) hist.push({ t, s });
  const end = t, at = (u: number) => { let lo = 0, hi = hist.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (hist[m].t <= u) lo = m; else hi = m; } const a = hist[lo], b = hist[hi], k = b.t > a.t ? Math.min(1, Math.max(0, (u - a.t) / (b.t - a.t))) : 1; return { s: a.s.map((x, i) => x + (b.s[i] - x) * k), lo }; };
  const view = Array.isArray(sp.view) && sp.view.length === 4 ? sp.view.map((v) => evaluate(v, { vars })) as [number, number, number, number] : around();
  /** 没写取景范围：把画的东西在全过程里到过的地方都框进来，四周留一点空 */
  function around(): [number, number, number, number] {
    const xs: number[] = [], ys: number[] = [], add = (p: P2, e: { vars: Record<string, number> }) => { const x = evaluate(p[0], e), y = evaluate(p[1], e); if (Number.isFinite(x) && Number.isFinite(y)) { xs.push(x); ys.push(y); } };
    for (let i = 0; i <= 60; i++) { const u = end * i / 60, e = load(at(u).s, u); for (const q of sp.draw) { for (const p of [q.point, q.text, ...(q.line ?? []), ...(q.arrow ? [q.arrow[0]] : [])]) if (p) add(p, e); if (q.rect) { add([q.rect[0], q.rect[1]], e); add([q.rect[2], q.rect[3]], e); } if (q.circle) for (const k of [-1, 1]) add([`(${q.circle[0]})+(${k}*(${q.circle[2]}))`, `(${q.circle[1]})+(${k}*(${q.circle[2]}))`], e); } }
    if (!xs.length) return [0, 0, 1, 1];
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), size = Math.max(x1 - x0, y1 - y0) || Math.max(Math.abs(x0), Math.abs(y0)) || 1, dx = Math.max(size * .15, (size * .6 - (x1 - x0)) / 2), dy = Math.max(size * .15, (size * .6 - (y1 - y0)) / 2);
    return [x0 - dx, y0 - dy, x1 + dx, y1 + dy];
  }
  const frame = (u: number) => {
    const uu = Math.min(u, end), r = at(uu), e = load(r.s, uu), n = (x: Num) => evaluate(x, e), draw: Prim[] = [], vals: Record<string, number> = {}; for (const d of derived) vals[d.k] = E[d.k]; vals.t = uu; names.forEach((k, i) => { vals[k] = r.s[i]; });
    for (const q of sp.draw) {
      if (q.when !== undefined && n(q.when) < .5) continue;
      if (q.rect) { const [a, b, c, f2] = q.rect.map(n); draw.push({ k: 'rect', x0: a, y0: b, x1: c, y1: f2, fill: q.fill, c: q.color ?? ink, w: 1.5 }); }
      if (q.circle) { const [a, b, c] = q.circle.map(n); draw.push({ k: 'circle', at: [a, b], r: c, c: q.color ?? ink, w: 1.5, fill: q.fill }); }
      if (q.B !== undefined) { const b = q.rect ? q.rect.map(n) : view; draw.push({ k: 'field', x0: b[0], y0: b[1], x1: b[2], y1: b[3], B: n(q.B) }); }
      if (q.E) { const b = q.rect ? q.rect.map(n) : view; draw.push({ k: 'efield', x0: b[0], y0: b[1], x1: b[2], y1: b[3], E: q.E.map(n) }); }
      if (q.line) draw.push({ k: 'line', p: q.line.map((p) => [n(p[0]), n(p[1])]), c: colors[q.color ?? ''] ?? q.color ?? ink, w: q.kind === 'rod' ? 3.5 : q.kind === 'wall' ? 4 : 1.6, dash: q.kind === 'dash' ? [5, 4] : undefined });
      if (q.arc) { const c = q.arc.center.map(n), R = n(q.arc.radius), a0 = n(q.arc.from) * Math.PI / 180, a1 = n(q.arc.to) * Math.PI / 180; draw.push({ k: 'line', p: Array.from({ length: 65 }, (_, i) => [c[0] + R * Math.cos(a0 + (a1 - a0) * i / 64), c[1] + R * Math.sin(a0 + (a1 - a0) * i / 64)]), c: q.color ?? ink, w: 2 }); }
      if (q.arrow) { const a = q.arrow[0].map(n), b = q.arrow[1].map(n); draw.push({ k: 'line', p: [a, [a[0] + b[0], a[1] + b[1]]], c: colors[q.kind ?? q.color ?? 'v'] ?? blue, w: 2.4, arrow: true }); if (q.label) draw.push({ k: 'text', at: [a[0] + b[0], a[1] + b[1]], s: q.label, c: colors[q.kind ?? 'v'] ?? blue, size: 13, dy: -6 }); }
      if (q.point) { const p = q.point.map(n); if (q.kind === 'block') { const w = (q.size ?? 9); draw.push({ k: 'circle', at: p, rp: w, fill: colors[q.color ?? ''] ?? q.color ?? red, c: ink, w: 1.4 }); } else draw.push({ k: 'circle', at: p, rp: q.size ?? 8, fill: colors[q.color ?? ''] ?? q.color ?? red, c: ink, w: 1.4 }); if (q.label) draw.push({ k: 'text', at: p, s: q.label, c: ink, size: 14, dy: -(q.size ?? 8) - 6, bold: true }); }
      if (q.text) draw.push({ k: 'text', at: q.text.map(n), s: q.s ?? '', c: ink, size: 13 });
    }
    return { draw, vals };
  };
  let plot: LabOut['plot'];
  if (sp.plot) { const st = Math.max(1, Math.floor(hist.length / 400)); const val = (i: number, k: string) => { const q = hist[i]; return evaluate(k, load(q.s, q.t)); }; plot = { x: sp.plot.x, y: sp.plot.y, pts: hist.filter((_, i) => i % st === 0).map((q, i) => [val(i * st, sp.plot!.x), val(i * st, sp.plot!.y), q.t]) }; }
  const paths = sp.draw.filter((q) => q.trail).map((q) => { const st = Math.max(1, Math.floor(hist.length / 900)); return { c: colors[q.color ?? ''] ?? q.color ?? soft, w: 1.6, dash: [5, 4], pts: hist.filter((_, i) => i % st === 0).map((h) => { const e = load(h.s, h.t); return [evaluate(q.trail![0], e), evaluate(q.trail![1], e), h.t]; }) }; });
  return { name: '运动方程', T: end, view, frame, marks, plot, paths };
}
