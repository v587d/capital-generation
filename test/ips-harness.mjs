/**
 * Shared IPS fixtures. The fake storage domain mirrors the real write boundary: every put runs
 * the table's strict zod schema, entries() yields [key, value], and global starts at `initial`.
 */
import { domainSpec } from '../ips/schema.js'

export function createFakeDomain(spec = domainSpec) {
  const tables = new Map()
  let globalValue = { ...(spec.global?.initial ?? {}) }
  let closed = 0

  for (const [tableName, tableSpec] of Object.entries(spec.tables)) {
    const records = new Map()
    const table = {
      get(key) { return records.get(key) },
      *entries() { for (const [key, value] of records) yield [key, value] },
      *keys() { yield* records.keys() },
      get size() { return records.size },
      async put(key, value) {
        tableSpec.valueSchema.parse(value)
        records.set(key, value)
      },
      async delete(key) { return records.delete(key) },
      async update(key, fn) {
        if (!records.has(key)) throw new Error('missing-key')
        const next = fn(records.get(key))
        tableSpec.valueSchema.parse(next)
        records.set(key, next)
        return next
      },
    }
    tables.set(tableName, { table, records })
  }

  const domain = {
    name: spec.name,
    table: (name) => {
      const entry = tables.get(name)
      if (entry === undefined) throw new Error(`unknown table ${name}`)
      return entry.table
    },
    global: {
      get: () => globalValue,
      set: async (value) => {
        if (spec.global?.schema) spec.global.schema.parse(value)
        globalValue = value
      },
    },
    close: async () => { closed += 1 },
  }

  return {
    domain,
    tables,
    table: (name) => domain.table(name),
    records: (name) => tables.get(name)?.records,
    get closed() { return closed },
    global: () => globalValue,
  }
}

export function httpFixture({ method = 'GET', url = '/', body, headers = {} } = {}) {
  const chunks = body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]
  const req = {
    method,
    url,
    headers,
    [Symbol.asyncIterator]: async function* iterate() {
      for (const chunk of chunks) yield chunk
    },
  }
  const res = {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[name.toLowerCase()] = value },
    end(payload) { this.body = payload ?? '' },
    json() { return JSON.parse(this.body) },
  }
  return { req, res }
}

export function createIpsHarness(options = {}) {
  const fake = createFakeDomain()
  let clock = options.now ?? 1_799_000_000_000
  const tick = options.tick ?? 1000
  const service = options.createService?.({
    openDomain: async () => fake.domain,
    now: () => { clock += tick; return clock },
    random: makeRandom(),
    ...options.service,
  })
  return {
    fake,
    service,
    now: () => clock,
    advance(ms) { clock += ms; return clock },
    setClock(value) { clock = value; return clock },
  }
}

export function makeRandom() {
  let counter = 0
  return () => {
    counter += 1
    return counter.toString(16).padStart(8, '0')
  }
}

export const POLICY_ALL = {
  objective: { kind: 'steady_growth', note: null },
  horizon: { bucket: '3_5y', note: null },
  liquidity: { kind: 'within_1_3y', note: '购房' },
  max_drawdown_pct: 20,
  exclusions: [{ id: 'ex_1', kind: 'industry', value: '地产链', reason: '能力圈外' }],
  allowed_markets: ['a-share', 'etf'],
  concentration: { max_single_pct: 25, max_industry_pct: 40 },
  other_constraints: [{ id: 'oc_1', text: '不追涨停' }],
  investment_styles: ['steady_growth', 'value'],
  capability_circle: [{ id: 'cc_1', text: '制造业' }],
  review_cadence: 'weekly',
}

export const CORE_CATL = {
  one_liner: '储能出海带来第二增长曲线，市场低估了海外订单的持续性。',
  assumptions: ['海外订单能见度高', '海外毛利率不低于 15%'],
  catalysts: [{ text: '1 月海外销量数据', date: '2027-01-15' }, { text: '新客户定点公告', date: null }],
  invalidation_triggers: [{ text: '连续两个季度海外出货增速低于 20%' }, { text: '海外毛利率跌破 15%' }],
  next_review_date: '2026-12-20',
}

export const CHECK_REVENUE = {
  statement: '出货增速',
  kpi: { name: '出货增速', unit: '%' },
  threshold: { op: '>=', value: 40 },
  check_mode: 'ai_assisted',
  cadence_days: 30,
}
