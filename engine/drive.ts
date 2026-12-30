// 规定运动只依赖参数与绝对时间 t。解析求导，不用相邻采样的速度差反推加速度。
import { evaluate, parseExpression, type Expr } from './expr.ts';
import type { DriveSpec } from './sim.ts';
type Jet = [number, number, number];   // 值、一阶导、二阶导
/** 规定运动是不是从 t=0 就开始 */
export const startsAtZero = (d: DriveSpec, vars: Record<string, number>) => !d.after || d.after.event === 'start' || d.after.event === 'time' && evaluate(d.after.t ?? 0, { vars }) === 0;
export function driveMotion(d: DriveSpec, vars: Record<string, number>) {
  if ((d.v === undefined) === (d.s === undefined)) throw new Error('drive 必须且只能写 v 或 s；v 是有符号速度，s 是沿轨道坐标');
  const compile = (e: Expr): ((t: number) => Jet) => {
    const constant = (v: number) => (_t: number): Jet => [v, 0, 0];
    if (e.kind === 'number') return constant(e.value);
    if (e.kind === 'name') {
      if (e.name === 't') return (t) => [t, 1, 0];
      if (e.name === 'pi') return constant(Math.PI);
      if (!(e.name in vars)) throw new Error(`drive 的 ${e.name} 没有定义；运动式只能含参数和时间 t`);
      return constant(vars[e.name]);
    }
    const unary = (a: (t: number) => Jet, f: (x: number) => number, df: (x: number) => number, ddf: (x: number) => number) => (t: number): Jet => { const [x, v, a0] = a(t); return [f(x), df(x) * v, ddf(x) * v * v + df(x) * a0]; };
    const mul = (a: Jet, b: Jet): Jet => [a[0] * b[0], a[1] * b[0] + a[0] * b[1], a[2] * b[0] + 2 * a[1] * b[1] + a[0] * b[2]];
    if (e.kind === 'unary' && ['+', '-'].includes(e.op)) { const a = compile(e.arg), sign = e.op === '-' ? -1 : 1; return (t) => a(t).map((x) => sign * x) as Jet; }
    if (e.kind === 'binary') {
      const a = compile(e.left), b = compile(e.right);
      if (e.op === '+' || e.op === '-') return (t) => { const x = a(t), y = b(t), sign = e.op === '+' ? 1 : -1; return x.map((v, k) => v + sign * y[k]) as Jet; };
      if (e.op === '*') return (t) => mul(a(t), b(t));
      if (e.op === '/') { const inv = unary(b, (x) => 1 / x, (x) => -1 / x ** 2, (x) => 2 / x ** 3); return (t) => mul(a(t), inv(t)); }
      if (e.op === '^') {
        const hasT = (e: Expr): boolean => e.kind === 'name' ? e.name === 't' : e.kind === 'unary' ? hasT(e.arg) : e.kind === 'binary' ? hasT(e.left) || hasT(e.right) : e.kind === 'call' ? e.args.some(hasT) : false;
        if (hasT(e.right)) throw new Error('drive 的幂指数不能含 t；请写成 exp()');
        const p = b(0)[0];
        return unary(a, (x) => x ** p, (x) => p === 0 ? 0 : p * x ** (p - 1), (x) => p === 0 || p === 1 ? 0 : p * (p - 1) * x ** (p - 2));
      }
    }
    if (e.kind === 'call' && e.args.length === 1) {
      const a = compile(e.args[0]);
      if (e.name === 'sin') return unary(a, Math.sin, Math.cos, (x) => -Math.sin(x));
      if (e.name === 'cos') return unary(a, Math.cos, (x) => -Math.sin(x), (x) => -Math.cos(x));
      if (e.name === 'exp') return unary(a, Math.exp, Math.exp, Math.exp);
      if (['ln', 'log'].includes(e.name)) return unary(a, Math.log, (x) => 1 / x, (x) => -1 / x ** 2);
      if (e.name === 'sqrt') return unary(a, Math.sqrt, (x) => 0.5 / Math.sqrt(x), (x) => -0.25 / x ** 1.5);
    }
    throw new Error('drive 运动式支持 + - * /、常数幂、sin/cos/exp/ln/log/sqrt；分段请用 after/until，不能写不光滑函数');
  };
  const f = compile(parseExpression(d.v ?? d.s!));
  return (t: number) => {
    const q = f(t), v = d.v !== undefined ? q[0] : q[1], a = d.v !== undefined ? q[1] : q[2];
    if (![v, a, ...(d.s !== undefined ? [q[0]] : [])].every(Number.isFinite)) throw new Error(`drive 在 t=${t} 的位置、速度或加速度不是有限数值，请检查定义域`);
    return { v, a, s: d.s !== undefined ? q[0] : undefined };
  };
}
