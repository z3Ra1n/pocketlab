// 首页和播放器共用的小东西：现在是在自己电脑上用还是在线版、仓库地址、复制文字。

/** 由本机服务打开的（server/main.mjs 和开发模式会在 <html> 上写 data-local）：能自动生成、能读“我的题目”文件夹。没有这个标记就是在线版：纯静态网页，没有 /api */
export const LOCAL = document.documentElement.hasAttribute('data-local');
export const REPO = 'https://github.com/z3Ra1n/pocketlab';
/** 不用 GitHub 账号也能填的反馈表（问卷、群邀请的地址）。有了就填在这里，反馈窗口会多一个入口；空着就不显示 */
export const FORM = '';

/** 在微信、QQ、小红书、抖音这些 App 里打开的网页：存不了文件，App 清缓存时题也会没 */
export const IN_APP = /MicroMessenger|\bQQ\/|Weibo|xhsdiscover|XiaoHongShu|aweme|BytedanceWebview|NewsArticle|DingTalk|AlipayClient|ZhihuHybrid|BiliApp/i.test(navigator.userAgent);
/** iPhone、iPad 的浏览器和 Mac 的 Safari：连续 7 天没来过的网站，存的东西会被自动清掉（https://webkit.org/tracking-prevention/），“我的题目”里要提醒 */
export const FORGETS = /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|Android/.test(navigator.userAgent);

/** 复制文字。有的浏览器（微信、QQ 里打开的网页，不是 https 的地址）不给用新接口，退回老办法；两样都不行返回 false */
export async function copyText(text: string): Promise<boolean> {
  try { if (navigator.clipboard) { await navigator.clipboard.writeText(text); return true; } } catch { /* 换老办法 */ }
  const active = document.activeElement as HTMLElement | null, box = document.createElement('textarea');
  box.value = text; box.readOnly = true; box.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px';
  (active?.closest<HTMLElement>('[role=dialog]') ?? document.body).append(box);
  let ok = false; try { box.focus({ preventScroll: true }); box.setSelectionRange(0, text.length); ok = document.execCommand('copy'); } catch { /* 不支持 */ }
  box.remove(); active?.focus?.({ preventScroll: true });
  if (!ok) handCopy(text);
  return ok;
}
/** 浏览器两种复制都不给用（有些 App 里打开的网页）：把文字摆出来，让人自己长按全选复制 */
function handCopy(text: string) {
  document.getElementById('handCopy')?.remove();
  const d = document.createElement('dialog'); d.id = 'handCopy'; d.setAttribute('aria-label', '手动复制');
  d.innerHTML = '<b>这个浏览器不让网页自动复制</b><p>点一下文字会全部选中，再长按选“复制”（电脑按 Ctrl/⌘ + C）。或者换系统自带的浏览器打开。</p><textarea readonly rows="8"></textarea><form method="dialog"><button>关闭</button></form>';
  d.style.cssText = 'width:min(520px,calc(100vw - 32px));box-sizing:border-box;padding:20px;border:1px solid var(--line2);border-radius:14px;background:var(--card);color:var(--ink);font:14px/1.7 var(--sans)';
  const ta = d.querySelector('textarea')!; ta.value = text;
  ta.style.cssText = 'width:100%;box-sizing:border-box;margin:10px 0;padding:10px;border:1px solid var(--line2);border-radius:8px;background:transparent;color:inherit;font:16px/1.5 var(--sans)';
  d.querySelector('button')!.style.cssText = 'float:right;min-height:40px;padding:0 18px;border:1px solid var(--line2);border-radius:8px;background:transparent;color:inherit;font:inherit';
  ta.onclick = () => ta.setSelectionRange(0, text.length); d.onclose = () => d.remove();
  document.body.append(d); d.showModal();
}
