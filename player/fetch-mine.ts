// 存在自己电脑上的题：网站自动生成的（/api/jobs）、AI 工具写在“我的题目”文件夹里的（/api/local）。从本机服务读出来，整理成和贴回来的题一样的一条。
// 播放器打开这类题、“我的题目”做备份都用它。
import type { Mine } from './cache.ts';
import { readLessonReply } from './lesson-input.ts';
import { nameOf } from './typeset.ts';

const dataUrl = (b: Blob) => new Promise<string>((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.readAsDataURL(b); });
/** 题目有好几张截图时，按顺序上下拼成一张 */
async function stack(blobs: Blob[]): Promise<string> {
  if (blobs.length === 1) return dataUrl(blobs[0]);
  const im = await Promise.all(blobs.map((b) => createImageBitmap(b))), w = Math.max(...im.map((x) => x.width)), gap = 12;
  const c = document.createElement('canvas'); c.width = w; c.height = im.reduce((h, x) => h + Math.round(x.height * w / x.width), 0) + gap * (im.length - 1);
  const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); let y = 0;
  for (const x of im) { const h = Math.round(x.height * w / x.width); g.drawImage(x, 0, y, w, h); y += h + gap; }
  return c.toDataURL('image/jpeg', 0.88);
}
/** “我的题目/<名字>/standard.json”：每次都按文件最新内容读 */
export async function fetchLocal(id: string): Promise<Mine | undefined> {
  try {
    const at = `api/local/${encodeURIComponent(id)}`, r = await fetch(at); if (!r.ok) return undefined;
    const j = await r.json() as { id: string; reply: string; hasImage?: boolean }, reply = readLessonReply(j.reply), p = reply.problem;
    let image: string | undefined; if (j.hasImage) try { image = await dataUrl(await (await fetch(`${at}/image`)).blob()); } catch { /* 没有题图也能看 */ }
    return { id: `local-${j.id}`, name: p.title ?? j.id, problem: p, image, time: Date.now(), original: reply.original, repair: reply.repair ?? undefined, attempts: 1 };
  } catch { return undefined; }
}
/** 自动生成好的一道题 */
export async function fetchJob(id: string): Promise<Mine | undefined> {
  try {
    const at = `api/jobs/${encodeURIComponent(id)}`, r = await fetch(at); if (!r.ok) return undefined;
    const j = await r.json() as { id: string; title?: string; reply?: string; repair?: string; hasImage?: boolean; images?: ('q' | 'a')[]; together?: boolean; created: number };
    if (!j.reply) return undefined;
    const reply = readLessonReply(j.reply), p = reply.problem;
    let image: string | undefined;
    if (j.hasImage) try {
      const urls = j.images ? j.images.map((role, k) => role === 'q' ? `${at}/image/${k}` : '').filter(Boolean) : [`${at}/image`];
      image = await stack(await Promise.all(urls.map(async (u) => (await fetch(u)).blob())));
    } catch { /* 没图也能看 */ }
    return { id: `job-${j.id}`, name: p.title ?? j.title ?? nameOf(p), problem: p, image, spoiler: j.together || undefined, time: j.created, original: reply.original, repair: reply.repair ?? j.repair ?? undefined, attempts: 1,
      lastPasteIssue: reply.repair ? { kind: 'scene', count: reply.issueCount } : undefined };
  } catch { return undefined; }
}
