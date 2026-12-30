// 自动生成的整个流程：在本机起一个假接口，看板块选错时会不会换说明重做、回复被截断时会不会放宽长度再来、没过时会不会带着修改提示再问。不连外网，不用真的 key。
// 用法：node 难题/tests/自动生成.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), prompts = JSON.parse(readFileSync(join(here, '../prompt/提示词.json'), 'utf8'));
let handler, calls = [];
const server = http.createServer(async (req, res) => { let b = ''; for await (const c of req) b += c; const body = JSON.parse(b); calls.push(body); const [text, finish = 'stop'] = [handler(body, calls.length)].flat(); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content: text }, finish_reason: finish }], usage: { prompt_tokens: 10, completion_tokens: 5 } })); });
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const data = mkdtempSync(join(tmpdir(), 'nanti-test-'));   // 不碰你自己的设置和生成记录
Object.assign(process.env, { NANTI_DATA: data, NANTI_API_BASE: `http://127.0.0.1:${server.address().port}/v1`, NANTI_API_KEY: 'sk-test', NANTI_MODEL: 'demo', NANTI_VISION: '1', NANTI_MAX_TOKENS: '9000' });
const { generate } = await import('../server/generate.mjs');
const run = async (h, topic = '力学') => { handler = h; calls = []; const phases = []; const r = await generate({ topic, text: '小球从离地 5 m 处自由下落，g 取 10 m/s²，求落地速度。', answer: '10 m/s' }, ({ phase }) => { if (phases.at(-1) !== phase) phases.push(phase); }); return { r, phases }; };
const first = (b) => String(b.messages[0].content), wrap = (p) => `\`\`\`json\n${JSON.stringify(p)}\n\`\`\``;
const ball = (answer) => ({ title: '自由落体', stem: '小球从离地 5 m 处自由下落', constants: { g: 10 }, params: { H: [5, 'm', '离地 5 m'] }, scene: { surfaces: [{ id: '地', kind: 'ground', y: 0 }], bodies: [{ id: 'A', kind: 'ball', m: 1, pos: [0, 'H'], vel: [0, 0] }], tMax: 3 }, asks: [{ id: '1', text: '落地速度', at: { event: 'land', body: 'A' }, expr: 'v(A)', answer }], solution: { 1: [{ say: '由运动学公式。', tex: 'v=\\sqrt{2gH}' }] } });
let n = 0; const ok = async (name, f) => { await f(); n++; console.log(`✓ ${name}`); };

await ok('第一次就对：只问一次', async () => { const { r } = await run(() => wrap(ball(10))); assert.equal(r.ok, true); assert.equal(calls.length, 1); assert.equal(r.check.counts.engine, 1); });
await ok('板块选错：换成它说的板块的说明，从头再问，不算一轮修改', async () => {
  const { r, phases } = await run((b, k) => k === 1 ? '{"topic":"力学"}' : wrap(ball(10)), '光学');
  assert.equal(r.ok, true); assert.equal(r.topic, '力学'); assert.equal(r.rounds, 0); assert.equal(calls.length, 2);
  assert.ok(first(calls[0]).includes(prompts['光学']) && first(calls[1]).includes(prompts['力学'])); assert.equal(calls[1].messages.length, 1); assert.ok(phases.some((p) => p.includes('换成“力学”')));
});
await ok('来回换板块：只换一次，之后让它照手里的说明做', async () => {
  const { r } = await run((b, k) => k === 1 ? '{"topic":"力学"}' : k === 2 ? '{"topic":"光学"}' : wrap(ball(10)), '光学');
  assert.equal(r.ok, true); assert.equal(calls.length, 3); assert.match(calls[2].messages.at(-1).content, /不要再换板块/);
});
await ok('回复被截断：放宽最大输出长度再来一次', async () => {
  const { r } = await run((b, k) => k === 1 ? [wrap(ball(10)).slice(0, 80), 'length'] : wrap(ball(10)));
  assert.equal(r.ok, true); assert.equal(r.rounds, 0); assert.deepEqual(calls.map((c) => c.max_tokens), [9000, 36000]);
});
await ok('答案对不上：把修改提示接着发回去', async () => {
  const { r } = await run((b, k) => wrap(ball(k === 1 ? 12 : 10)));
  assert.equal(r.ok, true); assert.equal(r.rounds, 1); assert.equal(calls[1].messages.length, 3); assert.match(calls[1].messages.at(-1).content, /引擎按你写的场景算出 10，你给的答案是 12/);
});
server.closeAllConnections(); server.close();
const { db } = await import('../server/db.mjs'); db.close(); rmSync(data, { recursive: true, force: true });   // Windows 上开着的数据库文件删不掉，先关
console.log(`自动生成：${n}/${n} 通过`);
