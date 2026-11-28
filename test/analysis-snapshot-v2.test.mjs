/**
 * Snapshot V2 contract: metadata-only file, staged-input hashes, budgets and the V1 read-only path.
 *
 * These run without the private interpreter on purpose: the failures under test happen before any
 * Python process is allowed to start.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { basename, join } from 'node:path'
import { tmpdir } from 'node:os'

import { createSnapshot, loadSnapshot } from '../lib/analysis/snapshot.js'
import { resetAnalysisRuntimeState, runModuleOnSnapshot } from '../lib/analysis/runtime.js'
import { analysisModuleById } from '../lib/analysis/registry.js'
import { analysisDir } from '../lib/analysis/storage.js'
import { AnalysisError } from '../lib/analysis/types.js'
import { DatasetStoreError } from '../lib/data-collector/store.js'

const SESSION = { id: 'session-snapshot-v2-test', header: { cwd: '/workspace' } }

const ROWS = Array.from({ length: 500 }, (_item, index) => ({
  trade_date: `2025-01-${String((index % 28) + 1).padStart(2, '0')}`,
  close: 10 + index / 100,
  volume: 1_000 + index,
}))

function diskStore(root) {
  const absolute = (rel) => join(root, rel)
  return {
    async writeWorkspaceFiles({ dir, files }) {
      await mkdir(absolute(dir), { recursive: true })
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
          time_coverage: { column: 'trade_date', from: '2025-01-01', to: '2025-01-28', format: 'date_string' },
        },
        rows: ROWS,
        envelope: { trade_date: '2025-01-28' },
      }
    },
    async readProfile({ profile_id }) {
      return {
        ref: {
          profile_id,
          dataset_id: 'ds_1',
          created_at: 1_700_000_000_000,
          retention_until: Date.now() + 86_400_000,
          artifact_ref: `workspace:capital-data/profiles/${profile_id}`,
        },
        profile: {
          row_count: ROWS.length,
          columns: ['trade_date', 'close', 'volume'],
          quality: { missing_values: 0, duplicate_rows: 0, time_ordered: true },
          warnings: [],
        },
      }
    },
  }
}

const INPUT = {
  task_id: 'task_snapshot_v2',
  question: '这份快照能否复核',
  purpose: 'research',
  depth: 'standard',
  as_of: '2026-11-28',
  dataset_refs: [{ dataset_id: 'ds_1' }],
  profile_refs: [{ profile_id: 'p_1' }],
  evidence: [{ source_id: 'ev_1', kind: 'filing', title: '年报', published_at: '2026-03-20', verification: 'verified_official' }],
  prior_analysis_refs: [],
  constraints: {},
}

async function workspace() {
  const root = await mkdtemp(join(tmpdir(), 'cg-snapshot-v2-'))
  return { root, store: diskStore(root) }
}

test('V2 快照文件：无 rows、无绝对路径，输入带 sha256/字节数', async () => {
  const { root, store } = await workspace()
  const { record } = await createSnapshot({ reader: store, writer: store, session: SESSION, input: INPUT })
  const text = await readFile(join(root, analysisDir(record.analysis_id), 'snapshot.json'), 'utf8')
  const file = JSON.parse(text)

  assert.equal(file.schema_version, 2)
  assert.equal('datasets' in file, false, 'V2 文件只存元数据：不得再嵌 datasets/rows')
  assert.equal('rows' in file, false)
  assert.equal(text.includes(root), false, 'V2 文件不得落宿主绝对路径')
  assert.equal(file.temporal_mode, 'ex_post')
  assert.equal(file.inputs.length, 3)
  assert.deepEqual(file.inputs.map((item) => item.kind).sort(), ['dataset', 'evidence', 'profile'])
  for (const item of file.inputs) {
    assert.match(item.sha256, /^[a-f0-9]{64}$/u)
    assert.ok(item.byte_size > 0)
    assert.match(item.schema_digest, /^[a-f0-9]{64}$/u)
    assert.equal(item.path.startsWith('capital-analysis/runs/'), true)
    assert.equal(item.path.startsWith('/'), false)
  }

  const loaded = await loadSnapshot({ reader: store, session: SESSION, analysisId: record.analysis_id })
  assert.equal(loaded.schema_version, 2)
  assert.equal(loaded.legacy, false)
  assert.equal(loaded.input_fingerprint, record.input_fingerprint)
  assert.equal(loaded.inputs.length, 3)
  assert.ok(loaded.paths.inputs_dir?.endsWith(join('inputs')) === true, '加载后必须解析出 inputs/ 目录')
})

test('篡改暂存输入：加载时 analysis_input_hash_mismatch，且点名输入', async () => {
  const { root, store } = await workspace()
  const { record } = await createSnapshot({ reader: store, writer: store, session: SESSION, input: INPUT })
  const datasetPath = join(root, record.inputs.find((item) => item.kind === 'dataset').path)
  const view = JSON.parse(await readFile(datasetPath, 'utf8'))
  view.rows[0].close = 999
  await writeFile(datasetPath, JSON.stringify(view), 'utf8')

  await assert.rejects(
    () => loadSnapshot({ reader: store, session: SESSION, analysisId: record.analysis_id }),
    (error) => error instanceof AnalysisError
      && error.code === 'analysis_input_hash_mismatch'
      && /dataset:ds_1/u.test(error.message),
  )
})

test('体积预算：单文件/总量/输入数/元数据超限在创建阶段拒绝', async () => {
  const { store } = await workspace()
  await assert.rejects(
    () => createSnapshot({ reader: store, writer: store, session: SESSION, input: INPUT, limits: { input_file_bytes: 16 } }),
    (error) => error instanceof AnalysisError
      && error.code === 'analysis_snapshot_too_large'
      && /单文件上限/u.test(error.message),
  )

  await assert.rejects(
    () => createSnapshot({
      reader: store,
      writer: store,
      session: SESSION,
      input: { ...INPUT, profile_refs: [] },
      limits: { input_max_count: 0 },
    }),
    (error) => error instanceof AnalysisError && error.code === 'analysis_snapshot_too_large' && /上限 0 份/u.test(error.message),
  )

  await assert.rejects(
    () => createSnapshot({ reader: store, writer: store, session: SESSION, input: INPUT, limits: { metadata_hard_bytes: 100 } }),
    (error) => error instanceof AnalysisError && error.code === 'analysis_snapshot_too_large' && /元数据/u.test(error.message),
  )
})

test('提交标记：inputs 写成功但 snapshot.json 写失败，不留下可加载的快照', async () => {
  const { root, store } = await workspace()
  let snapshotDir
  let snapshotWriteFailed = false
  const failing = {
    ...store,
    async writeWorkspaceFiles(input) {
      if (input.files.some((file) => file.name === 'snapshot.json')) {
        snapshotWriteFailed = true
        snapshotDir = input.dir
        throw new DatasetStoreError('workspace_file_invalid', 'simulated snapshot write failure')
      }
      return await store.writeWorkspaceFiles(input)
    },
  }
  await assert.rejects(
    () => createSnapshot({ reader: store, writer: failing, session: SESSION, input: INPUT }),
    (error) => error instanceof AnalysisError,
  )
  assert.equal(snapshotWriteFailed, true)
  assert.ok(snapshotDir !== undefined)
  assert.equal(existsSync(join(root, snapshotDir, 'snapshot.json')), false, 'snapshot.json 是提交标记：写失败时不得存在')
  const analysisId = basename(snapshotDir)
  await assert.rejects(
    () => loadSnapshot({ reader: store, session: SESSION, analysisId }),
    (error) => error instanceof AnalysisError && error.code === 'analysis_snapshot_invalid',
  )
  // 暂存输入是孤儿但不可加载；存储统计可见，不做删除接口。
  assert.equal(existsSync(join(root, snapshotDir, 'inputs', 'datasets', 'ds_1.json')), true)
})

test('V1 快照：可读，但 V2 契约开启时 run/submit 拒绝为 analysis_snapshot_legacy', async () => {
  const { root, store } = await workspace()
  const analysisId = 'analysis_legacy0001'
  const dir = analysisDir(analysisId)
  const inputsDir = join(root, dir, 'inputs')
  await mkdir(join(root, dir), { recursive: true })
  await writeFile(join(root, dir, 'snapshot.json'), JSON.stringify({
    analysis_id: analysisId,
    task_id: 'task_legacy',
    question: '旧快照',
    purpose: 'research',
    depth: 'standard',
    as_of: '2026-11-01',
    dataset_refs: [],
    profile_refs: [],
    evidence: [],
    prior_analysis_refs: [],
    constraints: {},
    input_fingerprint: 'legacy-fingerprint',
    created_at: 1,
    expires_at: Date.now() + 86_400_000,
    limitations: [],
    datasets: [],
    profiles: [],
    paths: { dir, inputs_dir: inputsDir },
  }), 'utf8')

  const loaded = await loadSnapshot({ reader: store, session: SESSION, analysisId })
  assert.equal(loaded.schema_version, 1)
  assert.equal(loaded.legacy, true)
  assert.equal(loaded.paths.inputs_dir, inputsDir)

  resetAnalysisRuntimeState()
  const runtime = { async runAnalysisModule() { throw new Error('must not start Python for a legacy snapshot') } }
  await assert.rejects(
    () => runModuleOnSnapshot({
      writer: store,
      runtime,
      session: SESSION,
      snapshot: loaded,
      module: analysisModuleById('hello'),
      params: {},
    }),
    (error) => error instanceof AnalysisError && error.code === 'analysis_snapshot_legacy',
  )
})

test('kill switch：CG_ANALYSIS_V2=0 时按 V1 写入，V1 可运行（回滚路径）', async () => {
  const previous = process.env.CG_ANALYSIS_V2
  process.env.CG_ANALYSIS_V2 = '0'
  try {
    const { root, store } = await workspace()
    const { record } = await createSnapshot({ reader: store, writer: store, session: SESSION, input: INPUT })
    const file = JSON.parse(await readFile(join(root, analysisDir(record.analysis_id), 'snapshot.json'), 'utf8'))
    assert.equal('schema_version' in file, false, '开关关闭时写 V1 文件（无 schema_version）')
    assert.ok(Array.isArray(file.datasets) && file.datasets.length === 1, 'V1 文件保留 datasets/rows 的旧形状')

    const loaded = await loadSnapshot({ reader: store, session: SESSION, analysisId: record.analysis_id })
    assert.equal(loaded.legacy, true)
    resetAnalysisRuntimeState()
    const runtime = { async runAnalysisModule() { throw new AnalysisError('analysis_runtime_not_ready', 'stub') } }
    await assert.rejects(
      () => runModuleOnSnapshot({ writer: store, runtime, session: SESSION, snapshot: loaded, module: analysisModuleById('hello'), params: {} }),
      (error) => error instanceof AnalysisError && error.code === 'analysis_runtime_not_ready',
      '回滚路径下 V1 快照仍允许进入运行（此处故意没有 runtime，验证不被 legacy 闸门挡住）',
    )
  } finally {
    if (previous === undefined) delete process.env.CG_ANALYSIS_V2
    else process.env.CG_ANALYSIS_V2 = previous
  }
})
