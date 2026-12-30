// AI 给自写方程（ode）、电路（circuit）起的别的字段名，在检查之前换成引擎认的写法；电路没写接点位置时自动排版。
// 只换名字、不补物理：换不了的原样留着，由后面的检查说明。
import { parseExpression, sourceOf } from './expr.ts';

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => !!x && typeof x === 'object' && !Array.isArray(x);
/** 把 from 里第一个出现的名字改成 to（to 已经有了就不动） */
function rename(o: Obj, to: string, from: string[]) {
  if (o[to] !== undefined) return;
  const k = from.find((q) => o[q] !== undefined); if (k === undefined) return;
  o[to] = o[k]; delete o[k];
}

// ---------- 自写方程 ----------
const RATES = ['rate', 'equations', 'equation', 'derivatives', 'derivative', 'derivs', 'deriv', 'odes', 'rhs', 'eqs', 'd'], STATE = ['states', 'initial', 'init', 'y0', 'initialState'];
/** 变化率的键写成 dy/dt、d(y)/dt、dydt、y'、y_dot 时，找出它说的是哪个状态量 */
const stateOf = (k: string, states: string[]) => {
  const s = k.replace(/\s+/g, ''); if (states.includes(s)) return s;
  const m = /^d\(?(.+?)\)?\/dt$/.exec(s) ?? /^d(.+)dt$/.exec(s) ?? /^(.+?)(?:'|′|_dot|dot|̇)$/.exec(s) ?? /^dot_?(.+)$/.exec(s);
  return m && states.includes(m[1]) ? m[1] : undefined;
};
/** 事件的判断式写成比较（x>=L）：换成穿过 0 的量，带上方向 */
function crossing(e: Obj) {
  if (typeof e.when !== 'string') return;
  try {
    const q = parseExpression(e.when.replace(/(?<![<>=!])=(?!=)/g, '==')); if (q.kind !== 'binary') return;
    // “条件 && 约束”：能算出穿过时刻的那个比较当判断式，其余的当附加条件
    if (q.op === '&&' && q.left.kind === 'binary' && ['<', '>', '<=', '>=', '=='].includes(q.left.op)) { e.guard = e.guard === undefined ? sourceOf(q.right) : `(${e.guard})&&(${sourceOf(q.right)})`; e.when = sourceOf(q.left); return crossing(e); }
    if (!['<', '>', '<=', '>=', '=='].includes(q.op)) return;
    e.when = `${sourceOf(q.left)}-(${sourceOf(q.right)})`; if (e.dir === undefined && q.op !== '==') e.dir = q.op.startsWith('>') ? 1 : -1;
  } catch { /* 不是式子：留给检查说明 */ }
}
export function odeNames(sc: Obj) {
  const s = sc.script;
  if (isObj(s) && sc.ode === undefined && [...STATE, 'state'].some((k) => isObj(s[k])) && [...RATES, 'rates'].some((k) => s[k] !== undefined)) { sc.ode = s; delete sc.script; }
  const o = sc.ode; if (!isObj(o)) return;
  delete o.mode; delete o.type;
  rename(o, 'state', STATE); rename(o, 'rates', RATES); rename(o, 'vals', ['readouts', 'outputs', 'derived', 'aux', 'readings', 'observables']); rename(o, 'duration', ['tMax', 'tEnd', 'T', 'time']); rename(o, 'events', ['marks']);
  if (Array.isArray(o.rates)) { const list = o.rates.map((x) => typeof x === 'string' ? /^([^=]+)=(?!=)(.+)$/.exec(x) : null); if (list.every(Boolean)) o.rates = Object.fromEntries(list.map((m) => [m![1].trim(), m![2].trim()])); }
  if (isObj(o.state) && isObj(o.rates)) { const names = Object.keys(o.state); o.rates = Object.fromEntries(Object.entries(o.rates).map(([k, v]) => { const q = stateOf(k, names); return [q && (q === k || !(q in (o.rates as Obj))) ? q : k, v]; })); }
  // 线段、箭头写成平铺的四个数：[x1,y1,x2,y2] → [[x1,y1],[x2,y2]]
  if (Array.isArray(o.draw)) for (const q of o.draw) if (isObj(q)) for (const k of ['line', 'arrow']) { const p = q[k]; if (Array.isArray(p) && p.length >= 4 && p.length % 2 === 0 && p.every((x) => typeof x !== 'object')) q[k] = Array.from({ length: p.length / 2 }, (_, i) => [p[2 * i], p[2 * i + 1]]); }
  if (isObj(o.events)) o.events = Object.entries(o.events).map(([name, v]) => isObj(v) ? { name, ...v } : { name, when: v });
  if (Array.isArray(o.events)) for (const e of o.events) if (isObj(e)) {
    rename(e, 'name', ['label', 'id', 'event']); rename(e, 'when', ['expr', 'condition', 'cond', 'trigger', 'zero']); rename(e, 'stop', ['terminal', 'end']); rename(e, 'set', ['do', 'action', 'update', 'reset', 'assign']); rename(e, 'dir', ['direction']); rename(e, 'guard', ['if', 'only']);
    if (typeof e.dir === 'string') { const d = /^(\+|\+1|1|up|rising|increasing)$/i.test(e.dir) ? 1 : /^(-|-1|down|falling|decreasing)$/i.test(e.dir) ? -1 : undefined; if (d) e.dir = d; else delete e.dir; }
    if (e.dir === 0) delete e.dir;
    crossing(e);
  }
}

// ---------- 电路 ----------
const KINDS: Record<string, string[]> = {
  battery: ['battery', 'source', 'voltagesource', 'emf', 'cell', 'dcsource', 'acsource', 'power', 'supply', '电源', '电池'],
  R: ['r', 'resistor', 'resistance', 'load', '电阻', '定值电阻'], lamp: ['lamp', 'bulb', 'light', '灯泡', '小灯泡', '灯'],
  rheostat: ['rheostat', 'variableresistor', 'resistancebox', 'resistorbox', '滑动变阻器', '变阻器', '电阻箱'],
  wire: ['wire', 'line', 'conductor', '导线'], switch: ['switch', 'key', '开关', '电键', '单刀单掷开关'],
  ammeter: ['ammeter', 'a', 'milliammeter', 'galvanometer', '电流表', '毫安表', '微安表', '灵敏电流计'], voltmeter: ['voltmeter', 'v', 'millivoltmeter', '电压表', '毫伏表'], capacitor: ['capacitor', 'c', 'cap', '电容', '电容器'],
};
const kindOf = (x: unknown) => { if (typeof x !== 'string') return undefined; const s = x.replace(/[\s_-]/g, '').toLowerCase(); return Object.keys(KINDS).find((k) => KINDS[k].includes(s)); };
// ---------- 交流电 ----------
const CHAIN: Record<string, string[]> = { T: ['t', 'transformer', '变压器', '理想变压器', '升压变压器', '降压变压器'], R: ['r', 'resistor', 'resistance', 'line', 'wire', '电阻', '输电线', '导线', '线路'], load: ['load', 'user', 'lamp', 'bulb', '负载', '用户', '用电器', '灯泡'] };
/** 课本里降压变压器的匝数记作 n3、n4，电压、电流记作 U3、U4…；引擎里每个变压器都是 n1（原线圈）、n2（副线圈） */
export function acNames(sc: Obj) {
  const c = sc.ac; if (!isObj(c)) return;
  rename(c, 'chain', ['elements', 'components', 'parts', 'items', 'line']);
  if (isObj(c.source)) { rename(c.source, 'U', ['Urms', 'E', 'emf', 'voltage']); rename(c.source, 'Um', ['Umax', 'Em', 'peak']); rename(c.source, 'f', ['freq', 'frequency']); rename(c.source, 'w', ['omega', 'ω']); }
  if (!Array.isArray(c.chain)) return;
  for (const e of c.chain) {
    if (!isObj(e)) continue; rename(e, 'kind', ['type']); rename(e, 'id', ['name', 'label']);
    const said = String(e.kind ?? '').replace(/[\s_-]/g, '').toLowerCase(), kind = Object.keys(CHAIN).find((k) => CHAIN[k].includes(said)); if (kind) e.kind = kind;
    if (e.kind === 'T') { rename(e, 'n1', ['n3', 'N1', 'N3', 'np', 'primary']); rename(e, 'n2', ['n4', 'N2', 'N4', 'ns', 'secondary']); }
    else if (kind) rename(e, 'R', ['resistance', 'r', 'value']);
  }
}
const PAIRS = [['from', 'to'], ['n1', 'n2'], ['p', 'n'], ['pos', 'neg'], ['plus', 'minus'], ['positive', 'negative'], ['start', 'end'], ['node1', 'node2'], ['left', 'right']];
export function circuitNames(sc: Obj) {
  const c = sc.circuit; if (!isObj(c)) return;
  rename(c, 'elements', ['components', 'parts', 'items', 'devices']); rename(c, 'nodes', ['points', 'junctions']);
  if (isObj(c.elements)) c.elements = Object.entries(c.elements).map(([id, v]) => isObj(v) ? { id, ...v } : v);
  if (!Array.isArray(c.elements) || !c.elements.every(isObj)) return;
  for (const e of c.elements as Obj[]) {
    rename(e, 'id', ['name', 'label']); const kind = kindOf(e.kind) ?? kindOf(e.type) ?? (e.kind === undefined && e.type === undefined ? kindOf(String(e.id ?? '').replace(/\d+$/, '')) : undefined); if (kind) { e.kind = kind; delete e.type; }
    for (const k of ['nodes', 'between', 'ends', 'terminals', 'pins', 'connect']) if (e.a === undefined && e.b === undefined && Array.isArray(e[k]) && (e[k] as unknown[]).length === 2) { [e.a, e.b] = e[k] as unknown[]; delete e[k]; }
    for (const [p, q] of PAIRS) if (e.a === undefined && e.b === undefined && typeof e[p] === 'string' && typeof e[q] === 'string') { e.a = e[p]; e.b = e[q]; delete e[p]; delete e[q]; }
    for (const k of ['a', 'b']) if (typeof e[k] === 'number') e[k] = String(e[k]);
    if (kind === 'battery') { rename(e, 'E', ['emf', 'voltage', 'U', 'V', 'value']); rename(e, 'r', ['internal', 'internalResistance', 'rin', 'R', 'resistance']); }
    else if (kind === 'capacitor') rename(e, 'C', ['capacitance', 'value']);
    else if (kind === 'switch') { if (e.on === undefined && e.open !== undefined) { e.on = typeof e.open === 'boolean' ? +!e.open : `1-(${e.open})`; delete e.open; } rename(e, 'on', ['closed', 'state']); if (e.on === 'closed' || e.on === '闭合') e.on = 1; if (e.on === 'open' || e.on === '断开') e.on = 0; }
    else if (kind && kind !== 'wire') rename(e, 'R', ['resistance', 'r', 'Rg', 'internalResistance', 'internal', 'value', 'ohm', 'ohms']);
  }
  if (Array.isArray(c.nodes)) {   // 接点写成了数组：只有名字，或 {id, at}
    const list = c.nodes, at = (x: unknown) => isObj(x) ? (x.at ?? x.pos ?? x.position ?? (x.x !== undefined && x.y !== undefined ? [x.x, x.y] : undefined)) : undefined, id = (x: unknown) => isObj(x) ? String(x.id ?? x.name ?? '') : String(x);
    c.nodes = list.every((x) => Array.isArray(at(x))) ? Object.fromEntries(list.map((x) => [id(x), at(x)])) : undefined;
  } else if (isObj(c.nodes)) for (const [k, v] of Object.entries(c.nodes)) if (isObj(v) && v.x !== undefined && v.y !== undefined) (c.nodes as Obj)[k] = [v.x, v.y];
  const els = c.elements as Obj[], ends = els.every((e) => typeof e.a === 'string' && typeof e.b === 'string' && e.a !== e.b);
  if (ends && (!isObj(c.nodes) || !Object.values(c.nodes).some((v) => Array.isArray(v)))) layout(c, els as { id: string; kind: string; a: string; b: string }[]);
}
/** 没写接点位置：每个接点是一条竖线，按离电源正极的远近从左到右排；每个元件横着占一行，跨得远的在外圈。行与行之间用导线连上 */
function layout(c: Obj, els: { id: string; kind: string; a: string; b: string }[]) {
  const names = [...new Set(els.flatMap((e) => [e.a, e.b]))], src = els.find((e) => e.kind === 'battery') ?? els[0], far = new Map([[src.a, 0]]), queue = [src.a];
  while (queue.length) { const n = queue.shift()!; for (const e of els) if (e !== src) for (const [p, q] of [[e.a, e.b], [e.b, e.a]]) if (p === n && !far.has(q)) { far.set(q, far.get(n)! + 1); queue.push(q); } }
  const order = names.filter((n) => n !== src.b).sort((p, q) => (far.get(p) ?? 1e9) - (far.get(q) ?? 1e9)); order.push(src.b);   // 负极放最右
  const col = new Map(order.map((n, i) => [n, i])), span = (e: { a: string; b: string }) => [Math.min(col.get(e.a)!, col.get(e.b)!), Math.max(col.get(e.a)!, col.get(e.b)!)];
  const rows: { lo: number; hi: number }[][] = [], rowOf = new Map<object, number>();
  for (const e of [...els].sort((p, q) => (q === src ? 1 : 0) - (p === src ? 1 : 0) || (span(q)[1] - span(q)[0]) - (span(p)[1] - span(p)[0]))) {
    const [lo, hi] = span(e); let r = e === src ? 0 : 1; while (rows[r]?.some((x) => lo < x.hi && x.lo < hi)) r++;
    (rows[r] ??= []).push({ lo, hi }); rowOf.set(e, r);
  }
  const nodes: Record<string, [number, number]> = {}, wires: Obj[] = [], W = 4, H = 2.4;
  for (const n of order) {
    const used = [...new Set(els.filter((e) => e.a === n || e.b === n).map((e) => rowOf.get(e)!))].sort((p, q) => p - q), key = (r: number) => r === used[0] ? n : `${n}·${r}`;
    used.forEach((r, i) => { nodes[key(r)] = [col.get(n)! * W, -r * H]; if (i) wires.push({ id: `导线${n}·${r}`, kind: 'wire', a: key(used[i - 1]), b: key(r) }); });
    for (const e of els) for (const k of ['a', 'b'] as const) if (e[k] === n) (e as Obj)[`_${k}`] = key(rowOf.get(e)!);
  }
  for (const e of els as unknown as Obj[]) { e.a = e._a; e.b = e._b; delete e._a; delete e._b; }
  c.nodes = nodes; (c.elements as Obj[]).push(...wires);
}
