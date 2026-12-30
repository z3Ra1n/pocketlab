#!/bin/bash
# 维护者用：给题库每道题截一张动画缩略图（亮色、暗色各一张），存到 player/public/thumbs/。
# 需要 ego-browser（https://github.com/ego-lite）和 ffmpeg，并且先用 npm start 在 5180 端口启动（或用 BASE 指定地址）。
# 没有缩略图的题（新加的题、没有动画的题），题库里显示板块图标，不影响使用。
#   bash tools/缩略图.sh              全部重截
#   ONLY=示例-滑雪 bash tools/缩略图.sh   只截名字里含这个词的题；几个词用英文逗号隔开
#   MISSING=1 bash tools/缩略图.sh          只截还没有缩略图的题（加了新题后用）
#   PART=0/3 MISSING=1 bash tools/缩略图.sh  分三份同时跑的第一份（另外两份是 1/3、2/3）
# 边截边存：中途断了，已经截好的都在，用 MISSING=1 接着跑就行。
#   VW=760 VH=284 W=1400 SUFFIX=-big ONLY=… bash tools/缩略图.sh   截首页大卡片用的高清大图（存成 <题>-paper-big.jpg）
# 播放器地址带 ?thumb 时整页只剩画面、四周少留白；按列表里差不多的大小截（VW×VH），线条和字在小图上才看得清。
set -euo pipefail
cd "$(dirname "$0")/.."
BASE="${BASE:-http://localhost:5180}"; OUT="$PWD/player/public/thumbs"; TMP="$(mktemp -d)"
mkdir -p "$OUT"
# 截好的 PNG 随时转成 JPG 存进题库，不等到最后
convert_ready() { for f in "$TMP"/*.png; do [ -e "$f" ] || continue; local b; b="$(basename "$f" .png)"; ffmpeg -nostdin -loglevel error -y -i "$f" -vf "scale=${W:-720}:-1:flags=lanczos" -q:v 3 "$OUT/$b${SUFFIX:-}.jpg" && rm -f "$f"; done; }
( while [ -d "$TMP" ]; do convert_ready || true; sleep 3; done ) & CONVERTER=$!
trap 'kill $CONVERTER 2>/dev/null || true; wait $CONVERTER 2>/dev/null || true; convert_ready || true; rm -rf "$TMP"; echo "现在有 $(ls "$OUT" | wc -l) 张在 $OUT"' EXIT
ego-browser nodejs <<EOF
const fs = await import("node:fs/promises");
const [part, parts] = "${PART:-0/1}".split("/").map(Number), NAME = "截题库缩略图" + (parts > 1 ? part + 1 : "");
const old = (await listTaskSpaces()).find((s) => s.name === NAME);
const task = !old ? await createTaskSpace(NAME) : old.ownership === "user" ? await claimTaskSpace(NAME) : await useTaskSpace(NAME);
const page = task.page("p1");
await page.cdp("Emulation.setDeviceMetricsOverride", { width: ${VW:-520}, height: ${VH:-200}, deviceScaleFactor: 2, mobile: false });
const cat = await (await fetch("$BASE/catalog.json")).json();
const only = "${ONLY:-}".split(",").filter(Boolean);
const missing = "${MISSING:-}" === "1", have = new Set(await fs.readdir("$OUT"));
let n = 0, seq = 0;
// 页面只加载一次（?qa 打开质检接口），题目在页面里换；每道题算好后亮色、暗色连着各截一张，比每张都整页重开快几倍
await page.goto("$BASE/play.html?thumb=1&qa", { timeout: 60000 });
await page.waitForFunction(() => !!window.__qa, null, { timeout: 60000 });
// 页面静止时，后台窗口迟迟不出新的一帧，一张图要等好几秒；放一个看不见的小动画，浏览器一直在出帧，截图就只要几十毫秒
await page.evaluate(() => { const d = document.createElement("div"); d.style.cssText = "position:fixed;left:0;top:0;width:1px;height:1px;background:#888;opacity:.01"; document.body.append(d); d.animate([{ opacity: .01 }, { opacity: .02 }], { duration: 300, iterations: Infinity }); });
const at = new Map((await page.evaluate(() => __qa.list().map((x) => x.key))).map((k, i) => [k, i]));
for (const c of cat) {
  if (only.length && !only.some((w) => c.key.includes(w))) continue;
  const base = c.key.replace(/\//g, "__"), themes = ["paper", "night"].filter((t) => !(missing && have.has(base + "-" + t + "${SUFFIX:-}.jpg")));
  if (!themes.length || !at.has(c.key) || seq++ % parts !== part) continue;
  // 难题第一次算要十几秒：不在 evaluate 里等（它 15 秒就超时），在页面里记下算完没有，最多等两分半；算不完的题跳过
  await page.evaluate((i) => { window.__thumbDone = false; __qa.open(i).finally(() => { window.__thumbDone = true; }); }, at.get(c.key));
  if (!(await page.waitForFunction(() => window.__thumbDone === true, null, { timeout: 150000 }).then(() => true, () => false))) { console.log("算不完，跳过", c.key); continue; }
  const ok = await page.evaluate(() => { const b = document.getElementById("allBtn"); const none = !document.getElementById("noAnimation").hidden; if (b) b.click(); for (const id of ["velocityToggle", "forceToggle"]) { const x = document.getElementById(id); if (x && x.checked) x.click(); } return !none; });
  if (!ok) continue;
  await page.waitForTimeout(600);
  // 取过程的中段；这一刻画面是空的就换几个时刻，都空的题不存图（题库里显示板块图标，比一张白图好）
  const drawn = await page.evaluate(async () => {
    const s = document.getElementById("scrub"), nap = (ms) => new Promise((f) => setTimeout(f, ms)); document.querySelector('[data-theme-id="paper"]')?.click();
    for (const v of ["450", "150", "700", "950"]) { s.value = v; s.dispatchEvent(new Event("input")); await nap(160); const cv = document.querySelector("#scene canvas.scene2d"); if (!cv || cv.offsetParent === null || __qa.ink()) return true; }
    return false;
  });
  if (!drawn) { console.log("画面是空的，不存图", c.key); continue; }
  for (const theme of themes) {
    await page.evaluate((t) => document.querySelector('[data-theme-id="' + t + '"]').click(), theme);
    await page.waitForTimeout(450);
    // 浏览器偶尔一帧没画出来会超时：重试几次，还不行就跳过这一张，下次 MISSING=1 会补上
    let r = null; for (let i = 0; i < 4 && !r; i++) r = await page.cdp("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: ${VW:-520}, height: ${VH:-200}, scale: 1 } }, { timeout: 6000 }).catch(() => null);
    if (!r) { console.log("没截到", c.key, theme); continue; }
    const f = "$TMP/" + base + "-" + theme; await fs.writeFile(f + ".part", Buffer.from(r.data, "base64")); await fs.rename(f + ".part", f + ".png"); n++;
  }
}
await page.evaluate(() => { document.querySelector('[data-theme-id="paper"]')?.click(); localStorage.setItem("nanti-theme", "paper"); });
await task.finish({ keep: [] });
console.log("截了", n, "张");
EOF
