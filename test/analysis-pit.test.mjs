/**
 * M3 PIT: metadata gate at snapshot creation, row-level filtering in the shared primitives, and the
 * `temporal_aware` gate that decides which modules may run on an `as_known_then` snapshot.
 *
 * The probe module (`test/fixtures/pit-probe`) is handed to `runModuleOnSnapshot` with a manifest
 * override: it exercises `lib.pit` / `lib.prices` without registering a product module.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

import { analysisModuleById } from '../lib/analysis/registry.js'
import { resetAnalysisRuntimeState, runModuleOnSnapshot } from '../lib/analysis/runtime.js'
import { createSnapshot, loadSnapshot } from '../lib/analysis/snapshot.js'
import { analysisDir } from '../lib/analysis/storage.js'
import { AnalysisError } from '../lib/analysis/types.js'
import { DatasetStoreError } from '../lib/data-collector/store.js'
import { runtimeFrom, runtimeReady } from './analysis-fixture-harness.mjs'

const SESSION = { id: 'session-analysis-pit', header: { cwd: '/workspace' } }
const PROBE_DIR = fileURLToPath(new URL('./fixtures/pit-probe/', import.meta.url))

const PROBE_MANIFEST = {
  ...analysisModuleById('hello').manifest,
  id: 'pit_probe',
  entrypoint: 'module.py',
  capabilities: ['dataset.read'],
  input_schema: {
    type: 'object',
    properties: {
      mode: { type: 'string' },
      dataset_id: { type: 'string' },
      price_column: { type: 'string' },
      time_column: { type: 'string' },
      timezone: { type: 'string' },
      calendar_dataset_id: { type: 'string' },
    },
    additionalProperties: false,
  },
  output_schema: {},
  temporal_aware: true,
}
const probe = { manifest: PROBE_MANIFEST, dir: PROBE_DIR, entrypoint: 'module.py' }

function diskStore(root, datasets) {
  const absolute = (rel) => join(root, rel)
  return {
    async writeWorkspaceFiles({ dir, files }) {
      const write = await import('node:fs/promises')
      await write.mkdir(absolute(dir), { recursive: true })
      const written = []
      for (const file of files) {
        const path = absolute(`${dir}/${file.name}`)
        await write.mkdir(join(path, '..'), { recursive: true })
        await write.writeFile(path, file.content, 'utf8')
        written.push({ name: file.name, path: `${dir}/${file.name}`, absolutePath: path })
      }
      return written
    },
    async readWorkspaceJson({ path }) {
      const fs = await import('node:fs/promises')
      try {
        return JSON.parse(await fs.readFile(absolute(path), 'utf8'))
      } catch {
        throw new DatasetStoreError('dataset_not_found', `${path} was not found`)
      }
    },
    async readPresentationRows({ dataset_id }) {
      const dataset = datasets[dataset_id]
      if (dataset === undefined) throw new DatasetStoreError('dataset_not_found', `${dataset_id} was not found`)
      return {
        ref: {
          dataset_id,
          captured_at: 1_700_000_000_000,
          params_digest: 'digest',
          retention_until: Date.now() + 86_400_000,
          ...(dataset.time_coverage === undefined ? {} : { time_coverage: dataset.time_coverage }),
        },
        rows: dataset.rows,
        ...(dataset.envelope === undefined ? {} : { envelope: dataset.envelope }),
      }
    },
    async readProfile() { throw new Error('unused') },
  }
}

const BASE_INPUT = {
  task_id: 'task_pit',
  question: 'PIT 是否生效',
  purpose: 'research',
  depth: 'standard',
  as_of: '2025-03-01',
  dataset_refs: [{ dataset_id: 'ds_price' }],
  profile_refs: [],
  evidence: [],
  prior_analysis_refs: [],
  constraints: {},
}

async function snapshotWith(datasets, input = {}, options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'cg-pit-'))
  const store = diskStore(root, datasets)
  const result = await createSnapshot({
    reader: store,
    writer: store,
    session: SESSION,
    input: { ...BASE_INPUT, ...input },
    ...options,
  })
  return { root, store, ...result }
}

const priceRows = (days) => days.map(([day, close]) => ({ trade_date: day, close }))

test('上海零点：同一条 bar 的当地日历日决定它是否晚于 as_of', async (t) => {
  if (!(await runtimeReady())) return t.skip('私有 Python runtime 未准备')
  resetAnalysisRuntimeState()
  // 2024-01-01T16:00Z = 2024-01-02 00:00 Asia/Shanghai
  const rows = [
    { trade_date_ms: Date.parse('2024-01-01T16:00:00Z'), close: 100 },
    { trade_date_ms: Date.parse('2024-01-02T16:00:00Z'), close: 101 },
  ]
  const dataset = { ds_price: { rows, time_coverage: { column: 'trade_date_ms', from: '2024-01-02', to: '2024-01-03', format: 'epoch_ms' } } }
  const exPostSnapshot = await snapshotWith(dataset, { as_of: '2024-01-02' })
  const exPostLoaded = await loadSnapshot({ reader: exPostSnapshot.store, session: SESSION, analysisId: exPostSnapshot.record.analysis_id })
  const exPost = await runModuleOnSnapshot({
    writer: exPostSnapshot.store, runtime: runtimeFrom(), session: SESSION, snapshot: exPostLoaded, module: probe,
    params: { timezone: 'Asia/Shanghai' },
  })
  assert.equal(exPost.metrics.first_day, '2024-01-02', '日期标签按调用方时区，不是 UTC 前一天')
  assert.equal(exPost.metrics.last_day, '2024-01-03')

  // The metadata gate compares UTC days (2024-01-02), so this snapshot is creatable; the module then
  // labels the same bar with the caller's zone and refuses it as a future bar.
  const knownSnapshot = await snapshotWith(dataset, { as_of: '2024-01-02', temporal_mode: 'as_known_then' })
  const knownLoaded = await loadSnapshot({ reader: knownSnapshot.store, session: SESSION, analysisId: knownSnapshot.record.analysis_id })
  await assert.rejects(
    () => runModuleOnSnapshot({
      writer: knownSnapshot.store, runtime: runtimeFrom(), session: SESSION,
      snapshot: knownLoaded,
      module: probe,
      params: { timezone: 'Asia/Shanghai' },
    }),
    (error) => error instanceof AnalysisError
      && error.code === 'analysis_point_in_time_conflict'
      && /2024-01-03.*as_of 2024-01-02/u.test(error.message),
    'as_known_then 下未来 bar 必须被拒，而不是静默过滤或当成当天',
  )
})

test('快照元数据门：as_known_then 拒绝未来数据与缺可得时间的输入', async (t) => {
  const rows = priceRows([['2024-01-02', 100], ['2024-01-05', 101]])
  await assert.rejects(
    () => snapshotWith({ ds_price: { rows, time_coverage: { column: 'trade_date', from: '2024-01-02', to: '2024-01-05', format: 'date_string' } } }, { as_of: '2024-01-03', temporal_mode: 'as_known_then' }),
    (error) => error instanceof AnalysisError && error.code === 'analysis_point_in_time_conflict' && /2024-01-05/u.test(error.message),
  )

  // A table with no time axis and no disclosure column has no knowable availability.
  await assert.rejects(
    () => snapshotWith({ ds_price: { rows: [{ close: 1 }] } }, { as_of: '2024-01-03', temporal_mode: 'as_known_then' }),
    (error) => error instanceof AnalysisError && error.code === 'analysis_event_time_missing',
  )

  // Evidence without published_at cannot be time-travel-safe either.
  const safeRows = priceRows([['2024-01-02', 100], ['2024-01-03', 101]])
  await assert.rejects(
    () => snapshotWith({ ds_price: { rows: safeRows, time_coverage: { column: 'trade_date', from: '2024-01-02', to: '2024-01-03', format: 'date_string' } } }, {
      as_of: '2024-01-03',
      temporal_mode: 'as_known_then',
      evidence: [{ source_id: 'ev_1', kind: 'filing', title: '年报', verification: 'verified_official' }],
    }),
    (error) => error instanceof AnalysisError && error.code === 'analysis_event_time_missing',
  )

  const ok = await snapshotWith({ ds_price: { rows, time_coverage: { column: 'trade_date', from: '2024-01-02', to: '2024-01-05', format: 'date_string' } } }, { as_of: '2024-01-05', temporal_mode: 'as_known_then' })
  assert.equal(ok.record.temporal_mode, 'as_known_then')
  const meta = JSON.parse(await (await import('node:fs/promises')).readFile(join(ok.root, analysisDir(ok.record.analysis_id), 'snapshot.json'), 'utf8'))
  assert.equal(meta.inputs[0].temporal_basis, 'exchange_time')
  assert.equal(meta.inputs[0].available_at, '2024-01-05', '价格输入的可得时间取最后一个 bar 的日期')
})

test('披露日过滤：as_of 之后才披露的报告期被排除并留 period_conflict 缺口', async (t) => {
  if (!(await runtimeReady())) return t.skip('私有 Python runtime 未准备')
  resetAnalysisRuntimeState()
  const rows = [
    { period_end: '2024-12-31', report_date: '2025-02-01', revenue: 10 },
    { period_end: '2025-03-31', report_date: '2025-05-01', revenue: 11 },
  ]
  const { store, record } = await snapshotWith({ ds_price: { rows } }, { as_of: '2025-03-01' })
  const loaded = await loadSnapshot({ reader: store, session: SESSION, analysisId: record.analysis_id })
  const outcome = await runModuleOnSnapshot({
    writer: store, runtime: runtimeFrom(), session: SESSION,
    snapshot: { ...loaded, temporal_mode: 'as_known_then' },
    module: probe,
    params: { mode: 'disclosure' },
  })
  assert.equal(outcome.metrics.total_rows, 2)
  assert.equal(outcome.metrics.kept_rows, 1, '披露日晚于 as_of 的那一行不可知')
  assert.equal(outcome.data_gaps.length, 1)
  assert.match(outcome.data_gaps[0], /^period_conflict: .*2025-05-01/u)
})

test('混合复权口径：同一价格序列被拒为 analysis_adjustment_unknown', async (t) => {
  if (!(await runtimeReady())) return t.skip('私有 Python runtime 未准备')
  resetAnalysisRuntimeState()
  const rows = [
    { trade_date: '2024-01-02', close: 100, adjust: 'qfq' },
    { trade_date: '2024-01-03', close: 101, adjust: 'hfq' },
  ]
  const { store, record } = await snapshotWith({ ds_price: { rows } })
  const loaded = await loadSnapshot({ reader: store, session: SESSION, analysisId: record.analysis_id })
  await assert.rejects(
    () => runModuleOnSnapshot({ writer: store, runtime: runtimeFrom(), session: SESSION, snapshot: loaded, module: probe, params: {} }),
    (error) => error instanceof AnalysisError && error.code === 'analysis_adjustment_unknown',
  )
})

test('缺 bar：交易日历识别出缺口，收益不跨缺口拼接', async (t) => {
  if (!(await runtimeReady())) return t.skip('私有 Python runtime 未准备')
  resetAnalysisRuntimeState()
  const price = [
    { trade_date: '2024-01-02', close: 100 },
    { trade_date: '2024-01-05', close: 101 },
  ]
  const calendar = ['2024-01-02', '2024-01-03', '2024-01-04', '2024-01-05'].map((date) => ({ trade_date: date }))
  const { store, record } = await snapshotWith({
    ds_price: { rows: price, time_coverage: { column: 'trade_date', from: '2024-01-02', to: '2024-01-05', format: 'date_string' } },
    ds_calendar: { rows: calendar, time_coverage: { column: 'trade_date', from: '2024-01-02', to: '2024-01-05', format: 'date_string' } },
  }, { dataset_refs: [{ dataset_id: 'ds_price' }, { dataset_id: 'ds_calendar' }] })
  const loaded = await loadSnapshot({ reader: store, session: SESSION, analysisId: record.analysis_id })
  const outcome = await runModuleOnSnapshot({
    writer: store, runtime: runtimeFrom(), session: SESSION, snapshot: loaded, module: probe,
    params: { dataset_id: 'ds_price', calendar_dataset_id: 'ds_calendar' },
  })
  assert.equal(outcome.metrics.observations, 2)
  assert.equal(outcome.metrics.pairs, 0, '缺两个交易日 → 这段收益不计算')
  assert.equal(outcome.metrics.holes, 1)
  assert.match(outcome.data_gaps[0], /^time_unavailable: /u)
})

test('temporal_aware 门：未声明该能力的模块不能跑 as_known_then 快照', async (t) => {
  if (!(await runtimeReady())) return t.skip('私有 Python runtime 未准备')
  resetAnalysisRuntimeState()
  const rows = priceRows([['2024-01-02', 100], ['2024-01-03', 101]])
  const { store, record } = await snapshotWith(
    { ds_price: { rows, time_coverage: { column: 'trade_date', from: '2024-01-02', to: '2024-01-03', format: 'date_string' } } },
    { as_of: '2024-01-03', temporal_mode: 'as_known_then' },
  )
  const loaded = await loadSnapshot({ reader: store, session: SESSION, analysisId: record.analysis_id })
  await assert.rejects(
    () => runModuleOnSnapshot({ writer: store, runtime: runtimeFrom(), session: SESSION, snapshot: loaded, module: analysisModuleById('hello'), params: {} }),
    (error) => error instanceof AnalysisError && error.code === 'analysis_point_in_time_conflict' && /temporal_aware/u.test(error.message),
  )
  const probeOutcome = await runModuleOnSnapshot({ writer: store, runtime: runtimeFrom(), session: SESSION, snapshot: loaded, module: probe, params: {} })
  assert.equal(probeOutcome.status, 'completed', '声明 temporal_aware 的模块可以跑')
})
