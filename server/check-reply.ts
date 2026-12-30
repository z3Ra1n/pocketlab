// 生成服务用的检查：读一份 AI 回复，按 tools/check.ts 同样的规则检查，输出一行 JSON。
//   node server/check-reply.ts <回复文件>
// 单独进程运行：模拟卡住时服务器可以直接杀掉，不影响别的请求。
import { readFileSync } from 'node:fs';
import { declined, extractJson, otherTopic } from '../engine/parse.ts';
import { solveProblem, type Problem } from '../engine/solve.ts';
import { verificationCounts } from '../engine/source.ts';
import { resultRepair, optionalRepair, KEEP_SIM } from '../engine/repair.ts';
import { validate, formatRepair } from '../engine/validate.ts';
import { salvage, droppedOf } from '../engine/salvage.ts';
import prompts from '../prompt/提示词.json' with { type: 'json' };

type Out = { ok: boolean; stage: 'topic' | 'declined' | 'unreadable' | 'format' | 'runtime' | 'result' | 'unsupported' | 'done'; label: string; /** AI 说这题该用另一个板块的说明 */ topic?: string; /** AI 没有做题时它说的原因 */ why?: string; repair?: string; /** 已经能看，想更好时可以再发给 AI 的话 */ improve?: string; title?: string; counts?: ReturnType<typeof verificationCounts> };
/** 没写标题时用题干开头：去掉题号、分值、“如图所示”，公式换成能直接看的字 */
const plain = (s: string) => s.replace(/\$([^$]*)\$/g, (_, m: string) => m.replace(/\\(?:mathrm|text|rm|mathbf)\s*\{([^}]*)\}/g, '$1').replace(/\\(?:times|cdot)/g, '×').replace(/\\Omega/g, 'Ω').replace(/\\(?:[a-zA-Z]+|.)|[{}_^$]/g, ' ').replace(/\s+/g, ' ').trim());
/** 截到 22 个字：尽量停在标点处，不把“100 kW”这样的数和单位截成两半 */
const brief = (t: string) => { let s = t.slice(0, 22); if (/[\w.=]$/.test(s) && /^[\w.=]/.test(t.slice(22))) s = s.replace(/[\s\w.=]+$/, ''); const stop = Math.max(...[...'，。；：,;'].map((c) => s.lastIndexOf(c))); return (stop >= 8 ? s.slice(0, stop) : s).trim(); };
const titleOf = (p?: Problem) => p?.title ?? (typeof (p as { stem?: unknown })?.stem === 'string' ? plain(String((p as { stem: string }).stem)).replace(/^\s*\d+\s*[.．、]\s*/, '').replace(/^\s*[（(]\s*\d+\s*分\s*[）)]\s*/, '').replace(/^如图\s*(?:[（(]?\s*[\w甲乙丙丁]\s*[）)]?)?\s*[所示，,、]*(?=[\u4e00-\u9fa5])/, '').replace(/[（(]\s*[）)][\s\S]*$/, '').replace(/\s+/g, ' ').trim().replace(/^.{23,}$/s, (t) => brief(t)) : undefined);
const say = (o: Out) => { process.stdout.write(JSON.stringify(o)); process.exit(0); };

const reply = readFileSync(process.argv[2], 'utf8'), topic = otherTopic(reply, Object.keys(prompts));
if (topic) say({ ok: false, stage: 'topic', topic, label: `这题属于“${topic}”`, repair: '就按已经给你的这份说明做，不要再换板块。请输出这道题的完整 JSON。' });
// 没有做题、只说了原因（截图没截全、没看到图）：再让它改也没用，把原因告诉用户
const why = declined(reply); if (why) say({ ok: false, stage: 'declined', label: 'AI 没有做这道题', why });
let P: Problem;
try { P = extractJson(reply) as Problem; }
catch (e) { say({ ok: false, stage: 'unreadable', label: '读不出 JSON', repair: `${(e as Error).message}\n上一份回复读不出 JSON。请只输出一个 \`\`\`json 代码块，表达式写成带引号的字符串，重新输出完整 JSON。` }); }
const errs = validate(P!);
// 只有个别小问、个别字段读不懂：先跳过它们，场景照常演示，别的小问照常核对
if (errs.length) P = salvage(P!) ?? P!;
const dropped = droppedOf(P!);
if (errs.length && !dropped.length) say({ ok: false, stage: 'format', label: '格式有问题', repair: formatRepair(errs), title: titleOf(P!) });
let S: ReturnType<typeof solveProblem>;
try { S = solveProblem(P!); }
catch (e) { say({ ok: false, stage: 'runtime', label: '引擎运行出错', repair: `${(e as Error).message}\n${KEEP_SIM}`, title: titleOf(P!) }); }
const counts = verificationCounts(S!.asks);
// 整题写 unsupported：网页上看不到动画，和网页一样给修改提示让 AI 补全场景
if (P!.unsupported) say({ ok: false, stage: 'unsupported', label: S!.label, title: titleOf(P!), counts, repair: `这道题的场景还不能演示：${P!.unsupported}。请对照原题补全可以演示的场景，保留题干、小问和分步解答，重新输出完整 JSON。${KEEP_SIM}` });
const fix = resultRepair(S!, dropped);
if (fix) say({ ok: false, stage: 'result', label: S!.label, title: titleOf(P!), counts, repair: fix });
say({ ok: true, stage: 'done', label: S!.label === '有问题' ? '部分核验' : S!.label, title: titleOf(P!), counts, improve: optionalRepair(S!, dropped) || undefined });
