// 全部测试一起跑：标准题回归（run.ts）和各项规则测试，几个进程并行。npm test 就是它。
// 用法：node tests/全部.mjs [文件名里的关键字…]
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url)), want = process.argv.slice(2);
const TOOLS = new Set(['验收', '分段对比', '耗时', '剖析', '优化分项', '截图实测', 'try', 'worker-adapter']);   // 量耗时、出报告、单题试跑用的脚本，不是测试
const SLOW = ['题库状态', 'run', '通用规则', '压轴', '评审规则-第四批修正2', '评审规则-第四批修正'];   // 最慢的先跑，总时间最短
const files = readdirSync(dir).filter((f) => !f.startsWith('.') && (f.endsWith('.ts') || ['接口.mjs', '自动生成.mjs', '启动.mjs'].includes(f))).map((f) => ({ f, name: f.replace(/\.\w+$/, '') }))
  .filter(({ name }) => !TOOLS.has(name) && (!want.length || want.some((w) => name.includes(w))))
  .sort((a, b) => (SLOW.indexOf(a.name) + 1 || 99) - (SLOW.indexOf(b.name) + 1 || 99));
const run = ({ f, name }) => new Promise((done) => {
  const t0 = Date.now(), p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(dir, f)], { stdio: ['ignore', 'pipe', 'pipe'] }); let out = '';
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  p.on('close', (exit, signal) => { const code = exit === 0 ? 0 : exit ?? `被中断 ${signal}`;   // 被杀掉时 exit 是 null，也算没通过
     const s = ((Date.now() - t0) / 1000).toFixed(1); console.log(`${code ? '✗' : '✓'} ${name}（${s} 秒）${code ? '' : `　${out.trim().split('\n').at(-1).slice(0, 80)}`}`); done({ name, code, out }); });
});
const queue = [...files], results = [];
await Promise.all(Array.from({ length: Math.max(1, Math.min(4, availableParallelism() - 1)) }, async () => { while (queue.length) results.push(await run(queue.shift())); }));
const bad = results.filter((r) => r.code);
for (const r of bad) { const lines = r.out.trim().split('\n'), marked = lines.filter((l) => l.includes('✗')); console.log(`\n—— ${r.name} 没通过 ——\n${(marked.length ? marked : lines).slice(-20).join('\n')}`); }
console.log(`\n${results.length - bad.length}/${results.length} 项测试通过${bad.length ? `，没通过：${bad.map((r) => r.name).join('、')}` : ''}`);
process.exit(bad.length ? 1 : 0);
