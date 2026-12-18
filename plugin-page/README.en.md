> **Note**: This project is exploratory. It does not provide trading services, does not guarantee data completeness, timeliness or accuracy, and does not promise investment returns. Verify sources and accept market risk yourself.

Capital Generation is a securities research plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness), built for individual investors following A-shares, Hong Kong, US markets and futures. After installation, new sessions offer **Auto**, **Market Expert**, and **News Specialist** modes.


## First use

1. Open **Plugins** → **Capital Generation**; the configuration card is **below this document**.
2. Fill in the keys you need (they can be left empty); new sessions pick up saved keys.
3. Create a session and choose **Auto**.

See [README quick start](https://github.com/v587d/capital-generation#快速上手) for installation, keys and desktop notes.

## Modes

| Mode | In one line |
|---|---|
| **Auto** (recommended) | Schedules data collection, checks, retrieval and charts, then answers with evidence |
| **Market Expert** | Fetches structured market, financial or macro data only; makes no judgment |
| **News Specialist** | Retrieves filings, news and interactive-platform material only; gives no advice |

Auto never fetches data or draws charts directly; every number needs a source and an as-of time. See [README modes](https://github.com/v587d/capital-generation#快速上手) for the full table.

## Senior analyst

Questions that need judgement (financial quality, returns and risk, event impact, trends, valuation, scenarios) are handed to the **senior analyst** inside Auto: it runs fixed analysis modules and writes the conclusion with numbers that trace back to the data, plus counter-arguments and invalidation conditions; artifacts carry a version and content hash, old versions are read-only, and pre-upgrade analysis snapshots must be rebuilt. It does not fetch data, draw charts or write the final answer, and gives no buy/sell, position-size or target-price advice.

See [README senior analyst](https://github.com/v587d/capital-generation#senior-analyst) for the modules, example questions and limits.

## Investment discipline

The sidebar entry **Investment Discipline** keeps your AI rules and a theses appendix (Pending, Tracking, Archived) with checks and timeline. AI only proposes changes you confirm; export Markdown or a backup. See [README](https://github.com/v587d/capital-generation#investment-policy).

## CapGen research automation

Built-in task templates cover news, quotes, reviews, research, portfolios and monitoring; they start a new session on schedule and can also be run manually. Tasks, the board, the run heatmap and notifications live on one page. Board TODOs are checked by the default-enabled TODO Verifier after the A/H close; you can also confirm the fact yourself (injected as known context into later runs for 24 hours), ignore it, or turn it into a seven-day tracking item. Triggers and items needing confirmation land in task notifications. Calendar and scheduler status notices sit in a horizontally scrolling strip in the board toolbar and can be dismissed.

See [README CapGen automation](https://github.com/v587d/capital-generation#capgen-automation) for templates, budgets and notifications.

## Broad-base ETF flows

The sidebar entry **Broad-base ETF flows** reads the official daily ETF share disclosures from the Shanghai and Shenzhen exchanges (T+1) to show where broad-base ETF money went: 20 representative ETFs across 7 broad indices, daily net subscription amounts, four readings (direction, strength, breadth, persistence) and a divergence check between index moves and fund flows. The page leads with the conclusion: today's direction and amount sit on top with the share date named, and partial coverage says how many ETFs actually reported; clicking an index row in the by-index table filters the ETF details, the net / share-change / flow-rate columns sort, and each ETF row shows its same-day percentile; gaps distinguish missing SSE and SZSE disclosures and a queue lists new ETFs awaiting review. The net-flow chart switches between the last 3 / 6 months and the last year; hovering, tapping or using the arrow keys shows that day's net amount plus the running total in a fixed readout row. The header's "Update data manually" button shows the last update time and reminds you to update when the data falls behind the latest completed session; the page refreshes itself when a background sync finishes. Metric cards and the relevant column headers carry a "?" that opens on click, and "Basis & disclaimer" beside the page title opens the full note. Amounts are estimates covering all investors, not any specific institution's trades.

See [README Broad-base ETF flows](https://github.com/v587d/capital-generation#national-team) for definitions.

## Versions and rollback

- The **Versions** section only checks for versions newer than the installed one; older versions are never listed.
- To roll back: uninstall, then install `@v587d/capital-generation@version`; on Desktop, append `#vversion` to the address.
- An older version must match the running DSH baseline; see [CHANGELOG Migration](https://github.com/v587d/capital-generation/blob/main/CHANGELOG.md).

## More

- [Full README](https://github.com/v587d/capital-generation#readme)
- [Data collection capabilities](https://github.com/v587d/capital-generation/blob/main/docs/data-collector-capabilities.md)
- [Web retrieval capabilities](https://github.com/v587d/capital-generation/blob/main/docs/web-retriever-capabilities.md)
- [Senior analyst](https://github.com/v587d/capital-generation#senior-analyst)
- [Research automation](https://github.com/v587d/capital-generation#capgen-automation)
- [Broad-base ETF flows](https://github.com/v587d/capital-generation#national-team)
- [Watchlist](https://github.com/v587d/capital-generation#watchlist)
- [FAQ](https://github.com/v587d/capital-generation#常见问题)
- [Changelog](https://github.com/v587d/capital-generation/blob/main/CHANGELOG.md)
