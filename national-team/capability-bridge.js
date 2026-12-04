/**
 * Capability access for the national-team desk.
 *
 * Every datum the page shows comes from a DataSource capability registered by this bundle (design
 * §4.2): no second parser, no direct upstream call. The instances are built once, but the credential
 * ref and key resolve per call — a key saved while the page is open takes effect on the next sync,
 * and a missing key is never reported as a zero (§9.7: external state at call time, never memoized).
 */
import { readCapitalConfig } from '../lib/capital-settings.js'
import { createFuyaoRestSources, resolveFuyaoApiKey } from '../lib/sources/fuyao-rest.js'
import { createTencentSources } from '../lib/sources/tencent-http.js'

/** Capabilities this desk consumes. `national-team-source-audit` pins the list against the code. */
export const DESK_CAPABILITIES = Object.freeze([
  'fund_nav',
  'fund_holders',
  'fund_top_holders',
  'tencent_quote',
])

/** Which credential family a capability needs; `null` means no key (Tencent public quote). */
const FAMILY_OF = {
  fund_nav: 'fuyao',
  fund_holders: 'fuyao',
  fund_top_holders: 'fuyao',
  tencent_quote: null,
}

const FAMILY_LABEL = { fuyao: 'Fuyao' }

export class CapabilityError extends Error {
  constructor(code, message, capability) {
    super(message)
    this.name = 'CapabilityError'
    this.code = code
    this.capability = capability
  }
}

const rowsOf = (output) => {
  const rows = output?.data?.item
  return Array.isArray(rows) ? rows : []
}

/**
 * `ctx` is the host Cordis context: only `get('credentials')` / `get('settings')` are touched, both
 * at call time. Tests pass `{ get: () => undefined }` and inject their own callers instead.
 */
export function createCapabilityBridge(ctx) {
  let registry

  const config = () => {
    try {
      return readCapitalConfig(ctx)
    } catch {
      return {}
    }
  }

  const fuyaoRef = () => config().fuyaoCredentialRef || 'FUYAO_API_KEY'

  const sources = () => {
    if (registry !== undefined) return registry
    const fuyao = createFuyaoRestSources(() => resolveFuyaoApiKey(ctx, fuyaoRef()))
    registry = new Map()
    for (const source of [...fuyao, ...createTencentSources()]) registry.set(source.schema.capability, source)
    return registry
  }

  /** True when the family's key resolves right now; drives `/holders` availability, never a request. */
  async function credentialPresent(family) {
    if (family === null) return true
    try {
      const key = await resolveFuyaoApiKey(ctx, fuyaoRef())
      return typeof key === 'string' && key.length > 0
    } catch {
      return false
    }
  }

  async function execute(capability, params, signal) {
    const family = FAMILY_OF[capability] ?? null
    if (!(await credentialPresent(family))) {
      throw new CapabilityError('credential_missing', `${FAMILY_LABEL[family] ?? '数据源'} 密钥未配置`, capability)
    }
    const source = sources().get(capability)
    if (source === undefined) throw new CapabilityError('capability_missing', `未注册的数据能力：${capability}`, capability)
    let output
    try {
      output = await source.execute({ params }, signal)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new CapabilityError('upstream_failed', message.slice(0, 300), capability)
    }
    if (typeof source.validateOutput === 'function' && !source.validateOutput(output?.data)) {
      throw new CapabilityError('invalid_response', `${capability} 返回结构不符合契约`, capability)
    }
    return output
  }

  return {
    credentialPresent,
    /** 汇金底仓：前十大持有人，`limit` 是报告期数（上游实测），不是返回行数。 */
    async topHolders(thscode, limit, signal) {
      return rowsOf(await execute('fund_top_holders', { thscode, limit }, signal))
    },
    /** 机构占比：`merge_scope=all` 才同时覆盖合并与独立两种份额口径。 */
    async institutions(thscode, signal) {
      return rowsOf(await execute('fund_holders', { thscode, merge_scope: 'all' }, signal))
    },
    /** 单位净值最新一条（不给 range 时上游只回最新一个净值日期）。 */
    async navLatest(thscode, signal) {
      return rowsOf(await execute('fund_nav', { thscode, nav_type: 'unit' }, signal))
    },
    /** 单位净值近一年区间，回补时用一次请求换整段序列。 */
    async navRange(thscode, range, signal) {
      return rowsOf(await execute('fund_nav', { thscode, nav_type: 'unit', range }, signal))
    },
    /** 行情快照只当成交额来源：`amount_wan` 是万元，`quote_time` 是交易所当地时间。 */
    async quotes(codes, signal) {
      const output = await execute('tencent_quote', { codes }, signal)
      return Array.isArray(output?.data) ? output.data : []
    },
  }
}
