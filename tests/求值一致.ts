// 提速用的两条捷径不能改变结果：① 自写方程积分时按位置取数的求值，和按名字取数的逐位相同，报错也相同；② 反解未知量时不画图的试算，读数和正式计算逐位相同。
import assert from 'node:assert/strict';
import { bound, evaluate, SNAP_ARITY } from '../engine/expr.ts';
import { simulate, type SceneSpec } from '../engine/sim.ts';

let seed = 20261225; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648, pick = <T>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];
const known: Record<string, number> = { g: 10, m: 2, k: -0.5, z0: 0, 'θ': 0.3, val: 3 }, moving: Record<string, number> = { x: 1.25, v: -3, t: 0.7, w: 0 };
const names = [...Object.keys(known), ...Object.keys(moving), 'pi', 'true', 'false'], fns1 = ['sqrt', 'abs', 'sin', 'cos', 'tan', 'exp', 'ln', 'sign', 'floor', 'deg', 'asin', 'val', '没有这个函数'], fns2 = ['min', 'max', 'atan2', 'mod', 'approx'];
const make = (depth: number): string => {
  const r = rnd(); if (!depth || r < .18) return r < .08 || !depth && rnd() < .4 ? pick(['0', '1', '2', '0.5', '3e-3', '1e9']) : rnd() < .02 ? '没定义' : pick(names);
  if (r < .7) return `(${make(depth - 1)}${pick(['+', '-', '*', '/', '^', '+', '*', '<', '>', '<=', '>=', '==', '!=', '&&', '||'])}${make(depth - 1)})`;
  if (r < .78) return `${pick(['-', '!'])}(${make(depth - 1)})`;
  if (r < .9) { const f = pick(fns1); return `${f}(${f === 'val' ? pick(names) : make(depth - 1)})`; }
  if (r < .96) return `${pick(fns2)}(${make(depth - 1)},${make(depth - 1)})`;
  return `if(${make(depth - 1)},${make(depth - 1)},${make(depth - 1)})`;
};
const slot = new Map(Object.keys(moving).map((k, i) => [k, i])), S = Object.values(moving), all = { ...known, ...moving };
const tried = (f: () => number) => { try { return f(); } catch (e) { return `报错：${(e as Error).message}`; } };
let errors = 0, numbers = 0;
for (let i = 0; i < 20000; i++) {
  const src = make(4), a = tried(() => evaluate(src, { vars: all })), b = tried(() => bound(src, known, slot)(S));
  assert.ok(Object.is(a, b), `${src}\n按名字取数：${a}\n按位置取数：${b}`); if (typeof a === 'string') errors++; else numbers++;
}
assert.ok(numbers > 5000 && errors > 500, `样本不均：${numbers} 个数、${errors} 个报错`);
assert.ok(Object.hasOwn(SNAP_ARITY, 'val'));
console.log(`✓ 随机式子 20000 条：两种求值逐位相同（其中 ${errors} 条报同样的错）`);

const scenes: [string, SceneSpec, Record<string, number>][] = [
  ['带电粒子', { surfaces: [], bodies: [], particle: { fields: [{ id: '电', kind: 'E', E: ['E0*sin(5*t)', '-E0'], region: { x: [0, 1], y: [-2, 2] } }, { id: '磁', kind: 'B', B: 'B0*(1+x)', region: { center: [2, 0], radius: 0.8 } }], particles: [{ id: 'a', q: 1, m: 1, pos: [-0.5, 0.1, 0], vel: ['v0', 0, 0.1] }, { id: 'b', q: -1, m: 2, pos: [-0.4, -0.1, 0], vel: ['v0', 0, 0], t0: 0.1 }], walls: [{ id: '板', from: [3, -2], to: [3, 2], reflect: true }], duration: 3 } } as unknown as SceneSpec, { v0: 2, E0: 1.5, B0: 3 }],
  ['自写方程', { surfaces: [], bodies: [], ode: { state: { x: 0, v: 'v0' }, rates: { x: 'v', v: '-k*x-f*sign(v)' }, vals: { E: '0.5*v^2+0.5*k*x^2' }, events: [{ name: '折返', when: 'v', once: true }], duration: 4 } } as unknown as SceneSpec, { v0: 2, k: 4, f: 0.3 }],
  ['电路', { surfaces: [], bodies: [], circuit: { nodes: { a: [0, 0], b: [1, 0] }, elements: [{ id: 'E', kind: 'battery', a: 'a', b: 'b', E: 6, r: 1 }, { id: 'R', kind: 'R', a: 'a', b: 'b', R: 'R0*(1+t)' }], duration: 2 } } as unknown as SceneSpec, { R0: 5 }],
];
for (const [name, scene, vars] of scenes) {
  const full = simulate(scene, vars), trial = simulate(scene, vars, { forces: false }), read = (r: typeof full) => JSON.stringify({ e: r.events.map((e) => [e.type, e.b, e.t, e.snap.vals]), s: r.samples.map((s) => [s.t, s.vals]), end: r.end.vals });
  assert.ok(full.samples.length > 100, name); assert.equal(read(trial), read(full), `${name}：试算和正式计算的读数不同`);
  assert.equal(structuredClone(simulate(scene, vars, { forces: false })).samples.length, full.samples.length);   // 传给另一个线程时也带得过去
}
console.log(`✓ ${scenes.map(([n]) => n).join('、')}：不画图的试算，每一刻的读数和正式计算逐位相同`);
console.log('求值一致：2/2 通过');
