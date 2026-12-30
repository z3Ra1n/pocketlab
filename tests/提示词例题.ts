// 提示词里每个板块都附了一道完整例题，AI 会照着写。例题自己必须能通过检查：每一问都和答案一致，能由引擎核验的都要核验到。
// 用法：node 难题/tests/提示词例题.ts [板块]
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractJson } from '../engine/parse.ts';
import { solveProblem, type Problem } from '../engine/solve.ts';
import { validate } from '../engine/validate.ts';
import { resultRepair, optionalRepair } from '../engine/repair.ts';
import prompts from '../prompt/提示词.json' with { type: 'json' };

const dir = join(dirname(fileURLToPath(import.meta.url)), '../prompt/例'), only = process.argv[2];
const files = readdirSync(dir).filter((f) => f.endsWith('.json') && !f.startsWith('.')), names = files.map((f) => f.replace(/\.json$/, ''));
let n = 0;
for (const name of names) {
  if (only && only !== name) continue;
  const { 题目, 回答 } = JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8')) as { 题目: string; 回答: Problem };
  const P = extractJson(JSON.stringify(回答)) as Problem; assert.deepEqual(validate(P), [], name);
  const S = solveProblem(P), custom = !!(P.scene?.ode || P.scene?.script); assert.ok(题目.trim(), name);
  for (const a of S.asks) {
    assert.equal(a.error, undefined, `${name} 第 (${a.id}) 问：${a.error}`);
    if (a.expr === undefined && a.option?.claim === undefined && a.source === 'ai') continue;   // 只有文字答案的空
    assert.ok(custom ? a.answerMatch === true || a.claimOk === true : a.verified, `${name} 第 (${a.id}) 问没有核验到（引擎算出 ${a.value}，答案 ${a.answer}）`);
    for (const [i, s] of (a.steps ?? []).entries()) assert.notEqual(s.verdict, 'bad', `${name} 第 (${a.id}) 问第 ${i + 1} 步对不上`);
  }
  assert.equal(resultRepair(S), '', name); assert.equal(optionalRepair(S), '', `${name} 还有可改的地方`);
  n++; console.log(`✓ ${name}：${S.asks.length} 问，${S.label}`);
}
if (!only) {
  // 每个板块的提示词都带着自己的例题；网页和生成服务用的就是这一份
  const all = prompts as Record<string, string>; assert.ok(Object.keys(all).length >= 12);
  for (const [topic, text] of Object.entries(all)) { assert.match(text, /# 示例/, `${topic} 没有例题`); assert.match(text, /# 交之前自查/, `${topic} 没有自查`); assert.match(text, /\{"topic":/, `${topic} 没写板块不对怎么办`); assert.ok(text.length < 24000, `${topic} 太长：${text.length} 字`); }
}
console.log(`提示词例题：${n}/${only ? 1 : names.length} 通过`);
