// 截图存之前先缩小：手机原图一张好几 MB，放几十道题浏览器的空间就满了，备份文件也大得发不出去。
const SMALL = 6e5, EDGE = 2000;
const dataUrl = (b: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(new Error('这张图片读不出来')); r.readAsDataURL(b); });
/** 读成 data URL。不大的原样用；大的缩到长边 2000 像素以内、存成 JPEG，题目上的字仍然看得清 */
export async function shrink(from: Blob | string): Promise<string> {
  if (typeof from === 'string' ? from.length < SMALL * 4 / 3 : from.size < SMALL) return typeof from === 'string' ? from : dataUrl(from);
  const url = typeof from === 'string' ? from : URL.createObjectURL(from);
  try {
    const img = await new Promise<HTMLImageElement>((ok, no) => { const x = new Image(); x.onload = () => ok(x); x.onerror = () => no(new Error('这张图片读不出来')); x.src = url; });
    const k = Math.min(1, EDGE / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', .9);
  } catch { return typeof from === 'string' ? from : dataUrl(from); }   // 这个浏览器画不出来的格式：原样存
  finally { if (typeof from !== 'string') URL.revokeObjectURL(url); }
}
