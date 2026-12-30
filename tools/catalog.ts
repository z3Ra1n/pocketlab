// 生成网站首页用的题库目录（只含标题、板块、小问数），首页不必加载整套题目文件。
//   node tools/catalog.ts   → player/public/catalog.json（npm run build 会先运行它）
import { readFileSync, readdirSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { secOf, topicOf, yearOf } from '../player/view-rules.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
type Item = { key: string; title: string; topic: string; sec: string; year?: number; asks: number; ok?: number; group: string; no?: number; type?: string };
const read = (f: string) => JSON.parse(readFileSync(f, 'utf8'));
const items: Item[] = [];
// 每道题有几问由引擎核验通过（tools/求解.ts 提前算好的），首页据此公布比例
const checked: Record<string, [string, number]> = existsSync(join(root, 'tools/核验.json')) ? read(join(root, 'tools/核验.json')) : {};
// 试卷专栏：按卷整理
for (const dir of readdirSync(join(root, 'papers')).sort().reverse()) {
  const metaFile = join(root, 'papers', dir, '卷.json'); if (!existsSync(metaFile)) continue;
  const m = read(metaFile);
  for (const q of m.questions ?? []) {
    const f = q.folder && join(root, 'papers', dir, q.folder, 'standard.json'); if (!f || !existsSync(f)) continue;
    const P = read(f);
    items.push({ key: `${dir}/${q.folder}`, title: P.title ?? q.topic ?? `第 ${q.no} 题`, topic: q.topic ?? topicOf(P), sec: secOf(P), year: yearOf(dir), asks: (P.asks ?? []).length, ok: checked[`papers/${dir}/${q.folder}`]?.[1], group: `试卷 · ${m.name}`, no: q.no, type: q.type });
  }
}
// 题库：真题、例题按板块
for (const dir of readdirSync(join(root, 'problems')).sort()) {
  const f = join(root, 'problems', dir, 'standard.json'); if (!existsSync(f)) continue;
  const P = read(f);
  items.push({ key: dir, title: P.title ?? dir, topic: topicOf(P), sec: secOf(P), year: yearOf(`${dir} ${P.title ?? ''}`), asks: (P.asks ?? []).length, ok: checked[`problems/${dir}`]?.[1], group: dir.startsWith('示例') || dir.startsWith('00') ? '知识点示例' : '真题' });
}
mkdirSync(join(root, 'player/public'), { recursive: true });
writeFileSync(join(root, 'player/public/catalog.json'), JSON.stringify(items));
console.log(`题库目录：${items.length} 道`);
