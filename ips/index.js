/**
 * Host row `capital-ips`: the investment policy statement service (`capitalIps`), its
 * `/capital-ips` route (auth required) and storage-domain lifecycle. The row id never collides
 * with the existing `capital-policy` host row (root/shell guards).
 */
import { createIpsService } from './service.js'
import { createIpsRouteHandler, ROUTE_PATH } from './route.js'
import { DOMAIN_NAME, domainSpec } from './schema.js'

export const name = 'capital-ips'
export { DOMAIN_NAME, ROUTE_PATH, createIpsService, createIpsRouteHandler, domainSpec }

export function apply(ctx) {
  const service = createIpsService({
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
    getWatchlist: () => {
      try {
        return ctx.get('capitalWatchlist')
      } catch {
        return undefined
      }
    },
    runRefBySession: (sessionId) => {
      try {
        return ctx.get('capitalAutomation')?.runRefBySession?.(sessionId)
      } catch {
        return { ok: false }
      }
    },
  })

  ctx.provide('capitalIps', service)

  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(
      () => {
        const dispose = webCtx.webServer.register({
          kind: 'prefix',
          path: ROUTE_PATH,
          auth: 'required',
          handler: createIpsRouteHandler(service, { logger: ctx.logger }),
        })
        return () => {
          if (typeof dispose === 'function') dispose()
        }
      },
      'capital-ips: route',
    )
  })

  ctx.effect(() => () => {
    service.close().catch(() => {})
  }, 'capital-ips: domain')

  ctx.logger?.info?.('capital-ips: 投资纪律服务与 /capital-ips 路由已挂载')
}
