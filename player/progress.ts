// 学习记录：每道题看到哪一问、哪几问讲完了。只存在这个浏览器里（localStorage），换设备看不到。
// 题的写法和 From.last 一致：题库题用文件夹名，自己放的题用 job-… / local-… / 本地编号。
export type Progress = { title: string; n: number; done: number[]; ask: number; label: string; step: number; t: number };
const KEY = 'nanti-progress', MAX = 600;
let memo: { raw: string | null; all: Record<string, Progress> } = { raw: '', all: {} };
export function readProgress(): Record<string, Progress> {
  try {
    const raw = localStorage.getItem(KEY); if (raw === memo.raw) return memo.all;
    const v = JSON.parse(raw ?? '{}') as Record<string, Progress>, all: Record<string, Progress> = {};
    for (const [k, p] of Object.entries(v ?? {})) if (p && typeof p.title === 'string' && p.n > 0 && Array.isArray(p.done) && Number.isFinite(p.ask) && Number.isFinite(p.step)) all[k] = p;
    memo = { raw, all }; return all;
  } catch { return {}; }
}
/** 讲完一问时，停在哪改记成下一个没讲完的问（从头开始），“接着看”不会回到已经讲完的结果 */
export function writeProgress(key: string, p: { title: string; labels: string[]; ask: number; step: number; finished: boolean }) {
  if (!key) return;
  const all = { ...readProgress() }, old = all[key], { finished, labels } = p, n = labels.length; let { ask, step } = p;
  const done = [...new Set([...(old?.n === n ? old.done : []), ...(finished ? [p.ask] : [])])].sort((a, b) => a - b);
  if (finished) { const order = [...labels.keys()], next = [...order.slice(ask + 1), ...order.slice(0, ask)].find((i) => !done.includes(i)); if (next !== undefined) { ask = next; step = 0; } }
  all[key] = { title: p.title, n, done, ask, label: labels[ask], step, t: Date.now() };
  const keys = Object.keys(all); if (keys.length > MAX) for (const k of keys.sort((a, b) => all[a].t - all[b].t).slice(0, keys.length - MAX)) delete all[k];
  try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* 记不住不影响看题 */ }
}
export function dropProgress(key?: string) {
  try { if (!key) localStorage.removeItem(KEY); else { const all = { ...readProgress() }; delete all[key]; localStorage.setItem(KEY, JSON.stringify(all)); } } catch { /* 无 */ }
}
export const isDone = (p: Progress) => p.done.length >= p.n;
/** 最近看的、还没看完的一道 */
export function lastOpen(): [string, Progress] | undefined { return Object.entries(readProgress()).filter(([, p]) => !isDone(p)).sort((a, b) => b[1].t - a[1].t)[0]; }
/** 题的写法 → 播放地址，带 at 时直接到上次那一步 */
export const hrefOf = (key: string, at?: Pick<Progress, 'ask' | 'step'>) => {
  const q = key.startsWith('job-') ? ['job', key.slice(4)] : key.startsWith('local-') ? ['local', key.slice(6)] : /^[0-9a-f]{8}-[0-9a-f]{4}-/.test(key) ? ['mine', key] : ['lib', key];
  return `play.html?${q[0]}=${encodeURIComponent(q[1])}${at ? `&at=${at.ask}.${at.step}` : ''}`;
};
