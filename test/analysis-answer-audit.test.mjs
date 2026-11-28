/**
 * M7-4 audit helpers: token extraction, artifact-side number index, unsourced rate and workspace
 * artifact loading. The CLI is a read-only trend report; these tests pin the matching rules so the
 * reported rate cannot drift into "everything is sourced" by accident.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { answerNumbers, artifactNumbers, auditAnswer, loadArtifacts, readSessionAnswer } from '../scripts/lib/answer-audit.mjs'

const ARTIFACT = {
  artifact_id: 'analysis_auditcase',
  headline: '毛利率 18.23%',
  thesis: '营收 1234.5 万元',
  status: 'completed',
  evidence_level: 'sufficient',
  support_claims: [{
    claim_id: 'c1',
    type: 'inference',
    statement: '市占率 7.7%',
    confidence: 'medium',
    number_anchors: [{ value: 0.1823, unit: '%', source: { kind: 'computation', ref: 'analysis_run:x' }, precision: 4 }],
  }],
  counter_claims: [],
  calculations: [{ calculation_id: 'calc1', metric: 'revenue', value: 1234.5, unit: '万元' }],
  alternative_explanations: [],
  contradictions: [],
  unresolved_gaps: [],
  limitations: [],
  invalidation_conditions: [],
}

test('answerNumbers：年份、证券代码、第 N 条这类标识不算数量，百分比保留', () => {
  const text = '2024 年营收 999 亿元，600519.SH 毛利率 18.23%，第 3 条缺口，连续 5 个季度，现金覆盖 1.8 倍。'
  const tokens = answerNumbers(text).map((token) => token.text)
  assert.deepEqual(tokens, ['999', '18.23', '1.8'], `数量 token 不符：${tokens.join(', ')}`)
})

test('artifactNumbers：锚点、绑定计算与 claim 文本里的数字都算来源', () => {
  const numbers = artifactNumbers(ARTIFACT).map((item) => item.value)
  for (const value of [0.1823, 1234.5, 18.23, 7.7]) {
    assert.ok(numbers.includes(value), `artifact 数字索引缺少 ${value}：${numbers.join(', ')}`)
  }
})

test('auditAnswer：百分比缩放能匹配，找不到对应值的数字才记无来源', () => {
  const answer = '复盘：毛利率 18.23%，营收 1234.5 万元，市占率 7.7%，2024 年营收 999 亿元。'
  const audit = auditAnswer(answer, [ARTIFACT])
  assert.equal(audit.numbers, 4, '2024 是年份豁免，其余四个是数量')
  assert.deepEqual(audit.unsourced, ['999'], `无来源数字不符：${audit.unsourced.join(', ')}`)
  assert.equal(audit.unsourced_rate, 0.25)
})

test('auditAnswer：没有 artifact 时所有数量都无来源（率用于趋势，不是门禁）', () => {
  const audit = auditAnswer('毛利率 18.23%，净利润 1234.5 万元。', [])
  assert.equal(audit.numbers, 2)
  assert.equal(audit.unsourced_count, 2)
  assert.equal(audit.unsourced_rate, 1)
  assert.equal(audit.artifact_numbers, 0)
})

test('loadArtifacts：只收 artifact.json，坏文件跳过而不是让整份报告崩掉', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cg-answer-audit-'))
  const runs = join(root, 'capital-analysis', 'runs')
  await mkdir(join(runs, 'analysis_one'), { recursive: true })
  await mkdir(join(runs, 'analysis_two'), { recursive: true })
  await writeFile(join(runs, 'analysis_one', 'artifact.json'), JSON.stringify(ARTIFACT), 'utf8')
  await writeFile(join(runs, 'analysis_two', 'artifact.json'), '{ not json', 'utf8')
  const artifacts = loadArtifacts(root)
  assert.equal(artifacts.length, 1)
  assert.equal(artifacts[0].artifact_id, 'analysis_auditcase')
  assert.deepEqual(loadArtifacts(join(root, 'missing')), [])
})

test('readSessionAnswer：取最后一条 assistant 正文，统计分析族被拒次数与工具错误', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cg-answer-session-'))
  const file = join(root, 'session.v4.jsonl')
  const events = [
    { type: 'session', id: 'session-root', agentPreset: 'capital-generation' },
    { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '第一版' }] } } },
    { type: 'tool/result', data: { message: { isError: true, content: [{ type: 'text', text: 'analysis_snapshot_legacy: 旧快照' }] } } },
    { type: 'tool/result', data: { message: { isError: true, content: [{ type: 'text', text: 'dataset_not_found' }] } } },
    { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '最终答复：毛利率 18.23%' }] } } },
  ]
  await writeFile(file, events.map((event) => JSON.stringify(event)).join('\n'), 'utf8')
  const answer = readSessionAnswer(file)
  assert.equal(answer.finalAnswer, '最终答复：毛利率 18.23%')
  assert.equal(answer.preset, 'capital-generation')
  assert.equal(answer.submitRejections, 1, '只有 analysis_* 错误算进分析族被拒')
  assert.equal(answer.toolErrors, 2)
})
