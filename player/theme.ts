// 主题：纸面（默认）、暗夜。只管颜色、字体、线宽和背景纹理，不碰物理。
// 画布上的颜色统一经过 mapColor：纸面主题原样；其它主题先查角色表（速度、力、墨色、底色……），查不到的按通用规则换算，
// 这样引擎各实验模块自带的颜色、以后新加的颜色也都能跟着主题走。
import { BODY_COLORS, MEANING } from './visual-rules.ts';

export type ThemeId = 'paper' | 'night';
type RGBA = [number, number, number, number];
export type Theme = {
  id: ThemeId; name: string; dark: boolean;
  bg: string; ink: string; card: string;
  /** 画布字体：公式和字母、中文 */
  math: string; cjk: string;
  /** 线宽倍数 */
  lw: number;
  /** 背景纹理：坐标点或网格线 */
  grid: 'dots' | 'lines' | 'none';
  /** 画法：paper 试卷插图；manim 参考 Matheorems——平涂、标签不加底框、LaTeX 斜体、几何标注、加速度箭头 */
  style: 'paper' | 'manim';
  /** 角色表：纸面主题里的颜色 → 本主题的颜色（键为 6 位小写 hex） */
  roles: Record<string, string>;
  body: string[];
  meaning: typeof MEANING;
  /** 通用换算时彩色的最低亮度 */
  vividL: number;
  three: { bg: string; desk: string; deskLine: string; deskMajor: string; edge: string; edgeOpacity: number; flat: boolean; light: number; pal?: Record<string, string> };
};

const MATH_PAPER = '"Times New Roman", "Songti SC", serif', CJK_PAPER = '"PingFang SC", "Microsoft YaHei", sans-serif';

/** 纸面主题里反复出现的颜色，按角色归类 */
const ROLE_OF: Record<string, string> = {
  '#1a262a': 'ink', '#1b2422': 'ink', '#1b2a33': 'ink', '#101417': 'ink', '#12303b': 'ink', '#26343c': 'ink', '#2b3437': 'ink', '#556': 'ink', '#555566': 'ink',
  '#38474a': 'ink2', '#3d4846': 'ink2', '#2c4654': 'ink2', '#34505e': 'ink2',
  '#7c8680': 'soft', '#717b78': 'soft', '#6f7a78': 'soft', '#7c8c94': 'soft', '#9aa39e': 'soft', '#9aa7ad': 'soft', '#8f8a7c': 'soft',
  '#a99f88': 'rule', '#b9b09a': 'rule', '#a1a8a4': 'rule',
  '#f6f2e8': 'paper', '#f2efe8': 'paper', '#fffaf0': 'paper', '#fbf7ee': 'card', '#fffdf9': 'card', '#fffdf8': 'card', '#ffffff': 'card', '#fff6e2': 'card',
  '#e0d9c8': 'dot', '#efe9db': 'dot', '#e2dac8': 'dotMajor',
  '#e7e0cf': 'base', '#e6dfcf': 'base', '#efe8d7': 'base', '#d8d1bf': 'base', '#d8d2c4': 'base',
  '#e4cfa4': 'wood', '#f0e4c8': 'wood', '#d9b774': 'wood', '#c4a877': 'wood', '#c58a4a': 'wood',
  '#8a5a24': 'rod', '#7a6a4f': 'rod',
  '#1c5fc4': 'vel', '#c9711a': 'force', '#c8901b': 'acc', '#8a4a0c': 'resultant', '#5a4bb0': 'disp', '#c4372c': 'target', '#1f7a57': 'verified',
  '#1668d6': 'fieldB', '#2f6aa8': 'fieldB', '#3d7fb8': 'fieldB', '#d9730d': 'fieldE',
  '#c8322b': 'plus', '#d8332a': 'current', '#c8473b': 'plus', '#b5302a': 'plus',
  '#a3329a': 'zoom',
};

const night: Theme = {
  id: 'night', name: '暗夜', dark: true,
  bg: '#0d0d0e', ink: '#ececea', card: '#141416',
  math: '"KaTeX_Main", "Latin Modern Roman", "CMU Serif", Georgia, "Songti SC", serif', cjk: '"PingFang SC", "Microsoft YaHei", sans-serif',
  lw: .78, grid: 'none', style: 'manim', vividL: .62,
  roles: { ink: '#ececea', ink2: '#cfcfcc', soft: '#8b8c8e', rule: '#55575a', paper: '#0d0d0e', card: '#141416', dot: '#1d1e22', dotMajor: '#26272c', base: '#1b1c20',
    wood: '#9a8a5c', rod: '#c49a62', vel: '#5fd0c4', force: '#f08a6f', acc: '#f0b14a', resultant: '#ff6b57', disp: '#b39cff', target: '#ef7b62', verified: '#5fd0c4',
    fieldB: '#7fb0e6', fieldE: '#e3c35a', plus: '#ef7b62', current: '#ef7b62', zoom: '#e07ad8' },
  body: ['#e3c35a', '#9db2e8', '#8cc79a', '#d6b38a', '#c4a8dc', '#a9b3bd'],
  meaning: { velocity: '#5fd0c4', force: '#f08a6f', resultant: '#ff6b57', displacement: '#b39cff', target: '#ef7b62', verified: '#5fd0c4', ink: '#ececea', ink2: '#cfcfcc', paper: '#0d0d0e' },
  three: { bg: '#0d0d0e', desk: '#111113', deskLine: '#1d1e23', deskMajor: '#2a2c33', edge: '#ececea', edgeOpacity: .85, flat: true, light: .8,
    pal: { plinth: '#1a1b1f', track: '#2b2d33', mat: '#222429', belt: '#2a2c31', board: '#b89a45', box: '#7fb8cc', panel: '#26282d', wall: '#3a3d44', mark: '#ececea' } },
};
const paper: Theme = {
  id: 'paper', name: '纸面', dark: false,
  // 和暗夜同一套语义：青=速度、琥珀=加速度、珊瑚=力（合力深一档）、赤陶=所求、深墨=轨道、金=第一个物体；底色是偏暖的灰白纸
  bg: '#f7f5f0', ink: '#1f2326', card: '#fcfbf8', math: MATH_PAPER, cjk: CJK_PAPER, lw: 1, grid: 'dots', style: 'paper', vividL: 0,
  roles: { ink: '#1f2326', ink2: '#3e4347', soft: '#74797d', rule: '#b8b3a8', paper: '#f7f5f0', card: '#fcfbf8', dot: '#e3dfd6', dotMajor: '#d7d2c7', base: '#ece8df',
    wood: '#dcc58f', rod: '#8a6a3c', vel: '#14857a', force: '#d0624a', acc: '#c08414', resultant: '#a8432f', disp: '#6b5bb5', target: '#c8553d', verified: '#14857a',
    fieldB: '#2e6fb5', fieldE: '#c98a1a', plus: '#c8553d', current: '#c8553d', zoom: '#a3329a' },
  body: ['#e0a33a', '#6b88d0', '#6fa57f', '#c99a6b', '#9a80c6', '#8b98a5'],
  meaning: { velocity: '#14857a', force: '#d0624a', resultant: '#a8432f', displacement: '#6b5bb5', target: '#c8553d', verified: '#14857a', ink: '#1f2326', ink2: '#3e4347', paper: '#f7f5f0' },
  three: { bg: '#f7f5f0', desk: '#f7f5f0', deskLine: '#eeebe4', deskMajor: '#e1ddd3', edge: '#1f2326', edgeOpacity: .6, flat: false, light: 1,
    pal: { plinth: '#cfd3d2', track: '#4a5257', mat: '#a9b0b0', belt: '#3b4044', board: '#dcc58f', box: '#bcd9e2', panel: '#c3c9c9', wall: '#4a5257', mark: '#fcfbf8' } },
};
export const THEMES: Record<ThemeId, Theme> = { paper, night };
export const THEME_ORDER: ThemeId[] = ['paper', 'night'];

export let theme: Theme = paper;
const cache = new Map<string, string>();

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
function parse(c: string): RGBA | null {
  const s = c.trim().toLowerCase();
  if (s[0] === '#') {
    const h = s.slice(1); const x = h.length <= 4 ? h.split('').map((d) => d + d).join('') : h;
    if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/.test(x)) return null;
    return [parseInt(x.slice(0, 2), 16), parseInt(x.slice(2, 4), 16), parseInt(x.slice(4, 6), 16), x.length === 8 ? parseInt(x.slice(6, 8), 16) / 255 : 1];
  }
  const m = /^rgba?\(([^)]+)\)$/.exec(s); if (m) { const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p[3] ?? 1]; }
  if (s === 'white') return [255, 255, 255, 1]; if (s === 'black') return [0, 0, 0, 1];
  return null;
}
const hex6 = (c: RGBA) => '#' + c.slice(0, 3).map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('');
const out = (c: RGBA) => c[3] >= .999 ? hex6(c) : `rgba(${c.slice(0, 3).map((v) => Math.round(clamp(v, 0, 255))).join(',')},${+c[3].toFixed(3)})`;
function hsl([r, g, b]: RGBA): [number, number, number] {
  r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1)); let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; if (h < 0) h += 360;
  return [h, s, l];
}
function rgb(h: number, s: number, l: number, a: number): RGBA {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255, a];
}
const mix = (a: RGBA, b: RGBA, t: number): RGBA => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t];

/** 纸面主题的颜色换成当前主题的颜色；透明度保留 */
export function mapColor(c: string): string {
  if (typeof c !== 'string') return c;
  const hit = cache.get(c); if (hit) return hit;
  const p = parse(c); if (!p) return c;
  const role = ROLE_OF[hex6(p)];
  let r: RGBA;
  if (role && theme.roles[role]) { const q = parse(theme.roles[role])!; r = [q[0], q[1], q[2], q[3] * p[3]]; }
  else if (!theme.dark) { cache.set(c, c); return c; }   // 浅色主题：角色表以外的颜色原样
  else {
    const [h, s, l] = hsl(p), bg = parse(theme.bg)!, ink = parse(theme.ink)!;
    if (s < .3 || l > .84 || l < .2) {   // 近乎中性的：纸面的浅色变成本主题底色，深色变成本主题墨色
      const t = clamp((1 - l - .05) / .82); r = mix(bg, ink, t);
      if (s > .15) r = mix(r, rgb(h, .55, .55, 1), .3 * s);
      r[3] = p[3];
    } else r = rgb(h, clamp(s * 1.05), Math.max(l, theme.vividL), p[3]);   // 彩色：同一色相，提亮到在深底上看得清
  }
  const v = out(r); cache.set(c, v); return v;
}
/** 已经是本主题颜色（比如由物体颜色算出来的深浅），之后不再换算 */
export function keepColor(c: string) { cache.set(c, c); return c; }
/** 画布字体换成主题字体 */
export function mapFont(f: string): string {
  if (theme.id === 'paper') return f;
  if (/Times New Roman/.test(f)) {
    // 暗夜（Manim 风）：斜体字母用 Computer Modern 斜体（KaTeX_Math），正体用 KaTeX_Main，一律不加粗，和 LaTeX 排出来的一样
    if (theme.style === 'manim') { const italic = /\bitalic\b/.test(f); return f.replace(/\b[5-9]00\b\s*/, '').replace(/["']?Times New Roman["']?.*$/, italic ? '"KaTeX_Math", "KaTeX_Main", Georgia, serif' : '"KaTeX_Main", Georgia, "Songti SC", serif'); }
    return f.replace(/["']?Times New Roman["']?.*$/, theme.math);
  }
  if (/PingFang SC/.test(f) && !/KaTeX|Mono|Menlo/.test(f)) return f.replace(/["']?PingFang SC["']?.*$/, theme.cjk);
  return f;
}

/** 给 2D 画布装上主题换算：颜色、渐变、字体、线宽都在这里统一处理 */
export function themeCanvas(g: CanvasRenderingContext2D) {
  const tag = g as unknown as { __themed?: boolean }; if (tag.__themed) return; tag.__themed = true;
  const proto = Object.getPrototypeOf(g) as CanvasRenderingContext2D;
  const desc = (k: string) => Object.getOwnPropertyDescriptor(proto, k)!;
  for (const k of ['fillStyle', 'strokeStyle', 'shadowColor'] as const) {
    const d = desc(k); Object.defineProperty(g, k, { configurable: true, get() { return d.get!.call(g); }, set(v) { d.set!.call(g, typeof v === 'string' ? mapColor(v) : v); } });
  }
  const fd = desc('font'); Object.defineProperty(g, 'font', { configurable: true, get() { return fd.get!.call(g); }, set(v: string) { fd.set!.call(g, mapFont(v)); } });
  const ld = desc('lineWidth'); Object.defineProperty(g, 'lineWidth', { configurable: true, get() { return ld.get!.call(g) / theme.lw; }, set(v: number) { ld.set!.call(g, v * theme.lw); } });
  for (const k of ['createLinearGradient', 'createRadialGradient'] as const) {
    const raw = (g[k] as (...a: number[]) => CanvasGradient).bind(g);
    (g as unknown as Record<string, unknown>)[k] = (...a: number[]) => { const gr = raw(...a), add = gr.addColorStop.bind(gr); gr.addColorStop = (o: number, c: string) => add(o, mapColor(c)); return gr; };
  }
}

const listeners = new Set<() => void>();
export function onTheme(f: () => void) { listeners.add(f); return () => listeners.delete(f); }
export function setTheme(id: ThemeId) {
  theme = THEMES[id] ?? paper; cache.clear();
  // 本主题自己的颜色（MEANING、物体颜色改成了它们）再经过换算时原样保留
  for (const v of [...Object.values(theme.roles), ...theme.body, ...Object.values(theme.meaning), theme.bg, theme.ink, theme.card, ...Object.values(theme.three.pal ?? {}), theme.three.bg, theme.three.edge]) cache.set(v, v);
  Object.assign(MEANING, theme.meaning); BODY_COLORS.splice(0, BODY_COLORS.length, ...theme.body);
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = theme.id;
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', theme.id === 'paper' ? '#f1efea' : theme.bg);
    if (theme.style === 'manim') { void document.fonts?.load('16px KaTeX_Main').catch(() => undefined); void document.fonts?.load('italic 16px KaTeX_Math').catch(() => undefined); }
  }
  try { localStorage.setItem('nanti-theme', theme.id); } catch { /* 记不住也能用 */ }
  for (const f of listeners) f();
}
export function savedTheme(): ThemeId { try { const v = localStorage.getItem('nanti-theme') as ThemeId | null; if (v && v in THEMES) return v; } catch { /* 用默认 */ } return 'paper'; }
