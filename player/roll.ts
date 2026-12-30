// 小球的转动：只在贴着支撑面时按“球心相对支撑面走过的路程 ÷ 半径”纯滚动累积；
// 腾空、挂在绳上、被弹簧顶着悬空时保持原来的朝向。转角对时间连续，换轨道、碰撞都不会跳。
// 平面和立体画面共用，拖动时间轴时按时刻取值，所以先把整段算好。
import type { SimResult } from '../engine/sim.ts';
import { bodyPose, type Frame } from './geometry.ts';
import { timelineFrames } from './timeline.ts';

type Quat = [number, number, number, number];
export type RollTrack = { t: number[]; q: Quat[]; ang: number[] };
const cache = new WeakMap<SimResult, WeakMap<Frame, Map<string, RollTrack>>>();

const mul = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];

export function rollTrack(sim: SimResult, f: Frame, id: string): RollTrack {
  let byFrame = cache.get(sim); if (!byFrame) cache.set(sim, byFrame = new WeakMap());
  let byId = byFrame.get(f); if (!byId) byFrame.set(f, byId = new Map());
  const hit = byId.get(id); if (hit) return hit;
  const frames = timelineFrames(sim), horizontal = sim.geo.plane === 'horizontal';
  const out: RollTrack = { t: [frames[0].t], q: [[0, 0, 0, 1]], ang: [0] };
  let q: Quat = [0, 0, 0, 1], ang = 0;
  for (let k = 0; k + 1 < frames.length; k++) {
    const a = frames[k].after, b = frames[k + 1].before, pa = a.bodies[id], pb = b.bodies[id];
    const tether = pa && sim.geo.surfaces.find((g) => g.id === pa.on)?.tether;
    if (pa && pb && tether && pa.on === pb.on) {   // 挂在绳或杆上：跟着绳一起摆，不滚
      const da = bodyPose(sim, f, id, b).ang - bodyPose(sim, f, id, a).ang, w = Math.atan2(Math.sin(da), Math.cos(da));
      q = mul([0, 0, Math.sin(w / 2), Math.cos(w / 2)], q); ang += w;
    } else if (pa && pb && pa.on && pb.on && pa.on === pb.on) {
      const A = bodyPose(sim, f, id, a), B = bodyPose(sim, f, id, b), r = Math.max(A.size / 2, 1e-9);
      // 支撑面自己在动（木板、小车）时，只算相对它的位移
      const ha = a.bodies[pa.on], hb = b.bodies[pa.on];
      let dx = B.c[0] - A.c[0] - (ha && hb ? hb.x - ha.x : 0), dy = B.c[1] - A.c[1] - (ha && hb ? hb.y - ha.y : 0);
      const n: [number, number, number] = horizontal ? [0, 0, 1] : [-Math.sin(A.ang), Math.cos(A.ang), 0];
      const along = dx * n[0] + dy * n[1]; dx -= along * n[0]; dy -= along * n[1];
      const d = Math.hypot(dx, dy), theta = d / r;
      if (theta > 1e-12 && theta < Math.PI) {   // 一步转过半圈以上是换了画法位置，不当成滚动
        const ax: [number, number, number] = [n[1] * 0 - n[2] * dy, n[2] * dx - n[0] * 0, n[0] * dy - n[1] * dx];
        const L = Math.hypot(...ax) || 1, s = Math.sin(theta / 2) / L;
        q = mul([ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(theta / 2)], q);
        const norm = Math.hypot(...q); q = [q[0] / norm, q[1] / norm, q[2] / norm, q[3] / norm];
        if (!horizontal) ang += Math.sign(ax[2]) * theta;
      }
    }
    out.t.push(frames[k + 1].t); out.q.push(q); out.ang.push(ang);
  }
  byId.set(id, out); return out;
}

/** 某一时刻的朝向：q 是立体用的四元数，ang 是竖直面内绕垂直纸面轴的转角（逆时针为正） */
export function rollAt(sim: SimResult, f: Frame, id: string, t: number): { q: Quat; ang: number } {
  const tr = rollTrack(sim, f, id), n = tr.t.length;
  if (t <= tr.t[0]) return { q: tr.q[0], ang: tr.ang[0] };
  if (t >= tr.t[n - 1]) return { q: tr.q[n - 1], ang: tr.ang[n - 1] };
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (tr.t[m] <= t) lo = m; else hi = m; }
  const k = tr.t[hi] > tr.t[lo] ? (t - tr.t[lo]) / (tr.t[hi] - tr.t[lo]) : 0, a = tr.q[lo], b = tr.q[hi];
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3], sg = dot < 0 ? -1 : 1;
  const m: Quat = [a[0] + (sg * b[0] - a[0]) * k, a[1] + (sg * b[1] - a[1]) * k, a[2] + (sg * b[2] - a[2]) * k, a[3] + (sg * b[3] - a[3]) * k];
  const L = Math.hypot(...m) || 1;
  return { q: [m[0] / L, m[1] / L, m[2] / L, m[3] / L], ang: tr.ang[lo] + (tr.ang[hi] - tr.ang[lo]) * k };
}
