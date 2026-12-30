// 连通器（scene.fluid）：静液压 + 液体体积守恒 + 气体状态方程联立，与解析解对照
import assert from 'node:assert/strict';
import { validate } from '../engine/validate.ts';
import { solveProblem, type Problem } from '../engine/solve.ts';
let passed = 0, failed = 0;
function test(name: string, fn: () => void) { try { fn(); passed++; console.log(`✓ ${name}`); } catch (e) { failed++; console.error(`✗ ${name}\n   ${(e as Error).message}`); } }
const near = (a: number, b: number, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const run = (fluid: object, asks: [string, object][], extra: object = {}) => { const P = { spec: 'v1', constants: { g: 10 }, scene: { surfaces: [], bodies: [], fluid }, asks: asks.map(([expr, at], i) => ({ id: String(i + 1), text: expr, at, expr })), ...extra } as unknown as Problem; assert.deepEqual(validate(P), []); const r = solveProblem(P); for (const a of r.asks) assert.ok(!a.error, String(a.error)); return r.asks.map((a) => a.value); };
const mark = (name: string) => ({ event: 'mark', name });
// 2025 广东 13：铸型室 S1=0.2、高 0.2，底面比气室液面高 H=0.15；气室 S2=0.8；ρ=5000
const cast = (steps: object[]) => ({ rho: 5000, patm: 1e5, columns: [{ id: '气室', S: 0.8, bottom: -0.5, top: 0.3, level: 0, p: 1e5 }, { id: '铸型室', S: 0.2, bottom: 0.15, top: 0.35, level: 0, open: true }], steps });
test('铸造：注气使金属液刚好充满铸型室，气室液面下降 0.05 m、气室压强 1.2×10⁵ Pa', () => {
  const [drop, p] = run(cast([{ label: '充满', inject: ['气室'], level: { 铸型室: '0.15+0.2*u' } }]), [['-val(dy_气室)', mark('充满')], ['val(p_气室)', mark('充满')]]);
  near(drop, 0.05); near(p, 1.2e5);
});
test('铸造：关闭排气孔（等温）后注气到铸型室液高 0.04 m，气室压强 1.35×10⁵ Pa（铸型室空气 1.25×10⁵ Pa）', () => {
  const [p2, pm] = run(cast([{ label: '关孔注气', seal: ['铸型室'], inject: ['气室'], level: { 铸型室: '0.15+0.04*u' } }]), [['val(p_气室)', mark('关孔注气')], ['val(p_铸型室)', mark('关孔注气')]]);
  near(pm, 1.25e5); near(p2, 1.25e5 + 5000 * 10 * (0.04 + 0.15 + 0.04 * 0.2 / 0.8));
});
// U 形管：左管封闭空气柱 L0=20 cm、两管水银面相平（p0=76 cmHg 用 Pa 写），往右管注水银使左管气柱变 18 cm
const cmHg = 13.6e3 * 10 * 0.01;
const U = { rho: 13.6e3, patm: 76 * cmHg, columns: [{ id: '左', S: 1e-4, bottom: 0, top: 0.3, level: 0.1 }, { id: '右', S: 1e-4, bottom: 0, top: 1.2, level: 0.1, open: true }] };
test('U 形管封闭气体：初压强由平衡算出等于大气压；注水银使气柱 20→18 cm，左管压强 76×20/18 cmHg，两管液面差', () => {
  const [p0] = run(U, [['val(p_左)', { event: 'start' }]]); near(p0, 76 * cmHg);
  const pour = '1e-4*(0.02+(76*20/18-76)*0.01+0.02)*u';   // 注入量 = 左管上升 2 cm + 右管比左管高出 Δh 再加 2 cm
  const [p, dh, L] = run({ ...U, steps: [{ label: '注入', pour: { 右: pour } }] }, [['val(p_左)', mark('注入')], ['-val(dh_左_右)', mark('注入')], ['val(L_左)', mark('注入')]]);
  near(L, 0.18, 1e-6); near(p, 76 * 20 / 18 * cmHg); near(dh, (76 * 20 / 18 - 76) * 0.01);
});
test('U 形管加热：左管空气 300 K→360 K，气柱伸长 x 满足 p(L0+x)/T 守恒、p = p0 + ρg·2x', () => {
  const [L] = run({ ...U, steps: [{ label: '加热', T: { 左: '300+60*u' } }] }, [['val(L_左)', mark('加热')]]);
  const x = L - 0.2, lhs = (76 + 2 * x * 100) * (20 + x * 100) / 360, rhs = 76 * 20 / 300; near(lhs, rhs, 1e-9);
});
test('校验：规定液面却没有注气、气体被压没时报错', () => {
  const P = (fl: object) => { try { return solveProblem({ spec: 'v1', constants: { g: 10 }, scene: { surfaces: [], bodies: [], fluid: fl }, asks: [{ id: '1', text: 'x', expr: 'val(p_左)' }] } as never).asks[0].error ?? ''; } catch (e) { return (e as Error).message; } };
  assert.match(P({ ...U, steps: [{ level: { 右: 0.5 } }] }), /inject/);
  assert.match(P({ ...U, steps: [{ pour: { 右: 1e-3 } }] }), /压没|溢出|解不出/);
});
console.log(`\n连通器测试：${passed}/${passed + failed} 通过`); if (failed) process.exit(1);
