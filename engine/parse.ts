import { EVENTS } from './validate.ts';
import { dependencies, evaluate, parseExpression, SNAP_ARITY, sourceOf, type Expr } from './expr.ts';
import { LAB_KEYS } from './labs/index.ts';
import { fixNames } from './names.ts';
import { acNames, circuitNames, odeNames } from './aliases.ts';
// 宽容地从 AI 的回复里取出 JSON：代码框、中文引号、多余的逗号、注释、全角标点都尽量处理。

/** AI 说“这题不属于这个板块”时只回一行 {"topic":"板块名"}：返回它说的板块；正常的题目返回 undefined */
export function otherTopic(text: string, topics: string[]): string | undefined {
  if (/"(?:asks|scene)"\s*:/.test(text)) return undefined;
  const said = /"(?:topic|板块)"\s*:\s*"\s*([^"]{2,12}?)\s*"/.exec(text)?.[1]; if (!said) return undefined;
  return topics.find((t) => t === said) ?? topics.find((t) => said.includes(t) || t.includes(said));
}

/** AI 没写场景也没说原因时，由我们补上的说明 */
const NO_SCENE = 'AI 没有给出可模拟的场景，下面是它给的解答';
/** AI 没有做题、只说了原因（截图没截全、没看到图、要先问清楚）：返回它说的话。写了小问的回复照常往下检查 */
export function declined(text: string): string | undefined {
  const brief = (s: string) => { const t = s.replace(/\s+/g, ' ').trim().replace(/[。.；;，,]+$/, ''); return t.length > 160 ? `${t.slice(0, 160)}…` : t; };
  if (!text.includes('{')) { const t = brief(text.replace(/[`*#>]/g, '')); return text.length < 800 && /[\u4e00-\u9fa5a-zA-Z]{4}/.test(t) ? t : undefined; }
  let p: unknown; try { p = extractJson(text); } catch { return undefined; }
  if (!p || typeof p !== 'object' || Array.isArray(p)) return undefined;
  const { asks, unsupported, idea } = p as Record<string, unknown>; if (Array.isArray(asks) ? asks.length : asks) return undefined;
  const why = [unsupported, idea].find((x) => typeof x === 'string' && x.trim() && x !== NO_SCENE) as string | undefined;
  return why && brief(why);
}

export function extractJson(text: string): unknown {
  let s = text;
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(s);
  if (fence) s = fence[1];
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0) throw new Error('回复里没有找到 JSON（应该以 { 开头、以 } 结尾）');
  // 回复被截断时末尾可能缺右括号：另留一份“从 { 到全文末尾”的，补括号时用
  const whole = s.slice(a).trimEnd();
  s = b > a ? s.slice(a, b + 1) : whole;
  s = afterValue(s);
  // AI 常把 LaTeX 的反斜杠只写一个：\theta 会被当成制表符加 heta，这里先补齐
  s = s.replace(/(?<!\\)\\(?!u[0-9a-fA-F]{4})([a-zA-Z]{2,})/g, '\\\\$1').replace(/(?<!\\)\\(?!["\\/bfnrtu])/g, '\\\\');
  const tries = [
    s,
    s.replace(/[“”]/g, '"').replace(/[‘’]/g, "'"),
  ];
  const clean = (x: string) => x
    .replace(/\/\/[^\n"]*$/gm, '')                 // 行尾注释（不在字符串里的粗略判断）
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/，(?=\s*["{[\]}])/g, ',').replace(/：(?=\s*["{[\d-])/g, ':')
    .replace(/,\s*([}\]])/g, '$1');               // 多余的逗号
  // 先在原文上补救（中文引号可能正是字符串内容，如“时间分辨-能量分析仪”），再试把中文引号当成英文引号的版本
  for (const base of [tries[0], tries[1]]) tries.push(clean(base), quoteBare(clean(base)));
  const fixBs = (x: string) => x.replace(/(?<!\\)\\(?!u[0-9a-fA-F]{4})([a-zA-Z]{2,})/g, '\\\\$1').replace(/(?<!\\)\\(?!["\\/bfnrtu])/g, '\\\\');
  const wholeFixed = fixBs(whole);
  for (const base of [wholeFixed, wholeFixed.replace(/[“”]/g, '"').replace(/[‘’]/g, "'"), tries[0], tries[1]]) tries.push(closeOpen(quoteBare(clean(base))));   // 最后一招：末尾少写的 } ] 补上，结构对不对交给校验器
  let last: Error | null = null, P: unknown;
  for (const t of tries) { try { P = JSON.parse(t); last = null; break; } catch (e) { last = e as Error; } }
  if (last) for (const base of [wholeFixed, tries[0], tries[1]]) { const t = patchBrackets(quoteBare(clean(base))); if (t) try { P = JSON.parse(t); last = null; break; } catch { /* 括号对了，别处还有错 */ } }
  if (last) throw new Error(`JSON 格式有误：${last.message}`);
  P = normalizeShape(P);
  try { fixNames(P as never); } catch { /* 式子的写法统一不了时原样交给检查 */ }
  return P;
}

/** 字符串后面接了编程语言的写法："…".replace("a","b") 照着换，"…".strip() 这类去掉；"…" + "…" 接成一个。逐字扫描，字符串里的内容不动 */
export function afterValue(s: string): string {
  const text = (i: number) => { let j = i + 1; while (j < s.length && s[j] !== '"') j += s[j] === '\\' ? 2 : 1; return j + 1; };
  let out = '', i = 0;
  while (i < s.length) {
    if (s[i] !== '"') { out += s[i++]; continue; }
    let j = text(i), piece = s.slice(i, j);
    for (;;) {
      const call = /^\s*\.\s*[a-zA-Z_]\w*\s*\(/.exec(s.slice(j, j + 60)), plus = /^\s*\+\s*(?=")/.exec(s.slice(j, j + 60));
      if (call) { let k = j + call[0].length, depth = 1; while (k < s.length && depth) { if (s[k] === '"') { k = text(k); continue; } if (s[k] === '(') depth++; else if (s[k] === ')') depth--; k++; } if (depth) break;
        const swap = /^\s*\.\s*replace(?:All)?\s*\(\s*"((?:[^"\\]|\\.)*)"\s*,\s*"((?:[^"\\]|\\.)*)"\s*\)$/.exec(s.slice(j, k)); if (swap && swap[1]) piece = `"${piece.slice(1, -1).split(swap[1]).join(swap[2])}"`;   // 换字就照着换
        j = k; }
      else if (plus) { const p = j + plus[0].length, q = text(p); piece = piece.slice(0, -1) + s.slice(p + 1, q); j = q; }
      else break;
    }
    out += piece; i = j;
  }
  return out;
}
/** 按 JSON 语法读，返回读不下去的位置；整份读通返回 -1。不靠 JSON.parse 的报错文字，各种浏览器写法不同 */
function stopAt(s: string): number {
  let i = 0; const bad = () => { throw i; }, space = () => { while (/\s/.test(s[i] ?? '')) i++; };
  const text = () => { if (s[i] !== '"') bad(); i++; while (i < s.length && s[i] !== '"') i += s[i] === '\\' ? 2 : 1; if (i >= s.length) bad(); i++; };
  const value = (): void => {
    space(); const c = s[i];
    if (c === '"') text();
    else if (c === '{' || c === '[') {
      const end = c === '{' ? '}' : ']'; i++; space(); if (s[i] === end) { i++; return; }
      for (;;) { if (c === '{') { space(); text(); space(); if (s[i] !== ':') bad(); i++; } value(); space(); if (s[i] === ',') { i++; continue; } if (s[i] === end) { i++; return; } bad(); }
    } else { const m = /^(-?\d+(\.\d+)?([eE][+-]?\d+)?|true|false|null)/.exec(s.slice(i, i + 40)); if (!m) bad(); i += m![0].length; }
  };
  try { value(); space(); return i < s.length ? i : -1; } catch (e) { if (typeof e === 'number') return e; throw e; }
}
/** 括号多写、少写了一个，或漏了逗号：在读不下去的地方补一个或删一个符号，哪种能往下读得最远就用哪种。最多改 6 处，改不通返回 undefined；放错层的内容由后面的检查说明 */
export function patchBrackets(s: string): string | undefined {
  let at = stopAt(s);
  for (let n = 0; n < 6 && at >= 0; n++) {
    let best: string | undefined, far = at;
    // 前面多写了一个右括号、整份提前结束：拿掉前面那个
    const close = s.slice(0, at).search(/[}\]]\s*$/), early = close >= 0 ? [s.slice(0, close) + s.slice(close + 1)] : [];
    // 数组还差一个数就收了括号（"circle":[x,y],0.06）：把那个 ] 挪到后面去
    const short = /\](\s*,\s*(?:"(?:[^"\\]|\\.)*"\s*)?)$/.exec(s.slice(0, at)); if (short) { const rest = /^[^,\]}]*/.exec(s.slice(at))![0].length; early.push(`${s.slice(0, short.index)}${s.slice(short.index + 1, at + rest)}]${s.slice(at + rest)}`); }
    for (const t of [s.slice(0, at) + s.slice(at + 1), ...early, ...[']', '}', ','].map((c) => s.slice(0, at) + c + s.slice(at))]) {
      const p = stopAt(t); if (p < 0) return t;
      const gone = p - (t.length - s.length); if (gone > far) { far = gone; best = t; }   // 按原文的位置比谁读得远
    }
    if (!best) return undefined;
    s = best; at = stopAt(s);
  }
  return at < 0 ? s : undefined;
}

/** AI 常在值的位置直接写表达式不加引号，如 [2*h,0]、"mu":1/10、"c":sqrt(3)/2。
 *  逐字扫描（跳过字符串），值的位置如果不是合法的 JSON 值，就把到下一个同层 , ] } 为止的内容加上引号。 */
export function quoteBare(s: string): string {
  let out = '', i = 0;
  const stack: string[] = [];
  let expectValue = false;
  const NUM = /^-?\d+(\.\d+)?([eE][+-]?\d+)?/;
  while (i < s.length) {
    const c = s[i];
    if (c === '"') {   // 整段字符串原样复制
      let j = i + 1; while (j < s.length && s[j] !== '"') j += s[j] === '\\' ? 2 : 1;
      out += s.slice(i, j + 1); i = j + 1; expectValue = false; continue;
    }
    if (c === '{' || c === '[') { stack.push(c); out += c; i++; expectValue = c === '['; continue; }
    if (c === '}' || c === ']') { stack.pop(); out += c; i++; expectValue = false; continue; }
    if (c === ':') { out += c; i++; expectValue = true; continue; }
    if (c === ',') { out += c; i++; expectValue = stack.at(-1) === '['; continue; }
    if (/\s/.test(c)) { out += c; i++; continue; }
    if (expectValue) {
      // 找到这个值的结尾：同层的 , ] }（括号内的不算）
      let j = i, depth = 0;
      while (j < s.length) { const d = s[j]; if (d === '(') depth++; else if (d === ')') depth--; else if (depth <= 0 && (d === ',' || d === ']' || d === '}' || d === '\n')) break; j++; }
      const raw = s.slice(i, j).trim();
      const m = NUM.exec(raw);
      const ok = (m && m[0] === raw) || raw === 'true' || raw === 'false' || raw === 'null';
      out += ok ? raw : JSON.stringify(raw);
      out += s.slice(i, j).slice(s.slice(i, j).trimEnd().length);   // 保留值后面的空白
      i = j; expectValue = false; continue;
    }
    out += c; i++;
  }
  return out;
}

/** 末尾少写的右括号补上（跳过字符串，按没闭合的顺序倒着补）。只在其他办法都解析失败时用。 */
export function closeOpen(s: string): string {
  const stack: string[] = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') { i++; while (i < s.length && s[i] !== '"') i += s[i] === '\\' ? 2 : 1; continue; }
    if (c === '{') stack.push('}'); else if (c === '[') stack.push(']');
    else if ((c === '}' || c === ']') && stack.at(-1) === c) stack.pop();
  }
  return s.replace(/[\s,]*$/, '') + stack.reverse().join('');
}

/** 结构放错层时归位（AI 常见）：
 *  · 没有 scene，却在最外层写了场景或实验室字段（如 "induction":{…}）→ 这些字段收进 scene；
 *  · scene 里混进了 asks、solution、samples 这类最外层字段（多半是少写了一个右括号）→ 提到最外层。 */
const ROOT_KEYS = ['story', 'idea', 'spec', 'title', 'stem', 'view', 'model', 'unsupported', 'constants', 'params', 'samples', 'unknowns', 'conditions', 'asks', 'solution', 'abstraction'];
const WHOLE = [...LAB_KEYS, 'circuit', 'script'];
const HOIST = ['story', 'asks', 'solution', 'samples', 'params', 'constants', 'unknowns', 'conditions', 'model', 'idea', 'title', 'stem', 'abstraction'];
export function normalizeShape(P: unknown): unknown {
  if (!P || typeof P !== 'object' || Array.isArray(P)) return P;
  const o = P as Record<string, unknown>;
  const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
  // 用不到的字段写成 null，就是没写
  const dropNull = (x: unknown): void => { if (Array.isArray(x)) x.forEach(dropNull); else if (isObj(x)) for (const k of Object.keys(x)) if (x[k] === null) delete x[k]; else dropNull(x[k]); };
  dropNull(o);
  if (!isObj(o.scene)) {
    const extra = Object.keys(o).filter((k) => !ROOT_KEYS.includes(k) && k !== 'scene');
    if (extra.length) { const sc: Record<string, unknown> = {}; for (const k of extra) { sc[k] = o[k]; delete o[k]; } o.scene = sc; }
  }
  // scene 写了，但场景的内容（ode、circuit、bodies…）落在了外面一层：放回 scene
  const fill = (from: Record<string, unknown>, sc: Record<string, unknown>, keys: readonly string[]) => { for (const k of keys) if (from[k] !== undefined && (sc[k] === undefined || Array.isArray(sc[k]) && !(sc[k] as unknown[]).length)) { sc[k] = from[k]; delete from[k]; } };
  if (isObj(o.scene)) fill(o, o.scene, [...WHOLE, 'surfaces', 'bodies', 'forces', 'collisions', 'springs', 'ropes', 'friction', 'resistance', 'kicks', 'splits', 'fields', 'em', 'until', 'tMax']);
  if (Array.isArray(o.asks)) for (const a of o.asks) if (isObj(a) && WHOLE.some((k) => isObj(a[k]))) { if (!isObj(a.scene)) a.scene = { surfaces: [], bodies: [] }; fill(a, a.scene as Record<string, unknown>, WHOLE); }
  if (isObj(o.scene)) {
    const sc = o.scene;
    for (const k of HOIST) if (k in sc && !(k in o)) { o[k] = sc[k]; delete sc[k]; }
    delete sc.story; // 文字说明归顶层；重复时采用顶层值，不成为场景错误
  }
  // 整题没有可模拟的场景（AI 判断引擎建不了模，只写了各问的式子）：给一个空场景，按代数解展示，标为未模拟验证
  if (!('scene' in o) && Array.isArray(o.asks)) { o.scene = { surfaces: [], bodies: [] }; if (!o.unsupported) o.unsupported = NO_SCENE; }
  // 线段轨道不写 kind；AI 常写成 line、segment 等
  const SEG = ['line', 'segment', 'seg', 'straight', 'incline', 'slope', 'plane', 'track', 'linear', 'pipe', 'tube', 'rail'];
  const fixSurfaces = (sc: unknown) => { if (isObj(sc) && Array.isArray(sc.surfaces)) for (const s of sc.surfaces) if (isObj(s) && typeof s.kind === 'string' && SEG.includes(s.kind.toLowerCase())) delete s.kind; };
  fixSurfaces(o.scene);
  if (Array.isArray(o.asks)) for (const a of o.asks) if (isObj(a)) fixSurfaces(a.scene);
  inOrder(o);
  // 答案全是具体数字（题目给了数值）时，samples 改了数据也没法对照答案：忽略 samples（它只用于只给字母的题）
  const letterProblem = isObj(o.params) && Object.values(o.params).some((v) => Array.isArray(v) && typeof v[2] === 'string' && v[2].includes('任取'));
  if (Array.isArray(o.samples) && Array.isArray(o.asks) && !letterProblem) {
    const ans = o.asks.filter((a) => isObj(a) && a.answer !== undefined).map((a) => (a as Record<string, unknown>).answer);
    if (ans.length && ans.every((v) => typeof v === 'number' || (typeof v === 'string' && /^\s*-?[\d.]+(e-?\d+)?\s*$/i.test(v)))) delete o.samples;
  }
  // samples 的值要求是数：AI 写成 "3/pi"，或用同一组里别的量写成 "sqrt(G*M/R)" 时，直接算出来
  const numbers = (x: unknown) => Object.fromEntries(Object.entries(isObj(x) ? x : {}).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]).filter(([, v]) => typeof v === 'number')) as Record<string, number>;
  if (Array.isArray(o.samples)) for (const g of o.samples) if (isObj(g)) for (let again = true; again;) { again = false; for (const [k, v] of Object.entries(g)) if (typeof v === 'string') { try { const x = evaluate(v, { vars: { ...numbers(o.constants), ...numbers(o.params), ...numbers(g) } }); if (Number.isFinite(x)) { g[k] = x; again = true; } } catch { /* 还差别的量，或读不懂：留给校验器报 */ } } }
  // 事件直接写成名字或时刻："at":"end"、"at":2
  const spec = (v: unknown): unknown => {
    if (typeof v === 'string' && EVENTS.has(v.trim())) return { event: v.trim() };
    if (typeof v === 'number') return { event: 'time', t: v };
    if (!isObj(v) || 'event' in v) return comparing(v);
    // 漏写 event：从别的键看得出是哪一种
    if ('time' in v && !('t' in v)) { const { time, ...rest } = v; return { event: 'time', t: time, ...rest }; }
    if ('t' in v) return { event: 'time', ...v };
    if ('when' in v && !('expr' in v)) { const { when, ...rest } = v; return comparing({ event: 'when', expr: when, ...rest }); }
    if ('expr' in v) return comparing({ event: 'when', ...v });
    if (typeof v.name === 'string') return { event: 'mark', ...v };
    const kind = Object.keys(v).find((k) => EVENTS.has(k)); if (!kind) return v;   // {"stop":"A"}、{"collide":["A","B"]}
    const { [kind]: who, ...rest } = v; return { event: kind, ...(Array.isArray(who) ? { bodies: who } : typeof who === 'string' ? { body: who } : {}), ...rest };
  };
  const fixScene = (sc: Record<string, unknown>) => {
    if ('until' in sc) sc.until = spec(sc.until);
    // 时长写在了场景最外层：只有一个实验室板块时归它，没有时就是力学的 tMax；两边都写了又不一样的留着，照常提示
    if (typeof sc.duration === 'number' || typeof sc.duration === 'string') {
      const labs = TIMED.filter((k) => isObj(sc[k])).map((k) => sc[k] as Record<string, unknown>), [home, key] = labs.length ? [labs[0], 'duration'] : [sc, 'tMax'];
      if (labs.length < 2 && (home[key] === undefined || home[key] === sc.duration)) { const v = sc.duration; delete sc.duration; home[key] = v; }
    }
    for (const [list, keys] of [['forces', ['until', 'after']], ['bodies', ['release']], ['kicks', ['when']], ['splits', ['when']]] as const) if (Array.isArray(sc[list])) for (const q of sc[list]) if (isObj(q)) { for (const k of keys) if (k in q) q[k] = spec(q[k]); if (isObj(q.drive)) for (const k of ['until', 'after']) if (k in q.drive) q.drive[k] = spec(q.drive[k]); }
  };
  // 事件名写成了实验室的节点名（如 "p1进入B_region"）：改成 {"event":"mark","name":…}
  const fixEvents = (x: unknown): void => {
    if (Array.isArray(x)) { x.forEach(fixEvents); return; }
    if (!isObj(x)) return;
    if (typeof x.event === 'string' && !EVENTS.has(x.event) && /[\u4e00-\u9fa5]/.test(x.event) && x.name === undefined) { x.name = x.event; x.event = 'mark'; }
    // 事件自己的 from、to 是轨道名，不动；场景里的 at、from、to 是位置和端点，也不动
    if (x.event === 'when') Object.assign(x, comparing(x));
    for (const k of ['at', 'from', 'to', 'just']) if (k in x && !('event' in x)) x[k] = spec(x[k]);
    if (typeof x.eq === 'string') x.eq = equation(x.eq);
    if (isObj(x.times)) for (const [k, v] of Object.entries(x.times)) x.times[k] = spec(v);
    for (const [k, v] of Object.entries(x)) if (v && typeof v === 'object' && k !== 'scene') fixEvents(v);
    if (isObj(x.scene)) fixScene(x.scene);
  };
  for (const x of [o, ...(Array.isArray(o.asks) ? o.asks : [])]) if (isObj(x) && Array.isArray(x.conditions)) { x.conditions.forEach(twoSides); x.conditions = x.conditions.flatMap(eachZero); }
  if (Array.isArray(o.asks)) fixEvents(o.asks);
  if (Array.isArray(o.conditions)) fixEvents(o.conditions);
  if (isObj(o.solution)) fixEvents(o.solution);
  if (isObj(o.scene)) fixScene(o.scene);
  // samples 里写了不是参数的键（如常量 g）：去掉
  if (Array.isArray(o.samples) && isObj(o.params)) for (const g of o.samples) if (isObj(g)) for (const k of Object.keys(g)) if (!(k in (o.params as object))) delete g[k];
  // expr 写成空字符串：当作没写（只给答案的小问）
  if (Array.isArray(o.asks)) for (const a of o.asks) if (isObj(a) && typeof a.expr === 'string' && !a.expr.trim()) delete a.expr;
  // 物体写了 start / startAt / delay（延时出发）：转成 release
  const fixStart = (sc: unknown) => { if (!isObj(sc) || !Array.isArray(sc.bodies)) return; for (const b of sc.bodies) if (isObj(b) && b.release === undefined) for (const k of ['start', 'startAt', 'delay', 'startTime']) if (b[k] !== undefined) { const v = b[k]; b.release = typeof v === 'number' || typeof v === 'string' ? { event: 'time', t: v } : v; delete b[k]; break; } };
  fixStart(o.scene); if (Array.isArray(o.asks)) for (const a of o.asks) if (isObj(a)) fixStart(a.scene);
  // samples 只应含第二组：AI 常把第一组（与 params 相同）也写进去，去掉与 params 完全相同的那组；数值都由题目给定时，只写了和第一组相同的一组也去掉
  if (Array.isArray(o.samples) && (o.samples.length > 1 || !letterProblem) && isObj(o.params)) {
    const pv = (k: string) => { const p = (o.params as Record<string, unknown>)[k]; return Array.isArray(p) ? p[0] : p; };
    const same = (g: unknown) => isObj(g) && Object.keys(g).length > 0 && Object.entries(g).every(([k, v]) => pv(k) === v || (typeof v === 'number' && typeof pv(k) === 'number' && Math.abs(v - (pv(k) as number)) <= 1e-12 * Math.max(1, Math.abs(v))));
    const rest = o.samples.filter((g) => !same(g));
    // 给了好几组时，用和第一组差别最大的那组：换掉的字母越多，越能看出式子错在哪
    const changed = (g: unknown) => isObj(g) ? Object.entries(g).filter(([k, v]) => pv(k) !== v).length : 0;
    if (rest.length >= 1) o.samples = [rest.reduce((a, b) => changed(b) > changed(a) ? b : a)]; else if (!letterProblem) delete o.samples;
  }
  secondGroup(o);
  if (Array.isArray(o.asks)) { looseAsks(o); momentsByName(o); sharedUnknowns(o); }
  for (const sc of [o.scene, ...(Array.isArray(o.asks) ? o.asks.map((a) => isObj(a) ? a.scene : undefined) : [])]) if (isObj(sc)) { looseScene(sc, o); placesByX(sc, o); }
  return o;
}

/** 自己带 duration 的板块 */
const TIMED = ['circuit', 'em', 'optics', 'gas', 'wave', 'electro', 'atom', 'ac', 'induction', 'gravity', 'experiment', 'particle', 'ode', 'statics', 'nuclear', 'slit', 'fluid', 'forced', 'lc'];
const COMPARE = ['<', '>', '<=', '>=', '==', '!='];
/** when 要写一个穿过 0 的量；写成比较（x(A)>=2）时，就是“x(A)-2 由负变正”的那一刻 */
function comparing(v: unknown): unknown {
  if (!obj(v) || v.event !== 'when' || typeof v.expr !== 'string') return v;
  try { const e = parseExpression(v.expr.replace(/(?<![<>=!])=(?!=)/g, '==')); if (e.kind !== 'binary' || !COMPARE.includes(e.op)) return v; return { ...v, expr: `${sourceOf(e.left)}-${sourceOf(e.right)}`, ...(v.dir === undefined && /[<>]/.test(e.op) ? { dir: e.op.startsWith('>') ? 1 : -1 } : {}) }; } catch { return v; }
}
/** 条件写成等式（v(A)=v(B)）：移到一边，等于 0 */
/** 条件写成两半（expr 等于 equals / value，或 eq 写成 [左, 右]）：合成一个等式 */
function twoSides(q: unknown) {
  if (!obj(q)) return; const one = (v: unknown) => typeof v === 'string' || typeof v === 'number';
  if (Array.isArray(q.eq) && q.eq.length === 2 && q.eq.every(one)) { q.eq = `(${q.eq[0]})-(${q.eq[1]})`; return; }
  if (q.eq !== undefined || !one(q.expr)) return;
  const k = ['equals', 'equal', 'value', 'answer', 'target'].find((k) => one(q[k])); if (!k && !String(q.expr).includes('=')) return;
  q.eq = k ? `(${q.expr})-(${q[k]})` : q.expr; delete q.expr; if (k) delete q[k];
}
/** 几个平方（或绝对值）加起来等于 0，就是每一个都等于 0：拆成几个条件。合在一起时单位不同，大的会盖住小的 */
function eachZero(q: unknown): unknown[] {
  if (!obj(q) || typeof q.eq !== 'string') return [q];
  let e: Expr; try { e = parseExpression(q.eq); } catch { return [q]; }
  const parts: Expr[] = [], take = (x: Expr): boolean => {
    if (x.kind === 'binary' && x.op === '+') return take(x.left) && take(x.right);
    if (x.kind === 'binary' && x.op === '^' && x.right.kind === 'number' && x.right.value > 0 && x.right.value % 2 === 0) { parts.push(x.left); return true; }
    if (x.kind === 'call' && x.name === 'abs' && x.args.length === 1) { parts.push(x.args[0]); return true; }
    return false;
  };
  return take(e) && parts.length > 1 ? parts.map((x) => ({ ...q, eq: sourceOf(x) })) : [q];
}
function equation(s: string): string {
  try { const e = parseExpression(s.replace(/(?<![<>=!])=(?!=)/g, '==')); return e.kind === 'binary' && e.op === '==' ? `${sourceOf(e.left)}-${sourceOf(e.right)}` : s; } catch { return s; }
}
/** 时刻直接写成别名（"at":"t_col"）：换成 times 里声明的那个事件；写成已知的时间（"t1"、"2*T"）就是那一时刻；中文名是标记事件 */
function momentsByName(o: Record<string, unknown>) {
  const asks = (o.asks as unknown[]).filter(obj), all = new Map<string, unknown>(), known = new Set([o.constants, o.params, o.unknowns].flatMap((x) => obj(x) ? Object.keys(x) : []));
  for (const a of asks) if (obj(a.times)) for (const [k, v] of Object.entries(a.times)) if (obj(v)) all.set(k, all.has(k) && JSON.stringify(all.get(k)) !== JSON.stringify(v) ? undefined : v);
  const find = (v: string, own: unknown): unknown => {
    const s = v.trim(), hit = obj(own) && obj(own[s]) ? own[s] : all.get(s); if (hit) return hit;
    try { const d = dependencies(s); if (!d.calls.size && [...d.names].every((n) => known.has(n) || n === 'pi')) return { event: 'time', t: s }; } catch { /* 不是式子 */ }
    return /[\u4e00-\u9fa5]/.test(s) ? { event: 'mark', name: s } : undefined;
  };
  // 找不到时：小问的时刻原样留着，由检查指出来；讲解步骤的去掉
  const put = (x: Record<string, unknown>, k: string, own: unknown, drop = false): boolean => { if (typeof x[k] !== 'string') return true; const v = find(x[k] as string, own); if (v) x[k] = v; else if (drop) delete x[k]; return !!v; };
  for (const a of asks) {
    put(a, 'at', a.times);
    if (obj(a.times)) for (const k of Object.keys(a.times)) put(a.times, k, Object.fromEntries(Object.entries(a.times).filter(([q]) => q !== k)));
    if (obj(a.vals)) for (const v of Object.values(a.vals)) if (obj(v)) put(v, 'at', a.times);
    const steps = obj(o.solution) ? o.solution[a.id as string] : undefined;
    if (Array.isArray(steps)) for (const s of steps) if (obj(s)) {
      put(s, 'at', a.times, true); if (obj(s.check)) put(s.check, 'at', { ...(obj(a.times) ? a.times : {}), ...(obj(s.check.times) ? s.check.times : {}) }, true);
      if (obj(s.basis) && ![put(s.basis, 'from', a.times), put(s.basis, 'to', a.times)].every(Boolean)) delete s.basis;
    }
  }
}
/** 未知数只写在某一问上，主场景却用到了它：顶层也声明一份 */
function sharedUnknowns(o: Record<string, unknown>) {
  const used = JSON.stringify([o.scene, o.params]), given = new Set([o.constants, o.params, o.unknowns].flatMap((x) => obj(x) ? Object.keys(x) : []));
  for (const a of o.asks as unknown[]) if (obj(a) && obj(a.unknowns) && !obj(a.scene)) for (const [k, v] of Object.entries(a.unknowns)) if (!given.has(k) && new RegExp(`(?<![\\w\\u0370-\\u03ff\\u4e00-\\u9fa5])${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w\\u0370-\\u03ff\\u4e00-\\u9fa5])`).test(used)) { if (!obj(o.unknowns)) o.unknowns = {}; (o.unknowns as Record<string, unknown>)[k] ??= v; }
}
/** 水平轨道上的 at 是离起点的距离，常被写成坐标：有物体按距离算落在轨道外、按坐标算正好在轨道上时，这条轨道上写的都是坐标 */
function placesByX(sc: Record<string, unknown>, o: Record<string, unknown>) {
  if (!Array.isArray(sc.surfaces) || !Array.isArray(sc.bodies)) return;
  const vars: Record<string, number> = { g: 9.8 }, num = (x: unknown) => { try { const v = typeof x === 'number' ? x : evaluate(x as string, { vars }); return Number.isFinite(v) ? v : undefined; } catch { return undefined; } };
  for (const list of [o.constants, o.params]) if (obj(list)) for (const [k, v] of Object.entries(list)) { const q = num(Array.isArray(v) ? v[0] : v); if (q !== undefined) vars[k] = q; }
  for (const s of sc.surfaces) {
    if (!obj(s) || s.kind !== undefined || !Array.isArray(s.from) || !Array.isArray(s.to)) continue;
    const [x0, y0, x1, y1] = [s.from[0], s.from[1], s.to[0], s.to[1]].map(num); if ([x0, y0, x1, y1].some((v) => v === undefined) || Math.abs(y1! - y0!) > 1e-9 || x0 === x1) continue;
    const L = Math.abs(x1! - x0!), low = Math.min(x0!, x1!), high = Math.max(x0!, x1!), here = sc.bodies.filter((b): b is Record<string, unknown> => obj(b) && b.on === s.id && b.at !== undefined && b.x === undefined), at = here.map((b) => num(b.at));
    if (!at.length || at.some((v) => v === undefined || v < low - 1e-9 || v > high + 1e-9) || !at.some((v) => v! < -1e-9 || v! > L + 1e-9)) continue;
    for (const b of here) { b.x = b.at; delete b.at; }
    if (obj(s.marks)) for (const [k, v] of Object.entries(s.marks)) { const m = num(v); if (m !== undefined && m >= low - 1e-9 && m <= high + 1e-9) s.marks[k] = x1! > x0! ? `(${v})-(${s.from[0]})` : `(${s.from[0]})-(${v})`; }
  }
}

const obj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
/** 已知量的式子里用到了写在后面的已知量：引擎按先后算，这里按谁用到谁排好（没用到的保持原来的顺序） */
function inOrder(o: Record<string, unknown>) {
  // 常量的式子里用到了已知量或未知量：它其实是推出来的量，放到已知量后面一起算
  if (obj(o.constants) && (obj(o.params) || obj(o.unknowns))) {
    const given = new Set([o.params, o.unknowns].flatMap((x) => obj(x) ? Object.keys(x) : [])), list = o.constants, moved: string[] = [];
    for (let grew = true; grew;) { grew = false; for (const [k, v] of Object.entries(list)) if (!moved.includes(k) && !given.has(k) && typeof v === 'string') try { if ([...dependencies(v).names].some((n) => given.has(n) || moved.includes(n))) { moved.push(k); grew = true; } } catch { /* 式子读不懂，后面会报 */ } }
    if (moved.length) { o.constants = Object.fromEntries(Object.entries(list).filter(([k]) => !moved.includes(k))); o.params = { ...(obj(o.params) ? o.params : {}), ...Object.fromEntries(moved.map((k) => [k, list[k]])) }; }
  }
  for (const key of ['constants', 'params']) {
    const all = o[key]; if (!obj(all)) continue;
    const keys = Object.keys(all), done: Record<string, unknown> = {}, open = new Set<string>();
    const put = (k: string) => {
      if (Object.hasOwn(done, k) || open.has(k)) return; open.add(k);
      const v = Array.isArray(all[k]) ? (all[k] as unknown[])[0] : all[k];
      if (typeof v === 'string') try { for (const d of dependencies(v).names) if (d !== k && Object.hasOwn(all, d)) put(d); } catch { /* 式子读不懂，后面会报 */ }
      done[k] = all[k];
    };
    keys.forEach(put); if (Object.keys(done).some((k, i) => k !== keys[i])) o[key] = done;
  }
}
/** “数值任取”的第二组：漏写的沿用第一组（第一组不取 1，单这一组就能查出写错的次数）；两组都取了 1 时，第二组改成 1.2，不然少乘或多乘这个量看不出来 */
function secondGroup(o: Record<string, unknown>) {
  const g = Array.isArray(o.samples) ? o.samples[0] : undefined; if (!obj(g) || !obj(o.params)) return;
  for (const [k, p] of Object.entries(o.params)) {
    if (!Array.isArray(p) || typeof p[2] !== 'string' || !p[2].includes('数值任取') || typeof p[0] !== 'number') continue;
    if (!(k in g)) g[k] = p[0];
    if (p[0] === 1 && g[k] === 1) g[k] = 1.2;
  }
}
/** 小问、选项、解答步骤的几种常见写法 */
function looseAsks(o: Record<string, unknown>) {
  const asks = o.asks as unknown[];
  for (const [i, a] of asks.entries()) {
    if (!obj(a)) continue;
    if (typeof a.id === 'number') a.id = String(a.id);
    if (a.id === undefined) a.id = obj(a.option) && typeof a.option.label === 'string' ? a.option.label : String(i + 1);
    if (obj(a.option)) { a.option.label ??= a.id; if (typeof a.option.label === 'number') a.option.label = String(a.option.label); a.option.text ??= typeof a.text === 'string' && a.text ? a.text : a.option.label; }
    // 判断式写在了小问上：是选项就归到 option；不是选项的小问没有地方核对它，去掉
    if (a.claim !== undefined) { if (obj(a.option) && a.option.claim === undefined) a.option.claim = a.claim; delete a.claim; }
    // 条件、未知数写进了这一问自己的场景里：提到这一问上
    if (obj(a.scene)) for (const k of ['unknowns', 'conditions', 'at', 'times', 'vals']) if (k in a.scene) { if (!(k in a)) a[k] = a.scene[k]; delete a.scene[k]; }
    // 解答写在了小问里
    if (a.solution !== undefined) { const s = obj(a.solution) ? a.solution[a.id as string] ?? Object.values(a.solution)[0] : a.solution; if (!obj(o.solution)) o.solution ??= {}; if (obj(o.solution) && !(a.id as string in o.solution)) o.solution[a.id as string] = s; delete a.solution; }
    // 答案写成了文字（“正确”“向左”）或一个引擎读数：文字归到 answerText；读数不是独立的答案，去掉，不拿它冒充核对
    if (typeof a.answer === 'string') {
      const s = a.answer.trim();
      if (/^[\u4e00-\u9fa5（）()，。、；：,;: ]+$/.test(s) && /[\u4e00-\u9fa5]/.test(s) || /[，。；：]/.test(s)) { a.answerText ??= s; delete a.answer; }
      else if (new RegExp(`(?<![\\w\\u4e00-\\u9fa5])(${Object.keys(SNAP_ARITY).join('|')})\\s*\\(`).test(s) && (a.expr !== undefined || a.option !== undefined)) delete a.answer;
    }
  }
  if (Array.isArray(o.solution)) o.solution = obj(asks[0]) ? { [asks[0].id as string]: o.solution } : {};
  if (!obj(o.solution)) return;
  for (const [id, list] of Object.entries(o.solution)) {
    const steps = Array.isArray(list) ? list : list ? [list] : [];
    o.solution[id] = steps.map((s) => typeof s === 'string' ? { say: s } : s).filter(obj);
    for (const s of o.solution[id] as Record<string, unknown>[]) {
      if (obj(s.basis) && typeof s.basis.obj === 'string') s.basis.obj = [s.basis.obj];
      if (obj(s.check) && (s.check.expr === undefined || s.check.value === undefined || s.check.value === null)) delete s.check;   // 只写了一半的核对项没法核对，当讲解
    }
  }
  solutionKeys(o);
}
/** 解答的编号和小问对不上：编号写法不同的（“（1）”“第1问”）改成小问的编号；1 对 (1a)(1b) 由解答读取时处理；剩下的个数正好和还没有解答的小问一样多时按顺序对上；还对不上的，没有地方放，去掉 */
function solutionKeys(o: Record<string, unknown>) {
  const sol = o.solution; if (!obj(sol)) return;
  const ids = (o.asks as unknown[]).filter(obj).map((a) => String(a.id)), plain = (s: string) => s.replace(/第|问|小题|题|步|选项|part|ask|q(?=\d)|[()（）\[\]【】.。、:：\s_-]/gi, '').toLowerCase();
  const covers = (k: string) => ids.includes(k) || ids.some((id) => id.startsWith(k));
  for (const k of Object.keys(sol)) if (!covers(k)) { const hit = ids.filter((id) => plain(id) === plain(k)); if (hit.length === 1 && !(hit[0] in sol)) { sol[hit[0]] = sol[k]; delete sol[k]; } }
  const extra = Object.keys(sol).filter((k) => !covers(k)), bare = ids.filter((id) => !(id in sol) && !Object.keys(sol).some((k) => id.startsWith(k)));
  if (extra.length && extra.length === bare.length) extra.forEach((k, i) => { sol[bare[i]] = sol[k]; delete sol[k]; });
  else for (const k of extra) { const parent = ids.find((id) => k.startsWith(id)); if (parent) sol[parent] = [...(sol[parent] as unknown[] ?? []), ...(sol[k] as unknown[])]; delete sol[k]; }   // “1a”“1b”归到 (1)
}
/** 斜面上的运动按“正对斜面看”画，每个物体都手写了沿斜面向下的 m*g*sinθ，却忘了写 plane:"horizontal"：不补上，引擎会再加一份竖直向下的重力 */
function slopeSeenFromAbove(sc: Record<string, unknown>, o: Record<string, unknown>) {
  if (sc.plane !== undefined || !Array.isArray(sc.forces) || !Array.isArray(sc.bodies)) return;
  const vars: Record<string, number> = { g: 9.8 }, num = (x: unknown) => { try { return evaluate(x as string, { vars }); } catch { return NaN; } };
  for (const g of [o.constants, o.params]) for (const [k, p] of Object.entries(obj(g) ? g : {})) { const v = num(Array.isArray(p) ? p[0] : p); if (Number.isFinite(v)) vars[k] = v; }
  const pulled = (b: Record<string, unknown>) => (sc.forces as unknown[]).some((f) => { if (!obj(f) || f.on !== b.id || !Array.isArray(f.F) || num(f.F[0]) !== 0 || typeof f.F[1] !== 'string' || !/\bg\b/.test(f.F[1]) || !/sin/.test(f.F[1])) return false; const k = -num(f.F[1]) / (num(b.m) * vars.g); return k > .01 && k < .999; });
  const free = sc.bodies.filter((b): b is Record<string, unknown> => obj(b) && !b.locked && b.from === undefined); if (free.length && free.every(pulled)) sc.plane = 'horizontal';
}
/** 场景的几种常见写法 */
function looseScene(sc: Record<string, unknown>, o: Record<string, unknown>) {
  // 电磁感应的几种场景直接写在最外层：scene.rails → scene.induction.kind
  for (const k of ['rails', 'frame', 'rotate', 'coil']) if (obj(sc[k]) && sc.induction === undefined) { sc.induction = { kind: k, ...sc[k] as Record<string, unknown> }; delete sc[k]; }
  odeNames(sc); circuitNames(sc); acNames(sc); slopeSeenFromAbove(sc, o);
  // 轨道两种写法都写了（from+to 和 dir+length）：两端点已经够了
  if (Array.isArray(sc.surfaces)) for (const s of sc.surfaces) if (obj(s) && Array.isArray(s.from) && Array.isArray(s.to)) { delete s.dir; delete s.length; }
  // 实验室套在另一个实验室里（"optics":{"slit":{…}}）：外层没有自己的内容时，取里层
  for (const k of LAB_KEYS) {
    const lab = sc[k]; if (!obj(lab)) continue;
    const inner = LAB_KEYS.find((q) => q !== k && obj(lab[q])); if (!inner || inner in sc) continue;
    if (Object.keys(lab).every((q) => q === inner || ['n0', 'duration', 'view', 'range', 'color', 'g', 'notes', 'label'].includes(q))) { sc[inner] = lab[inner]; delete sc[k]; }
  }
  // 画面文字写成 {"text":[x,y,"内容"]}：引擎的写法是 {"text":[x,y],"s":"内容"}
  const words = (x: unknown): void => {
    if (Array.isArray(x)) { x.forEach(words); return; } if (!obj(x)) return;
    if (Array.isArray(x.text) && x.text.length === 3 && typeof x.text[2] === 'string' && x.s === undefined) { x.s = x.text[2]; x.text = x.text.slice(0, 2); }
    Object.values(x).forEach(words);
  };
  for (const k of LAB_KEYS) words(sc[k]); words(sc.script);
  // 核反应里的质量数、电荷数写成了参数名：换成数
  const left = obj(sc.nuclear) && obj(sc.nuclear.reaction) ? sc.nuclear.reaction : undefined;
  if (left) {
    const vars: Record<string, number> = {};
    for (const g of [o.constants, o.params]) for (const [k, p] of Object.entries(obj(g) ? g : {})) try { vars[k] = evaluate((Array.isArray(p) ? p[0] : p) as string, { vars }); } catch { /* 用不到就算了 */ }
    for (const side of ['left', 'right']) if (Array.isArray(left[side])) for (const n of left[side]) if (Array.isArray(n)) for (const i of [1, 2]) if (typeof n[i] === 'string') try { n[i] = evaluate(n[i], { vars }); } catch { /* 留给检查说明 */ }
  }
}
