# Changelog

本文件是 Capital Generation 的完整变更历史（README 只保留最近一版摘要，GitHub Release
说明从这里对应段落复制）。

**版本号口径（本仓实践）**：
- **第三位（patch）**：不破坏既有工具 / 配置 / 会话的新增与修复（如 2.1.1、2.1.2）。
- **第二位（minor）**：有需要用户知晓的行为变更，且段内附迁移说明（如 2.1.0 的图表呈现通道重做、2.2.0 的数据源与检索来源扩容、2.4.0 的**必须换宿主版本**、2.9.0 的选择器收敛与质检前置——本插件自己的工具与数据契约没变，所以只抬第二位）。

## [2.41.0] - 2026-12-15

宿主升级适配：从 DSH 0.2.2 系列迁到 0.3.0-rc.2 单基线，不改变插件对外工具、数据与界面契约。

### Changed

- **DSH 基线升级到 `0.3.0-rc.2`**：`engines.dsh` 与两个 dsh peer 改为 `>=0.3.0-rc.2 <0.3.1-0`；Cordis 对齐 `~4.2.0`，Schemastery 对齐 `^3.20.0`；`VERIFIED_DSH_VERSION` 与接口账本同步。宿主 Node.js 要求 `^24.22.3 || >=26.13.1`，CI 固定 24.22.3 / 26.13.1。
- **Cordis 4.2 根上下文**：根收敛与跨 preset 单例改读 `Context.root`（`Symbol.for('cordis.root')`）统一 helper，不再读取已删除的 `ctx.root` 属性。
- **工具根注册表与权限面**：junior 的 PTC 行改挂 `@deepseek-ai/dsh-tool-registry-ptc`（配置字段不变）；工具白名单求交读取 `tools.names(scope).restrictable`；如需防止其他组合带出 `apply_patch`，根 deny、fs 写口 guard 与无人值守 guard 全部补上该名字。
- **宿主统一路由认证**：`/capital-charts`、`/capital-watchlist`、`/capital-skills`、`/capital-national-team`、`/capital-automation`、`/python-runtime` 均声明 `auth: 'required'`，移除对已删除 `connection.requestRejection` 的依赖；未认证请求由 WebServer 在进入 handler 前拒绝。
- **Session 投影读取**：`turnBoundary` 改读 `ctx.agents.turnBoundaryOf(session)`，`inbox` 改读 `getProjections(session, ['inbox']).values.inbox`，不再触发 `sessionProjections.stateOf` 废弃告警。
- **客户端细节**：配置卡片错误状态背景为 0.3 主题 token 增加 fallback；五个客户端 bundle 重新构建；同步 `LOCAL_FETCH_CLIENT_VERSION` / `WIND_CLIENT_VERSION` 与五个嵌套包版本号至 2.41.0。

### Fixed

- **0.3 下 `capital-runtime` / 策略与图表交付行无法激活**：根上下文属性改符号后按新契约读取。
- **0.3 下角色宿主全局工具白名单静默失效**：改读 `tools.names(scope).restrictable`，并在真实 0.3 宿主冒烟里复核。
- **0.3 下 `data_junior` 拿不到 `run_code`**：PTC 行切到新的根注册表包。
- **0.3 下自动化路由已认证请求被误判 401**：移除旧认证方法缺失时返回 401 的兜底。

### Notes

- **迁移说明（必读）**：本版只支持 DSH `>=0.3.0-rc.2 <0.3.1-0`，不再支持 0.2.2 系列。升级顺序：先把宿主升到 `0.3.0-rc.2` 或更新的 0.3.0 系列，再更新插件，最后重启宿主进程并刷新页面；命令行宿主同时需 Node.js `24.22.3+`（24.x）或 `26.13.1+`。工具、配置、存储 schema、会话格式与对外使用方式不变，无需数据迁移。
- **账本与验证**：接口账本探针按 0.3 包布局与契约更新（`check:dsh` 36 条对 `0.3.0-rc.2` 全部通过，无跳过）；`smoke:boot` 真启动通过（预设与角色 `broken=null`、23/23 族行、PTC 行与 runtime、4 颗身份闸门、watchlist / automation / national-team / skills 自注册路由匿名 401 / cookie 200、settings 与插件页行清单、反向对照）；`npm test` 全量 **2194 条（2193 pass / 0 fail / 1 skip）**，1 条 skip 为本地未要求私有 Python runtime 的哨兵用例（CI 用 `CG_REQUIRE_PYTHON=1` 禁止跳过）。

## [2.40.0] - 2026-12-15

投研自动化体验升级：TODO 可以记录你确认的事实并作为后续任务的已知条件，支持七天跟踪；计划跳过不再静默；看板状态提醒收进工具栏并可关闭。

### Added

- **TODO 确认事实**：点「已确认」先弹出确认框，AI 为每条 TODO 生成 2–4 个备选答案，也可以自行输入（可只选、只填或两者合并）；事实必填、最多 200 字，确认后在「已处理」里可见。确认即停止该条收盘后核验，并在之后 24 小时内把事实作为可信已知条件注入所有自动化运行的首条指令（最多 20 条），要求后续任务不重复核实；改判忽略/跟踪或撤回会立即失效。简报生成 prompt 升到 v14，新增 `confirmOptions`，旧简报仍可读。
- **七天跟踪**：收盘后核验与待人工处理可转「跟踪」，跟踪固定七天、显示在「今天」并给出「跟踪到 MM-DD（还剩 N 天）」，期间不进入核验候选；新提及不重置窗口，七天后自动归档。AI 生成的跟踪项也统一七天；仅原本可核验的跟踪项可转回收盘后核验，原到期日已过时把截止改到当天。
- **计划跳过通知**：并发上限、同任务重叠、错过 catch-up 窗口都会写 `skipped` 任务通知并把原因写进运行错误；看板运行健康与「今天运行异常」统计重叠跳过与日历跳过，且跟随分类筛选。
- **通知回到现场**：点击 TODO 通知会切到看板、展开右栏与 TODO 面板、按目标切到今天/将来/已处理并高亮；点击任务通知会打开任务详情的运行页签，按 runId 定位并展开错误；点击即标记已读。
- **已处理可撤回**：TODO 面板提供「已处理」，列出当前看板的已确认/已忽略条目（含跨天项），可逐条恢复为待处理，不再要求当天操作。
- **看板状态提醒横向滚动**：调度器待命/暂停、交易日历不可用与覆盖不足 30 天不再占用整行，收进看板工具栏中部的横向滚动条；多条合并为一行，可手动关闭，关闭签名持久化，内容变化才重新出现。存储不可用与加载失败仍保留整行提示。

### Changed

- **TODO 文案与操作**：统一为「收盘后核验」，不再显示「收盘后核验中」；「最近处理」改名「已处理」，放进时段下拉「将来」下方并用分隔线隔开，选中时隐藏状态下拉但保留占位；两个下拉固定宽度，切换不左右跳。已确认使用圆圈对勾、忽略用同尺寸圆圈叉号。
- **确认/忽略/跟踪边界**：已确认必须带事实；忽略不进 prompt；`confirm` 类只能由用户确认，不能转收盘后核验；核验失败类可再转回核验；已触发只保留确认/忽略。
- **运行页**：任务筛选、游标加载更早记录、任务名不再依赖任务列表；「完整记录」跳到全局运行页并预选当前任务。单次日期改成宿主年月日下拉，过去日期提交前提示。
- **首次使用**：空自选股、空看板与模板推荐更明确；空看板按钮不再把默认启用的「TODO 核验」算成已有内容任务。
- **数据缺口**：看板统计与面板统一叫「数据缺口」；删除任务确认文案补充简报、追问、TODO 与个股动态的级联影响。

### Fixed

- **静默漏跑**：计划错过、重叠跳过、并发上限跳过此前不通知也不在运行异常中出现；现已写通知与运行错误。
- **TODO 隔天不可撤回**：已确认/已忽略条目跨天后无法恢复；新增「已处理」入口。
- **通知点击无落点**：TODO 通知不能定位具体条目、任务通知不能定位具体运行；已补深链与高亮。
- **过期的自动核验入口**：过期、已触发、美股、`confirm` 类仍展示可点的自动核验；客户端与服务端一致禁用并标注原因。
- **TODO 空态与文案优先级**：状态筛选为空时先说明当前状态，不再误显示「今天暂无待办」。

### Notes

- **迁移说明**：升级后重启 DSH 进程再刷新页面；TODO 决定与 watch 只增加可选字段和新状态（`fact` / `tracking` / `trackedAt` / `trackedUntil`），旧记录按原样读取，无需迁移；旧简报缺少 `confirmOptions` 也能正常使用。
- **无新增 DSH 接口面**：未新增路由或扩展槽，探针数不变；本环境未安装 dsh，`npm run check:dsh` 未能执行。
- 回归：`npm test` 全量 **2205 条（2202 pass / 0 fail / 3 skip）**；3 条 skip 为私有 Python 运行时未安装的模块用例。
- 版本：根包 + 五个随包嵌套包（chart-ui / config / watchlist / automation / national-team）+ `LOCAL_FETCH_CLIENT_VERSION` / `WIND_CLIENT_VERSION` 同步 2.40.0。

## [2.39.1] - 2026-12-15

修复上证指数等指数日K显示「上游这次回的报文不完整」的解析回归。

### Fixed

- **指数日K被误判为复权缺失**：2.39.0 切到腾讯 `newfqkline/get` 后，指数响应只有 `day` 序列、没有 `qfqday`，且每行第 7 列用空对象 `{}` 占位（非除权记录）。`parseKlineRows` 原先只排除空串 / `null` / `undefined`，把 `{}` 当成除权记录而抛出 `tencent_invalid_response`，自选股 `/kline` 再映射为 `kline_parse_failed`「上游这次回的报文不完整」。现在只把有内容的记录对象 / 数组视为除权记录，`{}` 按无公司行为处理，指数前复权请求按原始点位正常返回日线；股票真正带除权记录且缺 `qfqday` 时仍响亮失败。
- 自选股日K、`get_tencent_kline` 等复用同一解析器的入口一并恢复；补充 `test/tencent-source.test.mjs` 与 `test/watchlist-kline.test.mjs` 回归用例（上证指数响应形状与 `/capital-watchlist/kline?thscode=000001.SH`）。

### Notes

- **升级后重启 DSH 进程**再刷新页面：改动在 `lib/sources/tencent-http.js`，存储 schema、配置与 DSH 接口面不变（探针仍 36 条；本环境未安装 dsh，`npm run check:dsh` 未能执行）。
- 回归：`npm test` 全量 **2196 条（2193 pass / 0 fail / 3 skip）**；3 条 skip 为私有 Python 运行时未安装的模块用例。
- 版本：根包 + 五个随包嵌套包（chart-ui / config / watchlist / automation / national-team）+ `LOCAL_FETCH_CLIENT_VERSION` / `WIND_CLIENT_VERSION` 同步 2.39.1。

## [2.39.0] - 2026-12-15

数据能力与高级分析师扩容：修复腾讯日周月 K 线后复权最新价并补成交额 / 换手率；新增停复牌名单、国家统计局宏观、人民币中间价三条数据能力，以及高级分析师的单票前向估值速算模块。

### Added

- **停复牌名单 `eastmoney_suspension_list`**：按日查询沪深京停牌股票、停牌起止时间、期限、原因与预计复牌日（可查历史）；内部翻满并核对条数、空页与重复，按停牌起止日筛掉未来才开始或已结束的记录，补齐 A2 缺口。
- **国家统计局宏观 `nbs_macro`**：只承接本仓东财宏观表没有的四个月度指标——规上工业增加值增速、固定资产投资概况、城镇调查失业率、房地产开发投资情况；输出 `period / indicator / value / unit / table` 长表，校验返回期区间与重复。
- **人民币汇率中间价 `cny_central_parity`**：外汇交易中心官方 25 个货币对（默认四对），按 360 天自动切片并核对翻页总数与列名；与离岸现货 USDCNH 口径分开。
- **高级分析师 `full_valuation` 模块**：按现价与当年/下一年一致预期 EPS 计算前向 PE、EPS 增速、PEG 与 PE 消化到目标 PE（默认 30x）年数；带入上游亏损与非增长口径修复（亏损公司前向指标全部为 `null`，PE 高于目标且不增长或预测缺失时消化年数与 PEG 为 `null`），附 6 组手算 golden fixture，并更新 `capital-senior-analysis` 模块路由。

### Changed

- **`tencent_kline` 日周月线切到 `newfqkline/get`**：不再使用会把缓存历史和当日实时价拼接的旧 `fqkline/get`，避免后复权最近 N 根价格错误与旧域名偶发 501；适配新接口只认截止日的语义（早于 `start` 本地裁剪、晚于 `end` 报错）、周月线上市前占位对象与「复权 key 缺失却带除权记录」拒绝逻辑。
- **腾讯日周月 K 线新增字段**：`amount`（成交额，元：上游万元 ×10000，B 股为美元/港元）与 `turnover_rate_pct`（换手率百分数原值）；分钟线仍无成交额。
- **能力总数 174 → 177**：同步 `catalog-taxonomy`、时间契约、巡检注册表、归一化样例与 `docs/data-collector-capabilities.md`；README 能力数与更新要点同步 2.39.0。

### Fixed

- **后复权最新一根价格可能被拼错**：旧腾讯 K 线接口不给 `start` 取最近 N 根时，会把缓存到上个交易日的历史与当天实时价拼成一段并多给一根，前复权看起来正常、后复权最新价可能明显偏低；已切新接口并补回归。
- **旧 K 线接口偶发 HTTP 501** 与「腾讯 K 线不提供成交额」的旧契约同步更新。

### Docs

- `README.md` 同步 2.39.0 徽章、更新要点与桌面端版本示例；`docs/data-collector-capabilities.md` 重新生成（177 条）。
- `docs/reference/dsh-surface-ledger.md` 补 2.39.0 记录。

### Notes

- **迁移说明**：升级后重启 DSH 进程再刷新页面（新增 3 条数据源与 1 个分析模块，`lib/` 已重建）；既有配置、数据契约与存储 schema 不变，无需迁移。
- **无新增 DSH 接口面**：`check:dsh` 探针数不变；本环境未安装 dsh，`npm run check:dsh` 未能执行。
- 回归：`npm test` 全量 **2194 条（2191 pass / 0 fail / 3 skip）**；3 条 skip 为私有 Python 运行时未安装的模块用例，`full_valuation` 的 Python 逻辑另用本机 `python3` 直接跑通全部 fixture 与非法输入用例。
- 版本：根包 + 五个随包嵌套包（chart-ui / config / watchlist / automation / national-team）+ `LOCAL_FETCH_CLIENT_VERSION` / `WIND_CLIENT_VERSION` 同步 2.39.0。
- 未纳入本次发版：上游 `ths_kline`（待探明北交所历史日线）、`etf_pcf` 与 7 个东财备胎能力仍为候选。

## [2.38.0] - 2026-12-15

自选股工作台可用性与可信度整改：失败不再静默、持仓可直接输入比例并汇总组合、置顶可取消、移除可撤销，同时修正价格精度、行情时间与分时状态展示；README 精简后同步所有用户与设计文档。

### Added

- **持仓直接输入与组合总览**：行菜单保留 10 个百分点步进，新增可按小数直接输入比例的输入框（Enter 或失焦提交），本地先校验 0–100 与剩余额度；列表上方新增组合总览，显示持仓只数、合计比例 / 120% 上限与未填比例数量。
- **置顶标识与取消置顶**：置顶行显示图钉标记；行菜单对置顶行显示「取消置顶」。`POST /pin` 新增可选 `pinned: false`，清除 `pinned_at` 并按插入顺序恢复；缺省仍为置顶。
- **移除撤销**：宿主在内存中保留最近移除行的撤销记录，新增 `POST /restore` 原样恢复持仓、置顶与报价；客户端移除成功后显示「已移除 … 撤销」，可关闭提示。
- **添加弹窗键盘操作**：搜索框改为 combobox，支持 ↑/↓ 选择候选、Enter 添加，并带 `aria-activedescendant` / `aria-selected`；添加过程中全部候选标为不可用并显示「添加中…」。
- **行情时间使用上游时刻**：详情「行情时间」优先显示 `quote.source_time`（保留交易所当地原词并带时区标签），其次 `source_ts`，最后才退回抓取时刻 `captured_at`。

### Changed

- **写操作失败可见**：`remove`、`pin/unpin`、`markHolding/clearHolding`、`restore` 失败时回滚受影响行并显示宿主返回的原因，可关闭；持仓失败同时在行菜单内提示。
- **首次读取失败不再冒充空清单**：失败态单独显示原因与「重试」按钮，重试会重新调用 `/list` 并刷新；已有清单时的读取失败仍以错误条提示。
- **刷新错误条使用宿主信息**：保留 `error.message` 与 `error.scope`，半边失败按同一路判断「其他标的仍是上一次成功快照」后缀；宿主错误文案按市场 scope 给出港/美股或 A 股说明。
- **价格精度按资产类型**：ETF 固定 3 位小数（如 `510300` 显示 `4.042`），港股个股最多 3 位、美股个股最多 4 位，A 股与指数保持 2 位；涨跌值、图表轴与 tooltip 同步使用同一精度。
- **分时状态可见**：`trendNote`（含「数据滞后」）改为图上可见状态徽标，并加入行情统计按钮的 `aria-label`，不再只藏在 `aria-hidden` 卡片里；分时与日K图支持触屏点按读取，`aria-label` 摘要补充最新价与状态；图表仍不是可聚焦控件。
- **个股动态胶囊**：点击改为展开 / 固定浮层，与 `aria-haspopup` 一致；来源 session 仍由浮层内按钮打开。
- **添加成功后补拉投研切片**：`submitAdd` 成功后会调用 `loadRelated`。
- **文案收口**：Fuyao 密钥指引改为「插件」页的「数据源」卡片；未选中说明改为报价、持仓、分时与日K；README 同步精简后的入口说明与 2.38.0 更新要点。

### Fixed

- **移除 / 置顶 / 持仓失败静默回滚**：此前失败只恢复界面不提示，用户不知道操作未生效；现在显示宿主原因。
- **首次加载失败同时显示错误条与空态**：失败时不再出现「还没有自选股」，并补上可用重试键。
- **ETF 三位小数被舍入**：固定两位小数会把 `4.042` 显示成 `4.04`；已按资产类型保留精度。
- **数据滞后不可见**：分时滞后状态此前只在悬停信息卡里且对读屏隐藏；现在图上直接标出。
- **移除后的行丢失难恢复**：移除即可撤销，失败仍保留原行并报错。

### Docs

- README 按精简版式同步 2.38.0 徽章、更新要点、自选股入口说明与桌面端版本示例；移除旧的「国家队动向」截图引用。
- `plugin-page/README.zh.md` / `README.en.md` 保持索引页边界，仅在「更多」补自选股 README 入口；英文宽基 ETF 章节更名为 Broad-base ETF flows。
- `docs/design/user-watchlist.md` 新增 §14（2026-12-15 可用性整改）并补路由表说明；`docs/design/watchlist-desk-sole-entry-v0.1.md` 新增 §14 记录工作台交互变更。
- `docs/design/watchlist-intraday-v0.1.md` 新增 §11.9 记录状态徽标、触屏读数与精度；`docs/design/watchlist-hk-us.md` 更新小数位与行情时间口径。
- `docs/reference/dsh-surface-ledger.md` L6 路由清单补 `/restore`，L23 说明补置顶 / 取消置顶与直接输入，新增 2.38.0 变更记录。

### Notes

- **迁移说明**：升级后重启 DSH 进程再刷新页面（host 半边新增 `/restore`，`/pin` 支持 `pinned:false`）；自选股存储 schema 不变、无需迁移，已保存的清单、持仓与报价原样保留。
- **无新增 DSH 接口面**：`check:dsh` 探针仍为 36 条；本环境未安装 dsh，`npm run check:dsh` 未能执行。
- 回归：`npm test` 全量 **2179 条（2176 pass / 0 fail / 3 skip）**；`test/watchlist-*.test.mjs` **182 条全过**（client 53 / route / store / search / tool / trend / kline / quote 等）。
- 版本：根包 + 五个随包嵌套包（chart-ui / config / watchlist / automation / national-team）+ `LOCAL_FETCH_CLIENT_VERSION` / `WIND_CLIENT_VERSION` 同步 2.38.0。

## [2.37.0] - 2026-12-15

「国家队动向」更名为「宽基ETF动向」（侧栏、页面标题、插件页与 README 同步；内部包名与路由 `/capital-national-team` 不变）。按 2026 年定期报告准则调整汇金口径，并补齐时效、增强判断与自选股联动；同时修复同步数据停在旧交易日的问题，补齐覆盖、缺口、分位与后台更新可见性。

### Added

- **近一年极端日**：净额落在近 252 个交易日前后 5% 的交易日（最近 8 个），附沪深300当日涨跌，用来回答「上一次同等量级是哪天、当时指数怎样」。只描述历史位置，不是信号。
- **近 5 日背离次数**：方向卡的背离副行补充最近 5 个交易日里「资金方向与指数涨跌相反」的次数（组 × 日）。
- **我的自选中的池内 ETF**：页面只读取「自选股」列表，显示其中属于本池的 ETF 当日净申赎与近 5 日合计。
- **工作日定时补数**：应用打开期间，工作日 08:40 与 16:30（北京时间）各补一次数据；未运行时仍由打开页面补齐；页面打开时每 60 秒心跳一次，发现后台同步完成或更新时间推进会自动重载。
- **净值缺口提示**：净值只要有一个 ETF 在回看窗口内缺一天，整页回落收盘价时，页头会显示「部分日期缺净值」。
- **单只表「当日分位」列**：展示该只当日净额在自身近 252 个交易日中的位置。
- **待确认的新 ETF 队列**：数据质量区列出交易所快照里出现但不在当前池内的代码，不自动入池。
- **深市缺口与补数重试**：深交所未返回的交易日进缺口列表（原因「交易所当日未披露」/「取数失败」），补到数据后自动清除；汇金单只取数失败标记后下一轮同步自动重试。
- **结论卡覆盖提示**：当日披露不足 20 只时，卡片写明实际披露只数，结论与累计仅基于已披露成员。

### Changed

- **汇金底仓口径**：2026 年起定期报告不再披露前十大持有人，底仓明确为 2025 年报静态值，之后不再更新。「必然已减持」改为「至少减持 X 亿份」的下限（年报持仓 − 当日总份额，仅在总份额低于年报持仓时给出），不推算剩余。
- **单只表汇金持仓列**：只显示年报持股；不再显示「占当日总份额」（分子固定在年报、分母随日期变动，跨日混算）。
- **底仓明细移入单只详情**：总览只保留一句静态值说明；单只详情展示 2024 年报 / 2025 中报 / 2025 年报三期持股与占比、机构占比与解释度，缺密钥或未披露时给出原因；单只取数失败显示「本次读取失败，稍后重试」，不再说成不在前十名。
- **口径说明**：净申赎口径标注含做市商与套利的一级市场申赎；新增「池子规则」段，说明未纳入的宽基指数（中证800、上证180、MSCI A50、深证100）。
- **结论句下方**：新增一行固定说明「估算值，含全部投资者与一级市场申赎，不代表国家队或任何特定机构的买卖」。
- **更新提醒按交易日历**：页头「数据可能不是最新」改为比较已披露交易日与日历中今天之前的最新交易日，夜间、周末与节假日不再按墙钟 8 小时误报。
- **分指数广度分母**：广度改为「净申购只数 / 当日实际披露只数」，未披露成员不再计入分母。
- **首次回补顺序**：SSE 与深交所回补都从最新交易日开始，先落最近数据，其余历史在后台补齐；尚无截止日时显示专门的补齐进度页。
- **更新时间按北京时间显示**：不再跟随浏览器本地时区。

### Fixed

- **同步停在旧交易日**：「宽基ETF动向」此前在交易日历出现新交易日（如周一）后，请求窗口仍被旧的 `lastTradeDate` 钉在上一个已披露日，导致手动更新和自动同步都永远停在周五；现在请求窗口恒取今天之前的最新交易日。
- **缺口显示了却清不掉 / 缺口面板为空**：数据落库后自动清除对应缺口，整日 `*` 缺口要求沪市代码全部到齐；同代码同日期新原因覆盖旧原因；深市缺口不再缺失。
- **后台更新后页面不刷新**：除回补中轮询外，就绪态也会低频探测状态；页面打开期间自动同步或另一标签页手动同步完成后，数据会自动刷新。
- **英文界面残留中文**：极端日分位、列表分隔符、解释度括号改走词条。
- **结论卡与缺口文案**：结论卡右上角标明数据截至日；深市未披露缺口补充中文翻译与说明。

### Docs

- `docs/design/national-team-tracker.md` 同步 §4.5 同步窗口与缺口语义、§5 页面信息架构、§10.4 路由契约（`covered`、`stale`、`holdersFailed`、`not_disclosed`），并新增 §14 2026-12-15 修订记录。
- README 与插件页中英文详情同步覆盖提示、单只分位、深市缺口、待确认新 ETF 与按交易日历判断的更新提醒。

### Notes

- **含 host 半改动**：升级后需要重启 DSH 进程再刷新页面；重启后手动更新一次即可补齐落后的交易日。
- **无新增 DSH 接口面**：数据能力与工具 schema 未变。
- 回归：`npm test` 全量 **2160 条（2157 pass / 0 fail / 3 skip）**；`test/national-team-*.test.mjs` **121 条全过**。
- 版本：根包 + 五个随包嵌套包（chart-ui / config / watchlist / automation / national-team）+ `LOCAL_FETCH_CLIENT_VERSION` / `WIND_CLIENT_VERSION` 同步 2.37.0。

## [2.36.0] - 2026-12-12

「国家队动向」补齐数据层与交互：汇金底仓、历史分位、数据状态与池级矩阵上屏；总览按「今天有没有动作 → 集中在哪些指数 → 哪些 ETF」重排，页头补「手动更新数据」与更新提醒。

### Added

- **汇金底仓与机构占比区块**：2025 年年报披露的汇金两户合计持有份额（同时给 2024 年报 / 2025 中报三期做对照）、占当日总份额、机构占比（最新报告期，明确「全部机构，不是汇金」）；只在基金份额变动超过底仓 5% 时给「解释度」，否则说明为什么不给。
- **锚定失效处理**：当日总份额一旦低于年报持仓，立即停止计算占比并直接写「必然已减持」，不推算还剩多少；单只表的「国家队持仓」备注列与详情页底仓小卡共用同一判据。
- **历史分位**：当日、近 5 日、近 20 日净额各给「在近 252 个交易日中的位置」，样本数随手给出（不足 60 日不给分位），让「今天这笔算不算大」有个参照而不是只看绝对金额。
- **数据状态条与缺口面板**：最近成功更新时间、缺口条数、修订处数、份额自检结果（某市场整片份额连续两日未变时提示「源可能未更新」）、成交额快照日；缺口逐条列出代码、日期与原因，不用邻近值填充。
- **成交额列**：只在行情快照的交易日与份额日一致时展示，跨日写「—」并说明原因（本页没有历史成交额）。
- **池级近 10 日净申赎矩阵**：行=交易日、列=池内 ETF，空白表示当日未披露。
- **「手动更新数据」主按钮**：按钮下显示上次更新时间；距上次成功更新超过 8 小时提示「数据可能不是最新，建议手动更新」；更新期间按钮保持禁用并显示「正在更新…」，完成后自动刷新，失败保留旧数据与最近成功时间。
- **图表固定读数行**：除鼠标悬停外，点选任意一天或用左右方向键（Home / End 到两端）都能读当天日期、净额与区间累计，无需鼠标。
- **指数到 ETF 的联动**：点分指数表的指数行，下方单只表筛成该组成员并显示「n/total」，一键清除；净申赎、份额变动、流入率三列可排序，缺失值始终排最后。

### Changed

- **总览按阅读顺序重排**：今日快照（当日方向与金额主卡 + 强度 / 广度 / 持续性 / 背离四张辅助卡）→ 分指数表 → 单只明细 → 趋势与对比 → 数据质量 → 汇金底仓。此前趋势图夹在结论与表格之间，把「集中在哪」压到了两屏之外。
- **区间切换改用宿主分段控件**：近 3 个月 / 6 个月 / 一年三颗分段项各有对应的内容面板，键盘可用；只影响趋势图，不改变当日快照。
- **池级矩阵从单只详情移到总览趋势区**：详情页只留这只 ETF 自身的走势、最近 10 日记录与底仓小卡。
- **说明改为点击打开**：标题旁的「口径与免责」从悬停改为点击打开弹层，Esc 或点外部关闭、关闭后焦点回触发器；各指标旁的「?」同样可点、可再点收起。悬停仍可展开，但不再是唯一入口。
- **窄屏可读**：320–400px 下趋势图改为局部横向滚动并保持字号，选中那一天会自动滚到可视区；宽表横滚时固定代码列，三列的紧凑表不再强制最小宽度。
- **口径与实现对齐**：只有净申赎金额跟着「按收盘价 / 按净值」切换；单只规模与结论中的池规模始终按收盘价（二级市值）。此前净值模式下的说明写成「规模也按净值」，与服务端实际算法不符。
- 结论句里的「日均」改为「累计 ÷ 实际参与累计的交易日数」（最多 20 天），不再写死除以 20。

### Fixed

- **净值模式下说明与实际计算打架**：页头标「按净值估算」，但规模说明仍写按收盘价（或反之）；现在只让金额随口径切换，规模固定收盘价并写清楚。
- **后台更新期间仍能重复触发**：页头按钮、空态入口与失败横幅按钮此前各自只看自己那一个开关，POST 返回后即可再次点击；现在统一由状态接口驱动，后台更新期间所有入口一起禁用。
- **「页面已就绪」掩盖了「后台还在更新」**：最初一次状态探测只更新了缺口等附属信息，没进入更新态，页头按钮仍可点、进度条不出现；现在首页数据与状态接口的更新态合并判断。
- **窄屏看不到当前选中日**：图表横向滚动时默认停在最左端，而默认选中的是最近交易日（最右端），读数行与画面因此对不上；现在选中列会自动滚入视区。
- **Esc 关闭气泡后仍显示**：焦点样式会立刻把气泡重新展开，出现「已收起却还看得见」的自相矛盾状态；现在气泡只由显式展开状态控制。
- **小型说明按钮触屏点不中**：「?」的可点区域从 14px 扩到 24px 以上，触屏与触控笔可用。

### Docs

- 设计文档补「前端信息层级与手动更新」实现记录，并同步页面结构、控件与矩阵位置三处口径。
- README 与插件页中英文详情补充「手动更新数据」「点指数筛 ETF」「键盘 / 点选读数」「点击查看口径」的说明。

### Notes

- **只改浏览器半边**：升级后刷新页面即可生效，不需要重启 DSH；host 路由、存储 schema、指标算法与固定免责文案均未改动。
- **无新增 DSH 接口面**：`check:dsh` 探针仍是 36 条，全绿。
- 回归：`npm test` 全量 **2130 条（2129 pass / 0 fail / 1 skip）**；`test/national-team-client.test.mjs` 19 → **27 条**（新增手动更新与超时提醒、后台更新统一禁用、说明入口点击 / Esc / 焦点返回、指数过滤与三列排序缺失值置底、图表键盘与点选读数、矩阵归位、窄屏选中列滚动、价格口径说明）；`npm run smoke:boot` 全绿。
- 版本：根包 + 五个随包嵌套包（chart-ui / config / watchlist / automation / national-team）+ `LOCAL_FETCH_CLIENT_VERSION` / `WIND_CLIENT_VERSION` 同步 2.36.0。
- **顺带维护**：SEC 五条影子豁免（`sec_ticker_cik` / `sec_filings` / `sec_daily_filings` / `sec_fulltext_search` / `sec_market_frame`）的复核日已过期。2026-12-12 按当日出口复测，五条全部仍是 TRANSPORT（`fetch failed`，SEC 侧不可达），维持影子并如实记录本次实测证据，复核日顺延至 2027-01-12；没有改成 active，也没有删掉豁免。
- **顺带维护（巡检误报）**：`eastmoney_sector_rotation` / `eastmoney_cashflow_rotation` / `eastmoney_global_quote` 三条 push2 系能力从 active 转 shadow——海外机房看到的是 502（开单），国内出口实测同一端点先 PASS 后连续 `fetch failed`（TRANSPORT、不开单），同主机 ulist/push2his 全程正常、全程无 GUARD，判据分歧只来自出口，不是契约坏掉。另把 `5002`（Fund manager detail timeout）列为良性上游码：生产已按 timeout 重试，探针单次不重试，不再开 ENVELOPE。三条影子复核日 2027-02-13；数据能力本身照常可用，只影响巡检告警。

## [2.35.0] - 2026-12-02

自选股收编进左侧栏工作台：`/watchlist` 命令与输入框弹窗整体退役，添加与持仓标记都搬进工作台，数据面零迁移。

### Added

- **工作台「添加自选股」**：标题行新增按钮，打开官方 `Modal`（非 headless）内嵌搜索——输入防抖、输入法合成期不出网、候选按市场筛选、命中上限与已添加置灰；选中候选后在同一个动作里加入并刷新，新行当场有价。
- **行菜单持仓开关与比例步进**：每行「更多」菜单里的「持仓」开关标记/取消持仓；勾选后同一张菜单里出现比例步进行，按 10 个百分点调整，单只上限 100、合计上限 120（额度由工作台与宿主共用同一份减法，超过只拦「变大」那一侧）。
- **持仓标签与详情字段**：标记了持仓的行内带持仓标签，右栏详情区新增「持仓」字段（比例与标记日期）。
- **交互整改（按使用者反馈）**：添加面板固定高度、候选只在列表里滚动；「添加自选股」改成标题左侧带 `+` 图标的实心主按钮；移除自选股一次点击直连，不再有二次确认条。
- **投研自动化读持仓**：定时/手动运行的首条指令里确定性注入只读持仓快照（代码 / 名称 / 自报比例 / 标记日期与天数），无人值守分析不再只靠模型自己想起去调 `get_watchlist`；`weight_pct: null` 写「未填比例」不写 0%，快照读取失败只记 warn、不阻断运行。
- **自选股详情读投研切片**：工作台右栏详情头右上角新增「TODO」「个股动态」两个胶囊（样式按使用者回合改版）——TODO 的数字是该标的未决待办数，点开逐条列出状态与到期日，点条目直接打开来源运行；个股动态展示最新一条简报结论与来源任务，点击跳到产生它的会话。数据来自新增的 `GET /capital-automation/symbol`（与看板同一套聚合，只取一只票），没有记录或自动化不可用时两个胶囊都不占位，不新增任何模型调用。

### Changed

- **自选股唯一入口改为左侧栏「自选股」工作台**：添加、持仓、置顶、移除、删除全部在工作台内完成，任何会话都能用（不再受会话模式限制）。
- 页面不再渲染「自选股」标题；主按钮顶在页面左上角，右侧只留最近更新与刷新。
- 行菜单列表宽度 208 → 256，消除比例步进行出现时的横向滚动与左缘跳位。
- 「最新」列按涨跌着色：上涨红、下跌绿、持平走页面白色（与涨跌列同一套 tone；刷新失败的陈旧报价仍置灰）。
- 分时「!」浮层补齐行情读数：昨收、振幅（最高 − 最低 ÷ 昨收）、币种；「均价」本来就是当日 VWAP（同一个 `avg` 字段），不重复加行；成交额去掉与币种行重复的后缀。
- 详情报价行在涨跌幅右侧新增「涨跌值」：分时带 `prev_close` 时用精确差值（指数即涨跌点数），没有分时源时按列表报价的 price × pct ÷ (100 + pct) 反推；涨红跌绿持平白，缺数据写 `—` 不写 0。
- `/capital-automation` 新增只读 `GET /symbol`（30 天窗口；已决与过期待办不计入，来源按运行倒序），并首次向宿主提供 `capitalAutomation` 服务；自选股新增 `GET /capital-watchlist/related` 读该切片，成功结果按 60 秒缓存，读取失败只隐藏投研块、不影响报价与图表。

### Removed

- **`/watchlist` 斜杠命令与输入框弹窗**：`conversation.input.overlay` 座位、`commandUi` 贡献面与弹窗内的全部交互退役；左侧栏工作台接管。
- **「预测 / 复盘」按钮**：随弹窗一起删除（维护者决定，不提供替代入口）。
- **工作台标题与搜索行**：页面不再渲染「自选股」标题，也不再有名称/代码搜索框；「添加自选股」主按钮成为页面左上角第一个元素，列表直接列出全部自选股。
- **自选股分组功能**：创建 / 重命名入口、工具栏分组筛选、行菜单归属子菜单、`localStorage` 分组键（`capital.watchlist.desk.groups.v1`）与相关文案、CSS 全部删除；工作台不再提供任何分组/搜索筛选，列表直接展示全部自选股。2.35.0 未发布过带分组的版本，无迁移。
- **移除自选股的二次确认条**：`pendingRemove` 状态、确认/取消提示条与相关文案全部删除——该确认键此前点不动，移除实际不可用；现在点一次「移除」即直连宿主 `/remove` 并乐观删行，失败回滚。

### Fixed

- **移除自选股不生效**：二次确认条只有「取消」能点，行菜单关闭后确认入口已不存在；改成一次点击直接移除后恢复可用。
- **行菜单出现两个「持仓」**：一个是持仓开关，另一个来自曾建过的同名分组被平铺成菜单行；分组功能整体移除后菜单里只剩持仓开关，指数行也不再出现任何持仓入口（指数不是可持有标的）。

### Docs

- README「管理自选股」改成工作台的说法：入口、添加、持仓、置顶 / 移除一次说清，删掉「在三种模式会话里输入 `/` 或点 `+`」的旧指路。
- 投研自动化文档补 `/symbol` 与只读 `capitalAutomation` 服务；接口账本 L6 补 `/capital-watchlist/related`。
- README 的自选股截图换成最新工作台（详情头带 TODO / 个股动态 胶囊、行内持仓标签）。

### Notes

- **迁移说明**：升级后 `/watchlist` 不再存在，旧弹窗里的能力已全部并入左侧栏工作台——在那里添加标的、标持仓与调比例、置顶 / 移除；已保存的自选股清单与持仓比例不受影响（host 路由、存储 schema、`holding-rules.js`、`get_watchlist` 都未改动）。
- 新增的 `/capital-automation/symbol`、`/capital-watchlist/related` 与 `capitalAutomation` 只读服务都是本仓自己的跨行数据面，不新增 DSH 接口面，探针数不变。
- `check:dsh` 探针 **40 → 36**：删除 L18（命令贡献面）、L21（会话 preset 投影）、L22（半透明菜单材质配对）、L24（session scope `inputActions`）四条已无使用者的账；**没有新增接口面**。L19 收窄成非 headless `Modal`，L23 / L27 的说明改到工作台行菜单 / 持仓开关。
- 版本：根包 + 五个随包嵌套包（chart-ui / config / watchlist / automation / national-team）+ `LOCAL_FETCH_CLIENT_VERSION` / `WIND_CLIENT_VERSION` 同步 2.35.0。
- 回归：`npm test` 全量 **2089 条（2088 pass / 0 fail / 1 skip）**；`test/watchlist-client.test.mjs` 31 → **38 条**（新增投研切片渲染 / 无数据不占位 / 晚到旧切片不覆盖；固定高度、直连移除、最新列着色与涨跌值见上），`test/automation-board.test.mjs` +3 条（单标的切片聚合 / 空标的与未知代码 / 港股指数别名），`test/automation-runner.test.mjs` 21 → 24 条（持仓快照格式 / 注入 / 读取失败降级）；`npm run check:dsh` **36 条全绿**；`npm run smoke:boot` 新增 `/capital-watchlist/related` 跨行探针（真 boot 内匿名 401、带 cookie 200，symbolKey 与空切片都核过）。
- 顺带维护：`sseinfo_qa` 两处影子豁免（与自选股无关）的复核日已过期（2026-12-01），按 2026-12-02 国内出口复测（HTTP 200 + 11.3KB HTML）把复核日顺延到 2027-01-02；hosted 侧未重测，仍维持影子。

## [2.34.0] - 2026-12-01

「国家队动向」发布版：在页面（2.33.0 起）之后补齐交互与口径——净申赎图可悬停、区间切换归位到图卡、头卡与区间解耦、指标算法入口与全量文案复查。新增 `assets/国家队动向.png` 作为首页截图。

### Added

- **净申赎图交互**：每日净申赎柱与累计净申赎线并成一张卡片，鼠标停在任意一天（柱体、折线或该列空白处）两幅图同时给出准线、整列高亮与累计值点，并弹出一个提示框（日期 / 当日净额 / 区间累计，按周聚合时标「周合计」）；两图共用同一天，不再各管各的。
- **指标算法入口**：五张头卡各带一个「?」，悬停或键盘聚焦展开计算规则（净额公式、强度比值与阈值、广度只数口径、持续性回看、背离两腿）；单只明细的「流入率」「收盘价」列头同样带「?」。`aria-label` 含完整规则，读屏可用。
- **「口径与免责」入口**：移到页面标题旁的高亮胶囊，悬停展开摘要、估算口径、持仓说明与免责四段，不再占用页面底部。
- **区间切换归位**：改成净申赎卡片右上角的三颗平铺 tab（近3个月 / 近6个月 / 近一年，默认近3个月），单只详情页保留同一组 tab；页头只剩同步与刷新。

### Changed

- 净申赎卡片标题带上金额单位与数据截止日（`净申赎（单位：亿元，截至 …）`），图内不再重复「亿元」「截至」；删掉卡片头的「起 · N 个交易日」说明，按周聚合提示改到柱图子标题旁。
- 两张表的标题与首列 10px 边距对齐；列规则统一为「首列左对齐、其余列连表头一起右对齐」，排序箭头改为绝对定位，不再把表头顶左约 13px。
- 单只明细「Δ份额」改名「份额变动」；单只详情页头删除「截至」字段（页头已有全局数据截止日），跟踪指数移到名称 / 代码后面。
- 侧栏「国家队动向」图标从数据表样式换成仪表盘（`IconGaugeOutlineRegular`），与「方向 / 强度」的页面语义一致。

### Fixed

- **头卡与区间解耦**：背离改为当日指数涨跌 vs 当日组净额（此前误用所选区间，卡上的百分比其实是区间涨跌幅），只列真正背离的组并标「共 N 组」；持续性改为固定 120 个交易日回看。五张头卡在 3m / 6m / 1y 下完全一致，区间只切两幅图。
- 悬停提示框串行 / 折行、贴边越界：按内容定宽、行内不折行、跟随指针并自动翻转；移除图例里的操作引导文案。
- 分指数表头与数字右边缘对齐（排序箭头不再占宽）；分指数列头补单位与广度口径（`组净额(亿元)`、`广度(净购/总数)`）。
- 用户可见文案清掉内部用语（路线图编号、宿主 / 量纲 / 回补等），同步、错误与空状态文案改成直白中文。

### Notes

- 本版包含 host 半边改动（`national-team/service.js` 的背离 / 持续性口径）：升级后需**重启 dsh 进程**，再刷新页面；纯前端部分刷新即可。
- README 新增截图 `assets/国家队动向.png`；插件页详情文案同步补充悬停、区间切换与「?」说明。
- 回归：`npm test` **2112 pass / 0 fail / 1 skipped**；`npm run check:dsh` 与 `npm run smoke:boot` 全绿。
- 版本：根包 + 五个随包嵌套包（chart-ui / config / watchlist / automation / national-team）+ `LOCAL_FETCH_CLIENT_VERSION` / `WIND_CLIENT_VERSION` 同步 2.34.0。

## [2.33.0] - 2026-12-01

新增左侧栏「国家队动向」：用沪深交易所官方 ETF 份额（T+1）看宽基 ETF 的资金方向，不猜持仓、不给个股。

### Added

- **新页面 national-team**（host 平面嵌套包 `@v587d/national-team`，侧栏 order 13 + main 面板）：7 个宽基指数、20 只代表性 ETF 的每日净申赎；方向 / 强度 / 广度 / 持续性四维读数与「指数涨跌 vs 资金方向」背离；分指数表与单只表；单只详情（份额 + 归一化收盘价 / 指数双轴、最近 10 日净申赎）。数据截止日、覆盖 n/N、已确认 / 预估 / 已修订、回补进度与缺口都在页头；缺值一律「—」，不用 0 填补。
- **新数据能力 `szse_fund_scale_history`**（`get_szse_fund_scale_history`）：深交所「基金规模」逐日份额历史（此前只有最新一天快照），入参 `fund_code` / `start_date` / `end_date`（窗口 ≤183 天），按日期升序输出；分页对账、代码不一致、重复日期、空页、条数不符都响亮失败。数据收集能力 173 → 174。
- **官方源叶子模块** `src/sources/official-etf-shares.ts`：把沪 / 深 ETF 份额的解析、单位换算（万份 → 份，字符串换算不吃浮点误差）、分页对账抽成零插件依赖的叶子，`official-http.ts` 与 host 半共用同一份实现（host 直接 import `lib/sources/official-etf-shares.js`）。
- 观察池与指数分组 `national-team/etf-catalog.js`：静态受测输入，按 2026-11-30 官方快照的组内规模生成；新上市 ETF 由交易所快照代码集 diff 进入「待确认队列」，不自动入池。

### Changed

- `szse_etf_shares` 的描述把「深市没有历史」限定为「基金列表快照口径」，并交叉引用新能力——两张上游报表不是一回事，别再把「快照无历史」读成「深市无历史」。
- 共享日线函数 `fetchDailyBars` 新增可选 `adjust`（默认仍 `qfq`，自选股行为不变），host 半用 `none` 取不复权收盘价。
- 分指数表列头补口径：`组净额(亿元)`、`广度(净购/总数)`——广度是「当日净申购的只数 / 组内只数」，不是金额占比。
- 「每日净申赎」柱图支持鼠标悬停：整列都是热区，跟随指针的提示框给出日期、当日净额、区间累计；未披露日显示「—」，按周聚合时标注「周合计」。
- 背离卡把口径写明白：**每个指数组跟自己的指数比**（不是统一跟沪深300），副行在第一个背离组后标「共 N 组背离」；「?」规则同步。
- 五张头卡各加一个「?」计算规则入口
- 单只明细的「流入率(%)」列头加「?」
- 单只明细的「收盘价」列头加「?」
- 单只详情页头删掉「截至 2026-11-30」字段（页头已有全局数据截止日），跟踪指数移到名称 / 代码后面；`detail.asOf` 文案一并删除。
- 页脚那坨「说明 + 免责」删掉
- 复查全部用户可见提示与状态文案：删掉「P2」「净值口径在 P2」「宿主窗口」「量纲」「回补」这类内部说法，改成直白中文（如「数据源暂时不可用」「补齐历史中」「左右轴刻度不同」）；清掉没人引用的 `error.code` / `error.notSynced` 词条。，收进「国家队动向」标题旁的「? 口径与免责」高亮胶囊：默认只显示入口，悬停（或键盘聚焦）弹出四段全文（摘要 / 估算口径 / 持仓说明 / 免责），不再占用页面底部空间。：说明它是二级市场不复权收盘价（不是基金单位净值），净申赎与规模都用它估算，带折溢价误差；净值口径仍待 P2。：口径 = 当日 Δ份额 ÷ 上一交易日份额 × 100%（分母是份额，不是规模，也不含价格变动）；气泡从表头右侧展开，`?` 放在标签左侧所以列头仍与数字右对齐。：悬停或键盘聚焦展开该指标的算法（净额公式、强度比值与阈值、广度只数口径、持续性 120 日回看、背离当日两腿），`aria-label` 带完整规则、读屏可用；文案与设计稿 §3.3 同口径。
- 头五张卡与区间解耦：背离改为**当日**指数涨跌 vs 当日池净额（此前误用所选区间——卡上的「指数 −10.38%」其实是 3 个月涨跌幅），只列真正背离的组，文案按当前语言拼；持续性改为固定 120 个交易日回看。区间 tab 现在只切两幅图，五张头卡在 3m / 6m / 1y 下完全一致。
- 区间切换从页头右上角移到「每日净申赎」卡片右上角：三颗平铺 tab（近3个月 / 近6个月 / 近一年），默认近3个月；单只详情页保留同一组 tab（份额曲线同样按区间取数），页头只剩同步与刷新。
- 「净申赎」卡片的三颗区间 tab 靠右；卡片头原来那条「2026-08-26 起 · 63 个交易日」说明整块删掉，按周聚合的提示改放到「每日净申赎」子标题旁（只在该模式下出现）。
- 两张表的标题与首列 10px 边距对齐
- 分指数表头真正右对齐
- 单只明细的「Δ份额(亿份)」列改名「份额变动(亿份)」，详情页「最近 10 日」同列同步改名。：排序箭头改绝对定位塞进单元格右内边距，不再把表头文字顶左 13px，表头与数字右边缘对齐。（原先标题 14px、表头 10px，差 4px）；表内规则统一为「只有第一列左对齐，其余列连表头一起右对齐」，单只明细的简称 / 跟踪指数跟上了这条规则。
- 净申赎两图并成一张卡片：标题「净申赎（单位：亿元，截至 2026-11-30）」，卡片内用「每日净申赎」（柱）与「累计净申赎」（线）两个子标题区分。图内不再重复「亿元」与「截至」，右侧区间说明改从起点写起（不重复截止日）。
- 两图共用一次悬停：鼠标落到任意一天（柱体、折线或空白列）都给出同一天的准线、柱位高亮与累计值点，并弹出一个提示框（日期 / 当日净额 / 区间累计）；不再是一张图一套独立交互。

### Notes

- **口径**：净申赎金额 = Δ官方份额 × 当日不复权收盘价；买入取正额之和、卖出取负额之和，买入 + 卖出 = 净额。金额含全部投资者，**不代表任何特定国家机构账户的买卖**；汇金持仓只以 2025 年年报静态值出现在底仓说明里（2026-05-01 起不再逐只披露）。深交所自 2026-11-30 起停发 ETF 实时申赎指标，盘中线索（折溢价 / 内外盘 / 成交强度）与净值口径在 P2，不在本版。
- 12 只核心 ETF 的 2026-11-30 份额、Δ份额、净申赎与参考产品逐只一致（fixture 用交易所报文 + 不复权收盘价）；`asOf` 只取覆盖 ≥60% 池成员的交易日，T 日份额未发布时回退到上一交易日，不把「还没发布」画成 0。
- 本版没有后台定时同步：打开页面（或点「同步数据」）才触发增量，最近两个已发布交易日每次重读，以拿到 T+1 确认值并记修订。
- **行为变化**：插件页「包含的组件」新增 `capital-national-team` 一行；左侧栏新增「国家队动向」入口。
- host 平面新增一行，升级后需**重启 dsh 进程**；浏览器端刷新页面。
- 回归：`npm test` **2112 pass / 0 fail / 1 skipped**；`npm run smoke:boot` 全绿（新 bundle 进入 `__DSH_BOOT__`；`/capital-national-team/status` 匿名 401、带 cookie 200 且 `state` 可读）。
- 版本：根包 + 五个随包嵌套包（chart-ui / config / watchlist / automation / national-team）+ `LOCAL_FETCH_CLIENT_VERSION` / `WIND_CLIENT_VERSION` 同步 2.33.0。

## [2.32.2] - 2026-11-30

TODO 重做：同一件事只出现一次（读侧去重 + 决定覆盖 + 生成侧记忆），筛选拆成「时段 × 状态」，行内日期右侧给到期倒计时，历史 TODO 退回数据层。

### Added

- **TODO 去重**：`automation/todo-identity.js` 按「同 kind + 同标的 + 标题骨架相似度」判定不同说法是不是同一件事，读侧合并成一行（行尾「合并 N 条同类」，展开可看其它说法与各自日期）；`stockSymbolKey` 让 `300803` 与 `300803.SZ` 互相认同。宁可少合、不误杀：不同问题、换新数字 / 日期 / 阈值仍算两件事。
- **决定记在事项上**：确认 45 天 / 忽略 90 天窗口内，同一件事换个说法不再出现，也不再进自动核验候选；出现新数字、新日期或状态变化才算另一件事。当天已决定的行仍可在「...」菜单里「恢复为待处理」撤回。
- **状态筛选**：TODO 标题栏第二个下拉提供「全部状态 / 自动核验中 / 待人工处理 / 跟踪」，口径与行内徽章一致（`watching`；`needs_human` + `triggered`；没有 watch 的 `track`），与时段（今天 / 将来）两个轴可叠加。
- **行内倒计时**：将来档行内日期右侧给时钟图标 +「还剩 N 天」；没有到期日的写「未定」并给「已持续 N 天」（不再用「已跟踪」，避免与状态名混淆）。
- 新增 `automation/todo-view.js`（剩余 / 持续天数的纯函数）；设计依据见 `docs/design/automation-todo-dedupe-v0.2.md`。

### Changed

- **生成侧带记忆**：简报请求附最近 90 天最多 40 条用户决定（kind / 标的 / 标题 / 短描述 / 决定 / 时间，不带内部 id），prompt 要求同一件事只写一条、已处理且没有新变化就不再写；服务端解析后再按同一身份去重并折叠窗口内已处理的条目（读取失败 fail-open，不影响简报生成）。`BRIEF_PROMPT_VERSION` 12 → 13。
- **历史 TODO 只在数据层保留**：界面不再有历史档、日期选择器与归档行；服务端载荷与 `todo_acks` / watch 结算照旧归档，跨天的历史决定目前不能在界面上撤回。
- 「跟踪中」第四档时段筛选撤掉——它把「什么时候到期」和「这条要谁处理」混在一个轴里；到期分布图与每行进度条也一并撤掉。
- 同一件事的窗口与判定收在 `todo-identity.js`：确认 45 天、忽略 90 天是静默下限，实质变化可以提前回来。

### Notes

- **行为变化（用户可见）**：同一件事在确认 45 天 / 忽略 90 天内不再重复出现；看板不再有「历史 TODO」入口；操作菜单与状态标签口径不变。
- 不需要迁移：不新增表、不新增必填字段，已有的 `todo_acks` 与 watch 记录照旧生效。
- `automation/` 是 host bundle：升级后需**重启 dsh 进程**；浏览器端刷新页面。
- 回归：`npm test` **2054 pass / 0 fail / 1 skipped**；`npm run check:dsh` **40/40 PASS**。
- 版本：根包 + 四个随包嵌套包 + `LOCAL_FETCH_CLIENT_VERSION` / `WIND_CLIENT_VERSION` 同步 2.32.2。

## [2.32.1] - 2026-11-29

同步上游 `a-stock-data` v3.10.5：腾讯逐笔换用成交明细接口，修掉旧接口的静默缺量；宏观日历补 `importance = 0` 口径。

### Fixed

- **`tencent_ticks` 静默缺量（数据正确性）**：腾讯同一天的成交明细有多份、分笔与编号略有差异，旧接口（70 笔一页）页与页之间会混用不同副本，重发几笔又缺几笔。实测 2026-11-27 的 000001.SZ：旧实现 4,729 笔、连续竞价段成交额 2,553,523,018 元，腾讯快照 2,605,535,117 元——**少 2.0%（52,012,099 元）却返回成功**；因为成交额核对此前只在「快照日期是上海当天且已收盘」时执行，隔日/周末取上一交易日时被跳过。
  现在改走 `web.ifzq.gtimg.cn/appstock/app/dealinfo/getMingxiV2`（一批 100 笔、按序号从最新往前翻），腾讯各副本只在**整秒分界**处按内容拼接、接不上重取（最多 5 次）；批内序号/时间倒退、接口不认 `id`、明细交易日与行情快照不一致都会响亮失败。
- 成交额核对：容差改为 **`min(笔数 + 1 元, 0.1% + 1000 元)`**，并对**所有已收盘的交易日**生效（不再只限当天），旧接口那种「隔日静默缺 2%」会被拦住；连续竞价段缺号仍失败，盘后定价段缺号仍写入 `missing_seq`。

### Changed

- `tencent_ticks` 的 `seq` 改为**本次调用从 0 起重新编的号**，不再等于腾讯某一份明细的原始序号；同一交易日两次调用的笔数可能差几笔（副本分笔不同）。`volume` 仍是手（含科创板），`amount` 仍是元。
- 同一批里时间戳倒退不再容忍：2.31.8 的容错是为旧分页接口的「时间戳原地更正」；新接口按副本序号翻页、按秒拼接，一秒的倒退无法与另一份对账，只能失败。
- `ftshare_financial_calendar` 描述更新（无行为变化）：`importance` 实测为字符串 `"0"`..`"4"` + 空串，`"0"` = 见闻没评级、本层原样返回 0、不按等级过滤；空串仍归一为 null。补一条 `"0" → 0` 回归；顺带注明日历覆盖随日期滚动回填。

### Notes

- 上游对照：`a-stock-data` v3.10.5（2026-11-28，#66）只改 §1.4 腾讯逐笔与 §11.6 宏观日历，层/端点/来源数不变；复核记录见 `docs/design/a-stock-data-upstream-review-2026-11.md` §10。
- 实机验收：000001.SZ / 600519.SH / 300750.SZ / 688981.SH / 159915.SZ 各取 2026-11-27 全天，7.4–9.1 秒；`seq` 连续、时间单调、`missing_seq=0`；成交额与快照差 0 / ±3 / +239 元，均在容差内。日历 2026-11-01..11-28 十个三天窗 816 行，`importance` 为 `"0"` 的 2 条均原样保留。
- 回归：`npm test` **2029 pass / 0 fail / 1 skipped**；`npm run contract:probe -- --only tencent_ticks` **PASS（8,050ms，预算 30s）**。
- 工具面变化需要**重建并重启 dsh 进程**（`lib/` 已重建）。
- 版本：根包 + 四个随包嵌套包 + `LOCAL_FETCH_CLIENT_VERSION` / `WIND_CLIENT_VERSION` 同步 2.32.1。

## [2.32.0] - 2026-11-28

分析层升级：高级分析师给出的每个数可以沿 `Claim → Calculation → ModuleRun → Snapshot → StagedInput → ContentHash`
逐层回放；历史模拟 2.0 与事件研究 1.0 上线。

### Added

- **事件研究 1.0**（高级分析师第 12 颗模块）：按公告发布时间与交易日历对齐事件日，输出 AR、CAR、多事件平均 CAR、
  事件前趋势、有效样本、事件日聚集与替代解释；盘前/盘中按当日 bar，盘后与休市按下一交易日，只有日期时保守顺延并标注；
  停牌/缺 bar 顺延不拼收益；缺基准或有效样本为 0 时明确 `blocked`。只描述历史相对表现，不证明因果。
- **历史模拟 2.0**：A 股 T+1、涨跌停、停牌、整手、分段费用与滑点，输出逐日成交账本、模拟等级与内建审计；
  `run_analysis` 回执带 `simulation`，`submit_analysis` 用 `simulation_run_ref` 绑定。
- 分析快照升级为 V2：只存输入引用与逐份 sha256/字节数，不再嵌 rows；`as_known_then` 做时点可知（PIT）检查。
- 结论产物升级为 V2：不可变 revision、内容哈希、跨版本 `changes[]`、分析凭据（`methods` / `data_cutoff` /
  `event_sample_size` 等）。
- 计算值由宿主从 `result.json` 绑定：模型只能提交 `analysis_run_ref + metric_key`，不能自己写数值；失败、取消、
  超时的 run 也留终态记录。

### Changed

- 分析子进程环境改为 allowlist，每次运行独立 HOME/TMP；模块执行面固定为 `analyze(request, context)`。
- 新增错误码（闭集）：`analysis_snapshot_too_large`、`analysis_snapshot_corrupt`、`analysis_snapshot_legacy`、
  `analysis_input_hash_mismatch`、`analysis_point_in_time_conflict`、`analysis_event_time_missing`、
  `analysis_adjustment_unknown`、`analysis_calendar_mismatch`、`analysis_run_not_found`、
  `analysis_run_binding_mismatch`、`analysis_method_version_mismatch`、`analysis_metric_binding_invalid`、
  `analysis_metric_undefined`、`analysis_artifact_revision_conflict`、`analysis_simulation_insufficient_data`、
  `analysis_simulation_overclaim`、`analysis_event_insufficient_data`、`analysis_event_overclaim`、
  `analysis_queue_timeout`。

### Migration

- **升级后 7 天内的旧分析快照只读**：旧版本创建的快照（无 `schema_version`）仍可加载回看，但不能再运行或提交新结论；
  需要时用新版本重建快照后重跑。V1 结论产物只读可加载，不再参与 revision 系列。
- 回滚开关 `CG_ANALYSIS_V2=0`（只给支持/运维，不写入设置卡）：关闭后新快照按 V1 形状写，既有 V2 文件保留可读。
- 工具面变化需要**重建并重启 dsh 进程**：`run_analysis` 回执新增 `simulation` / `event_study` / `sensitivity`，
  `submit_analysis` 新增 `simulation_run_ref` / `event_study_run_ref` 参数，`credential.event_sample_size` 开始有值。

### Notes

- 回归：`npm test` **2015 pass / 0 fail**；`npm run check:dsh` 40/40；`npm run smoke:boot` 通过。
- 真实 DSH 会话验收（前视事件研究 / 涨跌停停牌模拟 / 多事件 CAR）通过；离线最终答复审计脚本
  `npm run audit:answers` 只报告无来源数字率，不作发版门禁。
- 版本：根包 + 四个随包嵌套包 + `LOCAL_FETCH_CLIENT_VERSION` / `WIND_CLIENT_VERSION` 同步 2.32.0。

## [2.31.8] - 2026-11-28

修复全量契约巡检新暴露的腾讯分笔时间回退与盘中成交额误核对。

### Fixed

- `tencent_ticks` 以 `seq` 为权威顺序，容忍上游单笔时间戳向后修正；序号回退仍响亮失败。
- 成交额核对只在行情快照日期为上海当天且已收盘时执行，避免把上一交易日快照与当日/上一交易日分笔
  错配比较；收盘后的真实缺量仍会失败。

### Notes

- 真实腾讯分笔复测：4,729 行、`missing_seq=0`，通过。
- 回归：`npm test` **1921 pass / 0 fail**。
- 版本：根包 + 四个随包嵌套包 + `LOCAL_FETCH_CLIENT_VERSION` / `WIND_CLIENT_VERSION` 同步 2.31.8。

## [2.31.7] - 2026-11-28

修复 GitHub Actions 全量契约巡检暴露的 5 条 Fuyao 契约不一致，并把腾讯已解析结构错误纳入 `GUARD`。

### Fixed

- Fuyao 行 schema 与生产 guard 对齐：required 字段仍必填，但显式 `null` 合法；`json?` 不再生成
  `oneOf: [{}, {type:'null'}]`，避免 null 命中两个分支。
- `dragon_tiger.thscode`、`fund_asset_allocation.report_date_ms`、`fund_top_holders.holder_id`
  的上游真实 null 值不再被误报；描述明确可转债、缺失报告日和持有人 ID 的识别方式。
- `fund_diagnostics` 的 JSON 字段描述改为可为对象、数组或 null，与真实报文一致。
- `tencent_invalid_response` 归 `GUARD`，不再埋进 `TRANSPORT`。

### Notes

- 真实 Fuyao 报文复测：上述 5 条 `validateOutput` 与 `output_schema` 均为通过。
- 回归：`npm test` **1920 pass / 0 fail**。
- 版本：根包 + 四个随包嵌套包 + `LOCAL_FETCH_CLIENT_VERSION` / `WIND_CLIENT_VERSION` 同步 2.31.7。

## [2.31.6] - 2026-11-28

数据契约巡检加固：修复巡检假绿、SEC 日索引解析与路径、FINRA 多票结算日发现，并补齐 11 条新增能力的
输出护栏与真实 SEC fixture。SEC 五条仍保持巡检 shadow，等待可访问 SEC 的出口完成实时 idx 复核后转正。

### Fixed

- 契约巡检同时校验生产 `validateOutput` 与 `output_schema`；required、额外字段、类型、nullable 与非有限数
  不再漏报，已解析的上游结构错误统一归 `GUARD`，不再埋进 `TRANSPORT`。
- `sec_daily_filings` 使用 SEC 官方 `QTR{季}` 目录，支持跨两行的定宽表头，并接受 `YYYYMMDD` / `YYYY-MM-DD`
  申报日；真实 2018 idx 摘录已写入回归 fixture。
- SEC 五条巡检样本补 `minRows` 与关键 identity；ticker、submissions、全文检索和 frames fixture 使用真实
  报文摘录，补齐 instant / duration 两个分支。
- `finra_short_interest` 自动发现结算日时按全部 symbols 判定，不再因首票缺数误退到旧结算日。
- Treasury 1830 天区间上限在参数层执行；11 条新增能力的 `validateOutput` 完整执行各自 output schema。
- 契约巡检清单与设计文档解除 Git 忽略，CI checkout 可以读取转正 SOP 与证据。

### Notes

- `sec_filings` 明确保持 recent-only；更早历史在 `filings.files`，本能力不自动合并。
- 回归：`npm test` **1919 pass / 0 fail**；双出口复跑 6 条 active 均至少一个出口 PASS，SEC 直连仍 403。
- 版本：根包 + 四个随包嵌套包 + `LOCAL_FETCH_CLIENT_VERSION` / `WIND_CLIENT_VERSION` 同步 2.31.6。

## [2.31.5] - 2026-11-27

数据面扩容：新增 11 条 `data_collector` 能力（162 → 173），覆盖港美股财务、美债与 NY Fed 利率、
SEC 披露与 XBRL 横截面、FINRA 做空。每批都同步了 capability 目录、契约巡检条目、normalize 样例、
能力计数与生成文档；`npm test` 1913 通过。

### Added

- **`eastmoney_offshore_statements`**：美股/港股三表长表（一行一个科目），`periods` 取最近 N 个报告期，
  `period_type` 区分单季/累计/时点；币种逐行取上游字段（不按上市地推断），跨页按 `REPORT_DATE` 证明完整。
- **`eastmoney_offshore_indicators`**：美股/港股关键指标，按市场显式映射净利/EPS 同比字段，
  比率列逐列核验单位（百分数原值 vs 比例），两市场口径不一致的列整列丢弃。
- **`us_treasury_yield_curve`**：美国财政部每日国债收益率曲线，按年文件 800ms 错开并发拼接，
  缺列输出 null；收益率是百分数原值，日期是美东业务日。
- **`nyfed_reference_rates`**：纽约联储 SOFR/TGCR/BGCR/EFFR/OBFR，区间用 `search.json`，
  周末空区间返回成功空数组；`volumeInBillions` 单位为十亿美元。
- **`sec_ticker_cik` / `sec_filings` / `sec_daily_filings` / `sec_fulltext_search`**：SEC EDGAR 的
  ticker↔CIK、submissions 申报列表、日索引与全文检索；CIK 统一 10 位补零，`acceptance_datetime` 是 UTC。
- **`sec_market_frame`**：XBRL frames 全市场横截面（`tag`/`unit`/`period`），instant 与 duration 口径分开，
  一次返回全部行、不静默截断。
- **`finra_short_volume` / `finra_short_interest`**：FINRA 做空成交量（文件末尾行数校验、小数成交量）与
  双周做空余额（settlementDate 分区、204 合法空、最近结算日自动发现）。
- 新增 `test/sec-source.test.mjs`、`test/us-official-source.test.mjs`，以及东财港美股财务的 fixture 回归。

### Notes

- SEC 五条能力的巡检先挂 `shadow`：本机出口被 Akamai 限流（403），真报文形状已用宿主出口核对，
  待 CI/其它出口可打后转 active（revisit 2026-12-05）。
- BLS / DOL 与 Form 4 / 13F 暂缓：本机出口 403、取不到真实 XML 样本，待能访问的出口补齐。

## [2.31.4] - 2026-11-25

高级分析师 §9.3 的 P1 分析模块全部落地：新增 8 颗受控模块，静态 registry 从 4 颗扩到 12 颗，
输入形状从「三表 / 序列 / 参数」扩到五类（三表勾稽、两期利润表、OHLC 日 K、peers 横截面、
组合权重+窗口）。每颗都带手算 golden fixtures、失败路径与单测；缺数据写缺口、不填默认值，
不评级、不给目标价。

### Added

- **`statement_integrity 1.0.0`**：资产负债恒等式、经营/投资/筹资现金流对账、留存收益滚动；差异与
  容差写进结果（默认 0.1%），差异是发现不是缺口；缺 `retained_earnings` / `dividends_paid` 时只报缺口。
- **`kline_quality 1.0.0`**：OHLC 日 K 清洗；非正价格、high/low 关系、重复日期逐行拒绝并计数，
  跳变只标 suspect（默认 50%）、不删除，缺失成交量不当 0；输出清洗序列与完整拒绝清单。
- **`valuation_sensitivity 1.0.0`**：显式 FCF + WACC（或 CAPM 推导）+ 终值增长，算 EV → 股权 → 每股
  模型值与 WACC×g 二维网格；`wacc ≤ g` 的格点写 null + 缺口；摘要明确「不是目标价、不是预测」。
- **`comps_valuation 1.0.0`**：peers 横截面算 P/E、P/B、P/S、EV/EBITDA 中位数与有效样本数，可选
  subject 相对溢价；亏损公司 P/E 退出样本并单独计数。
- **`earnings_bridge 1.0.0`**：两期净利润差额拆成收入/净利率/交互与税前/税率/交互两组恒等式，
  三项效应必须加回原差额。
- **`technical_indicators 1.0.0`**：SMA / EMA / RSI / MACD / 布林带 / ATR 最新值与交叉状态；
  窗口不完整只报缺口，不缩短窗口。
- **`simple_backtest 1.0.0`**：`sma_cross` / `price_above_sma` 样本内回测，t+1 收盘成交、单边手续费、
  净值曲线/交易记录/回撤；参数由调用方给定，不做寻优。
- **`portfolio_stress 1.0.0`**：给定权重与历史窗口，组合收益、逐持仓贡献、HHI 与最大权重；
  窗口越界写缺口、不借日期。
- 每颗模块都带 `module.json` + `module.py` + `fixtures/`（正常/边界/失败，**手算** golden，独立
  `.npmignore` 排除出发布包）+ `LICENSE` + `test/analysis-*.test.mjs`；跑 Python 的用例都带
  `runtimeReady()` 守卫（CI 无私有运行时则 skip）。

### Changed

- 静态 registry 12 颗；`list_analysis_modules` / `describe_analysis_module` 直接可见，不需要文档同步。
- `capital-analysis-evidence` §6 改成 12 颗模块的输入契约；`capital-senior-analysis` §5 按输入形状挑模块。
- README「高级分析师」快速了解改成 11 颗模块的「输入 / 模块 / 能回答什么」表；插件页中英文索引与
  `docs/agent-roles.md` 同步。

### Notes

- 回归：`npm test` **1898 pass / 0 fail**；CI 形态（空 `DSH_HOME`）**1801 pass / 97 skip / 0 fail**；
  `npm run smoke:boot` 五颗角色 preset `broken: null`；`npm run check:dsh` 40/40。
- 版本：根包 + 四个随包嵌套包（chart-ui / config / watchlist / automation）+
  `LOCAL_FETCH_CLIENT_VERSION` / `WIND_CLIENT_VERSION` 同步 2.31.4。
- 剩余：§9.4 暂不做；P1 清单已清空，后续按需补模块与数据面。

## [2.31.3] - 2026-11-25

高级分析师 Phase 6 收口：7 案真实会话评测、成本观测工具、D1 可编辑脚本重评估，以及评测暴露的路由与
锚点修复。senior analyst 的 P0–P6 至此全部完成；后续只按需补 P1 模块与数据面。

### Added

- **评测集 `docs/design/senior-analyst-eval.md`**：7 个固定题面逐字落库、七项检查表、首轮 7 案
  pass/fail/blocked 与 after 复测记录；D8 口径（人工逐案判、不做百分比阈值、不得用投资收益证明质量）。
- **成本观测工具**：`scripts/analysis-eval-metrics.mjs` + `scripts/lib/session-metrics.mjs` 读宿主会话
  事件，按会话汇总时长 / 轮数 / 工具调用 / 工具错误 / input-output-cache tokens；10 场真实会话的基线
  写进评测文档（只作趋势记录）。
- 回归：`test/session-metrics.test.mjs`（宿主没记 usage 时不给 0、空 workspace 可见 skip）、
  `test/analysis-validation.test.mjs` 的千分位与指数简称用例。

### Changed

- **判断类硬路由**：主 persona 把"复核 / 评估 / 对比 / 趋势 / 影响 / 风险特征 / 估值 / 情景结论"
  写成必须派 `senior_analyst`；junior 的数值只是输入，禁止 lead 据此写结论或自己下判断；
  `capital-orchestration` 路由表同步。修复首轮评测 4/5 案不派 senior 的问题。
- **最终答复模板**：主 persona 的"观察 / 验证 / 防守选项"改为"观察 / 验证 / 应对边界（不得给买卖、
  仓位或目标价建议）"，修掉评测里"降仓位 / 换资产"式建议。
- **D1 结论**：继续固定模块路线——三条前置只有 ①成立（真实会话端到端验收），②无容器或"可信本机
  执行"授权，③ bad case 归因是缺模块 / 数据与路由，不是"模块 + 参数"表达力不足；证据写进评测文档 §5。

### Fixed

- **千分位金额被拆成多个无锚点 token**：`30,000,515,859.60` 旧 tokenizer 拆成 30/000/515/859.60，
  真实会话被拒两次；现在数字 token 与单位常数都认千分位。
- **指数简称里的数字被当成待溯源量**："沪深300"的 300 会被判无锚点；现在沪深300 / 中证500 / 科创50
  一类简称进豁免集。
- **路由缺陷（评测发现）**：首轮 5 个判断类 case 只有 1 个派 senior、4 个由 lead 自写结论；修复后
  after 复测 3/3 派 senior 且 artifact 落盘（period 的 v2 还是 completed / pass）。

### Notes

- 版本：根包 + 四个随包嵌套包（chart-ui / config / watchlist / automation）+
  `LOCAL_FETCH_CLIENT_VERSION` / `WIND_CLIENT_VERSION` 同步 2.31.3。
- 回归：`npm test` **1812 pass / 0 fail**；`smoke:boot` 五颗角色 preset 全 `broken: null`、族行 23/23；
  `check:dsh` 40/40。
- 评测基线：10 场真实会话、约 80 分钟 wall time；单场 root + 3–5 子 Agent、80–218 颗工具、8–48 万
  input tokens、8–34 min。换模型 / 宿主 / 模块后按 3 案抽样复测即可，不必全跑。
- 剩余（不在本版）：P1 的 `valuation_sensitivity` 等模块、美股报表与事件数据能力，按需补；
  不重启可编辑 `analysis.py` + shell（D1 不变）。

## [2.31.2] - 2026-11-25

高级分析师 Phase 5：补上 `returns_risk`（序列形状）与 `scenario_sensitivity`（假设网格形状）两颗分析模块。
至此模块协议的三种输入形状（三表横截面 / 价格序列 / 参数网格）各有一颗经审查的模块与手算 golden，
senior 的「取数 → 质检 → 分析 → 结论」不再只能回答财务质量一类问题。

### Added

- **`returns_risk 1.0.0`**：吃一份时间列 + 正价格序列 Dataset（可选第二份做基准），输出区间 / 年化收益、
  年化波动、最大回撤、夏普 / 索提诺 / Calmar、历史 VaR / CVaR，有基准才有 beta / 相关；坏行跳过并写
  `data_gaps`，重复日期、混用时间格式、找不到时间 / 价格列在启动前响亮失败，有效观测 < 3 个直接
  `blocked`；样本 < 30 个收益只作方向性参考并写进 limitations。`risk_metrics.json` 保留逐日收盘与收益，
  每个指标都能从这组输入复算。
- **`scenario_sensitivity 1.0.0`**（params-only，`capabilities: []`）：调用方给显式恒等式
  （`product` = Π factor^exponent / `sum` = Σ factor×exponent）+ 因子基准 + `oat` / `full` 网格 + 具名情景，
  输出基准、情景表、格点表与 `inherited` 假设追踪；负基准小数指数、未声明因子、空网格 / 空情景在启动前
  拒；基准为 0 时变化率给 null + 缺口，不写 0 冒充百分比。网格区间不是置信区间，摘要写明"不是预测"。
- 三颗模块的 fixtures / golden / provenance 齐全；新增模块的 `LICENSE` 随包、`fixtures/` 由 `.npmignore`
  排除（打包测试按 registry 自动覆盖）。

### Changed

- `list_analysis_modules` / `describe_analysis_module` 的真实模块清单从 1 颗扩到 3 颗：`financial_quality`
  （横截面）→ `returns_risk`（序列）→ `scenario_sensitivity`（假设网格）。`capital-analysis-evidence` §6
  改成三颗模块的输入契约，`capital-senior-analysis` §5 加"按输入形状选模块"，`docs/dev/senior-analysis.md`
  的模块清单同步。

### Notes

- 版本：根包 + 四个随包嵌套包（chart-ui / config / watchlist / automation）+
  `LOCAL_FETCH_CLIENT_VERSION` / `WIND_CLIENT_VERSION` 同步 2.31.2。
- 回归：`npm test` **1808 pass / 0 fail**（新增 `returns_risk` 8 例、`scenario_sensitivity` 8 例：手算 golden、
  坏行 / 重复日期 / 极端参数等失败路径，全部走真实 worker 端到端），`smoke:boot` 五颗角色 preset 全
  `broken: null`、族行 23/23，`check:dsh` 40/40。
- 本轮能力验证是模块协议 golden + 真实 worker，不是整条真机会话；Phase 6 的评测集会覆盖真实问答。

## [2.31.1] - 2026-11-25

高级分析师的协作层收尾：子 Agent 按邻接表直连（P4），同时修掉真实会话暴露的三处问题——跨 Agent 读 profile
的会话范围写错、20k 产物预算让综合多期报告反复删减重提、以及锚点校验把证券代码与四舍五入后的数字当成
无来源。本轮不新增分析模块；P5（模块扩展）与 P6（加固与评估）继续在 2.31.x 补丁里完成。

### Added

- **子 Agent 直连邻接表**（设计 §5.2）：主 Agent → 直系子 Agent；data-collector → data-junior / senior-analyst；
  data-junior 与 web-retriever → senior-analyst；senior-analyst → data-junior（只请求"用已有 Dataset/profile
  补计算"，新数据 / 新检索仍经主 Agent）与 lead；visualization-specialist 仍不发消息。目标按固定树内名匹配，
  表外目标逐角色给具名拒语；`list_agents` / `interrupt_agent` 仍只归主 Agent。直连是路由纪律，不是安全边界。
- **补计算往返预算 3 次**（设计 §5.6-2）：senior 第 4 次向 peer 发请求在发送侧被拒；`submit_analysis` 再按
  `task_id` 核对 `peer_exchanges[]`，超 3 条抛 `analysis_peer_budget_exhausted`；有未回执项不能写 `completed`。
- **`waiting_peer` 收尾状态**：等补计算回执 ≠ 完成，只有主 Agent 收到最终回执才算完；状态词汇、对账表
  （`capital-orchestration` §4/§6.1/§7）与四册消息章节同步。

### Changed

- **分析产物预算 20000 → 30000 字符**：综合多期产物实测落在 20–21.7k，20k 上限让 senior 反复删减重提
  （真实会话 7 连拒、其中 6 次是体积）；单段上限不变（headline 300 / thesis 1200 / statement 600 /
  每侧 claims 20 / scenarios 8）。
- **数字锚点按显示精度匹配**：`1.23` 可命中 `1.2345`、`4.44%` 命中 `4.4444%`、整数百分比 `18%` 命中
  `18.04%`（无小数的整数本身不按小数位放宽）；六位证券代码（`600519` / `000858` / `920000`）与 ≤20 的
  结构性计数（`5 条` / `0 次`）进豁免集；同一字段里重复的未命中数字去重。真正无锚点的数字仍硬拒。
- **协议文案同步**：`capital-senior-analysis` / `capital-analysis-validation` / `capital-orchestration`
  的消息、预算与锚点口径更新；`docs/dev/senior-analysis.md` 记录直连邻接表、往返预算与收尾四条。

### Fixed

- **兄弟 Agent 永远读不到对方的 profile**：`ProfileRef.session_id` 写入的是产出者 session id，而 `readProfile`
  按 `sessionScopeFor(session)` 比较，跨 Agent（如 senior 读 junior 的 profile）必然 `dataset_session_mismatch`。
  改为写会话范围，并补跨兄弟 profile 读取回归。
- **peer-only 子 Agent 的唤醒噪声**：只跟 peer 通信、没向根投递 relay 的子 Agent 可能在收尾多唤醒一个空轮。
  首版按噪声接受（不丢数据），行为写进 `settled-wake` 回归与 `docs/dev/chart-delivery-events.md`。

### Notes

- 升级无需迁移：本补丁不破坏工具 / 配置 / 会话契约；直连目标按树内名匹配，已有会话继续可用。
- 路由纠偏（估值 / 收益风险 / 事件不派 senior）与"不输出买卖建议"护栏加固排在 P5 之后整体处理（真实会话
  证据见设计文档 §17 Phase 4 实测）。
- 版本：根包 + 四个随包嵌套包（chart-ui / config / watchlist / automation）+
  `LOCAL_FETCH_CLIENT_VERSION` / `WIND_CLIENT_VERSION` 同步 2.31.1。
- 回归：`npm test` **1792 pass / 0 fail**（直连邻接表逐边正反、peer 预算、跨兄弟 profile、锚点放宽与
  30000 体积各有用例），`smoke:boot` 五个角色 preset 全 `broken: null`、族行 23/23，`check:dsh` 40/40。
- 依据：2026-11-25 真实 web profile 会话三场（轻量 FY2024 / 五年期复核 / 估值边界）——能力结论与两处失败
  记录在 `docs/design/senior-analyst-development-design.md` §17 Phase 4 实测。

## [2.31.0] - 2026-11-24

高级分析师（`senior_analyst`）上线：补上「取数 → 质检 → 分析 → 结论」的最后一段——新增一个根直系叶子角色、
一族六颗分析工具、一个受控 Python 分析模块与四册协议。分析在宿主的受控模块里跑，模型只给 `module_id` 与
`params`，不提交脚本、不读原始 rows；产物是结构化 `AnalysisArtifact`，宿主逐条校验数字锚点、引用与失效条件
后才落盘。本轮**不开子 Agent 直连**：高级分析师的一切消息仍经主 Agent 中继，直连是下一版的事。

### Added

- **新内部角色「高级分析师」**（语义键 `senior_analyst` / 树内名 `senior-analyst` / preset id 仍
  `capital-data-analyst`）：自动模式按需委派（`subagent_senior_analyst`），不进新会话选择器；只挂分析族行 +
  time + skill + send_message，没有取数 / 检索 / shell / PTC / 出图 / 子 Agent 入口，`interrupt_agent` /
  `list_agents` / `wait_agent` 逐名 deny。卡片描述与主 persona 路由同步（单点事实问题不派它）。
- **`tools/analysis` 六颗工具**：`create_analysis_snapshot`（冻结输入版本，返回 `analysis_id` 与 `input_fingerprint`）、
  `read_profile`（有界 profile 事实，不给行）、`list_analysis_modules` / `describe_analysis_module`（静态 registry 的
  契约查询）、`run_analysis`（同快照同指纹复用，不重复起进程）、`submit_analysis`（分级校验后落盘）。
  授权一律走 `src/tool-exec.ts` 的同一道 `authorizedSession`，没有第二份判据。
- **首个受控分析模块 `financial_quality 1.0.0`**：吃三份 Dataset（利润表 / 资产负债表 / 现金流量表），按列签名识别、
  按 `period_end_ms`（缺则 `period`）对齐同一报告期，不要求预拼宽表；输出 17 项比率 + 5 项环比（毛利率、营业利润率、
  净利率、ROE、ROA、资产周转、权益乘数、现金转换、经营现金流利润率、FCF、资产负债率、产权比率、利息保障倍数、
  流动 / 速动比率、应收账款天数等）。缺报表、缺列、分母无经济含义一律写 `data_gaps`，**指标缺席而不是写 0**；
  缺整张利润表 `status=blocked`，其余有缺口最多 `partial`。每个指标的公式与输入值写进 `outputs/<name>.json`，
  可逐项复算。来源 FinanceSkills（MIT，固定 commit），模块自带 `LICENSE` 与 provenance，进第三方清单。
- **分析产物布局** `capital-analysis/runs/<analysis_id>/`（snapshot / run / artifact + 宿主授权输入副本 +
  模块 request/result/outputs/logs）；保留期 `min(创建 + 7d, 最早输入保留期)`，到期是逻辑失效，**不删文件**。
- **四册内置协议**：`capital-senior-analysis`（总流程与失败处置）、`capital-analysis-evidence`（快照、缺口分类、
  补数请求）、`capital-analysis-synthesis`（claims / 反证 / 冲突 / 情景 / 失效条件）、`capital-analysis-validation`
  （数字锚点、引用、Tier 分级、体积预算）。每册都被 senior persona 的一条 duty 点名，正文 3.6–4.0 KB（剪枝阈值内）。
- **`capital:data-contract` 角色变体**：高级分析师拿到的是快照口径——输入由 `AnalysisSnapshot` 给出，缺数据经
  主 Agent 发 `analysis_data_request`；不再套"委派 data_collector / web_retriever"那段。
- 研发文档：`docs/dev/senior-analysis.md`（§1.9：边界、工具面、直连目标、产物布局、模块协议、校验分级）、
  `docs/design/senior-analyst-development-design.md`（取代 `data-analyst-architecture.md`）、`docs/agent-roles.md`、
  `AGENTS.md` §0 索引、preset README、根 README 角色叙事。

### Changed

- **`data_analyst` 对外语义全部改为 `senior_analyst`**：卡片名「高级分析师」、精选方法角色键、skill 正文、
  manifest `roles`；`config.id` 仍 `capital-data-analyst`（写进历史会话身份，改名会让旧会话恢复失败）。
  旧键 `data_analyst` 只保留为精选方法的兼容别名。
- **`ROLE_TOOL_SURFACES`**：analyst 面从"预留"转正；新增 `ANALYST_DENIED_TOOLS = ['wait_agent']`，只加在
  analyst 上——`data_junior` 有出图子 Agent，它的 barrier 仍需要 `wait_agent`。
- **存储统计**：`capital-analysis/runs` 计入设置卡片「存储 → 分析结果 → 分析产物」，但**没有删除入口**——
  「清除数据缓存」仍只作用于 `capital-data`；分析产物靠逻辑过期，审计要能一直读到 `artifact.json` / `run.json`。
- **打包边界**：分析模块的 `fixtures/` 不进发布包（`fixtures/.npmignore`），`module.json` / entrypoint / `LICENSE`
  逐个进包，断言按 registry 驱动（新增模块自动纳入）。
- **Python 运行时**：`worker.py` 增加 `analysis` 子命令（只导入 registry 白名单里的模块，模型侧不能提交脚本）；
  取消升级为 SIGTERM → 5 秒 → SIGKILL；分析子进程的 HOME / TMPDIR 落系统临时目录（缓存目录可能只读）。

### Fixed

- **工具 schema 越出宿主强制子集，会让整族行在 boot 期失效**：分析族 schema 最初用了 `anyOf` / `maxItems` /
  `maxLength`，而 `dsh-tools` 只接受 `type` / `oneOf` / `properties` / `required` / `additionalProperties` / `items` /
  `enum` / `const` + 注解。表现不是测试红，而是角色 preset 在真实 boot 里 `broken`、六颗工具整族不存在（禁用期
  从不激活，所以一直假绿）。已改 `oneOf`、把条数 / 长度预算移进 `validateArtifact` 的代码检查，并加"逐定义扫关键字"回归。
- **报告期标签取错列**：fuyao A 股三表的 `period` 列实测是常量 `annual`，模块曾把它当报告期标签，导致所有报告期
  同名、`period` 参数完全不可用（真实会话里连试 11 种写法全被拒）。现在标签取报告期键（`period_end_ms` → 日期），
  `period` 参数另认 `fiscal_year` / `2024-FY` / `2024-12-30`；报错会列出可选报告期。新增真实形状 fixture 与回归。
- **运行时缺失时错误码被降级**：缺 base pack 报的是 `data-runtime-not-ready`，但没映射到
  `analysis_runtime_not_ready`，外泄成 `analysis_output_invalid`；已修并加回归。
- **模块结果缺假设 / 方法日志不再放行**：`assumptions` / `methodology_log` 必须非空（缺了不可复算）。
- **`submit_analysis` 先过 artifact schema**：未知字段、每侧 claims > 20、场景 > 8 都算 schema 不符（Tier 1），
  再做语义分级与体积检查。

### Notes

- **需要安装分析环境**：高级分析师的分析在私有 Python 运行时里跑（插件设置 → 分析环境 → 安装 base pack）。
  未安装时 `run_analysis` 返回 `analysis_runtime_not_ready` 并给安装提示，不影响取数 / 质检 / 检索 / 出图。
- **高级分析师是内部角色**：与 data-junior / 绘图专员一样不进新会话选择器；单独打开时也读不到别的会话的数据。
- **本轮不开直连**：所有消息仍经主 Agent 中继（含 `analysis_data_request` 与补计算请求）；直连邻接表与收尾判据
  （`peer_exchanges` / 往返预算 / `waiting_peer`）留到下一版。
- 精选方法：高级分析师暂与 data-junior 共用同一方法集（拆分留待评测后决定）；旧键 `data_analyst` 的配置继续生效。
- 升级后重启 dsh 进程（`lib/` 已重建）；无数据 / 配置 / 会话迁移。
- 版本：根包 + 四个随包嵌套包（chart-ui / config / watchlist / automation）+
  `LOCAL_FETCH_CLIENT_VERSION` / `WIND_CLIENT_VERSION` 同步 2.31.0。
- 回归：`npm test` **1783 pass / 0 fail**（新增 44 条分析族用例：schema / 快照 / 真实解释器端到端 / fixtures golden /
  失败路径 / 全链路 artifact 落盘），`smoke:boot` 五颗角色 preset 全 `broken: null`、`problems: []`，
  `check:dsh` 40/40；另用真实 web profile 会话跑通 600519.SH 财务质量全链路（取数 → profile → senior →
  `financial_quality` → artifact → 主 Agent 最终答复），实机两处发现已在上文 Fixed 里。

## [2.30.1] - 2026-11-23

修三条实机验收发现的口径可见性问题：envelope 根级字段现在能随 DatasetRef 与读面出来，同花顺涨停揭秘补交易日列，腾讯前复权日线的盘后滞后写进契约。数据能力本身无失败，本轮只补「看得见」。

### Fixed

- **envelope 根级字段对消费者不可见**：`eastmoney_limit_up_pool` / `_break` / `_down` / `yesterday_limit_up_pool` / `price_anomaly_*` / `stock_hot_concepts` 这类能力的响应把 `trade_date`、`server_latest_trade_date`、`requested_date_clamped`、`available`、`note`、`upstream_total`、`calculated_at` 放在根级，`raw.json` 里有值，但 `request_data` 回执与 `describe_dataset` / `inspect_dataset` 都拿不到——日期钳制护栏与快照计算时间等于对使用者不存在。现在 **DatasetRef 与读面新增 `envelope`**：只带根级标量（以及一层扁平对象，如上游 `pagination`），行数组与嵌套结构一律不带；总长 ≤ 4KB、长文本按 512 字符截断、非有限数丢弃；数组型 Dataset 没有该字段。升级前落盘的 Dataset 在读面会从 `raw.json` 现算，7 天保留期内旧数据同样能核对口径。`request_data` / `inspect_dataset` / `describe_dataset` 的 `output.schema` 与 description 同步。
- **`ths_limit_up_detail` 行内补 `trade_date`**：此前行内没有任何日期列，问「今天涨停股」只能靠 `captured_at` 推断业务日。现在每行带交易日（上游 `data.date`，省略 `date` 参数时也给出上游最近交易日），时间轴（`time_coverage`）自动识别该列，`resolve_data_time_range` 的提示同步；行 schema、`validateOutput` 护栏与 description 一并更新。

### Changed

- **`tencent_kline` 描述补「前复权盘后滞后」**：实测 2026-11-23 17:35，600519 的 `qfqday` 只到 11-20、同票 `adjust:"none"` 已有 11-23，而 688981 正常返回当日。要当日收盘价请用 `adjust:"none"` 或 `tencent_quote` 快照；少一根是上游复权序列尚未回填，不是数据损坏。代码行为不变，只补契约提示。

### Notes

- 修复依据：2026-11-23 实机验收——11 个真实「自动模式」session（3 条私有 Python 通道必测 + 8 条抽检）全部通过，测试树内 39 次 `request_data` 零失败；三条发现与证据记录见 `docs/design/a-stock-data-upstream-review-2026-11.md` §9.5。
- 回归：`npm test` **1735 pass / 0 fail**（新增 `test/data-collector-store.test.mjs` 4 例 envelope、`test/describe-dataset.test.mjs` 1 例读面；THS 行断言随列更新）。
- 版本：根包与四个随包嵌套包（chart-ui / config / watchlist / automation）+ `LOCAL_FETCH_CLIENT_VERSION` / `WIND_CLIENT_VERSION` 同步 2.30.1；无配置、数据或会话迁移。
- 升级后需重启 dsh 进程（`lib/` 已重建）。

## [2.30.0] - 2026-11-22

数据能力扩容：按上游 `a-stock-data` v3.10.4 的 15 层 87 端点复核补齐 **27 条能力**（135 → 162），并修两条口径缺陷。新增 ETF 期权、A50 期指、东财打板四池与日内异动、个股概念命中、同花顺热榜 / 涨停揭秘、沪深 ETF 份额、回购定盘、中证指数估值，以及一条受控的私有 Python 数据通道（BaoStock + 人民银行社融）。全部新能力都有真报文验收、巡检条目与回归。

### Added

- **新浪公开 HTTP（4 条，零 key）**：`sina_etf_option_contracts` / `sina_etf_option_tquote` / `sina_etf_option_greeks`（ETF 期权合约清单、T 型报价、希腊字母与 IV；GBK + Referer；希腊字母 `raw[1:4]` 三个空串必须跳过）与 `sina_a50_futures`（富时中国 A50 连续报价，时间轴与单位按实测写清；不含 CME 期货）。
- **交易所与货币网官方（3 条，零 key）**：`sse_etf_shares`（上交所 ETF 份额按日归档，可查历史）、`szse_etf_shares`（深交所仅最新一天）、`chinamoney_repo_fixing`（银行间回购定盘 FR / FDR，`%` 原值、FDR 早期为 null）。
- **中证指数（1 条）**：`csindex_index_valuation`（官网 JSON 的 PE(TTM) 日序列，全历史）；官网 JSON 不含 PB / 静态 PE / 股息率，description 已明确声明。
- **东方财富（14 条）**：个股基本面 `eastmoney_security_profile`、`eastmoney_st_stock_list`、事件包（机构调研 / 增减持 / 回购 / 质押 / 新股）、东财口径打板四池（涨停 / 炸板 / 跌停 / 昨日涨停，含炸板次数、末封板时间、行业、振幅 / 涨速、封单资金、连续跌停天数、开板次数）、`eastmoney_price_anomaly_list` / `_count`（严重异常波动明细与按标的聚合）、`eastmoney_stock_hot_concepts`（个股动态概念命中热度）。
- **同花顺网页直连（2 条，新家族，零 key）**：`ths_hot_list`（热榜 100 行，补 Fuyao 没有的概念标签 / 人气标签）、`ths_limit_up_detail`（涨停揭秘：板型 / 封板成功率 / 是否回封；与 Fuyao 涨停池 28/28 对账，差额全为 ST）。
- **私有 Python 数据通道（3 条）**：`baostock_valuation_history`（PE/PB/PS/PCF + 换手率 + 停牌 + 逐日 ST）、`baostock_stock_basic`（上市日 / 退市日 / 状态）、`pbc_social_financing`（社融增量 12 列，亿元）。运行时新增 `runDataScript()`：固定脚本白名单 + 独立 run dir + 结果回 TS 逐字段校验后才落 Dataset；vendored 纯 Python 包（BaoStock BSD / openpyxl MIT / et_xmlfile MIT，约 1.8MB，LICENSE 随包，`THIRD_PARTY_NOTICES.md` 已登记）。
- **Fuyao 补列**：`limit_up_pool.open_times`（炸板次数）、`limit_break_pool.first_seal_time` / `last_seal_time`（上游一直在返回、此前未声明）。四条池子与热榜的 description 互相点名缺列的替代能力，并写明两家口径不可混算。

### Fixed

- **`tencent_kline` 成交量单位**：科创板（688 / 689）是**股**、其余（含 588 ETF 与指数）是**手**——此前 description 一律写「手」，按手换算科创板会差 100 倍。现在每行带 `volume_unit`（`share` / `lot`），日线、分钟线、复权与否同一规则。
- **`sina_reports` 假空页**：上游 1 秒内连打第二次起返回 HTTP 200 的假「没有找到相关内容」，与「确实没有研报」字节同形；现在所有请求走进程级 ≥6 秒节流链，空页按同一间隔重试一次，只有重试仍空才当「确实没有研报」，note 会写明已重试。

### Changed

- 能力总数 **135 → 162**；目录主题 **9 → 10**（新增 `options`）。
- 巡检注册表新增 4 个家族：`sina` / `official` / `csindex` / `ths`；私有 Python 3 条标记 `excluded`（CI 不安装私有运行时，需本地手跑）。
- `docs/data-collector-capabilities.md`、`docs/agent-roles.md` 与 README 的计数同步；复核结论与两轮落地记录见 `docs/design/a-stock-data-upstream-review-2026-11.md`（§8 / §9）。

### Migration

- 无破坏性变更：既有工具、能力名、参数与 Dataset 契约不变，新增能力均为增量。
- 私有 Python 那 3 条是**可选**能力：需在「插件设置 → 分析环境」安装 base pack（约 60MB/平台）。未安装时调用会明确报 `data-runtime-not-ready`，不影响其它能力。
- 升级后需重启 dsh 进程（`lib/` 已重建）。

### Notes

- 回归：`npm test` **1728 pass / 0 fail**；`npm run check:dsh` 40/40；`npm run smoke:boot` 预设 `broken=null`；`npm run contract:probe` 真打通过（新浪 3/3、官方 3/3、中证 1/1、同花顺直连 2/2、东财新增 7/7；push2 两条仍按 shadow 挂到 2026-12-20）。
- 版本：根包与四个随包嵌套包（chart-ui / config / watchlist / automation）+ 两个客户端常量（`LOCAL_FETCH_CLIENT_VERSION` / `WIND_CLIENT_VERSION`）同步 2.30.0。
- 口径提醒：东财打板四池只保留约最近 15 个交易日，且会把今天 / 未来日期夹到最近交易日；跌停池 `board_amount` 口径不可靠（禁止当成交额）；同花顺涨停揭秘不含 ST 与北交所；东财人气榜因名称价格依赖 push2 仍未接。
- 明确未做：东财人气榜、筹码分布 CYQ、申万行业历史（源站 TLS / 508）、120 日东财资金流、iwencai、百度 MA、mootdx、北向分钟、央视批量。

## [2.29.0] - 2026-11-20

宿主升级不再按 rc 打断插件：支持窗口从「精确 pin 一个 rc」改成「同一 minor」，跑在未验证宿主上时留一条可见记录（issue #20）。

### Changed

- **支持窗口改成同一 minor**：根 `package.json` 新增 `engines.dsh = ">=0.2.2-rc.5 <0.2.3-0"`——宿主有它时**只认它、忽略 peer**；两个 dsh peer 写同一区间，只为安装期解析。宿主 rc.6 / 0.2.2 正式版这类补丁级更新不再拒载插件；0.2.3 及以上仍然拒载，逼我们适配后再放开。2.28.0 及更早的版本仍按各自的精确 pin 判定。
- **未验证宿主留痕**：`capital-runtime` 行挂载时检测宿主版本（CLI/Web 读入口脚本上方的 `@deepseek-ai/dsh`，其余载体回落到 peer），不等于本版验证基线（`0.2.2-rc.5`）就往 **stderr** 打一条 warn，报 issue 可直接粘贴。检测不到时静默——未知不等于不兼容。（不走 `ctx.logger`：宿主给它的 exporter 只把 warn/error 收进启动诊断，终端里看不见。）
- **闸门进账本**：新增探针 **L40**，钉住 `engines.dsh` 单独决定、`includePrerelease` 生效、窗口外拒载；并用宿主真实的 `evaluatePluginCompatibility` 跑判定表（`0.2.2-rc.5` / `rc.6` / `0.2.2` 放行，`0.2.3-rc.1` / `0.3.0-rc.1` 拒绝），外加两条反向对照：声明 engines 后 peer 不再参与、没有 engines 时 peer 仍然会拦。

### Migration

- 用户侧无动作：0.2.2-rc.5 起（含 rc.6、0.2.2 正式版）继续可用，配置与数据不动。
- 0.2.3 及以后的宿主需要插件发新版放开窗口；在那之前插件页会显示「异常」，这是预期行为（同 minor 之外不做兼容承诺）。

### Notes

- 五个包版本抬到 `2.29.0`；`LOCAL_FETCH_CLIENT_VERSION` 与 `WIND_CLIENT_VERSION` 同步。
- 为什么只放到同一 minor：历史断点（0.1.7 的 settings/preset 换代、0.2.2-rc.1→rc.2 的多 Agent 控制面换代）都在 minor/功能换代上，rc 小步反而多是加法（rc.2→rc.5 对 39 条账本零变化）。放宽后若某个 rc 改了消费面，症状会从「整块拒载」变成「某一功能报错或静默退化」，这是取舍不是纯收益——判据见 `docs/reference/host-upgrade-analysis-0.2.2-rc.2-to-rc.5.md` §4.4。
- 回归：`check:dsh` **40** 条（新增 L40）、`test/host-version.test.mjs` 4 条（窗口一致性、告警语义、两条版本检测路径）。

## [2.28.0] - 2026-11-20

适配 DSH `0.2.2-rc.5`：宿主换了网页搜索的默认提供方、新增一个拒答错误码，本插件的工具、数据契约与会话行为都不变。

### Changed

- **基线抬到 `0.2.2-rc.5`**：两个 dsh peer 精确 pin 到 rc.5，三颗开发依赖与 lockfile 里的 16 颗 `@deepseek-ai/dsh*` 同步；兼容预检对 rc.5 判定无问题。
- **依赖面逐包核对**：rc.5 的 325 颗上游包全部抬版本，其中只有 28 颗有 manifest 之外的变化——两条官方升级指南（rc.3 的拒答错误码、rc.4 的搜索默认提供方）都不消费；其余是新增 `deepseek-chat-import` 官方 bundle、新的 `sidebar.session.action` 座位、工作区选择器重构与构建戳。本仓消费的 host 包除版本号外零 diff，`check:dsh` 39 条对 rc.5 全绿（29 条实测 + 10 条按设计 n/a）。
- **宿主默认搜索变了，Capital 会话不受影响**：rc.4 起 DeepSeek 模型会话的宿主 `web_search` 改走旧版 Messages 搜索（按 token 计费）。本插件自带检索面（AnySearch / Wind / 具名来源 / 本机直连），宿主搜索工具不在 Capital 的 preset 行组合里（`web_fetch` 另在根侧按名 deny，`web_search` 由人设禁用），因此不需要配置 `searchProvider`。
- **拒答错误码更名为 `CONTENT_REFUSED`**：自动化运行记录里的 `turn/end` 错误码跟着上游变，展示层照旧原样透传（不在码上分支），无需迁移。

### Fixed

- **`npm test` 在 DSH 会话里跑会误红 6 条**：`PythonRuntimeManager` 让 `$DSH_HOME` 优先于夹具传的 `dshHome`，而在 DSH 会话里该变量指向真实 `~/.dsh`——六条夹具把 Python 运行时缓存建到了用户目录，然后找不到自己造的文件。测试文件顶部改为清掉继承来的 `DSH_HOME`，夹具回到临时 home；断言一条未动，CI 行为不变。

### Migration

- **先升宿主再更新插件**：`0.2.2-rc.5` 是必需版本（peer 精确 pin），rc.2 上启动会被预检 `disabled`，界面上三个模式一起消失。更新后**重启宿主**——运行中的进程仍是旧版内存镜像。
- 配置、自选股、数据集、图表与历史会话都不迁移；`CONTENT_REFUSED` 只影响新产生的失败记录。

### Notes

- 五个包版本抬到 `2.28.0`；`LOCAL_FETCH_CLIENT_VERSION` 与 `WIND_CLIENT_VERSION` 同步。
- 回归：`check:dsh` 39 条全绿（对 rc.5：29 条实测 + 10 条按设计 n/a）、`npm test` 1598/1598、`smoke:boot` 真启动（预设 `broken=null`、13 行 bundle 组件、20/20 族行、4 颗身份闸门、三条自注册路由的 401/200 围栏、settings 条目、反向对照）。判据见 `docs/reference/host-upgrade-analysis-0.2.2-rc.2-to-rc.5.md`。
- 顺带把 2.22.0 漏入库的 `docs/reference/host-upgrade-analysis-0.2.2-rc.1-to-rc.2.md` 补进 `.gitignore` 白名单（其余升级分析都在库里）。
- 浏览器侧手工点选（配置卡片、自选股面板、图表卡片）留待重启 rc.5 宿主后按 README 清单过一遍，DOM 与槽位契约已由上述自动化覆盖。

## [2.27.2] - 2026-11-19

「自选股」行情工作台的详情头瘦身：标题行只留标题与一个信息键，重复的事实删掉、参考读数收起来。

### Changed

- **六个会话读数收进「分时」旁的 ⓘ**：今开 / 最高 / 最低 / 均价 / 成交量 / 成交额原来铺在分时标题行上，现在收在一张悬停卡片里（鼠标移上去或键盘聚焦展开，点一下钉住，触摸端也能开；Esc 与指针移出收起）。卡片是 2×3 的读数格，标签在上、数值在下，等宽数字；同样的六项也写在按钮的 `aria-label` 上，读屏不丢。
- **分时标题行只剩「分时 ⓘ」**：右侧的「2026-11-19 收盘」与「收起」都去掉。会话状态没有丢——它跟着六项读数进了信息卡的第一行；折叠功能整条下线（随之删掉 `trendFolded` 状态、`.cwd-folded` / `.cwd-blockfold` 样式与「收起 / 展开」两套文案），两块图仍按 `flex: 1 1 0` 平分详情列高度。

### Removed

- **详情头里的「标的类型」一格**：行上的类型标签（`A股` / `美股`）已经说了这件事，详情头再写一遍只是重复；meta 区只剩「行情时间」一格，它本来就说明"上面的价格是什么时候印出来的"。

### Notes

- 五个包版本同步抬到 `2.27.2`；`LOCAL_FETCH_CLIENT_VERSION` 与 `WIND_CLIENT_VERSION` 随版本号更新。用户侧无需迁移，纯前端改动（刷新页面即生效）。
- 回归：`⛔ 分时标题行只留标题与信息键`（标题行不许再有会话状态与收起键、状态进卡片首行、六项读数齐、折叠态不再存在）、`⛔ 统计收进信息键`（悬停 / 聚焦 / 钉住三条 CSS 揭示规则 + `aria-label` 六字段 + 点击后 `aria-expanded`），以及 meta 只剩「行情时间」的断言。详见 `docs/design/watchlist-intraday-v0.1.md` §11.8。

## [2.27.1] - 2026-11-18

修掉「分时」块在收盘后必现的加载失败，以及失败态里那个看不出是按钮的「重试」。

### Fixed

- **盘后一次"重述"把整块分时判死**：腾讯收盘后会补一根把当日成交额改低的收尾行（300803.SZ：15:29 那行比 15:28 少 263,680.82 元，成交量不变），而分时解析是**先**做"累计量不许倒退"的护栏、**再**按 15:00 截掉盘后行——护栏于是在一根永远不会上图的盘后行上抛错，整块图被判成坏数据。现在先截断再判断；累计量回退当作上游重述（语义是"这一分钟没有新成交"），delta 归零、累计取高水位继续累加；只剩**时间倒流**仍响亮失败（那才会让横轴回头）。
- **失败原因不再被吞掉**：面板此前只留宿主回执里的 `code`，`message`（"上游没有及时回话"一类）在客户端被丢弃，用户只能看到一句「分时加载失败」。现在 `message` 随失败一起进状态，显示在标题下面；同一套失败态给「日K」复用。
- **「重试」改成真按钮**：原来用的 `.cwd-pill` 背景色与它所在空态盒同色，在 300px 高的虚线框里就是一段可点的文字。新 `.cwd-retry` 与右上角「刷新行情」同一套配方（34px 高 / 10px 圆角 / 12.5px / 主色描边 + 刷新图标 / 悬停、按下与焦点环），空态盒也从虚线改实底。
- **上游故障不再冒充"该市场没有数据"**：三个分时入口全挂时原本返回 `trend_unavailable`，面板会显示"该市场暂时没有分时数据"的空态（没有重试键），把可恢复的上游故障说成市场能力缺失。现在区分成 `trend_upstream_unavailable` / `kline_upstream_unavailable`（可重试），`*_unavailable` 只留给真正没有该市场数据的情况（港美股指数、场外美股等）；报文读不懂与连不上也各有各的码。

### Notes

- 五个包版本同步抬到 `2.27.1`；`LOCAL_FETCH_CLIENT_VERSION` 与 `WIND_CLIENT_VERSION` 随版本号更新。用户侧无需迁移。
- 宿主新增一行失败日志：`capital-watchlist: <route> <标的> → <错误码>`（只记上游与存储故障，代码格式错误、已移出清单这类调用方问题不记）——面板只有一句话，排障靠它。**这一行要重启 dsh 才会出现**（宿主半边没有热更新）；前端半边刷新页面即生效。
- 回归：`test/trend-fixtures.mjs` 收了 300803.SZ 那根收盘后报文的原文，解析护栏用例据此断言盘后行不上图、回退不产生负量、日总量取报价口径；另有「失败原因整条链路」（回执 message → 面板文案）与重试按钮 `type="button"` 的断言。详见 `docs/design/watchlist-intraday-v0.1.md` §11.7。

## [2.27.0] - 2026-11-18

「自选股」行情工作台补上两张图：当日分时（价格、均价、昨收基准与成交量）和历史日 K（蜡烛、四条均线、成交量）。分时 A 股与港股走腾讯公开入口、美股走东财，日 K 三个市场都走腾讯（与 `get_kline` 同一套解析）。

### Added

- **当日分时走势图**：工作台右栏原来的「当日分时 / 成交量」两块占位合成一块真实图表（块标题就叫「分时」，与下面的「日K」对齐）。
  - 价格折线带渐变面积，收盘价高于昨收取红、低于昨收取绿；昨收虚线基准 + 左轴价格 / 右轴百分比双标尺；个股还画一条蓝色虚线均价（VWAP）；成交量以柱状叠在价格区下方，按该分钟涨跌着色。
  - 指针悬停给十字光标与浮动读数（时刻、价格与涨跌幅、均价、该分钟成交量）。
  - 块头常驻交易日状态：盘中（标出最后一根的时刻与交易所时区）、当日收盘、上一交易日；盘中超过 10 个交易分钟没有新点会标「数据滞后」，不把静止的线当实时。
  - 统计行给今开、最高、最低、均价、成交量（手/股）、成交额（万/亿换算）。
- **`GET /capital-watchlist/trend`**：宿主路由只接受自选清单里已存在的 code（身份取自存储，客户端不能自报市场），60 秒进程缓存 + 同码单飞 + 10 秒超时；`refresh=1` 跳过缓存，工作台的「刷新行情」会带上它。
- **历史日 K**：右栏分时下面再加一块，蜡烛按收盘高于开盘取红、低于取绿，叠 MA5/10/20/60（图例显示最后一天的均线值），下方同色成交量柱，横轴按月标刻度（第一格带年份），指针悬停给开高低收、涨跌幅与成交量。默认取前复权 120 根。
- **`GET /capital-watchlist/kline`**：与 `/trend` 同一道归属闸门（身份只取自存储），5 分钟进程缓存 + 同码单飞 + 15 秒超时；`refresh=1` 跳过缓存，工作台的「刷新行情」会带上它。
- **共享日线内核**：`fetchDailyBars()` 复用插件 `get_kline` 的取数与行解析（A 股 `fqkline`、港股 `hkfqkline`、美股 `usfqkline`），工作台不再有一份自己的 K 线解析。
- **共享分时内核**：新增 `src/sources/trend-series.ts`，A 股/港股用 `appstock/app/minute/query`（与现有报价同一条 120ms 节流链），美股用东财 `trends2`（与东财工具同一条全进程 1s 链）；`scripts/smoke-trend.mjs` 用于手工实时核对。

### Changed

- **横轴按交易时钟铺开，不按到货点数**：横坐标是交易分钟（午休压成零宽），所以开盘几分钟只有几个点时就只占最左一窄条，成交量柱按「一分钟一格」定宽；刻度是整段交易时间的半点网格（11:30 与 13:00 合成一个），还没有数据的那段照样有轴。
- **腾讯 ifzq 宿主轮换改为共享**：K 线的三个备选宿主与 120 秒冷却表从 `tencent-http.ts` 上提到 `tencent-public-core.ts`，K 线与分时共用一份故障转移；行为不变。
- **卡片高度改吃面板真实高度**：`--cwd-body-h` 那个 `clamp(520px, 78vh, 860px)` 换成「内层 flex + 卡片 `flex: 1 1 auto`」——猜小了详情列出滚动条、猜大了整页出滚动条，两头都试过；现在按面板实际高度给，上限 880px，两张图自然多拿到一截高度。
- **详情区压成三行**：「行情时间 / 标的类型」并到价格右边，「今开/最高/最低/均价/成交量/成交额」并进「当日分时」标题行，「MA5/10/20/60」并进「日K」标题行——三行合并省下的约 100px 全给两张图，同一窗口高度下每张图各高约 60px。
- **右栏两块图平分高度**：分时与日 K 都是可伸缩的图文块（`flex: 1 1 0` + 各自最小高度），图盒跟着块被压缩，窗口够高时不出滚动条，只有压到最小高度才滚动；分时块标题行多一个「收起 / 展开」，收起后只剩标题行，高度全让给日 K。
- **详情区瘦身**：「所属分组」那一格去掉（分组筛选器就是它的入口），meta 只剩「行情时间 / 标的类型」一行——两格图加一行报价要装进同一个卡片高度，靠删重复信息而不是缩字号。
- **日 K 的量纲跟着板块走**：688/689 的日线成交量上游给的是股数、主板与 ETF 给的是手（实测 688599 单日 2,900 万股 vs 600519 35,116 手），与分时那条一致；分时有成交额可以互证，日线没有，所以按板块判定。
- **数据口径的三处显式处理**：A 股 15:06–15:30 的收盘后补点整段丢弃（15:00 那根的累计量与快照逐位相等）；港股 16:08 的收盘竞价点保留为最后一点，其余盘后点丢弃；东财给美股的时间戳是北京时间，按交易所时区换算后再画（09:30–16:00 是纽约时间）。
- **指数不画均价线**：指数点位没有成交量加权价，东财那一列是指数点位的钟均值，与个股 VWAP 不是一回事，统一给空。

### Fixed

- **科创板成交量按股报，均价不再错成价格的百分之一**：688xxx 的分钟累计成交量上游给的是股数而不是手，乘 100 会得到「9.24 的票均价 0.09」。量纲改为由「累计成交额 ÷ 累计成交量」是否落在印出的价格上判定——主板与 ETF 仍是手，港股与美股仍是股；这样不用维护板块表（688 之后还有 689 CDR、北交所）也不会过时，成交量标签随之在「万股」与「万手」之间跟着数据走。
- **详情头与分时同源**：右栏的分时比清单刷新更新，此前大价格、涨跌幅和时间戳各取各的（清单停在 10:26、分时已到 10:29，同一只票两处差一跳）。现在选中行的价格、涨跌幅与时间都取自已加载的那份分时，清单里那一行也跟着同一份，一屏不会出现同一只票的两个数。时间只留一格「行情时间」——它说明上面那个数字是什么时候印出来的，美股带「美东」标签，A 股与港股本来就是本地钟；原来的「交易所时间」只是同一时刻的另一种叫法，删掉。

### Notes

- 五个包版本同步抬到 `2.27.0`；`LOCAL_FETCH_CLIENT_VERSION` 与 `WIND_CLIENT_VERSION` 随版本号更新。
- 港美股**指数**没有日 K：腾讯的 K 线入口只认 5 位港股代码与美股票代码，不认指数（实测 `HSI.HK` 被代码校验拒绝、`IXIC.US` 回空节点），这两类在块里给空态说明，不发请求；A 股指数（`000001.SH`/`399001.SZ`）正常画。
- 场外美股（腾讯代码 `.PS`）与冷门美股指数没有分时源：接口直接给空态，不发请求、不画假走势；这条边界写在 `docs/design/watchlist-intraday-v0.1.md`。
- 分时是公开网页接口（腾讯、东财），与现有港美报价同一性质，零 key；不新增上游域名。**本版不做 5 日视图、不做列表行迷你走势、不把分时注册成模型工具。**

## [2.26.0] - 2026-11-17

左侧栏新增「自选股」行情工作台；内置投研任务的指令改写成互不重叠的扫描边界，简报抽取同步收紧。

### Added

- **「自选股」行情工作台**：左侧栏 `CapGen 投研自动化` 之后新增入口，打开一块主面板。
  - 左列：本地筛选、分组（胶囊触发器 + 宿主菜单）、置顶 / 加入分组 / 移除收在行内三点菜单；最新价带千分位，涨跌幅按红涨绿跌。
  - 列表定高并独立滚动，与右侧详情等高；详情里的当日分时区块吃掉剩余高度。
  - 右列：选中标的的报价、快照时间、交易所时间、所属分组与标的类型。
  - 分组只存浏览器 `localStorage`；报价仍走现有 `/capital-watchlist` 路由，不新增数据源。
- **筛选下拉显示每档计数**：自动化任务的分类筛选在选项旁标出该档任务数。

### Changed

- **内置任务指令重写**：九个内置模板（美股收盘、盘前公告、早间资讯、午间快照、当日公告、港股收盘、每日复盘、TODO 核验、美股盘前）改为各写自己的扫描边界、交付物与一条排除项，避免相邻模板内容重叠；模板 `version` 递增，已建任务沿用原指令，不会被静默改写。
- **简报抽取 `BRIEF_PROMPT_VERSION` 12**：自选股与持仓只按原文覆盖范围抽取，不扩写成全市场或大盘；指数、板块、ETF 不进个股列表；分级词只用于取舍与排序，不写进标题；纯行情读数不当待办；原文写「未取到」就保留缺口。
- **会话答复提取**：一次唤醒可能同时带 relay 与结算通知，改为按每条答复自身的 wake 种类判断「是否只是通知」，上一轮完整答复不再被短确认顶掉。

### Docs

- 新增 `docs/design/automation-todo-memory-v0.1.md`：TODO 决策记忆（已确认 / 忽略在后续运行中被重复生成）的原因分析与设计方案，当前为设计稿，未实现。

### Notes

- 五个包版本同步抬到 `2.26.0`；`LOCAL_FETCH_CLIENT_VERSION` 与 `WIND_CLIENT_VERSION` 随版本号更新。
- 自选股工作台的当日分时与成交量目前没有上游数据源，界面明确写「当前行情接口只返回最新快照 / 暂无成交量数据」，不补造走势；分时图落地需要新增一条上游分时端点，不在本版范围。

## [2.25.0] - 2026-11-16

插件私有 Python 运行时 `python-runtime`：主包不携带解释器，首次在「分析环境」点准备时按平台安装固定版本运行时；不依赖系统 Python，也不使用 DSH Desktop primary runtime。

### Added

- **`python-runtime` host 行**：提供 `pythonRuntime` 服务与 `/python-runtime/*` 本地路由；运行时缓存目录为 `$DSH_HOME/cache/cg/python-runtime/`。
- **固定版本 base 包**：Python 3.13.17、numpy 2.4.6、pandas 3.0.6、python-dateutil 2.9.0.post0、six 1.17.0、tzdata 2026.6。
- **可选 parquet 包**：pyarrow 25.0.1，单独安装；不要求所有用户为 Parquet 多下约 155 MB。
- **CLI**：`node scripts/python-runtime.mjs status|prepare|verify|remove|import`，供 headless、WSL 和离线导入使用；`verify --pack parquet` 会一并校验 pyarrow。
- **设置页第五格「分析环境」**：只读状态、准备/修复/取消/移除、Parquet 可选安装；状态不写 settings，避免把运行时状态混进用户配置。
- **原子安装与自检**：staging + 目录锁 + `ready.json` + 包内 Python probe；失败不覆盖旧环境。
- **运行时包构建与发布**：`runtime-build/` 生成 Windows/macOS/Linux 四目标 base/parquet 包；GitHub Actions 原生矩阵安装 tarball 后跑 worker + pandas/时区/Parquet 验证，`python-runtime-v<version>` tag 经 npm Trusted Publishing 发布。

### Notes

- 首次 prepare 需要联网下载约 55–60 MB（Linux base 实测 53.6 MB）；安装后可离线运行。主包保持约 5–6 MB。
- 八个平台运行时包 `1.0.0` 已于 2026-11-16 发布到 npm（OIDC + provenance）；干净 Linux DSH home 从 registry 安装、probe 与 Parquet 回环已通过。
- 支持 Windows 10+ x64、macOS 12+（arm64/x64）、Linux x64（glibc 2.28+，含 WSL2 Ubuntu 20.04+）；Linux ARM64 / Windows ARM64 后续。
- `data_analyst` 与 `run_analysis` 仍未启用；运行时就绪不等于任意代码执行面开放。

## [2.24.0] - 2026-11-14

数据能力目录改为九主题分片：`list_capabilities()` 先给索引，按 topic 取片，需要全量时可九片全取；目录不再受单条 6,144 / 8,192 字符约束，同时收紧诊断口，避免全量名字绕过协议。

### Added

- **九主题能力目录**：新增 `catalog-taxonomy.ts`，128 个 capability 显式落到 `quote / flow / financials / fund / events / macro / futures / cross / meta` 九片；缺项、孤儿项由测试点名。`list_capabilities()` 无参数返回九行索引（`topic|中文|条数|码点|例子`，当前 545 字符），`list_capabilities({ topic })` 返回该片 `capability|summary|paginated` 行；当前单片最大 1,182 码点（原始回执 1,216 字符）。
- **按问题取片，不设片数上限**：复杂/跨资产问题可在同一条消息里九片全取（九个独立调用、框架并发），单一资产按需取；`topic=all` 仍不提供，避免把九片合成一条 10k 结果触发剪枝。
- **能力总表加 topic 列**：`docs/data-collector-capabilities.md` 与生成脚本同步；新增能力忘登记 topic 时测试直接失败。

### Changed

- **`list_capabilities` 行为变更**：无参数不再返回 128 行全目录，而是九行索引；旧调用方需先取索引，再按 topic 取片。协议 skill、data_collector persona 与 `docs/dev/data-roles.md` 已同步。
- **目录预算重划**：`thresholdChars` 仍为 8192；索引 <1024、单片 <2048 软目标 / 4096 硬上限、单能力详情 <4096。6,144 不再是能力总数的上限，也不再作为 CI 的目录闸门。
- **能力发现改为三步**：索引 → 主题分片 → `describe_capability` 详情；同一个 topic 只取一次，同一个能力只描述一次。

### Fixed

- **诊断口泄漏全量目录**：`dc_status` 原先返回 128 个 capability 名字的 4,160 字符清单，模型可据此跳过主题分片，10k 时会把分片打回原形；现在只返回 `registered_capability_count` 与九片 `registered_topics` 计数。
- **`capability_unknown` 回流全量名字**：未知能力原先 `join` 全部可用名字，现在回九行索引，按 topic 取片后原样复制；错误长度不再随目录条数增长。
- **索引体积旧数**：设计文档里的 477 码点更新为实测 545（含例子），测试仍以实测索引与分片计数为准。

### Migration

- data_collector 或脚本若依赖 `list_capabilities()` 一次拿全目录：改为先取索引，再按 topic 分片取；需要全量就九片分别取，不要新增 `topic=all`。
- `dc_status` 的 `registered_capabilities: string[]` 改为 `registered_capability_count: number` + `registered_topics: { topic, label, count }[]`；排障看计数与片汇总，名字从分片取。
- 无配置项变更；升级后重启 dsh 进程生效。

## [2.23.0] - 2026-11-13

投研自动化设置新增「存储」面板：工作区占用一眼可见，缓存一键清理，清理边界只碰 `capital-data`。

### Added

- **投研自动化设置新增「存储」组**：显示当前默认工作区的 `capital-data` 可清理尺寸（按数据集 / 数据档案 / OCR 拆分）、`capital-analysis` 保留尺寸、运行会话尺寸与个数；「清除数据缓存」二次确认后只删 `capital-data` 的直接子项，保留 `capital-analysis`、任务、运行记录、简报、通知与运行会话。有活动运行时禁止清理。
- **「存储」组面板化呈现**：合计、可清理缓存、分析结果、运行会话收进带描边圆角的面板，分类尺寸用胶囊展示、分析结果带「保留」徽章；空缓存、读取失败、活动运行等状态都在行内说明，不再散落成小字。


## [2.22.0] - 2026-11-13

适配 DSH `0.2.2-rc.2`：子 Agent 改为具名协作，单轮编排与数据/图表契约不变。

### Changed

- **具名子 Agent**：创建工具可传 `name`，回执改为 `started subagent <name>`；`list_agents()` 返回整棵树（首行 `lead`），根只复用直系 `name`，历史 child 没有 name 时用 session id。`data-collector` / `data-junior` / `web-retriever` 是固定名字，同名创建由宿主拒绝、不再重试。
- **控制词汇换代**：`send_message` 的目标参数从 `agent_id` 改为 `agent`；主 Agent 发给直系 name，子 Agent 统一发 `lead`，`visualization_specialist` 不发消息。新增全局目标 guard，把 rc.2 的“树内任意互发”收回到主 Agent 中继；未来 `data-junior → data-analyst` 只需在目标表加一项。
- **等待后端改名**：`wait_for_agents` 优先调用宿主的 `waitForTreeWork`，保留 `waitForChildren` 作为回滚兜底；两种方法都缺失时错误会点名，不再伪装成“服务未挂载”。投研自动化的无人值守等待同样双后端。
- **interrupt 开关**：根 control 行显式 `interrupt: true`，角色行 `interrupt: false`；错投补救仍用 `interrupt_agent({ agent })`。
- **Agent Team**：保留宿主 Team 行（同 profile 其他模式仍可用），Capital 根与所有角色按名 deny 四个 `team_task_*`；`team:policy` 是宿主 prompt section，persona 明确不使用任务板。
- **取数重试预算**：同一 session + capability 的可重试上游失败（429/4001、`fetch failed`、超时、5xx）最多 3 次尝试；第 3 次返回 `upstream_retry_exhausted`，第 4 次直接拒绝。错误文案点名已核对的等价能力（如 `index_quote → tencent_quote`）与回传指令；无等价替代（东财板块、ftshare 广度、涨跌停池）时直接报缺口，并禁止用 `wait_agent` 等上游恢复。
- **子 Agent 宿主工具白名单**：data-collector / web-retriever / visualization-specialist 只保留角色需要的宿主全局工具；`web_fetch`、`anysearch_*`（仅 retriever 保留）、`terminal_*`、`session_*`、`ralph`、`wait_agent`、`working_directory` 不再混入。手开角色 preset 在 `agent-preset/selected` 后补装；根侧重新启用 `ROOT_AGENT_DENIED_TOOLS`，并补 deny `web_fetch` / `anysearch_batch_search` / `anysearch_capabilities`。
- **看板个股动态与自选面板对齐**：标记持仓的排最前，其余自选按面板顺序（置顶在前），不在自选清单的按最近一次被运行提到的时间倒序；「持仓 / 关注」标签取自面板，不在清单的只保留「风险 / 事件」，两者都没有时标「其他」；面板读不到时退回简报标签与「持仓 → 关注 → 其他」排序。
- **探针与账本**：`check:dsh` 新增 L38（具名控制面）与 L39（Team 面），重写 L35/L36；`shared-*.js` 按哈希模式解析，不再押构建文件名。

### Migration

- 宿主升级到 `0.2.2-rc.2` 并重启；本插件不再承诺 `0.2.2-rc.1`。两个 dsh peer 精确 pin 到 rc.2。
- 旧会话里的具名 child 仍可用；未命名历史 child 按 session id 复用。模型可见文本已清除 `agent_id` / `scope="children"` / `durable id` 等旧词汇。

## [2.21.4] - 2026-11-13

简报生成适配长推理：提高输出上限与超时，截断与空正文给出可诊断错误。

### Changed

- **简报输出上限 8k → 32k、超时 90s → 180s**：推理 token 与正文共享 `maxTokens`，原来的 8k 常被思考过程吃光，正文变成空串；现在给推理留出空间，避免把「没说完」误报成 JSON 格式错误。
- **截断与空正文按可诊断错误重试**：`streamText` 返回 `finish` 与 `usage`；达到 `max-tokens` 且没有完整 JSON 时按「输出截断」重试（不再发一次注定失败的修复请求），空正文会带上推理 / 输出 token 数。
- **简报与 TODO 核验共用 JSON 提取**：新增 `automation/json-text.js`，统一处理代码围栏、前后说明与字符串外尾逗号；`parseBriefOutput` 对空正文单独报 `empty_output`。

## [2.21.3] - 2026-11-13

已触发 TODO 隔天收入历史；右侧面板的折叠箭头恢复方向变化。

### Changed

- **已触发 TODO 隔天收入历史**：触发项只在触发当天或到期日当天（取较晚者）留在今天，隔天按到期日归入历史 TODO，结论显示「已触发」+ 自动核验日期；不再计入今天 TODO 与个股待跟进，watch 状态仍保留 `triggered`。服务端看板投影与客户端分组同改。

### Fixed

- **右侧面板箭头收起后不转向**：DSH 图标组件只转发 `size` / `className`，原来的 `data-open` 属性在落到 `<svg>` 前就被丢掉，`[data-open="false"]` 选择器永远不匹配；改用折叠按钮已有的 `aria-expanded="false"` 作为选择器，TODO / 个股动态 / 数据体检 / 运行健康四个面板一起恢复。

## [2.21.2] - 2026-11-12

TODO 核验依据改为用户可读文案；旧记录里残留的数据集 ID、工具名与采集时间不再出现在看板。

### Changed

- **核验依据与来源只写用户可读的信息**：核验 prompt 把 `evidence` 从「工具结果中的原文片段」改成「结论 + 关键数字，≤120 字」，`source` 从「来源 + as-of」改成「人类可读的来源与口径，≤60 字（如 Wind 日线，截至 11-12 收盘）」；明确禁止数据集 ID（`data_ds_` / `ds_` / `art_code`）、工具或能力名、`captured_at` / `quote_time` / `as-of` / `sourceId`、Markdown 与反引号，`brief` 同样适用；内置「TODO 核验」任务说明同步。

### Fixed

- **旧核验记录的内部标识不再展示**：看板读侧会剥掉存量 `evidence` / `source` 里的数据集 ID、采集时间与 `art_code`，`as-of` 统一写成「截至」；截断留下的半个括号（如「（1」）会修掉；只剩 ID 与采集时间的来源行直接不显示。存量数据不改写，只影响展示。

## [2.21.1] - 2026-11-12

历史 TODO 单日视图与核验简报落地；核验 JSON 解析容忍尾逗号，避免整批结论被丢。

### Changed

- **忽略后的状态标签改为「已忽略」**：列表与过期归档显示「已忽略」，菜单动作仍为「忽略」；当前项菜单显示「已忽略（当前）」。
- **TODO 与数据缺口不再按条数截断**：任务简报的 `items` 与 `gaps` 都取消「每次最多 6 条」（prompt、解析与 schema 三处同改，`BRIEF_PROMPT_VERSION` 升到 11），原文提到几条就保留几条；看板 TODO 不再在 50 条处、数据缺口不再在 20 条处静默截断，聚合出多少就返回多少。条数仍只由原文决定，「宁可少，不要凑」不变。
- **TODO 核验运行也生成简报**：核验任务在同一次终稿里用 `brief` 写好看板简报（headline / plain，正文要交代触发项的核实线索：数据或公告、关键数值、as-of），服务端校验后直接落库，不额外起一次总结请求；`brief` 缺失或不合法时回退到按结果生成的文案；`items` / `stocks` / `gaps` 保持为空，避免把核验 JSON 当成新的 TODO 来源。
- **TODO 依据面板列出全部来源**：合并条目的来源列表不再只显示最新一次运行，展开后每条来源各自带「打开 session」；服务端也不再按 5 条截断来源，`N 次运行提到` 与来源行数一一对应，最新在前。
- **历史 TODO 单日视图**：TODO 第三档由「已过期」改为「历史 TODO」，默认昨天，筛选项左侧新增宿主 Menu 月历（只能选当前看板范围内的过去日期）；历史行改为标题独占一行、点击展开，第二行显示结论（未触发 / 证据不足 / 未完成核验 / 手动确认 / 手动忽略 / 跟踪结束 / 已过期）与自动核验 / 人工处理日期，去掉 watch 状态标签与行间横线；「N 次运行提到」保留在结论行末尾。核验时间统一写成「自动核验于」，`not_verified` 单独标「未完成核验」，不再显示成没有日期的「证据不足」。

### Fixed

- **核验 JSON 尾逗号不再丢掉整批结论**：模型终稿的 `results` 数组末尾带逗号时，`JSON.parse` 失败会让所有候选回退成「证据不足 / 未完成核验」；解析器现在先修复字符串外的尾逗号再重试，prompt 也要求严格 JSON，并在非空 `results` 解析为空时记一条 warning。
- **任务简报不再因 headline 差一两个字整条失败**：prompt 与校验统一按字符数（含标点、空格、数字）计算，headline 目标 18–22、上限 24；超长时修复请求会带上实际字数并要求只改 headline，`BRIEF_PROMPT_VERSION` 升到 9。
- **TODO 与数据能力缺口卡片去掉展开箭头**：标题仍是展开依据的入口（保留 `aria-expanded` 与「查看依据 / 收起依据」提示），长标题直接按整行折行，不再为箭头预留位置，也不会多出一行箭头；已忽略 / 已过期行照旧单行省略。

## [2.21.0] - 2026-11-11

TODO 核验从「读其他任务终稿」改成「专用任务主动调查」：新增默认启用的「TODO 核验」，交易日收盘后直接拿候选 TODO 去取数，不再依赖午间快照/每日复盘的终稿。

### Added

- **TODO 核验内置任务**：`todo-verifier-close`（「TODO 核验」，交易日 17:00，默认启用）。服务端在运行前注入 A/H 与无标的的候选 TODO（最多 30 条），任务用数据/网页工具逐条调查，返回 `triggered / not_triggered / insufficient` JSON。
- **原文校验**：`evidence` 必须能在本次运行的答复或 `tool/result` 原文中找到，`source` 记录数据集/URL/工具与 as-of；找不到原文的引用直接丢弃，不写成触发。
- **无候选跳过**：scheduler 在投递前检查候选；没有待核验 TODO 时消费 occurrence，不创建空 run/session。

### Changed

- **移除检查点判卷**：午间快照、每日复盘不再核验 TODO；`onBriefReady` 判卷链路和 `TODO_WATCH_SYSTEM_PROMPT` 删除。普通任务即使提到 TODO，也不会直接改 watch 状态。
- **核验运行不生成简报**：`todo-verifier-close` 的 run 只写 `todo_watches` 与通知，不进入看板简报流，避免把核验 JSON 当成新的 TODO 来源。
- **单批上限 30 条**：按到期日、上次核验时间与最近出现时间排序，超出的留到下一窗口，不静默丢弃。
- 看板「自动核验中」的 hover 改为列出当前启用的 TODO 核验任务；不再显示「午间快照 / 每日复盘」。
- **TODO 行从单个勾选框改为「...」决定菜单**：待人工处理 / 已触发 / 跟踪 / 自动核验中的行提供「已确认 / 转入自动校验 / 忽略」三个分支。已确认与忽略都即时收起成单行并排到今天 TODO 最后，标签不同，均不计入今日 TODO 与个股跟进、不再提醒；后续新版本重新出现。已确认标签不再附带对勾，避免与状态文字重复。已决定行之间不再重复画分隔线，只在第一条已决定行上方保留一条与待处理项分隔；标签与标题的间距固定。已决定行保留菜单，可改判。转入自动校验把条目排入下一次 17:00 核验并显示「自动核验中」，失败退回人工处理；`track` 保持两项，美股与已触发项在菜单中显示禁用原因（「美股暂不支持 / 条件已触发」）。写回在后台完成，期间跨过的看板轮询不会把行刷回旧状态，失败才撤回并提示。
- **用户决定落库**：`todo_acks` 增加可选 `decision: confirmed|deferred`（旧记录按 confirmed 读），`todo_watches` 增加可选 `autoRequestedAt`；新增 `POST /capital-automation/board/todos/decision`。`confirm` 条目也可由用户主动转入核验，候选池优先处理并只尝试一轮。
- **已过期 TODO 改为只读归档**：到期即结算，除已触发外不再保留「待人工处理 / 自动核验中」；`todo_watches` 增加可选 `expiredReason`（`not_triggered` / `no_data` / `not_verified` / `not_confirmed` / `stale`）。过期条目不再进入核验候选、不能再转自动、不写通知、不计入个股待跟进；看板统一显示「已过期」与结果，只保留查看依据 / 打开来源，并按到期日倒序排列（无日期项排最后）。连续 3 天没有新运行提到的 watch 也归档为 `stale`。

### Migration

- 升级后 `todo-verifier-close` 按内置任务播种为 `active`；如不需要，可在任务页暂停。
- 既有 `todo_watches` 保留，下一次 16:30 核验会直接接管；没有候选的日子不会产生空运行。
- 需要重启 dsh 进程并刷新页面后生效。
- 回滚到 2.20.x 前先清空 `todo_watches`（2.21 新增可选 `source` 字段，旧 schema 会拒绝含该字段的记录）；`todo_triggered` / `todo_needs_human` 通知也需先清理。
- 回滚到 2.21.0 及更早版本前，先清空 `todo_acks` 中含 `decision` 的记录，并清掉 `todo_watches` 中的 `autoRequestedAt` 与 `expiredReason` 字段；旧 schema 会拒绝这些新增的可选字段。

### Fixed

- **结算通知唤醒的短确认不再覆盖任务简报**：最后一轮只由 `subagent-settled` 唤醒、只写“本轮没有新增信息”时，简报会连带上一轮完整答复一起交给模型挑选；`BRIEF_PROMPT_VERSION` 升到 8。
- **收尾后晚到的结算通知不再多开一轮**：wake guard 现在在每次纯文本 finish 就武装，不要求根会话当时已经 idle；child 仍标记 running、收尾后才 settle 时会直接撤掉冗余通知。
- **失败 / 跳过态简报卡不再显示文字版「打开 session」**：卡片只保留右上角图标入口。

## [2.20.0] - 2026-11-10

投研自动化的 TODO 支持自动核验与人工交接；看板对话弹窗保留该次运行的全部追问。

### Added

- **TODO 自动跟踪**：`confirm` 与 `verify` 进入 `todo_watches`；`track` 保持只展示。最近 3 天仍被运行提到的条目才进入跟踪，避免把历史待办一次性变成提醒。
- **无工具核验**：只在内置「午间快照」与「每日复盘」成功运行后，用同一模型对全部 `watching` / `needs_human` 的 `verify` 条目做一次三值判断（触发 / 未触发 / 数据不足），不再限制 16 条；判卷稿用终稿全文。只认同一标的、同一口径、同一时点，`evidence` 必须能在终稿原文中找到，否则按数据不足处理。
- **简报与核验都读全文**：任务简报不再把终稿截成头 6000 + 尾 6000；`sourceBlocks` 也不再按行截 600 字。正文清洗后直接进入简报与 TODO 判卷，避免关键证据落在中间被省略。
- **人工交接**：`confirm` 直接标记「待人工确认」；`verify` 在终稿提到但缺少核验数据时也转「待人工确认」。看板 TODO 行显示核验状态、核验时间与原文依据。
- **任务通知**：新增 `todo_triggered` / `todo_needs_human`；同一状态只通知一次，通知带 `todoId`，点击直接回到看板 TODO。
- **用户确认收口**：确认仍写入 `todo_acks`，对应跟踪记录转为 `resolved`；该版本在列表里保留为「已确认」，不计入今日 TODO 与个股跟进数，后续运行再次提到时重新出现。连续 3 天没有新运行提到则移出跟踪，`dueAt` 已过且有过核验记录转 `expired`；到期仍没拿到可复核数据则转「待人工确认」并通知，不静默过期。

### Changed

- 看板 TODO 排序在同类型内优先显示「已触发 / 待人工确认」，再按日期与最近出现时间排列；确认后条目留在原位显示「已确认」。
- 看板 TODO 只保留一个状态标签，`待验证` / `待确认` / `待你核对` 不再并列显示；待人工确认的「确认」按钮换成勾选框，勾选后显示「已确认 ✓」。
- **看板个股动态**：模块名从「标的」改为「个股动态」，统计卡改为「个股」。同一代码带 / 不带交易所后缀的写法合并（如 `300803` 与 `300803.SZ`），持仓 / 风险 / 事件 / 关注标签合并去重；标签 hover 显示释义。
- **个股筛选与展开**：右上角改为标签筛选（全部 / 持仓 / 风险 / 事件 / 关注），默认首屏展示 12 只，其余通过「展开全部 N 只」完整加载。
- **跟进数一致**：「N 项待办」改为「N 条待跟进」，并与展开条目共用服务端随个股返回的同一份列表；即使页面 TODO 被截到 50 条，个股计数仍等于实际能展开的条目数，不再出现「写着 13 条却只展开 8 条」或有点击无内容。
- **可点击反馈**：个股行与跟进条目 hover / 聚焦时变为品牌蓝色，明确提示可点击。
- **个股跟进直达来源**：展开后的条目整行可点，直接打开来源 session，移除逐条「打开 session」按钮。
- 移除 TODO 标题行的「N 条待你处理」计数和待人工确认的通用交接说明，减少重复信息。
- **数据体检更轻**：移除每条缺口前的「能力缺口 / 本次未取到 / 口径冲突 / 数据质量」标签；展开后的「打开 session」收成 30px 外链箭头，与 TODO 依据行一致。
- **运行健康更轻**：异常行右侧的「打开 session」也收成 30px 外链箭头（`title` / `aria-label` 仍为「打开 session」）。
- **对话弹窗保留全部追问**：打开弹窗时按创建时间正序展示该 run 的全部问答；卡片仍只显示最新一轮。新增 `GET /board/briefs/:runId/asks`。
- `capital_automation` 域新增 `todo_watches` 表；`notifications` 增加可选 `todoId`，未知字段仍严格拒绝。

### Migration

- 升级后 `capital_automation` 域自动新增 `todo_watches` 表；任务、运行、简报与既有 TODO 确认记录不变。
- 首次启动只跟踪最近 3 天出现且未到期的 `confirm` / `verify`；历史条目不会批量补发通知。
- 需要重启 dsh 进程并刷新页面后生效。
- 回滚到 2.19.x 前先清空 `todo_triggered` / `todo_needs_human` 通知：旧版不认识这两个 kind，批量已读会拒绝这些记录；`todo_watches` 是派生数据，回滚后丢失可接受。

## [2.19.3] - 2026-11-09

插件页改为面向已安装用户的索引页；README 补清版本检查与回滚路径。

### Added

- **插件页详情文档**：`locale/zh.json` / `locale/en.json` 的 `meta.detail` 指向 `plugin-page/README.zh.md` / `.en.md`；页面只保留徽章、一句话定位、三种模式一览、CapGen 投研自动化、首次使用、版本与回滚规则、风险提示和 README 索引，截图与能力数量仍住 README。
- **插件页徽章**：使用 npm 动态版本徽章（`img.shields.io/npm/v/...`），版本随 npm 自动变；不复制 README 的静态版本徽章与 DSH 基线徽章。
- **README 版本检查说明**：只有用包名从 npm 安装的版本才显示「版本」段；回旧版要先卸载，再按精确版本重装，旧版必须匹配当前 DSH 基线。

### Changed

- **README 顶部 banner 移除**：徽章直接置顶；插件页也不再放 banner。
- **AGENTS.md 新增 §14 与 `docs/dev/plugin-page.md`**：角色树移入 `docs/dev/data-roles.md` §1.8，腾出注入体积。
- **README 配置指路**：配置卡在插件介绍下方，不再说「页面顶部」。

## [2.19.2] - 2026-11-09

投研自动化看板支持对任务简报直接追问，重新进入页面不再等待取数；TODO 依据行的「打开 session」收成箭头图标。

### Added

- **卡片内展开完整回复**：卡片只显示最新一对提问与回复，默认前 160 字、最多三行；「查看更多」改为
  按需读取并展开完整回答，展开后可「收起」，不再跳转 session。
- **X 式对话弹窗**：弹窗使用自定义 headless 头部，左上角关闭、右上角打开 session，两处共用同一款
  30px 图标按钮；顶部还原任务身份与任务简报原文，下方是最新一轮问答，底部固定输入框与「提问」按钮。
- 追问记录写入 `capital_automation` 域的新 `asks` 表，只保存问题、追问前日志游标与前 160 字预览，
  不复制 session 正文；每 profile 最多保留 400 条，同一 run 同时只允许一条回答中的追问。

### Changed

- **进入投研自动化只加载看板**：打开页面时只请求页面壳（`/meta`，顺带返回未读徽标）与当前看板；
  任务、运行与任务通知改到切换页签 / 打开通知中心时再拉取。刷新与轮询也从「15 秒全量五连拉」
  收敛为「30 秒页面壳 + 当前页签」，首屏请求数与传输字节数明显下降。
- **重新进入投研自动化不再等取数**：应用空闲时预取默认看板，成功后保留模块级快照；重新进入先用快照立即
  画看板，再后台校正（筛选视图不写快照）。同时缓存日期格式器，避免每张简报卡新建 `Intl` 实例。
  需要定位耗时可直接读 `window.__CA_LAST_TIMING__`：`clickToMountMs` 是宿主点击到页面挂载，
  `mountToBoardMs` 是页面挂载到看板首帧。
- **TODO 依据行的「打开 session」改为图标**：展开依据后，来源行右侧由文字胶囊换成与简报卡相同的
  30px 方形外链箭头，`title` / `aria-label` 仍是「打开 session」，来源与时间仍占同一行，窄屏也不再
  被按钮文字挤占。
- **移除「AI 简报」与截断标识**：简报卡不再显示「AI 简报」标签，也不再显示「原文过长，已取头尾」。
- **去掉问答标签、放长回复**：不再显示「你问 / 回答」，用户问题右对齐气泡、回复用左侧强调线的独立块；
  回复预览从 80 字放宽到 160 字（最多三行）。
- **空对话文案收短**：没有提问时只显示「暂无提问」，不再追加输入提示。

### Migration

- 升级后 `capital_automation` 域自动新增 `asks` 表；任务、运行、简报与 TODO 记录不变。
- 看板已有简报卡刷新页面后即可看到聊天入口；旧 session 仍从右上角「打开 session」进入。

## [2.19.1] - 2026-11-08

看板简报卡补上任务身份图标，顶部栏与滚动内容之间也多留 5px。

### Added

- **看板简报卡显示任务图标**：卡片首行左侧显示与「任务」页同一枚 24px 图标；内置模板沿用固定映射
  （研究选题=灯泡、每日复盘=剪贴板、港股收盘=楼宇），自定义任务用创建时选的图标。旧版 `/board`
  载荷没有 `icon` 时按 `taskId` 回退到任务列表解析，刷新页面即可正确显示；重启 dsh 后由
  `/board` 直接携带图标。

### Fixed

- **顶部栏与滚动内容间距**：`.capital-automation-headinner` 下边距增加 5px，滚动时标题不再紧贴
  首屏内容。

## [2.19.0] - 2026-11-07

投研自动化看板补上 TODO 逐条确认，并把标签与标题拆成两行；任务简报卡收掉冗余按钮与词表限制，
运行失败原因也不再丢失。

### Added

- **TODO 支持用户自己确认**：每条 TODO 的标签与标题改为上下两行（标签、确认按钮在上，标题在下），
  行内「确认」写入按 profile 隔离的 `todo_acks` 表后立即从列表移除，自选股雷达的待办数同步减少；
  之后的运行再次提到同一件事时会重新出现，确认只覆盖用户已经看到的版本。

### Changed

- **看板简报卡的「打开 session」收成图标**：右上角的文字胶囊换成 30px 方形外链箭头，`title` /
  `aria-label` 仍是「打开 session」，标题行不再被按钮挤窄；窄屏下图标继续留在右上角，失败 /
  跳过态卡内的操作仍保留文字按钮。
- **任务简报不再按词表判断买卖建议 / 标题党**：移除 `plain_advice`、`plain_tone` 与
  `headline_tone`，只保留长度、Markdown、表情、单段与来源引用校验；含「买入 / 卖出 / 目标价」
  等字样的简报照常生成，是否算建议交给用户判断；`dueLabel` 收窄为「今天 / 尽快」，
  `BRIEF_PROMPT_VERSION` 升到 6，旧版本失败简报重试时重置尝试次数。

### Fixed

- **自动化运行不再丢掉模型失败的真正原因**：收口时把 `outcomeError()` 的返回值直接当成
  `finalize` 的 `options` 传入，而 `finalize` 只认 `options.error`，于是 turn 级失败（如上游
  429 `RATE_LIMIT`）从未落进 `run.errors`——运行行没有错误徽标，失败通知正文是空串。改为
  `{ error: outcomeError(entry) }`，dispose 收口同样带上；新增回归用例钉住「首轮 429 → 运行
  failed + `phase: 'llm'` 错误 + 通知带原因」。

### Migration

- 升级后 `capital_automation` 域自动新增 `todo_acks` 表；任务、运行与简报记录不变，历史 TODO
  默认未确认。
- 旧版本失败的任务简报重试时会按当前 prompt 版本重新生成；重启 dsh 后在失败卡上点「重试」即可。

## [2.18.0] - 2026-11-06

适配 DSH 0.2.2-rc.1：宿主把工具执行面拆成 native / PTC 两个 executor、把工具调用管线与并发调度
移出 `dsh-tools` 主入口，并重做了交付卡重放与委派工具面的几处契约。本版同步插件装配、依赖
pin、探针与文档；本插件自己的工具与数据契约不变。

### Changed

- **宿主基线升至 `@deepseek-ai/dsh@0.2.2-rc.1`**：两个 dsh peer 精确 pin 到该版本，devDependencies
  与 `package-lock.json` 同步；`@deepseek-ai/cordis` 升到 `~4.1.0`、`@deepseek-ai/schemastery` 升到
  `^3.19.0`。宿主最低 Node.js 版本现为 24.9。
- **data_junior 的 PTC 行改为直接挂 `@deepseek-ai/dsh-tool-executor-ptc`**（`maxParallelSubCalls: 10`）：
  0.2.1 的 `@deepseek-ai/dsh-agent-tool-presentation`（`mode: ptc`）在 0.2.2 只剩 Deprecated 兼容壳。
  行 id 仍是 `tool-presentation`，宿主 `ptc-runtime` 仍由 `dsh-base` 提供。
- **删掉 `@deepseek-ai/dsh-tool-subagent-control/list-agents` 子路径行**：0.2.2 起主入口一次注册
  `send_message` / `interrupt_agent` / `list_agents`，旧子路径不存在；保留它会让整颗根 preset
  `broken`、所有根族行不激活。
- **叶子角色同时减掉 `list_agents`**：它随 `tool-subagent-control` 主入口焊进每颗角色，角色只需
  `send_message`；`role-tool-policy` 的兄弟名字 deny 与调用级 guard 都从一颗变两颗。
- **交付卡语义跟随上游**：0.2.2 的客户端重放**整轮** `deliverables/presented`（去掉
  `file.seq < owner.seq` 过滤），收尾回复之后写入的交付也会显示；本仓仍在收尾流 `finish` 帧写入，
  因为那里才是"这轮是纯文本收尾"的判定点，不再是为了躲 seq 截断。
- **探针与账本跟随 0.2.2 的实现落点**：`tools` 的 invoke pipeline / 并发调度移到
  `dsh-tools/lib/pipeline.js`；`tools.guard` 与 `tools.layers` 分成两个 ScopedLayers（smoke 读
  `tools.guards.global.guards`）；`webServer.register` 收 `WebRoute | WebResourceRoute`；
  `dsh-tool-subagent` 的 `modelSelectionSettings` 拆成 `modelSelection` / `modelDiscovery`。

### Fixed

- **`verify:sessions` 跟随 0.2.2 的持久化导出面**：`@deepseek-ai/dsh-session-persistence-jsonl`
  不再默认导出后端类，改为插件 `apply`；脚本改为挂载到裸 `Context` 后取 `sessionPersistence`
  服务。旧写法在核对任何会话之前就 `TypeError: Backend is not a constructor`，整道闸门失效；
  新增回归用例钉住导出面。实机 E2E 复核（自动模式取数→分析→出图、资讯专员、设置卡片、自动化
  看板）见 `docs/reference/host-upgrade-analysis-0.2.1-rc.5-to-0.2.2-rc.1.md` §5.1。

### Migration

- **先升宿主，再更新插件**：`npm install -g @deepseek-ai/dsh@0.2.2-rc.1`，重启 dsh 后再把本插件
  更新到 2.18.0。顺序反过来时，2.18.0 会被 0.2.1 宿主的兼容预检拒绝（peer 精确 pin）。
- 不需要改任务、配置或历史会话：preset `config.id` 与 `tool-presentation` 行 id 都没变，
  已保存的 Capital 会话仍能恢复。
- 仍停留在 0.2.1-rc.5 的用户留在 2.17.0；2.18.0 不声明对旧宿主兼容。

## [2.17.0] - 2026-11-05

投研自动化补上默认首页「看板」：把每次成功运行的结论收成任务简报，并把待办、自选股、
数据缺口与运行健康放进同一页。看板只读，不做历史回填；新运行成功后才自动生成简报。

### Added

- **看板（默认首页）**：任务简报平铺列表 + TODO + 自选股雷达 + 数据体检 + 运行健康五块；
  右栏可整体收起，TODO 与自选股雷达默认展开，数据体检与运行健康默认折叠。
- **任务简报生成**：每次成功运行追加一次无工具模型调用，把最终答复压成 40–200 字人话简报，
  并提取 TODO、标的与数据缺口；引用按最终答复的行号 block 取原文，不要求模型逐字复制。
- **JSON 持久化**：固定 `capital_automation` 域新增 `briefs` 表；不引入 SQL，不扫描历史 run。
- **看板接口**：`/capital-automation/board` 返回简报、待办、标的、缺口与运行健康；
  时间范围/分类筛选、简报重试与打开 session 都走同一路由。
- **运行健康**：运行状态计数、简报状态、调度器与交易日历；异常行可打开对应 session。

### Changed

- **自动化页默认停在看板**，任务与运行页保留；看板顶部统计只做锚点，不自动运行任务。
- **简报卡**：显示相对时间（完整时间在 `title`）；去掉待办/标的计数与免责声明 footer，
  只保留一个小号「AI 简报」标识。
- **TODO**：标题即依据入口，按日期单选筛选（全部/今天/明天/本周/以后/未定/已过期），
  不再渲染日期分组标题。
- **简报校验**：标的代码按基础代码匹配（`000877.SZ` 与原文 `000877` 视为同一标的）；
  模型调用失败自动重试一次，失败原因保留在 `lastError` 供排查。

### Migration

- 升级后看板初始为空；历史成功运行**不会补生成简报**，第一次新运行成功后开始出现卡片。
- 旧的失败简报在重启 dsh 后可重试；重试会按当前 prompt 版本重新生成。
- 不需要改任务或配置；未使用的模板、任务与运行记录保持不变。

## [2.16.1] - 2026-11-04

盘前公告补齐全市场覆盖：A 股、港股、美股自选股都要逐只给结论，不能只做 A 股；同时把东财公告
正文/PDF 定为公告事实的权威转载（`authoritative_reprint`），不再要求巨潮 PDF 作为前置，但
`verified_official` 仍只给官方域名核验。

### Changed

- **盘前公告覆盖 A/港/美全部自选股**：内置模板升到 version 2，明确按 A 股、港股、美股分市场
  查询、逐只给结论，指数单独一句；美股按上一交易日收盘后的盘后披露覆盖，完整美股盘前仍由
  20:30 的「美股盘前」任务承接。检索协议同步要求先按市场分组批量传 `codes`，不得把港股/美股
  标成「不适用」。
- **东财公告改为权威转载**：`eastmoney_announcement_body` 的正文/PDF 可作公告事实的权威引用，
  标注「公告原文（东财转载，`authoritative_reprint`）」；`verified_official` 的域名核验口径不变，
  `pdf.dfcfw.com` 仍不是官方域名。新增 `is_ai_summary` 回执：等于 1 时只是摘要，不能当全文；
  `done=true` 才叫全文。时分用列表 `published_at`，正文 `notice_date` 只有日期。
- **美股附件形态**：美股正文常为空，附件可能是 `.html` 而不是 PDF；PDF 交 `ocr`，HTML 用
  `web_retriever_fetch`，不再一律按 PDF 处理。
- **修正 `cls_telegraph` 的旧指向**：官方公告改指 `eastmoney_announcements`，零 key 备份改为
  `wscn_lives` / `eastmoney_724`。

### Migration

- 内置「盘前公告」任务会自动迁移到 version 2；若手动改过任务指令，需在任务编辑页恢复默认或
  手动补上 A/港/美全覆盖。
- 报告中的公告来源标注从「公告全文（东财转载）」改为「公告原文（东财转载，`authoritative_reprint`）」；
  `verified_official` 仍只在官方域名核验时使用。

## [2.16.0] - 2026-11-03

公告这条线换了默认来源：新增两个零密钥的东财公告工具（列表 + 分页正文），公告清单不再依赖 Wind
的自然语言检索，Wind 明确标成按次计费的深研备用；数据侧给每份 Dataset 加上宿主算出的时间覆盖
范围，自动化补上统一默认工作区、12 个月运行热力图与以宿主时钟为准的运行预算。

### Added

- **东财公告列表 `eastmoney_announcements`（零密钥）**：A/H/US 一次查一个市场、最多 50 个代码，
  按 `display_time`（北京时间）的日期窗过滤，返回标题、披露时间、分类、`art_code` 与详情页链接，
  用 `next_cursor` 翻页。最多扫描最近 5 页（500 条）；请求窗口早于扫描范围时在 `note` 里明确说
  「窗口未被覆盖」并给出最早扫描到的日期，不把不完整当完整。混合市场或代码形状不对直接报错。
- **公告正文 `eastmoney_announcement_body`（零密钥）**：按 `art_code` 读正文，上游约 5,000 字符/页，
  单次最多返回 4,000 字符，回执带 `next_offset` / `next_page` / `done` / `pdf_url`。美股公告正文
  常为空而只有 PDF，回执会明说并指向 `ocr`；港股是繁体原文。东财是官方披露的转载，权威引用仍落
  巨潮 / 发行人 PDF，回传标注「公告全文（东财转载）」。
- **Wind 与公告的分工写进工具描述与协议**：`wind_docs_announcements` 不再是公告清单的第一选择
  （实测会漏最新公告、混入关联方文件）；Wind 五个工具摘要统一加 `[计费]`，只在语义深研或东财
  覆盖不到时使用。`web_retriever` 的工具从 14 个增到 16 个，persona、两份协议 skill、能力表与
  README 计数同步。
- **`DatasetRef.time_coverage`**：宿主在落盘前从真实行里算最早/最晚时间（`column` / `from` / `to` /
  `format`），支持 `epoch_ms`、`date_string`、`datetime_string`；没有时间列时显式返回
  `format: "none"`，不拿 `captured_at` 或请求区间冒充。旧 Dataset 的 manifest 没有该字段时保持
  缺失。data_collector 必须原样转达，分析师据此判断「取到的数据是否覆盖请求窗口」。
- **腾讯实时行情带 `quote_time`**：交易所当地时间（北京时间）的最后成交时刻，与 `captured_at`
  （抓取时刻）分开；时间戳不可解析时整批响亮失败，不把坏时间写成空值。
- **投研自动化：统一默认工作区**：设置卡第二格顶部新增「默认工作区」下拉（宿主 `Menu` + 34px
  胶囊触发器，空 = 专属默认工作区），选项来自新接口 `GET /capital-automation/workspaces`
  （id / 标题 / 路径，路径按家目录缩写成 `~`）。任务自己保存的工作区仍然优先；默认工作区被删除
  或目录不可用时回退专属默认并 warn，不阻断运行。
- **运行历史 12 个月热力图**：任务页与运行页的历史卡从 30 天点阵改为 53 周 × 7 天的热力图，
  按浏览器时区聚合每日运行数，失败描边、进行中脉冲、hover 显示当日成功/失败/进行中明细；
  新接口 `GET /capital-automation/runs/history?days=371&tz=…` 拒绝非法天数与时区。
- **运行预算改用宿主时钟**：首条 prompt 增加「最晚结束」硬截止，并明确预算判断只能以
  `get_local_datetime` 的当前时间为准，不得用步数、等待次数或工具耗时估算。
- **UI/UX 设计规章入库**：新增 `docs/dev/ui-design.md` 并在 `AGENTS.md` §13 挂索引——下拉/日期
  一律用宿主件（禁原生 `<select>` / `<input type="date">`），尺寸、焦点环、token 与文案自查表。

### Changed

- **自动化 session 标题**：从 `[CapGen 投研自动化·<profile>] <任务名>·<id 后 8 位>` 改为
  `<MM-DD> <任务名> <id 前 8 位>`（月-日取触发时区），侧栏按时间读得出来，也不再把 profile 名
  重复到每个会话上。
- **专属默认工作区目录**：`<dsh home>/automation-workspace/<显示名>` →
  `<dsh home>/CapGen-automation-workspace/<profile 名>`；换显示名不再换目录，已注册工作区仍按 id 使用。
- **默认标记跟随设置**：`/meta` 的工作区列表里 `default` 现在指「实际会用的工作区」（设置里选中的
  那个），专属默认工作区另带 `dedicated: true`，方便设置卡把它作为回退项固定列出。

### Migration

- 公告能力不再需要 Wind Key；已有 Wind Key 仍只影响深研调用，不调用不计费。习惯用 Wind 查公告的
  会话会在 persona / 协议里被引导到东财；要按语义找段落时仍可显式用 Wind。
- 升级后首次运行任务或打开设置卡会注册新的 `CapGen-automation-workspace/<profile>` 目录；旧的
  `automation-workspace/<显示名>` 不会自动迁移，历史 session 仍在原工作区。想继续用旧目录，在
  「插件 → Capital Generation → 投研自动化 → 默认工作区」里选中它即可。
- 已保存任务的工作区 id 优先于统一默认工作区；把默认工作区删掉或目录移走，下次运行自动回退专属
  默认工作区，并在日志里点一次名。
- 运行历史口径从最近 30 天变为最近 12 个月，旧运行记录会重新出现在热力图里；页面需刷新一次以
  加载新的前端资产（`automation/client.js`）。
- `time_coverage` 只是新增可选字段：升级前落盘的 Dataset 不会补造覆盖范围，重新取数后才有；
  引用旧 Dataset 时按缺失处理，不要自己填。

## [2.15.1] - 2026-11-02

内置任务模板从三个扩到十六个：三份旧指令重写为「主体 / 覆盖范围 / 什么算做完」，新增 08:00 的
盘前公告补上晚间披露，盘后公告更名为当日公告（仍 16:00），每日复盘改为以自选股为主体；同时
补上港美股收盘与盘前、午间快照、组合周报与风险月报、自选股周检、行业周报、研究选题、财报
跟踪、下周事件日历与市场周报，并新增「组合」「监控」两个分类。数据纪律、分类输出结构与无人
值守策略仍由 preset / runner 提供，模板不再复制，也不点名工具。同一版修正了图表时间轴按 UTC
显示、A 股日 K 日期早一天的问题，并把调度器待命从任务通知里拆出来，改到页面底部「系统状态」，
任务通知只留任务事件。

### Added

- **盘前公告（08:00）**：补齐 16:00 之后到开盘前的晚间披露。覆盖上一交易日收盘后至运行时刻
  已披露的公告，先逐只过自选股（含已标持仓），再补权重股、行业龙头与政策相关的非自选股；
  逐条写标的、事项、关键数字、对基本面或交易的影响与开盘后要验证的点，按「开盘前必看 /
  只需知晓」两级排成清单；只写公告，不复述隔夜外盘与大盘行情，取不到写「未取到」。
- **午间快照（交易日 11:35）**：上午收盘的指数、两市成交额、涨跌家数与涨跌停、领涨领跌板块，
  自选股逐只写上午涨跌、量能与异动，加上午间已披露的公告与下午要验证的 2–3 个点；盘中数据
  可能延迟，注明采集时间，只写上午与午间。
- **美股收盘（周二至周六 07:00）**：三大指数与费半、利率与美元、原油与黄金，自选股里的美股
  与中概逐只写涨跌、量能与盘后异动，再给财报指引、宏观数据与对 A/H 的映射（只给条件）。
  按北京时间周二至周六触发，对应美股周一至周五收盘；美股休市直接说明。
- **美股盘前（周一至周五 20:30）**：今晚开盘前已知的财报与指引、宏观数据与事件、亚洲时段
  消息，以及自选股里的美股/中概动态，给出今晚最该盯的 3 件事。行情数据源不透出盘前盘后报价，
  模板明确要求盘前价格与期货取不到就写「未取到」，不拿昨收冒充盘前价。
- **港股收盘（交易日 16:30）**：恒生指数、恒生科技与国企指数，南向资金、成交与涨跌家数，
  自选股里的港股逐只写涨跌与异动，再给 AH 溢价与同日 A 股联动里的偏离。
- **组合周报（每周六 10:00）**：只认用户标记的持仓与自报权重，逐只写本周涨跌、成交与事件，
  再给单票 / 行业 / 市场 / 币种集中度、同向暴露与最大风险；没有标记就说明无法做组合层计算。
- **组合风险月报（每月最后一天 20:30）**：月度检查集中度、流动性、同向暴露与事件风险，有
  可靠数据才做简单情景或波动测算，数据不足标「未评估」，不填 0 也不称「安全」。
- **自选股周检（每周六 14:00）**：逐只过自选股，按「需要立刻准备 / 继续跟踪 / 可以移出」
  分级，理由看催化剂、流动性、重复暴露与证据是否还够，并写下一步该补什么。
- **行业周报（每周六 20:00）**：按可核实的行业/主题分类列本周领涨领跌、成交与资金集中度，
  解释驱动并点出自选股集中的行业与领涨方向的重合或偏离；市场周报只给板块轮动的一句话结论，
  行业与主题的细账不重复。
- **研究选题（每周日 14:00）**：从自选股与本周市场主线里挑 3 个最值得深挖的标的或主题，
  写清为什么是现在、核心问题、需要的证据与先做哪几步核查，不写成完整研报。
- **财报跟踪（每周日 16:00）**：过去一周已披露财报的营收、利润、毛利率与指引预期差、一次性
  项目与会计口径变化，加上未来两周的财报预约、一致预期与要盯的指标；没有财报就说明下一次
  披露窗口，不硬凑。
- **下周事件日历（每周日 18:00）**：自选股的财报预约、解禁、股东大会、分红与停复牌，加上
  宏观数据、重要会议与政策窗口，逐条写时间、影响与要提前准备什么。
- **市场周报（每周日 20:00）**：指数与量能、涨跌家数与风格、板块轮动的一句话结论、北向与
  两融、ETF 申赎等资金口径，给出市场状态、下周关键位与最大风险。
- **新增「组合」与「监控」分类**：`portfolio` 只处理标记持仓的组合层问题，`monitor` 负责清单
  与日历维护；服务端分类枚举、`/meta` 能力清单、页面筛选与标签、分类图标与配色同步。

### Fixed

- **投研自动化的上限一直保存失败**：保存路径写在了 `automation` 这一层容器上，而设置服务只接受逐个可编辑字段，所有写入都被拒绝（界面提示「没有保存成功」）。改成逐字段保存后，改完失焦即生效。
- **图表时间轴按北京时间显示**：时间轴的 epoch 刻度与十字线此前交给库按 UTC 格式化，A 股日 K 的日期会比实际业务日早一天；现在统一按 Asia/Shanghai 格式化（日 K 显示 `MM-dd`，分钟线显示 `HH:mm`），纯日期串仍原样显示。无时区的 `YYYY-MM-DD HH:MM[:SS]` 改按北京时间墙钟解释，`range` 的 date-only 边界按本地日历日计、`to` 含当日 23:59:59；已生成的图不变，重新出图即按新口径。

### Changed

- **插件设置拆出独立的「投研自动化」格**：原来压在「数据源」底部的检查间隔、最长运行时间、空闲超时、
  步骤与工具调用上限、通知开关，整组移到与「数据源」「精选 Skills」平级的第二格，并按「调度 / 单次
  运行上限 / 通知」分组；「数据源」只留五把密钥与本机直连回退。上限改成整数输入，清空或越界会在
  标题右侧点名允许范围（带毫秒 / 分钟 / 步 / 次），失焦后回填已保存值、不写回配置；「调度间隔」
  「wall-clock」两个内部说法改为「自动检查间隔」「最长运行时间」。范围同步收敛为：最长运行
  5–120 分钟、空闲 1–30 分钟、步骤 100–2000、工具调用 100–5000；最长运行时间的默认值从 30 分钟
  提到 60 分钟（午间任务可能跑满半小时）；保存失败时的提示改成一句人话「没有保存成功，请再试一次」。
  已保存的值不受影响，调度与运行上限仍是任务级设置优先。
- **通用设置里的运行上限成为未单独设置任务的默认值**：内置模板或自定义任务没有单独改过上限时，
  直接跟随「投研自动化」里的值，改通用设置会同步生效；任务高级设置里改过的值仍然优先，把某项改回
  与通用值相同就恢复跟随。新建任务表单也以通用值为初始值。
- **盘后公告 → 当日公告（仍 16:00）**：改名避免「盘后」被读成当晚公告已出齐。指令与交付不变：
  截至运行时刻的当日已披露公告、次日复核清单、信息截止与待披露的已知事项。
- **早间资讯（08:30）**：开头先列今早最该知道的 3 件事，再逐档覆盖隔夜外盘、大宗商品与汇率，
  国内外宏观、政策与监管，自选股（含已标持仓）从昨收至今的新闻、异动与昨夜公告中会改变开盘
  判断的部分，以及今日披露、解禁、股东大会、数据与会议日程。每档必须有结论：确实没有写「无」，
  取不到写「未取到」并说明缺哪一块；自选股逐只过，没有新信息的并成一句。公告明细交给盘前公告，
  早间只留会影响开盘判断的那几条。
- **每日复盘（20:00）**：指令改为以自选股（含已标持仓）为主体，逐只写当天有变化的标的
  （价格、量能、公告或消息）、驱动与风险信号，按「需优先复核 / 继续跟踪」分级；指数、量能
  与板块轮动只作解释个股的背景，明日观察条件要落到具体标的与触发点。
- 内置指令不再点名 `get_watchlist` 一类工具或角色：运行固定在自动模式，工具面由 preset 与
  运行期决定，写死工具名反而会在换实现时失效。
- **任务通知只留任务事件**：`scheduler_standby` 不再写通知记录（旧实现会按 10 分钟一条刷屏，
  并在 200 条上限下挤掉真实运行失败）；页面底部新增「系统状态」展示定时调度与交易日历的当前
  状态、最近一次中断及折叠的技术原因，调度待命与租约失效不再进任务收件箱。
- **通知 API 增加 `scope`**：`GET /notifications?scope=task|system|all` 与
  `POST /notifications/read` 的 `scope` 默认 `task`；未读计数与「全部已读」默认只处理任务事件，
  `scope=system` 只用于诊断查看旧 `scheduler_standby` 记录。
- **通知开关联动**：关闭「写入任务通知」后，失败/成功两个开关置灰，避免看起来还会通知；
  调度与日历的 banner、通知文案改成「当前窗口没有定时调度权」「暂时无法确认交易日」等
  可操作的说法。

### Migration

- 已添加的内置任务若没改过标题或指令，下一次读取就用新文案；自己改过的保留，想回到新版模板
  可在任务详情点「休眠并恢复默认」。盘后公告改名为当日公告只改默认标题，任务 id 与运行记录不变。
- 新增的十三个模板默认是未添加状态，需要在模板区点「添加」后才会按各自日程运行；只想用原来的
  三个交易日任务就不必添加。
- 当日公告仍是 16:00；单独改过触发时间的不受影响。16:00 时当日披露窗口尚未结束，模板会标注
  信息截止与待披露部分，晚间披露由次日 08:00 的盘前公告收口；想一次看全当日公告，可把
  当日公告时间改到 21:00 前后。
- 周末 / 月末模板用固定本地星期与月末触发，不受 A 股交易日历影响（周五休市也不会整周跳过）；
  美股收盘按北京时间周二至周六 07:00、美股盘前按周一至周五 20:30 触发，对应美股的收盘与
  开盘时间。
- 美股盘前不承诺盘前报价：数据源不透出盘前盘后行情，模板只写有来源的盘前财报、宏观事件与
  消息；需要盘前价格时以券商或交易所页面为准。
- 投研自动化的步骤 / 工具调用下限抬到 100、工具调用上限收到 5000：profile 里已保存的越界值
  不会报错，运行期按新边界生效，之后可在「插件 → Capital Generation → 投研自动化」里重新填写。
- 最长运行时间的 60 分钟只是新默认值：profile 里已经保存过 30 分钟的保持 30，想延长到 60 可在
  「插件 → Capital Generation → 投研自动化」里直接改，区间仍是 5–120 分钟。
- 以前保存过任务上限的任务（内置模板覆盖或自定义任务）保留原值，不会自动跟随通用设置；在该任务
  的高级设置里把上限改成与通用值相同即可恢复跟随。

## [2.15.0] - 2026-10-31

宿主基线从 `0.2.1-rc.3` 抬到 `0.2.1-rc.5`；同时修掉互动易问答列表的时间列解析——站点在提问与
回复里混用绝对时间与相对时间，旧实现只认三种写法，遇到新写法整页失败。

### Fixed

- **互动易（`sseinfo_qa`）时间列认全站点写法**：绝对时间（`2026年09月18日`、`2026-09-18`、
  `2026/09/18`）、`今天` / `昨天` / `前天`、`N秒|分钟|小时|天前`、`MM-DD HH:MM`（跨年回退）、
  只有 `HH:MM`、`刚刚` / `刚才` 都按北京时间归一成 `YYYY-MM-DD HH:MM`；非法日期、非法时刻与
  超长相对量返回 `undefined`，由整页解析响亮失败，不再把格式漂移变成一列空值或错日期。

### Changed

- **`peerDependencies` 的 `dsh-skill` / `dsh-skill-filesystem` 改成精确 pin `0.2.1-rc.5`**：
  这两颗是运行时值导入（`FileSystemSkillProvider`），与宿主同版才不会有"插件带 rc.5 的 provider
  接 rc.3 的 skill 服务"这种跨版本组合。`devDependencies` 与 lockfile 同步到 rc.5。
- README 基线徽章、CONTRIBUTING、CI 安装版本、preset 维护文档同步到 rc.5。

### Migration

- **本次必须换宿主版本**：先 `dsh --version` 确认为 `0.2.1-rc.5`，再安装或更新本插件。在 rc.3 上
  安装本版会被宿主的插件兼容预检直接拒绝；反过来，若先升宿主而插件仍是 2.14.1，启动时该插件行
  会被禁用（stderr 一行 `disabling profile plugin ...`，界面上模式与工具整体消失），执行
  `dsh plugin --profile <profile> update @v587d/capital-generation` 后重启即可恢复。
- 升级宿主或插件后都需**重启宿主再新建会话**：已在内存里的旧客户端 bundle 与新宿主不混用。
- 互动易时间列修复无需迁移：已存 Dataset 的列值不变，下一次 `sseinfo_qa` 取数按新解析写入。

## [2.14.1] - 2026-10-30

投研自动化两处交互收尾：每周多选菜单去掉冗余的「完成」项，新建任务弹窗收窄到 600px。

### Fixed

- **每周菜单去掉「完成」**：星期多选在点击选项时立即生效，菜单本来就会在点击外部或按 Esc 时关闭；
  底部的「完成」按钮是重复的收起动作，已删除。
- **新建任务弹窗收窄**：弹窗宽度从 720px 调整为 600px，触发器与任务指令编辑区随内容区一起收窄，
  不再占用过宽的屏幕空间；其他确认 / 通知弹窗宽度不变。

## [2.14.0] - 2026-10-30

投研自动化触发器重做：新增单次运行、月末与 29–31 日，并把规则选项收进频率与时间之间的下拉菜单；
任务指令改为固定高度纯文本编辑框，右侧配置栏加宽后与左侧等高。任务分类同时成为唯一输出侧重来源，
旧的 `mode` 与内置模板长指令在升级时自动清理。

### Added

- **单次触发（once）**：触发器新增「单次 + 日期」，只命中指定日期一次，不受 400 天扫描窗口限制；
  日期已过且任务仍启用时显示「单次任务已结束」，未来日期因非交易日被跳过时显示「单次任务不会运行」；
  默认日期取指定时区的下一工作日（仅交易日开启时），避免默认落在周末后被静默跳过。
- **每月日期扩展**：`dayOfMonth` 支持 1–31 与 `'last'`；没有 29–31 日的月份跳过，月末按当月最后一天命中。
- **触发器菜单化**：频率下拉（每天 / 每周 / 每月 / 单次）在左、时间在右，规则控制夹在中间；每天留空，
  每周是多选星期菜单（7 天 + 工作日 / 周末 + 完成），每月是单选日期菜单（1 号 / 月中 / 月末 / 自定义，
  自定义以 4 列网格级联 1–31 日），单次是日期输入；切换频率时触发器高度稳定。
- **任务指令固定高度编辑框**：改为 contenteditable 纯文本编辑框，去掉原生 textarea 的拖拽手柄，粘贴
  强制纯文本；右侧配置栏加宽到 420–520px，桌面下与左侧指令区等高；任务说明也改为固定两行高。

### Changed

- **任务分类成为唯一输出侧重**：删除 `mode` /「输出侧重」与「执行模式」提示，任务分类同时决定输出结构
  与通用侧重；prompt 明确「任务指令是唯一可执行指令」，标题、说明与 profile 名称按 JSON 引号串嵌入，
  换行不能伪造指令段。
- **内置模板 v3**：三份模板的旧长指令收敛为启动句；升级时只清理仍属于旧模板的覆盖层（旧指令、旧说明、
  遗留 `mode`），保留用户真实改过的标题、触发与工作区选择，避免旧快照钉死后续模板修复。
- **触发器适配**：`meta.execution.cadences` 增加 `once`；修改触发规则时仍重置调度锚点，旧任务不受影响。

### Migration

- 既有 daily / weekly / monthly 触发器无需迁移；每月 1–28 日照旧，29–31 与月末为新增可选值。
- 旧任务记录里的 `mode` 在读写入口被剥离；内置模板记录升级到 `definitionVersion: 3`，旧模板指令与说明
  被刷新，`workspaceId` 等真实覆盖保留。

## [2.13.2] - 2026-10-29

投研自动化任务详情与选择器的一轮可用性收敛：去掉重复信息、统一运行入口，并让下拉与宿主设置一致。
只改客户端呈现，API、状态机与存储契约不变。

### Changed

- **任务详情收敛**：头部不再重复分类 / 日程摘要；概览四张卡按未添加、暂停、运行中、失败、跳过
  区分，未添加或暂停不再展示不会触发的下次运行日期；删除重复的整块「日程」；「最近 3 次运行」
  只保留摘要，链接「完整记录」留在本任务运行记录页签；错误条数移到「工具调用」之后，右侧改为
  「打开 session」主按钮并带外链图标；运行中保留「取消运行」。
- **执行环境去内部化**：运行模式只显示「自动模式」，不再暴露 `capital-generation` 内部 preset id；
  概览移除执行策略长文与预算子树说明；技术信息直接展开、与上方信息用分隔线隔开，去掉版本号，
  并补充 profileKey / 工作区来源的说明。
- **下拉统一为宿主设置同款**：投研自动化的触发频率、每月日期、工作区、分类、输出侧重等 8 个原生
  下拉全部改为 DSH 通用设置的填充胶囊按钮 + 官方 Menu，支持选中勾选、键盘走位、Esc / 点外部关闭
  和 portal 浮层，避免被弹窗裁切。

## [2.13.1] - 2026-10-28

投研自动化补上一轮可用性与可观测性：任务页和运行历史重做，交易日历改用深交所官方休市日历；
进程重启或插件卸载后，已结束的回合不再被误记为未知。另修正 Wind EDB 的取数指引。

### Changed

- **投研自动化页面重做**：任务页增加最近 30 天运行历史、运行中任务、分类筛选与搜索；模板区、
  任务详情、运行页和通知中心统一版式。首次打开先显示与最终布局同轮廓的骨架屏，不再先闪
  「还没有任务」；模板用「添加」，与「立即运行」分开。
- **交易日历改为深交所官方休市日历（无需 API Key）**：按月拉取并缓存
  `<dsh home>/storages/capital-automation-calendar/szse.json`；已公布月份覆盖内置表，未公布月份
  回退内置表，覆盖不足 30 天时页面提前告警。交易所公布新一年安排后自动接上，不再需要改代码补表；
  `tradingDaysOnly` 的 fail-closed 语义与 occurrence 计算不变。
- **Wind EDB 取数改为中文问句优先**：已知指标直接走 `wind_edb_query` 的中文问句，不再要求先
  `wind_edb_search` 拿 code；两个能力都按次消耗上游积分，检索只用于不确定指标名或需要候选清单时。

### Fixed

- **重启或 runtime 卸载把已完成回合误记为未知**：`turn/start` / `turn/end` 现在把回合边界写入
  `turnState`；恢复时按已结束回合的原始终态收口，只有没有回合边界的运行才记
  `unknown_after_restart`，并继续保持不自动重试。
- **日历刷新在途时提前烧掉当天 occurrence**：启动先等一次日历就绪，刷新未完成时顺延到下一 tick
  再判定，不把慢请求误判为「日历不可用」并跳过当天任务。

## [2.13.0] - 2026-10-27

新增 CapGen 投研自动化，目前还在实验阶段，存在诸多不稳定。

## [2.12.0] - 2026-10-26

宿主基线从 `0.2.1-rc.2` 抬到 `0.2.1-rc.3`。rc.3 只改客户端界面与 DeepSeek 模型列表，本插件消费的
扩展面（配置卡片、自选股弹窗、图表卡片、交付事件）逐条核对后没有形状变化，工具与数据契约不变。

### Changed

- **`peerDependencies` 的 `dsh-skill` / `dsh-skill-filesystem` 改成精确 pin `0.2.1-rc.3`**：
  这两颗是运行时导入（`FileSystemSkillProvider`），与宿主同版才不会有"插件带 rc.3 的 provider
  接 rc.2 的 skill 服务"这种跨版本组合。`devDependencies` 与 lockfile 同步到 rc.3。
- README 基线徽章、CONTRIBUTING、CI 安装版本、preset 维护文档同步到 rc.3。

### Migration

- **本次必须换宿主版本**：先 `dsh --version` 确认为 `0.2.1-rc.3`，再安装或更新本插件。在 rc.2 上
  安装本版会被宿主的插件兼容预检直接拒绝；反过来，若先升宿主而插件仍是 2.11.1，启动时该插件行
  会被禁用（stderr 一行 `disabling profile plugin ...`，界面上模式与工具整体消失），执行
  `dsh plugin --profile <profile> update @v587d/capital-generation` 后重启即可恢复。
- rc.3 的 New Session 会复用 Workspace 里的空白会话：**更新插件后先重启宿主再新建会话**，
  否则复用到的空白会话仍保留创建时的 preset 组合。

## [2.11.1] - 2026-10-26

### Fixed

- **财联社快讯在 50 条时必然解析失败**：具名来源沿用了 HTML 回退的 10 万字符上限，
  `cls_telegraph limit=50` 的真实响应 106,106 字符被截断后报 `Unterminated string`。
  具名来源改用独立上限（262,144 字符 / 1 MiB），截断时点名体积原因而不是 JSON 语法错误。
- **5003 被当成可重试失败**：`financial_indicators` 描述补明该码是报告期尚未入库的数据缺口
  （实测 2026-3 全市场均如此），不要 `force_refresh` 重试。

## [2.11.0] - 2026-10-26

精选 Skills 收敛为「运行时只带 Markdown」：取数方式从 70 颗正文里移出，改由角色系统提示的
`capital:data-contract` 一处说明；非 catalog skill、脚本、取数服务端与上游仓库材料从仓库删除，
纯公式脚本移到 `selected-skills/reference-algorithms/`（git-only、不随包、不执行）。

### Changed

- **新增角色系统提示 `capital:data-contract`**：需要数据时向宿主的委派通道提请求（结构化数据 →
  `data_collector`，网页与披露文件 → `web_retriever`，已有 Dataset 的计算 → `data_junior`），
  请求写清标的、证据类型、字段或章节、期间与 as-of；返回必须带出处与缺口，缺字段就点名并停止。
- **70 颗精选 Skill 只声明 `## Evidence request`**：正文不再写服务商、URL、密钥、下载步骤或脚本命令。
  `macro-event-analysis` 与 `market-regime-analysis` 清掉服务商接口页后进入可选清单（68 → 70）。
- **参考实现单独存放**：43 份 `calculate.py` 与 trading 的共享计算模块移到
  `selected-skills/reference-algorithms/`，文件头标明来源与"不执行"，并新增静态闸门禁止 I/O 与网络。

### Removed

- **非 catalog skill**：注册根下的未收录条目与 claude 快照的未登记条线（含四份 agent 角色副本）全部出仓，
  发布包里不再出现"能勾但没用"的正文。
- **执行面与仓库材料**：MCP 取数服务端、fetch 脚本、PPT 生成器、`install.sh`、CI/站点、评测夹具、
  `buffett` 的 `framework.py` 与 `openai.yaml`，以及各快照的 README/CHANGELOG 等上游文档。
- **`.npmignore` 机制**：非运行内容不再是"挡在包外"，而是从仓里删除；`test/packaging.test.mjs`
  改为发布清单白名单，出现白名单之外的文件即红。

### Migration

- 升级后请新开会话：角色系统提示多了一节 `capital:data-contract`，旧会话不会重读。
- 已勾选的技能若属于被删除的非 catalog 项，设置里会自然消失；catalog 只列 70 颗可选方法，
  原有 68 颗的勾选状态不受影响。

## [2.10.2] - 2026-10-25

精选 Skills 设置卡片完成一轮样式与交互改版；README 补充独立 `capital` profile 的安装与启动建议。
工具、配置与数据契约不变，旧配置与会话不需要迁移。

### Changed

- **精选 Skills 设置卡片**：tab 只写「精选 Skills」；开关改名「智能装载 Skills」，打开后筛选条与逐项
  清单一起收起。筛选条移到清单上方，按「Skill 特点」与「适用预设」两维取交集，计数随另一维度现算；
  预设名改用选择器里的自动模式 / 行情专家 / 资讯专员 / 分析师 / 绘图专员，其中行情专家与绘图专员
  当前不加载精选 Skills，置灰显示 0。
- **Skill 列表**：移除「复制 /技能名」与「详情」按钮，点击技能名打开原文弹窗；Skill 特点与适用预设
  标签移到名称右侧并用中性色 / 信息色区分，简述、何时使用与关键词统一排版。
- **README**：Linux / macOS 安装示例改用独立 `capital` profile，并补充
  `dsh --profile capital --port 8888` 的启动建议，避免与默认 `web` profile 的设置互相影响。

## [2.10.1] - 2026-10-25

精选 Skills 增加**自动模式**，并把内置流程协议与分析方法层解耦；无 Dataset 的假设建模也交给
`data_junior` 执行。默认仍是手动模式，旧配置、旧会话与工具契约不变，不需要迁移。

### Added

- **精选 Skills 自动模式**：新增 `selectedSkillsMode: manual | auto`，默认 `manual`。`auto` 按执行
  角色开放该角色全部方法、运行期忽略逐颗勾选；`manual` 仍只给已勾选的方法。设置卡片增加模式开关，
  `auto` 下页签标「自动」、逐颗勾选只读、复制技能名全开。
- **精选方法角色目录**：68 颗方法按 `main` / `data_junior` / `web_retriever` / `data_analyst` 分发，
  实测目录为主 37、数据分析 40、检索 8、取数与绘图 0；目录与 `get()` 使用同一道角色闸门，越界加载
  会被拒绝。
- **使用反馈与审计**：运行期记录实际加载的方法（原生 `skill`、PTC、`/name` 三条路径），主/子 Agent
  的最终答复可看到本轮加载项；`skill-usage-report.mjs` 新增 `--catalog`，`--session` 同时接受完整
  `session-…` 与裸前缀，`--strict` 在最终答复漏点名时退出 1。
- **无 Dataset 的假设建模**：主 Agent 把 DCF、估值、三表、情景、敏感性等建模交给 `data_junior`，
  即使不取数也由它执行；子角色新增 `model_input_gap` / `model_result` 契约，缺关键输入时列缺口，
  不编造市场数据、不写买卖建议。
- **协议层与方法层解耦**：精选短清单明确内置 `capital-*` 是**流程协议**（工具委派、证据门、回传与
  输出形状），精选 Skill 是**分析方法层**（分析步骤、公式、检查清单）；六个内置协议顶部写明定位与
  按角色加载的方法落点。任务同时命中时两层都加载，协议不替代方法，方法也不改写协议。

### Changed

- **最终答复引用**：本轮实际加载的精选方法必须出现在最终答复的「使用的方法」一节，并以程序账本
  为准；模型自报不算，漏点名会被 `--strict` 抓到。
- **编排与路由**：委派路由表补上“无 Dataset 的假设建模 → `data_junior`”；主 Agent 只给假设与口径，
  不自己算。一句话算术仍由主 Agent 直接回答，不会为每个算式创建子 Agent。
- **主 persona 收尾**：被唤醒且无新增信息时，明确禁止写「无新增信息」「结论见上」这类可见占位句；
  要么真正空回复，要么重发一份自足总结。

### Fixed

- **组合复盘只载内置协议**：解耦后真机复测同时加载 `capital-portfolio-review` +
  `portfolio-review` + `portfolio-concentration`，最终答复点名 2/2。
- **10-K 深读只载检索协议**：真机复测 web_retriever 同时加载 `capital-web-protocol` + `10k-digest`；
  SEC 直连仍被 WAF 阻塞，端到端未通过，但方法层已命中。
- **`--session` 完整 id 不可用**：报告现在接受用户从日志里复制的 `session-…` 形式，不再只认裸前缀。

## [2.10.0] - 2026-10-23

自动模式收口为**单轮等待 + 一次交付**：主 Agent 委派后等整棵子树收敛，再把结论和图表一次交到最后
一轮；同时补上图表交付去重/标题校验、可读文件名，以及数据窗口、成交量单位与财务口径的硬规则。
本插件自己的工具与数据契约不变，不需要改配置。

### Added

- **自动模式单轮等待**：主 Agent 新增 `wait_for_agents`（仅根会话）。委派或发消息后先等整棵子 Agent
  树收敛，子角色回传在同一轮内处理，不再每条回执都单独落成一个可见轮次。
- **四态回执**：`all_settled` / `message` / `user_input` / `timeout`；`timeout` 会列出仍在运行的
  子 Agent，既不是完成也不是失败。
- **图表交付质量闸门**：`present_charts` 登记前按 `dataset + kind + 标题` 去重，并校验标题里的
  6 位股票代码与 dataset 一致；重复图/错标题图进 `failed`，不再进入交付卡片。
- **可读图表产物与读图指引**：新图文件名带股票代码/ASCII 标题词与图形类型（如
  `300803-kline-ab12cd34.html`），HTML 顶部补图形类型、来源、时间字段和横轴/纵轴/序列/K 线说明。

### Changed

- **等待不再以可见等待行结束回合**：主 Agent 先调用 `wait_for_agents`；`message` / `user_input`
  先处理后继续等，`all_settled` 才进入逐行对账，`timeout` 才写等待行。等待期间仍禁止外部检索、
  反复 `list_agents` 与轮询。
- **单轮等待只归根会话**：`tools/orchestration` 只挂在根 preset；子 Agent 继续用 `send_message`
  回传，不能等待兄弟或父 Agent。
- **派生统计算子收紧**：`N 日` 一律按最近 N 个交易日计算；MA20/10 日高不再用自然日窗口，成交量
  明确按股展示，量比注明分母是否含当日。
- **财务与估值口径对齐**：`operating_income` 与媒体“营业总收入”、H1 累计与 Q2 单季、归母与
  净利润、结构化扣非与媒体扣非分开标注；PE/PB/PS/PCF 并列，倍数分化时写“估值分化”。
- **Specialist 调度收紧**：单次最多 8 个并发，使用 `Promise.allSettled`，按
  `dataset_id + chart_source_ref` 记录成功并只重试失败项，禁止重发已成功图表。

### Fixed

- **MA20/10 日高窗口错误**：修复把 12 个交易日当 MA20、8 个交易日当 10 日高的问题；同类问题
  在 data_junior 的派生统计与主 Agent 的结论复核中都会被协议拦下。
- **成交量单位误写**：A 股 `history.volume` 原值为股，不再写成“万手”。
- **H1/单季与扣非混用**：不再把媒体 H1 营业总收入与结构化 Q2 `operating_income` 放在同一增速
  对比，也不在“扣非缺失”的同时引用媒体扣非。
- **重复 K 线与错标题图**：`present_charts` 不再接受同 dataset/kind/标题的重复图，也不会把
  “同花顺 300803”这类标题登记进交付卡片。
- **Specialist 并发失败吞任务**：`Promise.all` 遇到并发上限错误时不再吞掉整批，失败任务可被
  单独重试；已成功的 K 线不再被重复创建。

## [2.9.2] - 2026-10-23

`data_junior` 接入官方 PTC（`run_code`）：内层工具调用压进一段程序，多 Dataset 并发、`too_large`
收窄与 skill 读取不再逐次往返模型。实机同类任务由 15 分钟级降到 2–3 分钟级；工具、数据契约、
用户配置与宿主基线都不变。图表交付的收尾闸门同时修复结算通知竞争与同轮重复写入。

### Added

- **分析师的 PTC 执行面**：`data_junior` 只保留 `run_code` 直调，Dataset / skill / 出图委派 /
  回传都通过 SDK `tools.*` 在程序内完成；不再挂 bash / pwsh，同时保住了“不读原始行”的边界。
- **多 Dataset 并发与 `too_large` 自愈**：同一程序里可以 `Promise.all` 多份 `describe_dataset`；
  结果过大时按 hint 收窄后继续，不再多开模型轮次。
- **PTC 会话报告**：`npm run ptc:report` 汇总 `run_code` 段数、`Promise.all`、skill 打印、
  `too_large` 与并发窗口，供实机验收。

### Changed

- **分析师提示词与三册协议同步 PTC 写法**：第一次加载协议就明确 skill 也要在 `run_code` 内用
  `tools.skill`，不要直调原生工具；查询、profile 与可视化协议同步程序内调度。
- **图表交付继续由收尾流写入**：`present_charts` 只记录清单，宿主在最终答复前统一落
  `deliverables/presented`；结算通知不再阻塞收尾，且同一 exchange 不会重复写卡。

### Fixed

- **图表卡在结算通知竞争时丢失**：子 Agent 的 `subagent-settled` 通知在收尾流中途到达时，
  不再被当成“还有待处理消息”；通知同时清掉已结算的直属子 Agent。
- **同一轮重复交付**：后续 `finish` 帧缺少 `turn` 时不再写第二张卡。
- **直调 skill 误调用**：软约束已把 `tools.skill` 提到第一次加载协议处；模型仍可能试错一次，
  宿主拒绝后会自愈，不影响结果。

## [2.9.1] - 2026-10-21

修复实机 `dsh web` 反馈的两处收尾体验：图表交付不再散落在等待轮，最终答复不再只剩一句
“分析已完成…见上”。不需要用户改配置，也没有宿主版本变化。

### Added

- **`present_charts` 收尾交付步骤**（仅主 Agent）：`render_chart` 出图后只回 `chart_ref`，主 Agent
  在写最终答复前一次性登记本轮全部图表，卡片因此落在**最后一轮**答复末尾的「本轮文件改动 /
  交付」行；refs 因上下文压缩丢失时可用 `task_id` 兜底。
- **图表登记支持按 task 回查**：registry 记录标题，并可按 root session / 工作区 / task 列出；
  fork / branch 出来的顶层会话仍能解析并登记自己子 Agent 出的图。

### Changed

- **自动模式不再在出图时自动登记交付**（单体载体保留）：旧行为会把卡片写进主 Agent 等待子 Agent
  时所在的中间轮，DSH 折叠后用户容易错过。
- **最终答复必须是自足总结**：禁止“分析已完成 / 结论见上 / 如上”一类指针式收尾；被结算通知
  唤醒且无新信息时，要么不输出可见正文，要么重发一份自足总结。
- 收口顺序写进人设与编排协议：委派全部结算 → 对账通过 → `present_charts` → 最终答复。

### Fixed

- fork / branch 顶层会话的 `parentSession` 是 seed 谱系，不再被当成委派链往上走（否则图表会
  登记到被 fork 的旧会话，且 root 自己解析不到 `chart_ref`）。
- 交付登记不再把内部记录字段 `owner_cwd` 混进模型可见回执。

## [2.9.0] - 2026-10-20

新会话选择器收敛到三个用户模式：**自动模式 / 行情专家 / 资讯专员**。分析师与绘图专员继续注册，
但从选择器和预设管理里隐藏，只由自动模式按需委派。结构化数据的质检与可视化 gate 同时改成
**每份数据必经**：用户提不提图，都不再决定是否派分析师。宿主要求从 DSH`@0.2.0-rc.2` 抬到
`@0.2.1-rc.2`，**本次必须换宿主版本**。

### Added

- **三个用户模式**：新会话选择器最前面依次是「自动模式」「行情专家」「资讯专员」，排在官方
  `standard` / `ptc` / `minimal` / `cordis` 之前。官方模式仍保留在下方。三张卡片各有模式说明与
  适用场景，不再把内部角色当成可独立完成的玩法。
- **自动模式成为完整研究入口**：主 Agent 统一调度行情、资讯、质检与绘图角色，最后汇总证据、
  来源与局限后直接答复用户；它自己仍然不取数、不画图。
- **每份结构化数据必经分析师**：收到一份行情 / 财务数据就交给分析师做结构、时间轴、缺失与基础
  统计检查，并完成可视化 gate。用户是否提图只影响 gate 的结论，不是派分析师的触发条件。
- **两个可单独使用的专用模式**：行情专家可以单独取数并拿到数据引用，资讯专员可以单独查公告、
  新闻与互动平台材料。两者都只做自己那一段，不替用户做投资判断。
- **README 与角色说明重写**：快速上手、模式选择、数据质检与图表边界按当前行为重写，并换了
  新会话选择器与「Agent 预设」设置页两张截图。

### Changed

- **角色名称统一**：原「Capital 模式」改为「自动模式」，原「市场行情」改为「行情专家」，
  原「资讯搜索」改为「资讯专员」，原「初级分析」改为「分析师」，原「可视化图形」改为「绘图专员」。
  显示名变化不影响历史会话，会话仍按原身份恢复。
- **分析师与绘图专员从选择器隐藏**：两颗内部角色仍在预设注册表里，委派行才能按身份创建它们；
  新会话的远端列表与预设管理不再展示，避免用户误开一个没有取数入口的空会话。
- **「不要图」只收窄出图，不跳过质检**：明确说不要图时，分析师仍完成 profile 与 gate 结论，
  只是不创建绘图专员；回传里会写明未出图是委派收窄，不是数据不支持。
- **角色人设与协议去重**：修正五颗人设之间互相矛盾或过时的说法，包括一次性 / 异步子 Agent、
  宿主工具可见性、结算通知与完成判定、重试次数、标签复用，以及 `data_analyst` 已停用却仍被
  当作可用角色的旧描述。长协议继续按册放在 skills 里，人设只留每轮硬规则。
- **装配适配 DSH 0.2.1**：委派行只保留 `agentPreset` 指针，角色人设与工具面回到各自的 preset；
  每颗角色只挂自己需要的工具族，运行期不再维护名字级 allow 清单。用户可见结果是：单独打开
  行情专家或资讯专员时，工具边界与自动模式委派时一致。
- **数据角色说明同步实现**：`data_collector` 的能力数从 69 更新为 128，补齐 Wind 三条与
  FTShare 34 条的口径；网页检索能力表里腾讯的条数改为 9。

### 迁移说明

- **必须先升级 DSH 到 `@0.2.1-rc.2`**。0.2.0 及更早版本不接受本版的角色 preset 形状（委派行
  不再携带 persona / toolFilter），升级前会看到 preset 装载失败，或整个插件被宿主跳过。升级宿主
  后更新本插件，并新建会话。
- **已有的五把密钥、卡片设置、精选 Skills 勾选、自选股清单与持仓标记全部照旧**，不需要重设。
- **之前直接选「初级分析」「可视化图形」的用户**：这两个入口不再出现在选择器里，旧会话仍能
  按原身份恢复；新任务请在自动模式里提出，由主 Agent 委派。
- **行情专家的数据仍只属于当前会话**：单开行情专家拿到的数据，别的会话或自动模式读不到。
  要做完整研究，直接在自动模式里提问。
- **提图不再是派分析师的开关**：无论要不要图，结构化数据都会先质检；明确不要图时只是停在
  出图之前。图表的交付方式没变，仍作为本轮交付物出现在会话里，可在侧栏查看或离线打开。
- `data_analyst` 继续停用，不参与选择器与委派。

## [2.8.3] - 2026-10-16

接入**期货与贵金属**：数据收集能力 **118 → 128** 项（新增 10 项），仍来自 FTShare（非凸科技）免费档。
宿主要求与 2.8.1 相同（DSH`@0.2.0-rc.2`），**不必换宿主版本**；密钥沿用「插件」页卡片上 2.8.2 补的那一格。

### Added

- **合约与要素两颗**：某交易日全部在册期货合约清单（六家期货交易所 + 银行间债券远期），以及单只合约的
  交易单位、合约乘数、最小变动价位、保证金说明、上市与摘牌日、交割方式。⛔ 这两张表**每只合约给两份副本**
  （实测一个交易日 1812 行、其实只有 906 只合约），取数时会点名这件事——按行数报"多少只合约"会正好翻倍。
- **行情与结算五颗**：单只合约的日/周/月/季 K 线（每手成交额与持仓量都在，成交额经乘数与收盘价交叉核对
  确定是元）、每日涨跌停价、每日结算参数（结算价与投机/套保四档保证金率）、交易所仓单日报、
  主要品种交易周报（周成交量、成交额、持仓量与同比环比；成交额经同样方式核对确定是**亿元**）。
- **指数与持仓排名两颗**：南华商品期货指数日 K（本仓第一次有商品指数序列）、东方财富期货会员成交持仓排名
  （一只合约 × 一家会员一行，含成交量、多头、空头、净多、净空五组排名与持仓，以及增减仓排名）。
- **贵金属价格一颗**：AU9999 与 XAUUSD 两条日度序列。这一家实测只有这两个代码有数，且两条都停在
  2026 年 8 月中旬——问"最近一周的金价"会拿到空，那不是取数失败，说明里写清了。
- 三处上游口径差异由插件自己填平，使用者不用管：合约代码的交易所后缀**同一所写法不止一种**
  （清单给 `.CFE` / `.CZC`，涨跌停与结算给 `.CFX` / `.ZCE`，而行情只认全称），会员持仓那一族对大小写
  敏感且广期所的真名是 `gfe`（照常规写 `GFEX` 会静默拿到零行），周报的同比列上游把键名拼错了。
- 每一项都按上游真实返回逐列核验后才登记：单位、哪些列可以为空、当日数据要 20:20 之后才开放这类采集时点
  都写进该项说明；上游文档与实测不符的地方以实测为准并点名。免费档限流（10 QPS / 突发 20）由出口节流守住。

### 迁移说明

- **不需要任何动作**。已有的五把密钥、卡片设置、精选 Skills 勾选、自选股清单与持仓标记全部照旧。
  没配 FTShare 密钥时，这 10 项仍在能力目录里，但每次取数都会点名 `FTSHARE_API_KEY` 失败，其余来源照常。
- **仍未覆盖**：期权（这一家的免费档与全量接口表里都没有这个域，不是待办）、中金所的每日结算参数
  （实测返回零行，同一天同品种的涨跌停价有数）、银行间品种的行情端（清单里有那 64 只，行情取不到）、
  期货的会员龙虎榜（同一家另一个接口，一次回十二个指标、三种数据形状，需要先给数据层加"一行拆多行"
  的能力，排在下一批）。
- 覆盖范围见 [数据收集能力表](docs/data-collector-capabilities.md)。

## [2.8.2] - 2026-10-16

补 2.8.1 漏掉的一格：FTShare 的密钥当时只能写进宿主的凭据文件，配置卡片上没有输入口——而卡片是
使用者看"这把密钥配了没有"的唯一地方。宿主基线不变（DSH`@0.2.0-rc.2`），不必换宿主版本。

### Added

- **「数据源」卡片第五行 FTShare API Key**：与其它四把同款控件——显示"已配置密钥 / 未配置密钥"、
  留空不改写已有密钥、标签右侧一个"官方文档"链接。它排在 Fuyao 之后：两家是同一类数据的两个上游，
  检索与文档解析跟在后面。
- 首页的密钥表与「配置在哪」那条常见问题跟着改成五把；第三方清单里"这一把只能在凭据文件里"那句
  已经不再是事实，删掉。

### 迁移说明

- **2.8.1 已经写过凭据文件的人：什么都不用动**。卡片这一行读的是同一个引用名（默认
  `FTSHARE_API_KEY`），打开卡片会直接看到"已配置密钥"。
- 引用名本身仍不在卡片上改（与其它四把一致：那一格只管密钥值），要换名仍走 profile 配置；改了名
  就当没配过、草稿清空，界面上报"未配置密钥"。

## [2.8.1] - 2026-10-16

接入第二家结构化数据上游 **FTShare（非凸科技）**，数据收集能力 **94 → 118** 项（新增 24 项）。宿主要求与
2.8.0 相同（DSH`@0.2.0-rc.2`），**不必换宿主版本**。

### Added

- **A 股主力资金流**：个股、行业板块、概念板块的日度资金流（近 45 个交易日，亿元），外加个股主力五档的
  15 分钟切片（元）。这一块此前只有一家、而那一家的同类接口明确不对外部开放，问得到、取不到。
- **盘面截面四颗**：沪深北全市场实时行情（含 ST 与停牌）、任一交易日的全市场日 K（含北交所）、
  全市场成交额与涨跌家数分布（九档）、单只标的的逐日昨收价序列（用来校验复权与涨跌停）。
- **五处真正的空白**：每日涨跌停价与昨收（含北证——此前只有腾讯的当日快照，而它明确不接受北证代码）、
  龙虎榜前五买入/卖出席位（此前只到个股汇总，没有席位明细）、股东人数**历史**（此前只有最新一期截面）、
  中证系列指数成分**权重数值**（此前只有成分名单）、可转债历史 K 线（此前只有发行条款，没有价格序列）。
- **业绩与行业**：大宗交易明细（一笔一行）、A 股业绩预告与业绩快报（按报告期或单票，含北证与更正行）、
  申万行业估值快照与单行业日度量价序列、交易日历（沪北深与港股）。
- **宏观利率长尾五颗**：LPR 全历史、中债收益率曲线（国债 / AAA 票据，八档期限）、SHIBOR、HIBOR、
  全球财经日历（含公布时刻与前值）。
- 每一项都按上游真实返回逐列核验后才登记：单位、哪些列可以为空、时间与分页口径写进该项的说明里；
  上游文档与实际不符的地方（例如某项只滚动保留最近一个交易日、某项标称的上游自己并不遵守）以实测为准，
  说明里点名，取数失败时也会点名是哪一处、并给出该怎么改。

### Changed

- **一次任务里要看多个数据能力时，等待变短**：能力目录与单项契约的读取都是纯读、无副作用，现在允许
  在同一条消息里一次发出多个，由框架并发执行、结果一起返回，不再一份一份串行等。取数本身仍然一次一条
  ——上游限流按这个节奏设计，没有改。

### 迁移说明

- 要用上 FTShare 这 24 项，需要向服务方申请免费档密钥，并写入 `~/.dsh/.credentials.yaml`，名称
  `FTSHARE_API_KEY`。**这一把目前不在「插件」→ Capital Generation 的「数据源」卡片上**（卡片仍是四格），
  下一版会补输入框。没配这把密钥时，这 24 项仍在能力目录里，但每次取数都会点名 `FTSHARE_API_KEY` 失败；
  其余来源与功能照常。
- 不需要任何其它动作：已有的密钥、卡片设置、精选 Skills 勾选、自选股清单与持仓标记全部照旧读得到。
- 覆盖范围见 [数据收集能力表](docs/data-collector-capabilities.md)。**尚未接入**：期货、期权与贵金属
  （同一家的免费档里有，排在下一批）。

## [2.8.0] - 2026-10-15

主 Agent 的工具面按用户决策调整为「**开 read、同时保留 bash**」，三个平台的口径终于一致。宿主要求与
2.7.11 相同（DSH`@0.2.0-rc.2`），**不必换宿主版本**。

### Changed

- **主 Agent 现在能直接读文件**（新增 `read`）：读精选 Skill 的方法论分册、读工作区里的文件都走它。
  此前主 Agent 没有读文件的工具，真机上都是拿 `bash` 的 `cat` 绕——能力等价，但现在是正路。此前几版
  「入口册 + 分册」的分层阅读，也从这一版起有了产品内的正式通道。
- **主 Agent 保留 `bash` / `pwsh`**（各平台二选一，和数据角色用的是同一颗）：用于纯计算兜底。此前
  Linux / Web 平面上它被整体拿掉、而 Windows 桌面端因为已知宿主差异实际没拦住——同一个产品两种行为。
  现在三端一致：主 Agent 都有 shell。
- **主 Agent 仍然不能写文件**（`write` / `edit` 不开放，调用时拒绝并指回正路）：数据与产物继续走工具
  回传，落盘由工具实现完成；子 Agent 也一样不直接写文件。读文件的口子开了，写文件的没开——这是刻意的。
- **通用子会话收掉文件口**：临时子会话读不到原始数据文件（原始行永不出工具层），也写不了文件。
- **`read` 的读侧纪律写在人设里，而不是写成一道闸门**：主 Agent 不读原始行落盘目录、不读宿主配置与
  凭据，引用 Skill 分册要整册读完再引用。原因很直白——shell 仍然开着，`cat` 同一个文件不需要任何
  权限，而沙箱实测只拦写、不拦读；按参数拦路径只会得到一个看起来严、实际绕得开的边界。这一条有回归
  点名（四条断言），管不住的地方说清楚是谁在管，比假装管住了强。

### 迁移说明

- 不需要任何动作：密钥、卡片设置、精选 Skills 勾选、自选股与持仓标记全部照旧读得到。
- 行为变化只在工具可见性（上面四条）；取数、出图、检索的契约都没变。
- Windows 桌面端那条[已知宿主差异](README.md)依旧存在（主 Agent 的部分工具限制可能不生效）；由于 shell
  本版起对主 Agent 正式开放，这条差异的暴露面缩小为"出图与检索的限制"，请继续留意它实际调用了哪些工具。

## [2.7.12] - 2026-10-14

内部整理，治的是同一件事：**正文长过一次的加载窗口，宿主就从中间把它剪掉**。DSH 对任何一次工具结果只
保留开头 4,096 与结尾 1,024 字符（阈值 8,192），中间换成一行"结果中段已剪除"的标记——模型不会报错，
它照着读到的那半本继续答题。本插件自己写的协议手册、以及你在「精选 Skills」里勾选的第三方研究手册，
都撞在同一条线上。

宿主要求与 2.7.11 相同（DSH`@0.2.0-rc.2`），**不必换宿主版本**。这一版没有改任何组件的目录名或包名：
四把 API Key、已保存的卡片设置、「精选 Skills」的勾选、自选股清单与持仓标记都原样读得到，不需要重设。

### Changed

- **内置协议手册按"册"重切**（你这边无需任何动作）：数据协议原先是一册 16,264 字符的正文，`data_junior`
  按它自己的职责该读的取数与派生细则恰好整段落在被剪掉的中间；现在拆成三册——`capital-data-protocol`
  （取数契约与回传边界）、`capital-data-profile`（profile 回传怎么读）、`capital-data-query`（怎么写查询
  请求与派生算术）。检索协议（10,324 字符）拆成两册——`capital-web-protocol`（来源边界、收敛法则、
  降级口径）与 `capital-web-evidence`（回传格式、域名核验清单、抓取失败处置、文档解析）。角色第一条
  职责点名该读哪一册，章节编号跨册连续。**一册装不下的东西不叫长，叫丢**：要长就再加一册。
- **7 颗精选 Skill 现在能整本读完**：`buffett-investment-framework`（入口 11,296 → 6,605 字符，
  参考文件 9 → 22 份）、三颗 A 股研究 `china-idea-generation` / `china-sector-overview` /
  `china-catalyst-calendar`、InvestSkill 的 `bear-case` 与 `stock-screener`、`peter-lynch-skill`
  （入口之外，上游自交的 4 份厚指南也超阈值，两层一起切）。做法是「入口册 + 分册」：勾选后加载的仍是
  变薄的入口册，方法论分册由 Agent 按入口点名的文件名去打开，一次带回一整册。**内容一条没删**——
  逐行核对原正文零行丢失（只有指向分册的那几行指针需要改写，7 颗共 16 行），分册总量只准变大。
- **配置卡片里的「看原文」口径不变**：仍然只给入口那一份正文，分层出来的分册不并进来。想看某颗分册的
  原文，直接问 Agent 要那一册。
- **入口正文不再允许宣称"我读过全文了"**：真机样本里模型只加载了入口册，却回答"已经读入全文"，还把
  入口里那段需要本机执行环境的脚本示例当作能力报给用户。现在入口明文要求说清开了哪几册、点名没开的，
  本轮没读过的检查卡与步骤一律不许上报；那段可执行示例整体搬进参考文件，入口不再挂跑不了的操作。

### 还没解决（不粉饰）

- 还剩 **25 颗**精选条目超限（全是 InvestSkill 的单文件厚册，两万到三万二千字符），勾选后拿到的仍是
  节选。回归里有一条棘轮拦的是"**别再加新的超限条目**"，那份存量清单只准变短。
- 分层只是把剪枝从"加载这一本"挪到"打开那一册"，两条通道各自的上限不同（按渲染后的长度算，不按文件
  大小算）。分册切得不对，用户看到的还是那句"中段已剪除"。
- 回归能拦体积、拦不住**模型会不会真去开分册**——那一半只能靠真实会话复验，目前还没有样本。

## [2.7.11] - 2026-10-14

内部整理：插件包里两颗 host 平面组件的目录与包名收短了——`capital-config/` → `config/`（`@v587d/config`）、
`capital-watchlist/` → `watchlist/`（`@v587d/watchlist`）。**没有一项你看得见的东西跟着变**：设置卡片
还在老位置（「插件」→ Capital Generation → 顶部三格），「包含的组件」里那四行的名字仍是
`capital-config` / `capital-charts` / `capital-watchlist` / `preset-capital-generation`，已保存的凭据引用名、
已勾选的精选 Skills、自选股清单与你自己标的持仓比例**全部原样读得到**——那两行的身份、配置的命名空间、
自选股的存储域名和 `/capital-watchlist` 路由都刻意没改，就是为了升级不产生迁移。

宿主要求与 2.7.10 相同（DSH`@0.2.0-rc.2`），不必换宿主版本。

> **更正（发布当天实测后补，2026-10-14）**：本条这一节原先写的是"升级无需迁移……已勾选的精选
> Skills 全部原样读得到"，**那句只说对了一半**，实测把它推翻。成立的一半：四把 API Key（它们另存在
> 宿主的凭据域，不在插件配置里）、自选股清单、你标的持仓标记与比例都没有动。不成立的一半：凡是
> **保存过这张卡片**的人，DSH 在 profile 文件里记那份设置时是**连同当时解析出的模块路径一起**记下
> 的；目录一改名，宿主对这一行是整行跳过、也不提示，于是「精选 Skills」的勾选、附加人设与
> 「本机直连」开关会**静默回到默认值**。两种恢复方式任选其一：① 在卡片里重新设一次并保存；
> ② 打开 `~/.dsh/profiles/<你在用的 profile>/cordis.patch.yml`，把 `capital-config` 那一行的路径从
> `…/capital-config/index.js` 改成 `…/config/index.js`，再重启宿主。首页常见问题已同步这一条。

### Changed

- **两颗嵌套包的目录与包名**（研发侧可见）：`config/` = `@v587d/config`、`watchlist/` = `@v587d/watchlist`；
  生成两份客户端 bundle 的脚本一并改名 `scripts/build-config-client.mjs` / `scripts/build-watchlist-client.mjs`。
- **`npm run smoke:boot` 的 bundle 检查改成现读包名**。它原先在首页 HTML 里 grep `capital-config` 这一串
  来确认客户端 bundle 进了启动图，而那串实际是**包名**（宿主按最近的 `package.json` 归属 bundle 身份）、
  不是行 id——改名之后这条会一直报 ⚠️ 且非零退出。现在三颗嵌套包的身份都从各自 `package.json` 现读，
  下次再改名不必修探针。真机复核：三颗 bundle 均报告送达，四行组件、`capital-config` 命名空间与两条
  路由围栏照常通过。

## [2.7.10] - 2026-10-13

精选 Skill 从"会话目录里的一行摘要"升级为**任务级索引**：主 Agent 加载单一标的投研 / 事件影响 /
持仓复盘这三颗任务型 skill 时，正文末尾会带上**本次任务相关、且你已启用**的精选 skill 清单
（名称 + 会话目录里那句描述），并在同一段里写明"它们是方法论材料、不改变本 skill 的证据门与输出
通道、冲突以本 skill 为准"。索引在读取时拼装，**不改任何随包文件**；读不到就不拼，绝不会因为索引
把 skill 本身弄丢。

同版给设置卡片加了**最多同时勾选 6 个**的限制：到上限后其余开关置灰、每行开关左侧出现一枚警示
三角（悬停见「Skill已达上限 (n/6)。」），**已勾上的仍然关得掉**；升级前就多于 6 个的照常全部生效，
只提示收敛——运行期不按这个数截断。

### Added

- **任务型 skill 索引**：`capital-equity-research` / `capital-event-impact` / `capital-portfolio-review`
  三颗的正文在加载时追加一节"本轮可用的外部精选 Skill（索引）"，条目 = 已启用 ∩ 与本次任务关联，
  最多就是你勾的那几颗。没启用任何精选 skill 时这一节不出现，与会话目录逐字相同。
- **能力标签注册表**（`selected-skills/catalog.js` 的 `SELECTED_SKILL_TAGS`）：三根轴——市场口径
  （只标注，不决定进哪颗任务型 skill）、分析方法、场景主题；每个标签声明它服务哪几颗任务型 skill。
  卡片的标签词表由它派生，所以新增标签只登记一处。
- **兜底**：一条都挂不上的精选 skill 只在完整投研那颗的索引里出现，不静默消失。

### Changed

- **设置卡片：精选 Skills 最多同时勾选 6 个**。到上限后未勾的开关点不动，原因挂在开关左侧的警示
  三角上（悬停可见）；已勾上的行不受影响，超过 6 个的老配置照常全部生效并提示收敛（这一条是硬
  约束：运行期不许按上限截断）。

## [2.7.9] - 2026-10-13

第八份 Skill 快照入驻：社区项目 **Quant Agent Skills**（`Howard-Jerry/quant-agent-skills`，MIT，钉在
commit `03677d2`，2026-08-05）。这一份的收录口径与前七份不同，先说清楚：上游那三颗 skill 都是**自述的
编排器**，正文指挥公开版根本不附带的私有数据层（实测三颗点名的本地路径一个都不在仓里），所以
**一颗都不进可选清单**；本仓改为**自持一颗入口** `cross-market-listing-choice`（跨市场选线 A/H · ADR/HK），
只挂载上游那两份零执行面、零私有引用的口径文件（逐字复制，非改写）。上游三颗与 `docs/`、`scripts/`
等完整文件树随 git 快照保留供复核，由该快照自己的 `.npmignore` 挡在发布包之外。可选清单 **67 → 68**，
收录项目 **7 → 8**。

同版修掉精选 Skills 的一条注册路径（先建会话、再切到 Capital 模式），并收了 2026-10-10 真机复盘的
三处往返收敛（图表 token 幂等、超预算回执带体积归因、事实核查分级）与 `data_analyst` 条文补齐。
其余契约照旧：工具入参与返回（除下面点名的两个只读字段）、能力清单、四把密钥与凭据引用名、配置字段、
会话日志格式、你已有的自选股数据与**已经开启的那几项 Skill** 全部没动。宿主要求与 2.7.8 相同
（DSH`@0.2.0-rc.2`），不必换版本，升级无需迁移；两个返回面的变化都在下面写明。

### Added

- **跨市场选线一颗**：`cross-market-listing-choice`——同一家公司在多个市场各有上市线时（A/H、ADR/HK）
  选一条来持有、加仓或观察：A/H 溢价与币种股息税、流动性与通道、ADR 换算比例与披露文件路径。
  公司层面只研究一次（A 与 H 是同一家公司的两条线），价差是当天的事实、不是"折价那条会涨回来"的结论。
  本插件没有现成的 A/H 溢价或 ADR 平价条目：溢价必须由两条线同一 as-of 交易日的收盘价加上当日汇率
  现算，三项任缺一项就只报缺哪一项，也不用记忆里的近似汇率补数。
- **上游三颗编排器刻意不收**（`concept-research` / `industry-research` / `stock-research`）：正文点名
  的本地取数路径公开版没有，属"指挥 Agent 去跑公开版没有的执行面"，逐条判据与 132 处闸门命中分布见
  `selected-skills/quant-agent-skills/UPSTREAM.md`。文件仍随快照住在 git 与发布包的材料区，运行时读不到。

### Fixed

- **先建会话、再切到 Capital 模式，精选 Skills 也注入了**。用户可见症状：设置卡里 10 个开关全开，
  会话里却始终只有 preset 自带的 8 条 `capital-*`；直接从 Capital 建会话（或恢复旧会话）却正常。
  根因是 provider 只挂在 `agent/created` 一条监听上，而建会话的真实顺序是"先按默认预设把根 Agent
  建好、随后才 `select` 到 `capital-generation`"——`agent/created` 在那次 select 之前就发完了，
  只挂一条时本插件的 `apply()` 是在**这次挂载里**才跑的，监听器出生就错过了自己这个 Agent。
  现在同时挂 `agent-preset/selected`（preset registry 在挂载完成后才发这条事件，一定赶得上），
  同一个 Agent 由 `WeakSet` 去重、注册失败撤登记以留下重试余地；子 Agent 与其他 preset 照旧不注册。
  真机复核：重启前同一份会话的目录是「8 条 / 0 精选」，重启后同一份会话补齐「18 条 / 10 精选」；
  新建会话（走的正是先建后切）首轮目录直接是「18 条 / 10 精选」。回归见
  `test/selected-skills-provider.test.mjs`（先建后切注册路径 + 切换期注入失败可重试）。

### Changed

- **`prepare_chart_source` 幂等**：同一 `task_id` + `dataset_id` 在 TTL 内重复调用返回**同一个**
  `chart_source_ref`（token 是读能力而非一次性凭证，`resolve` 不消费，复用没有语义损失）。
  2026-10-10 真机：data_junior 改了视图方案后为同一 Dataset 重签，紧跟一个 7.9K 字符的思考回合；
  人设与 skill 里"不要重签"的提醒拦不住，就把幂等沉到工具层。`capital-visualization-protocol` 同步
  改成"再签一次也无妨，工具层保证不会签出第二个"。
- **`describe_dataset` 超预算回执自带体积归因**：`too_large` 现在返回 `facts_bytes` / `queries_bytes`
  （本版唯一新增的返回字段，只增不改），`hint` 直指大头（queries 大 → 去掉 queries、聚合改单独走
  `query_dataset`；facts 大 → `columns_of_interest` 收窄列）。同日真机：两份宽表各带 5-6 条聚合打穿
  7000 码点闸门，而旧 hint 只说"收窄列"——列本来已经很窄，超预算的其实是 queries，模型只好
  `describe` + `query_dataset` 各来一轮，4 次调用里 2 次本可省。⛔ 体积闸门仍只有一道，没有引入
  digest / 裁剪阶梯（`docs/dev/data-roles.md` §1.1）。
- **外部事实核查改成分级写需求**：核心事实（直接改变结论或风险判断的——审计意见、商誉、质押/担保/
  资金占用、现金流与利润背离、有息负债、再融资/重组、被监管调查等）≤10 条逐条核验、每条一行来源；
  外围事实（分红方案、互动平台问答、媒体花絮）合并成一句话清单，来源整段合标。不再预设"逐条
  URL+日期+双分类"的审计级格式，异常线索（质押、商誉减值、现金流恶化、审计非标）出现才对该项深挖。
  同日真机：全量审计级核验产出 18 条情报、39K 输出 tokens，拖慢主结论。落点：`capital-web-protocol` §5、
  `capital-orchestration`、`capital-equity-research`。
- **`data_analyst` 条文补齐**（该角色仍保持 `disabled`）：启用后由主 Agent **按需激活**（不进每轮强制
  预检），补数走与 `data_gap` 同构的 `analysis_data_request`（主 Agent 是范围闸门，只转交 brief 内的
  请求；`blocking: true` 未决时不得写最终答复），输入只敲标量（≤20 个）、逐数核对再算、不整行复制
  （同日真机：整段聚合行逐数敲进脚本，转写出笔误又花 7.2K 字符发更正）。落点：`docs/dev/data-roles.md`、
  人设与 5 份协议 skill。

## [2.7.8] - 2026-10-12

第七份 Skill 快照入驻：社区项目 **FinanceSkills**（`GAJETOso/financeskills`，MIT，钉在 commit `b0c6239`），
48 颗里收录 **8 颗**，可选清单 **59 → 67**。既有契约完全没动：本插件自己的工具入参与返回、能力清单、
四把密钥与凭据引用名、配置字段、会话日志格式、你已有的自选股数据与**已经开启的那几项 Skill**，全部照旧；
宿主要求与 2.7.7 相同（DSH`@0.2.0-rc.2`），不必换版本，升级无需迁移。

### Added

- **估值与建模的工程层三颗**：`wacc-computation`（折现率拆开估：CAPM 各输入、可比 β 的去杠杆与
  再杠杆、市值加权的税后债务成本，末尾给一张 β × 风险溢价的敏感性区间）、
  `three-statement-modeling`（三表按固定顺序联动：一个驱动因子块、固定资产与营运资本与债务三张附表
  推动资产负债表、现金流量表完全由差额倒推，每期都摆一行"不平就点名"的检查）、
  `company-valuation`（DCF 与可比与先例交易三角验证，再走一条把企业价值换成股权价值的桥，
  有息负债、少数股东权益、参股公司逐笔列）。这三颗补的是本仓先前只有"用折现率"而没有"怎么估折现率"、
  只有单张报表分析而没有三表勾稽的那一层。
- **偿债与行业专用财务五颗**：`credit-analysis`（杠杆 / 利息覆盖 / DSCR / 自由现金流对债务 / 流动性
  五组算式各按正常与压力口径算，再看担保折价与契约余量）、`ecl-computation`（IFRS 9 三阶段减值：
  阶段划分与迁徙、PD / LGD / EAD、账龄准备矩阵、情景加权）、`banking-compliance`（CET1 / Tier 1 /
  总资本充足率、风险加权资产、杠杆率与 LCR / NSFR）、`insurance-reserving`（赔款发展三角、
  年龄到年龄因子、IBNR 与综合成本率）、`forensic-accounting`（首位数字分布检验、整数与重复金额、
  资金循环路径）。后四颗对应 A 股研究里此前没有专用视角的银行、保险、应收与减值、财务异常排查。

  这 8 颗与前面一样**默认全关**，只在「插件」→ Capital Generation →「配置」里逐格打开后，对之后新建的
  Capital 根 Agent 可见；开启与否都不引入新权限——正文从不取数、不跑脚本，需要的数字一律走既有委派
  取数通道，取不到就点名缺口。

### Changed

- **首页两处数字与收录边界表**：现在是「7 个开源项目、共 67 个 Skill」，边界表新增
  [FinanceSkills](https://github.com/GAJETOso/financeskills) 一行，并如实写明它是 IFRS / 美股与
  国际准则口径。两个数字照旧由回归测试按 catalog 现算核对。
- **这份快照的口径是"领域外排除"，不是执行面排除**：上游 `README.md:5` 自述服务对象是会计与企业财务
  人员（"for accountants in oil & gas, banking, insurance, and corporate finance"），所以 48 颗里
  40 颗不进可选清单——编制视角的会计作业（总账分录、合并、结账、对账、收入确认、租赁、递延税、
  存货与固定资产）、内部审计与内控（SOX 404、内审清单、ESG 披露）、企业内部经营（FP&A、单位经济、
  司库、项目挣值）、个人理财与美国 / 英国税制那六颗、加密资产那颗，以及私有公司与特殊融资那五颗。
  这 40 颗的正文仍随包留在快照里作为可审查材料，运行时读不到它们。逐颗判断与实测依据见
  `selected-skills/financeskills/UPSTREAM.md`。
- **它自带的 43 份 python 计算脚本不进发布包**：逐份读过（只用标准库，零网络、零落盘、零子进程、
  零凭据读取；38 份与上游自带的完整性清单哈希一致），但正文里"你自己跑 `python3 scripts/…`"那一句
  在本插件的运行时是一条跑不通的指令——根角色没有 shell，唯一有 shell 的是被委派做纯计算的那个角色。
  因此 8 颗正文的 16 段按既有口径改写：删掉"你自己跑"，逐颗写明照哪几份附属文件的算式做、
  把算式写进答复、真要算力就交给委派的 `data_junior`。Owner 已提出"允许 skill 自带脚本、未来会有能
  执行 shell 的子 Agent"这条政策；本轮先把代码风险审完并存档，改判据与放开打包留到单独一轮，
  需要同时动的三处已写在扫描记录里。
- **`banking-compliance` 与 `forensic-accounting` 是带风险标注收进来的两颗**：前者正文的资本阈值是
  巴塞尔原值（4.5% / 6% / 8%），中国大陆适用《商业银行资本管理办法》，核心一级最低 5% 之上还有储备
  资本与系统重要性附加——正文一个数字都没改，风险全部写在卡片那句 `riskNote` 上：比率形状可用，
  数字不能当境内合规判断。后者除首位数字检验可以只对公开报表做以外，取证路径要使用者自己提供账务
  明细，本插件不连企业内部系统；它给出的"疑似"清单是排查线索，不构成舞弊认定，也不构成审计或法律意见。
- **正文闸门为此加三条模式**（23 → 26），因为它原先**看不见**这一颗的违规形状：`**Build with code**`
  这一族"用代码算"的英文措辞、模板脚注 `Computed with scripts/calculate.py`（在本插件里是一句运行时
  假话——没有任何脚本执行过），以及点名宿主工具名 `web_fetch`。不加的后果很具体：下一轮有人照
  commit 重新覆盖快照，这六段会静默退回而回归仍然全绿。补之前先量过误伤面——三种形状在已收录
  正文里零命中；裸 `scripts/` 没有当模式用，因为 `## Scripts` 段本来就链接那份脚本并写明"没人会执行它"。
- 第三方清单加一行（8 / 48），"唯一 Apache-2.0 快照"那句随快照数改成「七份里」；本颗是 MIT，
  被改写的 10 份正文**不带**改动声明行——那一句是上一颗 Apache-2.0 快照的许可义务，不是本仓惯例。

## [2.7.7] - 2026-10-12

精选 Skills 的开关改为**每轮生效**，并修掉首轮注入竞态。既有契约完全没动：工具入参与返回、能力清单、
四把密钥与凭据引用名、配置字段、会话日志格式、你已有的自选股数据与**已经开启的那几项 Skill**，全部照旧；
宿主要求与 2.7.6 相同（DSH`@0.2.0-rc.2`），不必换版本，升级无需迁移。**更正 2.7.6 的说法**：
切换开关不再需要新开一份 Capital 会话——正在使用的会话里改完设置、发下一条指令，Skill 列表就按
最新选择刷新（2.7.6 写的"照旧要新开一份 Capital 会话才读得到"随本版作废）。

### Changed

- **精选 Skills 随开随用**：开关现在每轮对话开始时重读，Skill 列表跟着设置走——打开哪颗，
  下一条指令就出现在可用列表里；关掉哪颗，下一条指令就不再出现。"建好会话再打开开关永远看不到"
  与"关掉后旧列表还挂在会话里"两种情况一并消失。默认仍是全关；全关的会话不扫快照、不起 watcher。

### Fixed

- **首轮 Skill 列表与注册竞态**：Agent 建立时的注入现在等技能注册真正落位才放行，首轮可用列表
  不再可能赶在注册之前被读到（此前文档这样承诺，实现并没有等）。

## [2.7.6] - 2026-10-12

精选 Skills 的**收录判据纠正一处**，并据此放开 5 颗。既有契约完全没动：工具入参与返回、能力清单、
四把密钥与凭据引用名、配置字段、会话日志格式、你已有的自选股数据与**已经开启的那几项 Skill**，全部照旧；
宿主要求与 2.7.5 相同（DSH`@0.2.0-rc.2`），不必换版本，升级无需迁移。新放开的那 5 颗默认关闭，
照旧要**新开一份 Capital 会话**才读得到，而第一次开启任何一格之后仍需**重启 DSH 进程**。

> 判据本身：本插件不收的是**执行面**——没有券商接口，不替谁下单。前几轮把这条写成了"正文里也不许出现
> 方向、评级、目标价与仓位数字"，那是把一句合规提示读成了内容禁令，代价是五颗本来就合规的研究模块被整颗挡在门外。

### Added

- **A 股卖方研究三颗**（第六份快照，`jwangkun/claude-for-financial-services-cn`）：`china-morning-note`
  开盘前的晨会纪要与当日策略（隔夜、盘前情绪、当日解禁与披露、2–4 条当日想法）；`china-thesis-tracker`
  逐只维护持仓与自选的投资逻辑（关键数据点、催化剂、失效条件，给维持／加仓／减仓／离场的判断）；
  `china-idea-generation` 按量化筛选、主题线索与形态识别找标的（多空两侧清单、信念档与下一步核验）。
- **交易过程两颗**（第五份快照，`marian2js/trading-skills`，美股与境外口径）：`position-sizing` 从账户规模、
  单笔风险预算、入场价与止损价反推一个可辩护的仓位；`position-management` 对照原始论点与失效条件复查在手持仓。

### Changed

- **可选 Skill 从 54 增至 59**，首页那句与第三方清单的分子分母同源更新（这两个数字由回归测试按 catalog
  现算核对，不靠人抄）。
- **首页免责声明按纠正后的口径重写**：「不提供金融服务或投资建议」改为**「不提供代交易服务」**。
  与此同时，配置页卡片与此前正文里那几句「本插件不据它下单，**也不给仓位数字**」在新口径下会成假话，
  一并改成执行面口径（不据它下单、不改单，也不替你执行任何一笔）——涉及三份 A 股正文的尾块、
  八份正文的"下一步可选项"前置条件，以及六张卡片的说明。
- **新放开这 5 颗照样做了合规改写**：三颗 A 股正文原本各带一节按付费程度排开的数据服务商阶梯
  （含密钥名、密钥申请去处与一段看起来能跑的伪调用、尾部一个决定"这次用哪家"的开关），全部换成
  "要哪些字段、as-of 哪天"的委派写法，并按 Apache-2.0 第 4 条 (b) 款各加一行可见的改动声明；
  两颗美股正文改的是"能跑代码的宿主就去用共享计算模块"那类退路句。分析框架、判定档位、阈值与
  输出模板一字未改，逐条记在对应快照的 `UPSTREAM.md`。
- **一颗仍不收，但理由换对了**：`china-tax-loss-harvesting`（税损收割）继续留在快照里不开放，
  依据是市场口径——wash-sale 规则与应税账户的成本基础在 A 股根本不成立，而不是因为它写了卖出动作。
- **观察名单上一条候选解除锁定**：`yaorenliang/trading-agents-skill` 原先按同一句误读被钉在"只观察"，
  前提已解除；它此前只读过 README，真要评估得先把代码逐文件读完，本轮没有做。

## [2.7.5] - 2026-10-11

首页与第三方清单的一次**对外措辞对齐**，功能面零改动。既有契约完全没动：工具入参与返回、能力清单、
四把密钥与凭据引用名、配置字段、会话日志格式、你已有的自选股数据与**已经开启的那几项 Skill**，
全部照旧；宿主要求与 2.7.4 相同（DSH`@0.2.0-rc.2`），不必换版本，升级无需迁移。

### Added

- **首页多一枚 npm 版本徽章**：`@v587d/capital-generation` 在 npm 上当前能装到的最新版本直接显示在
  README 顶部，与仓库自己的 `version` 徽章并列——想知道"仓库写好的"和"发出去的"是否同一个版本，
  不用再翻包页面。
- **「精选 Skills」新增一张收录边界表**：六份快照各收哪一类、几颗，逐行写清（Buffett Investment
  Framework 1 颗 / A 股研究 6 颗 / 美股 28 颗 / 个股快筛与尽调流程 1 条 / 交易过程 9 颗 /
  A 股卖方研究 9 颗）。这些内容原先全挤在一句话里，读一遍记不住。

### Changed

- **对外量词统一成「Skill」**：首页那句现在是「6 个开源项目、共 54 个 Skill」，第三方清单的列名改成
  「可选 Skill / 快照内共」，README 致谢与清单里指"某一颗"的措辞一并跟上——与配置页那一格
  「精选 Skills」的叫法同源，不再一处写「模块」一处写「Skill」。两个数字照旧由回归测试按 catalog
  现算核对，不靠人抄。更早版本段落里的原文是历史，不回改。
- **桌面端指定版本的示例抬到本版本**：README 那句"如需指定版本，可在地址末尾加 `#v2.7.5` 或 `@2.7.5`"
  此前连着几版一直写着 `2.6.1`——装了新版却教你钉旧版。
- **回归闸门不再钉措辞**：核对首页那两个数字的用例原先用字面正则把「可选模块」这个词一起钉死，
  改一次对外术语就让 Ubuntu 与 Windows 双端 CI 全红。现在两种写法都认；数字与 catalog 不一致、
  或者冒出一种没人认领的量词，仍然红。对使用者没有行为影响，记在这里是因为**下一次接社区快照时
  首页那两处数字仍要跟着一起改**。

## [2.7.4] - 2026-10-11

社区 Skill 目录多了第六份快照（**54 条**可选），也是本仓第一份 **Apache-2.0** 的快照，改正文时因此多了一条
必须在正文里留痕的义务。既有契约完全没动：工具入参与返回、能力清单、四把密钥与凭据引用名、配置字段、
会话日志格式、你已有的自选股数据与**已经开启的那几项 Skill**，全部照旧；宿主要求与 2.7.3 相同
（DSH`@0.2.0-rc.2`），不必换版本。

### Added

- **社区 Skill 目录新增第六份快照**：`jwangkun/claude-for-financial-services-cn`（Apache-2.0，commit
  `d7585ca`）——一整套按**中国大陆卖方研究体例**写的模块：业绩点评（实际 / 预期 / 上期的超预期分解）、
  财报公布前的三档情景与"要盯的三到五个指标"、A 股口径的可比倍数（动态 / 静态 / TTM 三套市盈率与涨跌停
  带来的折溢价）、DCF 的中国参数档（十年期国债、A 股风险溢价、25% 与高新技术企业 15% 税率）、行业全景、
  按披露节奏排的催化剂日历、按报表科目与监管文书走的财务核查、业绩差异的中文表述写法，以及首次覆盖的报告
  骨架。上游 63 个模块里开放 **9 个**，整份目录从 45 条变成 **54 条**，默认仍然全部关闭。这也是本仓第一份
  **整份按 A 股写**的快照：此前 A 股只有六颗专题模块，其余三十多颗都按美股语境。
- **五十四颗不进可选清单，逐颗有名字和理由**（写在该快照的 `UPSTREAM.md`）：`china-market-data` 自己就是
  那份服务商工具目录（收录等于在本插件的取数协议之外再造一条取数路由）；元技能那颗教助手新写 skill 并要求
  跑上游的校验脚本；上游自己标注的 alias 与同一题材的薄一份不开放；四颗给买卖方向与仓位的（晨会纪要给
  Long／Short 与止损位、论点跟踪给 Maintain／Add／Reduce／Exit、选股清单含仓位规模建议、税损收割教你怎么
  卖出替换）按本仓一贯口径属于明确冲突——本项目不提供投资建议，也不替你动仓；十一颗的交付物是一份 Excel
  工作簿或一份 deck（本插件没有 shell、报告链路已删除、出图只有一条通道）；总账对账、计提计划与一级市场
  筛选三颗不是本插件使用者的场景；投行、私募、基金运营、财富管理与账户合规这五条业务线（32 颗）整条不开放。
  四份**可运行的取数服务端**（万得 / 同花顺 / AkShare / 新闻，带密钥配置形态）**连发布包都不进**，与不发布
  券商下单接口是同一条线。
- **Apache-2.0 多出来的那条义务落成了可见的一行**：该许可第 4 条 (b) 款要求"修改过的文件本身带上显著声明"，
  所以被改写的九份正文在标题下各留一句改动声明，指回该快照的 `UPSTREAM.md`；与上游逐字节相同的五十四份不带。
  回归测试新增一条**正向**断言钉住这件事——少一行不会有别的报错，只能单独问。
- **首页那行的总数跟着变成 6 个开源项目、共 54 个可选模块**。数字仍由回归测试按目录现算核对，不靠人抄。

### Changed

- **这九份正文的取数层整段重做**（9 份文件、28 处，+152 / −200 行）：与前几颗"改掉某一句"不同，这一份是
  **每一份正文都自带一套数据层**——按付费程度排开的三档服务商阶梯（顶层写着密钥名与申请去处）、一段看起来
  能跑的伪调用（`get_financials(ticker, "income", "annual")` 一类）、尾部一个用环境变量决定"这次用哪家、
  取不到降级到哪家"的开关，以及把服务商名写死的引用格式与检查项。这些一律换成"要哪些字段、as-of 哪天"的
  委派 brief（字段词汇是上游的，保留）；密钥名与申请去处整段删掉——凭据只进宿主的凭据域。判定档位表、
  五档评级、阈值、报告骨架与分析结论**一字未改**。
- **一处必须如实说明的事：一致预期那一类字段本插件取不到**。结构化数据面没有盈利预测或一致预期条目，唯一
  带预测形状字段的是券商研报条目上的本年 / 次年每股收益，而那是单家口径、不是市场共识。上游正文里
  "取不到预期就用历史增速、管理层口径与行业基准推一个"与"标个 `[UNSOURCED]` 然后凭理由估"这几处逃生口
  已经消掉：现在缺那一列就留空并点名缺失，差异写在去年同期、你自己先前的口径或公司披露的区间上，
  并说明那是哪一种基线。没有任何工具会拦"用记忆里的数字继续分析"，所以只能写在正文里。
- **正文合规闸门从十二条加到二十三条**（服务商阶梯、伪调用围栏、模式开关、凭据名与申请去处、各家具名服务商
  按词组族扫）。顺带修了闸门自己的一个坑：这条测试把命中统计强制成大小写不敏感，于是按英文单词扫
  `\bWind\b` 会撞上按"风电"写的模块、`\bChoice\b` 会撞上把 choice 当普通词用的句子——一条误伤就足以让
  下一个人把整族削掉，所以改按无歧义形状扫（中文名、`Wind / Choice` 的阶梯形状、不成词的品牌名）。反证照旧
  打在新族上：把任何一颗换回上游原文，红的是新加的那几条，既有十二条一条都不响。
- **结构上新遇到的形态**：上游有六个并列的 skills 根（按业务线分），本仓只登记其中一条线——依据是上游自己的
  说明里写明哪一条是正文的出处，而它另四个角色包里的副本明确规定不许直接编辑。`src/` 与运行时代码一行没动。
  这一手同时避开了同一仓库内部的撞名：五颗模块在两条线里同名而内容不同，两个根一起登记必然撞上
  "启用集合只按名字认"。
- **对外清单的另一半边也核到底**（`THIRD_PARTY_NOTICES.md`）：清单原来只列本插件**直接声明**的四颗运行时依赖，
  现在补上依赖树的口径——`turndown` 带一个 BSD-2-Clause 的传递依赖（`@mixmark-io/domino`，版权行是
  The Mozilla Foundation），这是本插件依赖树里唯一非 MIT 的传递依赖。"由宿主提供"那节此前笼统写"三个
  bundle 都把 React 全家留成 external"，实际三个并不相同（图表卡片与自选股卡片都不带 `react-dom`），
  现在按各自构建脚本分开写清，并补上七个**由宿主运行时注入、本插件既不声明也不打包**的界面模块。
  外部服务那节原来用"若干具名公开来源"带过，现在把来源列全：需自备密钥的四项各自说清能力面（Wind 是
  信披文档检索 + 宏观指标 + 历史 K 线三个能力面，另有几个端点声明而未接入；PaddleOCR 的解析结果要从服务方的
  **预签名对象存储**取回，与提交作业的不是同一台主机），公开口径的八个来源逐条点名。首页致谢与指向清单那句话
  跟着改成覆盖这些内容；数据侧的结论没变——原始数据不重新分发，只存在你本机。
- **第三方清单补第六行，首页致谢补第六个仓库**：此前那句"均 MIT License"从本版起不再成立，改成前五份 MIT、
  第六份 Apache-2.0，并写明它自己又是基于 Anthropic 官方仓库适配 A 股的。上游三处署名互不一致（许可附录的
  版权行还带着没去掉的方括号、manifest 署 `Anthropic FSI China`），按现状记录，不做取舍。
- **包变大了一点**：整包 291 → 356 个文件，解包 3.49 → **3.98 MB**、下载 1.15 → **1.31 MB**。随包发出的是
  六十三份正文（含未开放那五条业务线的正文，作为"为什么不收这五十四颗"的可审查材料）、上游 `LICENSE`
  与本仓写的 `UPSTREAM.md`；挡在包外的是四份取数服务端、上游自己 vendored 的 skill 副本、它给别家宿主编排
  用的 cookbook 与接线配置、仓库脚本与根级文档。排除口径写在该快照自己的 `.npmignore` 里，回归测试逐条反查。

> 与前三次一样：**新开一份 Capital 会话才会读到新快照**，而第一次开启任何一格 Skill 之后请**重启 DSH 进程**
> （技能来源在会话创建时装配）。所有新模块默认关闭，配置页「精选 Skills」里逐格打开。

## [2.7.3] - 2026-10-11

社区 Skill 目录多了第五份快照（**45 条**可选），并把首页与第三方清单对外说的内容核了一遍——顺带把包里
不该带的上游仓库材料挡掉，整包反而比上一版**小**。既有契约完全没动：工具入参与返回、能力清单、四把密钥
与凭据引用名、配置字段、会话日志格式、你已有的自选股数据与**已经开启的那几项 Skill**，全部照旧；
宿主要求与 2.7.2 相同（DSH`@0.2.0-rc.2`），不必换版本。

### Added

- **社区 Skill 目录新增第五份快照**：`marian2js/trading-skills`（MIT，commit `f1ae7d4`）。前四份都是
  "把这家生意研究清楚"，这一份管**下单前的检查与下单后的复盘**：催化剂怎么排注意力、自选清单里哪些理由
  已经不成立、这笔想法还缺哪些证据、一个说法能不能被检验、盈亏比结构是否自洽、计划在实际盘面上落不落得
  了地、组合有没有压在同一批暴露上、交易日志里的重复失误、一笔已经平掉的交易怎么复盘。上游 19 个模块里
  开放 **9 个**，整份目录从 36 条变成 **45 条**，默认仍然全部关闭。
- **十颗不进可选清单，逐颗有名字和理由**（写在该快照的 `UPSTREAM.md`）：券商 API 执行面那颗（`etoro`：
  让你在对话里交密钥、教助手真实下单）**连发布包都不进**；给仓位数字的（`position-sizing`）与给持仓
  加减动作的（`position-management`）按本仓一贯口径属于明确冲突——本项目不提供投资建议，也不替你动仓；
  四颗"把模块串成一条流程"的编排不开放（会话怎么分流由本插件自己决定，两处都在路由就会打架）；三颗把
  取数写死成"先问你用哪家付费服务商、再自己调接口"的不开放，本插件没有那些服务商的凭据，其中
  `earnings-preview` 还与已经收录的同名模块撞车。
- **「精选 Skills」的筛选条多一个标签：交易纪律**（中英文各一套显示名，切到中文界面不会露出英文原词）。
- **首页那行现在写着总数**：5 个开源项目、共 **45 个可选模块**。这个数字不再靠人手抄——配置页每一行都是
  按目录现算的，两处一旦不一致，回归测试会点名该改哪一边。

### Changed

- **这份快照的正文按本插件的取数与计算边界改了一遍**（10 份文件、17 处，只动"谁去取数、谁去算"这一件
  事）：这一份里没有"你自己去搜"那一句，但伸手取数换了形态——要使用者点选付费服务商、自己调它们的接口、
  认领对话里给过的 API 凭据，以及"宿主能跑代码就去用那个共享 python 模块"。在本插件里取数和统计量都是
  交出去的。判定档位、阈值、输入清单与分析结论**一字未改**；哪一颗完全没动（`post-trade-review` 原文
  就过关），也记在 `UPSTREAM.md` 里。
- **第三方清单补全**（`THIRD_PARTY_NOTICES.md`）：每份快照多一列「可选模块 / 快照内共」，一次说清
  卡片比快照少的那些是什么；宿主提供的那一节补上 React 与两个宿主客户端库（本插件既不打进也不声明
  它们）；新增"构建期使用、不随包分发"一节。首页致谢也补齐了五份快照。
- **包变小了**：上游仓库自己的 README 变体、CI 与 workflow、静态文档站、路线图和贡献指南这类只有人类
  读者会用的材料不再随包发出。排除口径写在每份快照自己的 `.npmignore` 里，回归测试逐条反查它是否真的
  生效——**现在连文件级规则也查**（此前只查目录，文件规则写了不生效也不会报错）。整包解包
  3.8 MB → **3.5 MB**、下载 1.3 MB → **1.15 MB**。上游自带的脚本与安装脚本作为可审查材料照旧留在
  盘上，本插件从不执行它们；老快照里残留的四份上游 `.gitignore` 一并清掉（ignore 规则会在本仓继续
  生效，那是过去真挡掉过文件的一族）。
- **社区 Skill 正文的合规检查多认六种形态**：`curl` 外部接口、"宿主能跑代码就去用脚本"、向使用者点选
  付费服务商、在对话里认领凭据，以及把取数写成"除非使用者明确要求否则别取实时数据"那类条件分支。
  这一族最早只有"你自己去 web search"一种写法；检查跟着上游的形态加宽，而不是跟着措辞放宽。

**开启新快照后请重启 DSH**：社区 Skill 的名单在宿主装配时算好，刷新页面不会重算（表现是卡片能勾、
点「详情」读不到原文、会话里也不出现）——上一版的"重启才装配"是同一件事。

## [2.7.2] - 2026-10-11

社区 Skill 目录多了第四份快照（**36 条**可选）。既有契约完全没动：工具入参与返回、能力清单、四把密钥
与凭据引用名、配置字段、会话日志格式、你已有的自选股数据与**已经开启的那几项 Skill**，全部照旧；
宿主要求与 2.7.1 相同（DSH`@0.2.0-rc.2`），不必换版本。

### Added

- **社区 Skill 目录新增第四份快照**：`DjNero11/peter-lynch-skill`（MIT，commit `e0eaf58`）——一条完整的
  个股研究流程。先做一次约 450 字的快筛，回答"这只股票值不值得花 2–5 小时深挖"，给出
  SKIP / WATCHLIST / DEEP RESEARCH；也可以直接走最长 3000 字的尽调报告。两条路径都强制**固定证据预算**
  （快筛默认 1–3 份来源、2–3 次取数）与**每条主张配一个可点开的来源链接**：取不到的字段就明说缺哪一项、
  该分析停在那一项上，不拿印象里的数字补。整份目录从 35 条变成 **36 条**，默认仍然关闭，只对你之后
  新建的 Capital 会话可见；解包体积 3.7 MB→**3.8 MB**（下载 1.3 MB）。
- **「精选 Skills」的筛选条多一个标签：彼得·林奇**。前三份快照按"分析视角"这个大类标注，这一份直接以
  人物命名——使用者真的会按"这是哪一种流派"来筛。中英文各一套显示名，切到中文界面不会露出英文原词。

### Changed

- **这份快照的正文按本插件的取数边界改写了一遍**（124 行，只动"谁去取数"这一件事）：上游写给"什么工具
  都在手边"的宿主，原文要求助手自己去搜、自己翻页；在本插件里取数是交出去的——结构化数据交给负责取数
  的角色，网页与披露材料交给负责检索的角色，把代码、要的字段、截止日期写清楚就行。方法论、评分表、
  预算数字、来源账本字段与输出模板**一字未改**；改了哪几类句子、为什么改，逐条写在该快照的
  `UPSTREAM.md` 里。报告口径另补一句：那份 X/10 打的是**论点自洽度与结构特征**，不预测涨跌，也不是
  买卖指令——本项目不提供投资建议。
- **社区 Skill 正文的合规检查把附属文件也扫进来了**：上一版只扫每颗 skill 的入口文件，而这一份改完入口
  才发现"你自己去搜"那句写在它的附属说明书里——运行时同样会被读到。现在一颗 skill 目录下的全部
  markdown 都在扫描范围内，其余三份快照照着复查一遍零命中。这一条对你没有可感变化，只决定下一份社区
  快照能不能进来。
- **这份快照标为 `watchlist`（观察中）而不是 `experimental`**：上游只有两次提交、自 2026-06-28 起没有
  更新（内容读起来是"按意图做完"而非"烂尾"，但维护信号薄）。开启前请自行复核它的来源与口径——它按美股
  与境外上市语境写，**不声称适用于 A 股**，筛选条上的「美股」标签就是这件事的提示。

## [2.7.1] - 2026-10-10

社区 Skill 目录多了第三份快照（**35 条**可选），并把「插件」页那张配置卡片重排了一遍。既有契约
完全没动：工具入参与返回、能力清单、四把密钥与凭据引用名、配置字段、会话日志格式、你已有的自选股
数据与**已经开启的那几项 Skill**，全部照旧；宿主要求与 2.7.0 相同（DSH`@0.2.0-rc.2`），不必换版本。

### Added

- **社区 Skill 目录新增第三份快照**：`yennanliu/InvestSkill`（MIT，commit `c3f2a17`）的 28 个美股
  模块——逐条主张核验、空头反方、披露文件与内部人追踪、压力测试、现金流与组合视角等，整份目录从 7 条
  变成 **35 条**，默认仍然全部关闭。上游自带的流程编排照旧排除（与本插件的角色路由冲突），上游脚本
  一条都不会被执行。整包解包体积因此从 2.2 MB→2.6 MB 那一档再抬到 **3.7 MB**（下载 1.2 MB）；每颗
  skill 的正文、references 与脚本、`LICENSE` 与 `UPSTREAM.md` 都在包里。
- **「精选 Skills」每一项多一颗「详情」**：点一下就摊开那份 `SKILL.md` **原文**（不渲染，就是源码，
  可以选中复制），开之前先看看它到底让助手做什么；窗口按 `Esc`、点外面或右上角的关闭都能收起来，
  英文代号也写在这扇窗口的标题下面。原文是**要看了才去取**的（鼠标停在「详情」上就先预热）：整份
  目录加起来约 750 KB，
  不该为"可能一次都不点"的动作在打开页面时就付掉；取不到会明说取不到（并说清是"这份快照读不到"还是
  "宿主进程还没有这条读原文的通道——这时要重启 DSH，刷新页面没有用"），绝不会把"没读到"写成一份空的原文。

### Changed

- **插件详情页的配置从"一长条"改成三格**：「数据源」「精选 Skills」「包含的组件」各占一格，进页面
  默认停在「数据源」。原来「数据源」标题底下压着一层「精选 Skills」小标题，读起来像是数据源的一个
  子项——这两块其实是平级的，现在平级了；往下滚四屏才能看完的日子也到此为止。
- **两格带数字**：「精选 Skills」标**已开启 / 收录总数**（例如 `2/35`，只标总数会让人以为整份目录
  都开着），「包含的组件」标组件行数。取不到那个行数时**只写名字、不写数字**——把"还不知道"写成 `0`
  就是骗你。
- **「包含的组件」这一格的内容仍是 DSH 自己画的那份组件清单**（行开关、运行状态、"共 N 个 · 运行 N"
  都住在它那里），我们只是把它接到这一格上：切到这一格它才显形，切走就收起。清单没有被我们重画一份，
  所以宿主哪天改它，不会出现两处说法不一样。
- **在「数据源」填了密钥还没按保存就切去别格，那一格会写明「数据源 未保存」**：填的东西不会因为你
  切格子就消失，但也不会替你保存。
- **三格的首行文字与顶部切换条之间留同样的距离**：以前每切一格版面就跳一下，看着像内容被换掉了。
  「包含的组件」那一格也不再额外写一行"清单在下方"的说明——点这一格看到的就是那份清单。
- **「精选 Skills」从上下排改成左右排**：能力筛选器挪到左边、按项数从多到少排（「全部」仍在最前），
  每一项后面跟着它下面有几项（例如「美股 26」），往下翻清单时这一列一直钉在左边——以前它在最上方，
  滚到第二十行就想筛选得先滚回去。「按能力筛选」那四个字不再占一行，屏幕读屏时仍然报得出这一组是什么。
  **已开启的那几项排在清单最前面**（同一档里仍按目录顺序）——不过这是**下次进入这一格时**的事：刚拨完
  开关那一行不会当场被抽走，切到别处再切回来它才升到上面（格子标题上的「已开启 / 收录总数」仍然实时）。
- **行面上的动作变干净了**：不再印 `buffett-investment-framework` 这种英文代号，**开启后的**技能那一行
  多出一颗「复制技能名」按钮（有边框、按得动，复制成功亮一下「已复制」再自己退回去——以前那行灰色小字
  既不明显也没有复位，像一个一直亮着的状态）。

## [2.7.0] - 2026-10-10

自选股从**"你每次贴给助手看"**变成**"助手自己读得到"**，并加上三套自带的研究流程与一份默认关闭的
社区 Skill 实验目录。按第二位（minor）口径发，因为**宿主要求变了**：本插件现在显式声明需要
DSH`@0.2.0-rc.2` 带的 `dsh-skill` 与 `dsh-skill-filesystem`（两颗精确版本；2.6.5 只声明了宿主内核）。
其余契约与 2.6.5 相同：既有工具的入参与返回、**94** 颗数据收集能力与 **14** 颗网页检索能力、四把密钥
与凭据引用名、配置字段、会话日志格式，以及**你已有的那份自选股数据**，全部没动。

**装完要做的两件事**：

1. **新建一个 Capital 模式会话**。选用开关在主插件装配时读一次，旧会话看不到新装配的东西。
2. 想让组合复盘直接用你面板里的仓位，先在自选股把那几只标成持仓并填占比。**不标就只是关注清单**，
   助手不会替你把"加过自选"读成"持有"。

已有清单**不需要任何处理**：持仓是新增的**可选**字段，没标过的旧条目一律按"纯关注"读，存储格式版本
没有抬，不必清空重来。

### Added

- **自选股面板可以把某几只标成实际持仓并填占比**。可交易的证券（A 股、场内基金、港股、美股）那一行
  的「更多」里多一行「持仓」，开关拨到开就标上，紧接着一行出现「持仓比例」，用 `+` / `−` 按 10 个
  百分点调（手动输入的数不会被吸附成整十），标过的行名称标红，拨回关就取消——点这一行的文字不会误删。
  单只最远走到 100%，那一格就置灰；因为只做多、不算空头，所有持仓加起来最多 120%，额度用完 `+`
  同样置灰，而"标了持仓但比例还空着"的那几格永远允许继续改。**指数没有这一行**——指数不是一个可持有、
  可配比率的标的；但历史上标过的指数持仓仍然照常标红、仍然给取消出口，只按类型画会把人锁死在里面改不掉。
  面板与宿主共用**同一份**类型与上限表：这两件事此前分两头各判一次，一旦放宽一头就是"点了没反应"或者
  "面板让填、宿主悄悄不收"。
- **主 Agent 多一颗只读的 `get_watchlist`**：读你本机那份清单——代码、名称、类型、添加日期、顺序
  （置顶在前），以及你标的持仓、自报的占比、标记日期与"距今多少天"。它**没有任何写入口**，增删与标记
  只能由你在面板里做；通用的子 Agent 明确拿不到这颗工具。占比是**你自报的**，助手原样引用、不自行折算
  也不补满 100%；标记距今较久、或者你说过"最近调过仓"，它会先跟你复述确认这份仓位仍然成立，再拿它做
  组合判断。"清单读不到"与"你确实没有自选股"是两件事，话术分开，不会把读取失败说成空清单。这份清单不含
  成本、股数与买卖流水，也不给行情——行情、财务与历史数值一律走原来的取数角色。
- **三套自带的研究流程**（默认装载，无需开关；结论都写在最终答复里，不新增工具、角色或报告通道）：
  单一标的完整投研报告、具体公告或事件的影响核验、持仓与组合复盘（先读上面那颗只读工具）。主 Agent 的
  人设里补了对应的三条分流，README 新增「试试这三类研究」三段可以直接照抄的指令。
- **社区 Skill 自选实验目录，默认全部关闭**。里面是两份 MIT 协议的固定快照：
  `finterm-ai/investment-skills`（commit `7235d34`）与 `spikeHongg/china-stock-research-skills`
  （commit `d49f1f3`），共 7 条可选。开关在「插件」→ **Capital Generation** → 「配置」页新增的
  「选用 Skill」段：可按能力标签筛选，每一格旁边写着来源与仓库、状态、最近提交、下次复查日期和风险提示。
  状态只有两种说法：`experimental`（能用，但按美股语境写，不能直接当 A 股规则）与 `watchlist`（上游
  九十天内没有提交，启用前请自己复核内容和出处）。能力标签只说明"这条能帮上什么"，不代表推荐或背书。
  开启后**只对之后新建的 Capital 根会话生效，子 Agent 不继承**；上游自带的编排 skill 被排除，因为它和
  本插件既有的角色路由冲突；上游脚本只作为材料保留，一条都不会被执行。
  体积说清楚：装出去的是**运行时正文与溯源**——每颗 skill 的正文、references 与脚本，加上两份 `LICENSE`
  和 `UPSTREAM.md`；上游 README 用的成图和它自己的 viz 站点不进包（同一批图在仓库里还存了两份）。整包
  解包体积因此只从 2.2 MB 抬到 2.6 MB，下载 869 kB。全量快照仍然完整住在仓库里，从 `github:` 安装、
  或回看"它当时是哪个 commit、原文怎么写"都不受影响。
## [2.6.5] - 2026-10-08

上游数据源的一轮**外部巡检**：仓库里新加了一条每天早上的契约巡检，不合格自动开 GitHub Issue。
**插件本身的行为一行都没变**——工具入参、数据能力、四把密钥与凭据引用名、配置字段、会话日志格式
与自选股存储 schema 全部与 2.6.4 相同，宿主仍要求 `0.2.0-rc.2`，装过的不必重装。按第三位（patch）
口径：这一版发出去的内容只有版本号与下面这段说明。

### Added

- **每天 07:00（北京时间）的数据源契约巡检**：94 颗已注册能力连同检索来源与协议端点共 113 条登记，
  日档真打 73 条、周六全量 109 条，各发一次最小请求，按**状态 / 响应时间 / 核心字段**三件事出结论。
  "核心字段"不另立清单——契约就是生产代码里那颗 `output.schema`（它本来就必须在落盘前过
  `validateOutput`），巡检复用同一颗，字段清单不可能与线上取数各说各话。
- **分层，按"稳不稳"而不是按"重要不重要"**：与抓取直接相关的东财 21 / 腾讯 9 / 具名来源 9 每天打；
  Fuyao 只挑常用股票接口进日档（26 次/天），基金一类冷门接口排到周六全量。Wind 每天只做一次
  **不计费**的协议握手（`initialize` + `tools/list`，6 台 server 各一次），取数级探针一律不做——它烧积分。
- **一天一张汇总 Issue**：只有结构 / 状态级失败（`GUARD` / `ENVELOPE` / `HTTP_STATUS`）才开单；
  网络抖动、慢、空结果写进正文但不进结论。退出码分工是**红 = 我方工具坏了，Issue = 上游坏了**，
  两个信道不许混。"连续第 N 天"与"已恢复"都从同 label 的未关闭单里数出来，不另建一份状态存储。
- **一条看门狗管"巡检自己没跑"**：cron 被 60 天不活动静默关掉、YAML 语法错、文件被误删，表现都是
  "一切正常"，所以另配每天 09:30 的检查——26 小时内没有巡检运行记录就单独开一张。
- **视角写进结论里**：巡检只有 GitHub 海外出口，报告固定带出口 IP/ASN 加一句「本结论仅代表上述网络
  视角」。实测两个视角能给出**相反**的结论：`push2.eastmoney.com/api/qt/clist/get` 只从国内出口被 RST，
  `sseinfo.com` 只从海外出口吃 403（WAF）。后者进影子模式——照跑照记但不进结论，12 月复核；
  确属本视角抓不到的 4 条登记为 `excluded` 并逐条写明出处，默认它有效，等使用者报上来再处理。

### Fixed

- **巡检会把自己锁死**（第一次真跑就挂在第一条探针上，不报错也不超时）：为了"复用生产实现"，把
  `sharedEastmoneyThrottle()` 套在 `source.execute()` 外面，而 `execute()` 内部**已经**在同一条节流链上
  排队——外层占着链等内层完成，内层排在同一条链后面等外层让位。同一个单例被套两次不是复用，是自锁。
  现在东财 / 腾讯 / 具名来源由巡检**不加任何一层**，节奏归生产代码；只有本来没有节流的 Fuyao 由巡检
  自己加 400 ms 地板。
- **响应时间预算不能同时当超时用**：Wind 协议探针起初把 `budgetMs` 直接当 abort，6 台 server 里 3 台
  报"传输失败"；把 abort 放宽到与生产 `WIND_REQUEST_TIMEOUT_MS` 同值 60 s 后六台全在 226–494 ms 通过。
  "慢"和"坏"是两个判据、需要两个数，混成一个就会把慢服务天天误报成挂了。
- **CI 里凭据没映射进环境**：GitHub 不会把 repository secrets 自动注进 `env`，漏写的对称症状是
  "CI 天天红、本地怎么跑都好"。新增两条回归直接读 workflow 正文，逐条核对凭据映射，并钉住 cron 的
  UTC 偏移（日期与星期都退一天，写错的那一档永远打不到且日档照样全绿）。

## [2.6.4] - 2026-10-08

自选股**搜索与下拉**的一轮修复加放开：**工具入参、数据能力、四把密钥与凭据引用名、配置字段、
会话日志格式与自选股存储 schema 一律没动**，宿主仍要求 `0.2.0-rc.2`，无需迁移。按第三位（patch）
口径——变更全部落在自选股面板自身的输入与展示里，不破坏既有工具 / 配置 / 会话。

### Fixed

- **A 股搜索的大小写**（用户报"港美股/指数必须严格大写"，实测根因在 A 股那一路）：Fuyao
  `ticker_search` 的 `q` 是**区分大小写的子串匹配**——实测 `tcl` 0 条 / `TCL` 3 条、`etf` 0 条 /
  `ETF` 50 条、`600519.sh` 0 条 / `600519.SH` 1 条。所以 `q` 含 ASCII 小写时**原样 + 全大写两笔
  并发**、按 canonical 键去重（原样那份在前）；不含小写仍只发一笔，不白烧配额。全量 8708 条
  A 股 / 指数 / ETF 名称里含小写拉丁字母的只有 8 条、且全是 `.TI` 概念指数（候选阶段就被挡掉）。
  港美股那两路实测**不区分大小写**（`aapl` / `AAPL` / `apple` 回包逐字节相同），不跟着多问。
- **点一下「添加」下拉就没了**（连续添加被这一下打断）：候选行用的是真 `disabled`，浏览器随即把
  焦点踢到 body，搜索段的 `onBlur` 拿到 `relatedTarget: null` 就判"点到框外"收起下拉。改用
  `aria-disabled`（不动焦点）+ `onClick` guard 承担"禁止点击"，CSS 里的 `.option:disabled` 一并删掉
  ——留着它就是留了一条会复发的路。
- **"还有更多"那句不再冻结、也不再说假话**：tip 从浮层里搬进**滚动区末尾**（滚到底才看得见），
  文案改成「没有更多，请输入准确的证券代码或名称。」——候选已经一行不落地画出来，"候选不止这些"
  此刻是假话。判据也只剩一种 truthful 形态：某一路回满**它自己那一档**（按笔算；两笔并起来超档时
  我们自己砍的那一刀同样算"被砍"）。

### Added

- **候选池放开到 70 条、不再切片**：上游没有第二页——smartbox 每笔硬顶 10 条（8 种抬条数写法全
  无效，`p=` / `offset=` 等 7 种分页写法回包与基线逐字节相同），Fuyao `limit` 取官方上限 50、
  `offset` 被忽略。原先那刀"倒逼缩小输入"的 20 条切掉的全是我们本来能给的行（实测 `q=etf` 回
  20 条全是 `.SZ`，港美一行都不露）。上界 = 三路上游硬顶之和 `50+10+10=70`，回给浏览器约 9.6 KB。
- **下拉顶部筛选头「全部 / CN / HK / US」**：默认全部、带各市场真实条数（"怎么全是 A 股，港股美股
  呢"的答案就在 `HK 10 / US 10` 这几个数字里）；切档**只改显示、不出网、不收下拉**，空档另说
  「这个市场下没有匹配的标的」。合并顺序仍按 A 股 → 港 → 美不变，"让用户自己筛"落在这个头上。
- **候选行右侧两态胶囊「添加 / 已添加」**：「添加」沿用「刷新报价」那颗 verb 按钮的配方（state 色
  12% 淡底 + 25% 描边 + 同色字），整行唯一带色的元素；「已添加」透明底 + tertiary 字、点了不再出网。
  类型徽标挪到代码右边（与自选股清单第一列同款排法）；行的 `title` 改成**证券全称**——旧版写的是
  「添加」，而美股长名会被截断，全称只有原生 tooltip 给得全。

### Changed

- **一屏从 3 行到 5~6 行**：下拉 `max-height` 与清单那格的 `min-height` **同值** 246 → **320**
  （不等就被卡片 `overflow: hidden` 裁掉一截，测试里有同值断言），候选行 `padding` 由 10px 14px
  收到 6px 12px、行高约 47px。两个数是配套的：只抬浮层不压行高，多出来的空间会被行高吃掉。
- **加完一条不收下拉、不清输入**：`lastQuery` 不重置 ⇒ 同一个词不会被重发；在途只拦它自己那一条
  （并发添加是安全的，服务端把清单读写串在一条队列上），`searchError` / `searchPartial` 也不擦
  ——下拉还开着，把真话擦掉就是让它失效。

## [2.6.3] - 2026-10-07

自选股并入**港股与美股**，同时补上此前整块缺失的**港美股指数点位**（面板与 Agent 用同一颗能力取数）。
**既有工具入参、已有数据能力、四把密钥与凭据引用名、配置字段与会话日志格式都没变**，无需迁移，
宿主仍要求 `0.2.0-rc.2`。自选股存储只给报价加了两格**可选**字段（`currency` / `source_time`），
老清单照读、不必清空重加；新增的三种代码形状（`00700.HK` / `HSI.HK` / `AAPL.OQ`）走的是同一个 v1 schema。

### Added

- **一个搜索入口、三市合并**：一次输入并发问同花顺（A 股 / A 股指数 / 场内 ETF）与腾讯公开检索
  （港、美各一次），合并后按完整代码去重、命中的那条排最前。为什么港美要各问一次而不是一次
  `t=all`：实测 `t=all&q=富通` 回 9 条 A 股 + 1 条港股、**0 条美股**——共用一次会让"美股这一档
  根本没进候选"从偶发变成常态。某一路挂了其余路照常给，下拉那一行点名挂的是哪一路；
  **没配 Fuyao 密钥也能加、能刷港美股**（原先 `credential_missing` 锁的是整块面板，现在它的射程
  只剩 A 股那一路）。
- **两颗指数点位能力**（`tencent_hk_index_quote` / `tencent_us_index_quote`，能力总数 92 → 94、
  腾讯公开源 7 → 9）：恒生 / 恒生科技 / 国企指数 / 恒指波动率 / 纳斯达克 / 道琼斯 / 标普500
  当场回行、盘中在动。口径刻意是窄的：只取点位、昨收、涨跌与时刻，**成交量 / 成交额 / 换手率 /
  市值四列一律不进表**——实测指数行那两列相等且是万元级（美指那一列 2.1e14），谁也说不出单位。
  ⛔ 指数写法不许猜：`usSSPX` 会回一只真 ETF 且**不报错**，所以只认搜索回来的写法，回包形状再核一遍。
- **种子清单换成 上证指数 / 恒生指数 / 纳斯达克 / 标普500**（只对新出现的清单生效，已有清单不动）。

### Changed

- **面板每一行现在标市场**：`A股 / A指 / 港股 / 港指 / 美股 / 美指` 六档、三市三种底色。场内 ETF
  归进 A股那一档（它的报价就是二级市场的价格）；"这是 ETF"那一层挪进行内「预测」「复盘」递进
  输入框的那句话里，Agent 仍靠它选端点。
- **一次搜索给到 20 条候选**（原先 10 条）。A 股那一路按 20 要（Fuyao `limit` 官方取值 1~50），
  腾讯那两路实测**硬顶 10 条**（`&n=` / `&count=` / `&size=` 等六种写法逐条试过，全部无效），
  所以"还有更多"分两种情形判：合并后撞一屏，或某一路被上游砍在自己那一档——后者合并结果
  不到 20 条，也照样要告诉用户缩小输入。
- 停牌 / 无成交的行上游回的是 `0.00`，那一格现在画**破折号**而不是 0.00%；港美股与港美股指数行的
  tooltip 多一句**交易所当地时间**（原样给，不做时区换算）。
- README 的自选股截图换成三市同屏那一张。

## [2.6.2] - 2026-10-07

新增一份示例报告（[假期后研判报告](docs/sample/假期后研判报告.md)），README 首页的样例链接指向它；
顺带把安装与升级说明里两处**说不准**的地方改对。**工具入参、数据能力、配置字段与会话日志格式都没变**，
无需迁移，宿主仍要求 `0.2.0-rc.2`。

### Changed

- **README**：首页样例链接换成新报告；桌面端「添加插件」补上直接填 `v587d/capital-generation`
  这一种写法（实测可用）；FAQ 新增「刚发布的新版本装不到」。原因有两条，此前只写了一条：
  ① 宿主侧包管理器有**发布冷却策略**（pnpm 的 `minimumReleaseAge`），刚发布的新版本会被跳过、
  静默装成上一版——实测**写全版本号也不能绕过**；② 国内镜像同步滞后。急着用最新代码走仓库地址。
- **发版后自动通知 npmmirror 同步**。镜像同步是异步的：2.6.1 那次实测镜像恰好在官方源出现新版本
  **前两秒**完成过一次同步，之后十几小时没再碰这个包。CI 发版成功后 PUT 一次 sync 端点（owner 的
  标准动作，无需鉴权）；同步失败不判红——官方源已可用，镜像晚点追上只是延迟。
  **踢的时机**要排在"官方源认账"之后：`npm publish` 回执是 202"处理中"，官方源自己要几分钟才认
  这个版本，2.6.2 那次 CI 一发布完就踢，镜像同步到的是还没有新版本的包。

## [2.6.1] - 2026-10-06

这一版只动**发版这条路本身**：从"本机手动 `npm publish`"改成"推 tag 由 CI 发"。包内容、工具入参、
数据能力、配置字段与会话日志格式**全都没变**，无需迁移，宿主仍要求 `0.2.0-rc.2`。

### Changed

- **发版走 GitHub Actions。**推 `v<X.Y.Z>` tag 触发构建 + 测试 + 发布。身份用 npm 的 Trusted
  Publishing（OIDC），仓库里不存 npm token：临时 token 七天到期，到期的表现不是"提示要换 token"，
  而是发版当夜红一条谁都发不动的构建。代价是发版主路径搬进了 CI。
- **npm 页面自此带 provenance**，能回答"这个 tarball 是哪次构建产生的"——手动发布答不上这一问，
  而 2.6.0 那次连"发没发成功"都要回头翻日志（registry 回的是 `202 处理中`，不是 `201`）。
- 发版通道带两道 registry **自己不会报错**的闸门：① tag 与 `package.json` 版本不一致时，发出去的
  是旧代码而按 `#vX` 安装的用户拿到的也是旧代码；② 已在 registry 上的版本改为跳过，否则"手动发过
  再跑 CI"和任何一次 rerun 都会撞 `E409`，且红得看不出原因。
- README 的「安装插件」补上 npm 那条路（`dsh plugin --profile web add @v587d/capital-generation`），
  与原有 `github:` 一条并列：前者取已发布版本，后者取仓库当前代码。两条装到的东西一致——构建是
  确定性的，仓库里已提交的 `lib/` 与 CI 现构建的结果逐字节相同（本版实测）。
- `package.json` 补 `repository` / `homepage` / `bugs` 三项（此前全缺：npm 页面不显示仓库链接）。

## [2.6.0] - 2026-10-06

这一版按顺序做了两件互为前提的事：**先解开能力目录与单能力详情的体积**，再把 `data_collector` 从
**69 个 capability 扩到 92 个**（东方财富 5 → 21、腾讯公开 HTTP 3 → 7、Wind 金融数据服务 0 → 3）。
顺序不是审美：69 条那一档目录已占上限的 **90%**、最宽的那条详情 **95%**，再补任何一条都可能
"注册成功却静默看不见"——用户问得到、Agent 答错。新增的 23 条**全部先打真报文再写契约**；Wind 另配
一台真报文仪器（约 24 次 + 第二轮 8 次），线上 server 与设计蓝本不一致的七处一律按报文定形。

**迁移**：只有一处**模型侧**协议形状变了——`list_capabilities` 的回包从 JSON 数组改成一行一条
`capability|summary|paginated` 的纯文本。**工具名、`request_data` / `describe_capability` 的入参、
四把密钥与凭据引用名、Dataset 目录结构、会话日志格式、图表交付通道都没变**；仓内 persona 与 skill
已同步，只有仓外脚本若按 JSON 解析那份目录才需要改读法。已存密钥不必重填，无需换宿主版本，仍要求
`0.2.0-rc.2`。Wind 那三条按次消耗上游积分，没配 `WIND_API_KEY` 时其余 89 条照常。

### Added

- **容量第 0 步：目录改紧凑行编码、详情改字段字典**（`src/data-collector/hub.ts` + `tools.ts`）。
  目录实测 5530 → **2435** 字符（69 条那一档，均摊 80 → 35 字符/条），根因是 JSON 键名与标点占了
  58% 的字节，余量从"再放 7 条"变成"再放 100 条以上"；`describe_capability` 用 `output_fields`
  逐行字典（`路径:类型[:说明]`，`?` 为可空、`[].` 为数组元素字段）替代逐列 JSON Schema，把详情体积
  与列数**解耦**（最大详情 3891 → 2771——45 列的两融与 72 列的可转债第一次注册就会打穿 4096）。
  权威声明仍住 `output_schema`，护栏与宿主返回值校验照旧：字典只是投影，不是第二份真相。分隔符
  `|` 与换行由生产者转义——撞车属于"错了不报错、只是话说错"，模型会把一条能力读成两条。
- **东财宏观九条**（`eastmoney_cpi` / `_ppi` / `_gdp` / `_pmi` / `_money_supply` / `_rmb_loan` /
  `_customs_trade` / `_retail_sales` / `_deposit_reserve`）：补的是当时最大的整块空白（Fuyao 全文
  零命中宏观指标），零新增密钥与依赖、共用既有东财节流客户端，数据深度 2006–2010 年起、最新到
  2026-09。每表先取 200 行统计缺键与 null 分布再写契约：社零 15/200 为 null、存准率公告 30/58 为
  null，一律按可空声明、**null 不补 0**；新增人民币贷款出现 -5896 的负值是事实，描述里明令不得当
  脏数据过滤；海关进出口金额**单位无法定档**（千美元与万元人民币两种解释都能对上公开量级其一），
  所以不承诺单位、禁止换算成元或美元写进结论，要绝对额改走网页检索面的官方材料。
- **沪深港通两条**（`eastmoney_mutual_flow` / `eastmoney_mutual_quota`）：真报文复核推翻了设计文档里
  "沪深港通金额字段全为 null"的记录——停止披露买卖明细的只有**北向**三档，南向四项金额都有值。
  渠道身份不靠记忆：用上游自标的 `MUTUAL_TYPE_NAME` 加同日成交额加法核对（001+003=005、002+004=006
  在 2026-09-30 精确成立）后写成枚举。`mutual_quota` 实测全表只有当日四条、无历史，因此注册成不分页 +
  60 秒新鲜度的快照，并发现**同一列跨方向单位不一致**（北向 52000 = 520 亿元、南向 42000000000 =
  420 亿元），producer 判不了，只能在描述里禁止跨方向比较。
- **东财资金与筹码五条**：`eastmoney_main_capital_snapshot`（补 Fuyao `code=2004` 永久关闭的 A 股
  主力资金，但上游只滚动保留**最近一个交易日**的全市场截面 ⇒ 注册成快照、参数面没有日期，给了就
  `unsupported parameter` 响亮拒绝，描述写死"不要按日期循环请求"，否则模型会把 `9201` 空结果当取数
  失败反复重试）、`eastmoney_dividend_plan`（送转与派息按**每 10 股**口径承诺，标度证据来自上游自己的
  原文 `plan_profile`「10派280.2423元(含税)」配 `PRETAX_BONUS_RMB=280.2423`；原文一并保留可对照）、
  `eastmoney_holder_number_snapshot`（上游只有最新一期 ⇒ 截面能力；`END_DATE` 报告期与
  `HOLD_NOTICE_DATE` 披露日**分列**，实测茅台 2026-06-30 / 2026-08-15）、`eastmoney_margin_trading`
  （取用 42 列，口径由上游自己的加减关系证明：`RZRQYE = RZYE + RQYE`、`RZJME = RZMRE - RZCHE` 等
  实测两只票精确成立；推不出唯一解释的列命名带 `_raw` 且只允许同列比较）、
  `eastmoney_convertible_bond_list`（72 列**实测不含行情**：转债现价 / 正股现价 / 最新转股价 / PBV
  一类 1059/1059 恒 null，转股溢价率恒为占位值 100 ⇒ 只取 29 列发行条款，丢弃的列在描述里点名，
  免得恒 null 被读成取数失败；`BOND_EXPIRE` 是**实际存续年数**不是合同期限）。
- **腾讯港股与美股四条**（`tencent_hk_quote` / `tencent_us_quote` / `tencent_hk_kline` /
  `tencent_us_kline`）：逐列核验后确认**不能复用 A 股那张字段表**——同一列位在不同市场不是同一个
  意思：币种 A 股没有、港股在第 75 位、美股在第 35 位；成交额在港股**指数行**是万元而个股行是元
  （所以指数代码拒收，两种量纲不许进同一列）。三处口径是被样本推翻后才定下来的：换手率分母按苹果
  推是"流通股本"，加进 GOOGL / BRK.B 才发现上游给的是总股本；52 周高低与日线序列对不上就**不收录**，
  指回 K 线自己算；美股写法由上游裁决（快照只认不带后缀、K 线只认带正确后缀，而 `BRK.B` 的点号既是
  级别码又可能是交易所码 ⇒ 两位以上尾段直接剥、单字母先照原样问）。覆盖缺口照 `tencent_ticks` 拒
  北交所的先例写明并在参数层拒绝：港美股无分钟线、不支持日期区间（实测 `start`/`end` 被忽略、照样回
  最近 640 条 ⇒ 直接拒绝而不是静默忽略）、美股不提供 hfq。主机轮换收成一份实现，港美股入口对
  `bad params` **一次即停**——套用"空返回就换机并拉黑 120 秒"会把写错的参数算成机房故障，一次污染
  三个入口。
- **Wind 三条**（`src/sources/wind-mcp.ts`，托管 MCP，**按次消耗上游积分**）：`wind_edb_search`
  （指标找码）、`wind_edb_query`（按日期区间取宏观/行业/汇率序列——**EDB 是本仓唯一来源**）、
  `wind_stock_kline`（日/周/月与 1–30 分钟，A股+港股+美股，每根带成交额、换手与均价）。接入前用
  `scripts/spike-wind.mjs` 打真报文，线上 server 1.25.0 与蓝本 2.0.4 不一致的七处全部按报文定形：
  `rows` 是**标量数组不是行对象**、`columns[].type` 恒写 `string` 因而数值由本仓解析（解析不了就
  响亮失败）、K 线**没有 CLOSE 列**（`MATCH` 就是收盘价）、时间写法一张表三种且每行带自己的交易所
  偏移（整段按 +08:00 处理会把美股错位 12 小时）。参数面逐项有报文：`adjust` 只给 `none`/`qfq`
  （后复权是"以 afdate 为锚向未来放大"，锚取当日时历史逐位等于不复权——**名字骗人**，拒绝）、
  `period` 只放开打过报文的七档（60 分钟两次都挂到超时）、不提供 `count` 与 EDB 的 `observation`
  （给 3 期只回 2 期）、逗号多码直接拒（蓝本写"多个代码用逗号分隔"，线上挂满 60 秒）。超时预算按
  "随时可能挂"而非按健康响应设计：健康回执 0.59–2.3 秒，单次上游取 **12 秒**，病态请求在 Hub 给出
  无信息的 `request timed out` 之前先由数据源给出**带原因**的 `wind_upstream_timeout`。与
  `wind_docs_*` 共用同一份 `wind-client.ts` 与同一把 `WIND_API_KEY`，注册只看结构、Key 留到调用期解析。
- **两台仪器与一份共用实现**：`scripts/spike-wind.mjs`（`--auth` 逐 server 握手、`--list` 取真实工具面，
  两者**不计费**；`--call <server>::<tool> --repeat N` 打印形状、键名、单位、null 计数与重复调用差异；
  不落盘正文、不打印 Key）、`npm run smoke:wind`（走**已注册的 DataSource**，护栏与解析一起复核，默认
  三条各一次）、`scripts/lib/credentials.mjs`（env → credentials 文件的两级解析收成一份，
  `smoke:fuyao` 一并改用——再抄一遍就是重复实现那一族）。

### Changed

- **归属判据先于补录**（`capital-orchestration` / `capital-web-protocol` / `capital-data-protocol`
  三个 skill）：路由表加四问过筛，并写明**终判据是错法**——collector 失败给响亮错误码、retriever 失败
  是"抓到什么算什么"，所以凡要写进用户结论的数字一律委派 `data_collector`；网页检索面新增"要数值序列
  或表格就停手回告"，并把 Wind 积分限定在"免费来源覆盖不了看趋势"那一刻（数据面那三条的路由措辞还没动，
  见「已知未决」）。事后迁移等于重写契约，所以这条排在补录任何新源之前落地。
- **研发约定新增两条**（`docs/dev/tool-schema.md` §10.6 / §10.7）：行键一律 ASCII snake_case
  （机理：全角/半角复现不一致就匹配零行，而 `query_type_conflict` 只拦类型冲突，于是变成静默空结果），
  以及归一化跑两遍 ⇒ **键名不许改、必须幂等**。`AGENTS.md` §10 的指针升到 §10.1–§10.7。
- **`resolve_data_time_range` 的能力表随补录同步**：东财新加的 13 条日期区间（含"区间过滤的是除权日 /
  起息日 / 报告期"这类 warning，宏观九条一律不设区间上限以便翻到 2010 年以前）、Wind 两条
  （`wind_edb_query` 不设上限，`wind_stock_kline` 十年上限 + 分钟档 10 天 warning）。
- **`query_hint` 从 `wind_` 前缀判据改成显式点名能力**：前缀会把"时间写在 question 里"的提示语发给
  带真实日期参数的取数能力，等于邀请模型把日期塞进自然语言。
- **文档同步**：能力总表重新生成（92 条，新增 Wind 分组、"Wind 按次计费"与"Wind 不接哪几类及理由"），
  网页检索能力表补一条边界（本面只有公告与新闻两个 Wind 工具，数值序列在数据能力表）；README 的 Wind
  密钥用途随之改写。

### Fixed

- **⛔ 四条东财能力的单票过滤被本仓自己的第二遍归一化拒掉**（`dividend_plan` / `margin_trading`
  完全不可用，`main_capital_snapshot` / `holder_number_snapshot` 只能取全市场截面）。机理：
  `normalizeParams` 按设计跑**两遍**（Hub 入队前一次，`createSource` 的 execute 内再一次），而这四条
  在归一化里把 `ticker` **改名**成内部叫法 `thscode`，第二遍的 `assertKnown` 只认声明过的 `ticker`，
  护栏于是拒了自己规范化出来的键。修复是就地归一化（键名不动、只换值）并修五处读取点。
  **为什么 766 个测试全绿却漏了**：原来那条幂等回归只手抄两条样例，新能力进不了覆盖，且所有单测都
  直接调 `source.execute`（只跑一遍），没有一条走过 Hub。新增 `test/source-normalize-contract.test.mjs`
  把它做成**结构不变量**：样例覆盖数必须等于注册数（缺能力即失败，不静默少测）、归一化不得发明
  `input_schema` 没声明的键、双跑幂等、并走 Hub 真实入口断言单票 filter 确实到达上游。写它的当场
  就抓出第二处错。
- **字段字典把 enum 字段错标成 `json`**：只有 `enum` 没写 `type` 的字段此前在 `output_fields` 里被标成
  `json`，模型会以为取值开放；现在按取值推断类型并在说明段列出 `取值 a/b`，skill 同步写了这条读法并配回归。
- **真报文仪器自己会被空表打崩**：`rows: []` 时探针直接取 `rows[0]`。缺数与故障是两条分支，
  仪器少一条就等于把"没有数据"读成"上游坏了"。

### 已知未决（本版不改代码）

- **Wind 的港美股分钟线仍未证实**：分钟档每一档都有过真报文，但那些回执都是 **A 股**的代码；港美股
  分钟只在另一条上游工具（`get_stock_quote`）上取到过报文，而本能力走的 `get_stock_kline` 只给出过
  A 股分钟（含一次 653ms 就快回的空表）。`stock_data` 那台在这一轮里连续挂满 60 秒，连前一天正常的
  港股日线也挂。稳定之后用 `npm run smoke:wind -- --minute 00700.HK --date <最近交易日>` 复验。
- **积分成本仍不可见**：门户没读到余额与单次消耗，`request_data` 也没有计费概念。现在只有两条硬约束
  兜着——计费类错误一律不自动重试、同一请求在缓存新鲜度内复用已落盘的 Dataset（宏观 6 小时、K 线
  1 分钟）；用量本身无人可读。数据面"免费来源优先"的路由措辞属下一轮（见下条）。
- `issusp`（停牌行是否出现）、周/月根的标签日口径、长区间 Dataset 在 profile 那一侧的表现，都按
  "未验不注册"留在真报文之后；`capital-data-protocol` 里 Wind 的路由措辞与来源标注属下一轮。
- 东财与腾讯的覆盖缺口按**参数层拒绝**处理（港股指数代码、美股 hfq、港美股分钟线），不是运行时兜底；
  照 `tencent_ticks` 拒北交所的先例，拒绝比静默降级诚实。

**验证**：`npm test` 788/788（含 19 条 Wind 真报文回归、新的归一化契约表与发版闸门）、
`npm run check:dsh` 25/25、`npm run smoke:boot` 真起进程挂载无 broken。扩容之后两道体积闸门实测：
目录 **3434 / 6144 字符（56%）**，这一道回到了有余量的档位；单能力详情最大 **3738 / 4096（91%）**
——可转债那张（72 列里只取 29 列），仍贴着上限，下一张更宽的表要么先按 §10.6 收敛列数、要么把说明写短。

## [2.5.4] - 2026-10-05

这一版只动**设置卡片的落点与说法**：填密钥从"点三下"变成"点一下"（卡片搬到插件主页自己的「配置」段），
五条提示重写、"官方文档"贴到每个密钥名右侧，插件在「插件」页终于有了一个中文名字。**工具入参、数据能力、
配置字段的 schema 与凭据引用名（`FUYAO_API_KEY` 那四个）、会话日志格式都没变**——已存的密钥不必重填，
历史会话照常读。无需迁移，宿主仍要求 `0.2.0-rc.2`。

### Changed

- **⛔ 设置卡片的座位从行级搬到组合包级。**原先要「插件」→ 本包 →「包含的组件」里点 `capital-config`
  那一行才看到表单（三跳），"设置藏得太深"是这一版收到的主要反馈。现在卡片坐在
  `plugins.bundle.config`（key = 组合包名），打开插件主页就在描述与「包含的组件」之间。**`capital-config`
  那一行没有删**：它仍是 settings 命名空间的来源（条目 id 四处同字那条链不变），只是不再充当座位。
  判据一句话：每深一跳就多一次"设置里没这个插件"。
- **卡片话术与排布**：① 「官方文档」不再是提示里的一句话，而是贴在密钥名右侧的链接（新标签页打开、
  带右上角斜箭头图标），四条提示因此各省一行；② 去掉「必填 / 选填」——这四个密钥**现在全都是选填**，
  缺哪个只是对应能力不可用，其他照常；③ 五条提示统一收成"… 保存后新 Capital 模式会话生效"（原先写
  "新会话"，用户会去开一个普通会话，然后发现没生效）；④ 本机直连与 PaddleOCR 两段说明重写，只说
  开启之后会发生什么；⑤ 回退开关移到四个密钥之后——它不是密钥，夹在密钥行中间会被读成第五个 Key。
- **插件在「插件」页有了中文名字**：卡片与详情页主标题从 `@v587d/capital-generation` 变成
  「Capital Generation（证券研究）」（英文界面是 "Capital Generation"）。DSH 读显示名只有一个入口——
  `<裸包名>/locale/<语言>.json` 里的 `meta.title`，所以根包补了 `locale/{en,zh}.json` 与
  `exports["./locale/*.json"]`（`icon` 早就在生效，只是以前没人给它名字）。
- README 的指路措辞随之改：**列表卡片只显示标题，不再显示 npm 包名**（详情页仍以小灰字给出包名）。

### Fixed

- **`npm run check:dsh` 把"探针没返回结果"当成通过**：异步探针漏了 `return`、或返回了错形状时，过滤器只看
  `status === 'fail'`，于是那条接口等于没探——账本要防的正是这种"看起来很全、实际没人探"。现在没有合法
  `status` 一律判失败并点名（同一族：谎报绿灯的体检脚本，见 2.5.2）。

### 已知未决（本版不改代码）

- 「包含的组件」那三行仍显示 `file:///…` 安装路径。这不是漏配：行级显示名走的是**同一个** `readPluginMeta`，
  但它要求行名是**裸包名**，而 patch 装载时会把 `./` 开头的行名就地改写成 `file://` URL，宿主再也拿不到包名。
  要变好看只有把三颗嵌套目录发成真包——`file:` 依赖在 pnpm 下会**直接装不上**（实测
  `ERR_PNPM_LINKED_PKG_DIR_NOT_FOUND`，tarball 与 git 两种安装形态都失败），而且即使标题变好，页面仍会把
  路径以小灰字列出来。方向是提给上游：让 `readPluginMeta` 对 path-like 行名先回落到最近的 package.json
  （`dsh-client-modules` 里已有 `nearestPackage`）。判据与实测都记在接口账本的 L25。

## [2.5.3] - 2026-10-01

这一版只动**自选股**：先把清单上限从 10 条抬到 30 条（10 条对真实自选盘不够用），再把发版前那轮整体
review 里"错了不报错、只是话说错"的十二处一并收口。**模型工具表、数据能力、设置卡片、会话日志格式
都没变**；自选股那几个本机路由只多不少——超限的回包现在多带一个 `limit`，报价快照里"没有涨跌"这一档
从假的 `0.00` 变成诚实的"没有"。无需迁移，宿主仍要求 `0.2.0-rc.2`。

### Changed

- **自选股上限 10 → 30 条。**满了照旧拒绝添加，但那句提示里的数字改由服务端给（面板不再中英文各抄
  一份"10"，抬上限不会只改红一边）。首次打开仍播种 4 条主要指数，因此实际可加 26 条。
- **报价刷新提速。**同花顺不接受逗号多值的场内基金，只能逐只问；上限抬到 30 之后改成 4 路并发，
  并把一次刷新的总预算改成随清单条数走（10 条这一档与上一版完全同时长，30 条封顶 90 秒）。预算用完
  时还没被问到的那些行如实标"刷新超时"，不冒充"这个标的没有报价"。
- **「预测」「复盘」两枚按钮图标化，并移进「操作」那一列。**原先是两枚铺满整格的描边方块（"太宽、
  显得笨、且挤"），现在与「更多」同栏成簇，字面只留在鼠标悬停提示与读屏标签里。图标换成语义更近的
  两支：靶心（那句话要的是未来走势与关键点位）、带笔的清单（对着已发生的行情写一遍）。
- **表头「操作」居右**，报价列与动作区之间留口固定，整行不再一边挤一边空。
- **英文界面的类型徽标不再画中文**（原先股票 / 指数 / ETF 三档写死中文字样，绕过了双语口径）。

### Fixed

- **⛔ 停牌 / 未开盘的标的一次刷新就被写成「+0.00%」。**上游用 `null` 表示"这个数没有"，旧版把它兜成
  0，于是刷新用假的零顶掉了上一次真实的涨跌、页脚照报"刷新于此刻"、还不记任何失败。现在画破折号并
  降到陈旧那一档的灰，配一句"暂无涨跌数据"。
- **⛔ 关掉面板再打开，第一屏是「确定将上一轮那只票移除吗？」。**移除的确认层原先住在组件内部，而座位
  是常驻的（关闭不卸载），于是它跨开合活了下来，顺手一按就删掉这次根本没打算动的标的。状态搬进面板
  自己的存储，开新面板一并归零。
- **⛔ 刚添加的标的停在「未刷新」，页脚却显示刚刚刷过。**那次刷新被折叠进了为**上一批**标的出的在途
  请求，回包里没有新行。现在落地后核对"没报价、也没记失败"就补发一次真刷新；只在用户添加这一下动作里
  发生，不轮询、不自动重试。
- **⛔ 拼音还没上屏就说「没有匹配的标的」，换个词还能点到上一个票。**合成期与"还在查"这两档各有自己
  的说法（「输入完成后自动搜索」「搜索中…」），"没有匹配的标的"只在当前这个词真有一次空回包之后才
  出现；改词立刻撤走上一个词的候选，晚到的回包也丢掉。另有输入法会丢掉上屏事件，现在按输入事件自带的
  合成标记复位，搜索不会再被永久闩死。
- **⛔ 整批失败时写着「其他标的仍是上一次成功快照」。**全批一起失败（上游整体挂掉就是这样）时没有
  "其他"，那句会把"这份数据整体不可信"说成"只有几行有问题"。现在只在确实还有没被波及的行时才说。
- **⛔ 添加已经成功，面板却说"没加成"。**清单读回来失败原先被算进"添加失败"那句黄字，用户照着再点
  一次就是把同一只票往满了的清单上再撞一次。读失败与刷新失败各回自己的位置。
- **⛔ 多窗口 / 并发点击能把清单写成 31 条，或把刚删掉的行写回来。**改清单的动作改成串一条进程内队列，
  判上限与写库落在同一段锁里；刷新的写回逐条重读当前清单再写，只覆盖报价那一格。跨进程（两个宿主
  进程）仍是最坏情形"后写的整份覆盖前写的"，这一版声明的是进程内边界，不是多窗口安全。
- **上游标的名里的零宽与方向控制字符现在会被剥掉**，面板、悬停提示与递进输入框那句话读到的同一个名字
  ——这类字符肉眼看不见，却能让"你核对过的那句"和"实际发出去的那句"顺序不同。
- **认证围栏接线有了回归**：`/capital-watchlist/*` 必须把宿主的请求拒绝面接上，否则它是本机任意进程
  可读写的无认证端点；这条从此由测试钉在真实注册路径上，而不只是代码里写着。

## [2.5.2] - 2026-09-30

桌面端复测通过后，这一版做三件事：给"看不见的失效"装眼睛、修掉一个谎报平安的体检脚本、清掉名单里
两颗当前宿主根本不存在的名字。**工具入参、数据能力、设置卡片、会话日志格式都没变**；`dc_status`
的回执**多**一格 `root_tool_policy`（纯新增，读不到它的消费者不受影响）。无需迁移，宿主仍要求
`0.2.0-rc.2`。

### Added

- **根 Agent 工具收敛的现场记录**：`dc_status` 现在带 `root_tool_policy`，逐条给出
  `preset_id / outcome / denied / failed`。装它的起因是桌面端那次实测：探针报 17 颗 `restrict()`
  都没抛错，而真发给模型的工具表里那 17 颗**一颗不少**——三条可能出口（registry 读不到 /
  `composedPreset` 判错 / 逐名抛错被 catch 跳过）当时**一条痕迹都不留**，而桌面端不落盘
  `ctx.logger`，所以唯一的 warn 等于没有。这已经是同一族第二次踩（上一次是同花顺注册失败只留一行
  warn）。记录只留最近 8 条、只记根 Agent（子 Agent 是绝大多数 `agent/created` 的来源，会把唯一
  有意义的那行挤掉）；判定仍旧只有一份，读数是诊断口径。**回执里有没有这个字段本身也是装机判据**。

### Fixed

- **⛔ `npm run verify:sessions` 在 v4 宿主上绿着空转**：它把会话文件名硬编码成
  `session.v3.jsonl.zstd`，而 `0.2.0-rc.2` 写的是 v4 ⇒ 本机 store 里 384 份 v3 + 47 份 v4，它
  **一份今天的会话都没读到**，输出却是"检查 0 份会话 … ✅ 全部可冷加载"。这类坏法的特点是不报错：
  宿主格式换代那天起，这道核对就不再核对任何东西。现在按 `session.v<N>` 挑版本号最大那份
  （`scripts/lib/session-files.mjs`），**扫到 0 份直接 exit 2 并明说"闸门没有核对任何东西"**，
  另补 4 条按真实文件名建目录的回归（v3-only / v4-only / 两代并存 / 只有锁文件 / 0 字节）。
  本机复跑：现在读到今天真实的 7 份会话。

### Changed

- `web_search` / `web_fetch` 从 `ROOT_AGENT_DENIED_TOOLS` 清掉：双端实测（Linux 根会话 22 颗、
  桌面端 40 颗的工具表）里都没有这两个名字，`restrict()` 对它们只会抛错被跳过。留着不伤人，代价是
  每次现场记录都固定多两条 `failed`——而 `failed` 正是用来分辨"真有名字 deny 不动"的，长期挂噪音
  等于自己把信号磨钝。**宿主若把它们挂进根作用域就该加回**，加的地方是逐名 restrict，**不是** preset
  的 `toolFilter`（那里写未注册名字的表现是"创建子 Agent 失败"）。
- **一条已知未决，本版不改代码**：同一行 `restrict()` 在 Linux / Web 生效（实测那 17 颗在根会话
  工具表里 0 可见），在 Windows 桌面端**不抛错却整条空转**。它没有 scope 参数、靠 `scopeOf(this.ctx)`
  决定落点，桌面端（Electron 打包的 `dsh-desktop-host`）解析到的层与根 Agent 的链路不同。本仓
  **按宿主产品形态差异对待，不写平台特判**；在此之前桌面端的主 Agent 仍可能自己动手跑 shell / 出图 /
  检索（取数那一侧因为拒绝发生在工具层 `delegatedSession`，照常兜得住）。真要收口，方向是改走
  `tools.guard()`（按 `exec.agent` 取链路，与实例绑哪层无关）。

## [2.5.1] - 2026-09-30

桌面端（Windows 携带的 DSH `0.2.0-rc.2`）实机跑出来的**两处装配失效**，都只在真实宿主里发作：
一条是因为测试的假 ctx 认证了**错的 cordis 规则**，一条是因为假凭据服务永远"立刻就有值"。
**本版已在桌面端实机复测通过**（2026-09-30）：插件页四行全部运行、自选股增删与报价刷新正常、
子 Agent 取到同花顺数据。自此 README 的 `desktop` 徽章是有实测背书的，不再是"随宿主同源"的推定。
工具入参、数据能力契约、设置卡片、会话日志格式**都没变**；旧会话与磁盘上的已有数据**无需迁移**。
唯一对外可见的收窄：`dc_status` 回执少了 `registration_error` 一格（没有任何消费方读它，它本身
就是这次误导的来源，详见下面第二条）。

### Fixed

- **⛔ 插件页里 `capital-charts` 与 `capital-watchlist` 两行 异常**：`cannot get property "webServer" without inject`。
  两行原先写的是"先 `ctx.get('webServer')` 探测，有值就直接调用"。`ctx.get` 能解析出值**不代表**属性访问
  合法——cordis 的属性代理只认"本层声明过 `inject`"（`ReflectService` 找不到就抛这句）。桌面端的 webServer
  在本行之前已就绪，于是走"直接调用"那条并当场炸；web profile 里它还没就绪，反而躲过了。两行现在一律
  `ctx.inject(['webServer'], registerRoute)`：已就绪立刻挂路由，还没出现就一直等（本行保持激活），
  两种装配顺序都对。回归把假 ctx 换成**会按真实规则抛错**的那一份（`test/cordis-fake.mjs`），并给
  `capital-watchlist` 的 `apply()` 补上此前完全缺席的两条顺序断言——这条能漏过 699 个用例，缺的就是覆盖面。
- **⛔ 同花顺 61 颗能力在桌面端整场进程静默缺席**：注册那颗 effect 原先以"装配期读到 `FUYAO_API_KEY`"为
  准入门槛，读不到就 `return`——**不重试、不补注册**，于是能力目录只剩 8 颗。宿主凭据 provider 在
  `[Service.init]` 里**先 yield 把服务发布出去、之后才 `await loadInitial()` 装载快照**（实测
  `dsh-credentials-local/lib/index.js:441-446`），所以装配期那一次 `resolve()` 返回 `undefined`
  **且不抛错**；桌面端启动忙，两轮都输了这个竞态，Linux 只是每次都赢。同一条链路上走**调用期**解析的
  自选股在同一进程里照样取到了 fuyao 行情——这个反差正是它没被立刻发现的原因。现在注册只看结构，
  key 判定留在每次取数（`createFuyaoRestSources` 本来就带 `resolveApiKey`）：缺 key 的表现从"能力凭空消失、
  错误只说未注册的能力"换成"取数那一刻点名 `FUYAO_API_KEY` 失败"，凭据装载完同一进程自愈，README
  那句「卡片里粘贴保存即可，**无需重启**」到这一步才真的成立。**顺带否掉一个直觉修法**：给 `inject`
  加 `credentials` 治不了这个病——`inject` 等的是服务发布，而服务那一刻已经发布了，缺的是文件内容。
- **`dc_status` 不再自相矛盾**：同一份回执里能同时出现 `api_key.present=true / source=file` 与
  `registration_error=未配置`，把人直接引向"是不是我 key 配错了"（上一轮排查就是这么被带偏的）。
  注册与凭据时刻解耦之后这条字段没有意义，连同两处给模型看的文案一起收掉
  （`capability_catalog_empty` 错误正文、`capital-data-protocol` 的错误处置表现在都说明**缺凭据不会让目录变空**）。

## [2.5.0] - 2026-09-30

本版**跟随 DSH `0.2.0-rc.2`**（Windows 桌面端携带的就是这一版），补齐自选股每行的操作，并把
跨平台（Windows + Linux）的第一层验收做实。**对停在 0.1.7 的用户是破坏性的**：本版只在
`0.2.0-rc.2` 上验过，请先升宿主。工具入参、数据能力、图表呈现、会话日志格式与设置卡片**都没变**。

### Added

- **每行「更多」菜单**（置顶 / 移除）改用官方 `Menu` primitive 且 `portal: true`。三种坏法都**不抛错、
  只用起来不对**：就地渲染会被清单的 `overflow` 容器裁掉（最后几行点开什么都看不见）；Escape 不在
  capture 阶段截住，按 Esc 关掉的是**整个面板**（官方 Modal 的层栈监听只看 `defaultPrevented`）；
  `portal` 层级掉到模态之下，菜单画在遮罩里——看得见影子、点不着。这三条钉成接口账本 **L23** 与
  `check-dsh` 探针（`z-index` 做数值比较，不只断"存在"）。
- **置顶**：持久化里只多一格**可选**的 `pinned_at`。写成必填会让磁盘上已有的记录在加载边界被判
  `invalid-record`（读一次就 `store_unavailable`）；顺序由 `rowsOf` **读**出来而不写回键序（官方单文件
  后端是 Map，`put` 已有键保留原位置，靠删了重插改顺序会把整份 JSON 重写 N 遍）。因此**无需迁移、
  也不抬 domain version**。

### Fixed

- **⛔ Windows 上那道 shell 闸门是死代码**：`bashGuardReason()` 原先只认 `'bash'`，而 preset 里 shell
  是**平台成对**挂载的两行（Linux `bash` / Windows `pwsh`）⇒ 在 Windows 上「只对被委派的子会话开放」与
  「拦掉必然批不了的沙箱升级」两层判定**一次都不触发，且不报错**。根侧 deny 本来就点名了 `pwsh`，
  所以主 Agent 那条还活着，漏的是子会话侧。现在 shell 名字只有一份定义（`SHELL_TOOL_NAMES`），deny 与
  guard 同源；两条拒绝文案改成「shell 工具（bash / pwsh）」——两端都会读到这两句，只写一个名字会让
  另一端的模型以为另一个工具没被管。回归按"逐入口对等断言"补：每条判定对两个名字各跑一遍，另有一条
  断言「preset 挂的每一行 shell，deny 与 guard 都必须认」。
- **打包闸门失败时说不清原因**：Windows 上 `npm` 是 `.cmd` 垫片，`spawnSync('npm')` → ENOENT 而
  `stderr` 是空的，原断言只插值 `stderr`，于是失败被报成一句没有原因的话（`'npm.cmd'` 则是 EINVAL，
  `shell: true` 配 args 是 DEP0190 弃用形态）。改成用当前进程的 node 直接跑 `npm-cli.js` 与 dsh 的
  `lib/bin.js`，定位逻辑只在 `scripts/lib/run-tool.mjs` 一份（npm 的两种真实布局都覆盖：官方安装包住在
  node 旁边，发行版把 `/usr/bin/npm` 链到 `/usr/lib/node_modules`），并把 `result.error` 写进断言。
- **persona 字段名核对在 Windows 上从来没生效**：`.split(':')` 拆 PATH 会把
  `C:\Program Files;C:\Windows` 拆成 `['C','\Program Files;C','\Windows']` ⇒ 永远找不到类型声明 ⇒
  静默降级成"跳过核对"。改用 `node:path` 的 `delimiter`，连平台分支都不必写。
- **`URL.pathname` 被当文件路径用**：Windows 上它是 `/D:/…`（多一个前导斜杠），拿去读文件全落空，
  2 条用例红；对齐仓库里其余用例的 `fileURLToPath`。

### Changed / 0.2.0-rc.2 的验证方式

- 抬基线前先在**临时目录**装一份同号 dsh，用 `DSH_PACKAGE_DIR` 指着它跑，不碰本机全局安装：
  `check:dsh` **23 条全部通过**（并反证过给错路径会成片"读不到"，不是静默回落）；`smoke:boot` 用它
  **真起了一个进程**——预设 `broken=null`，`persona` / 两条 subagent 行 / `capital-generation` 四行
  `state=2`，三颗客户端 bundle 都在，`/capital-watchlist/list` 围栏匿名 401、带 cookie 200，重复声明
  预设的反向对照命中。`dsh-persona` 的类型里 `prefix` / `suffix` / `complete` /
  `includeRuntimeContext` 都还在。
- devDep `@deepseek-ai/dsh-system-prompt` 跟到 `^0.2.0-rc.2`：semver 对 `0.x` 的规则让 `^0.1.2-rc.1`
  **跨不到** `0.2.0`，留着旧声明等于在一个用户机器上不存在的 system prompt 版本上做类型解析。
  `@deepseek-ai/cordis` 顺带解析到 `4.0.4`，与桌面端携带的同字。
- **观察到的 0.2.0 行为差**（只此一条）：boot 探针的 stdout 比"已监听"晚到，`smoke-boot` 因此先打一句
  「（探针未打印）」才收到探针行。判据读的是累积 output，结论不受影响。
- **跨平台验收口径**（写在这里，因为它决定以后怎么算"过"）：两端测试**条数必须相同**、不许用平台分支
  跳断言；平台分支只允许出现在 shell 可执行名、子进程启动方式与 PATH 分隔符三处。检出层换行符归一
  （`.gitattributes` + renormalize）与静态闸门排在下一批，因为它们会改到以 CRLF 入库的 blob、需要两端
  各自重新检出。

### 迁移

**先把宿主升到 `0.2.0-rc.2`** 再装本版：

```bash
npm i -g @deepseek-ai/dsh@0.2.0-rc.2
```

Windows 桌面端携带的就是这一版，**但本版的桌面端装配路径还在验收中**（清单见
`docs/design/windows-desktop-acceptance.md`，那一层此前零覆盖）——这里不声称"Windows 产品形态已跑通"。
插件侧无工具改名、无入参变化、无新增密钥；自选股旧记录不用动（`pinned_at` 缺省即未置顶）。

## [2.4.1] - 2026-09-29

**新增用户自选股**（宿主级清单 + 输入框 `/` 菜单弹窗），并补上两处会让主 Agent「提前下结论」与
「看不清」的洞。无破坏性变更：工具入参、数据能力、设置卡片与会话日志格式都没变，**不新增密钥**。

### Added

- **自选股面板（`capital-watchlist/`，第三颗 host 平面行）**：一个用户侧资产，不是 Agent 能力。
  入口是输入框 `/`（与 `+` 同一份菜单）「指令」小节的 `自选股` 一行，**只在 Capital 会话出现**
  （`available(session)` 读 `projectionValues.agentPreset`；极简 / 标准模式下这些会话常驻的 overlay
  组件必须 mount 零请求、关闭即 `return null`）。点开是官方 `Modal` 样式的面板：搜索、添加、删除、
  打开即刷新、手动「刷新报价」。
- **清单跨 workspace**：走官方 `dsh-storage-domain`，域名 `capital_watchlist`，落盘
  `~/.dsh/storages/capital_watchlist.json`——不在任何 workspace 目录内，在 A 目录加的票换到 B 目录
  的新会话仍然看得到。⚠️ 上游 unit name 规则 `^[a-z][a-z0-9_]*$` **拒连字符**，所以路由叫
  `/capital-watchlist`、域却叫 `capital_watchlist`，这不是风格问题。
- **默认不空面板**：域首次创建时播种 4 条主要沪深指数（上证 / 深证成指 / 创业板指 / 沪深300，
  均已用真报文验证有值）；用户删空后**不重建**。清单上限 **10** 条，超出回 `list_full`
  并提示「先删一条再加」——这个上限同时也是 ETF 逐只扇出的规模约束。
- **搜索**：Fuyao `ticker_search`，标的范围锁 `a-share` / `a-share-index` / `fund-etf`
  （场外基金与北交所不进候选），候选最多 10 条、不分页（倒逼缩小输入）。输 `300750` 与输
  `宁德时代` 都能命中并显示 `300750.SZ 宁德时代`；多命中时列候选由用户选。
- **报价按 `asset_type` 分三端点**：A 股与指数走批量快照（`thscodes` 一次带走），ETF 逐只扇出
  （≤10 个请求，串行且有界）；快照带 `captured_at`。键值与 `data_collector` 同一把
  `FUYAO_API_KEY`，不新增密钥。
- **出网只由用户动作触发**：打开面板一次批量刷新（清单为空则只读本地、**零出网**）、点「刷新报价」、
  选中候选添加（同一动作里 `/add` → `/list` → `/refresh`，新行当场有价、不停在「未刷新」）。
  **无轮询、无自动重试**——全组件唯一的定时器是搜索防抖；同一时刻只允许一个 in-flight 刷新，
  期间按钮禁用。搜索那一路另有三条事件闸（尾部防抖 / IME 合成期不发 / 同词不重发）+ 单条在途。
- **删除用面板内确认**，不用 `window.confirm`（原生弹窗在宿主样式体系之外）。
- **浏览器只与 loopback 宿主路由对话**：`/capital-watchlist/*` 接官方
  `connection.requestRejection`（trusted-Host 403 + 签名 cookie 401）；**Fuyao 密钥永不进浏览器**，
  key 解析、信封判定与错误映射全在宿主半边。
- **模型侧零变化**：不新增任何工具（**没有** `read_watchlist`），persona / skill / 能力目录一字不改
  ——自选股是用户资产，Agent 既读不到也写不动。
- **`src/sources/fuyao-core.ts`**：把上面那套 key 解析 / 信封 / 错误映射从 `fuyao-rest` 抽成零 import
  的叶子内核，宿主半边 `import '../lib/sources/fuyao-core.js'` 用**同一份**实现（本仓首例跨包相对
  导入，因此配了一支**模块同一性探针**——真出现第二份就失败，AGENTS.md §9.7）。
- **插件图标** `assets/cg-icon.png`（`package.json` 的 `icon`），生成脚本
  `scripts/pad-png-icon.mjs`（纯 `zlib`，把源图补成方形 PNG，不引图像库）。

### Fixed

- **主 Agent 会在子 Agent 尚未结算时给出结论**：`capital-orchestration` §6 新增「结算对账表」——
  想写最终结论前先逐行列出本回合委派过的每个子 Agent 的 `✓/✗`，判据只有一条：**✗ 只能被结算通知
  翻正**。子 Agent 的 `send_message` 回传正文无论写得多像完成（「7/7 profile 完成」「pending = 0」）
  都不构成 ✓，那是工单不是生命周期事件；有任意一行 ✗ 就只写等待行。配套把 collector 的
  `dataset_ready` 明确成**进度**：到一份就登记并转发给同一个 `data_junior`（先限定「只到 profile」），
  收到 `data_collection_completed` 才算取数结束。
- **行情快照类 Dataset 可被无限期复用**：`SchemaDescriptor` 新增宿主内部字段 `cacheMaxAgeMs`，
  9 个时效能力（`quote` / `valuation` / `auction` / `index_quote` / `fund_quote` / `tencent_quote` /
  `tencent_kline` / 东财板块行情与资金流）声明 **60s** 上限，超龄的复用会重新取数；非时效类不声明，
  仍只受 Dataset 保留期约束。
- **浅色模式看不清**：面板此前按深色一套颜色写死（`label-dimmed` 在白卡上只有 1.26:1；
  `bg-layer-1/2/3` 在浅色**同为纯白**，控件因此毫无反差），现全部改走 `--dsw-alias-*` 角色 token，
  反差用 `bg-module-platform`、警示文字用 `state-warn-label`。红涨绿跌只能用**一档字面值**
  （`#d1493f` / `#17a063`）——宿主从不逐元素声明 `color-scheme`，`light-dark()` 在这里不可用。
- **搜索备选下拉「透视出底下的自选股清单」**（深浅两色都有）：官方半透明菜单材质
  `--dsw-specific-menu`（浅 `#f8f9fa94` = 58%、深 `#43454a73` = 45%，只有 macOS 才近不透明）
  **必须**与 `backdrop-filter: var(--dsw-menu-backdrop-filter)` **成对**声明，上一版只取了填充没取
  模糊。补齐配对，并给下拉节点挂 `data-menu-material="translucent"`（官方 `MenuSurface` 的挂法）
  让宿主把深色那档描边翻成 `border-l3`——不自写主题选择器。闸门同时拆成两条分开的钉（模糊只许下拉
  那一处、模态**遮罩**必须没有模糊），并登记成账本 **L22** + 探针：这类断裂的症状是"下拉读不出"
  且不报错，正是探针该拦的静默退化。

### Changed

- **`/` 菜单行去掉尾部英文别名**：`添加 / 查看 / 删除自选股`（原行尾还挂着一个 `watchlist`）。
  别名当初是给过滤面用的（菜单过滤是 `label` / `detail` 的大小写不敏感 substring，**命令名不参与**），
  但 typed 路径走的是另一条面——`matchEnter` 把 bare token 直接查进贡献表，与过滤面无关，所以
  `/watchlist`↵ 照开、不受改名影响。这条支撑已并进 **L18** 探针：上游哪天把 Enter 改成"先过过滤面
  再落命令"，别名就会重新变成必需项，症状是 `/watchlist`↵ 静默退化成发了一句普通消息。
- **README**：新增「📌 自选股（用户级清单）」小节（两张实机截图）与「🧭 多 Agent 编排（截图）」小节
  （官方「任务管理」树状图，补齐此前委派层级只有文字描述的缺口）；话术精简。
- **`.gitignore` 封死 `*.jsonl`**：会话日志曾误入库，现已摘出并拦住。

### 迁移

从 2.4.0 升级**无迁移**：无工具改名、无入参变化、无新增密钥。唯一的安装动作是多了一颗 host 平面行，
装完需**重启 DSH web profile** 才装配生效；自选股入口与设置卡片（`capital-config`）仍在老位置。

## [2.4.0] - 2026-09-26

本版是**跟随 DSH `0.1.7-rc.2` 的适配版**（[issue #3](https://github.com/v587d/capital-generation/issues/3)）。
**破坏性**：本插件需要 **DSH ≥ 0.1.7**——装在 0.1.5 上会 `web boot: 1 entry did not activate`。
工具入参、数据能力、图表呈现与会话日志格式**都没有变化**。

### ⚠️ 破坏性变更：上游删了两条通道，我们跟着搬家

| | 2.3.0（DSH 0.1.5-rc.2） | 2.4.0（DSH 0.1.7-rc.2） |
|---|---|---|
| 设置卡片 | `settings.register` 命名空间 + 客户端 `settingsScope.bind` + `settings.plugin.item` keyed 槽，坐在「设置 → 插件 → 插件配置 → Capital 模式」 | 条目 Config 里标 `.volatile()` 的字段由 DSH 自动投影成表单，**命名空间恒等于 profile 条目 id**；卡片坐在**「插件」页**该 bundle 的 `capital-config` 行详情里 |
| 预设挂载 | registry 行 `config.roots` 指向 preset 目录 | 一颗 `@deepseek-ai/dsh-agent-preset` **声明行**（`config = { id, name, description, order, plugins }`）；registry 既不扫目录也不接受 `roots` |
| 保存后何时生效 | 重启 profile | 新开的 Capital 会话即生效（`applies` 恒为 `live`，主插件在装配时读一次） |

升级前若直接装本版到 0.1.5 上，症状是两条：`dsh web` 打开即失败
（`@v587d/capital-config: pending (waiting for service: settingsScope)`），以及历史 Capital 会话恢复报
`RemoteError: Unknown agent preset: capital-generation`。

### Changed

- **设置卡片整条链路按 0.1.7 契约重写**：改用官方表单件 `SettingsForm` / `SettingsFormModel` /
  `SettingsSecretField` / `Switch`，服务面是 `ctx.configForms` 的 `get(条目 id)` + `whileServed(...)`。
  四个密钥字段（Fuyao / AnySearch / Wind Alice / PaddleOCR）与「允许启动本地提取网页内容」开关
  **语义不变**；密钥仍只进 credentials 域，配置里只存引用名，值从不随响应出网。
  0.1.7 的 primitives 删掉了外链图标 ⇒ 「接口文档」链接改为纯文字。
- **预设迁到声明行**：`preset/capital-generation/` 的装配从 `preset.yml` + `agent.cordis.yml`
  合成一颗 `@deepseek-ai/dsh-agent-preset` 声明行 `agent.patch.yml`（`plugins` 就是原来的行数组）。
- **运行期依赖**：`@deepseek-ai/schemastery` 抬到 `^3.18.4`（`.volatile()` 的最低版本）；
  `capital-config` 的 `dsh.client.inject` 从 `dsh-client-ui-settings-plugins` 换到
  `dsh-client-ui-plugin-manager`（插件页现在归它所有）。

### Fixed

- **历史 Capital 会话恢复**：`capital-generation` 这个预设现在真的注册得上（旧写法在 0.1.7 下
  静默不注册，只有打开历史会话才暴露）。
- **可视化 gate 覆盖主 Agent 的「停在 profile」**：委派 prompt 写明「只到 profile」时，
  `data_junior` 仍给 `recommended` 结论但**不出图**，并把未出图标注为**委派收窄**（不是数据不支持、
  也不是被拦）；想常规出图就别写这句。两侧规则由 `test/persona.test.mjs` 钉住。

### Added

- **扩展面账本**：新增 **L17**（预设声明面：`PresetDefinition` / `composedPreset` / registry 无
  `roots`）；**L15** 探针按新契约重写；**L10** 探针退休（该槽 kind 由 `chain` 变 `list`，本仓
  早已不消费，留着只会制造假失败）；**L12** 证据文件从 `dsh-agent-presets` 换到 `dsh-tool-subagent`。
  `npm run check:dsh` 16 → **17 条**。
- **`npm run smoke:boot` 扩成两条腿**：正向在真实 boot graph 里挂一颗一次性探针行，读运行期的
  `agentPresets.resolve('capital-generation').broken`、`settings.describe()` 的条目镜像，以及
  `pluginManager.listBundles()` 里该 bundle **有没有 `capital-config` 那一行**（卡片座位）；
  反向另起一个 profile **重复声明**同一预设 id，确认这道闸门会失败而不是永远绿。

### 迁移

- 先升级 DSH 到 `0.1.7-rc.2`（或更高），再 `dsh plugin --profile web add github:v587d/capital-generation`
  并重启 profile。留在 0.1.5 的话请继续用 2.3.0。
- **API Key 不用重填**：值本来就存在 credentials 域（`~/.dsh/.credentials.yaml`），升级后卡片
  直接显示「已配置密钥」。
- **偏好要重设一次**：旧命名空间下的值随上游一起退休了（那份全局 settings 文件已被 0.1.7 改名为
  `settings.yaml.imported`，不再被读取），所以若曾**关掉**过「允许启动本地提取网页内容」，升级后
  会回到默认（开启），需要在新卡片里再关一次。

## [2.3.0] - 2026-09-26

**web_retriever 新增第三类工作面「文档解析」（`ocr` 工具，13 → 14 个工具）**：

- **无破坏性变更**：没有工具改名、没有入参变化，既有调用方式全部不变；唯一要用户知晓的是
  `ocr` 需要**新申请一个可选密钥**（PaddleOCR AIStudio Token，免费额度）——不填则只有 `ocr`
  响亮报错（`NO_CREDENTIAL`，指明卡片位置），其余能力不受影响。
- 研报正文不再是死路：`eastmoney_reports` 条目现在直接给出 `pdf_url` 直链，交 `ocr` 即可拿到正文。

### Added

- **`ocr` 工具（PDF / 图片 → markdown，`src/ocr/`）**：上游是 PaddleOCR AIStudio 的异步 job API，
  一个工具四种形态——`url`（公网 `.pdf` 直链，本机不抓文件、由上游取）/ `file`（session workspace
  内的本地 pdf 或图片，`@mention` 推进来的文档直接可解析）/ `job_id` + `doc_id`（续查未跑完的作业，
  **不重复提交、不重复计费**）/ `doc_id` + `pages` \| `query`（纯本地读已落盘正文，零出网）。
  ⚠️ 作业**整篇一次算完**（上游口径最多 100 页、按整篇计费），`pages` 只影响读、不影响算价。
- **产物一律落盘** `capital-data/ocr/<doc_id>/{document.md,meta.json}`：`doc_id` 内容寻址，
  同一份文档重复调用直接回读缓存、不再出网（`refresh: true` 才强制重跑）；回执只给
  `workspace://` 的 opaque `artifact_ref` 与页索引（每页字符数与首个标题），超输出预算时
  靠 `pages`（一次最多 8 页）或 `query`（关键词定位）取回正文，整页进整页出。
- **长任务不占死会话**：工具声明 `timeoutMs: 240000`，客户端自有等待预算 200s（可在设置里
  `retriever.paddleOcr.pollBudgetMs` 覆盖）；预算耗尽**不是失败**，回 `status: 'pending'` 带
  `job_id` / `doc_id`，照 `hint` 再调一次续查即可。
- **`PADDLE_OCR_TOKEN` 密钥**：设置卡片新增第四字段「PaddleOCR 文档解析 Token」（中英文案齐备），
  或直接写进 `~/.dsh/.credentials.yaml`；每次调用现解（credentials 优先、环境变量同名回退，与
  Wind 同口径），密钥永不出现在回执 / 日志 / 错误串。`ocr` **无条件注册**、**不受**
  「允许启动本地提取网页内容」开关支配（那个开关管的是 HTML 本机回退）。
- **`eastmoney_reports` 条目新增 `pdf_url` 与 `attach_pages`**：正文入口由列表工具直接给出，
  派生只认 `^AP\d{6,}$` 形状（认不出就不给字段），模型不需要也不应该自己拼链接。
- **主 Agent 可解析本地文档**：`ocr` 是根侧工具收敛的唯一例外——不进 deny 名单，改由调用级
  guard（`installRootOcrGuard`）只拒它的 `url` 形态；用户 `@xxx.pdf` 推进工作目录的文档主 Agent
  可直接解析，外部 PDF 链接仍必须委派 `web_retriever`。通用 `subagent` 连本地形态一起 deny。
- **网络面同步扩容（仍只有一份实现）**：`HttpRequest.body` 支持 `FormData`（multipart 上传）、
  `maxBytes` / `maxContentChars` 可逐请求覆盖（OCR 结果 JSONL 不挤网页正文的 512 KB 额度）、
  4xx/5xx 响应体摘录进错误信息（上游 `{"code":10004,"msg":"文件格式不支持"}` 这类缘由模型
  才可能据此换路）、新增 `assertPublicUrlTarget`（`url` 形态复用同一份公网 IP 闸门，本机不做
  "把内网 URL 交给第三方去戳"的通道）、store 新增 `readWorkspaceBytes`（超上限响亮失败，
  不返回截断结果）。

### Changed

- **`web_retriever` persona 与 `capital-web-protocol` skill**：工具清单 13 → 14，新增第 8 节
  「文档解析纪律」（何时动 `ocr`、四形态一次只走一种、`pending` 续查不重传 `url`、`pages` 不省钱、
  引用必须写 `doc_id` 与页号、**不得把 PDF 链接当"已读到正文"的证据**、重跑不是独立验证——实测
  同一份 PDF 两次给出过 18% 与 19% 的不同数字）。
- **「研报正文取不到」这条硬边界移除**：`eastmoney_reports` / `sina_reports` 的条目说明改为
  「把 `pdf_url` 原样交 `ocr`」；`web_retriever_fetch` 拿到 PDF 仍是能力边界不是故障，改道 `ocr`。
- **主 Agent persona**：「外部检索只经 web_retriever 回传」补上唯一例外——工作目录里的本地
  PDF / 图片可直接 `ocr` 解析，外部链接仍走委派。
- **markdown 归一化在工具侧做**：上游表格带约 60% 的单元格 `style='…'` 排版样板（实测 15 页
  研报），归一为 markdown 管道表后降到约四分之一；引擎侧未经验证的 flag（`mergeTables` /
  `prettifyMarkdown`）一律不传——上游对未知键是静默忽略，不给"看起来能配"的假象。

## [2.2.0] - 2026-09-24

**2.1.2 以来最大的一次能力扩容，有一处工具改名需迁移**：

- **改名**：`web_retriever_search` → **`anysearch_search`**（按 provider 命名，与 `wind_docs_*` 同口径）。
  任何自定义 prompt、外部脚本或审计脚本里出现 `web_retriever_search` 的地方改读 `anysearch_search`；
  工具**能力**与入参完全一致，只是名字变了。`web_retriever_fetch` **不改名**——它是一条
  AnySearch→本机直连的**回退链**，回执里的 `via` 标明实际来源，按传输命名会与该字段自相矛盾。
  既有 `wind_docs_announcements` / `wind_docs_news`、以及 `request_data` / `list_capabilities` /
  `describe_capability` 等数据面工具的名字与入参均不变，其余升级无需改调用方式。
- **扩容**：`data_collector` **61 → 69 个 capability**（新增腾讯 3 个 + 东财 5 个，全部公开端点、
  **无需新增密钥**）；`web_retriever` 新增**九个具名来源查询工具**（此前只有 anysearch 与 wind_docs
  两个 provider、4 个检索工具）；东财请求收敛到**一个进程级共享客户端**，数据面与 web 面共用同一个
  节流器。

### Added

- **`data_collector` 新增八个 capability（61 → 69）**（`src/sources/tencent-http.ts`、
  `src/sources/eastmoney-http.ts`；均走公开端点、零密钥，注册进同一个 `DataCollectorHub`，与 Fuyao
  能力共用 `list_capabilities` → `describe_capability` → `request_data` 的两步发现与落盘链路）：
  - **腾讯公开 HTTP 三个（行情 fallback）**：`tencent_quote`（实时行情、估值、涨跌停和 ETF 快照）、
    `tencent_kline`（日/周/月复权与 1~60 分钟 K 线）、`tencent_ticks`（最近交易日分笔成交明细）。
  - **东方财富 HTTP 五个（资金与筹码）**：`eastmoney_top_buy_sell_market`（全市场龙虎榜汇总）、
    `eastmoney_top_buy_sell_ticker`（单票龙虎榜汇总）、`eastmoney_lockup_expiry`（限售解禁日历）、
    `eastmoney_sector_rotation`（板块行情排名快照）、`eastmoney_cashflow_rotation`（板块资金流快照）。
  - **时间契约同步**：`tencent_kline`（`start`/`end` 仅日/周/月，分钟线只能取最近 `count` 根）与三个
    东财日期区间能力进 `DATA_TIME_CONTRACTS`，`resolve_data_time_range` 可直接产出这些能力的入参；
    `capital-data-protocol` skill 同步提示腾讯 fallback 的能力名（`tencent_quote` / `tencent_kline`，
    不要改写成已有 `quote` / `history`）。
  - **能力总表重新生成**：`npm run docs:capabilities` 从 Fuyao / Tencent / Eastmoney 三份 source
    定义生成 `docs/data-collector-capabilities.md`，测试断言「文档 == 实现」；能力目录体积仍留在
    DSH 剪枝阈值（8192）以内。
- **`web_retriever` 九个具名来源查询工具**（`src/web-retriever/sources.ts`，provider + feature 命名，
  全部公开端点、零 key）：`cls_telegraph`（财联社 7×24 快讯，`sign = md5(sha1(排序 query 串))`
  本地计算）、`wscn_lives`（华尔街见闻快讯，`channel` + `cursor` 翻页）、`eastmoney_724`
  （东财 7×24 快讯，与前两条互为备份）、`cninfo_irm`（巨潮互动易问答，深市，两步 POST）、
  `sseinfo_qa`（上证e互动问答，沪市，公司列表二分定位 uid）、`eastmoney_stock_news`（个股新闻）、
  `eastmoney_reports`（个股研报列表，含评级与逐篇预测 EPS）、`sina_reports`（研报第二来源，
  不含评级与目标价）、`ths_eps_forecast`（同花顺机构一致预期 EPS，逐年给出机构数 / 最小 /
  **均值** / 最大 / 行业平均）。它们与 `search` / `fetch` 是**两个不同工作面**：后者是检索
  （发现候选、按 URL 取正文），前者是**查询**（具名来源 + 业务参数 → 确定、有序、可翻页、同参可复现
  的结果集）。回执带 `provider` / `operation` / `count` / `next_cursor` / `note`，并计入
  `provider_tally`（按来源分别计数），"同一 provider 5 次内收敛"的经验法则因此自动覆盖到新来源。
- **东财共享网络面**（`src/net/eastmoney-client.ts` + `src/net/throttle.ts`）：进程级单例 + 串行最小
  间隔（350ms ≈ 2.9 次/秒）。数据面（Hub 的 `eastmoney_*` 能力）与 web_retriever 侧**共用同一个
  节流器**，不各建 HTTP 出口——东财按**出口 IP** 风控（社区实测 >5 次/秒、1 分钟 ≥200 次、
  5 分钟 ≥300 次即临时封禁），两套独立限流等于没有限流。
  ⚠️ `DataCollectorHub` 的 FIFO 只保证"同一时刻一个请求"，**不含最小间隔**：串行 ≠ 节流。
- **`createHttpRequester`**（`src/web-retriever/local-fetch.ts`）：出口校验（URL 合法性 + DNS 公网
  IP 闸门 + 重定向重校验 + 大小/超时上限 + 取消语义）抽出为共用实现，`createLocalFetcher` 与九个
  来源工具走同一条路径，不新增第二份网络实现；**不引** `ctx.web` / `dsh-tool-web`。
- **`HttpRequest.encoding`**（`local-fetch.ts`）：允许来源实现声明正文编码（同花顺一致预期页是 GBK
  而响应头不带 charset），**不暴露给模型**。

### Changed

- **`web_retriever_search` → `anysearch_search`**（46 处引用、11 个文件同步：工具注册、persona、
  skill、`resolve_data_time_range` 的能力表、测试与设计文档）。
- **`web_retriever` persona 与 `capital-web-protocol` skill**：来源边界表扩到两个 provider +
  九个具名来源工具，新增「来源查询纪律」（该翻页就翻到没有、空结果是真事实、深沪不可互换、
  `status` 是事实不是缺口、`note` 必读、单条正文约 1200 字符上限与截断提示、失败码含义）；
  persona 保持瘦身，工具清单与细则进 skill。
- **`data_junior` 的 `# BASH DISCIPLINE` 补回软约束**：写明 bash 只做纯计算兜底（不是取数通道）、
  不联网、不读文件、不碰 `capital-data` 路径、时间窗仍优先 `resolve_data_time_range`。
- **分层判据（写进注释与文档，供后续维护者）**：数据面按**可复用性**切——数值/分页端点走 Hub
  （Dataset 复用是收益），流式文本来源走 web_retriever（Dataset 复用是语义错误）；
  **网络面只有一份**。判据不是 provider。

### Fixed

- **本机直连不再改写 JSON 正文**：此前所有正文一律交给 markdown 转换器，导致数组括号变
  `\[ ... \]`（`JSON.parse` 不再成立）、字段名 `content_text` 变 `content\_text`（按字段名读取
  不可靠）、`<script>` 内容被当标签删除（数据丢失）。现在 JSON 按**正文**判定并原文直通
  （不再只看响应头），HTML 仍照旧转 markdown。
- **接受 `json/javascript` 等 script 类 MIME**：严格按 `application/json` 判定会把正常返回 JSON 的
  接口（如上证e互动的公司列表）误判成 `UNSUPPORTED_CONTENT_TYPE`。
- **上证e互动公司列表按 `<a>` 元素解析**：窗口式正则（`uid=…[\s\S]{0,N}?…png`）在真实页面上会
  跨条目错配（实测把 `600369` 配成上一条的 `uid=65`）——"能跑但错"的映射比报错危险得多。
- **上证e互动时间支持三类写法**：`2026年09月24日 09:30` / `昨天 18:16` / `2分钟前`、`1小时前`。
  只认绝对写法会让"最新提问"列表**整次失败**（真机冒烟实测）。
- **uid 缓存层次**：不再把扫描到的整页代码灌进 uid 缓存（那会在一次解析内塞满容量并淘汰掉正在解析
  的代码，症状是"单次成功、再查同码却 NOT_FOUND"）。
- **九个来源工具的调用方取消原样抛出**（`ABORTED`），不降级成 `ok:false` 失败信封。
- **东财研报的预测 EPS 恒为 null**：上游该字段是**字符串**（`'1.0700000000'`），按 `typeof === 'number'`
  判定会静默当成缺失。现在按值转换（`toFloat`），并补 `eps_next_year`。
- **新浪研报的日期与类型两列写反**：按页面表头实测为「序号 / 标题 / 报告类型 / 发布日期 / 机构 /
  研究员」，此前产出 `date:"公司"` / `type:"2026-09-01"`——每列都有值却整行错位。
- **新浪研报的个股查询缺交易所前缀**：实测 `688017` 纯 6 位返回**假空页**（HTTP 200 且与"没有研报"
  同形），必须 `sh688017`。北交所新号段 `920xxx` 必须先于 `9 → sh` 判定，否则会被发到上交所。
  （参考实践把空页归因于"限流、必须间隔 6 秒"；本仓实测间隔 0 连续 4 次全部成功，真实原因是缺前缀。）
- **`eastmoney_stock_news` 区分风控与真无新闻**：上游对部分 IP 间歇风控时只返回 `passportWeb` 而无
  `cmsArticleWebOld`，按**键是否存在**判定并报错，不再静默返回空表。
- **同花顺一致预期页是 GBK 而响应头不带 charset**：按 UTF-8 解会产生 11,800 个替换字符、中文与正则
  全部失效；现由来源实现显式声明 `gbk`。同时表定位改为认表头（中英兼容），不再依赖固定位置。
- **东财请求的 UA**：共享客户端统一带浏览器特征 UA（上游对空 UA / 无浏览器特征有风控）。

## [2.1.2] - 2026-09-23

非破坏性新增：`data_junior` 多了一个默认入口 `describe_dataset`；`time_facts` 增字段、
`resolve_data_time_range` 增一种形态（原形态行为不变）、`query_dataset` 的 filter 多接受一种日期写法。
从 2.1.1 升级无需迁移：既有调用方式全部照旧，只有两处结果比以前更"紧"——日期串配
`>` / `<` / `!=` / `in` 由静默跳过改为报错，`columns_of_interest` 现在也收窄 `time_facts`
的首末值（详见 Fixed）。

### Added

- **`describe_dataset`：读一份 Dataset 的默认入口**（`src/data-collector/describe.ts`）。一次调用完成
  inspect（元数据与 `query_access.shape`）+ profile（四类事实、写入 `profile_ref`）+ 可选的受控 `queries`，
  取代默认流程里的 `inspect_dataset → profile_dataset → query_dataset` 三步往返（三步保留给单点复核）。
  一次只处理一个 `dataset_id`，多份数据在同一条 assistant 消息里一次发完即可并发执行、结果一起返回；
  document 型由宿主跳过 `queries` 并在 `warnings` 说明；结果超过 7000 码点不再返回超长载荷，改回
  `{status:"too_large", profile_ref, columns, hint}`，让调用方按 `columns_of_interest` 收窄后重发一次
  （**看到 `too_large` 不是失败**，它带着完整列名）。
- **时间轴：日历由宿主换算**（`src/data-collector/time-axis.ts`）。`time_facts` 现在除覆盖范围
  与首末行外，还给出 `covered_from_iso` / `covered_to_iso`、`axis`（`value_format` / `time_zone` /
  `utc_offset` / `aligned_to`，按**该列自身观测到的**偏移推断）与 `windows[]`（近 1 月 / 近 3 月 /
  近 1 年 / 年初至今的 `value_ge` / `value_le` 与 `data_from` / `data_to`）。
- **`query_dataset` 的 filter 直接接受日历写法**：`YYYY-MM-DD` / `YYYY-MM` / `YYYY` /
  `{ "period": "last_1_month" }`，宿主按该列偏移归一；结果自动补 `*_iso` 可读时间列。
  相对期省略锚点时以该 Dataset 最后一天为准。
- **`resolve_data_time_range` 新增 Dataset 形态**：传 `dataset_id`（可选 `time_column`）+ `period`
  时，按该 Dataset 的时间轴输出 `bounds` / `range` / `data` / `dataset`，边界可直接填进
  `query_dataset` 的 filter。传 `capability + period` 的原形态行为不变。

### Changed

- **`data_junior` 的 persona 与两份 skill 改以新入口为准**：读 Dataset 默认 `describe_dataset`
  （多份在同一条消息里并发，`columns_of_interest` 是收窄结果体积的唯一手段），
  `inspect_dataset` / `profile_dataset` / `query_dataset` 降为单点复核；同时给可视化协议补两条硬规则——
  `chart_source_ref` 一张图一个 token（15 分钟 TTL，不为同一 Dataset 重签），spec 由
  `visualization_specialist` 组装、`data_junior` 只交"要什么视图"，协议排除的视图记为 limitation
  而不是改方案重签。

### Fixed

- **`describe_dataset` 内嵌 queries 的时间筛选与 `query_dataset` 行为不一致（2026-09-23，真机会话 `66fa9666`）**：
  日期串归一最初只接在 `query_dataset` 上，内嵌 queries 直连引擎，于是同一回合里模型看到两种行为——
  `query_dataset` 的 `">=": "2026-09"` 正确按区间筛，而内嵌的 `">=": "2026"` 被引擎当**数字 2026** 比较
  （243 行全中、`days_2026: 243` 静默错数）、`">=": "2026-07"` 被 `skip_with_warning` 整条跳过（0 行）。
  归一实现已收敛到 `src/data-collector/query-time.ts`，两个入口共用；内嵌结果同样补 `*_iso` 可读时间列。
- **`resolve_data_time_range` 的 Dataset 形态对任何调用方都报 "requires an authorized session"（同一起事故）**：
  该形态把 session 读成 `exec.session`，而框架一直放在 `exec.agent.session`。现在 session 读取收敛到
  `src/tool-exec.ts` 一份实现（`dataset-tools.ts` 与 `time/tools.ts` 共用，且**不提供** `exec.session` 兜底）；
  Dataset 形态同时按 Dataset 系列工具的边界收敛为"只对**被委派**的子 Agent 开放"，主 Agent 仍可用取数形态。
- **`columns_of_interest` 现在也收窄 `time_facts` 的首末值投影**：此前它只影响
  `statistics`/`categories`/`schema`，而 `first`/`last` 仍带每个数值列（7 列日线 = 每个投影 7 个键），
  与参数在描述里的承诺不符。时间列永远保留（首末值的时间坐标）；实测收窄到 2 列时由 7/7 键变为 3/3 键。
- **`resolve_data_time_range` 的 capability 形态每次调用都失败（2026-09-23，真机会话 `cf464cb6`）**：
  `mode` 此前被列入工具 `output.schema` 的 `required`，却只在 Dataset 形态返回它 —— 宿主的
  `createSuccessResult` 会按 `output.schema` 校验返回值，于是 capability 形态稳定抛
  `ToolOutputError: returned invalid output: missing required property "value.mode"`。
  `data_collector` 与 `web_retriever` 都受影响，模型把同一条调用重试 3 次后卡死。
  现在两种形态都返回 `mode` / `format` / `timezone` / `warnings` 这四个共有字段（Dataset 形态另带
  非交易日提示），`required` 只列它们。
- **`period` 被序列化成 JSON 字符串时解析不了**：`'{"unit":"year","count":2}'` 掉进
  `unsupported period`（两个子 Agent 各自白跑一轮）。现在字符串化的 `{unit,count}` 与对象形态等价；
  Dataset 形态也不再丢掉对象形态的 period（此前会静默退化成"全部历史"）。
- **日期串落到数值时间列不再静默放行**：旧行为下 `skip_with_warning` 会把这条 filter 整条跳过
  （`filter X skipped incompatible value`），于是"筛选消失、返回全量"却看起来成功。
  现在 `>` / `<` / `!=` / `in` 配日期串一律 `query_type_conflict`，并说明改用 `>=` / `<=`。
- **`last_N_week` 的空窗口**：`shiftDate` 的 `amount * 7` 与调用方的 `count - 1` 叠加，
  使 `last_1_week` 退化成 0 天。现在周就是 7 天，"含锚点当天"只减一次。
- 秒级 epoch 或混合类型的时间列不再被误判成"日粒度毫秒"（`MIN_EPOCH_MS` 量级闸门）；
  时间轴探针只读前 500 行；窗口覆盖不到任何行时报错并回显数据覆盖范围。

## [2.1.1] - 2026-09-22

非破坏性版本：只增不改，从 2.1.0 升级无需迁移。

### Added

- **设置卡片**：设置 → 插件 → 插件配置 → Capital 模式，可视化配置 `FUYAO_API_KEY` /
  `ANYSEARCH_API_KEY` / `WIND_API_KEY`（等价于手写 `~/.dsh/.credentials.yaml`，两种方式并存）。
  同一卡片新增 **「允许启动本地提取网页内容」** 开关（`retriever.localFetch.enabled`，默认开启）。
- **AnySearch fetch 失败自动回退本机直连**：开关开启时，AnySearch `fetch` 失败（超时、
  上游错误、正文清洗失败等）会自动改由本机 HTTP 直连抓取该页面，HTML 经 turndown 转为
  GFM Markdown；回执 `via` 字段标注正文来源（`anysearch` | `local-http`），可审计。
  回退带 SSRF 门控，仅处理公开可访问的文本页面（HTML/文本/JSON/XML）；PDF、二进制与
  需登录页面不回退，仍原样失败。开关关闭时行为与 2.1.0 完全一致。
- AnySearch 失败按结构化错误码归类（`AUTH` / `RATE_LIMIT` / `TIMEOUT` / `UPSTREAM` 等），
  错误信封携带上游语义而非笼统失败。
- 新增 `npm run smoke:local-fetch`：本地 fixture 与真实网络双通道验证回退链路。

### Changed

- 本机直连默认 User-Agent 由裸版本号改为产品标识 `@v587d/capital-generation`
  （裸版本号是 WAF 眼里的典型爬虫特征）；显式配置的 UA 不受影响。

## [2.1.0] - 2026-09-20

本版是**图表呈现通道的定点重做**：修掉「打开历史会话失败」的根因，并把图表交付
交回 DSH 官方机制。**没有工具/接口层面的破坏性变更**，但呈现行为与 2.0.0 不同。

### ⚠️ 行为变更：图表不再内嵌在答复里

| | 2.0.0 | 2.1.0 |
|---|---|---|
| 呈现位置 | 主 Agent 答复里**直接内嵌的图表** | 收尾的**「本轮文件改动 / 交付」行** |
| 查看方式 | 页面内直接渲染 | 点开该行的 `chart.html`，右侧面板渲染可交互图表 |
| 承载机制 | 自定义会话事件 `capital/chart-rendered` + 客户端内嵌渲染 | 官方 `deliverables/presented` + 官方文档预览 |

降级路径不变：`chart.html` 自包含（内联图表库与数据），可离线打开、零外部请求。

### 🐞 修复：升级到 dsh 0.1.5-rc.2 后，出过图的会话 100% 打不开

根因（实测，非版本回归）：会话日志的事件词汇表是**闭集**，读取侧
`validateStoredEvents()` fail-closed——自定义事件 `capital/chart-rendered` 写入时静默
通过、冷加载时整份会话被拒（`unknown to this harness`）。rc.1 与 rc.2 的会话持久化包
逐字节相同，只是升级必然重启，把一直存在的隐患暴露出来。

修复：不再发明事件类型，图表呈现改用官方 first-party 通道 `deliverables/presented`，
并连带修掉交付链路上的一串缺陷（发布器进程级单例、待登记队列按会话归档、交付行在
`agent/turn-stopping` 冲刷等），交付通道首次真正跑通。

**已知残留**：带旧自定义事件的历史会话在新版本下**仍然打不开**（上游无 ignorable
逃生口，无法回填迁移）；新版本起产生的会话不受影响。

## [2.0.0] - 2026-09-17

### Added

- `visualization_specialist` 图表管线：`data_junior` 可视化 gate 按需创建 one-shot
  子 Agent，经 `render_chart` 生成自包含 HTML 图表（内联 Lightweight Charts v5.2.1），
  序列数据经旁路路由直达渲染、不进模型上下文；含抗上游漂移账本。

## 1.x（`v1-final`，2026-09-14）

早期版本，无独立变更记录，见 [Git 历史](https://github.com/v587d/capital-generation/commits/master)。
