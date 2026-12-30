// 启动和本机服务：写坏的网址不会没有回应，端口被占时说清楚，重复打开直接用已经开着的那个。
// 用法：node tests/启动.mjs（没打包过时跳过需要网页文件的几项）。Windows 上也要能过。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), data = mkdtempSync(join(tmpdir(), 'nanti-start-')), built = existsSync(join(root, 'dist/index.html'));
let n = 0; const ok = async (name, f) => { await f(); n++; console.log(`✓ ${name}`); };
const freePort = () => new Promise((done) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)); }); });
/** 不让客户端替我改写网址，原样发出去 */
const get = (port, path) => new Promise((done, bad) => { const q = http.get({ host: '127.0.0.1', port, path, timeout: 5000 }, (r) => { let s = ''; r.setEncoding('utf8'); r.on('data', (d) => { s += d; }); r.on('end', () => done({ code: r.statusCode, type: r.headers['content-type'], s })); }); q.on('timeout', () => q.destroy(new Error(`${path} 5 秒没有回应`))); q.on('error', bad); });
const run = (file, env) => { const k = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', file], { cwd: root, env: { ...process.env, NANTI_DATA: data, NO_OPEN: '1', ...env } }); let out = ''; for (const s of [k.stdout, k.stderr]) { s.setEncoding('utf8'); s.on('data', (d) => { out += d; }); } return { k, text: () => out, end: new Promise((done) => k.on('close', (code) => done({ code, out }))) }; };

const port = await freePort(), main = run('server/main.mjs', { PORT: String(port) });
for (let i = 0; i < 100 && !/已启动/.test(main.text()); i++) await new Promise((r) => setTimeout(r, 100));
try {
  await ok('服务启动，接口有回应', async () => { assert.match(main.text(), /已启动/); const r = await get(port, '/api/settings'); assert.equal(r.code, 200); assert.match(r.type, /json/); assert.ok(!/apiKey":"\w/.test(r.s)); });
  if (built) await ok('首页、播放器都打得开，网址开头多一个斜杠也行', async () => { for (const p of ['/', '//', '/play.html', '//play.html']) { const r = await get(port, p); assert.equal(r.code, 200, p); assert.match(r.s, /data-local/); } });
  await ok('写坏的网址回 400，不存在的回 404，跳不出网页文件夹', async () => { assert.equal((await get(port, '/%E0%A4%A')).code, 400); for (const p of ['/没有.html', '/..%2f..%2fpackage.json', '/..%5c..%5cpackage.json', '/assets/../../package.json']) assert.equal((await get(port, encodeURI(p).replace(/%25/g, '%'))).code, 404, p); });
  await ok('端口被占：说清楚是哪个端口、怎么换，然后退出', async () => { const r = await run('server/main.mjs', { PORT: String(port) }).end; assert.equal(r.code, 1); assert.match(r.out, new RegExp(`${port} 端口已经被占用`)); });
  if (built) await ok('已经开着时再打开：直接用开着的那个', async () => { const r = await run('tools/start.mjs', { PORT: String(port) }).end; assert.equal(r.code, 0, r.out); assert.match(r.out, /已经开着/); });
  await ok('指定的端口被别的程序占着：说明原因，不硬闯', async () => { const other = http.createServer((q, s) => s.end('别的程序')); const p = await new Promise((done) => other.listen(0, '127.0.0.1', () => done(other.address().port))); const r = await run('tools/start.mjs', { PORT: String(p) }).end; other.close(); assert.equal(r.code, 1); assert.match(r.out, /被别的程序占着/); });
  await ok('双击用的文件：批处理只有英文字符、Windows 换行；Mac 的能执行', () => {
    const bat = readFileSync(join(root, '启动-Windows.bat')); assert.ok(bat.every((c) => c < 128)); assert.ok(!/[^\r]\n/.test(bat.toString('latin1')));
    const mac = join(root, '启动-Mac.command'); assert.ok(!readFileSync(mac, 'utf8').includes('\r')); if (process.platform !== 'win32') assert.ok(statSync(mac).mode & 0o100);
  });
} finally { main.k.kill(); await main.end; rmSync(data, { recursive: true, force: true }); }
console.log(`启动：${n}/${n} 通过${built ? '' : '（还没打包，跳过了 2 项）'}`);
