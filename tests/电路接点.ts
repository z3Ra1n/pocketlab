// 电路的接点名写错时：检查要直接指出哪个元件、哪一端写错，不能当成断路算出 0；网页要退回只看讲解，不能停在空画面上。
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validate } from '../engine/validate.ts';
import { solveProblem, type Problem } from '../engine/solve.ts';
import { readLessonReply } from '../player/lesson-input.ts';
let passed = 0, failed = 0;
function test(name: string, fn: () => void) { try { fn(); passed++; console.log(`✓ ${name}`); } catch (e) { failed++; console.error(`✗ ${name}\n   ${(e as Error).message}`); } }
/** 电源、电阻、电流表串成一圈，四个接点 */
const loop = () => ({ duration: 1, nodes: { a: [0, 0], b: [0, 4], c: [4, 4], d: [4, 0] } as Record<string, unknown>, elements: [
  { id: '电源', kind: 'battery', a: 'b', b: 'a', E: 6, r: 1 }, { id: 'R', kind: 'R', a: 'b', b: 'c', R: 5 }, { id: 'A', kind: 'ammeter', a: 'c', b: 'd' }, { id: 'w', kind: 'wire', a: 'd', b: 'a' }] as unknown[] });
type Loop = ReturnType<typeof loop>;
const make = (edit: (c: Loop) => unknown = () => {}, own = false) => { const c = loop(); edit(c); const scene = { surfaces: [], bodies: [], circuit: c };
  return { spec: 'v1', title: '串联电路', scene: own ? { surfaces: [], bodies: [], circuit: loop() } : scene, asks: [{ id: '1', text: '电流多大', expr: 'I(R)', at: { event: 'end' }, answer: 1, unit: 'A' }, ...(own ? [{ id: '2', text: '另一个电路里电流多大', scene, expr: 'I(R)', at: { event: 'end' }, answer: 1, unit: 'A' }] : [])],
    solution: { 1: [{ say: '闭合电路欧姆定律', tex: 'I=\\frac{E}{R+r}' }] } } as unknown as Problem; };
const set = (i: number, end: 'a' | 'b', name: unknown) => (c: Loop) => { (c.elements[i] as Record<string, unknown>)[end] = name; };

test('写对的电路照常通过，电流 1 A', () => { assert.deepEqual(validate(make()), []); assert.ok(Math.abs(solveProblem(make()).asks[0].value - 1) < 1e-6); });
test('接点名写错：指出元件、哪一端、写成了什么、已有哪些接点', () => {
  const e = validate(make(set(1, 'b', 'cc'))); assert.equal(e.length, 1); assert.match(e[0], /元件「R」的 b 端接在 "cc"/); assert.match(e[0], /nodes 里有 a、b、c、d/);
  assert.throws(() => solveProblem(make(set(1, 'b', 'cc'))), /元件「R」的 b 端/);   // 引擎不再当成断路算出 0
});
test('写错后有接点空着：一起指出来，方便对上', () => assert.match(validate(make((c) => { set(1, 'b', 'x')(c); set(2, 'a', 'x')(c); })).join('\n'), /其中 c 没有元件接上/));
test('漏写一端、写成数字：也能指出来', () => { assert.match(validate(make(set(2, 'a', undefined))).join('\n'), /元件「A」的 a 端/); assert.match(validate(make(set(2, 'a', 3))).join('\n'), /元件「A」的 a 端接在 "3"/); });
test('接点名恰好和对象自带的名字一样，不会蒙混过去', () => assert.match(validate(make(set(0, 'a', 'constructor'))).join('\n'), /元件「电源」的 a 端/));
test('两端接在同一个接点：指出等于没接进电路', () => assert.match(validate(make(set(1, 'b', 'b'))).join('\n'), /元件「R」的两端接在同一个接点 "b"/));
test('错在某一问自己的场景：说清是第几问', () => { const e = validate(make(set(1, 'b', 'cc'), true)); assert.equal(e.length, 1); assert.match(e[0], /^第 \(2\) 问 独立场景：.*元件「R」的 b 端/); });
test('结构残缺：给看得懂的提示，校验器自己不崩', () => {
  for (const edit of [(c: Loop) => { delete (c as Partial<Loop>).nodes; }, (c: Loop) => { (c as { nodes: unknown }).nodes = []; }, (c: Loop) => { delete (c as Partial<Loop>).elements; }, (c: Loop) => { c.elements = []; }, (c: Loop) => { c.elements.push(null); }, (c: Loop) => { (c as { elements: unknown }).elements = {}; }])
    assert.match(validate(make(edit)).join('\n'), /scene\.circuit 要写 nodes/);
  assert.match(validate(make((c) => { c.nodes.c = [4]; })).join('\n'), /nodes\.c 要写成 \[x, y\]/); assert.match(validate(make((c) => { c.nodes.c = '4,4'; })).join('\n'), /nodes\.c 要写成 \[x, y\]/);
});
test('粘贴进网页：退回只看讲解，修改提示写明哪个接点', () => {
  const r = readLessonReply('```json\n' + JSON.stringify(make(set(1, 'b', 'cc'))) + '\n```');
  assert.ok(r.problem.unsupported); assert.equal(r.problem.asks.length, 1); assert.equal(r.issueCount, 1); assert.match(r.repair!, /元件「R」的 b 端接在 "cc"/);
});
test('题库里的电路都不误报', () => {
  const root = join(import.meta.dirname, '..'), files: string[] = []; let n = 0;
  for (const d of readdirSync(join(root, 'problems'))) files.push(join(root, 'problems', d, 'standard.json'));
  for (const p of readdirSync(join(root, 'papers'))) { if (p.startsWith('.')) continue; for (const q of readdirSync(join(root, 'papers', p))) files.push(join(root, 'papers', p, q, 'standard.json')); }
  for (const f of files) { if (!existsSync(f)) continue; const text = readFileSync(f, 'utf8'); if (!text.includes('"circuit"')) continue; n++; assert.deepEqual(validate(JSON.parse(text) as Problem), [], f); }
  assert.ok(n > 50, `只找到 ${n} 道电路题`);
});
console.log(`电路接点：${passed}/${passed + failed} 通过`); if (failed) process.exit(1);
