#!/bin/bash
# Mac：双击打开“难题动起来”。第一次会自动安装、打包，之后秒开。需要先装 Node.js 22.18+（https://nodejs.org）。
cd "$(dirname "$0")" || exit 1
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
command -v node >/dev/null || { echo "没有找到 Node.js。请先到 https://nodejs.org 下载 LTS 版本装上，再双击本文件。"; read -r -p "按回车关闭"; exit 1; }
node tools/start.mjs || read -r -p "按回车关闭"
