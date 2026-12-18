import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createIpsRouteHandler, createIpsService, ROUTE_PATH } from '../ips/index.js'
import { CHECK_REVENUE, CORE_CATL, POLICY_ALL, createFakeDomain, httpFixture, makeRandom } from './ips-harness.mjs'

function harness(options = {}) {
  const fake = createFakeDomain()
  let clock = 1_799_000_000_000
  const service = createIpsService({
    openDomain: options.openDomain ?? (async () => fake.domain),
    now: () => { clock += 1; return clock },
    random: makeRandom(),
    ...(options.service ?? {}),
  })
  const handler = createIpsRouteHandler(service, { logger: options.logger })
  return { fake, service, handler, now: () => clock }
}

async function call(handler, input) {
  const { req, res } = httpFixture(input)
  await handler(req, res)
  return res
}

async function fillPolicy(handler, service) {
  for (const [clause, value] of Object.entries(POLICY_ALL)) {
    const current = await service.getPolicy()
    const res = await call(handler, {
      method: 'POST', url: `${ROUTE_PATH}/policy/edit`,
      body: { clause, value, base_clause_hash: current.clause_hashes[clause] },
    })
    assert.equal(res.statusCode, 200, `${clause}: ${res.body}`)
  }
}

test('只允许 GET/POST；未知路径 404；no-store JSON；前缀外路径不认领', async () => {
  const { handler } = harness()
  for (const method of ['PUT', 'DELETE', 'PATCH']) {
    const res = await call(handler, { method, url: `${ROUTE_PATH}/overview`, body: {} })
    assert.equal(res.statusCode, 405)
    assert.equal(res.json().code, 'method_not_allowed')
  }
  const unknown = await call(handler, { method: 'GET', url: `${ROUTE_PATH}/nope` })
  assert.equal(unknown.statusCode, 404)
  assert.equal(unknown.json().code, 'not_found')
  const outside = await call(handler, { method: 'GET', url: '/capital-ipsx/overview' })
  assert.equal(outside.statusCode, 404)
  const overview = await call(handler, { method: 'GET', url: `${ROUTE_PATH}/overview` })
  assert.equal(overview.statusCode, 200)
  assert.equal(overview.headers['cache-control'], 'no-store')
  assert.match(overview.headers['content-type'], /application\/json/)
  assert.equal(overview.json().ok, true)
  assert.equal(overview.json().missing_clauses.length, 11)
})

test('JSON body：非法 JSON / 数组 / 超过 64KB 都是 400，不进入业务', async () => {
  const { handler } = harness()
  const broken = await call(handler, { method: 'POST', url: `${ROUTE_PATH}/policy/edit`, body: '{ not json' })
  assert.equal(broken.statusCode, 400)
  assert.equal(broken.json().code, 'invalid_query')
  const array = await call(handler, { method: 'POST', url: `${ROUTE_PATH}/policy/edit`, body: '[]' })
  assert.equal(array.statusCode, 400)
  const huge = await call(handler, {
    method: 'POST', url: `${ROUTE_PATH}/policy/edit`,
    headers: { 'content-length': String(70_000) },
    body: { clause: 'objective', value: null, base_clause_hash: 'x', pad: 'x'.repeat(70_000) },
  })
  assert.equal(huge.statusCode, 400)
  assert.equal(huge.json().code, 'invalid_query')
  // Chunked body over the cap also rejected.
  const big = await call(handler, {
    method: 'POST', url: `${ROUTE_PATH}/policy/edit`,
    body: { clause: 'objective', value: null, base_clause_hash: 'x', pad: 'x'.repeat(70_000) },
  })
  assert.equal(big.statusCode, 400)
  assert.equal(big.json().code, 'invalid_query')
})

test('政策书编辑：成功、clause_changed 409 带 current_value/current_clause_hash、no_change、时区无关版本+1', async () => {
  const { handler, service } = harness()
  const view = await service.getPolicy()
  const ok = await call(handler, {
    method: 'POST', url: `${ROUTE_PATH}/policy/edit`,
    body: { clause: 'objective', value: { kind: 'steady_growth', note: null }, base_clause_hash: view.clause_hashes.objective },
  })
  assert.equal(ok.statusCode, 200)
  assert.equal(ok.json().version, 2)
  assert.equal(ok.json().policy.objective.kind, 'steady_growth')
  assert.equal(typeof ok.json().clause_hash, 'string')
  assert.ok(ok.json().revision)
  const stale = await call(handler, {
    method: 'POST', url: `${ROUTE_PATH}/policy/edit`,
    body: { clause: 'objective', value: { kind: 'growth', note: null }, base_clause_hash: view.clause_hashes.objective },
  })
  assert.equal(stale.statusCode, 409)
  assert.equal(stale.json().code, 'clause_changed')
  assert.deepEqual(stale.json().current_value, { kind: 'steady_growth', note: null })
  assert.equal(stale.json().current_clause_hash, ok.json().clause_hash)
  const unchanged = await call(handler, {
    method: 'POST', url: `${ROUTE_PATH}/policy/edit`,
    body: { clause: 'objective', value: { kind: 'steady_growth', note: null }, base_clause_hash: ok.json().clause_hash },
  })
  assert.equal(unchanged.statusCode, 409)
  assert.equal(unchanged.json().code, 'no_change')
  const revisions = await call(handler, { method: 'GET', url: `${ROUTE_PATH}/policy/revisions?limit=5` })
  assert.equal(revisions.statusCode, 200)
  assert.equal(revisions.json().items[0].action, 'edit')
  const cleared = await call(handler, { method: 'POST', url: `${ROUTE_PATH}/policy/revisions/clear`, body: { confirm: true } })
  assert.equal(cleared.statusCode, 200)
  assert.equal(cleared.json().deleted, 1)
  const after = await call(handler, { method: 'GET', url: `${ROUTE_PATH}/policy/revisions?limit=5` })
  assert.equal(after.json().total, 0)
  assert.equal(after.json().items.length, 0)
})

test('完整用户流程走 HTTP：建议、草案确认、状态门、指标/证据/决策、时间线、导出、遗忘', async () => {
  const { handler, service, fake } = harness()
  await fillPolicy(handler, service)
  const view = await service.getPolicy()
  const prop = await service.createProposal({
    type: 'update_policy', clause: 'review_cadence', op: 'set', value: 'monthly',
    base_clause_hash: view.clause_hashes.review_cadence, rationale: '改成月度',
  }, { channel: 'tool', session_id: 'ses-1' })
  assert.equal(prop.ok, true)
  const pendingList = await call(handler, { method: 'GET', url: `${ROUTE_PATH}/proposals?status=pending` })
  assert.equal(pendingList.statusCode, 200)
  assert.equal(pendingList.json().items.length, 1)
  assert.equal(pendingList.json().items[0].conflict, false)
  const resolved = await call(handler, {
    method: 'POST', url: `${ROUTE_PATH}/proposals/${prop.proposal_id}/resolve`, body: { decision: 'accepted' },
  })
  assert.equal(resolved.statusCode, 200)
  assert.equal(resolved.json().policy.review_cadence, 'monthly')

  const createDraft = await service.createOrReviseDraft({
    subject: { kind: 'instrument', thscode: '300750.SZ', name: '宁德时代' },
    core: CORE_CATL, checks: [CHECK_REVENUE],
  }, { channel: 'tool', session_id: 'ses-1' })
  assert.equal(createDraft.ok, true)
  const detail0 = await call(handler, { method: 'GET', url: `${ROUTE_PATH}/theses/${createDraft.thesis_id}` })
  assert.equal(detail0.statusCode, 200)
  assert.equal(detail0.json().thesis.confirmed, null)
  const confirm = await call(handler, {
    method: 'POST', url: `${ROUTE_PATH}/theses/${createDraft.thesis_id}/confirm`,
    body: { base_version: createDraft.version },
  })
  assert.equal(confirm.statusCode, 200)
  assert.ok(confirm.json().thesis.confirmed)
  const v = confirm.json().version

  const badStatus = await call(handler, {
    method: 'POST', url: `${ROUTE_PATH}/theses/${createDraft.thesis_id}/status`,
    body: { value: 'INTACT', rationale: '直接标完好' },
  })
  assert.equal(badStatus.statusCode, 409)
  assert.equal(badStatus.json().code, 'status_gate_failed')
  assert.match(badStatus.json().message, /出货增速/)
  const weak = await call(handler, {
    method: 'POST', url: `${ROUTE_PATH}/theses/${createDraft.thesis_id}/status`,
    body: { value: 'WEAKENED', rationale: '先观察' },
  })
  assert.equal(weak.statusCode, 200)
  assert.equal(weak.json().thesis.status.value, 'WEAKENED')

  const check = await call(handler, { method: 'POST', url: `${ROUTE_PATH}/checks`, body: { thesis_id: createDraft.thesis_id, ...CHECK_REVENUE, statement: '毛利率', kpi: { name: '毛利率', unit: '%' }, threshold: { op: '>=', value: 15 } } })
  assert.equal(check.statusCode, 200, check.body)
  const checkId = check.json().check_id
  const checkVersion = check.json().version
  const patch = await call(handler, {
    method: 'POST', url: `${ROUTE_PATH}/checks/${checkId}`,
    body: { patch: { cadence_days: 60 }, base_version: checkVersion },
  })
  assert.equal(patch.statusCode, 200)
  const stalePatch = await call(handler, {
    method: 'POST', url: `${ROUTE_PATH}/checks/${checkId}`,
    body: { patch: { cadence_days: 30 }, base_version: checkVersion },
  })
  assert.equal(stalePatch.statusCode, 409)
  assert.equal(stalePatch.json().code, 'version_conflict')
  const retired = await call(handler, { method: 'POST', url: `${ROUTE_PATH}/checks/${checkId}/retire`, body: {} })
  assert.equal(retired.statusCode, 200)
  assert.equal(retired.json().check.active, false)

  const ev = await call(handler, {
    method: 'POST', url: `${ROUTE_PATH}/evidence`,
    body: { thesis_id: createDraft.thesis_id, claim: '出货环比下滑', stance: 'weakens', url: 'https://example.com/n' },
  })
  assert.equal(ev.statusCode, 200)
  const corrected = await call(handler, {
    method: 'POST', url: `${ROUTE_PATH}/evidence/${ev.json().evidence_id}/correct`, body: { claim: '更正后' },
  })
  assert.equal(corrected.statusCode, 200)
  const decision = await call(handler, {
    method: 'POST', url: `${ROUTE_PATH}/decisions`,
    body: { thesis_id: createDraft.thesis_id, kind: 'decision', title: '先等数据', body: '等 1 月数据' },
  })
  assert.equal(decision.statusCode, 200)
  const editDecision = await call(handler, {
    method: 'POST', url: `${ROUTE_PATH}/decisions/${decision.json().decision_id}`, body: { body: '等 1 月销量数据' },
  })
  assert.equal(editDecision.statusCode, 200)
  const timeline = await call(handler, { method: 'GET', url: `${ROUTE_PATH}/theses/${createDraft.thesis_id}/timeline?limit=2` })
  assert.equal(timeline.statusCode, 200)
  assert.equal(timeline.json().items.length, 2)
  const evidencePage = await call(handler, { method: 'GET', url: `${ROUTE_PATH}/theses/${createDraft.thesis_id}/evidence?limit=1` })
  assert.equal(evidencePage.statusCode, 200)
  // Export routes.
  const markdown = await call(handler, { method: 'GET', url: `${ROUTE_PATH}/export?format=markdown` })
  assert.equal(markdown.statusCode, 200)
  assert.match(markdown.json().content, /# 投资纪律/)
  assert.match(markdown.json().filename, /^investment-policy-statement-v/)
  const jsonExport = await call(handler, { method: 'GET', url: `${ROUTE_PATH}/export?format=json` })
  assert.equal(jsonExport.statusCode, 200)
  assert.equal(jsonExport.json().schema_version, 1)
  assert.equal(jsonExport.json().ok, undefined, '完整备份是裸 JSON 对象')
  assert.equal((await call(handler, { method: 'GET', url: `${ROUTE_PATH}/export?format=xml` })).statusCode, 400)

  // Forget requires confirm:true; preview counts match cascade.
  const preview = await call(handler, { method: 'GET', url: `${ROUTE_PATH}/forget-preview?thesis_id=${createDraft.thesis_id}` })
  assert.equal(preview.statusCode, 200)
  const noConfirm = await call(handler, {
    method: 'POST', url: `${ROUTE_PATH}/forget`, body: { target_type: 'thesis', target_id: createDraft.thesis_id },
  })
  assert.equal(noConfirm.statusCode, 400)
  const forgotten = await call(handler, {
    method: 'POST', url: `${ROUTE_PATH}/forget`, body: { target_type: 'thesis', target_id: createDraft.thesis_id, confirm: true },
  })
  assert.equal(forgotten.statusCode, 200)
  assert.equal(forgotten.json().deleted.evidence, preview.json().evidence)
  const missing = await call(handler, { method: 'GET', url: `${ROUTE_PATH}/theses/${createDraft.thesis_id}` })
  assert.equal(missing.statusCode, 404)
  assert.equal(missing.json().code, 'not_found')
})

test('错误码映射齐全，存储失败 503 与空政策书区分', async () => {
  const codes = [
    ['invalid_query', 400], ['field_invalid', 400], ['forbidden', 403], ['not_found', 404],
    ['no_change', 409], ['thesis_archived', 409], ['thesis_exists', 409], ['clause_changed', 409],
    ['version_conflict', 409], ['status_gate_failed', 409], ['duplicate', 409], ['memory_full', 409],
    ['evidence_limit', 409], ['draft_limit', 409], ['watchlist_unavailable', 503],
    ['ips_unavailable', 503], ['store_unavailable', 503], ['list_full', 409], ['rate_limited', 429],
  ]
  for (const [code, status] of codes) {
    const handler = createIpsRouteHandler({ overview: async () => ({ ok: false, code, message: code }) })
    const res = await call(handler, { method: 'GET', url: `${ROUTE_PATH}/overview` })
    assert.equal(res.statusCode, status, `${code} status`)
    assert.equal(res.json().code, code)
  }
  const broken = harness({ openDomain: async () => { throw Object.assign(new Error('backend missing'), { code: 'backend-missing' }) } })
  const res = await call(broken.handler, { method: 'GET', url: `${ROUTE_PATH}/overview` })
  assert.equal(res.statusCode, 503)
  assert.equal(res.json().code, 'store_unavailable')
  assert.equal(res.json().policy, undefined, '失败不渲染成空政策书')
  assert.match(res.json().cause, /backend-missing/)
})

test('自选路口：POST /theses/:id/watch 透传自选股错误码与原消息', async () => {
  const fake = createFakeDomain()
  let clock = 1_799_000_000_000
  const watchlist = {
    async add() { return { ok: false, code: 'list_full', message: '自选股最多 30 条，先删一条再加', limit: 30 } },
    async list() { return { ok: true, items: [] } },
  }
  const service = createIpsService({
    openDomain: async () => fake.domain,
    now: () => { clock += 1; return clock },
    random: makeRandom(),
    watchlist,
  })
  const handler = createIpsRouteHandler(service)
  const draft = await service.createOrReviseDraft({
    subject: { kind: 'instrument', thscode: '300750.SZ', name: '宁德时代' }, core: CORE_CATL,
  }, { channel: 'tool', session_id: 's' })
  const confirm = await service.confirmDraft(draft.thesis_id, { base_version: draft.version }, { channel: 'route' })
  const res = await call(handler, { method: 'POST', url: `${ROUTE_PATH}/theses/${draft.thesis_id}/watch`, body: {} })
  assert.equal(res.statusCode, 409)
  assert.equal(res.json().code, 'list_full')
  assert.match(res.json().message, /自选股最多 30 条/)
  void confirm
})
