// Dip-bounce scalper for cbBTC (CBBTC/USDC, Orca Whirlpool), 1-minute bars.
// Strategy, in one paragraph: BTC's 1-minute moves are tiny (about 7 bps of
// noise) against a round trip that costs roughly 13-16 bps at half size, so
// 1-minute scalping loses to fees. This bot therefore trades the pullbacks
// inside the slower trend instead: it buys a dip of at least 40 bps below
// the last 20 bars' high, but only while the close is above its 300-bar
// (5-hour) simple moving average, i.e. only when the medium-term trend is
// still up. It buys half of equity, takes profit at +60 bps over its average
// cost, cuts at -80 bps, or exits after 480 bars if neither fires. If the
// trend filter has kept it flat for the first 600 bars it falls back to
// smaller (quarter-equity) dip buys with a tighter -60 bps stop, so it still
// makes at least one trade and can catch bounces in a down window instead of
// sitting on cash for 24 hours. No new buys in the last 30 bars, so it never
// pays entry costs for a position the window would flatten at once.
//
// Everything is deterministic: closes are kept as integers, gains are
// computed in bigint quote units, and no clock, environment or randomness is
// read. Only the standard library (via the vendored kit shim) is used.

import { BPS, runBars, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const SMA_BARS = 300; // 5-hour trend filter
const LOOKBACK_BARS = 20; // dip measured against this window's high
const DIP_BPS = 40; // buy when close is >= 40 bps under the 20-bar high
const TAKE_BPS = 60n; // take profit, in bps over average cost
const STOP_BPS = 80n; // stop loss, in bps under average cost
const FALLBACK_STOP_BPS = 60n; // tighter stop for fallback entries
const MAX_HOLD_BARS = 480;
const FALLBACK_AFTER_BARS = 600; // bars with no fill before the fallback opens
const NO_BUY_LAST_BARS = 30;
const MAX_SLIPPAGE_BPS = 100; // 1% past the close the order was decided on

const closes: number[] = []; // closes in raw price units (price_scale 5)
let smaSum = 0; // running sum of the last SMA_BARS closes
let entrySeq = -1; // seq of the bar the current position was opened on
let entryFallback = false; // whether the current position was a fallback entry
let fills = 0; // filled orders seen so far (any side)

/** Gain of the held position over its average cost, in bps, as a bigint. */
function gainBps(state: BarsState, qty: bigint, cost: bigint): bigint {
  const value = state.value(SYMBOL, qty);
  if (cost === 0n) return 0n;
  return (value * 10000n) / cost - 10000n;
}

await runBars({
  onBatch(state, batch) {
    for (const fill of batch.fills) {
      if (fill.status === 'filled') fills += 1;
    }
    const bar = batch.bars.find((b) => b.symbol === SYMBOL);
    if (bar !== undefined) {
      const c = Number(bar.c);
      closes.push(c);
      smaSum += c;
      if (closes.length > SMA_BARS) smaSum -= closes[closes.length - SMA_BARS - 1];
    }
    if (state.warmingUp) return [];

    const held = state.positions.get(SYMBOL);
    const orders: (SellInput | BuyInput)[] = [];

    // Exit first: take profit, stop loss, or time stop.
    if (held !== undefined && held.qty > 0n) {
      const gain = gainBps(state, held.qty, held.cost);
      const stop = entryFallback ? FALLBACK_STOP_BPS : STOP_BPS;
      const heldBars = entrySeq >= 0 ? state.seq - entrySeq : 0;
      if (gain >= TAKE_BPS || gain <= -stop || heldBars >= MAX_HOLD_BARS) {
        orders.push({ side: 'sell', symbol: SYMBOL, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        return orders;
      }
      return [];
    }

    // No position: look for a dip buy.
    const n = closes.length;
    if (n < SMA_BARS) return [];
    if (state.seq >= 1440 - NO_BUY_LAST_BARS) return [];
    const close = closes[n - 1];
    let high = 0;
    for (let i = n - LOOKBACK_BARS; i < n; i += 1) {
      if (closes[i] > high) high = closes[i];
    }
    const dipBps = ((high - close) * 10000) / high;
    if (dipBps < DIP_BPS) return [];

    const sma = smaSum / SMA_BARS;
    const fallback = fills === 0 && state.seq >= FALLBACK_AFTER_BARS;
    if (!fallback && close <= sma) return []; // trend filter: only buy above the 4h average

    // Size: half of equity normally, a quarter in fallback mode.
    const frac = fallback ? 4n : 2n;
    let slice = state.equity / frac;
    const room = state.weightRoom(SYMBOL);
    if (slice > room) slice = room;
    if (slice > state.cash) slice = state.cash;
    if (slice < BigInt(state.hello.fees.min_notional_quote_units)) return [];
    entrySeq = state.seq;
    entryFallback = fallback;
    orders.push({ side: 'buy', symbol: SYMBOL, notional_quote_units: slice, max_slippage_bps: MAX_SLIPPAGE_BPS });
    return orders;
  },
});
