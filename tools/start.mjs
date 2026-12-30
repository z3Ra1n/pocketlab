// 一条命令打开“难题动起来”：检查 Node 版本 → 已经开着就直接打开网页 → 装依赖 → 需要时重新打包 → 启动服务 → 打开浏览器。
// npm start、启动-Mac.command、启动-Windows.bat 都走这里。
//   PORT=5181 npm start   换端口；NO_OPEN=1 npm start   不自动打开浏览器
// 这个文件只用很老的 Node 也认得的写法，版本太旧时才能好好说出来，而不是报一串语法错误。
import fs from 'fs';
import http from 'http';
import net from 'net';
import path from 'path';
import { spawn, spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), at = (f) => path.join(root, f);
const stop = (text) => { console.error('\n  ' + text.split('\n').join('\n  ') + '\n'); process.exit(1); };
const [a, b] = process.versions.node.split('.').map(Number);
if (!(a > 23 || (a === 23 && b >= 6) || (a === 22 && b >= 18))) stop('Node.js 版本太旧：现在是 ' + process.version + '，需要 22.18 或更新。\n到 https://nodejs.org 下载 LTS 版本装上，再打开一次。');

/** 这个端口上是什么：'ours' 难题动起来已经开着，'other' 别的程序，'free' 空着 */
const who = (port) => new Promise((done) => {
  const req = http.get({ host: '127.0.0.1', port: port, path: '/', timeout: 3000 }, (res) => { let s = ''; res.setEncoding('utf8'); res.on('data', (d) => { s += d; }); res.on('end', () => done(/data-local/.test(s) && s.includes('难题动起来') ? 'ours' : 'other')); });
  req.on('timeout', () => { req.destroy(); done('other'); });
  // 连不上：再试着占一下，占得住才是真的空着
  req.on('error', () => { const s = net.createServer(); s.once('error', () => done('other')); s.listen(port, '127.0.0.1', () => s.close(() => done('free'))); });
});
const open = (url) => {
  if (process.env.NO_OPEN) return;
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]] : ['xdg-open', [url]];
  const k = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsVerbatimArguments: true }); k.on('error', () => {}); k.unref();   // 打不开浏览器（比如在服务器上）不影响服务
};
/** Windows 上 npm 是个 .cmd，要经过命令行才跑得起来 */
const run = (args) => (process.platform === 'win32' ? spawnSync(['npm'].concat(args).join(' '), { cwd: root, stdio: 'inherit', shell: true }) : spawnSync('npm', args, { cwd: root, stdio: 'inherit' })).status === 0;
/** 文件夹里最新的修改时间 */
const newest = (f) => {
  let st; try { st = fs.statSync(f); } catch (e) { return 0; }
  if (!st.isDirectory()) return st.mtimeMs;
  return fs.readdirSync(f).reduce((m, x) => x === 'node_modules' || x.startsWith('.') ? m : Math.max(m, newest(path.join(f, x))), 0);
};
const time = (f) => { try { return fs.statSync(at(f)).mtimeMs; } catch (e) { return 0; } };

let port = Number(process.env.PORT || 5180), first = port;
for (let i = 0; ; i++) {
  const w = await who(port);
  if (w === 'ours') { const url = 'http://localhost:' + port + '/'; console.log('\n  已经开着：' + url + '\n'); open(url); process.exit(0); }
  if (w === 'free') break;
  if (process.env.PORT || i >= 20) stop(port + ' 端口被别的程序占着。换一个再开：PORT=' + (port + 1) + ' npm start');
  port++;
}
if (port !== first) console.log('\n  ' + first + ' 端口被别的程序占着，这次改用 ' + port + '。学习记录按网址存，等 ' + first + ' 空出来再打开就能看到原来的。');

if (!fs.existsSync(at('node_modules')) || time('package-lock.json') > time('node_modules/.package-lock.json')) {
  console.log('\n  正在安装（第一次或更新后才需要）……\n');
  // 国内连官方源常常很慢或连不上：失败时换镜像再试一次
  const args = ['install', '--no-audit', '--no-fund'];
  if (!run(args) && !(console.log('\n  没装上，换国内镜像再试一次……\n'), run(args.concat('--registry=https://registry.npmmirror.com')))) stop('还是没装上。多半是网络问题：检查一下网络或代理，再打开一次。\n上面的英文里有具体原因，可以发到 https://github.com/z3Ra1n/nanti-dongqilai/issues');
}
const built = time('dist/index.html');
if (!built || ['engine', 'player', 'prompt', 'problems', 'papers', 'tools', 'vite.config.js', 'package.json'].some((f) => newest(at(f)) > built)) {
  console.log('\n  正在打包（第一次或更新后才需要）……\n');
  if (!run(['run', '-s', 'build'])) stop('打包没成功，上面的文字里有原因。可以发到 https://github.com/z3Ra1n/nanti-dongqilai/issues');
}

const kid = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/main.mjs'], { cwd: root, stdio: 'inherit', env: Object.assign({}, process.env, { PORT: String(port) }) });
kid.on('exit', (code) => process.exit(code === null ? 0 : code));
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => { kid.kill(); });
for (let i = 0; i < 100; i++) {
  if (await who(port) === 'ours') { open('http://localhost:' + port + '/'); break; }
  await new Promise((r) => setTimeout(r, 200));
}
