import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const read = (relative) => readFileSync(join(ROOT, relative), 'utf8')
const manifest = JSON.parse(read('national-team/package.json'))
const rootManifest = JSON.parse(read('package.json'))
const patch = read('cordis.patch.yml')
const clientSource = read('national-team/client.src.cjs')

test('包清单：独立包名、版本跟随根包、声明 dsh.client 与两个入口', () => {
  assert.equal(manifest.name, '@v587d/national-team')
  assert.notEqual(manifest.name, rootManifest.name, '嵌套包不能与根包同名，否则变量冲突静默丢页面')
  assert.equal(manifest.version, rootManifest.version, '嵌套包版本必须与根包一致（发布脚本按同一版本打）')
  assert.equal(manifest.type, 'module')
  assert.equal(manifest.exports['.'].default, './index.js')
  assert.equal(manifest.exports['./client'].default, './client.js')
  assert.equal(manifest.dsh?.client?.platform, 'web')
  assert.equal(manifest.dsh?.client?.immediately, true)
  assert.ok(Array.isArray(manifest.dsh?.client?.inject) && manifest.dsh.client.inject.length > 0, '客户端包 inject 不得为空')
})

test('打包清单：每个运行时模块与构建产物都在 files 里且真的存在', () => {
  const required = [
    'index.js',
    'service.js',
    'store.js',
    'sync.js',
    'route.js',
    'upstream.js',
    'capability-bridge.js',
    'holders-metrics.js',
    'time.js',
    'etf-catalog.js',
    'flow-metrics.js',
    'client.js',
    'package.json',
  ]
  assert.deepEqual([...manifest.files].sort(), [...required].sort(), 'files 与运行时模块清单必须一一对应（多列即多发包内容）')
  for (const file of required) {
    assert.ok(existsSync(join(ROOT, 'national-team', file)), `national-team/${file} 不存在`)
  }
  assert.ok(rootManifest.files.includes('national-team'), '根包 files 漏了 national-team：安装后整页消失')
})

test('挂载行：cordis.patch.yml 用字面量 path-like 名字，且 id 与包内导出一致', () => {
  // Three silent death modes documented in cordis.patch.yml: `!!js` interpolation, a package subpath,
  // and a wrong resolution base. Only the literal `./<dir>/index.js` form survives all three.
  assert.match(patch, /- insert:\n {4}- id: capital-national-team\n {6}name: '\.\/national-team\/index\.js'/u)
  const rows = [...patch.matchAll(/- id: ([\w-]+)\n\s+name: '([^']+)'/gu)].map((match) => ({ id: match[1], name: match[2] }))
  const row = rows.find((item) => item.id === 'capital-national-team')
  assert.ok(row, 'cordis.patch.yml 缺少 capital-national-team 挂载行')
  assert.equal(row.name, './national-team/index.js')
  assert.equal(row.name.includes('!!js'), false, 'name 不允许用 !!js 插值')
  for (const row of patch.matchAll(/name: '([^']+)'/gu)) {
    if (!row[1].startsWith('./')) continue
    assert.ok(existsSync(join(ROOT, row[1])), `挂载行指向的文件不存在：${row[1]}`)
  }
})

test('构建链：脚本存在、已挂进 npm run build、只打包一个 entry', () => {
  assert.ok(rootManifest.scripts['build:national-team-client'], '缺少 build:national-team-client 脚本')
  assert.match(rootManifest.scripts.build, /npm run build:national-team-client/u, 'npm run build 没有串上客户端构建')
  const script = read('scripts/build-national-team-client.mjs')
  assert.match(script, /entryPoints: \[join\(DIR, 'client\.src\.cjs'\)\]/u)
  assert.match(script, /window\.__ModuleLoader__\.load/u, '必须用宿主的 ModuleLoader 信封，否则 bundle 不进 __DSH_BOOT__')
})

test('客户端产物：信封 id 等于包名，页面路由与 host 路由一致', () => {
  const bundle = read('national-team/client.js')
  assert.match(bundle, new RegExp(`id: '${manifest.name.replace('.', '\\.')}'`, 'u'), 'bundle 的 id 必须是包名，宿主按它挂载')
  assert.match(clientSource, /capital-national-team/u, '客户端必须请求或引用 /capital-national-team 前缀')
  assert.match(clientSource, /sidebar\.panellist/u, '缺少侧栏座位')
  assert.match(clientSource, /\bmain\b/u, '缺少主面板座位')
  const index = read('national-team/index.js')
  assert.match(index, /export const name = 'capital-national-team'/u)
  assert.match(index, /ROUTE_PATH/u)
  assert.match(read('national-team/route.js'), /ROUTE_PATH = '\/capital-national-team'/u)
})

test('边界：不新增会话事件/turn-tail，页面只读自己前缀下的路由', () => {
  for (const file of ['index.js', 'service.js', 'sync.js', 'route.js']) {
    const source = read(`national-team/${file}`)
    for (const forbidden of ['deliverables/', 'turnTail', 'custom session event', 'final_report']) {
      assert.equal(source.includes(forbidden), false, `national-team/${file} 不应出现 ${forbidden}`)
    }
  }
  assert.equal(clientSource.includes('turnTail'), false)
})
