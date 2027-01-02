// 算过的题记在浏览器里：内存一层，IndexedDB 一层。引擎代码变了，旧结果自动作废。
import type { PasteIssue } from './paste-state.ts';
import type { Problem, Solved } from '../engine/solve.ts';
import { mineName } from './typeset.ts';
import VERSION from 'virtual:engine-version';   // 引擎全部源文件的指纹（tools/网页插件.mjs）：改了任何一个，旧结果自动作废

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
const keys = new WeakMap<Problem, string>();   // 题库一次要问几百道题的 key，同一道题只算一次
export const keyOf = (p: Problem) => { let k = keys.get(p); if (!k) keys.set(p, k = `${VERSION}:${hash(JSON.stringify(p))}`); return k; };

let opened: Promise<IDBDatabase | null> | undefined;
function db() {
  return opened ??= new Promise((resolve) => {
    try {
      const r = indexedDB.open('nanti', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('solved'); r.result.createObjectStore('mine', { keyPath: 'id' }); };
      r.onsuccess = () => resolve(r.result); r.onerror = () => resolve(null); r.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
}
function request<T>(store: string, mode: IDBTransactionMode, go: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  return db().then((d) => new Promise((resolve) => {
    if (!d) return resolve(undefined);
    try { const q = go(d.transaction(store, mode).objectStore(store)); q.onsuccess = () => resolve(q.result); q.onerror = () => resolve(undefined); } catch { resolve(undefined); }
  }));
}
// 只在内存里留最近看过的几道，长时间换题不会越占越多；更早的从浏览器存储里取
const memory = new Map<string, Solved>(), KEEP = 12;
function keep(key: string, solved: Solved) { memory.delete(key); memory.set(key, solved); if (memory.size > KEEP) memory.delete(memory.keys().next().value!); }
export async function cached(key: string): Promise<Solved | undefined> {
  const hit = memory.get(key); if (hit) { keep(key, hit); return hit; }
  const stored = await request<Solved>('solved', 'readonly', (s) => s.get(key));
  if (stored) keep(key, stored);
  return stored;
}
export const has = async (key: string) => (await request<IDBValidKey>('solved', 'readonly', (s) => s.getKey(key))) !== undefined;
export const store = (key: string, solved: Solved) => request('solved', 'readwrite', (s) => s.put(solved, key));
export function remember(key: string, solved: Solved) { keep(key, solved); void request('solved', 'readwrite', (s) => s.put(solved, key)); }

export type Mine = { id: string; name: string; problem: Problem; image?: string; spoiler?: boolean; time: number; repair?: string; original?: Problem; attempts?: number; lastPasteIssue?: PasteIssue; /** 怎么来的，卡片上显示；没有就是贴回来的 */ src?: string };
export const allMine = async () => ((await request<Mine[]>('mine', 'readonly', (s) => s.getAll())) ?? []).map((m) => ({ ...m, name: mineName(m) })).sort((a, b) => b.time - a.time);
/** 读得到这个浏览器里的题吗（读不到时 allMine 给的也是空的，和“没有题”分不开） */
export const mineReadable = async () => (await request('mine', 'readonly', (s) => s.count())) !== undefined;
/** 存进浏览器；真的写进去了才算成功。存不下（无痕窗口、空间满了、被禁用）时通知页面，让用户自己留一份 */
let onLost: (m: Mine) => void = () => {};
export const whenNotSaved = (tell: (m: Mine) => void) => { onLost = tell; };
export async function saveMine(m: Mine): Promise<boolean> {
  const d = await db();
  const ok = !!d && await new Promise<boolean>((resolve) => {
    try { const t = d.transaction('mine', 'readwrite'); t.oncomplete = () => resolve(true); t.onerror = t.onabort = () => resolve(false); t.objectStore('mine').put(m); } catch { resolve(false); }
  });
  if (!ok) onLost(m);
  return ok;
}

export const deleteMine = (id: string) => request('mine', 'readwrite', (s) => s.delete(id));
export type CatalogState = 'engine' | 'partial' | 'none';
export function catalogState(p: Problem, s?: Solved): CatalogState {
  if (p.unsupported || !s?.sim && s && !s.pending) return 'none';
  return s && !s.pending && s.asks.length > 0 && s.asks.every((a) => a.verified && a.ok !== false) ? 'engine' : 'partial';
}
