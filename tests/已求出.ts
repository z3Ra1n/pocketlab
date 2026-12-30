// 提前求好的未知量：打开时代回去核对，结果和现算的一致；存的数不对时不会被采用。
// 用法：node 难题/tests/已求出.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { solveProblem, type Problem, type SolvedUnknowns, type Solved } from '../engine/solve.ts';

const root = fileURLToPath(new URL('..', import.meta.url)), ready = JSON.parse(readFileSync(root + 'player/已求出.json', 'utf8')) as { questions: Record<string, string[]>; values: Record<string, SolvedUnknowns> };
let n = 0; const ok = (name: string, f: () => void) => { f(); n++; console.log(`✓ ${name}`); };
const facts = (S: Solved) => JSON.stringify([S.label, S.vars, S.asks.map((a) => [a.id, a.value, a.source, a.ok, a.verified, a.span, (a.steps ?? []).map((s) => [s.verdict, s.engine, s.verified])])]);
/** 两份结果一致：文字、真假完全相同，数只差最后几位（不同处理器、不同系统算乘方和三角函数时末位会差一点，存的数是在另一台电脑上算的） */
const alike = (x: string, y: string) => { const same = (a: unknown, b: unknown): boolean => typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)) : Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((v, i) => same(v, b[i])) : a && b && typeof a === 'object' && typeof b === 'object' ? same(Object.entries(a), Object.entries(b)) : a === b; if (!same(JSON.parse(x), JSON.parse(y))) assert.equal(x, y); };
const timed = <T,>(f: () => T): [T, number] => { const t = performance.now(), r = f(); return [r, performance.now() - t]; };
// 每一类挑算得快的：一个、两个、三个未知量，以及“恰好”类
const kinds: Record<string, (k: SolvedUnknowns) => boolean> = { 一个未知量: (k) => !!k.scale && Object.keys(k.values).length === 1, 两个未知量: (k) => Object.keys(k.values).length === 2, 三个未知量: (k) => Object.keys(k.values).length === 3, '“恰好”类': (k) => k.other !== undefined };
for (const [kind, is] of Object.entries(kinds)) {
  const names = Object.entries(ready.questions).filter(([, [, ...keys]]) => keys.some((k) => is(ready.values[k]))).map(([name]) => name);
  if (!names.length) { console.log(`（题库里没有${kind}的题）`); continue; }
  let best: { name: string; P: Problem; S: Solved; ms: number } | undefined;
  for (const name of names.slice(0, 6)) { const P = JSON.parse(readFileSync(`${root}${name}/standard.json`, 'utf8')) as Problem, [S, ms] = timed(() => solveProblem(P)); if (!best || ms < best.ms) best = { name, P, S, ms }; if (ms < 600) break; }
  const { name, P, S, ms } = best!;
  // 电脑正忙时单次计时不准，取两次里快的
  ok(`${kind}：用存好的值，结果和现算的一致（${name}）`, () => { const use = () => timed(() => solveProblem(P, 0, { get: (k) => ready.values[k] })), [T, once] = use(), fast = Math.min(once, use()[1]); alike(facts(T), facts(S)); assert.ok(fast < ms, `用存好的值反而更慢：${fast} > ${ms}`); });
  ok(`${kind}：存的数被改过时不采用，照常求解`, () => {
    let asked = 0; const wrong = (k: string) => { const v = ready.values[k]; asked++; return v && { ...v, values: Object.fromEntries(Object.entries(v.values).map(([q, x]) => [q, x * 1.01])), other: v.other === undefined ? undefined : v.other * 1.01 }; };
    alike(facts(solveProblem(P, 0, { get: wrong })), facts(S)); assert.ok(asked > 0);
    alike(facts(solveProblem(P, 0, { get: () => ({ values: {}, determined: [] }) })), facts(S));
  });
}
console.log(`提前求好的未知量：${n}/${n} 通过`);
