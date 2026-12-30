// 电路里“电流到某个值时”这类时刻：要从电路方程直接求，不能在两帧之间按直线估（灯泡的伏安曲线是弯的，估出来的读数会差千分之几）。
import assert from 'node:assert/strict';
import { solveProblem, type Problem } from '../engine/solve.ts';
let passed = 0, failed = 0;
function test(name: string, fn: () => void) { try { fn(); passed++; console.log(`✓ ${name}`); } catch (e) { failed++; console.error(`✗ ${name}\n   ${(e as Error).message}`); } }
const near = (a: number, b: number, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
/** 电源电动势随时间均匀升高，串一个负载和电流表，电压表量两者总电压 */
const circuit = (load: object, asks: object[]) => ({ spec: 'v1', scene: { surfaces: [], bodies: [], circuit: { duration: 7, nodes: { a: [0, 0], b: [0, 4], c: [3, 4], d: [6, 4] },
  elements: [{ id: '负载', a: 'b', b: 'c', ...load }, { id: 'A', kind: 'ammeter', a: 'c', b: 'd', R: 1.5 }, { id: 'V', kind: 'voltmeter', a: 'b', b: 'd', R: 6000 }, { id: 'w', kind: 'wire', a: 'b', b: 'a' }, { id: '电源', kind: 'battery', a: 'd', b: 'a', E: 't', r: .001 }] } }, asks }) as unknown as Problem;
const curve = [[0, 0], [.5, .11], [1.1, .2], [2, .3], [3.4, .4], [4.6, .46], [6, .5], [7, .53]];

for (const sample of [0, 1 / 30]) test(`灯泡：电流恰好 0.2 A 时电压表读 1.4 V（取帧间隔 ${sample ? '1/30 s' : '只算不画'}）`, () => {
  const S = solveProblem(circuit({ kind: 'lamp', curve }, [0.2, 0.3, 0.4].map((I, i) => ({ id: String(i + 1), text: `I = ${I} A 时`, at: { event: 'when', expr: `abs(I(A))-${I}`, dir: 1 }, expr: 'abs(U(V))', answer: [1.4, 2.45, 4.0][i] }))), sample);
  S.asks.forEach((a, i) => { near(a.value, [1.4, 2.45, 4.0][i]); assert.equal(a.ok, true); assert.equal(a.source, 'engine'); });
});
test('电阻：时刻和解析值一致', () => {
  const S = solveProblem(circuit({ kind: 'R', R: 3 }, [{ id: '1', text: '到 1 A 的时刻', times: { x: { event: 'when', expr: 'abs(I(A))-1', dir: 1 } }, expr: 'x', answer: 4.504375 }]), 1 / 30), I = 1, U = I * 4.5, E = U + (I + U / 6000) * .001;   // 电动势 = 路端电压 + 总电流 × 内阻
  near(S.asks[0].value, E, 1e-6);
});
console.log(`\n电路时刻：${passed}/${passed + failed} 通过`); if (failed) process.exit(1);
