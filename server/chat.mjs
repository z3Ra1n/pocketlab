// 调一次 OpenAI 兼容的 /chat/completions，边生成边接收。
// 不用 fetch：Node 自带的 fetch 等满 5 分钟没收到数据就断开，而且改不了；想得久的模型经常超过。
import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';

const MIN = 60e3;
const span = (ms) => ms >= MIN ? `${Math.round(ms / MIN)} 分钟` : `${Math.round(ms / 1e3)} 秒`;
const UNZIP = { gzip: zlib.createGunzip, 'x-gzip': zlib.createGunzip, deflate: zlib.createInflate, br: zlib.createBrotliDecompress };

/** 发一次 POST，收到一段就交给 onText。totalMs 是总时长上限，quietMs 是多久没有任何数据就放弃 */
function post(url, { headers, body, totalMs, quietMs, onText }) {
  return new Promise((resolve, reject) => {
    const u = new URL(url), web = u.protocol === 'http:' ? http : https, data = Buffer.from(body); let over = false, quiet, got = 0;
    const finish = (f, v) => { if (over) return; over = true; clearTimeout(total); clearTimeout(quiet); f(v); };
    const giveUp = (message) => { finish(reject, Object.assign(new Error(message), { said: true })); req.destroy(); };
    const cut = (e) => finish(reject, got ? Object.assign(new Error(`接口中途断开了，只收到一部分回复（${e?.code ?? '连接被关闭'}）。可以再试一次；反复这样就换一个服务商或模型`), { said: true }) : e ?? new Error('连接被关闭'));
    const beat = () => { clearTimeout(quiet); quiet = setTimeout(() => giveUp(got ? `接口写到一半停住了，${span(quietMs)}没有新内容，已停止` : `接口超时：${span(quietMs)}没有任何回复`), quietMs); };
    const total = setTimeout(() => giveUp(`等了 ${span(totalMs)}还没写完，已停止。可以换一个快一点的模型`), totalMs);
    // 环境里开了 Node 的代理开关时照用（和 fetch 一致）
    const agent = new web.Agent({ keepAlive: false, ...(process.env.NODE_USE_ENV_PROXY === '1' ? { proxyEnv: process.env } : {}) });
    const req = web.request(u, { method: 'POST', agent, headers: { ...headers, 'content-length': data.length, 'accept-encoding': 'identity' } });
    beat();
    req.on('socket', (s) => s.setKeepAlive(true, 30e3));   // 模型长时间思考、没有数据时，不让中间的路由器把连接当成闲置断掉
    req.on('error', cut);
    req.on('response', (res) => {
      beat();
      const unzip = UNZIP[res.headers['content-encoding']], src = unzip ? res.pipe(unzip()) : res; let text = '';
      src.setEncoding('utf8');   // 一个汉字被拆在两段数据里也能正确拼回来
      src.on('data', (s) => { got += s.length; beat(); text += s; if (res.statusCode < 300) onText(s); });
      src.on('end', () => res.complete ? finish(resolve, { status: res.statusCode, headers: res.headers, text }) : cut());
      src.on('error', cut); res.on('error', cut); res.on('close', () => { if (!res.complete) cut(); });
    });
    req.end(data);
  });
}

/** 把接口报错翻成人话 */
function explain(status, body, s) {
  const msg = String(body?.error?.message ?? body?.message ?? body?.error ?? '').slice(0, 300);
  if (status === 401 || status === 403) return `API key 不对或没有权限（${status}）。请到“设置”里检查。${msg ? `接口说：${msg}` : ''}`;
  if (status === 404) return `找不到模型或接口地址（404）。请检查接口地址和模型名“${s.model}”。${msg ? `接口说：${msg}` : ''}`;
  if (status === 402 || /insufficient|balance|余额|quota/i.test(msg)) return `账户余额或额度不足。${msg}`;
  if (status === 429) return `请求太频繁或超出额度（429）。${msg}`;
  return `接口出错${status ? `（${status}）` : ''}：${msg || '没有返回说明'}`;
}

const words = (c) => typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => p?.text ?? '').join('') : '';
/** 边收边拼：正文、思考了多少字、用量、结束原因 */
function reader(onProgress) {
  const r = { any: false, text: '', think: 0, usage: undefined, finish: undefined, error: undefined }; let rest = '', half = '';
  const take = (line) => {
    if (!line.startsWith('data:')) { if (!line.trim()) half = ''; return; }   // 冒号开头的是保活用的空话
    const data = half + line.slice(5).trim(); if (!data || data === '[DONE]') { r.any ||= !!data; return; }
    let j; try { j = JSON.parse(data); half = ''; } catch { half = `${data}\n`; return; }   // 一条数据分成几行
    r.any = true; if (j.error) r.error = j; if (j.usage) r.usage = j.usage;
    const c = j.choices?.[0]; if (!c) return;
    if (c.finish_reason) r.finish = c.finish_reason;
    const d = c.delta ?? {}, before = r.text.length + r.think;
    r.text += words(d.content); r.think += words(d.reasoning_content ?? d.reasoning).length;
    if (!r.text && !c.delta && c.message) r.text = words(c.message.content);
    if (r.text.length + r.think !== before) onProgress({ think: r.think, chars: r.text.length });
  };
  return { r, feed: (s) => { const lines = (rest + s).split(/\r\n|\n|\r(?!$)/); rest = lines.pop(); lines.forEach(take); }, end: () => { if (rest) take(rest); } };
}

/** 一时的毛病，等一会儿多半就好：接口忙、限流、网关出错、连接被重置。欠费和额度用完不算 */
const BUSY = new Set([408, 425, 429, 500, 502, 503, 504, 520, 522, 524, 529]), DROPPED = /ECONNRESET|ETIMEDOUT|EPIPE|EAI_AGAIN|ENETUNREACH|UND_ERR|socket hang up/;
const broke = (why) => /insufficient|balance|余额|欠费|billing|exceeded your current quota|arrear/i.test(why);
const WAITS = [4e3, 12e3, 30e3];
/**
 * 返回 { text, usage, finish }，出错时抛出带中文说明的 Error。
 * onProgress({ think, chars, note })：已经思考、已经写出多少字；note 是正在等着重试时的说明。
 * 接口不认某个参数时去掉它再试；不支持边生成边传的，退回等它写完一次收下；接口忙或连接断开时，等一会儿自动再试（waits 是每次等多久）。
 */
export async function chat(messages, s, { totalMs = 40 * MIN, quietMs = 15 * MIN, maxTokens = s.maxTokens, onProgress = () => {}, waits = WAITS } = {}) {
  const url = `${s.baseUrl}/chat/completions`, use = { stream: true, usage: true, max: !!maxTokens }; let tried = 0;
  const later = async (why, after = 0) => {
    if (tried >= waits.length) return false;
    const ms = Math.min(60e3, Math.max(waits[tried++], after)); onProgress({ think: 0, chars: 0, note: `${why}，${span(ms)}后自动再试` });
    await new Promise((ok) => setTimeout(ok, ms)); return true;
  };
  for (;;) {
    const got = reader(onProgress); let res, body;
    try {
      res = await post(url, {
        totalMs, quietMs, onText: got.feed, headers: { 'content-type': 'application/json', accept: use.stream ? 'text/event-stream, application/json' : 'application/json', authorization: `Bearer ${s.apiKey}` },
        body: JSON.stringify({ model: s.model, messages, ...(use.max ? { max_tokens: maxTokens } : {}), ...(use.stream ? { stream: true, ...(use.usage ? { stream_options: { include_usage: true } } : {}) } : {}) }),
      });
    } catch (e) {
      if (!e.said && DROPPED.test(`${e.code} ${e.message}`) && await later('接口的连接断开了')) continue;
      throw new Error(e.said ? e.message : `连不上接口 ${url}：${e.code ?? e.message}`);
    }
    got.end(); const { r } = got, whole = () => { try { return JSON.parse(res.text); } catch { return { message: res.text.slice(0, 300) }; } };
    if (res.status >= 200 && res.status < 300) {
      if (r.error) throw new Error(explain(+r.error.error?.code || 0, r.error, s));
      if (!r.any) { body = whole(); const c = body.choices?.[0]; if (!c) throw new Error(explain(body.error ? +body.error.code || 0 : res.status, body, s)); r.text = words(c.message?.content); r.finish = c.finish_reason; r.usage = body.usage; }
      const u = r.usage ?? {};
      return { text: r.text, finish: r.finish, usage: { input: u.prompt_tokens ?? 0, cached: u.prompt_tokens_details?.cached_tokens ?? u.prompt_cache_hit_tokens ?? 0, output: u.completion_tokens ?? 0 } };
    }
    body = whole(); const why = JSON.stringify(body), bad = res.status === 400 || res.status === 422;
    if (bad && /image|vision|multimodal|图片|图像/i.test(why) && messages.some((m) => Array.isArray(m.content))) throw new Error(`这个模型好像不支持看图。请在“设置”里换一个能看图的模型，或者关掉“模型能看图”、改成粘贴题目文字。接口说：${String(body?.error?.message ?? '').slice(0, 200)}`);
    if (bad && use.usage && /stream_options|include_usage/i.test(why)) use.usage = false;
    else if (bad && use.max && /max_tokens|max_completion_tokens|maximum|token/i.test(why)) use.max = false;
    else if (bad && use.stream) use.stream = use.usage = false;   // 说不清是哪个参数：按最老、最通用的写法再试一次
    else if (BUSY.has(res.status) && !broke(why) && await later(res.status === 429 ? '接口说请求太频繁' : '接口正忙', 1e3 * (+res.headers?.['retry-after'] || 0))) continue;
    else throw new Error(explain(res.status, body, s));
  }
}
