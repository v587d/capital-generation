/**
 * Host row `capital-automation`: fixed domain, profile-filtered API, one cross-process
 * scheduler lease, and the browser page mounted on the host plane. The official
 * `ui-schedule` row and its `schedules` identities are untouched.
 */
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { createRunRunner, buildRunPrompt, sessionTitleOf } from './runner.js'
import { createBriefService, readSessionAnswer } from './brief.js'
import { createBoardService } from './board.js'
import { createTodoWatchService } from './watch.js'
import { createAskService } from './ask.js'
import { createScheduler } from './scheduler.js'
import { createAutomationService, AutomationError } from './service.js'
import { createAutomationStore, domainSpec, ROUTE_PATH } from './store.js'
import { createAutomationRouteHandler } from './route.js'
import { resolveAutomationSettings } from './settings.js'
import { installAutomationPolicy } from './policy.js'
import { createCalendarSource } from './calendar-source.js'
import { createWorkspaceCatalog, defaultWorkspacePath } from './workspaces.js'
import { createStorageService } from './storage.js'
import { sanitizeMessage } from './redact.js'

export const name = 'capital-automation'
export { ROUTE_PATH, domainSpec, buildRunPrompt, sessionTitleOf }

function versionOf() {
  try {
    return JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version ?? '0.0.0'
  } catch {
    return '0.0.0'
  }
}

/**
 * Build the runtime without Cordis services. Exported for tests and for the desktop carrier
 * that supplies its own HTTP/auth plane.
 */
export function createAutomationRuntime(options) {
  const { ctx, profile, storageDomain, settings, now = () => Date.now(), logger, version = versionOf() } = options
  const getSettings = typeof settings === 'function' ? settings : () => resolveAutomationSettings(ctx, settings)
  const rawProfileName = String(profile.name)
  const displayName = rawProfileName.slice(0, 200)
  const home = profile.home ?? profile.dir ?? process.cwd()
  const runDir = profile.runDir ?? defaultWorkspacePath(profile)
  const ownerDir = profile.ownerDir ?? join(home, 'storages', 'capital-automation-locks')
  const calendar = options.calendar ?? createCalendarSource({
    cacheDir: join(home, 'storages', 'capital-automation-calendar'),
    logger,
    now,
  })
  const policyContext = options.policyContext ?? ctx
  const workspaces = createWorkspaceCatalog({
    ctx,
    displayName,
    runDir,
    displayHome: homedir(),
    getDefaultWorkspaceId: () => getSettings()?.defaultWorkspaceId,
    logger,
  })
  const storage = createStorageService({
    ctx,
    workspaces,
    profile: { runDir, displayName },
    now,
    logger,
  })
  const store = createAutomationStore({
    openDomain: () => storageDomain.open(domainSpec),
    profile: { name: rawProfileName },
    now,
    calendar,
    settings: getSettings,
  })
  const asks = createAskService({
    ctx,
    store,
    now,
    logger,
  })
  let briefs
  let watches
  // One loader for both readers: the radar's display tiering and the run prompt snapshot.
  const watchlistRows = watchlistLoader(ctx, logger)
  const loadPolicy = options.loadPolicy ?? ipsLoader(ctx, logger)
  const runner = createRunRunner({
    ctx,
    store,
    settings: getSettings,
    profile: { displayName, runDir },
    workspaces,
    onRunSucceeded: async (payload) => {
      if (watches?.isVerifierTask(payload.task) !== true) return briefs?.onRunSucceeded(payload)
      let summary
      try {
        summary = await watches.onVerifierRun(payload)
      } catch (error) {
        logger?.warn?.(`capital-automation: TODO 核验结果处理失败：${String(error)}`)
      }
      return briefs?.recordVerifierBrief({ ...payload, summary })
    },
    buildPromptContext: (payload) => watches?.promptContextFor(payload.task),
    loadHoldings: watchlistRows,
    loadKnownFacts: () => boardService?.confirmedFacts({ now: now() }) ?? [],
    loadPolicy,
    now,
    logger,
  })
  const scheduler = createScheduler({
    store,
    runner,
    calendar,
    profile: { ownerDir },
    getSettings,
    shouldRun: (task) => watches?.hasCandidates(task) ?? true,
    now,
    logger,
  })
  const boardService = createBoardService({
    store,
    scheduler,
    asks,
    now,
    loadWatchlist: watchlistRows,
  })
  watches = createTodoWatchService({
    store,
    board: boardService,
    now,
    logger,
    getSettings,
    ips: () => {
      try {
        return ctx.get('capitalIps')
      } catch {
        return undefined
      }
    },
    readAnswer: (sessionId) => {
      let sessionQuery
      try {
        sessionQuery = ctx.get('sessionQuery')
      } catch {
        sessionQuery = undefined
      }
      if (sessionQuery?.readSession === undefined) return Promise.reject(new Error('sessionQuery 不可用'))
      return readSessionAnswer(sessionQuery, sessionId, { includeToolText: true })
    },
    isOwner: () => scheduler.status().state === 'active',
  })
  briefs = createBriefService({
    ctx,
    store,
    scheduler,
    now,
    logger,
    loadDecisions: (input) => boardService.decisionMemory(input),
  })
  const service = createAutomationService({
    store,
    scheduler,
    runner,
    calendar,
    profile: { displayName },
    workspaces,
    version,
    settings: getSettings,
    briefs,
    asks,
    boardService,
    storage,
    loadWatchlist: watchlistRows,
    runRefBySession: (sessionId) => runner.runRefBySession(sessionId),
    now,
  })
  runner.installListeners()
  if (typeof policyContext?.inject === 'function') {
    policyContext.inject(['tools'], (toolsCtx) => {
      installAutomationPolicy({ ctx: toolsCtx, runner, logger })
    })
  }
  return { store, runner, scheduler, briefs, watches, asks, service, calendar, workspaces, storage, profile: { displayName, runDir, ownerDir } }
}

/**
 * Radar tiering reads the user's watchlist panel. The watchlist row may settle after this
 * one, so only a successful lookup is cached; a failed read retries next time and the
 * radar falls back to brief tags instead of claiming an empty list.
 */
function watchlistLoader(ctx, logger) {
  let service
  let warned = false
  return async () => {
    if (service === undefined) {
      try {
        const candidate = ctx.get('capitalWatchlist')
        if (typeof candidate?.list === 'function') service = candidate
      } catch {
        service = undefined
      }
      if (service === undefined && !warned) {
        warned = true
        logger?.warn?.('capital-automation: 自选股服务不可用，个股动态按简报标签排序')
      }
    }
    if (service === undefined) return undefined
    try {
      return await service.list()
    } catch (error) {
      if (!warned) {
        warned = true
        logger?.warn?.(`capital-automation: 自选股清单读取失败，个股动态按简报标签排序（${sanitizeMessage(String(error))}）`)
      }
      return undefined
    }
  }
}

/**
 * IPS policy snapshot loader for automation runs. Resolves `capitalIps` per call (never
 * latches a startup miss) and fails open: a broken policy service must not fail the run.
 */
export function ipsLoader(ctx, logger) {
  let warned = false
  return async (request = {}) => {
    let service
    try {
      service = ctx.get('capitalIps')
    } catch {
      service = undefined
    }
    if (typeof service?.automationContext !== 'function') {
      if (!warned) {
        warned = true
        logger?.warn?.('capital-automation: 投资政策书服务不可用，本次运行不含政策书摘要')
      }
      return undefined
    }
    try {
      const task = request.task
      const result = await service.automationContext({
        taskId: task?.sourceBuiltinId ?? task?.id,
        category: task?.category,
        now: request.now,
      })
      return result?.ok === true ? result : undefined
    } catch (error) {
      if (!warned) {
        warned = true
        logger?.warn?.(`capital-automation: 投资政策书读取失败，本次运行不含政策书摘要（${sanitizeMessage(String(error?.message ?? error))}）`)
      }
      return undefined
    }
  }
}

function unavailable(code, message) {
  return Promise.reject(new AutomationError(code, message, 503))
}

/** Route proxy: the page exists before the profile/storage fibers settle, and says so. */
function lazyService(getService) {
  return new Proxy({}, {
    get(_target, property) {
      return async (...args) => {
        let service
        try {
          service = await getService()
        } catch {
          return unavailable('automation_unavailable', '投研自动化服务尚未就绪。')
        }
        const method = service?.[property]
        if (typeof method !== 'function') return unavailable('automation_unavailable', '投研自动化服务尚未就绪。')
        return method(...args)
      }
    },
  })
}

export function apply(ctx) {
  const logger = ctx.logger
  let activeService

  function currentService() {
    return activeService
  }

  ctx.inject(['profileContext', 'storageDomain'], (appCtx) => {
    let created
    try {
      const profileContext = appCtx.profileContext
      created = createAutomationRuntime({
        ctx,
        profile: profileContext,
        storageDomain: appCtx.storageDomain,
        policyContext: appCtx,
        logger,
      })
      activeService = created.service
      created.scheduler.start()
        .then(() => {
          created.briefs?.start()
          created.watches?.start()
          logger?.info?.(`capital-automation: scheduler ${created.scheduler.status().state}`)
        })
        .catch((error) => logger?.error?.(`capital-automation: scheduler 启动失败：${String(error)}`))
      appCtx.effect(() => async () => {
        if (activeService === created.service) {
          activeService = undefined
        }
        await created.briefs?.stop?.()
        created.watches?.stop?.()
        await created.scheduler.stop().catch(() => {})
        created.calendar.dispose?.()
        await created.runner.dispose?.()
        await created.store.close().catch(() => {})
      }, 'capital-automation: runtime')
    } catch (error) {
      logger?.error?.(`capital-automation: 运行时组装失败：${sanitizeMessage(String(error))}`)
    }
  })

  const service = lazyService(currentService)
  // Read-only face for other host rows (the watchlist detail reads one symbol's board slice).
  // A plain object, not the lazy proxy: cordis treats any object with a truthy tracker symbol as
  // traceable, and a proxy's catch-all `get` would answer that symbol with a function.
  ctx.provide('capitalAutomation', {
    symbolView: (query) => service.symbolView(query),
    async runRefBySession(sessionId) {
      if (activeService === undefined) return { ok: false }
      try {
        return await service.runRefBySession(sessionId)
      } catch {
        return { ok: false }
      }
    },
  })
  const handler = createAutomationRouteHandler(service, { logger })

  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(
      () => webCtx.webServer.register({ kind: 'prefix', path: ROUTE_PATH, auth: 'required', handler }),
      'capital-automation: route',
    )
  })

  ctx.logger?.info?.('capital-automation: host row active (page + /capital-automation)')
}

export { resolveAutomationSettings }
