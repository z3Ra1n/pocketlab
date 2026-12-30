// 约数答案：官方答案按有效数字四舍五入时，写了几位就按几位核对；只差一点又没说是约数的，不算错也不算核验。
// 用法：node 难题/tests/约数.ts
import assert from 'node:assert/strict';
import { solveProblem, type Problem } from '../engine/solve.ts';
import { roundedMatch } from '../engine/rounding.ts';
import { diagnose } from '../engine/check.ts';
import { resultRepair } from '../engine/repair.ts';

let n = 0; const ok = (name: string, f: () => void) => { f(); n++; console.log(`✓ ${name}`); };
const m = (claimed: number, engine: number, said: string[] = [], work: string[] = [], written: unknown = claimed) => roundedMatch(claimed, engine, written, said, work);

ok('说明了是约数：按写出的位数核对', () => {
  for (const [c, e, s] of [[.33, 1 / 3, '约 0.33 m'], [1.7, 5 / 3, '（结果保留 2 位有效数字）'], [.67, 2 / 3, '保留两位小数'], [1.4, Math.SQRT2, '$v\\approx1.4\\,\\rm m/s$'], [-3.3e-13, -1e-12 / 3, '约 $-3.3\\times10^{-13}$ s']] as const) assert.equal(m(c, e, [s]), 'yes', s);
  assert.equal(m(1.7, 1.6, ['约 1.7 m/s']), 'no'); assert.equal(m(1.7, -5 / 3, ['约 1.7 m/s']), 'no');
});
ok('三位及以上：不用说明也按位数核对', () => { assert.equal(m(2.24, Math.sqrt(5)), 'yes'); assert.equal(m(14.1, Math.sqrt(200)), 'yes'); assert.equal(m(2.24, 2.26), 'no'); });
ok('中间步骤先取了近似：三位以上末位差 1、别的差千分之三以内算一致，再多就不算', () => {
  for (const [c, e] of [[2.41e9, 2.4178e9], [.00588, .005873], [600, 601.5], [5, 4.99]] as const) assert.equal(m(c, e), 'yes', `${c}/${e}`);
  for (const [c, e] of [[2.41e9, 2.44e9], [600, 604], [1200, 1217], [2.24, -2.24]] as const) assert.notEqual(m(c, e), 'yes', `${c}/${e}`);
});
ok('带小数点的两位数四舍五入后一致：不用说明；正好差 9.8 和 10 之比时不放宽', () => { assert.equal(m(1.6, 1.62), 'yes'); assert.equal(m(.0042, .004184), 'yes'); assert.equal(m(1.2, 1.176), 'unsaid'); assert.equal(m(9.8, 10), 'no'); assert.equal(m(4.9, 5), 'no'); assert.equal(m(1.7, 1.6), 'no'); });
ok('一两位又没说明：不算一致，单独标出来', () => { assert.equal(m(.33, 1 / 3), 'unsaid'); assert.equal(m(12, 12.4), 'unsaid'); assert.equal(m(5, 5.3), 'no'); assert.equal(m(1.7, 5 / 3, [], ['取 $g\\approx9.8$，解得 v=1.7']), 'unsaid'); assert.equal(m(1.7, 5 / 3, [], ['解得 $v\\approx1.7$']), 'yes'); });
ok('JSON 丢掉末尾的 0（1.0 写成 1）：按文字里的位数，不会放宽到一位', () => { assert.equal(m(1e-5, 1.0053e-5, ['约 1.0×10⁻⁵ m²']), 'yes'); assert.equal(m(1, 1.04, ['保留两位有效数字']), 'yes'); assert.equal(m(1, 1.06, ['保留两位有效数字']), 'no'); assert.equal(m(.3, .32, ['约 0.3 m']), 'no'); assert.equal(m(.3, .32, ['结果保留1位有效数字']), 'yes'); });
ok('原文只写一位的“约为 80 m”：差 3% 以内算一致', () => { assert.equal(m(80, 79.343, ['均约为 80 m']), 'yes'); assert.equal(m(4e6, 3.9063e6, ['黑洞质量约为4×10⁶M']), 'yes'); assert.equal(m(80, 77, ['均约为 80 m']), 'no'); });
ok('原文换了单位也认得出位数', () => assert.equal(m(.33, 1 / 3, ['约 33 cm']), 'yes'));
ok('要算的式子不当成约数', () => { assert.equal(m(5 / 3, 1.7, ['约 1.7'], [], '5/3'), 'no'); assert.equal(m(0, 1e-3, ['约 0'], [], 0), 'no'); });
ok('“约束、约定、保留根号”不算说明', () => { for (const s of ['约束力不做功', '约定向右为正', '结果保留根号']) assert.equal(m(.33, 1 / 3, [s]), 'unsaid', s); });

const fall = (ask: object, solution?: object) => solveProblem({ spec: 'v1', constants: { g: 10 }, params: { H: [1 / .9, 'm', 'H'] }, scene: { surfaces: [{ id: '地', kind: 'ground', y: 0 }], bodies: [{ id: 'A', m: 1, pos: [0, 'H'], vel: [0, 0] }], tMax: 3 }, asks: [{ id: '1', text: '求落地时间', at: { event: 'land', body: 'A' }, expr: 't', ...ask }], ...(solution ? { solution } : {}) } as unknown as Problem);
ok('整题：约数答案和步骤都判一致，并标明是约数', () => {
  const S = fall({ answer: .47, answerText: '约 0.47 s' }, { 1: [{ say: '由 $H=\\frac12gt^2$ 得 $t\\approx0.47$ s', check: { at: { event: 'land', body: 'A' }, expr: 't', value: .47 } }] }), a = S.asks[0];
  assert.ok(Math.abs(a.value - .4714) < 1e-3, String(a.value)); assert.equal(a.ok, true); assert.equal(a.rounded, true); assert.equal(a.verified, true); assert.equal(a.steps![0].verdict, 'ok'); assert.equal(a.steps![0].rounded, true);
});
ok('整题：0.47 这样的两位小数不用说明；两位整数没说是约数时不判错、不要求修改，也不算核验；四舍五入后也不同才判错', () => {
  const near = fall({ answer: .47 }).asks[0]; assert.equal(near.ok, true); assert.equal(near.rounded, true);
  const S = fall({ expr: '5*v(A)', answer: 24 }), a = S.asks[0]; assert.equal(a.ok, null); assert.equal(a.verified, false); assert.ok(Math.abs(a.close! - .0179) < 1e-3, String(a.close)); assert.equal(resultRepair(S), '');
  const bad = fall({ expr: '5*v(A)', answer: 25 }); assert.equal(bad.asks[0].ok, false); assert.match(resultRepair(bad), /你给的答案是 25/); });
ok('整题：步骤里的数只差不到 1% 时不判错，也不算核验；差得多照旧判错', () => {
  const step = (value: number) => fall({ answer: 'sqrt(2*H/g)' }, { 1: [{ say: '下落时间', check: { at: { event: 'land', body: 'A' }, expr: 't', value } }] }).asks[0];
  const near = step(.4685).steps![0]; assert.equal(near.verdict, 'skip'); assert.equal(near.verified, false); assert.ok(near.close! < .008); assert.equal(step(.46).steps![0].verdict, 'bad'); });
ok('g 取 9.8 还是 10 造成的差别不当成约数', () => { const a = fall({ expr: 'v(A)', answer: Math.sqrt(2 * 9.8 / .9) }).asks[0]; assert.equal(a.ok, false, String(a.close)); });
ok('问的是“大小”，读出来的是反方向的负值：按大小核对；问方向的不放宽', () => {
  const v = Math.sqrt(20 / .9), size = fall({ text: '求落地时速度的大小', expr: 'vy(A)', answer: v }).asks[0]; assert.equal(size.ok, true); assert.ok(size.value > 0);
  assert.equal(fall({ text: '求落地时的竖直分速度（向上为正）', expr: 'vy(A)', answer: v }).asks[0].ok, false); });
ok('位数以答案原文为准：别处碰巧也有这个数（1.00 V、10 Ω）时，不拿它的位数来要求', () => {
  const text = '电动势 E=____ V（保留3位有效数字）、内阻 r=____ Ω（保留1位小数）';
  assert.equal(m(1, .9655, ['约 1.0 Ω', text, '电压 1.00 V、电阻 10.0 Ω']), 'yes'); assert.equal(m(1, .9655, ['1.0 Ω', text], ['读出 U=1.00 V']), 'yes');
  assert.equal(m(1, .9655, ['1.00 Ω', text]), 'no'); assert.equal(m(1, .9, ['约 1.0 Ω', text]), 'no');
});
ok('很小的数不会被说成“引擎算出是 0”', () => { assert.doesNotMatch(diagnose(3.2e-19, 1.6e-19), /是 0/); assert.match(diagnose(3.2e-19, 1.6e-19), /2 倍/); assert.match(diagnose(5, 1e-13), /是 0/); });
console.log(`约数规则：${n}/${n} 通过`);
