// 二维舞台：画成试卷插图的样子，只是它会动。只消费几何、采样和事件。
import { rollAt } from './roll.ts';
import type { SimResult, Snapshot, GeoSurface, V2, BodySnap } from '../engine/sim.ts';
import type { NuclidePart, Prim } from '../engine/labs/common.ts';
import { arrowScale, flatIconRadius, forceGlyphs, forceMax, readableFont, groupDenseForces, mergeEqualResultant, layoutForceLines, MEANING, type ForceGlyph } from './visual-rules.ts';
import { placeLabel, placeStableLabel, overlaps } from './label-layout.ts';
import { sampleAt } from './timeline.ts';
import { theme, themeCanvas, mapColor, keepColor } from './theme.ts';
import { nucleons } from './nucleus.ts';
import { COLORS, fitFrame, bodyPose, hostBox, offsetOf, springEnds, supportPlan, surfacePoints, type Frame, type Supports } from './geometry.ts';

const PAPER_HALO = '#fffaf0e0';
const INK = '#1a262a', SOFT = '#7c8680', PAPER = '#f6f2e8', DOT = '#e0d9c8', BASE = '#e7e0cf', WOOD = '#e4cfa4', VEL = '#1c5fc4', FORCE = '#c9711a';
const ACC = '#c8901b';   // 加速度：琥珀色（速度青、力珊瑚、加速度琥珀，三种量一眼分开）
const MATH = '"Times New Roman", "Songti SC", serif', CJK = '"PingFang SC", "Microsoft YaHei", sans-serif';
type Flag = 'velocity' | 'force' | 'trail' | 'inset';
/** 暗夜（Manim 风）画法：平涂、标签不加底框、几何标注、加速度箭头 */
const manim = () => theme.style === 'manim';

/** 截题库缩略图时（地址带 ?thumb）：只画物体，四周少留白 */
const THUMB = typeof location !== 'undefined' && /[?&]thumb\b/.test(location.search);
/** 画圆、圆弧时半径偶尔算成负数或 NaN（缩放到极小、数据边界情况），浏览器会直接抛错让整帧画不出来；这里统一按 0 处理 */
function guardArc(g: CanvasRenderingContext2D): CanvasRenderingContext2D {
  const arc = g.arc.bind(g), ellipse = g.ellipse.bind(g);
  g.arc = (x, y, r, a0, a1, ccw) => arc(x, y, r > 0 ? r : 0, a0, a1, ccw);
  g.ellipse = (x, y, rx, ry, rot, a0, a1, ccw) => ellipse(x, y, rx > 0 ? rx : 0, ry > 0 ? ry : 0, rot, a0, a1, ccw);
  // 坐标算成天文数字（比例尺退化、力为无穷大）时，画虚线会让浏览器在内部算上很久、页面卡死：坐标限制在画布外 10 万像素以内，NaN 跳过
  const c = (v: number) => (v > 1e5 ? 1e5 : v < -1e5 ? -1e5 : v), moveTo = g.moveTo.bind(g), lineTo = g.lineTo.bind(g), quad = g.quadraticCurveTo.bind(g), bez = g.bezierCurveTo.bind(g);
  g.moveTo = (x, y) => { if (Number.isFinite(x + y)) moveTo(c(x), c(y)); };
  g.lineTo = (x, y) => { if (Number.isFinite(x + y)) lineTo(c(x), c(y)); };
  g.quadraticCurveTo = (a, b, x, y) => { if (Number.isFinite(a + b + x + y)) quad(c(a), c(b), c(x), c(y)); };
  g.bezierCurveTo = (a, b, d, e, x, y) => { if (Number.isFinite(a + b + d + e + x + y)) bez(c(a), c(b), c(d), c(e), c(x), c(y)); };
  return g;
}
export class Scene2D {
  readonly canvas = document.createElement('canvas');
  private g = guardArc(this.canvas.getContext('2d')!);
  private sim?: SimResult; private f!: Frame; private snap?: Snapshot;
  private flags: Record<Flag, boolean> = { velocity: true, force: false, trail: true, inset: false };
  private w = 0; private h = 0; private k = 1; private ky = 1; private ox = 0; private oy = 0; private w0 = 0; private w1 = 1;
  private vmax = 1; private focusId: string | null = null; private f0!: Frame; private lastK = 0; private over: { forces: string[]; spans: string[]; gap?: [string, string]; label?: string; from: number } = { forces: [], spans: [], from: 0 }; private fmax = 1; private snaps: Snapshot[] = []; private pointNames = new Set<string>(); private supports: Supports | null = null; symbolsOnly = false; private ghosts: { t: number; c: V2; size: number; color: string; ball: boolean }[] = []; private paths: { color: string; pts: number[][] }[] = [];

  /** 跟随镜头：小容器（带两端挡板、里面有物体的木板）相对整段运动很小时，镜头推近跟着它走，碰撞前后推近、长途飞行时拉远 */
  private follow: { id: string; riders: Set<string>; ev: number[]; hold: number; tau: number; along: number; kF: number; box: { x0: number; x1: number; y0: number; y1: number } | null } | null = null; private kG = 1;
  /** 学生自己缩放、拖动后的镜头；null 表示用自动取景。overview：不跟随，看这一问的全景 */
  private manual: { k: number; ox: number; oy: number } | null = null; private overview = false; private followPlan: Scene2D['follow'] = null;
  constructor(private element: HTMLElement) {
    this.canvas.className = 'scene2d'; element.prepend(this.canvas); themeCanvas(this.g);
    this.qaOn = typeof location !== 'undefined' && /[?&]qa\b/.test(location.search); this.hookText();
  }
  /** 质检记录（只在网址带 ?qa 时打开）：每帧记下画了哪些字、物体、箭头，交给 tests/质检 的脚本判断有没有重叠、出画面等 */
  qa: QaFrame | null = null; private qaOn = false; private qaInset = false; private qaAnchor: [number, number] = [0, 0];
  /** 角标（v 右下角的物体名）故意用小字，不受最小字号限制 */
  private small = false;
  private hookText() {
    const g = this.g, raw = g.fillText.bind(g);
    g.fillText = (text: string, x: number, y: number, mw?: number) => {
      if (THUMB && text.trim().length > 1) return;
      g.save(); if (!this.small) g.font = readableFont(g.font);
      if (this.sim?.board || /^#(?:fff|ffffff)$/i.test(String(g.fillStyle))) g.fillStyle = INK;
      g.lineJoin = 'round'; g.lineWidth = 2; g.strokeStyle = PAPER; g.strokeText(text, x, y);
      const f = this.qa; if (this.qaOn && f && text.trim()) {
        const m = g.getTransform(), d = Math.min(devicePixelRatio || 1, 2), w = g.measureText(text).width, size = +(/(\d+(?:\.\d+)?)px/.exec(g.font)?.[1] ?? 13);
        const al = g.textAlign, x0 = al === 'center' ? x - w / 2 : al === 'right' || al === 'end' ? x - w : x;
        const X = (m.a * x0 + m.c * y + m.e) / d, Y = (m.b * x0 + m.d * y + m.f) / d, rot = Math.abs(m.b) > 1e-6;
        f.texts.push({ s: text, x: X, y: Y - size * .8, w: w * m.a / d, h: size, color: String(g.fillStyle), inset: this.qaInset, rot, outline: mapColor(PAPER), outlineWidth: 2, font: g.font });
      }
      mw === undefined ? raw(text, x, y) : raw(text, x, y, mw); g.restore();
    };
  }
  /** 以屏幕上 (x, y) 为中心缩放 */
  zoomBy(f: number, x = this.w / 2, y = this.h / 2) {
    if (!this.sim || this.sim.board?.flat) return;
    const m = this.manual ?? { k: this.k, ox: this.ox, oy: this.oy }, k = Math.min(Math.max(m.k * f, this.autoK * .2), this.autoK * 40), r = k / m.k;
    this.manual = { k, ox: x - (x - m.ox) * r, oy: y - (y - m.oy) * r }; this.resize(k);
  }
  panBy(dx: number, dy: number) { if (!this.sim || this.sim.board?.flat) return; const m = this.manual ?? { k: this.k, ox: this.ox, oy: this.oy }; this.manual = { ...m, ox: m.ox + dx, oy: m.oy + dy }; }
  /** 回到自动取景（有跟随就跟随） */
  resetView() { this.manual = null; this.lastK = 0; if (this.overview) this.setOverview(false); }
  /** 全景：不推近跟随，整段运动一起看 */
  setOverview(on: boolean) { this.overview = on; this.manual = null; this.lastK = 0; this.follow = on ? null : this.followPlan; this.f = this.follow ? this.followF! : this.f0; this.bcache = null; this.makeGhosts(); }
  get camState() { return { manual: !!this.manual, canFollow: !!this.followPlan || !!this.close?.box, overview: this.overview }; }
  private autoK = 1; private followF: Frame | null = null; private gapMin = Infinity;
  /** 图标半径上限（像素）：保证相邻质点之间留出间隙 */
  private capPx(k: number) { return Math.max(5, this.gapMin * k * .36); }
  /** 画出来的物体大小：真实尺寸放大到至少看得清，太大的按真实尺寸 */
  private resize(k: number) { if (this.follow) return; const r = this.iconRadius(k); this.f = { ...this.f0, body: r * 2 / k, thick: Math.min(this.f0.thick, 12 / k) }; this.makeGhosts(); }
  prepare(sim: SimResult, w0: number, w1: number) {
    this.manual = null; this.overview = false; this.followPlan = null; this.followF = null; this.close = null; this.settling = true;
    this.sim = sim; this.w0 = w0; this.w1 = w1; this.f = this.f0 = fitFrame(sim, w0, w1); this.lastK = 0; this.bcache = null; this.tubeCache = undefined; this.riddenCache.clear(); this.lastSpot.clear(); this.slides.clear(); this.lineOrder.clear();
    const snaps = sim.samples.filter((s) => s.t >= w0 && s.t <= w1);
    // 速度箭头长度按 v/vmax 定；拖到采样点之间时（脚本动画折线位置的求导）瞬时速度可能远超 vmax，箭头长度比例最多取 1.5
    this.vmax = Math.max(1e-6, ...snaps.flatMap((s) => Object.values(s.bodies).map((b) => Math.hypot(b.vx, b.vy))));
    this.fmax = forceMax(sim, w0, w1, (id) => this.isAnchor(id)); this.fmaxKey = '';
    // 频闪残影的位置只算一次，播放时按时间取用
    this.snaps = snaps;
    // 同一支撑面上相邻质点的最小间距：画大的图标不能把间隙盖住（间距、先后、是否相碰常是考点）
    // 有真实长度的物块也算：画大的示意图标同样不能盖住它们之间的间隙；图标不小于真实大小，所以真实大小本身不会互相压住
    // 不在支撑面上的质点（抛体、平面上运动的小球、带电粒子）两两也算：两个都悬空（on 都为空）时同样按最近距离限制图标大小
    this.gapMin = Infinity; const s0 = snaps[0] ?? sim.start, pts = sim.geo.bodies.filter((q) => q.kind !== 'board' && s0.bodies[q.id]);
    // 取整段里的最近距离（弹簧压缩、追近时间隙会变小）；会碰上、贴在一起的一对仍按开始时的距离，免得图标被压到看不见
    const st = Math.max(1, Math.floor(snaps.length / 200));
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
      const A = pts[i], B = pts[j], a = s0.bodies[A.id], b = s0.bodies[B.id]; if (a.on !== b.on) continue;
      const d0 = Math.hypot(a.x - b.x, a.y - b.y); let dm = d0;
      for (let k = 0; k < snaps.length; k += st) { const p = snaps[k].bodies[A.id], q = snaps[k].bodies[B.id]; if (p && q && p.on === q.on) dm = Math.min(dm, Math.hypot(p.x - q.x, p.y - q.y)); }
      const d = dm - ((A.L || 0) + (B.L || 0)) / 2 > 1e-6 * Math.max(1, d0) ? dm : d0; if (d > 1e-9) this.gapMin = Math.min(this.gapMin, d);
    }
    this.makeGhosts();
    const ground = sim.geo.surfaces.find((q) => q.kind === 'ground');
    this.supports = ground ? supportPlan(sim, { ...this.f, thick: 0 }, ground.y!) : null;
    this.follow = null; this.snap = undefined;
    for (let i = 0; i < 4; i++) { const k = this.k; this.fit(); if (Math.abs(this.k - k) < this.k * .01) break; }
    this.setupFollow();
    this.settling = false; this.fit();
    // 加速度箭头的比例：这一问里各物体加速度的最大值（相邻采样的速度差估计，直线段用引擎值）
    this.amax = 1e-9; for (let i = 1; i < snaps.length - 1; i++) { const p = snaps[i - 1], q = snaps[i + 1], dt = q.t - p.t; if (!(dt > 0)) continue; for (const id of Object.keys(q.bodies)) { const a = p.bodies[id], b = q.bodies[id]; if (a && b && a.on === b.on) this.amax = Math.max(this.amax, Math.hypot(b.vx - a.vx, b.vy - a.vy) / dt); } }
    this.readCorner = 'right';
  }
  private amax = 1;
  /** 右上角读数：题目给的量（灰色）由播放器传进来；随时间变化的 t、v、a 在这里读 */
  private given: { sym: string; text: string }[] = [];
  setGiven(list: { sym: string; text: string }[]) { this.given = list; }
  private readCorner: 'right' | 'left' = 'right';
  /** 加速度：直线段用引擎值，其余用相邻采样估计 */
  private accelOf(id: string, s: Snapshot): V2 | null { const b = s.bodies[id]; if (!b) return null; const a = force(this.sim!, id, b, s); return a && Number.isFinite(a[0]) && Number.isFinite(a[1]) ? a : null; }
  /** 读数针对谁：所求物体；没有就取第一个会动的小物体 */
  private readBody(s: Snapshot) { const bs = this.sim!.geo.bodies; if (this.focusId && s.bodies[this.focusId]) return this.focusId; return (bs.find((q) => q.kind !== 'board' && s.bodies[q.id] && Math.hypot(s.bodies[q.id].vx, s.bodies[q.id].vy) > 1e-9) ?? bs.find((q) => q.kind !== 'board' && s.bodies[q.id]))?.id ?? null; }
  /** 角落读数（两套主题都有）：等号对齐，给定量灰色，速度、加速度用各自的颜色；挑一个不压住物体和轨道的角 */
  private readoutArt(s: Snapshot) {
    const sim = this.sim!; if (sim.board || sim.circuit || sim.script || this.symbolsOnly || this.w < 420) return;
    const id = this.readBody(s), b = id ? s.bodies[id] : null, rows: { sym: string; text: string; color: string }[] = this.given.map((r) => ({ ...r, color: SOFT }));
    if (id && b) {
      const sub = sim.geo.bodies.length > 1 && id.length <= 6 ? id : '', v = Math.hypot(b.vx, b.vy), a = this.accelOf(id, s);
      rows.push({ sym: sub ? `v_${sub}` : 'v', text: `${v.toFixed(2)} m/s`, color: VEL });
      if (a) rows.push({ sym: sub ? `a_${sub}` : 'a', text: `${Math.hypot(a[0], a[1]).toFixed(2)} m/s²`, color: ACC });
    }
    rows.push({ sym: 't', text: `${s.t.toFixed(2)} s`, color: INK });
    // 左边一列留够：符号 + 角标里最宽的那个；角标按实际画出来的字号量，名字再长也不压到数字
    const g = this.g, lh = 22, SUB = `500 11px ${CJK}`, symOf = (r: { sym: string }) => { const k = r.sym.indexOf('_'); return k < 0 ? [r.sym, ''] : [r.sym.slice(0, k), r.sym.slice(k + 1)]; };
    const subFont = (t: string) => /[\u4e00-\u9fff]/.test(t) ? SUB : `500 12px ${MATH}`;
    const symW = Math.max(26, ...rows.map((r) => { const [a, b2] = symOf(r); g.font = `italic 600 15px ${MATH}`; let w = g.measureText(a).width; if (b2) { g.font = subFont(b2); w += g.measureText(b2).width + 2; } return w; })) + 2;
    g.font = `500 14px ${MATH}`; const valW = Math.max(...rows.map((r) => g.measureText('= ' + r.text).width)), W = symW + 6 + valW, H = rows.length * lh + 4;
    const rectAt = (side: 'right' | 'left') => ({ x: side === 'right' ? this.w - W - 16 : 16, y: 12, w: W, h: H });
    const busy = (r: { x: number; y: number; w: number; h: number }) => sim.geo.bodies.some((q) => { const c = this.screenOf(q.id); if (!c || !s.bodies[q.id]) return false; const rr = q.kind === 'board' ? 20 : this.radiusOf(q.id, s) + 6; return c[0] + rr > r.x && c[0] - rr < r.x + r.w && c[1] + rr > r.y && c[1] - rr < r.y + r.h; }) || this.reserved.some((o) => o.x < r.x + r.w && o.x + o.w > r.x && o.y < r.y + r.h && o.y + o.h > r.y);
    if (busy(rectAt(this.readCorner)) && !busy(rectAt(this.readCorner === 'right' ? 'left' : 'right'))) this.readCorner = this.readCorner === 'right' ? 'left' : 'right';
    const R = rectAt(this.readCorner); this.taken.push({ x: R.x - 4, y: R.y - 4, w: R.w + 8, h: R.h + 8 });
    if (!manim()) { g.save(); g.shadowColor = 'rgba(31,35,38,.08)'; g.shadowBlur = 12; g.shadowOffsetY = 2; g.fillStyle = '#ffffffeb'; g.beginPath(); g.roundRect(R.x - 10, R.y - 5, R.w + 20, R.h + 8, 10); g.fill(); g.restore(); g.strokeStyle = 'rgba(31,35,38,.08)'; g.lineWidth = 1; g.stroke(); }
    else { g.fillStyle = keepColor('rgba(13,13,14,.88)'); g.beginPath(); g.roundRect(R.x - 10, R.y - 5, R.w + 20, R.h + 8, 10); g.fill(); g.strokeStyle = keepColor('rgba(255,255,255,.08)'); g.lineWidth = 1; g.stroke(); }   // 暗夜：同样垫一块底，轨道线不从读数中间穿过
    rows.forEach((r, i) => {
      const y = R.y + 16 + i * lh, [sym, sub] = symOf(r), ex = R.x + symW;
      g.fillStyle = r.color; g.textAlign = 'right';
      if (sub) { g.font = subFont(sub); const ws = g.measureText(sub).width; this.small = true; g.fillText(sub, ex, y + 4.5); this.small = false; g.font = `italic 600 15px ${MATH}`; g.fillText(sym, ex - ws - 2, y); }
      else { g.font = `italic 600 15px ${MATH}`; g.fillText(sym, ex, y); }
      g.font = `500 14px ${MATH}`; g.textAlign = 'left'; g.fillText('= ' + r.text, ex + 6, y);
    });
  }
  /** 暗夜：几何标注——圆弧轨道和摆的圆心、半径虚线、和竖直方向的夹角 θ；斜面底角 */
  private geomArt(s: Snapshot) {
    if (!manim()) return; const sim = this.sim!, g = this.g;
    const slopes = sim.geo.surfaces.filter((q) => q.kind === 'seg' && !q.host && q.belt === undefined && q.rails === undefined && !this.guide(q) && (() => { const a = Math.abs(Math.atan2(q.p1![1] - q.p0![1], q.p1![0] - q.p0![0])) % Math.PI, d = Math.min(a, Math.PI - a); return d > .09 && d < 1.48; })());
    for (const q of slopes) {   // 斜面：在低的那一端画一段水平虚线和角度弧
      const lo = q.p0![1] <= q.p1![1] ? q.p0! : q.p1!, hi = lo === q.p0 ? q.p1! : q.p0!, x = this.px(lo[0]), y = this.py(lo[1]); if (!this.onScreen(x, y)) continue;
      const dir = Math.sign(hi[0] - lo[0]) || 1, ang = Math.atan2(hi[1] - lo[1], Math.abs(hi[0] - lo[0])), r = 30, deg = ang * 180 / Math.PI;
      g.strokeStyle = SOFT; g.lineWidth = 1; g.setLineDash([3, 4]); g.beginPath(); g.moveTo(x, y); g.lineTo(x + dir * 54, y); g.stroke(); g.setLineDash([]);
      g.strokeStyle = INK; g.beginPath(); if (dir > 0) g.arc(x, y, r, -ang, 0); else g.arc(x, y, r, Math.PI, Math.PI + ang); g.stroke();
      const lab = slopes.length === 1 ? 'θ' : `${Math.round(deg)}°`, mx = x + dir * (r + 12) * Math.cos(ang / 2), my = y - (r + 12) * Math.sin(ang / 2) + 5;
      g.font = slopes.length === 1 ? `italic 15px ${MATH}` : `14px ${MATH}`; g.fillStyle = INK; g.textAlign = 'center'; g.fillText(lab, mx, my); this.taken.push({ x: mx - 10, y: my - 14, w: 20, h: 18 });
    }
    for (const q of sim.geo.surfaces) {   // 圆弧和摆：物体在上面时画圆心、半径虚线、角度
      if (q.kind !== 'arc' && !q.tether) continue; if (!q.c) continue;
      const rider = sim.geo.bodies.find((b) => s.bodies[b.id]?.on === q.id); if (!rider) continue;
      const o = offsetOf(q, s), c: V2 = [q.c[0] + o[0], q.c[1] + o[1]], cx = this.px(c[0]), cy = this.py(c[1]), p = this.screenOf(rider.id); if (!p || !this.onScreen(cx, cy)) continue;
      if (!q.tether) { g.fillStyle = INK; g.beginPath(); g.arc(cx, cy, 2.6, 0, 7); g.fill(); g.strokeStyle = SOFT; g.lineWidth = 1; g.setLineDash([3, 4]); g.beginPath(); g.moveTo(cx, cy); g.lineTo(p[0], p[1]); g.stroke(); g.setLineDash([]); g.font = `italic 15px ${MATH}`; g.fillStyle = INK; g.textAlign = 'left'; g.fillText('O', cx + 6, cy - 6); this.taken.push({ x: cx - 4, y: cy - 20, w: 22, h: 24 }); }
      const ra = Math.atan2(p[1] - cy, p[0] - cx), down = Math.PI / 2, diff = Math.atan2(Math.sin(ra - down), Math.cos(ra - down)); if (Math.abs(diff) < .05 || Math.abs(diff) > 2.6) continue;
      const vy = Math.sign(p[1] - cy) || 1, ref = vy > 0 ? down : -down, d2 = Math.atan2(Math.sin(ra - ref), Math.cos(ra - ref)), r = Math.min(34, Math.hypot(p[0] - cx, p[1] - cy) * .45);
      g.strokeStyle = SOFT; g.lineWidth = 1; g.setLineDash([3, 4]); g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx, cy + vy * Math.min(Math.hypot(p[0] - cx, p[1] - cy), 80)); g.stroke(); g.setLineDash([]);
      g.strokeStyle = INK; g.beginPath(); g.arc(cx, cy, r, Math.min(ref, ref + d2), Math.max(ref, ref + d2)); g.stroke();
      const mid = ref + d2 / 2, tx = cx + Math.cos(mid) * (r + 12), ty = cy + Math.sin(mid) * (r + 12) + 5; g.font = `italic 15px ${MATH}`; g.fillStyle = INK; g.textAlign = 'center'; g.fillText('θ', tx, ty); this.taken.push({ x: tx - 8, y: ty - 14, w: 16, h: 18 });
    }
  }
  /** 暗夜：加速度箭头（珊瑚色），从物体上方画出，标 a = … m/s² */
  private accelArrow(id: string, s: Snapshot) {
    if (!manim() || !this.flags.velocity || this.over.forces.includes(id) || id !== this.readBody(s)) return; const q = this.sim!.geo.bodies.find((b) => b.id === id); if (!q || q.kind === 'board') return;
    const a = this.accelOf(id, s), p = this.screenOf(id); if (!a || !p) return; const m = Math.hypot(a[0], a[1]); if (m < this.amax * .02) return;
    const r = this.radiusOf(id, s), L = (18 + m / this.amax * 56) * this.arrowK, ux = a[0] / m, uy = -a[1] / m, b = s.bodies[id], v = Math.hypot(b.vx, b.vy), mate = this.together(id, s);
    const sub = mate ? '_共' : this.sim!.geo.bodies.length > 1 && id.length <= 2 ? `_${id}` : '', lab = this.compact ? `a${sub}` : `a${sub} = ${m.toFixed(2)} m/s²`;
    // 和速度明显不同向（圆周、抛体）：从物体边缘沿加速度方向画出去，不和速度箭头挤在一起；同向时还是画在物体上方
    if (v > this.vmax * .01 && Math.abs((b.vx * a[0] + b.vy * a[1]) / (v * m)) < .7) { const c = mate ? mate.c : p, rr = (mate ? mate.r : r) + 3; this.arrow(c[0] + ux * rr, c[1] + uy * rr, ux * L, uy * L, ACC, lab, 1, false, 2); return; }
    const sx = p[0], sy = p[1] - r - 16;
    this.arrow(sx - ux * L / 2, sy - uy * L / 2, ux * L, uy * L, ACC, lab, 1, false, 2);
  }
  /** 本问的几何外框，不依赖画布高度或像素比例。 */
  get contentRatio() { const c = this.f0?.content; return c ? (c.x1 - c.x0) / Math.max(c.y1 - c.y0, 1e-30) : 1; }
  private iconRadius(k: number) { const flat=this.contentRatio>3.2; return Math.min(Math.max(this.f0.body*k/2,flat?flatIconRadius(this.h):12),flat?28:19,this.capPx(k)); }
  private isContainer(id: string | null | undefined) { const q = id ? this.sim!.geo.bodies.find((b) => b.id === id) : undefined; return !!q && q.kind === 'board' && q.walls?.left !== undefined && q.walls?.right !== undefined; }
  /**
   * 跟随镜头（通用规则）：带着别的物体走的木板、可动轨道、容器，在整段运动的取景里画得太小（看不清上面发生什么）时，
   * 镜头推近跟着它走：离和它有关的事件近时推近，长途运动时拉远。取最大的那个。
   */
  private setupFollow() {
    const sim = this.sim!; if (sim.board || sim.circuit || sim.script || !this.w) return;
    const hostOf = (on: string | null | undefined) => on ? sim.geo.surfaces.find((s) => s.id === on)?.host ?? on : null;
    let best: { q: SimResult['geo']['bodies'][number]; riders: Set<string>; ext: number; box: ReturnType<typeof hostBox>; avail: number } | null = null;
    for (const q of sim.geo.bodies) {
      if (q.kind !== 'board' || q.look) continue;
      const riders = new Set(sim.geo.bodies.filter((r) => r.id !== q.id && this.snaps.some((p) => hostOf(p.bodies[r.id]?.on) === q.id)).map((r) => r.id)); if (!riders.size) continue;
      const box = hostBox(sim, q.id, this.f0.size), ext = box ? Math.max(box.x1 - box.x0, box.y1 - box.y0) : q.L; if (!(ext > 0)) continue;
      const b0 = sim.start.bodies[q.id], steep = !box && Math.abs(Math.sin(b0?.ang ?? 0)) > .7, avail = steep ? this.h - 74 : Math.min(this.w - 92, box ? this.h - 74 : Infinity);
      if (ext * this.k > Math.min(120, avail * .2)) continue;   // 本来就看得清
      if (!best || ext > best.ext) best = { q, riders, ext, box, avail };
    }
    if (!best) return;
    const { q, riders, ext, box, avail } = best, who = new Set([q.id, ...riders]), span = this.w1 - this.w0;
    const ev = sim.events.filter((e) => (who.has(e.a) || (e.b !== undefined && who.has(e.b))) && !['start', 'end', 'time', 'mark'].includes(e.type)).map((e) => e.t);
    this.kG = this.k;
    const kF = Math.max(this.k, avail * (box ? .45 : .3) / ext);
    this.follow = this.followPlan = { id: q.id, riders, ev, hold: span * .05, tau: span * .14, along: box ? 0 : q.L, kF, box };
    const r = Math.min(Math.max(this.f0.body * kF / 2, 12), 19, this.capPx(kF));
    this.f = this.followF = { ...this.f0, body: r * 2 / kF, thick: Math.min(this.f0.thick, 10 / kF) };
    this.makeGhosts();
  }
  /** 推近程度 0–1：离跟这个容器有关的事件越近越推近 */
  private zoomAt(t: number) {
    const F = this.follow!; if (!F.ev.length) return 1;
    let d = Infinity; for (const te of F.ev) d = Math.min(d, Math.abs(t - te));
    if (d <= F.hold) return 1; const u = Math.max(0, 1 - (d - F.hold) / F.tau); return u * u * (3 - 2 * u);
  }
  private followView(b: { x0: number; x1: number; y0: number; y1: number }, mx: number, top: number, bottom: number) {
    const F = this.follow!, s = this.snap && this.snap.bodies[F.id] ? this.snap : this.sim!.start, h = s.bodies[F.id], z = this.zoomAt(s.t);
    this.kG = Math.min((this.w - mx * 2) / Math.max(b.x1 - b.x0, 1e-30), (this.h - top - bottom) / Math.max(b.y1 - b.y0, 1e-30));
    let k = this.kG * Math.pow(Math.max(F.kF, this.kG) / this.kG, z); this.k = this.ky = k;
    const up = (this.f.thick + this.cavity(F.id, s)) / 2, ca = Math.cos(h.ang), sa = Math.sin(h.ang);
    let cx = F.box ? h.x + (F.box.x0 + F.box.x1) / 2 : h.x + ca * F.along / 2 - sa * up, cy = F.box ? h.y + (F.box.y0 + F.box.y1) / 2 : h.y + sa * F.along / 2 + ca * up;
    // 推近时，还在动、又不在被跟随物体上的物体（还没滑上木板、已经飞离的）也要在画面里：放不下就连续地拉远，最远拉到全景
    const sim = this.sim!, hostOf = (on: string | null | undefined) => on ? sim.geo.surfaces.find((q) => q.id === on)?.host ?? on : null;
    let kFit = Infinity; const W2 = (this.w - mx * 2) / 2 - 24, H2 = (this.h - top - bottom) / 2 - 24;
    for (const q of sim.geo.bodies) { const p = s.bodies[q.id]; if (q.id === F.id || q.kind === 'board' || !p || hostOf(p.on) === F.id || Math.hypot(p.vx, p.vy) < 1e-9) continue; const dx = Math.abs(p.x - cx), dy = Math.abs(p.y - cy); if (dx > 0) kFit = Math.min(kFit, W2 / dx); if (dy > 0) kFit = Math.min(kFit, H2 / dy); }
    if (kFit < k) { k = Math.max(this.kG, kFit); this.k = this.ky = k; }
    const hw = (this.w - mx * 2) / 2 / k, hh = (this.h - top - bottom) / 2 / k;
    cx = b.x1 - b.x0 > 2 * hw ? Math.min(b.x1 - hw, Math.max(b.x0 + hw, cx)) : (b.x0 + b.x1) / 2;
    cy = b.y1 - b.y0 > 2 * hh ? Math.min(b.y1 - hh, Math.max(b.y0 + hh, cy)) : (b.y0 + b.y1) / 2;
    this.ox = this.w / 2 - cx * k; this.oy = top + (this.h - top - bottom) / 2 + cy * k;
  }
  /** 容器内腔的宽度（世界单位）：装得下里面最大的物体 */
  private cavity(id: string, s: Snapshot) {
    let m = 0; for (const q of this.sim!.geo.bodies) if (q.id !== id && (s.bodies[q.id]?.on === id || this.follow?.riders.has(q.id))) m = Math.max(m, q.L || this.f.body);
    return m * 1.3;
  }
  /** 实验室画面的取景：按实际画出来的东西（图元和轨迹）定，声明的视野太空就收紧，轨迹跑出视野就放宽 */
  private boardBounds() {
    const bd = this.sim!.board!, v = bd.view, out = { x0: v[0], y0: v[1], x1: v[2], y1: v[3] };
    if (bd.flat) return out;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, wide = false;
    // 图元只在声明的视野里算（有的区域画到很远）；轨迹可以把视野往外撑，最多撑出四成
    const vw = v[2] - v[0], vh = v[3] - v[1], lim = (x: number, y: number, k: number): [number, number] => [Math.min(v[2] + vw * k, Math.max(v[0] - vw * k, x)), Math.min(v[3] + vh * k, Math.max(v[1] - vh * k, y))];
    const put = (x: number, y: number, k: number) => { if (!Number.isFinite(x) || !Number.isFinite(y)) return; [x, y] = lim(x, y, k); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); };
    const add = (x: number, y: number) => put(x, y, 0);
    const prim = (q: Prim) => {
      if (q.k === 'line') for (const p of q.p) add(p[0], p[1]);
      else if (q.k === 'circle') { const r = q.r ?? 0; add(q.at[0] - r, q.at[1] - r); add(q.at[0] + r, q.at[1] + r); }
      else if (q.k === 'rect') { add(q.x0, q.y0); add(q.x1, q.y1); }
      else if (q.k === 'text') add(q.at[0], q.at[1]);
      else if ('x0' in q) { const r = q as unknown as { x0: number; y0: number; x1: number; y1: number }; if (r.x1 - r.x0 >= (v[2] - v[0]) * .98 && r.y1 - r.y0 >= (v[3] - v[1]) * .98) wide = true; else { add(r.x0, r.y0); add(r.x1, r.y1); } }
      else if ('at' in q) { const a = (q as unknown as { at: number[] }).at; add(a[0], a[1]); }
    };
    for (const q of bd.stat ?? []) prim(q);
    const ss = this.sim!.samples, st = Math.max(1, Math.floor(ss.length / 40));
    for (let i = 0; i < ss.length; i += st) for (const q of ss[i].draw ?? []) prim(q);
    for (const q of this.sim!.end.draw ?? []) prim(q);
    for (const p of bd.paths ?? []) for (const pt of p.pts) put(pt[0], pt[1], .4);
    if (!(x1 > x0) && !(y1 > y0)) return out;
    if (wide) { x0 = Math.min(x0, v[0]); x1 = Math.max(x1, v[2]); y0 = Math.min(y0, v[1]); y1 = Math.max(y1, v[3]); }
    const w = Math.max(x1 - x0, (y1 - y0) * .3, 1e-30), h = Math.max(y1 - y0, (x1 - x0) * .3, 1e-30), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const c = { x0: cx - w * .58, x1: cx + w * .58, y0: cy - h * .6, y1: cy + h * .62 };
    const inside = c.x0 >= v[0] && c.x1 <= v[2] && c.y0 >= v[1] && c.y1 <= v[3];
    if (inside) return (c.x1 - c.x0) * (c.y1 - c.y0) < .55 * (v[2] - v[0]) * (v[3] - v[1]) ? c : out;
    return { x0: Math.min(v[0], c.x0), y0: Math.min(v[1], c.y0), x1: Math.max(v[2], c.x1), y1: Math.max(v[3], c.y1) };
  }
  private makeGhosts() {
    this.paths = []; const stride = Math.max(1, Math.floor(this.snaps.length / 500));
    this.sim!.geo.bodies.forEach((q, i) => { if (q.kind === 'board') return; const pts = this.snaps.filter((p, k) => k % stride === 0 && !p.bodies[q.id]?.on && p.bodies[q.id]).map((p) => [p.bodies[q.id].x, p.bodies[q.id].y, p.t]); if (pts.length > 1) this.paths.push({ color: COLORS[i % COLORS.length], pts }); });
    const sim = this.sim!, every = Math.max(.001, (this.w1 - this.w0) / 14); this.ghosts = [];
    sim.geo.bodies.forEach((q, i) => { if (q.kind === 'board' || this.follow?.riders.has(q.id)) return; let next = this.w0; for (const p of this.snaps) if (p.t >= next && p.bodies[q.id]) { next = p.t + every; const b = bodyPose(sim, this.f, q.id, p); this.ghosts.push({ t: p.t, c: b.c, size: q.look ? 0 : b.size, color: COLORS[i % COLORS.length], ball: q.kind === 'ball' || !!q.look }); } });
  }
  /**
   * 所求物体在这一问里动得太小、把全部运动都装进画面就看不出来时，取景推近到它活动的地方（动起来至少约 80 像素）。
   * 这一问式子里提到的别的物体必须一起在画面里（放不下就不推近）；和它相连的（弹簧、绳的另一端）、其余物体，
   * 装得下就一起装，装不下的可以出画面；按“全景”能切回去。
   * 一问里只定一次，不随播放变，免得画面忽远忽近。
   */
  private close: { key: string; box: { x0: number; x1: number; y0: number; y1: number } | null } | null = null;
  private settling = false;
  private closeBox(full: { x0: number; x1: number; y0: number; y1: number }, mx: number, top: number, bottom: number) {
    const sim = this.sim!, id = this.focusId;
    if (!id || THUMB || this.settling || this.overview || this.follow || sim.board || sim.circuit || sim.script || this.snaps.length < 3 || this.isAnchor(id)) return null;
    const key = `${id}|${Math.round(this.w)}|${Math.round(this.h)}`; if (this.close?.key === key) return this.close.box;
    this.close = { key, box: null };
    // 全景取景要来回几次才稳（箭头长度和比例互相影响），先让它稳下来，免得同一问每次打开推近的程度不一样
    const W = this.w - mx * 2, H = this.h - top - bottom;
    this.settling = true; for (let i = 0; i < 12; i++) { const k = this.k; this.fit(); if (Math.abs(this.k - k) < this.k * .002) break; } this.settling = false; full = this.limitArrows(this.bounds(), W, H);
    const k0 = Math.min(W / Math.max(full.x1 - full.x0, 1e-30), H / Math.max(full.y1 - full.y0, 1e-30)), q = sim.geo.bodies.find((x) => x.id === id);
    const at0 = this.snaps.find((s) => s.bodies[id])?.bodies[id]; if (!q || !at0) return null;
    if (this.snaps.filter((s) => !s.bodies[id]).length > this.snaps.length * .2) return null;   // 后来才出现的物体（爆炸、分裂出来的）：它还没有时镜头对着它，画面就全空了
    let R = { x0: at0.x, x1: at0.x, y0: at0.y, y1: at0.y }, reach = 0;
    const asked = this.asked.filter((o) => o !== id && sim.geo.bodies.some((b) => b.id === o));
    for (const s of this.snaps) for (const o of [id, ...asked]) { const p = s.bodies[o]; if (!p) continue; if (o === id) reach = Math.max(reach, Math.hypot(p.x - at0.x, p.y - at0.y)); R = { x0: Math.min(R.x0, p.x), x1: Math.max(R.x1, p.x), y0: Math.min(R.y0, p.y), y1: Math.max(R.y1, p.y) }; }
    if (!(reach > 0) || reach * k0 >= 25) return null;
    // 最多推近 16 倍；有真实大小的物体不放大到占画面四成以上
    let k = k0 * Math.min(16, 80 / (reach * k0)); if (q.L > 0) k = Math.min(k, .4 * Math.min(W, H) / q.L);
    k = Math.min(k, (W - 92) / Math.max(R.x1 - R.x0, 1e-30), (H - 92) / Math.max(R.y1 - R.y0, 1e-30));   // 这一问提到的物体都放得下（每边留 46 像素）
    if (k <= k0 || reach * k < 25) return null;
    const w = W / k, h = H / k, pad = 46 / k, grow = (p: { x: number; y: number }, m: number) => ({ x0: Math.min(R.x0, p.x - m), x1: Math.max(R.x1, p.x + m), y0: Math.min(R.y0, p.y - m), y1: Math.max(R.y1, p.y + m) });
    R = { x0: R.x0 - pad, x1: R.x1 + pad, y0: R.y0 - pad, y1: R.y1 + pad };
    const s0 = this.snaps[0], s1 = this.snaps[this.snaps.length - 1], tied = new Set<string>(), extra: { x: number; y: number }[] = [];
    for (const sp of Object.values(s0.springs ?? {})) if (sp.a === id) tied.add(sp.b); else if (sp.b === id) tied.add(sp.a);
    for (const r of sim.ropes ?? []) if (r.a === id || r.b === id) { for (const v of r.via) extra.push({ x: v[0], y: v[1] }); tied.add(r.a === id ? r.b : r.a); }
    const far = (p: { x: number; y: number }) => Math.hypot(p.x - at0.x, p.y - at0.y), others = sim.geo.bodies.filter((o) => o.id !== id && o.kind !== 'board').map((o) => o.id);
    const points = [...[...tied].map((o) => s0.bodies[o]), ...extra, ...[s0, s1].flatMap((s) => others.map((o) => s.bodies[o]).filter(Boolean).sort((a, b) => far(a) - far(b)))];
    for (const p of points) { if (!p) continue; const n = grow(p, 30 / k); if (n.x1 - n.x0 <= w && n.y1 - n.y0 <= h) R = n; }
    const cx = (R.x0 + R.x1) / 2, cy = (R.y0 + R.y1) / 2;
    return this.close.box = { x0: cx - w / 2, x1: cx + w / 2, y0: cy - h / 2, y1: cy + h / 2 };
  }
  private bcache: { x0: number; x1: number; y0: number; y1: number } | null = null;
  /** 取景时内容能用的宽、高（像素，已去掉边距） */
  private room: [number, number] = [0, 0];
  private bounds() { return this.bcache ??= this.computeBounds(); }
  /** 物体真实走过的范围（世界坐标，不含留白和箭头；computeBounds 时一起算出） */
  private core: { x0: number; x1: number; y0: number; y1: number } | null = null;
  /**
   * 留白和箭头是固定像素大小，换成世界长度要除以比例 k：画面矮时怎么缩都框不下，k 会一帧比一帧小，直到什么都看不见。
   * 所以它们合计最多占画面的 2/3，物体走过的范围至少占 1/3；再放不下就让箭头伸进边距。
   */
  private limitArrows(b: { x0: number; x1: number; y0: number; y1: number }, W: number, H: number) {
    const c = this.core; if (!c || !(W > 0) || !(H > 0)) return b;
    const k0 = Math.min(W / Math.max(c.x1 - c.x0, 1e-30), H / Math.max(c.y1 - c.y0, 1e-30)) / 3;
    const cut = (lo: number, hi: number, a: number, z: number, max: number): [number, number] => { const g = a - lo + hi - z, f = g > 0 ? Math.min(1, Math.max(0, max - (z - a)) / g) : 1; return [a - (a - lo) * f, z + (hi - z) * f]; };
    const [x0, x1] = cut(b.x0, b.x1, c.x0, c.x1, W / k0), [y0, y1] = cut(b.y0, b.y1, c.y0, c.y1, H / k0);
    return { x0, x1, y0, y1 };
  }
  private computeBounds() {
    this.core = null;
    if (this.sim!.board) return this.boardBounds();
    const c = this.f.content; let [x0, x1, y0, y1] = [c.x0, c.x1, c.y0, c.y1];
    for (const s of [this.sim!.start, this.sim!.end]) if (s.script) {
      for (const l of s.script.links) for (const p of [l.a, l.b]) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
      for (const q of s.script.curves) for (const p of q.pts) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
    }
    if (this.sim!.circuit) { const ps = Object.values(this.sim!.circuit.nodes); return { x0: Math.min(...ps.map((p) => p[0])), x1: Math.max(...ps.map((p) => p[0])), y0: Math.min(...ps.map((p) => p[1])), y1: Math.max(...ps.map((p) => p[1])) }; }
    for (const f of this.sim!.em ?? []) { const q = f.rect ?? (f.circle ? [f.circle[0] - f.circle[2], f.circle[1] - f.circle[2], f.circle[0] + f.circle[2], f.circle[1] + f.circle[2]] : f.at ? [f.at[0], f.at[1], f.at[0], f.at[1]] : null); if (q && q[2] - q[0] < 1e4 * (x1 - x0 || 1)) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[2]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[3]); } }
    for (const r of this.sim!.ropes ?? []) for (const p of r.via) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
    // 只看运动发生的地方：很长的轨道不把动作压得很小；带着轨道走的方框要完整
    // 被跟随的容器、木板和里面的物体不画残影，但它们走过的地方同样要算进取景
    const extra: V2[] = [];
    if (!this.sim!.script && !this.sim!.em?.length) for (let i = 0; i < this.snaps.length; i += Math.max(1, Math.floor(this.snaps.length / 60))) for (const q of this.sim!.geo.bodies) {
      const p = this.snaps[i].bodies[q.id]; if (!p || (q.kind !== 'board' && !this.follow?.riders.has(q.id))) continue;
      if (q.kind === 'board') { const L = Math.min(q.L, this.f.span * 1.6); extra.push([p.x, p.y], [p.x + L * Math.cos(p.ang), p.y + L * Math.sin(p.ang)]); } else extra.push([p.x, p.y]);
    }
    if ((this.ghosts.length || extra.length) && !this.sim!.script && !this.sim!.em?.length) {
      const xs = [...this.ghosts.map((g) => g.c[0]), ...extra.map((p) => p[0])], ys = [...this.ghosts.map((g) => g.c[1]), ...extra.map((p) => p[1])];
      for (const q of this.sim!.geo.bodies) if (q.kind === 'board') { const box = hostBox(this.sim!, q.id, this.f.size); if (box) for (const p of this.snaps.filter((_, i) => i % 10 === 0)) { const b = p.bodies[q.id]; xs.push(b.x + box.x0, b.x + box.x1); ys.push(b.y + box.y0, b.y + box.y1); } }
      const a = Math.min(...xs), b = Math.max(...xs), c = Math.min(...ys), d = Math.max(...ys);
      // 一直没有运动（静止、平衡）就看整个场景：只框一个不动的点，会越推越近，直到什么都看不见
      if (Math.max(b - a, d - c) <= Math.max(x1 - x0, y1 - y0) * 1e-6) return { x0, x1, y0, y1 };
      // 四周留约 3 个物体大小的空。物体图标有最小像素，画面矮时还留 3 个就永远装不下、越缩越小，所以每边最多占可用宽、高的 27%
      const icon = 2 * this.iconRadius(this.k), gap = (room: number) => THUMB ? 2 : room > 0 ? Math.min(3, room * .27 / icon) : 3;
      const far = Math.max(b - a, d - c) * (THUMB ? .16 : .35), padX = Math.max(far, this.f.body * gap(this.room[0])), padY = Math.max(far, this.f.body * gap(this.room[1]));
      const ground = this.sim!.geo.surfaces.find((q) => q.kind === 'ground');
      // 贴着地面时地下只留一点（约两个物体大小）
      const out = { x0: Math.max(x0, a - padX), x1: Math.min(x1, b + padX), y0: ground && c - ground.y! < Math.max(d - c, b - a, this.f.body * 8) * 1.2 ? Math.max(y0, Math.min(c - padY, ground.y!), ground.y! - Math.max(this.f.body * Math.min(2, gap(this.room[1])), (d - c) * .08)) : Math.max(y0, c - padY), y1: Math.min(y1, d + padY) };
      const core = this.core = { x0: Math.max(x0, a), x1: Math.min(x1, b), y0: Math.max(y0, c), y1: Math.min(y1, d) };
      // 速度箭头的尖（连同名字）也要在画面里：按当前比例把箭头长度换成世界长度，取景时算进去（上限见 limitArrows）
      if (!THUMB && this.k > 0 && Number.isFinite(this.k)) {
        const st = Math.max(1, Math.floor(this.snaps.length / 120));
        for (let i = 0; i < this.snaps.length; i += st) for (const q of this.sim!.geo.bodies) {
          const p = this.snaps[i].bodies[q.id]; if (q.kind === 'board' || !p || this.follow?.riders.has(q.id)) continue;
          const v = Math.hypot(p.vx, p.vy); if (v <= this.vmax * .01) continue;
          for (const o of [out, core]) { o.x0 = Math.min(o.x0, p.x); o.x1 = Math.max(o.x1, p.x); o.y0 = Math.min(o.y0, p.y); o.y1 = Math.max(o.y1, p.y); }   // 物体自己走到的地方一定在画面里（关掉速度箭头也一样），上限只管箭头多出来的那一截
          if (!this.flags.velocity) continue;
          const L = ((24 + Math.min(v / this.vmax, 1.5) * 74) * this.arrowK + 30) / this.k, tx = p.x + p.vx / v * L, ty = Math.max(p.y + p.vy / v * L, ground ? ground.y! - 12 / this.k : -Infinity);   // 指向地下的箭头不把取景往地下撑
          out.x0 = Math.min(out.x0, tx); out.x1 = Math.max(out.x1, tx); out.y0 = Math.min(out.y0, ty); out.y1 = Math.max(out.y1, ty);
        }
      }
      return out;
    }
    return { x0, x1, y0, y1 };
  }
  private fit() {
    const r = this.element.getBoundingClientRect(), d = Math.min(devicePixelRatio || 1, 2);
    this.w = r.width; this.h = r.height;
    if (this.canvas.width !== Math.round(r.width * d) || this.canvas.height !== Math.round(r.height * d)) { this.canvas.width = Math.round(r.width * d); this.canvas.height = Math.round(r.height * d); }
    this.g.setTransform(d, 0, 0, d, 0, 0);
    if (!this.sim) return;
    // 底部留出浮在画面上的控件（镜头按钮栏）的高度，物体不跑到按钮底下
    const under = this.reserved.filter((r) => r.y + r.h > this.h - 24 && r.y > this.h * .6).reduce((m, r) => Math.max(m, this.h - r.y), 0);
    // 画面很矮时（手机）上下边距跟着收小，至少留出一半高度给内容
    const mx = THUMB ? this.sim.circuit ? 60 : 22 : this.sim.circuit ? 90 : 46, top = Math.min(this.h * .2, THUMB ? this.sim.circuit ? 34 : 20 : this.sim.circuit ? 56 : 40), bottom = Math.min(this.h * .34, THUMB ? this.sim.circuit ? 28 : 16 : Math.max(this.sim.circuit ? 44 : 34, under + 6));
    const W = this.w - mx * 2, H = this.h - top - bottom;
    if (Math.abs(W - this.room[0]) > 1 || Math.abs(H - this.room[1]) > 1) { this.room = [W, H]; this.bcache = null; }   // 转屏、打开图像后重新取景
    const full = this.limitArrows(this.bounds(), W, H);
    const b = this.closeBox(full, mx, top, bottom) ?? full, bw = Math.max(b.x1 - b.x0, 1e-30), bh = Math.max(b.y1 - b.y0, 1e-30);
    const right = 0;
    const rightB = 0;
    this.k = Math.min((this.w - mx * 2 - right - rightB) / bw, (this.h - top - bottom) / bh); this.ky = this.k;
    if (this.sim.board?.flat) {
      const foot = this.sim.board.foot, H = this.h - top - Math.max(bottom, foot && !THUMB ? Math.min(foot, this.h * .4) : 0);
      this.k = (this.w - mx * 2) / bw; this.ky = H / bh; if (foot) this.k = this.ky = Math.min(this.k, this.ky);   // 画的是有形状的东西（原子核），两个方向同一比例
      this.ox = this.w / 2 - (b.x0 + b.x1) / 2 * this.k; this.oy = top + H / 2 + (b.y0 + b.y1) / 2 * this.ky; return;
    }
    if (this.follow) { this.followView(b, mx, top, bottom); this.autoK = this.k; this.applyManual(); return; }
    this.ox = mx + ((this.w - mx * 2 - right - rightB) - bw * this.k) / 2 - b.x0 * this.k;
    // 内容垂直居中；扁场景的可读图标在接触面上方，按显示后的图标高度居中。
    this.oy = top + ((this.h - top - bottom) - bh * this.k) * .5 + b.y1 * this.k;
    if (this.contentRatio > 3.2 && !this.sim.board && !this.sim.circuit && !this.sim.script) this.oy += this.iconRadius(this.k) * .65;
    if (!this.manual && Math.abs(this.k - this.lastK) > this.k * .01) {
      this.lastK = this.k;
      const r = this.iconRadius(this.k);
      this.f = { ...this.f0, body: r * 2 / this.k, thick: Math.min(this.f0.thick, 12 / this.k) };
      this.makeGhosts(); this.bcache = null;
    }
    this.autoK = this.k; this.applyManual();
  }
  private applyManual() { const m = this.manual; if (m) { this.k = this.ky = m.k; this.ox = m.ox; this.oy = m.oy; } }
  /** 箭头长度随画面大小缩放：手机上的小画面箭头短一些，不把画面撑得太空 */
  private fmaxKey = '';
  /** 同向箭头上一帧的先后（见 layoutForceLines） */
  private lineOrder = new Map<string, number>();
  private get arrowK() { return arrowScale(Math.min(this.w, this.h * 3.5)); }
  private px = (x: number) => this.ox + x * this.k;
  private py = (y: number) => this.oy - y * this.ky;
  update(s: Snapshot) { this.snap = s; }
  predictionOrigin: string | null = null;
  setFocus(id: string | null) { this.focusId = id; }
  /** 这一问的式子里提到的物体（推近时都要留在画面里） */
  asked: string[] = [];
  /** 每个物体的质量记号（题目写的是字母时用它，重力标成 Mg、m_A g） */
  private massSym: Record<string, string> = {};
  setMasses(m: Record<string, string>) { this.massSym = m; }
  /** 物体在画面上的中心：竖着的容器取管子的中心 */
  private centerOf(id: string, s: Snapshot): V2 | null {
    const c = this.screenOf(id); if (!c || !this.isContainer(id) || !s.bodies[id]) return c;
    const pose = bodyPose(this.sim!, this.f, id, s); if (Math.abs(Math.sin(pose.ang)) <= .7) return c;
    const r0 = Math.max(9, pose.size * this.k) / 2 + Math.max(this.cavity(id, s) * this.k, 10) / 2; return [c[0] - Math.sin(pose.ang) * r0, c[1] - Math.cos(pose.ang) * r0];
  }
  /** 这一步要在画面上标什么：谁的受力、谁的位移、两物体的间距 */
  setOverlay(o: { forces: string[]; spans: string[]; gap?: [string, string]; label?: string; from: number }) { const changed=!!this.over.forces.length!==!!o.forces.length;this.over=o;if(changed&&this.sim){this.resize(this.k);this.bcache=null;} }
  /** 这一问的考点（AI 标的角度、长度、间距）：画准，并标出真实数值 */
  private keep: { angle?: string; length?: string; gap?: [string, string] }[] = [];
  setKeep(k: Scene2D['keep'] | undefined) { this.keep = k ?? []; }
  toggle(flag: Flag, on: boolean) { this.flags[flag] = on; this.bcache = null; if(this.sim&&flag==='force')this.resize(this.k); }
  setView() { /* 二维只有一个视角 */ }
  screenOf(id: string): V2 | null {
    if (!this.snap?.bodies[id] || !this.sim) return null;
    const c = bodyPose(this.sim, this.f, id, this.snap).c; return [this.px(c[0]), this.py(c[1])];
  }
  render(now: number) {
    if (!this.sim || !this.snap) return;
    this.frameNo++; this.frameDt = this.qaDt ?? Math.min(.05, Math.max(0, (now - this.drawnAt) / 1000)); this.drawnAt = now; this.sliding = false;
    this.fit();
    if (this.qaOn) this.qa = { t: this.snap.t, w: this.w, h: this.h, k: this.k, ky: this.ky, ox: this.ox, oy: this.oy, bounds: this.bcache, mode: this.sim.board ? 'lab' : this.sim.circuit ? 'circuit' : this.sim.script ? 'script' : 'bodies', follow: !!this.follow, close: !!this.close?.box && !this.overview, focus: this.focusId, texts: [], bodies: [], arrows: [], forceArrows: [], nameDots: [], obstacles: [], labels: [], forced: 0, dropped: 0, keep: [], inset: null };
    const g = this.g, s = this.snap; g.clearRect(0, 0, this.w, this.h);
    g.fillStyle = PAPER; g.fillRect(0, 0, this.w, this.h); this.taken = [...this.reserved]; this.labels = [];
    this.dots();
    g.lineCap = 'round'; g.lineJoin = 'round';
    if (this.sim.board) {
      const bd = this.sim.board; this.prims(bd.stat ?? []); this.notesArt();
      for (const p of bd.paths ?? []) { let n = 0; while (n < p.pts.length && p.pts[n][2] <= s.t) n++; if (n > 1) { g.strokeStyle = p.c; g.lineWidth = p.w ?? 2; g.setLineDash(p.dash ?? []); g.beginPath(); for (let i = 0; i < n; i++) { const x = this.px(p.pts[i][0]), y = this.py(p.pts[i][1]); if (i) g.lineTo(x, y); else g.moveTo(x, y); } g.stroke(); g.setLineDash([]); } }
      this.prims(s.draw ?? []); this.flushLabels(); return;
    }
    this.fieldsArt();
    if (this.sim.circuit) { this.circuit(s, now); this.flushLabels(); return; }
    for (const q of this.sim.geo.bodies) if (q.kind !== 'board') { const c = this.screenOf(q.id), r = s.bodies[q.id] ? this.radiusOf(q.id, s) : 0; if (c) this.taken.push({ x: c[0] - r - 2, y: c[1] - r - 2, w: 2 * r + 4, h: 2 * r + 4 }); }
    this.bases(); this.pointNames.clear(); this.notesArt();
    for (const q of this.sim.geo.surfaces) this.surface(q, s);
    if (!THUMB) this.geomArt(s);
    if (this.flags.trail) this.trails(s);
    for (const c of this.sim.fields ?? []) { const x = this.px(c.x), y = this.py(c.y), R = 26, gr = this.g.createRadialGradient(x - 8, y - 8, 3, x, y, R); gr.addColorStop(0, '#9fc6ee'); gr.addColorStop(1, '#2d5f93'); this.g.fillStyle = gr; this.g.beginPath(); this.g.arc(x, y, R, 0, 7); this.g.fill(); this.g.strokeStyle = INK; this.g.lineWidth = 1.5; this.g.stroke(); }
    this.script(s);
    this.ropes(s);
    this.springs(s);
    this.sim.geo.bodies.forEach((q, i) => this.body(q.id, i, s));
    if (!THUMB) for (const q of this.sim.geo.bodies) { this.vectors(q.id, s); this.accelArrow(q.id, s); }
    if (!THUMB) { this.overlayArt(s); this.drawForces(s); }
    this.keepArt(s);
    this.originArt();
    if (!THUMB) { this.scaleBar(); this.readoutArt(s); }
    const ins = this.flags.inset ? this.planInset(s) : null; if (ins) this.taken.push({ x: ins.R.x - 6, y: ins.R.y - 6, w: ins.R.w + 12, h: ins.R.h + 12 });
    this.flushLabels();
    if (ins) this.drawInset(s, ins);
  }
  /** 用世界坐标记住起点，缩放和平移时仍固定在地面上。 */
  private originArt() {
    const id = this.predictionOrigin, sim = this.sim!;
    if (!id || !sim.start.bodies[id]) return;
    const b = sim.start.bodies[id], x = this.px(b.x), y = this.py(b.y), g = this.g;
    g.strokeStyle = SOFT; g.lineWidth = 1; g.beginPath(); g.moveTo(x, y + 4); g.lineTo(x, y + 20); g.stroke();
    const text = '起点', w = 30;
    this.labels.push({ x: x - w / 2, y: y + 23, w, h: 18, pri: 0, near: true, key: 'prediction-origin', optional: false, draw: (a, b) => this.text(text, a + w / 2, b + 14, `13px ${CJK}`, SOFT) });
  }
  /** 网页浮在画面上的控件（镜头按钮等）占的位置：文字不放在那里 */
  private reserved: { x: number; y: number; w: number; h: number }[] = [];
  setReserved(r: { x: number; y: number; w: number; h: number }[]) { this.reserved = r; }
  /** 画面上离 (x, y) 最近、放得下 w×h 又不压住物体和文字的位置（给“所求”框这类网页浮层用）；找不到返回 null */
  freeSpot(x: number, y: number, w: number, h: number): [number, number] | null {
    const hit = (a: number, b: number) => this.taken.some((r) => a < r.x + r.w && a + w > r.x && b < r.y + r.h && b + h > r.y);
    let best: [number, number] | null = null, bd = Infinity;
    for (let dy = -240; dy <= 240; dy += 12) for (let dx = -320; dx <= 320; dx += 12) {
      const a = x + dx, b = y + dy; if (a < 6 || b < 6 || a + w > this.w - 6 || b + h > this.h - 6) continue;
      const d = Math.hypot(dx, dy * 1.2); if (d < bd && !hit(a, b)) { bd = d; best = [a, b]; }
    }
    return best;
  }
  /** 考点标注：倾角画角弧写度数，长度画尺寸线写真实长度，间距画随时间变化的尺寸线 */
  private keepArt(s: Snapshot) {
    const g = this.g, sim = this.sim!, C = '#a3329a';
    for (const k of this.keep) {
      if (k.angle) {
        const q = sim.geo.surfaces.find((x) => x.id === k.angle); if (!q || q.kind !== 'seg') continue;
        const o = offsetOf(q, s), a: V2 = [q.p0![0] + o[0], q.p0![1] + o[1]], b: V2 = [q.p1![0] + o[0], q.p1![1] + o[1]], low = a[1] <= b[1] ? a : b, high = low === a ? b : a;
        const th = Math.atan2(Math.abs(high[1] - low[1]), Math.abs(high[0] - low[0])), dir = high[0] >= low[0] ? 1 : -1, x = this.px(low[0]), y = this.py(low[1]), r = 34;
        this.qa?.keep.push({ kind: 'angle', id: k.angle, real: th * 180 / Math.PI, screen: Math.atan2(Math.abs(this.py(high[1]) - y), Math.abs(this.px(high[0]) - x)) * 180 / Math.PI, x, y });
        g.strokeStyle = C; g.lineWidth = 1.6; g.setLineDash([4, 3]); g.beginPath(); g.moveTo(x, y); g.lineTo(x + dir * (r + 22), y); g.stroke(); g.setLineDash([]);
        g.beginPath(); if (dir > 0) g.arc(x, y, r, -th, 0); else g.arc(x, y, r, Math.PI, Math.PI + th); g.stroke();
        const m = th / 2; this.block(x, y, x + dir * (r + 22), y); this.quantity(`θ = ${+(th * 180 / Math.PI).toFixed(1)}°`, x + dir * Math.cos(m) * (r + 8) + (dir < 0 ? -70 : 0), y - Math.sin(m) * (r + 8) + 4, C, 'left', true, false, undefined, 0);
      }
      if (k.length) {
        const q = sim.geo.surfaces.find((x) => x.id === k.length), bd = sim.geo.bodies.find((x) => x.id === k.length);
        let a: V2 | null = null, b: V2 | null = null, L = 0;
        if (q?.kind === 'seg') { const o = offsetOf(q, s); a = [q.p0![0] + o[0], q.p0![1] + o[1]]; b = [q.p1![0] + o[0], q.p1![1] + o[1]]; L = Math.hypot(b[0] - a[0], b[1] - a[1]); }
        else if (bd && s.bodies[bd.id]) { const p = s.bodies[bd.id]; L = bd.L; a = [p.x, p.y]; b = [p.x + L * Math.cos(p.ang), p.y + L * Math.sin(p.ang)]; }
        if (a && b && this.qa) this.qa.keep.push({ kind: 'length', id: k.length, real: L, screen: Math.hypot(this.px(b[0]) - this.px(a[0]), this.py(b[1]) - this.py(a[1])) / this.k, x: this.px((a[0] + b[0]) / 2), y: this.py((a[1] + b[1]) / 2) });
        if (a && b) this.dimension(a, b, `${/^[A-Za-z]/.test(k.length) ? `L_${k.length}` : 'L'} = ${fmtLen(L)}`, C, 30);
      }
      if (k.gap) {
        const [ia, ib] = k.gap, A = s.bodies[ia], B = s.bodies[ib]; if (!A || !B) continue;
        const pa = bodyPose(sim, this.f, ia, s).c, pb = bodyPose(sim, this.f, ib, s).c;
        this.dimension(pa, pb, `d = ${fmtLen(Math.hypot(A.x - B.x, A.y - B.y))}`, C, this.radiusOf(ia, s) + 30);
      }
    }
  }
  /**
   * 放大镜小窗（通用规则）：所求物体附近有画得太小的结构——短轨道、小圆弧、小木板，或贴得很近的另一个物体——
   * 在角上按比例放大那一块，标出倍数；主画面上框出放大的位置。学生自己放大到看得清时就不再出现。
   */
  private planInset(s: Snapshot) {
    const id = this.focusId, sim = this.sim!; if (!id || !s.bodies[id] || sim.board || sim.circuit || sim.script || this.w < 420) return null;
    // 只放大小物体：木板、轨道这类大东西本身就看得清，放大它只会框出一块空地方
    if (sim.geo.bodies.find((q) => q.id === id)?.kind === 'board' || this.isAnchor(id)) return null;
    const c = bodyPose(sim, this.f, id, s).c, near = 60 / this.k;
    let feat = Infinity;
    const segDist = (p: V2, a: V2, b: V2) => { const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1e-30, t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };
    for (const q of sim.geo.surfaces) {
      if (q.kind === 'ground' || q.tether || q.rails !== undefined) continue;
      const o = offsetOf(q, s);
      if (q.kind === 'seg') { const a: V2 = [q.p0![0] + o[0], q.p0![1] + o[1]], b: V2 = [q.p1![0] + o[0], q.p1![1] + o[1]]; if (segDist(c, a, b) < near) feat = Math.min(feat, Math.hypot(b[0] - a[0], b[1] - a[1])); }
      else if (q.R) { const d = Math.abs(Math.hypot(c[0] - q.c![0] - o[0], c[1] - q.c![1] - o[1]) - q.R); if (d < near) feat = Math.min(feat, q.R * 2); }
    }
    const rr = this.radiusOf(id, s) / this.k;
    for (const q of sim.geo.bodies) {
      if (q.id === id || !s.bodies[q.id]) continue;
      if (q.kind === 'board') { const box = hostBox(sim, q.id, this.f.size), ext = box ? Math.max(box.x1 - box.x0, box.y1 - box.y0) : q.L, p = s.bodies[q.id]; if (Math.hypot(p.x - c[0], p.y - c[1]) < ext + near) feat = Math.min(feat, ext); continue; }
      const d = Math.hypot(s.bodies[q.id].x - s.bodies[id].x, s.bodies[q.id].y - s.bodies[id].y); if (d > 1e-9 && d < rr * 3) feat = Math.min(feat, d);
    }
    if (!(feat * this.k < 28) || !(feat > 0)) return null;
    const z = Math.min(Math.max(90 / (feat * this.k), 2.5), 12), W = Math.min(220, this.w * .32), H = W * .75, fc = this.screenOf(id)!;
    // 四个角里挑盖住东西最少的（物体、已经放好的文字、所求物体本身），同样少时先右上
    const cover = (R: { x: number; y: number; w: number; h: number }) => { let n = 0; for (const r of this.taken) { const ow = Math.min(R.x + R.w, r.x + r.w) - Math.max(R.x, r.x), oh = Math.min(R.y + R.h, r.y + r.h) - Math.max(R.y, r.y); if (ow > 0 && oh > 0) n += ow * oh; } if (fc[0] > R.x - 30 && fc[0] < R.x + R.w + 30 && fc[1] > R.y - 30 && fc[1] < R.y + R.h + 30) n += 1e6; return n; };
    const corners = [{ x: this.w - W - 12, y: 12 }, { x: 12, y: 12 }, { x: this.w - W - 12, y: this.h - H - 50 }, { x: 12, y: this.h - H - 40 }].map((p) => ({ ...p, w: W, h: H }));
    const R = corners.reduce((a, b) => cover(b) < cover(a) ? b : a);
    return { R, z, c, fc };
  }
  /** 放大镜小窗（通用规则）：所求物体附近有画得太小的结构——短轨道、小圆弧、小木板，或贴得很近的另一个物体——
   * 在角上按比例放大那一块，标出倍数；主画面上框出放大的位置。学生自己放大到看得清时就不再出现。 */
  private drawInset(s: Snapshot, P: { R: { x: number; y: number; w: number; h: number }; z: number; c: V2; fc: V2 }) {
    const sim = this.sim!, { R, z, c, fc } = P, W = R.w, H = R.h;
    const save = { k: this.k, ky: this.ky, ox: this.ox, oy: this.oy, f: this.f, taken: this.taken, labels: this.labels, names: new Set(this.pointNames), lastSpot: this.lastSpot, slides: this.slides };
    const g = this.g, k2 = this.k * z;
    // 主画面上框出放大的那一块
    const hw = W / 2 / z, hh = H / 2 / z; g.strokeStyle = '#a3329a'; g.lineWidth = 1.2; g.setLineDash([3, 3]); g.strokeRect(fc[0] - hw, fc[1] - hh, hw * 2, hh * 2); g.setLineDash([]);
    this.k = this.ky = k2; this.ox = R.x + R.w / 2 - c[0] * k2; this.oy = R.y + R.h / 2 + c[1] * k2;
    const r = Math.min(Math.max(this.f0.body * k2 / 2, 8), 16, this.capPx(k2)); this.f = { ...this.f, body: r * 2 / k2, thick: Math.min(this.f0.thick, 10 / k2) }; this.labels = []; this.taken = [{ x:R.x, y:R.y+R.h-28, w:R.w, h:28 }]; this.lastSpot = new Map(); this.slides = new Map();
    g.save(); g.beginPath(); g.roundRect(R.x, R.y, R.w, R.h, 10); g.fillStyle = PAPER; g.fill(); g.clip();
    if (this.qa) this.qa.inset = { ...R, z }; this.qaInset = true; this.pointNames.clear();
    try { for (const q of sim.geo.surfaces) this.surface(q, s); if (this.flags.trail) this.trails(s); this.ropes(s); this.springs(s); sim.geo.bodies.forEach((q, i) => this.body(q.id, i, s)); this.flushLabels(); } finally { this.qaInset = false; g.restore(); Object.assign(this, { k: save.k, ky: save.ky, ox: save.ox, oy: save.oy, f: save.f, taken: save.taken, labels: save.labels, pointNames: save.names, lastSpot: save.lastSpot, slides: save.slides }); }
    g.strokeStyle = '#a3329a'; g.lineWidth = 1.5; g.beginPath(); g.roundRect(R.x, R.y, R.w, R.h, 10); g.stroke();
    const txt = `放大 ${z >= 10 ? Math.round(z) : +z.toFixed(1)} 倍`; g.font = `600 13px ${CJK}`; const tw = g.measureText(txt).width; g.fillStyle = '#a3329a'; g.beginPath(); g.roundRect(R.x + 8, R.y + R.h - 24, tw + 12, 18, 9); g.fill(); g.fillStyle = INK; g.textAlign = 'left'; this.qaInset = true; try { g.fillText(txt, R.x + 14, R.y + R.h - 11); } finally { this.qaInset = false; }
  }
  /** 线段在画面里的那一段（参数 0–1）；完全在外面返回 null */
  private clipT(x0: number, y0: number, x1: number, y1: number, m = 10): [number, number] | null {
    let t0 = 0, t1 = 1; const dx = x1 - x0, dy = y1 - y0;
    for (const [p, q] of [[-dx, x0 - m], [dx, this.w - m - x0], [-dy, y0 - m], [dy, this.h - m - y0]] as const) {
      if (Math.abs(p) < 1e-12) { if (q < 0) return null; continue; }
      const r = q / p; if (p < 0) t0 = Math.max(t0, r); else t1 = Math.min(t1, r);
    }
    return t0 < t1 ? [t0, t1] : null;
  }
  /** 尺寸线：两端短线、双箭头、真实数值；超出画面的一端画断开符号 */
  private dimension(a: V2, b: V2, label: string, color: string, lift: number) {
    const g = this.g, X0 = this.px(a[0]), Y0 = this.py(a[1]), X1 = this.px(b[0]), Y1 = this.py(b[1]), L = Math.hypot(X1 - X0, Y1 - Y0); if (L < 4) return;
    const nx = (Y1 - Y0) / L, ny = -(X1 - X0) / L, sg = ny < 0 ? 1 : -1, ox = nx * lift * sg, oy = ny * lift * sg;
    const c = this.clipT(X0 + ox, Y0 + oy, X1 + ox, Y1 + oy); if (!c) return;
    const at = (t: number) => [X0 + (X1 - X0) * t, Y0 + (Y1 - Y0) * t], [x0, y0] = at(c[0]), [x1, y1] = at(c[1]), cut0 = c[0] > 1e-6, cut1 = c[1] < 1 - 1e-6;
    g.strokeStyle = color; g.fillStyle = color; g.lineWidth = 1.3; g.setLineDash([3, 3]); g.beginPath();
    if (!cut0) { g.moveTo(x0, y0); g.lineTo(x0 + ox * 1.15, y0 + oy * 1.15); } if (!cut1) { g.moveTo(x1, y1); g.lineTo(x1 + ox * 1.15, y1 + oy * 1.15); } g.stroke(); g.setLineDash([]);
    g.beginPath(); g.moveTo(x0 + ox, y0 + oy); g.lineTo(x1 + ox, y1 + oy); g.stroke(); this.block(x0 + ox, y0 + oy, x1 + ox, y1 + oy);
    const head = (x: number, y: number, dx: number, dy: number) => { const l = Math.hypot(dx, dy) || 1, ux = dx / l, uy = dy / l; g.beginPath(); g.moveTo(x, y); g.lineTo(x - ux * 8 - uy * 3.5, y - uy * 8 + ux * 3.5); g.lineTo(x - ux * 8 + uy * 3.5, y - uy * 8 - ux * 3.5); g.closePath(); g.fill(); };
    if (cut1) this.zigzag(x1 + ox, y1 + oy, color); else head(x1 + ox, y1 + oy, X1 - X0, Y1 - Y0);
    if (cut0) this.zigzag(x0 + ox, y0 + oy, color); else head(x0 + ox, y0 + oy, X0 - X1, Y0 - Y1);
    this.quantity(label + (cut0 || cut1 ? '（未画全）' : ''), (x0 + x1) / 2 + ox - 30, (y0 + y1) / 2 + oy - 5, color, 'left', true, false, undefined, 0);
  }
  /** 长木板画不全（超出画面或按示意截短）时：在截断处画断开符号，旁边写真实长度 */
  private boardBreak(id: string, pose: { length: number; size: number; ang: number }, x: number, y: number) {
    const q = this.sim!.geo.bodies.find((b) => b.id === id)!, Lp = pose.length * this.k, ca = Math.cos(pose.ang), sa = Math.sin(pose.ang), H = Math.max(9, pose.size * this.k);
    const x0 = x - ca * Lp / 2, y0 = y + sa * Lp / 2, x1 = x + ca * Lp / 2, y1 = y - sa * Lp / 2, c = this.clipT(x0, y0, x1, y1, 4); if (!c) return;
    const short = pose.length < q.L * (1 - 1e-6), cuts: [number, number][] = [];
    if (c[0] > 1e-6) cuts.push([x0 + (x1 - x0) * c[0], y0 + (y1 - y0) * c[0]]);
    if (c[1] < 1 - 1e-6) cuts.push([x0 + (x1 - x0) * c[1], y0 + (y1 - y0) * c[1]]);
    if (short && !cuts.length) cuts.push([x1, y1]);
    if (!cuts.length) return;
    const g = this.g;
    for (const [cx, cy] of cuts) {
      const ix = cx + (x - cx) / (Math.hypot(x - cx, y - cy) || 1) * 14, iy = cy + (y - cy) / (Math.hypot(x - cx, y - cy) || 1) * 14;
      g.save(); g.translate(ix, iy); g.rotate(-pose.ang); g.fillStyle = PAPER; g.fillRect(-3, -H / 2 - 2, 6, H + 4);
      g.strokeStyle = INK; g.lineWidth = 1.3; for (const d of [-3, 3]) { g.beginPath(); g.moveTo(d - 2, -H / 2 - 4); g.lineTo(d + 2, -H / 6); g.lineTo(d - 2, H / 6); g.lineTo(d + 2, H / 2 + 4); g.stroke(); } g.restore();
    }
    if (!this.keep.some((k) => k.length === id)) {   // 字母题的长度是任取的，只写“未画全”
      const [cx, cy] = cuts[0], txt = this.compact ? '未画全' : `全长 ${fmtLen(q.L)}，未画全`; g.font = `500 13px ${CJK}`; const w = g.measureText(txt).width + 8;
      this.labels.push({ x: Math.min(Math.max(cx - w / 2, 8), this.w - w - 8), y: cy + H / 2 + 8, w, h: 17, pri: 2, near: true, key: 'break' + id, optional: false, draw: (a, b) => { g.font = `500 13px ${CJK}`; g.fillStyle = PAPER + 'e6'; g.fillRect(a, b, w, 17); g.fillStyle = SOFT; g.textAlign = 'left'; g.fillText(txt, a + 4, b + 13); } });
    }
  }
  /** 断开符号：长度没有画完 */
  private zigzag(x: number, y: number, color: string) { const g = this.g; g.strokeStyle = color; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x - 5, y + 8); g.lineTo(x + 2, y + 3); g.lineTo(x - 2, y - 3); g.lineTo(x + 5, y - 8); g.stroke(); }
  /** 左下角的比例尺：画面怎么缩放，都能读出真实长度 */
  private scaleBar() {
    if (this.symbolsOnly || this.sim!.script || !Number.isFinite(this.k) || this.k <= 0) return;
    const g = this.g, raw = 90 / this.k, e = Math.pow(10, Math.floor(Math.log10(raw))), len = [1, 2, 5, 10].map((m) => m * e).filter((v) => v <= raw).at(-1) ?? e, L = len * this.k;
    const x = 16, y = this.h - 14, txt = len >= 1000 ? `${+(len / 1000).toPrecision(3)} km` : len >= 1 ? `${+len.toPrecision(3)} m` : len >= .01 ? `${+(len * 100).toPrecision(3)} cm` : len >= 1e-3 ? `${+(len * 1000).toPrecision(3)} mm` : `${len.toExponential(0)} m`;
    g.strokeStyle = SOFT; g.lineWidth = 1.4; g.beginPath(); g.moveTo(x, y - 5); g.lineTo(x, y); g.lineTo(x + L, y); g.lineTo(x + L, y - 5); g.stroke();
    g.font = `500 13px ${MATH}`; g.fillStyle = SOFT; g.textAlign = 'left'; g.fillText(txt, x + L + 6, y + 1);
    this.taken.push({ x: x - 2, y: y - 14, w: L + 8 + g.measureText(txt).width, h: 18 });
    if (manim()) {   // 暗夜：比例尺上方一个小坐标轴
      const ox = x + 2, oy = y - 22, n = 22; g.strokeStyle = g.fillStyle = SOFT; g.lineWidth = 1;
      for (const [dx, dy] of [[n, 0], [0, -n]]) { g.beginPath(); g.moveTo(ox, oy); g.lineTo(ox + dx, oy + dy); g.stroke(); const ux = Math.sign(dx), uy = Math.sign(dy); g.beginPath(); g.moveTo(ox + dx, oy + dy); g.lineTo(ox + dx - ux * 5 - uy * 2.5, oy + dy - uy * 5 + ux * 2.5); g.lineTo(ox + dx - ux * 5 + uy * 2.5, oy + dy - uy * 5 - ux * 2.5); g.fill(); }
      g.font = `italic 13px ${MATH}`; g.textAlign = 'left'; g.fillText('x', ox + n + 3, oy + 4); g.fillText('y', ox - 3, oy - n - 4);
      this.taken.push({ x: ox - 6, y: oy - n - 16, w: n + 16, h: n + 18 });
    }
  }
  /** 坐标纸的点钉在世界坐标上：镜头跟随或拖动时，背景跟着动，看得出物体相对地面在走 */
  private dots() {
    const g = this.g, raw = 24 / this.k, e = Math.pow(10, Math.floor(Math.log10(raw))), step = [1, 2, 2.5, 5, 10].map((m) => m * e).find((v) => v >= raw * .8) ?? 10 * e;
    const sx = step * this.k, sy = step * this.ky; if (!(sx > 6 && sy > 6) || !Number.isFinite(sx)) return;
    if (theme.grid === 'none') return;
    const x0 = this.ox % sx, y0 = this.oy % sy;
    if (theme.grid === 'lines') {   // 暗夜：细网格线，每 5 格一条粗一点
      const major = (v: number, o: number, st: number) => Math.abs(((v - o) / st) % 5) < .01 || Math.abs(Math.abs(((v - o) / st) % 5) - 5) < .01;
      g.lineWidth = 1 / theme.lw;
      for (let x = (x0 + sx) % sx; x < this.w; x += sx) { g.strokeStyle = major(x, this.ox, sx) ? '#e2dac8' : DOT; g.beginPath(); g.moveTo(Math.round(x) + .5, 0); g.lineTo(Math.round(x) + .5, this.h); g.stroke(); }
      for (let y = (y0 + sy) % sy; y < this.h; y += sy) { g.strokeStyle = major(y, this.oy, sy) ? '#e2dac8' : DOT; g.beginPath(); g.moveTo(0, Math.round(y) + .5); g.lineTo(this.w, Math.round(y) + .5); g.stroke(); }
      return;
    }
    g.fillStyle = DOT;
    for (let x = (x0 + sx) % sx; x < this.w; x += sx) for (let y = (y0 + sy) % sy; y < this.h; y += sy) g.fillRect(x - .7, y - .7, 1.4, 1.4);
  }
  /** 讲解标注：受力箭头、位移尺寸线 */
  private overlayArt(s: Snapshot) {
    const o = this.over, g = this.g, sim = this.sim!;
    // 位移：从这一问开始的位置到现在
    o.spans.forEach((id, i) => {
      const a = sampleAt(sim, o.from).bodies[id], b = s.bodies[id]; if (!a || !b) return;
      const isBoard = sim.geo.bodies.find((q) => q.id === id)?.kind === 'board', p0 = isBoard ? [a.x, a.y] as V2 : bodyPose(sim, this.f, id, sampleAt(sim, o.from)).c, p1 = isBoard ? [b.x, b.y] as V2 : bodyPose(sim, this.f, id, s).c, x0 = this.px(p0[0]), y0 = this.py(p0[1]), x1 = this.px(p1[0]), y1 = this.py(p1[1]), d = Math.hypot(b.x - a.x, b.y - a.y), r = this.radiusOf(id, s), lift = r + 26 + i * 26;
      if (Math.hypot(x1 - x0, y1 - y0) < 6) return;
      const L = Math.hypot(x1 - x0, y1 - y0), nx = (y1 - y0) / L, ny = -(x1 - x0) / L, sgn = ny < 0 ? 1 : -1, ox = nx * lift * sgn, oy = ny * lift * sgn;
      g.strokeStyle = '#5a4bb0'; g.fillStyle = '#5a4bb0'; g.lineWidth = 1.4; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0 + ox, y0 + oy); g.moveTo(x1, y1); g.lineTo(x1 + ox, y1 + oy); g.stroke(); g.setLineDash([]);
      this.arrow(x0 + ox, y0 + oy, x1 - x0, y1 - y0, '#5a4bb0'); this.arrow(x1 + ox, y1 + oy, x0 - x1, y0 - y1, '#5a4bb0');
      this.quantity(`${o.label ?? (/^[A-Za-z]\d?$/.test(id) ? `x_${id}` : 'x')} = ${d.toFixed(2)} m`, (x0 + x1) / 2 + ox - 20, (y0 + y1) / 2 + oy - 6, '#5a4bb0', 'left', true, false, undefined, .5);
    });
    if (o.gap) {
      const [ia, ib] = o.gap, A = this.screenOf(ia), B = this.screenOf(ib);
      if (A && B) { const a = s.bodies[ia], b = s.bodies[ib], y = Math.min(A[1], B[1]) - 46, d = Math.hypot(a.x - b.x, a.y - b.y); g.strokeStyle = '#5a4bb0'; g.lineWidth = 1.4; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(A[0], A[1]); g.lineTo(A[0], y); g.moveTo(B[0], B[1]); g.lineTo(B[0], y); g.stroke(); g.setLineDash([]); this.arrow(A[0], y, B[0] - A[0], 0, '#5a4bb0'); this.arrow(B[0], y, A[0] - B[0], 0, '#5a4bb0'); this.quantity(`${o.label ?? 'Δx'} = ${d.toFixed(2)} m`, (A[0] + B[0]) / 2 - 24, y - 6, '#5a4bb0', 'left', true, false, undefined, .5); }
    }
  }
  /** 开关和讲解选中的物体共用同一组分力、合力和本问线性比例。 */
  /** 质量比别的物体大十万倍以上：题目里“固定”的东西用大质量代替，它的受力没有物理意义，不画 */
  private isAnchor(id: string) {
    const bs = this.sim!.geo.bodies, me = bs.find((q) => q.id === id); if (!me) return false;
    const others = bs.filter((q) => q.id !== id && q.m > 0).map((q) => q.m); return others.length > 0 && me.m > 1e5 * Math.min(...others);
  }
  /** 打开“受力”时默认画谁：所求物体；没有就取第一个会动的小物体。其他物体等学生点它再画。 */
  private forceFocus(s: Snapshot) {
    const ok = (id: string | null | undefined) => !!id && !!s.bodies[id]?.fs && !this.isAnchor(id);
    if (ok(this.focusId)) return this.focusId!;
    const bs = this.sim!.geo.bodies; return (bs.find((q) => q.kind !== 'board' && ok(q.id)) ?? bs.find((q) => ok(q.id)))?.id ?? null;
  }
  /**
   * 受力图（通用规则）：箭头一律从受力物体的质心出发（同受力分析图），长度按同一比例，不为了让标签好放而把箭头挪走；挤的时候只挪文字。
   * 同一方向的几个力并排错开几个像素，免得完全重合。
   */
  private drawForces(s: Snapshot) {
    const ids = new Set(this.over.forces); if (this.flags.force) { const f = this.forceFocus(s); if (f) ids.add(f); }
    // 比例只按这次画出受力的物体（整段时间里）的最大力定：只画所求物体时，别的物体的大力不会把它的箭头压短
    const key = [...ids].sort().join('|'); if (this.fmaxKey !== key) { this.fmaxKey = key; this.fmax = forceMax(this.sim!, this.w0, this.w1, (id) => this.isAnchor(id) || !ids.has(id)); }
    for (const id of ids) {
      const b = s.bodies[id], point = this.centerOf(id, s); if (!point || !b?.fs || this.isAnchor(id)) continue;
      const radius = this.radiusOf(id, s), board = this.sim!.geo.bodies.find((q) => q.id === id)?.kind === 'board';
      const glyphs = forceGlyphs(b.fs.length + 1 >= 8 ? groupDenseForces(b.fs) : b.fs, this.fmax, this.arrowK, this.symbolsOnly, this.massSym[id]);
      mergeEqualResultant(glyphs);
      for (const glyph of glyphs.filter((a) => !a.magnitude)) { this.quantity(glyph.label, point[0] + radius + 10, point[1] + radius + 14, glyph.color, 'left', true, false, undefined, 1, true, `force:${id}:sum`); this.qa?.forceArrows.push({ ...glyph, body: id, x0: point[0], y0: point[1], x1: point[0], y1: point[1] }); }
      // 和学生画受力分析一样从质心出发；同向的力共用一条线，太短的拉长到刚露出物体（规则见 layoutForceLines）
      for (const { glyph, ux, uy, len, label, bumped } of layoutForceLines(glyphs, (g) => [g.x / g.magnitude, -g.y / g.magnitude], board ? 40 : radius + 12, this.lineOrder, id)) {
          const [x, y] = point;
          this.arrow(x, y, ux * len, uy * len, PAPER_HALO, undefined, 1, true, Math.min(2.3, Math.max(1.5, glyph.width * .72)) + 2.5);   // 白边跟着细杆变细
          this.arrow(x, y, ux * len, uy * len, glyph.color, label, 1, false, manim() ? glyph.width * .8 : glyph.width, `force:${id}:${glyph.resultant ? 'sum' : glyph.by ?? 'external'}`);
          this.qa?.forceArrows.push({ ...glyph, label, length: len, schematic: glyph.schematic || bumped, body: id, x0: x, y0: y, x1: x + ux * len, y1: y + uy * len });
      }
    }
  }
  /** 题图上的字母和参考线 */
  private notesArt() {
    const g = this.g;
    for (const n of this.sim!.notes ?? []) {
      if (n.line) { this.line(n.line, '#6f7a78', 1.3, n.dash === false ? [] : [6, 5]); if (n.text) this.letter(n.text, this.px(n.line[1][0]) + 6, this.py(n.line[1][1]) - 20); }
      else if (n.at && this.w < 520 && (n.text?.length ?? 0) > 8) continue;   // 手机上放不下整句话的标注，挤成一堆反而盖住图；题干和步骤里都有
      else if (n.at) { const x = this.px(n.at[0]), y = this.py(n.at[1]); g.fillStyle = INK; g.beginPath(); g.arc(x, y, 2.8, 0, 7); g.fill(); this.taken.push({ x: x - 3, y: y - 3, w: 6, h: 6 }); if (n.text && /^[A-Z]['′]?$/.test(n.text)) this.pointNames.add(n.text); if (n.text) this.letter(n.text, x + 6, y - 21); }
    }
  }
  /** 高处的轨道画成落到地面的台体，和试卷上的平台一样 */
  private bases() {
    if (!this.supports) return; const g = this.g;
    g.fillStyle = BASE; g.strokeStyle = '#b9b09a'; g.lineWidth = 1;
    for (const f of this.supports.fills) { g.beginPath(); f.forEach((p, i) => { const x = this.px(p[0]), y = this.py(p[1]); if (i) g.lineTo(x, y); else g.moveTo(x, y); }); g.closePath(); g.fill(); g.stroke(); }
  }
  /** 实验室交来的图元：这里只管画 */
  private prims(list: Prim[]) {
    const g = this.g;
    for (const original of list) {
      const p = original.k === 'text' && this.symbolsOnly ? { ...original, s: symbolicReading(original.s) } : original;
      g.setLineDash([]);
      if (p.k === 'line') {
        if (p.p.length < 2) continue;
        g.beginPath(); p.p.forEach((q, i) => { const x = this.px(q[0]), y = this.py(q[1]); if (i) g.lineTo(x, y); else g.moveTo(x, y); }); if (p.close) g.closePath();
        if (p.fill) { g.fillStyle = p.fill; g.fill(); }
        if (p.c) { g.strokeStyle = p.c; g.lineWidth = p.w ?? 2; g.setLineDash(p.dash ?? []); g.stroke(); g.setLineDash([]); if (this.sim?.board && !p.dash?.length) for (let i=1; i<p.p.length; i++) this.block(this.px(p.p[i-1][0]), this.py(p.p[i-1][1]), this.px(p.p[i][0]), this.py(p.p[i][1])); }
        if (p.arrow) { const a = p.p.at(-2)!, b = p.p.at(-1)!, x0 = this.px(a[0]), y0 = this.py(a[1]), x1 = this.px(b[0]), y1 = this.py(b[1]), L = Math.hypot(x1 - x0, y1 - y0); if (L > 2) { const ux = (x1 - x0) / L, uy = (y1 - y0) / L, hd = 10; g.fillStyle = p.c ?? INK; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x1 - ux * hd - uy * hd * .45, y1 - uy * hd + ux * hd * .45); g.lineTo(x1 - ux * hd + uy * hd * .45, y1 - uy * hd - ux * hd * .45); g.closePath(); g.fill(); } }
      } else if (p.k === 'circle') {
        const r = p.rp ?? (p.r ?? 0) * this.k; g.beginPath(); g.arc(this.px(p.at[0]), this.py(p.at[1]), Math.max(r, .5), 0, 7);
        if (p.fill) { g.fillStyle = p.fill; g.fill(); } if (p.c) { g.strokeStyle = p.c; g.lineWidth = p.w ?? 1.2; g.setLineDash(p.dash ?? []); g.stroke(); g.setLineDash([]); }
      } else if (p.k === 'rect') {
        const x = this.px(p.x0), y = this.py(p.y1), w = (p.x1 - p.x0) * this.k, h = (p.y1 - p.y0) * this.ky;
        if (p.fill) { g.fillStyle = p.fill; g.fillRect(x, y, w, h); } if (p.c) { g.strokeStyle = p.c; g.lineWidth = p.w ?? 1.2; g.setLineDash(p.dash ?? []); g.strokeRect(x, y, w, h); g.setLineDash([]); if (this.sim?.board) { this.block(x, y, x+w, y); this.block(x+w, y, x+w, y+h); this.block(x+w, y+h, x, y+h); this.block(x, y+h, x, y); } }
      } else if (p.k === 'text') {
        const size = Math.max(13, p.size ?? 13), x = this.px(p.at[0]) + (p.dx ?? 0), y = this.py(p.at[1]) + (p.dy ?? 0);
        const font = `${p.bold ? 600 : 500} ${size}px ${MATH.replace('"Songti SC"', '"PingFang SC"')}`; g.font = font; const w = g.measureText(p.s).width + 4, al = p.align ?? 'center', left = al === 'center' ? x - w / 2 : al === 'right' ? x - w : x;
        if (p.pin) { g.font = font; g.textAlign = 'left'; g.fillStyle = p.c ?? INK; g.fillText(p.s, left + 2, y); this.taken.push({ x: left, y: y - size * .85, w, h: size * 1.15 }); continue; }   // 物体身上的字：原地画，别的标签让开它
        this.labels.push({ x: left, y: y - size * .85, w, h: size * 1.15, pri: 1, near: true, key: 'p' + p.s, optional: false, ...(p.follow ? { tip: [this.px(p.at[0]), this.py(p.at[1])] as [number, number] } : {}), draw: (a, b) => { g.font = font; g.textAlign = 'left'; g.fillStyle = p.c ?? INK; g.fillText(p.s, a + 2, b + size * .85); } });
      } else if (p.k === 'nucleus') {
        if (p.label && THUMB) continue;   // 缩略图上不写字，图例也不画
        const x = this.px(p.at[0]), y = this.py(p.at[1]), r = Math.max(p.r * this.k, 2);
        if (p.label) { g.font = `500 13px ${CJK}`; g.textAlign = 'left'; g.fillStyle = INK; g.fillText(p.label, x + r + 6, y + 5); }
        if (!p.A) {   // 电子、正电子：正负号画成线，不当文字
          const R = Math.max(r, 7), s = R * .5; g.beginPath(); g.arc(x, y, R, 0, 7); g.fillStyle = p.Z < 0 ? '#2f6db5' : '#c2453c'; g.fill();
          g.strokeStyle = '#ffffff'; g.lineWidth = 1.8; g.beginPath(); g.moveTo(x - s, y); g.lineTo(x + s, y); if (p.Z > 0) { g.moveTo(x, y - s); g.lineTo(x, y + s); } g.stroke(); continue;
        }
        for (const b of nucleons(p.A, p.Z)) {
          const X = x + b.x * r, Y = y + b.y * r;
          g.beginPath(); g.arc(X, Y, r, 0, 7); g.fillStyle = b.proton ? '#c2453c' : '#8796a1'; g.fill(); g.strokeStyle = '#1a262a55'; g.lineWidth = Math.min(1, r * .14); g.stroke();
          if (r > 3.5) { g.beginPath(); g.arc(X - r * .32, Y - r * .34, r * .26, 0, 7); g.fillStyle = keepColor('#fffffe55'); g.fill(); }   // 高光在深色主题里也是亮的
        }
      } else if (p.k === 'nuclide') {
        const y = this.py(p.at[1]); this.nuclide(p.parts, this.px(p.at[0]) + (p.dx ?? 0), p.foot ? Math.min(y + 40, this.h - 58) : y + (p.dy ?? 0), p.size ?? 17, p.c ?? INK, p.notes, p.side);
      }
      else if (p.k === 'angle') {
        const x = this.px(p.at[0]), y = this.py(p.at[1]), r = p.rp ?? 26; let a0 = -p.a0, a1 = -p.a1; let d = a1 - a0; if (!Number.isFinite(d)) continue; d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI;   /* 用取整代替逐圈减 2π：角度是天文数字时 while 循环会永远转下去，页面卡死 */
        g.strokeStyle = p.c ?? FORCE; g.lineWidth = 1.4; g.beginPath(); g.arc(x, y, r, a0, a0 + d, d < 0); g.stroke();
        if (p.s) { const m = a0 + d / 2, s2 = p.s, c2 = p.c ?? FORCE; g.font = `500 13px ${MATH}`; const w = g.measureText(s2).width + 4, cx = x + Math.cos(m) * (r + 17), cy = y + Math.sin(m) * (r + 17); this.labels.push({ x: cx - w / 2, y: cy - 8, w, h: 16, pri: 1, near: true, key: 'a' + s2, optional: false, draw: (a, b) => { g.font = `500 13px ${MATH}`; g.textAlign = 'left'; g.fillStyle = c2; g.fillText(s2, a + 2, b + 12); } }); }
      } else if (p.k === 'field' || p.k === 'efield') {
        const x0 = Math.max(this.px(p.x0), 0), x1 = Math.min(this.px(p.x1), this.w), y0 = Math.max(this.py(p.y1), 0), y1 = Math.min(this.py(p.y0), this.h);
        if (x1 <= x0 || y1 <= y0 || (p.k === 'field' && Math.abs(p.B) < 1e-30)) continue;
        g.save(); g.beginPath();
        if (p.circle) g.arc(this.px(p.circle[0]), this.py(p.circle[1]), p.circle[2] * this.k, 0, 7);
        else if (p.poly) p.poly.forEach((q, i) => { const x = this.px(q[0]), y = this.py(q[1]); if (i) g.lineTo(x, y); else g.moveTo(x, y); });
        else g.rect(x0, y0, x1 - x0, y1 - y0);
        g.closePath(); const isB = p.k === 'field' || !!p.magnetic; g.fillStyle = isB ? '#687b7d0e' : '#8a795d10'; g.fill(); g.strokeStyle = isB ? '#687b7d88' : '#8a795d88'; g.lineWidth = 1.3; g.setLineDash([6, 5]); if (p.poly || p.circle) g.stroke(); g.setLineDash([]); g.clip();
        if (p.k === 'field') { const up = p.B >= 0; g.strokeStyle = g.fillStyle = '#687b7d77'; g.lineWidth = 1.4; for (let x = x0 + 22; x < x1; x += 44) for (let y = y0 + 22; y < y1; y += 44) { if (up) { g.beginPath(); g.arc(x, y, 2.6, 0, 7); g.fill(); } else { g.beginPath(); g.moveTo(x - 4.5, y - 4.5); g.lineTo(x + 4.5, y + 4.5); g.moveTo(x + 4.5, y - 4.5); g.lineTo(x - 4.5, y + 4.5); g.stroke(); } } }
        else { const m = Math.hypot(p.E[0], p.E[1]) || 1, ux = p.E[0] / m, uy = -p.E[1] / m; for (let x = x0 + 30; x < x1; x += 60) for (let y = y0 + 30; y < y1; y += 60) this.arrow(x - ux * 13, y - uy * 13, ux * 26, uy * 26, p.magnetic ? '#687b7d77' : '#8a795d77', undefined, 1, true); }
        g.restore();
      }
    }
  }
  /** 核素符号和核反应方程：质量数在左上、电荷数在左下。太宽时整行缩小到放得下；说明文字放得下就排一行，放不下一条一行 */
  private nuclide(parts: NuclidePart[], cx: number, y: number, size: number, color: string, notes: string[] = [], side?: 'l' | 'r') {
    if (THUMB) return;   // 缩略图上看不清字
    const g = this.g, face = MATH.replace('"Songti SC"', '"PingFang SC"'), sign = (n?: number) => n === undefined ? '' : String(n).replace('-', '−');
    const at = (s: number) => {   // 按字号 s 排一遍，记下每一段的位置
      const big = `500 ${s}px ${face}`, small = `500 ${Math.max(9.5, s * .66)}px ${face}`, wide = (t: string, f: string) => { g.font = f; return t ? g.measureText(t).width : 0; }; let x = 0;
      const items = parts.map((p) => {
        if (typeof p === 'string') { const it = { big, small, x, lead: p, w0: wide(p, big), wn: 0, A: '', Z: '', s: '' }; x += it.w0; return it; }
        const A = sign(p.A), Z = sign(p.Z), lead = p.n && p.n > 1 ? `${p.n} ` : '', w0 = wide(lead, big), wn = Math.max(wide(A, small), wide(Z, small)), it = { big, small, x, lead, w0, wn, A, Z, s: p.s }; x += w0 + wn + 1 + wide(p.s, big); return it;
      });
      return { items, w: x };
    };
    const room = this.w - 20; let fit = size, row = at(size); if (row.w > room) { fit = Math.max(11, size * room / row.w); row = at(fit); }
    const x0 = Math.min(Math.max(side === 'r' ? cx : side === 'l' ? cx - row.w : cx - row.w / 2, 10), Math.max(10, this.w - 10 - row.w));
    g.fillStyle = color; g.textAlign = 'left';
    for (const it of row.items) {
      let x = x0 + it.x; g.font = it.big; if (it.lead) g.fillText(it.lead, x, y); x += it.w0; if (!it.s) continue;
      g.font = it.small; this.small = true; const right = (t: string) => x + it.wn - g.measureText(t).width; if (it.A) g.fillText(it.A, right(it.A), y - fit * .42); if (it.Z) g.fillText(it.Z, right(it.Z), y + fit * .24); this.small = false;
      g.font = it.big; g.fillText(it.s, x + it.wn + 1, y);
    }
    this.taken.push({ x: x0 - 2, y: y - fit * 1.1, w: row.w + 4, h: fit * 1.5 });
    if (!notes.length) return;
    g.font = `500 13px ${face}`; g.fillStyle = SOFT; const lines: string[] = [];
    for (const s of notes) { const more = lines.length ? `${lines.at(-1)}　　${s}` : ''; if (more && g.measureText(more).width <= room) lines[lines.length - 1] = more; else lines.push(s); }
    lines.forEach((s, i) => { const w = g.measureText(s).width, x = Math.max(10, Math.min(cx - w / 2, this.w - 10 - w)), Y = y + fit * .5 + 18 + i * 19; g.fillText(s, x, Y); this.taken.push({ x, y: Y - 13, w, h: 17 }); });
  }
  private line(pts: V2[], color = INK, width = 2, dash: number[] = []) {
    const g = this.g; g.strokeStyle = color; g.lineWidth = width; g.setLineDash(dash); g.beginPath();
    pts.forEach((p, i) => (i ? g.lineTo(this.px(p[0]), this.py(p[1])) : g.moveTo(this.px(p[0]), this.py(p[1])))); g.stroke(); g.setLineDash([]);
    if (this.sim?.board) for (let i = 1; i < pts.length; i++) this.block(this.px(pts[i-1][0]), this.py(pts[i-1][1]), this.px(pts[i][0]), this.py(pts[i][1]));
  }
  /** 试卷上表示固定面的斜线：沿 p→q 在 side 一侧画短线 */
  /** 轨道上的关键点：空心小圆（底色填充 + 墨色细边），不像实心黑点那样抢眼 */
  private keyPoint(x: number, y: number) { const g = this.g; g.fillStyle = PAPER; g.strokeStyle = INK; g.lineWidth = 1.3; g.beginPath(); g.arc(x, y, 3.2, 0, 7); g.fill(); g.stroke(); }
  /** 粗糙段：在轨面上方（物体那一侧）撒两排细点 */
  private grains(p: V2, q: V2, side: number) {
    const g = this.g, a = [this.px(p[0]), this.py(p[1])], b = [this.px(q[0]), this.py(q[1])], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 4) return;
    const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L, nx = uy * side, ny = -ux * side; g.fillStyle = manim() ? '#b8a46e' : '#8a7a5a';
    for (let d = 3, k = 0; d < L - 2; d += 4.5, k++) { const o = k % 2 ? 2.2 : 4.2, j = ((k * 37) % 7) / 7 - .5; g.beginPath(); g.arc(a[0] + ux * (d + j) + nx * o, a[1] + uy * (d + j) + ny * o, k % 3 ? .9 : 1.1, 0, 7); g.fill(); }
  }
  private hatch(p: V2, q: V2, side: number) {
    const g = this.g, a = [this.px(p[0]), this.py(p[1])], b = [this.px(q[0]), this.py(q[1])], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 4) return;
    const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L, nx = -uy * side, ny = ux * side;
    if (manim()) return;   // 暗夜：轨道和地面是干净的单线，不画斜线
    // 纸面：斜线用浅灰细线、短一点，表示“这是固定面”就够了，不抢物体和箭头的视线
    // 斜线下面垫一条浅色实体带：读起来是“实心的固定面”，斜线仍然保留（物理题里斜线表示固定面）
    g.fillStyle = '#ece8df'; g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.lineTo(b[0] + nx * 6, b[1] + ny * 6); g.lineTo(a[0] + nx * 6, a[1] + ny * 6); g.closePath(); g.fill();
    g.strokeStyle = '#9d988d'; g.lineWidth = .9; g.beginPath();
    for (let d = 5; d < L; d += 8) { const x = a[0] + ux * d, y = a[1] + uy * d; g.moveTo(x, y); g.lineTo(x + (nx - ux) * 5.5, y + (ny - uy) * 5.5); }
    g.stroke();
  }
  private riddenCache = new Map<string, boolean>();
  /** 竖直、光滑、有物体沿着走的直线：竖直上抛、自由落体借它表示一维运动 */
  private guide(q: GeoSurface) {
    if (q.kind !== 'seg' || q.host || q.rough || q.belt !== undefined || q.rails !== undefined) return false;
    const L = Math.hypot(q.p1![0] - q.p0![0], q.p1![1] - q.p0![1]); if (Math.abs(q.p1![0] - q.p0![0]) > L * 1e-6) return false;
    let r = this.riddenCache.get(q.id); if (r === undefined) { r = this.sim!.samples.some((p) => Object.values(p.bodies).some((b) => b.on === q.id)); this.riddenCache.set(q.id, r); }
    return r;
  }
  /** 跟随镜头时沿参考线画刻度，镜头动的时候看得出物体在走 */
  private ruler(a: V2, b: V2, gap: number) {
    const g = this.g, L = Math.hypot(b[0] - a[0], b[1] - a[1]), raw = 34 / this.k, e = Math.pow(10, Math.floor(Math.log10(raw))), step = [1, 2, 5, 10].map((m) => m * e).find((v) => v >= raw)!;
    const u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], dig = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
    g.strokeStyle = '#a99f88'; g.lineWidth = 1; g.font = `13px ${MATH}`; g.fillStyle = SOFT; g.textAlign = 'left';
    for (let i = 0; i * step <= L + 1e-9; i++) {
      const d = i * step, x = this.px(a[0] + u[0] * d), y = this.py(a[1] + u[1] * d); if (y < -10 || y > this.h + 10 || x < -10 || x > this.w + 10) continue;
      const big = Math.abs(d / (step * 5) - Math.round(d / (step * 5))) < 1e-6; g.beginPath(); g.moveTo(x - (big ? 7 : 4), y); g.lineTo(x + (big ? 7 : 4), y); g.stroke();
      if ((big || step * this.k > 60) && (!this.symbolsOnly || i === 0)) { const t = this.symbolsOnly ? '0' : `${d.toFixed(dig)} m`, w = g.measureText(t).width, bx = x - gap - w, by = y - 8; if (this.reserved.some((r) => bx < r.x + r.w && bx + w > r.x && by < r.y + r.h && by + 14 > r.y)) continue; this.labels.push({x:bx,y:by,w,h:18,pri:2,near:true,key:`ruler:${a.join(',')}:${b.join(',')}:${d}`,optional:false,draw:(left,top)=>{g.font=`13px ${MATH}`;g.fillStyle=SOFT;g.textAlign='left';g.fillText(t,left,top+12);}}); }   // 被网页按钮盖住的刻度不写数
    }
  }
  private surface(q: GeoSurface, s: Snapshot) {
    const o = offsetOf(q, s), sh = (p: V2): V2 => [p[0] + o[0], p[1] + o[1]], g = this.g;
    if (q.kind === 'ground') {
      const y = q.y!, x0 = (0 - this.ox) / this.k, x1 = (this.w - this.ox) / this.k;
      const Y = this.py(y); if (!manim()) { const gr = g.createLinearGradient(0, Y, 0, Math.min(this.h, Y + 90)); gr.addColorStop(0, '#ebe7de'); gr.addColorStop(1, '#ebe7de00'); g.fillStyle = gr; g.fillRect(0, Y, this.w, 90); }
      this.line([[x0, y], [x1, y]], INK, manim() ? 2 : 1.6); this.hatch([x0, y], [x1, y], 1);
    } else if (q.kind === 'seg') {
      const a = sh(q.p0!), b = sh(q.p1!);
      if (q.belt !== undefined) this.belt(a, b, q.belt, s.t);
      else if (q.rails !== undefined) { const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / L * q.rails / 2, ny = (b[0] - a[0]) / L * q.rails / 2; for (const d of [1, -1]) this.line([[a[0] + nx * d, a[1] + ny * d], [b[0] + nx * d, b[1] + ny * d]], INK, 2.6); }
      else if (this.guide(q)) {   // 竖直方向的一维运动借用的直线：只是一条参考线，不是墙；上面走的是竖管时，线穿过管子中心
        const tube = this.sim!.geo.bodies.find((o) => s.bodies[o.id]?.on === q.id && this.isContainer(o.id) && Math.abs(Math.sin(s.bodies[o.id].ang)) > .7), L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        let sh: V2 = [0, 0];
        if (tube) { const c = this.centerOf(tube.id, s)!, w: V2 = [(c[0] - this.ox) / this.k, (this.oy - c[1]) / this.ky], n: V2 = [-(b[1] - a[1]) / L, (b[0] - a[0]) / L], d = (w[0] - a[0]) * n[0] + (w[1] - a[1]) * n[1]; sh = [n[0] * d, n[1] * d]; }
        const a2: V2 = [a[0] + sh[0], a[1] + sh[1]], b2: V2 = [b[0] + sh[0], b[1] + sh[1]];
        this.line([a2, b2], '#b9b09a', 1.2, [5, 6]);
        if (this.follow && s.bodies[this.follow.id]?.on === q.id) this.ruler(a2, b2, tube ? Math.max(this.cavity(tube.id, s) * this.k, 10) / 2 + 8 : 10);
      } else {
        if (!q.host) this.hatch(a, b, b[0] >= a[0] ? 1 : -1);
        this.line([a, b], INK, manim() ? 2.2 : 1.7);
        // 同一道题里有光滑段也有粗糙段时，粗糙段在轨面上撒一层细点（像砂纸），不再画成一根粗木棍
        if (q.rough && this.sim!.geo.surfaces.some((o) => o.kind === 'seg' && !o.rough && o.belt === undefined)) this.grains(a, b, b[0] >= a[0] ? 1 : -1);
      }
      const u = Math.atan2(b[1] - a[1], b[0] - a[0]) + Math.PI / 2, wl = 22 / this.k;
      if (this.guide(q)) {   // 两端的挡板就是地面和天花板：画宽，斜线画在外侧
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, d: V2 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], hw = Math.max(44, ...[...this.sim!.geo.bodies].filter((o) => this.isContainer(o.id)).map((o) => (this.cavity(o.id, s) + this.f.thick) * this.k * 1.6)) / this.k;
        for (const [e, p, out] of [[q.walls?.start, a, -1], [q.walls?.end, b, 1]] as const) if (e !== undefined) { const p1: V2 = [p[0] + d[1] * hw, p[1] - d[0] * hw], p2: V2 = [p[0] - d[1] * hw, p[1] + d[0] * hw]; this.line([p1, p2], INK, 2.2); const sx = this.px(p2[0]) - this.px(p1[0]), sy = this.py(p2[1]) - this.py(p1[1]), side = (-sy * (d[0] * out) + sx * (-d[1] * out)) > 0 ? 1 : -1; this.hatch(p1, p2, side); }
      } else for (const [e, p] of [[q.walls?.start, a], [q.walls?.end, b]] as const) if (e !== undefined) this.line([p, [p[0] + Math.cos(u) * wl, p[1] + Math.sin(u) * wl]], INK, 4);
    } else {
      const pts = surfacePoints(q).map(sh);
      if (q.tether) {   // 绳或杆的约束：只画悬点和当前的绳，走过的圆弧用虚线
        const c = sh(q.c!), x = this.px(c[0]), y = this.py(c[1]);
        this.line(pts, '#b9b09a', 1.2, [4, 5]);
        for (const b of this.sim!.geo.bodies) if (s.bodies[b.id]?.on === q.id) { const p = this.screenOf(b.id); if (p) { g.strokeStyle = q.tether === 'rod' ? '#8a5a24' : INK; g.lineWidth = q.tether === 'rod' ? 4 : 1.6; g.beginPath(); g.moveTo(x, y); g.lineTo(p[0], p[1]); g.stroke(); } }
        g.fillStyle = INK; g.beginPath(); g.arc(x, y, 3.5, 0, 7); g.fill(); g.lineWidth = 1; for (let i = -2; i <= 2; i++) { g.beginPath(); g.moveTo(x + i * 6 - 3, y - 6); g.lineTo(x + i * 6 + 3, y - 12); g.stroke(); } g.lineWidth = 2; g.beginPath(); g.moveTo(x - 16, y - 6); g.lineTo(x + 16, y - 6); g.stroke();
      } else if (q.side === 'tube') {
        const n = this.tubeHalf(q, s) / this.k, c = sh(q.c!);
        for (const r of [q.R! - n, q.R! + n]) this.line(pts.map((p) => { const d = Math.hypot(p[0] - c[0], p[1] - c[1]) || 1; return [c[0] + (p[0] - c[0]) / d * r, c[1] + (p[1] - c[1]) / d * r] as V2; }), INK, 1.6);
      } else {
        if (!q.host && !manim()) {   // 斜线画在轨道背后：物体在里侧时向外，在外侧时向里；下面垫同样的浅色实体带
          const c = sh(q.c!), out = q.side === 'outside' ? -1 : 1, n = Math.max(8, Math.round(q.R! * Math.abs(q.a1! - q.a0!) * this.k / 9));
          const at = (a: number, d = 0) => [this.px(c[0] + q.R! * Math.cos(a)) + Math.cos(a) * d, this.py(c[1] + q.R! * Math.sin(a)) - Math.sin(a) * d];
          g.fillStyle = '#ece8df'; g.beginPath(); for (let i = 0; i <= n; i++) { const p = at(q.a0! + (q.a1! - q.a0!) * i / n); i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]); } for (let i = n; i >= 0; i--) { const p = at(q.a0! + (q.a1! - q.a0!) * i / n, out * 6); g.lineTo(p[0], p[1]); } g.closePath(); g.fill();
          g.strokeStyle = '#9d988d'; g.lineWidth = .9; g.beginPath();
          for (let i = 0; i <= n; i++) { const a = q.a0! + (q.a1! - q.a0!) * i / n, [x, y] = at(a), d = out * 5.5, e = 4.5; g.moveTo(x, y); g.lineTo(x + Math.cos(a) * d - Math.sin(a) * e, y - Math.sin(a) * d - Math.cos(a) * e); }
          g.stroke();
        }
        this.line(pts, INK, manim() ? 2.2 : 1.7);
      }
    }
    // 轨道名是 AB、BCD 这样的字母时，把字母标到端点上，和题图对应
    const names = /^[A-Z]{2,4}$/.test(q.id) && q.kind !== 'ground' ? q.id.split('') : null;
    if (names) {
      const pts = q.kind === 'seg' ? [sh(q.p0!), sh(q.p1!)] : surfacePoints(q).map(sh), own = Object.keys(q.marks ?? {});
      names.forEach((n, i) => { if (own.includes(n)) return; const p = pts[Math.round(i / (names.length - 1) * (pts.length - 1))], x = this.px(p[0]), y = this.py(p[1]); if (this.pointNames.has(n) || !this.onScreen(x, y)) return; this.pointNames.add(n); this.keyPoint(x, y); this.taken.push({ x: x - 3, y: y - 3, w: 6, h: 6 }); this.letter(n, x + 6, y + 3); });
    }
    for (const [name, p] of Object.entries(q.marks ?? {})) {
      const m = sh(p as V2); if (!this.onScreen(this.px(m[0]), this.py(m[1]))) continue; this.keyPoint(this.px(m[0]), this.py(m[1]));
      this.taken.push({ x: this.px(m[0]) - 3, y: this.py(m[1]) - 3, w: 6, h: 6 }); if (this.pointNames.has(name)) continue;   // 同一个点名只写一次
      this.pointNames.add(name); this.letter(name, this.px(m[0]) + 6, this.py(m[1]) + 3);
    }
  }
  /** 点在画面里（画面外的点不写字母，免得字母被挤到边上、对不上位置） */
  private onScreen(x: number, y: number) { return x >= 2 && x <= this.w - 2 && y >= 2 && y <= this.h - 2; }
  private belt(a: V2, b: V2, speed: number, t: number) {
    const g = this.g, A = [this.px(a[0]), this.py(a[1])], B = [this.px(b[0]), this.py(b[1])], L = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1, ux = (B[0] - A[0]) / L, uy = (B[1] - A[1]) / L, R = 11, nx = -uy, ny = ux;
    g.strokeStyle = INK; g.lineWidth = 2; const dn = (ux >= 0 ? 1 : -1);
    for (const off of [0, 2 * R]) { g.beginPath(); g.moveTo(A[0] + nx * dn * off, A[1] + ny * dn * off); g.lineTo(B[0] + nx * dn * off, B[1] + ny * dn * off); g.stroke(); }
    for (const p of [A, B]) { const cx = p[0] + nx * dn * R, cy = p[1] + ny * dn * R; g.beginPath(); g.arc(cx, cy, R, 0, 7); g.stroke(); const ang = t * speed * this.k / R; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(ang) * R, cy + Math.sin(ang) * R); g.stroke(); }
    const step = 26, ph = ((t * speed * this.k) % step + step) % step; g.fillStyle = SOFT;
    for (let d = ph; d < L; d += step) g.fillRect(A[0] + ux * d - 1, A[1] + uy * d - 1, 3, 3);
  }
  private railWidth(on: string | null) { return this.sim!.geo.surfaces.find((q) => q.id === on)?.rails ?? 1; }
  /** 场区：叉和点表示磁场方向，箭头表示电场方向 */
  private fieldsArt() {
    const g = this.g;
    for (const f of this.sim!.em ?? []) {
      if (f.kind === 'Q') { const x = this.px(f.at![0]), y = this.py(f.at![1]), pos = (f.Q ?? 0) >= 0, c = pos ? '#c8322b' : '#1668d6';
        g.strokeStyle = c + '55'; g.lineWidth = 1.2; for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6; g.beginPath(); g.moveTo(x + Math.cos(a) * 20, y + Math.sin(a) * 20); g.lineTo(x + Math.cos(a) * 120, y + Math.sin(a) * 120); g.stroke(); }
        g.fillStyle = c; g.beginPath(); g.arc(x, y, 15, 0, 7); g.fill(); this.text(pos ? '+' : '−', x, y + 7, '700 20px "Times New Roman", serif', '#fff'); continue; }
      const q = f.rect, cc = f.circle; let [x0, y0, x1, y1] = [0, 0, this.w, this.h];
      g.save();
      if (q) { x0 = this.px(q[0]); x1 = this.px(q[2]); y0 = this.py(q[3]); y1 = this.py(q[1]); g.beginPath(); g.rect(x0, y0, x1 - x0, y1 - y0); g.clip(); }
      if (cc) { const r = cc[2] * this.k, x = this.px(cc[0]), y = this.py(cc[1]); x0 = x - r; x1 = x + r; y0 = y - r; y1 = y + r; g.beginPath(); g.arc(x, y, r, 0, 7); g.clip(); }
      const isB = f.kind === 'B'; g.fillStyle = isB ? '#1668d60f' : '#d9730d10'; if (q || cc) g.fillRect(x0, y0, x1 - x0, y1 - y0);
      const whole = !q && !cc, many = (this.sim!.em ?? []).filter((x) => !x.rect && !x.circle && x.kind !== 'Q').length > 1;
      const step = (isB ? 46 : 58) * (whole ? (many ? 2 : 1.4) : 1), up = (f.B ?? 0) >= 0, E = f.E ?? [0, 0], m = Math.hypot(E[0], E[1]) || 1;
      for (let x = x0 + step / 2; x < x1; x += step) for (let y = y0 + step / 2; y < y1; y += step) {
        if (isB) { g.strokeStyle = g.fillStyle = whole ? '#1668d644' : '#1668d666'; g.lineWidth = 1.6; if (up) { g.beginPath(); g.arc(x, y, 3, 0, 7); g.fill(); } else { g.beginPath(); g.moveTo(x - 5, y - 5); g.lineTo(x + 5, y + 5); g.moveTo(x + 5, y - 5); g.lineTo(x - 5, y + 5); g.stroke(); } }
        else this.arrow(x - E[0] / m * 14, y + E[1] / m * 14, E[0] / m * 28, -E[1] / m * 28, whole ? '#8a795d55' : '#8a795d77', undefined, 1, true);
      }
      g.restore();
      if (q || cc) { g.strokeStyle = isB ? '#1668d6aa' : '#d9730daa'; g.lineWidth = 1.5; g.setLineDash([6, 5]); g.beginPath(); if (q) g.rect(x0, y0, x1 - x0, y1 - y0); else g.arc((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, 0, 7); g.stroke(); g.setLineDash([]); }
      { const lx = q || cc ? x0 + 6 : 18, ly = q || cc ? y0 + 6 : this.h - 74, col = isB ? '#1668d6' : '#d9730d', sym = isB ? 'B' : 'E';   // 场的符号也参与避让，不压住物体名
        this.labels.push({ x: lx, y: ly, w: 18, h: 22, pri: 1.5, near: true, key: 'field' + sym, optional: false, draw: (a, b) => this.text(sym, a + 9, b + 17, 'italic 600 19px "Times New Roman", serif', col) }); }
    }
  }
  private flow: Record<string, number> = {}; private lastNow = 0;
  /** 电路图：每个元件画在两节点之间，电流用沿导线移动的小点表示，速度和电流成正比 */
  private circuit(s: Snapshot, now: number) {
    const c = this.sim!.circuit!, f = s.circuit!, g = this.g, dt = Math.min(.05, (now - this.lastNow) / 1000) || 0; this.lastNow = now;
    const imax = Math.max(1e-9, ...this.snaps.flatMap((p) => Object.values(p.circuit?.I ?? {}).map(Math.abs)));
    // 接在同一对节点上的几个元件（并联的电阻和电压表）原来画在同一段线上、叠成一个：按出现顺序往两侧错开，画成并排的支路
    const pairKey = (e: { a: string; b: string }) => [e.a, e.b].sort().join('|'), pairN = new Map<string, number>(), pairI = new Map<string, number>();
    for (const e of c.elements) if (e.a !== e.b) pairN.set(pairKey(e), (pairN.get(pairKey(e)) ?? 0) + 1);
    for (const e of c.elements) {
      const A = c.nodes[e.a], B = c.nodes[e.b], a = [this.px(A[0]), this.py(A[1])], b = [this.px(B[0]), this.py(B[1])]; let out: [number, number] | null = null;
      { const key = pairKey(e), n = pairN.get(key) ?? 1, k = pairI.get(key) ?? 0; pairI.set(key, k + 1);
        if (n > 1) { const L0 = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, o = (k - (n - 1) / 2) * Math.min(56, L0 * .45), nx = -(b[1] - a[1]) / L0 * o, ny = (b[0] - a[0]) / L0 * o;
          if (o) { g.strokeStyle = INK; g.lineWidth = 2.2; g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(a[0] + nx, a[1] + ny); g.moveTo(b[0], b[1]); g.lineTo(b[0] + nx, b[1] + ny); g.stroke(); a[0] += nx; a[1] += ny; b[0] += nx; b[1] += ny; out = [nx / Math.abs(o), ny / Math.abs(o)]; } } }
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L, mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, gap = e.kind === 'wire' ? 0 : Math.min(30, L * .28);
      const I = f.I[e.id] ?? 0, U = f.U[e.id] ?? 0, glow = Math.abs(I) / imax;
      g.strokeStyle = INK; g.lineWidth = 2.2; g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(mx - ux * gap, my - uy * gap); g.moveTo(mx + ux * gap, my + uy * gap); g.lineTo(b[0], b[1]); g.stroke();
      this.flow[e.id] = (this.flow[e.id] ?? 0) + (e.kind === 'battery' ? -I : I) / imax * 70 * dt;
      if (Math.abs(I) > imax * 1e-4 && e.kind !== 'voltmeter') { g.fillStyle = '#d8332a'; const ph = ((this.flow[e.id] % 24) + 24) % 24; for (let d = ph; d < L; d += 24) { if (Math.abs(d - L / 2) < gap) continue; g.beginPath(); g.arc(a[0] + ux * d, a[1] + uy * d, 2.8, 0, 7); g.fill(); } }
      g.save(); g.translate(mx, my); g.rotate(Math.atan2(uy, ux)); g.strokeStyle = INK; g.fillStyle = PAPER; g.lineWidth = 2;
      if (e.kind === 'R' || e.kind === 'rheostat') { g.beginPath(); g.rect(-gap, -9, 2 * gap, 18); g.fill(); g.stroke(); if (e.kind === 'rheostat') { g.beginPath(); g.moveTo(-gap * .8, 15); g.lineTo(gap * .8, -15); g.stroke(); } }
      else if (e.kind === 'lamp') { g.fillStyle = `rgba(255,196,60,${.15 + .8 * glow})`; g.beginPath(); g.arc(0, 0, 15, 0, 7); g.fill(); g.stroke(); g.beginPath(); g.moveTo(-10, -10); g.lineTo(10, 10); g.moveTo(10, -10); g.lineTo(-10, 10); g.stroke(); }
      else if (e.kind === 'ammeter' || e.kind === 'voltmeter') { g.beginPath(); g.arc(0, 0, 16, 0, 7); g.fill(); g.stroke(); g.rotate(-Math.atan2(uy, ux)); this.text(e.kind === 'ammeter' ? 'A' : 'V', 0, 7, `600 19px ${MATH}`, INK); }
      else if (e.kind === 'battery') { g.beginPath(); g.moveTo(-5, -18); g.lineTo(-5, 18); g.stroke(); g.lineWidth = 4; g.beginPath(); g.moveTo(5, -9); g.lineTo(5, 9); g.stroke(); }
      else if (e.kind === 'capacitor') { g.beginPath(); g.moveTo(-5, -15); g.lineTo(-5, 15); g.moveTo(5, -15); g.lineTo(5, 15); g.stroke(); }
      else if (e.kind === 'switch') { const on = Math.abs(U) < 1e-3 && true; g.beginPath(); g.arc(-gap, 0, 3, 0, 7); g.arc(gap, 0, 3, 0, 7); g.fill(); g.stroke(); g.beginPath(); g.moveTo(-gap, 0); g.lineTo(gap, on ? 0 : -gap * .8); g.stroke(); }
      g.restore();
      // 错开的并联支路：名字和读数写在支路外侧，不写到相邻支路上
      if (e.kind !== 'wire') { const side = out && (Math.abs(out[0]) > Math.abs(out[1]) ? (out[0] < 0 ? 'left' : 'right') : (out[1] > 0 ? 'down' : 'up')), vertical = side ? side === 'left' || side === 'right' : Math.abs(uy) > Math.abs(ux), lx = mx + (side === 'left' ? -26 : vertical ? 26 : 0), ly = my + (side === 'down' ? 40 : vertical ? 0 : -24), al: CanvasTextAlign = side === 'left' ? 'right' : vertical ? 'left' : 'center';
        this.name(e.id, lx, ly - (vertical ? 9 : 16), INK, 15, al);
        const read = e.kind === 'voltmeter' ? `${Math.abs(U).toFixed(2)} V` : e.kind === 'ammeter' ? `${Math.abs(I).toFixed(2)} A` : e.kind === 'switch' ? '' : `${Math.abs(U).toFixed(2)} V  ${Math.abs(I).toFixed(2)} A`;
        this.text(this.symbolsOnly ? symbolicReading(read) : read, lx, ly + (vertical ? 9 : 2), '500 13px "Times New Roman", serif', '#c8322b', al); }
    }
    g.fillStyle = INK; for (const p of Object.values(c.nodes)) { g.beginPath(); g.arc(this.px(p[0]), this.py(p[1]), 3, 0, 7); g.fill(); }
  }
  /** 管道半宽（像素）：按管里小球画出来的半径留一点缝，球贴着管壁走，不悬在中间 */
  private tubeHalf(g: GeoSurface, now?: Snapshot) {
    // 管里有球时按它此刻画出来的半径（和画球用同一个函数）；没有时用第一次走进这段管的物体的半径，缓存到换题为止
    const key = `${g.id}@${this.k.toFixed(4)}`; this.tubeCache ??= new Map();
    const inside = now && Object.keys(now.bodies).find((b) => now.bodies[b].on === g.id);
    if (inside) { const half = this.radiusOf(inside, now!) + 1.5; this.tubeCache.set(key, half); return half; }
    if (this.tubeCache.has(key)) return this.tubeCache.get(key)!;
    let r = 0; const sim = this.sim!;
    for (const snap of [sim.start, ...sim.samples]) { const id = Object.keys(snap.bodies).find((b) => snap.bodies[b].on === g.id); if (id) { r = this.radiusOf(id, snap); break; } }
    const half = (r || Math.max(Math.min(9, this.capPx(this.k)), Math.min(this.f.body, g.R! * 0.9) * this.k / 2)) + 1.5;
    this.tubeCache.set(key, half); return half;
  }
  private tubeCache?: Map<string, number>;
  private bodyRadius() { return Math.max(Math.min(11, this.capPx(this.k)), Math.min(26, this.f.body * this.k / 2)); }
  /** 只画离开轨道后的路径；在轨道上的物体，轨道本身就是路径 */
  private trails(s: Snapshot) {
    for (const p of this.paths) { const done = p.pts.filter((q) => q[2] <= s.t + 1e-12); if (done.length > 1) this.line(done.map((q) => [q[0], q[1]] as V2), p.color, 1.7, [5, 5]); }
  }
  private radiusOf(id: string, s: Snapshot) {
    const p = bodyPose(this.sim!, this.f, id, s), host = s.bodies[id]?.on, L = host && this.isContainer(host) ? this.sim!.geo.bodies.find((b) => b.id === host)!.L : 0;
    const own = this.sim!.geo.bodies.find((q)=>q.id===id)!;
    let radius = Math.max(p.size * this.k / 2, Math.min(L ? Math.min(9, L * this.k * .3) : 9, this.capPx(this.k)));
    if (!own.L) for (const other of this.sim!.geo.bodies) {
      const a=s.bodies[id], b=s.bodies[other.id]; if(other.id===id || other.kind==='board' || !a || !b)continue;
      const real=Math.hypot(a.x-b.x,a.y-b.y), contact=((own.L||0)+(other.L||0))/2;
      if(real<=contact*1.05+1e-9)continue;
      const q=bodyPose(this.sim!,this.f,other.id,s), d=Math.hypot(p.c[0]-q.c[0],p.c[1]-q.c[1])*this.k;
      if(d>1e-9) radius=Math.min(radius,Math.max(other.L ? (d-other.L*this.k/2)*.9 : d*.45,0));
    }
    return radius;
  }
  private body(id: string, i: number, s: Snapshot) {
    const q = this.sim!.geo.bodies.find((b) => b.id === id)!, b = s.bodies[id]; if (!b) return;
    const g = this.g, pose = bodyPose(this.sim!, this.f, id, s), color = COLORS[i % COLORS.length], x = this.px(pose.c[0]), y = this.py(pose.c[1]), box0 = q.kind === 'board' ? hostBox(this.sim!, id, this.f.size) : null,
      // 管道画成两道壁（中心线两侧各 tw），方框的左右和顶也要包住管壁；底边不动（贴着下面的支撑）
      tw = Math.max(0, ...this.sim!.geo.surfaces.filter((g) => g.host === id && g.side === 'tube').map((g) => this.tubeHalf(g, s))) / this.k,
      more = Math.max(0, tw - this.f.size * 0.8), box = box0 && more ? { ...box0, x0: box0.x0 - more, x1: box0.x1 + more, y1: box0.y1 + more } : box0;
    if (this.qa) { const Lp = pose.length * this.k, H = Math.max(9, pose.size * this.k), ca = Math.cos(pose.ang), sa = Math.sin(pose.ang); this.qa.bodies.push({ id, kind: q.kind, x, y, r: q.kind === 'board' ? 0 : this.radiusOf(id, s), hw: q.kind === 'board' ? Math.abs(ca) * Lp / 2 + Math.abs(sa) * H / 2 : 0, hh: q.kind === 'board' ? Math.abs(sa) * Lp / 2 + Math.abs(ca) * H / 2 : 0, wx: b.x, wy: b.y, size: q.L || 0, on: b.on ?? null, inset: this.qaInset }); }
    if (!box && q.kind !== 'board' && (x < -40 || x > this.w + 40 || y < -40 || y > this.h + 40)) return;   // 在画面外：不画，名字也不挤到边上
    if (box) { const a = this.px(b.x + box.x0), c = this.py(b.y + box.y1); g.strokeStyle = manim() ? INK : '#8f7448'; g.lineWidth = manim() ? 2 : 1.4; g.fillStyle = manim() ? '#f0e4c8aa' : keepColor('rgba(228,207,164,.26)'); g.fillRect(a, c, (box.x1 - box.x0) * this.k, (box.y1 - box.y0) * this.k); g.strokeRect(a, c, (box.x1 - box.x0) * this.k, (box.y1 - box.y0) * this.k); this.tag(id, a + 16, c + 16); return; }
    if (q.look === 'rod') { const W = this.railWidth(b.on) * this.k, c = [this.px(b.x), this.py(b.y)]; g.strokeStyle = color; g.lineWidth = 6; g.beginPath(); g.moveTo(c[0], c[1] - W / 2 - 5); g.lineTo(c[0], c[1] + W / 2 + 5); g.stroke(); this.tag(id, c[0], c[1] - W / 2 - 22); return; }
    if (b.on && q.kind !== 'board' && !manim()) { const r0 = this.radiusOf(id, s); g.save(); g.translate(x, y); g.rotate(-pose.ang); g.fillStyle = 'rgba(40,30,10,.13)'; g.beginPath(); g.ellipse(0, r0 + 1, r0 * 1.15, 3.2, 0, 0, 7); g.fill(); g.restore(); }
    g.save(); g.translate(x, y); g.rotate(-pose.ang);
    const cav = q.kind === 'board' && this.isContainer(id) ? Math.max(this.cavity(id, s) * this.k, 10) : 0, closed = cav > 0 && Math.abs(Math.sin(pose.ang)) > .7;
    if (closed) {   // 竖着的容器（管、壳）：画成一段封闭的管子，里面的东西看得见
      const L = pose.length * this.k, H = Math.max(9, pose.size * this.k), y0 = -H / 2 - cav;
      g.fillStyle = '#fbf7ee'; g.fillRect(-L / 2, y0, L, cav); g.strokeStyle = INK; g.lineWidth = 1.6; g.beginPath(); g.moveTo(-L / 2, y0); g.lineTo(L / 2, y0); g.moveTo(-L / 2, -H / 2); g.lineTo(L / 2, -H / 2); g.stroke();
      g.lineWidth = 3.4; g.beginPath(); g.moveTo(-L / 2, y0 - 1); g.lineTo(-L / 2, -H / 2 + 1); g.moveTo(L / 2, y0 - 1); g.lineTo(L / 2, -H / 2 + 1); g.stroke();
    } else if (q.kind === 'board') {
      const L = pose.length * this.k, H = Math.max(9, pose.size * this.k);
      // 有厚度的板：顶面浅一档、侧面原色，左端画两道木纹；纸面底下再贴一条很淡的阴影
      const top = Math.min(H * .38, 5);
      if (!manim() && WOOD.startsWith('#') && Math.abs(Math.sin(pose.ang)) < .3) { g.fillStyle = 'rgba(40,30,10,.07)'; g.beginPath(); g.ellipse(0, H / 2 + 1, L / 2 + 4, 2.4, 0, 0, 7); g.fill(); }
      g.fillStyle = manim() || !WOOD.startsWith('#') ? WOOD : wash(WOOD, H > 40 ? .45 : .8); g.fillRect(-L / 2, -H / 2, L, H);
      g.fillStyle = manim() || !WOOD.startsWith('#') ? keepColor('rgba(255,255,255,.14)') : wash(WOOD, H > 40 ? .22 : .42); g.fillRect(-L / 2, -H / 2, L, top);
      g.strokeStyle = manim() ? INK : '#9c7d47'; g.lineWidth = manim() ? 1.5 : 1.1; g.strokeRect(-L / 2, -H / 2, L, H);
      if (H >= 8 && !cav) { g.strokeStyle = manim() ? keepColor('rgba(255,255,255,.22)') : '#b8975e'; g.lineWidth = .7; g.beginPath(); for (const k of [3.5, 7]) { g.moveTo(-L / 2 + k, -H / 2 + top + .5); g.quadraticCurveTo(-L / 2 + k + 3, (top) / 2, -L / 2 + k, H / 2 - .5); } g.stroke(); }
      const wh = cav ? H / 2 + cav : H * 2.2; g.lineWidth = 3.5; for (const [e, xx] of [[q.walls?.left, -L / 2], [q.walls?.right, L / 2]] as const) if (e !== undefined) { g.beginPath(); g.moveTo(xx, H / 2); g.lineTo(xx, -wh); g.stroke(); }
    } else if (q.kind === 'ball') {
      const r = this.radiusOf(id, s), roll = this.sim!.geo.plane === 'horizontal' ? 0 : rollAt(this.sim!, this.f, id, s.t).ang - pose.ang;   // 画布已按轨道倾角转过，这里只补到世界里的朝向
      if (manim()) { g.fillStyle = alpha(color, .5); g.beginPath(); g.arc(0, 0, r, 0, 7); g.fill(); g.strokeStyle = color; g.lineWidth = 2; g.beginPath(); g.arc(0, 0, r - 1, 0, 7); g.stroke(); }   // 暗夜：Manim 式半透明填充 + 同色实线边
      else {   // 纸面：平涂 + 深一档描边 + 左上一小块高光，不用玻璃球式的渐变
        g.save(); g.shadowColor = 'rgba(40,30,15,.12)'; g.shadowBlur = 4; g.shadowOffsetY = 1; g.fillStyle = wash(color, .62); g.beginPath(); g.arc(0, 0, r, 0, 7); g.fill(); g.restore();
        g.strokeStyle = edge(color); g.lineWidth = 1.4; g.beginPath(); g.arc(0, 0, r - .5, 0, 7); g.stroke();
        g.fillStyle = 'rgba(255,255,255,.5)'; g.beginPath(); g.ellipse(-r * .36, -r * .42, r * .26, r * .15, -.6, 0, 7); g.fill();
      }
      if (q.q) { g.restore(); this.tag(id, x, y-r-12, q.q>0?' (+)':' (−)'); return; }
      g.rotate(-roll); g.fillStyle = manim() ? '#00000059' : edge(color); g.beginPath(); g.arc(r * .58, 0, Math.max(1.6, r * .13), 0, 7); g.fill();   // 表面一个小记号，看得出在转
    } else {
      const r = this.radiusOf(id, s), rr = Math.min(4, r * .2);
      if (manim()) { g.fillStyle = alpha(color, .5); g.fillRect(-r, -r, 2 * r, 2 * r); g.strokeStyle = color; g.lineWidth = 2; g.strokeRect(-r + 1, -r + 1, 2 * r - 2, 2 * r - 2); }
      else {   // 纸面：平涂圆角块 + 深一档描边 + 顶边一条细高光 + 柔和投影
        // 课本插图式：同色系浅底 + 深一档细边 + 小圆角，力的箭头压在上面也看得清
        const k = Math.min(2.5, r * .1);
        g.save(); g.shadowColor = 'rgba(40,30,15,.10)'; g.shadowBlur = 4; g.shadowOffsetY = 1; g.fillStyle = wash(color, .4); g.beginPath(); g.roundRect(-r, -r, 2 * r, 2 * r, k); g.fill(); g.restore();
        g.strokeStyle = edge(color); g.lineWidth = 1.3; g.beginPath(); g.roundRect(-r + .65, -r + .65, 2 * r - 1.3, 2 * r - 1.3, k); g.stroke();
        if (r >= 9) { g.strokeStyle = 'rgba(255,255,255,.7)'; g.lineWidth = 1.4; g.lineCap = 'round'; g.beginPath(); g.moveTo(-r + 3.5, -r + 2.6); g.lineTo(r - 3.5, -r + 2.6); g.stroke(); g.lineCap = 'butt'; }   // 顶面一道细高光
      }
    }
    g.restore();
    if (q.kind === 'board' && !closed) this.boardBreak(id, pose, x, y);
    // 所求物体的虚线圈：只在画面上有好几个小物体、不圈出来分不清问的是谁时才画；木板不圈
    if (id === this.focusId && q.kind !== 'board' && this.sim!.geo.bodies.filter((o) => o.kind !== 'board').length >= 2) {
      g.strokeStyle = '#d8332a99'; g.lineWidth = 1.5; g.setLineDash([5, 4]); g.beginPath();
      if (q.kind === 'board') { const L = pose.length * this.k, H = Math.max(9, pose.size * this.k), e = 7; g.save(); g.translate(x, y); g.rotate(-pose.ang); g.roundRect(-L / 2 - e, -H / 2 - cav - e, L + 2 * e, H + cav + 2 * e, 8); g.restore(); }
      else g.arc(x, y, this.radiusOf(id, s) * 1.75, 0, 7);
      g.stroke(); g.setLineDash([]);
    }
    if (closed) { const H = Math.max(9, pose.size * this.k), L = pose.length * this.k, ca = Math.cos(pose.ang), sa = Math.sin(pose.ang), n = [-sa, -ca], r0 = H / 2 + cav / 2, cxp = x + n[0] * r0, cyp = y + n[1] * r0, hw = Math.abs(ca) * L / 2 + Math.abs(sa) * cav / 2, hh = Math.abs(sa) * L / 2 + Math.abs(ca) * cav / 2;
      const e = Math.max(0, L / 2 - 12); this.tag(id, cxp + n[0] * (cav / 2 + 18) + ca * e, cyp + n[1] * (cav / 2 + 18) - sa * e); }
    else if (q.kind === 'board') {   // 木板的名字写在左端外侧，不和上面物体的名字挤在一起
      const H = Math.max(9, pose.size * this.k), L = pose.length * this.k, ca = Math.cos(pose.ang), sa = Math.sin(pose.ang); g.font = `600 14px ${CJK}`; const w = g.measureText(id).width;
      const ex = x - ca * L / 2, ey = y + sa * L / 2, tx = ex - ca * (w / 2 + 10), ty = ey + sa * (w / 2 + 10) + 2;
      if (!this.clipT(ex, ey, x + ca * L / 2, y - sa * L / 2, 0)) { /* 整块板都在画面外，不写名字 */ }
      else if (tx > w / 2 + 6 && tx < this.w - w / 2 - 6) this.tag(id, tx, ty); else this.tag(id, Math.max(x - L / 2 + 16, Math.min(x + L / 2 - 16, this.w - 40)), y - H / 2 - 13);
    }
    else {
      const r = this.radiusOf(id, s), host = b.on && this.isContainer(b.on) ? b.on : null, hp = host ? s.bodies[host] : null;
      if (hp && Math.abs(Math.sin(hp.ang)) > .7) { const n = [-Math.sin(hp.ang), -Math.cos(hp.ang)], d = Math.max(this.cavity(host!, s) * this.k, 10) - pose.size * this.k / 2 + 18; this.tag(id, x + n[0] * d, y + n[1] * d); }   // 管子里的物体：名字写在管外
      else if (q.kind !== 'ball' && r >= 12 && id.length <= 3 && !/[\u4e00-\u9fa5]/.test(id)) this.inner(id, x, y, color, r);   // 物块够大、名字是字母：写进物块里
      else this.tag(id, x, y - r - 13);
    }
  }
  /** 名字写在物块中间：同色系深一档（暗夜用本色），斜体字母，和题图里“物块 A”一样 */
  private inner(id: string, x: number, y: number, color: string, r: number) {
    this.taken.push({ x: x - r, y: y - r, w: 2 * r, h: 2 * r });
    this.labels.push({ x: x - 8, y: y - 9, w: 0, h: 0, pri: 0, near: false, key: 'in' + id, optional: false, draw: () => { this.name(id, x, y + 5, manim() ? color : edge(color), Math.min(16, Math.max(13, r * .7))); } });
  }
  /** 物体名：登记到最后统一放，贴着物体找空位 */
  private tag(s: string, x: number, y: number, suffix = '') {
    const g = this.g, index = this.sim!.geo.bodies.findIndex((b) => b.id === s), color = index >= 0 && !manim() ? COLORS[index % COLORS.length] : undefined;
    g.font = `600 14px ${CJK}`; const w = g.measureText(s+suffix).width + (color ? 18 : 4);
    this.labels.push({ x: x - w / 2, y: y - 9, w, h: 20, pri: 1, near: true, key: 'tag' + s + (this.qaInset ? 'i' : ''), optional: false, draw: (a, b) => {
      if (color) { g.fillStyle = color; g.beginPath(); g.arc(a + 5, b + 10, 3.5, 0, 7); g.fill(); this.qa?.nameDots.push({ id: s, color, x: a + 5, y: b + 10, inset: this.qaInset }); }
      this.name(s+suffix, a + (color ? 14 : 2), b + 15, INK, 14, 'left');
    } });
  }
  /** 点的字母（题图上的 A、B、C）：贴着点放 */
  private letter(s: string, x: number, y: number) { const g = this.g; g.font = /^[A-Za-z]+$|^[A-Za-z][_]?(\d{1,2}|[a-z])$/.test(s) ? `italic 600 15px ${MATH}` : `600 15px ${CJK}`; const w = Math.max(14, g.measureText(s).width + 4);   /* 用和 name() 画字时相同的字体量宽度：中文说明按数学斜体量会偏窄，避让失效、互相压住 */ this.labels.push({ x, y, w, h: 18, pri: .8, near: true, key: 'pt' + s, optional: false, draw: (a, b) => this.name(s, a + w / 2, b + 14, INK, 15) }); }
  /** 物体名：字母斜体、下标小一号，中文正体 */
  private name(s: string, x: number, y: number, color: string, size: number, align: CanvasTextAlign = 'center') {
    const g = this.g, m = /^([A-Za-z])[_]?(\d{1,2}|[a-z])$/.exec(s);
    g.textBaseline = 'alphabetic'; g.fillStyle = color;
    if (m) {
      g.font = `italic 600 ${size}px ${MATH}`; const w = g.measureText(m[1]).width; const f2 = `500 ${Math.max(13, size * .68)}px ${MATH}`; const save = g.font; g.font = f2; const w2 = g.measureText(m[2]).width; g.font = save;
      const left = align === 'center' ? x - (w + w2) / 2 : align === 'left' ? x : x - w - w2;
      g.textAlign = 'left'; g.fillText(m[1], left, y); g.font = f2; g.fillText(m[2], left + w + .5, y + size * .22); return;
    }
    g.font = /^[A-Za-z]+$/.test(s) ? `italic 600 ${size}px ${MATH}` : `600 ${Math.max(13, size)}px ${CJK}`; g.textAlign = align; g.fillText(s, x, y);
  }
  private text(s: string, x: number, y: number, font: string, color: string, align: CanvasTextAlign = 'center') { const g = this.g; g.font = font; g.textAlign = align; g.fillStyle = color; g.fillText(s, x, y); }
  private arrow(x: number, y: number, dx: number, dy: number, color: string, label?: string, pri = 1, pattern = false, width = 2.6, stableKey?: string) {
    // 速度、力在某一帧突变（脚本动画的折线位置求导、事件瞬间）会算出比画布大上万倍的长度：最长画到画布对角线，免得标签被甩出几千万像素、登记的遮挡格子多到卡住
    const cap = Math.hypot(this.w, this.h); { const L0 = Math.hypot(dx, dy); if (!(L0 <= cap)) { if (!Number.isFinite(L0)) return; dx *= cap / L0; dy *= cap / L0; } }
    const g = this.g, L = Math.hypot(dx, dy); if (L < 5) return; const ux = dx / L, uy = dy / L, ex = x + dx, ey = y + dy;
    // 整支都在画面外（推近看别处、手动放大时）：不画，也不写名字，免得名字被夹到画面边上
    if (Math.max(x, ex) < 0 || Math.min(x, ex) > this.w || Math.max(y, ey) < 0 || Math.min(y, ey) > this.h) return;
    // 细杆 + 小而实的箭头（尾部微凹），像精装教材插图；场区底纹箭头保持原样
    const lw = pattern ? width : Math.min(2.3, Math.max(1.5, width * .72)), head = pattern ? Math.min(11 + width * .6, L * .45) : Math.min(7.5 + lw * 1.3, L * .42), hw = head * (pattern ? .42 : .4);
    g.strokeStyle = g.fillStyle = color; g.lineWidth = lw; g.lineCap = 'round'; g.beginPath(); g.moveTo(x, y); g.lineTo(ex - ux * head * .7, ey - uy * head * .7); g.stroke(); g.lineCap = 'butt';
    g.beginPath(); g.moveTo(ex, ey); g.lineTo(ex - ux * head - uy * hw, ey - uy * head + ux * hw); g.lineTo(ex - ux * head * .78, ey - uy * head * .78); g.lineTo(ex - ux * head + uy * hw, ey - uy * head - ux * hw); g.closePath(); g.fill();
    if (pattern) return;   // 场区里铺的方向箭头只是底纹，文字可以盖在上面
    this.block(x, y, x + dx, y + dy); this.qa?.arrows.push({ x0: x, y0: y, x1: x + dx, y1: y + dy, inset: this.qaInset });
    if (label) this.quantity(label, x + dx + ((color === FORCE || color === MEANING.resultant) && dx < -1 ? -8 : 8), y + dy - 5, color, (color === FORCE || color === MEANING.resultant) && dx < -1 ? 'right' : 'left', true, pri > 1, [x + dx, y + dy], pri, color === FORCE || color === MEANING.resultant, stableKey);
  }
  /** 所有文字标签（物体名、点的字母、箭头的名字、考点读数、实验室文字）先登记，等物体、箭头、尺寸线都画完再统一放：
   * 先放要紧的（考点、讲解量、点的字母），再放其余的；次要标签找不到空位就不画，不压在别的字上 */
  private labels: { x: number; y: number; w: number; h: number; pri: number; near: boolean; key: string; optional: boolean; tip?: [number, number]; draw: (left: number, top: number, key: string) => void }[] = [];
  /** 每个标签上一帧放在哪（相对箭头尖的偏移）：位置不变就不挪，免得播放时标签来回跳 */
  private lastSpot = new Map<string, [number, number]>();
  /**
   * 标签被挤到别处、或换到箭头另一边时滑过去（约四分之一秒），不瞬移：它相对箭头尖（没有箭头的相对它标的点）的位置
   * 一帧里变了 12 像素以上，就把差的那一段慢慢消掉；小挪动照样立刻跟上，不拖在后面。
   * 箭头自己一下子换了方向（尖端一帧挪 24 像素以上，如摩擦力反向）时，名字直接跟过去。
   */
  private slides = new Map<string, { base: V2; want: V2; shown: V2; gap: V2; left: number; n: number }>();
  private frameNo = 0; private frameDt = 0; private drawnAt = 0;
  /** 质检用：假装离上一帧过了多少秒（0：标签直接放到位）；平时为 null，按真实时间 */
  qaDt: number | null = null;
  /** 还有标签没滑到位：暂停时也要接着画 */
  sliding = false;
  private slide(key: string, base: V2, at: V2): V2 {
    const T = .24, want: V2 = [at[0] - base[0], at[1] - base[1]], last = this.slides.get(key); let gap: V2 = [0, 0], left = 0;
    if (last && last.n === this.frameNo - 1 && this.frameDt > 0 && Math.hypot(base[0] - last.base[0], base[1] - last.base[1]) <= 24) {
      if (Math.hypot(want[0] - last.want[0], want[1] - last.want[1]) > 12) { gap = [last.shown[0] - want[0], last.shown[1] - want[1]]; left = T; }
      else { gap = last.gap; left = Math.max(0, last.left - this.frameDt); }
    }
    const u = left / T, e = u * u * (3 - 2 * u), shown: V2 = [want[0] + gap[0] * e, want[1] + gap[1] * e];
    if (left > 0) this.sliding = true;
    this.slides.set(key, { base, want, shown, gap, left, n: this.frameNo });
    return [base[0] + shown[0], base[1] + shown[1]];
  }
  private block(x0: number, y0: number, x1: number, y1: number) { if (this.sim?.board) this.qa?.obstacles.push({ x0, y0, x1, y1 }); const L = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.ceil(L / 7)); for (let i = 0; i <= n; i++) { const x = x0 + (x1 - x0) * i / n, y = y0 + (y1 - y0) * i / n; this.taken.push({ x: x - 4, y: y - 4, w: 8, h: 8 }); } }
  /** 先放要紧的（这一步讲的量、所求物体的量），再放其余的；次要标签找不到空位就不画，不压在别的字上 */
  private flushLabels() {
    if (THUMB) { this.labels = []; return; }
    const seen = new Map<string, number>();
    // 同名标签（两个摩擦力 f）各自记住自己上一帧的位置，不共用；同一优先级里，上一帧已经有位置的先放回去，新出现的标签不抢老标签的位置
    const list = this.labels.map((l) => { const n = seen.get(l.key) ?? 0; seen.set(l.key, n + 1); return { ...l, key: `${l.key}#${n}` }; })
      .sort((a, b) => a.pri - b.pri || Number(!this.lastSpot.has(a.key)) - Number(!this.lastSpot.has(b.key)));
    this.labels = [];
    for (const l of list) {
      const key = l.key;
      // 它标的东西在画面外（箭头的名字除外，箭头可能露出一截）：不写，免得被夹到画面边上、看成别的东西的名字
      if (!Number.isFinite(l.x + l.y)) continue;   // 位置算不出来的（NaN）不画，也不记进“上一帧的位置”，免得它一直跟着错
      if ((!l.tip || l.key.startsWith('p')) && l.w > 0 && Math.max(-l.x - l.w, l.x - this.w, -l.y - l.h, l.y - this.h) > 40) continue;
      // 小画面：板面上的字找不到空位就不写，同样的字最多写三处（几十个“全反射”叠在一起谁也看不清）
      const small = this.w < 520 && /^[pa]/.test(key); if (small && +key.slice(key.lastIndexOf('#') + 1) > 2) continue;
      const at = l.near ? this.spotNear(l.x, l.y, l.w, l.h, key, l.optional || small, l.tip) : this.spot(l.x, l.y, l.w, l.h, key) as [number, number];
      if (!at) continue;
      const [left, top] = this.slide(key, l.tip ?? [l.x, l.y], [at[0], at[1]]);
      // 不再画虚线引线：同向的力共用一条线后标签少了，引线反而让画面乱
      this.qaAnchor = [l.x, l.y]; l.draw(left, top, key);
    }
  }
  /** 箭头名字：在箭头尖附近找最近的空位，离得越近越好，免得看成别的箭头的名字 */
  private spotNear(x: number, y: number, w: number, h: number, key = '', optional = false, tip?: [number,number]): [number, number] | null {
    const kept=this.lastSpot.get(key), prior=kept&&Number.isFinite(kept[0]+kept[1])?kept:undefined, preferred={x:x+w/2,y:y+h/2,w,h};
    const previous=prior?{...preferred,x:preferred.x+prior[0],y:preferred.y+prior[1]}:undefined;
    const obstacles=this.taken.map((r)=>({...r,x:r.x+r.w/2,y:r.y+r.h/2}));
    const velocity=key.includes(VEL), ground=velocity?this.sim?.geo.surfaces.find((s)=>s.kind==='ground'&&!s.host):undefined, floor=ground?this.py(ground.y!):this.h;
    if(velocity&&tip&&tip[1]<=floor&&floor<this.h)obstacles.push({x:this.w/2,y:(floor+this.h)/2,w:this.w,h:this.h-floor});
    const priorDistance=tip&&previous?Math.hypot(Math.max(previous.x-w/2-tip[0],0,tip[0]-previous.x-w/2),Math.max(previous.y-h/2-tip[1],0,tip[1]-previous.y-h/2)):0;
    const previousFree=previous&&(!tip||priorDistance<=42)&&previous.x-w/2>=4&&previous.x+w/2<=this.w-4&&previous.y-h/2>=4&&previous.y+h/2<=this.h-4&&!obstacles.some((o)=>overlaps(previous,o,1));
    const at=previousFree?previous:placeStableLabel(preferred,obstacles,this.w,this.h,previous,tip)??placeLabel(tip?preferred:previous??preferred,obstacles,this.w,this.h,tip);
    // 离箭头尖太远的名字会被当成别的东西的名字：宁可不写
    const far=(left:number,top:number)=>!!tip&&Math.hypot(Math.max(left-tip[0],0,tip[0]-left-w),Math.max(top-tip[1],0,tip[1]-top-h))>80;
    if(at&&far(at.x-w/2,at.y-h/2)){if(this.qa)this.qa.dropped++;return null;}
    if(at){const left=at.x-w/2,top=at.y-h/2;this.taken.push({x:left,y:top,w,h});if(key)this.lastSpot.set(key,[left-x,top-y]);return [left,top];}
    if(optional){if(this.qa)this.qa.dropped++;return null;}
    const fallback=this.spot(x,y,w,h,key ?? '') as [number,number];if(far(fallback[0],fallback[1])){if(this.qa)this.qa.dropped++;return null;}if(key)this.lastSpot.set(key,[fallback[0]-x,fallback[1]-y]);return fallback;
  }

  /** 窄屏上箭头只写符号，数值看图像和读数 */
  private get compact() { return this.symbolsOnly || this.w < 560; }
  /** 找一个不和别的文字、物体重叠的位置：先试原位，再上下左右挪 */
  private taken: { x: number; y: number; w: number; h: number }[] = [];
  private spot(x: number, y: number, w: number, h: number, name = '') {
    if (!(w > 0 && h > 0)) return [x, y];   // 零尺寸的登记（如写在物块里的名字，位置是定死的）不找空位，也不算“挤不下”
    const hit = (a: number, b: number) => this.taken.some((r) => a < r.x + r.w && a + w > r.x && b < r.y + r.h && b + h > r.y);
    for (const [dx, dy] of [[0, 0], [0, -h - 3], [0, h + 3], [w * .6, 0], [-w * .6, 0], [0, -2 * h - 6], [0, 2 * h + 6], [w + 6, -h], [-w - 6, -h], [w + 6, h], [-w - 6, h]]) {
      const a = Math.min(Math.max(x + dx, 4), this.w - w - 4), b = Math.min(Math.max(y + dy, 4), this.h - h - 4);
      if (!hit(a, b)) { this.taken.push({ x: a, y: b, w, h }); return [a, b]; }
    }
    const a = Math.min(Math.max(x, 4), this.w - w - 4), b = Math.min(Math.max(y, 4), this.h - h - 4); this.taken.push({ x: a, y: b, w, h }); if (this.qa) { this.qa.forced++; (this.qa.forcedNames ??= []).push(name); } return [a, b];
  }
  /** v = 2.40 m/s：物理量斜体，数值和单位正体；字母题数值是任取的，只写符号 */
  private quantity(s: string, x: number, y: number, color: string, align: CanvasTextAlign, near = false, optional = false, tip?: [number, number], pri = 1, keepValues = false, stableKey?: string) {
    const text=s.replace(/（长度为示意）$/, ''), note='';
    const g=this.g,i=text.indexOf(' '),raw=i<0?text:text.slice(0,i),rest=i<0||!keepValues&&(this.compact||color===VEL&&this.sim!.geo.bodies.length>1&&(!this.focusId||raw!==this.vName(this.focusId)))?'':text.slice(i),[sym,sub='']=raw.split('_');
    g.font=`italic 600 14px ${MATH}`;const a0=g.measureText(sym).width;g.font=`500 13px ${MATH}`;const a1=sub?g.measureText(sub).width+1:0,a=a0+a1,b=g.measureText(rest).width;
    const pad=near&&tip&&!note?6:3,W=Math.max(a+b,note?g.measureText(note).width:0)+pad*2,H=note?40:22,x0=align==='right'?x-W+6:x,inset=this.qaInset;
    this.labels.push({x:x0-3,y:y-14,w:W,h:H,pri,near,key:raw+color+(stableKey?`@${stableKey}`:''),optional,tip,draw:(left,top,key)=>{
      this.qa?.labels.push({s:key,x:left,y:top,w:W,h:H,tip:tip??null,inset,ax:this.qaAnchor[0],ay:this.qaAnchor[1]});
      const base=top+14;if(near&&tip&&!note){const c=mapColor(color);g.fillStyle=keepColor(manim()?'rgba(13,13,14,.82)':'rgba(252,251,248,.94)');g.beginPath();g.roundRect(left,top+1,W,H-2,(H-2)/2);g.fill();g.fillStyle=tint(c,manim()?.14:.08);g.fill();g.strokeStyle=tint(c,manim()?.45:.38);g.lineWidth=1;g.stroke();}else if(!manim()){g.fillStyle=PAPER+'e6';g.beginPath();g.roundRect(left,top,W,H,3);g.fill();}g.textAlign='left';g.font=`italic 600 14px ${MATH}`;g.fillStyle=color;g.fillText(sym,left+pad,base);
      if(sub){g.font=`500 13px ${MATH}`;g.fillText(sub,left+pad+a0+.5,base+3.5);}
      if(rest){g.font=`500 13px ${MATH}`;g.fillText(rest,left+pad+a,base);}
      if(note){g.font=`500 13px ${MATH}`;g.fillText(note,left+3,top+33);}
    }});
  }
  /** 不止一个物体在动时，速度带下标 */
  private vName(id: string) { return this.sim!.geo.bodies.length > 1 && id.length <= 2 ? `v_${id}` : 'v'; }
  /** 水平速度箭头走邻近物体上方的空带，避免箭头尖落在下一物体内部。 */
  private velocityY(id: string, x: number, y: number, dx: number, s: Snapshot) {
    if(this.sim!.geo.bodies.length<2)return y;
    let top=y;
    const lo=Math.min(x,x+dx)-20,hi=Math.max(x,x+dx)+100;
    for(const q of this.sim!.geo.bodies){const b=s.bodies[q.id];if(!b)continue;const p=bodyPose(this.sim!,this.f,q.id,s),cx=this.px(p.c[0]),cy=this.py(p.c[1]),r=this.radiusOf(q.id,s);if(cx+r>=lo&&cx-r<=hi&&Math.abs(cy-y)<=r+60)top=Math.min(top,cy-r-18);}
    const lane=Math.max(0,this.sim!.geo.bodies.findIndex((q)=>q.id===id));
    return Math.max(28,top-lane*26);
  }
  private vectors(id: string, s: Snapshot) {
    const q = this.sim!.geo.bodies.find((b) => b.id === id)!, b = s.bodies[id]; if (!b) return;
    if (this.over.forces.includes(id)) return;   // 这一步在讲它的受力：速度箭头先不画，免得和力的箭头挤在一起
    const v = Math.hypot(b.vx, b.vy), pri = !this.focusId || id === this.focusId ? 1 : 2;   // 所求物体的读数一定显示，其余的放不下就省掉
    if (q.kind === 'board') {   // 木板、容器：速度箭头从前进方向的那一端画出去，不压住上面的物体
      if (!this.flags.velocity || v <= this.vmax * .01 || q.look) return;
      const c = this.centerOf(id, s)!, pose = bodyPose(this.sim!, this.f, id, s), L = (24 + Math.min(v / this.vmax, 1.5) * 74) * this.arrowK, lab = `${this.vName(id)} = ${v.toFixed(2)} m/s`;
      if (this.isContainer(id) && Math.abs(Math.sin(pose.ang)) > .7) {   // 竖着的管子：箭头画在管子外侧，和里面物体的箭头分开
        const side = Math.max(this.cavity(id, s) * this.k, 10) / 2 + 12, nx = Math.sin(pose.ang), ny = Math.cos(pose.ang);
        this.arrow(c[0] + nx * side - b.vx / v * L / 2, c[1] + ny * side + b.vy / v * L / 2, b.vx / v * L, -b.vy / v * L, VEL, lab, pri); return;
      }
      const ex = Math.abs(b.vx / v * Math.cos(pose.ang) + b.vy / v * Math.sin(pose.ang)) * pose.length * this.k / 2;
      let sx = c[0] + b.vx / v * (ex + 4), sy = c[1] - b.vy / v * (ex + 4);
      if (sx < 20 || sx > this.w - 20 - Math.max(0, b.vx / v * L) - 60) { sx = Math.min(Math.max(c[0], 150), this.w - 190); sy = c[1]; }   // 长木板的端点在画面外：箭头画在看得见的那段板上
      if(Math.abs(b.vy)<Math.abs(b.vx)*.05)sy=this.velocityY(id,sx,sy,b.vx/v*L,s);
      this.arrow(sx, sy, b.vx / v * L, -b.vy / v * L, VEL, lab, pri); return;
    }
    const p = this.screenOf(id)!, r = this.radiusOf(id, s), mate = this.together(id, s);
    if (mate && mate.first !== id) return;   // 粘在一起、同速运动：只画一支共同速度箭头
    if (this.flags.velocity && v > this.vmax * .01) { const L = (24 + Math.min(v / this.vmax, 1.5) * 74) * this.arrowK, c = mate ? mate.c : p, rr = mate ? mate.r : r, x=c[0]+b.vx/v*rr,y=c[1]-b.vy/v*rr,sy=Math.abs(b.vy)<Math.abs(b.vx)*.05?this.velocityY(id,x,y,b.vx/v*L,s):y; this.arrow(x, sy, b.vx / v * L, -b.vy / v * L, VEL, `${mate ? 'v_共' : this.vName(id)} = ${v.toFixed(2)} m/s`, mate ? 1 : pri); }
  }
  /** 和它贴在一起、速度相同的另一个小物体（完全非弹性碰撞后的组合体）：返回两者的中心、外接半径和先画的那个 */
  private together(id: string, s: Snapshot): { first: string; c: V2; r: number } | null {
    const bs = this.sim!.geo.bodies, b = s.bodies[id], p = this.screenOf(id); if (!b || !p) return null;
    const v = Math.hypot(b.vx, b.vy); if (v <= this.vmax * .01) return null;
    for (const q of bs) {
      if (q.id === id || q.kind === 'board') continue; const o = s.bodies[q.id], c = this.screenOf(q.id); if (!o || !c) continue;
      const r1 = this.radiusOf(id, s), r2 = this.radiusOf(q.id, s), d = Math.hypot(c[0] - p[0], c[1] - p[1]);
      if (d > r1 + r2 + 6 || Math.hypot(o.vx - b.vx, o.vy - b.vy) > v * .01) continue;
      const first = bs.findIndex((x) => x.id === id) < bs.findIndex((x) => x.id === q.id) ? id : q.id, m: V2 = [(p[0] + c[0]) / 2, (p[1] + c[1]) / 2];
      return { first, c: m, r: d / 2 + Math.max(r1, r2) };
    }
    return null;
  }
  private springs(s: Snapshot) {
    for (const sp of Object.values(s.springs ?? {})) {
      const e = springEnds(this.sim!, this.f, s, sp); let { p, q } = e; const { ia, ib } = e;
      const dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L, gap = sp.contact && sp.x >= 0 ? Math.min(L, sp.L0 ?? L) : L;
      if (!ia) { const n = 14 / this.k; this.line([[p[0] - uy * n, p[1] + ux * n], [p[0] + uy * n, p[1] - ux * n]], INK, 3.5); }
      p = [p[0] + ux * ia, p[1] + uy * ia]; const len = Math.max(gap - ia - ib, .05 * L); q = [p[0] + ux * len, p[1] + uy * len];
      this.coil([this.px(p[0]), this.py(p[1])], [this.px(q[0]), this.py(q[1])]);
    }
  }
  private coil(a: number[], b: number[]) {
    const g = this.g, L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L, n = 12, amp = 8;
    g.strokeStyle = INK; g.lineWidth = 1.6; g.beginPath(); g.moveTo(a[0], a[1]);
    for (let i = 1; i < n * 2; i++) { const d = L * (.08 + .84 * i / (n * 2)), o = i % 2 ? amp : -amp; g.lineTo(a[0] + ux * d - uy * o, a[1] + uy * d + ux * o); }
    g.lineTo(b[0], b[1]); g.stroke();
  }
  private ropes(s: Snapshot) {
    for (const r of this.sim!.ropes ?? []) {
      const A = s.bodies[r.a], B = s.bodies[r.b]; if (!A || !B || !A.on || !B.on) continue;
      this.line([bodyPose(this.sim!, this.f, r.a, s).c, ...r.via, bodyPose(this.sim!, this.f, r.b, s).c], INK, 1.6);
      for (const p of r.via) { const g = this.g, x = this.px(p[0]), y = this.py(p[1]), R = 9; g.fillStyle = '#fff'; g.strokeStyle = INK; g.lineWidth = 1.8; g.beginPath(); g.arc(x, y, R, 0, 7); g.fill(); g.stroke(); const a = s.t * 2; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * R, y + Math.sin(a) * R); g.stroke(); g.fillStyle = INK; g.beginPath(); g.arc(x, y, 2, 0, 7); g.fill(); }
    }
  }
  private script(s: Snapshot) {
    const f = s.script; if (!f) return;
    // 曲线名写在曲线末端旁，和别的文字一样找空位（贴着末端），几条曲线末端挨得近时不再叠成一团；灰色次要信息，排在箭头名字之后放，不把箭头名字挤走
    for (const q of f.curves) { this.line(q.pts.map((p) => [p[0], p[1]] as V2), SOFT, 1.8); if (q.label) { const p = q.pts.at(-1)!, x = this.px(p[0]), y = this.py(p[1]), font = '500 13px "Songti SC", serif', label = q.label; this.g.font = font; const w = this.g.measureText(label).width + 4; this.labels.push({ x: x + 6, y: y - 12, w, h: 17, pri: 1.2, near: true, key: 'curve' + label, optional: false, tip: [x, y], draw: (a, b) => this.text(label, a + 2, b + 12, font, SOFT, 'left') }); } }
    for (const l of f.links) { const a = [this.px(l.a[0]), this.py(l.a[1])], b = [this.px(l.b[0]), this.py(l.b[1])]; if (l.kind === 'spring') this.coil(a, b); else this.line([[l.a[0], l.a[1]], [l.b[0], l.b[1]]], INK, l.kind === 'rod' ? 3.5 : 1.6); }
    for (const v of f.vectors) {
      const b = s.bodies[v.on]; if (!b || !(v.kind === 'velocity' ? this.flags.velocity : this.flags.force)) continue;   // 速度、受力开关关掉就不画
      const m = Math.hypot(v.v[0], v.v[1]); if (m < 1e-9) continue;
      const p = this.screenOf(v.on)!, scale = Math.min(90, 34 + m * 3), resultant=/F合|ΣF/.test(v.label??''), color=v.kind==='velocity'?VEL:resultant?MEANING.resultant:FORCE, width=resultant?3:2;
      const dx=v.v[0]/m*scale,dy=-v.v[1]/m*scale;
      this.arrow(p[0],p[1],dx,dy,color,v.label,1,false,width);
      if(v.kind!=='velocity')this.qa?.forceArrows.push({x:v.v[0],y:v.v[1],magnitude:Math.hypot(...v.v),length:scale,schematic:false,label:v.label??'',color,width,resultant,body:v.on,x0:p[0],y0:p[1],x1:p[0]+dx,y1:p[1]+dy});
    }
  }
  dispose() { this.canvas.remove(); }
}

type Box = { x: number; y: number; w: number; h: number };
export type QaFrame = {
  t: number; w: number; h: number; k: number; ky: number; ox: number; oy: number; bounds: unknown; mode: string; follow: boolean; close: boolean; focus: string | null;
  texts: (Box & { s: string; color: string; inset: boolean; rot: boolean; outline: string; outlineWidth: number; font: string })[];
  bodies: { id: string; kind: string; x: number; y: number; r: number; hw: number; hh: number; wx: number; wy: number; size: number; on: string | null; inset: boolean }[];
  obstacles: { x0: number; y0: number; x1: number; y1: number }[];
  nameDots: { id: string; color: string; x: number; y: number; inset: boolean }[];
  forceArrows: (ForceGlyph & { body: string; x0: number; y0: number; x1: number; y1: number })[];
  arrows: { x0: number; y0: number; x1: number; y1: number; inset: boolean }[];
  labels: (Box & { s: string; tip: [number, number] | null; inset: boolean; ax: number; ay: number })[];
  forced: number; forcedNames?: string[]; dropped: number;
  keep: { kind: string; id: string; real: number; screen: number; x: number; y: number }[];
  inset: (Box & { z: number }) | null;
};
/** 长度读数：按大小选单位 */
const fmtLen = (L: number) => { const a = Math.abs(L); return a >= 1000 ? `${+(L / 1000).toPrecision(3)} km` : a >= 1 ? `${+L.toPrecision(3)} m` : a >= .01 ? `${+(L * 100).toPrecision(3)} cm` : a >= 1e-3 ? `${+(L * 1000).toPrecision(3)} mm` : `${L.toExponential(2)} m`; };
/** 半透明：同一颜色加透明度 */
/** 已换算成当前主题的颜色（#rrggbb 或 rgb(a)）加透明度：箭头标签小牌的底和边 */
const tint = (c: string, a: number) => { const m = c.match(/^#([0-9a-f]{6})$/i); const [r, g, b] = m ? [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4), 16)] : (c.match(/[\d.]+/g) ?? ['0', '0', '0']).map(Number); return keepColor(`rgba(${r},${g},${b},${a})`); };
const alpha = (hex: string, a: number) => { if (!hex.startsWith('#') || hex.length !== 7) return hex; const n = parseInt(hex.slice(1), 16); return keepColor(`rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`); };
/** 浅底：颜色和纸色按比例混合（k 是颜色占比） */
const wash = (hex: string, k: number) => { const n = parseInt(hex.slice(1), 16), f = (x: number, p: number) => Math.round(x * k + p * (1 - k)); return keepColor(`rgb(${f(n >> 16, 0xfc)},${f((n >> 8) & 255, 0xfb)},${f(n & 255, 0xf8)})`); };
/** 描边：同色系深一档（比 shade 浅），比纯黑描边柔和 */
const edge = (hex: string) => { const n = parseInt(hex.slice(1), 16), f = (x: number) => Math.round(x * .7); return keepColor(`rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`); };
const shade = (hex: string) => { const n = parseInt(hex.slice(1), 16), f = (x: number) => Math.round(x * .55); return keepColor(`rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`); };
/** 合加速度方向：直线段用引擎值，其余用相邻采样估计 */
export function force(sim: SimResult, id: string, b: BodySnap, s: Snapshot): V2 | null {
  if (b.a !== undefined && Number.isFinite(b.a)) return [b.a * Math.cos(b.ang), b.a * Math.sin(b.ang)];
  const i = sim.samples.findIndex((p) => p.t >= s.t), p = sim.samples[Math.max(0, i - 1)], q = sim.samples[Math.min(sim.samples.length - 1, i + 1)];
  if (!p || !q || q.t <= p.t || !p.bodies[id] || !q.bodies[id]) return null;
  // 碰撞、绳子突然绷紧这类瞬间：引擎记下了速度突变的时刻，估计时跳过跨着这个时刻的那段采样，免得把冲量算成加速度
  const S = sim.samples, jumps = sim.events.filter((e) => { const u = e.before?.bodies[id], w = e.after?.bodies[id]; return u && w && Math.hypot(w.vx - u.vx, w.vy - u.vy) > 1e-6 * (1 + Math.hypot(u.vx, u.vy)); }).map((e) => e.t);
  if (jumps.length) {
    const at = (k: number): V2 | null => { const u = S[k], w = S[k + 1]; return u && w && w.t > u.t && u.bodies[id] && w.bodies[id] && !jumps.some((t) => t > u.t - 1e-12 && t <= w.t + 1e-12) ? [(w.bodies[id].vx - u.bodies[id].vx) / (w.t - u.t), (w.bodies[id].vy - u.bodies[id].vy) / (w.t - u.t)] : null; };
    const k = Math.max(0, i - 1), near = [k, k + 1, k - 1, k + 2, k - 2].map(at).filter((v): v is V2 => !!v), after = jumps.some((t) => Math.abs(t - s.t) < 1e-9);
    if (!at(k) || !at(k + 1)) { const pick = after ? at(k + 1) ?? at(k + 2) : null; return pick ?? near[0] ?? null; }
  }
  return [(q.bodies[id].vx - p.bodies[id].vx) / (q.t - p.t), (q.bodies[id].vy - p.bodies[id].vy) / (q.t - p.t)];
}

/** 字母题实验读数仅保留量名；无法可靠拆开的数值明确标作示例。 */
function symbolicReading(s: string) {
  const symbols = s.replace(/\s*=\s*[-+]?\d+(?:\.\d+)?(?:e[+-]?\d+)?(?:\s*(?:m\/s²|m\/s|m³|m²|kg|Pa|Hz|Ω|N|J|W|A|V|K|s|m|°))?/gi, '');
  return /\d/.test(symbols) && !symbols.includes('示例') ? `${symbols}（示例）` : symbols;
}
