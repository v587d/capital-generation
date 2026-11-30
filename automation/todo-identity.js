/**
 * "Is this the same ask?" — one identity rule shared by read-time grouping (board.js), the
 * decision memory that outlives a version, and the brief generator's own dedupe.
 *
 * Titles are formulaic ("确认…是否…", "跟踪…"), so generic framing is stripped before comparing
 * character bigrams. Thresholds were calibrated on real briefs: same-symbol wordings of one
 * question score >= 0.30 while different questions about the same stock score <= 0.26
 * (docs/design/automation-todo-dedupe-v0.2.md).
 */

const A_SHARE_MARKETS = new Set(['SH', 'SZ', 'BJ'])
const US_MARKETS = new Set(['O', 'OQ', 'N', 'US', 'NYSE', 'NASDAQ'])
const PUMPKIN = /[\s\p{P}\p{S}]+/gu
const NUMBER_TOKEN = /\d+(?:\.\d+)?/g

// Framing, not content: removing it makes wordings of one ask line up without folding different
// questions together. Never strip topic words such as 持仓 / 价格 / 公告 / 解禁.
const FRAMING = [
  '确认', '核对', '复核', '核实', '检查', '看看',
  '是否', '能否', '可否', '会不会',
  '是', '还', '成立', '有效', '属实', '标记',
  '仍', '为', '的', '了', '吗', '呢', '一下', '一个',
  '当前', '现在', '目前', '今天', '今日', '到底',
]

function inferredMarket(code) {
  if (/^\d{6}$/.test(code)) {
    if (code.startsWith('6')) return 'SH'
    if (code.startsWith('4') || code.startsWith('8')) return 'BJ'
    return 'SZ'
  }
  if (/^\d{5}$/.test(code)) return 'HK'
  return undefined
}

/**
 * Merge the same instrument written with and without an exchange suffix. A bare six-digit A-share
 * code can infer its market from the code pattern; explicit suffixes still win, so an index such as
 * `000001.SS` does not collapse into Shenzhen's `000001`.
 */
export function stockSymbolKey(value) {
  const raw = String(value ?? '').trim().toUpperCase()
  if (raw.length === 0) return raw
  const match = /^([A-Z0-9]+)\.([A-Z]+)$/.exec(raw)
  if (match === null) {
    const market = inferredMarket(raw)
    return market === undefined ? raw : `${raw}.${market}`
  }
  const [, base, suffix] = match
  if (/^\d{6}$/.test(base) && (suffix === 'SS' || A_SHARE_MARKETS.has(suffix))) {
    return `${base}.${suffix === 'SS' ? 'SH' : suffix}`
  }
  if (/^\d{1,5}$/.test(base) && suffix === 'HK') return `${base.padStart(5, '0')}.HK`
  if (US_MARKETS.has(suffix)) return base
  return `${base}.${suffix}`
}

export function symbolKeyOf(item) {
  return stockSymbolKey(item?.symbol)
}

/** The wording that answers "what is this asking me to do?"; provenance stays out of identity. */
export function askTextOf(item) {
  return `${item?.title ?? ''}\n${item?.trigger ?? ''}`
}

/** Title/trigger with framing words and punctuation removed, so wordings can line up. */
export function topicSkeleton(text) {
  let result = String(text ?? '')
  for (const word of FRAMING) result = result.split(word).join('')
  return result.replace(PUMPKIN, '')
}

function bigrams(text) {
  const clean = topicSkeleton(text)
  const grams = new Set()
  for (let index = 0; index < clean.length - 1; index += 1) grams.add(clean.slice(index, index + 2))
  return grams
}

// Rows are matched repeatedly (once per settled ask per version), so keep the derived sets on the
// object; every key is a plain record the caller already holds.
const gramsCache = new WeakMap()
const materialCache = new WeakMap()

function gramsOf(item) {
  if (item === null || typeof item !== 'object') return bigrams(askTextOf(item))
  const cached = gramsCache.get(item)
  if (cached !== undefined) return cached
  const grams = bigrams(askTextOf(item))
  gramsCache.set(item, grams)
  return grams
}

/** Character-bigram Jaccard on the skeleton: robust to reordering, quotes, spacing and rewrites. */
export function askSimilarity(left, right) {
  const a = gramsOf(left)
  const b = gramsOf(right)
  if (a.size === 0 || b.size === 0) return 0
  let shared = 0
  for (const gram of a) if (b.has(gram)) shared += 1
  return shared / (a.size + b.size - shared)
}

/**
 * Numbers and dates are what make a repeat a *new* fact. A threshold moving from 44.82 to 43.76,
 * or an event sliding from 11-13 to 11-20, is a different ask even when the wording rhymes.
 * Instrument codes inside the title (300803) are identity, not material, so they are ignored.
 */
export function materialKeyOf(item) {
  if (item === null || typeof item !== 'object') return materialKeyUncached(item)
  const cached = materialCache.get(item)
  if (cached !== undefined) return cached
  const key = materialKeyUncached(item)
  materialCache.set(item, key)
  return key
}

function materialKeyUncached(item) {
  const base = String(item?.symbol ?? '').toUpperCase().replace(/\..*$/, '')
  const numbers = (askTextOf(item).match(NUMBER_TOKEN) ?? [])
    .filter((token) => token !== base && !/^\d{5,6}$/.test(token))
  const dueAt = typeof item?.dueAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.dueAt) ? item.dueAt : ''
  return [...new Set([...numbers, dueAt].filter((token) => token.length > 0))].sort().join(',')
}

/** An empty side never blocks a match: the older wording may simply not have carried the number. */
export function materialChanged(left, right) {
  const a = materialKeyOf(left)
  const b = materialKeyOf(right)
  return a.length > 0 && b.length > 0 && a !== b
}

const THRESHOLDS = {
  confirm: { keyed: 0.30, unkeyed: 0.34, oneSided: 0.45 },
  verify: { keyed: 0.42, unkeyed: 0.45, oneSided: 0.50 },
  track: { keyed: 0.42, unkeyed: 0.50, oneSided: 0.50 },
}

/**
 * Same ask = same kind + compatible instrument + close wording. `strict` is the decision-grade
 * rule: a confirm that changed its numbers (100% -> 80%) is a new question and must come back.
 * verify/track always require the numbers to agree, so a moved price line is never folded.
 */
export function asksMatch(left, right, options = {}) {
  if (left?.kind !== right?.kind) return false
  const thresholds = THRESHOLDS[left.kind]
  if (thresholds === undefined) return false
  const a = symbolKeyOf(left)
  const b = symbolKeyOf(right)
  if (a.length > 0 && b.length > 0 && a !== b) return false
  if (left.kind !== 'confirm' && materialChanged(left, right)) return false
  if (options.strict === true && materialChanged(left, right)) return false
  const similarity = askSimilarity(left, right)
  const oneSided = (a.length === 0) !== (b.length === 0)
  const threshold = a.length > 0 && b.length > 0
    ? thresholds.keyed
    : oneSided ? thresholds.oneSided : thresholds.unkeyed
  return similarity >= threshold
}
