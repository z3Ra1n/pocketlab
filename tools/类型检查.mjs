// 网页和引擎里有没有用到不存在的名字、引错的东西、同名声明两次：这几种错打包工具不报，平时的测试也不一定走得到，走到了页面才坏。
// 用法：npm run 类型（临时下载 TypeScript，不装进项目；已经有的话用环境变量 TSC 指到它的 bin/tsc）
import { spawnSync } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const cwd = dirname(fileURLToPath(import.meta.url)), args = ['-p', 'tsconfig.json', '--pretty', 'false'], opt = { cwd, encoding: 'utf8', maxBuffer: 1 << 26 };
const r = process.env.TSC ? spawnSync(process.execPath, [process.env.TSC, ...args], opt) : spawnSync('npx', ['--yes', '-p', 'typescript@5.9.3', 'tsc', ...args], { ...opt, shell: process.platform === 'win32' });
const lines = String(r.stdout ?? '').split('\n'), bad = lines.filter((l) => /error TS(2304|2305|2307|2440|2451|2552|2614|2724):/.test(l));
if (r.error || r.status === null || (r.status && !lines.some((l) => /error TS\d+:/.test(l)))) { console.error(`没有检查成：${r.error?.message ?? r.stderr}`); process.exit(1); }
if (bad.length) { console.error(`${bad.length} 处会出错：\n${bad.join('\n')}`); process.exit(1); }
console.log('没有用到不存在的名字，也没有重名');
