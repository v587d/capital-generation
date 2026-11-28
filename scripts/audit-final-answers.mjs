#!/usr/bin/env node
/**
 * M7-4 offline final-answer audit. Read-only: it never talks to the host or the model.
 *
 * For every root session in one analysis workspace it reports the count of quantity tokens in the
 * final answer, how many have no counterpart in any `capital-analysis/runs/<analysis_id>/artifact.json`, the
 * unsourced rate, submit rejections and tool errors. Numbers are trend observations; no threshold
 * turns them into a pass/fail gate (plan E3 / D8).
 *
 * Usage:
 *   node scripts/audit-final-answers.mjs --home .tmp-session/home-<tag> --cwd "$PWD/.tmp-session/<tag>/ws" [--json]
 */
import { collectSessionMetrics } from './lib/session-metrics.mjs'
import { auditAnswer, loadArtifacts, readSessionAnswer } from './lib/answer-audit.mjs'

const arg = (name) => {
  const index = process.argv.indexOf(name)
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : undefined
}

const home = arg('--home')
const cwd = arg('--cwd')
const asJson = process.argv.includes('--json')
if (home === undefined || cwd === undefined) {
  console.error('usage: node scripts/audit-final-answers.mjs --home <DSH_HOME> --cwd <workspace> [--json]')
  process.exit(2)
}

const metrics = collectSessionMetrics(home, cwd)
if (metrics.length === 0) {
  console.error(`audit-final-answers: ${home} 下没有 ${cwd} 的会话记录（这是可见的 skip，不是"零无来源数字"）`)
  process.exit(1)
}

const artifacts = loadArtifacts(cwd)
const roots = metrics.filter((session) => session.parent === undefined)
if (roots.length === 0) {
  console.error(`audit-final-answers: ${metrics.length} 个会话都是子会话，没有根会话的最终答复可审计`)
  process.exit(1)
}

const rows = roots.map((session) => {
  const answer = readSessionAnswer(session.file)
  const audit = auditAnswer(answer.finalAnswer, artifacts)
  return {
    id: session.id,
    preset: session.preset,
    children: answer.children,
    finalChars: answer.finalAnswer.length,
    numbers: audit.numbers,
    unsourcedCount: audit.unsourced_count,
    unsourcedRate: audit.unsourced_rate,
    unsourced: audit.unsourced,
    artifactNumbers: audit.artifact_numbers,
    submitRejections: answer.submitRejections,
    toolErrors: answer.toolErrors,
    minutes: typeof session.durationMs === 'number' ? session.durationMs / 60_000 : null,
    usage: session.usage ?? null,
  }
})

const sum = rows.reduce((total, row) => ({
  numbers: total.numbers + row.numbers,
  unsourced: total.unsourced + row.unsourcedCount,
  submitRejections: total.submitRejections + row.submitRejections,
  toolErrors: total.toolErrors + row.toolErrors,
}), { numbers: 0, unsourced: 0, submitRejections: 0, toolErrors: 0 })

if (asJson) {
  console.log(JSON.stringify({
    home,
    cwd,
    artifacts: artifacts.length,
    sessions: rows,
    totals: { ...sum, rate: sum.numbers === 0 ? null : sum.unsourced / sum.numbers },
  }, null, 2))
} else {
  const pct = (value) => (value === null ? '—' : `${(value * 100).toFixed(1)}%`)
  console.log(`audit-final-answers: ${rows.length} root sessions, ${artifacts.length} artifact(s) in ${cwd}`)
  console.log('id       preset                    chars numbers unsourced rate     art# sub_rej errors min   artifacts?')
  for (const row of rows) {
    console.log([
      (row.id ?? '?').replace(/^session-/u, '').slice(0, 8).padEnd(8),
      (row.preset ?? '?').padEnd(25),
      String(row.finalChars).padStart(5),
      String(row.numbers).padStart(7),
      String(row.unsourcedCount).padStart(9),
      pct(row.unsourcedRate).padStart(7),
      String(row.artifactNumbers).padStart(4),
      String(row.submitRejections).padStart(7),
      String(row.toolErrors).padStart(6),
      (row.minutes === null ? '?' : row.minutes.toFixed(1)).padStart(5),
      artifacts.length === 0 ? 'no (见下)' : 'yes',
    ].join(' '))
  }
  console.log(`totals: numbers=${sum.numbers} unsourced=${sum.unsourced} rate=${pct(sum.numbers === 0 ? null : sum.unsourced / sum.numbers)} `
    + `submit_rejections=${sum.submitRejections} tool_errors=${sum.toolErrors}`)
  if (artifacts.length === 0) {
    console.log('注意：工作区没有 artifact.json，所有数字都会被记为无来源；这个率只用于趋势对比，不是通过/失败判据。')
  } else {
    console.log('说明：无来源 = 最终答复的数字在 artifact 的锚点/计算/claim 文本里找不到对应值；它衡量可追溯性，不判断结论质量。')
  }
}
