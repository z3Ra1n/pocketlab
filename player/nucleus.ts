// 原子核怎么画：A 个核子抱成一团，其中 Z 个是质子。位置以“一个核子的半径”为单位，从后往前排好，直接按顺序画就有前后遮挡。
export type Nucleon = { x: number; y: number; z: number; proton: boolean };
const SMALL: Record<number, [number, number][]> = { 1: [[0, 0]], 2: [[-.9, 0], [.9, 0]], 3: [[0, -1], [-.9, .55], [.9, .55]], 4: [[0, -1.2], [-1.1, 0], [1.1, 0], [0, 1.2]] };
const cache = new Map<string, Nucleon[]>();
export function nucleons(A: number, Z: number): Nucleon[] {
  const key = `${A}|${Z}`, hit = cache.get(key); if (hit) return hit;
  const n = Math.max(1, Math.min(300, Math.round(A))), z0 = Math.max(0, Math.min(n, Math.round(Z))), R = 1.12 * Math.cbrt(n), turn = (i: number, k: number) => 2 * Math.PI * (i * k % 1);
  const dice = (i: number) => { const v = Math.sin((i + 1) * 12.9898 + n * 78.233) * 43758.5453; return v - Math.floor(v); }, protons = new Set(Array.from({ length: n }, (_, i) => i).sort((a, b) => dice(a) - dice(b)).slice(0, z0));   // 哪几个是质子：固定的乱序，每次画都一样，质子中子混在一起
  const out = Array.from({ length: n }, (_, i): Nucleon => {
    const proton = protons.has(i);
    if (SMALL[n]) return { x: SMALL[n][i][0], y: SMALL[n][i][1], z: i, proton };
    const h = 1 - 2 * (i * .7548776662 % 1), q = turn(i, .569840291), r = (R - .55) * Math.cbrt((i + .5) / n), s = Math.sqrt(1 - h * h);   // 球内均匀分布：高度和方向各用一个互不相关的无理数，不会排成螺线
    return { x: r * s * Math.cos(q), y: r * h, z: r * s * Math.sin(q), proton };
  }).sort((a, b) => a.z - b.z);
  cache.set(key, out); return out;
}
