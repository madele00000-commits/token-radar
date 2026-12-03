# Token Radar — pre-token launch board

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/madele00000-commits/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/madele00000-commits/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A radar for protocols that have not launched a token yet. It takes one frozen
snapshot of DeFiLlama protocol data and produces a ranked board of implied token
values, a per-protocol ledger of where every read protocol ended up, a
cross-validated estimate of launch odds, and dated, costed farm plans — all
recomputed from the snapshot at run time.

## The value model

`lib/model.ts` fits `log(market cap) ~ log(TVL) + log(1 + chain count)` by OLS
over the snapshot's priced peers that are not exchanges (119 of 128 priced peers
fit; the 9 exchange peers are set aside from the fit but kept in the blind test
sets). A per-category offset, shrunk toward zero by peer count, shifts each
category's trace. Shipped fit on this snapshot:

```
log value = 7.8627 + 0.0739 + 0.4716·log TVL − 0.0488·log(1+chains) + category offset
```

Every term had to survive blind testing before it shipped. The validation suite
runs three held-out rounds, a temporal walk-forward (older listings train, newer
test), leave-one-out, and twenty seeded within-category splits, with a placebo
noise term as control. On this snapshot the shipped fit reads: median blind error
**88.65% / 85.59% / 81.63%** (temporal), leave-one-out **84.93%**, twenty-split
mean **85.62%**, blind miss x3.6 against a flat multiple's x5.1. Growth and age
terms were tried and dropped — they failed out of sample.

Each row also carries an honest range: a cross-conformal band built from pooled
out-of-fold residuals (temporal fold included), with measured coverage
**81.1% / 92.7%** on rounds 1–2 and **68.8%** on the temporal round, where drift
pushes coverage below nominal — reported, not hidden.

## Launch odds

A ridge-penalised logistic model (log TVL, growth, log age, chain count,
category) estimates the propensity that a pre-token protocol launches within the
snapshot's horizon. It is kept because it beats the simpler peer-share reading on
blind halves: Brier **0.2052 vs 0.2452** (base rate 0.2471). Odds weight farm
expected value only — an odds-weighted ranking scored worse blind, so the board
ranks by value.

## The ledger

The board ranks **213** eligible pre-token protocols. The remaining reads are
accounted for in named lanes that sum to **758**: 128 live priced, 288 live
unpriced, 92 above the $50M floor not on the house watchlist, and 37 named
set-asides (exchange peers, versioned and wrapped forms, exchange-named
records). The Ledger view lists every set-aside protocol by name, so nothing
silently disappears.

## Farm plans

`lib/plans.ts` turns each ranked row into nine dated steps — setup on a fresh
wallet, a qualifying action, weekly check-ins across the hold window, a
midpoint review, the exit, and a verdict line. Costs are stated: setup gas by
chain family, weekly check-in gas, opportunity cost at the model's yearly rate,
one exit. The verdict ends in net dollars, net per hands-on hour, and the wallet
share at which the plan breaks even — computed against expected value (implied
value × launch odds × the stated 0.005% farmer share). On this snapshot the 213
verdicts discriminate: **117 strong candidates, 42 worth farming at the stated
size, 34 thin margin, 20 not worth the gas**.

## The dashboard

`dashboard/` is a self-contained page over the run's own `data.js`: the ranked
board with sortable columns and filters, a per-protocol drawer (comparable priced
peers, the model's own reading vs the peer-share reading), a Method & validation
view (comps scatter of every priced peer against its TVL with the fitted trace,
implied-value histogram, category offsets, the full blind-round and ablation
tables), the 758-row ledger, and the live-token list. The cover carries eight
self-checks that recompute from the run's own records — ledger sum, watchlist
coverage, board recomputation from the shipped coefficients, range coverage,
odds Brier against the base rate — and show PASS/FAIL live.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Outputs: `board.json` (the ranked board), `validation.json` (the fit, blind
rounds, ablations, odds tests), `integrity.json` (ledger lanes, counts,
self-checks), `data.js` + `dashboard/` (the page), `screenshots/`, `dossier.json`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=21g0x4j8&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
