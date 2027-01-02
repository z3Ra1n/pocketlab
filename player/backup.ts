// “我的题目”的备份文件：打包、读回来、和现有的合在一起、结果怎么说。这里不碰页面和浏览器存储，Node 里也能跑（tests/备份.ts）；存文件、写进浏览器在 backup-io.ts。
//
// 文件是一份 JSON：{ kind, version, time, note, items: [{ id, name, time, problem, image?, spoiler?, attempts? }] }，一道题占一行。
// 只存题目本身（AI 给的那份 JSON），不存核验结果：放回来以后由引擎重新算，文件里写什么都冒充不了“引擎核验”。
import type { Mine } from './cache.ts';
import { mineFrom } from './lesson-input.ts';

export const KIND = '口袋实验室·我的题目', VERSION = 1;
const NOTE = '“我的题目”的备份。换手机或换浏览器后，打开 https://z3ra1n.github.io/pocketlab/ 的“我的题目”，点“从备份恢复”，选这个文件。';
const NOT_OURS = '这个文件里没有题目。请选点“备份成文件”时存下来的那个 .json 文件。';
type Row = { id?: unknown; name?: unknown; time?: unknown; problem?: unknown; original?: unknown; asks?: unknown; image?: unknown; spoiler?: unknown; attempts?: unknown };

/** 分段给出文件内容（截图很大，别拼成一个长字符串）。images = false 时不带截图，给只能复制文字的地方用 */
export function pack(items: Mine[], now: number, images = true): string[] {
  const row = (m: Mine) => JSON.stringify({ id: m.id, name: m.name, time: m.time, problem: m.original ?? m.problem, image: images ? m.image : undefined, spoiler: m.spoiler || undefined, attempts: m.attempts });
  return [`${JSON.stringify({ kind: KIND, version: VERSION, time: now, note: NOTE }).slice(0, -1)},"items":[\n`, ...items.map((m, i) => `${row(m)}${i < items.length - 1 ? ',' : ''}\n`), ']}\n'];
}
/** 只看开头就知道是不是备份（放题框里也可能贴进一份备份） */
export const isBackup = (text: string) => text.slice(0, 600).includes(KIND);

/** 读文件。除了备份，单独一道题的 JSON、存成文件的 AI 回复也认 */
export function unpack(text: string): { rows: Row[]; broken: boolean; newer: boolean } {
  const s = text.replace(/^\uFEFF/, '').trim(), ours = isBackup(s);
  let box: unknown;
  try { box = JSON.parse(s); } catch {
    if (!ours) {
      if (s.length < 3e5) try { mineFrom(s); return { rows: [{ problem: s }], broken: false, newer: false }; } catch { /* 下面统一说明 */ }
      throw new Error(NOT_OURS);
    }
    // 没下完、后半截坏了：一道题一行，完整的那些行照样能读
    const rows = s.split('\n').flatMap((line) => { const t = line.trim().replace(/,$/, ''); if (!t.startsWith('{"id"')) return []; try { return [JSON.parse(t) as Row]; } catch { return []; } });
    if (!rows.length) throw new Error('这个备份文件坏了（可能没下载完），一道题都读不出来。请重新传一次，或者换一份备份。');
    return { rows, broken: true, newer: false };
  }
  const o = box as { items?: unknown; version?: unknown } | null, list: unknown[] = Array.isArray(box) ? box : Array.isArray(o?.items) ? o.items : [o];
  const rows = list.filter((x): x is Row => !!x && typeof x === 'object' && ('problem' in x || 'original' in x || 'asks' in x));
  if (!rows.length) throw new Error(ours ? '这个备份文件里没有题目。' : NOT_OURS);
  return { rows, broken: false, newer: ours && Number(o?.version) > VERSION };
}

/** 同一道题：原文一字不差 */
const keyOf = (m: Pick<Mine, 'problem' | 'original'>) => JSON.stringify(m.original ?? m.problem);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, IMAGE = /^data:image\/(?:png|jpe?g|webp|gif|bmp|avif);base64,[A-Za-z0-9+/]+=*$/;
export type Merged = { add: Mine[]; same: number; bad: string[] };
/** 和现有的合在一起，只加不改不删：一模一样的跳过，同一道题改过的两份都留下。每一道都和贴回来的回复一样重新检查 */
export async function merge(rows: Row[], have: Pick<Mine, 'id' | 'problem' | 'original'>[], opt: { now: number; newId: () => string; step?: (done: number, all: number) => Promise<void> | void }): Promise<Merged> {
  const seen = new Set(have.map(keyOf)), ids = new Set(have.map((m) => m.id)), out: Merged = { add: [], same: 0, bad: [] };
  for (const [i, row] of rows.entries()) {
    await opt.step?.(i, rows.length);
    const given = row.original ?? row.problem ?? row, text = typeof given === 'string' ? given : JSON.stringify(given), called = typeof row.name === 'string' ? row.name.trim().slice(0, 120) : '';
    if (seen.has(text)) { out.same++; continue; }
    let m: ReturnType<typeof mineFrom>; try { m = mineFrom(text); } catch { out.bad.push(called || `第 ${i + 1} 道`); continue; }
    if (seen.has(keyOf(m))) { out.same++; continue; }
    const old = typeof row.id === 'string' && UUID.test(row.id) ? row.id : '', clash = !!old && ids.has(old), id = old && !clash ? old : opt.newId();
    const time = Number(row.time), tries = Number(row.attempts);
    out.add.push({ ...m, id, name: `${called || m.name}${clash ? '（备份里的版本）' : ''}`, image: typeof row.image === 'string' && IMAGE.test(row.image) ? row.image : undefined,
      spoiler: row.spoiler === true || undefined, time: time > 1.5e12 && time <= opt.now ? time : opt.now, attempts: Number.isInteger(tries) && tries > 0 && tries < 100 ? tries : 1 });
    seen.add(text).add(keyOf(m)); ids.add(id);
  }
  return out;
}

const names = (xs: string[]) => `${xs.slice(0, 3).map((x) => `“${x}”`).join('、')}${xs.length > 3 ? ' 等' : ''}`;
export const sizeText = (bytes: number) => bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : `${(bytes / 1e6).toFixed(1)} MB`;
/** 备份时有题没收进来，一定要说，免得以为都存好了。unread：这个浏览器里的题整个读不出来 */
export const missedText = (missed: string[], unread = false) => `${unread ? '存在这个浏览器里的题暂时读不出来，没有存进去。' : ''}${missed.length ? `有 ${missed.length} 道读不出来，没有存进去：${names(missed)}。` : ''}`;
/** 恢复完的那句话：放回几道、为什么有的没放 */
export function restoredText(r: { saved: number; same: number; bad: string[]; lost: string[]; broken: boolean; newer: boolean }): { text: string; ok: boolean } {
  const s: string[] = [];
  if (r.saved) s.push(`放回了 ${r.saved} 道题。`);
  if (r.same) s.push(r.saved || r.bad.length || r.lost.length ? `有 ${r.same} 道这里本来就有，没有重复放。` : `文件里的 ${r.same} 道题这里都有，没有重复放。`);
  if (r.lost.length) s.push(`${r.lost.length} 道没能存进浏览器（空间不够，或者开着无痕窗口）：${names(r.lost)}。`);
  if (r.bad.length) s.push(`${r.bad.length} 道读不出来：${names(r.bad)}。${r.newer ? '这份备份是更新的版本存的，刷新页面再恢复一次。' : ''}`);
  if (r.broken) s.push('这个文件后半截坏了（可能没下载完），只读出了前面完整的题。');
  return { text: s.join(''), ok: !r.bad.length && !r.lost.length && !r.broken };
}
