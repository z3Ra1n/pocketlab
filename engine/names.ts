// AI 写式子时常见的几种写法差别，在检查之前统一成引擎的写法：
//   · 量的名字直接写（vy_粒子、v_A）→ val(vy_粒子)、v(A)；反过来 val(v0) 里的 v0 只是已知量 → v0
//   · 物体、元件的名字写短或写长了（“正”和“正离子”）→ 只有一个对得上时换成它
//   · 函数末尾直接写时刻（v(A,2)；v(A,t1) 而 t1 是已知的时间）→ 补成 times 里的事件
//   · Q(t1)、W(A,t1)、path(A,t1,斜面) → 引擎要求的写法
// 只改写法，不改物理；对不上或有歧义的原样留着，由后面的检查说明。
import { evaluate, parseExpression, sourceOf, MATH_FUNCTIONS, SNAP_ARITY, type Expr } from './expr.ts';
import { simulate, type EventSpec, type SceneSpec } from './sim.ts';
import { EVENTS } from './validate.ts';
import type { Ask, Problem, Step } from './solve.ts';

type Times = Record<string, EventSpec>;
type Vals = Record<string, { at: EventSpec; expr: string }>;
/** 一处式子能用的名字：已知量，times、vals 里的别名，场景里的对象和这个场景能读的量（vals 为空表示不知道） */
type Ctx = { known: Set<string>; times: Times; vals: Vals; scene: Scene; addTime: (t: string) => string; addVal: (at: string, expr: string) => string };
type Scene = { bodies: Set<string>; elements: Set<string>; nodes: Set<string>; springs: Set<string>; ropes: Set<string>; surfaces: Set<string>; readings?: Set<string>; marks?: Set<string> };

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const ids = (x: unknown) => new Set((Array.isArray(x) ? x : []).map((q) => (q as { id?: unknown })?.id).filter((q): q is string => typeof q === 'string'));
const MOTION = new Set('F_drive P_drive x y cx vx vy v a dx dy rel angle KE PE N polar z'.split(' '));

/** 名字写短、写长了时，只有一个对得上才算 */
function near(pool: Iterable<string>, id: string): string | undefined {
  const hit = [...pool].filter((k) => k !== id && (k.startsWith(id) || k.endsWith(id) || id.startsWith(k) || id.endsWith(k)));
  if (hit.length) return hit.length === 1 ? hit[0] : undefined;
  // 首尾都对、只是中间少写或多写了几个字
  const inside = (short: string, long: string) => { let i = 0; for (const c of long) if (c === short[i]) i++; return i === short.length; };
  const loose = [...pool].filter((k) => k !== id && Math.min(k.length, id.length) >= 3 && k[0] === id[0] && k.at(-1) === id.at(-1) && Math.abs(k.length - id.length) <= 2 && (inside(id, k) || inside(k, id)));
  return loose.length === 1 ? loose[0] : undefined;
}
const plain = (s: string) => s.replace(/_/g, '').toLowerCase();
/** 能读的量里找：先看只差大小写和下划线的，再看量相同、物体名写短写长的（vy_正 → vy_正离子） */
function reading(all: Set<string> | undefined, id: string): string | undefined {
  if (!all) return undefined; if (all.has(id)) return id;
  const same = [...all].filter((k) => plain(k) === plain(id)); if (same.length === 1) return same[0];
  const tailed = [...all].filter((k) => k.endsWith(`_${id}`)); if (tailed.length === 1 && !/^[xyzvatqr]$/i.test(id)) return tailed[0];   // F安 → F_F安
  const i = id.indexOf('_'); if (i < 1) return undefined;
  const head = id.slice(0, i + 1), tail = near([...all].filter((k) => k.startsWith(head)).map((k) => k.slice(i + 1)), id.slice(i + 1));
  return tail === undefined ? undefined : head + tail;
}

const name = (s: string): Expr => ({ kind: 'name', name: s }), call = (f: string, ...args: Expr[]): Expr => ({ kind: 'call', name: f, args });
const poolOf = (f: string, s: Scene) => MOTION.has(f) ? s.bodies : f === 'Vn' ? s.nodes : ['I', 'Is', 'U', 'P'].includes(f) ? s.elements : ['Ep', 'Fs'].includes(f) ? s.springs : f === 'T' ? s.ropes : undefined;

/** 没有定义的名字：是引擎的一个量，还是“量_物体” */
function resolve(id: string, c: Ctx): Expr | undefined {
  if (c.scene.readings?.has(id)) return call('val', name(id));
  const m = /^(F_drive|P_drive|[A-Za-z]+)_?(.+)$/.exec(id);
  for (const f of m ? Object.keys(SNAP_ARITY).filter((k) => SNAP_ARITY[k] === 1 && k !== 'val' && id.startsWith(k)) : []) {
    const rest = id.slice(f.length).replace(/^_/, ''), pool = poolOf(f, c.scene); if (rest && pool?.has(rest)) return call(f, name(rest));
  }
  const r = reading(c.scene.readings, id); return r ? call('val', name(r)) : undefined;
}

function fix(e: Expr, c: Ctx): Expr {
  const sub = (x: Expr) => fix(x, c);
  if (e.kind === 'number') return e;
  if (e.kind === 'name') return c.known.has(e.name) || e.name in c.times || e.name in c.vals ? e : resolve(e.name, c) ?? e;
  if (e.kind === 'unary') return { ...e, arg: sub(e.arg) };
  if (e.kind === 'binary') return { ...e, left: sub(e.left), right: sub(e.right) };
  const f = e.name, isTime = (x?: Expr): x is Expr & { kind: 'name' } => x?.kind === 'name' && x.name in c.times;
  // 末尾的时刻：已经是别名就不动；是数或只含已知量的式子，就补一个 time 事件
  const when = (x: Expr): Expr => {
    if (isTime(x)) return x;
    const named = (q: Expr): boolean => q.kind === 'number' || q.kind === 'name' && c.known.has(q.name) && q.name !== 't' || q.kind === 'unary' && named(q.arg) || q.kind === 'binary' && named(q.left) && named(q.right);
    return named(x) ? name(c.addTime(sourceOf(x))) : x;
  };
  if (!Object.hasOwn(SNAP_ARITY, f)) {
    const args = e.args.map(sub); if (MATH_FUNCTIONS.has(f)) return { ...e, args };
    const r = resolve(f, c);   // vx_p()、KE_A(t1)：把“量_物体”当成了函数
    return r?.kind === 'call' && e.args.length < 2 ? { ...r, args: [...r.args, ...e.args.map(when)] } : { ...e, args };
  }
  const n = SNAP_ARITY[f];
  if (n === 1) {
    const [who, at, ...more] = e.args, pool = poolOf(f, c.scene), tail = at === undefined ? [] : [when(at)];
    if (more.length) return e;
    if (!who) return MOTION.has(f) && c.scene.bodies.size === 1 ? call(f, name([...c.scene.bodies][0])) : e;
    if (who.kind !== 'name') return e;
    const id = who.name;
    if (f === 'val') {
      const all = c.scene.readings; if (!all || all.has(id)) return call(f, who, ...tail);
      if (!tail.length && c.known.has(id)) return who;                       // val(v0)：v0 是已知量，不是引擎读数
      const r = resolve(id, c); return r?.kind === 'call' ? { ...r, args: [...r.args, ...tail] } : call(f, who, ...tail);
    }
    if (!pool || pool.has(id)) return call(f, who, ...tail);
    if (c.scene.readings?.has(`${f}_${id}`)) return call('val', name(`${f}_${id}`), ...tail);
    const other = near(pool, id); if (other) return call(f, name(other), ...tail);
    const r = reading(c.scene.readings, `${f}_${id}`); return r ? call('val', name(r), ...tail) : call(f, who, ...tail);
  }
  if (f === 'W' || f === 'Ix' || f === 'Iy') {
    let args = e.args.slice();
    if (args.length === 2 && (isTime(args[1]) || args[1].kind !== 'name')) args = [args[0], name('合力'), args[1]];
    if (args[0]?.kind === 'name' && !c.scene.bodies.has(args[0].name)) { const o = near(c.scene.bodies, args[0].name); if (o) args[0] = name(o); }
    if (args.length === 3) args[2] = when(args[2]);
    return { ...e, args };
  }
  // Q、path、count：物体和轨道参数可省，末尾的时刻容易和它们混，统一转成 vals
  const k = e.args.findIndex(isTime);
  const objects = new Set([...c.scene.bodies, ...c.scene.surfaces]), args = e.args.filter((_, i) => i !== k).map((x) => x.kind === 'name' && !objects.has(x.name) && !['碰撞', '爆炸'].includes(x.name) ? name(near(objects, x.name) ?? x.name) : x);
  if (k < 0) return { ...e, args };
  if (args.length === n && k === n) return { ...e, args: [...args, e.args[k]] };
  return name(c.addVal((e.args[k] as { name: string }).name, sourceOf({ ...e, args })));
}

/** 这个场景里有哪些对象、能读哪些量。能读的量要跑一遍才知道；跑不起来就当不知道 */
function sceneOf(sc: SceneSpec, vars: Record<string, number>, run: boolean): Scene {
  const c = isObj(sc.circuit) ? sc.circuit as { nodes?: object; elements?: unknown } : {}, script = isObj(sc.script) ? (sc.script as { bodies?: object }).bodies : undefined;
  const out: Scene = { bodies: new Set([...ids(sc.bodies), ...Object.keys(script ?? {})]), elements: ids(c.elements), nodes: new Set(Object.keys(c.nodes ?? {})), springs: ids(sc.springs), ropes: new Set((Array.isArray(sc.ropes) ? sc.ropes : []).map((r, i) => (r as { id?: string }).id ?? (i ? `绳${i + 1}` : '绳'))), surfaces: ids(sc.surfaces) };
  if (run) try {
    const sim = simulate(sc, vars, { partial: true, whenValue: () => 1 });
    const read = [sim.start, sim.end, ...sim.samples.slice(0, 1)].flatMap((s) => Object.keys(s.vals ?? {}));
    if (read.length) out.readings = new Set(read);
    out.marks = new Set(sim.events.filter((e) => e.type === 'mark').map((e) => e.a));
  } catch { /* 跑不起来：按不知道处理 */ }
  return out;
}

/** 把整道题里的式子统一一遍（直接改传入的对象） */
export function fixNames(P: Problem): void {
  if (!isObj(P.scene) || !Array.isArray(P.asks)) return;
  const value = (x: unknown, vars: Record<string, number>) => { try { const v = evaluate((Array.isArray(x) ? x[0] : x) as string, { vars }); return Number.isFinite(v) ? v : undefined; } catch { return undefined; } };
  const varsWith = (...more: (Record<string, unknown> | undefined)[]) => {
    const vars: Record<string, number> = { g: 9.8 };
    for (const o of [P.constants, P.params, ...more]) for (const [k, x] of Object.entries(isObj(o) ? o : {})) { const v = value(x, vars); if (v !== undefined) vars[k] = v; }
    return vars;
  };
  const middle = (u: unknown, vars: Record<string, number>) => Object.fromEntries(Object.entries(isObj(u) ? u : {}).map(([k, q]) => { const r = (q as { range?: unknown[] })?.range; const [a, b] = [value(r?.[0], vars), value(r?.[1], vars)]; return [k, a !== undefined && b !== undefined ? (a + b) / 2 : 1]; }));
  const base = varsWith(), names = (o: unknown) => Object.keys(isObj(o) ? o : {});
  const knownAll = ['g', 't', 'pi', 'true', 'false', ...names(P.constants), ...names(P.params), ...names(P.unknowns)];
  // 普通力学场景没有 val 可读，不用跑；写了实验室、电路、脚本时才跑一遍看有哪些量
  const lab = (sc: SceneSpec) => Object.keys(sc).some((k) => !['notes', 'backdrop', 'surfaces', 'bodies', 'friction', 'forces', 'collisions', 'springs', 'resistance', 'until', 'tMax', 'plane', 'ropes', 'fields', 'kicks', 'em', 'splits'].includes(k));
  const seen = new Map<unknown, Scene>(), of = (sc: SceneSpec, unknowns: unknown, more?: Record<string, unknown>) => { if (!seen.has(sc)) { const v = varsWith(more); seen.set(sc, sceneOf(sc, { ...v, ...middle(unknowns, v) }, lab(sc))); } return seen.get(sc)!; };
  const main = of(P.scene, { ...middle(P.unknowns, base), ...P.unknowns, ...Object.assign({}, ...P.asks.map((a) => isObj(a.unknowns) ? a.unknowns : {})) });

  // 别的小问里声明过、写法都一样的别名，这一问漏了声明就借来用
  const shared = <T>(pick: (a: Ask) => Record<string, T> | undefined) => { const all = new Map<string, T | null>(); for (const a of P.asks) for (const [k, x] of Object.entries(isObj(pick(a)) ? pick(a)! : {})) all.set(k, all.has(k) && JSON.stringify(all.get(k)) !== JSON.stringify(x) ? null : x); return all; };
  const lentTimes = shared((a) => a.times), lentVals = shared((a) => a.vals as Vals);

  /** 改一处式子。box：新补的 times、vals 写在哪个对象上 */
  const rewrite = (src: unknown, box: { times?: Times; vals?: Vals }, up: { times?: Times; vals?: Vals }[], known: Set<string>, scene: Scene): unknown => {
    if (typeof src !== 'string' || !src.trim()) return src;
    let ast: Expr; try { ast = parseExpression(src); } catch { return src; }
    const times: Times = Object.assign({}, ...[...up, box].map((x) => isObj(x.times) ? x.times : {})), vals: Vals = Object.assign({}, ...[...up, box].map((x) => isObj(x.vals) ? x.vals : {}));
    const borrow = (id: string) => { if (known.has(id) || id in times || id in vals) return; const t = lentTimes.get(id), v = lentVals.get(id); if (t) (box.times ??= {})[id] = times[id] = t; else if (v) (box.vals ??= {})[id] = vals[id] = v; };
    const visit = (e: Expr): void => { if (e.kind === 'name') borrow(e.name); else if (e.kind === 'unary') visit(e.arg); else if (e.kind === 'binary') { visit(e.left); visit(e.right); } else if (e.kind === 'call') e.args.slice(Object.hasOwn(SNAP_ARITY, e.name) ? 1 : 0).forEach(visit); };
    visit(ast);
    const fresh = (base: string, used: object) => { let i = 1; while (`${base}${i}` in used || known.has(`${base}${i}`)) i++; return `${base}${i}`; };
    const out = fix(ast, { known, times, vals, scene,
      addTime: (t) => { const old = Object.keys(times).find((k) => times[k].event === 'time' && String(times[k].t) === t); if (old) return old; const k = fresh('时刻', { ...times, ...vals }); (box.times ??= {})[k] = times[k] = { event: 'time', t }; return k; },
      addVal: (at, expr) => { const old = Object.keys(vals).find((k) => vals[k].expr === expr && JSON.stringify(vals[k].at) === JSON.stringify(times[at])); if (old) return old; const k = fresh('读数', { ...times, ...vals }); (box.vals ??= {})[k] = vals[k] = { at: times[at], expr }; return k; } });
    return JSON.stringify(out) === JSON.stringify(ast) ? src : sourceOf(out);
  };
  /** 事件里的式子、物体名、节点名 */
  const event = (x: unknown, known: Set<string>, scene: Scene): void => {
    if (!isObj(x)) return;
    // 把自己起的节点名直接当成事件名：{"event":"最高点"} → {"event":"mark","name":"最高点"}
    if (typeof x.event === 'string' && !EVENTS.has(x.event) && scene.marks?.has(x.event)) { x.name = x.event; x.event = 'mark'; }
    // 光路是一次画好的，没有先后：说“光线到达第几个界面”，读哪一刻都一样
    if (x.event === 'mark' && typeof x.name === 'string' && scene.readings?.has(`x_${x.name}`) && scene.readings.has(`i_${x.name}`) && !scene.marks?.has(x.name)) { x.event = 'end'; delete x.name; }
    if (x.event === 'when' && typeof x.expr === 'string') { const box = {}; const next = rewrite(x.expr, box, [], known, scene); if (!Object.keys(box).length) x.expr = next; }   // when 里没有地方声明别名
    const things = new Set([...scene.bodies, ...scene.springs, ...scene.surfaces]);
    if (typeof x.body === 'string' && things.size && !things.has(x.body)) x.body = near(things, x.body) ?? x.body;
    if (Array.isArray(x.bodies) && scene.bodies.size) x.bodies = x.bodies.map((b) => typeof b === 'string' && !scene.bodies.has(b) ? near(scene.bodies, b) ?? b : b);
    if (x.event === 'mark' && typeof x.name === 'string' && scene.marks?.size && !scene.marks.has(x.name)) { const want = x.name, bare = (s: string) => s.replace(/[\s_（）()：:，,。]/g, ''), same = [...scene.marks].filter((m) => bare(m) === bare(want)); x.name = same.length === 1 ? same[0] : near(scene.marks, want) ?? want; }
  };
  const events = (o: { at?: EventSpec; times?: Times; vals?: Vals; just?: EventSpec }, known: Set<string>, scene: Scene) => { event(o.at, known, scene); event(o.just, known, scene); if (isObj(o.times)) Object.values(o.times).forEach((x) => event(x, known, scene)); if (isObj(o.vals)) Object.values(o.vals).forEach((x) => event((x as { at?: EventSpec })?.at, known, scene)); };
  const conditions = (list: unknown, known: Set<string>, scene: Scene) => { if (Array.isArray(list)) for (const q of list) if (isObj(q)) { events(q, known, scene); if (q.eq !== undefined) q.eq = rewrite(q.eq, q, [], known, scene); } };

  // 导轨棒的 F_棒 是大小，不会小于 0。有人拿它和 0 比出负号，说明他当成了带方向的力（沿 x 正方向为正），和 0 的比较都换成带方向的 Fx_棒
  { const signed = /\bval\(\s*F_([^,)\s]+)\s*((?:,[^)]*)?)\)\s*(<=?|>=?)\s*0(?![.\d\w])/g, list = P.asks.flatMap((a) => isObj(a) && isObj(a.option) && typeof a.option.claim === 'string' ? [a.option as { claim: string }] : []);
    if (list.some((o) => [...o.claim.matchAll(signed)].some((m) => m[3] === '<' && main.readings?.has(`Fx_${m[1]}`)))) for (const o of list) o.claim = o.claim.replace(signed, (m, id: string, at: string, op: string) => main.readings?.has(`Fx_${id}`) ? `val(Fx_${id}${at})${op}0` : m); }

  // 这一问的步骤；几小问共用一段解答时（1a、1b 共用 "1"），记在第一小问上
  const stepsOf = (id: string): unknown[][] => Object.entries(isObj(P.solution) ? P.solution : {}).filter(([k, v]) => Array.isArray(v) && (k === id || !P.asks.some((q) => q.id === k) && P.asks.find((q) => typeof q.id === 'string' && q.id.startsWith(k))?.id === id)).map(([, v]) => v as unknown[]);
  conditions(P.conditions, new Set([...knownAll, ...P.asks.flatMap((a) => names(a.unknowns))]), main);
  for (const a of P.asks) {
    if (!isObj(a)) continue;
    const scene = isObj(a.scene) ? of(a.scene, { ...P.unknowns, ...a.unknowns }, a.with) : main, known = new Set([...knownAll, ...names(a.unknowns), ...names(a.with)]);
    // 声明了唯一一个时刻却没用上、又没写 at：读的就是那一刻
    if (a.at === undefined && typeof a.expr === 'string' && isObj(a.times) && names(a.times).length === 1 && !JSON.stringify([a.expr, a.vals, a.option?.claim, a.plot, a.conditions]).includes(names(a.times)[0])) a.at = Object.values(a.times)[0] as EventSpec;
    events(a, known, scene);
    if (isObj(a.vals)) for (const v of Object.values(a.vals)) if (isObj(v)) v.expr = rewrite(v.expr, a, [], known, scene) as string;
    if (a.expr !== undefined) a.expr = rewrite(a.expr, a, [], known, scene) as string;
    if (isObj(a.option) && a.option.claim !== undefined) a.option.claim = rewrite(a.option.claim, a, [], known, scene) as string;
    if (scene.readings && (/^[mμun]?C$|库仑/.test(String(a.unit ?? '').trim()) || /电荷量|电量/.test(`${a.text}${isObj(a.option) ? a.option.text ?? '' : ''}`) && !/热|焦耳|能|功/.test(`${a.text}${isObj(a.option) ? a.option.text ?? '' : ''}`))) {   // 问的是电荷量，读的却是同名的焦耳热（引擎里大写 Q 是热量、小写 q 是电荷量）
      const all = scene.readings, charge = (s: unknown) => typeof s === 'string' ? s.replace(/\bval\(\s*Q_([^,)\s]+)/g, (m, id: string) => all.has(`q_${id}`) ? `val(q_${id}` : m) : s;
      a.expr = charge(a.expr) as string; if (isObj(a.option)) a.option.claim = charge(a.option.claim) as string; if (isObj(a.vals)) for (const v of Object.values(a.vals)) if (isObj(v)) v.expr = charge(v.expr) as string;
      for (const list of stepsOf(a.id)) for (const st of list as Step[]) if (isObj(st?.check)) st.check!.expr = charge(st.check!.expr) as string;
    }
    if (isObj(a.plot)) for (const k of ['x', 'y'] as const) a.plot[k] = rewrite(a.plot[k], a, [], known, scene) as string;
    conditions(a.conditions, known, scene);
    for (const steps of stepsOf(a.id)) for (const st of steps as Step[]) {
      if (!isObj(st)) continue;
      event(st.at, known, scene); if (isObj(st.basis)) { event(st.basis.from, known, scene); event(st.basis.to, known, scene); }
      const q = st.check; if (!isObj(q)) continue;
      events(q, known, scene); q.expr = rewrite(q.expr, q, [a], known, scene) as string; if (typeof q.value === 'string') q.value = rewrite(q.value, q, [a], known, scene) as string;
    }
  }
}
