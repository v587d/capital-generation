# full_valuation fixtures

Goldens are hand-computed from the params, never recorded from module output.

Formula (same as upstream a-stock-data `full_valuation` / `pe_digestion`, with the v3.11.1 loss-company fix and v3.11.3 growth-at-zero semantics):

- `pe_forward = price / eps_current` only when `eps_current > 0`, else `null`
- `eps_growth = eps_next / eps_current - 1` only when `eps_current > 0` and `eps_next` is present, else `null`
- `peg = pe_forward / (eps_growth * 100)` only when growth > 0, else `null`
- `digest_years`: `0` if `pe_forward <= target_pe`; else `ln(pe_forward / target_pe) / ln(1 + growth)` when growth > 0; else `null`
- all metrics rounded to 6 decimals (`round_metric`)

| case | what it pins |
|---|---|
| `normal` | 100 / 2.5 → forward PE 40; 3.25 → 30% growth, PEG 1.333333, digest ln(40/30)/ln(1.3)=1.096499 |
| `loss` | eps_current -0.5 (eps_next -0.2): every forward metric is null, no negative PE/PEG |
| `stalled` | forward PE 50 > 30 with 0% growth: `eps_growth_pct=0`, PEG and digest are null, not 0 years |
| `eps_next_zero` | eps_current 2, eps_next 0: `eps_growth_pct=-100` (only missing forecast is null), PEG and digest are null |
| `no_forecast_low_pe` | forward PE 25 <= 30 with no eps_next: digest is 0, PEG is null |
| `no_forecast_high_pe` | forward PE 50 > 30 with no eps_next: digest is null |
| `missing_eps` | eps_current omitted: every forward metric is null |
| `invalid_price` | price <= 0 is rejected before any calculation |
