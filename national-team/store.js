/**
 * Storage for the national-team desk (official storage-domain `capital_national_team`).
 *
 * The table keys are literal codes, so a full read is cheap and the read model never needs an
 * index. Failed opens are not memoized: `storageDomain` may not be mounted during warm-up.
 */
import z from 'zod'

export const DOMAIN_NAME = 'capital_national_team'
/** Bumped only with a migration; the value schema is validated on open. */
export const DOMAIN_VERSION = 1
/** Retain three years by default; the page reads by trade date, so pruning is a pure date filter. */
export const RETAIN_DAYS = 1095

const nullableNumber = z.union([z.number(), z.null()])
const nullableInteger = z.union([z.number().int(), z.null()])

/** `[date, shares, close]`; close is `null` when the exchange price is missing. */
const seriesRow = z.tuple([z.string(), z.number().int().nonnegative(), nullableNumber])

const seriesSchema = z.object({
  code: z.string(),
  rows: z.array(seriesRow),
  updatedAt: z.number().int(),
})

const indexSchema = z.object({
  code: z.string(),
  rows: z.array(z.tuple([z.string(), z.number()])),
  updatedAt: z.number().int(),
})

const navSchema = z.object({
  code: z.string(),
  rows: z.array(z.tuple([z.string(), z.number()])),
  updatedAt: z.number().int(),
})

/** One disclosure period of the two 汇金 vehicles; shores are 份, ratios are percent raw. */
const holderReport = z.object({
  report: z.string(),
  investShare: nullableInteger,
  assetShare: nullableInteger,
  holdShare: nullableInteger,
  investRatePct: nullableNumber,
  assetRatePct: nullableNumber,
  ratePct: nullableNumber,
})

const calibrationSchema = z.object({
  capturedAt: z.number().int(),
  anchorReport: z.string(),
  /** Set only when the whole disclosure pass failed (missing key / upstream), so it can be explained. */
  reason: z.union([z.string(), z.null()]),
  /** Report date → code → fund total shares; only the annual reports whose totals feed 解释度. */
  totals: z.record(z.string(), z.record(z.string(), z.number().int().nonnegative())),
  entries: z.array(z.object({
    code: z.string(),
    reports: z.array(holderReport),
    institutions: z.object({
      asOf: z.union([z.string(), z.null()]),
      insPositionPct: nullableNumber,
    }),
    /** Distinguishes an upstream failure for this fund from "not in the top-10 holders". */
    holdersFailed: z.boolean().optional(),
    institutionsFailed: z.boolean().optional(),
  })),
})

/** Latest completed session's quote snapshot: 成交额 has no history capability, so one slot only. */
const quotesSchema = z.object({
  tradeDate: z.string(),
  capturedAt: z.number().int(),
  amountByCode: z.record(z.string(), z.union([z.number().int().nonnegative(), z.null()])),
})

const stateSchema = z.object({
  lastRunAt: z.number().int(),
  lastTradeDate: z.union([z.string(), z.null()]),
  backfill: z.object({
    from: z.string(),
    to: z.string(),
    done: z.number().int(),
    total: z.number().int(),
  }),
  gaps: z.array(z.object({ code: z.string(), date: z.string(), reason: z.string() })),
  /** Trading calendar of the last sync, so a session with no published shares stays a visible gap. */
  calendar: z.array(z.string()).optional(),
  revisions: z.number().int(),
  /** Every ETF code ever seen in an exchange snapshot; the code-set diff is the new-listing queue. */
  universe: z.array(z.string()),
  pending: z.array(z.object({ code: z.string(), name: z.string(), firstSeenAt: z.number().int() })),
  sources: z.array(z.object({
    name: z.string(),
    lastOkAt: nullableInteger,
    lastError: z.union([z.string(), z.null()]),
  })),
})

export const domainSpec = {
  name: DOMAIN_NAME,
  version: DOMAIN_VERSION,
  layout: 'single',
  global: {
    schema: z.object({ seeded_at: z.number().int(), schema: z.literal(1) }),
    initial: { seeded_at: 0, schema: 1 },
  },
  tables: {
    series: { valueSchema: seriesSchema },
    indices: { valueSchema: indexSchema },
    nav: { valueSchema: navSchema },
    calibration: { valueSchema: calibrationSchema },
    quotes: { valueSchema: quotesSchema },
    state: { valueSchema: stateSchema },
  },
}

export function emptyState() {
  return {
    lastRunAt: 0,
    lastTradeDate: null,
    backfill: { from: '', to: '', done: 0, total: 0 },
    gaps: [],
    calendar: [],
    revisions: 0,
    universe: [],
    pending: [],
    sources: [],
  }
}

const emptySeries = (code) => ({ code, rows: [], updatedAt: 0 })

export function createStore({ openDomain, now = () => Date.now() }) {
  let domainPromise
  /** Reads and writes share one queue: a write must not interleave with another read-modify-write. */
  let queue = Promise.resolve()

  const domain = () => {
    if (domainPromise === undefined) {
      const opening = Promise.resolve().then(() => openDomain())
      domainPromise = opening
      opening.catch(() => {
        if (domainPromise === opening) domainPromise = undefined
      })
    }
    return domainPromise
  }

  function serialize(task) {
    const run = queue.then(task, task)
    queue = run.then(() => {}, () => {})
    return run
  }

  const table = async (name) => (await domain()).table(name)

  const readSeries = async (code) => {
    const value = (await table('series')).get(code)
    return value === undefined ? emptySeries(code) : value
  }

  const readAllSeries = async () => {
    const rows = new Map()
    for (const [code, value] of (await table('series')).entries()) rows.set(code, value)
    return rows
  }

  const readAllIndices = async () => {
    const rows = new Map()
    for (const [code, value] of (await table('indices')).entries()) rows.set(code, value)
    return rows
  }

  const readState = async () => {
    const value = (await table('state')).get('sync')
    return value === undefined ? emptyState() : value
  }

  const readAllNav = async () => {
    const rows = new Map()
    for (const [code, value] of (await table('nav')).entries()) rows.set(code, value)
    return rows
  }

  const readCalibration = async () => (await table('calibration')).get('holders') ?? null
  const readQuotes = async () => (await table('quotes')).get('latest') ?? null

  /**
   * Merge one code's rows. Keyed by date (idempotent) and ascending; a changed value for a date that
   * already exists counts as a revision (T-day provisional → T+1 confirmed), never a silent overwrite.
   */
  async function putSeriesRows(code, incoming) {
    return serialize(async () => {
      const tableRef = await table('series')
      const current = tableRef.get(code) ?? emptySeries(code)
      const byDate = new Map(current.rows.map((row) => [row[0], row]))
      let revisions = 0
      let changed = false
      for (const [date, shares, close] of incoming) {
        const before = byDate.get(date)
        if (before === undefined) {
          byDate.set(date, [date, shares, close])
          changed = true
          continue
        }
        if (before[1] !== shares) {
          revisions += 1
          byDate.set(date, [date, shares, before[2] ?? close])
          changed = true
          continue
        }
        if (before[2] === null && close !== null) {
          byDate.set(date, [date, shares, close])
          changed = true
        }
      }
      if (!changed) return { revisions: 0, rows: current.rows.length }
      const rows = [...byDate.values()].sort((left, right) => left[0].localeCompare(right[0]))
      await tableRef.put(code, { code, rows, updatedAt: now() })
      return { revisions, rows: rows.length }
    })
  }

  /** Close prices arrive in their own pass (daily K), so they are merged by date without revisions. */
  async function putCloses(code, closes) {
    return serialize(async () => {
      const tableRef = await table('series')
      const current = tableRef.get(code)
      if (current === undefined) return
      let changed = false
      const rows = current.rows.map(([date, shares, close]) => {
        const next = closes.get(date)
        if (next === undefined || next === null || next === close) return [date, shares, close]
        changed = true
        return [date, shares, next]
      })
      if (changed) await tableRef.put(code, { code, rows, updatedAt: now() })
    })
  }

  async function putIndexSeries(code, rows) {
    return serialize(async () => {
      const tableRef = await table('indices')
      const current = tableRef.get(code)
      const merged = new Map((current?.rows ?? []).map((row) => [row[0], row]))
      for (const [date, value] of rows) merged.set(date, [date, value])
      const sorted = [...merged.values()].sort((left, right) => left[0].localeCompare(right[0]))
      await tableRef.put(code, { code, rows: sorted, updatedAt: now() })
    })
  }

  /** Unit NAVs merge by date like closes: a later publish for the same day wins, no revision bookkeeping. */
  async function putNavRows(code, incoming) {
    return serialize(async () => {
      const tableRef = await table('nav')
      const current = tableRef.get(code) ?? { code, rows: [], updatedAt: 0 }
      const merged = new Map(current.rows.map((row) => [row[0], row]))
      let changed = false
      for (const [date, nav] of incoming) {
        const before = merged.get(date)
        if (before !== undefined && before[1] === nav) continue
        merged.set(date, [date, nav])
        changed = true
      }
      if (!changed) return { rows: current.rows.length }
      const rows = [...merged.values()].sort((left, right) => left[0].localeCompare(right[0]))
      await tableRef.put(code, { code, rows, updatedAt: now() })
      return { rows: rows.length }
    })
  }

  async function putCalibration(value) {
    return serialize(async () => {
      await (await table('calibration')).put('holders', value)
    })
  }

  async function putQuotes(value) {
    return serialize(async () => {
      await (await table('quotes')).put('latest', value)
    })
  }

  async function putState(next) {
    return serialize(async () => {
      await (await table('state')).put('sync', next)
    })
  }

  /** Read a state, let the caller mutate it, write it back — one queue slot, so no lost update. */
  async function updateState(mutate) {
    return serialize(async () => {
      const tableRef = await table('state')
      const current = tableRef.get('sync') ?? emptyState()
      const next = { ...current }
      mutate(next)
      await tableRef.put('sync', next)
      return next
    })
  }

  return {
    readSeries,
    readAllSeries,
    readAllIndices,
    readAllNav,
    readCalibration,
    readQuotes,
    readState,
    putSeriesRows,
    putCloses,
    putIndexSeries,
    putNavRows,
    putCalibration,
    putQuotes,
    putState,
    updateState,
    close: async () => {
      try {
        const opened = await domainPromise
        await opened?.close?.()
      } catch {
        // Already closed or never opened: nothing to release.
      }
    },
  }
}
