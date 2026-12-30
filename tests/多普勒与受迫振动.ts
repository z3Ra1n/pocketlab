// 机械波的多普勒效应（运动波源、运动观察者）与受迫振动、共振，和解析式对照
import assert from 'node:assert/strict';
import { validate } from '../engine/validate.ts';
import { solveProblem, type Problem } from '../engine/solve.ts';
let passed = 0, failed = 0;
function test(name: string, fn: () => void) { try { fn(); passed++; console.log(`✓ ${name}`); } catch (e) { failed++; console.error(`✗ ${name}\n   ${(e as Error).message}`); } }
const near = (a: number, b: number, tol = 1e-4) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const run = (lab: object, asks: [string, object, object?][]) => { const P = { spec: 'v1', constants: { g: 10 }, scene: { surfaces: [], bodies: [], ...lab }, asks: asks.map(([expr, at, more], i) => ({ id: String(i + 1), text: expr, at, expr, ...more })) } as unknown as Problem; assert.deepEqual(validate(P), []); const r = solveProblem(P); for (const a of r.asks) assert.ok(!a.error, String(a.error)); return r.asks.map((a) => a.value); };
const T = (t: number) => ({ event: 'time', t });
const wave = (src: object, pt: object) => ({ wave: { range: [-50, 400], duration: 4, steady: true, sources: [{ id: 'S', x: 0, A: 1, f: 100, v: 340, ...src }], points: [{ id: 'P', x: 300, ...pt }] } });
test('波源以 34 m/s 靠近静止观察者：f′ = f·v/(v−u)；远离：f·v/(v+u)', () => {
  const [toward] = run(wave({ u: 34 }, {}), [['val(f_P)', T(1)]]); near(toward, 100 * 340 / 306);
  const [away] = run(wave({ u: -34 }, {}), [['val(f_P)', T(1)]]); near(away, 100 * 340 / 374);
});
test('观察者以 20 m/s 远离静止波源：f′ = f·(v−u)/v；都不动时等于 f', () => {
  const [f1] = run(wave({}, { u: 20 }), [['val(f_P)', T(1)]]); near(f1, 100 * 320 / 340);
  const [f2] = run(wave({}, {}), [['val(f_P)', T(1)]]); near(f2, 100);
});
test('选项判断：观察者与波源相互远离时接收频率小于波源频率', () => {
  const P = { spec: 'v1', scene: { surfaces: [], bodies: [], ...wave({ u: -10 }, { u: 10 }) }, asks: [{ id: 'D', text: 'D', at: T(1), option: { label: 'D', text: '远离时频率变大', correct: false, claim: 'val(f_P)>val(f)' } }] } as unknown as Problem;
  const a = solveProblem(P).asks[0]; assert.equal(a.claimValue, false); assert.equal(a.verified, true);
});
const osc = (more: object) => ({ forced: { m: 1, f0: 2, c: 0.8, F0: 1, f: 3, duration: 30, ...more } });
test('受迫振动：稳定后振动频率等于驱动频率，不等于固有频率；振幅与稳态解析式一致', () => {
  const [fx, A, As] = run(osc({}), [['val(fx)', T(30)], ['val(A)', T(30)], ['val(A_steady)', T(30)]]);
  near(fx, 3, 1e-3); const w = 2 * Math.PI * 3, k = (2 * Math.PI * 2) ** 2; near(As, 1 / Math.hypot(k - w * w, 0.8 * w), 1e-9); near(A, As, 1e-2);
});
test('共振：驱动频率等于固有频率附近振幅最大；固有频率与驱动频率无关', () => {
  const [Ares, Aoff, f0a, f0b, peak] = run(osc({ f: 2 }), [['val(A_steady)', T(1)], ['val(A_steady)', T(1), { with: {} }], ['val(f0)', T(1)], ['val(f0)', T(1)], ['val(fpeak)', T(1)]]);
  const [Aoff2] = run(osc({ f: 2.6 }), [['val(A_steady)', T(1)]]);
  assert.ok(Ares > Aoff2); near(f0a, 2, 1e-12); near(f0b, 2, 1e-12); near(peak, 2, 1e-2); void Aoff;
});
test('校验：超过波速的波源、缺 k 和 f0 时报错', () => {
  assert.throws(() => run(wave({ u: 400 }, {}), [['val(f_P)', T(1)]]), /超过波速/);
  const e = validate({ spec: 'v1', scene: { surfaces: [], bodies: [], forced: { m: 1, F0: 1, f: 1 } }, asks: [{ id: '1', text: 'x', expr: 'val(f0)' }] } as never).join('\n'); assert.match(e, /k 或固有频率 f0/);
});
console.log(`\n多普勒与受迫振动测试：${passed}/${passed + failed} 通过`); if (failed) process.exit(1);
