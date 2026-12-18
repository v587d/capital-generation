/**
 * Browser half of `@v587d/ips`: the investment policy statement page mounted on the host
 * main slot and sidebar. All data goes through `/capital-ips/*`; no custom session events.
 * Only the 30-second visible-page refresh uses a timer.
 */
const { createElement: h, useEffect, useRef, useState } = require('react')
const { createSnapshotStore } = require('@deepseek-ai/dsh-client-store')
const {
  Modal, Menu, IconEditOutlineRegular, IconCloseOutlineRegular,
  IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, IconEllipsisOutlineRegular,
  IconPlusOutlineRegular,
} = require('@deepseek-ai/dsh-client-ui-primitives')

const ENTRY_NAME = 'capital-ips'
const NS = 'capital.ips'
const ROUTE = '/capital-ips'
const PANEL_ID = 'capital-ips:ips'
const STYLE_TAG = 'capital-ips-css'
const POLL_MS = 30000

const DICTIONARY = [
  ['panel', '投资纪律', 'Investment Discipline'],
  ['exportIps', '导出', 'Export'],
  ['tabPolicy', '投资侧写', 'Profile'],
  ['tabTheses', '投资逻辑', 'Theses'],
  ['tabPendingAria', '有 {n} 条待确认建议', '{n} pending suggestions'],
  ['pendingJump', '待确认 ({n}) · 跳转', 'Pending ({n}) · Jump'],
  ['railPending', '有 {n} 条 AI 建议待确认', '{n} AI suggestions pending'],
  ['locateNext', '定位下一条', 'Find next'],
  ['navLabel', '侧写章节', 'Profile sections'],
  ['detailPlaceholder', '从左侧选择一条投资逻辑查看详情', 'Select a thesis on the left to see its details'],
  ['thesesSearchPlaceholder', '搜索名称 / 代码 / 观点', 'Search name / code / view'],
  ['filterAll', '全部', 'All'],
  ['filterPending', '有待确认', 'Pending'],
  ['filterDrift', '需复核', 'Needs review'],
  ['driftBadge', '状态漂移', 'Status drift'],
  ['checksProgress', '指标达标 {fresh}/{active}', 'Checks on target {fresh}/{active}'],
  ['checkLastHead', '最近核验', 'Latest check'],
  ['completion', '侧写完成度', 'Profile completion'],
  ['clausesDone', '已完成 {n}/11 项', '{n}/11 clauses complete'],
  ['startFirst', '开始填写第一项', 'Start with the first'],
  ['profileComplete', '侧写已完成 {n}/{total} · 所有条款均已生效', 'Profile complete {n}/{total} · all clauses are in effect'],
  ['viewExecution', '查看执行条款', 'View execution clauses'],
  ['versionLabel', '版本', 'Version'],
  ['updatedLabel', '更新于', 'updated'],
  ['loading', '正在读取投资纪律…', 'Loading investment discipline…'],
  ['loadErrorTitle', '投资纪律暂时读不到', 'Investment discipline unavailable'],
  ['retry', '重试', 'Retry'],
  ['unavailableBanner', '暂时无法保存，稍后再试', 'Saving is temporarily unavailable — try again later'],
  ['backToTheses', '← 投资逻辑', '← Theses'],
  ['wantToWrite', '+ 自己写一条', '+ Write one'],
  ['addCheck', '+ 添加指标', '+ Add check'],
  ['edit', '编辑', 'Edit'],
  ['save', '保存', 'Save'],
  ['cancel', '取消', 'Cancel'],
  ['saving', '保存中…', 'Saving…'],
  ['addItem', '添加', 'Add'],
  ['update', '改', 'Edit'],
  ['remove', '×', '×'],
  ['undo', '撤销', 'Undo'],
  ['close', '关闭', 'Close'],
  ['more', '更多', 'More'],
  ['confirm', '确认', 'Confirm'],
  ['editConfirm', '修改后确认', 'Edit then confirm'],
  ['discard', '弃用', 'Discard'],
  ['accept', '接受', 'Accept'],
  ['editAccept', '修改后接受', 'Edit then accept'],
  ['reject', '拒绝', 'Reject'],
  ['saveAccept', '保存并接受', 'Save and accept'],
  ['expandEvidence', '展开依据', 'Show basis'],
  ['collapseEvidence', '收起依据', 'Hide basis'],
  ['copyGuide', '复制引导语', 'Copy prompt'],
  ['copyRerunGuide', '复制给 AI 重新起草', 'Copy for the AI to redraft'],
  ['copied', '已复制', 'Copied'],
  ['notFilled', '未填写', 'Not filled'],
  ['unspecified', '暂不限制', 'No restriction'],
  ['notSetOptional', '未设置 · 可选', 'Not set · optional'],
  ['noteLabel', '补充说明', 'Note'],
  ['noteRequiredPlaceholder', '请填写补充说明（必填），最多 50 字', 'Add a note (required), up to 50 characters'],
  ['noteRequired', '请填写补充说明', 'Please add a note'],
  ['maxStyles', '最多选 3 项', 'Choose up to 3'],
  ['stylesCount', '已选 {n}/3', '{n}/3 selected'],
  ['singleMaxLabel', '单只上限 (%)', 'Single-stock cap (%)'],
  ['industryMaxLabel', '单一行业上限 (%)', 'Single-industry cap (%)'],
  ['numberRange', '填 0–100 之间的数字', 'Enter a number from 0 to 100'],
  ['concentrationOrder', '单只上限不应高于行业上限', 'The single-stock cap cannot exceed the industry cap'],
  ['unspecifiedOption', '暂不限制', 'No restriction'],
  ['missingHint', '还有 {n} 项未填写 · 从第一项开始', '{n} clauses still empty · Start with the first'],
  ['emptyGuide', '这份投资纪律还没开始填写。填好它，AI 才知道怎么按你的规则找机会和提醒。', 'This investment discipline is still empty. Fill it in so the AI knows how to find opportunities and alert you by your rules.'],
  ['copyFillGuide', '复制引导语，和 AI 一起填', 'Copy a prompt to fill it with the AI'],
  ['fillGuideText', '请读取我的投资纪律，逐个问我必要的问题，对需要填写的条款提交待确认建议', 'Please read my investment discipline, ask me the necessary questions one by one, and submit pending suggestions for the clauses that need filling'],
  ['fillMyself', '自己填', 'Fill it myself'],
  ['firstThesisGuide', '复制引导语：让 AI 帮我起草第一条', 'Copy a prompt: let the AI draft the first thesis'],
  ['firstThesisGuideText', '请读取我的投资纪律，帮我起草第一条投资逻辑，先给我看草案', 'Please read my investment discipline and draft my first investment thesis for review'],
  ['thesesEmpty', '还没有投资逻辑。写下‘为什么关注它、什么情况说明看错了’，AI 以后会按它帮你盯着。', 'No theses yet. Write down why you follow it and what would prove you wrong; the AI will watch it for you.'],
  ['section.1', '一、投资目标', '1. Investment objectives'],
  ['section.2', '二、风险与约束', '2. Risk and constraints'],
  ['section.3', '三、投资策略', '3. Investment strategy'],
  ['section.4', '四、监控与复核', '4. Monitoring and review'],
  ['section.5', '五、执行条款', '5. Execution clauses'],
  ['execution.1', '先按本投资纪律筛选：找机会、做提醒、做组合复盘前，先对照本投资纪律的条款，并写明“符合哪条 / 不符合哪条”。', 'Screen by this discipline first: before finding opportunities, alerting or reviewing the portfolio, check these clauses and state which ones fit or do not.'],
  ['execution.2', '只提议、不擅改：AI 可以自动记录观察和证据；修改投资纪律条款、投资逻辑、验证指标、状态或你的决定，一律先进入「待确认」，你确认后才生效。', 'Propose, never change: the AI may record observations and evidence automatically; changing clauses, theses, checks, status or your decisions goes to Pending and takes effect only after you confirm.'],
  ['execution.3', '数字不离来源与日期：每个数字带来源和截止日期；投资纪律或投资逻辑里的数字只是历史记录，使用前重新取数；数据过期或缺失就写“证据不足”。', 'Numbers carry source and date: every number has a source and as-of date; numbers here are historical records and must be refreshed before use; stale or missing data means "insufficient evidence".'],
  ['execution.4', '不越过建议边界：AI 不提供买卖、加减仓、目标价指令或收益承诺，不连接交易账户。', 'Respect advice boundaries: no buy/sell, position sizing, target-price instructions or return promises; no brokerage connection.'],
  ['execution.5', '隐私：投资纪律只存在本机；调用外部检索时只带任务必需的信息，不把整份投资纪律发出去。', 'Privacy: the discipline stays on this machine; external searches carry only what the task needs, never the whole record.'],
  ['clause.objective', '投资目标', 'Investment objective'],
  ['clause.horizon', '投资期限', 'Investment horizon'],
  ['clause.liquidity', '流动性需求', 'Liquidity needs'],
  ['clause.max_drawdown_pct', '最大可接受回撤', 'Maximum acceptable drawdown'],
  ['clause.exclusions', '排除范围', 'Exclusions'],
  ['clause.allowed_markets', '可关注范围', 'Allowed markets'],
  ['clause.concentration', '集中度约束', 'Concentration limits'],
  ['clause.other_constraints', '其他约束', 'Other constraints'],
  ['clause.investment_styles', '投资风格', 'Investment styles'],
  ['clause.capability_circle', '能力圈', 'Circle of competence'],
  ['clause.review_cadence', '复核频率', 'Review cadence'],
  ['opt.objective.preservation', '保值优先', 'Preserve capital first'],
  ['opt.objective.steady_growth', '稳健增值', 'Steady growth'],
  ['opt.objective.growth', '积极成长', 'Aggressive growth'],
  ['opt.objective.income', '现金流（分红）', 'Income (dividends)'],
  ['opt.objective.learning', '学习与体验', 'Learning and experience'],
  ['opt.objective.other', '自定义', 'Custom'],
  ['opt.horizon.lt_1y', '1 年以内', 'Under 1 year'],
  ['opt.horizon.1_3y', '1–3 年', '1–3 years'],
  ['opt.horizon.3_5y', '3–5 年', '3–5 years'],
  ['opt.horizon.gt_5y', '5 年以上', 'Over 5 years'],
  ['opt.horizon.layered', '分笔不同期限', 'Different horizons by tranche'],
  ['opt.horizon.unsure', '还没想好', 'Not sure yet'],
  ['opt.liquidity.none', '暂无明确用钱计划', 'No clear spending plan'],
  ['opt.liquidity.within_1y', '1 年内可能用一部分', 'May use part within 1 year'],
  ['opt.liquidity.within_1_3y', '1–3 年内可能用一部分', 'May use part within 1–3 years'],
  ['opt.liquidity.unsure', '还没想好', 'Not sure yet'],
  ['opt.market.a-share', 'A股', 'A-share'],
  ['opt.market.hk', '港股', 'Hong Kong'],
  ['opt.market.us', '美股', 'US'],
  ['opt.market.etf', '场内 ETF', 'Listed ETF'],
  ['opt.style.value', '价值', 'Value'],
  ['opt.style.steady_growth', '稳健成长', 'Steady growth'],
  ['opt.style.growth', '积极成长', 'Aggressive growth'],
  ['opt.style.dividend', '红利', 'Dividend'],
  ['opt.style.index', '指数配置', 'Index allocation'],
  ['opt.style.contrarian', '逆向投资', 'Contrarian'],
  ['opt.cadence.weekly', '每周一次', 'Weekly'],
  ['opt.cadence.biweekly', '每两周一次', 'Every two weeks'],
  ['opt.cadence.monthly', '每月一次', 'Monthly'],
  ['opt.cadence.quarterly', '每季度一次', 'Quarterly'],
  ['opt.exclusion.industry', '行业', 'Industry'],
  ['opt.exclusion.theme', '主题', 'Theme'],
  ['opt.exclusion.market', '市场', 'Market'],
  ['opt.exclusion.instrument', '标的', 'Instrument'],
  ['opt.exclusion.other', '其他', 'Other'],
  ['opt.archive.invalidated', '逻辑被证伪', 'Thesis invalidated'],
  ['opt.archive.abandoned', '不再关注', 'No longer followed'],
  ['opt.archive.expired', '逻辑过期', 'Thesis expired'],
  ['opt.archive.superseded', '被新逻辑替代', 'Superseded by a new thesis'],
  ['opt.status.INTACT', '完好', 'Intact'],
  ['opt.status.WEAKENED', '承压', 'Weakened'],
  ['opt.status.BROKEN', '受损', 'Broken'],
  ['opt.status.INSUFFICIENT_EVIDENCE', '证据不足', 'Insufficient evidence'],
  ['opt.freshness.fresh', '达标', 'Within target'],
  ['opt.freshness.breached_fresh', '未达标', 'Breached'],
  ['opt.freshness.stale', '数据过期', 'Stale'],
  ['opt.freshness.never', '还没查过', 'Not checked yet'],
  ['opt.stance.supports', '支持', 'Supports'],
  ['opt.stance.weakens', '削弱', 'Weakens'],
  ['opt.stance.neutral', '中性', 'Neutral'],
  ['opt.stance.unclear', '待核实', 'Unclear'],
  ['opt.checkMode.auto', '自动核验', 'Auto'],
  ['opt.checkMode.ai_assisted', 'AI 辅助', 'AI-assisted'],
  ['opt.checkMode.user_confirm', '用户确认', 'User-confirmed'],
  ['opt.decisionKind.decision', '决策', 'Decision'],
  ['opt.decisionKind.review', '复盘', 'Review'],
  ['opt.subjectKind.instrument', '证券', 'Security'],
  ['opt.subjectKind.theme', '主题', 'Theme'],
  ['opt.subjectKind.industry', '行业', 'Industry'],
  ['opt.subjectKind.other', '其他', 'Other'],
  ['opt.thresholdOp.>=', '不低于 ≥', 'At least ≥'],
  ['opt.thresholdOp.>', '高于 >', 'Above >'],
  ['opt.thresholdOp.<=', '不高于 ≤', 'At most ≤'],
  ['opt.thresholdOp.<', '低于 <', 'Below <'],
  ['opt.thresholdOp.between', '介于', 'Between'],
  ['opt.thresholdOp.change_pct', '变化幅度', 'Absolute change'],
  ['exclusion.kind', '类型', 'Type'],
  ['exclusion.nameLabel', '名称', 'Name'],
  ['exclusion.placeholder.industry', '如：地产链、光伏、银行', 'e.g. Real estate, Solar, Banks'],
  ['exclusion.placeholder.theme', '如：AI 算力、低空经济、并购重组', 'e.g. AI compute, Low-altitude economy, M&A'],
  ['exclusion.placeholder.market', '如：港股、美股、科创板', 'e.g. Hong Kong, US, STAR Market'],
  ['list.itemName', '内容', 'Text'],
  ['otherConstraintsPlaceholder', '如：不追涨停、不买 ST 股', 'e.g. No limit-up chasing, no ST stocks'],
  ['capabilityCirclePlaceholder', '如：制造业、AI 算力', 'e.g. Manufacturing, AI compute'],
  ['list.empty', '还没有条目', 'No items yet'],
  ['duplicateHint', '已存在相同条目', 'This item already exists'],
  ['duplicateHighlight', '已定位到原条目', 'Highlighted the existing item'],
  ['removedToast', '已移除', 'Removed'],
  ['flashSaved', '已保存', 'Saved'],
  ['conflictTitle', '该条款已被修改', 'This clause has changed'],
  ['conflictBody', '你基于旧值修改的草稿还在。', 'Your draft based on the old value is still here.'],
  ['conflictKeep', '仍然保存（基于最新值重试）', 'Save anyway (retry against the latest value)'],
  ['conflictDiscard', '放弃我的修改', 'Discard my changes'],
  ['aiSuggestion', 'AI 建议：{title}', 'AI suggestion: {title}'],
  ['aiReason', '理由：{text}', 'Reason: {text}'],
  ['diffCurrent', '当前值', 'Current'],
  ['diffProposed', '建议改为', 'Proposed'],
  ['diffChange', '变更', 'Change'],
  ['aiConflict', '条款已变化，这条建议已失效', 'The clause has changed; this suggestion is no longer valid'],
  ['suggestNew', '新增「{name}」', 'Add "{name}"'],
  ['suggestRemove', '移除条目', 'Remove item'],
  ['suggestSet', '修改「{label}」', 'Change "{label}"'],
  ['suggestUpdateThesis', '更新核心逻辑', 'Update core thesis'],
  ['suggestStatus', '状态由「{before}」改为「{after}」', 'Change status from {before} to {after}'],
  ['suggestAddCheck', '新增验证指标', 'Add a verification check'],
  ['suggestUpdateCheck', '修改验证指标', 'Update a verification check'],
  ['suggestRetireCheck', '停用验证指标', 'Retire a verification check'],
  ['suggestArchive', '归档投资逻辑', 'Archive the thesis'],
  ['suggestDecision', '记录决策', 'Record a decision'],
  ['suggestEditBanner', '基于 AI 建议修改；保存后由你署名确认', 'Editing an AI suggestion; saving signs it as your decision'],
  ['rejectPrompt', '拒绝这条建议？可留一句原因（选填）', 'Reject this suggestion? You may add a short reason (optional)'],
  ['rejectNote', '原因（选填）', 'Reason (optional)'],
  ['rejectConfirm', '确认拒绝', 'Confirm reject'],
  ['rejectCancel', '取消', 'Cancel'],
  ['proposalAcceptedPolicy', '已接受，投资纪律更新为第 {version} 版', 'Accepted — investment discipline is now version {version}'],
  ['proposalAcceptedThesis', '已接受，投资逻辑已更新', 'Accepted — the thesis is updated'],
  ['revisionsTitle', '修订记录（{n} 条）', 'Revision history ({n})'],
  ['showMore', '显示更多', 'Show more'],
  ['revisionEmpty', '无', 'None'],
  ['operator.edit', '你修改', 'You edited'],
  ['operator.accept_proposal', '你接受 AI 建议', 'You accepted an AI suggestion'],
  ['operator.edit_proposal', '你修改后接受 AI 建议', 'You edited and accepted an AI suggestion'],
  ['revisionReason', '理由：{text}', 'Reason: {text}'],
  ['revisionsClear', '清空', 'Clear'],
  ['revisionsClearTitle', '清空修订记录？', 'Clear revision history?'],
  ['revisionsClearBody', '只删除页面的修改记录，不影响已填写的投资纪律。', 'This removes only the change history, not your saved investment discipline.'],
  ['revisionsCleared', '修订记录已清空', 'Revision history cleared'],
  ['pendingGroup', '待确认 ({n})', 'Pending ({n})'],
  ['trackingGroup', '跟踪中 ({n})', 'Tracking ({n})'],
  ['archivedGroup', '已归档 ({n})', 'Archived ({n})'],
  ['statusLabel', '状态', 'Status'],
  ['draftBadge', 'AI 草案 · 待确认', 'AI draft · Pending'],
  ['archivedBadge', '已归档', 'Archived'],
  ['nextReviewLabel', '下次复核', 'Next review'],
  ['reviewOverdue', '已过期', 'Overdue'],
  ['badgeStatus', 'AI 建议改状态', 'AI suggests status change'],
  ['badgeUpdate', 'AI 建议更新逻辑', 'AI suggests thesis update'],
  ['badgeAddCheck', 'AI 建议新增验证指标', 'AI suggests adding a check'],
  ['badgeProposal', 'AI 建议', 'AI suggestion'],
  ['draftBanner', 'AI 草案 · 待确认 — 确认后成为你的投资逻辑，之后 AI 只能提交修改建议。', 'AI draft · Pending — confirm it to make it your thesis; afterwards the AI can only propose changes.'],
  ['confirmModalTitle', '确认草案', 'Confirm draft'],
  ['confirmGapIntro', '当前还缺这些内容：', 'Still missing:'],
  ['confirmCommit', '确认后这是你的投资逻辑，之后 AI 只能提交修改建议。', 'After confirmation this is your thesis; the AI can only propose changes.'],
  ['confirmStill', '仍然确认', 'Confirm anyway'],
  ['completeFirst', '先补全', 'Fill in first'],
  ['missing.checks_lt_3', '验证指标少于 3 个', 'Fewer than 3 verification checks'],
  ['missing.no_invalidation_trigger', '缺证伪条件', 'No invalidation trigger'],
  ['missing.no_next_review', '缺下次复核', 'No next review date'],
  ['missing.no_assumptions', '缺核心假设', 'No core assumptions'],
  ['rejectDraftTitle', '弃用草稿', 'Discard draft'],
  ['rejectDraftBody', '将删除该草稿及其验证指标、证据、提案和修订。', 'This deletes the draft and its checks, evidence, proposals and revisions.'],
  ['rejectDraftConfirm', '弃用草稿', 'Discard draft'],
  ['archiveTitle', '归档投资逻辑', 'Archive thesis'],
  ['archiveReason', '归档原因', 'Archive reason'],
  ['archiveConfirm', '归档', 'Archive'],
  ['restoreAction', '恢复跟踪', 'Restore tracking'],
  ['archiveAction', '归档…', 'Archive…'],
  ['deleteAction', '删除（遗忘）…', 'Delete (forget)…'],
  ['discardDraftAction', '弃用草稿', 'Discard draft'],
  ['deleteTitle', '删除（遗忘）', 'Delete (forget)'],
  ['deleteBody', '将永久删除这条投资逻辑及其 {checks} 个验证指标、{evidence} 条跟踪记录、{decisions} 条决策、{proposals} 条提案、{revisions} 条修订。此操作不可恢复。', 'This permanently deletes the thesis and its {checks} checks, {evidence} timeline items, {decisions} decisions, {proposals} proposals and {revisions} revisions. This cannot be undone.'],
  ['deleteConfirm', '永久删除', 'Delete permanently'],
  ['addWatchlist', '加入自选', 'Add to watchlist'],
  ['inWatchlist', '已在自选股', 'In watchlist'],
  ['heldLabel', ' · 持仓 {pct}%', ' · Holding {pct}%'],
  ['reAddWatchlist', '重新加入自选', 'Add back to watchlist'],
  ['notInWatchlistHint', '该标的已不在自选股，逻辑仍在跟踪中', 'This symbol is no longer in the watchlist; the thesis is still tracked'],
  ['coreLogic', '核心逻辑', 'Core logic'],
  ['oneLiner', '核心观点', 'One-liner'],
  ['assumptions', '核心假设', 'Assumptions'],
  ['catalysts', '催化剂', 'Catalysts'],
  ['invalidationTriggers', '证伪条件', 'Invalidation triggers'],
  ['nextReview', '下次复核', 'Next review'],
  ['checksTitle', '验证指标', 'Verification checks'],
  ['timelineTitle', '跟踪记录', 'Timeline'],
  ['checkEditTitle', '编辑验证指标', 'Edit verification check'],
  ['checkAddTitle', '添加验证指标', 'Add verification check'],
  ['checkStatement', '指标说明', 'Check statement'],
  ['thresholdLabel', '阈值', 'Threshold'],
  ['kpiName', '指标名', 'Metric name'],
  ['cadenceLabel', '复核周期（天）', 'Cadence (days)'],
  ['checkModeLabel', '核验方式', 'Check mode'],
  ['unitLabel', '单位', 'Unit'],
  ['thresholdValue', '数值', 'Value'],
  ['thresholdValue2', '上限', 'Upper bound'],
  ['retireCheck', '停用', 'Retire'],
  ['retiredBadge', '已停用', 'Retired'],
  ['checkMaxHint', '每条逻辑最多 5 个验证指标', 'Each thesis can have at most 5 checks'],
  ['checkNever', '还没查过', 'Not checked yet'],
  ['lastObserved', '最近 {value}{unit}（{date}）', 'Latest {value}{unit} ({date})'],
  ['dataStale', '数据过期（上次 {date}）', 'Stale (last {date})'],
  ['lastResult', '{label}', '{label}'],
  ['checksEmpty', '还没有验证指标', 'No checks yet'],
  ['recordDecision', '记录决策', 'Record decision'],
  ['addFact', '＋ 添加事实', '+ Add fact'],
  ['loadMore', '加载更多', 'Load more'],
  ['timelineEmpty', '还没有跟踪记录', 'No timeline yet'],
  ['timeline.evidence', '证据', 'Evidence'],
  ['timeline.kpi_observation', '指标核验', 'Check verified'],
  ['timeline.open_question', '待查', 'Open question'],
  ['timeline.correction', '更正', 'Correction'],
  ['timeline.decision', '决策', 'Decision'],
  ['timeline.review', '复盘', 'Review'],
  ['aiAnalysis', 'AI 分析', 'AI analysis'],
  ['correctedMark', '已更正 →', 'Corrected →'],
  ['viewSource', '查看原文', 'View source'],
  ['openSession', '打开会话', 'Open session'],
  ['correctBtn', '纠错', 'Correct'],
  ['editDecisionBtn', '编辑', 'Edit'],
  ['decisionModalTitle', '记录决策', 'Record decision'],
  ['decisionKind', '类型', 'Type'],
  ['decisionTitle', '标题（选填）', 'Title (optional)'],
  ['decisionBody', '正文', 'Body'],
  ['decisionCount', '{n}/2000', '{n}/2000'],
  ['saveDecision', '保存', 'Save'],
  ['factModalTitle', '添加事实', 'Add fact'],
  ['factClaim', '事实内容', 'Claim'],
  ['factStance', '作用方向', 'Stance'],
  ['factDate', '事实日期（YYYY-MM-DD）', 'Fact date (YYYY-MM-DD)'],
  ['factUrl', '原文链接（选填）', 'Source URL (optional)'],
  ['saveFact', '保存', 'Save'],
  ['correctModalTitle', '更正证据', 'Correct evidence'],
  ['correctClaim', '更正后的表述', 'Corrected statement'],
  ['saveCorrection', '保存', 'Save'],
  ['editDecisionTitle', '编辑决策', 'Edit decision'],
  ['editThesisTitle', '编辑核心逻辑', 'Edit core logic'],
  ['assumptionsHint', '每行一条，最多 5 条', 'One per line, up to 5'],
  ['catalystsHint', '每行一条，可写 日期 YYYY-MM-DD', 'One per line, optionally with YYYY-MM-DD'],
  ['triggersHint', '每行一条，1–5 条', 'One per line, 1–5'],
  ['nextReviewHint', '按 YYYY-MM-DD 填写或从菜单选择', 'Use YYYY-MM-DD or pick from the menu'],
  ['nextWeek', '一周后', 'In one week'],
  ['twoWeeks', '两周后', 'In two weeks'],
  ['oneMonth', '一月后', 'In one month'],
  ['oneQuarter', '一季后', 'In one quarter'],
  ['customDays', '自定义天数', 'Custom days'],
  ['daysLabel', '天数', 'Days'],
  ['editDecisionAccept', '保存并接受', 'Save and accept'],
  ['editProposalTitle', '修改后接受建议', 'Edit and accept suggestion'],
  ['proposalValueLabel', '建议值', 'Suggested value'],
  ['proposalRationaleLabel', '说明', 'Rationale'],
  ['proposalCheckLabel', '验证指标', 'Verification check'],
  ['proposalDecisionTitle', '标题', 'Title'],
  ['proposalDecisionBody', '正文', 'Body'],
  ['newThesisTitle', '自己写一条投资逻辑', 'Write a thesis'],
  ['subjectKind', '类型', 'Type'],
  ['subjectCode', '代码（证券必填）', 'Code (required for securities)'],
  ['subjectName', '名称', 'Name'],
  ['saveThesis', '创建', 'Create'],
  ['researchSession', '打开研究会话', 'Open research session'],
  ['exportTitle', '导出投资纪律', 'Export investment discipline'],
  ['exportNote', '未确认的 AI 建议和 AI 草案不会出现在 Markdown 里；完整备份包含全部数据。', 'Unconfirmed AI suggestions and drafts are not included in Markdown; the full backup includes everything.'],
  ['copyMarkdown', '复制 Markdown', 'Copy Markdown'],
  ['downloadMarkdown', '下载 Markdown', 'Download Markdown'],
  ['downloadBackup', '下载完整备份', 'Download full backup'],
  ['exportCopied', '已复制，可直接粘贴给其他 AI', 'Copied — paste it into any AI'],
  ['exporting', '导出中…', 'Exporting…'],
  ['exportFailed', '导出失败', 'Export failed'],
  ['emptyThesisGuideCopied', '已复制引导语', 'Prompt copied'],
  ['copyFailed', '复制失败', 'Copy failed'],
  ['help.objective', '这笔钱主要想怎么用：保住本金、稳健增值、积极成长、主要拿分红，或先学习。', 'What this money is mainly for: preserving it, steady growth, aggressive growth, income, or learning.'],
  ['help.horizon', '这笔钱大概多久不用。期限越短，越不适合波动大的机会。', 'How long this money can stay invested. The shorter the horizon, the less it suits volatile ideas.'],
  ['help.liquidity', '未来一两年里，你是否可能要从这笔钱里取一部分出来用。', 'Whether you may need to take part of this money out in the next year or two.'],
  ['help.max_drawdown_pct', '账户从高点往下跌，最多亏多少你还能按原计划拿住。', 'How much you can watch your account fall from its peak and still stick to the plan.'],
  ['help.exclusions', '明确不想碰的行业、主题、市场或标的；AI 找机会时会直接排除。', 'Industries, themes, markets or instruments you do not want to touch; the AI excludes them when looking for ideas.'],
  ['help.allowed_markets', '哪些市场和工具可以进入研究和提醒；没填之前，AI 不会默认你什么都看。', 'Which markets and tools may enter research and alerts; until filled, the AI will not assume you follow everything.'],
  ['help.concentration', '你给自己定的上限，比如单只标的不超过多少、同一行业不超过多少；AI 在组合复盘时对照提醒，不会替你交易。', 'Your own limits, such as the most in one stock or one industry; the AI reminds you in portfolio reviews and never trades for you.'],
  ['help.other_constraints', '其他想长期执行的个人规则，比如不碰 ST、不用杠杆、不追涨停。', 'Other personal rules you want to keep, such as no ST stocks, no leverage, no chasing limit-ups.'],
  ['help.investment_styles', '你更认可哪类方法：价值、稳健成长、积极成长、红利、指数或逆向；它影响 AI 用什么视角研究机会、写机会卡。', 'Which approaches you favor: value, steady growth, aggressive growth, dividend, index or contrarian; this shapes how the AI researches ideas.'],
  ['help.capability_circle', '你看得懂、愿意花时间看的行业或生意；能力圈之外的机会，AI 会明确提醒“不在你的能力圈内”。', 'Industries or businesses you understand and want to follow; for ideas outside it, the AI will say so clearly.'],
  ['help.review_cadence', '多久按这份投资纪律重新检查一次投资逻辑和组合；AI 用它推荐下次复核时间，不会自动改动你已有的自动化任务时间。', 'How often to review theses and the portfolio by this discipline; the AI uses it to suggest the next review date and never changes existing scheduled tasks.'],
  ['help.status', '完好：关键指标都在范围内；承压：有不利变化或指标越线，但核心逻辑未必推翻；受损：证伪条件已触发；证据不足：关键数据缺失或过期。', 'Intact: key metrics are in range; Weakened: something adverse happened or a metric is out of range but the thesis is not disproved; Broken: an invalidation trigger fired; Insufficient evidence: key data is missing or stale.'],
  ['help.core_logic', '用几句话写清为什么关注它；核心观点、核心假设、催化剂和证伪条件。', 'A few sentences on why you follow it: the one-liner, assumptions, catalysts and invalidation triggers.'],
  ['help.one_liner', '一句话：你认为会发生什么，市场可能忽略了什么。', 'One sentence: what you think will happen and what the market may be missing.'],
  ['help.assumptions', '这个判断成立必须依赖的条件。', 'The conditions this view depends on.'],
  ['help.catalysts', '近期可能让逻辑被验证的事件或时间点。', 'Events or dates that may soon test the thesis.'],
  ['help.invalidation_triggers', '出现哪些情况就说明当初看错了，而不是正常波动。', 'What would prove the original view wrong rather than just noise.'],
  ['help.checks', '接下来盯哪些数字或事件、达到什么标准；数据过期不能作为“完好”的依据。', 'Which numbers or events to watch and what target they must meet; stale data cannot support "Intact".'],
  ['help.next_review', '下一次重新核对这些指标和逻辑的日期。', 'The next date to re-check these metrics and the thesis.'],
  ['help.timeline', '按时间记下证据、指标核验结果和你的决策。', 'Evidence, check results and your decisions, in time order.'],
  ['help.draft', 'AI 起草的投资逻辑，还没经过你确认。', 'A thesis drafted by the AI, not yet confirmed by you.'],
  ['help.pending', 'AI 想修改你已确认的内容或提交新草案，接受后才会生效。', 'Changes the AI wants to make to confirmed content or a new draft; they take effect after you accept.'],
  ['help.archived', '不再跟踪的逻辑和原因，留作日后复盘。', 'Theses no longer tracked, with the reason, kept for later review.'],
  ['help.revisions', '这份投资纪律每一次修改的时间、前后变化和原因。', 'Each change to this investment discipline: when, what changed and why.'],
  ['unsavedPrompt', '有未保存的修改', 'Unsaved changes'],
  ['unsavedContinue', '继续编辑', 'Keep editing'],
  ['unsavedDiscard', '放弃', 'Discard'],
  ['statusDrift', '{date} 确认的；最近有 {n} 个验证指标过期/越线，建议复核对状态的影响。', 'Confirmed on {date}; {n} verification checks are stale or breached — review whether the status still holds.'],
  ['singleMaxShort', '单只', 'Single stock'],
  ['industryMaxShort', '单一行业', 'Single industry'],
  ['error.invalid_query', '输入不被接受', 'Input not accepted'],
  ['error.not_found', '找不到对应内容', 'Not found'],
  ['error.thesis_archived', '已归档的投资逻辑不能再修改', 'Archived theses cannot be changed'],
  ['error.thesis_exists', '这个标的已有进行中的投资逻辑', 'A thesis for this subject already exists'],
  ['error.clause_changed', '这条条款已被修改', 'This clause has changed'],
  ['error.version_conflict', '投资逻辑已有新版本', 'The thesis has a newer version'],
  ['error.status_gate_failed', '状态还不能这样改', 'This status is not allowed yet'],
  ['error.no_change', '没有变化', 'Nothing changed'],
  ['error.duplicate', '已存在相同条目', 'This item already exists'],
  ['error.field_invalid', '填写内容不符合要求', 'The field is invalid'],
  ['error.memory_full', '记录数量已达上限', 'Storage limit reached'],
  ['error.evidence_limit', '跟踪记录已达上限', 'Timeline limit reached'],
  ['error.draft_limit', 'AI 草案已达上限', 'Draft limit reached'],
  ['error.forbidden', '这个操作只能由你在页面完成', 'This action must be done by you in the page'],
  ['error.watchlist_unavailable', '自选股服务暂时不可用', 'Watchlist service unavailable'],
  ['error.ips_unavailable', '投资纪律服务暂时不可用', 'Investment discipline service unavailable'],
  ['error.store_unavailable', '投资纪律存储暂时不可用', 'Investment discipline storage unavailable'],
  ['error.list_full', '自选股最多 {max} 条，先删一条再加', 'The watchlist holds at most {max} symbols — remove one first'],
  ['error.unauthorized', '登录状态已失效：请先回到宿主窗口重新登录', 'Session expired — sign back in to the host first'],
  ['error.method_not_allowed', '不支持这个请求方法', 'Method not allowed'],
  ['error.ambiguous', '命中多条，请再具体一些', 'Multiple matches — be more specific'],
  ['error.credential_missing', '数据源密钥未配置', 'Data source key is not configured'],
  ['error.rate_limited', '请求过于频繁，请稍后再试', 'Rate limited — try again later'],
  ['error.fuyao_unavailable', '行情服务暂时不可用', 'Quote service unavailable'],
  ['error.tencent_unavailable', '行情服务暂时不可用', 'Quote service unavailable'],
  ['error.generic', '操作失败，请稍后再试', 'Action failed — try again later'],
]

const zh = Object.fromEntries(DICTIONARY.map(([key, value]) => [key, value]))
const en = Object.fromEntries(DICTIONARY.map(([key, _zh, value]) => [key, value]))

function formatText(t, key, params) {
  let text = t(key)
  for (const [name, value] of Object.entries(params ?? {})) text = text.replace(new RegExp(`\\{${name}\\}`, 'g'), String(value))
  return text
}

function pad2(value) { return String(value).padStart(2, '0') }

function dateParts(ms) {
  const d = new Date(ms)
  return { y: d.getFullYear(), m: pad2(d.getMonth() + 1), d: pad2(d.getDate()) }
}

function formatDate(ms, now) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return ''
  const p = dateParts(ms)
  const n = typeof now === 'number' ? dateParts(now) : null
  return n !== null && n.y === p.y ? `${p.m}-${p.d}` : `${p.y}-${p.m}-${p.d}`
}

function fullDate(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return ''
  const p = dateParts(ms)
  return `${p.y}-${p.m}-${p.d}`
}

function numberText(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return ''
  return String(Number(value.toFixed(6)))
}

function clauseLabel(t, clause) { return t(`clause.${clause}`) }

function clauseEmpty(clause, value) {
  if (clause === 'allowed_markets' || clause === 'investment_styles') return value === null || value === undefined
  if (clause === 'exclusions' || clause === 'other_constraints' || clause === 'capability_circle') return !Array.isArray(value) || value.length === 0
  if (clause === 'concentration') return value === null || value === undefined || (value.max_single_pct === null && value.max_industry_pct === null)
  return value === null || value === undefined
}

const CLAUSES = [
  { section: 'section.1', ids: ['objective', 'horizon', 'liquidity'] },
  { section: 'section.2', ids: ['max_drawdown_pct', 'exclusions', 'allowed_markets', 'concentration', 'other_constraints'] },
  { section: 'section.3', ids: ['investment_styles', 'capability_circle'] },
  { section: 'section.4', ids: ['review_cadence'] },
]
const CLAUSE_IDS = CLAUSES.flatMap((entry) => entry.ids)
const LIST_CLAUSES = ['exclusions', 'other_constraints', 'capability_circle']
const INLINE_CLAUSES = ['max_drawdown_pct', 'concentration', 'other_constraints', 'capability_circle']
const SINGLE_OPTIONS = {
  objective: ['preservation', 'steady_growth', 'growth', 'income', 'learning', 'other'],
  horizon: ['lt_1y', '1_3y', '3_5y', 'gt_5y', 'layered'],
  liquidity: ['none', 'within_1y', 'within_1_3y'],
  review_cadence: ['weekly', 'biweekly', 'monthly', 'quarterly'],
}
const MARKETS = ['a-share', 'hk', 'us', 'etf']
const STYLES = ['value', 'steady_growth', 'growth', 'dividend', 'index', 'contrarian']
const EXCLUSION_KINDS = ['industry', 'theme', 'market']
const STANCES = ['supports', 'weakens', 'neutral', 'unclear']
const ARCHIVE_REASONS = ['invalidated', 'abandoned', 'expired', 'superseded']
const CHECK_MODES = ['auto', 'ai_assisted', 'user_confirm']
const THRESHOLD_OPS = ['>=', '>', '<=', '<', 'between', 'change_pct']
const STATUS_VALUES = ['INTACT', 'WEAKENED', 'BROKEN', 'INSUFFICIENT_EVIDENCE']

function clauseDisplay(t, policy, clause) {
  const value = policy[clause]
  if (clauseEmpty(clause, value)) {
    if (clause === 'allowed_markets' && Array.isArray(value)) return t('unspecified')
    if (clause === 'concentration') return t('notSetOptional')
    return t('notFilled')
  }
  if (clause === 'objective' || clause === 'horizon' || clause === 'liquidity') {
    const key = clause === 'horizon' ? value.bucket : value.kind
    const label = t(`opt.${clause === 'horizon' ? 'horizon' : clause}.${key}`)
    return value.note ? `${label}（${value.note}）` : label
  }
  if (clause === 'review_cadence') return t(`opt.cadence.${value}`)
  if (clause === 'max_drawdown_pct') return `${numberText(value)}%`
  if (clause === 'exclusions') return value.map((item) => item.value).join(' · ')
  if (clause === 'other_constraints' || clause === 'capability_circle') return value.map((item) => item.text).join(' · ')
  if (clause === 'allowed_markets') return value.length === 0 ? t('unspecified') : value.map((entry) => t(`opt.market.${entry}`)).join(' · ')
  if (clause === 'investment_styles') return value.map((entry) => t(`opt.style.${entry}`)).join(' · ')
  if (clause === 'concentration') {
    const parts = []
    if (value.max_single_pct !== null && value.max_single_pct !== undefined) parts.push(`${t('singleMaxLabel').replace(' (%)', '')} ≤ ${numberText(value.max_single_pct)}%`)
    if (value.max_industry_pct !== null && value.max_industry_pct !== undefined) parts.push(`${t('industryMaxLabel').replace(' (%)', '')} ≤ ${numberText(value.max_industry_pct)}%`)
    return parts.join(' · ')
  }
  return ''
}

function todayDate(ms) {
  const p = dateParts(ms)
  return `${p.y}-${p.m}-${p.d}`
}

function addDaysDate(days) {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

function addDaysFrom(dateString, days) {
  const base = typeof dateString === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateString) ? new Date(`${dateString}T12:00:00`) : new Date()
  base.setDate(base.getDate() + days)
  return `${base.getFullYear()}-${pad2(base.getMonth() + 1)}-${pad2(base.getDate())}`
}

// ── HTTP ─────────────────────────────────────────────────────────────────────

async function apiCall(path, { query, body, signal, raw = false } = {}) {
  const url = query ? `${ROUTE}${path}?${query}` : `${ROUTE}${path}`
  const init = body === undefined
    ? { method: 'GET', cache: 'no-store', credentials: 'same-origin', signal }
    : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin', signal }
  const response = await fetch(url, init)
  const text = await response.text()
  let payload = {}
  try { payload = text.length > 0 ? JSON.parse(text) : {} } catch { payload = {} }
  if (response.ok === true && (raw === true || payload.ok === true)) return payload
  const code = typeof payload.code === 'string' && payload.code.length > 0
    ? payload.code
    : (response.status === 401 || response.status === 403) ? 'unauthorized' : 'store_unavailable'
  const error = new Error(code)
  error.code = code
  error.detail = typeof payload.message === 'string' && payload.message.length > 0 ? payload.message : null
  error.messageText = error.detail
  for (const key of ['current_value', 'current_clause_hash', 'current_version', 'details', 'limit', 'item_id', 'thesis_id', 'confirmed', 'field']) {
    if (payload[key] !== undefined) error[key] = payload[key]
  }
  throw error
}

function errorText(t, error) {
  if (!error) return ''
  if (error.code === 'status_gate_failed' && error.detail) return error.detail
  if (error.code === 'list_full') return formatText(t, 'error.list_full', { max: error.limit ?? 30 })
  const key = `error.${error.code}`
  const text = t(key)
  if (text !== key) return text
  return error.detail || error.messageText || t('error.generic')
}

function copyText(text) {
  try {
    const clip = globalThis.navigator?.clipboard
    if (clip && typeof clip.writeText === 'function') return Promise.resolve(clip.writeText(text)).then(() => true, () => false)
  } catch { /* fall through */ }
  return Promise.resolve(false)
}

function downloadText(filename, content, mime) {
  try {
    const doc = globalThis.document
    if (!doc || typeof doc.createElement !== 'function') return false
    const link = doc.createElement('a')
    link.href = `data:${mime};charset=utf-8,${encodeURIComponent(content)}`
    link.download = filename
    link.style.display = 'none'
    const host = doc.body ?? doc.head
    if (host && typeof host.appendChild === 'function') host.appendChild(link)
    if (typeof link.click === 'function') link.click()
    if (typeof link.remove === 'function') link.remove()
    return true
  } catch {
    return false
  }
}

function missingOf(policy) {
  return CLAUSE_IDS
    .filter((clause) => clauseEmpty(clause, policy?.[clause]))
    .map((clause) => ({ clause, label: clause }))
}

// ── model ───────────────────────────────────────────────────────────────────

const blank = () => ({
  loading: true,
  loadError: null,
  unavailable: false,
  as_of_date: null,
  policy: null,
  clause_hashes: {},
  version: 0,
  missing_clauses: [],
  filled_count: 0,
  pending_policy_count: 0,
  pending_schedule_count: 0,
  policyProposals: [],
  revisions: [],
  revisionsTotal: 0,
  revisionsOpen: false,
  revisionsLimit: 5,
  theses: [],
  thesesLoaded: false,
  thesesLoading: false,
  thesesError: null,
  archivedTheses: [],
  archivedLoaded: false,
  archivedOpen: false,
  archivedLoading: false,
  detail: null,
  detailLoading: false,
  detailError: null,
  errors: {},
  busy: false,
  toast: null,
})

class IpsModel {
  constructor() {
    this.store = createSnapshotStore(blank())
    this.timer = null
    this.readSeq = 0
    this.controller = null
  }

  get state() { return this.store }
  get snapshot() { return this.store.getSnapshot() }
  patch(changes) { this.store.update((draft) => Object.assign(draft, changes)) }

  report(scope, error) { this.patch({ errors: { ...(this.snapshot.errors ?? {}), [scope]: error } }) }
  clear(scope) {
    const next = { ...(this.snapshot.errors ?? {}) }
    if (scope in next) { delete next[scope]; this.patch({ errors: next }) }
  }

  dispose() {
    if (this.timer !== null) { clearTimeout(this.timer); this.timer = null }
    if (this.controller) { try { this.controller.abort() } catch { /* ignore */ } this.controller = null }
  }

  showToast(key, params = null, undo = null) {
    if (this.timer !== null) { clearTimeout(this.timer); this.timer = null }
    this.patch({ toast: { key, params, undo } })
    if (typeof setTimeout === 'function') {
      this.timer = setTimeout(() => { this.timer = null; this.patch({ toast: null }) }, 5000)
    }
  }

  dismissToast() { this.dispose(); this.patch({ toast: null }) }

  // One monotonically increasing ticket for every read; a superseded answer is never applied.
  nextRead() {
    const seq = ++this.readSeq
    if (this.controller) { try { this.controller.abort() } catch { /* ignore */ } }
    this.controller = typeof AbortController === 'function' ? new AbortController() : null
    return { seq, signal: this.controller?.signal }
  }
  current(seq) { return seq === this.readSeq }

  async start() { return this.refresh() }

  async refresh({ quiet = false } = {}) {
    if (!quiet) this.patch({ loading: this.snapshot.policy === null, loadError: null, unavailable: false })
    const { seq, signal } = this.nextRead()
    try {
      const ov = await apiCall('/overview', { signal })
      if (!this.current(seq)) return
      if (!ov || ov.policy === null || typeof ov.policy !== 'object') {
        const error = new Error('store_unavailable')
        error.code = 'store_unavailable'
        if (this.snapshot.policy !== null) this.patch({ loading: false, unavailable: true })
        else this.patch({ loading: false, loadError: error })
        return
      }
      this.patch({
        loading: false,
        loadError: null,
        unavailable: false,
        as_of_date: ov.as_of_date,
        policy: ov.policy,
        clause_hashes: ov.clause_hashes ?? {},
        version: ov.version,
        missing_clauses: ov.missing_clauses ?? [],
        filled_count: ov.filled_count ?? 0,
        pending_policy_count: ov.pending_policy_count ?? 0,
        pending_schedule_count: ov.pending_schedule_count ?? 0,
      })
      try {
        const proposals = await apiCall('/proposals', { query: 'status=pending&limit=100', signal })
        if (this.current(seq)) this.patch({ policyProposals: (proposals.items ?? []).filter((entry) => entry.scope === 'policy' && entry.status === 'pending') })
      } catch { /* inline suggestions are best-effort; the policy still renders */ }
      try {
        const rev = await apiCall('/policy/revisions', { query: `limit=${Math.max(this.snapshot.revisionsLimit, 10)}`, signal })
        if (this.current(seq)) this.patch({ revisions: rev.items ?? [], revisionsTotal: rev.total ?? 0 })
      } catch { /* revision history is best-effort */ }
    } catch (error) {
      if (!this.current(seq)) return
      if (this.snapshot.policy !== null) {
        this.patch({ loading: false, unavailable: error.code === 'store_unavailable' || error.code === 'ips_unavailable' })
      } else {
        this.patch({ loading: false, loadError: error })
      }
    }
  }

  async loadTheses() {
    this.patch({ thesesLoading: true, thesesError: null })
    const { seq, signal } = this.nextRead()
    try {
      const res = await apiCall('/theses', { query: 'lifecycle=active&limit=100', signal })
      if (!this.current(seq)) return
      this.patch({ theses: res.items ?? [], thesesLoaded: true, thesesLoading: false })
    } catch (error) {
      if (!this.current(seq)) return
      this.patch({ thesesLoading: false, thesesError: error, thesesLoaded: true })
    }
  }

  async loadArchived() {
    this.patch({ archivedLoading: true })
    const { seq, signal } = this.nextRead()
    try {
      const res = await apiCall('/theses', { query: 'lifecycle=archived&limit=100', signal })
      if (!this.current(seq)) return
      this.patch({ archivedTheses: res.items ?? [], archivedLoaded: true, archivedLoading: false })
    } catch (error) {
      if (!this.current(seq)) return
      this.patch({ archivedLoading: false })
      this.report('load:archived', error)
    }
  }

  async setArchivedOpen(open) {
    this.patch({ archivedOpen: open })
    if (open && !this.snapshot.archivedLoaded) await this.loadArchived()
  }

  async loadRevisions(limit) {
    const { seq, signal } = this.nextRead()
    try {
      const res = await apiCall('/policy/revisions', { query: `limit=${limit}`, signal })
      if (!this.current(seq)) return
      this.patch({ revisions: res.items ?? [], revisionsTotal: res.total ?? 0, revisionsLimit: limit, revisionsOpen: true })
    } catch (error) {
      if (!this.current(seq)) return
      this.report('load:revisions', error)
    }
  }

  async clearRevisions() {
    const res = await apiCall('/policy/revisions/clear', { body: { confirm: true } })
    this.patch({ revisions: [], revisionsTotal: 0, revisionsOpen: false })
    return res
  }

  async openThesis(id) {
    // Never keep another thesis rendered while the requested one loads or fails.
    this.patch({
      detailLoading: true,
      detailError: null,
      ...(this.snapshot.detail?.thesis?.id === id ? {} : { detail: null }),
    })
    const { seq, signal } = this.nextRead()
    try {
      const detail = await apiCall(`/theses/${encodeURIComponent(id)}`, { signal })
      if (!this.current(seq)) return null
      this.patch({ detail, detailLoading: false })
      return detail
    } catch (error) {
      if (!this.current(seq)) return null
      this.patch({ detailLoading: false, detailError: error })
      return null
    }
  }

  async refreshDetail(id) {
    if (!id) return null
    const { seq, signal } = this.nextRead()
    try {
      const detail = await apiCall(`/theses/${encodeURIComponent(id)}`, { signal })
      if (!this.current(seq)) return null
      this.patch({ detail, detailError: null })
      return detail
    } catch (error) {
      if (!this.current(seq)) return null
      this.report(`detail:${id}`, error)
      return null
    }
  }

  async loadTimeline(id, cursor) {
    const { seq, signal } = this.nextRead()
    const query = `limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
    try {
      const res = await apiCall(`/theses/${encodeURIComponent(id)}/timeline`, { query, signal })
      if (!this.current(seq)) return res
      const detail = this.snapshot.detail
      if (detail === null || detail.thesis?.id !== id) return res
      const existing = Array.isArray(detail.timeline) ? detail.timeline : []
      const seen = new Set(existing.map((item) => `${item.type}:${item.id}`))
      const merged = [...existing]
      for (const item of res.items ?? []) {
        const key = `${item.type}:${item.id}`
        if (seen.has(key)) continue
        seen.add(key)
        merged.push(item)
      }
      this.patch({ detail: { ...detail, timeline: merged, next_cursor: res.next_cursor ?? null } })
      return res
    } catch (error) {
      if (this.current(seq)) this.report(`timeline:${id}`, error)
      return null
    }
  }

  async reloadAll(id) {
    await this.refresh({ quiet: true })
    if (id) await this.refreshDetail(id)
    else if (this.snapshot.thesesLoaded) await this.loadTheses()
  }

  async action(task, { scope = 'action', report = false, reloadThesisId } = {}) {
    if (report) this.clear(scope)
    this.patch({ busy: true })
    try {
      const result = await task()
      this.patch({ busy: false })
      if (reloadThesisId !== undefined) await this.reloadAll(reloadThesisId)
      return result
    } catch (error) {
      this.patch({ busy: false })
      if (report) this.report(scope, error)
      throw error
    }
  }

  async editClause(clause, value, baseHash) {
    return this.action(async () => {
      const res = await apiCall('/policy/edit', { body: { clause, value, base_clause_hash: baseHash } })
      const nextMissing = missingOf(res.policy)
      this.patch({
        policy: res.policy,
        version: res.version,
        clause_hashes: res.clause_hashes ?? { ...this.snapshot.clause_hashes, [clause]: res.clause_hash },
        missing_clauses: nextMissing.map((entry) => ({ clause: entry.clause, label: entry.clause })),
        filled_count: CLAUSE_IDS.length - nextMissing.length,
      })
      return res
    }, { scope: `clause:${clause}` })
  }

  async resolveProposal(id, decision, edits, note, thesisId) {
    return this.action(async () => {
      const body = { decision }
      if (edits !== undefined) body.edits = edits
      if (typeof note === 'string' && note.length > 0) body.note = note
      const res = await apiCall(`/proposals/${encodeURIComponent(id)}/resolve`, { body })
      if (res.policy) {
        const nextMissing = missingOf(res.policy)
        const policyProposals = (this.snapshot.policyProposals ?? []).filter((entry) => entry.id !== id)
        this.patch({
          policy: res.policy, version: res.policy.version, clause_hashes: res.clause_hashes ?? this.snapshot.clause_hashes,
          missing_clauses: nextMissing.map((entry) => ({ clause: entry.clause, label: entry.clause })),
          filled_count: CLAUSE_IDS.length - nextMissing.length,
          policyProposals,
          pending_policy_count: Math.max(0, (this.snapshot.pending_policy_count ?? 0) - 1),
        })
      } else if (this.snapshot.detail && Array.isArray(this.snapshot.detail.pending_proposals)) {
        const detail = this.snapshot.detail
        this.patch({ detail: { ...detail, pending_proposals: detail.pending_proposals.filter((entry) => entry.id !== id) } })
      }
      return res
    }, { scope: `proposal:${id}`, reloadThesisId: thesisId ?? this.snapshot.detail?.thesis?.id })
  }

  async createThesis(input) {
    return this.action(async () => {
      const res = await apiCall('/theses', { body: input })
      await this.loadTheses()
      return res
    }, { scope: 'createThesis', report: true })
  }

  async updateThesis(id, patch, baseVersion) {
    return this.action(async () => {
      const res = await apiCall(`/theses/${encodeURIComponent(id)}`, { body: { patch, base_version: baseVersion } })
      return res
    }, { scope: `thesis:${id}`, report: true, reloadThesisId: id })
  }

  async confirmDraft(id, baseVersion) {
    return this.action(async () => {
      const res = await apiCall(`/theses/${encodeURIComponent(id)}/confirm`, { body: { base_version: baseVersion } })
      return res
    }, { scope: `confirm:${id}`, reloadThesisId: id })
  }

  async rejectDraft(id) {
    return this.action(async () => {
      const res = await apiCall(`/theses/${encodeURIComponent(id)}/reject-draft`, { body: {} })
      this.patch({ detail: null })
      return res
    }, { scope: `reject:${id}` })
  }

  async setStatus(id, value, rationale) {
    return this.action(async () => {
      return apiCall(`/theses/${encodeURIComponent(id)}/status`, { body: { value, ...(rationale ? { rationale } : {}) } })
    }, { scope: `status:${id}`, report: true, reloadThesisId: id })
  }

  async setLifecycle(id, lifecycle, archivedReason) {
    return this.action(async () => {
      return apiCall(`/theses/${encodeURIComponent(id)}/lifecycle`, { body: { lifecycle, ...(archivedReason ? { archived_reason: archivedReason } : {}) } })
    }, { scope: `lifecycle:${id}`, report: true, reloadThesisId: id })
  }

  async addToWatchlist(id) {
    return this.action(async () => apiCall(`/theses/${encodeURIComponent(id)}/watch`, { body: {} }), { scope: `watch:${id}`, report: true, reloadThesisId: id })
  }

  async forgetThesis(id) {
    return this.action(async () => {
      const res = await apiCall('/forget', { body: { target_type: 'thesis', target_id: id, confirm: true } })
      this.patch({ detail: null })
      await this.loadTheses()
      return res
    }, { scope: `forget:${id}` })
  }

  async addCheck(thesisId, check) {
    return this.action(async () => apiCall('/checks', { body: { thesis_id: thesisId, ...check } }), { scope: `check:${thesisId}`, reloadThesisId: thesisId })
  }

  async updateCheck(checkId, patch, baseVersion, thesisId) {
    return this.action(async () => apiCall(`/checks/${encodeURIComponent(checkId)}`, { body: { patch, base_version: baseVersion } }), { scope: `check:${checkId}`, reloadThesisId: thesisId })
  }

  async retireCheck(checkId, thesisId) {
    return this.action(async () => apiCall(`/checks/${encodeURIComponent(checkId)}/retire`, { body: {} }), { scope: `check:${checkId}`, report: true, reloadThesisId: thesisId })
  }

  async addDecision(input) {
    return this.action(async () => apiCall('/decisions', { body: input }), { scope: `decision:${input.thesis_id}`, reloadThesisId: input.thesis_id })
  }

  async editDecision(id, patch, thesisId) {
    return this.action(async () => apiCall(`/decisions/${encodeURIComponent(id)}`, { body: patch }), { scope: `decision:${id}`, reloadThesisId: thesisId })
  }

  async addEvidence(input) {
    return this.action(async () => apiCall('/evidence', { body: input }), { scope: `evidence:${input.thesis_id}`, reloadThesisId: input.thesis_id })
  }

  async correctEvidence(id, patch, thesisId) {
    return this.action(async () => apiCall(`/evidence/${encodeURIComponent(id)}/correct`, { body: patch }), { scope: `evidence:${id}`, reloadThesisId: thesisId })
  }

  async fetchMarkdown() {
    const res = await apiCall('/export', { query: 'format=markdown' })
    return res
  }

  async fetchBackup() {
    const backup = await apiCall('/export', { query: 'format=json', raw: true })
    return backup
  }

  async copyMarkdown() {
    try {
      const res = await this.fetchMarkdown()
      const ok = await copyText(res.content)
      this.showToast(ok ? 'exportCopied' : 'copyFailed')
      return ok
    } catch (error) {
      this.report('export', error)
      return false
    }
  }

  async downloadMarkdown() {
    try {
      const res = await this.fetchMarkdown()
      downloadText(res.filename, res.content, 'text/markdown')
      return true
    } catch (error) {
      this.report('export', error)
      return false
    }
  }

  async downloadBackup() {
    try {
      const backup = await this.fetchBackup()
      const stamp = typeof backup.exported_at === 'number' ? fullDate(backup.exported_at) : todayDate(Date.now())
      const { ok: _ok, ...clean } = backup
      downloadText(`capital-ips-backup-${stamp}.json`, JSON.stringify(clean, null, 2), 'application/json')
      return true
    } catch (error) {
      this.report('export', error)
      return false
    }
  }
}

// ── UI helpers ──────────────────────────────────────────────────────────────

function valueTextOf(t, value, clause) {
  if (value === null || value === undefined) return t('notFilled')
  if (clause === 'allowed_markets') {
    if (Array.isArray(value) && value.length === 0) return t('unspecified')
    return value.map((entry) => t(`opt.market.${entry}`)).join(' · ')
  }
  if (clause === 'investment_styles') return value.map((entry) => t(`opt.style.${entry}`)).join(' · ')
  if (clause === 'exclusions') return value.map((entry) => entry.value).join(' · ')
  if (clause === 'other_constraints' || clause === 'capability_circle') return value.map((entry) => entry.text).join(' · ')
  if (clause === 'max_drawdown_pct') return `${numberText(value)}%`
  if (clause === 'concentration') {
    const parts = []
    if (typeof value.max_single_pct === 'number') parts.push(`${t('singleMaxShort')} ≤ ${numberText(value.max_single_pct)}%`)
    if (typeof value.max_industry_pct === 'number') parts.push(`${t('industryMaxShort')} ≤ ${numberText(value.max_industry_pct)}%`)
    return parts.length > 0 ? parts.join(' · ') : t('notSetOptional')
  }
  if (clause === 'objective') return `${t(`opt.objective.${value.kind}`)}${value.note ? `（${value.note}）` : ''}`
  if (clause === 'horizon') return `${t(`opt.horizon.${value.bucket}`)}${value.note ? `（${value.note}）` : ''}`
  if (clause === 'liquidity') return `${t(`opt.liquidity.${value.kind}`)}${value.note ? `（${value.note}）` : ''}`
  if (clause === 'review_cadence') return t(`opt.cadence.${value}`)
  return String(value)
}

function proposalTitle(t, proposal) {
  const targetLabel = proposal.target_title || (proposal.target?.clause ? clauseLabel(t, proposal.target.clause) : '')
  if (proposal.type === 'update_policy') {
    const op = proposal.payload?.op
    if (op === 'add') {
      const item = proposal.payload?.value || {}
      const name = item.value ?? item.text ?? ''
      return t('suggestNew').replace('{name}', name)
    }
    if (op === 'remove') return t('suggestRemove')
    return t('suggestSet').replace('{label}', targetLabel || '')
  }
  if (proposal.type === 'set_status') {
    const before = proposal.diff?.find((entry) => entry.path === 'status.value')?.before ?? proposal.diff?.[0]?.before
    const after = proposal.diff?.find((entry) => entry.path === 'status.value')?.after ?? proposal.payload?.value
    return t('suggestStatus').replace('{before}', t(`opt.status.${before}`)).replace('{after}', t(`opt.status.${after}`))
  }
  if (proposal.type === 'update_thesis') return t('suggestUpdateThesis')
  if (proposal.type === 'add_check') return t('suggestAddCheck')
  if (proposal.type === 'update_check') return t('suggestUpdateCheck')
  if (proposal.type === 'retire_check') return t('suggestRetireCheck')
  if (proposal.type === 'set_lifecycle') return t('suggestArchive')
  if (proposal.type === 'record_decision') return t('suggestDecision')
  return t('badgeProposal')
}

function thesisDiffLabel(t, path) {
  if (!path) return t('diffChange')
  if (path === 'status.value') return t('statusLabel')
  if (path === 'core.one_liner') return t('oneLiner')
  if (path === 'core.next_review_date') return t('nextReview')
  if (path.includes('threshold')) return t('thresholdLabel')
  if (path.includes('check')) return t('checksTitle')
  if (path.includes('assumption')) return t('assumptions')
  if (path.includes('invalidation')) return t('invalidationTriggers')
  if (path.includes('catalyst')) return t('catalysts')
  return t('diffChange')
}

function thesisDiffValue(t, path, value) {
  if (value === null || value === undefined || value === '') return t('notFilled')
  if (path === 'status.value') return t(`opt.status.${value}`)
  if (Array.isArray(value)) return value.map((entry) => typeof entry === 'string' ? entry : entry.text ?? entry.value ?? entry.title ?? '').join(' · ')
  if (typeof value === 'object') return value.text ?? value.label ?? value.name ?? value.value ?? t('notFilled')
  return typeof value === 'number' || typeof value === 'boolean' ? String(value) : value
}

function proposalDiffRows(t, proposal, clause) {
  const diff = Array.isArray(proposal.diff) ? proposal.diff : []
  if (proposal.scope === 'policy') {
    const policyClause = clause ?? proposal.target?.clause ?? proposal.payload?.clause
    const before = diff[0]?.before ?? proposal.current_value
    const after = diff[0]?.after ?? proposal.payload?.value
    if (before === undefined && after === undefined) return []
    return [{ label: policyClause ? clauseLabel(t, policyClause) : t('diffChange'), before: valueTextOf(t, before, policyClause), after: valueTextOf(t, after, policyClause) }]
  }
  if (diff.length === 0) return []
  return diff.slice(0, 3).map((entry) => ({
    label: thesisDiffLabel(t, entry.path ?? entry.label),
    before: thesisDiffValue(t, entry.path, entry.before),
    after: thesisDiffValue(t, entry.path, entry.after),
  }))
}

function proposalBadgeLabel(t, proposal) {
  if (!proposal) return ''
  if (proposal.type === 'set_status') return t('badgeStatus')
  if (proposal.type === 'update_thesis') return t('badgeUpdate')
  if (proposal.type === 'add_check') return t('badgeAddCheck')
  return t('badgeProposal')
}

function timelineLabel(t, item) {
  if (item.type === 'decision') return t(item.kind === 'review' ? 'timeline.review' : 'timeline.decision')
  if (item.kind === 'kpi_observation') return t('timeline.kpi_observation')
  if (item.kind === 'open_question') return t('timeline.open_question')
  if (item.kind === 'correction') return t('timeline.correction')
  return t('timeline.evidence')
}

function evidenceStanceText(t, item) {
  if (item.kind === 'kpi_observation') return item.outcome === 'within' ? t('opt.freshness.fresh') : t('opt.freshness.breached_fresh')
  return t(`opt.stance.${item.stance ?? 'neutral'}`)
}

function thesisGroup(item) {
  if (item.lifecycle === 'archived' || item.group === 'archived') return 'archived'
  if (item.draft === true || item.group === 'pending' || (item.pending_count ?? 0) > 0) return 'pending'
  return 'tracking'
}

function statusTone(value) {
  if (value === 'INTACT') return 'intact'
  if (value === 'WEAKENED') return 'weakened'
  if (value === 'BROKEN') return 'broken'
  return 'insufficient'
}

function isNarrowViewport() {
  try {
    return typeof globalThis.matchMedia === 'function' ? globalThis.matchMedia('(max-width: 959px)').matches : true
  } catch {
    return true
  }
}

function missingLabel(t, code) { return t(`missing.${code}`) }

function checkLastText(t, check, now) {
  if (!check || !check.last_observation) return t('checkNever')
  const last = check.last_observation
  const date = formatDate(last.as_of, now)
  return formatText(t, 'lastObserved', { value: numberText(last.value), unit: check.kpi?.unit ?? '', date })
}

const CADENCE_DAYS = { weekly: 7, biweekly: 14, monthly: 30, quarterly: 90 }
function cadenceDays(cadence) { return CADENCE_DAYS[cadence] ?? 7 }
function defaultNextReview(cadence) { return addDaysDate(cadenceDays(cadence)) }

function focusElement(id) {
  const doc = globalThis.document
  if (doc && typeof doc.getElementById === 'function') doc.getElementById(id)?.focus?.()
}

function draftValidationError(t, clause, value) {
  if (clause === 'max_drawdown_pct' && value !== null && value !== undefined &&
      (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100)) return t('numberRange')
  if (clause === 'concentration') {
    const v = value ?? {}
    for (const key of ['max_single_pct', 'max_industry_pct']) {
      const n = v[key]
      if (n !== null && n !== undefined && (typeof n !== 'number' || !Number.isFinite(n) || n < 1 || n > 100)) return t('numberRange')
    }
    if (typeof v.max_single_pct === 'number' && typeof v.max_industry_pct === 'number' && v.max_single_pct > v.max_industry_pct) return t('concentrationOrder')
  }
  if (clause === 'objective' && value?.kind === 'other' && !(value.note ?? '').trim()) return t('noteRequired')
  if (clause === 'horizon' && value?.bucket === 'layered' && !(value.note ?? '').trim()) return t('noteRequired')
  return null
}

function MenuSelect({ t, label, value, options, onChange, open, setOpen, menuKey, disabled, className = 'ips-chip', align = 'start' }) {
  const isOpen = open === menuKey
  const current = options.find((option) => option.id === value)
  return h(Menu, {
    open: isOpen,
    anchor: h('button', {
      type: 'button', className, disabled,
      'aria-haspopup': 'menu', 'aria-expanded': isOpen ? 'true' : 'false',
      'aria-label': current ? `${label}：${current.label}` : label,
      onClick: () => setOpen(isOpen ? null : menuKey),
    },
      h('span', { className: 'ips-chip-value' }, current ? current.label : t('notFilled')),
      h(IconChevronDownOutlineRegular, { size: 13, 'aria-hidden': 'true' })),
    items: options.map((option) => ({ id: option.id, label: option.label })),
    selectedId: value,
    selection: 'check',
    onSelect: (id) => { setOpen(null); onChange(id) },
    onClose: () => setOpen(null),
    align,
    portal: true,
  })
}

function OptionGrid({ label, value, options, onChange, disabled, focusRef, toggle = false }) {
  const onKeyDown = (event) => {
    const key = event.key
    if (key !== 'ArrowRight' && key !== 'ArrowDown' && key !== 'ArrowLeft' && key !== 'ArrowUp') return
    const nodes = typeof event.currentTarget?.querySelectorAll === 'function'
      ? [...event.currentTarget.querySelectorAll('[role="radio"]')] : []
    if (nodes.length === 0) return
    const current = nodes.findIndex((node) => node.getAttribute('aria-checked') === 'true')
    const step = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : -1
    const next = (current + step + nodes.length) % nodes.length
    event.preventDefault?.()
    nodes[next].focus?.()
    onChange(options[next].id)
  }
  return h('div', {
    className: 'ips-option-grid', role: 'radiogroup', 'aria-label': label, onKeyDown,
  }, options.map((option, index) => {
    const selected = option.id === value
    const first = value == null && index === 0
    return h('button', {
      key: option.id,
      ref: selected || first ? focusRef : undefined,
      type: 'button', role: 'radio',
      'aria-checked': selected ? 'true' : 'false',
      tabIndex: selected || first ? 0 : -1,
      className: `ips-option${selected ? ' ips-option-selected' : ''}`,
      disabled,
      onClick: () => onChange(toggle && selected ? null : option.id),
    }, h('span', { className: 'ips-radio-mark', 'aria-hidden': 'true' }), option.label)
  }))
}

function HelpBubble({ t, helpKey, label, open, setOpen }) {
  const isOpen = open === helpKey
  const id = `ips-help-${helpKey}`
  const rootRef = useRef(null)
  const hint = t(`help.${helpKey}`)
  useEffect(() => {
    const doc = globalThis.document
    if (!isOpen || !doc || typeof doc.addEventListener !== 'function') return undefined
    const onPointerDown = (event) => {
      if (rootRef.current?.contains(event.target) !== true) setOpen(null)
    }
    doc.addEventListener('pointerdown', onPointerDown)
    return () => doc.removeEventListener('pointerdown', onPointerDown)
  }, [isOpen])
  return h('span', {
    ref: rootRef,
    className: 'ips-help-wrap',
    'data-open': isOpen ? 'true' : 'false',
    onBlur: (event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(null) },
    onKeyDown: (event) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setOpen(null)
      event.currentTarget.querySelector('button')?.focus?.()
    },
  },
    h('button', {
      type: 'button', className: 'ips-help-btn',
      'aria-label': `${label}：${hint}`,
      'aria-expanded': isOpen ? 'true' : 'false',
      'aria-controls': id,
      onClick: () => setOpen(isOpen ? null : helpKey),
    }, '?'),
    h('span', { id, className: 'ips-help-bubble', 'aria-hidden': 'true' }, hint))
}

function NextReviewPicker({ t, value, onChange, cadence, menuKey, open, setOpen, customDays, setCustomDays, disabled, label }) {
  const presets = [
    { id: 'week', label: t('nextWeek'), days: 7 },
    { id: 'twoweeks', label: t('twoWeeks'), days: 14 },
    { id: 'month', label: t('oneMonth'), days: 30 },
    { id: 'quarter', label: t('oneQuarter'), days: 90 },
    { id: 'custom', label: t('customDays') },
  ]
  const isOpen = open === menuKey
  const commitCustom = () => {
    const days = Number(customDays)
    if (Number.isFinite(days) && days > 0) onChange(addDaysDate(days))
    setCustomDays(null)
  }
  return h('div', { className: 'ips-inline' },
    h(Menu, {
      open: isOpen,
      anchor: h('button', {
        type: 'button', className: 'ips-chip', disabled,
        'aria-haspopup': 'menu', 'aria-expanded': isOpen ? 'true' : 'false',
        'aria-label': value ? `${label}：${value}` : label,
        onClick: () => setOpen(isOpen ? null : menuKey),
      },
        h('span', { className: 'ips-chip-value' }, value || t('notFilled')),
        h(IconChevronDownOutlineRegular, { size: 13, 'aria-hidden': 'true' })),
      items: presets.map((preset) => ({ id: preset.id, label: preset.label })),
      selectedId: customDays !== null ? 'custom' : undefined,
      selection: 'check',
      onSelect: (id) => {
        setOpen(null)
        const preset = presets.find((entry) => entry.id === id)
        if (id === 'custom') { setCustomDays(''); return }
        onChange(addDaysDate(preset.days))
        setCustomDays(null)
      },
      onClose: () => setOpen(null),
      portal: true,
    }),
    customDays !== null ? h('span', { className: 'ips-inline' },
      h('input', {
        type: 'number', className: 'ips-input', min: 1, max: 365, value: customDays, 'aria-label': t('daysLabel'),
        onChange: (event) => setCustomDays(event.target.value),
        onKeyDown: (event) => { if (event.key === 'Enter') { event.preventDefault?.(); commitCustom() } },
      }),
      h('button', { type: 'button', className: 'ips-btn', onClick: commitCustom }, t('confirm'))) : null,
    h('input', {
      type: 'text', className: 'ips-input', value: value ?? '', placeholder: 'YYYY-MM-DD', 'aria-label': label,
      onChange: (event) => onChange(event.target.value),
    }))
}

function ErrorLine({ error, t, onDismiss }) {
  if (!error) return null
  return h('div', { className: 'ips-banner ips-error', role: 'alert' },
    h('span', null, errorText(t, error)),
    onDismiss ? h('button', { type: 'button', className: 'ips-linkbtn', 'aria-label': t('close'), onClick: onDismiss }, '×') : null)
}

// ── styles ──────────────────────────────────────────────────────────────────

const CSS = `
.ips-page { display: flex; flex-direction: column; height: 100%; min-height: 0; width: 100%; min-width: 0; overflow-y: auto; scrollbar-gutter: stable; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-size: 12.5px; line-height: 20px; box-sizing: border-box; }
.ips-inner { display: flex; flex-direction: column; flex: 1 0 auto; width: 100%; min-width: 0; min-height: 0; max-width: 1180px; margin: 0 auto; padding: 24px 32px 56px; box-sizing: border-box; }
.ips-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 12px 16px; margin: 0 0 16px; }
.ips-title { font-size: 26px; line-height: 32px; font-weight: 650; margin: 0; letter-spacing: -.2px; }
.ips-headmeta { display: flex; align-items: center; gap: 10px; color: var(--dsw-alias-label-tertiary); white-space: nowrap; padding-top: 4px; }
.ips-tabsbar { position: sticky; top: 0; z-index: 6; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; margin: 0 0 6px; padding: 8px 0 10px; background: var(--dsw-alias-bg-base); }
.ips-tabs-pending-pill { display: inline-flex; align-items: center; gap: 6px; padding: 5px 11px; border-radius: 999px; border: 1px solid color-mix(in srgb, var(--dsw-alias-state-business-primary) 45%, var(--dsw-alias-border-l1)); background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 10%, var(--dsw-alias-bg-module-platform)); color: var(--dsw-alias-state-business-primary); font-size: 12px; font-weight: 600; cursor: pointer; }
.ips-tabs-pending-pill:hover { background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 16%, var(--dsw-alias-bg-module-platform)); }
.ips-rail-pending-box { display: none; margin-top: 10px; padding: 10px; border-radius: 10px; border: 1px solid color-mix(in srgb, var(--dsw-alias-state-business-primary) 45%, var(--dsw-alias-border-l1)); background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 8%, var(--dsw-alias-bg-module-platform)); flex-direction: column; gap: 6px; }
.ips-rail-pending-text { color: var(--dsw-alias-state-business-primary); font-size: 11.5px; font-weight: 600; }
.ips-rail-next { min-height: 30px; font-size: 12px; }
.ips-tabs { display: inline-flex; align-self: flex-start; gap: 2px; padding: 3px; border-radius: 10px; background: var(--dsw-alias-interactive-bg-hover); }
.ips-tab { border: 0; background: transparent; color: var(--dsw-alias-label-tertiary); padding: 6px 14px; cursor: pointer; font-size: 12.5px; line-height: 20px; border-radius: 8px; transition: color .15s, background .15s; }
.ips-tab:hover { color: var(--dsw-alias-label-primary); }
.ips-tab[aria-selected="true"] { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-module-platform); font-weight: 600; }
.ips-tabdot { color: var(--dsw-alias-state-business-primary); margin-left: 6px; }
.ips-btn, .ips-chip { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 34px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-module-platform); color: var(--dsw-alias-label-primary); font-size: 12.5px; line-height: 20px; padding: 0 14px; cursor: pointer; white-space: nowrap; transition: background .15s, border-color .15s; }
.ips-btn:hover:not([disabled]), .ips-chip:hover:not([disabled]) { background: var(--dsw-alias-interactive-bg-hover); border-color: var(--dsw-alias-border-l3); }
.ips-btn[disabled], .ips-chip[disabled] { opacity: .5; cursor: not-allowed; }
.ips-btn-primary { border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary) 45%, var(--dsw-alias-border-l1)); color: var(--dsw-alias-state-business-primary); background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 10%, var(--dsw-alias-bg-module-platform)); font-weight: 600; }
.ips-btn-primary:hover:not([disabled]) { background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 16%, var(--dsw-alias-bg-module-platform)); border-color: var(--dsw-alias-state-business-primary); }
.ips-btn-danger { border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 45%, var(--dsw-alias-border-l1)); color: var(--dsw-alias-state-error-primary); background: var(--dsw-alias-bg-module-platform); }
.ips-btn-danger:hover:not([disabled]) { background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, var(--dsw-alias-bg-module-platform)); border-color: var(--dsw-alias-state-error-primary); }
.ips-btn:focus-visible, .ips-chip:focus-visible, .ips-linkbtn:focus-visible, .ips-missing-cta:focus-visible, .ips-tab:focus-visible, .ips-help-btn:focus-visible, .ips-card:focus-visible, .ips-badgebtn:focus-visible, .ips-archive-toggle:focus-visible, .ips-option:focus-visible, .ips-rail-item:focus-visible, .ips-revisions-toggle:focus-visible, .ips-input:focus-visible, .ips-textarea:focus-visible, .ips-list-edit-remove:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.ips-linkbtn { display: inline-flex; align-items: center; gap: 4px; border: 0; background: transparent; color: var(--dsw-alias-label-tertiary); cursor: pointer; font-size: 12.5px; line-height: 20px; padding: 4px 8px; border-radius: 8px; transition: background .15s, color .15s; }
.ips-linkbtn:hover:not([disabled]) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.ips-linkbtn[disabled] { opacity: .5; cursor: not-allowed; }
.ips-btn:active:not([disabled]), .ips-chip:active:not([disabled]), .ips-linkbtn:active:not([disabled]), .ips-tab:active, .ips-option:active:not([disabled]) { background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 16%, var(--dsw-alias-interactive-bg-active)); }
@media (prefers-reduced-motion: reduce) { .ips-btn, .ips-chip, .ips-linkbtn, .ips-tab, .ips-option, .ips-rail-item, .ips-card, .ips-badgebtn, .ips-help-bubble, .ips-progress span, .ips-row-flash { transition: none !important; animation: none !important; } }
.ips-back { align-self: flex-start; margin: 0 0 4px; padding-left: 0; color: var(--dsw-alias-label-tertiary); }
.ips-chip-value { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ips-chip > svg, .ips-btn > svg { flex: none; }
.ips-chip > svg { color: var(--dsw-alias-label-tertiary); }
.ips-overview { display: flex; align-items: center; justify-content: space-between; gap: 24px; margin: 0 0 18px; padding: 14px 16px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; background: var(--dsw-alias-bg-module-platform); }
.ips-overview-main { flex: 1 1 300px; min-width: 0; }
.ips-overview-kicker { color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: 16px; }
.ips-overview-value { margin: 2px 0 8px; font-size: 24px; line-height: 28px; font-weight: 650; letter-spacing: -.02em; }
.ips-progress { height: 5px; overflow: hidden; border-radius: 999px; background: var(--dsw-alias-interactive-bg-hover); }
.ips-progress span { display: block; height: 100%; border-radius: inherit; background: var(--dsw-alias-state-business-primary); transition: width .25s ease; }
.ips-overview-note { margin-top: 7px; color: var(--dsw-alias-label-tertiary); font-size: 11.5px; line-height: 16px; }
.ips-overview-action { display: flex; flex: 0 1 auto; justify-content: flex-end; min-width: 0; }
.ips-missing-cta { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 34px; padding: 6px 12px; border: 1px solid var(--dsw-alias-state-business-primary); border-radius: 10px; background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 10%, var(--dsw-alias-bg-module-platform)); color: var(--dsw-alias-state-business-primary); font: inherit; font-weight: 600; text-align: left; cursor: pointer; transition: background .15s, border-color .15s; }
.ips-missing-cta:hover { border-color: var(--dsw-alias-state-business-primary); background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 13%, transparent); }
.ips-overview-guide-row { width: 100%; padding-top: 12px; border-top: 1px solid var(--dsw-alias-border-l2); display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; color: var(--dsw-alias-label-secondary); }
.ips-overview-compact { padding: 10px 16px; border-radius: 12px; border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 35%, var(--dsw-alias-border-l1)); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 8%, var(--dsw-alias-bg-module-platform)); gap: 10px 16px; }
.ips-compact-row { display: flex; align-items: center; gap: 8px; color: var(--dsw-alias-state-success-primary); font-weight: 600; }
.ips-compact-check { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; border-radius: 50%; border: 1px solid var(--dsw-alias-state-success-primary); font-size: 11px; line-height: 1; }
.ips-linkbtn-accent { color: var(--dsw-alias-state-business-primary); font-weight: 600; }
.ips-banner { border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-module-platform); padding: 12px 14px; margin: 12px 0; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
.ips-error { border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 45%, var(--dsw-alias-border-l1)); color: var(--dsw-alias-state-error-primary); }
.ips-warn { color: var(--dsw-alias-state-warn-label, var(--dsw-alias-state-warn-primary)); }
.ips-policy-layout { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; align-items: start; }
.ips-rail { display: flex; gap: 6px; overflow-x: auto; padding: 0 0 2px; min-width: 0; }
.ips-rail-item { flex: none; display: inline-flex; align-items: center; gap: 6px; min-height: 30px; padding: 0 10px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 999px; background: var(--dsw-alias-bg-module-platform); color: var(--dsw-alias-label-tertiary); font: inherit; font-size: 12px; line-height: 18px; cursor: pointer; transition: background .15s, border-color .15s, color .15s; }
.ips-rail-item:hover { color: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-border-l3); }
.ips-rail-item[aria-current="true"] { border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary) 45%, var(--dsw-alias-border-l1)); color: var(--dsw-alias-state-business-primary); background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 8%, var(--dsw-alias-bg-module-platform)); }
.ips-rail-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ips-rail-count { color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: 16px; font-variant-numeric: tabular-nums; }
.ips-rail-item[aria-current="true"] .ips-rail-count { color: inherit; }
.ips-rail-dot { color: var(--dsw-alias-state-business-primary); font-size: 8px; line-height: 1; }
.ips-section { margin: 0 0 12px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; background: var(--dsw-alias-bg-module-platform); padding: 16px 18px 10px; scroll-margin-top: calc(var(--ips-tabsbar-h, 56px) + 16px); }
.ips-section:focus { outline: none; }
.ips-section:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.ips-section h2 { font-size: 13px; line-height: 20px; font-weight: 600; color: var(--dsw-alias-label-primary); margin: 0 0 8px; padding-bottom: 10px; border-bottom: 1px solid var(--dsw-alias-border-l2); }
.ips-clause { padding: 12px 4px; border-bottom: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; }
.ips-clause:last-child { border-bottom: 0; }
.ips-clause-row { display: grid; grid-template-columns: minmax(150px, 210px) minmax(0, 1fr) auto; gap: 12px; align-items: center; min-height: 38px; padding: 2px 4px; }
.ips-clause-row.ips-clause-row-editing { align-items: center; }
.ips-clause-label { display: flex; align-items: center; gap: 6px; font-weight: 600; font-size: 12.5px; min-width: 0; margin: 0; }
.ips-clause-value { white-space: pre-wrap; overflow-wrap: anywhere; min-width: 0; color: var(--dsw-alias-label-primary); }
.ips-clause-value[data-empty="true"] { color: var(--dsw-alias-label-tertiary); }
.ips-clause-actions { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-start; }
.ips-clause-row-editing .ips-edit { margin: 0; border: 0; padding: 0; background: transparent; gap: 0; }
.ips-clause-row-editing .ips-edit-actions { padding-top: 0; flex-wrap: nowrap; }
.ips-clause-row-editing .ips-clause-form { width: 100%; }
.ips-inline-edit-actions .ips-linkbtn { white-space: nowrap; }
.ips-inline-edit-actions .ips-inline-save { color: var(--dsw-alias-state-business-primary); font-weight: 600; }
.ips-exec-list { margin: 0; padding: 4px 0 6px 18px; display: flex; flex-direction: column; gap: 8px; color: var(--dsw-alias-label-tertiary); }
.ips-exec-lead { color: var(--dsw-alias-label-primary); font-weight: 600; }
.ips-help-wrap { position: relative; display: inline-flex; vertical-align: middle; }
.ips-help-btn { position: relative; width: 14px; height: 14px; padding: 0; border: .5px solid var(--dsw-alias-border-l3); border-radius: 50%; background: transparent; color: var(--dsw-alias-label-tertiary); font-family: inherit; font-size: 10px; line-height: 12px; font-weight: 600; cursor: help; }
.ips-help-btn::after { content: ''; position: absolute; inset: -5px; }
.ips-help-btn:hover { border-color: var(--dsw-alias-label-secondary); color: var(--dsw-alias-label-primary); }
.ips-help-bubble { position: absolute; z-index: 5; top: calc(100% + 6px); left: 0; width: max-content; max-width: min(300px, 70vw); padding: 8px 10px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 10px; background: var(--dsw-alias-bg-layer-3, var(--dsw-alias-bg-module-platform)); color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: 16px; font-weight: 400; white-space: normal; opacity: 0; visibility: hidden; transition: opacity .12s ease; pointer-events: none; }
.ips-help-wrap[data-open="true"] .ips-help-bubble { opacity: 1; visibility: visible; }
.ips-edit { margin: 8px 4px 6px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; padding: 14px; display: flex; flex-direction: column; gap: 10px; background: var(--dsw-alias-bg-module-platform); }
.ips-edit.ips-clause-form { margin: 0; border: 0; padding: 0; background: transparent; gap: 14px; }
div[role="dialog"].ips-clause-dialog { width: min(420px, calc(100vw - 48px)); gap: 12px; font-size: 13px; }
div[role="dialog"].ips-clause-dialog h2 { font-size: 13px; line-height: 20px; font-weight: 600; }
.ips-clause-modal .ips-input, .ips-clause-modal .ips-btn, .ips-clause-modal .ips-linkbtn { font-size: 13px; }
.ips-clause-modal { width: 100%; }
div[role="dialog"].ips-thesis-dialog, div[role="dialog"].ips-check-dialog { width: min(560px, calc(100vw - 48px)); gap: 12px; }
.ips-edit-actions { display: flex; justify-content: flex-end; gap: 8px; padding-top: 12px; }
.ips-input, .ips-textarea { width: 100%; box-sizing: border-box; min-height: 34px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); font: inherit; padding: 6px 10px; }
.ips-input-emphasis { border-color: var(--dsw-alias-state-business-primary); background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 8%, var(--dsw-alias-interactive-bg-hover)); }
.ips-textarea { min-height: 64px; resize: vertical; }
.ips-inline { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.ips-inline-center { justify-content: center; }
.ips-inline-left { justify-content: flex-start; }
.ips-inline input[type="number"] { width: 100px; }
.ips-concentration-inline { gap: 14px; flex-wrap: nowrap; }
.ips-inline-field { display: inline-flex; align-items: center; gap: 6px; min-width: 0; white-space: nowrap; }
.ips-inline-field .ips-input { width: 82px; min-height: 32px; padding: 5px 8px; }
.ips-options-wrap { display: flex; flex-direction: column; gap: 8px; }
.ips-option-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; }
.ips-option { display: flex; align-items: center; gap: 10px; min-height: 34px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l3); background: var(--dsw-alias-interactive-bg-active); color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 20px; padding: 0 14px; text-align: left; cursor: pointer; transition: background .15s, border-color .15s, color .15s; }
.ips-option:hover:not([disabled]) { border-color: var(--dsw-alias-state-business-primary); background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, var(--dsw-alias-interactive-bg-active)); }
.ips-option[aria-checked="true"] { border-color: var(--dsw-alias-state-business-primary); color: var(--dsw-alias-state-business-primary); background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 18%, var(--dsw-alias-interactive-bg-active)); }
.ips-option[disabled] { opacity: .5; cursor: not-allowed; }
.ips-pills { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; }
.ips-pills .ips-chip { width: 100%; box-sizing: border-box; justify-content: flex-start; text-align: left; }
.ips-chip[aria-checked="true"] { border-color: var(--dsw-alias-state-business-primary); color: var(--dsw-alias-state-business-primary); background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 10%, var(--dsw-alias-bg-module-platform)); }
.ips-radio-mark, .ips-check-mark { position: relative; flex: none; box-sizing: border-box; width: 14px; height: 14px; border: 1px solid var(--dsw-alias-border-l3); background: var(--dsw-alias-bg-module-platform); }
.ips-radio-mark { border-radius: 50%; }
.ips-check-mark { border-radius: 4px; }
.ips-option[aria-checked="true"] .ips-radio-mark { border-color: var(--dsw-alias-state-business-primary); }
.ips-option[aria-checked="true"] .ips-radio-mark::after { content: ''; position: absolute; inset: 3px; border-radius: 50%; background: var(--dsw-alias-state-business-primary); }
.ips-chip[aria-checked="true"] .ips-check-mark, .ips-option[aria-checked="true"] .ips-check-mark { border-color: var(--dsw-alias-state-business-primary); background: var(--dsw-alias-state-business-primary); }
.ips-chip[aria-checked="true"] .ips-check-mark::after, .ips-option[aria-checked="true"] .ips-check-mark::after { content: ''; position: absolute; left: 3px; top: 2px; width: 6px; height: 4px; border-left: 1.5px solid var(--dsw-alias-bg-module-platform); border-bottom: 1.5px solid var(--dsw-alias-bg-module-platform); transform: rotate(-45deg); }
.ips-field-error { color: var(--dsw-alias-state-error-primary); font-size: 12px; line-height: 18px; }
.ips-field-hint { color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; }
.ips-list { display: flex; flex-direction: column; gap: 2px; margin: 2px 0 6px; }
.ips-list-item { display: grid; grid-template-columns: minmax(150px, 210px) minmax(0, 1fr) auto; gap: 12px; align-items: center; min-width: 0; padding: 6px 4px; border-radius: 8px; }
.ips-list-item-lead { min-width: 0; }
.ips-list-item-value { white-space: pre-wrap; word-break: break-word; min-width: 0; color: var(--dsw-alias-label-primary); }
.ips-list-item-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; justify-content: flex-start; }
.ips-list-item-duplicate { background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 16%, transparent); }
.ips-list-values { display: block; min-width: 0; max-width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.ips-list-value { display: inline; }
.ips-list-value + .ips-list-value { margin-left: 10px; }
.ips-list-value-duplicate { background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 16%, transparent); border-radius: 4px; }
.ips-list-edit { display: flex; flex-direction: column; gap: 8px; }
.ips-list-edit-items { display: flex; flex-direction: column; gap: 4px; }
.ips-list-edit-item { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; }
.ips-list-edit-item > span { min-width: 0; overflow-wrap: anywhere; }
.ips-list-edit-remove { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 22px; height: 22px; border: 0; border-radius: 6px; background: transparent; color: var(--dsw-alias-label-tertiary); cursor: pointer; }
.ips-list-edit-remove:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.ips-exclusion-options { display: flex; flex-direction: column; gap: 10px; }
.ips-exclusion-option { display: flex; flex-direction: column; gap: 6px; }
.ips-exclusion-kind { color: var(--dsw-alias-label-primary); font-weight: 500; }
.ips-exclusion-fields { display: flex; flex-direction: column; gap: 6px; }
.ips-clause-row-container:focus, .ips-row-container:focus { outline: none; }
.ips-clause-row-container:focus-visible, .ips-row-container:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; border-radius: 8px; }
.ips-row-flash { animation: ips-flash 1.1s ease-out; }
@keyframes ips-flash { from { background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 16%, transparent); } to { background: transparent; } }
.ips-suggest { border: 1px solid color-mix(in srgb, var(--dsw-alias-state-business-primary) 40%, var(--dsw-alias-border-l1)); border-radius: 10px; padding: 12px 14px; margin: 10px 4px; display: flex; flex-direction: column; gap: 8px; background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 5%, var(--dsw-alias-bg-module-platform)); box-shadow: inset 2px 0 0 var(--dsw-alias-state-business-primary); }
.ips-suggest-head { font-weight: 600; color: var(--dsw-alias-state-business-primary); }
.ips-diff-box { display: flex; flex-direction: column; gap: 6px; padding: 8px 12px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-module-platform); }
.ips-diff-row { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); gap: 10px; align-items: center; }
.ips-diff-col { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.ips-diff-label { color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: 16px; }
.ips-diff-old { color: var(--dsw-alias-label-tertiary); text-decoration: line-through; overflow-wrap: anywhere; }
.ips-diff-new { color: var(--dsw-alias-state-business-primary); font-weight: 600; overflow-wrap: anywhere; }
.ips-suggest-conflict .ips-diff-new { color: var(--dsw-alias-state-warn-label, var(--dsw-alias-state-warn-primary)); }
.ips-diff-arrow { color: var(--dsw-alias-label-tertiary); font-weight: 600; }
.ips-suggest-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.ips-suggest-conflict { border-color: var(--dsw-alias-border-l1); color: var(--dsw-alias-label-tertiary); background: var(--dsw-alias-bg-module-platform); box-shadow: inset 2px 0 0 var(--dsw-alias-border-l2); }
.ips-suggest-conflict .ips-suggest-head { color: var(--dsw-alias-label-tertiary); }
.ips-revisions-head { display: flex; align-items: center; gap: 8px; }
.ips-revision-list { margin: 8px 0 0; padding-left: 4px; list-style: none; }
.ips-revision-item { margin: 0; padding: 8px 4px; border-bottom: 1px solid var(--dsw-alias-border-l2); }
.ips-revision-item:last-child { border-bottom: 0; }
.ips-footer { margin: 4px 0 0; color: var(--dsw-alias-label-tertiary); border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; background: var(--dsw-alias-bg-module-platform); padding: 10px 14px; }
.ips-revisions-toggle { color: var(--dsw-alias-label-secondary); font-weight: 500; }
.ips-toast { position: fixed; right: 20px; bottom: 20px; z-index: 20; background: var(--dsw-alias-bg-base); border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; padding: 10px 14px; display: flex; gap: 10px; align-items: center; box-shadow: 0 8px 28px var(--dsw-alias-shadow); }
.ips-theses-layout { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; align-items: start; }
.ips-theses-list { min-width: 0; }
.ips-theses-toolbar { position: sticky; top: 0; z-index: 2; display: flex; flex-direction: column; gap: 8px; padding: 0 0 8px; background: var(--dsw-alias-bg-base); }
.ips-theses-search { min-height: 34px; }
.ips-theses-filters { display: flex; gap: 6px; flex-wrap: wrap; }
.ips-theses-filters .ips-chip { min-height: 30px; padding: 0 10px; font-size: 12px; }
.ips-filter-active { border-color: var(--dsw-alias-state-business-primary); color: var(--dsw-alias-state-business-primary); background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 10%, var(--dsw-alias-bg-module-platform)); font-weight: 600; }
.ips-theses-detail { min-width: 0; border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; background: var(--dsw-alias-bg-module-platform); padding: 14px 16px 16px; }
.ips-theses-empty-detail { display: none; }
.ips-detail-placeholder { display: flex; align-items: center; justify-content: center; min-height: 160px; border: 1px dashed var(--dsw-alias-border-l2); border-radius: 12px; background: var(--dsw-alias-bg-module-platform); color: var(--dsw-alias-label-tertiary); padding: 24px; text-align: center; }
.ips-group { margin: 0 0 14px; }
.ips-group-title { font-size: 12px; line-height: 18px; font-weight: 600; color: var(--dsw-alias-label-tertiary); margin: 0 0 8px; }
.ips-cards { display: flex; flex-direction: column; gap: 8px; }
.ips-card { border: 1px solid var(--dsw-alias-border-l1); border-left: 2px solid var(--dsw-alias-border-l2); border-radius: 12px; padding: 12px 14px; display: flex; flex-direction: column; gap: 6px; background: var(--dsw-alias-bg-module-platform); color: inherit; width: 100%; box-sizing: border-box; transition: background .15s, border-color .15s; }
.ips-card:hover { background: var(--dsw-alias-interactive-bg-hover); }
.ips-card-open { display: flex; flex-direction: column; gap: 6px; width: 100%; border: 0; background: transparent; color: inherit; font: inherit; text-align: left; padding: 0; cursor: pointer; }
.ips-card-open:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; border-radius: 8px; }
.ips-card[data-active="true"] { border-left-color: var(--dsw-alias-state-business-primary); background: var(--dsw-alias-interactive-bg-hover); }
.ips-card-top { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ips-card-name { font-weight: 600; font-size: 13px; line-height: 20px; }
.ips-card-code { color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; font-size: 11.5px; line-height: 18px; }
.ips-status { display: inline-flex; align-items: center; white-space: nowrap; border-radius: 999px; padding: 1px 8px; font-size: 11px; line-height: 16px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); }
.ips-status[data-tone="intact"] { color: var(--dsw-alias-state-success-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 35%, var(--dsw-alias-border-l1)); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 10%, transparent); }
.ips-status[data-tone="weakened"] { color: var(--dsw-alias-state-warn-label, var(--dsw-alias-state-warn-primary)); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 40%, var(--dsw-alias-border-l1)); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 10%, transparent); }
.ips-status[data-tone="broken"] { color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 35%, var(--dsw-alias-border-l1)); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, transparent); }
.ips-status[data-tone="insufficient"] { color: var(--dsw-alias-label-tertiary); }
.ips-card-chevron { margin-left: auto; display: inline-flex; color: var(--dsw-alias-label-tertiary); }
.ips-card-oneline { color: var(--dsw-alias-label-secondary); overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; line-height: 19px; }
.ips-card-meta { display: flex; gap: 10px; flex-wrap: wrap; color: var(--dsw-alias-label-tertiary); font-size: 11.5px; line-height: 16px; }
.ips-tag { border-radius: 999px; padding: 1px 8px; font-size: 11px; line-height: 16px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.ips-tag-warn { color: var(--dsw-alias-state-warn-label, var(--dsw-alias-state-warn-primary)); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 40%, var(--dsw-alias-border-l1)); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 10%, transparent); }
.ips-detail-head { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 10px 14px; margin: 4px 0 10px; }
.ips-detail-title { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; min-width: 0; flex: 1 1 220px; }
.ips-detail-name { font-size: 20px; line-height: 28px; font-weight: 650; letter-spacing: -.01em; }
.ips-detail-code { color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; }
.ips-detail-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-left: auto; }
.ips-detail-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; color: var(--dsw-alias-label-tertiary); font-size: 11.5px; line-height: 18px; margin: 0 0 10px; }
.ips-badgebtn { display: inline-flex; align-items: center; justify-content: space-between; gap: 8px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 999px; background: var(--dsw-alias-bg-module-platform); padding: 0 10px 0 12px; cursor: pointer; color: var(--dsw-alias-label-primary); min-height: 30px; font: inherit; font-size: 12px; line-height: 18px; transition: border-color .15s, background .15s; }
.ips-badgebtn:hover:not([disabled]) { border-color: var(--dsw-alias-border-l3); background: var(--dsw-alias-interactive-bg-hover); }
.ips-badgebtn > svg { flex: none; color: var(--dsw-alias-label-tertiary); }
.ips-detail-section { border-top: 1px solid var(--dsw-alias-border-l2); padding: 14px 0 4px; }
.ips-detail-section-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.ips-detail-section-title { display: flex; align-items: center; gap: 6px; font-weight: 600; font-size: 13px; line-height: 20px; }
.ips-field-row { display: grid; grid-template-columns: 96px minmax(0, 1fr); gap: 10px; padding: 4px 0; align-items: start; }
.ips-field-label { color: var(--dsw-alias-label-tertiary); }
.ips-bullet-list { margin: 0; padding-left: 16px; }
.ips-bullet-list li { margin: 2px 0; }
.ips-check-head { color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: 16px; padding: 4px 0; border-bottom: 1px solid var(--dsw-alias-border-l2); }
.ips-check-row { display: grid; grid-template-columns: minmax(140px, 1.1fr) 100px minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 8px 0; border-bottom: 1px solid var(--dsw-alias-border-l2); }
.ips-check-last { color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; }
.ips-check-actions { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
.ips-fresh { display: inline-block; margin-left: 6px; border-radius: 999px; padding: 0 6px; font-size: 11px; line-height: 16px; border: 1px solid var(--dsw-alias-border-l1); color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.ips-fresh[data-tone="fresh"] { color: var(--dsw-alias-state-success-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 35%, var(--dsw-alias-border-l1)); }
.ips-fresh[data-tone="breached_fresh"] { color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 35%, var(--dsw-alias-border-l1)); }
.ips-fresh[data-tone="stale"] { color: var(--dsw-alias-state-warn-label, var(--dsw-alias-state-warn-primary)); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 40%, var(--dsw-alias-border-l1)); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 10%, transparent); }
.ips-fresh[data-tone="never"] { color: var(--dsw-alias-label-tertiary); }
.ips-timeline-list { display: flex; flex-direction: column; margin: 0; padding: 0; list-style: none; }
.ips-timeline-item { display: flex; gap: 8px; align-items: flex-start; padding: 8px 0; border-bottom: 1px solid var(--dsw-alias-border-l2); flex-wrap: wrap; }
.ips-timeline-date { color: var(--dsw-alias-label-tertiary); white-space: nowrap; font-variant-numeric: tabular-nums; }
.ips-timeline-tag { border-radius: 999px; border: 1px solid var(--dsw-alias-border-l1); padding: 0 8px; font-size: 11px; line-height: 18px; white-space: nowrap; color: var(--dsw-alias-label-secondary); }
.ips-timeline-body { flex: 1 1 240px; min-width: 0; white-space: pre-wrap; word-break: break-word; }
.ips-timeline-actions { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.ips-modal-body { display: flex; flex-direction: column; gap: 12px; max-height: 70vh; overflow: auto; }
.ips-modal-actions { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
.ips-field { display: flex; flex-direction: column; gap: 4px; }
.ips-skeleton { height: 16px; border-radius: 6px; background: var(--dsw-alias-bg-skeleton, var(--dsw-alias-interactive-bg-hover)); margin: 8px 0; }
.ips-hidden { display: none; }
.ips-empty { padding: 18px 0 10px; color: var(--dsw-alias-label-tertiary); display: flex; flex-direction: column; gap: 10px; }
.ips-archive-toggle { display: inline-flex; align-items: center; gap: 4px; border: 0; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 12px; line-height: 18px; font-weight: 600; cursor: pointer; padding: 4px 0; border-radius: 6px; }
.ips-archive-toggle:hover { color: var(--dsw-alias-label-primary); }
.ips-disclosure-icon { flex: none; transition: transform .15s ease; }
.ips-archive-toggle[aria-expanded="true"] > .ips-disclosure-icon, .ips-revisions-toggle[aria-expanded="true"] > .ips-disclosure-icon { transform: rotate(90deg); }
@media (min-width: 1000px) {
  .ips-policy-layout { grid-template-columns: 196px minmax(0, 1fr); gap: 24px; }
  .ips-rail { position: sticky; top: calc(var(--ips-tabsbar-h, 56px) + 8px); flex-direction: column; gap: 2px; overflow: visible; padding: 0; }
  .ips-rail-pending-box { display: flex; }
  .ips-rail-item { width: 100%; min-height: 32px; padding: 0 10px; border-color: transparent; border-radius: 8px; background: transparent; justify-content: flex-start; text-align: left; }
  .ips-rail-item:hover { background: var(--dsw-alias-interactive-bg-hover); border-color: transparent; }
  .ips-rail-item[aria-current="true"] { background: var(--dsw-alias-interactive-bg-hover); border-color: transparent; color: var(--dsw-alias-label-primary); font-weight: 600; }
  .ips-rail-count { margin-left: auto; }
}
@media (min-width: 960px) {
  .ips-theses-layout { grid-template-columns: minmax(280px, 340px) minmax(0, 1fr); gap: 24px; }
  .ips-theses-list { position: sticky; top: calc(var(--ips-tabsbar-h, 56px) + 8px); max-height: calc(100vh - 88px); overflow-y: auto; overscroll-behavior: contain; padding-right: 4px; }
  .ips-theses-layout[data-empty="true"] { grid-template-columns: minmax(0, 1fr); }
  .ips-theses-layout[data-detail="false"] > .ips-theses-detail { display: none; }
  .ips-theses-layout[data-detail="false"] > .ips-theses-empty-detail { display: block; }
  .ips-theses-detail { padding: 16px 18px 18px; }
  .ips-theses-detail .ips-back { display: none; }
  .ips-detail-head { flex-wrap: nowrap; }
}
@media (max-width: 959px) {
  .ips-theses-layout[data-detail="true"] > .ips-theses-list { display: none; }
  .ips-theses-layout[data-detail="true"] > .ips-theses-empty-detail { display: none; }
}
@media (max-width: 719px) {
  .ips-inner { padding: 16px 16px 40px; }
  .ips-title { font-size: 22px; line-height: 28px; }
  .ips-btn, .ips-option, .ips-linkbtn { min-height: 44px; }
  .ips-linkbtn { padding: 10px 12px; }
  .ips-tabsbar { padding: 6px 0 8px; }
  .ips-overview { align-items: stretch; flex-direction: column; gap: 12px; padding: 14px; }
  .ips-overview-main { flex: 0 0 auto; }
  .ips-overview-action { justify-content: flex-start; width: 100%; }
  .ips-missing-cta { width: 100%; }
  .ips-clause-row { grid-template-columns: minmax(0, 1fr); gap: 4px; }
  .ips-clause { padding: 10px 2px; }
  .ips-clause-value:empty { display: none; }
  .ips-clause-actions { justify-content: flex-start; }
  .ips-list-item { grid-template-columns: minmax(0, 1fr) auto; gap: 8px; padding: 4px 2px; }
  .ips-list-item-lead { display: none; }
  .ips-field-row { grid-template-columns: minmax(0, 1fr); gap: 2px; }
  .ips-check-head { display: none; }
  .ips-check-row { grid-template-columns: minmax(0, 1fr); gap: 4px; padding: 10px 0; }
  .ips-check-actions { justify-content: flex-start; }
  .ips-suggest-actions { flex-wrap: wrap; }
  .ips-help-bubble { left: auto; right: 0; }
  .ips-detail-head { flex-direction: column; align-items: stretch; }
  .ips-detail-actions { margin-left: 0; }
  .ips-rail { margin: 0 -2px; }
}
`

function installStyles() {
  const doc = globalThis.document
  if (!doc || typeof doc.createElement !== 'function') return undefined
  if (doc.querySelector(`style[data-${STYLE_TAG}]`)) return undefined
  const node = doc.createElement('style')
  node.setAttribute(`data-${STYLE_TAG}`, '')
  node.textContent = CSS
  const host = doc.head ?? doc.body
  if (host === undefined || typeof host.appendChild !== 'function') return undefined
  host.appendChild(node)
  return () => node.remove()
}

// ── page ────────────────────────────────────────────────────────────────────

function IpsPage({ t, useModel, model, openSession }) {
  const state = useModel((value) => value)
  const [tab, setTab] = useState('policy')
  const [editing, setEditing] = useState(null)
  const [conflict, setConflict] = useState(null)
  const [duplicate, setDuplicate] = useState(null)
  const [helpOpen, setHelpOpen] = useState(null)
  const [exportOpen, setExportOpen] = useState(false)
  const [detailId, setDetailId] = useState(null)
  const [modal, setModal] = useState(null)
  const [rejecting, setRejecting] = useState(null)
  const [revisionsConfirmOpen, setRevisionsConfirmOpen] = useState(false)
  const [revisionsConfirmError, setRevisionsConfirmError] = useState(null)
  const [revisionsClearing, setRevisionsClearing] = useState(false)
  const [evidenceOpen, setEvidenceOpen] = useState(null)
  const [listEdit, setListEdit] = useState(null)
  const [thesisEdit, setThesisEdit] = useState(null)
  const [checkEdit, setCheckEdit] = useState(null)
  const [menuOpen, setMenuOpen] = useState(null)
  const [proposalEdit, setProposalEdit] = useState(null)
  const [exportBusy, setExportBusy] = useState(false)
  const [customDays, setCustomDaysState] = useState({})
  const [flashRow, setFlashRow] = useState(null)
  const [activeSection, setActiveSection] = useState(null)
  const [thesisSearch, setThesisSearch] = useState('')
  const [thesisFilter, setThesisFilter] = useState('all')
  const autoFocusRef = useRef(null)
  const focusKeyRef = useRef(null)
  const returnFocusRef = useRef(null)
  const tabRefs = useRef({})
  const pageRef = useRef(null)
  const tabsbarRef = useRef(null)
  const pendingCursorRef = useRef(0)
  const pendingFocusRef = useRef(null)

  const now = typeof state.as_of_date === 'string' ? Date.parse(`${state.as_of_date}T12:00:00`) : Date.now()
  const policy = state.policy
  const disabled = state.unavailable === true
  const currentDetail = state.detail && (detailId === null || state.detailLoading !== true) ? state.detail : null
  const activeDetailId = detailId ?? (state.detail?.thesis?.id ?? null)
  const toast = state.toast
  const errorFor = (scope) => state.errors?.[scope] ?? null
  const setCustomDays = (key, value) => setCustomDaysState((current) => ({ ...current, [key]: value }))
  const attempt = (scope, task) => {
    model.clear(scope)
    try { void Promise.resolve(task()).catch((error) => model.report(scope, error)) }
    catch (error) { model.report(scope, error) }
  }
  const saveFocus = () => { returnFocusRef.current?.focus?.() }
  const markFlash = (key) => { setFlashRow(key); focusElement(key) }
  const resetScroll = () => { const node = pageRef.current; if (node && typeof node === 'object') node.scrollTop = 0 }
  const jumpToSection = (id) => {
    setActiveSection(id)
    const doc = globalThis.document
    const node = typeof doc?.getElementById === 'function' ? doc.getElementById(id) : null
    if (!node) return
    node.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
    node.focus?.({ preventScroll: true })
  }
  const jumpToClause = (clause) => {
    if (!clause) return
    setTab('policy')
    const doc = globalThis.document
    const node = typeof doc?.getElementById === 'function' ? doc.getElementById(`ips-clause-${clause}`) : null
    node?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
    node?.focus?.({ preventScroll: true })
    setFlashRow(`ips-clause-${clause}`)
  }
  const jumpToNextPending = () => {
    const pending = (state.policyProposals ?? []).filter((proposal) => proposal.conflict !== true)
    const source = pending.length > 0 ? pending : (state.policyProposals ?? [])
    if (source.length === 0) return
    const index = pendingCursorRef.current % source.length
    pendingCursorRef.current = index + 1
    const proposal = source[index]
    jumpToClause(proposal.target?.clause ?? proposal.payload?.clause ?? proposal.target_clause)
  }

  useEffect(() => {
    void model.start()
    return () => model.dispose()
  }, [model])
  useEffect(() => {
    const key = editing ? `clause:${editing.clause}`
      : listEdit ? `list:${listEdit.clause}:${listEdit.mode}:${listEdit.item?.id ?? ''}`
        : thesisEdit ? `thesis:${thesisEdit.thesisId ?? ''}` : checkEdit ? `check:${checkEdit.mode}` : null
    if (key && key !== focusKeyRef.current) { focusKeyRef.current = key; autoFocusRef.current?.focus?.() }
    if (!key) focusKeyRef.current = null
  }, [editing, listEdit, thesisEdit, checkEdit])
  useEffect(() => {
    if (!flashRow || typeof setTimeout !== 'function') return undefined
    const timer = setTimeout(() => setFlashRow(null), 1200)
    return () => clearTimeout(timer)
  }, [flashRow])
  useEffect(() => {
    const node = tabsbarRef.current
    if (!node || typeof ResizeObserver !== 'function') return undefined
    const apply = () => {
      const height = Math.round(node.getBoundingClientRect?.().height ?? 56)
      const value = `${height}px`
      const doc = globalThis.document
      if (doc?.documentElement?.style?.setProperty) doc.documentElement.style.setProperty('--ips-tabsbar-h', value)
      if (pageRef.current?.style?.setProperty) pageRef.current.style.setProperty('--ips-tabsbar-h', value)
    }
    const observer = new ResizeObserver(apply)
    observer.observe(node)
    apply()
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const doc = globalThis.document
    if (!doc || typeof setInterval !== 'function') return undefined
    const settled = editing === null && conflict === null && modal === null && !exportOpen && listEdit === null &&
      thesisEdit === null && checkEdit === null && proposalEdit === null && rejecting === null && menuOpen === null &&
      editing?.menu !== true && Object.values(customDays).every((value) => value === null)
    const tick = () => {
      if (doc.visibilityState === 'hidden' || !settled) return
      const snapshot = model.snapshot
      if (snapshot.busy || snapshot.unavailable) return
      if (tab === 'policy') void model.refresh({ quiet: true })
      else if (activeDetailId) void model.refreshDetail(activeDetailId)
      else void model.loadTheses()
    }
    const timer = setInterval(tick, POLL_MS)
    const onVisibility = () => { if (doc.visibilityState === 'visible') tick() }
    if (typeof doc.addEventListener === 'function') doc.addEventListener('visibilitychange', onVisibility)
    return () => {
      clearInterval(timer)
      if (typeof doc.removeEventListener === 'function') doc.removeEventListener('visibilitychange', onVisibility)
    }
  }, [tab, activeDetailId, editing, conflict, modal, exportOpen, listEdit, thesisEdit, checkEdit, proposalEdit, rejecting, menuOpen, customDays])

  const setTabAndLoad = (next, force = false) => {
    if (!force && (editing !== null || listEdit !== null) && next !== tab) {
      setConflict({ kind: 'tab', next })
      return
    }
    if (next !== tab) resetScroll()
    setTab(next)
    if (next === 'theses' && !state.thesesLoaded) attempt('load:theses', () => model.loadTheses())
  }

  const openClauseEdit = (clause, overrides = {}, force = false) => {
    if (!force && editing !== null && editing.clause !== clause) {
      setConflict({ kind: 'switch', clause, overrides })
      return
    }
    const value = overrides.value !== undefined ? overrides.value : policy[clause]
    let draft = value
    let text = ''
    if (clause === 'concentration') draft = value ? { ...value } : { max_single_pct: null, max_industry_pct: null }
    if (clause === 'allowed_markets') draft = Array.isArray(value) ? [...value] : null
    if (clause === 'investment_styles') draft = Array.isArray(value) ? [...value] : null
    if (clause === 'other_constraints' || clause === 'capability_circle') {
      const items = Array.isArray(value) ? value : []
      draft = items
      text = items.map((item) => item.text).join('；')
    }
    const mode = overrides.mode ?? 'edit'
    setDuplicate(null)
    setListEdit(null)
    setEditing({
      clause, value: draft, text, inline: INLINE_CLAUSES.includes(clause) && mode !== 'proposal',
      base_clause_hash: state.clause_hashes[clause],
      proposalId: overrides.proposalId ?? null, mode,
      saving: false, error: null, noteError: null,
    })
    setTab('policy')
  }

  const closeEdit = () => { setEditing(null); setConflict(null); setDuplicate(null) }

  const openDetail = (id) => {
    setThesisEdit(null)
    setCheckEdit(null)
    setProposalEdit(null)
    setMenuOpen(null)
    setDetailId(id)
    resetScroll()
    attempt('detail:' + id, () => model.openThesis(id))
  }

  const backToList = () => {
    setThesisEdit(null)
    setCheckEdit(null)
    setProposalEdit(null)
    setMenuOpen(null)
    setDetailId(null)
    model.patch({ detail: null })
    if (isNarrowViewport()) resetScroll()
    if (!state.thesesLoaded) attempt('load:theses', () => model.loadTheses())
  }

  const applyPendingFocus = () => {
    const code = pendingFocusRef.current
    if (!code) return
    const match = (state.theses ?? []).find((item) => item.subject?.thscode === code)
    pendingFocusRef.current = null
    if (match) openDetail(match.id)
  }
  const consumeFocusIntent = () => {
    const store = globalThis.sessionStorage
    if (!store || typeof store.getItem !== 'function') return
    let raw = null
    try { raw = store.getItem('capital-ips:pending-focus') } catch { return }
    if (!raw) return
    try { store.removeItem('capital-ips:pending-focus') } catch { /* best effort */ }
    let intent = null
    try { intent = JSON.parse(raw) } catch { return }
    if (!intent || typeof intent.thscode !== 'string' || !Number.isFinite(intent.at) || Date.now() - intent.at > 10000) return
    pendingFocusRef.current = intent.thscode
    setTab('theses')
    if (state.thesesLoaded) applyPendingFocus()
    else attempt('load:theses', () => model.loadTheses())
  }
  useEffect(() => { consumeFocusIntent() }, [])
  useEffect(() => {
    if (pendingFocusRef.current && state.thesesLoaded) applyPendingFocus()
  }, [state.theses, state.thesesLoaded])
  useEffect(() => {
    const doc = globalThis.document
    if (!doc || typeof doc.addEventListener !== 'function') return undefined
    const onVisible = () => { if (doc.visibilityState === 'visible') consumeFocusIntent() }
    doc.addEventListener('visibilitychange', onVisible)
    return () => doc.removeEventListener?.('visibilitychange', onVisible)
  }, [])

  const saveEditing = async (overrideValue) => {
    if (!editing) return
    const clause = editing.clause
    let draft = overrideValue !== undefined ? overrideValue : editing.value
    const previousItems = Array.isArray(policy?.[clause]) ? policy[clause] : []
    const inlineTextClause = editing.inline && (clause === 'other_constraints' || clause === 'capability_circle')
    if (overrideValue === undefined && inlineTextClause) {
      const parts = String(editing.text ?? '').split('；').map((part) => part.trim()).filter(Boolean)
      draft = parts.map((text, index) => (previousItems[index]?.id ? { id: previousItems[index].id, text } : { text }))
    }
    if (SINGLE_OPTIONS[clause]) {
      const selected = clause === 'review_cadence' ? draft : draft?.[clause === 'horizon' ? 'bucket' : 'kind']
      if (selected === null || selected === undefined) { closeEdit(); return }
    }
    const invalid = draftValidationError(t, clause, draft)
    if (invalid) { setEditing({ ...editing, noteError: invalid }); return }
    setEditing({ ...editing, saving: true, error: null, noteError: null })
    try {
      if (editing.mode === 'proposal') {
        const res = await model.resolveProposal(editing.proposalId, 'edited', draft)
        setEditing(null)
        setConflict(null)
        model.showToast('proposalAcceptedPolicy', { version: res.policy?.version ?? state.version })
        focusElement(`ips-clause-${clause}`)
      } else {
        await model.editClause(clause, draft, editing.base_clause_hash)
        setEditing(null)
        setConflict(null)
        if (inlineTextClause && Array.isArray(draft) && draft.length === 0 && previousItems.length > 0) {
          model.showToast('removedToast', null, { clause, value: previousItems })
        } else model.showToast('flashSaved')
        markFlash(`ips-clause-${clause}`)
      }
    } catch (error) {
      if (error.code === 'no_change') { setEditing(null); setConflict(null); return }
      if (error.code === 'clause_changed') {
        setEditing({ ...editing, saving: false })
        setConflict({
          kind: 'clause', clause, draftValue: draft, proposalId: editing.proposalId, mode: editing.mode,
          current_value: error.current_value, current_clause_hash: error.current_clause_hash,
        })
        return
      }
      if (error.code === 'duplicate') {
        setEditing({ ...editing, saving: false })
        setDuplicate({ clause, item_id: error.item_id })
        return
      }
      setEditing({ ...editing, saving: false, error })
    }
  }

  const confirmConflictKeep = async () => {
    if (!conflict || conflict.kind !== 'clause') return
    setEditing({ ...editing, base_clause_hash: conflict.current_clause_hash, saving: true, error: null })
    setConflict(null)
    try {
      if (conflict.mode === 'proposal') {
        const res = await model.resolveProposal(conflict.proposalId, 'edited', conflict.draftValue)
        setEditing(null)
        model.showToast('proposalAcceptedPolicy', { version: res.policy?.version ?? state.version })
        focusElement(`ips-clause-${conflict.clause}`)
      } else {
        await model.editClause(conflict.clause, conflict.draftValue, conflict.current_clause_hash)
        setEditing(null)
        model.showToast('flashSaved')
        markFlash(`ips-clause-${conflict.clause}`)
      }
    } catch (error) {
      if (error.code === 'no_change') { setEditing(null); setConflict(null); return }
      setEditing({ ...editing, saving: false, error })
    }
  }

  const acceptProposal = (proposal, thesisId, clause) => {
    attempt(`proposal:${proposal.id}`, async () => {
      const res = await model.resolveProposal(proposal.id, 'accepted', undefined, undefined, thesisId)
      if (thesisId) model.showToast('proposalAcceptedThesis')
      else model.showToast('proposalAcceptedPolicy', { version: res.policy?.version ?? state.version })
      focusElement(thesisId ? `ips-thesis-${thesisId}` : `ips-clause-${clause ?? proposal.target?.clause ?? ''}`)
    })
  }

  const openProposalEdit = (proposal, clause) => {
    if (proposal.scope === 'policy') {
      const nextValue = proposal.diff?.[0]?.after
      openClauseEdit(clause, { value: nextValue, proposalId: proposal.id, mode: 'proposal' })
      return
    }
    setProposalEdit({ proposal, fields: proposalEditFields(proposal) })
  }

  const submitProposalEdit = async () => {
    if (!proposalEdit) return
    const p = proposalEdit.proposal
    const f = proposalEdit.fields
    let edits
    if (p.type === 'set_status') edits = { value: f.value, rationale: f.rationale }
    else if (p.type === 'update_thesis') edits = { patch: f.patch }
    else if (p.type === 'add_check' || p.type === 'update_check') edits = { patch: f.patch }
    else if (p.type === 'record_decision') edits = { title: f.title, body: f.body }
    else edits = f
    try {
      await model.resolveProposal(p.id, 'edited', edits, undefined, p.target?.id)
      setProposalEdit(null)
      model.showToast('proposalAcceptedThesis')
      focusElement(`ips-thesis-${p.target?.id ?? ''}`)
    } catch (error) {
      setProposalEdit({ ...proposalEdit, error })
    }
  }

  const renderHelp = (key, label) => h(HelpBubble, { t, helpKey: key, label, open: helpOpen, setOpen: setHelpOpen })

  // ── policy page ───────────────────────────────────────────────────────────

  const clauseProposals = (clause) => (state.policyProposals ?? []).filter((p) => (p.target?.clause ?? p.payload?.clause ?? p.target_clause) === clause)

  const renderProposalBar = (proposal, { clause, thesisId } = {}) => {
    const conflictP = proposal.conflict === true
    const isRejecting = rejecting?.id === proposal.id
    const showEvidence = evidenceOpen === proposal.id
    const evidence = Array.isArray(proposal.evidence) ? proposal.evidence : []
    const diffRows = proposalDiffRows(t, proposal, clause ?? proposal.target?.clause)
    return h('div', {
      key: proposal.id, 'data-proposal-pending': proposal.id,
      className: conflictP ? 'ips-suggest ips-suggest-conflict' : 'ips-suggest',
    },
      h('div', { className: 'ips-suggest-head' }, conflictP ? t('aiConflict') : t('aiSuggestion').replace('{title}', proposalTitle(t, proposal))),
      diffRows.length > 0 ? h('div', { className: 'ips-diff-box', 'aria-label': t('diffChange') },
        ...diffRows.map((row, index) => h('div', { key: index, className: 'ips-diff-row' },
          h('div', { className: 'ips-diff-col' },
            h('span', { className: 'ips-diff-label' }, row.label && row.label !== t('diffChange') ? `${row.label} · ${t('diffCurrent')}` : t('diffCurrent')),
            h('span', { className: 'ips-diff-old' }, row.before)),
          h('span', { className: 'ips-diff-arrow', 'aria-hidden': 'true' }, '→'),
          h('div', { className: 'ips-diff-col' },
            h('span', { className: 'ips-diff-label' }, t('diffProposed')),
            h('span', { className: 'ips-diff-new' }, row.after))))) : null,
      h('div', null, t('aiReason').replace('{text}', proposal.rationale ?? '')),
      errorFor(`proposal:${proposal.id}`) ? h(ErrorLine, { error: errorFor(`proposal:${proposal.id}`), t, onDismiss: () => model.clear(`proposal:${proposal.id}`) }) : null,
      h('div', { className: 'ips-suggest-actions' },
        h('button', {
          type: 'button', className: 'ips-linkbtn',
          onClick: () => setEvidenceOpen(showEvidence ? null : proposal.id),
        }, showEvidence ? t('collapseEvidence') : t('expandEvidence')),
        ...(conflictP ? [] : [
          h('button', {
            key: 'accept', type: 'button', className: 'ips-btn', disabled: disabled || state.busy,
            onClick: () => acceptProposal(proposal, thesisId, clause),
          }, t('accept')),
          h('button', {
            key: 'edit', type: 'button', className: 'ips-btn', disabled: disabled || state.busy,
            onClick: () => openProposalEdit(proposal, clause ?? proposal.target?.clause),
          }, t('editAccept')),
        ]),
        ...(isRejecting ? [] : [
          h('button', {
            key: 'reject', type: 'button', className: 'ips-btn', disabled: disabled || state.busy,
            onClick: () => setRejecting({ id: proposal.id, note: '' }),
          }, t('reject')),
        ]),
        ...(conflictP ? [
          h('button', {
            key: 'copy', type: 'button', className: 'ips-btn',
            onClick: () => { void copyText(`请重新起草这条建议：${proposal.target_title ?? ''}\n当前值：${valueTextOf(t, proposal.current_value, clause ?? proposal.target?.clause)}\n旧建议：${proposal.rationale ?? ''}`).then((ok) => model.showToast(ok ? 'copied' : 'copyFailed')) },
          }, t('copyRerunGuide')),
        ] : []),
      ),
      showEvidence ? h('div', { className: 'ips-field-hint' },
        ...evidence.map((entry) => h('div', { key: entry.id }, `${entry.claim}${entry.source_type ? ` · ${entry.source_type}` : ''}`)),
        proposal.run_ref ? h('div', null, `${proposal.run_ref.taskTitle ?? ''} ${proposal.run_ref.runId ?? ''}`.trim()) : null,
        proposal.method_refs?.length ? h('div', null, proposal.method_refs.join(' · ')) : null,
        proposal.session_id ? h('div', null, `${t('openSession')}: ${proposal.session_id}`) : null) : null,
      isRejecting ? h('div', { className: 'ips-edit' },
        h('div', null, t('rejectPrompt')),
        h('input', {
          type: 'text', className: 'ips-input', value: rejecting.note ?? '', placeholder: t('rejectNote'), 'aria-label': t('rejectNote'),
          onChange: (event) => setRejecting({ id: proposal.id, note: event.target.value }),
        }),
        h('div', { className: 'ips-suggest-actions' },
          h('button', {
            type: 'button', className: 'ips-btn ips-btn-danger', disabled: disabled || state.busy,
            onClick: () => {
              const note = rejecting.note ?? ''
              setRejecting(null)
              attempt(`proposal:${proposal.id}`, () => model.resolveProposal(proposal.id, 'rejected', undefined, note, thesisId))
            },
          }, t('rejectConfirm')),
          h('button', { type: 'button', className: 'ips-btn', onClick: () => setRejecting(null) }, t('rejectCancel')))) : null)
  }

  const renderEditControls = () => {
    if (!editing) return null
    const { clause } = editing
    const err = editing.error ? errorText(t, editing.error) : editing.noteError
    const controls = []
    const update = (patch) => setEditing({ ...editing, ...patch, error: null })
    if (clause === 'objective' || clause === 'horizon' || clause === 'liquidity' || clause === 'review_cadence') {
      const isSingleNote = clause !== 'review_cadence'
      const options = SINGLE_OPTIONS[clause]
      const optionGroup = clause === 'review_cadence' ? 'cadence' : clause
      const current = clause === 'review_cadence' ? editing.value : editing.value?.kind ?? editing.value?.bucket
      const field = clause === 'horizon' ? 'bucket' : 'kind'
      const needsNote = clause === 'objective' ? current === 'other' : clause === 'horizon' && current === 'layered'
      controls.push(h('div', { key: 'options', className: 'ips-options-wrap' },
        h(OptionGrid, {
          label: clauseLabel(t, clause), value: current, disabled, focusRef: autoFocusRef,
          options: options.map((value) => ({ id: value, label: t(`opt.${optionGroup}.${value}`) })),
           onChange: (id) => {
             if (clause === 'review_cadence') update({ value: id })
             else update({ value: id === null ? { ...(editing.value ?? {}), [field]: null, note: '' } : { ...(editing.value ?? {}), [field]: id, note: editing.value?.note ?? '' } })
           },
          toggle: true,
        }),
        isSingleNote && needsNote ? h('input', {
          type: 'text', className: 'ips-input ips-input-emphasis', value: editing.value?.note ?? '',
          placeholder: t('noteRequiredPlaceholder'), 'aria-label': t('noteLabel'), maxLength: 50,
          onChange: (event) => update({ value: { ...(editing.value ?? {}), note: event.target.value } }),
          onBlur: (event) => { if (!String(event.target?.value ?? '').trim()) setEditing({ ...editing, noteError: t('noteRequired') }) },
        }) : null))
    } else if (clause === 'max_drawdown_pct') {
      controls.push(h('div', { key: 'num', className: `ips-inline ${editing.inline ? 'ips-inline-left' : 'ips-inline-center'}` },
        h('input', {
          ref: autoFocusRef, type: 'number', className: 'ips-input', min: 0, max: 100, step: 0.1,
          value: editing.value === null || editing.value === undefined ? '' : editing.value,
          'aria-label': clauseLabel(t, clause),
          onChange: (event) => update({ value: event.target.value === '' ? null : Number(event.target.value) }),
        }),
        h('span', null, '%')))
    } else if (clause === 'concentration') {
      const v = editing.value ?? { max_single_pct: null, max_industry_pct: null }
      const invalid = typeof v.max_single_pct === 'number' && typeof v.max_industry_pct === 'number' && v.max_single_pct > v.max_industry_pct
      const field = (label, key, ref) => h('label', { className: editing.inline ? 'ips-inline-field' : 'ips-field' },
          editing.inline ? h('span', null, label) : label,
          h('input', {
            ref, type: 'number', className: 'ips-input', min: 1, max: 100, step: 0.1,
            value: v[key] ?? '',
            'aria-label': label,
            onChange: (event) => update({ value: { ...v, [key]: event.target.value === '' ? null : Number(event.target.value) } }),
          }),
          editing.inline ? h('span', null, '%') : null)
      controls.push(h('div', { key: 'conc', className: editing.inline ? 'ips-inline ips-concentration-inline' : 'ips-inline' },
        field(t('singleMaxLabel'), 'max_single_pct', autoFocusRef),
        field(t('industryMaxLabel'), 'max_industry_pct')))
      if (invalid) controls.push(h('div', { key: 'conc-err', className: 'ips-field-error' }, t('concentrationOrder')))
    } else if (clause === 'allowed_markets' || clause === 'investment_styles') {
      const list = clause === 'allowed_markets' ? MARKETS : STYLES
      const current = Array.isArray(editing.value) ? editing.value : []
      const disabledStyles = clause === 'investment_styles' && current.length >= 3
      controls.push(h('div', { key: 'multi', className: 'ips-pills' },
        ...(clause === 'allowed_markets' ? [h('button', {
          ref: autoFocusRef, key: 'none', type: 'button', role: 'checkbox', className: 'ips-chip', 'aria-checked': current.length === 0,
          onClick: () => update({ value: [] }),
        }, h('span', { className: 'ips-check-mark', 'aria-hidden': 'true' }), t('unspecifiedOption'))] : []),
        ...list.map((entry, index) => {
          const selected = current.includes(entry)
          const isDisabled = disabledStyles && !selected
          return h('button', {
            ref: index === 0 && clause !== 'allowed_markets' ? autoFocusRef : undefined,
            key: entry, type: 'button', role: 'checkbox', className: 'ips-chip', 'aria-checked': selected,
            disabled: isDisabled,
            onClick: () => {
              const next = selected ? current.filter((item) => item !== entry) : [...current, entry]
              update({ value: next })
            },
          }, h('span', { className: 'ips-check-mark', 'aria-hidden': 'true' }), t(`opt.${clause === 'allowed_markets' ? 'market' : 'style'}.${entry}`))
        })))
      if (clause === 'investment_styles') {
        controls.push(h('div', { key: 'style-hint', className: 'ips-field-hint' }, `${formatText(t, 'stylesCount', { n: current.length })}${disabledStyles ? ` · ${t('maxStyles')}` : ''}`))
      }
    } else if (editing.inline && (clause === 'other_constraints' || clause === 'capability_circle')) {
      controls.push(h('div', { key: 'inline-text', className: 'ips-field' },
        h('input', {
          ref: autoFocusRef, type: 'text', className: 'ips-input', value: editing.text ?? '',
          placeholder: t(clause === 'capability_circle' ? 'capabilityCirclePlaceholder' : 'otherConstraintsPlaceholder'),
          'aria-label': clauseLabel(t, clause),
          onChange: (event) => update({ text: event.target.value }),
        })))
    } else if (LIST_CLAUSES.includes(clause)) {
      const items = Array.isArray(editing.value) ? editing.value : []
      controls.push(h('div', { key: 'list', className: 'ips-field' },
        ...items.map((item) => {
          const itemText = clause === 'exclusions' ? `${t(`opt.exclusion.${item.kind}`)} · ${item.value}` : item.text
          return h('div', {
            key: item.id, className: duplicate?.item_id === item.id && duplicate.clause === clause ? 'ips-list-item ips-list-item-duplicate' : 'ips-list-item',
            'data-duplicate': duplicate?.item_id === item.id ? 'true' : undefined,
          },
            h('span', null, itemText),
            h('span', { className: 'ips-inline' },
              h('button', {
                type: 'button', className: 'ips-linkbtn', 'aria-expanded': listEdit?.item?.id === item.id ? 'true' : 'false',
                onClick: () => {
                  if (listEdit?.item?.id === item.id) { setListEdit(null); saveFocus(); return }
                  setEditing(null); setConflict(null)
                  setListEdit({
                    clause, mode: 'edit', item,
                    kind: item.kind ?? null, value: item.value ?? '', text: item.text ?? '',
                  })
                },
              }, t('edit')),
              h('button', {
                type: 'button', className: 'ips-linkbtn', 'aria-label': `${t('remove')} ${itemText}`,
                disabled: disabled || state.busy,
                onClick: () => {
                  const previous = items
                  const next = items.filter((entry) => entry.id !== item.id)
                  const baseHash = state.clause_hashes[clause]
                  void (async () => {
                    try {
                      const res = await model.editClause(clause, next, baseHash)
                      setEditing({ ...editing, value: next, base_clause_hash: res.clause_hash })
                      setDuplicate(null)
                      model.showToast('removedToast', null, { clause, value: previous })
                      markFlash(`ips-clause-${clause}`)
                    } catch (error) {
                      if (error.code === 'duplicate') setDuplicate({ clause, item_id: error.item_id })
                      else setEditing({ ...editing, error })
                    }
                  })()
                },
              }, '×')))
        })))
    }
    return h('div', {
      className: 'ips-edit ips-clause-form',
      onKeyDown: (event) => {
        if (event.key === 'Escape') { event.preventDefault?.(); closeEdit(); return }
        if (event.key === 'Enter' && event.target?.tagName === 'INPUT') { event.preventDefault?.(); void saveEditing() }
      },
    },
      editing.mode === 'proposal' ? h('div', { className: 'ips-field-hint' }, t('suggestEditBanner')) : null,
      ...controls,
      err ? h('div', { className: 'ips-field-error', role: 'alert' }, typeof err === 'string' ? err : errorText(t, err)) : null,
      duplicate?.clause === clause ? h('div', { className: 'ips-field-error', role: 'alert' }, t('duplicateHint')) : null)
   }

    const editFooter = (inline = false) => {
      if (!editing) return undefined
      return h('div', { className: inline ? 'ips-edit-actions ips-inline-edit-actions' : 'ips-edit-actions' },
       h('button', {
          type: 'button', className: 'ips-linkbtn', disabled: editing.saving,
         onClick: () => { closeEdit(); saveFocus() },
       }, t('cancel')),
       h('button', {
          type: 'button', className: inline ? 'ips-linkbtn ips-inline-save' : 'ips-btn ips-btn-primary', disabled: disabled || state.busy || editing.saving,
         onClick: () => void saveEditing(),
       }, editing.saving ? t('saving') : t('save')))
   }

  const renderListValues = (clause) => {
    const items = Array.isArray(policy?.[clause]) ? policy[clause] : []
    if (items.length === 0) return null
    const itemTextOf = (item) => clause === 'exclusions' ? `${t(`opt.exclusion.${item.kind}`)} · ${item.value}` : item.text
    return h('div', { key: `${clause}-values`, className: 'ips-list-values', title: items.map(itemTextOf).join('；') },
      ...items.map((item) => {
        const itemText = itemTextOf(item)
        const isDup = duplicate?.clause === clause && duplicate?.item_id === item.id
        return h('span', {
          key: item.id,
          className: isDup ? 'ips-list-value ips-list-value-duplicate' : 'ips-list-value',
          'data-duplicate': isDup ? 'true' : undefined,
        }, itemText)
      }))
  }

  const openListEditor = (clause) => {
    const current = Array.isArray(policy?.[clause]) ? policy[clause] : []
    const fields = {}
    if (clause === 'exclusions') {
      for (const kind of EXCLUSION_KINDS) {
        fields[kind] = current.filter((item) => item.kind === kind).map((item) => item.value).join('、')
      }
    }
    return { clause, fields, text: '', removedIds: [] }
  }

  const submitListEdit = () => {
    if (!listEdit) return
    const clause = listEdit.clause
    const isExclusion = clause === 'exclusions'
    const items = Array.isArray(policy[clause]) ? policy[clause] : []
    let next
    if (isExclusion) {
      const kept = items.filter((item) => !EXCLUSION_KINDS.includes(item.kind))
      const edited = EXCLUSION_KINDS.map((kind) => {
        const value = String(listEdit.fields?.[kind] ?? '').trim()
        if (!value) return null
        const existing = items.find((item) => item.kind === kind)
        return { ...(existing ? { id: existing.id } : {}), kind, value, reason: null }
      }).filter(Boolean)
      next = [...kept, ...edited]
    } else {
      const removed = new Set(listEdit.removedIds ?? [])
      const remaining = items.filter((item) => !removed.has(item.id))
      const text = String(listEdit.text ?? '').trim()
      next = text ? [...remaining, { text }] : remaining
    }
    if (next.length === items.length && items.every((item, index) => JSON.stringify(item) === JSON.stringify(next[index]))) {
      setListEdit(null)
      return
    }
    const removedAny = next.length < items.length
    const baseHash = state.clause_hashes[clause]
    setListEdit({ ...listEdit, saving: true, error: null })
    void (async () => {
      try {
        await model.editClause(clause, next, baseHash)
        setListEdit(null)
        setDuplicate(null)
        if (removedAny) model.showToast('removedToast', null, { clause, value: items })
        else model.showToast('flashSaved')
        markFlash(`ips-clause-${clause}`)
      } catch (error) {
        if (error.code === 'no_change') { setListEdit(null); setDuplicate(null); return }
        if (error.code === 'duplicate') setDuplicate({ clause, item_id: error.item_id })
         else setListEdit({ ...listEdit, saving: false, error })
      }
    })()
  }

  const renderListInput = (clause) => {
    if (!listEdit || listEdit.clause !== clause) return null
    const isExclusion = clause === 'exclusions'
    const current = Array.isArray(policy?.[clause]) ? policy[clause] : []
    const removedIds = new Set(listEdit.removedIds ?? [])
    const visibleItems = current.filter((item) => !removedIds.has(item.id))
    return h('div', {
      className: 'ips-edit ips-clause-form',
      onKeyDown: (event) => {
        if (event.key === 'Escape') { event.preventDefault?.(); setListEdit(null); saveFocus() }
      },
    },
      isExclusion ? h('div', { className: 'ips-exclusion-options', role: 'group', 'aria-label': t('exclusion.kind') },
        ...EXCLUSION_KINDS.map((kind, index) => {
          const value = listEdit.fields?.[kind] ?? ''
          const label = t(`opt.exclusion.${kind}`)
          const setField = (next) => setListEdit({ ...listEdit, fields: { ...(listEdit.fields ?? {}), [kind]: next } })
          return h('div', { key: kind, className: 'ips-exclusion-option' },
            h('div', { className: 'ips-exclusion-kind' }, label),
            h('div', { className: 'ips-exclusion-fields' },
              h('input', {
                ref: index === 0 ? autoFocusRef : undefined,
                type: 'text', className: 'ips-input', value, placeholder: t(`exclusion.placeholder.${kind}`),
                'aria-label': `${label} ${t('exclusion.nameLabel')}`,
                onChange: (event) => setField(event.target.value),
                onKeyDown: (event) => { if (event.key === 'Enter') { event.preventDefault?.(); submitListEdit() } },
              })))
        })) : h('div', { className: 'ips-list-edit' },
        visibleItems.length > 0 ? h('div', { className: 'ips-list-edit-items' },
          ...visibleItems.map((item) => h('div', { key: item.id, className: 'ips-list-edit-item' },
            h('span', null, item.text),
            h('button', {
              type: 'button', className: 'ips-list-edit-remove', 'aria-label': `${t('remove')} ${item.text}`,
              onClick: () => setListEdit({ ...listEdit, removedIds: [...(listEdit.removedIds ?? []), item.id] }),
            }, h(IconCloseOutlineRegular, { size: 11 }))))) : null,
        h('input', {
          ref: autoFocusRef, type: 'text', className: 'ips-input', value: listEdit.text, placeholder: t('list.itemName'), 'aria-label': t('list.itemName'),
          onChange: (event) => setListEdit({ ...listEdit, text: event.target.value }),
          onKeyDown: (event) => { if (event.key === 'Enter') { event.preventDefault?.(); submitListEdit() } },
        })),
      listEdit.error ? h('div', { className: 'ips-field-error', role: 'alert' }, errorText(t, listEdit.error)) : null,
      duplicate?.clause === clause ? h('div', { className: 'ips-field-error', role: 'alert' }, t('duplicateHint')) : null)
   }

   const listFooter = () => {
     if (!listEdit) return undefined
     return h('div', { className: 'ips-edit-actions' },
       h('button', {
         type: 'button', className: 'ips-btn', disabled: listEdit.saving,
         onClick: () => { setListEdit(null); saveFocus() },
       }, t('cancel')),
       h('button', {
         type: 'button', className: 'ips-btn ips-btn-primary', disabled: disabled || state.busy || listEdit.saving,
         onClick: () => void submitListEdit(),
       }, listEdit.saving ? t('saving') : t('save')))
   }

  const renderClauseModal = () => {
    if (editing && !editing.inline) {
      const conflictBanner = conflict?.kind === 'clause' ? h('div', { className: 'ips-banner ips-error', role: 'alert' },
        h('div', null,
          h('div', null, t('conflictTitle')),
          h('div', { className: 'ips-field-hint' }, t('conflictBody'))),
        h('div', { className: 'ips-inline' },
          h('button', { type: 'button', className: 'ips-btn ips-btn-primary', onClick: () => void confirmConflictKeep() }, t('conflictKeep')),
          h('button', { type: 'button', className: 'ips-btn', onClick: () => { closeEdit() } }, t('conflictDiscard')))) : null
      return h(Modal, {
        open: true, onClose: () => { closeEdit(); saveFocus() },
        title: `${t('edit')}${clauseLabel(t, editing.clause)}`, closeLabel: t('close'),
        className: 'ips-clause-dialog', footer: editFooter(),
      }, h('div', { className: 'ips-clause-modal' }, renderEditControls(), conflictBanner))
    }
    if (listEdit) {
      return h(Modal, {
        open: true, onClose: () => { setListEdit(null); saveFocus() },
        title: `${t('edit')}${clauseLabel(t, listEdit.clause)}`, closeLabel: t('close'),
        className: 'ips-clause-dialog', footer: listFooter(),
      }, h('div', { className: 'ips-clause-modal' }, renderListInput(listEdit.clause)))
    }
    return null
  }

  const renderClause = (clause) => {
    const value = policy?.[clause]
    const label = clauseLabel(t, clause)
    const display = clauseDisplay(t, policy, clause)
    const proposals = clauseProposals(clause)
    const isEditing = editing?.clause === clause
    const rowId = `ips-clause-${clause}`
    return h('div', {
      key: clause, id: rowId, tabIndex: -1,
      className: flashRow === rowId ? 'ips-clause-row-container ips-row-flash' : 'ips-clause-row-container',
    },
      h('div', { className: isEditing && editing.inline ? 'ips-clause-row ips-clause-row-editing' : 'ips-clause-row' },
        h('h3', { className: 'ips-clause-label' },
          h('span', null, label),
          renderHelp(clause, label)),
        h('div', {
          className: isEditing && editing.inline ? 'ips-clause-value ips-inline-editor' : 'ips-clause-value',
          'data-empty': clauseEmpty(clause, value) ? 'true' : undefined,
        }, isEditing && editing.inline ? renderEditControls() : (LIST_CLAUSES.includes(clause) ? renderListValues(clause) : display)),
        h('div', { className: 'ips-clause-actions' },
           isEditing && editing.inline
             ? editFooter(true)
             : clause === 'exclusions'
             ? h('button', {
              type: 'button', className: 'ips-linkbtn', disabled: disabled || editing !== null || state.busy,
              'aria-expanded': listEdit?.clause === clause ? 'true' : 'false',
              onClick: () => {
                if (editing !== null) { setConflict({ kind: 'edit' }); return }
                setDuplicate(null)
                if (listEdit?.clause === clause) { setListEdit(null); saveFocus(); return }
                setEditing(null); setConflict(null)
                setListEdit(openListEditor(clause))
              },
            }, listEdit?.clause === clause ? t('cancel') : [h(IconEditOutlineRegular, { size: 13 }), t('edit')])
             : h('button', {
               type: 'button', className: 'ips-linkbtn', disabled: disabled || (editing !== null && editing.clause !== clause) || state.busy,
               'aria-expanded': isEditing ? 'true' : 'false',
               onClick: () => {
                 if (editing !== null && editing.clause !== clause) { setConflict({ kind: 'edit', nextClause: clause }); return }
                 if (isEditing) { closeEdit(); saveFocus(); return }
                 openClauseEdit(clause)
               },
            }, h(IconEditOutlineRegular, { size: 13 }), t('edit')))),
       ...proposals.map((proposal) => renderProposalBar(proposal, { clause })))
  }

  const renderOverview = () => {
    const filled = Number(state.filled_count ?? 0)
    const missingCount = state.missing_clauses.length
    const completion = Math.round((filled / 11) * 100)
    const pendingCount = Number(state.pending_policy_count ?? 0)
    if (filled === 11 && missingCount === 0 && pendingCount === 0) {
      return h('div', { className: 'ips-overview ips-overview-compact', role: 'status' },
        h('div', { className: 'ips-compact-row' },
          h('span', { className: 'ips-compact-check', 'aria-hidden': 'true' }, '✓'),
          h('span', null, formatText(t, 'profileComplete', { n: filled, total: 11 }))),
        h('button', {
          type: 'button', className: 'ips-linkbtn ips-linkbtn-accent',
          onClick: () => jumpToSection('ips-section-5'),
        }, t('viewExecution')))
    }
    const isAllEmpty = filled === 0
    return h('div', { className: 'ips-overview', role: 'status' },
      h('div', { className: 'ips-overview-main' },
        h('div', { className: 'ips-overview-kicker' }, t('completion')),
        h('div', { className: 'ips-overview-value' }, `${completion}%`),
        h('div', {
          className: 'ips-progress', role: 'progressbar', 'aria-label': t('completion'),
          'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': completion,
        }, h('span', { style: { width: `${completion}%` } })),
        h('div', { className: 'ips-overview-note' }, formatText(t, 'clausesDone', { n: filled }))),
      missingCount > 0 ? h('div', { className: 'ips-overview-action' },
        h('button', {
          type: 'button', className: 'ips-missing-cta',
          onClick: () => { const first = state.missing_clauses[0]?.clause; if (first) openClauseEdit(first) },
        }, isAllEmpty ? t('startFirst') : formatText(t, 'missingHint', { n: missingCount }))) : null,
      isAllEmpty ? h('div', { className: 'ips-overview-guide-row' },
        h('span', null, t('emptyGuide')),
        h('button', {
          type: 'button', className: 'ips-btn',
          onClick: () => { void copyText(t('fillGuideText')).then((ok) => model.showToast(ok ? 'copied' : 'copyFailed')) },
        }, t('copyFillGuide'))) : null)
  }

  const renderSectionRail = () => {
    const entries = CLAUSES.map((section, index) => {
      const done = section.ids.filter((clause) => !clauseEmpty(clause, policy?.[clause])).length
      const pending = section.ids.reduce((total, clause) => total + clauseProposals(clause).length, 0)
      return { id: `ips-section-${index + 1}`, label: t(section.section), done, total: section.ids.length, pending }
    })
    entries.push({ id: 'ips-section-5', label: t('section.5'), done: null, total: null, pending: 0 })
    return h('nav', { className: 'ips-rail', 'aria-label': t('navLabel') },
      ...entries.map((entry) => h('button', {
        key: entry.id, type: 'button', className: 'ips-rail-item',
        'aria-current': activeSection === entry.id ? 'true' : undefined,
        onClick: () => jumpToSection(entry.id),
      },
        h('span', { className: 'ips-rail-label' }, entry.label),
        entry.total !== null ? h('span', { className: 'ips-rail-count' }, `${entry.done}/${entry.total}`) : null,
        entry.pending > 0
          ? h('span', { className: 'ips-rail-dot', 'aria-label': formatText(t, 'tabPendingAria', { n: entry.pending }) }, '●')
          : null)),
      state.pending_policy_count > 0 ? h('div', { className: 'ips-rail-pending-box' },
        h('span', { className: 'ips-rail-pending-text' }, formatText(t, 'railPending', { n: state.pending_policy_count })),
        h('button', {
          type: 'button', className: 'ips-btn ips-btn-primary ips-rail-next', onClick: jumpToNextPending,
        }, t('locateNext'))) : null)
  }

  const renderPolicyTab = () => h('div', null,
    renderOverview(),
    h('div', { className: 'ips-policy-layout' },
      renderSectionRail(),
      h('div', { className: 'ips-policy-body' }, ...renderPolicySections())))

  const renderPolicySections = () => {
    const out = []
    CLAUSES.forEach((section, index) => {
      out.push(h('section', {
        key: section.section, id: `ips-section-${index + 1}`, tabIndex: -1, className: 'ips-section',
      },
        h('h2', null, t(section.section)),
        ...section.ids.map((clause) => renderClause(clause))))
    })
    out.push(h('section', { key: 'section.5', id: 'ips-section-5', tabIndex: -1, className: 'ips-section' },
      h('h2', null, t('section.5')),
      h('ol', { className: 'ips-exec-list' }, ...[1, 2, 3, 4, 5].map((n) => {
        const text = t(`execution.${n}`)
        const cut = Math.max(text.indexOf('：'), text.indexOf(': '))
        if (cut <= 0) return h('li', { key: n }, text)
        return h('li', { key: n },
          h('strong', { className: 'ips-exec-lead' }, text.slice(0, cut + 1)),
          ' ',
          text.slice(cut + 1).trim())
      }))))
    const revCount = state.revisionsTotal
    out.push(h('div', { key: 'revisions', className: 'ips-footer' },
      h('div', { className: 'ips-revisions-head' },
        h('button', {
          type: 'button', className: 'ips-linkbtn ips-revisions-toggle',
          'aria-expanded': state.revisionsOpen ? 'true' : 'false',
          onClick: () => {
            if (!state.revisionsOpen) attempt('load:revisions', () => model.loadRevisions(Math.max(state.revisionsLimit, 10)))
            else model.patch({ revisionsOpen: false })
          },
        }, h(IconChevronRightOutlineRegular, { size: 13, className: 'ips-disclosure-icon', 'aria-hidden': 'true' }),
        formatText(t, 'revisionsTitle', { n: revCount })),
        state.revisionsOpen && revCount > 0 ? h('button', {
          type: 'button', className: 'ips-linkbtn', disabled: disabled || state.busy,
          onClick: () => setRevisionsConfirmOpen(true),
        }, t('revisionsClear')) : null),
      state.revisionsOpen ? h('ul', { className: 'ips-revision-list' },
        ...(state.revisions.length === 0 ? [h('li', { key: 'empty', className: 'ips-revision-item' }, t('revisionEmpty'))] : state.revisions
          .filter((entry) => entry.action !== 'reject_proposal')
          .map((entry) => h('li', { key: entry.id, className: 'ips-revision-item' },
            h('div', null, `${formatDate(entry.at, now)} · ${operatorText(t, entry)}`),
            ...(entry.changes ?? []).map((change, index) => h('div', { key: index, className: 'ips-field-hint' },
              `${change.label ?? ''}：${valueTextOf(t, change.before, revisionClause(change))} → ${valueTextOf(t, change.after, revisionClause(change))}`)),
            entry.note ? h('div', { className: 'ips-field-hint' }, formatText(t, 'revisionReason', { text: entry.note })) : null))),
        state.revisions.length < revCount ? h('li', { className: 'ips-revision-item' },
          h('button', {
            type: 'button', className: 'ips-linkbtn',
            onClick: () => attempt('load:revisions', () => model.loadRevisions(state.revisionsLimit + 10)),
          }, t('showMore'))) : null) : null))
    return out
  }

  function revisionClause(change) {
    if (typeof change?.clause === 'string' && change.clause.length > 0) return change.clause
    const path = typeof change?.path === 'string' ? change.path : ''
    return path.startsWith('policy.') ? path.slice('policy.'.length) : undefined
  }

  function operatorText(tt, entry) {
    if (entry.action === 'edit_proposal') return tt('operator.edit_proposal')
    if (entry.action === 'accept_proposal') return tt('operator.accept_proposal')
    return tt('operator.edit')
  }

  // ── theses list ───────────────────────────────────────────────────────────

  const renderCard = (item) => {
    const group = thesisGroup(item)
    const pending = (item.pending_proposals ?? [])[0]
    const active = item.id === activeDetailId
    let badge = null
    if (group === 'archived') badge = t('archivedBadge')
    else if (item.draft === true) badge = t('draftBadge')
    else if (pending) badge = proposalBadgeLabel(t, pending)
    return h('div', {
      key: item.id, className: 'ips-card',
      'data-thesis-id': item.id,
      'data-active': active ? 'true' : undefined,
    },
      h('button', {
        type: 'button', className: 'ips-card-open', 'aria-label': item.subject?.name ?? t('tabTheses'),
        onClick: () => openDetail(item.id),
        onKeyDown: (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault?.()
          openDetail(item.id)
        },
      },
        h('div', { className: 'ips-card-top' },
          h('span', { className: 'ips-card-name' }, item.subject?.name ?? ''),
          item.subject?.thscode ? h('span', { className: 'ips-card-code' }, item.subject.thscode) : null,
          h('span', { className: 'ips-status', 'data-tone': statusTone(item.status?.value) },
            item.status?.label ?? t(`opt.status.${item.status?.value ?? 'INSUFFICIENT_EVIDENCE'}`)),
          item.status_drift === true ? h('span', { className: 'ips-tag ips-tag-warn' }, t('driftBadge')) : null,
          badge ? h('span', { className: 'ips-tag' }, badge) : null,
          h('span', { className: 'ips-card-chevron', 'aria-hidden': 'true' }, h(IconChevronRightOutlineRegular, { size: 14 }))),
        h('div', { className: 'ips-card-oneline' }, item.one_liner ?? '')),
      h('div', { className: 'ips-card-meta' },
        group === 'tracking' && item.next_review_date
          ? h('span', { className: item.review_overdue ? 'ips-warn' : '' }, `${t('nextReviewLabel')} ${item.next_review_date}${item.review_overdue ? ` · ${t('reviewOverdue')}` : ''}`)
          : null,
        group === 'tracking' && item.checks_summary
          ? h('span', null, formatText(t, 'checksProgress', {
            fresh: item.checks_summary.fresh ?? 0, active: item.checks_summary.active ?? 0,
          }))
          : null,
        item.session_id ? h('button', {
          type: 'button', className: 'ips-linkbtn', disabled: typeof openSession !== 'function',
          onClick: () => { if (typeof openSession === 'function') openSession(item.session_id) },
        }, t('researchSession')) : null))
  }

  const renderThesesList = () => {
    if (state.thesesError) {
      return h('div', null, h('div', { className: 'ips-banner ips-error', role: 'alert' }, errorText(t, state.thesesError)))
    }
    if (state.thesesLoading && !state.thesesLoaded) {
      return h('div', null, h('div', { className: 'ips-skeleton' }), h('div', { className: 'ips-skeleton' }))
    }
    const all = state.theses ?? []
    const query = thesisSearch.trim().toLowerCase()
    const matches = (item) => {
      if (query && ![item.subject?.name, item.subject?.thscode, item.one_liner]
        .some((value) => String(value ?? '').toLowerCase().includes(query))) return false
      if (thesisFilter === 'pending') return thesisGroup(item) === 'pending'
      if (thesisFilter === 'drift') return item.status_drift === true || item.review_overdue === true
      return true
    }
    const items = all.filter(matches)
    const pending = items.filter((item) => thesisGroup(item) === 'pending')
    const tracking = items.filter((item) => thesisGroup(item) === 'tracking')
    const archived = (state.archivedTheses ?? []).filter(matches)
    const empty = all.length === 0 && (state.archivedTheses ?? []).length === 0
    const toolbar = h('div', { className: 'ips-theses-toolbar' },
      h('input', {
        type: 'text', className: 'ips-input ips-theses-search', value: thesisSearch,
        placeholder: t('thesesSearchPlaceholder'), 'aria-label': t('thesesSearchPlaceholder'),
        onChange: (event) => setThesisSearch(event.target.value),
      }),
      h('div', { className: 'ips-theses-filters', role: 'group', 'aria-label': t('filterAll') },
        ...[['all', 'filterAll'], ['pending', 'filterPending'], ['drift', 'filterDrift']].map(([id, key]) => h('button', {
          key: id, type: 'button',
          className: thesisFilter === id ? 'ips-chip ips-filter-active' : 'ips-chip',
          'aria-pressed': thesisFilter === id,
          onClick: () => setThesisFilter(id),
        }, t(key)))))
    return h('div', null,
      toolbar,
      empty ? h('div', { className: 'ips-empty' },
        h('div', null, t('thesesEmpty')),
        h('div', { className: 'ips-inline' },
          h('button', {
            type: 'button', className: 'ips-btn',
            onClick: () => { void copyText(t('firstThesisGuideText')).then((ok) => model.showToast(ok ? 'emptyThesisGuideCopied' : 'copyFailed')) },
          }, t('firstThesisGuide')))) : null,
      !empty && items.length === 0 && archived.length === 0
        ? h('div', { className: 'ips-field-hint' }, t('list.empty')) : null,
      pending.length > 0 ? h('section', { className: 'ips-group' },
        h('h3', { className: 'ips-group-title' }, formatText(t, 'pendingGroup', { n: pending.length })),
        h('div', { className: 'ips-cards' }, ...pending.map(renderCard))) : null,
      tracking.length > 0 ? h('section', { className: 'ips-group' },
        h('h3', { className: 'ips-group-title' }, formatText(t, 'trackingGroup', { n: tracking.length })),
        h('div', { className: 'ips-cards' }, ...tracking.map(renderCard))) : null,
      h('section', { className: 'ips-group' },
        h('button', {
          type: 'button', className: 'ips-archive-toggle',
          'aria-expanded': state.archivedOpen ? 'true' : 'false',
          onClick: () => attempt('load:archived', () => model.setArchivedOpen(!state.archivedOpen)),
        },
          h(IconChevronRightOutlineRegular, { size: 13, className: 'ips-disclosure-icon', 'aria-hidden': 'true' }),
          formatText(t, 'archivedGroup', { n: state.archivedTheses?.length ?? 0 })),
        state.archivedOpen
          ? (state.archivedLoading
            ? h('div', { className: 'ips-skeleton' })
            : h('div', { className: 'ips-cards' }, ...archived.map(renderCard)))
          : null))
  }

  // ── thesis detail ─────────────────────────────────────────────────────────

  const renderTimelineItem = (item) => {
    const date = item.type === 'decision' ? item.created_at : item.as_of
    const label = timelineLabel(t, item)
    const isEvidence = item.type === 'evidence'
    const sourceUrl = isEvidence && item.source?.locator && /^https?:\/\//.test(item.source.locator) ? item.source.locator : null
    const stance = isEvidence ? evidenceStanceText(t, item) : ''
    return h('li', { key: `${item.type}:${item.id}`, className: 'ips-timeline-item' },
      h('span', { className: 'ips-timeline-date' }, formatDate(date, now)),
      h('span', { className: 'ips-timeline-tag' },
        `${label}${isEvidence ? ` · ${stance}` : ''}${isEvidence && item.claim_type === 'ai_inference' ? ` · ${t('aiAnalysis')}` : ''}`),
      h('span', { className: 'ips-timeline-body' }, item.claim ?? item.body ?? ''),
      h('span', { className: 'ips-timeline-actions' },
        item.corrected_by ? h('span', { className: 'ips-field-hint' }, t('correctedMark')) : null,
        sourceUrl ? h('a', { href: sourceUrl, target: '_blank', rel: 'noreferrer' }, t('viewSource')) : null,
        item.session_id ? h('button', {
          type: 'button', className: 'ips-linkbtn',
          disabled: typeof openSession !== 'function',
          onClick: () => { if (typeof openSession === 'function') openSession(item.session_id) },
        }, t('openSession')) : null,
        isEvidence && item.kind === 'fact' && !item.corrected_by ? h('button', {
          type: 'button', className: 'ips-linkbtn', disabled: disabled,
          onClick: () => setModal({ type: 'correct', evidence: item, thesisId: state.detail.thesis.id }),
        }, t('correctBtn')) : null,
        item.type === 'decision' ? h('button', {
          type: 'button', className: 'ips-linkbtn', disabled: disabled,
          onClick: () => setModal({ type: 'editDecision', decision: item, thesisId: state.detail.thesis.id }),
        }, t('editDecisionBtn')) : null))
  }

  const renderDetail = () => {
    if (state.detailLoading && !currentDetail) return h('div', null, h('div', { className: 'ips-skeleton' }), h('div', { className: 'ips-skeleton' }))
    if (state.detailError && !currentDetail) {
      return h('div', null,
        h('div', { className: 'ips-banner ips-error', role: 'alert' }, errorText(t, state.detailError)))
    }
    if (!currentDetail) return null
    const thesis = currentDetail.thesis
    const checks = currentDetail.checks ?? []
    const activeChecks = checks.filter((check) => check.active !== false)
    const timeline = currentDetail.timeline ?? []
    const pendingProposals = currentDetail.pending_proposals ?? []
    const watchlist = currentDetail.watchlist ?? {}
    const completeness = currentDetail.completeness ?? { complete: true, missing: [] }
    const isDraft = thesis.confirmed === null
    const isArchived = thesis.lifecycle === 'archived'
    const watchCode = thesis.anchors?.watchlist_code
    const canWatch = !isDraft && !isArchived && thesis.subject?.kind === 'instrument' && thesis.subject?.thscode
    return h('div', null,
      h('div', { className: 'ips-detail-head' },
        h('div', { className: 'ips-detail-title' },
          h('span', { className: 'ips-detail-name' }, thesis.subject?.name ?? ''),
          thesis.subject?.thscode ? h('span', { className: 'ips-detail-code' }, thesis.subject.thscode) : null,
          thesis.session_id ? h('button', {
            type: 'button', className: 'ips-linkbtn', disabled: typeof openSession !== 'function',
            onClick: () => { if (typeof openSession === 'function') openSession(thesis.session_id) },
          }, t('researchSession')) : null),
        h('div', { className: 'ips-detail-actions' },
          h('span', { className: 'ips-inline' },
            h('span', { className: 'ips-field-hint' }, t('statusLabel')),
            renderHelp('status', t('statusLabel')),
            h(MenuSelect, {
              t, label: t('statusLabel'), value: thesis.status?.value, menuKey: 'status',
              open: menuOpen, setOpen: setMenuOpen, disabled: disabled || isDraft || state.busy,
              className: 'ips-badgebtn',
              options: STATUS_VALUES.map((value) => ({ id: value, label: t(`opt.status.${value}`) })),
              onChange: (value) => {
                if (value === thesis.status?.value) return
                attempt(`status:${thesis.id}`, () => model.setStatus(thesis.id, value, ''))
              },
            })),
          canWatch ? (watchlist.anchored === true || watchlist.in_watchlist === true
            ? h('span', { className: 'ips-tag' }, `${t('inWatchlist')}${watchlist.held === true ? formatText(t, 'heldLabel', { pct: watchlist.weight_pct ?? '' }) : ''}`)
            : h('button', {
              type: 'button', className: 'ips-btn', disabled: disabled || state.busy,
              onClick: () => attempt(`watch:${thesis.id}`, () => model.addToWatchlist(thesis.id)),
            }, t('addWatchlist'))) : null,
          h(Menu, {
            open: menuOpen === 'more',
            anchor: h('button', {
              type: 'button', className: 'ips-btn', 'aria-haspopup': 'menu', 'aria-expanded': menuOpen === 'more',
              'aria-label': t('more'),
              onClick: () => setMenuOpen(menuOpen === 'more' ? null : 'more'),
            }, h(IconEllipsisOutlineRegular, { size: 14, 'aria-hidden': 'true' })),
            items: isDraft
              ? [{ id: 'discard', label: t('discardDraftAction'), danger: true }]
              : (isArchived
                ? [{ id: 'restore', label: t('restoreAction') }, { id: 'forget', label: t('deleteAction'), danger: true }]
                : [{ id: 'archive', label: t('archiveAction') }, { id: 'forget', label: t('deleteAction'), danger: true }]),
            onSelect: (id) => {
              setMenuOpen(null)
              if (id === 'discard') setModal({ type: 'rejectDraft', thesisId: thesis.id })
              else if (id === 'restore') attempt(`lifecycle:${thesis.id}`, () => model.setLifecycle(thesis.id, 'active'))
              else if (id === 'archive') setModal({ type: 'archive', thesisId: thesis.id, reason: 'invalidated' })
              else if (id === 'forget') setModal({ type: 'forget', thesisId: thesis.id })
            },
            onClose: () => setMenuOpen(null),
            align: 'end',
            portal: true,
          }))),
      h('div', { className: 'ips-detail-meta' },
        h('span', null, `${t('nextReviewLabel')}：${thesis.core?.next_review_date ?? t('notFilled')}`)),
      errorFor(`status:${thesis.id}`) ? h(ErrorLine, { error: errorFor(`status:${thesis.id}`), t, onDismiss: () => model.clear(`status:${thesis.id}`) }) : null,
      errorFor(`watch:${thesis.id}`) ? h(ErrorLine, { error: errorFor(`watch:${thesis.id}`), t, onDismiss: () => model.clear(`watch:${thesis.id}`) }) : null,

      canWatch && watchlist.available === true && watchlist.in_watchlist !== true && (watchCode || watchlist.anchored === false)
        ? h('div', { className: 'ips-banner' },
          h('span', null, t('notInWatchlistHint')),
          h('button', { type: 'button', className: 'ips-btn', disabled: disabled || state.busy, onClick: () => attempt('watch:' + thesis.id, () => model.addToWatchlist(thesis.id)) }, t('reAddWatchlist')))
        : null,
      thesis.status_drift === true ? h('div', { className: 'ips-banner ips-warn' },
        formatText(t, 'statusDrift', {
          date: formatDate(thesis.status?.decided_at ?? thesis.confirmed?.at, now) || t('notFilled'),
          n: (thesis.status_drift_checks ?? []).length,
        })) : null,
      isDraft ? h('div', { className: 'ips-banner' },
        h('span', null, t('draftBanner')),
        h('span', { className: 'ips-inline' },
          h('button', { type: 'button', className: 'ips-btn ips-btn-primary', disabled: disabled || state.busy, onClick: () => setModal({ type: 'confirmDraft', thesisId: thesis.id }) }, t('confirm')),
          h('button', { type: 'button', className: 'ips-btn', disabled: disabled || state.busy, onClick: () => setThesisEdit({ patch: corePatchFields(thesis) }) }, h(IconEditOutlineRegular, { size: 14 }), t('editConfirm')),
          h('button', { type: 'button', className: 'ips-btn', disabled: disabled || state.busy, onClick: () => setModal({ type: 'rejectDraft', thesisId: thesis.id }) }, t('discard')))) : null,
      ...pendingProposals.map((proposal) => renderProposalBar(proposal, { thesisId: thesis.id })),
      h('section', {
        id: 'ips-detail-core', tabIndex: -1,
        className: flashRow === 'ips-detail-core' ? 'ips-detail-section ips-row-flash' : 'ips-detail-section',
      },
        h('div', { className: 'ips-detail-section-head' },
          h('div', { className: 'ips-detail-section-title' }, h('span', null, t('coreLogic')), renderHelp('core_logic', t('coreLogic'))),
          h('button', { type: 'button', className: 'ips-btn', disabled: disabled || isArchived || state.busy, onClick: () => setThesisEdit({ patch: corePatchFields(thesis) }) }, h(IconEditOutlineRegular, { size: 14 }), t('edit'))),
        h('div', { className: 'ips-field-row' }, h('span', { className: 'ips-field-label' }, t('oneLiner')), h('span', null, thesis.core?.one_liner ?? '')),
        h('div', { className: 'ips-field-row' }, h('span', { className: 'ips-field-label' }, t('assumptions')),
          h('ul', { className: 'ips-bullet-list' }, ...(thesis.core?.assumptions ?? []).map((entry, i) => h('li', { key: i }, entry)))),
        h('div', { className: 'ips-field-row' }, h('span', { className: 'ips-field-label' }, t('catalysts')),
          h('ul', { className: 'ips-bullet-list' }, ...(thesis.core?.catalysts ?? []).map((entry) => h('li', { key: entry.id }, `${entry.text}${entry.date ? `（${entry.date}）` : ''}`)))),
        h('div', { className: 'ips-field-row' }, h('span', { className: 'ips-field-label' }, t('invalidationTriggers')),
          h('ul', { className: 'ips-bullet-list' }, ...(thesis.core?.invalidation_triggers ?? []).map((entry) => h('li', { key: entry.id }, entry.text)))),
        h('div', { className: 'ips-field-row' }, h('span', { className: 'ips-field-label' }, t('nextReview')), h('span', null, thesis.core?.next_review_date ?? t('notFilled')))),
      h('section', {
        id: 'ips-detail-checks', tabIndex: -1,
        className: flashRow === 'ips-detail-checks' ? 'ips-detail-section ips-row-flash' : 'ips-detail-section',
      },
        h('div', { className: 'ips-detail-section-head' },
          h('div', { className: 'ips-detail-section-title' }, h('span', null, t('checksTitle')), renderHelp('checks', t('checksTitle'))),
          h('button', {
            type: 'button', className: 'ips-btn', disabled: disabled || isArchived || activeChecks.length >= 5 || state.busy,
            onClick: () => setCheckEdit({ mode: 'add', thesisId: thesis.id, statement: '', kpiName: '', unit: '', op: '>=', value: '', value2: '', cadence_days: 30, check_mode: 'ai_assisted' }),
          }, h(IconPlusOutlineRegular, { size: 13 }), t('addCheck'))),
        activeChecks.length >= 5 ? h('div', { className: 'ips-field-hint' }, t('checkMaxHint')) : null,
        checks.length === 0 ? h('div', { className: 'ips-field-hint' }, t('checksEmpty')) : null,
        checks.length > 0 ? h('div', { className: 'ips-check-row ips-check-head', 'aria-hidden': 'true' },
          h('span', null, t('checkStatement')),
          h('span', null, t('thresholdLabel')),
          h('span', null, t('checkLastHead')),
          h('span', null, '')) : null,
        ...checks.map((check) => h('div', { key: check.id, className: 'ips-check-row' },
          h('div', null, check.statement, check.active === false ? h('span', { className: 'ips-tag' }, t('retiredBadge')) : null),
          h('div', null, check.threshold_text),
          h('div', { className: 'ips-check-last' },
            check.last_observation
              ? h('span', null,
                formatText(t, 'lastObserved', { value: numberText(check.last_observation.value), unit: check.kpi?.unit ?? '', date: formatDate(check.last_observation.as_of, now) }),
                ' ',
                h('span', {
                  className: 'ips-fresh', 'data-tone': check.freshness,
                  title: check.freshness === 'stale' ? formatText(t, 'dataStale', { date: formatDate(check.last_observation.as_of, now) }) : undefined,
                }, t(`opt.freshness.${check.freshness}`)))
              : t('checkNever')),
          check.active === false || isArchived ? null : h('div', { className: 'ips-check-actions' },
            h('button', {
              type: 'button', className: 'ips-linkbtn', disabled: disabled || state.busy,
              onClick: () => setCheckEdit({
                mode: 'edit', thesisId: thesis.id, checkId: check.id, baseVersion: thesis.version,
                statement: check.statement, kpiName: check.kpi?.name ?? '', unit: check.kpi?.unit ?? '',
                op: check.threshold?.op ?? '>=', value: String(check.threshold?.value ?? ''), value2: check.threshold?.value2 !== undefined ? String(check.threshold.value2) : '',
                cadence_days: check.cadence_days, check_mode: check.check_mode,
              }),
            }, t('edit')),
            h('button', {
              type: 'button', className: 'ips-linkbtn', disabled: disabled || state.busy,
              onClick: () => attempt('check:' + check.id, () => model.retireCheck(check.id, thesis.id)),
            }, t('retireCheck')))))),
      h('section', { className: 'ips-detail-section' },
        h('div', { className: 'ips-detail-section-head' },
          h('div', { className: 'ips-detail-section-title' }, h('span', null, t('timelineTitle')), renderHelp('timeline', t('timelineTitle'))),
          h('div', { className: 'ips-inline' },
            h('button', {
              type: 'button', className: 'ips-linkbtn', disabled: disabled || isArchived,
              onClick: () => setModal({ type: 'fact', thesisId: thesis.id, claim: '', stance: 'neutral', as_of: todayDate(now), url: '' }),
            }, t('addFact')),
            h('button', {
              type: 'button', className: 'ips-btn', disabled: disabled || isArchived || state.busy,
              onClick: () => setModal({ type: 'decision', thesisId: thesis.id, kind: 'decision', title: '', body: '' }),
            }, t('recordDecision')))),
        timeline.length === 0 ? h('div', { className: 'ips-field-hint' }, t('timelineEmpty')) : null,
        timeline.length > 0 ? h('ol', { className: 'ips-timeline-list' }, ...timeline.map(renderTimelineItem)) : null,
        currentDetail.next_cursor ? h('div', { className: 'ips-inline', style: { marginTop: 8 } },
          h('button', {
            type: 'button', className: 'ips-linkbtn',
            onClick: () => attempt('timeline:' + thesis.id, () => model.loadTimeline(thesis.id, currentDetail.next_cursor)),
          }, t('loadMore'))) : null),
      proposalEdit !== null ? renderProposalEditControls() : null,
      thesisEdit !== null && isDraft ? h('div', { className: 'ips-inline', style: { marginTop: 8 } },
        h('button', { type: 'button', className: 'ips-btn ips-btn-primary', disabled: disabled || state.busy, onClick: () => setModal({ type: 'confirmDraft', thesisId: thesis.id }) }, t('confirmStill'))) : null)
  }

  const renderThesisEditModal = () => {
    if (thesisEdit === null || !currentDetail) return null
    const thesis = currentDetail.thesis
    const isDraft = thesis.confirmed === null
    const update = (patch) => setThesisEdit({ ...thesisEdit, ...patch, error: null })
    return h(Modal, {
      open: true, onClose: () => { setThesisEdit(null); saveFocus() },
      title: t('editThesisTitle'), closeLabel: t('close'),
      className: 'ips-thesis-dialog',
      footer: h('div', { className: 'ips-modal-actions' },
        h('button', {
          type: 'button', className: 'ips-btn', disabled: thesisEdit.saving,
          onClick: () => { setThesisEdit(null); saveFocus() },
        }, t('cancel')),
        h('button', {
          type: 'button', className: 'ips-btn ips-btn-primary', disabled: disabled || state.busy || thesisEdit.saving,
          onClick: () => {
            const patch = patchFromCoreFields(thesisEdit.patch)
            setThesisEdit({ ...thesisEdit, saving: true, error: null })
            void (async () => {
              try {
                await model.updateThesis(thesis.id, patch, thesis.version)
                setThesisEdit(null)
                markFlash('ips-detail-core')
                if (isDraft) setModal({ type: 'confirmDraft', thesisId: thesis.id })
              } catch (error) { setThesisEdit({ ...thesisEdit, saving: false, error }) }
            })()
          },
        }, thesisEdit.saving ? t('saving') : t('save'))),
    },
      h('div', { className: 'ips-modal-body' },
        h('div', { className: 'ips-edit' },
          h('label', { className: 'ips-field' }, t('oneLiner'),
            h('textarea', {
              ref: autoFocusRef, className: 'ips-textarea', value: thesisEdit.patch.one_liner,
              onChange: (event) => update({ patch: { ...thesisEdit.patch, one_liner: event.target.value } }),
            })),
          h('label', { className: 'ips-field' }, t('assumptions'),
            h('textarea', {
              className: 'ips-textarea', value: thesisEdit.patch.assumptionsText, placeholder: t('assumptionsHint'),
              onChange: (event) => update({ patch: { ...thesisEdit.patch, assumptionsText: event.target.value } }),
            })),
          h('label', { className: 'ips-field' }, t('catalysts'),
            h('textarea', {
              className: 'ips-textarea', value: thesisEdit.patch.catalystsText, placeholder: t('catalystsHint'),
              onChange: (event) => update({ patch: { ...thesisEdit.patch, catalystsText: event.target.value } }),
            })),
          h('label', { className: 'ips-field' }, t('invalidationTriggers'),
            h('textarea', {
              className: 'ips-textarea', value: thesisEdit.patch.triggersText, placeholder: t('triggersHint'),
              onChange: (event) => update({ patch: { ...thesisEdit.patch, triggersText: event.target.value } }),
            })),
          h('label', { className: 'ips-field' }, t('nextReview'),
            h(NextReviewPicker, {
              t, label: t('nextReview'), value: thesisEdit.patch.next_review_date, menuKey: 'thesis-next',
              open: menuOpen, setOpen: setMenuOpen, disabled: disabled || state.busy,
              cadence: policy?.review_cadence,
              customDays: customDays['thesis-next'] ?? null,
              setCustomDays: (value) => setCustomDays('thesis-next', value),
              onChange: (value) => update({ patch: { ...thesisEdit.patch, next_review_date: value } }),
            })),
          thesisEdit.error ? h(ErrorLine, { error: thesisEdit.error, t }) : null)))
  }

  const renderCheckEditModal = () => {
    if (checkEdit === null || !currentDetail) return null
    const update = (patch) => setCheckEdit({ ...checkEdit, ...patch, error: null })
    return h(Modal, {
      open: true, onClose: () => { setCheckEdit(null); saveFocus() },
      title: t(checkEdit.mode === 'add' ? 'checkAddTitle' : 'checkEditTitle'), closeLabel: t('close'),
      className: 'ips-check-dialog',
      footer: h('div', { className: 'ips-modal-actions' },
        h('button', {
          type: 'button', className: 'ips-btn', disabled: checkEdit.saving,
          onClick: () => { setCheckEdit(null); saveFocus() },
        }, t('cancel')),
        h('button', {
          type: 'button', className: 'ips-btn ips-btn-primary', disabled: disabled || state.busy || checkEdit.saving,
          onClick: () => {
            const spec = {
              statement: checkEdit.statement,
              kpi: { name: checkEdit.kpiName || checkEdit.statement, ...(checkEdit.unit ? { unit: checkEdit.unit } : {}) },
              threshold: { op: checkEdit.op, value: Number(checkEdit.value), ...(checkEdit.op === 'between' ? { value2: Number(checkEdit.value2) } : {}) },
              check_mode: checkEdit.check_mode, cadence_days: Number(checkEdit.cadence_days),
            }
            setCheckEdit({ ...checkEdit, saving: true, error: null })
            void (async () => {
              try {
                if (checkEdit.mode === 'add') await model.addCheck(checkEdit.thesisId, spec)
                else await model.updateCheck(checkEdit.checkId, spec, checkEdit.baseVersion, checkEdit.thesisId)
                setCheckEdit(null)
                markFlash('ips-detail-checks')
              } catch (error) { setCheckEdit({ ...checkEdit, saving: false, error }) }
            })()
          },
        }, checkEdit.saving ? t('saving') : t('save'))),
    },
      h('div', { className: 'ips-modal-body' },
        h('div', { className: 'ips-edit' },
          h('label', { className: 'ips-field' }, t('checkStatement'),
            h('input', {
              ref: autoFocusRef, type: 'text', className: 'ips-input', value: checkEdit.statement,
              onChange: (event) => update({ statement: event.target.value }),
            })),
          h('label', { className: 'ips-field' }, t('kpiName'),
            h('input', {
              type: 'text', className: 'ips-input', value: checkEdit.kpiName,
              onChange: (event) => update({ kpiName: event.target.value }),
            })),
          h('label', { className: 'ips-field' }, t('unitLabel'),
            h('input', {
              type: 'text', className: 'ips-input', value: checkEdit.unit,
              onChange: (event) => update({ unit: event.target.value }),
            })),
          h('div', { className: 'ips-inline' },
            h(Menu, {
              open: menuOpen === 'check-op',
              anchor: h('button', {
                type: 'button', className: 'ips-chip', 'aria-haspopup': 'menu', 'aria-expanded': menuOpen === 'check-op',
                onClick: () => setMenuOpen(menuOpen === 'check-op' ? null : 'check-op'),
              }, t(`opt.thresholdOp.${checkEdit.op}`)),
              items: THRESHOLD_OPS.map((op) => ({ id: op, label: t(`opt.thresholdOp.${op}`) })),
              selectedId: checkEdit.op,
              selection: 'check',
              onSelect: (op) => { update({ op }); setMenuOpen(null) },
              onClose: () => setMenuOpen(null),
              portal: true,
            }),
            h('input', {
              type: 'number', className: 'ips-input', value: checkEdit.value, 'aria-label': t('thresholdValue'),
              onChange: (event) => update({ value: event.target.value }),
            }),
            checkEdit.op === 'between' ? h('input', {
              type: 'number', className: 'ips-input', value: checkEdit.value2, 'aria-label': t('thresholdValue2'),
              onChange: (event) => update({ value2: event.target.value }),
            }) : null),
          h('div', { className: 'ips-inline' },
            h('label', { className: 'ips-field' }, t('cadenceLabel'),
              h('input', {
                type: 'number', className: 'ips-input', value: checkEdit.cadence_days,
                onChange: (event) => update({ cadence_days: Number(event.target.value) }),
              })),
            h(Menu, {
              open: menuOpen === 'check-mode',
              anchor: h('button', {
                type: 'button', className: 'ips-chip', 'aria-haspopup': 'menu', 'aria-expanded': menuOpen === 'check-mode',
                onClick: () => setMenuOpen(menuOpen === 'check-mode' ? null : 'check-mode'),
              }, t(`opt.checkMode.${checkEdit.check_mode}`)),
              items: CHECK_MODES.map((mode) => ({ id: mode, label: t(`opt.checkMode.${mode}`) })),
              selectedId: checkEdit.check_mode,
              selection: 'check',
              onSelect: (mode) => { update({ check_mode: mode }); setMenuOpen(null) },
              onClose: () => setMenuOpen(null),
              portal: true,
            })),
          checkEdit.error ? h(ErrorLine, { error: checkEdit.error, t }) : null)))
  }

  const renderThesesTab = () => {
    const hasDetail = activeDetailId !== null
    const listEmpty = state.thesesLoaded === true && (state.theses?.length ?? 0) === 0 &&
      (state.archivedTheses?.length ?? 0) === 0
    return h('div', {
      className: 'ips-theses-layout',
      'data-detail': hasDetail ? 'true' : 'false',
      'data-empty': !hasDetail && listEmpty ? 'true' : 'false',
    },
      h('div', { className: 'ips-theses-list' }, renderThesesList()),
      hasDetail ? h('div', { className: 'ips-theses-detail' },
        h('button', { type: 'button', className: 'ips-linkbtn ips-back', onClick: backToList }, t('backToTheses')),
        renderDetail()) : null,
      !hasDetail && !listEmpty ? h('div', { className: 'ips-theses-empty-detail' },
        h('div', { className: 'ips-detail-placeholder' }, t('detailPlaceholder'))) : null)
  }

  function renderProposalEditControls() {
    if (!proposalEdit) return null
    const p = proposalEdit.proposal
    const f = proposalEdit.fields
    const update = (patch) => setProposalEdit({ proposal: p, fields: { ...f, ...patch } })
    return h(Modal, {
      open: true, onClose: () => setProposalEdit(null),
      title: t('editProposalTitle'), closeLabel: t('close'),
    },
      h('div', { className: 'ips-modal-body' }, modal?.error ? h(ErrorLine, { error: modal.error, t }) : null,
        h('div', { className: 'ips-field-hint' }, t('suggestEditBanner')),
        proposalEdit.error ? h(ErrorLine, { error: proposalEdit.error, t }) : null,
        p.type === 'set_status' ? h('div', { className: 'ips-field' },
          h('label', null, t('statusLabel')),
          h(Menu, {
            open: menuOpen === 'proposal-status',
            anchor: h('button', {
              type: 'button', className: 'ips-chip', 'aria-haspopup': 'menu', 'aria-expanded': menuOpen === 'proposal-status',
              onClick: () => setMenuOpen(menuOpen === 'proposal-status' ? null : 'proposal-status'),
            }, t(`opt.status.${f.value}`)),
            items: STATUS_VALUES.map((value) => ({ id: value, label: t(`opt.status.${value}`) })),
            selectedId: f.value,
            selection: 'check',
            onSelect: (value) => { update({ value }); setMenuOpen(null) },
            onClose: () => setMenuOpen(null),
            portal: true,
          }),
          h('label', null, t('proposalRationaleLabel')),
          h('textarea', { className: 'ips-textarea', value: f.rationale, onChange: (event) => update({ rationale: event.target.value }) })) : null,
        p.type === 'update_thesis' ? h('div', { className: 'ips-field' },
          h('label', null, t('oneLiner')),
          h('textarea', { className: 'ips-textarea', value: f.patch.one_liner ?? '', onChange: (event) => update({ patch: { ...f.patch, one_liner: event.target.value } }) }),
          h('label', null, t('assumptions')),
          h('textarea', { className: 'ips-textarea', value: f.patch.assumptionsText ?? '', onChange: (event) => update({ patch: { ...f.patch, assumptionsText: event.target.value } }) }),
          h('label', null, t('nextReview')),
          h(NextReviewPicker, {
            t, label: t('nextReview'), value: f.patch.next_review_date, menuKey: 'proposal-next',
            open: menuOpen, setOpen: setMenuOpen, disabled: disabled || state.busy,
            cadence: policy?.review_cadence,
            customDays: customDays['proposal-next'] ?? null,
            setCustomDays: (value) => setCustomDays('proposal-next', value),
            onChange: (value) => update({ patch: { ...f.patch, next_review_date: value } }),
          })) : null,
        p.type === 'add_check' || p.type === 'update_check' ? h('div', { className: 'ips-field' },
          h('label', null, t('checkStatement')),
          h('input', { type: 'text', className: 'ips-input', value: f.patch.statement ?? '', onChange: (event) => update({ patch: { ...f.patch, statement: event.target.value } }) }),
          h('label', null, t('thresholdValue')),
          h('input', { type: 'number', className: 'ips-input', value: f.thresholdValue ?? '', onChange: (event) => update({ thresholdValue: event.target.value }) })) : null,
        p.type === 'record_decision' ? h('div', { className: 'ips-field' },
          h('label', null, t('proposalDecisionTitle')),
          h('input', { type: 'text', className: 'ips-input', value: f.title ?? '', onChange: (event) => update({ title: event.target.value }) }),
          h('label', null, t('proposalDecisionBody')),
          h('textarea', { className: 'ips-textarea', value: f.body ?? '', onChange: (event) => update({ body: event.target.value }) })) : null,
        h('div', { className: 'ips-modal-actions' },
          h('button', { type: 'button', className: 'ips-btn', onClick: () => setProposalEdit(null) }, t('cancel')),
          h('button', {
            type: 'button', className: 'ips-btn ips-btn-primary', disabled: disabled || state.busy,
            onClick: () => {
              const apply = () => {
                if (p.type === 'add_check' || p.type === 'update_check') {
                  proposalEdit.fields.patch = { ...proposalEdit.fields.patch, threshold: { ...(proposalEdit.fields.patch.threshold ?? p.payload?.check?.threshold ?? p.payload?.patch?.threshold ?? { op: '>=', value: 0 }), value: Number(proposalEdit.fields.thresholdValue ?? proposalEdit.fields.patch.threshold?.value ?? 0) } }
                }
                void submitProposalEdit()
              }
              apply()
            },
          }, t('saveAccept')))))
  }

  // ── modals ────────────────────────────────────────────────────────────────

  const renderModal = () => {
    if (!modal) return null
    const close = () => setModal(null)
    if (modal.type === 'confirmDraft') {
      const detail = currentDetail
      const missing = detail?.completeness?.missing ?? []
      return h(Modal, { open: true, onClose: close, title: t('confirmModalTitle'), closeLabel: t('close') },
        h('div', { className: 'ips-modal-body' }, modal?.error ? h(ErrorLine, { error: modal.error, t }) : null,
          missing.length > 0 ? h('div', null,
            h('div', null, t('confirmGapIntro')),
            h('ul', null, ...missing.map((code) => h('li', { key: code }, missingLabel(t, code))))) : null,
          h('div', null, t('confirmCommit')),
          h('div', { className: 'ips-modal-actions' },
            h('button', { type: 'button', className: 'ips-btn', onClick: () => { close(); setThesisEdit({ patch: corePatchFields(detail.thesis) }) } }, t('completeFirst')),
            h('button', {
              type: 'button', className: 'ips-btn ips-btn-primary', disabled: disabled || state.busy,
              onClick: () => {
                const id = modal.thesisId
                const base = detail?.thesis?.version
                void (async () => {
                  try { await model.confirmDraft(id, base); close(); model.showToast('flashSaved'); saveFocus() }
                  catch (error) { setModal({ ...modal, error }) }
                })()
              },
            }, t('confirmStill')))))
    }
    if (modal.type === 'rejectDraft') {
      return h(Modal, { open: true, onClose: close, title: t('rejectDraftTitle'), closeLabel: t('close') },
        h('div', { className: 'ips-modal-body' }, modal?.error ? h(ErrorLine, { error: modal.error, t }) : null,
          h('div', null, t('rejectDraftBody')),
          h('div', { className: 'ips-modal-actions' },
            h('button', { type: 'button', className: 'ips-btn', onClick: close }, t('cancel')),
            h('button', {
              type: 'button', className: 'ips-btn ips-btn-danger', disabled: disabled || state.busy,
              onClick: () => {
                const id = modal.thesisId
                void (async () => {
                  try { await model.rejectDraft(id); setDetailId(null); close(); model.showToast('flashSaved'); saveFocus() }
                  catch (error) { setModal({ ...modal, error }) }
                })()
              },
            }, t('rejectDraftConfirm')))))
    }
    if (modal.type === 'archive') {
      const reasons = ARCHIVE_REASONS
      return h(Modal, { open: true, onClose: close, title: t('archiveTitle'), closeLabel: t('close') },
        h('div', { className: 'ips-modal-body' }, modal?.error ? h(ErrorLine, { error: modal.error, t }) : null,
          h('div', { className: 'ips-field' }, h('label', null, t('archiveReason')),
            h(Menu, {
              open: menuOpen === 'archive-reason',
              anchor: h('button', {
                type: 'button', className: 'ips-chip', 'aria-haspopup': 'menu',
                'aria-expanded': menuOpen === 'archive-reason',
                onClick: () => setMenuOpen(menuOpen === 'archive-reason' ? null : 'archive-reason'),
              }, t(`opt.archive.${modal.reason ?? 'invalidated'}`)),
              items: reasons.map((reason) => ({ id: reason, label: t(`opt.archive.${reason}`) })),
              selectedId: modal.reason ?? 'invalidated',
              selection: 'check',
              onSelect: (reason) => { setModal({ ...modal, reason }); setMenuOpen(null) },
              onClose: () => setMenuOpen(null),
              portal: true,
            })),
          h('div', { className: 'ips-modal-actions' },
            h('button', { type: 'button', className: 'ips-btn', onClick: close }, t('cancel')),
            h('button', {
              type: 'button', className: 'ips-btn ips-btn-primary', disabled: disabled || state.busy,
              onClick: () => {
                const id = modal.thesisId
                const reason = modal.reason ?? 'invalidated'
                void (async () => {
                  try { await model.setLifecycle(id, 'archived', reason); close(); model.showToast('flashSaved'); saveFocus() }
                  catch (error) { setModal({ ...modal, error }) }
                })()
              },
            }, t('archiveConfirm')))))
    }
    if (modal.type === 'forget') {
      const counts = currentDetail?.cascade_counts ?? { checks: 0, evidence: 0, decisions: 0, proposals: 0, revisions: 0 }
      return h(Modal, { open: true, onClose: close, title: t('deleteTitle'), closeLabel: t('close') },
        h('div', { className: 'ips-modal-body' }, modal?.error ? h(ErrorLine, { error: modal.error, t }) : null,
          h('div', null, formatText(t, 'deleteBody', counts)),
          h('div', { className: 'ips-modal-actions' },
            h('button', { type: 'button', className: 'ips-btn', onClick: close }, t('cancel')),
            h('button', {
              type: 'button', className: 'ips-btn ips-btn-danger', disabled: disabled || state.busy,
              onClick: () => {
                const id = modal.thesisId
                void (async () => {
                  try { await model.forgetThesis(id); setDetailId(null); close(); model.showToast('flashSaved'); saveFocus() }
                  catch (error) { setModal({ ...modal, error }) }
                })()
              },
            }, t('deleteConfirm')))))
    }
    if (modal.type === 'decision') {
      const f = modal
      const update = (patch) => setModal({ ...f, ...patch })
      return h(Modal, { open: true, onClose: close, title: t('decisionModalTitle'), closeLabel: t('close') },
        h('div', { className: 'ips-modal-body' }, modal?.error ? h(ErrorLine, { error: modal.error, t }) : null,
          h('div', { className: 'ips-field' }, h('label', null, t('decisionKind')),
            h(Menu, {
              open: menuOpen === 'decision-kind',
              anchor: h('button', { type: 'button', className: 'ips-chip', 'aria-haspopup': 'menu', onClick: () => setMenuOpen(menuOpen === 'decision-kind' ? null : 'decision-kind') }, t(`opt.decisionKind.${f.kind}`)),
              items: ['decision', 'review'].map((kind) => ({ id: kind, label: t(`opt.decisionKind.${kind}`) })),
              selectedId: f.kind,
              selection: 'check',
              onSelect: (kind) => { update({ kind }); setMenuOpen(null) },
              onClose: () => setMenuOpen(null),
              portal: true,
            })),
          h('label', { className: 'ips-field' }, t('decisionTitle'),
            h('input', { type: 'text', className: 'ips-input', value: f.title, onChange: (event) => update({ title: event.target.value }) })),
          h('label', { className: 'ips-field' }, t('decisionBody'),
            h('textarea', { className: 'ips-textarea', value: f.body, maxLength: 2000, onChange: (event) => update({ body: event.target.value }) }),
            h('span', { className: 'ips-field-hint' }, formatText(t, 'decisionCount', { n: f.body.length }))),
          h('div', { className: 'ips-modal-actions' },
            h('button', { type: 'button', className: 'ips-btn', onClick: close }, t('cancel')),
            h('button', {
              type: 'button', className: 'ips-btn ips-btn-primary', disabled: disabled || state.busy || f.body.trim().length === 0,
              onClick: () => {
                void (async () => {
                  try {
                    await model.addDecision({ thesis_id: f.thesisId, kind: f.kind, ...(f.title.trim() ? { title: f.title.trim() } : {}), body: f.body })
                    close(); model.showToast('flashSaved'); saveFocus()
                  } catch (error) { setModal({ ...modal, error }) }
                })()
              },
            }, t('saveDecision')))))
    }
    if (modal.type === 'fact') {
      const f = modal
      const update = (patch) => setModal({ ...f, ...patch })
      return h(Modal, { open: true, onClose: close, title: t('factModalTitle'), closeLabel: t('close') },
        h('div', { className: 'ips-modal-body' }, modal?.error ? h(ErrorLine, { error: modal.error, t }) : null,
          h('label', { className: 'ips-field' }, t('factClaim'),
            h('textarea', { className: 'ips-textarea', value: f.claim, maxLength: 500, onChange: (event) => update({ claim: event.target.value }) })),
          h('div', { className: 'ips-field' }, h('label', null, t('factStance')),
            h(Menu, {
              open: menuOpen === 'fact-stance',
              anchor: h('button', { type: 'button', className: 'ips-chip', 'aria-haspopup': 'menu', onClick: () => setMenuOpen(menuOpen === 'fact-stance' ? null : 'fact-stance') }, t(`opt.stance.${f.stance}`)),
              items: STANCES.map((stance) => ({ id: stance, label: t(`opt.stance.${stance}`) })),
              selectedId: f.stance,
              selection: 'check',
              onSelect: (stance) => { update({ stance }); setMenuOpen(null) },
              onClose: () => setMenuOpen(null),
              portal: true,
            })),
          h('label', { className: 'ips-field' }, t('factDate'),
            h('input', { type: 'text', className: 'ips-input', value: f.as_of, placeholder: 'YYYY-MM-DD', onChange: (event) => update({ as_of: event.target.value }) })),
          h('label', { className: 'ips-field' }, t('factUrl'),
            h('input', { type: 'text', className: 'ips-input', value: f.url, onChange: (event) => update({ url: event.target.value }) })),
          h('div', { className: 'ips-modal-actions' },
            h('button', { type: 'button', className: 'ips-btn', onClick: close }, t('cancel')),
            h('button', {
              type: 'button', className: 'ips-btn ips-btn-primary', disabled: disabled || state.busy || f.claim.trim().length === 0,
              onClick: () => {
                const body = { thesis_id: f.thesisId, claim: f.claim, stance: f.stance, ...(f.as_of ? { as_of: f.as_of } : {}), ...(f.url.trim() ? { url: f.url.trim() } : {}) }
                void (async () => {
                  try { await model.addEvidence(body); close(); model.showToast('flashSaved'); saveFocus() }
                  catch (error) { setModal({ ...modal, error }) }
                })()
              },
            }, t('saveFact')))))
    }
    if (modal.type === 'correct') {
      const f = modal
      const update = (patch) => setModal({ ...f, ...patch })
      return h(Modal, { open: true, onClose: close, title: t('correctModalTitle'), closeLabel: t('close') },
        h('div', { className: 'ips-modal-body' }, modal?.error ? h(ErrorLine, { error: modal.error, t }) : null,
          h('label', { className: 'ips-field' }, t('correctClaim'),
            h('textarea', { className: 'ips-textarea', value: f.claim, onChange: (event) => update({ claim: event.target.value }) })),
          h('div', { className: 'ips-modal-actions' },
            h('button', { type: 'button', className: 'ips-btn', onClick: close }, t('cancel')),
            h('button', {
              type: 'button', className: 'ips-btn ips-btn-primary', disabled: disabled || state.busy || f.claim.trim().length === 0,
              onClick: () => {
                void (async () => {
                  try { await model.correctEvidence(f.evidence.id, { claim: f.claim }, f.thesisId); close(); model.showToast('flashSaved'); saveFocus() }
                  catch (error) { setModal({ ...modal, error }) }
                })()
              },
            }, t('saveCorrection')))))
    }
    if (modal.type === 'editDecision') {
      const f = modal
      const update = (patch) => setModal({ ...f, ...patch })
      return h(Modal, { open: true, onClose: close, title: t('editDecisionTitle'), closeLabel: t('close') },
        h('div', { className: 'ips-modal-body' }, modal?.error ? h(ErrorLine, { error: modal.error, t }) : null,
          h('label', { className: 'ips-field' }, t('decisionTitle'),
            h('input', { type: 'text', className: 'ips-input', value: f.title ?? '', onChange: (event) => update({ title: event.target.value }) })),
          h('label', { className: 'ips-field' }, t('decisionBody'),
            h('textarea', { className: 'ips-textarea', value: f.body ?? '', onChange: (event) => update({ body: event.target.value }) })),
          h('div', { className: 'ips-modal-actions' },
            h('button', { type: 'button', className: 'ips-btn', onClick: close }, t('cancel')),
            h('button', {
              type: 'button', className: 'ips-btn ips-btn-primary', disabled: disabled || state.busy || (f.body ?? '').trim().length === 0,
              onClick: () => {
                const patch = { ...(f.title !== undefined ? { title: f.title } : {}), ...(f.body !== undefined ? { body: f.body } : {}) }
                void (async () => {
                  try { await model.editDecision(f.decision.id, patch, f.thesisId); close(); model.showToast('flashSaved'); saveFocus() }
                  catch (error) { setModal({ ...modal, error }) }
                })()
              },
            }, t('save')))))
    }
    if (modal.type === 'newThesis') {
      const f = modal
      const update = (patch) => setModal({ ...f, ...patch })
      const fields = f.fields ?? { kind: 'instrument', thscode: '', name: '', one_liner: '', assumptions: '', triggers: '', next_review_date: defaultNextReview(policy?.review_cadence) }
      const setField = (key, value) => update({ fields: { ...fields, [key]: value } })
      return h(Modal, { open: true, onClose: close, title: t('newThesisTitle'), closeLabel: t('close') },
        h('div', { className: 'ips-modal-body' }, modal?.error ? h(ErrorLine, { error: modal.error, t }) : null,
          h('div', { className: 'ips-field' }, h('label', null, t('subjectKind')),
            h(Menu, {
              open: menuOpen === 'subject-kind',
              anchor: h('button', { type: 'button', className: 'ips-chip', 'aria-haspopup': 'menu', onClick: () => setMenuOpen(menuOpen === 'subject-kind' ? null : 'subject-kind') }, t(`opt.subjectKind.${fields.kind}`)),
              items: ['instrument', 'theme', 'industry', 'other'].map((kind) => ({ id: kind, label: t(`opt.subjectKind.${kind}`) })),
              selectedId: fields.kind,
              selection: 'check',
              onSelect: (kind) => { setField('kind', kind); setMenuOpen(null) },
              onClose: () => setMenuOpen(null),
              portal: true,
            })),
          fields.kind === 'instrument' ? h('label', { className: 'ips-field' }, t('subjectCode'),
            h('input', { type: 'text', className: 'ips-input', value: fields.thscode, onChange: (event) => setField('thscode', event.target.value) })) : null,
          h('label', { className: 'ips-field' }, t('subjectName'),
            h('input', { type: 'text', className: 'ips-input', value: fields.name, onChange: (event) => setField('name', event.target.value) })),
          h('label', { className: 'ips-field' }, t('oneLiner'),
            h('textarea', { className: 'ips-textarea', value: fields.one_liner, onChange: (event) => setField('one_liner', event.target.value) })),
          h('label', { className: 'ips-field' }, t('assumptions'),
            h('textarea', { className: 'ips-textarea', value: fields.assumptions, placeholder: t('assumptionsHint'), onChange: (event) => setField('assumptions', event.target.value) })),
          h('label', { className: 'ips-field' }, t('invalidationTriggers'),
            h('textarea', { className: 'ips-textarea', value: fields.triggers, placeholder: t('triggersHint'), onChange: (event) => setField('triggers', event.target.value) })),
          h('label', { className: 'ips-field' }, t('nextReview'),
            h(NextReviewPicker, {
              t, label: t('nextReview'), value: fields.next_review_date, menuKey: 'new-thesis-next',
              open: menuOpen, setOpen: setMenuOpen, disabled,
              cadence: policy?.review_cadence,
              customDays: customDays['new-thesis-next'] ?? null,
              setCustomDays: (value) => setCustomDays('new-thesis-next', value),
              onChange: (value) => setField('next_review_date', value),
            })),
          h('div', { className: 'ips-modal-actions' },
            h('button', { type: 'button', className: 'ips-btn', onClick: close }, t('cancel')),
            h('button', {
              type: 'button', className: 'ips-btn ips-btn-primary',
              disabled: disabled || state.busy || fields.name.trim().length === 0 || fields.one_liner.trim().length === 0 || (fields.kind === 'instrument' && fields.thscode.trim().length === 0),
              onClick: () => {
                const input = {
                  subject: { kind: fields.kind, name: fields.name, ...(fields.kind === 'instrument' ? { thscode: fields.thscode } : {}) },
                  core: {
                    one_liner: fields.one_liner,
                    assumptions: fields.assumptions.split('\n').map((s) => s.trim()).filter(Boolean),
                    invalidation_triggers: fields.triggers.split('\n').map((s) => s.trim()).filter(Boolean),
                    next_review_date: fields.next_review_date.trim() || null,
                  },
                  checks: [],
                }
                void (async () => {
                  try { await model.createThesis(input); setTab('theses'); close(); model.showToast('flashSaved'); saveFocus() }
                  catch (error) { setModal({ ...modal, error }) }
                })()
              },
            }, t('saveThesis')))))
    }
    return null
  }

  const renderRevisionsConfirmModal = () => {
    if (!revisionsConfirmOpen) return null
    return h(Modal, {
      open: true, onClose: () => { setRevisionsConfirmOpen(false); setRevisionsConfirmError(null) },
      title: t('revisionsClearTitle'), closeLabel: t('close'),
    },
      h('div', { className: 'ips-modal-body' },
        revisionsConfirmError ? h(ErrorLine, { error: revisionsConfirmError, t, onDismiss: () => setRevisionsConfirmError(null) }) : null,
        h('div', null, t('revisionsClearBody')),
        h('div', { className: 'ips-modal-actions' },
          h('button', { type: 'button', className: 'ips-btn', disabled: revisionsClearing, onClick: () => { setRevisionsConfirmOpen(false); setRevisionsConfirmError(null) } }, t('cancel')),
          h('button', {
            type: 'button', className: 'ips-btn ips-btn-primary', disabled: disabled || state.busy || revisionsClearing,
            onClick: () => {
              setRevisionsClearing(true)
              setRevisionsConfirmError(null)
              void (async () => {
                try {
                  await model.clearRevisions()
                  setRevisionsConfirmOpen(false)
                  model.showToast('revisionsCleared')
                } catch (error) {
                  setRevisionsConfirmError(error)
                } finally {
                  setRevisionsClearing(false)
                }
              })()
            },
          }, revisionsClearing ? t('saving') : t('confirm')))))
  }

  const renderExportModal = () => {
    if (!exportOpen) return null
    return h(Modal, {
      open: true, onClose: () => setExportOpen(false), title: t('exportTitle'), closeLabel: t('close'),
    },
      h('div', { className: 'ips-modal-body' }, modal?.error ? h(ErrorLine, { error: modal.error, t }) : null,
        h('div', null, `${t('versionLabel')} ${state.version} · ${t('updatedLabel')} ${fullDate(policy?.updated_at)}`),
        h('div', { className: 'ips-inline' },
          h('button', {
            type: 'button', className: 'ips-btn', disabled: exportBusy,
            onClick: () => { setExportBusy(true); void model.copyMarkdown().finally(() => setExportBusy(false)) },
          }, exportBusy ? t('exporting') : t('copyMarkdown')),
          h('button', {
            type: 'button', className: 'ips-btn', disabled: exportBusy,
            onClick: () => { setExportBusy(true); void model.downloadMarkdown().finally(() => setExportBusy(false)) },
          }, t('downloadMarkdown')),
          h('button', {
            type: 'button', className: 'ips-btn', disabled: exportBusy,
            onClick: () => { setExportBusy(true); void model.downloadBackup().finally(() => setExportBusy(false)) },
          }, t('downloadBackup'))),
        h('div', { className: 'ips-field-hint' }, t('exportNote'))))
  }

  if (state.loadError && policy === null) {
    return h('div', { className: 'ips-page' },
      h('div', { className: 'ips-inner' },
        h('div', { className: 'ips-head' },
          h('div', null, h('h1', { className: 'ips-title' }, t('panel')))),
        h('div', { className: 'ips-banner ips-error', role: 'alert' }, `${t('loadErrorTitle')}：${errorText(t, state.loadError)}`),
        h('button', { type: 'button', className: 'ips-btn', onClick: () => void model.refresh() }, t('retry'))))
  }

  if (policy === null) {
    return h('div', { className: 'ips-page' },
      h('div', { className: 'ips-inner' },
        h('div', { className: 'ips-head' },
          h('div', null, h('h1', { className: 'ips-title' }, t('panel')))),
        h('div', { className: 'ips-banner' }, t('loading')),
        h('div', { className: 'ips-skeleton' }), h('div', { className: 'ips-skeleton' }),
        h('div', { className: 'ips-skeleton' }), h('div', { className: 'ips-skeleton' })))
  }

  const pendingPolicyDot = state.pending_policy_count > 0
  const thesesCount = state.pending_schedule_count ?? 0

  return h('div', { className: 'ips-page', ref: pageRef },
    h('div', { className: 'ips-inner' },
    h('div', { className: 'ips-head' },
      h('div', null,
        h('h1', { className: 'ips-title' }, t('panel'))),
      h('div', { className: 'ips-headmeta' },
       h('button', { type: 'button', className: 'ips-btn', disabled: disabled, onClick: () => setExportOpen(true) }, t('exportIps')))),
    h('div', { className: 'ips-tabsbar', ref: tabsbarRef },
      h('div', {
        className: 'ips-tabs', role: 'tablist', 'aria-label': t('panel'),
        onKeyDown: (event) => {
          const order = ['policy', 'theses']
          const index = order.indexOf(tab)
          let next = null
          if (event.key === 'ArrowRight') next = order[(index + 1) % order.length]
          else if (event.key === 'ArrowLeft') next = order[(index + order.length - 1) % order.length]
          else if (event.key === 'Home') next = order[0]
          else if (event.key === 'End') next = order[order.length - 1]
          if (next !== null) { event.preventDefault?.(); tabRefs.current[next]?.focus?.(); setTabAndLoad(next) }
        },
      },
        h('button', {
          ref: (el) => { tabRefs.current.policy = el },
          type: 'button', role: 'tab', className: 'ips-tab', id: 'ips-tab-policy',
          'aria-selected': tab === 'policy', 'aria-controls': 'ips-panel-policy', tabIndex: tab === 'policy' ? 0 : -1,
          onClick: () => setTabAndLoad('policy'),
        }, t('tabPolicy'),
          pendingPolicyDot ? h('span', { className: 'ips-tabdot', 'aria-label': formatText(t, 'tabPendingAria', { n: state.pending_policy_count }) }, '●') : null),
        h('button', {
          ref: (el) => { tabRefs.current.theses = el },
          type: 'button', role: 'tab', className: 'ips-tab', id: 'ips-tab-theses',
          'aria-selected': tab === 'theses', 'aria-controls': 'ips-panel-theses', tabIndex: tab === 'theses' ? 0 : -1,
          onClick: () => setTabAndLoad('theses'),
        }, t('tabTheses'), thesesCount > 0 ? ` (${thesesCount})` : '')),
      tab === 'policy' && state.pending_policy_count > 0
        ? h('button', {
          type: 'button', className: 'ips-tabs-pending-pill', onClick: jumpToNextPending,
        }, formatText(t, 'pendingJump', { n: state.pending_policy_count })) : null,
      tab === 'theses' ? h('button', {
        type: 'button', className: 'ips-btn ips-btn-primary', disabled,
        onClick: () => setModal({ type: 'newThesis' }),
      }, t('wantToWrite')) : null),
    conflict && (conflict.kind === 'tab' || conflict.kind === 'switch') ? h('div', { className: 'ips-banner', role: 'alert' },
      h('span', null, t('unsavedPrompt')),
      h('span', { className: 'ips-inline' },
        h('button', { type: 'button', className: 'ips-btn', onClick: () => setConflict(null) }, t('unsavedContinue')),
        h('button', {
          type: 'button', className: 'ips-btn',
          onClick: () => {
            const pending = conflict
            setConflict(null)
            setEditing(null)
            setListEdit(null)
            if (pending.kind === 'tab') setTabAndLoad(pending.next, true)
            else openClauseEdit(pending.clause, pending.overrides ?? {}, true)
          },
        }, t('unsavedDiscard')))) : null,
    disabled ? h('div', { className: 'ips-banner', role: 'status' }, t('unavailableBanner')) : null,
    Object.keys(state.errors ?? {}).some((scope) => !/^(status|watch|proposal):/.test(scope))
      ? h('div', { className: 'ips-errors' }, ...Object.keys(state.errors)
        .filter((scope) => !/^(status|watch|proposal):/.test(scope))
        .map((scope) => h(ErrorLine, { key: scope, error: state.errors[scope], t, onDismiss: () => model.clear(scope) }))) : null,
    h('div', {
      id: tab === 'policy' ? 'ips-panel-policy' : 'ips-panel-theses',
      role: 'tabpanel', 'aria-labelledby': tab === 'policy' ? 'ips-tab-policy' : 'ips-tab-theses', tabIndex: 0,
    }, tab === 'policy' ? renderPolicyTab() : renderThesesTab()),
    toast ? h('div', { className: 'ips-toast', role: 'status', 'aria-live': 'polite' },
      h('span', null, formatText(t, toast.key, toast.params)),
      toast.undo ? h('button', {
        type: 'button', className: 'ips-linkbtn',
        onClick: () => {
          const u = toast.undo
          model.dismissToast()
          attempt(`clause:${u.clause}`, () => model.editClause(u.clause, u.value, state.clause_hashes[u.clause] ?? ''))
        },
      }, t('undo')) : null,
      h('button', { type: 'button', className: 'ips-linkbtn', onClick: () => model.dismissToast() }, '×')) : null,
    renderClauseModal(),
    renderThesisEditModal(),
    renderCheckEditModal(),
    renderModal(),
    renderRevisionsConfirmModal(),
    renderExportModal())
    )
}

function corePatchFields(thesis) {
  const core = thesis?.core ?? {}
  return {
    one_liner: core.one_liner ?? '',
    assumptionsText: (core.assumptions ?? []).join('\n'),
    catalystsText: (core.catalysts ?? []).map((entry) => `${entry.text}${entry.date ? ` ${entry.date}` : ''}`).join('\n'),
    triggersText: (core.invalidation_triggers ?? []).map((entry) => entry.text).join('\n'),
    next_review_date: core.next_review_date ?? '',
    originalTriggers: core.invalidation_triggers ?? [],
    originalCatalysts: core.catalysts ?? [],
  }
}

function patchFromCoreFields(patch) {
  const assumptions = String(patch.assumptionsText ?? '').split('\n').map((s) => s.trim()).filter(Boolean)
  const triggers = String(patch.triggersText ?? '').split('\n').map((s) => s.trim()).filter(Boolean)
    .map((text, index) => ({ id: patch.originalTriggers?.[index]?.id, text }))
  const catalysts = String(patch.catalystsText ?? '').split('\n').map((s) => s.trim()).filter(Boolean).map((line) => {
    const m = /^(.*?)(?:\s+(\d{4}-\d{2}-\d{2}))?$/.exec(line)
    return { text: (m?.[1] ?? line).trim(), date: m?.[2] ?? null }
  })
  const out = { one_liner: patch.one_liner, assumptions, catalysts, invalidation_triggers: triggers }
  out.next_review_date = patch.next_review_date?.trim() ? patch.next_review_date.trim() : null
  return out
}

function proposalEditFields(proposal) {
  const payload = proposal.payload ?? {}
  if (proposal.type === 'set_status') return { value: payload.value ?? 'WEAKENED', rationale: payload.rationale ?? proposal.rationale ?? '' }
  if (proposal.type === 'update_thesis') return { patch: { one_liner: payload.patch?.one_liner ?? '', assumptionsText: (payload.patch?.assumptions ?? []).join('\n'), next_review_date: payload.patch?.next_review_date ?? '' } }
  if (proposal.type === 'add_check' || proposal.type === 'update_check') {
    const spec = payload.check ?? payload.patch ?? {}
    return { patch: { statement: payload.patch?.statement ?? spec.statement ?? '' }, thresholdValue: spec.threshold?.value ?? payload.patch?.threshold?.value ?? '' }
  }
  if (proposal.type === 'record_decision') return { title: payload.title ?? '', body: payload.body ?? '' }
  return {}
}

function IpsIcon() {
  return h('svg', {
    width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
  },
    h('path', { d: 'M12 3 5 6v6c0 4.5 3 8.2 7 9 4-.8 7-4.5 7-9V6l-7-3Z' }),
    h('path', { d: 'm9 12 2 2 4-4' }))
}

function apply(ctx) {
  ctx.effect(installStyles, `${ENTRY_NAME}: styles`)
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), `${ENTRY_NAME}: dictionaries`)
  const model = new IpsModel()
  ctx.effect(() => () => model.dispose(), `${ENTRY_NAME}: model`)
  const panelT = ctx.locale.bind(NS)
  const openSession = (sessionId) => {
    try { ctx.get('uiWorkspace')?.openSession?.(sessionId) } catch { /* navigation is optional */ }
  }
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: PANEL_ID,
    locale: NS,
    inject: () => ({ hooks: { model: model.state }, model, openSession }),
  }, IpsPage))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: PANEL_ID,
    order: 13,
    locale: NS,
    label: () => panelT('panel'),
  }, IpsIcon))
  ctx.logger?.info?.(`${ENTRY_NAME}: 客户端半边已挂载（投资纪律）`)
}

exports.name = ENTRY_NAME
exports.inject = ['slots', 'locale']
exports.apply = apply
