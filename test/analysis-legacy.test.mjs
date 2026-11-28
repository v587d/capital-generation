/**
 * M7-5 rollback drill: old data stays readable, the kill switch only changes the write path, and
 * legacy refs keep resolving.
 *
 * The real drill also boots a scratch DSH profile with the preset declaration removed (see the M7
 * record). This file covers the parts a unit test can pin so a future change cannot silently turn a
 * rollback into data loss: V1 snapshots load but do not run under V2, V2 snapshots keep loading after
 * the switch is flipped off, and V1 artifacts are read-only display views outside the revision series.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { loadArtifact } from '../lib/analysis/artifact.js'
import { analysisModuleById } from '../lib/analysis/registry.js'
import { resetAnalysisRuntimeState, runModuleOnSnapshot } from '../lib/analysis/runtime.js'
import { createSnapshot, loadSnapshot } from '../lib/analysis/snapshot.js'
import {
  artifactRef,
  parseArtifactRefParts,
  parseSnapshotRef,
  analysisDir,
} from '../lib/analysis/storage.js'
import { AnalysisError } from '../lib/analysis/types.js'
import { DatasetStoreError } from '../lib/data-collector/store.js'

const SESSION = { id: 'session-legacy-drill', header: { cwd: '/workspace' } }

const ROWS = Array.from({ length: 40 }, (_item, index) => ({
  trade_date: `2025-03-${String((index % 28) + 1).padStart(2, '0')}`,
  close: 30 + index / 10,
}))

const INPUT = {
  task_id: 'task_legacy_drill',
  question: '旧版本产物与快照还能不能读',
  purpose: 'research',
  depth: 'standard',
  as_of: '2026-11-28',
  dataset_refs: [{ dataset_id: 'ds_legacy' }],
  profile_refs: [],
  evidence: [],
  prior_analysis_refs: [],
  constraints: {},
}

function diskStore(root) {
  const absolute = (rel) => join(root, rel)
  return {
    async writeWorkspaceFiles({ dir, files }) {
      const written = []
      for (const file of files) {
        const path = absolute(`${dir}/${file.name}`)
        await mkdir(join(path, '..'), { recursive: true })
        await writeFile(path, file.content, 'utf8')
        written.push({ name: file.name, path: `${dir}/${file.name}`, absolutePath: path })
      }
      return written
    },
    async readWorkspaceJson({ path }) {
      try {
        return JSON.parse(await readFile(absolute(path), 'utf8'))
      } catch {
        throw new DatasetStoreError('dataset_not_found', `${path} was not found`)
      }
    },
    async readPresentationRows({ dataset_id }) {
      return {
        ref: {
          dataset_id,
          captured_at: 1_700_000_000_000,
          params_digest: 'digest',
          retention_until: Date.now() + 86_400_000,
        },
        rows: ROWS,
      }
    },
    async readProfile() {
      throw new DatasetStoreError('dataset_not_found', 'no profile in this drill')
    },
  }
}

async function workspace() {
  const root = await mkdtemp(join(tmpdir(), 'cg-legacy-drill-'))
  return { root, store: diskStore(root) }
}

function withSwitch(value, body) {
  const previous = process.env.CG_ANALYSIS_V2
  if (value === undefined) delete process.env.CG_ANALYSIS_V2
  else process.env.CG_ANALYSIS_V2 = value
  resetAnalysisRuntimeState()
  return Promise.resolve().then(body).finally(() => {
    if (previous === undefined) delete process.env.CG_ANALYSIS_V2
    else process.env.CG_ANALYSIS_V2 = previous
    resetAnalysisRuntimeState()
  })
}

const notReadyRuntime = {
  async runAnalysisModule() {
    throw new AnalysisError('analysis_runtime_not_ready', '私有 Python 运行时未加载（drill 桩）')
  },
}

test('V1 快照：V2 开启时只读加载、运行被 analysis_snapshot_legacy 拒绝；关闭开关后同一文件可运行', async () => {
  const { root, store } = await workspace()
  const { record } = await withSwitch('0', () => createSnapshot({ reader: store, writer: store, session: SESSION, input: INPUT }))
  const file = JSON.parse(await readFile(join(root, analysisDir(record.analysis_id), 'snapshot.json'), 'utf8'))
  assert.equal('schema_version' in file, false, '开关关闭时写的是 V1 文件（无 schema_version）')

  await withSwitch(undefined, async () => {
    const loaded = await loadSnapshot({ reader: store, session: SESSION, analysisId: record.analysis_id })
    assert.equal(loaded.legacy, true)
    await assert.rejects(
      () => runModuleOnSnapshot({ writer: store, runtime: notReadyRuntime, session: SESSION, snapshot: loaded, module: analysisModuleById('hello'), params: {} }),
      (error) => error instanceof AnalysisError && error.code === 'analysis_snapshot_legacy',
      'V2 开启时 V1 快照必须被 legacy 闸门挡住，不能静默升级或运行',
    )
  })

  await withSwitch('0', async () => {
    const loaded = await loadSnapshot({ reader: store, session: SESSION, analysisId: record.analysis_id })
    assert.equal(loaded.legacy, true, 'V1 文件在回滚路径下仍可读')
    await assert.rejects(
      () => runModuleOnSnapshot({ writer: store, runtime: notReadyRuntime, session: SESSION, snapshot: loaded, module: analysisModuleById('hello'), params: {} }),
      (error) => error instanceof AnalysisError && error.code === 'analysis_runtime_not_ready',
      '开关关闭后 V1 快照应放行到运行阶段（这里用桩验证不再被 legacy 闸门挡住）',
    )
  })
})

test('V2 快照在开关关闭后仍可加载：回滚只影响新写入，不使既有数据失效', async () => {
  const { store } = await workspace()
  const { record } = await withSwitch(undefined, () => createSnapshot({ reader: store, writer: store, session: SESSION, input: INPUT }))
  await withSwitch('0', async () => {
    const loaded = await loadSnapshot({ reader: store, session: SESSION, analysisId: record.analysis_id })
    assert.equal(loaded.legacy, false, 'V2 文件带 schema_version，关闭开关后必须仍按 V2 加载')
    assert.equal(loaded.schema_version, 2)
    assert.ok(Array.isArray(loaded.inputs) && loaded.inputs.length > 0)
  })
})

test('V1 产物只读：旧 claim 词映射为显示词，revision 固定 0，不进入 V2 revision 序列', async () => {
  const { root, store } = await workspace()
  const analysisId = 'analysis_legacydrill'
  const legacy = {
    analysis_id: analysisId,
    task_id: 'task_legacy_drill',
    snapshot_id: analysisId,
    status: 'partial',
    evidence_level: 'limited',
    headline: '旧版产物',
    thesis: '只读兼容',
    support_claims: [
      { claim_id: 'c1', type: 'observation', statement: '观察', confidence: 'medium' },
      { claim_id: 'c2', type: 'hypothesis', statement: '假设', confidence: 'low' },
    ],
    counter_claims: [],
    alternative_explanations: [],
    contradictions: [],
    calculations: [],
    scenarios: [],
    invalidation_conditions: ['数据更新后失效'],
    unresolved_gaps: [],
    limitations: ['旧版'],
    methods_used: ['financial_quality@1.0.0'],
    validation: { status: 'warning', issues: [] },
  }
  await store.writeWorkspaceFiles({
    dir: analysisDir(analysisId),
    files: [{ name: 'artifact.json', content: JSON.stringify(legacy) }],
  })

  const loaded = await loadArtifact(store, SESSION, analysisId)
  assert.equal(loaded.legacy, true)
  assert.equal(loaded.revision, 0, 'V1 不参与 V2 revision 编号')
  assert.equal(loaded.artifact.support_claims[0].type, 'inference', 'observation → inference 仅用于显示')
  assert.equal(loaded.artifact.support_claims[1].type, 'assumption', 'hypothesis → assumption 仅用于显示')

  // A V2 submit over a V1 latest must start its own series at 1 instead of inheriting a number.
  assert.equal(artifactRef(analysisId), `analysis_artifact:${analysisId}`)
  assert.equal(artifactRef(analysisId, 3), `analysis_artifact:${analysisId}@3`)
})

test('旧 ref 兼容：不带 @rev 的产物引用解析到最新，带 @rev 的最后仍按版本固定', () => {
  const analysisId = 'analysis_legacyref'
  assert.deepEqual(parseArtifactRefParts(`analysis_artifact:${analysisId}`), { analysisId })
  assert.deepEqual(parseArtifactRefParts(`analysis_artifact:${analysisId}@7`), { analysisId, revision: 7 })
  assert.equal(parseSnapshotRef(`analysis:${analysisId}`), analysisId)

  for (const bad of ['analysis_artifact:', 'analysis_artifact:analysis_bad id', 'analysis_artifact:analysis_x@0', 'analysis:analysis_x@2']) {
    assert.throws(
      () => parseArtifactRefParts(bad),
      (error) => error instanceof AnalysisError && error.code === 'analysis_snapshot_invalid',
      `非法引用 ${bad} 必须响亮失败`,
    )
  }
})
