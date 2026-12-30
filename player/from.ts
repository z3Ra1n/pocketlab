// 从哪个列表点进播放器的：首页一侧在点题目时记下，播放器据此显示“返回”、上一题 / 下一题，返回时再滚回原处。
// 只存在这个标签页里（sessionStorage），直接打开播放地址时没有记录，播放器按题目所在的试卷或板块兜底。
export type From = {
  /** 首页一侧的 hash，如 #/library?sec=力学 */
  href: string;
  /** 返回按钮上的字 */
  label: string;
  /** 筛选过的题库：列表名和按显示顺序排的题目 key */
  name?: string; keys?: string[];
  /** 离开时的滚动位置；刚看过的题（播放器里换题时会更新） */
  y?: number; last?: string;
};
const KEY = 'nanti-from';
export function readFrom(): From | null { try { const v = JSON.parse(sessionStorage.getItem(KEY) ?? 'null'); return v && typeof v.href === 'string' && v.href.startsWith('#/') && typeof v.label === 'string' ? v : null; } catch { return null; } }
export function writeFrom(f: From) { try { sessionStorage.setItem(KEY, JSON.stringify(f)); } catch { /* 记不住时按题目所在的试卷或板块返回 */ } }
/** 播放地址里是哪道题（和 From.last 同一种写法） */
export const itemOf = (href: string) => { const q = new URLSearchParams(href.split('?')[1] ?? ''); return q.get('lib') ?? q.get('mine') ?? (q.get('job') ? `job-${q.get('job')}` : q.get('local') ? `local-${q.get('local')}` : ''); };
