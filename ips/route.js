/**
 * `/capital-ips/*` HTTP route. The host WebServer enforces `auth: 'required'` before dispatch.
 * Bodies are strict JSON capped at 64 KB; every route call carries the route actor so
 * user-only service methods never run from tool/automation channels.
 */
import { MAX_BODY_BYTES } from './schema.js'

export const ROUTE_PATH = '/capital-ips'

const FAILURE_STATUS = {
  invalid_query: 400,
  field_invalid: 400,
  forbidden: 403,
  not_found: 404,
  method_not_allowed: 405,
  no_change: 409,
  thesis_archived: 409,
  thesis_exists: 409,
  clause_changed: 409,
  version_conflict: 409,
  status_gate_failed: 409,
  duplicate: 409,
  memory_full: 409,
  evidence_limit: 409,
  draft_limit: 409,
  watchlist_unavailable: 503,
  ips_unavailable: 503,
  store_unavailable: 503,
  // Watchlist errors pass through unchanged (POST /theses/:id/watch).
  list_full: 409,
  ambiguous: 409,
  credential_missing: 503,
  rate_limited: 429,
  fuyao_unavailable: 502,
  tencent_unavailable: 502,
}

function send(res, status, payload) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('x-content-type-options', 'nosniff')
  res.end(JSON.stringify(payload))
}

function sendResult(res, result) {
  if (result?.ok === true) return send(res, 200, result)
  const code = typeof result?.code === 'string' ? result.code : 'invalid_query'
  const withoutLimit = { ...result, ok: false, code }
  return send(res, FAILURE_STATUS[code] ?? 400, withoutLimit)
}

async function readBody(req) {
  const declared = req?.headers?.['content-length'] ?? req?.headers?.['Content-Length']
  if (declared !== undefined) {
    const length = Number(declared)
    if (!Number.isSafeInteger(length) || length < 0) {
      return { error: { ok: false, code: 'invalid_query', message: '请求体长度不合法' } }
    }
    if (length > MAX_BODY_BYTES) {
      return { error: { ok: false, code: 'invalid_query', message: '请求体过大', field: 'body' } }
    }
  }
  if (req?.body !== undefined) {
    const text = typeof req.body === 'string' ? req.body : JSON.stringify(req.body)
    if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) {
      return { error: { ok: false, code: 'invalid_query', message: '请求体过大', field: 'body' } }
    }
    if (text.trim().length === 0) return { value: {} }
    try {
      const parsed = JSON.parse(text)
      return { value: parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {} }
    } catch {
      return { error: { ok: false, code: 'invalid_query', message: '请求体不是合法 JSON' } }
    }
  }
  if (typeof req?.[Symbol.asyncIterator] !== 'function') return { value: {} }
  const chunks = []
  let size = 0
  try {
    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buffer.byteLength
      if (size > MAX_BODY_BYTES) {
        return { error: { ok: false, code: 'invalid_query', message: '请求体过大', field: 'body' } }
      }
      chunks.push(buffer)
    }
  } catch {
    return { error: { ok: false, code: 'invalid_query', message: '请求体读取失败' } }
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (text.length === 0) return { value: {} }
  try {
    const parsed = JSON.parse(text)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { error: { ok: false, code: 'invalid_query', message: '请求体必须是 JSON 对象' } }
    }
    return { value: parsed }
  } catch {
    return { error: { ok: false, code: 'invalid_query', message: '请求体不是合法 JSON' } }
  }
}

function decodeId(raw) {
  try {
    const value = decodeURIComponent(raw)
    return value.length > 0 && value.length <= 200 ? value : undefined
  } catch {
    return undefined
  }
}

export function createIpsRouteHandler(service, options = {}) {
  const routeActor = { channel: 'route' }
  return async function handler(req, res) {
    const method = String(req?.method ?? 'GET').toUpperCase()
    if (method !== 'GET' && method !== 'POST') {
      send(res, 405, { ok: false, code: 'method_not_allowed', message: '只支持 GET / POST' })
      return
    }
    let url
    try {
      url = new URL(req.url ?? '/', 'http://localhost')
    } catch {
      send(res, 400, { ok: false, code: 'invalid_query', message: '请求地址无效' })
      return
    }
    const pathname = url.pathname
    if (pathname !== ROUTE_PATH && !pathname.startsWith(`${ROUTE_PATH}/`)) {
      send(res, 404, { ok: false, code: 'not_found', message: '路径不存在' })
      return
    }
    const suffix = pathname.slice(ROUTE_PATH.length) || '/'
    const query = url.searchParams
    let input = {}
    if (method === 'POST') {
      const parsed = await readBody(req)
      if (parsed.error !== undefined) {
        send(res, 400, parsed.error)
        return
      }
      input = parsed.value
    }
    try {
      const result = await dispatch({ method, suffix, query, input, service, routeActor })
      if (result?.raw === true) {
        send(res, result.status ?? 200, result.payload)
        return
      }
      sendResult(res, result)
    } catch (error) {
      options.logger?.warn?.(`capital-ips: ${method} ${pathname} 失败：${String(error)}`)
      send(res, 503, { ok: false, code: 'store_unavailable', message: '投资纪律服务暂时不可用' })
    }
  }
}

async function dispatch({ method, suffix, query, input, service, routeActor }) {
  if (method === 'GET' && suffix === '/overview') return service.overview()
  if (method === 'POST' && suffix === '/policy/edit') return service.editPolicyClause(input, routeActor)
  if (method === 'GET' && suffix === '/policy/revisions') {
    return service.policyRevisions({ cursor: query.get('cursor') ?? undefined, limit: query.get('limit') ?? undefined })
  }
  if (method === 'POST' && suffix === '/policy/revisions/clear') return service.clearPolicyRevisions(routeActor)
  if (method === 'GET' && suffix === '/theses') {
    return service.listTheses({
      lifecycle: query.get('lifecycle') ?? undefined,
      cursor: query.get('cursor') ?? undefined,
      limit: query.get('limit') ?? undefined,
    })
  }
  if (method === 'POST' && suffix === '/theses') return service.createThesis(input, routeActor)
  if (method === 'GET' && suffix === '/proposals') {
    return service.listProposals({
      status: query.get('status') ?? undefined,
      cursor: query.get('cursor') ?? undefined,
      limit: query.get('limit') ?? undefined,
    })
  }
  if (method === 'GET' && suffix === '/forget-preview') {
    return service.forgetPreview(query.get('thesis_id') ?? '', routeActor)
  }
  if (method === 'POST' && suffix === '/forget') {
    if (input.target_type !== 'thesis' || typeof input.target_id !== 'string' || input.target_id.length === 0) {
      return { ok: false, code: 'invalid_query', message: '遗忘请求格式不正确', field: 'target_id' }
    }
    if (input.confirm !== true) {
      return { ok: false, code: 'invalid_query', message: '永久删除需要 confirm:true', field: 'confirm' }
    }
    return service.forgetThesis(input.target_id, routeActor)
  }
  if (method === 'GET' && suffix === '/symbol') {
    return service.symbolCard(query.get('thscode') ?? '')
  }
  if (method === 'GET' && suffix === '/export') {
    const format = query.get('format') ?? 'markdown'
    if (format === 'markdown') return service.exportMarkdown()
    if (format === 'json') {
      const result = await service.exportJson()
      if (result?.ok === false) return result
      return { raw: true, status: 200, payload: result }
    }
    return { ok: false, code: 'invalid_query', message: 'format 只支持 markdown 或 json', field: 'format' }
  }

  const thesisMatch = /^\/theses\/([^/]+)(?:\/([^/]+))?$/.exec(suffix)
  if (thesisMatch !== null) {
    const id = decodeId(thesisMatch[1])
    const action = thesisMatch[2]
    if (id === undefined) return { ok: false, code: 'invalid_query', message: 'id 不正确' }
    if (action === undefined) {
      if (method === 'GET') return service.getThesis(id)
      if (method === 'POST') return service.updateThesis(id, input, routeActor)
    }
    if (method === 'GET' && action === 'timeline') {
      return service.getTimelinePage(id, { cursor: query.get('cursor') ?? undefined, limit: query.get('limit') ?? undefined })
    }
    if (method === 'GET' && action === 'evidence') {
      return service.getEvidencePage(id, { cursor: query.get('cursor') ?? undefined, limit: query.get('limit') ?? undefined })
    }
    if (method === 'POST' && action === 'confirm') return service.confirmDraft(id, input, routeActor)
    if (method === 'POST' && action === 'reject-draft') return service.rejectDraft(id, routeActor)
    if (method === 'POST' && action === 'status') return service.setStatus(id, input, routeActor)
    if (method === 'POST' && action === 'lifecycle') return service.setLifecycle(id, input, routeActor)
    if (method === 'POST' && action === 'watch') return service.addToWatchlist(id, routeActor)
    return { ok: false, code: 'not_found', message: '路径不存在' }
  }

  const proposalMatch = /^\/proposals\/([^/]+)\/resolve$/.exec(suffix)
  if (proposalMatch !== null && method === 'POST') {
    const id = decodeId(proposalMatch[1])
    if (id === undefined) return { ok: false, code: 'invalid_query', message: 'id 不正确' }
    return service.resolveProposal(id, input, routeActor)
  }

  if (method === 'POST' && suffix === '/checks') {
    if (typeof input.thesis_id !== 'string') return { ok: false, code: 'invalid_query', message: '缺少 thesis_id', field: 'thesis_id' }
    return service.addCheck(input.thesis_id, input, routeActor)
  }
  const checkMatch = /^\/checks\/([^/]+)(?:\/(retire))?$/.exec(suffix)
  if (checkMatch !== null && method === 'POST') {
    const id = decodeId(checkMatch[1])
    if (id === undefined) return { ok: false, code: 'invalid_query', message: 'id 不正确' }
    if (checkMatch[2] === 'retire') return service.retireCheck(id, routeActor)
    return service.updateCheck(id, input, routeActor)
  }

  if (method === 'POST' && suffix === '/evidence') return service.addUserEvidence(input, routeActor)
  const evidenceMatch = /^\/evidence\/([^/]+)\/correct$/.exec(suffix)
  if (evidenceMatch !== null && method === 'POST') {
    const id = decodeId(evidenceMatch[1])
    if (id === undefined) return { ok: false, code: 'invalid_query', message: 'id 不正确' }
    return service.correctEvidence(id, input, routeActor)
  }

  if (method === 'POST' && suffix === '/decisions') return service.addDecision(input, routeActor)
  const decisionMatch = /^\/decisions\/([^/]+)$/.exec(suffix)
  if (decisionMatch !== null && method === 'POST') {
    const id = decodeId(decisionMatch[1])
    if (id === undefined) return { ok: false, code: 'invalid_query', message: 'id 不正确' }
    return service.editDecision(id, input, routeActor)
  }

  return { ok: false, code: 'not_found', message: '路径不存在' }
}
