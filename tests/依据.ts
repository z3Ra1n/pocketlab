// 讲解步骤的依据（basis）：引擎在过程里检查规律是否成立，不成立时指出破坏它的力
import assert from 'node:assert/strict';
import { validate } from '../engine/validate.ts';
import { solveProblem, type Problem } from '../engine/solve.ts';
let passed = 0, failed = 0;
function test(name: string, fn: () => void) { try { fn(); passed++; console.log(`✓ ${name}`); } catch (e) { failed++; console.error(`✗ ${name}\n   ${(e as Error).message}`); } }
const steps = (scene: object, sol: object[], at: object = { event: 'end' }) => {
  const P = { spec: 'v1', constants: { g: 10 }, scene, asks: [{ id: '1', text: 'x', at, expr: 't' }], solution: { '1': sol } } as unknown as Problem;
  const e = validate(P); assert.deepEqual(e, []); const r = solveProblem(P); return { steps: r.asks[0].steps!, r };
};
const B = (law: string, obj: string[], from: object, to?: object, more: object = {}) => ({ say: '这一步', basis: { law, obj, from, ...(to ? { to } : {}), ...more } });
const start = { event: 'start' };
const coll = { plane: 'horizontal', surfaces: [{ id: '面', from: [0, 0], to: [20, 0] }], bodies: [{ id: 'A', m: 2, on: '面', at: 1, v: 3 }, { id: 'B', m: 1, on: '面', at: 4, v: 0 }], collisions: [{ bodies: ['A', 'B'], e: 0 }], tMax: 3 };
const before = { event: 'collided', bodies: ['A', 'B'], phase: 'before' }, after = { event: 'collided', bodies: ['A', 'B'], phase: 'after' };
test('光滑面上碰撞：A、B 动量守恒成立，这一步算引擎核验', () => {
  const { steps: [s] } = steps(coll, [B('momentum', ['A', 'B'], before, after)]);
  assert.equal(s.basis!.ok, true, s.basis!.text); assert.equal(s.verified, true); assert.equal(s.source, 'engine'); assert.match(s.basis!.text, /6 → 6/);
});
test('只取 A：动量不守恒，指出 B 对 A 的碰撞冲量；这一步标有问题、给修改提示', () => {
  const { steps: [s], r } = steps(coll, [B('momentum', ['A'], before, after, { dir: 'x' })]);
  assert.equal(s.basis!.ok, false); assert.equal(s.verdict, 'bad'); assert.match(s.basis!.text, /碰撞/); assert.match(r.repair, /依据「水平方向动量守恒」/);
});
const rough = { ...coll, surfaces: [{ id: '面', from: [0, 0], to: [20, 0], mu: 0.05 }], tMax: 3 };
test('粗糙面上从开始到碰后：总动量不守恒，指出摩擦力冲量', () => {
  const { steps: [s] } = steps(rough, [B('momentum', ['A', 'B'], start, after)]);
  assert.equal(s.basis!.ok, false); assert.match(s.basis!.text, /摩擦力/);
  const { steps: [c] } = steps(rough, [B('momentum', ['A', 'B'], before, after)]);   // 碰撞瞬间仍守恒
  assert.equal(c.basis!.ok, true, c.basis!.text);
});
const s37 = 0.6, c37 = 0.8;
const slope = (mu: number) => ({ surfaces: [{ id: '坡', from: [0, 3], to: [4, 0], mu }, { id: '地', from: [4, 0], to: [40, 0] }], bodies: [{ id: 'A', m: 2, on: '坡', at: 0, v: 0 }], tMax: 3 });
const bottom = { event: 'leave', body: 'A', from: '坡' };
test('光滑斜面机械能守恒成立；粗糙斜面不成立并指出摩擦力做功，能量守恒（含生热）成立', () => {
  assert.equal(steps(slope(0), [B('mech_energy', ['A'], start, bottom)]).steps[0].basis!.ok, true);
  const { steps: [m, e] } = steps(slope(0.25), [B('mech_energy', ['A'], start, bottom), B('energy', ['A'], start, bottom)]);
  assert.equal(m.basis!.ok, false); assert.match(m.basis!.text, /滑动摩擦力（坡） -20 J/); assert.equal(e.basis!.ok, true, e.basis!.text);
});
test('动能定理：列出重力、摩擦力做功，合计等于动能变化', () => {
  const { steps: [s] } = steps(slope(0.25), [B('work_energy', ['A'], start, bottom)]);
  assert.equal(s.basis!.ok, true, s.basis!.text); const names = s.basis!.terms!.map((t) => t.name).join(' ');
  assert.match(names, /重力/); assert.match(names, /滑动摩擦力/); assert.ok(!/支持力/.test(names));
  const Wg = s.basis!.terms!.find((t) => t.name.startsWith('重力'))!.value; assert.ok(Math.abs(Wg - 60) < 1e-6);
});
test('动量定理：竖直方向重力冲量 −mgt 加支持力冲量等于动量变化', () => {
  const { steps: [s] } = steps(slope(0.25), [B('impulse_momentum', ['A'], start, bottom, { dir: 'y' })]);
  assert.equal(s.basis!.ok, true, s.basis!.text);
});
test('匀变速：斜面上成立；弹簧振子不成立', () => {
  assert.equal(steps(slope(0.25), [B('uniform_acc', ['A'], start, bottom)]).steps[0].basis!.ok, true);
  const osc = { surfaces: [{ id: '面', from: [0, 0], to: [10, 0] }], bodies: [{ id: 'W', m: 1, on: '面', at: 0, v: 0, locked: true }, { id: 'A', m: 1, on: '面', at: 3, v: 0 }], springs: [{ id: 's', between: ['W', 'A'], k: 4, L0: 2 }], tMax: 4 };
  const { steps: [u, m] } = steps(osc, [B('uniform_acc', ['A'], start, { event: 'time', t: 1 }), B('mech_energy', ['A'], start, { event: 'time', t: 3 })]);
  assert.equal(u.basis!.ok, false); assert.equal(m.basis!.ok, true, m.basis!.text);   // 弹簧弹性势能算进机械能
});
test('受力平衡：板块共速后一起匀速成立，共速前不成立', () => {
  const sc = { surfaces: [{ id: '地', kind: 'ground', y: 0 }], bodies: [{ id: 'B', kind: 'board', m: 2, length: 100, on: '地', x: 0 }, { id: 'A', m: 1, on: 'B', at: 0, v: 6 }], friction: [{ between: ['A', 'B'], mu: 0.4 }], tMax: 3 };
  const same = { event: 'same_velocity', body: 'A' };
  const { steps: [p, q] } = steps(sc, [B('balance', ['A'], same, { event: 'end' }), B('balance', ['A'], start, same)]);
  assert.equal(p.basis!.ok, true, p.basis!.text); assert.equal(q.basis!.ok, false);
  const { steps: [m] } = steps(sc, [B('momentum', ['A', 'B'], start, same)]);   // 地面光滑，板块系统动量守恒
  assert.equal(m.basis!.ok, true, m.basis!.text);
});
test('爆炸：母体和碎片作为一个系统，水平动量守恒；能量守恒不成立（化学能变成动能）', () => {
  const vx = 20 / Math.SQRT2;
  const sc = { surfaces: [{ id: '地', kind: 'ground', y: 0 }], bodies: [{ id: '弹', m: 2, pos: [0, 0], vel: [vx, vx] }, { id: '甲', m: 1, from: '弹', vel: [-vx, 0] }, { id: '乙', m: 1, from: '弹' }], splits: [{ on: '弹', when: { event: 'when', expr: 'vy(弹)', dir: -1 } }], tMax: 10 };
  const sp = { event: 'split', name: '弹' };
  const { steps: [p, e] } = steps(sc, [B('momentum', ['弹', '甲', '乙'], { ...sp, phase: 'before' }, { ...sp, phase: 'after' }, { dir: 'x' }), B('mech_energy', ['弹', '甲', '乙'], { ...sp, phase: 'before' }, { ...sp, phase: 'after' })], sp);
  assert.equal(p.basis!.ok, true, p.basis!.text); assert.equal(e.basis!.ok, false);
});
test('依据和 check 同时写：都成立才算核验；规律名或研究对象写错时这条依据不检查，缺时刻、方向写错时报错', () => {
  const { steps: [s] } = steps(coll, [{ ...B('momentum', ['A', 'B'], before, after), check: { at: after, expr: 'v(B)', value: 2 } }]);
  assert.equal(s.verified, true); assert.equal(s.verdict, 'ok');
  const P = (basis: object) => validate({ spec: 'v1', scene: coll, asks: [{ id: '1', text: 'x', expr: 't' }], solution: { '1': [{ say: 'a', basis }] } } as never).join('\n');
  for (const wrong of [{ law: 'momentums', obj: ['A'], from: start }, { law: 'momentum', obj: ['C'], from: start }]) {
    assert.equal(P(wrong), ''); const { steps: [w] } = steps(coll, [{ say: '这一步', basis: wrong }]); assert.notEqual(w.verdict, 'bad'); assert.ok(!w.verified, JSON.stringify(w));
  }
  assert.match(P({ law: 'momentum', obj: ['A'] }), /要写 from/);
  assert.match(P({ law: 'momentum', obj: ['A'], from: start, dir: 'z' }), /basis.dir/);
});
console.log(`\n依据测试：${passed}/${passed + failed} 通过`); if (failed) process.exit(1);
