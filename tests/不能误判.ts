// 错的答案绝不能标成“引擎核验”。每一条都是曾经骗过引擎的写法；旁边配一个写对的，防止改得太严。
// 用法：node 难题/tests/不能误判.ts
import assert from 'node:assert/strict';
import { extractJson } from '../engine/parse.ts';
import { solveProblem, type Problem } from '../engine/solve.ts';
import { validate } from '../engine/validate.ts';
import { salvage, droppedOf } from '../engine/salvage.ts';
import { resultRepair } from '../engine/repair.ts';

type Loose = Record<string, unknown>;
let n = 0; const test = (name: string, f: () => void) => { try { f(); } catch (e) { console.log(`✗ ${name}`); throw e; } n++; console.log(`✓ ${name}`); };
const slide = (v: unknown, more: Loose = {}): Loose => ({ surfaces: [{ id: 'G', kind: 'ground', y: 0 }], bodies: [{ id: 'A', kind: 'block', m: 1, on: 'G', x: 0, v, ...more }], tMax: 1 });
const lab = (x: Loose): Loose => ({ surfaces: [], bodies: [], ...x });
/** 和网页一样的路走一遍，返回第一问 */
function first(P: Loose) {
  let Q = extractJson(JSON.stringify({ stem: '自编题', constants: { g: 10 }, params: {}, ...P })) as Problem; const errs = validate(Q);
  if (errs.length) { const S = salvage(Q); assert.ok(S, errs.join('\n')); Q = S; }
  const S = solveProblem(Q); return { ...S.asks[0], repair: resultRepair(S, droppedOf(Q)) };
}
const ask = (expr: string, answer: unknown, more: Loose = {}): Loose[] => [{ id: '1', text: '求值', expr, answer, at: { event: 'end' }, ...more }];
const yes = (P: Loose) => { const a = first(P); assert.equal(a.verified, true, JSON.stringify({ ...a, sim: 0 })); return a; }, no = (P: Loose) => { const a = first(P); assert.equal(!!a.verified, false, JSON.stringify({ ...a, sim: 0 })); return a; };

test('选项按约数才成立：标“对”算核验，标“错”不能也算核验', () => {
  const P = (correct: boolean): Loose => ({ scene: slide(1.71), asks: [{ id: '1', text: '速度', expr: 'v(A)', at: { event: 'end' }, option: { text: '速度约为1.7', claim: 'v(A)==1.7', correct } }] });
  yes(P(true)); no(P(false));
});
test('很小的非零值不能写成 0；真的是 0 照样核验', () => { no({ scene: slide(.001), asks: ask('KE(A)', 0) }); yes({ scene: slide(0), asks: ask('KE(A)', 0) }); });
test('问大小时答案写成负数不算对；引擎读出负值、答案写大小算对', () => {
  no({ scene: slide(2), asks: ask('v(A)', -2, { text: '速度大小' }) }); yes({ scene: slide(-2), asks: ask('vx(A)', 2, { text: '速度大小' }) });
});
test('要求四位小数就按四位小数对', () => { const more = { text: '速度，保留四位小数' }; no({ scene: slide(2), asks: ask('v(A)', 2.001, more) }); yes({ scene: slide(2), asks: ask('v(A)', 2, more) }); });
test('场景里有条件没认出来：不核验，并要求改正', () => { const a = no({ scene: slide(2, { frictionCoefficient: .1 }), asks: ask('v(A)', 2) }); assert.match(a.repair, /frictionCoefficient/); });
test('时长写在场景最外层：就是模拟多久，在对的时刻读数；和 tMax 写得不一样时不猜', () => {
  const { tMax: _, ...free } = slide(2) as Loose & { tMax?: unknown }; void _;
  yes({ scene: { ...free, duration: 3 }, asks: ask('x(A)', 6) }); no({ scene: { ...free, duration: 3 }, asks: ask('x(A)', 60) });
  yes({ scene: { ...lab({ atom: { hydrogen: 4, all: 4 } }), duration: 3 }, asks: ask('val(lines)', 6) }); no({ scene: { ...slide(2), duration: 3 }, asks: ask('x(A)', 2) });
});
test('读数在式子里被消掉（K*v/v）：不是模拟结果', () => {
  for (const e of ['K*v(A)/v(A)', 'K+v(A)*2-v(A)-v(A)', 'K*(v(A)^2)/(v(A)*v(A))']) no({ params: { K: 99 }, scene: slide(2), asks: ask(e, 99) });
  yes({ params: { K: 3 }, scene: slide(2), asks: ask('K*v(A)', 6) });
  no({ params: { K: 99 }, scene: slide(2), asks: ask('v(A)+I', 101, { vals: { I: { at: { event: 'end' }, expr: 'K*v(A)/v(A)' } } }) });   // 藏在中间量里也不行
});
test('把答案抄进反解条件：题目里没有这个数就不核验；题目给的末速度可以用来反解', () => {
  const P = (stem: string, v: number): Loose => ({ stem, scene: slide('u'), unknowns: { u: { range: [1, 100] } }, conditions: [{ at: { event: 'end' }, eq: `v(A)-${v}` }], asks: ask('u', v) });
  no(P('物体在光滑水平面上滑行，求初速度', 99)); yes(P('物体在光滑水平面上滑行，末速度为 7 m/s，求初速度', 7));
});
test('字母题两组里取值一样的字母：碰巧相等不算核验；给了好几组时用差别最大的一组', () => {
  const P = (samples: Loose[], answer: string): Loose => ({ params: { u: [2, 'm/s', '初速，数值任取'], m: [3, 'kg', '质量，数值任取'] }, scene: { ...slide('u', { m: 'm' }) }, asks: ask('v(A)', answer), samples });
  no(P([{ u: 2, m: 4 }], 'u^2/2')); assert.equal(no(P([{ u: 2, m: 4 }, { u: 4, m: 5 }], 'u^2/2')).ok, false); yes(P([{ u: 2, m: 4 }, { u: 4, m: 5 }], 'u'));
});
test('纸带逐差：段数是奇数时中间一段不用，结果仍然对', () => {
  for (const d of [[1, 3], [1, 3, 5], [1, 3, 5, 7], [1, 3, 5, 7, 9], [1, 3, 5, 7, 9, 11]]) yes({ scene: lab({ experiment: { tape: { T: 1, d } } }), asks: ask('val(a)', 2) });
  assert.throws(() => first({ scene: lab({ experiment: { tape: { T: 1, d: [1] } } }), asks: ask('val(a)', 2) }), /两段/);
});
test('天体：加速度算上所有天体；双星周期用质量之和；飞走的轨道没有周期', () => {
  const two = (v: number, fixed: boolean): Loose => lab({ gravity: { G: 1, duration: .5, bodies: [{ id: 'A', m: 1, pos: [0, 0], vel: fixed ? [0, 0] : [0, -v], fixed }, { id: 'B', m: 1, pos: [1, 0], vel: [0, v] }] } }), start = { at: { event: 'start' } };
  yes({ scene: two(0, false), asks: ask('val(a_A)', 1, start) }); no({ scene: two(0, false), asks: ask('val(a_A)', 0, start) });
  yes({ scene: two(Math.SQRT1_2, false), asks: ask('val(T_B)', 'pi*sqrt(2)', start) });   // 等质量双星 T = 2π√(r³/2Gm)
  yes({ scene: two(1, true), asks: ask('val(T_B)', '2*pi', start) }); assert.match(no({ scene: two(2, true), asks: ask('val(T_B)', 2.22144, start) }).error ?? '', /T_B/);
});
test('能级：不能从没列出的能级跃迁', () => {
  yes({ scene: lab({ atom: { hydrogen: 4, all: 4 } }), asks: ask('val(lines)', 6) });
  for (const atom of [{ hydrogen: 3, all: 4 }, { hydrogen: 3, jumps: [{ from: 4, to: 1 }] }, { hydrogen: 3, jumps: [{ from: 2, to: 0 }] }]) assert.throws(() => first({ scene: lab({ atom }), asks: ask('val(lines)', 6) }), /能级/);
});
test('衰变链：两级半衰期相等、几乎相等、相差很大都算得对，总数不变', () => {
  const P = (h: number, expr: string, answer: number | string, duration = 1): Loose => ({ scene: lab({ nuclear: { duration, species: [{ id: 'A', N0: 100, half: 1, to: 'B' }, { id: 'B', half: h, to: 'C' }, { id: 'C' }] } }), asks: ask(expr, answer) });
  for (const h of [1, 1.0005, 1 + 1e-9]) yes(P(h, 'val(N_B)', 50 * Math.LN2));
  yes(P(2, 'val(N_B)', 100 * (Math.SQRT1_2 - .5) * 2)); for (const h of [1, 2, 1e-6]) for (const T of [1, 30]) yes(P(h, 'val(N_A)+val(N_B)+val(N_C)', 100, T));
});
test('字母题：漏写字母、两个字母一起变，都不能碰巧通过', () => {
  const P = (samples: Loose[], answer: string): Loose => ({ params: { m: [2, 'kg', '质量，数值任取'], u: [2, 'm/s', '初速，数值任取'] }, scene: slide('u', { m: 'm' }), asks: ask('KE(A)', answer), samples });
  for (const [g, wrong] of [[{ m: 2, u: 3 }, 'u^2'], [{ m: 3, u: 3 }, 'm^2*u/2'], [{ m: 4, u: 4 }, 'm*u'], [{ m: 4, u: 2 }, '2*m']] as [Loose, string][]) { no(P([g], wrong)); yes(P([g], 'm*u^2/2')); }
});
test('很小的结果和计算误差分得开：输入越小，越不能把结果当成 0', () => {
  no({ scene: slide(.0001), asks: ask('KE(A)', 0) }); yes({ scene: slide(.0001), asks: ask('KE(A)', 5e-9) });
});
test('要求保留几位：按四舍五入对，末位差 1 不算；舍入到 0 也算对', () => {
  const at = (v: number, answer: number, how: string) => ({ scene: slide(v), asks: ask('v(A)', answer, { text: `速度，保留${how}` }) });
  no(at(2, 2.0001, '四位小数')); yes(at(2.00004, 2, '四位小数')); no(at(1.23, 1.24, '三位有效数字')); yes(at(1.2345, 1.23, '三位有效数字')); yes(at(.004, 0, '两位小数')); no(at(.006, 0, '两位小数'));
});
test('问大小，读的是分量、答案也写成负数：不算对；同时问方向时正负号有意义', () => {
  no({ scene: slide(-2), asks: ask('vx(A)', -2, { text: '速度大小' }) }); yes({ scene: slide(-2), asks: ask('vx(A)', -2, { text: '速度的大小和方向，向右为正' }) });
});
test('选项说“不等于约数”：和说“等于约数”用同一把尺', () => {
  const P = (claim: string, correct: boolean): Loose => ({ scene: slide(1.71), asks: [{ id: '1', text: '速度', expr: 'v(A)', at: { event: 'end' }, option: { text: '速度约为1.7', claim, correct } }] });
  yes(P('v(A)==1.7', true)); no(P('v(A)!=1.7', true)); yes(P('v(A)!=1.7', false)); yes(P('v(A)!=3', true)); yes(P('v(A)==3', false));
});
test('写对的不能误伤：超过某个数的部分；题目用汉字写的数', () => {
  yes({ scene: slide(5), asks: ask('max(0,v(A)-3)', 2) });
  yes({ stem: '匀速运动一秒走了四米，求速度', scene: slide('u'), unknowns: { u: { range: [1, 100] } }, conditions: [{ at: { event: 'end' }, eq: 'x(A)-4' }], asks: ask('u', 4) });
});
test('三个天体：不用两个天体的公式算周期和半长轴；真的转完一圈时用量出来的', () => {
  const v = Math.sqrt(1.25), P = (duration: number, expr: string, answer: number): Loose => ({ scene: lab({ gravity: { G: 1, duration, bodies: [{ id: 'A', m: 1, pos: [0, 0], fixed: true }, { id: 'B', m: 1, pos: [1, 0], vel: [0, v] }, { id: 'C', m: 1, pos: [-1, 0], vel: [0, -v] }] } }), asks: ask(expr, answer, { at: { event: 'start' } }) });
  assert.match(no(P(.5, 'val(T_B)', 9.674)).error ?? '', /T_B/); assert.match(no(P(.5, 'val(sma_B)', 4 / 3)).error ?? '', /sma_B/);
  yes(P(7, 'val(T_B)', 2 * Math.PI / v)); yes(P(.5, 'val(a_B_C)', .25));
});
test('谱线：能量差一样的只算一种；级数写得离谱时先拦住', () => {
  yes({ scene: lab({ atom: { levels: [0, 1, 2], all: 3 } }), asks: ask('val(lines)', 2) }); no({ scene: lab({ atom: { levels: [0, 1, 2], all: 3 } }), asks: ask('val(lines)', 3) });
  assert.throws(() => first({ scene: lab({ atom: { hydrogen: 1e9 } }), asks: ask('val(lines)', 0) }), /能级|第几级/);
});
test('衰变链：半衰期相差很多个数量级、后两级又相等，也不会算飞', () => {
  const P = (expr: string, answer: number | string): Loose => ({ scene: lab({ nuclear: { duration: 3e11, species: [{ id: 'A', N0: 100, half: 1e-6, to: 'B' }, { id: 'B', half: 3e11, to: 'C' }, { id: 'C', half: 3e11, to: 'D' }, { id: 'D' }] } }), asks: ask(expr, answer) });
  yes(P('val(N_B)', 50)); yes(P('val(N_C)', 50 * Math.LN2)); yes(P('val(N_B)+val(N_C)+val(N_D)', 100));
});
console.log(`不能误判：${n}/${n} 通过`);
