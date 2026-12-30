// 修改提示：引擎能跑完、但有小问算不出或和答案对不上时，汇总成一段话，学生复制发回给 AI 改 JSON。
// 格式错误用 validate.formatRepair；整题运行报错由播放器拼；这里管“跑完了但结果有问题”。
import { lostConditions } from './salvage.ts';
import type { Solved, AskResult } from './solve.ts';
import type { SimResult } from './sim.ts';
import { nice } from './num.ts';
import { verificationCounts } from './source.ts';

/** 修改提示的统一结尾：防止 AI 为了躲开报错把小问改成只含参数的式子 */
export const KEEP_SIM = '不要为了躲开报错把小问改成只含参数的式子：每一问的 expr 要读模拟量（如 v(A)、x(B)、KE(A)、val(y_P)、val(I)），场景按题意建模，这样网站才能用模拟核对答案。';

type Group = { label?: string; asks: AskResult[]; repair?: string; error?: string; sim?: SimResult };

/** 引擎实际记录到的事件，写成 JSON 里 at 的写法，AI 可以照抄 */
function eventList(sim: SimResult | undefined): string {
  const evs = (sim?.events ?? []).filter((e) => !['start', 'end', 'time', 'when'].includes(e.type)).slice(0, 16);
  if (!evs.length) return sim?.geo.bodies.length ? '引擎在整个模拟过程中没有记录到任何碰撞、进入轨道、共速之类的事件，说明场景里物体之间没有发生题目描述的过程，请检查物体放在哪条轨道或哪块木板上、初速度和受力。' : '';
  const seen = new Map<string, number>();
  const one = (e: SimResult['events'][number]) => {
    const spec: Record<string, unknown> = { event: e.type };
    if (['collide', 'collided', 'same_velocity'].includes(e.type) && e.b) spec.bodies = [e.a, e.b];
    else { if (e.a) spec[e.type === 'mark' ? 'name' : 'body'] = e.a; if (e.b) spec[e.type === 'leave' ? 'from' : 'to'] = e.b; }
    const key = JSON.stringify(spec), n = (seen.get(key) ?? 0) + 1; seen.set(key, n); if (n > 1) spec.n = n;
    return `${JSON.stringify(spec)}（t=${nice(e.t)} s${e.from ? `，从 ${e.from} 过来，也可写 {"event":"leave","body":"${e.a}","from":"${e.from}"}` : ''}）`;
  };
  return `引擎实际记录到的事件（按时间先后）：\n${evs.map((e) => `  ${one(e)}`).join('\n')}`;
}

/** 一开始就放到轨道外面的物体：at 是沿轨道离起点的距离，常被写成坐标。引擎照样能算，但画面上物体会卡在轨道端点不动 */
export function offTrack(sim: SimResult): string[] {
  const out: string[] = [];
  for (const q of sim.geo.bodies) {
    const b = sim.start.bodies[q.id], g = b?.on ? sim.geo.surfaces.find((s) => s.id === b.on) : undefined; if (!b || g?.kind !== 'seg' || g.host || !g.p0 || !g.p1) continue;
    const dx = g.p1[0] - g.p0[0], dy = g.p1[1] - g.p0[1], L = Math.hypot(dx, dy), u = ((b.x - g.p0[0]) * dx + (b.y - g.p0[1]) * dy) / L;
    if (u < -1e-6 * L || u > L * (1 + 1e-6)) out.push(`物体 ${q.id} 一开始放在了轨道“${g.id}”的外面（离轨道起点 ${nice(u)}，轨道长 ${nice(L)}）：at 是沿轨道离起点的距离，要在 0～${nice(L)} 之间；想写坐标就改用 x。`);
  }
  return out;
}

/** 一条意见说的是哪一问、第几步 */
const stepOf = (key: string) => { const m = /^第 \((.*)\) 问(?:第 (\d+) 步)?$/.exec(key); return m ? { ask: m[1], step: m[2] ? +m[2] - 1 : undefined } : undefined; };
/** 场景站得住：有小问由引擎核验过，或按自写方程算出的结果和答案一致。剩下算不出的小问、对不上的步骤不必非改不可（页面上会标出来） */
const proven = (S: Solved) => S.asks.some((a) => a.verified || a.source === 'custom' && (a.answerMatch === true || a.claimOk === true));
/** 不必非改、但还没核对上的地方：讲解里对不上的步骤（step），或引擎没读到数的小问 */
export function remarksOf(S: Solved): { ask: string; step?: number }[] {
  return S.asks.flatMap((a) => [...(a.error ? [{ ask: a.id }] : []), ...(a.steps ?? []).flatMap((s, i) => s.verdict === 'bad' ? [{ ask: a.id, step: i }] : [])]);
}
/** 能看了，但还可以更好时的提示：有小问没核对上、讲解里有步骤对不上，或没有一问由引擎核对。没有可改的返回空串。dropped：读不懂、先拿掉的地方 */
export function optionalRepair(S: Solved, dropped: string[] = []): string {
  if (resultRepair(S, dropped)) return '';
  if (dropped.length) return `网页能运行你的 JSON，但下面几处读不懂，先跳过了，请改好：\n${dropped.map((d) => `- ${d}`).join('\n')}\n${remarksOf(S).length ? `${review(S, true).split('\n').filter((l) => l.startsWith('- ')).join('\n')}\n` : ''}${KEEP_SIM}题目数据不要改。改好后重新输出完整 JSON（只输出一个 \`\`\`json 代码块）。`;
  if (S.advice) return `网页能运行你的 JSON，还可以改进一处：${S.advice}。改好后重新输出完整 JSON（只输出一个 \`\`\`json 代码块）。`;
  return remarksOf(S).length || S.samples?.[1]?.error ? review(S, true) : weakHint(S);
}
/** 必须改的：答案或选项对不上；或者没有一问核验过、又有算不出或对不上的地方。没有时返回空串，这道题就算做成了 */
export function resultRepair(S: Solved, dropped: string[] = []): string { const fix = review(S, false), lost = lostConditions(dropped);
  if (!fix && lost.length) return `你的 JSON 里有几处条件网页不认识，没有生效，按现在的场景算出的结果不可信：\n${lost.map((d) => `- ${d}`).join('\n')}\n请按提示词里已说明的字段重写这些条件（题目没有这个条件就删掉），题目数据不要改。${KEEP_SIM}改好后重新输出完整 JSON（只输出一个 \`\`\`json 代码块）。`;
  return fix && dropped.length ? `${fix}\n另外这几处读不懂，没有生效：\n${dropped.map((d) => `- ${d}`).join('\n')}` : fix; }

function weakHint(S: Solved): string {
  const c = verificationCounts(S.asks), weak = c.algebra + c.ai + c.custom;
  // 读的是自写方程（ode）或派生量：确实读了量，只是不算内置物理核验。没有可改的地方，不让 AI 反复改
  if (!S.sim || c.engine || !weak || S.sim.script || (c.custom > 0 && !c.algebra && !c.ai)) return '';
  return `网页能运行你的 JSON，但有 ${c.algebra + c.ai} 问没有读取模拟量（只写了参数式子或文字结论）${c.custom ? `，另有 ${c.custom} 问按自写方程算出` : ''}，没有一问由引擎内置物理核对。\n` +
    `请改进：${KEEP_SIM}一问求几个量时拆成 1a、1b 几项。某个时刻的量用 at 指定事件（如 {"event":"when","expr":"val(y_P)","n":2}、{"event":"collided","bodies":["A","B"]}）。要求的未知量写进 unknowns，用 conditions 求出。题目数据不要改。确实模拟不了的小问保留原样。改好后重新输出完整 JSON（只输出一个 \`\`\`json 代码块）。`;
}

function review(S: Solved, all: boolean): string {
  const groups: Group[] = S.samples?.length ? S.samples.map((g, i) => ({ ...g, label: i === 0 ? '第一组数值' : '第二组数值', sim: g.sim ?? (i === 0 ? S.sim : undefined) })) : [S];
  const seen = new Set<string>(), lines: string[] = [];
  let events = '', must = all; const sound = proven(S);
  const add = (s: string) => { if (!seen.has(s)) { seen.add(s); lines.push(s); } };
  // 两组数值错在同一处时只说一遍：第二组只列第一组没有的问题
  const told = new Set<string>();
  for (const g of groups) {
    const pre = groups.length > 1 ? `${g.label}：` : '';
    if (g.error) {
      add(`${pre}运行出错：${g.error}`);
      if (g !== groups[0]) continue;   // 只有第二组跑不起来：第一组的动画照常能看
      must = true;
    }
    for (const a of g.asks) {
      if (a.source === 'unsupported') continue;
      if (told.has(a.id)) continue;
      if (a.error) { if (!sound) must = true; told.add(a.id); add(`${pre}第 (${a.id}) 问算不出：${a.error}`); if (!events && /事件没有发生/.test(a.error)) events = eventList(g.sim); }
      else if (a.answerMatch === false && Number.isFinite(a.value) && a.answer !== undefined) { must = true; told.add(a.id); add(`${pre}第 (${a.id}) 问：引擎按你写的场景算出 ${a.shown}，你给的答案是 ${nice(a.answer)}`); }
    }
    // 选项判断式、解题步骤和依据：只取逐条内容，不带 repairPrompt 自己的开头结尾
    if (g.repair) for (const l of g.repair.split('\n')) { const m = /^\s*-\s*(第 \([^)]*\) 问(?:第 \d+ 步)?)(.*)$/.exec(l); if (!m || told.has(m[1])) continue; told.add(m[1]);
      const at = stepOf(m[1]), ask = S.asks.find((a) => a.id === at?.ask);
      if (at?.step !== undefined && ask?.steps?.[at.step] && ask.steps[at.step].verdict !== 'bad') continue;   // 合起来看不算错的步骤（只写了第一组的数）不提
      if (at?.step === undefined || !sound) must = true;
      add(`${pre}${m[1]}${m[2]}`); if (!events && /事件/.test(m[2])) events = eventList(g.sim); }
  }
  for (const sim of new Set([S.sim, ...S.asks.map((a) => a.sim)])) if (sim) offTrack(sim).forEach((s) => { must = true; add(s); });
  if (!lines.length || !must) return '';
  return `网页引擎按你的 JSON 模拟以后，下面几处有问题：\n${lines.map((l) => `- ${l}`).join('\n')}\n${events ? `${events}\n` : ''}` +
    '请对照题目逐条检查：物体的初始位置和速度、质量、摩擦、轨道几何、事件和条件的写法是否符合题意。' +
    '题目数据不要改，不要为了凑答案改场景；如果是题目条件抄错了，同时改正场景。' + KEEP_SIM + '引擎确实模拟不了的部分，按提示词改用 ode 自写方程、script 解析演示或 asks[].scene。改好后重新输出完整 JSON（只输出一个 ```json 代码块）。';
}
