// 题库每道题提前算一遍，存两份结果：
//   player/已求出.json   要反解的未知量（k、q、B、临界速度……）。反解要试算几百次，最慢的要半分钟；
//                        打开题目时引擎把存好的值代回去模拟，条件仍成立才用，数值和现算的逐位相同。
//   tools/核验.json      每道题有几问由引擎核验通过，首页公布的比例用它。
// 用法：
//   node tools/求解.ts          只算新加的和改过的题（npm run build 会先运行它，平时一秒内结束）
//   node tools/求解.ts --all    全部重算（改了引擎之后运行，约两分钟）
import { createHash } from 'node:crypto';
import { availableParallelism } from 'node:os';
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { solveProblem, type Problem, type SolvedUnknowns } from '../engine/solve.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), unknownsFile = join(root, 'player/已求出.json'), checkedFile = join(root, 'tools/核验.json');
type Saved = { questions: Record<string, string[]>; values: Record<string, SolvedUnknowns> };
type Checked = Record<string, [string, number]>;   // 题目指纹、核验通过的小问数
type Reply = { name: string; found: Saved['values']; ok: number; error: string };
const mark = (x: unknown) => createHash('sha1').update(JSON.stringify(x) ?? '').digest('hex').slice(0, 10);
const wants = (P: Problem) => !P.unsupported && (!!Object.keys(P.unknowns ?? {}).length || (P.asks ?? []).some((a) => Object.keys(a.unknowns ?? {}).length > 0));
/** 反解只看物理部分：改题面文字、答案、解答不用重求 */
const physics = (P: Problem) => mark([P.constants, P.params, P.unknowns, P.conditions, P.scene, P.samples, (P.asks ?? []).map((a) => [a.with, a.unknowns, a.conditions, a.scene])]);

if (!isMainThread) {
  parentPort!.on('message', ({ name, saved }: { name: string; saved: Saved['values'] }) => {
    const reply: Reply = { name, found: {}, ok: 0, error: '' };
    try {
      const P = JSON.parse(readFileSync(join(root, name, 'standard.json'), 'utf8')) as Problem;
      reply.ok = solveProblem(P, 1 / 30, { get: (k) => saved[k], set: (k, v) => { reply.found[k] = v; } }).asks.filter((a) => a.verified && a.ok !== false).length;
    } catch (e) { reply.error = (e as Error).message; }
    parentPort!.postMessage(reply);
  });
} else await main().catch((e) => console.log(`提前算题没有完成（不影响使用，打开题目时会照常计算）：${(e as Error).message}`));

async function main() {
  const all = process.argv.includes('--all'), list = readdirSync(join(root, 'problems')).map((d) => `problems/${d}`);
  for (const d of readdirSync(join(root, 'papers'))) { let q: string[] = []; try { q = readdirSync(join(root, 'papers', d)); } catch { continue; } list.push(...q.map((n) => `papers/${d}/${n}`)); }
  const read = <T,>(f: string, none: T): T => { try { return JSON.parse(readFileSync(f, 'utf8')) as T; } catch { return none; } };   // 没有或坏了就重算
  const old = read<Saved>(unknownsFile, { questions: {}, values: {} }), oldChecked = read<Checked>(checkedFile, {});
  const now: Saved = { questions: {}, values: {} }, checked: Checked = {}, todo: { name: string; text: string; physics?: string }[] = [];
  for (const name of list.sort()) {
    const f = join(root, name, 'standard.json'); if (!existsSync(f)) continue;
    const P = JSON.parse(readFileSync(f, 'utf8')) as Problem, text = mark(P), id = wants(P) ? physics(P) : undefined, had = old.questions[name];
    const solved = !id || had?.[0] === id && had.slice(1).every((k) => old.values[k]);
    if (!all && solved && oldChecked[name]?.[0] === text) { checked[name] = oldChecked[name]; if (id) { now.questions[name] = had; for (const k of had.slice(1)) now.values[k] = old.values[k]; } } else todo.push({ name, text, physics: id });
  }
  if (todo.length) {
    console.log(`提前算题：${todo.length} 道${todo.length > 50 ? '，约需一两分钟' : ''}……`);
    let next = 0; const t0 = Date.now(), by = new Map(todo.map((q) => [q.name, q]));
    await Promise.all(Array.from({ length: Math.min(4, todo.length, Math.max(1, availableParallelism() >> 1)) }, () => new Promise<void>((done, fail) => {
      const w = new Worker(fileURLToPath(import.meta.url)), send = () => { const q = todo[next++]; if (!q) { void w.terminate(); done(); return; } w.postMessage({ name: q.name, saved: all ? {} : old.values }); };
      w.on('error', fail); w.on('message', (m: Reply) => {
        const q = by.get(m.name)!; checked[m.name] = [q.text, m.ok];
        if (m.error) console.log(`  ${m.name} 算不出来：${m.error.slice(0, 120)}`);
        else if (q.physics) { now.questions[m.name] = [q.physics, ...Object.keys(m.found)]; Object.assign(now.values, m.found); }
        send();
      });
      send();
    })));
    console.log(`  用时 ${Math.round((Date.now() - t0) / 1000)} 秒`);
  }
  const rows = (o: Record<string, unknown>) => Object.entries(o).sort(([a], [b]) => a < b ? -1 : 1).map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`).join(',\n');   // 一行一条，改了哪道题看得清
  const save = (f: string, text: string) => { if (!existsSync(f) || readFileSync(f, 'utf8') !== text) writeFileSync(f, text); };
  save(unknownsFile, `{"questions":{\n${rows(now.questions)}\n},"values":{\n${rows(now.values)}\n}}\n`); save(checkedFile, `{\n${rows(checked)}\n}\n`);
  console.log(`提前算好的题：${Object.keys(checked).length} 道，其中 ${Object.keys(now.questions).length} 道存了反解结果`);
}
