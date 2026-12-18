import { test } from 'node:test'
import assert from 'node:assert/strict'
import { policyPromptBlock, POLICY_PROMPT_LIMIT, POLICY_PROMPT_TITLE, POLICY_EXECUTION_LINE } from '../automation/policy-context.js'
import { buildRunPrompt } from '../automation/runner.js'
import { BUILTIN_DEFINITIONS } from '../automation/builtins.js'
import { createTodoWatchService, parseWatchOutput } from '../automation/watch.js'
import { createAutomationStore } from '../automation/store.js'
import { createBoardService } from '../automation/board.js'
import { tradingCalendar } from '../automation/calendar.js'
import { createFakeDomain } from './automation-harness.mjs'
import { ipsLoader } from '../automation/index.js'
import { createIpsService } from '../ips/index.js'
import { createFakeDomain as createIpsDomain, makeRandom, CORE_CATL } from './ips-harness.mjs'

const NOW = Date.parse('2026-12-16T02:00:00Z')
const POLICY = {
  objective: { kind: 'steady_growth', note: null },
  horizon: { bucket: '3_5y', note: null },
  liquidity: { kind: 'within_1_3y', note: '购房' },
  max_drawdown_pct: 20,
  exclusions: [{ id: 'ex1', kind: 'industry', value: '地产链', reason: '能力圈外' }],
  allowed_markets: null,
  concentration: { max_single_pct: 25, max_industry_pct: 40 },
  other_constraints: [{ id: 'oc1', text: '不追涨停' }],
  investment_styles: ['steady_growth'],
  capability_circle: [{ id: 'cc1', text: '制造业' }],
  review_cadence: 'weekly',
}
const THESIS = {
  thesis_id: 'th_1', subject: { kind: 'instrument', thscode: '300750.SZ', name: '宁德时代' },
  status: { value: 'WEAKENED', label: '承压' }, status_drift: false,
  core: { one_liner: '储能出海带来第二增长曲线', next_review_date: '2026-12-20' },
  checks: [{ id: 'ck1', statement: '出货增速', threshold_text: '≥ 40%', freshness: 'stale', kpi: { unit: '%' }, last_observation: { value: 42, as_of: NOW - 40 * 86_400_000 }, retired_at: undefined }],
  open_questions: [{ id: 'ev1', claim: '海外订单能见度如何？', as_of: NOW }],
}

test('policyPromptBlock：标题/执行要求固定，缺项写未填写，未填范围不默认全市场', () => {
  const block = policyPromptBlock({ policy: POLICY, theses: [THESIS] }, { sourceBuiltinId: 'morning-brief', category: 'news' }, NOW, 'Asia/Shanghai')
  assert.ok(block)
  assert.ok(block.startsWith(POLICY_PROMPT_TITLE))
  assert.ok(block.includes(POLICY_EXECUTION_LINE))
  assert.match(block, /投资目标：稳健增值/)
  assert.match(block, /可关注范围：未填写/)
  assert.match(block, /排除范围：地产链（理由：能力圈外）/)
  assert.match(block, /不追涨停/)
  assert.match(block, /宁德时代（300750\.SZ）/)
  assert.match(block, /核心观点：储能出海带来第二增长曲线/)
  assert.ok(block.length <= POLICY_PROMPT_LIMIT)
  // Missing context fails open silently.
  assert.equal(policyPromptBlock(undefined, {}, NOW), undefined)
  assert.equal(policyPromptBlock({}, {}, NOW), undefined)
})

test('policyPromptBlock：任务映射区分周检/组合/选题/机会雷达', () => {
  const noDue = { ...THESIS, checks: [{ ...THESIS.checks[0], freshness: 'fresh' }], core: { ...THESIS.core, next_review_date: '2027-02-01' } }
  const weeklyEmpty = policyPromptBlock({ policy: POLICY, theses: [noDue] }, { sourceBuiltinId: 'watchlist-weekly' }, NOW, 'Asia/Shanghai')
  assert.ok(weeklyEmpty.includes('复核频率：每周一次'))
  assert.ok(!weeklyEmpty.includes('宁德时代'), '周检不展开未到期且无变化的逻辑')
  const weeklyDue = policyPromptBlock({ policy: POLICY, theses: [THESIS] }, { sourceBuiltinId: 'watchlist-weekly' }, NOW, 'Asia/Shanghai')
  assert.match(weeklyDue, /宁德时代/)
  assert.match(weeklyDue, /数据过期/)
  const portfolio = policyPromptBlock({ policy: POLICY, theses: [THESIS] }, { id: 'portfolio-weekly', category: 'portfolio' }, NOW, 'Asia/Shanghai')
  assert.match(portfolio, /最大可接受回撤：20%/)
  assert.match(portfolio, /集中度约束：单只 ≤ 25%；单一行业 ≤ 40%/)
  assert.match(portfolio, /跟踪中投资逻辑状态/)
  const research = policyPromptBlock({ policy: POLICY, theses: [THESIS] }, { sourceBuiltinId: 'research-topics' }, NOW, 'Asia/Shanghai')
  assert.match(research, /待查：海外订单能见度如何？/)
  const other = policyPromptBlock({ policy: POLICY, theses: [THESIS] }, { sourceBuiltinId: 'some-custom', category: 'research' }, NOW, 'Asia/Shanghai')
  assert.match(other, /跟踪中投资逻辑索引/)
  assert.match(other, /宁德时代（300750\.SZ）｜承压｜/)
})

test('policyPromptBlock：总量 ≤6000 字符且超限显式省略，不静默截断', () => {
  const manys = Array.from({ length: 120 }, (_, index) => ({
    ...THESIS, thesis_id: `th_${index}`, subject: { kind: 'theme', name: `主题 ${index}` }, anchored: true,
  }))
  const block = policyPromptBlock({ policy: POLICY, theses: manys }, { sourceBuiltinId: 'morning-brief' }, NOW, 'Asia/Shanghai')
  assert.ok(block.length <= POLICY_PROMPT_LIMIT, `${block.length}`)
  assert.match(block, /已省略 \d+ 条，可用投资政策书读取工具查看/)
  assert.ok(block.includes(POLICY_EXECUTION_LINE))
})

test('policyPromptBlock：政策条款本身超预算时显式省略，不静默截断', () => {
  const exclusions = Array.from({ length: 30 }, (_, index) => ({
    id: `ex_${index}`, kind: 'theme', value: `被排除的主题${index}`.repeat(12), reason: '不在能力圈内'.repeat(10),
  }))
  const otherConstraints = Array.from({ length: 20 }, (_, index) => ({
    id: `oc_${index}`, text: `长期不碰的个人约束第${index}条`.repeat(10),
  }))
  const block = policyPromptBlock({
    policy: { ...POLICY, exclusions, other_constraints: otherConstraints }, theses: [],
  }, { sourceBuiltinId: 'morning-brief' }, NOW, 'Asia/Shanghai')
  assert.ok(block.length <= POLICY_PROMPT_LIMIT, `${block.length}`)
  assert.match(block, /已省略 \d+ 项政策条款，可用投资政策书读取工具查看/)
  assert.ok(block.includes(POLICY_EXECUTION_LINE))
})

test('policyPromptBlock：真实 automationContext 回包的已锚定逻辑进入默认任务摘要（无到期指标也要出现）', async () => {
  const fake = createIpsDomain()
  const watchlist = {
    async add({ thscode }) { return { ok: true, item: { thscode } } },
    async list() { return { ok: true, items: [{ thscode: '300750.SZ', holding: { weight_pct: 20 } }] } },
  }
  const ips = createIpsService({
    openDomain: async () => fake.domain,
    now: () => NOW - 1000,
    random: makeRandom(),
    getWatchlist: () => watchlist,
  })
  const core = {
    one_liner: '储能出海带来第二增长曲线', assumptions: [], catalysts: [],
    invalidation_triggers: [{ id: 'it1', text: '海外出货连续下滑' }], next_review_date: '2027-12-20',
  }
  const draft = await ips.createOrReviseDraft({
    subject: { kind: 'instrument', thscode: '300750.SZ', name: '宁德时代' }, core, checks: [],
  }, { channel: 'tool', session_id: 'ses-policy' })
  assert.equal(draft.ok, true, JSON.stringify(draft))
  const confirmed = await ips.confirmDraft(draft.thesis_id, { base_version: draft.version }, { channel: 'route' })
  assert.equal(confirmed.ok, true, JSON.stringify(confirmed))
  const added = await ips.addToWatchlist(draft.thesis_id, { channel: 'route' })
  assert.equal(added.ok, true, JSON.stringify(added))
  const context = await ips.automationContext({ taskId: 'morning-brief', category: 'news' })
  assert.equal(context.ok, true)
  const item = context.theses[0]
  assert.equal(item.anchors.watchlist_code, '300750.SZ')
  assert.equal(item.anchored, true)
  assert.equal(item.held, true)
  const block = policyPromptBlock(context, { sourceBuiltinId: 'morning-brief', category: 'news' }, NOW, 'Asia/Shanghai')
  assert.match(block, /与自选股\/持仓相关的跟踪中投资逻辑（1 条）/)

  const daily = policyPromptBlock(context, { sourceBuiltinId: 'daily-review', category: 'review' }, NOW, 'Asia/Shanghai')
  assert.match(daily, /宁德时代/)

  const detached = policyPromptBlock({
    ...context,
    theses: [{ ...item, anchors: {}, watchlist: { ...item.watchlist, in_watchlist: false, anchored: false }, anchored: false, held: false }],
  }, { sourceBuiltinId: 'morning-brief' }, NOW, 'Asia/Shanghai')
  assert.ok(!detached.includes('宁德时代'), '未锚定且无到期的逻辑不进默认摘要')
})

test('buildRunPrompt：有政策书快照时才附加政策书摘要段，无快照不改变原 prompt', () => {
  const task = {
    id: 'bt_task', title: '早间资讯', category: 'news', instruction: '只做盘前消息面。',
    limits: { runTimeoutMinutes: 60, idleTimeoutMinutes: 5, maxSteps: 100, maxToolCalls: 100 },
    trigger: { timezone: 'Asia/Shanghai' },
  }
  const run = { id: 'run_1', occurrenceKey: 'p:t:v:1' }
  const without = buildRunPrompt({ task, run, trigger: 'manual', profileName: 'p', now: NOW })
  assert.ok(!without.includes(POLICY_PROMPT_TITLE))
  const withPolicy = buildRunPrompt({
    task, run, trigger: 'manual', profileName: 'p', now: NOW,
    policyContext: { policy: POLICY, theses: [THESIS] },
  })
  assert.ok(withPolicy.includes(POLICY_PROMPT_TITLE))
  assert.ok(withPolicy.includes(POLICY_EXECUTION_LINE))
  assert.ok(withPolicy.length > without.length)
})

test('内置模板升级：版本递增且不点名工具/角色名；模板文字按投资政策书协议表述', () => {
  const changed = ['us-close', 'pre-open-filings', 'morning-brief', 'midday-snapshot', 'post-close-filings', 'daily-review', 'us-premarket', 'portfolio-weekly', 'watchlist-weekly', 'research-topics', 'earnings-tracker', 'portfolio-risk-monthly', 'todo-verifier-close']
  for (const id of changed) {
    const definition = BUILTIN_DEFINITIONS.find((entry) => entry.id === id)
    assert.ok(definition, id)
    assert.ok(definition.version >= 3, `${id} version should be bumped`)
    assert.doesNotMatch(definition.defaults.instruction, /get_investment_policy|draft_investment_thesis|record_investment_observation|propose_policy_change|get_watchlist|data_collector|data_junior/)
  }
  const weekly = BUILTIN_DEFINITIONS.find((entry) => entry.id === 'watchlist-weekly')
  assert.equal(weekly.defaults.title, '逻辑周检')
  assert.match(weekly.defaults.instruction, /投资政策书/)
  assert.match(weekly.defaults.instruction, /验证指标/)
  assert.match(weekly.defaults.instruction, /待确认建议/)
  const portfolio = BUILTIN_DEFINITIONS.find((entry) => entry.id === 'portfolio-weekly')
  assert.match(portfolio.defaults.instruction, /未填写/)
  assert.match(portfolio.defaults.instruction, /不假设/)
})

function fakeIps(calls = []) {
  return {
    async dueChecksForVerification({ limit, now }) {
      calls.push({ method: 'dueChecksForVerification', limit, now })
      return {
        ok: true,
        items: [{
          id: 'ips:ck_1', check_id: 'ck_1', statement: '出货增速', detail: '≥ 40%；最近 35%',
          symbol: '300750.SZ', due_date: '2026-12-15', freshness: 'stale',
        }],
      }
    },
    async applyCheckVerification(result, actor) {
      calls.push({ method: 'applyCheckVerification', result, actor })
      if (result.verdict === 'triggered' && typeof result.value === 'number') {
        return { ok: true, status: 'observed', outcome: 'breached', proposal_id: 'pr_auto', evidence_id: 'ev_1' }
      }
      if (result.verdict === 'insufficient' || typeof result.value !== 'number') {
        return { ok: true, status: 'insufficient' }
      }
      return { ok: true, status: 'observed', outcome: 'within', evidence_id: 'ev_2' }
    },
  }
}

async function makeWatchSetup(ips) {
  const fake = createFakeDomain()
  const store = createAutomationStore({ openDomain: async () => fake.domain, profile: { name: 'web' }, now: () => NOW, calendar: tradingCalendar })
  const board = createBoardService({
    store,
    scheduler: { status: () => ({ state: 'active', calendar: { available: true, coverageDays: 420 } }), displayNext: () => undefined },
    now: () => NOW,
  })
  const watches = createTodoWatchService({
    store, board, now: () => NOW, getSettings: () => ({ inAppNotifications: true }), ips,
  })
  const verifier = (await store.listTasks()).find((task) => task.sourceBuiltinId === 'todo-verifier-close')
  return { store, watches, verifier, fake }
}

test('watch：ips: 记忆指标候选优先于 TODO 候选并进入 prompt；hasCandidates 只看两类候选', async () => {
  const calls = []
  const ips = fakeIps(calls)
  const { watches, verifier } = await makeWatchSetup(ips)
  assert.equal(await watches.hasCandidates(verifier), true, 'only memory checks still means candidates exist')
  const context = await watches.promptContextFor(verifier)
  assert.equal(context.empty, false)
  const candidate = context.candidates.find((entry) => entry.id === 'ips:ck_1')
  assert.ok(candidate)
  assert.equal(candidate.title, '出货增速')
  assert.equal(candidate.symbol, '300750.SZ')
  assert.equal(candidate.kind, 'verify')
  assert.equal(candidate.source, 'ips')
  assert.equal(candidate.dueAt, '2026-12-15')
  assert.match(context.text, /ips: 开头/)
  assert.equal(calls[0].method, 'dueChecksForVerification')
})

test('watch：ips 核验结果回写 applyCheckVerification，带 value/asOf，缺失按 insufficient 并计入 needsHuman，不写 todo_watches', async () => {
  const calls = []
  const ips = fakeIps(calls)
  const { watches, verifier, store } = await makeWatchSetup(ips)
  const run = { id: 'run_v1', sessionId: 'ses_v1', status: 'succeeded', verificationTodoIds: ['ips:ck_1'] }
  const answer = `\`\`\`json\n${JSON.stringify({
    results: [{ id: 'ips:ck_1', verdict: 'triggered', confidence: 'high', evidence: '出货增速 35%', source: '公司公告', value: 35, asOf: '2026-12-15' }],
  })}\n\`\`\``
  const summary = await watches.onFinalAnswer({ run, task: verifier, text: answer, toolText: '出货增速 35% 公司公告' })
  assert.equal(calls.filter((call) => call.method === 'applyCheckVerification').length, 1)
  const call = calls.find((entry) => entry.method === 'applyCheckVerification')
  assert.equal(call.result.checkId, 'ck_1')
  assert.equal(call.result.verdict, 'triggered')
  assert.equal(call.result.value, 35)
  assert.equal(call.result.asOf, '2026-12-15')
  assert.equal(call.result.sessionId, undefined, '核验结果不接受入参覆盖的 sessionId')
  assert.equal(call.result.runId, undefined, '核验结果不接受入参覆盖的 runId')
  assert.equal(call.actor.session_id, 'ses_v1', '会话身份只从 actor 盖章')
  assert.equal(call.actor.run_id, 'run_v1')
  assert.equal(call.actor.channel, 'automation')
  assert.equal(summary.triggered.length, 1)
  assert.equal((await store.listTodoWatches()).length, 0, 'ips result never creates a todo watch card')

  // Missing/broken value or missing result -> insufficient + needsHuman.
  calls.length = 0
  const missing = await watches.onFinalAnswer({ run, task: verifier, text: '```json\n{"results":[]}\n```', toolText: '' })
  const call2 = calls.find((entry) => entry.method === 'applyCheckVerification')
  assert.equal(call2.result.verdict, 'insufficient')
  assert.ok(missing.needsHuman >= 1)
})

test('parseWatchOutput 保留 ips 额外的 value/asOf 并校验日期格式', () => {
  const todos = [{ id: 'ips:ck_1', title: 'x', kind: 'verify', status: 'watching', lastSeenAt: '2026-12-16T00:00:00.000Z', source: 'ips' }]
  const raw = '```json\n{"results":[{"id":"ips:ck_1","verdict":"not_triggered","confidence":"high","evidence":"出货增速 42%","source":"公告","value":42,"asOf":"2026-12-15"}]}\n```'
  const parsed = parseWatchOutput(raw, { todos, blocks: [], sourceText: '出货增速 42% 公告' })
  assert.equal(parsed.length, 1)
  assert.equal(parsed[0].value, 42)
  assert.equal(parsed[0].asOf, '2026-12-15')
  const bad = parseWatchOutput('{"results":[{"id":"ips:ck_1","verdict":"triggered","confidence":"high","evidence":"出货增速 42%","value":42,"asOf":"2026/12/15"}]}', { todos, blocks: [], sourceText: '出货增速 42%' })
  assert.equal(bad[0].asOf, undefined)
})

test('parseWatchOutput：ips: 候选跳过引文匹配，数值与 verdict 正确即可接收改写后的 evidence', () => {
  const todos = [{ id: 'ips:ck_1', title: '出货增速', kind: 'verify', status: 'watching', lastSeenAt: '2026-12-16T00:00:00.000Z', source: 'ips' }]
  // 工具原文用「42.0%」，模型改写为「42%」；逐字引文匹配会误杀这条正确结论。
  const raw = '```json\n{"results":[{"id":"ips:ck_1","verdict":"not_triggered","confidence":"high","evidence":"截至 12-15 出货增速 42%，达到 ≥ 40% 要求","source":"公司公告","value":42,"asOf":"2026-12-15"}]}\n```'
  const parsed = parseWatchOutput(raw, { todos, blocks: [{ id: 1, text: '出货增速：42.0%｜截至 2026-12-15' }], sourceText: '出货增速：42.0%｜截至 2026-12-15' })
  assert.equal(parsed.length, 1, 'ips: 候选不应被引文匹配误杀')
  assert.equal(parsed[0].verdict, 'not_triggered')
  assert.equal(parsed[0].value, 42)

  // 非 ips 候选仍受引文匹配约束。
  const plainTodo = [{ id: 'verify|x', title: 'x', kind: 'verify', status: 'watching', lastSeenAt: '2026-12-16T00:00:00.000Z' }]
  const fabricated = parseWatchOutput('{"results":[{"id":"verify|x","verdict":"triggered","confidence":"high","evidence":"45.00 元"}]}', { todos: plainTodo, blocks: [], sourceText: '收盘 44.55 元' })
  assert.deepEqual(fabricated, [])
})

test('watch：回写用 prompt 时刻快照，运行期间变 fresh 的候选不被重新过滤丢弃', async () => {
  const calls = []
  const ips = fakeIps(calls)
  const { watches, verifier } = await makeWatchSetup(ips)
  const context = await watches.promptContextFor(verifier)
  assert.ok(context.candidates.some((entry) => entry.id === 'ips:ck_1'), 'prompt 时刻含该指标')
  // 运行期间该指标变 fresh：伪服务不再把它列为 due check。
  ips.dueChecksForVerification = async () => ({ ok: true, items: [] })
  const run = {
    id: 'run_v2', sessionId: 'ses_v2', status: 'succeeded',
    verificationTodoIds: context.candidates.map((candidate) => candidate.id),
  }
  const answer = '```json\n' + JSON.stringify({
    results: [{ id: 'ips:ck_1', verdict: 'not_triggered', confidence: 'high', evidence: '出货增速 42%', source: '公司公告', value: 42, asOf: '2026-12-15' }],
  }) + '\n```'
  const summary = await watches.onFinalAnswer({ run, task: verifier, text: answer, toolText: '' })
  const applied = calls.filter((call) => call.method === 'applyCheckVerification')
  assert.equal(applied.length, 1, 'prompt 时刻的候选仍须回写，不受运行期 freshness 变化影响')
  assert.equal(applied[0].result.checkId, 'ck_1')
  assert.equal(summary.notTriggered, 1)
})

test('ipsLoader：服务晚到也能读到；失败开放返回 undefined，不锁死', async () => {
  const services = new Map()
  const warnings = []
  const ctx = { get: (name) => services.get(name) }
  const load = ipsLoader(ctx, { warn: (message) => warnings.push(message) })
  assert.equal(await load({ task: { id: 'bt_x', category: 'news' } }), undefined)
  assert.equal(warnings.length, 1)
  services.set('capitalIps', {
    async automationContext(input) {
      assert.equal(input.taskId, 'morning-brief')
      return { ok: true, policy: POLICY, theses: [THESIS] }
    },
  })
  const loaded = await load({ task: { sourceBuiltinId: 'morning-brief', category: 'news' } })
  assert.equal(loaded.ok, true)
  services.set('capitalIps', { async automationContext() { throw new Error('boom') } })
  assert.equal(await load({ task: { sourceBuiltinId: 'morning-brief', category: 'news' } }), undefined)
})
