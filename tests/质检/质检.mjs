// 画面自动质检：在无界面 Chrome 里把题库每道题的每一问都放一遍，逐帧量出重叠、出画面、标签跳动、考点画错等问题。
// 用法（先开播放器开发服务器，默认端口 5190，可用 --port 改）：
//   node tests/质检/质检.mjs                 全题库，电脑尺寸
//   node tests/质检/质检.mjs --mobile        手机尺寸
//   node tests/质检/质检.mjs --variants 3    每道题再随机改 3 组数据
//   node tests/质检/质检.mjs --only 5,12     只跑第 5、12 道
//   node tests/质检/质检.mjs --part 1/4      分成 4 份只跑第 1 份（几份可以同时跑，结果各放各的文件夹）
//   node tests/质检/质检.mjs --shots 12      最差的 12 处截图（默认 12）
//   node tests/质检/质检.mjs --ego            用 ego 浏览器代替无界面 Chrome（网络保护 Guard 开着时自动用：Chrome 在保护里起不来）
//   node tests/质检/质检.mjs --files 目录     改查外部 JSON：目录下各子文件夹里的 回复*.json（AI 实测回复），结果放 结果/外部-<目录名>/
// 输出：tests/质检/结果/<尺寸>/报告.md、数据.json、截图/*.png
import { assertCanLaunchBrowser } from '../浏览器守卫.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { writeFileSync, readFileSync, mkdirSync, mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf(k); return i < 0 ? d : process.argv[i + 1]; };
const MOBILE = process.argv.includes('--mobile'), D3 = process.argv.includes('--3d');
const VARIANTS = +arg('--variants', 0), SHOTS = +arg('--shots', 12), ONLY = arg('--only', '')?.split(',').filter(Boolean).map(Number);
const FILES = arg('--files', ''), PART = arg('--part', '')?.split('/').map(Number);
const FRAMES = MOBILE ? 14 : 22, PORT = 9350 + Math.floor(Math.random() * 400);
const SIZE = MOBILE ? { width: 390, height: 844, deviceScaleFactor: 2, mobile: true } : { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false };
const OUT = join(HERE, '结果', FILES ? `外部-${FILES.replace(/\/+$/, '').split('/').pop()}${MOBILE ? '-手机' : ''}` : (MOBILE ? '手机' : '电脑') + (D3 ? '-立体' : '') + (PART?.length === 2 ? `-${PART[0]}份` : '')); rmSync(join(OUT, '截图'), { recursive: true, force: true }); mkdirSync(join(OUT, '截图'), { recursive: true });

// ================= 判断规则 =================
function issue(cat, score, msg, t) { return { cat, score, msg, ...(t !== undefined ? { t } : {}) }; }
function fmt(t) { return Math.abs(t) < .01 && t !== 0 ? t.toExponential(2) : (+t.toFixed(3)).toString(); }
const DESC = {
  文字重叠: '两段文字压在一起（交叠超过小的那段的 30%）',
  文字压物体: '文字盖住物体图标',
  文字压箭头: '箭头穿过文字',
  物体画重叠: '实际分开的两个物体，位置画歪了，画出来叠在一起',
  质点放大后挨在一起: '位置按比例画对了，只是质点图标画得比实物大，会相碰的两个物体接触前后挨在一起（只记录）',
  所求物体出画面: '这一问要看的物体跑到画面外',
  运动物体出画面: '在动的物体超过三成时间在画面外',
  运动看不出: '所求物体实际在动，画面上移动不到 25 像素',
  画面太空: '画面上的内容（按画布像素算）只占画面宽、高的不到 30%',
  标签挤不下: '找不到空位，标签被迫压在别的东西上',
  次要标签被省略: '次要标签找不到空位没画（只记录）',
  标签离箭头远: '箭头的名字离箭头尖超过 45 像素',
  标签跳动: '连续几帧（1/60 s）里标签相对箭头尖跳了 24 像素以上（箭头自己突然换方向的不算；播放器会让标签滑过去，滑得动的不算）',
  考点画错: '要求保持准确的角度、长度，画面上量出来不对',
  考点不在画面: '考点（角度顶点、尺寸线）在画面外',
  考点没画: '这一问标了考点，但画面上没画出来（比如 3D 下）',
  浮层挡住: '网页上的浮层（所求框、读数、事件提示、镜头按钮）盖住物体或文字',
  放大窗挡住: '放大镜小窗盖住了主画面上的物体或文字',
  空白画面: '画面上什么物体都没有',
  报错: '页面或引擎报错',
  画面位置算不出: '有文字或物体的位置是无效值，画面上看不见',
  和答案对不上: '核验没通过',
  改数据后算不出: '随机改数据后引擎算不出（只说明鲁棒性）',
  整题不能演示: '题目走了 unsupported 出口',
  算得太慢: '打开到能播超过 8 秒',
  打开卡死: '40 秒内没打开（页面卡死或一直在算）',
  画得太慢: '画一帧要很久，75 秒内没把这道题的画面查完',
};
function inter(a, b) { const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y); return w > 0 && h > 0 ? w * h : 0; }
function bodyBox(b) { return b.kind === 'board' ? { x: b.x - b.hw, y: b.y - b.hh, w: 2 * b.hw, h: 2 * b.hh } : { x: b.x - b.r, y: b.y - b.r, w: 2 * b.r, h: 2 * b.r }; }
function onScreen(b, f, m = 0) { return b.x >= -m && b.x <= f.w + m && b.y >= -m && b.y <= f.h + m; }
const white = (c) => /^#fff(fff)?$/i.test(c) || c === 'rgb(255, 255, 255)';
function measure(frames, bursts, info) {
  const out = [], worst = new Map();
  const put = (cat, score, msg, t) => { const w = worst.get(cat); if (!w || score > w.score) worst.set(cat, { score, msg, t, n: (w?.n ?? 0) + 1 }); else w.n++; };
  if (!frames.length) return [issue('空白画面', 7, '一帧也没画出来')];
  const is2d = frames[0].mode !== '3d' && frames[0].mode !== 'bench';
  let focusOff = 0, focusN = 0; const offBy = new Map(), path = [];
  for (const f of frames) {
    const W = f.w, H = f.h;
    const texts = (f.texts ?? []).filter((x) => !white(x.color) && !x.rot && x.w > 1);
    if ([...(f.texts ?? []), ...(f.bodies ?? [])].some((x) => x.x === null || x.y === null)) put('画面位置算不出', 8, '有文字或物体的位置是无效值（NaN），画面上看不见', f.t);
    const main = texts.filter((x) => !x.inset), bodies = (f.bodies ?? []).filter((b) => !b.inset);
    // 文字互相重叠（同一段文字拆成几次画的不算：要求两段都比较大、交叠占小的 30% 以上）
    for (let i = 0; i < main.length; i++) for (let j = i + 1; j < main.length; j++) {
      const a = main[i], b = main[j], o = inter(a, b), m = Math.min(a.w * a.h, b.w * b.h);
      if (o > .3 * m && m > 40 && !(/^[+−-]$/.test(a.s) && /^[+−-]$/.test(b.s))) put('文字重叠', 3 + o / m, `“${a.s}”和“${b.s}”压在一起`, f.t);
    }
    // 文字压物体
    // 物体名字拆成主字母和下标分开画（A0 = “A” + “0”，ab = “a” + “b”），这些片段也是物体自己的名字
    const pieces = (id) => { const m = /^([A-Za-z])[_]?(\d{1,2}|[a-z])$/.exec(id); return m ? [id, m[1], m[2]] : [id]; };
    const inside = (x, b) => { const q = bodyBox(b), cx = x.x + x.w / 2, cy = x.y + x.h / 2; return cx >= q.x && cx <= q.x + q.w && cy >= q.y && cy <= q.y + q.h; };
    // 写在别的物体里的名字盖到这个物体上，是两个物体画得挨在一起（另有“物体画重叠”“质点放大后挨在一起”记录），不再重复算文字压物体
    const ownedBy = (x) => bodies.find((o) => pieces(o.id).includes(x.s) && inside(x, o));
    for (const x of main) for (const b of bodies) if (b.kind !== 'board' && onScreen(b, f) && b.r > 3 && !pieces(b.id).includes(x.s) && !ownedBy(x) && !/^[+−-]$/.test(x.s)) { const o = inter(x, bodyBox(b)); /* 物体自己的名字写在物体里、电荷正负号画在粒子上，都是有意的 */  if (o > .35 * x.w * x.h) put('文字压物体', 3 + o / (x.w * x.h), `“${x.s}”盖住了物体 ${b.id}`, f.t); }
    // 箭头穿过文字
    for (const ar of (f.arrows ?? []).filter((a) => !a.inset)) { const L = Math.hypot(ar.x1 - ar.x0, ar.y1 - ar.y0), n = Math.ceil(L / 4);
      for (const x of main) { const box = { x: x.x + 2, y: x.y + 2, w: x.w - 4, h: x.h - 4 }; let hit = 0; for (let s = 2; s < n - 1; s++) { const px = ar.x0 + (ar.x1 - ar.x0) * s / n, py = ar.y0 + (ar.y1 - ar.y0) * s / n; if (px > box.x && px < box.x + box.w && py > box.y && py < box.y + box.h) hit++; } if (hit >= 2) put('文字压箭头', 2 + hit / 4, `箭头穿过“${x.s}”`, f.t); } }
    // 实际分开、画出来叠在一起的物体
    const pts = bodies.filter((b) => b.kind !== 'board' && onScreen(b, f) && b.r > 0);
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
      const a = pts[i], b = pts[j], d = Math.hypot(a.x - b.x, a.y - b.y), real = Math.hypot(a.wx - b.wx, a.wy - b.wy), need = (a.size + b.size) / 2;
      if (!(d < .7 * (a.r + b.r) && real > need * 1.05 + 1e-9 && real > 1e-6 * (Math.abs(a.wx) + Math.abs(a.wy) + 1e-12))) continue;
      // 位置按比例画对了（屏幕距离≈实际距离×比例），叠在一起只因为质点图标画得比实物大：播放器已按“从不相碰的一对”的最近距离限制图标，
      // 剩下的是会相碰、相遇的一对在接触前后挨在一起，只记录。位置本身画歪（如被夹在轨道端点）才算“物体画重叠”。
      if (f.k > 0 && Math.abs(d - real * f.k) <= .1 * real * f.k + 2) { put('质点放大后挨在一起', 1, `${a.id} 和 ${b.id} 实际相距 ${real.toPrecision(3)} m，图标画得比实物大，挨在一起`, f.t); continue; }
      put('物体画重叠', 4 + (1 - d / (a.r + b.r)) * 3, `${a.id} 和 ${b.id} 实际相距 ${real.toPrecision(3)} m，画出来叠在一起`, f.t);
    }
    // 出画面
    if (info.focus) { const b = bodies.find((x) => x.id === info.focus); if (b) { focusN++; const off = !onScreen(b, f, b.kind === 'board' ? b.hw : 0); if (off) { focusOff++; put('所求物体出画面', 6, `所求物体 ${b.id} 在画面外`, f.t); } path.push([b.x, b.y, f.follow]); } }
    for (const b of bodies) if (b.kind !== 'board') { const o = offBy.get(b.id) ?? { off: 0, n: 0, w: [] }; o.n++; if (!onScreen(b, f)) o.off++; o.w.push([b.wx, b.wy, f.t]); offBy.set(b.id, o); }
    // 标签挤不下、被省略、离箭头远
    if (f.forced) put('标签挤不下', 2 + f.forced, `${f.forced} 个标签找不到空位，压在别的东西上${f.forcedNames?.length ? '：' + [...new Set(f.forcedNames)].join('、') : ''}`, f.t);
    if (f.dropped) put('次要标签被省略', .5, `${f.dropped} 个次要标签没地方放，没画`, f.t);
    for (const l of (f.labels ?? []).filter((x) => x.tip && !x.inset)) { const cx = Math.min(Math.max(l.tip[0], l.x), l.x + l.w), cy = Math.min(Math.max(l.tip[1], l.y), l.y + l.h), d = Math.hypot(cx - l.tip[0], cy - l.tip[1]); if (d > 45) put('标签离箭头远', 1 + d / 45, `${l.s ? `“${l.s}”` : "标签"}离箭头尖 ${Math.round(d)} 像素`, f.t); }
    // 考点
    for (const k of f.keep ?? []) {
      if (k.kind === 'angle' && Math.abs(k.screen - k.real) > .5) put('考点画错', 9, `角 ${k.id} 实际 ${k.real.toFixed(1)}°，画面上 ${k.screen.toFixed(1)}°`, f.t);
      if (k.kind === 'length' && Math.abs(k.screen - k.real) > 1e-6 * Math.max(1, k.real)) put('考点画错', 9, `长度 ${k.id} 实际 ${k.real}，画面按 ${k.screen} 画`, f.t);
      if (!onScreen(k, f)) put('考点不在画面', 5, `考点 ${k.id} 在画面外`, f.t);
    }
    // 浮层
    const ui = f.ui ?? {};
    for (const [name, r] of Object.entries(ui)) {
      if (!r || name === 'sceneLoading') continue;
      for (const b of bodies) if (onScreen(b, f) && b.kind !== 'board') { const o = inter(r, bodyBox(b)); if (o > .3 * bodyBox(b).w * bodyBox(b).h) put('浮层挡住', b.id === info.focus ? 6 : 4, `浮层 ${name} 盖住物体 ${b.id}`, f.t); }
      for (const x of main) if (inter(r, x) > .4 * x.w * x.h) put('浮层挡住', 3, `浮层 ${name} 盖住文字“${x.s}”`, f.t);
    }
    if (f.inset) { for (const b of bodies) if (onScreen(b, f) && b.kind !== 'board' && inter(f.inset, bodyBox(b)) > 0) put('放大窗挡住', b.id === info.focus ? 6 : 4, `放大窗盖住物体 ${b.id}`, f.t); for (const x of main) if (inter(f.inset, x) > .3 * x.w * x.h) put('放大窗挡住', 3, `放大窗盖住文字“${x.s}”`, f.t); }
    if (is2d && f.mode === 'bodies' && !bodies.some((b) => onScreen(b, f, b.hw))) put('空白画面', 7, '画面上一个物体都没有', f.t);
  }
  // 在动的物体大部分时间在画面外（取景特意推近看所求物体时，别的物体出画面是允许的）
  for (const [bid, o] of frames.some((f) => f.close) ? [] : offBy) { const moved = o.w.some((p) => Math.hypot(p[0] - o.w[0][0], p[1] - o.w[0][1]) > 1e-9); if (moved && bid !== info.focus && o.off / o.n > .3) put('运动物体出画面', 3 + o.off / o.n * 2, `${bid} 有 ${Math.round(o.off / o.n * 100)}% 的时间在画面外`, o.w[o.w.findIndex((_, i) => true)][2]); }
  // 所求物体在画面上几乎不动
  if (info.focus && path.length > 2 && !path.some((p) => p[2])) { const o = offBy.get(info.focus); const realMove = o ? Math.max(...o.w.map((p) => Math.hypot(p[0] - o.w[0][0], p[1] - o.w[0][1]))) : 0; let px = 0; for (const p of path) px = Math.max(px, Math.hypot(p[0] - path[0][0], p[1] - path[0][1])); // 比同一段里动得最多的物体小三个数量级以上的，是接触压缩一类的数值量，不算在动（例如“恰好不离开墙”的那块）
    const most = Math.max(...[...offBy.values()].map((v) => Math.max(...v.w.map((p) => Math.hypot(p[0] - v.w[0][0], p[1] - v.w[0][1])))));
    if (realMove > Math.max(1e-12, most * 1e-3) && px < 25) put('运动看不出', 4, `${info.focus} 实际移动 ${realMove.toPrecision(3)} m，画面上只动了 ${px.toFixed(0)} 像素`, frames[frames.length - 1].t); }
  // 画面太空：物体和文字的外框占画面的比例
  if (is2d) { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; const W = frames[0].w, H = frames[0].h;
    for (const f of frames) { for (const b of (f.bodies ?? []).filter((b) => !b.inset && onScreen(b, f))) { const q = bodyBox(b); x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x + q.w); y1 = Math.max(y1, q.y + q.h); } for (const x of (f.texts ?? []).filter((x) => !x.inset && x.y < H - 30)) { x0 = Math.min(x0, x.x); y0 = Math.min(y0, x.y); x1 = Math.max(x1, x.x + x.w); y1 = Math.max(y1, x.y + x.h); } }
    for (const f of frames) if (f.ink) { x0 = Math.min(x0, f.ink.x); y0 = Math.min(y0, f.ink.y); x1 = Math.max(x1, f.ink.x + f.ink.w); y1 = Math.max(y1, f.ink.y + f.ink.h); }
    if (x1 > x0) { const fill = Math.max((x1 - x0) / W, (y1 - y0) / H); if (fill < .3) put('画面太空', 3 + (1 - fill / .3) * 2, `内容只占画面宽或高的 ${Math.round(fill * 100)}%`, frames[Math.floor(frames.length / 2)].t); } }
  // 考点没画
  if (info.keep?.length && !frames.some((f) => f.keep?.length)) put('考点没画', 6, `这一问标了 ${info.keep.length} 个考点，画面上没画（${is2d ? '二维' : '三维'}）`, frames[0].t);
  // 标签跳动：连续帧里同一个标签相对箭头尖的位置变化
  for (const b of bursts) for (let i = 1; i < b.length; i++) {
    const prev = new Map((b[i - 1].labels ?? []).filter((l) => l.tip).map((l) => [l.s, l]));
    for (const l of (b[i].labels ?? []).filter((l) => l.tip)) { const p = prev.get(l.s); if (!p) continue; const d = Math.hypot((l.x - l.tip[0]) - (p.x - p.tip[0]), (l.y - l.tip[1]) - (p.y - p.tip[1])); /* 箭头自己换了方向或长度突变（尖端一帧挪了 24 像素以上，如摩擦力反向、弹力由推变拉），名字跟着换边是对的 */ if (Math.hypot(l.tip[0] - p.tip[0], l.tip[1] - p.tip[1]) > 24) continue; if (d > 24) put('标签跳动', 2 + d / 24, `标签“${l.s.split('#')[0].replace(/#?[0-9a-f]{6}$/i, '')}”相对箭头尖跳了 ${Math.round(d)} 像素`, b[i].t); }
  }
  for (const [cat, w] of worst) out.push(issue(cat, w.score, `${w.msg}${w.n > 1 ? `（共 ${w.n} 帧次）` : ''}`, w.t));
  return out;
}

// ================= 随机改数据 =================
function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
/** 每个数值参数乘 0.6–1.6 之间的随机数（g 和整数个数不动），清掉答案和讲解，只看画面 */
function perturb(base, rnd) {
  const P = structuredClone(base), ps = P.params ?? {}; let n = 0;
  for (const [k, v] of Object.entries(ps)) {
    if (k === 'g' || !Array.isArray(v) || typeof v[0] !== 'number' || v[0] === 0) continue;
    if (/个数|次数|匝数|^n$|^N$/.test(`${k}${v[2] ?? ''}`) && Number.isInteger(v[0])) continue;
    v[0] = +(v[0] * (0.6 + rnd())).toPrecision(3); n++;
  }
  if (!n) return null;
  P.samples = undefined; P.solution = undefined; for (const a of P.asks ?? []) a.answer = undefined;
  return P;
}

// ---------- 浏览器 ----------
const prof = mkdtempSync(join(tmpdir(), 'qa-prof-'));
await assertCanLaunchBrowser();
// Guard 给 Claude 套了一层系统沙盒，无界面 Chrome 在里面起不来（它自己的沙盒初始化失败）；这时改由 ego 打开页面，检查逻辑仍在这边跑
const guarded = () => { try { return execFileSync('id', ['-gn'], { encoding: 'utf8' }).trim() === 'appnetguard'; } catch { return false; } };
const EGO = process.argv.includes('--ego') || guarded();
const chrome = EGO ? null : spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${prof}`, `--window-size=${SIZE.width},${SIZE.height}`, '--use-angle=metal', '--enable-gpu', 'about:blank'], { stdio: 'ignore' });
chrome?.on('exit', (c) => { if (!finished) { console.error(`✗ Chrome 意外退出（${c}）。在 Guard 保护里请加 --ego。`); process.exit(4); } });
let finished = false;
const dbg = (...a) => { if (process.env.QA_DEBUG) console.error('[dbg]', ...a); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0; const pend = new Map();
for (let i = 0; i < 80 && !ws && !EGO; i++) { try { const l = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const p = l.find((x) => x.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch {} await sleep(200); }
if (EGO) ws = await egoLink();
dbg('ws', !!ws); if (ws.readyState !== 1) await new Promise((r) => ws.onopen = r); dbg('open');
const onmsg = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } };
ws.onmessage = onmsg;
/**
 * ego 通道：本机起一个只听 127.0.0.1 的小服务，ego 里的一小段脚本来取浏览器指令、执行、把结果送回来。
 * 对外长得和 WebSocket 一样（send / onmessage），下面的代码不用分两套。用户接管 ego 窗口时就停。
 */
async function egoLink() {
  const queue = []; let waiting = null; const link = { readyState: 1, onmessage: null, send: (m) => { queue.push(m); flush(); }, close: () => {} };
  const flush = () => { if (waiting && queue.length) { const r = waiting; waiting = null; r.end(queue.shift()); } };
  const server = createServer((q, r) => { let b = ''; q.on('data', (d) => b += d); q.on('end', () => { if (b && b !== 'null') link.onmessage?.({ data: b }); waiting = r; flush(); }); });
  server.keepAliveTimeout = 0; server.requestTimeout = 0; server.headersTimeout = 0; server.timeout = 0;
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const port = server.address().port;
  const space = `难题画面质检${MOBILE ? "-手机" : ""}${D3 ? "-3d" : ""}${PART?.length === 2 ? `-${PART[0]}份` : ""}`;   // 同时跑的几份各用各的页面，共用会互相换题
  const code = `const list = (await listTaskSpaces()).find((s) => s.name === "${space}"); const task = await taskSpace(list ? list.id : "${space}"); let page = (await task.pages())[0] ?? await task.newPage(); let out = null;
await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
for (;;) { let c; try { c = JSON.parse(await (await fetch("http://127.0.0.1:${port}/", { method: "POST", body: JSON.stringify(out) })).text()); } catch { break; }
  if (c.method === "quit") break;
  try { if (c.method === "fresh") { const old = page; page = await task.newPage(); await page.cdp("Emulation.setFocusEmulationEnabled", { enabled: true }); await Promise.race([old.close().catch(() => {}), new Promise((r) => setTimeout(r, 3000))]); out = { id: c.id, result: {} }; }
    else out = { id: c.id, result: await page.cdp(c.method, c.params, { timeout: 45000 }) }; }
  catch (e) { out = { id: c.id, result: { exceptionDetails: { text: String(e.message).slice(0, 200) } } }; if (/control|inactive|unassigned/i.test(String(e.code ?? e.message))) { console.error("STOP", String(e.message).slice(0, 200)); break; } } }`;
  const kid = spawn('ego-browser', ['nodejs', '-e', code], { stdio: ['ignore', 'inherit', 'inherit'] });
  kid.on('exit', (c) => { if (!finished) { console.error(`✗ ego 通道断了（${c}）`); process.exit(4); } }); kid.on('error', (e) => { console.error(`✗ 叫不起 ego-browser：${e.message}`); process.exit(4); });
  link.quit = () => { queue.push(JSON.stringify({ method: 'quit' })); flush(); setTimeout(() => { server.close(); server.closeAllConnections?.(); }, 800); };
  return link;
}
/** 页面卡死（某道题让渲染进程死循环）时：关掉旧标签，开一个新标签重新连上 */
async function freshPage() {
  if (EGO) { hung = false; deadline = Infinity; for (const r of pend.values()) r({ result: { exceptionDetails: { text: '页面已重开' } } }); pend.clear(); await send('fresh'); await send('Emulation.setDeviceMetricsOverride', SIZE); await send('Page.navigate', { url: `http://localhost:${arg('--port', '5190')}/?qa` }); await waitQa(); return; }
  hung = false; deadline = Infinity;
  try { ws.close(); } catch {} for (const r of pend.values()) r({ result: { exceptionDetails: { text: '页面已重开' } } }); pend.clear();
  const old = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json().catch(() => []);
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  for (const p of old) if (p.type === 'page' && p.id !== t.id) await fetch(`http://127.0.0.1:${PORT}/json/close/${p.id}`).catch(() => {});
  ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => ws.onopen = r); ws.onmessage = onmsg;
  await send('Emulation.setDeviceMetricsOverride', SIZE); if (SIZE.mobile) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Page.navigate', { url: `http://localhost:${arg('--port', '5190')}/?qa` }); await waitQa();
}
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
let hung = false; if (process.env.QA_DEBUG) setInterval(() => dbg('tick', hung, pend.size), 5000).unref();
const ev0 = async (js) => { const r = await send('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text); return r.result?.result?.value; };
/** 每次取值最多等 30 秒：某道题让页面卡死时记下来，这道题后面的帧不再取，查完这道题就换新页面 */
let deadline = Infinity, slow = false;   // 每道题总共最多 75 秒：画一帧要好几秒的题记成“画得太慢”，不拖住全量
const ev = (js) => new Promise((ok, no) => { if (hung) return no(new Error('页面卡住')); if (Date.now() > deadline) { slow = true; return no(new Error('这道题画得太慢（超过 75 秒）')); } const t = setTimeout(() => { hung = true; no(new Error('页面卡住（30 秒没响应）')); }, 30000); ev0(js).then((v) => { clearTimeout(t); ok(v); }, (e) => { clearTimeout(t); no(e); }); });
await send('Emulation.setDeviceMetricsOverride', SIZE);
if (SIZE.mobile) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await send('Page.navigate', { url: `http://localhost:${arg('--port', '5190')}/?qa` });
// 图像卡片变高变矮有 0.2 秒的过渡动画，画布跟着变，正好撞上开头那些画面：质检时关掉，量到的就是学生看到的最终排版
async function waitQa() { for (let i = 0; i < 100; i++) { await sleep(200); try { if (await ev(`!!window.__qa && (document.head.insertAdjacentHTML('beforeend', '<style>.chart-card{transition:none!important}</style>'), true)`)) return; } catch {} } }
await waitQa();
const shot = async (file) => { const box = await ev(`(() => { scrollTo(0, 0); const r = document.getElementById('scene').getBoundingClientRect(); return { x: r.left, y: r.top + scrollY, width: r.width, height: r.height }; })()`); const r = await send('Page.captureScreenshot', { format: 'png', clip: { ...box, scale: 1 }, captureBeyondViewport: true }); writeFileSync(file, Buffer.from(r.result.data, 'base64')); };

// ---------- 留出集：按板块分层，固定种子随机抽三分之一。写规则时不看这些题，只在检验时看 ----------
dbg('qa ready'); const list = await ev('__qa.list()'); dbg('list', list.length);
const splitFile = join(HERE, '留出集.json');
let held;
if (existsSync(splitFile)) held = new Set(JSON.parse(readFileSync(splitFile, 'utf8')).留出);
else {
  const rnd = mulberry(20261109), by = new Map();
  for (const p of list) { if (!by.has(p.topic)) by.set(p.topic, []); by.get(p.topic).push(p.key); }
  held = new Set();
  for (const keys of by.values()) { const a = [...keys].sort(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } a.slice(0, Math.round(a.length / 3)).forEach((k) => held.add(k)); }
  writeFileSync(splitFile, JSON.stringify({ 说明: '画面质检的留出集：找问题、写规则时不看这些题，只在检验规则时看。按板块分层、固定种子随机抽三分之一。', 留出: [...held].sort() }, null, 1));
}

// ---------- 逐题逐问取画面 ----------
const results = [];
// 外部 JSON（--files）：每个子文件夹里的 回复*.json 各算一道题
const extra = [];
if (FILES) {
  const { readdirSync } = await import('node:fs');
  const { extractJson } = await import('../../engine/parse.ts');
  for (const d of readdirSync(FILES).sort()) {
    let fs2 = []; try { fs2 = readdirSync(join(FILES, d)).filter((f) => /^回复.*\.json$/.test(f)).sort(); } catch { continue; }
    for (const f of fs2) { const txt = readFileSync(join(FILES, d, f), 'utf8'); if (!txt.trim()) continue; let P = null; try { P = extractJson(txt); } catch (e) { P = { __bad: String(e.message) }; } extra.push({ key: `${d}/${f}`, title: d, topic: '外部', P }); }
  }
}
const FROM = +arg('--from', 0);
const idx = (FILES ? extra.map((_, i) => i) : ONLY?.length ? ONLY : list.map((_, i) => i)).filter((i, n) => i >= FROM && (PART?.length !== 2 || n % PART[1] === PART[0] - 1));
const t0 = Date.now();
for (const i of idx) {
  const meta = FILES ? extra[i] : list[i];
  const runs = [{ label: '原题', P: FILES ? meta.P : null }];
  if (FILES && meta.P?.__bad) { results.push({ i, key: meta.key, title: meta.title, topic: meta.topic, held: false, run: '原题', asks: [], issues: [issue('报错', 9, `JSON 提取失败：${meta.P.__bad.slice(0, 140)}`)] }); continue; }
  if (VARIANTS) { const base = await ev(`__qa.problem(${i})`); const rnd = mulberry(1000 + i); for (let v = 0; v < VARIANTS; v++) { const P = perturb(base, rnd); if (P) runs.push({ label: `变体${v + 1}`, P }); } }
  for (const run of runs) {
    const rec = { i, key: meta.key, title: meta.title, topic: meta.topic, held: !FILES && held.has(meta.key), run: run.label, asks: [], issues: [] };
    let opened;
    const openJs = run.P ? `__qa.open(${JSON.stringify(run.P)})` : `__qa.open(${i})`;
    // 一道题最多等 40 秒打开；卡住就记下来，重载页面接着查下一道（不让一道题拖住全量）
    const within = (p, ms) => new Promise((ok, no) => { const t = setTimeout(() => no(new Error(`超过 ${ms / 1000} 秒没打开`)), ms); p.then((v) => { clearTimeout(t); ok(v); }, (e) => { clearTimeout(t); no(e); }); });
    deadline = Date.now() + 75000; slow = false; dbg('open', meta.key); try { opened = await within(ev(openJs), 40000); dbg('opened', !!opened); if (!opened) { await waitQa(); opened = await within(ev(openJs), 40000); } if (!opened) throw new Error('页面没有响应'); }
    catch (e) { const errs = await within(ev('__qa.errors.slice(-3)'), 3000).catch(() => null); rec.issues.push(issue('打开卡死', 9, `打开失败：${String(e.message).slice(0, 120)}${errs?.length ? '｜页面报错：' + errs.join(' / ').slice(0, 200) : ''}`)); results.push(rec); process.stdout.write(`${String(i).padStart(2)} ${run.label} ${meta.key}  打开失败\n`); await freshPage(); continue; }
    rec.ms = Math.round(opened.ms);
    if (opened.fail) rec.issues.push(issue(run.P && !FILES ? '改数据后算不出' : '报错', run.P && !FILES ? 3 : 9, opened.fail.slice(0, 160)));
    if (opened.unsupported) rec.issues.push(issue('整题不能演示', 1, opened.unsupported.slice(0, 120)));
    if (rec.ms > 8000) rec.issues.push(issue('算得太慢', 2, `${(rec.ms / 1000).toFixed(1)} s`));
    if (opened.fail || opened.unsupported) { results.push(rec); continue; }
    const askIdx = [...(opened.asks.length > 1 ? [-1] : []), ...opened.asks.map((_, k) => k)];
    for (const k of askIdx) {
      const a = k >= 0 ? opened.asks[k] : { id: '全部' };
      const ar = { k, id: a.id, issues: [] };
      if (a.error) ar.issues.push(issue('报错', 8, `这一问引擎出错：${String(a.error).slice(0, 140)}`));
      if ((!run.P || FILES) && a.ok === false) ar.issues.push(issue('和答案对不上', 6, '模拟结果和答案对不上'));
      let info; dbg('ask', k);
      try { info = await ev(`(async () => { const r = __qa.ask(${k}); await Promise.race([new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))), new Promise((ok) => setTimeout(ok, 120))]); return r; })()`); } catch (e) { ar.issues.push(issue('报错', 8, `选这一问时出错：${String(e.message).slice(0, 140)}`)); rec.asks.push(ar); continue; }
      if (!info) { rec.asks.push(ar); continue; }
      if (D3) { const ok = await ev(`__qa.dim('3d')`); if (!ok) { rec.asks.push(ar); continue; } info.dim = '3d'; }
      ar.info = { w0: info.w0, w1: info.w1, dim: info.dim, focus: info.focus };
      // 均匀取 FRAMES 帧，加上讲解步骤和关键时刻；再在三处各取 8 帧连续画面（按实际播放速度，每帧 1/60 s）量标签跳动
      const span = info.w1 - info.w0, ts = new Set();
      for (let f = 0; f < FRAMES; f++) ts.add(info.w0 + span * f / (FRAMES - 1));
      for (const s of info.steps) if (s >= info.w0 && s <= info.w1) ts.add(s);
      if (info.keyT !== null) ts.add(info.keyT);
      const frames = [];
      const errs0 = (await ev('__qa.errors.length').catch(() => 0)) ?? 0;
      try {
        // 整段按时间从头放到尾，连续画面夹在中间取：标签会记住自己上一帧的位置，跳回前面再量会把“从片尾带回来的位置”算成跳动，学生播放时没有这回事
        const dt = span / 12 / 60, bursts = [[], [], []], starts = [.2, .5, .8].map((c) => info.w0 + span * c);
        // 正好落在连续画面中间的那几帧挪到它后面再取，免得打断
        const order = (t) => { const c = starts.find((c) => t > c && t < c + 7 * dt); return c === undefined ? t : c + 7.01 * dt; };
        const plan = [...[...ts].map((t) => ({ t, b: -1, o: order(t) })), ...starts.flatMap((c, k) => Array.from({ length: 8 }, (_, f) => ({ t: c + f * dt, b: k, f, o: c + f * dt })))].sort((x, y) => x.o - y.o || x.b - y.b);
        // 连续画面按真实播放画（标签会滑动）；其余的相当于拖到那一刻，标签直接到位
        let fi = 0; for (const { t, b, f } of plan) { const fr = await ev(`__qa.seek(${t}${f > 0 && span > 0 ? ', 1 / 60' : ''})`); if (!fr) continue; if (b >= 0) bursts[b].push(fr); else { if (fi++ % 4 === 0) fr.ink = await ev('__qa.ink()'); frames.push(fr); } }
        dbg('measure', frames.length); ar.issues.push(...measure(frames, bursts, info)); dbg('measured');
      } catch (e) { ar.issues.push(issue('报错', 8, `播放时出错：${String(e.message).slice(0, 140)}`)); }
      const errs = await ev(`__qa.errors.slice(${errs0})`).catch(() => null);
      if (errs?.length) ar.issues.push(issue('报错', 8, `页面报错：${errs[0].slice(0, 140)}`));
      rec.asks.push(ar);
    }
    deadline = Infinity;
    if (hung) { rec.issues.push(issue('打开卡死', 9, '播放时页面卡死（30 秒没响应）')); hung = false; await freshPage(); }
    else if (slow) { rec.issues.push(issue('画得太慢', 7, '逐帧画面太慢，75 秒内没查完（学生那边会很卡）')); await freshPage(); }
    results.push(rec);
    const n = rec.issues.length + rec.asks.reduce((s, a) => s + a.issues.length, 0);
    process.stdout.write(`${String(i).padStart(2)} ${run.label} ${meta.key}  ${n ? `${n} 处` : '无问题'}  ${((Date.now() - t0) / 1000).toFixed(0)}s\n`);
  }
}

// ---------- 截图：每类问题挑最严重的几处 ----------
const flat = results.flatMap((r) => [...r.issues.map((x) => ({ r, a: null, x })), ...r.asks.flatMap((a) => a.issues.map((x) => ({ r, a, x })))]);
const picks = [], seen = new Set();
for (const cat of [...new Set(flat.map((f) => f.x.cat))]) {
  const c = flat.filter((f) => f.x.cat === cat && f.a && f.x.t !== undefined && f.r.run === '原题' && !f.r.held).sort((p, q) => q.x.score - p.x.score);
  for (const f of c.slice(0, Math.max(1, Math.round(SHOTS / 6)))) { const key = `${f.r.i}|${f.a.k}`; if (!seen.has(key + cat)) { seen.add(key + cat); picks.push(f); } }
}
for (const [n, f] of picks.slice(0, SHOTS).entries()) {
  try {
    await ev(FILES ? `__qa.open(${JSON.stringify(extra[f.r.i].P)})` : `__qa.open(${f.r.i})`);   // 外部 JSON 按内容重开，不能按题库序号
    await ev(`__qa.ask(${f.a.k})`); await ev(`__qa.seek(${f.x.t})`); await sleep(60);
    const file = `${String(n + 1).padStart(2, '0')}-${f.x.cat}-${f.r.key}-${f.a.id}.png`.replace(/[\/\\:]/g, '_');
    await shot(join(OUT, '截图', file)); f.x.shot = file;
  } catch {}
}

finished = true; ws.quit?.(); ws.close(); chrome?.kill(); try { rmSync(prof, { recursive: true, force: true }); } catch {}

// ---------- 报告 ----------
writeFileSync(join(OUT, '数据.json'), JSON.stringify({ size: SIZE, variants: VARIANTS, when: new Date().toISOString(), results }, null, 1));
const cats = [...new Set(flat.map((f) => f.x.cat))].sort((a, b) => flat.filter((f) => f.x.cat === b).length - flat.filter((f) => f.x.cat === a).length);
const asksOf = (filter) => results.filter(filter).reduce((s, r) => s + Math.max(1, r.asks.length), 0);
const cnt = (cat, filter) => new Set(flat.filter((f) => f.x.cat === cat && filter(f.r)).map((f) => `${f.r.i}|${f.r.run}|${f.a?.k ?? 'p'}`)).size;
const dev = (r) => !r.held && r.run === '原题', hold = (r) => r.held && r.run === '原题', vari = (r) => r.run !== '原题';
let md = `# 画面质检报告（${MOBILE ? '手机 390×844' : '电脑 1440×900'}）\n\n生成时间：${new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Singapore' })}（新加坡时间）。题 ${idx.length} 道${VARIANTS ? `，每道另加 ${VARIANTS} 组随机改数据` : ''}。\n\n`;
md += `“问”= 题里的一个小问（多问题另算一个“全部”）。开发集 ${asksOf(dev)} 问，留出集 ${asksOf(hold)} 问${VARIANTS ? `，变体 ${asksOf(vari)} 问` : ''}。\n\n| 问题类型 | 开发集 | 留出集 |${VARIANTS ? ' 变体 |' : ''} 说明 |\n|---|---|---|${VARIANTS ? '---|' : ''}---|\n`;
for (const c of cats) md += `| ${c} | ${cnt(c, dev)} | ${cnt(c, hold)} |${VARIANTS ? ` ${cnt(c, vari)} |` : ''} ${DESC[c] ?? ''} |\n`;
md += `\n## 每道题\n\n`;
for (const r of results) {
  const all = [...r.issues.map((x) => ['', x]), ...r.asks.flatMap((a) => a.issues.map((x) => [a.id, x]))];
  if (!all.length) continue;
  md += `### ${r.held ? '［留出］' : ''}${r.key}${r.run !== '原题' ? ` · ${r.run}` : ''}\n\n`;
  for (const [aid, x] of all) md += `- ${aid ? `(${aid}) ` : ''}**${x.cat}**：${x.msg}${x.t !== undefined ? `（t=${fmt(x.t)}）` : ''}${x.shot ? ` → 截图/${x.shot}` : ''}\n`;
  md += '\n';
}
writeFileSync(join(OUT, '报告.md'), md);
console.log(`\n完成，用时 ${((Date.now() - t0) / 1000).toFixed(0)} s。报告：${join(OUT, '报告.md')}`);
for (const c of cats) console.log(`${c.padEnd(10)} 开发 ${cnt(c, dev)}  留出 ${cnt(c, hold)}${VARIANTS ? `  变体 ${cnt(c, vari)}` : ''}`);

