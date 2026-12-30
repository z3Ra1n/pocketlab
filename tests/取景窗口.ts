// 播放窗口和起始位置的通用规则：node tests/取景窗口.ts
import assert from 'node:assert/strict';
import { simulate } from '../engine/sim.ts';
import { offTrack } from '../engine/repair.ts';
import { tailEnd } from '../player/timeline.ts';
let passed = 0; const test = (name: string, fn: () => void) => { fn(); passed++; console.log(`通过 ${name}`); };
type Spec = Parameters<typeof simulate>[0];
const run = (scene: unknown) => simulate(scene as Spec, { g: 10 }, { sample: 1 / 60 });

// 2023 山东 18 第 1 问那种：滑到弧底问受力，之后飞出去、掉进没有地面的空处
const arc = run({ tMax: 3, surfaces: [{ id: '弧', kind: 'arc', center: [0, .8], radius: .8, start: 180, end: 270, turn: 'ccw', side: 'inside' }], bodies: [{ id: 'C', kind: 'ball', m: 1, on: '弧', at: 0, v: 0 }] });
const leave = arc.events.find((e) => e.type === 'leave')!.t;
test('问到弧底：飞出去以后的画面不放，只多放到不用拉远镜头的地方', () => { const t = tailEnd(arc, 0, leave, 1.5); assert.ok(t >= leave && t < leave + .15, `到 ${t}`); });
test('问的是一瞬间：照旧放满，让学生看到接下来的运动', () => assert.equal(tailEnd(arc, 0, 0, 1.5), 1.5));

const stop = run({ tMax: 3, surfaces: [{ id: '地', kind: 'ground', y: 0, mu: .5 }], bodies: [{ id: 'A', kind: 'block', m: 1, on: '地', x: 0, v: 4 }] });
test('之后停住不动：多放一会儿不影响取景，照旧放满', () => assert.ok(Math.abs(tailEnd(stop, 0, .8, 1.5) - Math.min(1.5, stop.samples.at(-1)!.t)) < .05));

const track = (at: number) => run({ tMax: .01, surfaces: [{ id: '面', from: [-10, 0], to: [0, 0] }], bodies: [{ id: 'A', kind: 'block', m: 1, on: '面', at, v: 1 }] });
test('at 写成坐标、落到轨道外面：提示', () => { const m = offTrack(track(-3)); assert.equal(m.length, 1); assert.match(m[0], /0～10/); });
test('at 在轨道范围里：不提示', () => { assert.equal(offTrack(track(7)).length, 0); assert.equal(offTrack(track(0)).length, 0); assert.equal(offTrack(track(10)).length, 0); });
console.log(`\n共通过 ${passed} 项`);
