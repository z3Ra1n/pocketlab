@echo off
rem Windows: double-click to open. Needs Node.js 22.18+ (https://nodejs.org).
rem Keep this file ASCII only: cmd.exe misreads UTF-8 batch files. All other messages come from tools/start.mjs.
cd /d "%~dp0"
chcp 65001 >nul
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found. Install the LTS version from https://nodejs.org, then open this file again.
  powershell -NoProfile -Command "[regex]::Unescape('\u6ca1\u6709\u627e\u5230 Node.js\u3002\u8bf7\u5148\u5230 https://nodejs.org \u4e0b\u8f7d LTS \u7248\u672c\u88c5\u4e0a\uff0c\u518d\u53cc\u51fb\u672c\u6587\u4ef6\u3002')"
  start "" https://nodejs.org/
  pause
  exit /b 1
)
node tools\start.mjs
if errorlevel 1 pause
