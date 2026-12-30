// 口袋实验室：本地服务。静态页面（dist/）+ 生成任务队列 + AI 接口设置。只监听本机 127.0.0.1，不对外。
//   npm start      → http://localhost:5180
// 环境变量：PORT（默认 5180）、NANTI_CONCURRENCY（同时生成几道，默认 1）、NANTI_ROUNDS、NANTI_DATA；AI 接口见 server/settings.mjs。
import { createServer } from 'node:http';
import { readFile, writeFile, stat, rm, readdir, copyFile } from 'node:fs/promises';
import zlib, { brotliCompressSync, gzipSync } from 'node:zlib';
import { extname, join, posix, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, dataDir, now, token } from './db.mjs';
import { generate, topics, AUTO } from './generate.mjs';
import { markLocal } from '../tools/网页插件.mjs';
import { chat } from './chat.mjs';
import { getSettings, publicSettings, saveSettings, mergeDraft, ready } from './settings.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const mineDir = join(dirname(fileURLToPath(import.meta.url)), '..', '我的题目');
/** 题目文件夹里的题图：第一张图片文件 */
const mineImage = async (id) => (await readdir(join(mineDir, id)).catch(() => [])).find((f) => /\.(png|jpe?g|webp|gif)$/i.test(f));
const PORT = +(process.env.PORT ?? 5180), CONCURRENCY = +(process.env.NANTI_CONCURRENCY ?? 1);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json' };
const COMPRESS = new Set(['.html', '.js', '.css', '.json', '.svg', '.ttf']), zcache = new Map();

// ---------- 小工具 ----------
const send = (res, code, body, headers = {}) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers }); res.end(JSON.stringify(body)); };
const fail = (res, code, message) => send(res, code, { error: message });
function readBody(req, limit = 12 << 20) {
  return new Promise((resolve, reject) => {
    let n = 0; const chunks = [];
    req.on('data', (c) => { n += c.length; if (n > limit) { reject(Object.assign(new Error('内容太大（图片请小于 8 MB）'), { code: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(n ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(Object.assign(new Error('请求格式不对'), { code: 400 })); } });
    req.on('error', reject);
  });
}
// 只接受本机页面发来的请求：防止你浏览器里打开的别的网站偷偷调用本地服务（改接口地址把 key 带走、花你的额度）
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
function trusted(req) {
  if (!LOCAL.test(req.headers.host ?? '')) return false;
  const o = req.headers.origin; if (o && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(o)) return false;
  if (req.method !== 'GET' && !String(req.headers['content-type'] ?? '').startsWith('application/json')) return false;
  return true;
}
const metaOf = (j) => { try { return JSON.parse(j.meta ?? '{}') ?? {}; } catch { return {}; } };
/** 这道题的全部截图 [{ f, role }]；旧记录只有 image 一列 */
const imagesOf = (j) => metaOf(j).images ?? (j.image ? [{ f: j.image, role: 'q' }] : []);
/** 正在生成的题：模型思考、写出了多少字。变得很快，只放在内存里 */
const live = new Map();
const jobView = (j, full = false) => ({
  id: j.id, state: j.state, topic: j.topic, phase: j.phase, round: j.round, title: j.title, label: j.label, created: j.created, finished: j.finished,
  live: j.state === 'running' ? live.get(j.id) : undefined, error: j.error, model: j.model, tokens: j.tokens_in + j.tokens_out, position: j.state === 'queued' ? queuePosition(j.id) : undefined,
  ...(full ? { reply: j.reply, repair: j.repair, text: j.text, answer: j.answer, hasImage: !!j.image, images: imagesOf(j).map((x) => x.role), together: !!metaOf(j).together, only: metaOf(j).only ?? '' } : {}),
});

function insertJob(id, topic, text, answer, meta) {
  db.prepare("INSERT INTO jobs (id, user_id, state, topic, text, answer, image, meta, phase, created) VALUES (?, 0, 'queued', ?, ?, ?, ?, ?, '排队中', ?)")
    .run(id, topic, text, answer, meta.images.find((x) => x.role === 'q')?.f ?? null, JSON.stringify(meta), now());
}

// ---------- 队列 ----------
let running = 0;
function queuePosition(id) { return db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE state = 'queued' AND created <= (SELECT created FROM jobs WHERE id = ?)").get(id).n; }
// 服务重启时，正在跑的任务退回排队
db.prepare("UPDATE jobs SET state = 'queued', phase = '排队中' WHERE state = 'running'").run();
function pump() {
  while (running < CONCURRENCY) {
    const j = db.prepare("SELECT * FROM jobs WHERE state = 'queued' ORDER BY created LIMIT 1").get();
    if (!j) return;
    running++;
    db.prepare("UPDATE jobs SET state = 'running', phase = '准备中', started = ? WHERE id = ?").run(now(), j.id);
    run(j).catch((e) => db.prepare("UPDATE jobs SET state = 'failed', error = ?, finished = ? WHERE id = ?").run(String(e?.message ?? e), now(), j.id))
      .finally(() => { running--; live.delete(j.id); pump(); });
  }
}
async function run(j) {
  const meta = metaOf(j), images = imagesOf(j).map((x) => ({ path: join(dataDir, 'uploads', x.f), role: x.role }));
  const r = await generate({ topic: j.topic, text: j.text, answer: j.answer, images, together: !!meta.together, only: meta.only ?? '' },
    ({ phase, round, think, chars }) => {
      const was = live.get(j.id); live.set(j.id, { phase, round, think, chars });
      if (was?.phase !== phase || was?.round !== round) db.prepare('UPDATE jobs SET phase = ?, round = ? WHERE id = ?').run(phase, round, j.id);
    });
  const usable = !!r.reply && r.check && !['unreadable', 'topic', 'declined'].includes(r.check.stage);
  const state = r.ok ? 'done' : usable ? 'partial' : 'failed';
  db.prepare(`UPDATE jobs SET state = ?, phase = NULL, round = ?, title = ?, label = ?, reply = ?, repair = ?, error = ?, charged = ?,
    tokens_in = ?, tokens_cached = ?, tokens_out = ?, model = ?, topic = ?, finished = ? WHERE id = ?`).run(
    state, r.rounds ?? 0, r.check?.title ?? null, r.check?.label ?? null, r.reply || null, r.ok ? null : r.check?.repair ?? null,
    r.error ?? (state === 'failed' ? (r.check?.label ?? '没有生成出可用的结果') : null), state === 'failed' ? 0 : j.charged,
    r.usage.input, r.usage.cached, r.usage.output, r.model ?? null, r.topic ?? j.topic, now(), j.id);
}

// ---------- 接口 ----------
async function api(req, res, path) {
  const m = req.method;
  if (!trusted(req)) return fail(res, 403, '只接受本机页面的请求');
  // AI 编程工具（Codex、Claude Code、Trae 等）按 AGENTS.md 做的题放在“我的题目/<名字>/standard.json”，这里列出来给网页
  if (path === '/api/local' && m === 'GET') {
    const names = await readdir(mineDir, { withFileTypes: true }).catch(() => []), out = [];
    for (const d of names) {
      if (!d.isDirectory()) continue; const f = join(mineDir, d.name, 'standard.json'); let st; try { st = await stat(f); } catch { continue; }
      let title = d.name, topic = '', unsupported = false; try { const P = JSON.parse(await readFile(f, 'utf8')); title = P.title || title; topic = P.topic || ''; unsupported = !!P.unsupported; } catch { title = `${d.name}（JSON 读不出）`; }
      let check = null; try { check = JSON.parse(await readFile(join(mineDir, d.name, 'check.json'), 'utf8')); if (check.last < st.mtimeMs - 2000) check.stale = true; } catch { /* 还没检查过 */ }
      out.push({ id: d.name, title, topic: topic || check?.topic || '', unsupported, time: st.mtimeMs, check, hasImage: !!(await mineImage(d.name)) });
    }
    return send(res, 200, out.sort((a, b) => b.time - a.time));
  }
  const lm = /^\/api\/local\/([^/]+)(\/image)?$/.exec(path);
  if (lm && m === 'GET') {
    const id = lm[1]; if (id.includes('..') || /[\\/]/.test(id)) return fail(res, 400, '名字不对');
    if (lm[2]) { const img = await mineImage(id); if (!img) return fail(res, 404, '没有题图'); res.writeHead(200, { 'content-type': types[extname(img).toLowerCase()] ?? 'image/png', 'cache-control': 'no-cache' }); return res.end(await readFile(join(mineDir, id, img))); }
    let reply; try { reply = await readFile(join(mineDir, id, 'standard.json'), 'utf8'); } catch { return fail(res, 404, '找不到这道题'); }
    let check = null; try { check = JSON.parse(await readFile(join(mineDir, id, 'check.json'), 'utf8')); } catch { /* 还没检查过 */ }
    return send(res, 200, { id, reply, check, hasImage: !!(await mineImage(id)) });
  }
  if (path === '/api/config' && m === 'GET') { const s = getSettings(); return send(res, 200, { topics, ready: ready(s), model: s.model, local: true, multi: true }); }
  if (path === '/api/settings' && m === 'GET') return send(res, 200, publicSettings());
  if (path === '/api/settings' && m === 'POST') {
    const b = await readBody(req, 1e5);
    if (b.baseUrl && !/^https?:\/\//.test(String(b.baseUrl).trim())) return fail(res, 400, '接口地址要以 http:// 或 https:// 开头');
    return send(res, 200, saveSettings(b));
  }
  if (path === '/api/settings/test' && m === 'POST') {
    const s = mergeDraft(await readBody(req, 1e5));
    if (!s.baseUrl || !s.apiKey || !s.model) return fail(res, 400, '接口地址、API key、模型名都要填（换了接口地址要重新填 key）');
    const t0 = now();
    try { const r = await chat([{ role: 'user', content: '只回复两个字：收到' }], s, { totalMs: 60e3, maxTokens: 50 }); return send(res, 200, { ok: true, reply: r.text.slice(0, 100), ms: now() - t0 }); }
    catch (e) { return fail(res, 400, e.message); }
  }
  if (path === '/api/settings/models' && m === 'POST') {
    const s = mergeDraft(await readBody(req, 1e5));
    if (!s.baseUrl || !s.apiKey) return fail(res, 400, '先填接口地址和 API key（换了接口地址要重新填 key）');
    try {
      const r = await fetch(`${s.baseUrl}/models`, { headers: { authorization: `Bearer ${s.apiKey}` }, signal: AbortSignal.timeout(20e3) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) return fail(res, 400, `读不到模型列表（${r.status}）：${String(b?.error?.message ?? '').slice(0, 200)}`);
      return send(res, 200, { models: (b.data ?? []).map((x) => x.id).filter(Boolean).sort() });
    } catch (e) { return fail(res, 400, `读不到模型列表：${e.message}`); }
  }

  if (path === '/api/jobs' && m === 'GET') return send(res, 200, db.prepare('SELECT * FROM jobs ORDER BY created DESC LIMIT 500').all().map((j) => jobView(j)));
  if (path === '/api/jobs' && m === 'POST') {
    const b = await readBody(req, 64 << 20);
    if (!ready()) return fail(res, 400, '还没有设置 AI 接口，请先到“设置”里填好');
    const id = token(9);
    // 再生成一次：沿用原来那条记录的题目、答案和截图
    if (b.from) {
      const o = db.prepare('SELECT * FROM jobs WHERE id = ?').get(String(b.from)); if (!o) return fail(res, 404, '找不到原来那道题');
      const images = [];
      for (const [i, x] of imagesOf(o).entries()) { const f = `${id}-${i}${extname(x.f)}`; await copyFile(join(dataDir, 'uploads', x.f), join(dataDir, 'uploads', f)); images.push({ f, role: x.role }); }
      insertJob(id, o.topic, o.text ?? '', o.answer ?? '', { ...metaOf(o), images });
      pump(); return send(res, 200, jobView(db.prepare('SELECT * FROM jobs WHERE id = ?').get(id)));
    }
    const { topic, text } = b, together = !!b.together, answer = together ? '' : b.answer, only = String(b.only ?? '').trim().slice(0, 12);
    const list = Array.isArray(b.images) ? b.images : b.image ? [{ data: b.image, role: 'q' }] : [];
    if (topic !== AUTO && !topics.includes(topic)) return fail(res, 400, '请选择板块');
    if (!String(text ?? '').trim() && !list.some((x) => x?.role !== 'a')) return fail(res, 400, '请放题目的截图或文字');
    if (String(text ?? '').length > 16000 || String(answer ?? '').length > 16000) return fail(res, 400, '文字太长了');
    if (list.length > 8) return fail(res, 400, '截图最多 8 张');
    const bufs = [];
    for (const x of list) {
      const mt = /^data:image\/(png|jpe?g|webp);base64,(.+)$/s.exec(String(x?.data ?? '')); if (!mt) return fail(res, 400, '图片格式不支持（请用 PNG、JPG 或 WebP）');
      const buf = Buffer.from(mt[2], 'base64'); if (buf.length > 8 << 20) return fail(res, 413, '每张图片请小于 8 MB');
      bufs.push({ buf, ext: mt[1] === 'jpeg' ? 'jpg' : mt[1], role: !together && x.role === 'a' ? 'a' : 'q' });
    }
    const images = [];
    for (const [i, x] of bufs.entries()) { const f = `${id}-${i}.${x.ext}`; await writeFile(join(dataDir, 'uploads', f), x.buf); images.push({ f, role: x.role }); }
    insertJob(id, topic, String(text ?? ''), String(answer ?? ''), { images, together, only });
    pump();
    return send(res, 200, jobView(db.prepare('SELECT * FROM jobs WHERE id = ?').get(id)));
  }
  const jm = /^\/api\/jobs\/([\w-]+)(\/image(?:\/(\d))?)?$/.exec(path);
  if (jm && m === 'GET') {
    const j = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jm[1]); if (!j) return fail(res, 404, '找不到这道题');
    if (jm[2]) { const f = jm[3] === undefined ? j.image : imagesOf(j)[+jm[3]]?.f; if (!f) return fail(res, 404, '没有图片'); res.writeHead(200, { 'content-type': types[extname(f)] ?? 'image/jpeg', 'cache-control': 'private, max-age=86400' }); return res.end(await readFile(join(dataDir, 'uploads', f))); }
    return send(res, 200, jobView(j, true));
  }
  if (jm && !jm[2] && m === 'DELETE') {
    const j = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jm[1]); if (!j) return fail(res, 404, '找不到这道题');
    if (j.state === 'running') return fail(res, 409, '正在生成，等它结束再删');
    db.prepare('DELETE FROM jobs WHERE id = ?').run(j.id);
    for (const x of imagesOf(j)) await rm(join(dataDir, 'uploads', x.f), { force: true });
    return send(res, 200, { ok: true });
  }
  return fail(res, 404, '没有这个接口');
}

process.on('uncaughtException', (e) => console.error('[未捕获的错误]', e));
/** 网页文件；页面（.html）标上“由本机服务打开”，网页据此显示自动生成和设置（在线版没有） */
const page = async (file, ext) => ext === '.html' ? Buffer.from(markLocal(await readFile(file, 'utf8'))) : readFile(file);
process.on('unhandledRejection', (e) => console.error('[未处理的 Promise 错误]', e));
createServer(async (req, res) => {
  // 网址里的路径永远用 /（Windows 上 path.normalize 会改成 \，页面和接口就全找不到了）；写坏的网址直接回 400
  let path; try { path = posix.normalize(decodeURIComponent(new URL(`http://x${req.url.startsWith('/') ? '' : '/'}${req.url}`).pathname)); } catch { return fail(res, 400, '网址写错了'); }
  if (path.startsWith('/api/')) {
    try { return await api(req, res, path); }
    catch (e) { if (res.headersSent) return res.destroy(); return fail(res, typeof e.code === 'number' && e.code < 600 ? e.code : 500, typeof e.code === 'number' ? e.message : '服务出错了'); }
  }
  try {
    const file = join(root, path === '/' ? 'index.html' : path);
    if (!file.startsWith(root + sep)) throw new Error('bad path');
    const ext = extname(file), headers = { 'content-type': types[ext] ?? 'application/octet-stream', 'x-content-type-options': 'nosniff', 'cache-control': path.includes('/assets/') ? 'max-age=31536000, immutable' : 'no-cache', vary: 'Accept-Encoding' };
    // 文本类文件压缩后再发；压缩结果按文件缓存
    const enc = /\bbr\b/.test(req.headers['accept-encoding'] ?? '') ? 'br' : /\bgzip\b/.test(req.headers['accept-encoding'] ?? '') ? 'gzip' : null;
    if (enc && COMPRESS.has(ext)) {
      const st = await stat(file), key = `${file}|${enc}|${st.mtimeMs}`;
      let z = zcache.get(key);
      if (!z) { const raw = await page(file, ext); z = enc === 'br' ? brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } }) : gzipSync(raw, { level: 9 }); zcache.set(key, z); }
      res.writeHead(200, { ...headers, 'content-encoding': enc }); return res.end(z);
    }
    const body = await page(file, ext); res.writeHead(200, headers); res.end(body);
  } catch { if (!res.headersSent) { res.writeHead(404); res.end('not found'); } else res.destroy(); }
}).on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `\n  ${PORT} 端口已经被占用。可能“口袋实验室”已经开着：http://localhost:${PORT}/ ；要另开一份就换个端口：PORT=${PORT + 1} npm start\n` : `\n  服务没有启动：${e.message}\n`); process.exit(1);
}).listen(PORT, '127.0.0.1', () => { const s = getSettings(); console.log(`\n  口袋实验室已启动：http://localhost:${PORT}/\n  ${ready(s) ? `生成用的模型：${s.model}（${s.baseUrl}）` : '还没有设置 AI 接口：打开网页，点右上角“设置”填好即可'}\n  按 Ctrl+C 停止\n`); pump(); });
