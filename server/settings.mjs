// 生成用的 AI 接口设置：OpenAI 兼容格式（DeepSeek、Kimi、通义千问、豆包、OpenAI、OpenRouter 等都支持）。
// 存在 server/data/settings.json（不进 git，只在你自己的电脑上）。也可以用环境变量或 .env 文件指定，环境变量优先：
//   NANTI_API_BASE、NANTI_API_KEY、NANTI_MODEL、NANTI_VISION（1/0）、NANTI_MAX_TOKENS
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataDir } from './db.mjs';

const file = join(dataDir, 'settings.json');
const envFile = join(dirname(fileURLToPath(import.meta.url)), '..', '.env');

/** 读 .env（只认 KEY=VALUE，不覆盖已有环境变量） */
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}

const DEFAULTS = { baseUrl: '', apiKey: '', model: '', vision: true, maxTokens: 32768 };

export function getSettings() {
  let s = { ...DEFAULTS };
  try { s = { ...s, ...JSON.parse(readFileSync(file, 'utf8')) }; } catch { /* 还没设置过 */ }
  const e = process.env;
  // 环境变量换了接口地址、没有一起给 key：存着的 key 是给原来那个地址的，不能带过去
  if (e.NANTI_API_BASE) { if (originOf(e.NANTI_API_BASE) !== originOf(s.baseUrl)) s.apiKey = ''; s.baseUrl = e.NANTI_API_BASE; }
  if (e.NANTI_API_KEY) s.apiKey = e.NANTI_API_KEY;
  if (e.NANTI_MODEL) s.model = e.NANTI_MODEL;
  if (e.NANTI_VISION) s.vision = e.NANTI_VISION !== '0';
  if (e.NANTI_MAX_TOKENS) s.maxTokens = +e.NANTI_MAX_TOKENS;
  s.baseUrl = String(s.baseUrl).trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
  return s;
}
/** 地址的“协议 + 主机 + 端口”。已保存的 key 只发给这个地址：换了地址就要重新填，免得 key 被带到别的网站 */
const originOf = (u) => { try { return new URL(String(u).trim()).origin; } catch { return ''; } };
export const ready = (s = getSettings()) => !!(s.baseUrl && s.apiKey && s.model);
/** 给网页看的：key 只露最后 4 位 */
export function publicSettings() {
  const s = getSettings();
  return { baseUrl: s.baseUrl, model: s.model, vision: s.vision, maxTokens: s.maxTokens, hasKey: !!s.apiKey, keyTail: s.apiKey ? s.apiKey.slice(-4) : '', ready: ready(s), fromEnv: !!(process.env.NANTI_API_KEY || process.env.NANTI_API_BASE) };
}
export function saveSettings(input) {
  let cur = { ...DEFAULTS };
  try { cur = { ...cur, ...JSON.parse(readFileSync(file, 'utf8')) }; } catch { /* 第一次保存 */ }
  const next = {
    baseUrl: String(input.baseUrl ?? cur.baseUrl).trim(),
    apiKey: input.apiKey ? String(input.apiKey).trim() : cur.apiKey,   // 不填 key 表示保留原来的
    model: String(input.model ?? cur.model).trim(),
    vision: input.vision === undefined ? cur.vision : !!input.vision,
    maxTokens: Math.max(1024, Math.min(200000, +(input.maxTokens ?? cur.maxTokens) || DEFAULTS.maxTokens)),
  };
  if (originOf(next.baseUrl) !== originOf(getSettings().baseUrl) && process.env.NANTI_API_KEY) throw Object.assign(new Error('API key 写在 .env（或环境变量）里，换接口地址请一起改那里的 NANTI_API_BASE'), { code: 400 });
  if (originOf(next.baseUrl) !== originOf(cur.baseUrl) && !input.apiKey && cur.apiKey) throw Object.assign(new Error('换了接口地址，要重新填 API key；原来的 key 只会发给原来的地址'), { code: 400 });
  writeFileSync(file, JSON.stringify(next, null, 2), { mode: 0o600 });
  return publicSettings();
}
/** 用临时设置发请求，测试/列模型时用。没填 key 时用已保存的，但只限同一个地址 */
export function mergeDraft(draft = {}) {
  const s = getSettings();
  const baseUrl = String(draft.baseUrl || s.baseUrl).trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
  if (originOf(baseUrl) !== originOf(s.baseUrl)) s.apiKey = '';
  return { ...s, ...Object.fromEntries(Object.entries(draft).filter(([, v]) => v !== '' && v !== undefined && v !== null)), baseUrl };
}
