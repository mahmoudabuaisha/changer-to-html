/** Amounts in words, Arabic and English: reading them, and writing them in the style already on the page. */
import { add, type Dec, dec, MINOR_DIGITS, round } from './decimal.ts';
import { almost, plainWord } from './text.ts';

interface Noun { one: string; two: string; few: string; many: string; feminine: boolean }
interface Money { code: string; main: Noun; sub: Noun; per: number }
const noun = (one: string, two: string, few: string, many: string, feminine = false): Noun => ({ one, two, few, many, feminine });
const AGORA = noun('أغورة', 'أغورتان', 'أغورات', 'أغورة', true);
const CENT = noun('سنت', 'سنتان', 'سنتات', 'سنتا');
const FILS = noun('فلس', 'فلسان', 'فلوس', 'فلسا');
const PIASTRE = noun('قرش', 'قرشان', 'قروش', 'قرشا');
const HALALA = noun('هللة', 'هللتان', 'هللات', 'هللة', true);
const DINAR = noun('دينار', 'ديناران', 'دنانير', 'دينارا');
const RIYAL = noun('ريال', 'ريالان', 'ريالات', 'ريالا');
const POUND = noun('جنيه', 'جنيهان', 'جنيهات', 'جنيها');
/** The first entry of a currency is the default. The others are used when the page already words it that way. */
const ARABIC: Money[] = [
  { code: 'ILS', main: noun('شيكل', 'شيكلان', 'شواكل', 'شيكلا'), sub: AGORA, per: 100 }, { code: 'ILS', main: noun('شيقل', 'شيقلان', 'شواقل', 'شيقلا'), sub: AGORA, per: 100 },
  { code: 'JOD', main: DINAR, sub: FILS, per: 1000 }, { code: 'JOD', main: DINAR, sub: PIASTRE, per: 100 },
  { code: 'USD', main: noun('دولار', 'دولاران', 'دولارات', 'دولارا'), sub: CENT, per: 100 }, { code: 'EUR', main: noun('يورو', 'يورو', 'يورو', 'يورو'), sub: CENT, per: 100 },
  { code: 'GBP', main: POUND, sub: noun('بنس', 'بنسان', 'بنسات', 'بنسا'), per: 100 }, { code: 'EGP', main: POUND, sub: PIASTRE, per: 100 },
  { code: 'SAR', main: RIYAL, sub: HALALA, per: 100 }, { code: 'QAR', main: RIYAL, sub: noun('درهم', 'درهمان', 'دراهم', 'درهما'), per: 100 },
  { code: 'AED', main: noun('درهم', 'درهمان', 'دراهم', 'درهما'), sub: FILS, per: 100 }, { code: 'KWD', main: DINAR, sub: FILS, per: 1000 }, { code: 'BHD', main: DINAR, sub: FILS, per: 1000 },
];
const ENGLISH: Record<string, [string, string, string, string]> = {
  ILS: ['shekel', 'shekels', 'agora', 'agorot'], JOD: ['dinar', 'dinars', 'fils', 'fils'], USD: ['dollar', 'dollars', 'cent', 'cents'], EUR: ['euro', 'euros', 'cent', 'cents'], GBP: ['pound', 'pounds', 'penny', 'pence'],
  SAR: ['riyal', 'riyals', 'halala', 'halalas'], QAR: ['riyal', 'riyals', 'dirham', 'dirhams'], AED: ['dirham', 'dirhams', 'fils', 'fils'], KWD: ['dinar', 'dinars', 'fils', 'fils'], BHD: ['dinar', 'dinars', 'fils', 'fils'], EGP: ['pound', 'pounds', 'piastre', 'piastres'],
};

type Meaning = { k: 'num'; v: number } | { k: 'hundred'; v: number } | { k: 'scale'; v: number } | { k: 'pair'; v: number } | { k: 'ten' } | { k: 'main'; codes: string[]; v: number } | { k: 'sub'; per: Record<string, number>; v: number } | { k: 'half' } | { k: 'filler' };
const AR = new Map<string, Meaning>();
const EN = new Map<string, Meaning>();
const put = (map: Map<string, Meaning>, m: Meaning, ...list: string[]): void => { for (const w of list) if (!map.has(plainWord(w))) map.set(plainWord(w), m); };

const ONES: [string, string][] = [['', ''], ['واحد', 'إحدى'], ['اثنان', 'اثنتان'], ['ثلاثة', 'ثلاث'], ['أربعة', 'أربع'], ['خمسة', 'خمس'], ['ستة', 'ست'], ['سبعة', 'سبع'], ['ثمانية', 'ثماني'], ['تسعة', 'تسع'], ['عشرة', 'عشر']];
const TENS = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
const oblique = (w: string): string => w.replace(/ون$/, 'ين').replace(/ان$/, 'ين');
ONES.forEach(([m, f], v) => { if (v > 0 && v < 10) put(AR, { k: 'num', v }, m, f); });
put(AR, { k: 'num', v: 1 }, 'واحدة', 'أحد'); put(AR, { k: 'num', v: 2 }, 'اثنين', 'اثنتين', 'اثنا', 'اثنتا', 'اثني', 'اثنتي', 'إثنان'); put(AR, { k: 'num', v: 8 }, 'ثمان');
put(AR, { k: 'ten' }, 'عشر', 'عشرة');
TENS.forEach((w, i) => { if (w) put(AR, { k: 'num', v: i * 10 }, w, oblique(w)); });
put(AR, { k: 'hundred', v: 1 }, 'مئة', 'مائة', 'مية'); put(AR, { k: 'num', v: 200 }, 'مئتان', 'مئتين', 'مائتان', 'مائتين', 'مئتا', 'مائتا', 'مئتي', 'مائتي');
for (let v = 3; v < 10; v++) for (const h of ['مئة', 'مائة']) put(AR, { k: 'num', v: v * 100 }, ONES[v][1] + h, ONES[v][1].replace(/ي$/, '') + h);
put(AR, { k: 'scale', v: 1000 }, 'ألف', 'آلاف', 'الاف'); put(AR, { k: 'pair', v: 1000 }, 'ألفان', 'ألفين', 'ألفي', 'ألفا');
put(AR, { k: 'scale', v: 1_000_000 }, 'مليون', 'مليونا', 'ملايين'); put(AR, { k: 'pair', v: 1_000_000 }, 'مليونان', 'مليونين');
put(AR, { k: 'half' }, 'نصف');
/** Coins by word, then how many of them make one unit of each currency. فلس is 1/1000 of a dinar but 1/100 of a dirham. */
const COINS = new Map<string, Extract<Meaning, { k: 'sub' }>>();
const UNITS = new Map<string, Extract<Meaning, { k: 'main' }>>();
function currency(code: string, main: [string, number][], sub: [string, number][], per: number): void {
  for (const [w, v] of main) {
    const e = UNITS.get(plainWord(w)) ?? { k: 'main', codes: [], v };
    if (!e.codes.includes(code)) e.codes.push(code);
    UNITS.set(plainWord(w), e);
  }
  for (const [w, v] of sub) {
    const e = COINS.get(plainWord(w)) ?? { k: 'sub', per: {}, v };
    e.per[code] ??= per;
    COINS.set(plainWord(w), e);
  }
}
const forms = (n: Noun): [string, number][] => [[n.one, 1], [n.many, 1], [n.few, 1], [n.two, n.two === n.one ? 1 : 2], [oblique(n.two), n.two === n.one ? 1 : 2]];
for (const m of ARABIC) currency(m.code, forms(m.main), forms(m.sub), m.per);
for (const [w, m] of [...UNITS, ...COINS]) put(AR, m, w);
const arabicWords = new Set(AR.keys());
const ADJECTIVES = ['أمريكي', 'أميركي', 'أردني', 'إسرائيلي', 'سعودي', 'قطري', 'كويتي', 'بحريني', 'إماراتي', 'مصري', 'إسترليني', 'جديد'];
for (const a of ADJECTIVES) put(AR, { k: 'filler' }, a, `${a}ا`, `${a}ة`);

['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'].forEach((w, i) => put(EN, { k: 'num', v: i + 1 }, w));
['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'].forEach((w, i) => put(EN, { k: 'num', v: (i + 2) * 10 }, w));
put(EN, { k: 'num', v: 0 }, 'zero'); put(EN, { k: 'num', v: 1 }, 'a'); put(EN, { k: 'hundred', v: 1 }, 'hundred'); put(EN, { k: 'scale', v: 1000 }, 'thousand'); put(EN, { k: 'scale', v: 1_000_000 }, 'million'); put(EN, { k: 'half' }, 'half');
for (const [code, [a, b, c, d]] of Object.entries(ENGLISH)) currency(code, [[a, 1], [b, 1]], [[c, 1], [d, 1]], 10 ** MINOR_DIGITS[code]);
for (const [w, m] of [...UNITS, ...COINS]) if (!arabicWords.has(w)) put(EN, m, w);
put(EN, { k: 'main', codes: ['ILS'], v: 1 }, 'nis', 'sheqels', 'sheqel'); put(EN, { k: 'filler' }, 'us', 'american', 'jordanian', 'israeli', 'new', 'sterling', 'saudi', 'kuwaiti', 'qatari', 'uae', 'emirati', 'egyptian', 'bahraini');

/** "دينار أردني" must not become "دولار أردني". */
export const withoutNation = (list: string[]): string[] => list.filter((w) => !ADJECTIVES.some((a) => plainWord(w) === plainWord(a) || plainWord(w) === plainWord(`${a}ا`) || plainWord(w) === plainWord(`${a}ة`)) && !/^(us|american|jordanian|israeli|new|sterling|saudi|kuwaiti|qatari|uae|emirati|egyptian|bahraini)$/i.test(w));

export type WordsLanguage = 'ar' | 'en';
/** exact is false when a word had to be matched despite a wrong letter. */
export interface Reading { amount: Dec; language: WordsLanguage; start: number; end: number; exact: boolean; codes: string[] | null }

function meaning(raw: string, map: Map<string, Meaning>): { m: Meaning; exact: boolean; and: boolean } | null {
  const w = plainWord(raw);
  const direct = map.get(w);
  if (direct) return { m: direct, exact: true, and: false };
  if (map === AR && w.startsWith('و')) {
    const rest = map.get(w.slice(1));
    if (rest) return { m: rest, exact: true, and: true };
  }
  if (map === EN && w === 'and') return { m: { k: 'filler' }, exact: true, and: true };
  if (w.length < 5) return null;
  for (const [t, and] of map === AR && w.startsWith('و') ? [[w, false], [w.slice(1), true]] as const : [[w, false]] as const) {
    // A misread word counts only when it can be one thing.
    const found = [...map].filter(([k]) => k.length >= 4 && almost(k, t)).map(([, v]) => v);
    if (found.length && found.every((f) => JSON.stringify(f) === JSON.stringify(found[0]))) return { m: found[0], exact: false, and };
  }
  return null;
}

/** Finds and reads the amount in a list of words. Null when there is none, or when a word inside it is unknown. */
export function readWords(tokens: string[], code: string | null = null): Reading | null {
  const language: WordsLanguage = tokens.some((t) => /[\u0620-\u064a]/.test(t)) ? 'ar' : 'en';
  const map = language === 'ar' ? AR : EN;
  const pieces = tokens.flatMap((t, i) => (language === 'en' ? t.split('-') : [t]).map((w) => ({ w, i, r: meaning(w, map), slash: /^(\d{1,3})\/(100|1000)$/.exec(w) })));
  const isNumber = (p: (typeof pieces)[number]): boolean => p.r !== null && (['num', 'ten', 'hundred', 'scale', 'pair'].includes(p.r.m.k) || ('v' in p.r.m && p.r.m.v === 2)) && !(p.w.toLowerCase() === 'a');
  const known = pieces.flatMap((p, k) => ((p.r && p.r.m.k !== 'filler') || p.slash ? [k] : []));
  if (!pieces.some(isNumber) || !pieces.some((p) => p.r?.m.k === 'main' || p.r?.m.k === 'sub')) return null;
  const [from, to] = [known[0], known.at(-1)!];

  let total = 0; let group = 0; let any = false; let exact = true; let main: string[] | null = null; let afterMain = false;
  let amount = dec(0);
  const take = (): number => { const v = total + group; total = 0; group = 0; any = false; return v; };
  for (let k = from; k <= to; k++) {
    const { r, slash } = pieces[k];
    if (slash) { amount = add(amount, dec(Number(slash[1]), slash[2].length - 1)); continue; }
    if (!r) {
      if (/^[\p{P}]*$/u.test(pieces[k].w)) continue;
      return null;
    }
    exact &&= r.exact;
    // درهم is a currency of its own, and a coin of the riyal.
    const m: Meaning = r.m.k === 'main' && main ? COINS.get(plainWord(pieces[k].w).replace(/^و(?=.{3})/, '')) ?? r.m : r.m;
    if (m.k === 'num') {
      if (afterMain && !r.and && m.v <= 2 && !any && language === 'ar') { afterMain = false; continue; } // "دينار واحد"
      group += m.v; any = true;
    } else if (m.k === 'ten') { group += 10; any = true; }
    else if (m.k === 'hundred') { if (language === 'en' || (group > 2 && group < 10 && !r.and)) group = (group || 1) * 100; else group += 100; any = true; }
    else if (m.k === 'scale') { total += (group || 1) * m.v; group = 0; any = true; }
    else if (m.k === 'pair') { if (plainWord(pieces[k].w).endsWith('الفا') && group > 0) total += group * m.v; else total += group + 2 * m.v; group = 0; any = true; }
    else if (m.k === 'half') amount = add(amount, dec(5, 1));
    else if (m.k === 'main') {
      if (main) return null;
      amount = add(amount, dec(any ? take() : language === 'en' ? 0 : m.v));
      main = m.codes; afterMain = true; continue;
    } else if (m.k === 'sub') {
      const per = m.per[code && (main === null || main.includes(code)) ? code : main?.[0] ?? ''] ?? Object.values(m.per)[0];
      amount = add(amount, dec(any ? take() : m.v, String(per).length - 1));
      afterMain = true; continue;
    }
    if (m.k !== 'filler') afterMain = false;
  }
  if (any && language === 'en') amount = add(amount, dec(take())); // "US dollars eight hundred"
  else if (any) return null;
  const filler = (k: number): boolean => pieces[k]?.r?.m.k === 'filler' && !pieces[k].r!.and;
  let end = to; while (filler(end + 1)) end++;
  let start = from; while (language === 'en' && filler(start - 1)) start--;
  return { amount, language, start: pieces[start].i, end: pieces[end].i, exact, codes: main };
}

/** Writes an amount, copying the spelling and grammar habits of the phrase it replaces. */
export function writeWords(amount: Dec, code: string, old: string): string {
  return /[\u0620-\u064a]/.test(old) ? arabic(amount, code, old) : english(amount, code, old);
}

function split(amount: Dec, per: number): [number, number] {
  const minor = round(amount, String(per).length - 1).n;
  const v = Number(minor < 0n ? -minor : minor);
  return [Math.floor(v / per), v % per];
}

function arabic(amount: Dec, code: string, old: string): string {
  const has = (n: Noun): boolean => [n.one, n.two, n.few, n.many].some((w) => old.split(/\s+/).map(plainWord).some((o) => o === plainWord(w) || o === `و${plainWord(w)}`));
  const options = ARABIC.filter((m) => m.code === code);
  const money = options.find((m) => has(m.main) && has(m.sub)) ?? options.find((m) => has(m.main)) ?? options[0];
  if (!money) return old;
  // A coin the page prefers may be too coarse for this amount: 0.705 dinars cannot be said in piastres.
  const fine = round(amount, String(money.per).length - 1);
  const use = fine.n * 10n ** BigInt(12 - fine.s) === round(amount, 12).n ? money : options.find((m) => m.per === 10 ** MINOR_DIGITS[code]) ?? money;
  const [major, minor] = split(amount, use.per);
  const ten = /(عشر|ثلاث|أربع|خمس|ست|سبع|ثمان|تسع)ين|ألفين|مئتين|مائتين|اثنين/.test(old);
  const adjective = ADJECTIVES.find((a) => old.split(/\s+/).some((w) => [a, `${a}ا`, `${a}ة`].map(plainWord).includes(plainWord(w))));
  const parts: string[] = [];
  if (major || !minor) parts.push(counted(major, use.main, adjective));
  if (minor) parts.push(counted(minor, use.sub));
  let text = parts.join(' و');
  if (ten) text = text.replace(/(\S+)(ون|ان)(?=\s|$)/g, (w, a: string, b: string) => (AR.has(plainWord(w)) || AR.has(plainWord(w).slice(1)) ? `${a}ين` : a + b));
  if (/ما?ئة|ما?ئتا/.test(old) && /مائ/.test(old)) text = text.replace(/مئ/g, 'مائ');
  if (/اً|ًا/.test(old)) text = text.replace(/(\S{3,}[^\sاأإىةو]ا)(?=\s|$)/g, (w) => (w.endsWith('تا') || w.endsWith('لفا') && !/ألفا/.test(w) || AR.get(plainWord(w))?.k === 'pair' ? w : `${w}ً`));
  return text;
}

function counted(v: number, n: Noun, adjective?: string): string {
  const adj = (form: 'one' | 'few' | 'many'): string => (adjective ? ` ${adjective}${form === 'many' ? 'ا' : form === 'few' || n.feminine ? 'ة' : ''}` : '');
  if (v === 0) return `صفر ${n.one}${adj('one')}`;
  if (v === 1) return `${n.one} ${n.feminine ? 'واحدة' : 'واحد'}${adj('one')}`;
  if (v === 2) return n.two === n.one ? `اثنان ${n.one}` : `${n.two}${adjective ? ` ${adjective}ان` : ''}`;
  const r = v % 100;
  const form = r >= 3 && r <= 10 ? 'few' : r >= 11 ? 'many' : 'one';
  return `${cardinal(v, n.feminine, true)} ${n[form]}${adj(form)}`;
}

/** @param joined true when a noun follows directly, which shortens مئتان and ألفان. */
function cardinal(v: number, feminine: boolean, joined: boolean): string {
  const out: string[] = [];
  const scale = (n: number, one: string, two: string, few: string, many: string, dual: string, last: boolean): void => {
    if (!n) return;
    const r = n % 100;
    if (n === 1) out.push(one);
    else if (n === 2) out.push(last && joined ? dual : two);
    else out.push(`${cardinal(n, false, true)} ${r >= 3 && r <= 10 ? few : r >= 11 ? many : one}`);
  };
  scale(Math.floor(v / 1_000_000), 'مليون', 'مليونان', 'ملايين', 'مليونا', 'مليونا', v % 1_000_000 === 0);
  scale(Math.floor(v / 1000) % 1000, 'ألف', 'ألفان', 'آلاف', 'ألفا', 'ألفا', v % 1000 === 0);
  const rest = v % 1000;
  const h = Math.floor(rest / 100);
  if (h) out.push(h === 1 ? 'مئة' : h === 2 ? (joined && rest === 200 ? 'مئتا' : 'مئتان') : `${ONES[h][1]}مئة`.replace('ثمانيمئة', 'ثمانمئة'));
  const r = rest % 100;
  const g = feminine ? 1 : 0;
  if (r > 0 && r <= 10) out.push(ONES[r][r === 1 && feminine ? 1 : g]);
  else if (r === 11) out.push(feminine ? 'إحدى عشرة' : 'أحد عشر');
  else if (r === 12) out.push(feminine ? 'اثنتا عشرة' : 'اثنا عشر');
  else if (r > 12 && r < 20) out.push(`${ONES[r - 10][g]} ${feminine ? 'عشرة' : 'عشر'}`);
  else if (r >= 20) out.push([ONES[r % 10][g], TENS[Math.floor(r / 10)]].filter(Boolean).join(' و'));
  return out.join(' و');
}

const EN_ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const EN_TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

function english(amount: Dec, code: string, old: string): string {
  const names = ENGLISH[code];
  if (!names) return old;
  const [major, minor] = split(amount, 10 ** MINOR_DIGITS[code]);
  const tokens = old.trim().split(/\s+/);
  const and = /hundred and (?!\S*\s*(?:cents?|\d))/i.test(old);
  const hyphen = !/(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety) (?:one|two|three|four|five|six|seven|eight|nine)\b/i.test(old);
  const below = (v: number): string => {
    const h = Math.floor(v / 100); const r = v % 100;
    const small = r < 20 ? EN_ONES[r] : EN_TENS[Math.floor(r / 10)] + (r % 10 ? (hyphen ? '-' : ' ') + EN_ONES[r % 10] : '');
    return [h ? `${EN_ONES[h]} hundred` : '', small].filter(Boolean).join(and ? ' and ' : ' ');
  };
  const say = (v: number): string => (v === 0 ? 'zero' : [[Math.floor(v / 1_000_000), ' million'], [Math.floor(v / 1000) % 1000, ' thousand'], [v % 1000, '']].filter(([g]) => g).map(([g, s]) => below(g as number) + s).join(and && v % 1000 && v % 1000 < 100 && v > 1000 ? ' and ' : ' '));
  // The currency is kept as the page words it: "US dollars", "NIS", "Jordanian dinars".
  const at = tokens.findIndex((t) => EN.get(plainWord(t))?.k === 'main');
  let first = at; while (first > 0 && EN.get(plainWord(tokens[first - 1]))?.k === 'filler') first--;
  const known = at >= 0 && (EN.get(plainWord(tokens[at])) as { codes: string[] }).codes.includes(code);
  let currency = known ? tokens.slice(first, at + 1).join(' ') : names[1];
  if (major === 1) currency = currency.replace(/s$/i, ''); else if (known && currency.toLowerCase().endsWith(names[0])) currency += 's';
  const slash = /\d+\/(100|1000)/.exec(old);
  const coins = slash ? `${String(minor).padStart(MINOR_DIGITS[code], '0')}/${10 ** MINOR_DIGITS[code]}` : minor ? `${say(minor)} ${minor === 1 ? names[2] : names[3]}` : '';
  let number = say(major);
  const oldWords = tokens.filter((t) => /^[a-z-]+$/i.test(t) && EN.has(plainWord(t.split('-')[0])));
  const upper = oldWords.every((w) => w === w.toUpperCase());
  const title = oldWords.length > 1 && oldWords.every((w) => /^[A-Z]/.test(w));
  const style = (s: string): string => (upper ? s.toUpperCase() : title ? s.replace(/\b(?!and\b)[a-z]/g, (c) => c.toUpperCase()) : s);
  number = style(number);
  if (!upper && !title && /^[A-Z]/.test(tokens[0])) number = number[0].toUpperCase() + number.slice(1);
  const leads = first === 0 && at < tokens.length - 1 && known;
  const head = leads ? `${currency} ${upper || title ? number : say(major)}` : `${number} ${currency}`;
  return coins ? `${head} and ${slash ? coins : style(coins)}` : head;
}
