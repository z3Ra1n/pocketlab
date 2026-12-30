// 连续区间内插值；事件时间同时保存左右极限，默认展示碰后值。
import type { Snapshot, SimResult, BodySnap } from '../engine/sim.ts';
import type { Prim } from '../engine/labs/common.ts';
export type TimelineFrame = { t: number; before: Snapshot; after: Snapshot };
const cache = new WeakMap<SimResult, TimelineFrame[]>();
export function timelineFrames(r: SimResult): TimelineFrame[] {
  const previous = cache.get(r); if (previous) return previous;
  const map = new Map<number, TimelineFrame>();
  for (const s of [r.start, ...r.samples, r.end]) map.set(s.t, { t: s.t, before: s, after: s });
  const eventTimes = new Set<number>();
  for (const e of r.events) {
    if (!eventTimes.has(e.t)) { map.set(e.t, { t: e.t, before: e.before ?? e.snap, after: e.after ?? e.snap }); eventTimes.add(e.t); }
    else map.get(e.t)!.after = e.after ?? e.snap;
  }
  const out = [...map.values()].sort((a, b) => a.t - b.t); cache.set(r, out); return out;
}
/**
 * 问到的那一段不足 1.5 s 时会往后多放一会儿（到 w1）。只放到不用把镜头拉远的地方为止：
 * 问到的时刻以后，物体常常飞出轨道、掉下去一大截，为了装下那一段，真正要看的过程会被缩到画面一角。
 * 问到的那一段里几乎没动的（问的是一瞬间），照旧放满。
 */
export function tailEnd(r: SimResult, a0: number, a1: number, w1: number): number {
  const ids = r.geo.bodies.filter((q) => q.kind !== 'board').map((q) => q.id); if (!ids.length || !(w1 > a1) || !(a1 > a0)) return w1;
  const from = new Map<string, [number, number]>(); let near = 0, far = 0, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  const at = (s: Snapshot) => ids.map((id) => s.bodies[id] && [id, s.bodies[id].x, s.bodies[id].y] as [string, number, number]).filter((p) => !!p);
  const frames = [...r.samples, ...r.events.map((e) => e.snap)].filter((s) => s.t >= a0 - 1e-9 && s.t <= w1 + 1e-9).sort((a, b) => a.t - b.t);
  for (const s of frames) for (const [id, x, y] of at(s)) {
    const o = from.get(id) ?? [x, y]; from.set(id, o); const d = Math.hypot(x - o[0], y - o[1]); far = Math.max(far, d);
    if (s.t <= a1 + 1e-9) { near = Math.max(near, d); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  }
  const size = Math.max(x1 - x0, y1 - y0); if (!(near >= far * .1) || !(size > 0)) return w1;
  let t = a1;
  for (const s of frames) { if (s.t <= a1 + 1e-9) continue; for (const [, x, y] of at(s)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } if (Math.max(x1 - x0, y1 - y0) > size * 1.25) break; t = s.t; }
  return t;
}
/** 相邻两帧的图元按比例混合：结构相同就连续过渡，所以 240 帧的结果也能 60 帧每秒地放 */
function mixDraw(a?: Prim[], b?: Prim[], k = 0): Prim[] | undefined {
  if (!a || !b || a.length !== b.length) return k < .5 ? a : b;
  const m = (x: number, y: number) => x + (y - x) * k;
  return a.map((p, i) => {
    const q = b[i] as Prim & Record<string, unknown>;
    if (q.k !== p.k) return k < .5 ? p : q;
    if (p.k === 'line') { const r = q as typeof p; return r.p.length === p.p.length ? { ...p, p: p.p.map((u, j) => [m(u[0], r.p[j][0]), m(u[1], r.p[j][1])]) } : k < .5 ? p : r; }
    if (p.k === 'circle') { const r = q as typeof p; return { ...p, at: [m(p.at[0], r.at[0]), m(p.at[1], r.at[1])], r: p.r === undefined ? undefined : m(p.r, r.r ?? p.r) }; }
    if (p.k === 'rect') { const r = q as typeof p; return { ...p, x0: m(p.x0, r.x0), y0: m(p.y0, r.y0), x1: m(p.x1, r.x1), y1: m(p.y1, r.y1) }; }
    if (p.k === 'text') { const r = q as typeof p; return { ...(k < .5 ? p : r), at: [m(p.at[0], r.at[0]), m(p.at[1], r.at[1])] }; }
    if (p.k === 'nucleus' || p.k === 'nuclide') { const r = q as typeof p; return { ...(k < .5 ? p : r), at: [m(p.at[0], r.at[0]), m(p.at[1], r.at[1])] } as Prim; }
    return k < .5 ? p : q;
  });
}
export function sampleAt(r: SimResult, t: number, side: 'before' | 'after' = 'after'): Snapshot {
  const frames = timelineFrames(r);
  let lo = 0, hi = frames.length - 1;
  if (t <= frames[0].t) return frames[0][side];
  if (t >= frames[hi].t) return frames[hi][side];
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (frames[m].t <= t) lo = m; else hi = m; }
  if (t === frames[lo].t) return frames[lo][side];
  if (t === frames[hi].t) return frames[hi][side];
  const a = frames[lo].after, b = frames[hi].before, k = (t - a.t) / (b.t - a.t);
  const mix = (x: number, y: number) => x + (y - x) * k;
  const optional = (x?: number, y?: number) => x === undefined || y === undefined ? x : mix(x, y);
  const bodies: Record<string, BodySnap> = {};
  for (const [id, p] of Object.entries(a.bodies)) {
    const q = b.bodies[id] ?? p;   // 分裂瞬间前后物体集合不同：这一帧有、下一帧没有时按这一帧
    // 用两端的速度做三次插值（Hermite）：位置和速度都连续，慢放时不会每帧一折；速度和位移对不上（事件、跳变）时退回直线插值
    const dt = b.t - a.t, h = (u: number, v: number, du: number, dv: number) => { const k2 = k * k, k3 = k2 * k; return (2 * k3 - 3 * k2 + 1) * u + (k3 - 2 * k2 + k) * dt * du + (-2 * k3 + 3 * k2) * v + (k3 - k2) * dt * dv; };
    const fits = dt > 0 && Math.hypot(q.x - p.x - (p.vx + q.vx) / 2 * dt, q.y - p.y - (p.vy + q.vy) / 2 * dt) <= 0.05 * Math.hypot(q.x - p.x, q.y - p.y) + 1e-9;
    let x = fits ? h(p.x, q.x, p.vx, q.vx) : mix(p.x, q.x), y = fits ? h(p.y, q.y, p.vy, q.vy) : mix(p.y, q.y);
    // 两帧都在同一段圆弧上：绕圆心按角度插值，不走弦（否则慢放时物体一快一慢、贴不住轨道）
    const arc = p.on && p.on === q.on ? r.geo.surfaces.find((g) => g.id === p.on && g.kind === 'arc') : undefined;
    if (arc && r.geo.bodies.find((g) => g.id === id)?.kind !== 'board') {
      const hp = arc.host ? a.bodies[arc.host] : undefined, hq = arc.host ? b.bodies[arc.host] : undefined;
      const cp = [arc.c![0] + (hp?.x ?? 0), arc.c![1] + (hp?.y ?? 0)], cq = [arc.c![0] + (hq?.x ?? 0), arc.c![1] + (hq?.y ?? 0)];
      const ap = Math.atan2(p.y - cp[1], p.x - cp[0]); let d = Math.atan2(q.y - cq[1], q.x - cq[0]) - ap; d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI;
      const rp = Math.hypot(p.x - cp[0], p.y - cp[1]), rq = Math.hypot(q.x - cq[0], q.y - cq[1]), rad = mix(rp, rq);
      const wp = ((p.x - cp[0]) * p.vy - (p.y - cp[1]) * p.vx) / (rp * rp || 1), wq = ((q.x - cq[0]) * q.vy - (q.y - cq[1]) * q.vx) / (rq * rq || 1);   // 角速度（车在可动木板上时含木板的平动，近似即可）
      const ang = dt > 0 && !arc.host && Math.abs(d - (wp + wq) / 2 * dt) <= 0.05 * Math.abs(d) + 1e-9 ? h(ap, ap + d, wp, wq) : ap + d * k;
      x = mix(cp[0], cq[0]) + rad * Math.cos(ang); y = mix(cp[1], cq[1]) + rad * Math.sin(ang);
    }
    bodies[id] = { ...(k < .5 ? p : q), x, y, cx: mix(p.cx, q.cx) + x - mix(p.x, q.x), vx: mix(p.vx, q.vx), vy: mix(p.vy, q.vy), a: optional(p.a, q.a), s: optional(p.s, q.s), rel: optional(p.rel, q.rel), ...(p.N !== undefined && q.N !== undefined && p.on === q.on ? { N: mix(p.N, q.N) } : {}), ...(p.af !== undefined && q.af !== undefined ? { af: mix(p.af, q.af) } : {}) };
  }
  const record = (x: Record<string, number>, y: Record<string, number>) => Object.fromEntries([...new Set([...Object.keys(x), ...Object.keys(y)])].map((key) => [key, mix(x[key] ?? 0, y[key] ?? 0)]));
  const springs: Snapshot['springs'] = {};
  for (const [id, p] of Object.entries(a.springs)) { const q = b.springs[id]; springs[id] = { ...p, x: mix(p.x, q.x), F: mix(p.F, q.F), Ep: mix(p.Ep, q.Ep), endpoints: p.endpoints && q.endpoints ? p.endpoints.map((v, i) => v.map((x, j) => mix(x, q.endpoints![i][j])) as [number, number]) as [[number, number], [number, number]] : p.endpoints }; }
  for (const [id, p] of Object.entries(a.bodies)) if (p.z !== undefined) bodies[id].z = mix(p.z, b.bodies[id].z ?? p.z);
  return { t, bodies, springs, draw: mixDraw(a.draw, b.draw, k), vals: a.vals && b.vals ? record(a.vals, b.vals) : a.vals, ropes: a.ropes, script: k < .5 ? a.script : b.script, circuit: k < .5 ? a.circuit : b.circuit, heat: record(a.heat, b.heat), path: record(a.path, b.path), counts: { ...a.counts } };
}
/** 图表在事件时刻画竖直跳线；面积中竖直边的时间宽度为零。 */
export function chartSnapshots(r: SimResult, from: number, to: number): Snapshot[] {
  const out = [sampleAt(r, from)];
  for (const f of timelineFrames(r)) if (f.t > from && f.t <= to) { out.push(f.before); if (f.after !== f.before) out.push(f.after); }
  if (out.at(-1)!.t < to) out.push(sampleAt(r, to));
  return out;
}
