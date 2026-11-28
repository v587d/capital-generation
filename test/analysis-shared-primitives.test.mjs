/**
 * M3: one home for the shared primitives, one implementation per metric, and a run fingerprint that
 * notices a change in the shared package.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { analysisModuleById, listAnalysisModules, moduleCodeFacts } from '../lib/analysis/registry.js'
import { GAP_PREFIXES } from '../lib/analysis/schemas.js'
import { validateModuleResult } from '../lib/analysis/validation.js'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const LIB_DIR = join(ROOT, 'python', 'analysis', 'lib')
const MODULES_DIR = join(ROOT, 'python', 'analysis', 'modules')
const MODULE_IDS = listAnalysisModules().map((entry) => entry.manifest.id)

const LIB_MODULES = ['jsonio', 'frames', 'timeaxis', 'prices', 'metrics', 'gaps', 'pit', 'eventstudy', 'errors', 'version']

function moduleSource(id) {
  return readFileSync(join(MODULES_DIR, id, 'module.py'), 'utf8')
}

test('共享原语包：文件齐全，LIB_VERSION 可读到，modules 都从 lib 导入', () => {
  for (const name of LIB_MODULES) {
    const source = readFileSync(join(LIB_DIR, `${name}.py`), 'utf8')
    assert.ok(source.length > 0, `lib/${name}.py 不能为空`)
  }
  const version = readFileSync(join(LIB_DIR, 'version.py'), 'utf8')
  assert.match(version, /LIB_VERSION = "\d+\.\d+\.\d+"/u)

  for (const id of MODULE_IDS) {
    const source = moduleSource(id)
    assert.match(source, /^from lib\./mu, `${id} 必须从共享原语导入，而不是继续自带实现`)
    assert.equal(/^class AnalysisInputError/mu.test(source), false, `${id} 仍自带 AnalysisInputError 副本`)
  }
})

test('去重：模块不再自带 round/time/columns/period 索引等重复实现', () => {
  const duplicated = ['_round', '_parse_time', '_timezone', '_columns_of', '_number', '_pct', '_fmt6', '_plain']
  for (const id of MODULE_IDS) {
    const source = moduleSource(id)
    for (const name of duplicated) {
      assert.equal(
        new RegExp(`^def ${name}\\(`, 'mu').test(source),
        false,
        `${id} 仍定义 ${name}：共享原语只有一个实现（python/analysis/lib）`,
      )
    }
    assert.equal(/def _read_datasets?\(/u.test(source), false, `${id} 仍自带 Dataset 读取循环`)
  }
})

test('指标唯一实现：回撤/夏普计算只出现在 lib/metrics.py', () => {
  const files = []
  for (const id of MODULE_IDS) files.push([`modules/${id}`, moduleSource(id)])
  for (const name of readdirSync(LIB_DIR)) {
    if (name.endsWith('.py') && name !== 'metrics.py') files.push([`lib/${name}`, readFileSync(join(LIB_DIR, name), 'utf8')])
  }
  for (const [label, source] of files) {
    assert.equal(/peak, max_drawdown =/u.test(source), false, `${label} 还留着回撤实现：指标只允许 lib/metrics.py 一份`)
    assert.equal(/annualized_return - risk_free_rate\) \/ /u.test(source) && !label.startsWith('lib/metrics'), false,
      `${label} 还留着夏普公式`)
  }
  const metricsSource = readFileSync(join(LIB_DIR, 'metrics.py'), 'utf8')
  assert.match(metricsSource, /def max_drawdown\(/u)
  assert.match(metricsSource, /def sharpe\(/u)
})

test('模块代码哈希包含共享原语：全部模块同一个 lib_digest，且各不相同', () => {
  const hashes = new Set()
  const libDigests = new Set()
  for (const id of MODULE_IDS) {
    const facts = moduleCodeFacts(analysisModuleById(id))
    assert.match(facts.module_code_hash, /^[a-f0-9]{64}$/u)
    assert.notEqual(facts.lib_digest, null, 'lib 目录存在时 module_code_hash 必须包含它')
    hashes.add(facts.module_code_hash)
    libDigests.add(facts.lib_digest)
  }
  assert.equal(libDigests.size, 1, '所有模块共用同一个共享原语摘要：改 lib 会改变全部指纹')
  assert.equal(hashes.size, MODULE_IDS.length, '每个模块的入口/清单不同，指纹必须不同')
})

test('manifest：temporal_aware 是布尔，只有实现 PIT 的模块允许为 true', () => {
  const aware = []
  for (const id of MODULE_IDS) {
    const manifest = analysisModuleById(id).manifest
    assert.equal(typeof manifest.temporal_aware, 'boolean', `${id} 必须显式声明 temporal_aware`)
    if (manifest.temporal_aware) aware.push(id)
  }
  assert.deepEqual(aware.sort(), ['event_study', 'returns_risk', 'simple_backtest'],
    '只有实现了行级 PIT 的模块（M3 价格/收益、M6 事件研究）声明 temporal_aware')
})

test('宿主缺口前缀闸门：未登记前缀的输出被拒，登记前缀放行', () => {
  const manifest = {
    ...analysisModuleById('hello').manifest,
    output_schema: {},
  }
  const result = (dataGaps) => ({
    status: 'completed',
    summary: 'x',
    metrics: {},
    claims: [],
    assumptions: ['a'],
    methodology_log: ['m'],
    sensitivity: {},
    limitations: [],
    data_gaps: dataGaps,
    outputs: [],
  })
  const good = validateModuleResult(result([`${GAP_PREFIXES[1]}: 缺列 close`]), manifest)
  assert.equal(good.ok, true, `登记前缀必须放行：${GAP_PREFIXES.join(', ')}`)

  const bad = validateModuleResult(result(['缺列 close']), manifest)
  assert.equal(bad.ok, false)
  assert.match(bad.issues.map((issue) => issue.detail).join(), /数据缺口必须/u)
})
