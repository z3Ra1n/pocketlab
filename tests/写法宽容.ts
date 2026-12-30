// AI 第一次的回复常有的各种写法：读得懂就照常算，个别小问读不懂就先跳过，答案和引擎对不上的仍然要拦住。
// 题目都是自编的，答案由公式直接给出。用法：node 难题/tests/写法宽容.ts [名字里的关键字]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { declined, extractJson, otherTopic } from '../engine/parse.ts';
import { evaluate, evaluateBoolean } from '../engine/expr.ts';
import { solveProblem, type Problem } from '../engine/solve.ts';
import { validate } from '../engine/validate.ts';
import { salvage, droppedOf } from '../engine/salvage.ts';
import { resultRepair, optionalRepair } from '../engine/repair.ts';
import { guessTopic } from '../engine/topic.ts';

type Loose = Record<string, unknown>;
const only = process.argv[2]; let passed = 0;
const test = (name: string, fn: () => void) => { if (only && !name.includes(only)) return; try { fn(); } catch (e) { console.log(`✗ ${name}`); throw e; } passed++; console.log(`✓ ${name}`); };
/** 走和网页一样的路：读回复 → 检查 → 求解。小问全部和答案一致才算过；want 是要求由引擎核验的小问数（不写就是全部） */
function good(P: Loose | string, want?: number) {
  const Q = extractJson(typeof P === 'string' ? P : JSON.stringify(P)) as Problem; assert.deepEqual(validate(Q), []);
  const S = solveProblem(Q);
  for (const a of S.asks) { assert.equal(a.error, undefined, `第 (${a.id}) 问：${a.error}`); assert.equal(a.answerMatch === false || a.claimOk === false, false, `第 (${a.id}) 问引擎算出 ${a.value}，答案 ${a.answer}`); }
  assert.equal(S.asks.filter((a) => a.verified).length, want ?? S.asks.length, `引擎核验了 ${S.asks.filter((a) => a.verified).map((a) => a.id)}`); assert.equal(resultRepair(S), '');
  return S;
}
const block = (more: Loose = {}): Loose => ({ stem: '物块以 4 m/s 在动摩擦因数 0.2 的水平面上滑行', constants: { g: 10 }, params: { v0: [4, 'm/s', '初速'], t1: [1, 's', '1 s 时'], mu: [.2, '', '摩擦'] },
  scene: { surfaces: [{ id: '地面', from: [-3, 0], to: [7, 0], mu: 'mu' }], bodies: [{ id: 'A', kind: 'block', m: 1, on: '地面', at: 2, v: 'v0' }], tMax: 5 }, asks: [{ id: '1', text: '1 s 末速度', at: { event: 'time', t: 1 }, expr: 'v(A)', answer: 2 }], ...more });
const fall = (more: Loose = {}): Loose => ({ stem: '从 2 m 高处平抛', constants: { g: 10 }, params: { h: [2, 'm', '高'], v0: [6, 'm/s', '初速'] }, scene: { surfaces: [{ id: '地', kind: 'ground', y: 0 }], bodies: [{ id: 'A', kind: 'ball', m: 1, pos: [0, 'h'], vel: ['v0', 0] }], tMax: 3 }, asks: [{ id: '1', text: '射程', at: { event: 'land', body: 'A' }, expr: 'x(A)', answer: 6 * Math.sqrt(.4) }], ...more });

test('回复本身：前后有话、括号多一个少一个、值后面接了代码、中文标点，都能读', () => {
  const s = JSON.stringify(fall());
  for (const t of [`好的，下面是结果：\n\`\`\`json\n${s}\n\`\`\`\n希望有帮助`, s.replace('"scene":', '"story":["甲"]},"scene":').replace(/\}$/, '}'), s.slice(0, -1), s.replace('"tMax":3}', '"tMax":3'), s.replace('"x(A)"', '"x(B)".replace("B","A")').replace('"射程"', '"射" + "程"'), s.replace(/,/g, (m, i: number) => i % 3 ? ',' : '，')]) good(t);
});
test('AI 说板块不对：认出它说的板块；正常的题目不会被当成换板块', () => {
  const topics = ['力学', '带电粒子', '电磁感应'];
  assert.equal(otherTopic('{"topic":"带电粒子"}', topics), '带电粒子'); assert.equal(otherTopic('```json\n{"板块": "电磁感应（导轨）"}\n```', topics), '电磁感应');
  assert.equal(otherTopic('{"topic":"化学"}', topics), undefined); assert.equal(otherTopic(JSON.stringify({ topic: '力学', ...fall() }), topics), undefined);
});
test('看题目文字认板块：常见题认得出，太短认不出', () => {
  const want: [string, string | undefined][] = [
    ['如图，物块从斜面顶端由静止滑下，滑上静止在光滑水平面上的木板，动摩擦因数为 0.2', '力学'], ['两根平行金属导轨处于匀强磁场中，导体棒由静止释放，求最大速度和回路产生的感应电流', '电磁感应'],
    ['带电粒子以速度 v 垂直射入圆形匀强磁场区域，不计粒子重力，求比荷', '带电粒子'], ['理想变压器原、副线圈匝数比为 10:1，原线圈接正弦式交变电流', '交变电流'], ['一定质量的理想气体封闭在竖直汽缸内，活塞可无摩擦滑动，缓慢加热', '热学'],
    ['一束单色光从玻璃砖射向空气，入射角为 30°，求折射率和全反射临界角', '光学'], ['卫星绕地球做匀速圆周运动，轨道半径为 r，引力常量为 G', '万有引力'], ['处于 n=3 能级的氢原子向低能级跃迁，发出的光照射金属发生光电效应', '原子物理'], ['电源的效率定义为外电路电阻消耗的功率与电源的总功率之比，U 为路端电压，I 为干路电流', '电路'], ['用立体影院的特殊眼镜去观看手机液晶屏幕，左镜片明亮，右镜片暗', '光学'], ['某兴趣小组制作光强报警器，实验器材有多用电表、电压表、电流表、滑动变阻器、光敏电阻、可调电阻，用欧姆挡测量二极管', '实验'], ['求 v', undefined], ['x=1, y=2, z=3 + sqrt(5)', undefined]];
  for (const [text, topic] of want) assert.equal(guessTopic(text), topic, text);
});
test('已知量用到了写在后面的已知量：按谁用到谁的次序算', () => { const P = fall(); P.params = { v0: ['3*h', 'm/s', '初速'], h: [2, 'm', '高'] }; good(P); });
test('表达式的常见写法：? :、and、≥、²、×、连续比较、少写最后的右括号', () => {
  const vars = { t: .5, a: 3, b: 4, x: 2, g: 10, h: 5 };
  for (const [s, v] of [['t<1?a:b', 3], ['2*(t>1?a:b)+1', 9], ['t<0.2?1:t<0.6?2:3', 2], ['if(t<1,a,b', 3], ['sqrt(2*g*h', 10], ['1<x<3', 1], ['1<x<2', 0], ['a**2', 9], ['a²+b²', 25], ['（a+b）×2', 14], ['a≥3 and b≤4', 1]] as [string, number][]) assert.equal(evaluate(s, { vars }), v, s);
  assert.throws(() => evaluate('a+b)', { vars }));   // 说不清少在哪里的，仍然报错
  const yes = (s: string, want: boolean, more = {}) => assert.equal(evaluateBoolean(s, { vars: { ...vars, ...more } }), want, s);
  yes('approx(x,4e6,1e5,0)', true, { x: 3.95e6 }); yes('approx(x,4e6,1e5,0)', false, { x: 3.8e6 }); yes('2*(p-q)>0', false, { p: 1 + 1e-9, q: 1 }); yes('(p-q)/3>0', true, { p: 1.1, q: 1 });
});
test('时刻的各种写法：已知量当时间、起别名、比较式、“到头”和“开始”带物体名', () => {
  good(block({ asks: [{ id: '1', text: '一', at: 't1', expr: 'v(A)', answer: 2 }, { id: '2', text: '二', times: { 停下: { stop: 'A' } }, at: '停下', expr: 'x(A)', answer: 3 }, { id: '3', text: '三', at: { event: 'when', expr: 'x(A)>=1' }, expr: 'v(A)', answer: 'sqrt(v0^2-2*mu*g*2)' }, { id: '4', text: '四', at: { expr: 'v(A)=2' }, expr: 'x(A)', answer: 2 }, { id: '5', text: '五', at: { event: 'start', body: 'A' }, expr: 'v(A)', answer: 4 }] }));
  const P = block(); P.scene = { surfaces: [{ id: '台面', from: [0, 1], to: [3, 1] }, { id: '地', kind: 'ground', y: 0 }], bodies: [{ id: 'A', kind: 'block', m: 1, on: '台面', at: 0, v: 'v0' }], tMax: 5 };
  P.asks = [{ id: '1', text: '到台边', at: { event: 'end', body: 'A' }, expr: 'x(A)', answer: 3 }]; good(P);
});
test('条件写成等式、未知量只写在小问上、with 里用原来的量', () => {
  good(block({ params: { v1: [2, 'm/s', ''], mu: [.2, '', ''] }, asks: [{ id: '1', text: '初速', unknowns: { v0: { range: [2.5, 8] } }, conditions: [{ at: { time: 1 }, eq: 'v(A)=v1' }], at: { event: 'start' }, expr: 'v(A)', answer: 4 }] }));
  good({ stem: '恒力推物块', params: { m: [1, 'kg', ''], F: [4, 'N', ''] }, scene: { surfaces: [{ id: '地面', from: [0, 0], to: [99, 0] }], bodies: [{ id: 'A', kind: 'block', m: 'm', on: '地面', at: 0, v: 0 }], forces: [{ id: '推力', on: 'A', F: ['F', 0] }], tMax: 2 },
    asks: [{ id: '1', text: '末速', at: 'end', expr: 'v(A)', answer: 8 }, { id: '2', text: '质量变成 2 倍', with: { m: '2*m' }, at: 'end', expr: 'v(A)', answer: 4 }, { id: '3', text: '推力做的功', at: 'end', expr: 'W(A,推力)', answer: 32 }] });
});
test('四个未知量：能分开的先分开求', () => {
  const body = (id: string) => ({ id, kind: 'block', m: 1, on: `道${id}`, at: 0, v: `v${id}` }), ids = ['甲', '乙', '丙', '丁'];
  good({ stem: '四个滑块各自滑行', constants: { g: 10 }, params: { mu: [.5, '', ''] }, unknowns: Object.fromEntries(ids.map((k) => [`v${k}`, { range: [0.5, 12] }])), conditions: ids.map((k, i) => ({ at: { event: 'stop', body: k }, expr: `x(${k})`, equals: (i + 1) * (i + 1) / 10 })),
    scene: { surfaces: ids.map((k, i) => ({ id: `道${k}`, from: [0, i], to: [40, i], mu: 'mu' })), bodies: ids.map(body), tMax: 6 }, asks: ids.map((k, i) => ({ id: k, text: k, at: { event: 'start' }, expr: `v(${k})`, answer: i + 1 })) });
});
test('自写方程：写在 script 里、方程写成一串等式、抛体不写画面', () => {
  const base = { stem: '竖直上抛和平抛', params: { g: [10, 'm/s²', ''], h: [2, 'm', ''], v0: [6, 'm/s', ''] } };
  const P = { ...base, scene: { script: { mode: 'ode', state: { y: 0, v: 'v0' }, equations: { 'dy/dt': 'v', 'dv/dt': '-g' }, events: [{ name: '最高点', when: 'v<=0', guard: 'y>0' }], readouts: { E: 'v^2/2+g*y' }, duration: 1 } }, asks: [{ id: '1', text: '高度', at: { event: 'mark', name: '最高点' }, expr: 'val(y)', answer: 1.8 }, { id: '2', text: '能量', at: { event: 'end' }, expr: 'val(E)', answer: 18 }] };
  assert.ok(good(P, 0).asks.every((a) => a.answerMatch === true && a.source === 'custom'));   // 按自写方程算出来的，不算引擎核验，但和答案一致就能用
  good({ ...base, scene: { ode: { state: { x: 0, y: 'h', vx: 'v0', vy: 0 }, rates: ['dx/dt = vx', 'dy/dt = vy', 'dvx/dt = 0', 'dvy/dt = -g'], events: { 落地: 'y' }, duration: 1 } }, asks: [{ id: '1', text: '射程', at: { event: 'mark', name: '落地' }, expr: 'val(x)', answer: 6 * Math.sqrt(.4) }] }, 0);
});
test('电路：接点只有名字、元件用英文全称、解答编号带括号', () => {
  const S = good({ stem: '串并联电路', params: { E: [6, 'V', ''], r: [1, 'Ω', ''], R1: [2, 'Ω', ''], R2: [6, 'Ω', ''], R3: [3, 'Ω', ''] }, scene: { circuit: { nodes: ['p', 'n', 'm'], elements: [{ id: '电源', type: 'voltage_source', nodes: ['p', 'n'], voltage: 'E', internal: 'r' }, { id: 'R1', type: 'resistor', nodes: ['p', 'm'], resistance: 'R1' }, { id: 'R2', type: 'resistor', nodes: ['m', 'n'], R: 'R2' }, { id: 'R3', type: 'resistor', nodes: ['m', 'n'], R: 'R3' }] } },
    asks: [{ id: '1', text: '总电流', at: { event: 'end' }, expr: 'I(电源)', answer: 1.2 }, { id: '2', text: 'R3 的电压', at: { event: 'end' }, expr: 'U(R3)', answer: 2.4 }], solution: { '（1）': [{ say: '先算并联' }], '第2问': [{ say: '再算分压' }] } });
  assert.equal(S.asks[1].steps?.length, 1);
});
test('两个试探电荷同时在电场里运动', () => {
  good({ stem: '匀强电场中的两个电荷', params: { E: [100, 'V/m', ''], q: [.01, 'C', ''], m: [.1, 'kg', ''] }, scene: { electro: { uniform: [0, 'E'], movers: [{ id: 'a', q: 'q', m: 'm', at: [0, 0], v: [1, 0] }, { id: 'b', q: 'q', m: 'm', at: [0, 0], v: [3, 0] }], duration: 2 } }, asks: [{ id: '1', text: 'b 升到 5 m', at: { event: 'when', expr: 'val(y_b)-5', dir: 1 }, expr: 'val(x_b)', answer: 3 }, { id: '2', text: 'a 升到 1.234 m', at: { event: 'when', expr: 'val(y_a)-1.234', dir: 1 }, expr: 'val(x_a)', answer: Math.sqrt(2 * 1.234 / 10) }] });
});
test('气体状态图：只给体积的一段走等温线、绝热线，循环回到原状态', () => {
  const S = good({ stem: '理想气体循环', params: { pA: [1e5, 'Pa', ''], VA: [1e-3, 'm^3', ''], TA: [300, 'K', ''] }, scene: { gas: { chambers: [{ id: '气体', p: 'pA', V: 'VA', T: 'TA', Cv: 1.5 }], steps: [{ label: 'B', line: { chamber: '气体', V: '3*VA' } }, { label: 'C', line: { chamber: '气体', V: 'VA', p: 'pA/3' } }, { label: 'A', line: { chamber: '气体', V: 'VA', p: 'pA' } }, { label: 'D', adiabatic: ['气体'], line: { chamber: '气体', V: '2*VA' } }] } },
    asks: [{ id: '1', text: 'B 压强', at: { event: 'mark', name: 'B' }, expr: 'val(p_气体)', answer: 'pA/3' }, { id: '2', text: '等温过程做功', at: { event: 'mark', name: 'B' }, expr: 'val(W_气体)', answer: 'pA*VA*ln(3)' }, { id: '3', text: '循环内能不变', at: { event: 'mark', name: 'A' }, expr: 'val(dU_气体)', answer: 0 }, { id: '4', text: '绝热后温度', at: { event: 'mark', name: 'D' }, expr: 'val(T_气体)', answer: 'TA*2^(-2/3)' }] });
  assert.ok(S.sim);
});
test('一问换了条件（with）：前面反解出的折射率接着用，不拿新条件重新反解', () => {
  const P = (answer: string): Loose => ({ stem: '光从空气射入玻璃砖', params: { i: [60, '°', '入射角'], r0: [30, '°', '折射角'], d: [1, 'm', '厚'] }, unknowns: { n: { range: [1.01, 3] } }, conditions: [{ at: { event: 'end' }, expr: 'val(r1)', equals: 'r0' }],
    scene: { ode: { state: { x: 0 }, rates: { x: 1 }, readouts: { r1: 'deg(asin(sin(rad(i))/n))' }, duration: 1 } }, asks: [{ id: '1', text: '折射率', at: { event: 'end' }, expr: 'n', answer: 'sqrt(3)' }, { id: '2', text: '入射角改成 45°', with: { i: 45 }, at: { event: 'end' }, expr: 'val(r1)', answer }] });
  const S = solveProblem(extractJson(JSON.stringify(P('deg(asin(sin(rad(45))/sqrt(3)))'))) as Problem); assert.equal(S.asks[1].answerMatch, true, `算出 ${S.asks[1].value}`);
});
test('转折点很短、过程很长时也找得到时刻', () => {
  for (const tMax of [30, 5]) good({ stem: '小环从竖直大圆环顶端滑下', constants: { g: 10 }, params: { R: [3, 'm', ''], m: [2, 'kg', ''], v0: [.015, 'm/s', ''] }, scene: { surfaces: [{ id: '环', kind: 'arc', center: [0, 0], radius: 'R', start: 90, end: -90, turn: 'cw', side: 'tube' }], bodies: [{ id: '小环', kind: 'ball', m: 'm', on: '环', at: 0, v: 'v0' }], tMax, until: { event: 'leave', body: '小环' } }, asks: [{ id: '1', text: '弹力为零时的动能', at: { event: 'when', expr: 'N(小环)', dir: 1 }, expr: 'KE(小环)', answer: 'm*g*R/3+m*v0^2/2' }] });
  for (const duration of [30, 3]) good({ stem: '导体棒受恒力', params: { B: [1.5, 'T', ''], L: [3, 'm', ''], R: [6, 'Ω', ''], m: [3, 'kg', ''], v0: [10, 'm/s', ''] }, scene: { induction: { kind: 'rails', L: 'L', B: 'B', rods: [{ id: '棒', m: 'm', x: 0, v: 0, F: 'B^2*L^2*v0/R' }], branches: [{ R: 'R' }], duration } }, asks: [{ id: '1', text: '功率一半时的速度', at: { event: 'when', expr: 'val(Pext)-2*val(P_b1)', dir: -1 }, expr: 'val(v_棒)', answer: 'v0/2' }] });
});

test('答案写成约数：差得不多不判错也不算核验；差得多的照样判错', () => {
  const P = (answer: number) => solveProblem(extractJson(JSON.stringify(fall({ asks: [{ id: '1', text: '射程', at: { event: 'land', body: 'A' }, expr: 'x(A)', answer }] }))) as Problem);
  const close = P(3.8), wrong = P(3.9); assert.notEqual(close.asks[0].answerMatch, false); assert.equal(resultRepair(close), '');
  assert.equal(wrong.asks[0].answerMatch, false); assert.equal(wrong.asks[0].verified, false); assert.match(resultRepair(wrong), /引擎按你写的场景算出/);
});
test('个别小问读不懂：先跳过它，别的照常核验；跳过的小问不显示成核验过', () => {
  const P = fall({ asks: [{ id: '1', text: '射程', at: { event: 'land', body: 'A' }, expr: 'x(A)', answer: 6 * Math.sqrt(.4) }, { id: '2', text: '读不懂的一问', at: { event: 'explode', body: 'A' }, expr: 'v(A)', answer: 3 }] });
  const Q = extractJson(JSON.stringify(P)) as Problem; assert.ok(validate(Q).length); const R = salvage(Q)!; assert.ok(R); assert.equal(droppedOf(R).length, 1);
  const S = solveProblem(R); assert.equal(S.asks[0].verified, true); assert.equal(S.asks[1].verified, false); assert.equal(resultRepair(S, droppedOf(R)), ''); assert.match(optionalRepair(S, droppedOf(R)), /读不懂，先跳过了/);
});
test('有小问核验过时，算不出的小问和对不上的步骤不挡住整题；一问都没核验时要改', () => {
  for (const expr of ['speedOf(A)', 'v(B)', 'v(A)*zeta', 'A 的速度']) { const S = solveProblem(extractJson(JSON.stringify(fall({ asks: [(fall().asks as Loose[])[0], { id: '2', text: '读不出', at: { event: 'land', body: 'A' }, expr, answer: 1 }] }))) as Problem); assert.equal(S.asks[1].source, 'unavailable', expr); assert.equal(resultRepair(S), '', expr); }
  const missing = { id: '2', text: '没发生的时刻', at: { event: 'land', body: 'A', n: 2 }, expr: 'v(A)', answer: 1 };
  const with1 = solveProblem(extractJson(JSON.stringify(fall({ asks: [(fall().asks as Loose[])[0], missing] }))) as Problem); assert.equal(resultRepair(with1), ''); assert.ok(optionalRepair(with1));
  const alone = solveProblem(extractJson(JSON.stringify(fall({ asks: [missing] }))) as Problem); assert.match(resultRepair(alone), /事件没有发生/);
});
test('答案、选项和引擎对不上：不管别的小问对不对，都要改，也不显示成核验过', () => {
  const S = solveProblem(extractJson(JSON.stringify(fall({ asks: [(fall().asks as Loose[])[0], { id: '2', text: '落地速率', at: { event: 'land', body: 'A' }, expr: 'v(A)', answer: 5 }] }))) as Problem); assert.equal(S.asks[1].verified, false); assert.match(resultRepair(S), /第 \(2\) 问/);
  const O = solveProblem(extractJson(JSON.stringify(fall({ asks: [{ id: 'A', text: '射程大于 5 m', at: { event: 'land', body: 'A' }, expr: 'x(A)', option: { label: 'A', text: '射程大于 5 m', correct: true, claim: 'x(A)>5' } }] }))) as Problem); assert.equal(O.asks[0].claimOk, false); assert.ok(resultRepair(O));
});
test('判断式里写明的门槛照写的算；本来是 0 的量只剩计算误差时按写的容差；明显不同的小量不会被放宽成相等', () => {
  const env = (o: Record<string, number>) => ({ vars: o }), is = (e: string, o: Record<string, number>, amp?: (x: string) => number) => evaluateBoolean(e, env(o), amp);
  assert.equal(is('abs(a-b)<1e-6', { a: 1.4, b: 1.4 }), true); assert.equal(is('abs(a-b)>=1e-6', { a: 1.4, b: 1.4 }), false); assert.equal(is('abs(a-b)>=1e-6', { a: 1.4, b: 1.41 }), true);
  assert.equal(is('a-b>=2', { a: 1002, b: 1000.0000001 }), true, '相减后只差计算误差，仍算到了 2'); assert.equal(is('a-b>0', { a: 1000.0000001, b: 1000 }), false);
  const field = (x: string) => /Ey/.test(x) ? 10 : 0;   // 场强只有竖直分量，水平分量只剩误差
  const val = (o: Record<string, number>) => ({ vars: {}, fns: { val: (n: string) => o[n] } }) as unknown as Parameters<typeof evaluateBoolean>[1];
  assert.equal(evaluateBoolean('approx(val(Ex_c),val(Ex_d),1e-6,1e-8)', val({ Ex_c: 1e-16, Ex_d: -3e-17 }), field), true);
  assert.equal(is('approx(a,b,1e-6,1e-6)', { a: 5e-7, b: 6.5e-7 }), false, '500 nm 和 650 nm 不相等，哪怕容差写成 1e-6');
});
test('气体：热容写成 nR 的倍数照用，写成 J/(mol·K) 才换算；封闭容器没写压强按大气压强起步，写了一段就从那段推', () => {
  const gas = (g: Loose, asks: Loose[]) => ({ stem: '汽缸里的气体', constants: { g: 10 }, params: { T0: [300, 'K', '初温'] }, scene: { surfaces: [], bodies: [], gas: { A: .01, patm: 1e5, ...g } }, asks });
  const heat = (Cv: number) => good(gas({ chambers: [{ id: '气', L: .2, T: 'T0', Cv }], pistons: [{ id: '活塞', m: 0 }], steps: [{ label: '加热', duration: 1, T: { 气: 'T0*(1+u/5)' } }] }, [{ id: '1', text: '吸热', at: { event: 'mark', name: '加热' }, expr: 'val(Q_气)', answer: 200 * .2 * ((Cv > 20 ? Cv / 8.314 : Cv) + 1) }]));
  heat(2.5); heat(14.28); heat(20.8);
  const end = { event: 'mark', name: '升温' }, sealed = (p?: number) => good(gas({ chambers: [{ id: '气', L: .2, T: 'T0', ...(p ? { p } : {}) }], steps: [{ label: '升温', duration: 1, T: { 气: 'T0*(1+u)' } }] }, [{ id: '1', text: '末压强', at: end, expr: 'val(p_气)', answer: 2 * (p ?? 1e5) }]));
  sealed(); sealed(3e5);
  good(gas({ open: false, total: .41, chambers: [{ id: '下', L: .2, T: 'T0', p: 2e5 }, { id: '上', L: .2, T: 'T0' }], pistons: [{ id: '活塞', m: 20, len: .01 }], steps: [{ label: '静置', duration: 1 }] }, [{ id: '1', text: '上面气体的压强', at: { event: 'mark', name: '静置' }, expr: 'val(p_上)', answer: 1.8e5 }]));
});
test('气体：“刚好到顶”取条件开始成立的那个温度；两个平方加起来等于 0 拆成两个条件；自己的 T0 不被换掉；活塞从贴着缸底开始也能算', () => {
  const gas = (g: Loose, asks: Loose[], more: Loose = {}) => ({ stem: '汽缸里的气体', constants: { g: 10 }, params: { T0: [300, 'K', '室温'], p0: [1e5, 'Pa', '大气压强'], S: [.01, 'm²', '截面积'] }, scene: { surfaces: [], bodies: [], gas: { patm: 'p0', ...g } }, asks, ...more });
  // 活塞重 0.5p₀S，下面气体高 0.2 m，上面有 0.1 m 才到顶：等压升温到 1.5T₀ 刚好到顶
  const lid = (eq: string) => good(gas({ A: 'S', chambers: [{ id: '气', L: .2, T: 'T0' }], pistons: [{ id: '活塞', m: '0.5*p0*S/g', stops: [0, .3] }], steps: [{ label: '升温', duration: 2, T: { 气: 'T0+(T1-T0)*u' } }] }, [{ id: '1', text: '刚好到顶时的温度', at: { event: 'end' }, expr: 'val(T_气)', answer: '1.5*T0', unknowns: { T1: { range: ['T0', '3*T0'] } }, conditions: [{ at: { event: 'end' }, eq }] }]));
  lid('val(L_气)-0.3'); lid('(val(L_气)-0.3)^2+(val(p_气)-1.5*p0)^2');
  // 第二步从 450 K 开始，式子里的 T0 仍是题目给的 300 K
  good(gas({ A: 'S', chambers: [{ id: '气', L: .2, T: '1.5*T0' }], pistons: [{ id: '活塞', m: 0 }], steps: [{ label: '降温', duration: 1, T: { 气: '1.5*T0+(T0-1.5*T0)*u' } }] }, [{ id: '1', text: '末温', at: { event: 'end' }, expr: 'val(T_气)', answer: 'T0' }]));
  // 上面的气缸开始时体积是 0：打开阀门，旁边 p₀/3 的气体流过来把活塞压下去
  good(gas({ chambers: [{ id: '下', p: 'p0', V: 3.5, T: 'T0' }, { id: '左上', p: 0, V: 0, T: 'T0' }, { id: '右上', p: 'p0/3', V: .5, T: 'T0' }], pistons: [{ id: '左', A: 'S', of: '下', to: '左上', out: 'up', m: 'p0*S/g', stops: [-200, 0] }, { id: '右', A: 'S', of: '下', to: '右上', out: 'up', m: '2*p0*S/(3*g)', stops: [-150, 50] }], valves: [{ from: '右上', to: '左上', dp: 0 }], steps: [{ label: '开阀', duration: 4 }] }, [{ id: '1', text: '左上气体的体积', at: { event: 'end' }, expr: 'val(V_左上)', answer: 1 }]));
});
test('气体：外力按活塞名分别写，力的式子里能用活塞的位置（弹簧连着活塞）', () => {
  // 封闭缸里的隔板连着弹簧：右边抽走一半气体，隔板移到 0.6 m 处平衡。p₀S(1/0.6-0.5/(2-0.6)... 直接按平衡式核对
  const S = good({ stem: '隔板连着弹簧', constants: {}, params: { p0: [1e5, 'Pa', ''], S: [.01, 'm²', ''], l: [1, 'm', ''], T0: [300, 'K', ''], k: [500, 'N/m', '劲度系数'] }, scene: { surfaces: [], bodies: [], gas: { A: 'S', patm: 'p0', angle: 0, open: false, total: '2*l', chambers: [{ id: 'A', p: 'p0', L: 'l', T: 'T0' }, { id: 'B', p: 'p0', L: 'l', T: 'T0' }], pistons: [{ id: '隔板', m: 0 }], steps: [{ label: '抽气', duration: 3, add: { B: '-0.5*p0*S*l/T0' }, force: { 隔板: '-k*(val(x_隔板)-l)' } }] } },
    asks: [{ id: '1', text: '隔板两边压力之差等于弹簧的力', at: { event: 'end' }, expr: '(val(p_A)-val(p_B))*S/(k*(val(x_隔板)-l))', answer: 1 }] });
  assert.ok(S.sim.end.vals!['x_隔板'] > 1.1);
  assert.throws(() => solveProblem(extractJson(JSON.stringify({ stem: '写错活塞名', constants: {}, params: {}, scene: { surfaces: [], bodies: [], gas: { A: .01, patm: 1e5, chambers: [{ id: '气', L: .2, T: 300 }], pistons: [{ id: '活塞', m: 0 }], steps: [{ label: '压', duration: 1, force: { 塞子: 10 } }] } }, asks: [{ id: '1', text: '压强', at: { event: 'end' }, expr: 'val(p_气)', answer: 1e5 }] })) as Problem), /塞子.*活塞/);
});
test('能级题只写了入射光、没写金属：光照射原子，能量正好等于能级差才吸收；选项里的“约为”四舍五入后一致就算成立', () => {
  const atom = (nu: number) => ({ stem: '一束光照射处于基态的原子', constants: {}, params: { nu: [nu, 'Hz', '频率'] }, scene: { surfaces: [], bodies: [], atom: { levels: [0, 8.11], light: { nu: 'nu' }, duration: 2 } } });
  good({ ...atom(1.96e15), asks: [{ id: '1', text: '能不能吸收', at: { event: 'end' }, expr: 'val(absorb)', answer: 1 }] }); good({ ...atom(2.3e15), asks: [{ id: '1', text: '能不能吸收', at: { event: 'end' }, expr: 'val(absorb)', answer: 0 }] });
  const wave = (text: string, claim: string, correct = true) => { const S = solveProblem(extractJson(JSON.stringify({ ...atom(1.96e15), asks: [{ id: 'A', text, option: { label: 'A', text, correct, claim } }] })) as Problem); return S.asks[0].claimOk; };   // 波长 1.53×10⁻⁷ m
  assert.equal(wave('波长约为 1.5×10⁻⁷ m', 'approx(val(lambda_21),1.5e-7,0.01,0)'), true); assert.equal(wave('波长约为 1.6×10⁻⁷ m', 'approx(val(lambda_21),1.6e-7,0.01,0)'), false); assert.equal(wave('波长约为 1.6×10⁻⁷ m', 'approx(val(lambda_21),1.6e-7,0.01,0)', false), true);
});
test('自写方程：画图写错的那一项跳过、计算照常；线段写成四个数也认；式子里直接用状态名；常量用到了已知量', () => {
  const ode = (draw: unknown[]): Loose => ({ stem: '匀速运动', constants: { half: 'L/2' }, params: { L: [2, 'm', '长'], v0: [4, 'm/s', '速度'] }, scene: { surfaces: [], bodies: [], ode: { state: { x: 0 }, rates: { x: 'v0' }, duration: 1, draw } }, asks: [{ id: '1', text: '到一半用的时间', times: { a: { event: 'when', expr: 'x-half' } }, expr: 'a', answer: .25 }] });
  good(ode([{ line: [0, 0, 'L', 0] }, { point: ['x', 0] }]), 0);
  const bad = extractJson(JSON.stringify(ode([{ line: [[0, 0], ['L', 'height']] }, { point: ['x', 0] }]))) as Problem; assert.match(validate(bad).join(), /第 1 项画不出来/);
  const Q = salvage(bad)!; assert.ok(Q); assert.match(droppedOf(Q).join(), /画不出来/); assert.equal((Q.scene.ode as { draw: unknown[] }).draw.length, 1); assert.ok(Math.abs(solveProblem(Q).asks[0].value - .25) < 1e-6);
});
test('导轨棒的安培力：选项拿它和 0 比正负时，按带方向的力算（沿 x 正方向为正）', () => {
  const rail = (label: string, claim: string, correct: boolean) => ({ id: label, text: label, at: { event: 'time', t: .5 }, option: { label, text: label, correct, claim } });
  const S = solveProblem(extractJson(JSON.stringify({ stem: '导体棒向右匀速运动', constants: {}, params: { B: [1.5, 'T', ''], d: [.5, 'm', ''], v: [4, 'm/s', ''], R: [2, 'Ω', ''] }, scene: { surfaces: [], bodies: [], induction: { kind: 'rails', L: 'd', B: '-B', rods: [{ id: 'ab', m: .2, r: 0, x: 1, v: 'v', drive: 'v' }], branches: [{ R: 'R' }], duration: 2 } },
    asks: [rail('A', 'approx(abs(val(F_ab)),B^2*d^2*v/R,1e-3,0) && val(F_ab)<0', true), rail('B', 'approx(abs(val(F_ab)),B^2*d^2*v/R,1e-3,0) && val(F_ab)>0', false)] })) as Problem);
  assert.deepEqual(S.asks.map((a) => a.claimOk), [true, true]);
});
test('哪个字段写错了类型都给得出能看懂的提示，不冒出 JS 的原始报错', () => {
  const RAW = /Cannot (read|set|use|convert|create|destructure)|is not (a function|iterable|defined|an object)|"undefined"|Maximum call/, bad = new Map<string, string>(); let tried = 0;
  const spots = function* (o: unknown, path: string[]): Generator<[Loose, string, string]> { if (!o || typeof o !== 'object' || path.length > 6) return; for (const k of Object.keys(o)) { const p = [...path, Array.isArray(o) ? '*' : k]; yield [o as Loose, k, p.join('.')]; yield* spots((o as Loose)[k], p); } };
  for (const name of ['带电粒子', '电路', '热学', '电磁感应', '光学']) {
    const src = readFileSync(new URL(`../prompt/例/${name}.json`, import.meta.url), 'utf8'), seen = new Set<string>(), all = [...spots(JSON.parse(src), [])];
    all.forEach(([, , where], i) => {
      if (seen.has(where)) return; seen.add(where);
      for (const wrong of [null, 5, 'x', [null]]) {
        const P = JSON.parse(src) as Loose; let j = 0; for (const [o, k] of spots(P, [])) if (j++ === i) { o[k] = wrong; break; }
        tried++; let said = ''; try { said = validate(extractJson(JSON.stringify(P)) as Problem, false).join('\n'); } catch (e) { said = (e as Error).message; if (!/[\u4e00-\u9fff]/.test(said)) bad.set(`${name} ${where} = ${JSON.stringify(wrong)}`, said); }
        if (RAW.test(said)) bad.set(`${name} ${where} = ${JSON.stringify(wrong)}`, said.split('\n').find((l) => RAW.test(l))!);
      }
    });
  }
  assert.ok(tried > 500); assert.deepEqual([...bad].slice(0, 5), []);
});
test('力的式子里的 v：题目声明了已知量 v 就是它，没声明才是物体当时的速率', () => {
  const run = (params: Loose, F: string, answer: string) => good({ stem: '物块在光滑水平面上受力', constants: {}, params: { m: [2, 'kg', ''], ...params }, scene: { surfaces: [{ id: '地', kind: 'ground', y: 0 }], bodies: [{ id: 'A', m: 'm', on: '地', v: 0 }], forces: [{ on: 'A', F: [F, 0] }], until: { event: 'time', t: 1 }, tMax: 3 }, asks: [{ id: '1', text: '1 s 末的速度', at: { event: 'time', t: 1 }, expr: 'v(A)', answer }] });
  run({ v: [5, 'm/s', '最大速度'] }, 'm*v/2', 'v/2'); run({ k: [1, '', ''] }, '4-k*v', '4*(1-exp(-0.5))');
});
test('一列很多节车厢用绳连着：一起动的合成一串来判断，不会因为组合太多算不出', () => {
  const n = 20, bodies = Array.from({ length: n }, (_, i) => ({ id: `车${i + 1}`, m: 'm', on: '轨', x: -i, v: 0 }));
  good({ stem: '列车匀加速', constants: {}, params: { m: [1, 'kg', ''], f: [2, 'N', '每节阻力'], F: [100, 'N', '牵引力'] }, scene: { surfaces: [{ id: '轨', kind: 'ground', y: 0 }], bodies, ropes: bodies.slice(1).map((b, i) => ({ id: `绳${i + 1}`, between: [bodies[i].id, b.id] })), resistance: bodies.map((b) => ({ on: b.id, magnitude: 'f' })), forces: [{ on: '车1', F: ['F', 0] }], tMax: .5 },
    asks: [{ id: '1', text: '最后两节之间的拉力', at: { event: 'time', t: .2 }, expr: `T(绳${n - 1})`, answer: `F/${n}` }, { id: '2', text: '加速度', at: { event: 'time', t: .2 }, expr: 'a(车1)', answer: `(F-${n}*f)/(${n}*m)` }] });
});
test('用不到的字段写成 null，就当没写', () => {
  good({ stem: '物块在光滑水平面上受恒力', constants: null, params: { m: [2, 'kg', ''], F: [6, 'N', ''] }, unsupported: null, scene: { surfaces: [{ id: '地', kind: 'ground', y: 0 }], bodies: [{ id: 'A', m: 'm', on: '地', v: 0, L: null }], forces: [{ on: 'A', F: ['F', 0], until: null }], springs: null, tMax: 3 },
    asks: [{ id: '1', text: '2 s 末的速度', at: { event: 'time', t: 2 }, times: null, option: null, scene: null, expr: 'v(A)', answer: '2*F/m' }], solution: { 1: [{ say: '匀加速', tex: null, at: null, check: null }] } });
});
test('图甲、图乙两个互不相连的电路放在一个场景里，各算各的；多画一个没接元件的点也不影响', () => {
  const one = (k: string, y: number) => [{ id: `电源${k}`, kind: 'battery', a: `${k}1`, b: `${k}3`, E: 'E', r: 'r' }, { id: `开关${k}`, kind: 'switch', a: `${k}3`, b: `${k}2`, on: 1 }, { id: `R${k}`, kind: 'R', a: `${k}1`, b: `${k}2`, R: k === '甲' ? 'R' : '2*R' }];
  good({ stem: '两个电路', constants: {}, params: { E: [3, 'V', ''], r: [1, 'Ω', ''], R: [5, 'Ω', ''] }, scene: { surfaces: [], bodies: [], circuit: { duration: 1, nodes: { 甲1: [0, 0], 甲2: [4, 0], 甲3: [2, -2], 乙1: [6, 0], 乙2: [10, 0], 乙3: [8, -2], 标注点: [5, 3] }, elements: [...one('甲', 0), ...one('乙', 1)] } },
    asks: [{ id: '1', text: '甲的电流', at: { event: 'start' }, expr: 'I(R甲)', answer: 'E/(R+r)' }, { id: '2', text: '乙的路端电压', at: { event: 'start' }, expr: 'U(R乙)', answer: '2*R*E/(2*R+r)' }] });
});
test('没见过的电路元件说清该怎么写，不会悄悄当成导线', () => {
  const said = (kind: string) => validate(extractJson(JSON.stringify({ stem: '电路', constants: {}, params: { E: [3, 'V', ''] }, scene: { surfaces: [], bodies: [], circuit: { duration: 1, nodes: { a: [0, 0], b: [4, 0], c: [4, -2] }, elements: [{ id: '电源', kind: 'battery', a: 'a', b: 'c', E: 'E', r: 1 }, { id: 'R1', kind: 'R', a: 'a', b: 'b', R: 5 }, { id: 'X', kind, a: 'b', b: 'c' }] } }, asks: [{ id: '1', text: '电流', at: { event: 'start' }, expr: 'I(R1)', answer: 'E/6' }] })) as Problem).join('\n');
  assert.match(said('spdt'), /两个 switch/); assert.match(said('motor'), /反电动势/); assert.match(said('二极管'), /导通写 wire/); assert.match(said('magnetron'), /不认识，能用的有/); assert.equal(said('导线'), '');
});
test('方程、电路写到了 scene 外面，放回去照常算', () => {
  good({ stem: '竖直上抛', constants: { g: 10 }, params: { v0: [20, 'm/s', ''] }, scene: { surfaces: [], bodies: [] }, ode: { state: { y: 0, v: 'v0' }, rates: { y: 'v', v: '-g' }, events: [{ name: '最高点', when: 'v', dir: -1 }], duration: 5 }, asks: [{ id: '1', text: '上升的高度', at: { event: 'mark', name: '最高点' }, expr: 'val(y)', answer: 'v0^2/(2*g)' }] }, 0);
});
test('第二组数里用同组的量写式子，直接算出来', () => {
  const P = extractJson(JSON.stringify({ constants: { G: 1 }, params: { M: [8, 'kg', '数值任取'], R: [4, 'm', '数值任取'], v: ['sqrt(G*M/R)', 'm/s', ''] }, samples: [{ M: 10, R: 5, v: 'sqrt(G*M/R)' }], scene: { surfaces: [], bodies: [] }, asks: [] })) as Problem;
  assert.equal((P.samples as Record<string, number>[])[0].v, Math.sqrt(2));
});
test('挡板小孔写成坐标也认得：粒子从孔里穿过去', () => {
  for (const hole of [[1.8, 2.2], [9.8, 10.2]]) good({ stem: '粒子穿过小孔', constants: {}, params: { v0: [2, 'm/s', ''] }, scene: { surfaces: [], bodies: [], particle: { fields: [], particles: [{ id: 'a', q: 1, m: 1, pos: [10, 1, 0], vel: [0, '-v0', 0] }], walls: [{ id: '板', from: [8, 0], to: [12, 0], reflect: true, hole }], duration: 2 } }, asks: [{ id: '1', text: '2 s 末的位置', at: { event: 'end' }, expr: 'val(y_a)', answer: '1-2*v0' }] });
});
test('方程里的摩擦力在共速时换向：共速这一刻要记下来，只记一次', () => {
  const same = 'if(vA-vB<0,-1,if(vA-vB>0,1,0))', P = { stem: '木板和物块', constants: {}, params: { f: [2, 'N', ''], m: [1, 'kg', ''], v0: [6, 'm/s', ''] }, scene: { surfaces: [], bodies: [], ode: { state: { vA: 'v0', vB: 0, x: 0 }, rates: { vA: `-f/m*${same}`, vB: `f/m*${same}`, x: 'vA-vB' }, events: [{ name: '共速', when: 'vA-vB', dir: -1 }], duration: 4 } }, asks: [{ id: '1', text: '共速时刻', at: { event: 'mark', name: '共速' }, expr: 't', answer: 'v0*m/(2*f)' }, { id: '2', text: '相对滑动的距离', at: { event: 'mark', name: '共速' }, expr: 'val(x)', answer: 'm*v0^2/(4*f)' }] };
  good(P, 0); assert.equal(solveProblem(P as unknown as Problem).sim.events.filter((e) => e.b === '共速').length, 1);
});
test('画图的数组少写一个数就收了括号，还有没加引号的式子：照样读得出来', () => {
  const text = '{"stem":"摆","params":{},"scene":{"ode":{"draw":[{"circle":[-0.5+L*sin(th),-L*cos(th)],0.06},{"point":[0,0]},{"circle":[1,2],"r0/2"},{"rect":[0,0,1],1,"fill":"x"}]}},"asks":[]}';
  const draw = (extractJson(text) as { scene: { ode: { draw: Record<string, unknown>[] } } }).scene.ode.draw;
  assert.deepEqual(draw.slice(0, 4), [{ circle: ['-0.5+L*sin(th)', '-L*cos(th)', 0.06] }, { point: [0, 0] }, { circle: [1, 2, 'r0/2'] }, { rect: [0, 0, 1, 1], fill: 'x' }]);
});
test('绝热过程吸收的热量正好是 0，做的功正好等于内能的变化', () => {
  for (const pistons of [[{ id: 'P', A: 'S', of: 'A', out: 'up', m: 0 }], [{ id: 'P', m: 0 }]]) {   // 两种活塞写法
    const gas = { A: 'S', patm: 'p0', chambers: [{ id: 'A', p: 'p0', V: 'V0', T: 300, Cv: 1.5 }], pistons, steps: [{ label: '加沙', duration: 3, force: { P: '-m*g*u' }, adiabatic: ['A'] }] };
    good({ stem: '绝热压缩', constants: { g: 10 }, params: { p0: [1e5, 'Pa', ''], V0: [2e-3, 'm^3', ''], S: [1e-2, 'm^2', ''], m: [20, 'kg', ''] }, scene: { surfaces: [], bodies: [], gas }, asks: [{ id: '1', text: '吸收的热量', at: { event: 'end' }, expr: 'val(Q_A)', answer: 0 }, { id: '2', text: '气体做的功与内能变化之和', at: { event: 'end' }, expr: 'val(W_A)+val(dU_A)', answer: 0 }] });
  }
});
test('“第一次到最低点”“第二次到最低点”判断式写得一样：按先后各记一次；同一时刻的两个名字照旧一起记', () => {
  const P = { stem: '弹簧振子', constants: {}, params: { A: [2, 'm', ''], w: ['2*pi', 'rad/s', ''] }, scene: { surfaces: [], bodies: [], ode: { state: { x: 'A', v: 0 }, rates: { x: 'v', v: '-w^2*x' }, events: [{ name: '第一次到最左', when: 'v', dir: 1, once: true }, { name: '第二次到最左', when: 'v', dir: 1, once: true }, { name: '到最左端', when: 'v', dir: 1, once: true }], duration: 3 } }, asks: [{ id: '1', text: '第一次', at: { event: 'mark', name: '第一次到最左' }, expr: 't', answer: 'pi/w' }, { id: '2', text: '第二次', at: { event: 'mark', name: '第二次到最左' }, expr: 't', answer: '3*pi/w' }, { id: '3', text: '同一时刻的另一个名字', at: { event: 'mark', name: '到最左端' }, expr: 't', answer: 'pi/w' }] };
  good(P, 0);
});
const EMPTY = { surfaces: [], bodies: [] }, solved = (P: Loose) => { const Q = extractJson(JSON.stringify(P)) as Problem; assert.deepEqual(validate(Q), []); return solveProblem(Q); };
test('远距离输电：降压变压器写课本上的 n3、n4 也认；少写匝数时说清是哪个变压器', () => {
  const grid = (last: Loose): Loose => ({ stem: '远距离输电', constants: {}, params: { U1: [250, 'V', ''], R: [8, 'Ω', ''] }, scene: { ...EMPTY, ac: { source: { U: 'U1', f: 50 }, chain: [{ kind: 'T', id: '升压', n1: 1, n2: 16 }, { kind: 'R', id: '线路', R: 'R' }, { kind: 'T', id: '降压', ...last }, { kind: 'load', id: '用户', R: 2 }], duration: .06 } },
    asks: [{ id: '1', text: '线路电流', at: { event: 'end' }, expr: 'val(I_线路)', answer: 4000 / 808 }, { id: '2', text: '用户电压', at: { event: 'end' }, expr: 'val(U2_降压)', answer: 4000 / 808 * 20 * 2 }] });
  good(grid({ n3: 20, n4: 1 })); good(grid({ n1: 20, n2: 1 }));
  assert.match(validate(extractJson(JSON.stringify(grid({ n4: 1 }))) as Problem).join(), /「降压」 是变压器，要写匝数 n1/);
});
test('带电粒子正碰：在两者最靠近的那一刻碰，不会提前；整个过程多长都一样', () => {
  // 甲转半圈到 O 时和静止在 O 的乙相碰（质量相等，交换速度）
  for (const turns of [1, 8]) good({ stem: '甲沿半圆到 O 点，和静止在 O 的不带电的乙正碰', constants: {}, params: { B: [.5, 'T', ''], v0: [2, 'm/s', ''], q: [1, 'C', ''], m: [1, 'kg', ''] }, scene: { ...EMPTY, particle: { fields: [{ id: '磁场', kind: 'B', B: '-B' }], particles: [{ id: '甲', q: 'q', m: 'm', pos: ['2*m*v0/(q*B)', 0, 0], vel: [0, 'v0', 0] }, { id: '乙', q: 0, m: 'm', pos: [0, 0, 0], vel: [0, 0, 0] }], collisions: [{ bodies: ['甲', '乙'], e: 1 }], duration: `${turns}*2*pi*m/(q*B)` } },
    asks: [{ id: '1', text: '相碰的时刻', times: { x: { event: 'mark', name: '甲乙相碰' } }, expr: 'x', answer: 'pi*m/(q*B)' }, { id: '2', text: '碰前甲的速度', at: { event: 'mark', name: '甲乙相碰', phase: 'before' }, expr: 'val(v_甲)', answer: 'v0' }, { id: '3', text: '碰后甲的速度', at: { event: 'mark', name: '甲乙相碰', phase: 'after' }, expr: 'val(v_甲)', answer: 0 }, { id: '4', text: '碰后乙的速度', at: { event: 'mark', name: '甲乙相碰', phase: 'after' }, expr: 'val(v_乙)', answer: 'v0' }] });
});
test('“碰前”“碰后”各读各的：反弹的挡板、自写方程里的突变、拨动开关', () => {
  const at = (name: string, phase: string): Loose => ({ event: 'mark', name, phase });
  good({ stem: '粒子撞板反弹', constants: {}, params: { v0: [2, 'm/s', ''] }, scene: { ...EMPTY, particle: { fields: [], particles: [{ id: 'A', q: 0, m: 1, pos: [0, 0], vel: ['v0', 0] }], walls: [{ id: '板', from: [1, -1], to: [1, 1], reflect: true, e: .5 }], duration: 2 } }, asks: [{ id: '1', text: '碰前', at: at('A碰板', 'before'), expr: 'val(vx_A)', answer: 'v0' }, { id: '2', text: '碰后', at: at('A碰板', 'after'), expr: 'val(vx_A)', answer: '-v0/2' }] });
  good({ stem: '自写方程', constants: {}, params: { v0: [2, 'm/s', ''] }, scene: { ...EMPTY, ode: { state: { x: 0, v: 'v0' }, rates: { x: 'v', v: 0 }, duration: 3, events: [{ name: '碰', when: 'x-1', set: { v: '-v/2' }, once: true }] } }, asks: [{ id: '1', text: '碰前', at: at('碰', 'before'), expr: 'val(v)', answer: 'v0' }, { id: '2', text: '碰后', at: at('碰', 'after'), expr: 'val(v)', answer: '-v0/2' }] }, 0);
  good({ stem: '合上开关', constants: {}, params: { E: [6, 'V', ''] }, scene: { ...EMPTY, circuit: { duration: 4, nodes: { a: [0, 0], b: [0, 2], c: [2, 2], d: [2, 0] }, elements: [{ id: 'E', kind: 'battery', a: 'b', b: 'a', E: 'E', r: 1 }, { id: 'S', kind: 'switch', a: 'b', b: 'c', on: 't>=2' }, { id: 'R', kind: 'R', a: 'c', b: 'd', R: 2 }, { id: 'w', kind: 'wire', a: 'd', b: 'a' }] } }, asks: [{ id: '1', text: '合上前', at: { event: 'time', t: 2, phase: 'before' }, expr: 'abs(I(R))', answer: 0 }, { id: '2', text: '合上后', at: { event: 'time', t: 2, phase: 'after' }, expr: 'abs(I(R))', answer: 2 }] });
});
test('答案用读数的字母表示（Rx=Uc/Ic−Ud/Id）：用模拟出来的读数核对；和 expr 只是换了写法、或字母哪里都没给数时，不算核验也不算错', () => {
  const lab = (ask: Loose): Loose => ({ stem: '两次读数测电阻', constants: {}, params: { E: [6, 'V', ''], Rx: [5, 'Ω', ''], RA: [1, 'Ω', ''] }, scene: { ...EMPTY, circuit: { duration: 4, nodes: { a: [0, 0], b: [0, 2], c: [2, 2], d: [4, 2], e: [4, 0] }, elements: [{ id: '电源', kind: 'battery', a: 'b', b: 'a', E: 'E', r: 2 }, { id: 'Rx', kind: 'R', a: 'b', b: 'c', R: 'Rx' }, { id: 'A', kind: 'ammeter', a: 'c', b: 'd', R: 'RA' }, { id: 'R', kind: 'rheostat', a: 'd', b: 'e', R: 'if(t<2,4,8)' }, { id: 'w', kind: 'wire', a: 'e', b: 'a' }, { id: 'V', kind: 'voltmeter', a: 'b', b: 'd' }] } }, asks: [{ id: '1', text: '用 U、I 表示 Rx', at: { event: 'end' }, vals: { U: { at: { event: 'time', t: 1 }, expr: 'abs(U(V))' }, I: { at: { event: 'time', t: 1 }, expr: 'abs(I(A))' } }, ...ask }] });
  const one = (ask: Loose) => solved(lab(ask)).asks[0], right = one({ expr: 'Rx', answer: 'U/I-RA' }), wrong = one({ expr: 'Rx', answer: 'U/I' });
  assert.equal(right.verified, true); assert.equal(right.source, 'engine'); assert.equal(wrong.ok, false);
  for (const same of [{ expr: 'U/I-RA', answer: 'U/I-RA' }, { expr: 'U/I', answer: '(U*2)/(I*2)' }, { expr: 'Rx', answer: 'U2/I2' }]) { const a = one(same); assert.equal(a.error, undefined); assert.equal(a.verified, false, JSON.stringify(same)); assert.equal(a.answerMatch, null); }
});
test('AI 没有做题、只说了原因：把原因取出来；写了小问的照常检查', () => {
  assert.equal(declined('{"stem":"如图，","unsupported":"截图只有题干开头，缺少小问。","asks":[],"solution":{}}'), '截图只有题干开头，缺少小问');
  assert.equal(declined('抱歉，我没有看到您上传的图片，请重新发送。'), '抱歉，我没有看到您上传的图片，请重新发送');
  assert.equal(declined(JSON.stringify(fall())), undefined); assert.equal(declined(JSON.stringify({ ...fall(), unsupported: '引擎没有这个装置' })), undefined); assert.equal(declined('{"stem":"没有写原因","asks":[]}'), undefined); assert.equal(declined(''), undefined);
});
test('只是画面提示（keep）、预测题（predict）写错：拿掉它们，读数照常核对', () => {
  const ask = { id: '1', text: '1 s 末速度', at: { event: 'time', t: 1 }, expr: 'v(A)', answer: 2 };
  for (const extra of [{ keep: [{ gap: ['A', '没有这个物体'] }] }, { predict: { q: '变快还是变慢', options: ['变快', '变慢'], answer: 5 } }, { keep: [{ gap: ['A', 'X'] }], predict: { q: '', options: [] } }]) {
    const Q = salvage(extractJson(JSON.stringify(block({ asks: [{ ...ask, ...extra }] }))) as Problem); assert.ok(Q, JSON.stringify(extra)); assert.equal(solveProblem(Q).asks[0].verified, true); assert.ok(droppedOf(Q).length);
  }
});
console.log(`写法宽容：${passed}/${passed} 通过`);
