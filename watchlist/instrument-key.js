/**
 * Canonical security-key shapes shared by the host watchlist and the IPS thesis subject
 * validation. Zero imports: the browser half never reaches this file, only host rows do.
 * Order is semantics: a `.HK` or `.US` key must not fall into an earlier branch.
 */
export const KEY_FORMS = [
  { form: 'a-share', regex: /^\d{6}\.(SH|SZ)$/u, assetTypes: ['a-share', 'a-share-index', 'fund-etf'] },
  { form: 'hk-stock', regex: /^\d{5}\.HK$/u, assetTypes: ['hk-stock'] },
  { form: 'hk-index', regex: /^[A-Z][A-Z.]{0,9}\.HK$/u, assetTypes: ['hk-index'] },
  { form: 'us-index', regex: /^[A-Z]{2,8}\.US$/u, assetTypes: ['us-index'] },
  // Exclude our own market markers, or `ABCDEF.SH` could pass as a US identity.
  { form: 'us-stock', regex: /^[A-Z][A-Z.]{0,9}\.(?!SH$|SZ$|HK$|US$)[A-Z]{1,3}$/u, assetTypes: ['us-stock'] },
]

/** Returns the first match, never the closest: unrecognized means unrecognized. */
export function keyFormOf(thscode) {
  if (typeof thscode !== 'string') return null
  return KEY_FORMS.find((entry) => entry.regex.test(thscode)) ?? null
}

export const KEY_REGEX = /^(?:\d{6}\.(?:SH|SZ)|\d{5}\.HK|[A-Z][A-Z.]{0,9}\.HK|[A-Z]{2,8}\.US|[A-Z][A-Z.]{0,9}\.(?!SH$|SZ$|HK$|US$)[A-Z]{1,3})$/u

export const FORM_SCOPE_TEXT = {
  'a-share': '沪深 A 股 / 指数 / 场内 ETF',
  'hk-stock': '港股现货',
  'hk-index': '港股指数，写法只认搜索回来的那个',
  'us-stock': '美股与在美 ADR',
  'us-index': '美股指数，写法只认搜索回来的那个（标普是 INX、纳斯达克是 IXIC）',
}

/** Trim + uppercase; only the five shapes above. Bare codes are rejected: the market is not ours to guess. */
export function normalizeThscode(value) {
  if (typeof value !== 'string') return undefined
  const cleaned = value.trim().toUpperCase()
  return KEY_REGEX.test(cleaned) ? cleaned : undefined
}

/**
 * Text before the last dot; never `split('.')[0]` (`BRK.B.N` is a real identity).
 * smartbox accepts this stem, not the canonical key.
 */
export function stemOf(thscode) {
  const dot = thscode.lastIndexOf('.')
  return dot > 0 ? thscode.slice(0, dot) : thscode
}

/** Market is the suffix only, never a middle dot segment. */
export function marketOfKey(thscode) {
  const dot = thscode.lastIndexOf('.')
  return dot > 0 ? thscode.slice(dot + 1) : ''
}
