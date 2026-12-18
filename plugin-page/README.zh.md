> **注意**：本项目仍在探索中，不提供代交易服务，不保证数据完整、及时或准确，也不承诺投资回报。请自行核对来源并承担投资风险。

Capital Generation 是运行在 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 里的证券研究插件，面向关注 A 股、港股、美股与期货等品种的个体投资者。安装后，新会话里会多出 **自动模式**、**行情专家**、**资讯专员** 三个模式。

## 第一次使用

1. 打开「插件」→ **Capital Generation**；配置卡就在**本文下方**。
2. 按需填写密钥（可以留空）；保存后新建会话。
3. 新建会话，选择 **自动模式**。

安装、密钥与桌面端说明见 [README 快速上手](https://github.com/v587d/capital-generation#快速上手)。

## 三种模式

| 模式 | 一句话 |
|---|---|
| **自动模式**（推荐） | 统一调度取数、质检、检索与绘图，汇总证据后答复 |
| **行情专家** | 只取结构化行情、财务或宏观数据，不做判断 |
| **资讯专员** | 只查公告、新闻与互动平台材料，不给建议 |

自动模式不直接取数，也不直接画图；每个数字都要有来源与截止时间。完整说明见 [README 三种模式](https://github.com/v587d/capital-generation#快速上手)。

## 高级分析师

需要判断的问题（财务质量、收益与风险、事件影响、趋势、估值、情景）会在自动模式里交给**高级分析师**：它在固定分析模块里算指标、写结论，结论中的数字要能对回数据，并附正反论据与失效条件；结论产物带版本与内容哈希，旧版本只读，升级后旧分析快照需要重建。它不取数、不出图、不写最终答复，也不给买卖、仓位或目标价建议。

内置模块、能回答的问题与边界见 [README 高级分析师](https://github.com/v587d/capital-generation#senior-analyst)。

## 投资纪律

左侧栏的「投资纪律」保存你写给 AI 的投资规则与投资逻辑附表（待确认 / 跟踪中 / 已归档）。AI 只提交待确认建议，所有修改都要你在页面确认；可导出 Markdown 或完整备份，自选股详情也会显示持有逻辑摘要。说明见 [README](https://github.com/v587d/capital-generation#investment-policy)。

## CapGen 投研自动化

内置多套任务模板，覆盖资讯、行情、复盘、研究、组合与监控；到点自动新建会话执行，也能手动运行。任务、看板、运行热力图与通知在同一页。看板 TODO 由默认启用的「TODO 核验」在收盘后主动核验；你也可以直接确认事实（之后 24 小时作为已知条件注入后续任务）、忽略或转为七天跟踪，触发或需要你确认时写入任务通知。看板顶部的日历与调度状态提醒收在工具栏的横向滚动条里，可手动关闭。

模板清单、运行预算与通知设置见 [README 的 CapGen 投研自动化](https://github.com/v587d/capital-generation#capgen-automation)。

## 宽基ETF动向

左侧栏的「宽基ETF动向」用沪深交易所每日披露的官方 ETF 份额（T+1）看宽基 ETF 的资金方向：20 只代表性 ETF、7 个宽基指数分组，逐日净申赎金额，以及方向、强度、广度、持续性与「指数涨跌 vs 资金方向」的背离。页面按结论先行排布：当日方向与金额在最上方，结论卡标明数据截至日，覆盖不足时写明实际披露只数；分指数表点击某个指数即可筛选单只明细，净申赎、份额变动、流入率三列可排序，单只表还给出当日分位；缺口区分沪市与深市未披露，并列出待确认的新 ETF。净申赎图可切换近 3 个月 / 近 6 个月 / 近一年，悬停、点选或左右方向键都能在固定读数行看到当日净额与区间累计。页头「手动更新数据」显示上次更新时间，落后于最新已完成交易日时会提醒手动更新，后台自动补数完成后页面自动刷新；核心指标与相关列头带「?」，点击展开算法，标题旁的「口径与免责」点击打开完整说明。金额是估算值、含全部投资者（含做市商与套利的一级市场申赎），不代表国家队或任何特定机构账户的买卖。页面还提供近一年极端日列表、近 5 日背离次数，以及读取自选股列表后显示属于本池的 ETF。汇金持仓是 2025 年年报静态值，2026 年起不再更新，当日总份额低于年报持仓时只给「至少减持」下限。

口径与页面说明见 [README 的宽基ETF动向](https://github.com/v587d/capital-generation#national-team)。

## 版本与回滚

- 插件页的「版本」段只检查比当前更新的版本；旧版本不会出现在列表里。
- 回旧版：先卸载，再安装 `@v587d/capital-generation@版本号`；桌面端地址末尾加 `#v版本号`。
- 旧版本必须与当前 DSH 基线匹配；对应关系见 [CHANGELOG 的 Migration](https://github.com/v587d/capital-generation/blob/main/CHANGELOG.md)。

## 更多

- [完整 README](https://github.com/v587d/capital-generation#readme)
- [数据收集能力表](https://github.com/v587d/capital-generation/blob/main/docs/data-collector-capabilities.md)
- [网页检索能力表](https://github.com/v587d/capital-generation/blob/main/docs/web-retriever-capabilities.md)
- [高级分析师](https://github.com/v587d/capital-generation#senior-analyst)
- [投研自动化](https://github.com/v587d/capital-generation#capgen-automation)
- [宽基ETF动向](https://github.com/v587d/capital-generation#national-team)
- [投资纪律](https://github.com/v587d/capital-generation#investment-policy)
- [自选股](https://github.com/v587d/capital-generation#watchlist)
- [常见问题](https://github.com/v587d/capital-generation#常见问题)
- [更新日志](https://github.com/v587d/capital-generation/blob/main/CHANGELOG.md)
