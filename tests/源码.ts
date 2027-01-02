// 网页源码：打包工具不报的错在这里拦。2026-12-30 起贴回来的题名字全变成 [object Object]，就是因为引进来的函数和文件里原有的同名，打包时悄悄用了旧的那个。
// 用法：node 难题/tests/源码.ts
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'player'), files = readdirSync(root).filter((f) => f.endsWith('.ts') && !f.startsWith('.'));
// 引擎和服务端的文件，别的测试会直接运行它们，重名当场就报错；网页的文件要靠打包，这里照标准语法各读一遍
const code = `import { stripTypeScriptTypes as strip } from 'node:module'; import { readFileSync } from 'node:fs'; import vm from 'node:vm'; const bad = [];
for (const f of ${JSON.stringify(files)}) { const s = readFileSync(${JSON.stringify(root)} + '/' + f, 'utf8'); let js; try { js = strip(s); } catch { js = strip(s, { mode: 'transform' }); }
  try { new vm.SourceTextModule(js, { identifier: f }); } catch (e) { bad.push(f + '：' + e.message); } } console.log(JSON.stringify(bad));`;
const bad = JSON.parse(execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--experimental-vm-modules', '--input-type=module', '-e', code], { encoding: 'utf8' }));
assert.deepEqual(bad, [], '这些文件里有重名或语法错误'); assert.ok(files.length > 20);

// 有没有用到不存在的名字，要靠 TypeScript 查：GitHub 上每次推送都查；自己电脑上要下载，想查就运行 npm run 类型
if (process.env.CI) execFileSync(process.execPath, [join(root, '..', 'tools', '类型检查.mjs')], { stdio: ['ignore', 'inherit', 'pipe'], encoding: 'utf8' });

// 名字：正常的照用；存坏的（不是文字）和没写标题的按题目重新取
const { mineName } = await import('../player/typeset.ts');
assert.equal(mineName({ name: '斜面', problem: { title: '别的' } }), '斜面');
assert.equal(mineName({ name: { title: '斜面上的小球' }, problem: { title: '斜面上的小球' } }), '斜面上的小球');
assert.equal(mineName({ name: {}, problem: { stem: '3.（10分）如图所示，木块静止在水平面上。求' } }), '木块静止在水平面上'); assert.equal(mineName({}), '我放进来的题');
assert.equal(mineName({ problem: { stem: '如图所示为某游戏装置的示意图，水平桌面上' } }), '某游戏装置的示意图，水平桌面上');
console.log(`网页源码：${files.length} 个文件没有重名，名字读得出来`);
