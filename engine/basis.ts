// 讲解步骤的“依据”：对象、过程、所用规律。引擎在这段过程的每个采样点上检查规律是否真的成立，
// 不成立时指出是哪个力（外力的冲量、摩擦力做的功……）破坏了它。
import type { SimResult, Snapshot, EventSpec, EventRec } from './sim.ts';

export type Law = 'momentum' | 'mech_energy' | 'energy' | 'work_energy' | 'impulse_momentum' | 'balance' | 'uniform_acc';
export type Basis = { law: Law; obj: string[]; from?: EventSpec; to?: EventSpec; dir?: 'x' | 'y' };
export type BasisTerm = { name: string; value: number; unit: string };
export type BasisResult = {
  law: Law; obj: string[]; title: string;             // title：给学生看的规律名，如“水平方向动量守恒”
  ok: boolean | null;                                  // null：这个场景检查不了（自写方程、带电体的电势能等）
  t0?: number; t1?: number; around?: string;          // around：起止在同一时刻（碰撞、爆炸前后）时的说法，如“碰撞前 → 碰撞后”
  from?: number; to?: number; unit?: string;           // 守恒量在过程两端的值
  terms?: BasisTerm[];                                 // 动能定理、动量定理逐个力的功或冲量；不守恒时是破坏它的力
  text: string;                                        // 一句结论
};

export const LAWS: Record<Law, string> = {
  momentum: '动量守恒', mech_energy: '机械能守恒', energy: '能量守恒（含摩擦生热）', work_energy: '动能定理',
  impulse_momentum: '动量定理', balance: '受力平衡（匀速或静止）', uniform_acc: '加速度不变（匀变速）',
};
const RTOL = 1e-4;
const fmt = (x: number) => { const a = Math.abs(x); if (a !== 0 && (a < 1e-3 || a >= 1e5)) return x.toExponential(2); return String(+x.toFixed(a >= 100 ? 1 : a >= 1 ? 2 : 3)); };
const joinObj = (obj: string[]) => obj.join('、');

type Find = (sp: EventSpec) => EventRec | undefined;

/** 过程两端和中间的快照：采样点 + 区间内的事件前后 */
function series(sim: SimResult, a: Snapshot, b: Snapshot): Snapshot[] {
  const t0 = a.t, t1 = b.t, inside = (s: Snapshot) => s.t > t0 + 1e-12 && s.t < t1 - 1e-12;
  const pts = [...sim.samples.filter(inside), ...sim.events.flatMap((e) => [e.before, e.snap, e.after]).filter((s): s is Snapshot => !!s && inside(s))];
  pts.sort((p, q) => p.t - q.t);
  return [a, ...pts, b];
}

export function checkBasis(sim: SimResult, basis: Basis, find: Find, stepAt?: EventSpec): BasisResult {
  const law = basis.law, obj = basis.obj ?? [];
  const title = law === 'momentum' && basis.dir ? `${basis.dir === 'x' ? '水平' : '竖直'}方向动量守恒` : LAWS[law] ?? String(law);
  const base = { law, obj, title };
  const fail = (text: string): BasisResult => ({ ...base, ok: null, text });
  if (!LAWS[law]) return fail(`不认识的规律 ${law}`);
  if (sim.script || !sim.geo.bodies.length) return fail('这道题的运动是自写方程或脚本给的，引擎没法检查这条规律');
  const mass = Object.fromEntries(sim.geo.bodies.map((b) => [b.id, b.m]));
  const missingObj = obj.filter((id) => !(id in mass));
  if (!obj.length || missingObj.length) return fail(missingObj.length ? `研究对象 ${missingObj.join('、')} 不是场景里的物体` : '没写研究对象 obj');
  const toSp = basis.to ?? stepAt, fromSp = basis.from;
  const eTo = toSp ? find(toSp) : sim.events.at(-1), eFrom = fromSp ? find(fromSp) : law === 'balance' ? eTo : sim.events[0];
  if (!eTo || !eFrom) return fail(`过程${!eFrom ? '起点' : '终点'}的事件在模拟里没有发生，引擎没法检查这条规律`);
  const a = eFrom.snap, b = eTo.snap;
  if (b.t < a.t - 1e-12) return { ...base, ok: false, text: '过程的终点比起点早，请检查 from 和 to' };
  const what = (sp?: EventSpec) => !sp ? '' : ['collide', 'collided', 'hit'].includes(sp.event) ? '碰撞' : sp.event === 'split' ? '分裂' : sp.event === 'kick' ? '冲击' : '事件';
  const around = Math.abs(b.t - a.t) < 1e-12 && fromSp?.phase === 'before' && toSp?.phase === 'after' ? `${what(fromSp)}前 → ${what(toSp)}后` : undefined;
  const pts = series(sim, a, b), span = { t0: a.t, t1: b.t, ...(around ? { around } : {}) };
  const horizontal = sim.geo.plane === 'horizontal';
  const charged = sim.geo.bodies.some((q) => obj.includes(q.id) && q.q) && (sim.em ?? []).some((f) => f.kind === 'E' || f.kind === 'Q');
  const bodyOf = (s: Snapshot, id: string) => s.bodies[id];
  const work = (s: Snapshot, id: string) => s.work?.[id] ?? {}, imp = (s: Snapshot, id: string) => s.imp?.[id] ?? {};
  const label = (key: string, id: string) => { const i = key.lastIndexOf('@'), n = key.slice(0, i), by = key.slice(i + 1); return `${obj.length > 1 ? `${id} 受的` : ''}${n}${by && !['外界', '地球'].includes(by) && n !== '碰撞' && !n.includes(by) ? `（${by}）` : ''}`; };
  // 一段过程里每个力做的功（或冲量分量），只列不为零的
  const ledgerTerms = (kind: 'work' | 'ix' | 'iy', keep: (key: string, id: string) => boolean): BasisTerm[] => {
    const out: BasisTerm[] = [];
    for (const id of obj) {
      const A = kind === 'work' ? work(a, id) : imp(a, id), B = kind === 'work' ? work(b, id) : imp(b, id);
      for (const k of new Set([...Object.keys(A), ...Object.keys(B)])) {
        if (!keep(k, id)) continue;
        const pick = (v: any) => v === undefined ? 0 : kind === 'work' ? v : v[kind === 'ix' ? 0 : 1];
        const d = pick((B as any)[k]) - pick((A as any)[k]);
        if (Math.abs(d) > 1e-9) out.push({ name: label(k, id), value: d, unit: kind === 'work' ? 'J' : 'N·s' });
      }
    }
    return out;
  };
  const internal = (k: string) => { const by = k.slice(k.lastIndexOf('@') + 1); return obj.includes(by) || k.startsWith('碰撞@') && false; };
  const conserved = (f: (s: Snapshot) => number, scale: (s: Snapshot) => number) => {
    const vals = pts.map(f), sc = Math.max(1e-9, ...pts.map(scale));
    const dev = Math.max(...vals.map((v) => Math.abs(v - vals[0])));
    return { ok: dev <= RTOL * sc, v0: vals[0], v1: vals.at(-1)!, dev };
  };

  if (law === 'momentum') {
    const dirs = basis.dir ? [basis.dir] : ['x', 'y'] as const, unit = 'kg·m/s';
    const P = (s: Snapshot, d: 'x' | 'y') => obj.reduce((q, id) => { const w = bodyOf(s, id); return w ? q + mass[id] * (d === 'x' ? w.vx : w.vy) : q; }, 0);
    const scale = (s: Snapshot) => obj.reduce((q, id) => { const w = bodyOf(s, id); return w ? q + mass[id] * Math.hypot(w.vx, w.vy) : q; }, 0);
    const res = dirs.map((d) => ({ d, ...conserved((s) => P(s, d), scale) }));
    const ok = res.every((r) => r.ok), r0 = res.find((r) => !r.ok) ?? res[0];
    const name = (d: string) => dirs.length > 1 ? `${d === 'x' ? '水平' : '竖直'}方向` : '';
    if (ok) return { ...base, ...span, ok, from: r0.v0, to: r0.v1, unit, text: res.map((r) => `${joinObj(obj)} ${name(r.d)}总动量 ${fmt(r.v0)} → ${fmt(r.v1)} ${unit}`).join('；') + '，守恒' };
    const terms = ledgerTerms(r0.d === 'x' ? 'ix' : 'iy', (k) => !internal(k)).filter((t) => Math.abs(t.value) > RTOL * Math.max(1e-9, ...pts.map(scale)));
    return { ...base, ...span, ok, from: r0.v0, to: r0.v1, unit, terms, text: `${joinObj(obj)} ${name(r0.d) || (r0.d === 'x' ? '水平方向' : '竖直方向')}总动量从 ${fmt(r0.v0)} 变成 ${fmt(r0.v1)} ${unit}，不守恒${terms.length ? `：系统外的力有冲量（${terms.map((t) => `${t.name} ${fmt(t.value)} ${t.unit}`).join('，')}）` : ''}` };
  }

  if (law === 'mech_energy' || law === 'energy') {
    if (charged) return fail('研究对象带电且在电场里，电势能不在机械能里，引擎没法检查这条规律；可改用动能定理');
    const springsIn = (s: Snapshot) => Object.values(s.springs).filter((sp) => obj.includes(sp.a) || obj.includes(sp.b));
    const PEof = (s: Snapshot, id: string) => { const w = bodyOf(s, id); if (!w) return 0; const pull = sim.geo.pull?.[id]; let pe = horizontal ? pull ? -(pull[0] * w.x + pull[1] * w.y) : 0 : mass[id] * sim.vars.g * w.y; for (const c of sim.fields ?? []) pe -= c.GM * mass[id] / Math.hypot(w.x - c.x, w.y - c.y); return pe; };
    const KEof = (s: Snapshot, id: string) => { const w = bodyOf(s, id); return w ? 0.5 * mass[id] * (w.vx ** 2 + w.vy ** 2) : 0; };
    const heat = (s: Snapshot) => Object.entries(s.heat).reduce((q, [k, v]) => { const [p, r] = k.split('|'); return obj.includes(p) || obj.includes(r) ? q + v : q; }, 0)
      + Object.entries(s.lost ?? {}).reduce((q, [k, v]) => { const [p, r] = k.split('|'); return obj.includes(p) && (obj.includes(r) || !(r in mass)) ? q + v : q; }, 0)
      - (obj.some((id) => sim.events.some((e) => e.type === 'split' && e.a === id)) ? s.heat['爆炸'] ?? 0 : 0);
    const E = (s: Snapshot) => obj.reduce((q, id) => q + KEof(s, id) + PEof(s, id), 0) + springsIn(s).reduce((q, sp) => q + sp.Ep, 0) + (law === 'energy' ? heat(s) : 0);
    const scale = (s: Snapshot) => obj.reduce((q, id) => q + KEof(s, id) + Math.abs(PEof(s, id)), 0) + springsIn(s).reduce((q, sp) => q + sp.Ep, 0) + Math.abs(heat(s));
    const r = conserved(E, scale), unit = 'J', what = law === 'energy' ? '机械能与摩擦生热之和' : '机械能';
    if (r.ok) return { ...base, ...span, ok: true, from: r.v0, to: r.v1, unit, text: `${joinObj(obj)} 的${what} ${fmt(r.v0)} → ${fmt(r.v1)} J，守恒` };
    // 破坏它的：系统外的非保守力做的功（重力、弹簧弹力已算进势能），机械能还要算上系统内的摩擦、碰撞损失
    const conservative = (k: string) => { const i = k.lastIndexOf('@'), n = k.slice(0, i), by = k.slice(i + 1); return by !== '外界' && (n === '重力' || n === '重力分力' || n === '万有引力' || n === '弹力' && (sim.geo.bodies.every((q) => q.id !== by)) || law === 'energy' && (n.includes('摩擦') || n === '碰撞')); };
    const terms = ledgerTerms('work', (k) => !conservative(k)).filter((t) => Math.abs(t.value) > RTOL * Math.max(1e-9, ...pts.map(scale)));
    const hint = law === 'mech_energy' && heat(b) - heat(a) > RTOL * scale(b) ? `，过程中摩擦或碰撞生热 ${fmt(heat(b) - heat(a))} J` : '';
    return { ...base, ...span, ok: false, from: r.v0, to: r.v1, unit, terms, text: `${joinObj(obj)} 的${what}从 ${fmt(r.v0)} 变成 ${fmt(r.v1)} J，不守恒${hint}${terms.length ? `；做功的非保守力：${terms.map((t) => `${t.name} ${fmt(t.value)} J`).join('，')}` : ''}` };
  }

  if (law === 'work_energy' || law === 'impulse_momentum') {
    const KE = (s: Snapshot) => obj.reduce((q, id) => { const w = bodyOf(s, id); return w ? q + 0.5 * mass[id] * (w.vx ** 2 + w.vy ** 2) : q; }, 0);
    if (law === 'work_energy') {
      const terms = ledgerTerms('work', () => true), W = terms.reduce((q, t) => q + t.value, 0), dK = KE(b) - KE(a);
      const ok = Math.abs(W - dK) <= RTOL * Math.max(1e-9, KE(a), KE(b), ...terms.map((t) => Math.abs(t.value)));
      return { ...base, ...span, ok, from: KE(a), to: KE(b), unit: 'J', terms, text: `${joinObj(obj)} 动能 ${fmt(KE(a))} → ${fmt(KE(b))} J，变化 ${fmt(dK)} J；各力做功 ${terms.length ? terms.map((t) => `${t.name} ${fmt(t.value)}`).join('，') : '都为零'}，合计 ${fmt(W)} J${ok ? '，相等' : '，对不上（可能有力没算进去）'}` };
    }
    const dirs = basis.dir ? [basis.dir] : ['x', 'y'] as const;
    const rows = dirs.map((d) => {
      const P = (s: Snapshot) => obj.reduce((q, id) => { const w = bodyOf(s, id); return w ? q + mass[id] * (d === 'x' ? w.vx : w.vy) : q; }, 0);
      const terms = ledgerTerms(d === 'x' ? 'ix' : 'iy', obj.length > 1 ? (k) => !internal(k) : () => true), I = terms.reduce((q, t) => q + t.value, 0);
      const sc = Math.max(1e-9, ...pts.map((s) => obj.reduce((q, id) => { const w = bodyOf(s, id); return w ? q + mass[id] * Math.hypot(w.vx, w.vy) : q; }, 0)), ...terms.map((t) => Math.abs(t.value)));
      return { d, terms, I, p0: P(a), p1: P(b), ok: Math.abs(I - (P(b) - P(a))) <= RTOL * sc };
    });
    const ok = rows.every((r) => r.ok), name = (d: string) => `${d === 'x' ? '水平' : '竖直'}方向`;
    return { ...base, ...span, ok, terms: rows.flatMap((r) => r.terms.map((t) => ({ ...t, name: rows.length > 1 ? `${name(r.d)} ${t.name}` : t.name }))), unit: 'kg·m/s', from: rows[0].p0, to: rows[0].p1,
      text: rows.map((r) => `${name(r.d)}动量 ${fmt(r.p0)} → ${fmt(r.p1)} kg·m/s；冲量 ${r.terms.length ? r.terms.map((t) => `${t.name} ${fmt(t.value)}`).join('，') : '都为零'}，合计 ${fmt(r.I)} N·s`).join('；') + (ok ? '，相等' : '，对不上') };
  }

  // balance / uniform_acc：看速度随时间的变化
  const vel = (s: Snapshot, id: string): [number, number] | undefined => { const w = bodyOf(s, id); return w ? [w.vx, w.vy] : undefined; };
  const bad: string[] = [];
  for (const id of obj) {
    const vs = pts.map((s) => ({ t: s.t, v: vel(s, id) })).filter((p): p is { t: number; v: [number, number] } => !!p.v);
    if (!vs.length) { bad.push(`${id} 在这段时间里不在场景中`); continue; }
    const sc = Math.max(1e-9, ...vs.map((p) => Math.hypot(...p.v)));
    if (law === 'balance') {
      const w0 = bodyOf(a, id)!, acc = (s: Snapshot) => { const w = bodyOf(s, id); const fs = w?.fs; if (fs?.length) return Math.hypot(fs.reduce((q, f) => q + f.x, 0), fs.reduce((q, f) => q + f.y, 0)) / mass[id]; return Math.abs(w?.a ?? w?.af ?? 0); };
      if (b.t - a.t < 1e-9) { const g = acc(a); if (g > 1e-6 * Math.max(1, sim.vars.g ?? 10)) bad.push(`${id} 此刻加速度 ${fmt(g)} m/s²，合力不为零`); void w0; continue; }
      const dv = Math.max(...vs.map((p) => Math.hypot(p.v[0] - vs[0].v[0], p.v[1] - vs[0].v[1])));
      if (dv > RTOL * Math.max(sc, 1e-6) && dv > 1e-9) bad.push(`${id} 速度变了 ${fmt(dv)} m/s，合力不为零`);
    } else {
      if (vs.length < 2 || b.t - a.t < 1e-9) { bad.push('匀变速要写一段过程（from 和 to）'); continue; }
      const T = vs.at(-1)!.t - vs[0].t, ax = (vs.at(-1)!.v[0] - vs[0].v[0]) / T, ay = (vs.at(-1)!.v[1] - vs[0].v[1]) / T;
      const dev = Math.max(...vs.map((p) => Math.hypot(p.v[0] - vs[0].v[0] - ax * (p.t - vs[0].t), p.v[1] - vs[0].v[1] - ay * (p.t - vs[0].t))));
      if (dev > RTOL * Math.max(sc, Math.hypot(ax, ay) * T)) bad.push(`${id} 的加速度在这段时间里变了（速度偏离直线 ${fmt(dev)} m/s）`);
    }
  }
  if (bad.length) return { ...base, ...span, ok: false, text: bad.join('；') };
  if (law === 'balance') return { ...base, ...span, ok: true, text: `${joinObj(obj)} ${b.t - a.t < 1e-9 ? '此刻合力为零' : '这段时间速度不变，合力为零'}` };
  const id0 = obj[0], v0 = vel(a, id0)!, v1 = vel(b, id0)!, T = b.t - a.t, aa = Math.hypot((v1[0] - v0[0]) / T, (v1[1] - v0[1]) / T);
  return { ...base, ...span, ok: true, text: `${joinObj(obj)} 这段时间加速度不变${obj.length === 1 ? `，大小 ${fmt(aa)} m/s²` : ''}，可以用匀变速公式` };
}
