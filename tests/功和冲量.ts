// 按力累计的功 W(A,力) 和冲量 Ix/Iy(A,力)：与解析解对照，并检查动能定理、动量定理在引擎里自洽
import assert from 'node:assert/strict';
import { validate } from '../engine/validate.ts';
import { solveProblem, type Problem } from '../engine/solve.ts';
let passed = 0, failed = 0;
function test(name: string, fn: () => void) { try { fn(); passed++; console.log(`✓ ${name}`); } catch (e) { failed++; console.error(`✗ ${name}\n   ${(e as Error).message}`); } }
const near = (a: number, b: number, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const solve = (scene: object, asks: object[], extra: object = {}) => { const P = { spec: 'v1', constants: { g: 10 }, scene, asks, ...extra } as unknown as Problem; const e = validate(P); assert.deepEqual(e, []); const r = solveProblem(P); for (const a of r.asks) assert.ok(!a.error, String(a.error)); return r.asks.map((a) => a.value); };
const ask = (expr: string, at: object = { event: 'end' }, more: object = {}) => ({ id: String(Math.random()).slice(2, 8), text: expr, at, expr, ...more });

// 37° 粗糙斜面，长 5 m，μ=0.25，m=2 kg 从顶端静止滑下
const s37 = 0.6, c37 = 0.8, L = 5, mu = 0.25, m = 2, a = 10 * (s37 - mu * c37), tEnd = Math.sqrt(2 * L / a);
const incline = { surfaces: [{ id: '坡', from: [0, L * s37], to: [L * c37, 0], mu }, { id: '地', from: [L * c37, 0], to: [40, 0] }], bodies: [{ id: 'A', m, on: '坡', at: 0, v: 0 }], tMax: 1.2 * tEnd };
const bottom = { event: 'leave', body: 'A', from: '坡' };
test('斜面：重力做功 mgh、摩擦力做功 −μmg cosθ·L、支持力不做功', () => {
  const [Wg, Wf, WN] = solve(incline, [ask('W(A,重力)', bottom), ask('W(A,滑动摩擦力)', bottom), ask('W(A,支持力)', bottom)]);
  near(Wg, m * 10 * L * s37, 1e-7); near(Wf, -mu * m * 10 * c37 * L, 1e-7); near(WN, 0, 1e-9);
});
test('动能定理：合力的功 = 动能变化（含之后在光滑地面上）', () => {
  const [W, KE] = solve(incline, [ask('W(A)', bottom), ask('KE(A)', bottom)]);
  near(W, KE, 1e-7); near(KE, 0.5 * m * (a * tEnd) ** 2, 1e-7);
});
test('冲量：重力冲量竖直 −mgt；合力冲量 = 动量变化', () => {
  const [Iyg, Ix, Iy, vx, vy] = solve(incline, [ask('Iy(A,重力)', bottom), ask('Ix(A)', bottom), ask('Iy(A)', bottom), ask('vx(A)', bottom), ask('vy(A)', bottom)]);
  near(Iyg, -m * 10 * tEnd, 1e-6); near(Ix, m * vx, 1e-6); near(Iy, m * vy, 1e-6);
});
test('按施力者选：W(A,坡) = 坡对 A 的支持力和摩擦力做功之和', () => {
  const [Wb, Wf] = solve(incline, [ask('W(A,坡)', bottom), ask('W(A,滑动摩擦力)', bottom)]);
  near(Wb, Wf, 1e-9);
});
test('碰撞：完全非弹性碰撞，A 受到的冲量 = −B 受到的冲量；碰撞做功之和 = −损失的动能', () => {
  const sc = { plane: 'horizontal', surfaces: [{ id: '面', from: [0, 0], to: [20, 0] }], bodies: [{ id: 'A', m: 2, on: '面', at: 1, v: 3 }, { id: 'B', m: 1, on: '面', at: 4, v: 0 }], collisions: [{ bodies: ['A', 'B'], e: 0 }], tMax: 3 };
  const [IA, IB, WA, WB] = solve(sc, [ask('Ix(A,碰撞)'), ask('Ix(B,碰撞)'), ask('W(A,碰撞)'), ask('W(B,碰撞)')]);
  near(IA, 2 * (2 - 3), 1e-9); near(IB, 1 * 2, 1e-9); near(WA + WB, -(0.5 * 2 * 9 - 0.5 * 3 * 4), 1e-9);
});
test('弹簧振子：弹力做功 = −弹性势能变化', () => {
  const sc = { surfaces: [{ id: '面', from: [0, 0], to: [10, 0] }], bodies: [{ id: 'W', m: 1, on: '面', at: 0, v: 0, locked: true }, { id: 'A', m: 1, on: '面', at: 3, v: 0 }], springs: [{ id: 's', between: ['W', 'A'], k: 4, L0: 2 }], tMax: 4 };
  const [W, Ep0, Ep1] = solve(sc, [ask('W(A,弹力)', { event: 'time', t: 0.6 }), ask('Ep(s)', { event: 'time', t: 0 }), ask('Ep(s)', { event: 'time', t: 0.6 })]);
  near(W, Ep0 - Ep1, 1e-6);
});
test('跨时刻：W(A,合力,t1) 用时刻别名；写错力名、和别名混淆时报错', () => {
  const [d] = solve(incline, [ask('W(A,重力,t2)-W(A,重力,t1)', undefined, { at: undefined, times: { t1: { event: 'time', t: 0.2 }, t2: { event: 'time', t: 0.5 } } })]);
  const y = (t: number) => 0.5 * a * t * t * s37; near(d, m * 10 * (y(0.5) - y(0.2)), 1e-6);
  const P = (expr: string, more: object = {}) => solveProblem({ spec: 'v1', constants: { g: 10 }, scene: incline, asks: [{ id: '1', text: 'x', at: bottom, expr, ...more }] } as never).asks[0].error ?? '';
  assert.match(P('W(A,拉力)'), /没有受到叫 拉力 的力/);
  assert.match(P('W(A,t1)', { times: { t1: { event: 'time', t: 0.2 } } }), /时刻别名/);
});
test('板块：一对滑动摩擦力做功之和 = −摩擦生热；抛体重力做功 = mgΔh', () => {
  const sc = { surfaces: [{ id: '地', kind: 'ground', y: 0 }], bodies: [{ id: 'B', kind: 'board', m: 2, length: 100, on: '地', x: 0 }, { id: 'A', m: 1, on: 'B', at: 0, v: 6 }], friction: [{ between: ['A', 'B'], mu: 0.4 }], tMax: 3 };
  const [WA, WB, Q] = solve(sc, [ask('W(A,滑动摩擦力)', { event: 'same_velocity', body: 'A' }), ask('W(B,滑动摩擦力)', { event: 'same_velocity', body: 'A' }), ask('Q(A,B)', { event: 'same_velocity', body: 'A' })]);
  near(WA + WB, -Q, 1e-6); near(Q, 0.5 * 6 * 6 - 0.5 * 3 * 4, 1e-6);
  const [Wg, Iy] = solve({ surfaces: [{ id: '地', kind: 'ground', y: 0 }], bodies: [{ id: '球', m: 0.5, pos: [0, 5], vel: [3, 4] }], tMax: 3 }, [ask('W(球,重力)', { event: 'time', t: 0.7 }), ask('Iy(球,重力)', { event: 'time', t: 0.7 })]);
  near(Wg, 0.5 * 10 * -(4 * 0.7 - 5 * 0.49), 1e-9); near(Iy, -0.5 * 10 * 0.7, 1e-9);
});
test('答案可以写成时间的函数：t 取这一问的时刻', () => {
  const P = { spec: 'v1', constants: { g: 10 }, params: { m: [0.5, 'kg', ''] }, scene: { surfaces: [{ id: '地', kind: 'ground', y: 0 }], bodies: [{ id: '球', m: 'm', pos: [0, 5], vel: [3, 4] }], tMax: 3 }, asks: [{ id: '1', text: '重力冲量大小', at: { event: 'time', t: 0.7 }, expr: '-Iy(球,重力)', answer: 'm*g*t' }] } as unknown as Problem;
  assert.deepEqual(validate(P), []); const a = solveProblem(P).asks[0]; assert.equal(a.verified, true, a.error);
});
console.log(`\n功和冲量测试：${passed}/${passed + failed} 通过`); if (failed) process.exit(1);
