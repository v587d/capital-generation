import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as ipsEntry from '../lib/ips-entry.js'
import { registerIpsTools } from '../lib/ips/tools.js'
import { createIpsService } from '../ips/index.js'
import { CAPITAL_ROW_TOOLS } from './family-rows.mjs'
import { assertToolOutput, collectUndeclaredRequired } from './output-contract.mjs'
import { createFakeDomain, makeRandom, CORE_CATL, CHECK_REVENUE } from './ips-harness.mjs'

function fakeToolsCtx(services = {}) {
  const tools = []
  const map = new Map(Object.entries(services))
  const ctx = {
    get(name) {
      if (name === 'tools') {
        return { register(definition) { tools.push(definition); return () => {} } }
      }
      return map.get(name)
    },
    effect(callback) { const dispose = callback(); return () => { if (typeof dispose === 'function') dispose() } },
    logger: { info() {}, warn() {}, error() {} },
  }
  return { ctx, tools, map }
}

function service(services = {}) {
  const fake = createFakeDomain()
  let clock = 1_799_000_000_000
  const instance = createIpsService({
    openDomain: async () => fake.domain,
    now: () => { clock += 1; return clock },
    random: makeRandom(),
    ...services,
  })
  return { instance, fake }
}

const exec = (sessionId = 'ses-tool-1') => ({ signal: new AbortController().signal, agent: { session: { id: sessionId } } })

const JSON_SCHEMA_KEYS = new Set(['type', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'oneOf', 'description'])

function assertSupportedSchema(value, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  for (const key of Object.keys(value)) assert.ok(JSON_SCHEMA_KEYS.has(key), `${path} 使用了不支持的关键字 ${key}`)
  if (value.properties) for (const [key, child] of Object.entries(value.properties)) assertSupportedSchema(child, `${path}.properties.${key}`)
  if (value.items) assertSupportedSchema(value.items, `${path}.items`)
  if (Array.isArray(value.oneOf)) value.oneOf.forEach((child, index) => assertSupportedSchema(child, `${path}.oneOf[${index}]`))
}

test('四颗工具注册名与 family-rows 一致；root 参数是纯 jsonObject 且 additionalProperties:false', () => {
  const { ctx, tools } = fakeToolsCtx()
  ipsEntry.apply(ctx)
  const names = tools.map((definition) => definition.name).sort()
  assert.deepEqual(names, [...CAPITAL_ROW_TOOLS['@v587d/capital-generation/tools/ips']].sort())
  assert.equal(ipsEntry.inject.length, 1)
  assert.equal(ipsEntry.inject[0], 'tools')
  for (const definition of tools) {
    const params = definition.parameters
    assert.equal(params.type, 'object', `${definition.name} root type`)
    assert.equal(params.additionalProperties, false, `${definition.name} root additionalProperties`)
    assert.ok(params.properties && typeof params.properties === 'object', `${definition.name} root properties`)
    assert.ok(Array.isArray(params.required), `${definition.name} root required`)
    assert.equal(params.oneOf, undefined, `${definition.name} root must not use oneOf`)
    assert.equal(params.anyOf, undefined)
    assert.equal(params.allOf, undefined)
    assert.ok(definition.output?.schema)
    assert.deepEqual(collectUndeclaredRequired(definition.output.schema), [], `${definition.name} output required must be declared`)
    assertSupportedSchema(params, `${definition.name}.parameters`)
    assertSupportedSchema(definition.output.schema, `${definition.name}.output`)
  }
  const allNames = tools.map((definition) => definition.name)
  for (const forbidden of ['confirm_draft', 'accept_proposal', 'reject_proposal', 'delete_thesis', 'update_policy_clause', 'export_ips']) {
    assert.ok(!allNames.includes(forbidden), `工具面不应出现 ${forbidden}`)
  }
})

test('capitalIps 晚到也能读到；未挂载返回 ips_unavailable 而不是空数据', async () => {
  const { ctx, tools, map } = fakeToolsCtx()
  registerIpsTools(ctx)
  const getPolicy = tools.find((definition) => definition.name === 'get_investment_policy')
  const missing = await getPolicy.execute({ section: 'policy' }, exec())
  assert.equal(missing.ok, false)
  assert.equal(missing.code, 'ips_unavailable')
  assertToolOutput(getPolicy, missing)
  const { instance } = service()
  map.set('capitalIps', instance)
  const present = await getPolicy.execute({ section: 'policy' }, exec())
  assert.equal(present.ok, true)
  assert.equal(present.section, 'policy')
  assert.equal(present.version, 1)
  assert.equal(present.missing_clauses.length, 11)
  assertToolOutput(getPolicy, present)
  const draft = tools.find((definition) => definition.name === 'draft_investment_thesis')
  map.delete('capitalIps')
  const missingDraft = await draft.execute({ subject: { kind: 'theme', name: 'x' }, core: CORE_CATL }, exec())
  assert.equal(missingDraft.ok, false, '未挂载时失败与空数据分开')
  map.set('capitalIps', instance)
  const draftResult = await draft.execute({
    subject: { kind: 'instrument', thscode: '300750.SZ', name: '宁德时代' },
    core: CORE_CATL, checks: [CHECK_REVENUE],
  }, exec('ses-draft'))
  assert.equal(draftResult.ok, true, JSON.stringify(draftResult))
  assert.equal(draftResult.unconfirmed, true)
  assertToolOutput(draft, draftResult)
  const stored = (await instance.getThesis(draftResult.thesis_id)).thesis
  assert.equal(stored.origin.session_id, 'ses-draft', 'session_id 来自 exec.agent.session 而不是入参')
  // Input cannot set confirmed/anchors/lifecycle/status through the tool boundary.
  for (const forbidden of [{ confirmed: { version: 1, at: 1 } }, { anchors: { watchlist_code: '300750.SZ' } }, { lifecycle: 'archived' }, { status: { value: 'INTACT' } }]) {
    const res = await draft.execute({ thesis_id: draftResult.thesis_id, core: CORE_CATL, ...forbidden }, exec())
    assert.equal(res.ok, false)
    assert.equal(res.code, 'field_invalid')
    assertToolOutput(draft, res)
  }
})

test('get_investment_policy 四种 section 回包都满足 output.schema', async () => {
  const { ctx, tools, map } = fakeToolsCtx()
  registerIpsTools(ctx)
  const { instance } = service()
  map.set('capitalIps', instance)
  const tool = tools.find((definition) => definition.name === 'get_investment_policy')
  const policy = await tool.execute({ section: 'policy' }, exec())
  assertToolOutput(tool, policy)
  const draft = await instance.createOrReviseDraft({
    subject: { kind: 'instrument', thscode: '300750.SZ', name: '宁德时代' }, core: CORE_CATL, checks: [CHECK_REVENUE],
  }, { channel: 'tool', session_id: 's' })
  await instance.confirmDraft(draft.thesis_id, { base_version: draft.version }, { channel: 'route' })
  const theses = await tool.execute({ section: 'theses', limit: 5 }, exec())
  assert.equal(theses.ok, true)
  assert.equal(theses.theses.length, 1)
  assertToolOutput(tool, theses)
  const thesis = await tool.execute({ section: 'thesis', thesis_id: draft.thesis_id }, exec())
  assert.equal(thesis.ok, true)
  assert.equal(thesis.section, 'thesis')
  assert.ok(Array.isArray(thesis.checks))
  assert.ok(Array.isArray(thesis.timeline))
  assertToolOutput(tool, thesis)
  const byCode = await tool.execute({ section: 'thesis', thscode: '300750.SZ' }, exec())
  assert.equal(byCode.ok, true)
  assert.equal(byCode.thesis.id, draft.thesis_id)
  const pending = await tool.execute({ section: 'pending' }, exec())
  assert.equal(pending.ok, true)
  assertToolOutput(tool, pending)
  const badSection = await tool.execute({ section: 'nope' }, exec())
  assert.equal(badSection.ok, false)
  assertToolOutput(tool, badSection)
})

test('record_investment_observation：kpi outcome 与回包 schema；propose_policy_change 多余字段被拒', async () => {
  const { ctx, tools, map } = fakeToolsCtx()
  registerIpsTools(ctx)
  const { instance } = service()
  map.set('capitalIps', instance)
  const draft = await instance.createOrReviseDraft({
    subject: { kind: 'instrument', thscode: '300750.SZ', name: '宁德时代' }, core: CORE_CATL, checks: [CHECK_REVENUE],
  }, { channel: 'tool', session_id: 's' })
  await instance.confirmDraft(draft.thesis_id, { base_version: draft.version }, { channel: 'route' })
  const detail = await instance.getThesis(draft.thesis_id)
  const checkId = detail.checks[0].id
  const observe = tools.find((definition) => definition.name === 'record_investment_observation')
  const res = await observe.execute({
    thesis_id: draft.thesis_id,
    items: [{
      claim_type: 'observed_fact', kind: 'kpi_observation', check_id: checkId, claim: 'x', value: 42,
      as_of: Date.now(), source: { type: 'announcement', locator: 'ann-1' },
    }],
  }, exec())
  assert.equal(res.ok, true, JSON.stringify(res))
  assert.equal(res.results[0].outcome, 'within')
  assertToolOutput(observe, res)
  const fail = await observe.execute({
    thesis_id: draft.thesis_id,
    items: [{ claim_type: 'observed_fact', kind: 'fact', claim: 'no source', as_of: Date.now() }],
  }, exec())
  assert.equal(fail.ok, false)
  assertToolOutput(observe, fail)

  const propose = tools.find((definition) => definition.name === 'propose_policy_change')
  const extra = await propose.execute({
    type: 'update_policy', clause: 'objective', op: 'set', value: { kind: 'growth', note: null },
    base_clause_hash: 'x', rationale: 'x', unknown_field: 'nope',
  }, exec())
  assert.equal(extra.ok, false)
  assert.equal(extra.code, 'field_invalid')
  assertToolOutput(propose, extra)

  const policy = await instance.getPolicy()
  const ok = await propose.execute({
    type: 'update_policy', clause: 'objective', op: 'set', value: { kind: 'growth', note: null },
    base_clause_hash: policy.clause_hashes.objective, rationale: '与你的目标一致',
  }, exec('ses-propose'))
  assert.equal(ok.ok, true, JSON.stringify(ok))
  assert.equal(ok.status, 'pending')
  assert.equal(ok.requires_user_confirmation, true)
  assert.match(ok.message, /待确认/)
  assert.deepEqual(Object.keys(ok).sort(), [
    'diff', 'message', 'ok', 'proposal_id', 'requires_user_confirmation', 'status',
  ])
  assertToolOutput(propose, ok)
  const stored = (await instance.getPolicy()).policy
  assert.equal(stored.objective, null, '提案绝不直接应用')
  // Status gate failure output matches schema. Use the live version so the gate, not a stale
  // fingerprint, is what rejects the proposal.
  const current = await instance.getThesis(draft.thesis_id)
  const strengthen = await propose.execute({
    type: 'set_status', target_id: draft.thesis_id, base_version: current.thesis.version, value: 'BROKEN',
    rationale: '直接受损', evidence_ids: [res.results[0].evidence_id],
  }, exec())
  assert.equal(strengthen.ok, false)
  assert.equal(strengthen.code, 'status_gate_failed')
  assert.ok(strengthen.details)
  assertToolOutput(propose, strengthen)
})

test('get_investment_policy：thscode 走 service.thesisBySymbol，第 110 张卡也能查到', async () => {
  const { ctx, tools, map } = fakeToolsCtx()
  registerIpsTools(ctx)
  const theses = Array.from({ length: 120 }, (_, index) => ({
    id: `th_${index}`, subject: { kind: 'instrument', thscode: `${100000 + index}.SZ`, name: `股票${index}` },
  }))
  let listCalls = 0
  const fake = {
    async getPolicy() { return { ok: true, as_of_date: '2026-12-16', policy: {}, clause_hashes: {}, missing_clauses: [], filled_count: 0, version: 1 } },
    async overview() { return { ok: true, as_of_date: '2026-12-16' } },
    async listTheses() { listCalls += 1; return { ok: true, items: theses.slice(0, 100), total: 120, next_cursor: null } },
    async getThesis(id) {
      const hit = theses.find((entry) => entry.id === id)
      return hit === undefined
        ? { ok: false, code: 'not_found' }
        : { ok: true, as_of_date: '2026-12-16', thesis: hit, checks: [], timeline: [], pending_proposals: [], completeness: {} }
    },
    async thesisBySymbol(thscode) {
      const hit = theses.find((entry) => entry.subject.thscode === thscode)
      return hit === undefined
        ? { ok: false, code: 'not_found', message: '没有找到该标的的投资逻辑' }
        : this.getThesis(hit.id)
    },
  }
  map.set('capitalIps', fake)
  const tool = tools.find((definition) => definition.name === 'get_investment_policy')
  const found = await tool.execute({ section: 'thesis', thscode: '100110.SZ' }, exec())
  assert.equal(found.ok, true, JSON.stringify(found))
  assert.equal(found.thesis.id, 'th_110')
  assert.equal(listCalls, 0, '不能再靠 listTheses 的 100 条上限遍历')
  assertToolOutput(tool, found)
  const missing = await tool.execute({ section: 'thesis', thscode: '999999.SZ' }, exec())
  assert.equal(missing.ok, false)
  assert.equal(missing.code, 'not_found')
  assertToolOutput(tool, missing)
})

test('写工具缺少 exec.agent.session 时响亮失败，不静默用空 session_id', async () => {
  const { ctx, tools, map } = fakeToolsCtx()
  registerIpsTools(ctx)
  const { instance } = service()
  map.set('capitalIps', instance)
  const badExec = { signal: new AbortController().signal }
  const draft = tools.find((definition) => definition.name === 'draft_investment_thesis')
  await assert.rejects(
    draft.execute({ subject: { kind: 'theme', name: 'x' }, core: CORE_CATL }, badExec),
    (error) => /session_unavailable|session was not provided/.test(`${error?.code ?? ''} ${error?.message ?? error}`),
  )
  const observe = tools.find((definition) => definition.name === 'record_investment_observation')
  await assert.rejects(
    observe.execute({ thesis_id: 'th_missing', items: [] }, badExec),
    (error) => /session_unavailable|session was not provided/.test(`${error?.code ?? ''} ${error?.message ?? error}`),
  )
  const propose = tools.find((definition) => definition.name === 'propose_policy_change')
  await assert.rejects(
    propose.execute({ type: 'update_policy', clause: 'objective', op: 'set', value: null, rationale: 'x' }, badExec),
    (error) => /session_unavailable|session was not provided/.test(`${error?.code ?? ''} ${error?.message ?? error}`),
  )
})
