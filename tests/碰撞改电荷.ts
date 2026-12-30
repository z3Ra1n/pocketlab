// 带电粒子撞挡板后电荷量改变（walls[].q），竖直速度按 e 反弹、沿板速度不变；新电荷量可由条件反解
import assert from 'node:assert/strict';
import { validate } from '../engine/validate.ts';
import { solveProblem, type Problem } from '../engine/solve.ts';
let passed = 0, failed = 0;
function test(name: string, fn: () => void) { try { fn(); passed++; console.log(`✓ ${name}`); } catch (e) { failed++; console.error(`✗ ${name}\n   ${(e as Error).message}`); } }
const near = (a: number, b: number, tol = 1e-4) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const run = (P: object) => { const p = { spec: 'v1', ...P } as unknown as Problem; assert.deepEqual(validate(p), []); const r = solveProblem(p); for (const a of r.asks) assert.ok(!a.error, String(a.error)); return r.asks.map((a) => a.value); };
// 正电荷 q=1、m=1，在竖直向下 E=10 的电场里从 y=1 静止落下（不计重力），撞 y=0 的板后电荷变为 q2，竖直速度按 e=0.5 反弹
const scene = (q2: string | number) => ({ surfaces: [], bodies: [], particle: { duration: 2, fields: [{ id: '电场', kind: 'E', E: [0, -10] }], particles: [{ id: 'p', q: 1, m: 1, pos: [0, 1], vel: [1, 0] }], walls: [{ id: '板', from: [-5, 0], to: [5, 0], e: 0.5, q: q2 }] } });
const hit = { event: 'mark', name: 'p碰板' }, v0 = Math.sqrt(20), tHit = Math.sqrt(0.2);
test('碰后电荷变成 −2q：电荷量读数、竖直速度按 e 反弹、水平速度不变、之后加速度 20 向上', () => {
  const [q, vy, vx, vy2] = run({ scene: scene('-2*q'), asks: [{ id: '1', text: 'q', at: hit, expr: 'val(q_p)' }, { id: '2', text: 'vy', at: hit, expr: 'val(vy_p)' }, { id: '3', text: 'vx', at: hit, expr: 'val(vx_p)' }, { id: '4', text: 'vy2', at: { event: 'time', t: tHit + 0.1 }, expr: 'val(vy_p)' }] });
  near(q, -2); near(vy, 0.5 * v0); near(vx, 1); near(vy2, 0.5 * v0 + 20 * 0.1, 1e-3);
});
test('碰后电荷量作为未知数，由“碰后 0.1 s 时竖直速度为某值”反解', () => {
  const [Q] = run({ scene: scene('-Q'), unknowns: { Q: { range: [0.5, 5] } }, conditions: [{ at: { event: 'time', t: tHit + 0.1 }, eq: `val(vy_p)-${0.5 * v0 + 3 * 10 * 0.1}` }], asks: [{ id: '1', text: 'Q', expr: 'Q', answer: 3 }] });
  near(Q, 3, 1e-3);
});
console.log(`\n碰撞改电荷测试：${passed}/${passed + failed} 通过`); if (failed) process.exit(1);
