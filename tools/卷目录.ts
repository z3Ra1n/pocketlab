// 维护者往试卷专栏加卷、改了卷里的题、或者改了引擎之后运行：给 papers/<卷>/卷.json 里每道做好的题写上板块 sec 和核验状态 state。
// 试卷题不打包进网页首屏，播放器的换题面板只读卷.json，靠这两项分板块、画核验小圆点。
//   node tools/卷目录.ts                    更新全部卷（每道题都要跑一遍引擎，卷多时要几分钟）
//   node tools/卷目录.ts papers/2025-广东     只更新这一张卷
//   node tools/卷目录.ts --sec               只按板块规则（player/view-rules.ts）重排板块，不跑引擎，几秒钟
import { readFileSync, writeFileSync, existsSync, readdirSync, realpathSync } from 'node:fs';
import { join, dirname, basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { solveProblem, type Problem, type SolvedUnknowns } from '../engine/solve.ts';
import { secOf } from '../player/view-rules.ts';

export type PaperState = 'engine' | 'partial' | 'none';
/** 要反解的未知量用提前求好的（tools/求解.ts），引擎代回去核对过才算数；没存过的照常求解 */
const saved = (() => { try { return JSON.parse(readFileSync(new URL('../player/已求出.json', import.meta.url), 'utf8')).values as Record<string, SolvedUnknowns>; } catch { return {}; } })();
/** 和播放器 player/cache.ts 的 catalogState 同一口径：没有动画 none，每一问都经引擎核验 engine，其余 partial */
export function paperState(P: Problem): PaperState {
  if (P.unsupported) return 'none';
  try {
    const s = solveProblem(P, 0, { get: (key) => saved[key] });
    if (!s.sim) return 'none';
    return s.asks.length > 0 && s.asks.every((a) => a.verified && a.ok !== false) ? 'engine' : 'partial';
  } catch { return 'none'; }
}

type PaperQ = { no: number; folder: string | null; sec?: string; state?: PaperState };
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const direct = !!process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
if (direct) {
  const secOnly = process.argv.includes('--sec'), args = process.argv.slice(2).filter((a) => !a.startsWith('--')), t0 = Date.now();
  const dirs = args.length ? args.map((a) => basename(resolve(a))) : readdirSync(join(root, 'papers')).filter((d) => existsSync(join(root, 'papers', d, '卷.json'))).sort();
  let n = 0;
  for (const d of dirs) {
    const f = join(root, 'papers', d, '卷.json');
    if (!existsSync(f)) { console.log(`跳过 ${d}：没有 papers/${d}/卷.json`); continue; }
    const m = JSON.parse(readFileSync(f, 'utf8')) as { name: string; questions: PaperQ[] }, count: Record<string, number> = {};
    for (const q of m.questions ?? []) {
      const pf = q.folder ? join(root, 'papers', d, q.folder, 'standard.json') : '';
      if (!pf || !existsSync(pf)) { delete q.sec; delete q.state; continue; }
      const P = JSON.parse(readFileSync(pf, 'utf8')) as Problem;
      q.sec = secOf(P); if (!secOnly || !q.state) q.state = paperState(P);
      count[q.state!] = (count[q.state!] ?? 0) + 1; n++;
    }
    writeFileSync(f, JSON.stringify(m, null, 1) + '\n');
    console.log(`${m.name}：全部引擎核验 ${count.engine ?? 0} 道，有未核验的小问 ${count.partial ?? 0} 道，没有动画 ${count.none ?? 0} 道`);
  }
  console.log(`更新了 ${n} 道题的板块${secOnly ? '' : '和核验状态'}，用时 ${Math.round((Date.now() - t0) / 1000)} 秒`);
}
