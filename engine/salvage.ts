// AI 的回复大部分能用、只有个别地方读不懂时：把读不懂的地方拿掉并记下来，剩下的照常演示和核对，不让学生为一处写法来回改。
// 只拿掉“读数”和不认识的字段，不改物理：拿掉读数的小问是“AI 给出，未核验”；拿掉字段后算出来的和答案对不上，照样要求修改。
import { validate } from './validate.ts';
import type { Ask, Problem, Step } from './solve.ts';

/** 拿掉了什么，写在题目上（下划线开头，不参与计算） */
export type Dropped = { _dropped?: string[] };
export const droppedOf = (P: Problem): string[] => (P as Dropped)._dropped ?? [];
/** 拿掉的是场景里的条件（摩擦因数写成了不认识的名字）：模拟少了一个条件，对上了答案也不能算核验 */
export const lostConditions = (dropped: string[]): string[] => dropped.filter((d) => d.includes('不支持，不会生效') && !d.includes('.option.') && !/^(第二组：)?scene\.(dt|fps|type|camera) /.test(d));   // 步长、镜头不是条件；时长、单位、比例会改变结果

const EXTRAS = ['keep', 'predict'] as const;
const READING = ['expr', 'at', 'times', 'vals', 'plot', 'unknowns', 'conditions', 'scene', 'with'] as const;

/** 返回能用的题；救不回来（场景本身有问题，或拿掉以后没有一问能核对）返回 undefined */
export function salvage(P: Problem): Problem | undefined {
  let Q: Problem; try { Q = structuredClone(P); } catch { return undefined; }
  if (P.unsupported || !Array.isArray(Q.asks)) return undefined;
  const dropped: string[] = []; let errors: string[];
  try { errors = validate(Q, true, dropped); } catch { return undefined; }
  for (let round = 0; round < 3 && errors.length; round++) {
    for (const e of errors) {
      const m = /^(?:第二组：)?第 \((.+?)\) 问(?:解题第 (\d+) 步)?/.exec(e); if (!m) return undefined;
      const ask = Q.asks.find((a) => a.id === m[1]) as (Ask & Record<string, unknown>) | undefined, steps = (Q.solution as Record<string, Step[]> | undefined)?.[m[1]];
      if (m[2]) { const st = steps?.[+m[2] - 1] as (Step & Record<string, unknown>) | undefined; if (!st) return undefined; if (st.check === undefined && st.basis === undefined && st.at === undefined && st.show === undefined) return undefined; delete st.check; delete st.basis; delete st.at; delete st.show; }
      else {
        if (!ask) return undefined;
        // 只是画面提示、预测题写错：拿掉它自己，读数照常核对
        const extra = EXTRAS.find((k) => e.includes(` 的 ${k}`)); if (extra) { delete ask[extra]; if (!dropped.includes(e.replace(/^第二组：/, ''))) dropped.push(e.replace(/^第二组：/, '')); continue; }
        const had = READING.some((k) => ask[k] !== undefined) || !!ask.option?.claim; if (!had) return undefined;
        for (const k of READING) delete ask[k]; if (ask.option) delete ask.option.claim; delete ask.focus;
      }
      if (!dropped.includes(e.replace(/^第二组：/, ''))) dropped.push(e.replace(/^第二组：/, ''));
    }
    try { errors = validate(Q, true, dropped); } catch { return undefined; }
  }
  if (errors.length || !Q.asks.some((a) => a.expr !== undefined || a.option?.claim !== undefined)) return undefined;
  (Q as Dropped)._dropped = [...new Set(dropped)];
  return Q;
}
