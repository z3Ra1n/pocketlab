// 整个题库（示例、真题、整卷）逐题重算一遍：每道都要算得出来，引擎核验的是哪几问，要和 tests/题库逐问.json 记的一样，问数要和首页公布的（tools/核验.json）一样。
// 改了引擎以后这里没过：先看是不是改坏了；确实该变，就运行 npm run 求解 -- --all，再运行 node 难题/tests/题库状态.ts --更新。用法：node 难题/tests/题库状态.ts
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { solveProblem, type Problem, type SolvedUnknowns } from '../engine/solve.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), read = (f: string) => JSON.parse(readFileSync(join(root, f), 'utf8'));
if (!isMainThread) {
  const values = read('player/已求出.json').values as Record<string, SolvedUnknowns>;
  parentPort!.on('message', (name: string) => {
    let ok: string[] = [], error = '';
    try { ok = solveProblem(read(`${name}/standard.json`) as Problem, 1 / 30, { get: (k) => values[k], set: () => {} }).asks.filter((a) => a.verified && a.ok !== false).map((a) => a.id); } catch (e) { error = (e as Error).message; }
    parentPort!.postMessage({ name, ok, error });
  });
} else {
  const list = (d: string) => readdirSync(join(root, d), { withFileTypes: true }).filter((x) => x.isDirectory()).map((x) => `${d}/${x.name}`), names = [...list('problems'), ...list('papers').flatMap(list)].filter((n) => existsSync(join(root, n, 'standard.json')));
  const said = read('tools/核验.json') as Record<string, [string, number]>, file = join(root, 'tests/题库逐问.json'), update = process.argv.includes('--更新'), kept = (update ? {} : read('tests/题库逐问.json')) as Record<string, string[]>, now: Record<string, string[]> = {}, bad: string[] = []; let next = 0, total = 0;
  await Promise.all(Array.from({ length: Math.max(1, Math.min(3, availableParallelism() - 1)) }, () => new Promise<void>((done, fail) => {
    const w = new Worker(fileURLToPath(import.meta.url)), send = () => { const n = names[next++]; if (n) w.postMessage(n); else { void w.terminate(); done(); } };
    w.on('error', fail); w.on('message', (m: { name: string; ok: string[]; error: string }) => {
      total += m.ok.length; now[m.name] = m.ok; const was = kept[m.name], lost = was?.filter((x) => !m.ok.includes(x)) ?? [], more = was ? m.ok.filter((x) => !was.includes(x)) : []; if (m.error) bad.push(`${m.name} 算不出来：${m.error.slice(0, 100)}`); else if (said[m.name]?.[1] !== m.ok.length) bad.push(`${m.name} 公布核验 ${said[m.name]?.[1] ?? '（没有）'} 问，现在 ${m.ok.length} 问`); else if (!update && !was) bad.push(`${m.name} 没有逐问记录`); else if (lost.length || more.length) bad.push(`${m.name} ${lost.length ? `少了核验 (${lost.join('、')})` : ''}${more.length ? ` 多了核验 (${more.join('、')})` : ''}`); send();
    }); send();
  })));
  for (const k of Object.keys(kept)) if (!(k in now)) bad.push(`${k} 不见了`);
  for (const b of bad) console.log(`✗ ${b}`);
  if (bad.length || names.length < 900) { console.log(`题库状态：${names.length - bad.length}/${names.length} 一致`); process.exit(1); }
  if (update) writeFileSync(file, '{\n' + Object.keys(now).sort().map((k) => `${JSON.stringify(k)}: ${JSON.stringify(now[k])}`).join(',\n') + '\n}\n');
  console.log(`题库状态：${names.length}/${names.length} 道一致，引擎核验 ${total} 问`);
}
