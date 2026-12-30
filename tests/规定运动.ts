// 规定运动的驱动力必须与其余物体联立求出，再按真实受力累计功和冲量。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validate } from '../engine/validate.ts';
import { solveProblem, type Problem, type Ask } from '../engine/solve.ts';
import { simulate } from '../engine/sim.ts';
let passed = 0, failed = 0;
function test(name: string, fn: () => void) { try { fn(); passed++; console.log(`✓ ${name}`); } catch (e) { failed++; console.error(`✗ ${name}\n   ${(e as Error).stack}`); } }
const near = (a: number, b: number, tol = 1e-6) => assert.ok(Number.isFinite(a) && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const ask = (expr: string, t = 1, more: object = {}): Ask => ({ id: expr + t, text: expr, expr, at: { event: 'time', t }, ...more });
const problem = (scene: object, asks = [ask('F_drive(A)')], more = {}) => ({ spec: 'v1', constants: { g: 10 }, scene, asks, ...more }) as Problem;
const solve = (scene: object, asks: Ask[], extra = {}) => { const p = problem(scene, asks, extra); assert.deepEqual(validate(p), []); const s = solveProblem(p); for (const a of s.asks) assert.ok(!a.error, String(a.error)); return s.asks.map((a) => a.value); };
const vertical = { surfaces: [{ id: '轨', from: [0, 0], to: [0, 100] }], bodies: [{ id: 'A', m: 2, on: '轨', at: 0, v: 0, drive: { v: '3*t' } }], tMax: 2 };
test('竖直匀加速：F=m(g+a)、W=F·at²/2、Iy=Ft、P=Fv', () => {
  const [F, W, I, P, v, y, netW, KE] = solve(vertical, ['F_drive(A)', 'W(A,驱动力)', 'Iy(A,驱动力)', 'P_drive(A)', 'v(A)', 'y(A)', 'W(A)', 'KE(A)'].map((e) => ask(e)));
  near(F, 26); near(W, 39); near(I, 26); near(P, 78); near(v, 3); near(y, 1.5); near(netW, KE); near(KE, 9);
  const s = simulate(vertical, { g: 10 }, { sample: 0.1, forces: true }); assert.ok(s.end.bodies.A.fs?.some((f) => f.n === '驱动力' && f.by === '外界' && f.y === 26));
  const light = simulate(vertical, { g: 10 }, { forces: false }); near(light.end.bodies.A.driveF!, 26); assert.equal(light.end.bodies.A.fs, undefined);
});
test('坐标 s 规定运动与速度 v 等价，且初始时刻能读驱动力', () => {
  const sc = structuredClone(vertical); sc.bodies[0].drive = { s: '1.5*t^2' } as never;
  const q = solve(sc, [ask('F_drive(A)', 0), ask('y(A)'), ask('v(A)'), ask('W(A,驱动力)')]); q.forEach((v, i) => near(v, [26, 1.5, 3, 39][i]));
});
test('粗糙斜面匀速向上：F=mg(sinθ+μcosθ)', () => {
  const sc = { surfaces: [{ id: '坡', from: [0, 0], to: [80, 60], mu: 0.25 }], bodies: [{ id: 'A', m: 2, on: '坡', v: 3, drive: { v: 3 } }], tMax: 2 };
  const [F, W] = solve(sc, [ask('F_drive(A)'), ask('W(A,驱动力)')]); near(F, 16); near(W, 48);
});
test('拔塞：位移相关阻力，多个时刻的力、功和功率与解析积分一致', () => {
  const sc = { surfaces: [{ id: '轨', from: [0, 0], to: [0, 10], resistance: '12*(1-s/2)' }], bodies: [{ id: 'A', m: 0.02, on: '轨', v: 0, drive: { v: '2*t' } }], forces: [{ on: 'A', along: -4 }], tMax: 1 };
  for (const t of [0, 0.2, 0.5, 1]) { const [F, W, P] = solve(sc, [ask('F_drive(A)', t), ask('W(A,驱动力)', t), ask('P_drive(A)', t)]); const s = t * t; near(F, 16.24 - 6 * s); near(W, 16.24 * s - 3 * s * s); near(P, (16.24 - 6 * s) * 2 * t); }
});
test('外力可含世界 x/y、速率 v 和别的物体速度，驱动力抵消阻力', () => {
  const sc = { ...vertical, forces: [{ on: 'A', F: [0, '-4-y-2*v-v_A'] }] };
  for (const t of [0.2, 0.7, 1]) { const [F] = solve(sc, [ask('F_drive(A)', t)]); near(F, 30 + 1.5 * t * t + 9 * t); }
});
test('木板匀加速、上层静摩擦带动：两体 a 相同，驱动力承担两体惯性', () => {
  const sc = { surfaces: [{ id: '地', kind: 'ground', y: 0 }], bodies: [{ id: 'B', kind: 'board', length: 30, m: 2, on: '地', x: 0, v: 0, drive: { v: '2*t' } }, { id: 'A', m: 1, on: 'B', at: 2, v: 0 }], friction: [{ between: ['A', 'B'], mu: 0.4 }], tMax: 1 };
  const [F, v, x, W] = solve(sc, [ask('F_drive(B)'), ask('v(A)'), ask('x(A)'), ask('W(B,驱动力)')]); near(F, 6); near(v, 2); near(x, 3); near(W, 6);
});
test('木板加速过快、上层滑动：上层 a=μg，驱动力含摩擦反作用', () => {
  const sc = { surfaces: [{ id: '地', kind: 'ground', y: 0 }], bodies: [{ id: 'B', kind: 'board', length: 30, m: 2, on: '地', x: 0, v: 0, drive: { v: '6*t' } }, { id: 'A', m: 1, on: 'B', at: 10, v: 0 }], friction: [{ between: ['A', 'B'], mu: 0.4 }], tMax: 1 };
  const [F, v, x] = solve(sc, [ask('F_drive(B)'), ask('v(A)'), ask('x(A)')]); near(F, 16); near(v, 4); near(x, 12);
});
test('轻绳拉动另一个物体：同加速度、绳张力与驱动力均独立求出', () => {
  const sc = { plane: 'horizontal', surfaces: [{ id: '轨', from: [0, 0], to: [100, 0] }], bodies: [{ id: 'A', m: 2, on: '轨', at: 10, v: 0, drive: { v: '2*t' } }, { id: 'B', m: 3, on: '轨', at: 0, v: 0 }], ropes: [{ id: '绳', between: ['A', 'B'] }], tMax: 1 };
  const [F, v, x, T, WB] = solve(sc, [ask('F_drive(A)'), ask('v(B)'), ask('x(B)'), ask('T(绳)'), ask('W(B,绳的拉力)')]); near(F, 10); near(v, 2); near(x, 1); near(T, 6); near(WB, 6);
});
test('带弹簧的规定运动：弹簧力照常反馈到驱动力', () => {
  const sc = { plane: 'horizontal', surfaces: [{ id: '轨', from: [0, 0], to: [100, 0] }], bodies: [{ id: 'W', m: 1, on: '轨', at: 0, locked: true }, { id: 'A', m: 2, on: '轨', at: 2, v: 0, drive: { v: '2*t' } }], springs: [{ id: '簧', between: ['W', 'A'], k: 4, L0: 2 }], tMax: 1 };
  const [F, W] = solve(sc, [ask('F_drive(A)'), ask('W(A,驱动力)')]); near(F, 8); near(W, 6);
});
test('正弦速度的解析导数、反向制动力与时刻别名', () => {
  const sc = { plane: 'horizontal', surfaces: [{ id: '轨', from: [0, 0], to: [100, 0] }], bodies: [{ id: 'A', m: 2, on: '轨', at: 10, v: 0, drive: { v: 'sin(t)' } }], tMax: 2 };
  for (const t of [0.3, 1, 2]) { const [F, x, v, W] = solve(sc, [ask('F_drive(A)', t), ask('x(A)', t), ask('v(A)', t), ask('W(A,驱动力)', t)]); near(F, 2 * Math.cos(t)); near(x, 11 - Math.cos(t)); near(v, Math.sin(t)); near(W, Math.sin(t) ** 2); }
  const [F] = solve(sc, [ask('F_drive(A,取样)', 0, { times: { 取样: { event: 'time', t: 2 } } })]); near(F, 2 * Math.cos(2));
});
test('定时接入及撤去驱动：接入连续、关闭后按其余力运动且读数为零', () => {
  const sc = { plane: 'horizontal', surfaces: [{ id: '轨', from: [0, 0], to: [100, 0] }], bodies: [{ id: 'A', m: 2, on: '轨', at: 0, v: 1, drive: { v: '1+2*(t-1)', after: { event: 'time', t: 1 }, until: { event: 'time', t: 2 } } }], tMax: 3 };
  const [F0, F1, F2, x, v, W] = solve(sc, [ask('F_drive(A)', 0.5), ask('F_drive(A)', 1.5), ask('F_drive(A)', 2.5), ask('x(A)', 3), ask('v(A)', 3), ask('W(A,驱动力)', 3)]); near(F0, 0); near(F1, 4); near(F2, 0); near(x, 6); near(v, 3); near(W, 8);
  const bad = structuredClone(sc); bad.bodies[0].drive.v = '2*t'; assert.throws(() => solveProblem(problem(bad)), /接入速度不连续/);
});
test('经过标记点与 when 事件控制驱动，关闭后功累计不丢失', () => {
  for (const until of [{ event: 'pass', body: 'A', to: '点' }, { event: 'when', expr: 'x(A)-2', dir: 1 }]) {
    const sc = { plane: 'horizontal', surfaces: [{ id: '轨', from: [0, 0], to: [100, 0], marks: { 点: 2 } }], bodies: [{ id: 'A', m: 2, on: '轨', at: 0, v: 1, drive: { v: 1, until } }], tMax: 3, forces: [{ on: 'A', along: -2 }] };
    const [F1, F2, W, v] = solve(sc, [ask('F_drive(A)', 1), ask('F_drive(A)', 2.5), ask('W(A,驱动力)', 3), ask('v(A)', 3)]); near(F1, 2); near(F2, 0); near(W, 4); near(v, 0);
  }
});
test('驱动木板承载可动斜面：二维支持反力反馈到驱动力', () => {
  const sc = { surfaces: [{ id: '地', kind: 'ground', y: 0 }, { id: '坡', from: [0, 0], to: [40, 30], on: 'B' }], bodies: [{ id: 'B', kind: 'board', length: 100, m: 2, on: '地', x: 0, v: 0, drive: { v: '2*t' } }, { id: 'A', m: 1, on: '坡', at: 20, v: 0 }], tMax: 1 };
  const [F, vx, vy, W] = solve(sc, [ask('F_drive(B)'), ask('vx(A)'), ask('vy(A)'), ask('W(B,驱动力)')]); near(F, -0.08); near(vx, -4.08); near(vy, -4.56); near(W, -0.08);
});
test('电场力与磁场法向力：驱动力、摩擦力与功均按总受力求解', () => {
  const sc = { surfaces: [{ id: '轨', from: [0, 0], to: [100, 0], mu: 0.2 }], bodies: [{ id: 'A', m: 2, q: 1, on: '轨', at: 10, v: 3, drive: { v: 3 } }], em: [{ kind: 'E', E: [5, 0] }, { kind: 'B', B: 2 }], tMax: 1 };
  const [F, W, WE, WB] = solve(sc, [ask('F_drive(A)'), ask('W(A,驱动力)'), ask('W(A,电场力)'), ask('W(A,洛伦兹力)')]); near(F, 0.2); near(W, 0.6); near(WE, 15); near(WB, 0);
});
test('s 的非多项式解析二阶导：指数运动与 log/sqrt 复合式', () => {
  const sc = { plane: 'horizontal', surfaces: [{ id: '轨', from: [0, 0], to: [100, 0] }], bodies: [{ id: 'A', m: 2, on: '轨', at: 1, v: 1, drive: { s: 'exp(t)' } }], tMax: 1 };
  const [F, x, v] = solve(sc, [ask('F_drive(A)'), ask('x(A)'), ask('v(A)')]); near(F, 2 * Math.E); near(x, Math.E); near(v, Math.E);
  const other = structuredClone(sc); other.bodies[0].at = 0; other.bodies[0].v = 0.5; other.bodies[0].drive.s = 'ln(sqrt(1+t))';
  const [q] = solve(other, [ask('F_drive(A)')]); near(q, -0.25);
});
test('通过 pass/when 接入，t 始终为场景绝对时间', () => {
  for (const after of [{ event: 'pass', body: 'A', to: '点' }, { event: 'when', expr: 'x(A)-1', dir: 1 }]) {
    const sc = { plane: 'horizontal', surfaces: [{ id: '轨', from: [0, 0], to: [100, 0], marks: { 点: 1 } }], bodies: [{ id: 'A', m: 2, on: '轨', at: 0, v: 1, drive: { s: '1+(t-1)+(t-1)^2', after } }], tMax: 2 };
    const [F0, F1, x, v] = solve(sc, [ask('F_drive(A)', 0.5), ask('F_drive(A)', 1.5), ask('x(A)', 2), ask('v(A)', 2)]); near(F0, 0); near(F1, 4); near(x, 3); near(v, 3);
  }
});
test('驱动力不唯一、松绳和冲量边界明确报错；轨道画短了时按运动式照常走', () => {
  const rough = structuredClone(vertical); (rough.surfaces[0] as any).resistance = 5; rough.bodies[0].drive.v = '0'; assert.throws(() => solveProblem(problem(rough)), /驱动力不唯一/);
  const sc = { plane: 'horizontal', surfaces: [{ id: '轨', from: [0, 0], to: [100, 0] }], bodies: [{ id: 'A', m: 2, on: '轨', at: 10, v: 0, drive: { v: '-2*t' } }, { id: 'B', m: 3, on: '轨', at: 0, v: 0 }], ropes: [{ between: ['A', 'B'] }], tMax: 1 }; assert.throws(() => solveProblem(problem(sc)), /绳/);
  const edge = structuredClone(vertical); edge.surfaces[0].to = [0, 0.1]; near(simulate(edge, { g: 10 }).end.bodies.A.y, simulate(vertical, { g: 10 }).end.bodies.A.y);
  const collision = { ...vertical, collisions: [{ bodies: ['A', 'A'], e: 1 }] }; assert.match(validate(problem(collision)).join('\n'), /参与碰撞/);
});
test('校验器：互斥、初速度/初位置、字段、对象、表达式和事件错误均有中文提示', () => {
  const errors = (patch: object) => { const sc = structuredClone(vertical); Object.assign(sc.bodies[0], patch); return validate(problem(sc)).join('\n'); };
  assert.match(errors({ locked: true }), /不能与 locked/); assert.match(errors({ v: 1 }), /初速度/); assert.match(errors({ drive: { s: '2+t^2' } }), /初位置/);
  assert.match(errors({ drive: { v: 0, s: 0 } }), /只能写 v 或 s/); assert.match(errors({ drive: { vel: [0, 0] } }), /vel 不支持/);
  assert.match(errors({ drive: { v: 'x+t' } }), /只能含参数和时间/); assert.match(errors({ drive: { v: 'abs(t)' } }), /不光滑函数/);
  assert.match(errors({ drive: { v: '3*t', after: { event: '未知' } } }), /事件名/);
  assert.match(errors({ drive: { v: '3*t', after: { event: 'time', t: 2 }, until: { event: 'time', t: 1 } } }), /必须早于/);
  const sc = structuredClone(vertical); delete (sc.bodies[0] as any).drive; assert.match(validate(problem(sc)).join('\n'), /需要该物体声明 drive/);
  const air = { surfaces: [], bodies: [{ id: 'A', m: 2, pos: [0, 1], vel: [0, 0], drive: { v: 0 } }] }; assert.match(validate(problem(air)).join('\n'), /只支持直接沿固定直线/);
});
test('无限地面 s 与世界 x 一致，兼容省略 kind 的 y 写法', () => {
  const sc = { surfaces: [{ id: '地', y: 0 }], bodies: [{ id: 'A', m: 2, on: '地', x: 2, v: 0, drive: { s: '2+t^2' } }], tMax: 1 };
  const [x, F] = solve(sc, [ask('x(A)'), ask('F_drive(A)')]); near(x, 3); near(F, 4);
});
test('when 读数：驱动力/功率连续插值，累计功和冲量在任意取样时刻可读', () => {
  const sc = { plane: 'horizontal', surfaces: [{ id: '轨', from: [0, 0], to: [100, 0] }], bodies: [{ id: 'A', m: 2, on: '轨', at: 0, v: 0, drive: { v: '2*t' } }], tMax: 1 };
  const t = 0.537, at = { event: 'when', expr: `P_drive(A)-${8 * t}`, dir: 1 };
  const [F, P, W, I] = solve(sc, ['F_drive(A)', 'P_drive(A)', 'W(A,驱动力)', 'Ix(A,驱动力)'].map((e) => ask(e, 1, { at }))); near(F, 4); near(P, 8 * t); near(W, 4 * t * t); near(I, 4 * t);
});
test('零驱动力与尚未接入的累计功/冲量可正常读取', () => {
  for (const drive of [{ v: 1 }, { v: 1, after: { event: 'time', t: 10 } }]) {
    const sc = { plane: 'horizontal', surfaces: [{ id: '轨', from: [0, 0], to: [100, 0] }], bodies: [{ id: 'A', m: 2, on: '轨', at: 10, v: 1, drive }], tMax: 1 };
    const q = solve(sc, [ask('W(A,驱动力)'), ask('Ix(A,驱动力)'), ask('F_drive(A)'), ask('P_drive(A)')]); q.forEach((v) => near(v, 0));
  }
});
test('广东14副本：(1)(2)两组均成为引擎核验，保留(3)参考答案幂次差异', () => {
  const p = JSON.parse(readFileSync(new URL('./fixtures/驱动-2025广东14.json', import.meta.url), 'utf8')); const s = solveProblem(p);
  for (const r of s.samples!) { for (const a of r.asks.slice(0, 2)) { assert.equal(a.source, 'engine'); assert.equal(a.verified, true); } assert.equal(r.asks[2].ok, false); }
  near(s.asks[0].value, Math.sqrt(2 * 2 * 0.08) / 0.02); near(s.asks[1].value, 0.8192);
});
console.log(`\n规定运动测试：${passed}/${passed + failed} 通过`); if (failed) process.exit(1);
