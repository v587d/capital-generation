import { callerSession } from '../tool-exec.js';
// Mirrors ips/schema.js enums; the host JS module is untyped from src/, so keep the lists explicit here.
const CLAUSE_IDS = [
    'objective', 'horizon', 'liquidity', 'max_drawdown_pct', 'exclusions', 'allowed_markets',
    'concentration', 'other_constraints', 'investment_styles', 'capability_circle', 'review_cadence',
];
const CHECK_MODES = ['auto', 'ai_assisted', 'user_confirm'];
const PROPOSAL_TYPES = [
    'update_policy', 'update_thesis', 'set_status', 'add_check', 'update_check',
    'retire_check', 'set_lifecycle', 'record_decision',
];
const SOURCE_TYPES = ['dataset', 'announcement', 'report', 'news', 'quote', 'financial', 'macro', 'web', 'user', 'session'];
const STANCES = ['supports', 'weakens', 'neutral', 'unclear'];
const THRESHOLD_OPS = ['>=', '>', '<=', '<', 'between', 'change_pct'];
const jsonObject = (properties = {}, required = [], additionalProperties = false) => ({ type: 'object', properties, required, additionalProperties });
const jsonValue = {
    oneOf: [
        { type: 'string' }, { type: 'number' }, { type: 'boolean' },
        { type: 'null' }, { type: 'array' }, { type: 'object' },
    ],
};
const stringArray = { type: 'array', items: { type: 'string' } };
const nullableString = { oneOf: [{ type: 'string' }, { type: 'null' }] };
const sourceSchema = jsonObject({
    type: { type: 'string', enum: SOURCE_TYPES },
    locator: { type: 'string' },
    title: { type: 'string' },
    publisher: { type: 'string' },
    captured_at: { type: 'integer' },
}, ['type', 'locator']);
const thresholdSchema = jsonObject({
    op: { type: 'string', enum: THRESHOLD_OPS },
    value: { type: 'number' },
    value2: { type: 'number' },
    basis: { type: 'string' },
}, ['op', 'value']);
const kpiSchema = jsonObject({
    name: { type: 'string' },
    definition: { type: 'string' },
    unit: { type: 'string' },
}, ['name']);
const checkSpecSchema = jsonObject({
    statement: { type: 'string' },
    kpi: kpiSchema,
    threshold: thresholdSchema,
    check_mode: { type: 'string', enum: CHECK_MODES },
    cadence_days: { type: 'integer' },
    due_date: { type: 'string' },
}, ['statement', 'kpi', 'threshold', 'check_mode', 'cadence_days']);
const catalystInputSchema = {
    oneOf: [
        { type: 'string' },
        jsonObject({ text: { type: 'string' }, date: nullableString }, ['text']),
    ],
};
const triggerInputSchema = {
    oneOf: [
        { type: 'string' },
        jsonObject({ text: { type: 'string' }, id: { type: 'string' } }, ['text']),
    ],
};
const inlineEvidenceSchema = jsonObject({
    claim_type: { type: 'string', enum: ['observed_fact', 'ai_inference'] },
    kind: { type: 'string', enum: ['fact', 'kpi_observation', 'open_question'] },
    stance: { type: 'string', enum: STANCES },
    check_id: { type: 'string' },
    claim: { type: 'string' },
    value: { oneOf: [{ type: 'number' }, { type: 'string' }] },
    unit: { type: 'string' },
    as_of: { oneOf: [{ type: 'number' }, { type: 'string' }] },
    source: sourceSchema,
}, ['claim_type', 'kind', 'as_of']);
const proposalPatchSchema = jsonObject({
    one_liner: { type: 'string' },
    assumptions: stringArray,
    catalysts: { type: 'array', items: catalystInputSchema },
    invalidation_triggers: { type: 'array', items: triggerInputSchema },
    next_review_date: nullableString,
    statement: { type: 'string' },
    kpi: kpiSchema,
    threshold: thresholdSchema,
    check_mode: { type: 'string', enum: CHECK_MODES },
    cadence_days: { type: 'integer' },
    due_date: nullableString,
});
const decisionInputSchema = jsonObject({
    kind: { type: 'string', enum: ['decision', 'review'] },
    title: { type: 'string' },
    body: { type: 'string' },
}, ['kind', 'body']);
const errorProperties = {
    ok: { type: 'boolean' },
    code: { type: 'string' },
    message: { type: 'string' },
    field: { type: 'string' },
    cause: { type: 'string' },
    thesis_id: { type: 'string' },
    confirmed: { type: 'boolean' },
    current_version: { type: 'integer' },
    current_clause_hash: { type: 'string' },
    current_value: jsonValue,
    details: { type: 'object' },
    item_id: { type: 'string' },
    limit: { type: 'integer' },
    candidates: { type: 'array', items: { type: 'object' } },
};
function render(_args, value) {
    return [{ type: 'text', text: JSON.stringify(value) }];
}
function unavailable(message) {
    return { ok: false, code: 'ips_unavailable', message };
}
function sessionIdOf(exec) {
    if (exec === undefined)
        throw new Error('session_unavailable: the calling agent session was not provided');
    return callerSession(exec).id;
}
function actorOf(exec) {
    return { channel: 'tool', session_id: sessionIdOf(exec) };
}
function rejectUnknownKeys(args, allowed) {
    for (const key of Object.keys(args ?? {})) {
        if (args[key] !== undefined && !allowed.has(key)) {
            return { ok: false, code: 'field_invalid', message: '不支持该字段', field: key };
        }
    }
    return undefined;
}
const POLICY_SECTION_DESCRIPTION = '读取用户本机「投资政策书」（Investment Policy Statement）。政策书与附表是用户确认的规则和历史记录，' +
    '不是最新行情/财务；需要现价或财务数据请重新委派取数。未填写的条款不得替用户假设默认值，也不能默认全市场；' +
    '`allowed_markets: []` 表示明确暂不限制，`null` 表示未填写。policy 返回政策书当前条款、版本、clause_hashes 与缺项清单；' +
    'theses 返回卡片摘要列表；thesis 返回单卡（核心、验证指标、最近 10 条时间线、待确认建议）；pending 返回待确认列表。' +
    '回包带 as_of_date。服务不可用时返回 ok:false + ips_unavailable，不等于空政策书。';
export function getInvestmentPolicyToolDefinition(source) {
    return {
        name: 'get_investment_policy',
        description: POLICY_SECTION_DESCRIPTION,
        parameters: jsonObject({
            section: { type: 'string', enum: ['policy', 'theses', 'thesis', 'pending'], description: '要读取的部分' },
            clause: { type: 'string', enum: CLAUSE_IDS, description: '可选：条款 id' },
            thesis_id: { type: 'string', description: '可选：单卡读取的投资逻辑 id' },
            thscode: { type: 'string', description: '可选：按规范证券代码查单卡' },
            limit: { type: 'integer', description: '可选：返回条数 1–20' },
        }, ['section']),
        output: {
            schema: jsonObject({
                ...errorProperties,
                as_of_date: { type: 'string' },
                section: { type: 'string' },
                version: { type: 'integer' },
                policy: { type: 'object' },
                clause_hashes: { type: 'object' },
                missing_clauses: { type: 'array', items: jsonObject({ clause: { type: 'string' }, label: { type: 'string' } }, ['clause', 'label']) },
                filled_count: { type: 'integer' },
                theses: { type: 'array', items: { type: 'object' } },
                thesis: { type: 'object' },
                checks: { type: 'array', items: { type: 'object' } },
                timeline: { type: 'array', items: { type: 'object' } },
                pending_proposals: { type: 'array', items: { type: 'object' } },
                completeness: { type: 'object' },
                proposals: { type: 'array', items: { type: 'object' } },
                total: { type: 'integer' },
                next_cursor: nullableString,
                count: { type: 'integer' },
            }, ['ok']),
            render,
        },
        async execute(args, exec) {
            const service = source();
            if (service === undefined || typeof service.getPolicy !== 'function') {
                return unavailable('投资政策书服务没有挂载（capital-ips 那行没起来）。这不是“政策书为空”，请先检查模块装配。');
            }
            const allowed = new Set(['section', 'clause', 'thesis_id', 'thscode', 'limit']);
            const unknown = rejectUnknownKeys(args ?? {}, allowed);
            if (unknown)
                return unknown;
            const section = args?.section;
            if (!['policy', 'theses', 'thesis', 'pending'].includes(String(section))) {
                return { ok: false, code: 'invalid_query', message: 'section 需要是 policy / theses / thesis / pending', field: 'section' };
            }
            if (args.clause !== undefined && !CLAUSE_IDS.includes(String(args.clause))) {
                return { ok: false, code: 'invalid_query', message: '没有这个条款', field: 'clause' };
            }
            let limit = 10;
            if (args.limit !== undefined) {
                const rawLimit = args.limit;
                if (typeof rawLimit !== 'number' || !Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 20) {
                    return { ok: false, code: 'invalid_query', message: 'limit 需要是 1–20 的整数', field: 'limit' };
                }
                limit = rawLimit;
            }
            try {
                if (section === 'policy') {
                    const result = await service.getPolicy();
                    if (result.ok !== true)
                        return result;
                    return {
                        ok: true,
                        as_of_date: result.as_of_date,
                        section: 'policy',
                        version: result.version,
                        policy: result.policy,
                        clause_hashes: result.clause_hashes,
                        missing_clauses: result.missing_clauses,
                        filled_count: result.filled_count,
                    };
                }
                if (section === 'theses') {
                    const overview = await service.overview();
                    if (overview.ok !== true)
                        return overview;
                    const listed = await service.listTheses({ lifecycle: 'active', limit });
                    if (listed.ok !== true)
                        return listed;
                    return {
                        ok: true,
                        as_of_date: overview.as_of_date,
                        section: 'theses',
                        theses: listed.items,
                        total: listed.total,
                        ...(typeof listed.next_cursor === 'string' ? { next_cursor: listed.next_cursor } : {}),
                        count: Array.isArray(listed.items) ? listed.items.length : 0,
                    };
                }
                if (section === 'pending') {
                    const overview = await service.overview();
                    if (overview.ok !== true)
                        return overview;
                    const listed = await service.listProposals({ status: 'pending', limit });
                    if (listed.ok !== true)
                        return listed;
                    return {
                        ok: true,
                        as_of_date: overview.as_of_date,
                        section: 'pending',
                        proposals: listed.items,
                        total: listed.total,
                        ...(typeof listed.next_cursor === 'string' ? { next_cursor: listed.next_cursor } : {}),
                        count: Array.isArray(listed.items) ? listed.items.length : 0,
                    };
                }
                let thesisId = typeof args.thesis_id === 'string' ? args.thesis_id : undefined;
                let detail;
                if (thesisId === undefined && typeof args.thscode === 'string' && args.thscode.length > 0) {
                    detail = await service.thesisBySymbol(args.thscode);
                    if (detail === undefined || detail.ok !== true) {
                        return detail ?? unavailable('按代码查询投资逻辑的服务方法不可用');
                    }
                    thesisId = String(detail.thesis?.id ?? '');
                }
                if (thesisId === undefined || thesisId.length === 0) {
                    return { ok: false, code: 'invalid_query', message: '读取单卡需要 thesis_id 或 thscode', field: 'thesis_id' };
                }
                if (detail === undefined)
                    detail = await service.getThesis(thesisId);
                if (detail.ok !== true)
                    return detail;
                const timeline = Array.isArray(detail.timeline) ? detail.timeline.slice(0, limit) : [];
                return {
                    ok: true,
                    as_of_date: detail.as_of_date,
                    section: 'thesis',
                    thesis: detail.thesis,
                    checks: detail.checks,
                    timeline,
                    pending_proposals: detail.pending_proposals,
                    completeness: detail.completeness,
                };
            }
            catch (error) {
                return unavailable(`投资政策书服务读取失败：${error instanceof Error ? error.message : String(error)}`);
            }
        },
    };
}
export function draftInvestmentThesisToolDefinition(source) {
    return {
        name: 'draft_investment_thesis',
        description: '起草或修改一条未确认的投资逻辑（AI 草案，投资政策书的附表）。只能创建新草案或修改未确认草案；' +
            '已确认的投资逻辑只能通过 propose_policy_change 提交建议。服务端固定 status=INSUFFICIENT_EVIDENCE、' +
            'lifecycle=active、confirmed=null，并盖章 created_by/session_id；不接受 confirmed / anchors / 归档字段。' +
            '同一标的已有进行中的卡片会返回 thesis_exists（带 thesis_id 与是否已确认）：已有草案就带 thesis_id 修订，' +
            '已确认就改用提案。返回 {ok, thesis_id, version, unconfirmed, warnings?}。草案上限 40 条。',
        parameters: jsonObject({
            thesis_id: { type: 'string', description: '可选：修订已有未确认草案时传入' },
            subject: jsonObject({
                kind: { type: 'string', enum: ['instrument', 'theme', 'industry', 'other'] },
                thscode: { type: 'string' },
                name: { type: 'string' },
                market: { type: 'string', enum: ['a-share', 'hk', 'us'] },
            }, ['kind', 'name']),
            core: jsonObject({
                one_liner: { type: 'string' },
                assumptions: stringArray,
                catalysts: { type: 'array', items: catalystInputSchema },
                invalidation_triggers: { type: 'array', items: triggerInputSchema },
                next_review_date: nullableString,
            }, ['one_liner']),
            checks: { type: 'array', items: checkSpecSchema },
            evidence: { type: 'array', items: inlineEvidenceSchema },
            method_refs: stringArray,
        }),
        output: {
            schema: jsonObject({
                ...errorProperties,
                version: { type: 'integer' },
                unconfirmed: { type: 'boolean' },
                warnings: stringArray,
            }, ['ok']),
            render,
        },
        async execute(args, exec) {
            const service = source();
            if (service === undefined || typeof service.createOrReviseDraft !== 'function') {
                return unavailable('投资政策书服务没有挂载（capital-ips 那行没起来），不能起草投资逻辑。');
            }
            const allowed = new Set(['thesis_id', 'subject', 'core', 'checks', 'evidence', 'method_refs']);
            const unknown = rejectUnknownKeys(args ?? {}, allowed);
            if (unknown)
                return unknown;
            const actor = actorOf(exec);
            try {
                const result = await service.createOrReviseDraft(args ?? {}, actor);
                return result;
            }
            catch (error) {
                return unavailable(`起草投资逻辑失败：${error instanceof Error ? error.message : String(error)}`);
            }
        },
    };
}
export function recordInvestmentObservationToolDefinition(source) {
    return {
        name: 'record_investment_observation',
        description: '给已存在的投资逻辑追加观察：证据（fact）、指标核验（kpi_observation）或未决问题（open_question），一次 1–8 条。' +
            '不改已有记录，也不改状态/核心逻辑/政策书条款。kpi_observation 必须带 check_id 与数字 value，' +
            '是否达标由服务端按阈值计算并更新该指标的最近观察；observed_fact 必须带 source.locator（数据集/公告/URL/session 引用之一），' +
            'ai_inference 可以没有来源，但页面标为「AI 分析」且不能单独作为状态提案依据。同一观察按去重键幂等返回 deduped:true。' +
            '已归档的投资逻辑会返回 thesis_archived。若出现指标越线，可在同轮继续用 propose_policy_change 提交 set_status 提案；' +
            '本工具不自动创建提案。',
        parameters: jsonObject({
            thesis_id: { type: 'string' },
            items: { type: 'array', items: inlineEvidenceSchema },
            method_refs: stringArray,
        }, ['thesis_id', 'items']),
        output: {
            schema: jsonObject({
                ...errorProperties,
                results: {
                    type: 'array',
                    items: jsonObject({
                        evidence_id: { type: 'string' },
                        deduped: { type: 'boolean' },
                        outcome: { type: 'string', enum: ['within', 'breached'] },
                        threshold_text: { type: 'string' },
                    }, ['evidence_id', 'deduped']),
                },
            }, ['ok']),
            render,
        },
        async execute(args, exec) {
            const service = source();
            if (service === undefined || typeof service.appendObservations !== 'function') {
                return unavailable('投资政策书服务没有挂载（capital-ips 那行没起来），不能记录观察。');
            }
            const allowed = new Set(['thesis_id', 'items', 'method_refs']);
            const unknown = rejectUnknownKeys(args ?? {}, allowed);
            if (unknown)
                return unknown;
            if (typeof args?.thesis_id !== 'string' || args.thesis_id.length === 0) {
                return { ok: false, code: 'invalid_query', message: '缺少 thesis_id', field: 'thesis_id' };
            }
            const actor = actorOf(exec);
            try {
                const result = await service.appendObservations(args.thesis_id, args.items, actor);
                return result;
            }
            catch (error) {
                return unavailable(`记录观察失败：${error instanceof Error ? error.message : String(error)}`);
            }
        },
    };
}
export function proposePolicyChangeToolDefinition(source) {
    return {
        name: 'propose_policy_change',
        description: '向用户提交一条待确认建议（政策书条款或投资逻辑修改、状态变更、验证指标增改停用、归档、决策记录）。' +
            '服务端绝不直接应用：用户确认前字段不变；同一目标同类型的新建议会替代旧待确认建议。' +
            '返回 {ok, proposal_id, status:"pending", diff, superseded_proposal_id?, message:"已进入待确认，用户确认后才会生效"}。' +
            '回答用户时只能说“已在投资政策书的「{条款}」提交一条待确认建议，去「投资政策书」确认后生效”，' +
            '不得说“已记住/已修改/已把状态改为……”。' +
            'update_policy 必填 clause、op（set/add/remove/replace）、value（remove 为 item_id）、base_clause_hash（来自读取结果）；' +
            '附表提案必填 target_id、base_version 与对应字段；rationale 必填（≤500 字）。' +
            'set_status 必须带 evidence_ids（BROKEN 另带 trigger_ids），并经服务端状态门校验：完好需全部活跃指标新鲜达标且有事实支持，' +
            '受损需证伪条件 id 与事实证据；仅 AI 推断不能单独支撑非「证据不足」的状态。' +
            'method_refs 只记录方法名。',
        parameters: jsonObject({
            type: { type: 'string', enum: PROPOSAL_TYPES },
            target_id: { type: 'string' },
            clause: { type: 'string', enum: CLAUSE_IDS },
            op: { type: 'string', enum: ['set', 'add', 'remove', 'replace'] },
            value: jsonValue,
            item_id: { type: 'string' },
            base_version: { type: 'integer' },
            base_clause_hash: { type: 'string' },
            rationale: { type: 'string' },
            evidence_ids: stringArray,
            trigger_ids: stringArray,
            method_refs: stringArray,
            patch: proposalPatchSchema,
            check: checkSpecSchema,
            lifecycle: { type: 'string', enum: ['archived', 'active'] },
            archived_reason: { type: 'string', enum: ['invalidated', 'abandoned', 'expired', 'superseded'] },
            decision: decisionInputSchema,
        }, ['type', 'rationale']),
        output: {
            schema: jsonObject({
                ...errorProperties,
                proposal_id: { type: 'string' },
                status: { type: 'string' },
                diff: {
                    type: 'array',
                    items: jsonObject({
                        path: { type: 'string' },
                        label: { type: 'string' },
                        before: jsonValue,
                        after: jsonValue,
                    }, ['path', 'label', 'before', 'after']),
                },
                superseded_proposal_id: { type: 'string' },
                requires_user_confirmation: { type: 'boolean' },
            }, ['ok']),
            render,
        },
        async execute(args, exec) {
            const service = source();
            if (service === undefined || typeof service.createProposal !== 'function') {
                return unavailable('投资政策书服务没有挂载（capital-ips 那行没起来），不能提交建议。');
            }
            const allowed = new Set([
                'type', 'target_id', 'clause', 'op', 'value', 'item_id', 'base_version', 'base_clause_hash',
                'rationale', 'evidence_ids', 'trigger_ids', 'method_refs', 'patch', 'check', 'lifecycle',
                'archived_reason', 'decision',
            ]);
            const unknown = rejectUnknownKeys(args ?? {}, allowed);
            if (unknown)
                return unknown;
            const actor = actorOf(exec);
            try {
                const result = await service.createProposal(args ?? {}, actor);
                if (result.ok !== true)
                    return result;
                const out = {
                    ok: true,
                    proposal_id: result.proposal_id,
                    status: result.status ?? 'pending',
                    diff: result.diff,
                    message: result.message ?? '已进入待确认，用户确认后才会生效',
                    requires_user_confirmation: true,
                };
                if (typeof result.superseded_proposal_id === 'string')
                    out.superseded_proposal_id = result.superseded_proposal_id;
                return out;
            }
            catch (error) {
                return unavailable(`提交建议失败：${error instanceof Error ? error.message : String(error)}`);
            }
        },
    };
}
export function registerIpsTools(ctx) {
    const tools = ctx.get('tools');
    if (tools === undefined)
        return;
    const source = () => {
        try {
            return ctx.get('capitalIps');
        }
        catch {
            return undefined;
        }
    };
    const definitions = [
        getInvestmentPolicyToolDefinition(source),
        draftInvestmentThesisToolDefinition(source),
        recordInvestmentObservationToolDefinition(source),
        proposePolicyChangeToolDefinition(source),
    ];
    for (const definition of definitions) {
        ctx.effect(() => tools.register(definition), `capital-generation.tool(${definition.name})`);
    }
}
