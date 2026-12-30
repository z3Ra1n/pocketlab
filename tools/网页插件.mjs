// 打包和开发模式用的两个小插件。
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';

/** 引擎版本号：引擎全部源文件的指纹。算过的题按它记在浏览器里，改了引擎，旧结果自动作废。
 *  网页里写 import version from 'virtual:engine-version'，只拿到这一串字，不用把源码也打进网页 */
export const engineVersion = (root) => {
  const ID = '\0virtual:engine-version', dir = join(root, 'engine');
  const read = () => { const h = createHash('sha256'); for (const f of readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith('.ts') && !f.split(sep).pop().startsWith('.')).sort()) h.update(f.split(sep).join('/')).update(readFileSync(join(dir, f))); return h.digest('hex').slice(0, 12); };
  return {
    name: 'nanti-engine-version',
    resolveId: (id) => id === 'virtual:engine-version' ? ID : undefined,
    load: (id) => id === ID ? `export default ${JSON.stringify(read())}` : undefined,
    configureServer(server) { server.watcher.on('change', (f) => { if (!f.startsWith(dir)) return; const m = server.moduleGraph.getModuleById(ID); if (m) server.moduleGraph.invalidateModule(m); }); },
  };
};

/** 本机服务（server/main.mjs）发页面时会在 <html> 上写 data-local，网页据此显示“自动生成”和“设置”；没有这个标记就是在线版。开发模式也有本机服务，这里照样写上。
 *  想在开发模式里看在线版的样子：NANTI_ONLINE=1 npm run dev */
export const markLocal = (html) => html.replace(/<html lang="zh-CN"/, '$& data-local');
export const localMark = () => ({ name: 'nanti-local', apply: 'serve', transformIndexHtml: (html) => process.env.NANTI_ONLINE ? html : markLocal(html) });

const attr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
/** 链接发到别处时显示的标题、说明和图（og 标签），以及静态托管用的 404 页。
 *  图和网址要写完整地址，由环境变量 SITE_URL 给（如 https://某人.github.io/仓库名/）；没给就只写标题和说明 */
export const sharePlugin = (site = process.env.SITE_URL) => {
  const home = site ? new URL(site.endsWith('/') ? site : `${site}/`) : undefined;
  return {
    name: 'nanti-share', apply: 'build',
    transformIndexHtml(html, ctx) {
      const title = /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? '', about = /<meta name="description" content="([^"]*)"/.exec(html)?.[1] ?? '', page = ctx.path.endsWith('/index.html') ? '' : ctx.path.split('/').pop();
      const tags = [['og:type', 'website'], ['og:site_name', '难题动起来'], ['og:locale', 'zh_CN'], ['og:title', title], ['og:description', about]];
      if (home) tags.push(['og:url', new URL(page, home).href], ['og:image', new URL('share.jpg', home).href], ['og:image:width', 1200], ['og:image:height', 630], ['og:image:alt', '题目在左、按小问播放的动画在右']);
      return html.replace('</head>', `${tags.map(([k, v]) => `<meta property="${k}" content="${attr(v)}">`).join('\n')}\n<meta name="twitter:card" content="${home ? 'summary_large_image' : 'summary'}">\n${home && !page ? `<link rel="canonical" href="${attr(home.href)}">\n` : ''}</head>`);
    },
    generateBundle() { this.emitFile({ type: 'asset', fileName: '404.html', source: notFound(home?.pathname ?? '/') }); },
  };
};
const notFound = (base) => `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>没有这个页面 · 难题动起来</title>
<style>
:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-content:center;justify-items:center;gap:14px;padding:24px;box-sizing:border-box;text-align:center;background:#f1efea;color:#1f2326;font:15px/1.7 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif}
h1{margin:0;font-size:24px;font-weight:600}p{margin:0;max-width:30em}a{color:inherit;text-underline-offset:3px}a:focus-visible{outline:2px solid currentColor;outline-offset:3px;border-radius:4px}
.go{margin-top:8px;padding:10px 18px;border-radius:10px;background:#b5452f;color:#fff8f4;text-decoration:none;font-weight:500}.go:hover{background:#9d3a26}
@media (prefers-color-scheme:dark){body{background:#09090a;color:#ecebe8}}
</style>
</head>
<body>
<h1>没有这个页面</h1>
<p>网址可能写错了，或者这道题换了位置。题库里可以按年份和分类找到它。</p>
<a class="go" href="${attr(base)}#/library">去题库找</a>
<a href="${attr(base)}">回到首页</a>
</body>
</html>
`;
