/**
 * Observation pool for the national-team desk.
 *
 * The pool is derived from observable inputs only (index coverage + official scale), never from
 * 2025 holder disclosures: deriving it from old holdings and then "explaining" new share changes
 * with it is circular. Index membership is a static, tested input because no capability in this
 * repo maps an ETF to its tracked index.
 */

/** Broad-base index groups in display order; `indexCode` is the Tencent/Fuyao identity. */
export const INDEX_GROUPS = [
  { index: '沪深300', indexCode: '000300.SH' },
  { index: '上证50', indexCode: '000016.SH' },
  { index: '中证500', indexCode: '000905.SH' },
  { index: '中证1000', indexCode: '000852.SH' },
  { index: '科创50', indexCode: '000688.SH' },
  { index: '创业板指', indexCode: '399006.SZ' },
  { index: '中证A500', indexCode: '000510.SH' },
]

export const INDEX_CODE_BY_NAME = new Map(INDEX_GROUPS.map((group) => [group.index, group.indexCode]))

/**
 * 2026-11-30 official snapshot, top N per index group by shares × close.
 * `name` is the exchange short name; `rank` is the within-group order (1 = largest).
 */
export const POOL = [
  { code: '510300', exchange: 'SH', name: '300ETF', index: '沪深300', rank: 1 },
  { code: '510310', exchange: 'SH', name: 'HS300ETF', index: '沪深300', rank: 2 },
  { code: '510330', exchange: 'SH', name: '华夏300', index: '沪深300', rank: 3 },
  { code: '515330', exchange: 'SH', name: '天弘300', index: '沪深300', rank: 4 },
  { code: '159919', exchange: 'SZ', name: '沪深300ETF嘉实', index: '沪深300', rank: 5 },
  { code: '510050', exchange: 'SH', name: '50ETF', index: '上证50', rank: 1 },
  { code: '510500', exchange: 'SH', name: '500ETF', index: '中证500', rank: 1 },
  { code: '159922', exchange: 'SZ', name: '中证500ETF嘉实', index: '中证500', rank: 2 },
  { code: '512100', exchange: 'SH', name: '1000ETF', index: '中证1000', rank: 1 },
  { code: '560010', exchange: 'SH', name: '1000基金', index: '中证1000', rank: 2 },
  { code: '588000', exchange: 'SH', name: '科创50', index: '科创50', rank: 1 },
  { code: '588080', exchange: 'SH', name: '科创板50', index: '科创50', rank: 2 },
  { code: '159915', exchange: 'SZ', name: '创业板ETF易方达', index: '创业板指', rank: 1 },
  { code: '159952', exchange: 'SZ', name: '创业板ETF广发', index: '创业板指', rank: 2 },
  { code: '159977', exchange: 'SZ', name: '创业板ETF天弘', index: '创业板指', rank: 3 },
  { code: '563360', exchange: 'SH', name: 'A500基金', index: '中证A500', rank: 1 },
  { code: '159352', exchange: 'SZ', name: 'A500ETF南方', index: '中证A500', rank: 2 },
  { code: '159338', exchange: 'SZ', name: '中证A500ETF国泰', index: '中证A500', rank: 3 },
  { code: '159361', exchange: 'SZ', name: 'A500ETF易方达', index: '中证A500', rank: 4 },
  { code: '512050', exchange: 'SH', name: 'A500E', index: '中证A500', rank: 5 },
]

export const POOL_CODES = POOL.map((etf) => etf.code)
export const POOL_BY_CODE = new Map(POOL.map((etf) => [etf.code, etf]))

/** Fuyao/Tencent full code (`510300.SH`). */
export const thscodeOf = (etf) => `${etf.code}.${etf.exchange}`

/**
 * New-listing queue: every listing that shows up in the exchange snapshots but is not in the pool is
 * kept for review (never auto-added). Name keywords only *rank* the queue; the pool itself is
 * static, so a mis-guessed keyword cannot silently change an aggregate.
 */
export const REVIEW_KEYWORDS = ['300', '50', '500', '1000', 'A500', '科创', '创业板']

export function reviewScoreOf(name) {
  const text = String(name ?? '')
  let score = 0
  for (const keyword of REVIEW_KEYWORDS) if (text.includes(keyword)) score += 1
  return score
}
