/**
 * 中文检索匹配：不依赖分词库，也不使用 MongoDB $text。
 * 策略：归一化 → 标点切段 → 整段子串 → 2 字滑窗计数 → 编辑距离兜底。
 * 所有字段都是子串比较，不把用户输入拼进正则；需要正则的路径统一走 escapeRegex。
 */

/** 纯符号噪声直接删掉（如 . * ( ），中英文标点作为分词边界 */
const NOISE = /[.*+?^${}()|[\]\\|<>~#$%&@!`]+/g;
const SEPARATORS = /[\s\u3000，。！？、；：,;:、～…—–\-_/「」『』“”‘’"']+/;

const SEARCH_FIELDS = (item) => [
  item.title,
  item.one_liner,
  item.scene_desc,
  item.search_text,
  ...(item.query_aliases ?? []),
  ...(item.materials ?? []).map((entry) => entry.name),
  ...(item.ingredients_main ?? []),
  ...(item.ingredients ?? []).map((entry) => entry.name),
  ...(item.tools ?? []),
  item.cat_label,
];

const normalize = (value) => String(value ?? '').normalize('NFKC').toLowerCase();

/** 正则转义：Mongo 预筛或任何正则路径都必须先过这一层 */
export const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const hayCache = new WeakMap();

/** 每个字段单独归一，避免跨字段拼出无意义的 2 字组合（如「扳」+空格） */
function fieldsOf(item) {
  const cached = hayCache.get(item);
  if (cached) return cached;
  const fields = SEARCH_FIELDS(item).filter(Boolean).map(normalize);
  hayCache.set(item, fields);
  return fields;
}

const includesAny = (fields, needle) => fields.some((field) => field.includes(needle));

/** 口语里的疑问/客套词不参与匹配，否则「怎么做」会把所有菜谱都命中 */
const STOP_PHRASES = [
  '怎么办',
  '怎么做',
  '怎么弄',
  '怎么洗',
  '怎么去',
  '怎么处理',
  '怎么解决',
  '怎么清理',
  '怎么救',
  '怎么选',
  '怎么用',
  '怎样',
  '怎么',
  '如何',
  '为什么',
  '什么',
  '可不可以',
  '能不能',
  '可以',
  '请问',
  '帮我',
  '一下',
  '吗',
  '呢',
  '吧',
  '啊',
  '呀',
];

const stripStopPhrases = (text) =>
  STOP_PHRASES.reduce((rest, phrase) => rest.split(phrase).join(' '), text);

/** 2 字滑窗；单字段返回自身，交给整段子串路径处理 */
function bigrams(segment) {
  if (segment.length <= 1) return [segment];
  const grams = new Set();
  for (let i = 0; i + 1 < segment.length; i += 1) {
    grams.add(segment.slice(i, i + 2));
  }
  return [...grams];
}

function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 1) return 2;
  const rows = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j += 1) rows[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
    }
  }
  return rows[a.length][b.length];
}

/**
 * 错别字兜底：整段与检索文本中长度 ±1 的窗口比较编辑距离。
 * 只对 5 个字以内的短段生效，避免长句里的偶然重合被当成命中。
 */
function approxSubstringHit(item, segment) {
  for (const hay of fieldsOf(item)) {
    for (const size of [segment.length - 1, segment.length, segment.length + 1]) {
      if (size < 2) continue;
      for (let i = 0; i + size <= hay.length; i += 1) {
        const window = hay.slice(i, i + size);
        // 两字查询只容忍首字正确的单字错写（如「砧扳」），否则「功能/可能」这类会被误判
        if (size === 2 && window[0] !== segment[0]) continue;
        if (editDistance(window, segment) <= 1) return true;
      }
    }
  }
  return false;
}

/** 解析查询：切段 + 2 字滑窗，供内存与 Mongo 两条路径共用 */
export function parseQuery(raw) {
  // 符号直接删除而不是换成空格：避免「锅.底*(新」被切成三个单字段逐个精确命中
  const cleaned = stripStopPhrases(normalize(raw)).replace(NOISE, '');
  const segments = cleaned.split(SEPARATORS).filter(Boolean);
  const terms = new Set();
  for (const segment of segments) {
    terms.add(segment);
    if (segment.length > 1) bigrams(segment).forEach((gram) => terms.add(gram));
    // 短段额外补单字，保证错别字预筛能捞到候选（长段不补，避免预筛退化）
    if (segment.length <= 3) segment.split('').forEach((char) => terms.add(char));
  }
  return { segments, terms: [...terms], isQuery: segments.length > 0 };
}

/**
 * 命中判定（只做是否命中，不做相关性排序，保证与 keyset 游标同序）：
 * - 任一段整段命中即通过；
 * - 否则 2 字命中数 ≥2 通过（口语长句靠主料/场景词组合命中）；
 * - 否则短段（≤5 字）做一次编辑距离 ≤1 的近似子串兜底（错别字）。
 */
export function matchesText(item, parsed) {
  if (!parsed.isQuery) return true;
  const fields = fieldsOf(item);
  let exact = 0;
  let grams = 0;
  let approx = 0;

  for (const segment of parsed.segments) {
    if (includesAny(fields, segment)) {
      exact += 1;
      continue;
    }
    const hit = bigrams(segment).filter((gram) => includesAny(fields, gram)).length;
    grams += hit;
    if (hit < 2 && segment.length >= 2 && segment.length <= 5 && approxSubstringHit(item, segment)) {
      approx += 1;
    }
  }

  if (exact > 0) return true;
  if (grams >= 2) return true;
  return approx > 0 && (grams >= 1 || parsed.segments.length === 1);
}

/** Mongo 预筛用：把查询词落到指定字段的转义正则上 */
export const regexTerms = (fields, terms) => ({
  $or: fields.flatMap((field) =>
    terms.map((term) => ({ [field]: { $regex: escapeRegex(term), $options: 'i' } })),
  ),
});
