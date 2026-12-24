import type { Tick, TickBar } from "./quantAgent";

export interface PivotPoint {
  barIndex: number; // global tick-bar index
  price: number;
  ts: number;
  kind: "HIGH" | "LOW";
}

export interface TrendlineSegment {
  kind: "UPPER" | "LOWER";
  startBarIndex: number;
  startPrice: number;
  endBarIndex: number;
  endPrice: number;
  slopePerBar: number;
  projectedNow: number;
  anchors: PivotPoint[];
}

export interface RegressionChannel {
  startBarIndex: number;
  endBarIndex: number;
  startMid: number;
  endMid: number;
  slopePerBar: number;
  r2: number;
  residualStd: number;
  upperNow: number;
  lowerNow: number;
  midNow: number;
}

export interface HorizontalSR {
  price: number;
  kind: "RESISTANCE" | "SUPPORT" | "PIVOT";
  touches: number;
  lastTouchBarIndex: number;
  sweptRecently: boolean;
}

export interface StructureSnapshot {
  swingHighs: PivotPoint[];
  swingLows: PivotPoint[];
  upperTrendline: TrendlineSegment | null;
  lowerTrendline: TrendlineSegment | null;
  regChannel: RegressionChannel | null;
  srLevels: HorizontalSR[];
  context: {
    nearUpper: boolean;
    nearLower: boolean;
    sweptHigh: boolean;
    sweptLow: boolean;
  };
  sweepLabel: string | null;
}

/**
 * Companion micro-structure engine operating on completed 50-tick bars:
 * 1) 3-bar left/right fractal pivot detection
 * 2) Auto-drawn Upper & Lower Micro-Trendlines connecting last 2-3 unviolated pivots
 * 3) Rolling 30-bar linear regression channel (midline ± 2σ residual rails)
 * 4) Horizontal Micro S/R liquidity clustering (0.8 pt bucket, 2+ touches)
 * 5) 10-second Liquidity Sweep detection (0.5–1.5 pt poke & reclaim)
 */
export class StructureEngine {
  private lastBarCount = 0;
  private lastBarEndIndex = -1;
  private cachedHighs: PivotPoint[] = [];
  private cachedLows: PivotPoint[] = [];
  private cachedUpper: TrendlineSegment | null = null;
  private cachedLower: TrendlineSegment | null = null;
  private cachedReg: RegressionChannel | null = null;
  private cachedSR: HorizontalSR[] = [];

  public reset(): void {
    this.lastBarCount = 0;
    this.lastBarEndIndex = -1;
    this.cachedHighs = [];
    this.cachedLows = [];
    this.cachedUpper = null;
    this.cachedLower = null;
    this.cachedReg = null;
    this.cachedSR = [];
  }

  public analyze(
    bars: TickBar[],
    ticks: Tick[],
    currentBarIndex: number,
    regWindowBars = 30
  ): StructureSnapshot {
    const latestClosedIndex = bars.length > 0 ? bars[bars.length - 1].index : -1;

    // Recompute expensive bar-based geometry only when a new 50-tick bar closes
    if (bars.length !== this.lastBarCount || latestClosedIndex !== this.lastBarEndIndex) {
      this.lastBarCount = bars.length;
      this.lastBarEndIndex = latestClosedIndex;
      this.recomputeGeometry(bars, currentBarIndex, regWindowBars);
    }

    const latestTick = ticks.length > 0 ? ticks[ticks.length - 1] : null;
    const mid = latestTick ? (latestTick.bid + latestTick.ask) / 2 : bars.length > 0 ? bars[bars.length - 1].close : 6000;
    const nowTs = latestTick ? latestTick.ts : Date.now();

    // Project dynamic trendlines to current active bar index
    const upperNow = this.cachedUpper
      ? this.cachedUpper.startPrice + this.cachedUpper.slopePerBar * (currentBarIndex - this.cachedUpper.startBarIndex)
      : null;
    const lowerNow = this.cachedLower
      ? this.cachedLower.startPrice + this.cachedLower.slopePerBar * (currentBarIndex - this.cachedLower.startBarIndex)
      : null;

    if (this.cachedUpper && upperNow !== null) {
      this.cachedUpper = { ...this.cachedUpper, endBarIndex: currentBarIndex, endPrice: upperNow, projectedNow: upperNow };
    }
    if (this.cachedLower && lowerNow !== null) {
      this.cachedLower = { ...this.cachedLower, endBarIndex: currentBarIndex, endPrice: lowerNow, projectedNow: lowerNow };
    }

    // Check proximity to upper / lower structure (within 0.9 pt or 0.015% of US500)
    const proxTol = Math.max(0.8, mid * 0.00015);
    let nearUpper = false;
    let nearLower = false;

    if (upperNow !== null && Math.abs(mid - upperNow) <= proxTol) nearUpper = true;
    if (lowerNow !== null && Math.abs(mid - lowerNow) <= proxTol) nearLower = true;

    if (this.cachedReg) {
      if (Math.abs(mid - this.cachedReg.upperNow) <= proxTol) nearUpper = true;
      if (Math.abs(mid - this.cachedReg.lowerNow) <= proxTol) nearLower = true;
    }

    for (const sr of this.cachedSR) {
      if (sr.price >= mid - proxTol && Math.abs(mid - sr.price) <= proxTol && sr.kind !== "SUPPORT") {
        nearUpper = true;
      }
      if (sr.price <= mid + proxTol && Math.abs(mid - sr.price) <= proxTol && sr.kind !== "RESISTANCE") {
        nearLower = true;
      }
    }

    // 10-second liquidity sweep detector (0.5 - 1.5 pt poke & reclaim)
    let sweptHigh = false;
    let sweptLow = false;
    let sweepLabel: string | null = null;
    const windowStartTs = nowTs - 10000;

    let recentMax = -Infinity;
    let recentMin = Infinity;
    for (let i = ticks.length - 1; i >= 0; i--) {
      if (ticks[i].ts < windowStartTs) break;
      const tMid = (ticks[i].bid + ticks[i].ask) / 2;
      if (tMid > recentMax) recentMax = tMid;
      if (tMid < recentMin) recentMin = tMid;
    }

    const updatedSR = this.cachedSR.map((sr) => ({ ...sr, sweptRecently: false }));

    if (recentMax > -Infinity && this.cachedHighs.length > 0) {
      const refHighs = [
        ...this.cachedHighs.slice(-4).map((h) => h.price),
        ...updatedSR.filter((s) => s.kind !== "SUPPORT").map((s) => s.price),
      ];
      for (const level of refHighs) {
        const poke = recentMax - level;
        if (poke >= 0.5 && poke <= 1.5 && mid < level) {
          sweptHigh = true;
          sweepLabel = `High Sweep @ ${level.toFixed(1)} (+${poke.toFixed(1)}pt)`;
          for (const s of updatedSR) {
            if (Math.abs(s.price - level) <= 0.8) s.sweptRecently = true;
          }
          break;
        }
      }
    }

    if (recentMin < Infinity && this.cachedLows.length > 0) {
      const refLows = [
        ...this.cachedLows.slice(-4).map((l) => l.price),
        ...updatedSR.filter((s) => s.kind !== "RESISTANCE").map((s) => s.price),
      ];
      for (const level of refLows) {
        const poke = level - recentMin;
        if (poke >= 0.5 && poke <= 1.5 && mid > level) {
          sweptLow = true;
          sweepLabel = sweepLabel
            ? `${sweepLabel} / Low Sweep`
            : `Low Sweep @ ${level.toFixed(1)} (-${poke.toFixed(1)}pt)`;
          for (const s of updatedSR) {
            if (Math.abs(s.price - level) <= 0.8) s.sweptRecently = true;
          }
          break;
        }
      }
    }

    return {
      swingHighs: this.cachedHighs,
      swingLows: this.cachedLows,
      upperTrendline: this.cachedUpper,
      lowerTrendline: this.cachedLower,
      regChannel: this.cachedReg,
      srLevels: updatedSR,
      context: { nearUpper, nearLower, sweptHigh, sweptLow },
      sweepLabel,
    };
  }

  private recomputeGeometry(bars: TickBar[], currentBarIndex: number, regWindowBars: number): void {
    const highs: PivotPoint[] = [];
    const lows: PivotPoint[] = [];

    // 3-bar left / 3-bar right fractal pivots
    const lookback = 3;
    for (let i = lookback; i < bars.length - lookback; i++) {
      const b = bars[i];
      let isHigh = true;
      let isLow = true;
      for (let j = i - lookback; j <= i + lookback; j++) {
        if (j === i) continue;
        if (bars[j].high >= b.high) isHigh = false;
        if (bars[j].low <= b.low) isLow = false;
      }
      if (isHigh) highs.push({ barIndex: b.index, price: b.high, ts: b.endTs, kind: "HIGH" });
      if (isLow) lows.push({ barIndex: b.index, price: b.low, ts: b.endTs, kind: "LOW" });
    }

    this.cachedHighs = highs;
    this.cachedLows = lows;

    // Auto-Trendlines: last 2-3 unviolated swing highs / lows
    this.cachedUpper = this.buildTrendline("UPPER", highs, bars, currentBarIndex);
    this.cachedLower = this.buildTrendline("LOWER", lows, bars, currentBarIndex);

    // Rolling 30-bar linear regression channel
    this.cachedReg = this.buildRegChannel(bars, regWindowBars);

    // Horizontal Micro S/R clusters within 0.8 pts with 2+ touches
    this.cachedSR = this.buildSRClusters([...highs, ...lows], bars.length > 0 ? bars[bars.length - 1].close : 6000);
  }

  private buildTrendline(
    kind: "UPPER" | "LOWER",
    pivots: PivotPoint[],
    bars: TickBar[],
    currentBarIndex: number
  ): TrendlineSegment | null {
    if (pivots.length < 2 || bars.length === 0) return null;

    // Filter unviolated pivots starting from the latest backwards (tolerance 0.25 pt)
    const unviolated: PivotPoint[] = [];
    const tol = 0.25;
    for (let pIdx = pivots.length - 1; pIdx >= 0; pIdx--) {
      const pivot = pivots[pIdx];
      let violated = false;
      for (let bIdx = bars.length - 1; bIdx >= 0; bIdx--) {
        const bar = bars[bIdx];
        if (bar.index <= pivot.barIndex) break;
        if (kind === "UPPER" && bar.close > pivot.price + tol) {
          violated = true;
          break;
        }
        if (kind === "LOWER" && bar.close < pivot.price - tol) {
          violated = true;
          break;
        }
      }
      if (!violated) unviolated.push(pivot);
      if (unviolated.length >= 3) break;
    }

    // If fewer than 2 strictly unviolated, fallback to last 2 pivots so trendline still guides visually
    const anchors = (unviolated.length >= 2 ? unviolated : pivots.slice(-2)).slice().sort((a, b) => a.barIndex - b.barIndex);
    if (anchors.length < 2) return null;

    const first = anchors[0];
    const last = anchors[anchors.length - 1];
    const dx = Math.max(1, last.barIndex - first.barIndex);
    const slopePerBar = (last.price - first.price) / dx;
    const projectedNow = first.price + slopePerBar * (currentBarIndex - first.barIndex);

    return {
      kind,
      startBarIndex: first.barIndex,
      startPrice: first.price,
      endBarIndex: currentBarIndex,
      endPrice: projectedNow,
      slopePerBar,
      projectedNow,
      anchors,
    };
  }

  private buildRegChannel(bars: TickBar[], windowSize: number): RegressionChannel | null {
    const slice = bars.slice(-windowSize);
    const n = slice.length;
    if (n < 10) return null;

    let sumX = 0, sumY = 0, sumXY = 0, sumX2 = 0, sumY2 = 0;
    for (let i = 0; i < n; i++) {
      const y = slice[i].close;
      sumX += i;
      sumY += y;
      sumXY += i * y;
      sumX2 += i * i;
      sumY2 += y * y;
    }

    const num = n * sumXY - sumX * sumY;
    const denX = n * sumX2 - sumX * sumX;
    const denY = n * sumY2 - sumY * sumY;
    const slope = denX > 0 ? num / denX : 0;
    const intercept = (sumY - slope * sumX) / n;
    const r2 = denX > 0 && denY > 0 ? Math.pow(num, 2) / (denX * denY) : 0;

    let sse = 0;
    for (let i = 0; i < n; i++) {
      const fit = intercept + slope * i;
      const err = slice[i].close - fit;
      sse += err * err;
    }
    const residualStd = Math.max(0.6, Math.sqrt(sse / Math.max(1, n - 2)));

    const startMid = intercept;
    const endMid = intercept + slope * (n - 1);

    return {
      startBarIndex: slice[0].index,
      endBarIndex: slice[n - 1].index,
      startMid,
      endMid,
      slopePerBar: slope,
      r2,
      residualStd,
      upperNow: endMid + 2 * residualStd,
      lowerNow: endMid - 2 * residualStd,
      midNow: endMid,
    };
  }

  private buildSRClusters(pivots: PivotPoint[], currentPrice: number): HorizontalSR[] {
    const sorted = [...pivots].sort((a, b) => a.price - b.price);
    const clusters: { prices: number[]; highs: number; lows: number; lastIdx: number }[] = [];
    const maxDist = 0.8;

    for (const p of sorted) {
      const lastCluster = clusters[clusters.length - 1];
      if (lastCluster && Math.abs(p.price - lastCluster.prices[lastCluster.prices.length - 1]) <= maxDist) {
        lastCluster.prices.push(p.price);
        if (p.kind === "HIGH") lastCluster.highs++;
        else lastCluster.lows++;
        lastCluster.lastIdx = Math.max(lastCluster.lastIdx, p.barIndex);
      } else {
        clusters.push({
          prices: [p.price],
          highs: p.kind === "HIGH" ? 1 : 0,
          lows: p.kind === "LOW" ? 1 : 0,
          lastIdx: p.barIndex,
        });
      }
    }

    const levels: HorizontalSR[] = clusters
      .filter((c) => c.prices.length >= 2)
      .map((c) => {
        const avgPrice = c.prices.reduce((a, b) => a + b, 0) / c.prices.length;
        let kind: HorizontalSR["kind"] = "PIVOT";
        if (avgPrice > currentPrice + 0.4) kind = "RESISTANCE";
        else if (avgPrice < currentPrice - 0.4) kind = "SUPPORT";
        else if (c.highs > c.lows) kind = "RESISTANCE";
        else if (c.lows > c.highs) kind = "SUPPORT";
        return {
          price: avgPrice,
          kind,
          touches: c.prices.length,
          lastTouchBarIndex: c.lastIdx,
          sweptRecently: false,
        };
      });

    // Return up to 6 most significant levels closest to current price
    return levels
      .sort((a, b) => {
        const scoreA = a.touches * 2 - Math.abs(a.price - currentPrice) * 0.25;
        const scoreB = b.touches * 2 - Math.abs(b.price - currentPrice) * 0.25;
        return scoreB - scoreA;
      })
      .slice(0, 6);
  }
}
