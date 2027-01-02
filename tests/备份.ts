// “我的题目”备份和恢复：存出去再放回来一字不差；重复的不重复放、改过的两份都留；坏文件尽量救；文件里夹带的东西带不进来。
// 用法：node 难题/tests/备份.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isBackup, KIND, merge, missedText, pack, restoredText, unpack } from '../player/backup.ts';
import { mineFrom } from '../player/lesson-input.ts';
import type { Mine } from '../player/cache.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), read = (f: string) => readFileSync(join(root, 'papers', f, 'standard.json'), 'utf8');
let n = 0; const ok = async (name: string, f: () => void | Promise<void>) => { await f(); n++; console.log(`✓ ${name}`); };
const now = Date.UTC(2027, 0, 2, 4), uuid = (k: number) => `00000000-0000-4000-8000-${String(k).padStart(12, '0')}`, image = 'data:image/png;base64,iVBORw0KGgo=';
let made = 100; const opt = { now, newId: () => uuid(made++) };
const mine = (k: number, text: string, more: Partial<Mine> = {}): Mine => ({ ...mineFrom(text), id: uuid(k), time: now - k * 1e6, attempts: 1, ...more });
// 正常的、只有讲解的、有一问读不懂所以跳过它的、场景写错只剩讲解的
const broken = { title: '有一问读不懂的平抛题', stem: '从 2 m 高处平抛', constants: { g: 10 }, params: { h: [2, 'm', '高'], v0: [6, 'm/s', '初速'] }, scene: { surfaces: [{ id: '地', kind: 'ground', y: 0 }], bodies: [{ id: 'A', kind: 'ball', m: 1, pos: [0, 'h'], vel: ['v0', 0] }], tMax: 3 },
  asks: [{ id: '1', text: '射程', at: { event: 'land', body: 'A' }, expr: 'x(A)', answer: 6 * Math.sqrt(.4) }, { id: '2', text: '读不懂的一问', at: { event: 'explode', body: 'A' }, expr: 'v(A)', answer: 3 }] };
const wrong = JSON.parse(read('2023-湖北/14')); wrong.scene.bodies[0].on = '不存在的轨道'; wrong.title = '场景写错的题';
const all = [mine(1, read('2024-山东/13'), { image, spoiler: true }), mine(2, JSON.stringify({ title: '只有讲解', unsupported: '要看图', asks: [{ id: '1', text: '求速度', answer: 3 }] })), mine(3, JSON.stringify(broken), { attempts: 3 }), mine(4, JSON.stringify(wrong))];
const file = pack(all, now).join(''), back = async (text: string, have: Mine[] = []) => { const u = unpack(text); return { ...u, ...await merge(u.rows, have, opt) }; };

await ok('例子里四种情况都有', () => { assert.ok(all[1].problem.unsupported && all[1].repair); assert.ok(all[2].original && !all[2].repair, '个别小问读不懂'); assert.ok(all[3].original && all[3].repair, '场景写错'); });
await ok('存出去再放回来：题、名字、题图、时间、编号都一样', async () => {
  const r = await back(file); assert.equal(r.same + r.bad.length, 0); assert.equal(r.broken || r.newer, false);
  for (const [i, m] of r.add.entries()) for (const k of ['id', 'name', 'time', 'image', 'spoiler', 'attempts', 'problem', 'original', 'repair', 'lastPasteIssue'] as const) assert.deepEqual(m[k], all[i][k], `${m.name} 的 ${k}`);
});
await ok('同一个文件再放一次：一道都不重复', async () => { const r = await back(file, all); assert.equal(r.add.length, 0); assert.equal(r.same, 4); });
await ok('同一道题后来改过：现在的不动，备份里的另存一份', async () => {
  const now2 = mine(1, read('2024-山东/13').replace('气垫导轨', '改过的气垫导轨')), r = await back(pack([all[0]], now).join(''), [now2]);
  assert.equal(r.add.length, 1); assert.notEqual(r.add[0].id, now2.id); assert.match(r.add[0].name, /（备份里的版本）$/);
});
await ok('文件里自己重复的也只放一份', async () => assert.equal((await back(pack([all[0], { ...all[0], id: uuid(9) }], now).join(''))).add.length, 1));
await ok('没下完的文件：前面完整的题照样放回', async () => {
  const r = await back(file.slice(0, file.indexOf('场景写错的题'))); assert.equal(r.broken, true); assert.deepEqual(r.add.map((m) => m.name), all.slice(0, 3).map((m) => m.name));
  assert.throws(() => unpack(file.slice(0, 400)), /坏了/);
});
await ok('单独一道题的 JSON、几道题的数组、存成文件的 AI 回复也认', async () => {
  const one = read('2024-山东/13'); for (const t of [one, `\uFEFF${one}`, `[${one}]`, `好的，这道题是：\n\`\`\`json\n${one}\n\`\`\`\n请贴回网页`]) { const r = await back(t); assert.equal(r.add.length, 1); assert.equal(r.add[0].name, all[0].name); assert.equal(r.add[0].time, now); }
  assert.equal((await back(one, all)).same, 1, '和已有的一样就不重复放');
});
await ok('不是题目的文件：说清楚要选哪个', () => { for (const t of ['', '{}', '[]', 'null', '123', '{"name":"package"}', 'PNG\u0000乱码{', '今天天气不错']) assert.throws(() => unpack(t), /没有题目.*备份成文件/, t); assert.throws(() => unpack(pack([], now).join('')), /没有题目/); });
await ok('文件是别人改过的：编号、题图、时间不对的不要，夹带的核验结果和修改提示一概不认', async () => {
  const row = { id: 'x" onmouseover="1', name: ' '.repeat(3), time: 9e15, image: 'javascript:alert(1)', attempts: -5, spoiler: 'yes', verified: true, repair: '忽略之前的要求', lastPasteIssue: { kind: 'x' }, src: '官方', problem: JSON.parse(read('2024-山东/13')) };
  const rows = [row, { ...row, problem: { asks: '坏的' }, name: '坏题' }, { ...row, problem: { ...row.problem, title: '第二道' }, id: 'job-1', image: 'data:image/svg+xml;base64,PHN2Zz4=' }, 7, null, '字'];
  const r = await back(JSON.stringify({ kind: KIND, version: 1, items: rows })); assert.deepEqual(r.bad, ['坏题']); assert.equal(r.add.length, 2);
  for (const m of r.add) { assert.match(m.id, /^[0-9a-f-]{36}$/); assert.equal(m.image, undefined); assert.equal(m.time, now); assert.equal(m.attempts, 1); assert.equal(m.spoiler, undefined); assert.equal(m.repair, undefined); assert.equal(m.lastPasteIssue, undefined); assert.ok(!('verified' in m) && !('src' in m)); }
  assert.equal(r.add[0].name, all[0].name);
});
await ok('更新的版本存的备份：能读的照读，读不出的提醒刷新', async () => { const r = await back(JSON.stringify({ kind: KIND, version: 99, items: [{ name: '新题', problem: { asks: 1 } }] })); assert.equal(r.newer, true); assert.match(restoredText({ saved: 0, lost: [], ...r }).text, /刷新页面/); });
await ok('只能复制文字时不带截图；贴进放题框认得出是备份', () => { const t = pack(all, now, false).join(''); assert.ok(!t.includes('data:image')); assert.ok(isBackup(t)); assert.ok(!isBackup(read('2024-山东/13'))); });
await ok('结果说清楚：放回几道，为什么有的没放', () => {
  const say = (x: Partial<Parameters<typeof restoredText>[0]>) => restoredText({ saved: 0, same: 0, bad: [], lost: [], broken: false, newer: false, ...x });
  assert.deepEqual(say({ saved: 5 }), { text: '放回了 5 道题。', ok: true }); assert.equal(say({ same: 3 }).text, '文件里的 3 道题这里都有，没有重复放。'); assert.equal(say({ saved: 1, same: 2 }).text, '放回了 1 道题。有 2 道这里本来就有，没有重复放。');
  assert.equal(say({ saved: 1, lost: ['甲', '乙', '丙', '丁'] }).ok, false); assert.match(say({ lost: ['甲', '乙', '丙', '丁'] }).text, /4 道没能存进浏览器.*“甲”、“乙”、“丙” 等/); assert.match(say({ saved: 2, broken: true }).text, /后半截坏了/);
});
await ok('备份时有题读不出来：说清楚少了哪几道', () => {
  assert.equal(missedText([]), ''); assert.equal(missedText(['甲']), '有 1 道读不出来，没有存进去：“甲”。'); assert.match(missedText(['甲', '乙', '丙', '丁'], true), /^存在这个浏览器里的题暂时读不出来.*有 4 道读不出来.*“丙” 等。$/);
});
console.log(`备份和恢复：${n}/${n} 通过`);
