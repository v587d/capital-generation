/**
 * Host half of `@v587d/national-team`: official ETF shares → daily net subscription, one storage
 * domain (`capital_national_team`), one auth-fenced prefix route. Network runs on page open, on a
 * manual refresh, and on a best-effort timer while the app is open (weekday 08:40 / 16:30 Beijing).
 * A closed app runs nothing; the page-open gate catches up on the next open.
 */
import { createCapabilityBridge } from './capability-bridge.js'
import { createRouteHandler, ROUTE_PATH } from './route.js'
import { createService } from './service.js'
import { createStore, domainSpec } from './store.js'
import { AUTO_SYNC_CHECK_MS, autoSyncDue, createSync } from './sync.js'
import { createUpstream } from './upstream.js'

export const name = 'capital-national-team'
export { ROUTE_PATH, domainSpec }

/**
 * Assemble the desk without a Cordis context so tests can inject fakes.
 * `openDomain` must return the official storage domain handle.
 */
export function createNationalTeam(options = {}) {
  const { openDomain, upstream = createUpstream(), now = () => Date.now(), logger, holderCredential = null } = options
  if (typeof openDomain !== 'function') throw new Error('createNationalTeam requires openDomain')
  const store = createStore({ openDomain, now })
  const sync = createSync({ store, upstream, now, logger })
  const service = createService({ store, sync, now, holderCredential })
  return { store, sync, service, close: () => store.close() }
}

export function apply(ctx) {
  // Data comes from this bundle's registered capabilities; the bridge resolves the credential ref and
  // key per call, so a key saved in settings takes effect on the next sync without a restart.
  const capabilities = createCapabilityBridge(ctx)
  const desk = createNationalTeam({
    openDomain: () => {
      let storage
      try {
        storage = ctx.get('storageDomain')
      } catch {
        storage = undefined
      }
      if (storage?.open === undefined) throw new Error('storageDomain facility is not mounted')
      return storage.open(domainSpec)
    },
    logger: ctx.logger,
    upstream: createUpstream({ capabilities }),
    holderCredential: () => capabilities.credentialPresent('fuyao'),
  })

  ctx.provide('capitalNationalTeam', {
    overview: (range) => desk.service.overview(range),
    series: (code, range) => desk.service.series(code, range),
    status: () => desk.service.status(),
    holders: () => desk.service.holders(),
    sync: () => desk.sync.sync(),
  })

  /**
   * Auth resolves lazily: an absent `connection` means the desktop/no-auth plane, a throwing one
   * fails closed with 401. Same fence as the watchlist route.
   */
  const authorize = (req) => {
    let connection
    try {
      connection = ctx.get('connection')
    } catch {
      return 401
    }
    if (connection === undefined || connection === null) return undefined
    if (typeof connection.requestRejection !== 'function') return undefined
    return connection.requestRejection(req)
  }

  const registerRoute = (webCtx) => {
    webCtx.effect(
      () => {
        const dispose = webCtx.webServer.register({
          kind: 'prefix',
          path: ROUTE_PATH,
          handler: createRouteHandler(desk.service, desk.sync, { authorize }),
        })
        return () => {
          if (typeof dispose === 'function') dispose()
        }
      },
      'capital-national-team: route',
    )
  }
  // Only via inject: a resolved `ctx.get('webServer')` does not make `ctx.webServer` legal.
  ctx.inject(['webServer'], registerRoute)

  // Best effort: only an open app can run it, so the page-open gate in service/sync stays the fallback.
  ctx.effect(() => {
    const tick = () => {
      desk.store.readState()
        .then((state) => (autoSyncDue(state.lastRunAt, Date.now()) ? desk.sync.sync() : undefined))
        .catch(() => {})
    }
    const timer = setInterval(tick, AUTO_SYNC_CHECK_MS)
    timer.unref?.()
    return () => clearInterval(timer)
  }, 'capital-national-team: scheduled sync')

  // The domain is ours to close; a sync still in flight is allowed to finish its current write.
  ctx.effect(() => () => {
    desk.close().catch(() => {})
  }, 'capital-national-team: domain')

  ctx.logger?.info?.('capital-national-team: 宽基ETF动向服务与 /capital-national-team 路由已挂载')
}
