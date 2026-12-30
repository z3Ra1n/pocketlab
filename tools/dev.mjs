// 开发模式：同时启动本地服务（生成接口，端口 5180）和 Vite（页面热更新，端口 5191）。Ctrl+C 一起停。
// 5180 被占用时（比如别的文件夹里也开着一份）自动往后找一个空端口，页面的接口跟着指过去。
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const free = (port) => new Promise((ok) => { const s = createServer(); s.once('error', () => ok(false)); s.listen(port, '127.0.0.1', () => s.close(() => ok(true))); });
let port = +(process.env.PORT ?? 5180); for (let i = 0; i < 20 && !(await free(port)); i++) port++;
const env = { ...process.env, PORT: String(port), NANTI_API: `http://127.0.0.1:${port}` };
// 首页题库读 player/public/catalog.json：先按 problems/、papers/ 现在的内容重新生成，加了题不用先打包
spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'tools/catalog.ts'], { cwd: root, stdio: 'inherit' });
const kids = [
  spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/main.mjs'], { cwd: root, stdio: 'inherit', env }),
  spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), '--port', '5191'], { cwd: root, stdio: 'inherit', env }),
];
const stop = () => { for (const k of kids) k.kill(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop); process.on('SIGHUP', stop);
for (const k of kids) k.on('exit', (code) => { if (code) stop(); });
