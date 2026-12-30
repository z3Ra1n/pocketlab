// 调用 AI 接口：在本机起一个假接口，模仿各家的不同做法，看能不能边收边拼、出错时说人话。不连外网，不用真的 key。
// 用法：node 难题/tests/接口.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import { chat } from '../server/chat.mjs';

let handler, calls = [];
const server = http.createServer(async (req, res) => { let b = ''; for await (const c of req) b += c; const body = JSON.parse(b); calls.push(body); await handler(body, res, req); });
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const s = { baseUrl: `http://127.0.0.1:${server.address().port}/v1`, apiKey: 'sk-test', model: 'demo', maxTokens: 9000 };
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const sse = (res, list, end = true) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); for (const x of list) res.write(typeof x === 'string' ? x : `data: ${JSON.stringify(x)}\n\n`); if (end) res.end('data: [DONE]\n\n'); };
const delta = (d, finish = null) => ({ choices: [{ index: 0, delta: d, finish_reason: finish }] });
const refuse = (res, status, message) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message } })); };
const ask = (h, opt) => { handler = h; calls = []; return chat([{ role: 'user', content: '你好' }], s, opt); };
let n = 0; const ok = async (name, f) => { await f(); n++; console.log(`✓ ${name}`); };

await ok('边生成边收：先思考后写，字数逐步报告，用量和结束原因都读到', async () => {
  const seen = []; const r = await ask(async (b, res) => { sse(res, [': 保活\n\n', delta({ role: 'assistant', content: '' }), delta({ reasoning_content: '先想想' }), delta({ reasoning: '再想想' })], false); await wait(30); res.write(`data: ${JSON.stringify(delta({ content: '{"a":' }))}\n\n`); await wait(30); sse2(res); }, { onProgress: (p) => seen.push(p) });
  function sse2(res) { for (const x of [delta({ content: '1}' }, 'stop'), { choices: [], usage: { prompt_tokens: 12, completion_tokens: 34, prompt_tokens_details: { cached_tokens: 5 } } }]) res.write(`data: ${JSON.stringify(x)}\n\n`); res.end('data: [DONE]\n\n'); }
  assert.deepEqual(r, { text: '{"a":1}', finish: 'stop', usage: { input: 12, cached: 5, output: 34 } });
  assert.deepEqual(seen, [{ think: 3, chars: 0 }, { think: 6, chars: 0 }, { think: 6, chars: 5 }, { think: 6, chars: 7 }]);
  assert.equal(calls[0].stream, true); assert.equal(calls[0].stream_options.include_usage, true); assert.equal(calls[0].max_tokens, 9000);
});
await ok('一个汉字、一条数据被拆在几段里也能拼回来；换行是 \\r\\n 也行', async () => {
  const all = Buffer.from([delta({ content: '小球沿斜面' }), delta({ content: '下滑' }, 'stop')].map((x) => `data: ${JSON.stringify(x)}\r\n\r\n`).join('') + 'data: [DONE]\r\n\r\n');
  const r = await ask(async (b, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); for (let i = 0; i < all.length; i += 7) { res.write(all.subarray(i, i + 7)); if (i % 70 === 0) await wait(1); } res.end(); });
  assert.equal(r.text, '小球沿斜面下滑');
});
await ok('接口不理会“边写边传”，写完一次给：照常读', async () => { const r = await ask((b, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content: [{ type: 'text', text: '收到' }] }, finish_reason: 'length' }], usage: { prompt_tokens: 1, completion_tokens: 2, prompt_cache_hit_tokens: 1 } })); }); assert.deepEqual(r, { text: '收到', finish: 'length', usage: { input: 1, cached: 1, output: 2 } }); });
await ok('不认某个参数：去掉它再试', async () => {
  const good = (res) => sse(res, [delta({ content: '好' }, 'stop')]);
  assert.equal((await ask((b, res) => b.stream_options ? refuse(res, 400, 'Unknown parameter: stream_options') : good(res))).text, '好'); assert.equal(calls.length, 2); assert.equal(calls[1].stream, true);
  assert.equal((await ask((b, res) => b.max_tokens ? refuse(res, 400, "Unsupported parameter: 'max_tokens'. Use 'max_completion_tokens' instead.") : good(res))).text, '好'); assert.equal(calls.length, 2); assert.equal(calls[1].stream, true);
  assert.equal((await ask((b, res) => b.stream ? refuse(res, 422, '参数错误') : (res.writeHead(200), res.end('{"choices":[{"message":{"content":"好"}}]}')))).text, '好'); assert.ok(!('stream' in calls.at(-1)) && !('stream_options' in calls.at(-1)));
});
await ok('出错时说人话：key 不对、余额不足、模型不存在、写到一半报错', async () => {
  await assert.rejects(ask((b, res) => refuse(res, 401, 'invalid key')), /API key 不对.*invalid key/); assert.equal(calls.length, 1);
  await assert.rejects(ask((b, res) => refuse(res, 402, 'Insufficient Balance')), /余额或额度不足/); await assert.rejects(ask((b, res) => refuse(res, 404, 'no such model')), /找不到模型.*demo/);
  await assert.rejects(ask((b, res) => refuse(res, 400, 'context too long')), /接口出错（400）：context too long/);
  await assert.rejects(ask((b, res) => sse(res, [delta({ content: '一半' }), { error: { message: '服务繁忙', code: 503 } }])), /接口出错（503）：服务繁忙/);
  await assert.rejects(ask((b, res) => { res.writeHead(200); res.end('<html>网关页面</html>'); }), /接口出错.*网关页面/);
  handler = (b, res) => refuse(res, 400, 'this model does not support image input'); await assert.rejects(chat([{ role: 'user', content: [{ type: 'image_url' }] }], s), /不支持看图/);
});
await ok('中途断开：不把半截回复当成完整的', async () => { await assert.rejects(ask(async (b, res) => { sse(res, [delta({ content: '写到一' })], false); await wait(20); res.destroy(); }), /中途断开了，只收到一部分回复/); });
await ok('一直没有数据、写到一半停住、总时间太长：都会停下来说明原因', async () => {
  await assert.rejects(ask(() => {}, { quietMs: 80 }), /接口超时/);
  await assert.rejects(ask((b, res) => sse(res, [delta({ content: '写到一' })], false), { quietMs: 80 }), /写到一半停住了/);
  await assert.rejects(ask(async (b, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); while (!res.destroyed) { res.write(`data: ${JSON.stringify(delta({ content: '啊' }))}\n\n`); await wait(10); } }, { totalMs: 150, quietMs: 80 }), /还没写完，已停止/);
});
await ok('接口硬要压缩时也读得出；连不上时说明地址', async () => {
  const r = await ask((b, res) => { res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip' }); res.end(zlib.gzipSync('{"choices":[{"message":{"content":"压缩"}}]}')); }); assert.equal(r.text, '压缩');
  await assert.rejects(chat([], { ...s, baseUrl: 'http://127.0.0.1:9/v1' }), /连不上接口 http:\/\/127\.0\.0\.1:9\/v1/);
});
await ok('接口忙、限流、连接被重置：等一会儿自动再试，说明在等什么；欠费不重试', async () => {
  const good = (res) => sse(res, [delta({ content: '好' }, 'stop')]), waits = [5, 5, 5]; let k = 0; const notes = [], opt = { waits, onProgress: (p) => { if (p.note) notes.push(p.note); } };
  assert.equal((await ask((b, res) => k++ < 2 ? refuse(res, k === 1 ? 503 : 429, '服务繁忙') : good(res), opt)).text, '好'); assert.equal(calls.length, 3); assert.match(notes.join('；'), /接口正忙.*接口说请求太频繁/);
  k = 0; assert.equal((await ask((b, res) => { if (k++) good(res); else res.socket.destroy(); }, opt)).text, '好'); assert.equal(calls.length, 2);
  await assert.rejects(ask((b, res) => refuse(res, 429, 'You exceeded your current quota, please check your plan and billing details'), opt), /额度/); assert.equal(calls.length, 1);
  await assert.rejects(ask((b, res) => refuse(res, 500, '内部错误'), opt), /接口出错（500）：内部错误/); assert.equal(calls.length, 4);
});
server.closeAllConnections(); server.close();
console.log(`调用接口：${n}/${n} 通过`);
