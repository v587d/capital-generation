/**
 * Offline final-answer audit (plan M7-4 / E3): the host cannot see the final answer, so consistency
 * is measured after the fact. Every number in a root session's final answer is matched against the
 * numbers the analysis artifacts actually carry (anchors, calculations, claim text). The output is a
 * trend line — "unsourced number rate" — never a pass/fail gate.
 *
 * Matching mirrors the host's anchor tolerance (`0.5 × 10^-precision`, percent scaling) but is
 * deliberately approximate: this script measures whether a number has an artifact-side counterpart,
 * not whether the sentence around it is a defensible conclusion.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { numberTokens } from '../../lib/analysis/validation.js'
import { readSessionEvents } from './session-events.mjs'

const YEAR = /^(?:19|20)\d{2}$/u
const SECURITY_CODE = /^\d{6}$/u
const STRUCTURAL_BEFORE = /[第期条项]/u
const STRUCTURAL_AFTER = /^\s*(?:条|项|个|只|位|次|年|月|日)/u

/** Numbers a reader would not treat as quantities (years, stock codes, "第 3 条", "2024 年"). */
function structural(token, source) {
  if (YEAR.test(token.text)) return true
  if (SECURITY_CODE.test(token.text)) return true
  if (!token.percent && Number.isInteger(token.value) && Math.abs(token.value) <= 31 && !token.text.includes('.')) {
    if (STRUCTURAL_BEFORE.test(source.slice(Math.max(0, token.start - 2), token.start))) return true
    if (STRUCTURAL_AFTER.test(source.slice(token.start + token.text.length))) return true
  }
  return false
}

/**
 * Quantity tokens of an answer. `numberTokens` is the same tokenizer the host uses for anchor
 * validation; the structural filter only removes identifiers (years, codes, counts) it cannot know
 * about without the source sentence.
 */
export function answerNumbers(text) {
  return numberTokens(text).filter((token) => !structural(token, text))
}

function tolerance(precision) {
  const digits = typeof precision === 'number' && Number.isInteger(precision) && precision >= 0 && precision <= 12 ? precision : 4
  return 0.5 * 10 ** -digits
}

function matches(token, value, precision) {
  if (!Number.isFinite(value)) return false
  const tol = tolerance(precision)
  if (Math.abs(value - token.value) <= tol) return true
  if (Math.abs(value * 100 - token.value) <= Math.max(tol * 100, 0.005)) return true
  // Whole-number percentages: 0.1804 written as 18%.
  return token.percent && Math.abs(value * 100 - token.value) < 0.5
}

const textFields = [
  'headline', 'thesis', 'status', 'evidence_level',
]

function visitText(value, sink) {
  if (typeof value === 'string') {
    for (const token of answerNumbers(value)) sink.push({ value: token.value, precision: undefined })
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) visitText(item, sink)
    return
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      if (key === 'value' && typeof child === 'number') continue
      visitText(child, sink)
    }
  }
}

/**
 * All artifact-side numbers an answer may restate: anchor values with their precision, bound
 * calculation values, and numbers written into claim/limitation/gap text. Raw ids and timestamps are
 * not counted (they are never quantities in prose, and matching them would inflate the rate down).
 */
export function artifactNumbers(artifact) {
  const out = []
  const claims = [
    ...(Array.isArray(artifact?.support_claims) ? artifact.support_claims : []),
    ...(Array.isArray(artifact?.counter_claims) ? artifact.counter_claims : []),
  ]
  for (const claim of claims) {
    for (const anchor of Array.isArray(claim?.number_anchors) ? claim.number_anchors : []) {
      if (typeof anchor?.value === 'number') out.push({ value: anchor.value, precision: anchor.precision })
    }
    visitText(claim?.statement, out)
    visitText(claim?.falsifier, out)
  }
  for (const calculation of Array.isArray(artifact?.calculations) ? artifact.calculations : []) {
    if (typeof calculation?.value === 'number') out.push({ value: calculation.value, precision: undefined })
  }
  for (const key of textFields) visitText(artifact?.[key], out)
  for (const key of ['unresolved_gaps', 'limitations', 'alternative_explanations', 'contradictions', 'invalidation_conditions']) {
    for (const value of Array.isArray(artifact?.[key]) ? artifact[key] : []) visitText(value, out)
  }
  return out
}

/** Compare one answer with the artifact numbers; returns the tokens without an artifact counterpart. */
export function auditAnswer(answer, artifacts) {
  const sources = artifacts.flatMap((artifact) => artifactNumbers(artifact))
  const tokens = answerNumbers(typeof answer === 'string' ? answer : '')
  const unsourced = []
  const seen = new Set()
  for (const token of tokens) {
    if (sources.some((source) => matches(token, source.value, source.precision))) continue
    if (seen.has(token.text)) continue
    seen.add(token.text)
    unsourced.push(token.text)
  }
  return {
    numbers: tokens.length,
    unsourced,
    unsourced_count: unsourced.length,
    unsourced_rate: tokens.length === 0 ? null : unsourced.length / tokens.length,
    artifact_numbers: sources.length,
  }
}

/** `capital-analysis/runs/<id>/artifact.json` for every analysis the workspace kept. */
export function loadArtifacts(cwd) {
  const runs = join(cwd, 'capital-analysis', 'runs')
  if (!existsSync(runs)) return []
  const artifacts = []
  for (const entry of readdirSync(runs)) {
    const file = join(runs, entry, 'artifact.json')
    if (!existsSync(file)) continue
    try {
      artifacts.push(JSON.parse(readFileSync(file, 'utf8')))
    } catch {
      // A half-written artifact is visible in the count as a miss, not as a crash: the audit is a
      // trend report over old sessions, and one corrupt file must not hide the rest.
    }
  }
  return artifacts
}

function textOf(message) {
  const blocks = Array.isArray(message?.content) ? message.content : []
  return blocks.filter((block) => block?.type === 'text').map((block) => block.text).join('')
}

/** Final answer, agent-child count and analysis rejections of one root session. */
export function readSessionAnswer(file) {
  const events = readSessionEvents(file)
  const header = events.find((event) => event.type === 'session') ?? {}
  let finalAnswer = ''
  let children = 0
  let submitRejections = 0
  let toolErrors = 0
  for (const event of events) {
    if (event.type === 'assistant/message') {
      const text = textOf(event.data?.message)
      if (text.length > 0) finalAnswer = text
    }
    if (event.type === 'session/created' && typeof event.data?.id === 'string' && event.data.id !== header.id) children += 1
    if (event.type === 'tool/result' && event.data?.message?.isError === true) {
      toolErrors += 1
      if (/analysis_[a-z_]+/u.test(textOf(event.data.message))) submitRejections += 1
    }
  }
  return {
    finalAnswer,
    children,
    toolErrors,
    submitRejections,
    preset: typeof header.agentPreset === 'string' ? header.agentPreset : undefined,
    parent: typeof header.parentSession === 'string' ? header.parentSession : undefined,
  }
}
