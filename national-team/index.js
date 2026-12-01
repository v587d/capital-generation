/**
 * Host half of `@v587d/national-team`: official ETF shares → daily net subscription, one storage
 * domain (`capital_national_team`), one auth-fenced prefix route. Network is page-triggered only;
 * there is no background timer because the GUI process may not be running at the 16:30 close.
 */
import { createRouteHandler, ROUTE_PATH } from './route.js'
import { createService } from './service.js'
import { createStore, domainSpec } from './store.js'
import { createSync } from './sync.js'
import { createUpstream } from './upstream.js'

export const name = 'capital-national-team'
export { ROUTE_PATH, domainSpec }

/**
 * Assemble the desk without a Cordis context so tests can inject fakes.
 * `openDomain` must return the official storage domain handle.
 */
export function createNationalTeam(options = {}) {
  const { openDomain, upstream = createUpstream(), now = () => Date.now(), logger } = options
  if (typeof openDomain !== 'function') throw new Error('createNationalTeam requires openDomain')
  const store = createStore({ openDomain, now })
  const sync = createSync({ store, upstream, now, logger })
  const service = createService({ store, sync, now })
  return { store, sync, service, close: () => store.close() }
}

export function apply(ctx) {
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
  })

  ctx.provide('capitalNationalTeam', {
    overview: (range) => desk.service.overview(range),
    series: (code, range) => desk.service.series(code, range),
    status: () => desk.service.status(),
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

  // The domain is ours to close; a sync still in flight is allowed to finish its current write.
  ctx.effect(() => () => {
    desk.close().catch(() => {})
  }, 'capital-national-team: domain')

  ctx.logger?.info?.('capital-national-team: 国家队动向服务与 /capital-national-team 路由已挂载')
}
