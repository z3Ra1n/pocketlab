// 内容安全策略（CSP）：打包时写进两个页面，本地服务和静态托管都生效。
// 只准跑自己的脚本、只准连自己的服务：题目里万一混进标签，也跑不了脚本、带不走数据。开发模式（npm run dev）不加，热更新要用内联脚本。
import { createHash } from 'node:crypto';

const FONT = 'https://cdn.jsdelivr.net/npm/lxgw-wenkai-webfont@1.7.0/';   // 标题字体，页面里唯一的外部资源
export function cspOf(html) {
  const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`);
  return [
    "default-src 'self'",
    `script-src 'self' ${inline.join(' ')}`.trim(),
    `style-src 'self' 'unsafe-inline' ${FONT}`,   // KaTeX 排公式要用行内样式
    `font-src 'self' data: ${FONT}`,
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "object-src 'none'", "base-uri 'none'", "form-action 'self'",
  ].join('; ');
}
export const cspPlugin = () => ({
  name: 'nanti-csp', apply: 'build',
  transformIndexHtml: { order: 'post', handler: (html) => html.replace(/<meta charset="utf-8" ?\/?>/, (m) => `${m}\n<meta http-equiv="Content-Security-Policy" content="${cspOf(html)}">`) },
});
