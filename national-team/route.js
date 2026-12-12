/**
 * HTTP surface of the national-team desk: auth fence first, then query parsing.
 *
 * `authorize` is `connection.requestRejection`; it runs before the path is parsed and before any
 * body is read, so an unauthenticated caller cannot distinguish a valid route from an invalid one.
 */

export const ROUTE_PATH = '/capital-national-team'
const MAX_BODY_BYTES = 8_192

const FAILURE_STATUS = {
  invalid_query: 400,
  not_found: 404,
  sync_running: 409,
  store_unavailable: 503,
  upstream_unavailable: 502,
  internal: 500,
}

function send(res, status, payload) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

/** JSON has no `undefined`/`NaN`; a route that leaks one breaks the page's parser instead of showing an error. */
export function sanitize(value) {
  if (Array.isArray(value)) return value.map((item) => (item === undefined ? null : sanitize(item)))
  if (value !== null && typeof value === 'object') {
    const next = {}
    for (const [key, item] of Object.entries(value)) next[key] = item === undefined ? null : sanitize(item)
    return next
  }
  if (typeof value === 'number' && !Number.isFinite(value)) return null
  return value
}

async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new Error('body too large')
    chunks.push(chunk)
  }
  if (size === 0) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return {}
  }
}

/**
 * Route table:
 *   GET /overview?range=3m|6m|1y
 *   GET /series?code=<6 digits>&range=3m|6m|1y
 *   GET /status
 *   GET /holders
 *   POST /sync
 */
export function createRouteHandler(service, sync, options = {}) {
  const { authorize } = options

  async function route(req, res) {
    if (typeof authorize === 'function') {
      let rejection
      try {
        rejection = authorize(req)
      } catch {
        rejection = 401
      }
      if (rejection !== undefined && rejection !== null) {
        res.statusCode = rejection
        res.setHeader('content-type', 'text/plain; charset=utf-8')
        res.setHeader('cache-control', 'no-store')
        res.end(rejection === 401 ? 'unauthorized' : 'forbidden')
        return
      }
    }

    const method = String(req.method ?? 'GET').toUpperCase()
    let url
    try {
      url = new URL(String(req.url ?? '/'), 'http://localhost')
    } catch {
      send(res, 400, { ok: false, code: 'invalid_query', message: '无法解析请求地址' })
      return
    }
    const path = url.pathname
    const range = url.searchParams.get('range') ?? undefined

    // Page opens are the only sync trigger: kick a fresh run without blocking the first render.
    if (method === 'GET' && (path === `${ROUTE_PATH}/overview` || path === `${ROUTE_PATH}/status` || path === `${ROUTE_PATH}/holders`)) {
      try {
        Promise.resolve(sync?.ensureFresh?.()).catch(() => {})
      } catch {
        // Sync is a side effect; a broken kick must not break the read.
      }
    }

    try {
      if (method === 'GET' && (path === ROUTE_PATH || path === `${ROUTE_PATH}/overview`)) {
        const data = await service.overview(range)
        const { meta, ...rest } = data
        send(res, 200, { ok: true, data: sanitize(rest), meta: sanitize(meta) })
        return
      }
      if (method === 'GET' && path === `${ROUTE_PATH}/series`) {
        const code = (url.searchParams.get('code') ?? '').trim()
        if (!/^\d{6}$/u.test(code)) {
          send(res, 400, { ok: false, code: 'invalid_query', message: 'code 必须是 6 位基金代码' })
          return
        }
        const result = await service.series(code, range)
        if (result.ok !== true) {
          send(res, FAILURE_STATUS[result.code] ?? 400, sanitize(result))
          return
        }
        send(res, 200, { ok: true, data: sanitize(result.data) })
        return
      }
      if (method === 'GET' && path === `${ROUTE_PATH}/status`) {
        send(res, 200, { ok: true, data: sanitize(await service.status()) })
        return
      }
      if (method === 'GET' && path === `${ROUTE_PATH}/holders`) {
        if (typeof service.holders !== 'function') {
          send(res, 503, { ok: false, code: 'store_unavailable', message: '持仓数据未就绪' })
          return
        }
        send(res, 200, { ok: true, data: sanitize(await service.holders()) })
        return
      }
      if (method === 'POST' && path === `${ROUTE_PATH}/sync`) {
        try {
          await readBody(req)
        } catch {
          send(res, 400, { ok: false, code: 'invalid_query', message: '请求体过大' })
          return
        }
        if (typeof sync?.sync !== 'function') {
          send(res, 503, { ok: false, code: 'store_unavailable', message: '同步服务未就绪' })
          return
        }
        const result = await sync.ensureFresh(0)
        send(res, 200, { ok: true, data: { running: result.running === true, skipped: result.skipped === true } })
        return
      }
      send(res, 404, { ok: false, code: 'not_found', message: '未知接口' })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const code = error instanceof Error && error.code === 'store_unavailable' ? 'store_unavailable' : 'internal'
      send(res, FAILURE_STATUS[code] ?? 500, { ok: false, code, message: message.slice(0, 300) })
    }
  }

  return route
}
