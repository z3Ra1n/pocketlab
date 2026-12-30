// 约数：官方答案常按有效数字四舍五入（0.33、1.7、1.0×10⁻⁵）。写了几位就按几位核对，不要求和引擎只差千分之一。
// 只放宽到“四舍五入后相同”，或只差中间取近似带来的一点（千分之三，三位以上时末位差 1）。算作一致时标 rounded，页面同时写出引擎算得的数。
// 只写了一位、或两位整数（5、12）时差别可达百分之几，要题目、答案或解答里说明了是约数（约、≈、保留几位）才放宽，否则算对不上。

/** 要求保留几位：sig 有效数字，dec 小数。说了是约数但没说几位时是空对象 */
export type Rounding = { sig?: number; dec?: number };

const DIGIT: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4 };
const SAYS = /≈|\\approx|大约|约(?=为|是|等于|\s*[\d.$(（−-])|有效数字|位小数|小数点后|四舍五入|估算/;
const digits = (s: string) => DIGIT[s] ?? +s;

/** 文字里有没有说结果是约数；按顺序看，先说清位数的那一段算数 */
export function roundingOf(texts: unknown[]): Rounding | undefined {
  let said: Rounding | undefined;
  for (const x of texts) {
    const s = String(x ?? ''); if (!SAYS.test(s)) continue;
    const sig = /([一二两三四1-4])\s*位\s*有效数字/.exec(s), dec = /小数点后面?第?\s*([一二两三四1-4])\s*位|([一二两三四1-4])\s*位小数/.exec(s);
    if (sig) return { sig: digits(sig[1]) };
    if (dec) return { dec: digits(dec[1] ?? dec[2]) };
    said ??= {};
  }
  return said;
}

/** 题目明说保留几位时，四舍五入允许的差（那一位的半个单位）；没说清是 Infinity。要求四位小数，就不能只对到千分之一 */
export function askedUnit(claimed: number, said: unknown[]): number {
  const r = roundingOf(said); if (!claimed || !r) return Infinity;
  return .5 * (1 + 1e-6) * (r.dec !== undefined ? 10 ** -r.dec : r.sig ? 10 ** (Math.floor(Math.log10(Math.abs(claimed)) + 1e-12) - r.sig + 1) : Infinity);
}
/** 差别在这个比例以内（或写成的位数正好对得上）：多半是中间取了近似、常数多取了一位，不当成错，也不算核验，页面写明差多少。g 取 9.8 还是 10 至少差 1%，不在此列 */
export const CLOSE = .008;

type Literal = { value: number; sig: number; approx: boolean };
const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
/** 有效数字的个数；整数末尾的 0 说不清是不是有效数字，不算 */
const sigOf = (m: string) => { const d = m.replace(/^[+\-−]/, ''); return (d.includes('.') ? d.replace('.', '').replace(/^0+/, '') : d.replace(/^0+|0+$/g, '')).length || 1; };
/** 文字里写出的数：1.70、1.0×10⁻⁵、1.6\times10^{-19}；approx 表示前面紧跟着“约”或“≈” */
export function literals(text: unknown): Literal[] {
  const s = String(text ?? '').replace(/[⁻⁺]?[⁰¹²³⁴-⁹]+/g, (x) => `^{${[...x].map((c) => c === '⁻' ? '-' : c === '⁺' ? '' : SUP.indexOf(c)).join('')}}`).replace(/−/g, '-').replace(/\\[a-zA-Z]+/g, (x) => `${x} `);   // \\approx1.7 里的 1.7 要能认出来
  const out: Literal[] = [];
  for (const m of s.matchAll(/(?<![\w.^{_])(-?\d+(?:\.\d+)?)(?:\s*(?:\\times|\\cdot|×|·|\*)\s*10\s*\^?\s*\{?\s*(-?\d+)\s*\}?|[eE](-?\d+))?/g)) {
    const value = Number(`${m[1]}e${m[2] ?? m[3] ?? 0}`);
    if (Number.isFinite(value)) out.push({ value, sig: sigOf(m[1]), approx: /(?:≈|\\approx|约为?|约等于|大约)[\s$={}(（]*$/.test(s.slice(0, m.index)) });
  }
  return out;
}
/** 同一个数，允许差单位换算的 10 的整数次方（0.33 m 和 33 cm） */
const sameNumber = (a: number, b: number) => { const p = Math.log10(Math.abs(a / b)); return a * b > 0 && Math.abs(p - Math.round(p)) < 1e-9 && Math.abs(p) < 13; };

/** 直接写成一个数（1.7、"1.70"），不是要算的式子 */
const plain = (written: unknown): string | undefined => { const s = String(written ?? '').trim(); return /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(s) ? s : undefined; };

/**
 * 所给的数四舍五入后和引擎一致。
 * written：JSON 里写的 answer 或 check.value；said：题目、问题、答案原文，从中看有没有说是约数；work：解答文字，只有“≈”紧跟着这个数才算说明。
 * 返回 'yes'；'unsaid' 表示位数对得上、但哪里都没说是约数（不算错，也不算核验）；'no' 表示四舍五入后也不同。
 */
export function roundedMatch(claimed: number, engine: number, written: unknown, said: unknown[], work: unknown[] = []): 'yes' | 'unsaid' | 'no' {
  const w = plain(written); if (w && !claimed) { const dec = roundingOf(said)?.dec; return dec !== undefined && Math.abs(engine) < .5 * 10 ** -dec ? 'yes' : 'no'; }   // 要求两位小数，0.004 就该写成 0.00
  if (!w || !claimed || !Number.isFinite(engine)) return 'no';
  // 写成 n 位有效数字时，末位的一个单位
  const unit = (n: number) => 10 ** (Math.floor(Math.log10(Math.abs(claimed)) + 1e-12) - n + 1), gap = Math.abs(claimed - engine);
  const near = (n: number) => gap <= Math.min(.5 * unit(n) * (1 + 1e-6), .1 * Math.abs(claimed));
  const own = sigOf(w.replace(/[eE].*$/, ''));
  // JSON 里的数丢掉了末尾的 0（1.0 变成 1）：文字里写着同一个数时，按文字里的位数算
  // 答案原文写了几位就按几位（said 里答案排在最前）；别处碰巧也有这个数（1.00 V、10 Ω）时不拿它的位数来要求
  const same = [...said, ...work].flatMap(literals).filter((x) => sameNumber(x.value, claimed)), own1 = [said[0], [...said.slice(1), ...work]].map((g) => [g].flat().flatMap(literals).filter((x) => sameNumber(x.value, claimed))).find((g) => g.length) ?? [], shown = own1.length ? Math.max(...own1.map((x) => x.sig)) : 0;
  const rule = roundingOf(said) ?? (same.some((x) => x.approx) ? {} : undefined);
  if (!rule) {
    // 写成带小数点的两位数（1.7、0.0042）而且四舍五入后正好一致：就是约数，页面会同时写出引擎算得的数。差的正好是 9.8 和 10 之比时不放宽：那是 g 取错了
    const g = Math.abs(claimed / engine), wrongG = [9.8 / 10, 10 / 9.8, Math.sqrt(.98), Math.sqrt(1 / .98)].some((k) => Math.abs(g - k) < 1e-3), places = Math.max(own, shown);
    // 三位以上时末位差 1（不到千分之五）、别的差千分之三以内：中间步骤先取近似、常数多取一位就会差这么多，不是物理上的错
    if (gap <= .003 * Math.abs(claimed) || (places >= 3 && gap <= Math.min(unit(places) * (1 + 1e-6), .005 * Math.abs(claimed)))) return 'yes';
    if (places >= 3 || (places === 2 && w.includes('.') && !wrongG)) return near(places) ? 'yes' : 'no';
    return near(2) ? 'unsaid' : 'no';
  }
  const asked = rule.sig ?? (rule.dec !== undefined ? Math.max(1, Math.floor(Math.log10(Math.abs(claimed)) + 1e-12) + 1 + rule.dec) : 0);
  const n = Math.max(own, shown >= 2 ? shown : asked || 2);   // 先看原文把这个数写成几位，再看题目要求保留几位；都没说清就按两位
  if (own < 2 && shown < 2 && !asked && gap <= .03 * Math.abs(claimed)) return 'yes';   // “约为 80 m”“约 4×10⁶”只写了一位，差 3% 以内算一致
  return near(n) || !asked && gap <= Math.min(unit(n) * (1 + 1e-6), .005 * Math.abs(claimed)) ? 'yes' : 'no';   // 中间步骤先取了近似，末位可能差 1
}
