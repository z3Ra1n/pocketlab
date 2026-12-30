// 数据都放在 server/data/ 里（不进 git）：生成记录、上传的题图、API 设置。只在你自己的电脑上。
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

export const dataDir = process.env.NANTI_DATA ?? join(dirname(fileURLToPath(import.meta.url)), 'data');
mkdirSync(join(dataDir, 'uploads'), { recursive: true });
export const db = new DatabaseSync(join(dataDir, 'nanti.db'));
db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY, user_id INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL, topic TEXT NOT NULL, text TEXT, answer TEXT, image TEXT,
  phase TEXT, round INTEGER NOT NULL DEFAULT 0, title TEXT, label TEXT, reply TEXT, repair TEXT, error TEXT, charged INTEGER NOT NULL DEFAULT 0,
  tokens_in INTEGER NOT NULL DEFAULT 0, tokens_cached INTEGER NOT NULL DEFAULT 0, tokens_out INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL, started INTEGER, finished INTEGER);
`);
// meta：JSON，{ images:[{f,role}], together, only }。image 列留着存第一张图（旧记录只有它）
for (const sql of ['ALTER TABLE jobs ADD COLUMN model TEXT', 'ALTER TABLE jobs ADD COLUMN meta TEXT']) { try { db.exec(sql); } catch { /* 已有这一列 */ } }

export const now = () => Date.now();
export const token = (n = 24) => randomBytes(n).toString('base64url');
