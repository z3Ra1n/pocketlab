// 拆卷：把整张卷子的 PDF 拆成一题一题的材料，给 AI 编程工具（Trae、Cursor、Claude Code…）按整卷做题用。
//   npm run 拆卷                      拆 放卷/ 里所有 PDF
//   npm run 拆卷 -- 放卷/2024-湖南.pdf 放卷/2025-山东.pdf
// 每份卷子输出到 材料/<卷名>/：全卷.pdf、全卷文字.txt、第01页.png…（每页一张图）、题号.json（每题从第几页到第几页）。
// 卷名取 PDF 文件名（建议改成“年份-地区”，如 2024-湖南.pdf）。题号是按页面文字自动找的，可能有错，做题前要对着页面图核对。
// 需要 poppler（pdftotext、pdftoppm）：Mac 运行 brew install poppler。
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, copyFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, basename, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const redo = process.argv.includes('--重做');
let inputs = process.argv.slice(2).filter((a) => a !== '--重做');
if (!inputs.length) inputs = [join(root, '放卷')];
const pdfs = inputs.flatMap((p) => {
  if (!existsSync(p)) { console.log(`找不到：${p}`); return []; }
  return statSync(p).isDirectory() ? readdirSync(p).filter((f) => /\.pdf$/i.test(f)).sort().map((f) => join(p, f)) : [p];
});
if (!pdfs.length) { console.log('没有找到 PDF。把卷子 PDF 放进 放卷/ 文件夹，或者写出 PDF 的路径：npm run 拆卷 -- <卷.pdf>'); process.exit(1); }
try { execFileSync('pdftotext', ['-v'], { stdio: 'ignore' }); execFileSync('pdftoppm', ['-v'], { stdio: 'ignore' }); }
catch { console.log('缺少 poppler（pdftotext、pdftoppm）。Mac 运行 brew install poppler 安装；装不了时，AI 工具可以直接读 PDF，自己找每题在第几页。'); process.exit(1); }

// 按页顺序找题号：“14．”“14.”“14、”开头的行。遇到 1 重新开始（卷首注意事项也有 1．2．3．）；理综卷物理从 14 开始，25 之后可能跳到 33～35（选考）。
function scan(page, re) {
  const found = []; let p = 0;
  for (let pg = 0; pg < page.length; pg++) for (const line of page[pg].split('\n')) {
    const m = line.match(re); if (!m) continue; const n = +m[1];
    if (n === 1 || (p <= 3 && n === 14)) { found.length = 0; found.push([n, pg + 1]); p = n; continue; }
    if (!p) continue;
    if (n === p + 1 || (p >= 24 && p < n && n >= 33 && n <= 35)) { found.push([n, pg + 1]); p = n; }
    else if (n === p + 2 && n <= 25) { found.push([n - 1, pg + 1], [n, pg + 1]); p = n; }   // 漏认一个题号（排版断行），补上
  }
  const seq = []; for (const f of found) { if (seq.length && f[0] <= seq.at(-1)[0]) break; seq.push(f); }   // 只取第一段连续上升的（卷末答案区也有题号）
  return seq;
}

for (const pdf of pdfs) {
  const name = basename(pdf).replace(/\.pdf$/i, '').trim().replace(/\s+/g, '-');
  const out = join(root, '材料', name);
  if (existsSync(join(out, '题号.json')) && !redo) { console.log(`${name}：已经拆过，在 材料/${name}/（要重拆加 --重做）`); continue; }
  mkdirSync(out, { recursive: true });
  const pages = +execFileSync('pdfinfo', [pdf], { encoding: 'utf8' }).match(/Pages:\s+(\d+)/)[1];
  const page = Array.from({ length: pages }, (_, i) => execFileSync('pdftotext', ['-layout', '-f', String(i + 1), '-l', String(i + 1), pdf, '-'], { encoding: 'utf8' }));
  writeFileSync(join(out, '全卷文字.txt'), page.map((t, i) => `==== 第 ${i + 1} 页 ====\n${t}`).join('\n'));
  copyFileSync(pdf, join(out, '全卷.pdf'));
  execFileSync('pdftoppm', ['-r', '120', '-png', pdf, join(out, '第')]);
  // pdftoppm 输出 第-1.png / 第-01.png，统一改成 第01页.png
  for (const f of readdirSync(out)) { const m = /^第-(\d+)\.png$/.exec(f); if (m) execFileSync('mv', [join(out, f), join(out, `第${String(+m[1]).padStart(2, '0')}页.png`)]); }
  let seq = scan(page, /^\s*(\d{1,2})\s*．/);
  if (seq.length < 3) seq = scan(page, /^\s*(\d{1,2})\s*[．.、](?!\d)/);
  const img = (pg) => `第${String(pg).padStart(2, '0')}页.png`;
  const questions = seq.map(([no, a], i) => {
    const b = i + 1 < seq.length ? seq[i + 1][1] : a;
    const pgs = []; for (let x = a; x <= b; x++) pgs.push(x);
    return { no, folder: `${name}-${String(no).padStart(2, '0')}`, pages: pgs, images: pgs.map(img) };
  });
  writeFileSync(join(out, '题号.json'), JSON.stringify({
    name, pages, note: '题号和页码是按文字自动找的，可能漏题、错页，或混进化学、生物题（理综卷）。做题前对着页面图核对，只做物理题。答案可能紧跟题目，也可能在卷末。',
    questions,
  }, null, 1));
  const doneAlready = questions.filter((q) => existsSync(join(root, '我的题目', q.folder, 'standard.json'))).map((q) => q.no);
  console.log(`${name}：${pages} 页，找到 ${questions.length} 题（${questions.map((q) => q.no).join(' ') || '没找到，需要自己看页面图'}）→ 材料/${name}/` + (doneAlready.length ? `；我的题目里已有 ${doneAlready.join(' ')}` : ''));
}
