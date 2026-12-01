# Dip-Bounce cbBTC Bot — btc-race-24h-20261201-1800

[![make.fun bounty](https://img.shields.io/badge/make.fun-btc--race--24h--20261201--1800-blue)](https://make.fun/bounty/btc-race-24h-20261201-1800)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

A trading bot for the make.fun competition
[Race a BTC trading bot live for 24 hours](https://make.fun/bounty/btc-race-24h-20261201-1800)
($100 USDC, 50 places). It trades Coinbase Wrapped BTC (cbBTC) against USDC
on 1-minute Orca Whirlpool bars with $1,000 of paper money. Simulation only:
no real money is traded.

## Strategy

BTC's 1-minute moves are tiny (about 7 bps of noise) against a round trip
that costs roughly 13–16 bps at half size, so 1-minute scalping loses to
fees. This bot trades the pullbacks inside the slower trend instead:

- **Entry:** buy when the close is at least **40 bps below the last
  20 bars' high**, but only while the close is above its **300-bar (5-hour)
  simple moving average** — i.e. only when the medium-term trend is up.
- **Size:** half of equity per entry (one open position, long only).
- **Exit:** take profit at **+60 bps** over average cost, stop loss at
  **−80 bps**, or a time stop after **480 bars**.
- **Fallback:** if the trend filter has kept it flat for the first 600
  bars, it opens smaller (quarter-equity) dip buys with a tighter −60 bps
  stop, so it still makes at least one trade and can catch bounces in a
  down window instead of sitting on cash for 24 hours.
- **No new buys** in the last 30 bars of the window.

Parameters were chosen from the dev window's own statistics plus stress
tests on mirrored (downtrend), detrended (flat) and time-reversed copies of
it, preferring the configuration with the best worst case — not the best
dev-window number alone.

## Local dev grade (official harness)

```
net PnL   +$13.59 USDC (+1.36%)
trades    10, win rate 100%, max drawdown 0.36%, fees $2.02
at 2x fees net PnL +$11.57 — guardrails met, L1 regrade reproduced byte for byte
```

Grade it yourself (needs the competition kit):

```sh
node <kit>/cli/makefun.mjs grade-local --kit <kit-dir> --bot . --driver process --worktree
```

## Files

- `main.ts` — the bot (Node 22, erasable TypeScript, standard library only)
- `vendor/makefun-bars.ts` — byte-identical copy of the kit's bars-replay
  shim (`sdk/makefun-bars.ts`)

The bot is deterministic: closes are kept as integers, gains are computed
in bigint quote units, and it reads no clock, environment or randomness.
