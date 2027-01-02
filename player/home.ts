// 网站外层：首页、题库、放题、生成进度、我的题目、AI 接口设置。接口见 server/main.mjs（本机服务）。
import './home.css';
import { byYear, SEC_GROUPS } from './view-rules.ts';
import { dropProgress, hrefOf, isDone, lastOpen, readProgress } from './progress.ts';
import { itemOf, readFrom, writeFrom, type From } from './from.ts';
import prompts from '../prompt/提示词.json';
import { escapeHtml as esc, mineName } from './typeset.ts';
import { guessTopic } from '../engine/topic.ts';
import { FORGETS, IN_APP, LOCAL, REPO, copyText } from './site.ts';

type Settings = { baseUrl: string; model: string; vision: boolean; maxTokens: number; hasKey: boolean; keyTail: string; ready: boolean; fromEnv: boolean };
type Job = { model?: string | null; tokens?: number; id: string; state: 'queued' | 'running' | 'done' | 'partial' | 'failed'; topic: string; phase?: string | null; live?: { think: number; chars: number }; round: number; title?: string | null; label?: string | null; created: number; finished?: number | null; error?: string | null; position?: number; repair?: string | null; hasImage?: boolean; text?: string };

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
let settings: Settings | null = null, serverOk = true, topics: string[] = [], /** 自己选的板块；空的是“自动” */ topic = '', pollTimer = 0;

async function api<T>(path: string, body?: unknown, method?: string): Promise<T> {
  const r = await fetch(`api/${path}`, body === undefined && !method ? {} : { method: method ?? 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  let data: unknown; try { data = await r.json(); } catch { throw new Error(r.status === 404 ? '本机服务没有启动：请用 npm start（或双击“启动”文件）打开，而不是直接打开静态页面' : '本机服务连不上，请确认终端里的服务还在运行'); }
  if (!r.ok) throw Object.assign(new Error((data as { error?: string }).error ?? '出错了'), { status: r.status });
  return data as T;
}
/** 题库缩略图：player/public/thumbs/<题库key>-paper|night.jpg（由 tools/缩略图.sh 生成）；没有图就显示板块名 */
const thumbHtml = (key: string, topic: string) => {
  const f = encodeURIComponent(key.replace(/\//g, '__')), label = esc(topic.split('：')[0].slice(0, 6));
  return `<div class="th" data-topic="${label}"><img class="tp" loading="lazy" alt="" src="thumbs/${f}-paper.jpg"><img class="tn" loading="lazy" alt="" src="thumbs/${f}-night.jpg"></div>`;
};
/** 页面底部的短提示（复制成功、已保存、已删除……） */
let toastTimer = 0;
/** 图片读不到：缩略图换成板块图标，题图直接去掉。CSP 不许写在标签里的 onerror，统一在这里处理（error 不冒泡，用捕获） */
document.addEventListener('error', (e) => { const x = e.target; if (!(x instanceof HTMLImageElement)) return; if (x.matches('.th > img')) x.parentElement!.classList.add('none'); else if (x.matches('.mimg > img')) x.remove(); }, true);
function toast(msg: string, kind: 'ok' | 'err' = 'ok') {
  const t = $('toast'); t.textContent = msg; t.className = `toast show ${kind}`;
  clearTimeout(toastTimer); toastTimer = window.setTimeout(() => { t.className = `toast ${kind}`; }, 2200);
}
const fmtTime = (ms: number) => new Date(ms).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const topicExamples: Record<string, string> = {
  力学: '受力、运动、碰撞和能量', 带电粒子: '粒子在电场、磁场里运动', 电磁感应: '线框、导轨、切割磁感线', 电路: '电阻、电表、电容和电路连接', 热学: '气体状态变化、做功和传热', 光学: '折射、全反射和干涉',
  交变电流: '交流电、变压器和输电', 静电场: '电场强度、电势', 万有引力: '卫星、双星和天体运动', 振动与波: '振动、机械波和波形图', 原子物理: '原子、光电效应和半衰期', 实验: '读图、测量和实验器材', 运动方程: '变力、微分关系',
};

// ---------- 导航与接口状态 ----------
function renderSetStatus() {
  const el = $('setStatus');
  el.className = `set-status ${settings?.ready ? 'ok' : 'warn'}`;
  el.innerHTML = !settings ? '<i></i>本机服务没有启动' : settings.ready ? `<i></i>已设置 · <b>${esc(settings.model)}</b>${settings.vision ? ' · 能看图' : ''}` : '<i></i>还没有设置，填好下面几项就能自动生成';
}
function renderNav() {
  renderSetStatus();
  $('setLink').classList.toggle('warn', !!settings && !settings.ready);
  $('asideModel').textContent = settings?.ready ? settings.model : '还没有设置';
}
async function refreshSettings() { if (!LOCAL) return; try { settings = await api<Settings>('settings'); serverOk = true; } catch { settings = null; serverOk = false; } renderNav(); }
const themeBtn = $('themeBtn');
const SUN = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="3" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>', MOON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 9.6A5.5 5.5 0 0 1 6.4 3a5.5 5.5 0 1 0 6.6 6.6z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>';
const syncTheme = () => { const night = document.documentElement.dataset.theme === 'night', t = night ? '换成纸面（浅色）' : '换成暗夜（黑底）'; themeBtn.innerHTML = night ? SUN : MOON; themeBtn.title = t; themeBtn.setAttribute('aria-label', t); };
themeBtn.onclick = () => { const night = document.documentElement.dataset.theme !== 'night'; if (night) document.documentElement.dataset.theme = 'night'; else delete document.documentElement.dataset.theme; try { localStorage.setItem('nanti-theme', night ? 'night' : 'paper'); } catch { /* 记不住也能用 */ } syncTheme(); };
syncTheme();

// ---------- 路由 ----------
async function route() {
  clearTimeout(pollTimer);
  const [path, query = ''] = location.hash.replace(/^#/, '').split('?');
  const parts = (path || '/').split('/').filter(Boolean), name = parts[0] ?? 'home';
  // 在线版没有自动生成，也就没有接口设置和生成进度
  if (!LOCAL && (name === 'settings' || name === 'job')) { location.replace(name === 'job' ? '#/mine' : '#/put'); return; }
  document.querySelectorAll('.page').forEach((p) => p.classList.toggle('on', p.id === `p-${name}`));
  document.querySelectorAll<HTMLAnchorElement>('.nav a[href^="#/"]').forEach((a) => a.classList.toggle('cur', a.getAttribute('href') === `#/${name}`));
  placeNav(); paintProgress();
  window.scrollTo(0, 0);
  comeBack();
  if (name === 'settings') void showSettings(new URLSearchParams(query));
  if (name === 'put') showPut(new URLSearchParams(query));
  mineSay(''); if (name === 'mine') { void showMine().then(placeBack); try { const m = JSON.parse(sessionStorage.getItem('nanti-mine-msg') ?? 'null'); if (m) { sessionStorage.removeItem('nanti-mine-msg'); mineSay(String(m.text), m.ok ? 'ok' : 'err'); } } catch { /* 没有要说的 */ } }
  if (name === 'job') void showJob(parts[1]);
  if (name === 'library') void showLibrary(new URLSearchParams(query)).then(placeBack);
  if (name === 'home') void loadCatalog().then(() => requestAnimationFrame(placeBack)).catch(() => {});
  if (!document.querySelector('.page.on')) $('p-home').classList.add('on');
  reveal();
}
addEventListener('hashchange', () => void route());
/** 顶栏当前页的下划线：在各项之间滑过去 */
function placeNav() {
  const cur = document.querySelector<HTMLElement>('.nav a.nl.cur'), ind = $('navInd'); ind.classList.toggle('on', !!cur); if (!cur) return;
  ind.style.transform = `translate(${cur.offsetLeft}px,${cur.offsetTop + cur.offsetHeight + 1}px) scaleX(${cur.offsetWidth / 100})`;
  if (!ind.classList.contains('live')) requestAnimationFrame(() => ind.classList.add('live'));   // 第一次直接就位，之后才滑动
}
addEventListener('resize', placeNav); document.fonts?.ready.then(placeNav);

// ---------- 进播放器、从播放器回来 ----------
/** 正在看的列表：点进一道题时记下来，播放器的“返回”和上一题 / 下一题都按它来 */
function fromHere(): From {
  const hash = location.hash || '#/', name = hash.replace(/^#\/?/, '').split(/[/?]/)[0];
  const base = { href: hash, y: scrollY };
  if (name === 'library') {
    const only = (lib.src.startsWith('试卷') || lib.src === '整卷') && lib.sec === '全部' && !lib.year && !lib.q.trim();   // 只选了一张卷：播放器按整卷列，没做成的题也列出来
    const on = lib.sec !== '全部' || lib.src !== '全部' || !!lib.year || !!lib.q.trim();
    const names = [lib.sec !== '全部' ? lib.sec : '', lib.src !== '全部' ? srcLabel(lib.src) : '', lib.year ? String(lib.year) : '', lib.q.trim() ? `“${lib.q.trim()}”` : ''].filter(Boolean).join(' · ');
    return on && !only ? { ...base, label: '题库', name: names, keys: libShown } : { ...base, label: '题库' };
  }
  if (name === 'mine' || name === 'job') return { ...base, href: '#/mine', label: '我的题目' };
  if (name === 'put') return { ...base, href: '#/put', label: '放题' };
  return { ...base, href: '#/', label: '首页' };
}
document.addEventListener('click', (e) => {
  const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="play.html"]'); if (!a) return;
  writeFrom({ ...fromHere(), last: itemOf(a.getAttribute('href')!) });
  nameShot(a.closest<HTMLElement>('.card') ?? a);
}, true);
// 点开一道题：卡片上的缩略图放大成播放器的画面；回来时画面缩回那张卡片（浏览器支持跨页过渡时）
function nameShot(card: HTMLElement | null) {
  document.querySelectorAll<HTMLElement>('.shot').forEach((x) => x.classList.remove('shot'));
  card?.querySelector<HTMLElement>('.th, .mimg')?.classList.add('shot');
}
addEventListener('pagereveal', (e) => {
  const vt = (e as Event & { viewTransition?: { finished: Promise<void> } | null }).viewTransition, f = readFrom(); if (!vt) return;
  nameShot(cardOf(f?.last || seenLast)); void vt.finished.catch(() => {}).finally(() => nameShot(null));
});
const cardOf = (last: string): HTMLElement | null => { if (!last) return null; const a = [...document.querySelectorAll<HTMLAnchorElement>('.page.on a[href^="play.html"]')].find((x) => itemOf(x.getAttribute('href')!) === last); return a ? a.closest<HTMLElement>('.card') ?? a : null; };
/** 从播放器回来：滚到离开时的位置，标出刚看过的那道；那道不在屏幕里就滚到它。只做一次，之后在站内走动照常回到顶上 */
let back: From | null = null;
function comeBack() {
  const f = readFrom(); back = f && f.last && f.href === (location.hash || '#/') ? f : null;
  document.documentElement.classList.toggle('back', !!back);
  if (back) writeFrom({ ...back, last: undefined });
}
function placeBack() {
  const f = back; if (!f) return; back = null;
  scrollTo(0, f.y ?? 0); markSeen(f.last!);
}
let seenLast = '';
function markSeen(last: string) {
  seenLast = last;
  document.querySelectorAll('.seen').forEach((x) => x.classList.remove('seen'));
  const card = cardOf(last); if (!card) return;
  const r = card.getBoundingClientRect(); card.classList.add('seen');
  if (r.top < 60 || r.bottom > innerHeight) card.scrollIntoView({ block: 'center' });
}
/** 卡片上的学习进度：看完，或看了几问；首页和题库最上面一行“接着看” */
function paintProgress() {
  const all = readProgress();
  document.querySelectorAll<HTMLAnchorElement>('.lib-item, .ex, .mcard .mimg').forEach((a) => {
    const card = a.closest<HTMLElement>('.card')!, p = all[itemOf(a.getAttribute('href') ?? '')]; card.querySelectorAll('.pg, .pgbar').forEach((x) => x.remove()); if (!p) return;
    const el = document.createElement('span'); el.className = `pg${isDone(p) ? ' done' : ''}`; el.textContent = isDone(p) ? '看完' : `看了 ${p.done.length} / ${p.n} 问`;
    (card.querySelector('.tags') ?? card.querySelector('.mbody .s') ?? card).append(el);
    if (!isDone(p)) { const bar = document.createElement('i'); bar.className = 'pgbar'; bar.style.setProperty('--p', String(Math.max(.04, p.done.length / p.n))); card.querySelector('.th, .mimg')?.append(bar); }
  });
  const go = lastOpen();
  for (const id of ['goonHome', 'goonLib']) {
    const box = $(id); box.hidden = !go; if (!go) continue; const [key, p] = go;
    box.innerHTML = `<a href="${esc(hrefOf(key, p))}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.2v9.6a.6.6 0 0 0 .9.5l7.6-4.8a.6.6 0 0 0 0-1L5.9 2.7a.6.6 0 0 0-.9.5z"/></svg><span class="gt"><b>接着看：${esc(p.title.replace(/\$/g, ''))}</b><span>${p.step ? `上次停在 ${esc(p.label)} 第 ${p.step + 1} 步` : `接下来是 ${esc(p.label)}`}，看完 ${p.done.length} / ${p.n} 问</span></span></a><button type="button" aria-label="不再提示这道">×</button>`;
    box.querySelector('button')!.onclick = () => { dropProgress(key); paintProgress(); };
  }
  const n = Object.keys(all).length; $('progNote').hidden = !n; $('progCount').textContent = `看过 ${n} 道，看完 ${Object.values(all).filter(isDone).length} 道`;
}
const paintSoon = () => queueMicrotask(paintProgress);
$('progClear').onclick = () => { if (confirm('清空学习记录？清空后不能恢复。')) { dropProgress(); paintProgress(); toast('已清空'); } };
// 浏览器后退时页面可能是从缓存里恢复的，不会重新走路由：位置已经在，只补上标记
addEventListener('pageshow', (e) => { if (e.persisted) paintProgress(); const f = readFrom(); if (e.persisted && f?.last) { writeFrom({ ...f, last: undefined }); markSeen(f.last); } });

// ---------- AI 接口设置 ----------
const PRESETS: { name: string; base: string; vision: boolean; hint: string }[] = [
  { name: 'DeepSeek', base: 'https://api.deepseek.com', vision: false, hint: '如 deepseek-reasoner；不能看图，放题时要粘贴题目文字' },
  { name: '通义千问（阿里云百炼）', base: 'https://dashscope.aliyuncs.com/compatible-mode/v1', vision: true, hint: '名字带 vl 的模型能看图' },
  { name: 'Kimi（月之暗面）', base: 'https://api.moonshot.cn/v1', vision: true, hint: '选支持图片的模型' },
  { name: '豆包（火山方舟）', base: 'https://ark.cn-beijing.volces.com/api/v3', vision: true, hint: '模型名填方舟控制台里的模型 ID 或接入点 ID' },
  { name: '智谱 GLM', base: 'https://open.bigmodel.cn/api/paas/v4', vision: true, hint: '名字带 v 的模型能看图' },
  { name: '硅基流动', base: 'https://api.siliconflow.cn/v1', vision: true, hint: '聚合了多家开源模型' },
  { name: 'OpenRouter', base: 'https://openrouter.ai/api/v1', vision: true, hint: '聚合了 OpenAI、Claude、Gemini 等' },
  { name: 'OpenAI', base: 'https://api.openai.com/v1', vision: true, hint: '' },
  { name: '其他（OpenAI 兼容）', base: '', vision: true, hint: '' },
];
const sBase = $<HTMLInputElement>('sBase'), sKey = $<HTMLInputElement>('sKey'), sModel = $<HTMLInputElement>('sModel'), sVision = $<HTMLInputElement>('sVision'), sMax = $<HTMLInputElement>('sMax');
let presetIdx = 0;
const presetOf = (base: string) => { const i = PRESETS.findIndex((p) => p.base && p.base === base); return i >= 0 ? i : PRESETS.length - 1; };
function renderProv() {
  $('sProv').innerHTML = PRESETS.map((p, i) => `<button type="button" role="radio" aria-checked="${i === presetIdx}" data-i="${i}">${esc(p.name.replace(/（.*）/, ''))}</button>`).join('');
  $('sProv').querySelectorAll<HTMLButtonElement>('button').forEach((b) => { b.onclick = () => pickPreset(+b.dataset.i!, true); });
  const p = PRESETS[presetIdx]; $('sModelNote').textContent = p.hint;
}
function pickPreset(i: number, apply: boolean) {
  presetIdx = i; const p = PRESETS[i];
  if (apply) { if (p.base) sBase.value = p.base; sVision.checked = p.vision; $('sModels').innerHTML = ''; checkFields(); }
  if (!p.base) $<HTMLDetailsElement>('sAdv').open = true;
  renderProv();
}
/** 已保存的 key 只发给它原来的地址：换了服务商就要填新的（服务端也这样检查） */
const keyKept = () => { try { return !!settings?.hasKey && new URL(sBase.value.trim()).origin === new URL(settings.baseUrl).origin; } catch { return false; } };
/** 行内校验：边填边提示格式问题 */
function checkFields() {
  const b = sBase.value.trim(), k = sKey.value.trim();
  sKey.placeholder = keyKept() ? `已保存（…${settings!.keyTail}），不改就留空` : 'sk-...';
  $('baseHint').textContent = b && !/^https?:\/\/[^\s/]+\.[^\s]+$/.test(b) ? '接口地址应以 https:// 开头，例如 https://api.deepseek.com' : b && /\/chat\/completions\/?$/.test(b) ? '不用带 /chat/completions，填到 /v1 这一级就行' : '';
  $('keyHint').textContent = k && /\s/.test(k) ? 'key 里有空格，可能多复制了内容' : k && k.length < 16 ? 'key 看起来太短，确认复制完整了' : '';
  sBase.classList.toggle('bad', !!$('baseHint').textContent); sKey.classList.toggle('bad', !!$('keyHint').textContent);
  if (!k && b && settings?.hasKey && !keyKept()) $('keyHint').textContent = '换了接口地址，要填这一家的 key；原来的 key 不会发过去';
}
sBase.oninput = checkFields; sKey.oninput = checkFields;
const draft = () => ({ baseUrl: sBase.value.trim(), apiKey: sKey.value.trim(), model: sModel.value.trim(), vision: sVision.checked, maxTokens: +sMax.value || 32768 });
const setMsg = (err: string, ok = '') => { $('setErr').textContent = err; $('setOk').textContent = ok; $('setOk').classList.toggle('box', /^连通了|^已保存/.test(ok)); };
let afterSave = '#/put';
async function showSettings(q: URLSearchParams) {
  afterSave = q.get('next') || '#/put'; setMsg(''); $('baseHint').textContent = ''; $('keyHint').textContent = ''; sBase.classList.remove('bad'); sKey.classList.remove('bad');
  await refreshSettings();
  if (!settings) { setMsg('本机服务没有启动：请在项目文件夹里运行 npm start（或双击“启动”文件），再打开 http://localhost:5180'); return; }
  sBase.value = settings.baseUrl; sModel.value = settings.model; sVision.checked = settings.vision; sMax.value = String(settings.maxTokens);
  pickPreset(settings.baseUrl ? presetOf(settings.baseUrl) : 0, !settings.baseUrl);
  sKey.value = ''; checkFields();
  if (settings.fromEnv) setMsg('', '当前设置来自环境变量或 .env 文件，环境变量优先于这里保存的值。');
}
$('sList').onclick = async () => {
  setMsg('', '读取中…');
  try { const { models } = await api<{ models: string[] }>('settings/models', draft()); $('sModels').innerHTML = models.map((m) => `<option value="${esc(m)}">`).join(''); setMsg('', `读到 ${models.length} 个模型，点模型名输入框可以选`); sModel.focus(); }
  catch (err) { setMsg((err as Error).message); }
};
$('sTest').onclick = async () => {
  const b = $<HTMLButtonElement>('sTest'); b.disabled = true; b.classList.add('loading'); setMsg('', '正在发一条测试消息…');
  try { const r = await api<{ reply: string; ms: number }>('settings/test', draft()); setMsg('', `连通了 ✓ 模型回复“${r.reply.trim().slice(0, 30)}”，用时 ${(r.ms / 1000).toFixed(1)} 秒`); }
  catch (err) { setMsg((err as Error).message); } finally { b.disabled = false; b.classList.remove('loading'); }
};
$('setForm').onsubmit = async (e) => {
  e.preventDefault(); const d = draft();
  if (!d.baseUrl) $<HTMLDetailsElement>('sAdv').open = true;
  if (!d.baseUrl || !d.model || (!d.apiKey && !keyKept())) { setMsg('接口地址、API key、模型名都要填'); return; }
  try { settings = await api<Settings>('settings', d); renderNav(); setMsg(''); toast('已保存'); welcome = true; setTimeout(() => { location.hash = afterSave; }, 700); }
  catch (err) { setMsg((err as Error).message); }
};

// ---------- 放题 ----------
function showPut(q = new URLSearchParams()) {
  $('putErr').innerHTML = ''; topicMenu(false); updateReady();
  if (!LOCAL) { putTab('copy'); return; }
  void refreshSettings().then(() => {
    let saved: string | null = null; try { saved = localStorage.getItem('nanti-put-tab'); } catch { /* 无 */ }
    const want = q.get('mode'); putTab(PUT_MODES.includes(want as PutMode) ? want as PutMode : PUT_MODES.includes(saved as PutMode) ? saved as PutMode : serverOk && settings?.ready ? 'api' : 'copy');
    if (!serverOk) $('putErr').textContent = '本机服务没有启动：请用 npm start（或双击“启动”文件）打开。也可以切到上方“复制提示词”，用免费的聊天 AI。';
    else if (settings && !settings.ready) $('putErr').innerHTML = '还没有设置 AI 接口。<a href="#/settings?next=%23%2Fput" style="color:var(--brand)">先去设置</a>';
    else if (settings && !settings.vision) $('putErr').textContent = '当前模型设成了“不能看图”：题目和答案请贴文字。';
  });
}
/** 放题时选的板块 → 图标（借用题库板块栏的图标） */
const TOPIC_ICON: Record<string, string> = { 带电粒子: '电场与磁场', 静电场: '电场与磁场', 电路: '电路与交流', 交变电流: '电路与交流', 万有引力: '万有引力与航天' };
const GRAPH_ICON = '<path d="M6 30V6M6 30h25M8 26c6-2 9-15 14-17s6 5 9 3"/>', AUTO_ICON = '<path d="M5 11V6h5M26 6h5v5M31 25v5h-5M10 30H5v-5"/><circle cx="17" cy="17" r="6"/><path d="m21.5 21.5 4 4"/>';
/** 用哪个板块的说明：自己选的优先；没选就看题目文字认；只有截图时认不出来，返回空串 */
const topicNow = () => topic || (guessTopic(tq.value) ?? '');
const topicIc = (t: string) => t === '运动方程' ? icon(GRAPH_ICON) : t ? secIcon(TOPIC_ICON[t] ?? t) : icon(AUTO_ICON);
/** 输入框底部的板块按钮：写着自己选的板块，或者“自动”认成了什么 */
function showTopic() {
  const t = topicNow(); $('topicName').textContent = topic || (t ? `自动：${t}` : '自动认板块'); $('topicIcon').innerHTML = topicIc(t);
  $<HTMLAnchorElement>('cPaste').href = `play.html?paste=1${t ? `&topic=${encodeURIComponent(t)}` : ''}`;
}
function renderTopics() {
  const ic = topicIc;
  $('pTopics').innerHTML = ['', ...topics].map((t) => `<button type="button" class="topic" data-t="${esc(t)}" aria-pressed="${t === topic}">${ic(t)}<span>${esc(t || '自动')}</span></button>`).join('');
  $('pTopics').querySelectorAll<HTMLButtonElement>('button').forEach((b) => { b.onclick = () => { topic = b.dataset.t!; renderTopics(); topicMenu(false); }; });
  $('pTopicDesc').innerHTML = topic ? `<b>${esc(topic)}</b>：${esc(topicExamples[topic] ?? '')}` : '<b>自动</b>：看题目文字认板块。认错了不要紧，AI 会说出来，再换成对的';
  showTopic(); resetCopy();
}
/** 板块选择：输入框底部的小按钮，点开是一个小菜单 */
function topicMenu(open = $('topicMenu').hidden) { $('topicMenu').hidden = !open; $('topicBtn').setAttribute('aria-expanded', String(open)); }
$('topicBtn').onclick = (e) => { e.stopPropagation(); topicMenu(); };
document.addEventListener('click', (e) => { if (!$('topicMenu').hidden && !(e.target as HTMLElement).closest('.cm-pop')) topicMenu(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('topicMenu').hidden) topicMenu(false); });
// 三种放题方式：自动生成（本机服务 + API）/ 复制提示词去聊天 AI / 让 AI 编程工具在本地文件夹里做。共用同一个输入框
type PutMode = 'api' | 'copy' | 'agent';
const PUT_MODES: PutMode[] = ['api', 'copy', 'agent'];
function putTab(which: PutMode) {
  $('tabApi').setAttribute('aria-selected', String(which === 'api')); $('tabCopy').setAttribute('aria-selected', String(which === 'copy')); $('tabAgent').setAttribute('aria-selected', String(which === 'agent'));
  $('putSeg').dataset.mode = which; $('p-put').dataset.mode = which; resetCopy(); updateReady();
  if (LOCAL) try { localStorage.setItem('nanti-put-tab', which); } catch { /* 记不住也能用 */ }
}
$('tabApi').onclick = () => putTab('api');
$('tabCopy').onclick = () => putTab('copy');
$('tabAgent').onclick = () => putTab('agent');
// 题目和答案的放法：分开放（两块），或者在一起（整页截图、带解析的卷子，只有一块）。每一块都能放文字、多张截图，或者两样都放
type Shot = { data: string; name: string; role: 'q' | 'a' };
let shots: Shot[] = [], together = false, multiOk = true;
const MAX_SHOTS = 8;
const tq = $<HTMLTextAreaElement>('pText'), ta = $<HTMLTextAreaElement>('pAns'), pOnly = $<HTMLInputElement>('pOnly');
const pressed = (id: string) => $(id).getAttribute('aria-pressed') === 'true';
function setWay(one: boolean) {
  // 合成一块时，答案框里已经写的字接到后面；拆开时截图各回各的
  if (one && !together && ta.value.trim()) { tq.value = [tq.value.trim(), ta.value.trim()].filter(Boolean).join('\n\n答案：\n'); ta.value = ''; }
  together = one; $('putForm').dataset.way = one ? 'one' : 'split';
  $('waySplit').setAttribute('aria-checked', String(!one)); $('wayOne').setAttribute('aria-checked', String(one));
  $('cmHQ').textContent = one ? '题目和答案' : '题目';
  $('cmSubQ').textContent = '截图、文字都行，也可以都放'; $('cmSubA').textContent = '截图、文字都行；没有也能做，只是没法核对';
  tq.placeholder = one ? '整段粘进来：题目、答案、解析混着都行，AI 自己分清' : '粘贴题目文字；只有截图的话这里可以空着';
  ta.placeholder = '例：(1) a = 2 m/s²　(2) t = 1.5 s；有解析过程更好。只有截图的话这里可以空着';
  $('wayNote').textContent = one ? '整页截图、带答案的卷子、解析网页都放这里' : '';
  try { localStorage.setItem('nanti-put-way', one ? 'one' : 'split'); } catch { /* 记不住也能用 */ }
  drawShots(); updateReady(); autoGrow();
}
$('waySplit').onclick = () => setWay(false); $('wayOne').onclick = () => setWay(true); $('wayHintBtn').onclick = () => setWay(true);
/** 题目文字填了就默认没有截图（免得提示词里写着“见附上的截图”，AI 反过来要图）；自己点过按钮的不动 */
let shotTouched = false;
for (const r of ['Q', 'A']) $(`inImg${r}`).onclick = () => { $(`inImg${r}`).setAttribute('aria-pressed', String(!pressed(`inImg${r}`))); shotTouched = true; updateReady(); };
/** 输入框跟着内容长高 */
function autoGrow() { for (const t of [tq, ta]) { t.style.height = 'auto'; t.style.height = `${Math.min(Math.max(t.scrollHeight, 60), 320)}px`; } }
const ADD_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="m4.5 17.5 5-4.5 3.5 3 2.5-2 4 3.5"/></svg>';
function drawShots() {
  for (const r of ['q', 'a'] as const) {
    const box = $(r === 'q' ? 'shotsQ' : 'shotsA'), list = shots.filter((x) => together ? r === 'q' : x.role === r);
    box.innerHTML = list.map((x) => `<span class="cm-shot"><img src="${x.data}" alt="${esc(x.name)}"><button type="button" class="x" data-i="${shots.indexOf(x)}" aria-label="删掉这张图">×</button>${together ? '' : `<button type="button" class="mv" data-i="${shots.indexOf(x)}">移到${r === 'q' ? '答案' : '题目'}</button>`}</span>`).join('')
      + (shots.length < MAX_SHOTS ? `<button type="button" class="cm-add" data-r="${r}">${ADD_ICON}<span>${list.length ? '再加一张' : '加截图'}</span></button>` : '');
    box.querySelectorAll<HTMLButtonElement>('.x').forEach((b) => { b.onclick = () => { shots.splice(+b.dataset.i!, 1); drawShots(); updateReady(); }; });
    box.querySelectorAll<HTMLButtonElement>('.mv').forEach((b) => { b.onclick = () => { const x = shots[+b.dataset.i!]; x.role = x.role === 'q' ? 'a' : 'q'; drawShots(); updateReady(); }; });
    box.querySelectorAll<HTMLButtonElement>('.cm-add').forEach((b) => { b.onclick = () => { pickRole = r; file.click(); }; });
  }
}
/** 复制出去的内容：带上填的文字；截图由用户到 AI 那边附上 */
function filled() {
  const text = tq.value.trim(), ans = ta.value.trim(), qi = pressed('inImgQ'), ai = pressed('inImgA'), only = pOnly.value.trim();
  const note = only ? `\n（图里或文字里有多道题时，只做第 ${only} 题）` : '';
  if (together) return { body: `题目和官方答案在一起（可能还有解析），先分清哪部分是题目、哪部分是答案，答案照它给的写：\n${text}${qi ? `${text ? '\n' : ''}（见附上的截图）` : ''}${note}`, hasAns: true };
  const q = [text, qi ? '（见附上的题目截图）' : ''].filter(Boolean).join('\n') || '（见截图）';
  const a = [ans, ai ? '（见附上的答案截图）' : ''].filter(Boolean).join('\n') || '（没有提供，请自己推导，并在 idea 里说明）';
  return { body: `题目：${q}${note}\n\n官方答案：${a}`, hasAns: !!ans || ai };
}
const agentSay = () => `按 AGENTS.md 的流程，把这道题做成动画，放进“我的题目”文件夹。\n${filled().body}`;
const chatSay = () => `${(prompts as Record<string, string>)[topicNow()] ?? ''}\n${filled().body}`;
function resetCopy() { $('cCopy').classList.replace('ghost', 'red'); $('cPaste').classList.replace('red', 'ghost'); $('cPaste').textContent = '粘贴回复'; $('cCopy').querySelector('span')!.textContent = '复制提示词'; $('aCopy').querySelector('span')!.textContent = '复制给 AI 工具'; $('cCopy').classList.remove('done'); $('aCopy').classList.remove('done'); }
async function copyOut(btn: string, text: string, okMsg: string) {
  const ok = await copyText(text);
  $(btn).querySelector('span')!.textContent = ok ? '已复制' : '复制提示词'; $(btn).classList.toggle('done', ok);
  if (ok && btn === 'cCopy') { $('cCopy').classList.replace('red', 'ghost'); $('cPaste').classList.replace('ghost', 'red'); $('cPaste').textContent = '拿到回复了，去粘贴'; }   // 下一步该按的按钮换成主按钮
  if (ok) toast(filled().hasAns ? okMsg : `${okMsg}（没填答案，准确率会低一些）`); else toast('浏览器没让自动复制，请手动复制', 'err');
}
$('aCopy').onclick = () => copyOut('aCopy', agentSay(), '已复制，发给 AI 编程工具，有截图记得附上');
$('cCopy').onclick = (e) => {
  const t = topicNow();
  if (!t) { e.stopPropagation(); topicMenu(true); $('pTopicDesc').innerHTML = '<b>先选一下这题是哪个板块</b>：只有截图时，网页认不出来'; return; }
  void copyOut('cCopy', chatSay(), `已复制「${t}」提示词，发给聊天 AI，有截图记得附上`);
};
/** 图片缩到长边 2000 像素以内再上传：省流量，也够 AI 看清 */
function loadImage(f: File, role: 'q' | 'a'): Promise<void> {
  return new Promise((done) => {
    if (!f.type.startsWith('image/')) { $('putErr').textContent = `“${f.name}”不是图片，放不进来`; done(); return; }
    const url = URL.createObjectURL(f), img = new Image();
    img.onload = () => {
      const k = Math.min(1, 2000 / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
      if (shots.length < MAX_SHOTS) { shots.push({ data: c.toDataURL('image/jpeg', 0.9), name: f.name || '截图', role }); $('putErr').textContent = ''; } else $('putErr').textContent = `截图最多 ${MAX_SHOTS} 张`;
      URL.revokeObjectURL(url); done();
    };
    img.onerror = () => { $('putErr').textContent = '这张图片读不出来，换一张试试'; URL.revokeObjectURL(url); done(); };
    img.src = url;
  });
}
/** 依次放入，保持选择时的先后 */
async function addFiles(list: Iterable<File>, role: 'q' | 'a') { for (const f of list) await loadImage(f, role); drawShots(); updateReady(); }
const file = $<HTMLInputElement>('pFile'); let pickRole: 'q' | 'a' = 'q';
file.onchange = () => { void addFiles([...(file.files ?? [])], pickRole); file.value = ''; };
// 整个输入框都能拖图进来，落在哪一块就算哪一块的；粘贴时看光标（或鼠标）在哪一块
const cm = $('putForm'); let hoverRole: 'q' | 'a' = 'q';
const roleAt = (n: EventTarget | null) => ((n as HTMLElement | null)?.closest?.<HTMLElement>('.cm-block')?.dataset.role ?? 'q') as 'q' | 'a';
const apiMode = () => $('p-put').dataset.mode === 'api';
cm.querySelectorAll<HTMLElement>('.cm-block').forEach((b) => {
  b.onpointerenter = () => { hoverRole = b.dataset.role as 'q' | 'a'; };
  b.onclick = (e) => { if (e.target === b) b.querySelector('textarea')!.focus(); };
});
const overAt = (e?: DragEvent) => cm.querySelectorAll<HTMLElement>('.cm-block').forEach((b) => b.classList.toggle('over', !!e && b.dataset.role === roleAt(e.target)));
cm.ondragover = (e) => { if (!apiMode()) return; e.preventDefault(); overAt(e); };
cm.ondragleave = (e) => { if (!cm.contains(e.relatedTarget as Node)) overAt(); };
cm.ondrop = (e) => { if (!apiMode()) return; e.preventDefault(); overAt(); void addFiles([...(e.dataTransfer?.files ?? [])], roleAt(e.target)); };
addEventListener('paste', (e) => {
  if (!$('p-put').classList.contains('on') || !apiMode()) return;
  const fs = [...(e.clipboardData?.files ?? [])].filter((x) => x.type.startsWith('image/')); if (!fs.length) return;
  e.preventDefault(); const el = document.activeElement; void addFiles(fs, el?.closest('.cm-block') ? roleAt(el) : hoverRole);
});
/** 输入框底部的答案状态 */
function updateReady() {
  const api = apiMode(), hasA = together || !!ta.value.trim() || (api ? shots.some((x) => x.role === 'a') : pressed('inImgA'));
  const h = $('ansHint'); h.innerHTML = hasA ? `<i></i>${together ? '答案在里面，逐问核对' : '带了答案，逐问核对'}` : '<i></i>建议附上答案'; h.className = `cm-chip state ${hasA ? 'ok' : 'warn'}`;
  showTopic();
  $('wayHint').hidden = together || hasA || !/(参考|标准|官方)?答案\s*[】：:]|【\s*(答案|解析|详解|解答)\s*】/.test(tq.value);
  resetCopy();
}
for (const t of [tq, ta]) t.addEventListener('input', () => { autoGrow(); if (!shotTouched) $('inImgQ').setAttribute('aria-pressed', String(!tq.value.trim())); updateReady(); });
pOnly.addEventListener('input', resetCopy);
$('putForm').onsubmit = async (e) => {
  e.preventDefault(); if (!apiMode()) return; const btn = $<HTMLButtonElement>('putBtn'); $('putErr').textContent = '';
  const text = tq.value, answer = ta.value, qShots = shots.filter((x) => together || x.role === 'q'), aShots = together ? [] : shots.filter((x) => x.role === 'a');
  if (!qShots.length && !text.trim()) { $('putErr').textContent = together ? '请放截图或者粘贴文字' : '题目还空着：放一张截图，或者粘贴文字'; return; }
  if (settings && !settings.vision && ((qShots.length && !text.trim()) || (aShots.length && !answer.trim()))) { $('putErr').textContent = `当前模型设成了“不能看图”，${qShots.length && !text.trim() ? '题目' : '答案'}需要粘贴文字。`; return; }
  if (!multiOk && (shots.length > 1 || aShots.length || together || pOnly.value.trim())) { $('putErr').textContent = '本机服务还是旧版本：关掉再 npm start 一次（或重新双击“启动”文件），就能用新的放法。'; return; }
  if (!together && !answer.trim() && !aShots.length && !confirm('没有放官方答案，引擎没法核对结论，只能检查过程是否自洽。确定继续吗？')) return;
  btn.disabled = true; btn.classList.add('loading'); btn.firstChild!.textContent = '提交中…';
  try {
    const j = await api<Job>('jobs', { topic: topicNow() || '自动', text, answer, together, only: pOnly.value.trim(), image: qShots[0]?.data, images: [...qShots, ...aShots].map((x) => ({ data: x.data, role: x.role })) });
    shots = []; tq.value = ''; ta.value = ''; pOnly.value = ''; drawShots(); updateReady(); autoGrow();
    location.hash = `#/job/${j.id}`;
  } catch (err) { $('putErr').textContent = (err as Error).message; }
  finally { btn.disabled = false; btn.classList.remove('loading'); btn.firstChild!.textContent = '开始生成'; }
};

// ---------- 生成进度 ----------
const STEPS = ['排队', 'AI 建模', '引擎检查', '自动修改', '完成'];
function stepIndex(j: Job) {
  if (j.state === 'queued') return 0;
  if (j.state !== 'running') return 4;
  if (j.round || j.phase?.startsWith('第')) return 3;
  return j.phase === '引擎检查中' ? 2 : 1;
}
/** 模型这会儿在做什么。接口不支持边写边传时，一直停在“等它回复” */
const liveText = (j: Job) => { const l = j.live, n = (x: number) => x.toLocaleString('zh-CN'); return !l ? '' : l.chars ? `正在写，已写出 ${n(l.chars)} 字` : l.think ? `正在思考，已想了 ${n(l.think)} 字` : '已发给模型，等它回复'; };
/** 平常的进度之外要说的话：在认板块、换了板块重做、接口忙在等 */
const aside = (j: Job) => { const p = j.phase ?? ''; return !p || p.startsWith('第') || ['准备中', '生成中', '引擎检查中'].includes(p) ? '' : p.includes('自动再试') || p.startsWith('看看') ? p : `${p}${liveText(j) && `：${liveText(j)}`}`; };
const playerUrl = (j: Job) => `play.html?job=${encodeURIComponent(j.id)}`;
async function showJob(id?: string) {
  if (!id) { location.hash = '#/mine'; return; }
  let j: Job;
  try { j = await api<Job>(`jobs/${id}`); } catch (err) { $('jTitle').textContent = '找不到这道题'; $('jSub').textContent = (err as Error).message; return; }
  const k = stepIndex(j), finished = ['done', 'partial', 'failed'].includes(j.state);
  $('jTitle').textContent = j.state === 'done' ? '生成好了' : j.state === 'partial' ? '生成好了（有部分没核对上）' : j.state === 'failed' ? '没有生成出来' : '正在生成';
  const secs = Math.round(((j.finished ?? Date.now()) - j.created) / 1000), t = `${Math.floor(secs / 60)} 分 ${secs % 60} 秒`;
  $('jSub').textContent = finished ? `用时 ${t}${j.model ? ` · ${j.model}` : ''}${j.tokens ? ` · 约 ${Math.round(j.tokens / 1000)}k tokens` : ''}` : j.state === 'queued' ? `排在第 ${j.position ?? 1} 位。可以先去看别的，生成好会出现在“我的题目”。` : `已用时 ${t}，一般几分钟，想得久的模型可能要十几分钟。可以先去看别的，生成好会出现在“我的题目”。`;
  $('jSteps').innerHTML = STEPS.map((s, i) => {
    const cls = finished ? (i < 4 || j.state !== 'failed' ? 'done' : '') : i < k ? 'done' : i === k ? 'now' : '';
    const sub = i === 0 && j.state === 'queued' ? `前面还有 ${(j.position ?? 1) - 1} 道` : i === 3 && (j.round || (j.phase?.startsWith('第'))) ? `${aside(j) ? aside(j) : j.phase?.startsWith('第') ? `${j.phase}${liveText(j) && `：${liveText(j)}`}` : `改了 ${j.round} 次`}，最多自动修改 3 次` : i === 3 ? '没对上时自动让 AI 改，最多 3 次' : i === 2 ? '物理引擎按题目条件独立模拟，核对每一步' : i === 1 ? (k === 1 && (aside(j) || liveText(j))) || '读题、写出场景和解题步骤' : '';
    return `<li class="${cls}"><i></i>${s}${sub ? `<small>${esc(sub)}</small>` : ''}</li>`;
  }).join('');
  $('jBar').style.width = `${finished ? 100 : [8, 35, 55, 75][k] ?? 90}%`;
  $('jMeta').textContent = `${j.title ? `${j.title} · ` : ''}${j.topic}`;
  if (j.hasImage) { const im = $<HTMLImageElement>('jImg'); if (!im.src.includes(id)) im.src = `api/jobs/${id}/image`; im.hidden = false; $('jImgBox').hidden = false; } else $('jImgBox').hidden = true;
  $('jResult').innerHTML = !finished ? '' : j.state === 'failed'
    ? `<div class="result">${esc(j.error ?? '没有生成出可用的结果')}。可以换一张更清楚的截图、补上答案、换更强的模型再试，或者到 <a href="https://github.com/z3Ra1n/pocketlab/issues" target="_blank" rel="noopener" style="color:var(--brand)">GitHub</a> 告诉我们。</div><div class="actions"><a class="btn red" href="#/put" style="text-decoration:none">再放一次</a></div>`
    : `<div class="result">${j.state === 'done' ? `引擎检查通过（${esc(j.label ?? '')}）。` : `自动修改了 ${j.round} 次，还有小问没和答案对上，讲解和能动的部分可以先看；没对上的小问会标出来。`}</div>
       <div class="actions"><a class="btn red" href="${playerUrl(j)}" style="text-decoration:none">打开动画</a><a class="btn ghost" href="#/mine" style="text-decoration:none">我的题目</a><a href="https://github.com/z3Ra1n/pocketlab/issues" target="_blank" rel="noopener" style="color:var(--soft);font-size:13px">这道题有问题？反馈</a></div>`;
  if (!finished) pollTimer = window.setTimeout(() => { if (location.hash === `#/job/${id}`) void showJob(id); }, 3000);
}

// ---------- 我的题目 ----------
/** 播放器里“粘贴回复”放进来的题，存在这个浏览器的 IndexedDB（与 player/cache.ts 同一个库，打开方式要一致） */
type LocalMine = { id: string; name: string; image?: string; time: number; src?: string; problem?: { title?: string; stem?: string; topic?: string; unsupported?: string } };
let mineUnread = false;
function localMine(): Promise<LocalMine[]> {
  mineUnread = false;
  return new Promise((done) => {
    const resolve = (x: LocalMine[] | null) => { mineUnread = !x; done(x ?? []); };
    try {
      const r = indexedDB.open('nanti', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('solved'); r.result.createObjectStore('mine', { keyPath: 'id' }); };
      r.onerror = r.onblocked = () => resolve(null);
      r.onsuccess = () => { try { const q = r.result.transaction('mine', 'readonly').objectStore('mine').getAll(); q.onsuccess = () => resolve((q.result as LocalMine[]).filter((m) => !m.id.startsWith('job-') && !m.id.startsWith('local-'))); q.onerror = () => resolve(null); } catch { resolve(null); } };
    } catch { resolve(null); }
  });
}
/** 我的题目：服务端生成的题 + 播放器里粘贴进来的题，合成一份列表 */
type AgentRow = { id: string; title: string; topic: string; unsupported: boolean; time: number; hasImage: boolean; check: { ok: boolean; label: string; runs: number; first: number; last: number; stale?: boolean } | null };
type MineRow = { id: string; kind: 'job' | 'local' | 'agent'; title: string; topic: string; time: number; src: string; st: 'ok' | 'part' | 'run' | 'fail'; label: string; img?: string; href: string; job?: Job };
let mineRows: MineRow[] = [], mineTab: 'all' | MineRow['st'] = 'all', mineQ = '';
const MINE_TABS: [typeof mineTab, string][] = [['all', '全部'], ['ok', '可以播放'], ['run', '生成中'], ['part', '部分没对上'], ['fail', '没生成出来']];
function deleteLocal(id: string): Promise<void> {
  return new Promise((resolve, reject) => { const r = indexedDB.open('nanti', 1); r.onerror = () => reject(new Error('删除失败'));
    r.onsuccess = () => { const tx = r.result.transaction('mine', 'readwrite'); tx.objectStore('mine').delete(id); tx.oncomplete = () => resolve(); tx.onerror = () => reject(new Error('删除失败')); }; });
}
async function showMine() {
  const box = $('mineList'); if (!mineRows.length) box.innerHTML = '<div class="empty">读取中…</div>';
  let jobs: Job[] = [], agent: AgentRow[] = [], err = '';
  if (LOCAL) try { [jobs, agent] = await Promise.all([api<Job[]>('jobs'), api<AgentRow[]>('local').catch(() => [])]); } catch (e) { err = (e as Error).message; }
  const local = await localMine();
  mineRows = [
    ...jobs.map((j): MineRow => ({ id: j.id, kind: 'job', job: j, title: j.title || (j.state === 'failed' ? '（没有生成出来）' : j.state === 'done' || j.state === 'partial' ? '我放的题' : '生成中的题'), topic: j.topic, time: j.created, src: '自动生成',
      st: j.state === 'done' ? 'ok' : j.state === 'partial' ? 'part' : j.state === 'failed' ? 'fail' : 'run',
      label: j.state === 'done' ? (j.label ?? '已核验') : j.state === 'partial' ? '部分没对上' : j.state === 'failed' ? '没生成出来' : j.state === 'queued' ? '排队中' : (j.phase ?? '生成中'),
      img: j.hasImage === false ? undefined : `api/jobs/${j.id}/image`, href: j.state === 'done' || j.state === 'partial' ? `play.html?job=${j.id}` : `#/job/${j.id}` })),
    ...agent.map((a): MineRow => { const c = a.check, mins = c ? Math.max(1, Math.round((c.last - c.first) / 60000)) : 0;
      return { id: a.id, kind: 'agent', title: a.title, topic: a.topic, time: a.time, src: c ? `AI 工具 · 检查 ${c.runs} 次 · ${mins} 分钟` : 'AI 工具',
        st: !c ? 'run' : c.stale ? 'run' : c.ok ? (a.unsupported ? 'part' : 'ok') : 'part', label: !c ? '还没检查' : c.stale ? '改过，待重新检查' : c.ok ? (a.unsupported ? '只有讲解' : c.label || '已核验') : '还没通过检查',
        img: a.hasImage ? `api/local/${encodeURIComponent(a.id)}/image` : undefined, href: `play.html?local=${encodeURIComponent(a.id)}` }; }),
    ...local.map((m): MineRow => ({ id: m.id, kind: 'local', title: mineName(m), topic: m.problem?.topic ?? '', time: m.time, src: m.src ?? '粘贴回复', st: m.problem?.unsupported ? 'part' : 'ok', label: m.problem?.unsupported ? '只有讲解' : '可以播放', img: m.image, href: `play.html?mine=${encodeURIComponent(m.id)}` })),
  ].sort((x, y) => y.time - x.time);
  if (!mineRows.length && mineUnread) { box.innerHTML = '<div class="card empty-state"><b>暂时读不出这个浏览器里的题</b><span>可能开着无痕窗口，或者浏览器关了网站存储。已经放过的题不一定丢了：关掉这个网站的其他标签页，刷新再看。</span></div>'; $('mineTabs').innerHTML = ''; return; }
  if (!mineRows.length && err.includes('没有启动')) { box.innerHTML = `<div class="card empty">${esc(err)}</div>`; $('mineTabs').innerHTML = ''; return; }
  renderMine();
  if (jobs.some((j) => j.state === 'queued' || j.state === 'running')) pollTimer = window.setTimeout(() => { if (location.hash === '#/mine') void showMine(); }, 5000);
}
function renderMine() {
  const box = $('mineList'), q = mineQ.trim().toLowerCase();
  paintSoon(); $('mineCount').textContent = mineRows.length ? `共 ${mineRows.length} 道，${mineRows.filter((r) => r.st === 'ok').length} 道可以直接播放` : '放过的题都会出现在这里'; renderKeep();
  $('mineTabs').innerHTML = mineRows.length ? MINE_TABS.map(([k, n]) => { const c = k === 'all' ? mineRows.length : mineRows.filter((r) => r.st === k).length;
    return k !== 'all' && !c ? '' : `<button data-k="${k}" aria-pressed="${k === mineTab}">${n}<small>${c}</small></button>`; }).join('') : '';
  $('mineTabs').querySelectorAll<HTMLButtonElement>('button').forEach((b) => { b.onclick = () => { mineTab = b.dataset.k as typeof mineTab; renderMine(); }; });
  if (!mineRows.length) { box.innerHTML = `<div class="card empty-state">${emptyArt}<b>还没有放过题</b><span>${LOCAL ? '拍一道题、贴上答案，几分钟后就能在这里逐问播放' : '复制提示词问你常用的聊天 AI，把回复贴回来，就能在这里逐问播放'}；也可以先看看题库里做好的题。</span><div class="acts"><a class="btn red" href="#/put">放第一道题</a><a class="btn ghost" href="#/library">看题库</a></div><span>换过手机或浏览器？<button type="button" class="txt" data-restore>从备份恢复</button></span></div>`; return; }
  const shown = mineRows.filter((r) => (mineTab === 'all' || r.st === mineTab) && (!q || `${r.title} ${r.topic} ${r.src}`.toLowerCase().includes(q)));
  box.innerHTML = shown.length ? shown.map((r, i) => `<div class="card mcard rv" style="--d:${Math.min(i, 9) * 35}ms" data-id="${esc(r.id)}">
      <a class="mimg" href="${esc(r.href)}">${r.img ? `<img loading="lazy" alt="" src="${esc(r.img)}">` : ''}<span class="ph">${secIcon(TOPIC_ICON[r.topic] ?? r.topic)}</span></a>
      <div class="mbody"><span class="st ${r.st}">${esc(r.label)}</span><a class="t" href="${esc(r.href)}">${esc(r.title)}</a>
        <div class="s">${[r.topic, fmtTime(r.time), r.src].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join('')}</div></div>
      <div class="mact">${r.st === 'run' && r.kind !== 'agent' ? `<a href="${esc(r.href)}">看进度</a>` : `<a href="${esc(r.href)}">打开</a>`}${r.kind === 'job' && (r.st === 'fail' || r.st === 'part') ? '<button data-act="redo">再生成一次</button>' : ''}${r.st !== 'run' && r.kind !== 'agent' ? '<button data-act="del" class="danger">删除</button>' : ''}</div>
    </div>`).join('') : '<div class="card empty">没有符合条件的题</div>';
  box.querySelectorAll<HTMLButtonElement>('button[data-act]').forEach((b) => { b.onclick = () => void mineAction(b.closest<HTMLElement>('.mcard')!.dataset.id!, b.dataset.act!, b); });
  reveal();
}
async function mineAction(id: string, act: string, btn: HTMLButtonElement) {
  const r = mineRows.find((x) => x.id === id); if (!r) return;
  if (act === 'del') {
    if (!confirm(`删除“${r.title}”？删除后不能恢复。`)) return;
    try { if (r.kind === 'job') { await api(`jobs/${encodeURIComponent(id)}`, {}, 'DELETE'); await deleteLocal(`job-${id}`).catch(() => {}); } else await deleteLocal(id); dropProgress(r.kind === 'job' ? `job-${id}` : id);
      mineRows = mineRows.filter((x) => x !== r); renderMine(); toast('已删除'); } catch (e) { toast((e as Error).message, 'err'); }
  }
  if (act === 'redo') {
    btn.disabled = true; btn.firstChild!.textContent = '提交中…';
    try {
      if (!multiOk) throw new Error('本机服务还是旧版本：关掉再 npm start 一次');
      const n = await api<Job>('jobs', { from: id });
      toast('已重新提交'); location.hash = `#/job/${n.id}`;
    } catch (e) { toast((e as Error).message, 'err'); btn.disabled = false; btn.textContent = '再生成一次'; }
  }
}

// 备份和恢复：收题、存文件、写回浏览器的代码在 backup-io.ts，点到才加载
const shortDay = (t: number) => new Date(t).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' });
/** 题数下面那一行：题存在哪、上次什么时候备份的，后面跟着“备份成文件 / 从备份恢复” */
function renderKeep() {
  const here = mineRows.filter((r) => r.kind === 'local').length; let last = 0; try { last = Number(JSON.parse(localStorage.getItem('nanti-backup') ?? '{}').t) || 0; } catch { /* 当没备份过 */ }
  const fresh = last ? mineRows.filter((r) => r.time > last && (r.st === 'ok' || r.st === 'part')).length : 0;
  $('mineKeep').hidden = !mineRows.length;
  $('mineKeep').querySelector('span')!.textContent = `${LOCAL ? here ? `其中 ${here} 道只存在这个浏览器里，清掉浏览器数据就没了。` : '' : IN_APP ? '题存在这个 App 打开的网页里，App 清缓存就没了。' : FORGETS ? '题只存在这个浏览器里。清掉浏览器数据，或者超过 7 天没打开本站，就没了。' : '题只存在这个浏览器里，清掉浏览器数据就没了。'}${last ? `${shortDay(last)}备份过${fresh ? `，之后新放了 ${fresh} 道` : ''}。` : ''}`;
}
function mineSay(text: string, kind: 'ok' | 'err' | 'run' = 'ok') { const el = $('mineMsg'); el.dataset.kind = kind; el.hidden = !text; el.querySelector('p')!.textContent = text; }
$('mineMsg').querySelector('button')!.onclick = () => mineSay('');
let keeping = false;
async function keep(what: string, job: (io: typeof import('./backup-io.ts')) => Promise<{ text: string; ok: boolean }>) {
  if (keeping) return; keeping = true; mineSay(`${what}…`, 'run');
  try { const r = await job(await import('./backup-io.ts')); await showMine(); mineSay(r.text, r.ok ? 'ok' : 'err'); }
  catch (e) { mineSay((e as Error).message, 'err'); } finally { keeping = false; }
}
$('mineSave').onclick = () => void keep('正在打包', (io) => io.backup());
if (IN_APP) $('mineSave').textContent = '备份成文字';   // 存不了文件，改成复制文字，见 backup-io.ts
const mineFile = $<HTMLInputElement>('mineFile'), putBack = (f?: File | null) => { if (f) void keep('正在读文件', (io) => io.restoreFile(f, (i, n) => mineSay(`正在放回 ${i} / ${n} 道…`, 'run'))); };
if (/Android/i.test(navigator.userAgent)) mineFile.removeAttribute('accept');   // 安卓按类型筛文件，从微信、QQ 收到的 .json 常被当成别的类型，灰掉选不了
mineFile.onchange = () => { putBack(mineFile.files?.[0]); mineFile.value = ''; };
$('p-mine').addEventListener('click', (e) => { if ((e.target as Element).closest('[data-restore]')) mineFile.click(); });
$('p-mine').ondragover = (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); };
$('p-mine').ondrop = (e) => { const f = e.dataTransfer?.files[0]; if (f) { e.preventDefault(); putBack(f); } };

$<HTMLInputElement>('mineQ').oninput = (e) => { mineQ = (e.target as HTMLInputElement).value; renderMine(); };


// ---------- 题库 ----------
type Cat = { key: string; title: string; topic: string; sec?: string; year?: number; asks: number; ok?: number; group: string; no?: number; type?: string };
let catalog: Cat[] | null = null, welcome = false;
const lib = { sec: '全部', src: '全部', year: 0, q: '' };
let libShown: string[] = [];
/** 板块栏的顺序和线条图标（viewBox 0 0 36 36） */
const SECS: [string, string][] = [
  ['力学', '<path d="M3 30h30M5 30 26 10"/><rect x="14" y="13" width="8" height="6" transform="rotate(-43 18 16)"/>'],
  ['电场与磁场', '<path d="M4 28c6-20 22-20 28 0"/><circle cx="18" cy="13" r="2.4"/>'],
  ['电磁感应', '<rect x="6" y="10" width="15" height="15"/><path d="M26 6v24M31 6v24"/>'],
  ['电路与交流', '<path d="M3 18h7l3-7 5 14 5-14 3 7h7"/>'],
  ['振动与波', '<path d="M3 18c4-11 9-11 13 0s9 11 13 0 4-6 4-6"/>'],
  ['光学', '<path d="M4 8l14 10L4 28M18 18h15"/>'],
  ['热学', '<rect x="10" y="6" width="16" height="24" rx="2"/><path d="M10 17h16"/>'],
  ['万有引力与航天', '<circle cx="18" cy="18" r="4"/><ellipse cx="18" cy="18" rx="15" ry="8"/>'],
  ['原子物理', '<circle cx="18" cy="18" r="2.6"/><ellipse cx="18" cy="18" rx="14" ry="5.5"/><ellipse cx="18" cy="18" rx="14" ry="5.5" transform="rotate(60 18 18)"/>'],
  ['实验', '<path d="M14 5v10L6 29a2 2 0 0 0 2 3h20a2 2 0 0 0 2-3l-8-14V5M12 5h12M10 23h16"/>'],
];
/** 每个板块一个颜色（图标底色），亮色暗色都用同一个色相 */
const SEC_COLOR: Record<string, string> = { 力学: '#d9822b', 电场与磁场: '#3b5bdb', 电磁感应: '#0f9488', 电路与交流: '#c99a06', 振动与波: '#7c4dce', 光学: '#0b84c6', 热学: '#d6455d', 万有引力与航天: '#475569', 原子物理: '#4d9a1f', 实验: '#a1662f' };
const ALL_ICON = '<rect x="6" y="6" width="10" height="10" rx="2"/><rect x="20" y="6" width="10" height="10" rx="2"/><rect x="6" y="20" width="10" height="10" rx="2"/><rect x="20" y="20" width="10" height="10" rx="2"/>';
const icon = (path: string) => `<svg viewBox="0 0 36 36" aria-hidden="true">${path}</svg>`;
SECS.sort((a, b) => SEC_GROUPS.flat().indexOf(a[0]) - SEC_GROUPS.flat().indexOf(b[0]));
const secIcon = (sec: string) => icon(SECS.find((x) => x[0] === sec)?.[1] ?? ALL_ICON);
const secOf = (c: Cat) => c.sec ?? c.topic.split('：')[0];
const srcLabel = (g: string) => g.startsWith('试卷 · ') ? `${g.slice(5)} 整卷` : g === '真题' ? '高考真题' : g;
/** 卡片：标题“2024 山东卷 18：……”拆成来源和正文 */
function libCard(c: Cat, i = 0) {
  const paper = c.group.startsWith('试卷'), cut = c.title.indexOf('：');
  const from = paper ? `${c.group.slice(5)} 第 ${c.no} 题` : c.group === '知识点示例' ? '知识点示例' : cut > 0 ? c.title.slice(0, cut) : '';
  const main = cut > 0 ? c.title.slice(cut + 1) : c.title.replace(/^示例：/, '');
  return `<a class="card lib-item rv" style="--d:${Math.min(i, 12) * 35}ms" href="play.html?lib=${encodeURIComponent(c.key)}">${thumbHtml(c.key, secOf(c))}
    <div class="body"><div class="tags"><span class="tag sec">${esc(secOf(c))}</span>${from ? `<span class="tag">${esc(from)}</span>` : ''}</div>
    <div class="t">${esc(main)}</div><div class="s">${esc([c.type, `${c.asks} 问`].filter(Boolean).join(' · '))}</div></div></a>`;
}
async function loadCatalog() { if (!catalog) catalog = await (await fetch('catalog.json')).json() as Cat[]; return catalog; }
async function showLibrary(q = new URLSearchParams()) {
  $('welcome').hidden = !welcome; welcome = false;
  lib.sec = q.get('sec') || '全部'; lib.src = q.get('src') || '全部'; lib.year = +(q.get('year') || 0); lib.q = q.get('q') || ''; $<HTMLInputElement>('libQ').value = lib.q;
  try { await loadCatalog(); } catch { $('libBody').innerHTML = '<div class="empty">题库目录没读出来，刷新试试</div>'; return; }
  renderLibrary();
}
function syncLibUrl() {
  const p = new URLSearchParams(); if (lib.sec !== '全部') p.set('sec', lib.sec); if (lib.src !== '全部') p.set('src', lib.src); if (lib.year) p.set('year', String(lib.year)); if (lib.q.trim()) p.set('q', lib.q.trim());
  const qs = p.toString(); history.replaceState(null, '', `#/library${qs ? `?${qs}` : ''}`);
}
/** 没筛选时每个板块先露几道 */
const PEEK = 4;
let libDrawn = false;
const paperShelf = (xs: Cat[]) => byYear([...new Set(xs.map((c) => c.group))], (g) => yearOfGroup(g)).map((y) => `<div class="lib-group"><h2>${esc(y.label)}<small>${y.items.length} 套</small></h2><div class="paper-grid">${y.items.map((g) => { const qs = xs.filter((c) => c.group === g);
  return `<button class="card paper-tile" data-src="${esc(g)}"><b>${esc(g.slice(5).replace(/^20\d\d\s*/, ''))}</b><span>${qs.length} 题 · ${qs.reduce((k, c) => k + c.asks, 0)} 问</span></button>`; }).join('')}</div></div>`).join('');
const yearOfGroup = (g: string) => { const m = g.match(/20\d\d/); return m ? +m[0] : undefined; };
/** 搜索词拆成几段，每段都要有；“2025山东17”“山东2025第17题”和“2025 山东 17”一样。数字要整个对上，不能拿 17 去碰 2017 */
function matcher(q: string): (text: string) => boolean {
  const parts = q.replace(/第\s*(\d+)\s*题/g, ' $1 ').replace(/(\d)\s*年/g, '$1 ').replace(/([\u4e00-\u9fa5]{2,})卷/g, '$1 ').match(/\d+|[a-z]+|[^\da-z\s\/·,，、.()（）-]+/g) ?? [];
  const tests = parts.map((p) => /^\d+$/.test(p) ? new RegExp(`(^|\\D)0*${+p}(?!\\d)`) : p);
  return (text) => text.includes(q) || tests.length > 0 && tests.every((t) => typeof t === 'string' ? text.includes(t) : t.test(text));
}
function renderLibrary() {
  const all = catalog ?? [], q = lib.q.trim().toLowerCase(), hits = matcher(q);
  const pass = (c: Cat, skip?: 'sec' | 'src' | 'year') => (skip === 'sec' || lib.sec === '全部' || secOf(c) === lib.sec) && (skip === 'src' || lib.src === '全部' || c.group === lib.src || lib.src === '整卷' && c.group.startsWith('试卷'))
    && (skip === 'year' || !lib.year || c.year === lib.year) && (!q || hits(`${c.title} ${c.topic} ${secOf(c)} ${c.group} ${c.key} ${c.type ?? ''}`.toLowerCase()));
  // 板块栏：数字是在其他筛选条件下这个板块有几道
  const secs = SECS.map((x) => x[0]).filter((n) => all.some((c) => secOf(c) === n));
  $('libSecs').innerHTML = ['全部', ...secs].map((n) => { const k = all.filter((c) => (n === '全部' || secOf(c) === n) && pass(c, 'sec')).length;
    return `<button role="tab" data-sec="${esc(n)}" aria-selected="${n === lib.sec}" ${k ? '' : 'class="zero"'}>${secIcon(n === '全部' ? '' : n)}<b>${esc(n === '万有引力与航天' ? '万有引力' : n)}</b><small>${k}</small></button>`; }).join('');
  $('libSecs').querySelectorAll<HTMLButtonElement>('button').forEach((b) => { b.onclick = () => { lib.sec = b.dataset.sec!; syncLibUrl(); renderLibrary(); }; });
  // 来源、年份筛选
  const paperNames = [...new Set(all.map((c) => c.group).filter((g) => g.startsWith('试卷')))], srcs = ['全部', '整卷', '真题', '知识点示例'].filter((g) => g !== '整卷' || paperNames.length);
  const years = [...new Set(all.map((c) => c.year).filter((y): y is number => !!y))].sort((x, y) => y - x);
  const filtered = lib.sec !== '全部' || lib.src !== '全部' || !!lib.year || !!q;
  $('libChips').innerHTML = `<span class="grp"><span class="lab">来源</span>${srcs.map((g) => `<button data-src="${esc(g)}" aria-pressed="${g === lib.src || g === '整卷' && lib.src.startsWith('试卷')}">${esc(g === '全部' ? '全部' : srcLabel(g))}${g === '整卷' ? ` <small>${paperNames.length}</small>` : ''}</button>`).join('')}</span>
    <span class="sep"></span><span class="grp"><span class="lab">年份</span>${years.map((y) => `<button data-year="${y}" aria-pressed="${y === lib.year}">${y}</button>`).join('')}</span>
    ${filtered ? '<button class="clear" id="libClear">清除筛选</button>' : ''}`;
  $('libChips').querySelectorAll<HTMLButtonElement>('button[data-src]').forEach((b) => { b.onclick = () => { lib.src = b.dataset.src!; syncLibUrl(); renderLibrary(); }; });
  $('libChips').querySelectorAll<HTMLButtonElement>('button[data-year]').forEach((b) => { b.onclick = () => { const y = +b.dataset.year!; lib.year = lib.year === y ? 0 : y; syncLibUrl(); renderLibrary(); }; });
  if (filtered) $('libClear').onclick = () => { Object.assign(lib, { sec: '全部', src: '全部', year: 0, q: '' }); $<HTMLInputElement>('libQ').value = ''; syncLibUrl(); renderLibrary(); };
  const shown = all.filter((c) => pass(c));
  $('libCount').textContent = `共 ${all.length} 道${shown.length !== all.length ? `，显示 ${shown.length} 道` : ''}`;
  const list = (xs: Cat[]) => `<div class="lib-list">${xs.map(libCard).join('')}</div>`, head = (t: string, n: string, ic = '') => `<h2>${ic}${esc(t)}<small>${n}</small></h2>`;
  const yearly = (xs: Cat[]) => { const gs = byYear(xs, (c) => c.year); return gs.length > 1 && xs.length > 8 ? gs.map((g) => `<div class="lib-group">${head(g.label, `${g.items.length} 道`)}${list(g.items)}</div>`).join('') : list(gs.flatMap((g) => g.items)); };
  const plain = lib.sec === '全部' && !lib.year && !q;
  let html: string;
  if (!shown.length) html = `<div class="card empty-state">${emptyArt}<b>没有找到符合条件的题</b><span>换个关键词，或者清除筛选再看看</span></div>`;
  // 一套卷：按题号，上面一行能回到全部整卷
  else if (lib.src.startsWith('试卷')) html = `<div class="lib-crumb"><button data-src="整卷">全部整卷</button><span>/</span><b>${esc(lib.src.slice(5))}</b></div>${list([...shown].sort((x, y) => (x.no ?? 0) - (y.no ?? 0)))}`;
  // 整卷：先列出有哪些卷，再点进去
  else if (lib.src === '整卷' && lib.sec === '全部' && !q) html = paperShelf(shown);
  // 什么都没筛：每个板块先露一排，想看全点进板块
  else if (plain && lib.src === '全部') html = secs.map((n) => { const xs = shown.filter((c) => secOf(c) === n); return `<div class="lib-group">${head(n, `${xs.length} 道`, secIcon(n)).replace('</h2>', xs.length > PEEK ? `<button class="more" data-sec="${esc(n)}">看全部<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5"/></svg></button></h2>` : '</h2>')}${list(byYear(xs, (c) => c.year).flatMap((g) => g.items).slice(0, PEEK))}</div>`; }).join('');
  else if (lib.sec === '全部' && !q) html = secs.map((n) => { const xs = shown.filter((c) => secOf(c) === n); return xs.length ? `<div class="lib-group">${head(n, `${xs.length} 道`, secIcon(n))}${list(xs)}</div>` : ''; }).join('');
  else html = yearly(shown);
  $('libBody').innerHTML = html; libShown = [...$('libBody').querySelectorAll('a')].map((x) => itemOf(x.getAttribute('href')!));    // 播放器的上一题 / 下一题和这里看到的顺序一致
  $('libBody').querySelectorAll<HTMLButtonElement>('[data-src]').forEach((b) => { b.onclick = () => { lib.src = b.dataset.src!; syncLibUrl(); renderLibrary(); scrollTo(0, 0); }; });
  $('libBody').querySelectorAll<HTMLButtonElement>('.more').forEach((b) => { b.onclick = () => { lib.sec = b.dataset.sec!; syncLibUrl(); renderLibrary(); scrollTo(0, 0); }; });
  // 第一次进来逐张入场；之后改筛选只整块淡入，不再一张张排队
  if (libDrawn) { $('libBody').querySelectorAll('.rv').forEach((x) => x.classList.add('in', 'now')); if (!matchMedia('(prefers-reduced-motion: reduce)').matches) $('libBody').animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.16,1,.3,1)' }); }
  libDrawn = true; paintProgress(); reveal();
}
$<HTMLInputElement>('libQ').oninput = (e) => { lib.q = (e.target as HTMLInputElement).value; syncLibUrl(); renderLibrary(); };
// 按 / 直接搜索（输入框里打字时不抢）
addEventListener('keydown', (e) => {
  if (e.key !== '/' || e.metaKey || e.ctrlKey || /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName)) return;
  if (!$('p-library').classList.contains('on')) { location.hash = '#/library'; }
  e.preventDefault(); setTimeout(() => $('libQ').focus(), 30);
});
const emptyArt = '<svg class="art" viewBox="0 0 120 70" aria-hidden="true"><path d="M8 60h104M14 60 62 26"/><rect x="30" y="38" width="16" height="10" transform="rotate(-35 38 43)"/><circle cx="92" cy="30" r="9" stroke-dasharray="3 4"/></svg>';

// ---------- 首页：数字条、板块入口、例题 ----------
const EXAMPLES = [
  { key: '2024-浙江1月-20', t: '2024 浙江卷（1 月）20', s: '斜轨、圆弧、摩擦不同的斜面、管道，最后滑上带挡板的滑块', topic: '力学', asks: 4,
    qs: ['第一次经过 C 点的向心加速度', '在 DE 上经过的总路程', '在 DE 上向上、向下运动的时间之比', '滑块 b 至少多长，物块才不会滑离'] },
  { key: '2025-山东-17', t: '2025 山东卷 17', s: '弯曲轨道里的小球飞出、砸中物块，弹簧解锁', topic: '力学', asks: 4 },
  { key: '真题-2025湖北14-双磁场', t: '2025 湖北卷 14', s: '两侧磁场 B 与 2B，粒子周期性运动', topic: '电场与磁场', asks: 3 },
  { key: '真题-2025山东18-线框', t: '2025 山东卷 18', s: '倾斜轨道上的线框穿过两种磁场', topic: '电磁感应', asks: 2 },
  { key: '示例-卫星变轨', t: '卫星变轨', s: '椭圆轨道、近地点与远地点的速度', topic: '万有引力与航天', asks: 3 },
];
/** 大卡片用高清大图（tools/缩略图.sh 加 SUFFIX=-big 截的），没有就退回普通缩略图 */
const bigThumb = (key: string, topic: string) => thumbHtml(key, topic).replace(/-(paper|night)\.jpg"/g, '-$1-big.jpg"');
$('examples').innerHTML = EXAMPLES.map((e, i) => `<a class="card ex${i === 0 ? ' big' : ''}" href="play.html?lib=${encodeURIComponent(e.key)}">${i === 0 ? bigThumb(e.key, e.topic) : thumbHtml(e.key, e.topic)}<div class="meta"><div class="tags"><span class="tag sec">${esc(e.topic)}</span><span class="tag">${e.asks} 问</span></div><div class="t">${esc(e.t)}</div><div class="s">${esc(e.s)}</div>${'qs' in e && e.qs ? `<ol class="qlist">${e.qs.map((q) => `<li>${esc(q)}</li>`).join('')}</ol>` : ''}${i === 0 ? '<span class="go">打开播放 →</span>' : ''}</div></a>`).join('');
void loadCatalog().then((all) => {
  const secs = SECS.filter(([n]) => all.some((c) => secOf(c) === n));
  $('homeSecs').innerHTML = secs.map(([n, path]) => { const list = all.filter((c) => secOf(c) === n);
    return `<a class="sec-tile" style="--c:${SEC_COLOR[n] ?? '#666'}" href="#/library?sec=${encodeURIComponent(n)}"><span class="ico">${icon(path)}</span><b>${esc(n)}</b><small>${list.length} 道</small></a>`; }).join('');
  const real = all.filter((c) => c.group !== '知识点示例').length, asks = all.reduce((k, c) => k + c.asks, 0), ok = all.reduce((k, c) => k + (c.ok ?? 0), 0);
  $('stats').innerHTML = ([[all.length, '道做好的题，打开就能看'], [real, '道高考真题和整卷题'], [asks, '个小问，逐问播放'],
    ok ? [`${Math.round(ok / asks * 100)}%`, '的小问由引擎独立算出、和答案一致，其余标明来源'] : [secs.length, '个板块']] as const)
    .map(([n, t]) => `<div><b>${n}</b><span>${t}</span></div>`).join('');
}).catch(() => { $('stats').hidden = true; });

// ---------- 滚动入场：元素进入视口时淡入上移（只做一次） ----------
document.documentElement.classList.add('js');
addEventListener('scroll', () => $('nav').classList.toggle('scrolled', scrollY > 4), { passive: true });
const io = 'IntersectionObserver' in window ? new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io!.unobserve(e.target); } }), { rootMargin: '0px 0px -40px 0px' }) : null;
function reveal() { document.querySelectorAll('.rv:not(.in)').forEach((el) => io ? io.observe(el) : el.classList.add('in')); }

// ---------- 首页演示动画（示意） ----------
const g = 10, th = Math.atan(0.75), mu1 = 0.25, mu2 = 0.4, L = 3;
const a1 = g * (Math.sin(th) - mu1 * Math.cos(th)), t1 = Math.sqrt(2 * L / a1), v1 = a1 * t1, a2 = mu2 * g, t2 = v1 / a2, T = t1 + t2 + 1.4;
const stateAt = (t: number) => t < t1 ? { ph: 1, s: a1 * t * t / 2, v: a1 * t, a: a1 } : t < t1 + t2 ? { ph: 2, s: L + v1 * (t - t1) - a2 * (t - t1) ** 2 / 2, v: v1 - a2 * (t - t1), a: -a2 } : { ph: 3, s: L + v1 * v1 / (2 * a2), v: 0, a: 0 };
const css = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
function draw(cv: HTMLCanvasElement, t: number) {
  const r = cv.getBoundingClientRect(), dpr = devicePixelRatio || 1; if (!r.width) return;
  if (cv.width !== Math.round(r.width * dpr)) { cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr); }
  const c = cv.getContext('2d')!; c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, r.width, r.height);
  const night = document.documentElement.dataset.theme === 'night', ink = css('--ink'), soft = css('--soft'), vel = css('--green'), acc = css('--red'), gold = css('--gold'), line = css('--line2');
  const W = r.width, H = r.height, totalX = L * Math.cos(th) + v1 * v1 / (2 * a2) + 0.6, sc = Math.min((W * 0.8) / totalX, (H * 0.44) / (L * Math.sin(th) + 0.4));
  const ox = W * 0.1, oy = H * (W < 520 ? 0.54 : 0.64), top = [ox, oy - L * Math.sin(th) * sc], bottom = [ox + L * Math.cos(th) * sc, oy];
  const P = (s: number) => s <= L ? [top[0] + s * Math.cos(th) * sc, top[1] + s * Math.sin(th) * sc] : [bottom[0] + (s - L) * sc, oy];
  c.lineWidth = night ? .9 : 1.2; c.strokeStyle = night ? ink : css('--ink2'); c.globalAlpha = night ? .8 : .9;
  c.beginPath(); c.moveTo(top[0] - 10, top[1] - 10 * Math.tan(th)); c.lineTo(bottom[0], oy); c.lineTo(W - 12, oy); c.stroke(); c.globalAlpha = 1;
  if (!night) { c.strokeStyle = line; for (let x = bottom[0] + 6; x < W - 12; x += 9) { c.beginPath(); c.moveTo(x, oy); c.lineTo(x - 6, oy + 6); c.stroke(); } }
  c.strokeStyle = soft; c.lineWidth = .8; c.beginPath(); c.arc(bottom[0], oy, 30, Math.PI, Math.PI + th, false); c.stroke();
  c.fillStyle = soft; c.font = 'italic 15px KaTeX_Math, Georgia, serif'; c.fillText('θ', bottom[0] - 50, oy - 7);
  const st = stateAt(t % T), p = P(st.s), ang = st.s <= L ? th : 0, bw = 30, bh = 20;
  c.save(); c.translate(p[0], p[1]); c.rotate(ang); c.fillStyle = gold; c.fillRect(-bw / 2, -bh, bw, bh); c.restore();
  const dir = [Math.cos(ang), Math.sin(ang)], nrm = [Math.sin(ang), -Math.cos(ang)], cx = p[0] + nrm[0] * bh / 2, cy = p[1] + nrm[1] * bh / 2;
  const arrow = (x: number, y: number, dx: number, dy: number, col: string, w: number) => { const len = Math.hypot(dx, dy); if (len < 4) return; c.strokeStyle = col; c.fillStyle = col; c.lineWidth = w; c.beginPath(); c.moveTo(x, y); c.lineTo(x + dx, y + dy); c.stroke(); const ux = dx / len, uy = dy / len; c.beginPath(); c.moveTo(x + dx, y + dy); c.lineTo(x + dx - ux * 9 - uy * 4, y + dy - uy * 9 + ux * 4); c.lineTo(x + dx - ux * 9 + uy * 4, y + dy - uy * 9 - ux * 4); c.closePath(); c.fill(); };
  const vl = st.v * 9, al = st.a * 9;
  arrow(cx + dir[0] * bw / 2, cy + dir[1] * bw / 2, dir[0] * vl, dir[1] * vl, vel, 2);
  if (vl > 8) { c.fillStyle = vel; c.font = 'italic 17px KaTeX_Math, Georgia, serif'; c.fillText('v', cx + dir[0] * (bw / 2 + vl) + 4, cy + dir[1] * (bw / 2 + vl) - 8); }
  if (Math.abs(al) > 2) { const ax = cx + nrm[0] * (bh / 2 + 14), ay = cy + nrm[1] * (bh / 2 + 14); arrow(ax, ay, dir[0] * al, dir[1] * al, acc, 1.6); c.fillStyle = acc; c.font = 'italic 17px KaTeX_Math, Georgia, serif'; c.fillText('a', ax + dir[0] * al + (al > 0 ? 4 : -14), ay + dir[1] * al - 6); }
  const rx = W - 18, ry = 26; c.textAlign = 'right';
  ([['t', `${(t % T).toFixed(2)} s`, ink], ['v', `${st.v.toFixed(2)} m/s`, vel], ['a', `${Math.abs(st.a).toFixed(2)} m/s²`, acc]] as const).forEach(([k, val, col], i) => { c.fillStyle = col; c.font = '14px KaTeX_Main, Georgia, serif'; c.fillText(` = ${val}`, rx, ry + i * 21); const w = c.measureText(` = ${val}`).width; c.font = 'italic 15px KaTeX_Math, Georgia, serif'; c.fillText(k, rx - w, ry + i * 21); });
  c.textAlign = 'left'; c.fillStyle = soft; c.font = '13px -apple-system, PingFang SC, sans-serif'; c.fillText(st.ph === 1 ? '沿斜面加速下滑' : st.ph === 2 ? '在水平面上减速' : '停下', 18, 26);
}
const t0 = performance.now();
let qaShown = -1; const still = matchMedia('(prefers-reduced-motion: reduce)');
(function loop() {
  if ($('p-home').classList.contains('on')) {
    // 系统开了“减少动态效果”：停在滑到水平面上的那一刻，不循环
    const t = still.matches ? t1 + t2 / 2 : (performance.now() - t0) / 1000;
    document.querySelectorAll<HTMLCanvasElement>('canvas.demo').forEach((cv) => draw(cv, t));
    const ph = stateAt(t % T).ph, k = ph === 1 ? 0 : ph === 2 ? 1 : 2;   // 已经算出几问
    if (k !== qaShown) { qaShown = k; document.querySelectorAll<HTMLElement>('#demoQa .qa-row').forEach((r, i) => { r.dataset.state = i < k ? 'done' : i === k ? 'now' : ''; }); }
  }
  requestAnimationFrame(loop);
})();

// ---------- 启动 ----------
{ let w: string | null = null; try { w = localStorage.getItem('nanti-put-way'); } catch { /* 无 */ } setWay(w === 'one'); }
void (async () => {
  topics = Object.keys(topicExamples);
  if (LOCAL) try { const c = await api<{ topics: string[]; multi?: boolean }>('config'); topics = c.topics; multiOk = !!c.multi; } catch { /* 服务没开：板块名网页里也有一份 */ }
  const common = ['力学', '带电粒子', '电磁感应', '电路', '热学', '光学']; topics = [...common.filter((t) => topics.includes(t)), ...topics.filter((t) => !common.includes(t))];
  renderTopics(); await refreshSettings(); await route();
})();
