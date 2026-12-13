/**
 * Pure holder math (no ctx, no I/O): `fund_top_holders` / `fund_holders` rows → the desk's anchor
 * model. Units were calibrated against real payloads: `hold_share` is 万份, so 510300's two 汇金
 * vehicles (3,565,459.8859 + 3,785,847.4974 = 7,351,307.3833 万份) become 735.1 亿份 — the
 * published 2025 annual-report holding — and 510050 matches too.
 */
import { beijingDate } from './time.js'

export const HOLD_SHARE_UNIT = 10_000

/** Annual-report anchor; after 2026-05-01 the regular reports no longer disclose top-10 holders. */
export const ANCHOR_REPORT = '2025-12-31'
/** Chronological display order; the interim period has no anchor role, only a trend point. */
export const REPORT_PERIODS = ['2024-12-31', '2025-06-30', '2025-12-31']
/** Report dates whose fund total shares are fetched to compute the explain share (年报 only). */
export const ANNUAL_REPORT_DATES = ['2024-12-31', '2025-12-31']

/** `hold_rate_pct` below this is treated as "no disclosed rate" rather than a real 0.00%. */
const MIN_RATE_PCT = 0.001

/** Which 汇金 vehicle a holder name is; `null` for everyone else (保险, 证金, 诚通, ...). */
export function classifyHuijin(name) {
  const text = String(name ?? '')
  if (!text.includes('汇金')) return null
  return text.includes('资产管理') ? 'asset' : 'invest'
}

const finite = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null)

const sumNullable = (left, right) => (left === null && right === null ? null : (left ?? 0) + (right ?? 0))

/** One report period → the two vehicles, their sum, and the disclosed combined ratio (percent). */
function finalizePeriod(period) {
  const holdShare = sumNullable(period.investShare, period.assetShare)
  const ratePct = period.investRatePct === null && period.assetRatePct === null
    ? null
    : Math.round(((period.investRatePct ?? 0) + (period.assetRatePct ?? 0)) * 100) / 100
  return {
    report: period.report,
    investShare: period.investShare,
    assetShare: period.assetShare,
    holdShare: holdShare === null ? null : Math.round(holdShare),
    investRatePct: period.investRatePct,
    assetRatePct: period.assetRatePct,
    ratePct,
  }
}

/**
 * 汇金 holdings per report period. Rows outside `periods` are ignored on purpose: `limit` counts
 * report periods upstream and older annual reports are irrelevant to the anchor.
 */
export function summarizeHolders(rows, periods = REPORT_PERIODS) {
  const byReport = new Map()
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row === null || typeof row !== 'object') continue
    const report = beijingDate(row.report_date_ms)
    if (report === null || !periods.includes(report)) continue
    const kind = classifyHuijin(row.holder_name)
    if (kind === null) continue
    const rawShare = finite(row.hold_share)
    const share = rawShare === null ? null : Math.round(rawShare * HOLD_SHARE_UNIT)
    const rawRate = finite(row.hold_rate_pct)
    const rate = rawRate === null || Math.abs(rawRate) < MIN_RATE_PCT ? null : rawRate
    const bucket = byReport.get(report) ?? {
      report, investShare: null, assetShare: null, investRatePct: null, assetRatePct: null,
    }
    if (kind === 'asset') {
      bucket.assetShare = share
      bucket.assetRatePct = rate
    } else {
      bucket.investShare = share
      bucket.investRatePct = rate
    }
    byReport.set(report, bucket)
  }
  return periods.filter((period) => byReport.has(period)).map((period) => finalizePeriod(byReport.get(period)))
}

/**
 * Latest institution ratio. `merge_scope=all` can return the merged and the separate share class on
 * different dates; the fund-level (merged) row wins a date tie so two calibers never get mixed.
 */
export function pickInstitutions(rows) {
  let best = null
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row === null || typeof row !== 'object') continue
    const asOf = beijingDate(row.report_date_ms)
    if (asOf === null) continue
    const candidate = {
      asOf,
      insPositionPct: finite(row.ins_position),
      scope: typeof row.merge_scope === 'string' ? row.merge_scope : null,
    }
    if (best === null) {
      best = candidate
      continue
    }
    if (candidate.asOf > best.asOf) {
      best = candidate
      continue
    }
    if (candidate.asOf === best.asOf && candidate.scope === 'merged' && best.scope !== 'merged') best = candidate
  }
  return best === null ? { asOf: null, insPositionPct: null } : { asOf: best.asOf, insPositionPct: best.insPositionPct }
}

/**
 * 占份额比 = 年报持有份额 ÷ 当日总份额. The numerator is frozen at the annual report, so other
 * holders' flows can never be attributed to 汇金; when today's total shares fall below it the fund
 * must have been redeemed and the ratio is withheld instead of extrapolated.
 */
export function anchorOf(holdShare, currentTotalShare) {
  if (!Number.isFinite(holdShare) || holdShare <= 0) return { pct: null, anchored: null, note: 'no_anchor' }
  if (!Number.isFinite(currentTotalShare) || currentTotalShare <= 0) return { pct: null, anchored: null, note: 'no_total_share' }
  if (currentTotalShare < holdShare) return { pct: null, anchored: false, note: 'total_share_below_anchor' }
  return { pct: Math.round((holdShare / currentTotalShare) * 1000) / 10, anchored: true, note: null }
}

/**
 * Lower bound on how much 汇金 has reduced since the annual report: its holding now is at most the
 * fund's total shares, so the reduction is at least `anchor − total`. Only defined once the total has
 * fallen below the anchor; it never estimates what remains.
 */
export function reductionFloorOf(holdShare, currentTotalShare) {
  if (!Number.isFinite(holdShare) || holdShare <= 0) return null
  if (!Number.isFinite(currentTotalShare) || currentTotalShare < 0) return null
  if (currentTotalShare >= holdShare) return null
  return holdShare - currentTotalShare
}

/**
 * 解释度 = 汇金披露净增 ÷ 该基金净增份额. Only meaningful once the fund's own share change clears
 * 5% of the anchor; outside that band the ratio is dominated by retail flows and is flagged.
 */
export function explainOf(holdCurrent, holdPrior, totalCurrent, totalPrior) {
  const values = [holdCurrent, holdPrior, totalCurrent, totalPrior]
  if (!values.every((value) => Number.isFinite(value))) {
    return { deltaHoldShare: null, deltaTotalShare: null, value: null, meaningful: false, note: 'missing_totals' }
  }
  // 汇金持有多于该期总份额只能是单位/日期对错了口径；此时任何解释度都是假的。
  if (holdCurrent > totalCurrent || holdPrior > totalPrior) {
    return { deltaHoldShare: null, deltaTotalShare: null, value: null, meaningful: false, note: 'inconsistent_units' }
  }
  const deltaHoldShare = holdCurrent - holdPrior
  const deltaTotalShare = totalCurrent - totalPrior
  // Outside this band the fund's own change is noise: the ratio would read like 2000% and mean
  // nothing, so the number is withheld rather than printed with a caveat.
  const meaningful = Math.abs(deltaTotalShare) >= 0.05 * Math.max(holdCurrent, holdPrior)
  if (deltaTotalShare === 0) {
    return { deltaHoldShare, deltaTotalShare, value: null, meaningful: false, note: 'no_total_change' }
  }
  if (!meaningful) {
    return { deltaHoldShare, deltaTotalShare, value: null, meaningful: false, note: 'below_threshold' }
  }
  return {
    deltaHoldShare,
    deltaTotalShare,
    value: Math.round((deltaHoldShare / deltaTotalShare) * 1000) / 10,
    meaningful: true,
    note: null,
  }
}

/** Report-period ratio: computed from fund total shares when known, else the disclosed ratio. */
export function reportPct(holdShare, totalShare, ratePct) {
  if (Number.isFinite(holdShare) && Number.isFinite(totalShare) && totalShare > 0) {
    const pct = Math.round((holdShare / totalShare) * 1000) / 10
    // Over 100% means the two sides were taken at different dates or units; fall back to the ratio
    // the report itself disclosed instead of printing an impossible number.
    if (pct <= 100) return { pct, source: 'total_share' }
  }
  if (Number.isFinite(ratePct)) return { pct: Math.round(ratePct * 100) / 100, source: 'disclosed_rate' }
  return { pct: null, source: null }
}

