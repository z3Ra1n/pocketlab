// 反馈一道题：题目、停在哪一问哪一步、版本和浏览器自动写好，读者选个原因、写一两句就行。
// 可以去 GitHub 提，也可以把内容复制下来发给别人；网页自己什么都不上传。
import VERSION from 'virtual:engine-version';
import { FORM, LOCAL, REPO, copyText } from './site.ts';

export type Place = { /** 题库题的文件夹名；自己放的题没有 */ key?: string; title: string; ask: string; step: string; time?: string; href?: string; /** 自己放的题：别人没有这道题，要把题目数据一起带上 */ problem?: unknown };
const REASONS = ['答案不对', '动画和题目不符', '讲解有错或看不懂', '画面显示有问题', '其他'];

/** 反馈的正文；data 为假时不带题目数据（GitHub 的预填地址放不下，改成提示去粘贴） */
export function feedbackText(at: Place, reason: string, note: string, data: boolean): string {
  return [`**题目**：${at.title}${at.key ? `（${at.key}）` : '（自己放的题）'}`, `**位置**：${[at.ask, at.step, at.time].filter(Boolean).join('，')}`, `**问题**：${reason}`, '', note.trim() || '（没有写说明）', '', '---',
    ...(at.href ? [`页面：${at.href}`] : []), `版本：${VERSION} · ${LOCAL ? '自己电脑上' : '在线版'}`, `浏览器：${navigator.userAgent}`,
    ...(at.problem ? ['', ...(data ? ['题目数据：', '```json', JSON.stringify(at.problem), '```'] : ['题目数据：（已经复制好了，请在这里粘贴）'])] : [])].join('\n');
}
export const issueUrl = (at: Place, reason: string, note: string) => `${REPO}/issues/new?${new URLSearchParams({ title: `${at.title.slice(0, 60)} ${at.ask}：${reason}`, body: feedbackText(at, reason, note.slice(0, 1200), false) })}`;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
let at: Place, opener: HTMLElement | null = null;
const reason = () => document.querySelector<HTMLInputElement>('#fbWhy input:checked')?.value ?? '';
const note = () => $<HTMLTextAreaElement>('fbNote').value;
const say = (text: string) => { $('fbSaid').textContent = text; };
function close() { $('fbBox').hidden = true; opener?.focus(); }
/** 没选原因时先提醒，选了才往下走 */
const picked = () => { if (reason()) return true; say('先选一下哪里不对'); document.querySelector<HTMLInputElement>('#fbWhy input')?.focus(); return false; };
export function openFeedback(place: Place, from: HTMLElement | null) {
  at = place; opener = from;
  if (!$('fbWhy').childElementCount) {
    $('fbWhy').innerHTML = REASONS.map((r) => `<label><input type="radio" name="fbWhy" value="${r}"><span>${r}</span></label>`).join('');
    $('fbWhy').onchange = () => say('');
    $('fbClose').onclick = close;
    $('fbBox').addEventListener('click', (e) => { if (e.target === $('fbBox')) close(); });
    $('fbBox').addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') close(); });
    $('fbCopy').onclick = async () => { if (picked()) say(await copyText(feedbackText(at, reason(), note(), true)) ? '已复制，发给把网页给你的人就行' : '浏览器没让复制，请再点一次'); };
    $<HTMLAnchorElement>('fbForm').href = FORM; $('fbForm').hidden = !FORM;
    // 链接在点下去时才写好内容；自己放的题顺便把题目数据放进剪贴板
    $('fbGo').addEventListener('click', (e) => {
      if (!picked()) { e.preventDefault(); return; }
      $<HTMLAnchorElement>('fbGo').href = issueUrl(at, reason(), note());
      if (at.problem) void copyText(JSON.stringify(at.problem)).then((ok) => say(ok ? '题目数据已复制，在 GitHub 页面里粘贴上' : '题目数据没复制成，请点“复制反馈内容”再贴过去'));
    });
  }
  document.querySelectorAll<HTMLInputElement>('#fbWhy input').forEach((x) => { x.checked = false; });
  $<HTMLTextAreaElement>('fbNote').value = ''; say('');
  $('fbWhat').textContent = `会带上：${[at.title, at.ask, at.step].filter(Boolean).join('，')}，网页版本和浏览器型号${at.problem ? '，还有这道题的数据' : ''}。`;
  $('fbBox').hidden = false; document.querySelector<HTMLInputElement>('#fbWhy input')?.focus({ preventScroll: true });
}
