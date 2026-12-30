// 圆弧上的显示布局。用弧坐标投影；闭环把接缝放在最大空隙的中点。
import type { SimResult, Snapshot, GeoSurface, V2 } from '../engine/sim.ts';
const histories = new WeakMap<SimResult, Snapshot[]>();
export type ArcIcon = { offset: number; size: number; angle: number };
const caps = new WeakMap<SimResult, Map<string, number>>();
/** 物体整个过程里走过的圆弧中最小半径的 0.9 倍：图标大小按它定，全程一致 */
export function sizeCap(r: SimResult, id: string): number {
  let m = caps.get(r); if (!m) { m = new Map(); caps.set(r, m); }
  if (m.has(id)) return m.get(id)!;
  let cap = Infinity;
  for (const s of [r.start, ...r.samples, ...r.events.map((e) => e.snap)]) { const on = s.bodies[id]?.on; if (!on) continue; const g = r.geo.surfaces.find((q) => q.id === on); if (g?.kind === 'arc') cap = Math.min(cap, g.R! * 0.9); }
  m.set(id, cap); return cap;
}
/** 软挡：离端点不到一个图标宽度时，图标平滑地减速贴到端点，不在端点前突然停住 */
export function softClamp(x: number, lo: number, hi: number, w: number): number {
  if (lo > hi) return (lo + hi) / 2;
  if (!(w > 0)) return Math.max(lo, Math.min(hi, x));
  const h = Math.min(w, (hi - lo) / 2);
  if (h <= 0) return (lo + hi) / 2;
  let d = x - (lo - h / 2); if (d < h) x = d <= 0 ? lo : lo + d * d / (2 * h);
  d = (hi + h / 2) - x; if (d < h) x = d <= 0 ? hi : hi - d * d / (2 * h);
  return x;
}
/** 轨道两端是否要把物体图标挡在端点以内：端点有挡板、或者没接别的轨道时挡住；接着别的轨道时不挡（否则物体会在接口停一下再跳过去） */
export function stopsAtEnds(r: SimResult, g: GeoSurface): { start: boolean; end: boolean } {
  const ends = (q: GeoSurface): V2[] => q.kind === 'seg' ? [q.p0!, q.p1!] : q.kind === 'arc' && !q.closed ? [q.a0!, q.a1!].map((a) => [q.c![0] + q.R! * Math.cos(a), q.c![1] + q.R! * Math.sin(a)] as V2) : [];
  const mine = ends(g); if (!mine.length) return { start: true, end: true };
  const scale = Math.max(1e-6, ...mine.map((p) => Math.abs(p[0]) + Math.abs(p[1]))) * 1e-6 + 1e-6;
  const joined = (p: V2) => r.geo.surfaces.some((q) => q !== g && (q.host ?? '') === (g.host ?? '') && !q.tether && ends(q).some((e) => Math.hypot(e[0] - p[0], e[1] - p[1]) < scale));
  return { start: g.walls?.start !== undefined || !joined(mine[0]), end: g.walls?.end !== undefined || !joined(mine[1]) };
}
export function arcPointPlan(r: SimResult, bodySize: number, s: Snapshot): Record<string, ArcIcon> {
  const result: Record<string, ArcIcon> = {};
  for (const arc of r.geo.surfaces.filter((g) => g.kind === 'arc')) {
    const R = arc.R!, sign = Math.sign(arc.a1! - arc.a0!), length = Math.abs(arc.a1! - arc.a0!) * R;
    const mod = (x: number) => ((x % length) + length) % length;
    const coord = (snap: Snapshot, id: string) => {
      const b = snap.bodies[id]; if (b.s !== undefined) return arc.closed ? mod(b.s) : b.s;
      const host = arc.host ? snap.bodies[arc.host] : undefined;
      return mod(sign * (Math.atan2(b.y - arc.c![1] - (host?.y ?? 0), b.x - arc.c![0] - (host?.x ?? 0)) - arc.a0!) * R);
    };
    const points = r.geo.bodies.filter((g) => !g.L && s.bodies[g.id]?.on === arc.id);
    if (!points.length) continue;
    points.sort((a, b) => coord(r.start, a.id) - coord(r.start, b.id) || a.id.localeCompare(b.id));
    let ordered = points, positions = points.map((g) => coord(s, g.id)), lo = 0, hi = length;
    if (arc.closed) {
      const gap = (a: string, b: string) => {
        let d = mod(coord(s, b) - coord(s, a));
        if (d < 1e-9 || length - d < 1e-9) {
          if (!histories.has(r)) histories.set(r, [r.start, ...r.samples, ...r.events.map((e) => e.before ?? e.snap)].sort((a, b) => b.t - a.t));
          for (const p of [...histories.get(r)!, r.start]) {
            if (p.t >= s.t && p !== r.start) continue;
            if (p.bodies[a].on !== arc.id || p.bodies[b].on !== arc.id) continue;
            const before = mod(coord(p, b) - coord(p, a));
            if (before > 1e-9 && length - before > 1e-9) return before > length / 2 ? length : 0;
          }
          d = 0;
        }
        return d;
      };
      const gaps = points.map((g, i) => gap(g.id, points[(i + 1) % points.length].id));
      if (gaps.every((x) => x === 0)) gaps[gaps.length - 1] = length;
      const cut = gaps.indexOf(Math.max(...gaps)), start = (cut + 1) % points.length;
      ordered = points.slice(start).concat(points.slice(0, start));
      positions = [coord(s, ordered[0].id)];
      for (let i = 1; i < points.length; i++) positions.push(positions[i - 1] + gaps[(start + i - 1) % points.length]);
      lo = positions[0] - gaps[cut] / 2; hi = lo + length;
    }
    const radialSign = arc.side === 'tube' ? 0 : arc.side === 'outside' ? 1 : -1;
    const stride = (size: number) => {
      const radius = R + radialSign * size / 2;
      // 球形图标用弦长；方块用两个旋转方块的相邻边条件。
      return Math.max(...points.map((p) => p.kind === 'ball' ? 2 * R * Math.asin(size / (2 * radius)) : 2 * R * Math.atan(size / (2 * radius - size))));
    };
    let size = Math.min(bodySize, R * 0.9, ...points.map((p) => sizeCap(r, p.id)));   // 整个过程大小不变：取它走过的最急的弯能放下的大小，不在换轨道时忽大忽小
    if (stride(size) * points.length > length) {
      let a = 0, b = size; for (let i = 0; i < 50; i++) { const m = (a + b) / 2; if (stride(m) * points.length <= length) a = m; else b = m; } size = a;
    }
    const width = stride(size);
    const stop = arc.closed ? { start: true, end: true } : stopsAtEnds(r, arc);   // 弧长从 a0 一侧量起
    type Block = { from: number; to: number; sum: number; n: number; value: number };
    const blocks: Block[] = [];
    positions.forEach((p, i) => {
      blocks.push({ from: i, to: i, sum: p - i * width, n: 1, value: p - i * width });
      while (blocks.length > 1 && blocks.at(-2)!.value > blocks.at(-1)!.value) {
        const b = blocks.pop()!, a = blocks.pop()!, sum = a.sum + b.sum, n = a.n + b.n;
        blocks.push({ from: a.from, to: b.to, sum, n, value: sum / n });
      }
    });
    for (const b of blocks) {
      const q = softClamp(b.value, stop.start ? lo + width / 2 : -Infinity, stop.end ? hi - (points.length - 0.5) * width : Infinity, width);
      for (let i = b.from; i <= b.to; i++) {
        const position = q + i * width;
        result[ordered[i].id] = { offset: position - positions[i], size, angle: arc.a0! + sign * position / R };
      }
    }
  }
  return result;
}
