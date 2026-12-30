// 给 AI 编程智能体（Claude Code、Codex、Trae、Cursor 等）用的检查命令：
//   npm run check -- problems/某题/standard.json      （也可以给题目文件夹，或一段含 ```json 代码块的 AI 回复）
// 做的事和网页一样：读 JSON → 格式校验 → 引擎独立模拟 → 核对每一问的答案和每一步的 check → 给出修改提示。
// 退出码 0 = 通过（可以打开播放器看）；1 = 还要改（照着“修改提示”改 JSON 再跑）。
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve, relative, basename, sep } from 'node:path';
import { extractJson } from '../engine/parse.ts';
import { solveProblem, type Problem } from '../engine/solve.ts';
import { nice } from '../engine/num.ts';
import { SOURCE_TEXT, verificationCounts } from '../engine/source.ts';
import { resultRepair, optionalRepair, remarksOf, KEEP_SIM } from '../engine/repair.ts';
import { validate, formatRepair } from '../engine/validate.ts';
import { topicOf } from '../player/view-rules.ts';

const arg = process.argv[2];
if (!arg) { console.log('用法：npm run check -- problems/某题/standard.json'); process.exit(2); }
const file = existsSync(arg) && statSync(arg).isDirectory() ? join(arg, 'standard.json') : arg;
if (!existsSync(file)) { console.log(`✗ 找不到文件：${file}`); process.exit(2); }

// “我的题目/”里的题：每次检查记一笔（第几轮、从第一次检查到现在多久、结论），网页“我的题目”据此显示状态
const MINE = resolve(import.meta.dirname, '..', '我的题目'), dir = dirname(resolve(file)), mine = relative(MINE, dir) === basename(dir) && dir.startsWith(MINE + sep);
const record = (ok: boolean, label: string, counts?: unknown) => {
  if (!mine) return;
  const f = join(dir, 'check.json'); let log: { runs?: number; first?: number } = {};
  try { log = JSON.parse(readFileSync(f, 'utf8')); } catch { /* 第一次检查 */ }
  const t = Date.now(), first = log.first ?? t, runs = (log.runs ?? 0) + 1;
  let topic = ''; try { topic = P ? topicOf(P) : ''; } catch { /* 板块认不出就空着 */ }
  writeFileSync(f, JSON.stringify({ ok, label, topic, counts, runs, first, last: t }, null, 2));
  if (runs > 1) console.log(`\n（第 ${runs} 次检查，距第一次检查 ${Math.max(1, Math.round((t - first) / 60000))} 分钟）`);
  if (ok) console.log(`\n播放地址：http://localhost:${process.env.PORT ?? 5180}/play.html?local=${encodeURIComponent(basename(dir))}\n（先在仓库根目录运行 npm start；网页“我的题目”里也能找到这道题）`);
};
const fail = (title: string, fix: string): never => {
  console.log(`\n✗ 未通过：${title}\n\n修改提示（照着改 JSON，再运行一次本命令）：\n${fix}`);
  record(false, title);
  process.exit(1);
};

let P: Problem;
try { P = extractJson(readFileSync(file, 'utf8')) as Problem; }
catch (e) { fail('读不出 JSON', `${(e as Error).message}\n文件内容必须是合法 JSON（表达式写成带引号的字符串）。`); }
const errs = validate(P!);
if (errs.length) fail('格式有问题', formatRepair(errs));

let S: ReturnType<typeof solveProblem>;
const t0 = performance.now();
try { S = solveProblem(P!); }
catch (e) { fail('引擎运行出错', `${(e as Error).message}\n${KEEP_SIM}`); }

console.log(`${P!.title ?? file}\n结论：${S!.label}（用时 ${Math.round(performance.now() - t0)} ms）`);
for (const [group, result] of (S!.samples ?? [S!]).entries()) {
  if (S!.samples) console.log(`\n第 ${group + 1} 组数值：${result.label}；参数 ${JSON.stringify(result.vars)}`);
  for (const a of result.asks) {
    const mark = a.ok === null ? '○' : a.ok ? '✓' : '✗';
    console.log(`${mark} (${a.id}) ${a.text} [${a.source ? SOURCE_TEXT[a.source] : '来源不明'}] = ${a.shown}${a.answer !== undefined ? `　答案 ${nice(a.answer)}${a.rounded ? '（约数，四舍五入后一致）' : a.close !== undefined ? `（差 ${+(a.close * 100).toPrecision(1)}%，多半是取了近似，不算核验）` : ''}` : ''}${a.error ? `　${a.error}` : ''}`);
    for (const [i, st] of (a.steps ?? []).entries()) {
      if (st.basis && st.verdict !== 'bad') console.log(`    ${st.basis.ok ? '✓' : '○'} 第 ${i + 1} 步依据「${st.basis.title}」：${st.basis.text}`);
      if (st.verdict !== 'bad') continue;
      if (st.basis?.ok === false && st.claimed === undefined) { console.log(`    ✗ 第 ${i + 1} 步依据「${st.basis.title}」不成立：${st.basis.text}`); continue; }
      console.log(`    ✗ 第 ${i + 1} 步 ${st.say.slice(0, 40)}（写 ${st.claimed === undefined ? '—' : nice(st.claimed)}，引擎 ${st.engine === undefined ? '—' : nice(st.engine)}）${st.reason ?? ''}${st.error ?? ''}`);
    }
  }
  const c = verificationCounts(result.asks);
  console.log(`统计：引擎核验 ${c.engine}，按自写方程算出未核验 ${c.custom}，代数核对 ${c.algebra}，AI 给出未核验 ${c.ai}，不一致 ${c.mismatch}，算不出 ${c.unavailable}${c.unsupported ? `，超出引擎能力 ${c.unsupported}` : ''}${c.uncompared ? `，没有答案可对照 ${c.uncompared}` : ''}`);
}
const fix = resultRepair(S!), better = optionalRepair(S!);
if (fix) fail('有小问对不上或算不出', fix);
if (remarksOf(S!).length) fail(remarksOf(S!).some((r) => r.step === undefined) ? '有小问算不出' : '答案都对，但讲解里有步骤对不上', better);
const weak = verificationCounts(S!.asks); 
console.log(`\n✓ 通过。${weak.custom ? `（有 ${weak.custom} 问按你自己写的方程或派生量算出，数值对上了但不算引擎核验；题目确实没有对应的内置部件时可以保留）` : ''}${weak.ai + weak.algebra ? `（有 ${weak.ai + weak.algebra} 问是“仅代数”或“AI 给出”，能模拟的尽量改成读模拟量，见 prompt/提示词.txt 第 7 条）` : ''}${mine ? '' : '\n运行 npm run dev，在网页“题库”里打开这道题看动画。'}`);
record(true, S!.label, weak);
