// 安全规则：题目可能是别人发来的，不能借它跑脚本、拿走 API key。
// 用法：node 难题/tests/安全.ts
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { escapeHtml, idHtml, nameOf, pieces, punctuatedHtml } from '../player/typeset.ts';
import { cspOf } from '../tools/csp.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), read = (f: string) => readFileSync(join(root, f), 'utf8');
let n = 0; const ok = (name: string, f: () => void) => { f(); n++; console.log(`✓ ${name}`); };

ok('名字里的标签按文字显示', () => {
  const evil = `R<img src=x onerror="alert('1')">`;
  for (const html of [escapeHtml(evil), idHtml(evil)]) assert.ok(!/[<>"']/.test(html), html);
  assert.equal(idHtml('R_1'), '<em>R</em><sub>1</sub>'); assert.equal(idHtml('电源'), '电源');
});
ok('文字里没加 $ 的 t_上、v_{甲} 排成下标，落单的下划线照原样，不出现半截公式', () => {
  const out = (s: string) => punctuatedHtml(pieces(s), (x) => `[${x}]`, (x) => x);
  assert.equal(out('时间t_上 和 v_{甲} 之比'), '时间[t_{\\text{上}}] 和 [v_{\\text{甲}}] 之比'); assert.ok(!/_\]/.test(out('F_ 是').replace('\\_', '')));
  assert.equal(nameOf({ stem: '11.（12分）如图，小球从斜面滑下。求速度' }), '小球从斜面滑下'); assert.equal(nameOf({ title: '斜面', stem: 'x' }), '斜面');
});
ok('页面里没有写在标签上的事件（CSP 会拦，功能会失灵）', () => {
  for (const f of ['player/index.html', 'player/play.html', ...readdirSync(join(root, 'player')).filter((x) => x.endsWith('.ts')).map((x) => `player/${x}`)])
    assert.ok(!/<[a-z][^<>`]*\son[a-z]+\s*=\s*["']/i.test(read(f)), f);
});
ok('CSP 只准跑自己的脚本、只准连自己的服务', () => {
  for (const f of ['player/index.html', 'player/play.html']) {
    const p = cspOf(read(f)), script = /script-src ([^;]+)/.exec(p)![1];
    assert.ok(!/unsafe|https?:|\*/.test(script), script); assert.match(p, /connect-src 'self'(;|$)/); assert.match(p, /base-uri 'none'/);
    assert.equal(script.split(' ').length - 1, [...read(f).matchAll(/<script>/g)].length, '每段内联脚本都要有自己的 hash');
  }
});
ok('打包配置里带着 CSP', () => assert.match(read('vite.config.js'), /plugins: \[[^\]]*cspPlugin\(\)\]/));

// 设置：在单独的进程和临时文件夹里试，不碰真实设置
const dir = mkdtempSync(join(tmpdir(), 'nanti-safe-')), A = 'https://api.a.example/v1', B = 'https://api.b.example/v1';
const run = (code: string, env: Record<string, string> = {}) => {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('NANTI_')));
  return JSON.parse(execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e', `import { saveSettings, mergeDraft, getSettings } from ${JSON.stringify(new URL('../server/settings.mjs', import.meta.url).href)}; const tried = (f) => { try { return f(); } catch (e) { return { err: e.message, code: e.code }; } }; console.log(JSON.stringify(${code}));`], { env: { ...clean, NANTI_API_BASE: '', NANTI_API_KEY: '', NANTI_MODEL: '', NANTI_DATA: dir, ...env } as NodeJS.ProcessEnv, encoding: 'utf8' }).trim().split('\n').at(-1)!);
};
try {
  run(`saveSettings({ baseUrl: '${A}', apiKey: 'sk-saved', model: 'm' })`);
  ok('换了地址又没填新 key：测试和读模型都不带旧 key', () => { assert.equal(run(`mergeDraft({ baseUrl: '${B}' })`).apiKey, ''); assert.equal(run(`mergeDraft({ baseUrl: '${A.replace('https', 'http')}' })`).apiKey, ''); });
  ok('同一个地址、只改模型：旧 key 照用', () => assert.equal(run(`mergeDraft({ baseUrl: '${A}/', model: 'm2' })`).apiKey, 'sk-saved'));
  ok('换地址并填了新 key：用新的', () => assert.equal(run(`mergeDraft({ baseUrl: '${B}', apiKey: 'sk-new' })`).apiKey, 'sk-new'));
  ok('换地址保存、没填新 key：拒绝，原设置不变', () => { assert.equal(run(`tried(() => saveSettings({ baseUrl: '${B}' }))`).code, 400); assert.equal(run('getSettings()').baseUrl, A); });
  ok('环境变量只换了地址、没给 key：存着的旧 key 不跟过去，也不能原样存到新地址下', () => {
    const env = { NANTI_API_BASE: B }; assert.equal(run('getSettings()', env).apiKey, ''); assert.equal(run('getSettings()', { NANTI_API_BASE: A + '/' }).apiKey, 'sk-saved');
    assert.equal(run(`tried(() => saveSettings({ baseUrl: '${B}' }))`, env).code, 400); assert.equal(run('getSettings()').apiKey, 'sk-saved');
  });
  ok('key 写在 .env 里：网页不能改地址，也不会把它发到新地址', () => {
    const env = { NANTI_API_KEY: 'sk-env' };
    assert.equal(run(`tried(() => saveSettings({ baseUrl: '${B}', apiKey: 'x' }))`, env).code, 400);
    assert.equal(run(`mergeDraft({ baseUrl: '${B}' })`, env).apiKey, '');
  });
} finally { rmSync(dir, { recursive: true, force: true }); }
console.log(`安全规则：${n}/${n} 通过`);
