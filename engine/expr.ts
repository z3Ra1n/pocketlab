// 数值、依赖分析和公式排版共用同一棵语法树，不执行输入代码。
export type Env = { vars: Record<string, number>; fns?: Record<string, (...args: (number | string)[]) => number> };
// 取量函数的完整命名参数个数；末尾可再写一个 asks.times 的事件别名。
export const SNAP_ARITY: Record<string, number> = Object.fromEntries([
  ...'F_drive P_drive x y cx vx vy v a dx dy rel angle KE PE N Ep Fs polar z T I Is U P Vn val'.split(' ').map((k) => [k, 1]), ...'Q path count W Ix Iy'.split(' ').map((k) => [k, 2]),
]);
const finite = (x: number) => { if (!Number.isFinite(x)) throw new Error('判断式使用了非有限数值，请检查除零、根号及取量时刻'); return x; };
const MATH: Record<string, (...a: number[]) => number> = {
  approx: (a, b, rtol = 1e-6, atol = 0) => { [a, b, rtol, atol].forEach(finite); if (rtol < 0 || atol < 0) throw new Error('approx 的相对/绝对容差必须非负'); return +(Math.abs(a - b) <= atol + rtol * Math.max(Math.abs(a), Math.abs(b))); },
  sqrt: Math.sqrt, abs: Math.abs, sin: Math.sin, cos: Math.cos, tan: Math.tan,
  asin: Math.asin, acos: Math.acos, atan: Math.atan, atan2: Math.atan2,
  min: Math.min, max: Math.max, exp: Math.exp, ln: Math.log, log: Math.log, mod: (a, b) => a - Math.floor(a / b) * b, floor: Math.floor, ceil: Math.ceil, sign: Math.sign, deg: (r) => r * 180 / Math.PI, rad: (d) => d * Math.PI / 180,
};
export type Expr = { kind: 'number'; value: number } | { kind: 'name'; name: string } |
  { kind: 'unary'; op: string; arg: Expr } | { kind: 'binary'; op: string; left: Expr; right: Expr } |
  { kind: 'call'; name: string; args: Expr[] };
type Tok = { kind: string; value: string };
function lex(src: string): Tok[] {
  const out: Tok[] = [];
  // 全角标点和数学符号按意思读：（）， ≤ ≥ ≠ − ÷ ² ³
  if (/[（），≤≥≠−÷²³：？＜＞＝]/.test(src)) src = src.replace(/[（），≤≥≠−÷²³：？＜＞＝]/g, (c) => ({ '（': '(', '）': ')', '，': ',', '≤': '<=', '≥': '>=', '≠': '!=', '−': '-', '÷': '/', '²': '^2', '³': '^3', '：': ':', '？': '?', '＜': '<', '＞': '>', '＝': '=' } as Record<string, string>)[c]);
  for (let i = 0; i < src.length;) {
    const c = src[i]; if (/\s/.test(c)) { i++; continue; }
    const number = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(src.slice(i));
    if (number) { out.push({ kind: 'number', value: number[0] }); i += number[0].length; continue; }
    // 名字可以含希腊字母（θ、μ、ω₀ 写成 ω0 等，AI 常这样起参数名）；单独的 π 仍是圆周率
    const name = c === 'π' ? null : /^[A-Za-z_Α-Ωα-ορ-ω一-龥][\wΑ-Ωα-ορ-ω一-龥.]*/.exec(src.slice(i));
    if (name && /^(and|or|not)$/i.test(name[0])) { out.push({ kind: 'op', value: { and: '&&', or: '||', not: '!' }[name[0].toLowerCase()]! }); i += name[0].length; continue; }
    if (name) { const js = /^Math\.(\w+)$/.exec(name[0]); out.push({ kind: 'name', value: js ? (js[1] === 'PI' ? 'pi' : js[1].toLowerCase()) : name[0] }); i += name[0].length; continue; }   // JS 写法 Math.PI、Math.sqrt
    const quoted = /^["'“‘]([^"'”’]+)["'”’]/.exec(src.slice(i));
    if (quoted) { out.push({ kind: 'name', value: quoted[1] }); i += quoted[0].length; continue; }
    if (['===', '!=='].includes(src.slice(i, i + 3))) { out.push({ kind: 'op', value: src.slice(i, i + 2) }); i += 3; continue; }
    if (src.slice(i, i + 2) === '**') { out.push({ kind: 'op', value: '^' }); i += 2; continue; }
    if (['&&', '||', '==', '!='].includes(src.slice(i, i + 2))) { out.push({ kind: 'op', value: src.slice(i, i + 2) }); i += 2; continue; }
    if ((c === '<' || c === '>') && src[i + 1] === '=') { out.push({ kind: 'op', value: c + '=' }); i += 2; continue; }
    if ('+-*/^(),<>!?:'.includes(c)) { out.push({ kind: 'op', value: c }); i++; continue; }
    if ('·×'.includes(c)) { out.push({ kind: 'op', value: '*' }); i++; continue; }
    if (c === 'π') { out.push({ kind: 'name', value: 'pi' }); i++; continue; }
    throw new Error(`表达式里有不认识的字符 "${c}"：${src}`);
  }
  return out;
}
const parsed = new Map<string, Expr>();
export function parseExpression(src: string | number): Expr {
  if (typeof src === 'number') return { kind: 'number', value: src };
  if (typeof src === 'boolean') return { kind: 'number', value: +src };   // 开关写成 "on":true
  const cached = parsed.get(src); if (cached) return cached;
  const ts = lex(src); let p = 0;
  const peek = () => ts[p]?.value;
  const eat = (expected?: string) => {
    if (expected === ')' && p === ts.length && !closed) { closed = true; return ts[p - 1]; }   // 末尾少写了一个右括号：if(t<1,0,h、m*(g+(a-b)/c
    const t = ts[p++]; if (!t || (expected && t.value !== expected)) throw new Error(`表达式格式不对（期望 ${expected ?? '更多内容'}）：${src}`); return t; };
  let calls = 0, closed = false;   // 还没有闭合的函数层数
  const binary = (op: string, left: Expr, right: Expr): Expr => ({ kind: 'binary', op, left, right });
  // 条件 ? 甲 : 乙，就是 if(条件, 甲, 乙)
  const whole = (): Expr => { const c = or(); if (peek() !== '?') return c; eat('?'); const a = whole(); eat(':'); return { kind: 'call', name: 'if', args: [c, a, whole()] }; };
  const or = (): Expr => { let a = and(); while (peek() === '||') a = binary(eat().value, a, and()); return a; };
  const and = (): Expr => { let a = cmp(); while (peek() === '&&') a = binary(eat().value, a, cmp()); return a; };
  const isCmp = (o: string | undefined) => o === '<' || o === '>' || o === '<=' || o === '>=' || o === '==' || o === '!=';
  // 连着写的 0 < x < 5 就是 0 < x && x < 5
  const cmp = (): Expr => { let a = sum(), out: Expr | undefined; while (isCmp(peek())) { const o = eat().value, b = sum(), one = binary(o, a, b); out = out ? binary('&&', out, one) : one; a = b; } return out ?? a; };
  const sum = (): Expr => { let a = prod(); while (peek() === '+' || peek() === '-') a = binary(eat().value, a, prod()); return a; };
  const prod = (): Expr => { let a = unary(); while (peek() === '*' || peek() === '/') a = binary(eat().value, a, unary()); return a; };
  const unary = (): Expr => peek() === '-' || peek() === '+' || peek() === '!' ? { kind: 'unary', op: eat().value, arg: unary() } : power();
  const power = (): Expr => { const a = atom(); return peek() === '^' ? (eat(), binary('^', a, unary())) : a; };
  const atom = (): Expr => {
    const t = eat();
    if (t.kind === 'number') return { kind: 'number', value: Number(t.value) };
    if (t.value === '(') { const a = whole(); eat(')'); return a; }
    if (t.kind === 'name') {
      if (peek() !== '(') return { kind: 'name', name: t.value };
      eat('('); calls++; const args: Expr[] = [];
      if (peek() !== ')') { args.push(whole()); while (peek() === ',') { eat(','); args.push(whole()); } }
      eat(')'); calls--; return { kind: 'call', name: t.value, args };
    }
    throw new Error(`表达式格式不对：${src}`);
  };
  const ast = whole(); if (p !== ts.length) throw new Error(`表达式末尾多了内容：${src}`);
  if (parsed.size > 4096) parsed.clear(); parsed.set(src, ast); return ast;
}
// 每个式子只编译一次：语法树变成一串小函数，之后反复求值（模拟里每步都要算受力）不再逐节点分派。
// 求值顺序、报错和各种特例与逐节点解释完全一样，所以数值逐位相同。
export type Compiled = (env: Env) => number;
const compiledOf = new WeakMap<Expr, Compiled>();
function compile(e: Expr): Compiled {
  switch (e.kind) {
    case 'number': { const v = e.value; return () => v; }
    case 'name': {
      const n = e.name;
      if (n === 'true' || n === 'false') { const v = +(n === 'true'); return () => v; }
      return (env) => { const v = env.vars[n]; if (v !== undefined || n in env.vars) return v; if (n === 'pi') return Math.PI; throw new Error(`表达式里的 ${n} 没有定义`); };
    }
    case 'unary': {
      const a = compile(e.arg);
      return e.op === '-' ? (env) => -a(env) : e.op === '!' ? (env) => +!finite(a(env)) : a;
    }
    case 'binary': {
      const l = compile(e.left), r = compile(e.right);
      // 积分的热路径仍直接做算术，不为每个 +/* 分配比较符数组。
      switch (e.op) {
        case '+': return (env) => l(env) + r(env);
        case '-': return (env) => l(env) - r(env);
        case '*': return (env) => l(env) * r(env);
        case '/': return (env) => l(env) / r(env);
        case '^': return (env) => l(env) ** r(env);
        case '&&': return (env) => finite(l(env)) ? +!!finite(r(env)) : 0;
        case '||': return (env) => finite(l(env)) ? 1 : +!!finite(r(env));
      }
      const op = e.op;
      return (env) => {
        const a = l(env), b = r(env); finite(a); finite(b);
        return +(op === '<' ? a < b : op === '>' ? a > b : op === '<=' ? a <= b : op === '>=' ? a >= b : op === '==' ? a === b : a !== b);
      };
    }
    case 'call': {
      const name = e.name, args = e.args, parts = args.map(compile), snapName = Object.hasOwn(SNAP_ARITY, name);
      const valName = name === 'val' && args.length === 1 && args[0].kind === 'name' ? args[0].name : undefined, branch = name === 'if' && args.length === 3;
      return (env) => {
        // 没有快照可取时（实验室参数、params 等处），val(L) 就是参数 L 本身（AI 常这样引用参数）
        if (valName !== undefined && !env.fns?.val) { if (valName in env.vars) return env.vars[valName]; throw new Error(`表达式里的 ${valName} 没有定义（要求的未知量写进 unknowns，用条件求出）`); }
        // 分段式 if(条件, 成立时, 不成立时)：只算选中的那一支，另一支里的开方、除法不会出错
        if (branch && !env.fns?.if) return parts[0](env) ? parts[1](env) : parts[2](env);
        const f = env.fns?.[name] ?? MATH[name]; if (!f) throw new Error(`不认识的函数 ${name}()`);
        const values = args.map((a, i) => a.kind === 'name' && (snapName || (!(a.name in env.vars) && a.name !== 'pi' && a.name !== 'true' && a.name !== 'false')) ? a.name : parts[i](env));   // val() 的参数总是量的名字
        return (f as (...a: (number | string)[]) => number)(...values);
      };
    }
  }
}
/** 是不是位置、速度分量和时间的一次式（系数只含已知量）：受力不变的一段里，它最多是时间的二次式 */
export function linearInState(src: string | number, vars: Record<string, number>): boolean {
  const order = (e: Expr): 0 | 1 | 2 => {   // 0 常数，1 一次，2 别的
    if (e.kind === 'number') return 0;
    if (e.kind === 'name') return e.name in vars || e.name === 'pi' ? 0 : e.name === 't' ? 1 : 2;
    if (e.kind === 'unary') return e.op === '-' || e.op === '+' ? order(e.arg) : 2;
    if (e.kind === 'call') return e.args.length === 1 && e.args[0].kind === 'name' && ['x', 'y', 'cx', 'vx', 'vy', 'dx', 'dy'].includes(e.name) ? 1 : e.name in MATH && e.args.every((a) => order(a) === 0) ? 0 : 2;
    const a = order(e.left), b = order(e.right); if (a === 2 || b === 2) return 2;
    if (e.op === '+' || e.op === '-') return Math.max(a, b) as 0 | 1;
    if (e.op === '*') return a && b ? 2 : Math.max(a, b) as 0 | 1;
    return b ? 2 : e.op === '/' ? a : a ? 2 : 0;
  };
  try { return order(parseExpression(src)) < 2; } catch { return false; }
}
/** 编译好的求值函数：同一个式子要算很多次时（每步受力、场强），先取出来再反复调用 */
export function compiled(src: string | number): Compiled {
  if (typeof src === 'number') return () => src;
  if (typeof src === 'boolean') return () => +src;
  const ast = parseExpression(src);
  let c = compiledOf.get(ast); if (!c) compiledOf.set(ast, c = compile(ast));
  return c;
}
export type Bound = (S: ArrayLike<number>) => number;
/** 同一组已知量下要求值几十万次（自写方程的积分）：已知量直接代成数，会变的量按位置从数组里取，不再按名字找。
 *  求值顺序、特例和报错与 compile 一样，数值逐位相同；代入就会报错的式子留到求值时才报 */
export function bound(src: string | number, vars: Record<string, number>, slot: ReadonlyMap<string, number>): Bound {
  if (typeof src !== 'string') { const v = +src; return () => v; }
  type Node = { f: Bound; c?: number };   // c：不含会变的量时算好的数
  const node = (f: Bound, ...from: Node[]): Node => { if (from.every((q) => q.c !== undefined)) try { const c = f([]); if (typeof c === 'number') return { f: () => c, c }; } catch { /* 求值时再报 */ } return { f }; };
  const value = (n: string): Node | undefined => { const i = slot.get(n); if (i !== undefined) return { f: (S) => S[i] }; if (n in vars) { const v = vars[n]; return v === undefined ? { f: () => v } : { f: () => v, c: v }; } return undefined; };
  const make = (e: Expr): Node => {
    if (e.kind === 'number') { const v = e.value; return { f: () => v, c: v }; }
    if (e.kind === 'name') {
      const n = e.name; if (n === 'true' || n === 'false') { const v = +(n === 'true'); return { f: () => v, c: v }; }
      return value(n) ?? (n === 'pi' ? { f: () => Math.PI, c: Math.PI } : { f: () => { throw new Error(`表达式里的 ${n} 没有定义`); } });
    }
    if (e.kind === 'unary') { const a = make(e.arg), f = a.f; return e.op === '-' ? node((S) => -f(S), a) : e.op === '!' ? node((S) => +!finite(f(S)), a) : a; }
    if (e.kind === 'binary') {
      const A = make(e.left), B = make(e.right), l = A.f, r = B.f, p = A.c, q = B.c, op = e.op;
      switch (op) {
        case '+': return node(q !== undefined ? (S) => l(S) + q : p !== undefined ? (S) => p + r(S) : (S) => l(S) + r(S), A, B);
        case '-': return node(q !== undefined ? (S) => l(S) - q : p !== undefined ? (S) => p - r(S) : (S) => l(S) - r(S), A, B);
        case '*': return node(q !== undefined ? (S) => l(S) * q : p !== undefined ? (S) => p * r(S) : (S) => l(S) * r(S), A, B);
        case '/': return node(q !== undefined ? (S) => l(S) / q : p !== undefined ? (S) => p / r(S) : (S) => l(S) / r(S), A, B);
        case '^': return node(q === 2 ? (S) => l(S) ** 2 : (S) => l(S) ** r(S), A, B);
        case '&&': return node((S) => finite(l(S)) ? +!!finite(r(S)) : 0, A, B);
        case '||': return node((S) => finite(l(S)) ? 1 : +!!finite(r(S)), A, B);
        case '<': return node((S) => { const a = l(S), b = r(S); finite(a); finite(b); return +(a < b); }, A, B);
        case '>': return node((S) => { const a = l(S), b = r(S); finite(a); finite(b); return +(a > b); }, A, B);
      }
      return node((S) => { const a = l(S), b = r(S); finite(a); finite(b); return +(op === '<=' ? a <= b : op === '>=' ? a >= b : op === '==' ? a === b : a !== b); }, A, B);
    }
    const { name, args } = e;
    if (name === 'val' && args.length === 1 && args[0].kind === 'name') { const n = args[0].name; return value(n) ?? { f: () => { throw new Error(`表达式里的 ${n} 没有定义（要求的未知量写进 unknowns，用条件求出）`); } }; }
    if (name === 'if' && args.length === 3) { const [c, a, b] = args.map(make); return c.c !== undefined ? c.c ? a : b : { f: (S) => c.f(S) ? a.f(S) : b.f(S) }; }
    const g = MATH[name] as ((...a: number[]) => number) | undefined; if (!g) return { f: () => { throw new Error(`不认识的函数 ${name}()`); } };
    const snapName = Object.hasOwn(SNAP_ARITY, name), text = (a: Expr) => a.kind === 'name' && (snapName || !slot.has(a.name) && !(a.name in vars) && a.name !== 'pi' && a.name !== 'true' && a.name !== 'false');
    const parts = args.map((a): Node => text(a) ? { f: () => (a as { name: string }).name as never } : make(a)), [a, b] = parts.map((q) => q.f);
    return node(parts.length === 1 ? (S) => g(a(S)) : parts.length === 2 ? (S) => g(a(S), b(S)) : (S) => g(...parts.map((q) => q.f(S))), ...parts);
  };
  return make(parseExpression(src)).f;
}
export function evaluate(src: string | number, env: Env): number {
  if (typeof src === 'number') return src;
  return compiled(src)(env);
}
export const MATH_FUNCTIONS = new Set([...Object.keys(MATH), 'if']);   // if 在 evaluate 里单独处理（只算选中的一支）
export function isBooleanExpression(e: Expr): boolean {
  return e.kind === 'binary' ? ['<', '>', '<=', '>=', '==', '!='].includes(e.op) || ['&&', '||'].includes(e.op) && isBooleanExpression(e.left) && isBooleanExpression(e.right) : e.kind === 'unary' ? e.op === '!' && isBooleanExpression(e.arg) : e.kind === 'call' ? e.name === 'approx' : e.kind === 'name' && ['true', 'false'].includes(e.name);
}
/** 判断式的精度。模拟得到的量带着极小的数值误差：两边相差不到百万分之一算相等（> < 不成立，>= <= == 成立）；approx 的相对容差至少取千分之一，和核对答案同一口径 */
const CLAIM_EQ = 1e-6, CLAIM_APPROX = 1e-3;
/** 语法树写回式子 */
export function sourceOf(e: Expr, swap?: Record<string, Expr>): string {   // swap：把某个名字换成另一个式子
  if (e.kind === 'number') return String(e.value);
  if (e.kind === 'name') return swap && Object.hasOwn(swap, e.name) ? `(${sourceOf(swap[e.name])})` : e.name;
  if (e.kind === 'unary') return `${e.op}(${sourceOf(e.arg, swap)})`;
  if (e.kind === 'binary') return `(${sourceOf(e.left, swap)}${e.op}${sourceOf(e.right, swap)})`;
  return `${e.name}(${e.args.map((x) => sourceOf(x, swap)).join(',')})`;
}
/** 只由数字组成的式子（1e-6、-2）：写判断式的人自己定的门槛 */
const literal = (e: Expr): boolean => e.kind === 'number' || e.kind === 'unary' && literal(e.arg) || e.kind === 'binary' && literal(e.left) && literal(e.right);
/** 把分量读数换成另一个分量（vx → vy，val(Ex_c,t1) → val(Ey_c)，不限时刻）；没有分量读数返回 undefined */
function otherAxis(e: Expr): Expr | undefined {
  if (e.kind === 'unary') { const arg = otherAxis(e.arg); return arg && { ...e, arg }; }
  if (e.kind === 'binary') { const left = otherAxis(e.left), right = otherAxis(e.right); return left || right ? { ...e, left: left ?? e.left, right: right ?? e.right } : undefined; }
  if (e.kind !== 'call') return undefined;
  const swap = (s: string) => s === 'x' ? 'y' : 'x';
  if (e.name === 'val' && e.args[0]?.kind === 'name') { const m = /^([A-Za-z]*)([xy])(_.*)?$/.exec(e.args[0].name); return m ? { ...e, args: [{ kind: 'name', name: m[1] + swap(m[2]) + (m[3] ?? '') }] } : undefined; }
  const m = /^(v|d|)([xy])$/.exec(e.name); if (m) return { ...e, name: m[1] + swap(m[2]), args: e.args.slice(0, SNAP_ARITY[e.name]) };
  if (Object.hasOwn(SNAP_ARITY, e.name)) return undefined;
  const args = e.args.map(otherAxis); return args.some(Boolean) ? { ...e, args: args.map((x, i) => x ?? e.args[i]) } : undefined;
}
/** 写明的数和算出的数，四舍五入后是不是同一个（选项里“约为 1.5×10⁻⁷ m”） */
export type Rounded = (written: number, value: number) => boolean;
/** amp：一个式子在整个过程中的最大幅度。和 0 比较时没有相对尺度，用它当尺度 */
function judge(e: Expr, env: Env, amp?: (src: string) => number, round?: Rounded): number {
  const at = (x: Expr) => { let c = compiledOf.get(x); if (!c) compiledOf.set(x, c = compile(x)); return finite(c(env)); };
  // 加减式里最大的一项：两个大数相减得到的极小差，是误差还是真有差别，要和它们本身比
  const term = (x: Expr): number => {
    if (x.kind === 'unary' && x.op !== '!') return term(x.arg);
    if (x.kind === 'call' && x.name === 'abs' && x.args.length === 1) return term(x.args[0]);
    if (x.kind !== 'binary') return Math.abs(at(x));
    if (x.op === '+' || x.op === '-') return Math.max(term(x.left), term(x.right));
    if (x.op === '*') return term(x.left) * term(x.right);
    if (x.op === '/') { const d = Math.abs(at(x.right)); return d ? term(x.left) / d : Math.abs(at(x)); }
    return Math.abs(at(x));
  };
  const close = (x: Expr, y: Expr, rtol: number, atol = 0) => {
    const a = at(x), b = at(y), gap = Math.abs(a - b), size = Math.max(Math.abs(a), Math.abs(b));
    // 和写明的门槛比（|a-b| < 1e-6）：门槛就是精度，放宽不超过它的百分之一
    const bar = literal(x) ? Math.abs(a) : literal(y) ? Math.abs(b) : 0, slack = CLAIM_EQ * Math.max(term(x), term(y));
    if (gap <= atol + rtol * size || gap <= (bar ? Math.min(slack, .01 * bar) : slack)) return true;
    if (a !== 0 && b !== 0 || !amp) return false;
    return gap <= rtol * amp(sourceOf(a === 0 ? y : x));
  };
  const about = (x: Expr, y: Expr) => !!round && (literal(y) ? round(at(y), at(x)) : literal(x) && round(at(x), at(y)));
  if (e.kind === 'unary' && e.op === '!') return +!judge(e.arg, env, amp, round);
  if (e.kind === 'binary' && e.op === '&&') return judge(e.left, env, amp, round) ? +!!judge(e.right, env, amp, round) : 0;
  if (e.kind === 'binary' && e.op === '||') return judge(e.left, env, amp, round) ? 1 : +!!judge(e.right, env, amp, round);
  if (e.kind === 'binary' && ['<', '>', '<=', '>=', '==', '!='].includes(e.op)) {
    const same = close(e.left, e.right, CLAIM_EQ), a = at(e.left), b = at(e.right);
    return +(e.op === '<' ? !same && a < b : e.op === '>' ? !same && a > b : e.op === '<=' ? same || a <= b : e.op === '>=' ? same || a >= b : e.op === '==' ? same || about(e.left, e.right) : !same && !about(e.left, e.right));
  }
  if (e.kind === 'call' && e.name === 'approx') {
    let rtol = e.args[2] ? at(e.args[2]) : 0, atol = e.args[3] ? at(e.args[3]) : 0;
    if (rtol < 0 || atol < 0) throw new Error('approx 的相对/绝对容差必须非负');
    if (rtol >= 1) { atol = Math.max(atol, rtol); rtol = 0; }   // 相对容差大于 1 没有意义，写的是绝对容差：approx(x,4e6,1e5,0)
    // 容差再大也不能把明显不同的两个数算作相等。两边本来都是 0、只剩计算误差时（相减抵消，或比另一个分量小九个数量级以上）按写的容差
    const zero = (x: Expr) => { const v = Math.abs(at(x)), other = v && amp ? otherAxis(x) : undefined; return v <= 1e-9 * Math.max(term(x), other ? amp!(sourceOf(other)) : 0); };
    const a = Math.abs(at(e.args[0])), b = Math.abs(at(e.args[1])); if (a && b && !(zero(e.args[0]) && zero(e.args[1]))) atol = Math.min(atol, .2 * Math.max(a, b));
    return +(close(e.args[0], e.args[1], Math.min(.2, Math.max(rtol, CLAIM_APPROX)), atol) || about(e.args[0], e.args[1]));
  }
  return at(e);
}
export function evaluateBoolean(src: string, env: Env, amp?: (src: string) => number, round?: Rounded): boolean {
  const ast = parseExpression(src);
  if (!isBooleanExpression(ast)) throw new Error('claim 必须是布尔判断式，如 v(A)>0 或 approx(v(A),v0,1e-3,0)');
  return !!judge(ast, env, amp, round);
}
/** 去除明确不影响结果的依赖。未使用的 times/vals 由调用方按名字追踪。 */
function dependencyTree(e: Expr): Expr {
  if (e.kind === 'unary') return { ...e, arg: dependencyTree(e.arg) };
  if (e.kind === 'call') { if (e.name === 'approx' && JSON.stringify(e.args[0]) === JSON.stringify(e.args[1])) return { kind: 'number', value: 1 }; return { ...e, args: e.args.map(dependencyTree) }; }
  if (e.kind !== 'binary') return e;
  const left = dependencyTree(e.left), right = dependencyTree(e.right);
  const equal = (a: Expr, b: Expr) => JSON.stringify(a) === JSON.stringify(b);
  const complement = (a: Expr, b: Expr) => a.kind === 'unary' && a.op === '!' && equal(a.arg, b) || b.kind === 'unary' && b.op === '!' && equal(b.arg, a) || a.kind === 'binary' && b.kind === 'binary' && ({ '<': '>=', '>': '<=', '<=': '>', '>=': '<', '==': '!=', '!=': '==' } as Record<string, string>)[a.op] === b.op && equal(a.left, b.left) && equal(a.right, b.right);
  if (['&&', '||'].includes(e.op) && complement(left, right)) return { kind: 'number', value: +(e.op === '||') };

  const is = (e: Expr, n: number) => e.kind === 'number' && e.value === n || e.kind === 'name' && e.name === (n ? 'true' : 'false');
  if (e.op === '||' && (is(left, 1) || is(right, 1))) return { kind: 'number', value: 1 };
  if (e.op === '&&' && (is(left, 0) || is(right, 0))) return { kind: 'number', value: 0 };
  if (['==', '!=', '<', '>', '<=', '>='].includes(e.op) && JSON.stringify(left) === JSON.stringify(right)) return { kind: 'number', value: +['==', '<=', '>='].includes(e.op) };
  if ((e.op === '*' && (is(left, 0) || is(right, 0))) || (e.op === '-' && JSON.stringify(left) === JSON.stringify(right))) return { kind: 'number', value: 0 };
  if (e.op === '^' && is(right, 0)) return { kind: 'number', value: 1 };
  if ((e.op === '+' || e.op === '-') && is(right, 0)) return left;
  if ((e.op === '+' && is(left, 0)) || (e.op === '*' && is(left, 1))) return right;
  if ((e.op === '*' || e.op === '/') && is(right, 1)) return left;
  return { ...e, left, right };
}
/** 找事件时同一个式子要取值上千次：依赖只看一遍式子就记住（返回的集合只读） */
const known = new Map<string, { names: ReadonlySet<string>; calls: ReadonlySet<string> }>();
export function dependencies(src: string | number): { names: ReadonlySet<string>; calls: ReadonlySet<string> } {
  const key = String(src), hit = known.get(key); if (hit) return hit;
  const names = new Set<string>(), calls = new Set<string>();
  const walk = (e: Expr) => {
    if (e.kind === 'name') names.add(e.name);
    else if (e.kind === 'unary') walk(e.arg);
    else if (e.kind === 'binary') { walk(e.left); walk(e.right); }
    else if (e.kind === 'call') { calls.add(e.name); e.args.forEach((a, i) => { if (!(Object.hasOwn(SNAP_ARITY, e.name) && i < SNAP_ARITY[e.name] && a.kind === 'name')) walk(a); }); }
  };
  walk(dependencyTree(parseExpression(src))); if (known.size > 4000) known.clear(); known.set(key, { names, calls }); return { names, calls };
}
/** 式子里有没有直接写到这些名字（函数参数里的也算）：没写到，换这些量的值就不会改变结果 */
export function mentions(src: string | number | undefined, names: readonly string[]): boolean {
  if (src === undefined || typeof src === 'number') return false;
  const walk = (e: Expr): boolean => e.kind === 'name' ? names.includes(e.name) : e.kind === 'unary' ? walk(e.arg) : e.kind === 'binary' ? walk(e.left) || walk(e.right) : e.kind === 'call' ? e.args.some(walk) : false;
  return walk(parseExpression(src));
}
const greek = ['alpha', 'beta', 'gamma', 'delta', 'theta', 'lambda', 'mu', 'rho', 'tau', 'phi', 'omega', 'pi'];
const texEscape = (s: string) => s.replace(/[\\{}#$%&_^~]/g, (c) => `\\${c}`);
function texName(name: string): string {
  const trig = /^(sin|cos|tan|cot)(\d+)$/.exec(name);
  if (trig) return `\\${trig[1]} ${trig[2]}^\\circ`;
  const base = (s: string) => greek.includes(s) ? `\\${s}` : s.length === 1 && /[a-zA-Z]/.test(s) ? s : `\\mathrm{${texEscape(s)}}`;
  const explicit = /^([^_]+)_(.+)$/.exec(name);
  if (explicit) return `${base(explicit[1])}_{${base(explicit[2])}}`;
  const prefix = greek.find((g) => name.startsWith(g));
  if (prefix && name.length > prefix.length) return `\\${prefix}_{${base(name.slice(prefix.length))}}`;
  const indexed = /^([A-Za-z])([A-Z]+|\d+)$/.exec(name);
  return indexed ? `${indexed[1]}_{${indexed[2]}}` : base(name);
}
const LETTER: Record<string, string> = { alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', theta: 'θ', lambda: 'λ', varphi: 'φ', omega: 'ω', sigma: 'σ', phi: 'φ', rho: 'ρ', tau: 'τ', eta: 'η', mu: 'μ' };
/** 变量名写成“字母_下标”，给画面角落的读数用：mu1 → μ_1，mA → m_A，L0 → L_0。先认希腊字母，不然 mu1 会被拆成 m 和下标 u1 */
export function plainName(name: string): string {
  const g = Object.keys(LETTER).find((x) => name.startsWith(x)), rest = g ? name.slice(g.length).replace(/^_/, '') : '';
  if (g && /^[A-Za-z0-9]{0,2}$/.test(rest)) return rest ? `${LETTER[g]}_${rest}` : LETTER[g];
  const m = /^([A-Za-z]+)_([A-Za-z0-9]{1,2})$/.exec(name) ?? /^([mMvRr])([A-Za-z0-9]{1,2})$/.exec(name) ?? /^([A-Za-z])(\d{1,2})$/.exec(name);
  return m ? `${m[1]}_${m[2]}` : name;
}
export function expressionToTex(src: string | number): string {
  const render = (e: Expr): string => {
    if (e.kind === 'number') return String(e.value).replace(/e([+-]?\d+)$/i, '\\times 10^{$1}');
    if (e.kind === 'name') return texName(e.name);
    if (e.kind === 'unary') return `${e.op}${e.arg.kind === 'binary' ? `\\left(${render(e.arg)}\\right)` : render(e.arg)}`;
    if (e.kind === 'call') {
      const a = e.args.map(render);
      if (e.name === 'sqrt') return `\\sqrt{${a[0]}}`;
      if (e.name === 'if' && a.length === 3) return `\\begin{cases}${a[1]}, & ${a[0]}\\\\ ${a[2]}, & \\text{其他}\\end{cases}`;
      if (e.name === 'abs') return `\\left|${a[0]}\\right|`;
      const named: Record<string, string> = { sin: '\\sin', cos: '\\cos', tan: '\\tan', atan: '\\arctan', asin: '\\arcsin', acos: '\\arccos', ln: '\\ln', log: '\\ln', exp: '\\exp', max: '\\max', min: '\\min' };
      if (named[e.name]) return e.args.length === 1 && e.args[0].kind === 'name' ? `${named[e.name]} ${a[0]}` : `${named[e.name]}\\left(${a.join(',')}\\right)`;
      return `\\operatorname{${texEscape(e.name)}}\\left(${a.join(',')}\\right)`;
    }
    const a = render(e.left), b = render(e.right), bracket = (x: Expr, text: string) => x.kind === 'binary' && ['+', '-'].includes(x.op) ? `\\left(${text}\\right)` : text;
    if (e.op === '/') return `\\frac{${a}}{${b}}`;
    if (e.op === '^') return (e.left.kind === 'name' || e.left.kind === 'number') && !a.includes('^') && !a.includes(' ') ? `${a}^{${b}}` : `{${e.left.kind === 'binary' || e.left.kind === 'unary' ? `\\left(${a}\\right)` : a}}^{${b}}`;   // 名字直接接上标：m_{A}^{2} 上下标叠放，和课本一致
    if (e.op === '*') return e.right.kind === 'number' ? `${bracket(e.left, a)}\\times ${b}` : `${bracket(e.left, a)} ${bracket(e.right, b)}`;
    return `${a}${e.op}${e.op === '-' ? bracket(e.right, b) : b}`;
  };
  return render(parseExpression(src));
}
