// 首页和播放器共用的小东西：现在是在自己电脑上用还是在线版、仓库地址、复制文字。

/** 由本机服务打开的（server/main.mjs 和开发模式会在 <html> 上写 data-local）：能自动生成、能读“我的题目”文件夹。没有这个标记就是在线版：纯静态网页，没有 /api */
export const LOCAL = document.documentElement.hasAttribute('data-local');
export const REPO = 'https://github.com/z3Ra1n/nanti-dongqilai';
/** 不用 GitHub 账号也能填的反馈表（问卷、群邀请的地址）。有了就填在这里，反馈窗口会多一个入口；空着就不显示 */
export const FORM = '';

/** 复制文字。有的浏览器（微信、QQ 里打开的网页，不是 https 的地址）不给用新接口，退回老办法；两样都不行返回 false */
export async function copyText(text: string): Promise<boolean> {
  try { if (navigator.clipboard) { await navigator.clipboard.writeText(text); return true; } } catch { /* 换老办法 */ }
  const active = document.activeElement as HTMLElement | null, box = document.createElement('textarea');
  box.value = text; box.readOnly = true; box.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px';
  (active?.closest<HTMLElement>('[role=dialog]') ?? document.body).append(box);
  let ok = false; try { box.focus({ preventScroll: true }); box.setSelectionRange(0, text.length); ok = document.execCommand('copy'); } catch { /* 不支持 */ }
  box.remove(); active?.focus?.({ preventScroll: true }); return ok;
}
