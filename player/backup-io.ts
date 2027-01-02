// 备份和恢复里要用浏览器的部分：收齐题目、存成文件、写回浏览器。“我的题目”页点到才加载。文件格式和合并规则在 backup.ts。
import { allMine, mineReadable, saveMine, type Mine } from './cache.ts';
import { isBackup, merge, missedText, pack, restoredText, sizeText, unpack } from './backup.ts';
import { fetchJob, fetchLocal } from './fetch-mine.ts';
import { shrink } from './picture.ts';
import { IN_APP, LOCAL, copyText } from './site.ts';

/** “我的题目”里能播放的全部题。装在自己电脑上时，自动生成的和文件夹里的也算，存进备份才能拿到手机上看。missed、unread：没收进来的，备份时要说出来 */
async function collect(): Promise<{ items: Mine[]; missed: string[]; unread: boolean }> {
  const unread = !await mineReadable(), missed: string[] = [];
  const mine = (await allMine()).filter((m) => !/^(?:job|local)-/.test(m.id)); if (!LOCAL) return { items: mine, missed, unread };   // 带这两种前缀的是本机题目的临时副本
  const list = async <T>(path: string): Promise<T[]> => { let r: Response; try { r = await fetch(path); } catch { throw new Error('本机服务连不上，电脑上生成的题读不到。确认 npm start 还开着，再试一次。'); } if (!r.ok) throw new Error('本机服务没有回应，请重新启动后再试。'); return r.json() as Promise<T[]>; };
  const [jobs, files] = await Promise.all([list<{ id: string; state: string; title?: string | null }>('api/jobs'), list<{ id: string; time: number; title: string }>('api/local')]);
  for (const j of jobs) if (j.state === 'done' || j.state === 'partial') { const m = await fetchJob(j.id); if (m) mine.push(m); else missed.push(j.title || '自动生成的一道'); }
  for (const f of files) { const m = await fetchLocal(f.id); if (m) mine.push({ ...m, time: Math.round(f.time) }); else missed.push(f.title); }
  return { items: mine.sort((a, b) => b.time - a.time), missed, unread };
}
/** 存成一个文件，返回大小（字节） */
export function download(parts: string[], name: string): number {
  const blob = new Blob(parts, { type: 'application/json' }), url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60_000); return blob.size;
}
const LAST = 'nanti-backup';
/** 上次备份的时间；没备份过是 0 */
export async function backup(): Promise<{ text: string; ok: boolean }> {
  const { items, missed, unread } = await collect(), short = missedText(missed, unread), now = Date.now(), done = () => { try { localStorage.setItem(LAST, JSON.stringify({ t: now, n: items.length })); } catch { /* 记不住上次的时间不影响备份 */ } };
  if (!items.length) return { text: short || '还没有可以备份的题。', ok: false };
  if (IN_APP) {   // 微信、小红书这些 App 里打开的网页存不了文件：改成复制文字
    if (!await copyText(pack(items, now, false).join(''))) return { text: '这个 App 里的网页存不了文件。在弹出的框里全选复制，先存到备忘录；再用手机自带的浏览器打开本站，点“放题”里的“粘贴回复”，贴进去就能放回。', ok: true };
    done(); return { text: `这个 App 里的网页存不了文件，已经把 ${items.length} 道题复制成文字（不带截图），先粘贴到备忘录。再用手机自带的浏览器打开本站，点“放题”里的“粘贴回复”，贴进去就能全部放回。${short}`, ok: !short };
  }
  for (const m of items) if (m.image) m.image = await shrink(m.image);
  const name = `口袋实验室-我的题目-${new Date(now).toLocaleDateString('sv-SE')}.json`, size = download(pack(items, now), name); done();
  return { text: `${items.length} 道题已存成“${name}”（${sizeText(size)}），在浏览器的下载文件夹里。${LOCAL ? '想在手机上看，把它发到手机，打开在线版的“我的题目”，点“从备份恢复”。' : '换手机或换浏览器后，在这一页点“从备份恢复”，选这个文件。'}${short}`, ok: !short };
}
type Step = (done: number, all: number) => void;
/** 把一份备份（或一道题的 JSON）放回来。只加，不改也不删现有的题 */
export async function restore(text: string, step: Step = () => {}): Promise<{ text: string; ok: boolean; saved: number }> {
  const { rows, broken, newer } = unpack(text), lost: string[] = []; let saved = 0, seen = performance.now();
  const r = await merge(rows, (await collect()).items, { now: Date.now(), newId: () => crypto.randomUUID(), step: async (i, n) => { if (performance.now() - seen < 60) return; step(i, n); await new Promise((go) => setTimeout(go)); seen = performance.now(); } });
  for (const m of r.add) if (await saveMine({ ...m, src: '从备份恢复' })) saved++; else lost.push(m.name);
  return { ...restoredText({ saved, same: r.same, bad: r.bad, lost, broken, newer }), saved };
}
export async function restoreFile(f: File, step?: Step): Promise<{ text: string; ok: boolean; saved: number }> {
  if (f.size > 3e6 && !isBackup(await f.slice(0, 4000).text())) throw new Error(`“${f.name}”不是备份文件。请选点“备份成文件”时存下来的那个 .json 文件。`);   // 误选了照片、视频：别整个读进来
  return restore(await f.text(), step);
}
