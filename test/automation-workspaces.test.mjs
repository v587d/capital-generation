import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { createWorkspaceCatalog, defaultWorkspacePath, defaultWorkspaceTitle, workspaceDisplayPath } from '../automation/workspaces.js'
import { fakeContext } from './automation-harness.mjs'

const aclNoop = async () => ({ status: 'ensured' })

function registry() {
  const entities = new Map()
  const directories = new Map()
  let counter = 0
  let createCalls = 0
  return {
    entities,
    directories,
    get createCalls() { return createCalls },
    list: () => [...entities.values()],
    get: (id) => entities.get(id),
    environments: {
      mainDirectory: (id) => {
        if (!directories.has(id)) throw new Error(`unknown environment ${id}`)
        return directories.get(id)
      },
    },
    async create(path, title) {
      createCalls += 1
      for (const entity of entities.values()) {
        if (directories.get(entity.defaultEnvironmentId) === path) return entity
      }
      await mkdir(path, { recursive: true })
      const environmentId = `env_${++counter}`
      directories.set(environmentId, path)
      const entity = {
        id: `ws_${counter}`,
        defaultEnvironmentId: environmentId,
        title: title ?? path,
        sessionIds: [],
        async attachSession(id) {
          if (!this.sessionIds.includes(id)) this.sessionIds.push(id)
        },
      }
      entities.set(entity.id, entity)
      return entity
    },
  }
}

const directoryOf = (reg, entity) => reg.environments.mainDirectory(entity.defaultEnvironmentId)

async function harness(options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'capgen-workspaces-'))
  const runDir = options.runDir ?? join(dir, 'automation')
  const reg = options.registry ?? registry()
  const persistence = options.persistence ?? { list: async () => [] }
  const { ctx } = fakeContext({ workspaceRegistry: reg, sessionPersistence: persistence })
  const warnings = []
  const logger = options.logger ?? { warn: (message) => warnings.push(String(message)) }
  const ensureWorkspaceAcl = options.ensureWorkspaceAcl ?? (async () => ({ status: 'ensured' }))
  const catalog = createWorkspaceCatalog({
    ctx,
    displayName: 'web',
    runDir,
    displayHome: options.displayHome ?? dir,
    getDefaultWorkspaceId: options.getDefaultWorkspaceId,
    ensureWorkspaceAcl,
    logger,
  })
  return { dir, runDir, reg, ctx, catalog, warnings, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

test('默认工作区首次读取时注册到 workspace registry，并用 workspaceId 而不是裸 cwd', async () => {
  const { runDir, catalog, cleanup } = await harness()
  try {
    const list = await catalog.list()
    assert.equal(list.length, 1)
    assert.equal(list[0].default, true)
    assert.equal(list[0].title, 'CapGen 投研自动化（web）')
    assert.equal('path' in list[0], false, '页面 meta 不暴露绝对路径')
    const target = await catalog.resolve('')
    assert.equal(target.workspaceId, list[0].id)
    assert.equal(target.path, runDir)
  } finally {
    await cleanup()
  }
})

test('默认工作区注册时 ACL 补全失败只 warn，不阻断注册', async () => {
  const calls = []
  const { runDir, catalog, warnings, cleanup } = await harness({
    ensureWorkspaceAcl: async (target) => {
      calls.push(target)
      throw new Error('acl guard exploded')
    },
  })
  try {
    const list = await catalog.list()
    assert.equal(list.length, 1)
    assert.deepEqual(calls, [runDir], 'ACL 补全只针对专属默认工作区目录')
    assert.ok(warnings.some((message) => message.includes('ACL') && message.includes('acl guard exploded')))
  } finally {
    await cleanup()
  }
})

test('两个 catalog 并发请求同一默认目录时只注册一次', async () => {
  const { runDir, reg, ctx, catalog, cleanup } = await harness()
  const second = createWorkspaceCatalog({ ctx, displayName: 'web', runDir, ensureWorkspaceAcl: aclNoop, logger: { warn() {} } })
  try {
    const [first, again] = await Promise.all([catalog.list(), second.list()])
    assert.equal(first.length, 1)
    assert.deepEqual(again, first)
    assert.equal(reg.createCalls, 1)
  } finally {
    await cleanup()
  }
})
test('显式选择只接受已注册工作区，未知 id 与缺失目录分别抛出对应 code', async () => {
  const { dir, runDir, reg, catalog, cleanup } = await harness()
  try {
    const other = await reg.create(join(dir, 'project'), '项目')
    const otherPath = directoryOf(reg, other)
    assert.deepEqual(await catalog.resolve(other.id), { workspaceId: other.id, path: otherPath })
    await assert.rejects(catalog.resolve('ws_missing'), (error) => error.code === 'workspace_not_found')
    await rm(otherPath, { recursive: true, force: true })
    await assert.rejects(catalog.resolve(other.id), (error) => error.code === 'workspace_unavailable')
  } finally {
    await cleanup()
  }
})

test('注册默认工作区时，同步 cwd 相同的历史 session 归属，其余保持不变', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'capgen-workspaces-'))
  const runDir = join(dir, 'automation')
  const reg = registry()
  const persistence = {
    list: async () => [
      { header: { id: 'session-old', cwd: '/tmp/somewhere' } },
      { header: { id: 'session-new', cwd: runDir } },
    ],
  }
  const { ctx } = fakeContext({ workspaceRegistry: reg, sessionPersistence: persistence })
  const catalog = createWorkspaceCatalog({ ctx, displayName: 'web', runDir, ensureWorkspaceAcl: aclNoop, logger: { warn() {} } })
  try {
    const list = await catalog.list()
    const entity = reg.get(list[0].id)
    assert.deepEqual(entity.sessionIds, ['session-new'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('workspaceRegistry 不可用时退回受控目录，不阻断运行与页面', async () => {
  const { ctx } = fakeContext({})
  const catalog = createWorkspaceCatalog({ ctx, displayName: 'web', runDir: '/tmp/capgen-no-registry', logger: { warn() {} } })
  assert.deepEqual(await catalog.list(), [])
  assert.deepEqual(await catalog.resolve(''), { workspaceId: undefined, path: '/tmp/capgen-no-registry' })
})

test('专属默认工作区目录在 <dsh home>/CapGen-automation-workspace/<profile>，页面显示为 ~', () => {
  const home = join(tmpdir(), 'capgen-home')
  assert.equal(
    defaultWorkspacePath({ home, name: 'web' }),
    join(home, 'CapGen-automation-workspace', 'web'),
    '默认目录由 profile 名称派生，显示层再做缩写，不再写死路径',
  )
  assert.equal(defaultWorkspaceTitle('web'), 'CapGen 投研自动化（web）')
  assert.equal(
    workspaceDisplayPath(join(home, 'CapGen-automation-workspace', 'web'), home),
    `~${sep}CapGen-automation-workspace${sep}web`,
  )
  assert.equal(workspaceDisplayPath('/srv/research', '/home/shawn'), '/srv/research', '非主目录下的路径保持绝对路径')
})

test('设置卡统一默认工作区优先，目录不可用时退回专属默认工作区', async () => {
  const { dir, runDir, reg, ctx, catalog, cleanup } = await harness()
  try {
    const other = await reg.create(join(dir, 'project'), '研究项目')
    const otherPath = directoryOf(reg, other)
    const configured = createWorkspaceCatalog({
      ctx,
      displayName: 'web',
      runDir,
      displayHome: dir,
      getDefaultWorkspaceId: () => other.id,
      logger: { warn() {} },
    })
    const details = await configured.details()
    const dedicated = details.workspaces.find((item) => item.dedicated === true)
    const preferred = details.workspaces.find((item) => item.id === other.id)
    assert.ok(dedicated, '专属默认工作区仍注册并列出（作为兜底）')
    assert.equal(preferred.default, true, '设置里选中的工作区才是默认标记')
    assert.equal(dedicated.default, false)
    assert.equal(preferred.displayPath, `~${sep}project`, '设置卡片显示其目录缩写到当前位置平台')
    assert.deepEqual(await configured.resolve(''), { workspaceId: other.id, path: otherPath })

    await rm(otherPath, { recursive: true, force: true })
    const fallback = await configured.resolve('')
    assert.equal(fallback.workspaceId, dedicated.id, '被删/不可用的目录退回专属默认工作区')
    assert.equal(fallback.path, runDir)

    const missing = createWorkspaceCatalog({
      ctx,
      displayName: 'web',
      runDir,
      getDefaultWorkspaceId: () => 'ws_missing',
      logger: { warn() {} },
    })
    assert.equal((await missing.resolve('')).workspaceId, dedicated.id, '未知 id 退回专属默认工作区')
  } finally {
    await cleanup()
  }
})
