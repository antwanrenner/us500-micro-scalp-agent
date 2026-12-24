export interface Tick {
  ts: number;   // epoch ms
  bid: number;
  ask: number;
}

export interface TickBar {
  index: number;
  open: number;
  high: number;
  low: number;
  close: number;
  startTs: number;
  endTs: number;
  durationMs: number;
  tickCount: number;
}

export type MarketMode = "CHOP" | "TREND_BULL" | "TREND_BEAR" | "RANDOM_WALK" | "TOXIC";
export type SignalMode = "CHOP_FADE" | "TREND_PULLBACK";

export interface QuantConfig {
  ticksPerBar: number;          // default 50
  ewmaAlpha: number;            // default 0.06 (per tick-bar fair value smoothing)
  erWindowTicks: number;        // default 100
  regWindowBars: number;        // default 30
  maxEfficiencyRatio: number;   // default 0.25 (chop ceiling; above enters trend/transition)
  maxParabolicER: number;       // default 0.65 (hard veto waterfall/melt-up)
  maxRegR2: number;             // default 0.35 (chop ceiling; above allows with-trend pullbacks)
  minIntensityRatio: number;    // default 0.35 (barDuration / medianDuration < 0.35 => toxic flow shock)
  maxImpulse30sPct: number;     // default 0.0008 (0.08% in 30s)
  maxSpreadTax: number;         // default 0.15 (spread <= 15% of 0.05% target)
  minZScore: number;            // default 1.85 (chop mean-reversion stretch)
  minTrendPullbackZ: number;    // default 1.05 (trend-aligned dip below/above reg midline)
  minRawStretchPct: number;     // default 0.00045 (0.045% adaptive floor in chop)
  enableTrendPullbacks: boolean;// default true (trade WITH healthy trends on micro-pullbacks)
  ofiWindowTicks: number;       // default 20
  ofiClimaxThreshold: number;   // default 0.35 (selling/buying climax before flip)
  ofiTriggerThreshold: number;  // default 0.10 (delta flip confirmation)
  exhaustionTicks: number;      // default 2 consecutive counter-ticks fallback
  armedExpiryMs: number;        // default 22000 ms
  targetPct: number;            // default 0.0005 (0.05%)
  stopPct: number;              // default 0.0008 (0.08%)
  limitOffsetPts: number;       // default 0.15 pt passive limit improvement inside spread
  limitTtlSec: number;          // default 10s limit order cancel TTL
  decayScratchStartSec: number; // default 90s tighten TP to breakeven+0.15pt
  timeStopSec: number;          // default 240 (4 min)
  minConfidence: number;        // default 62
}

export interface MicroSignal {
  id: string;
  ts: number;
  side: "LONG" | "SHORT";
  mode: SignalMode;
  entry: number;                // market execution price (ask for LONG, bid for SHORT)
  limitEntry: number;           // passive limit price offset inside spread
  tp: number;
  sl: number;
  timeStopSec: number;
  confidence: number;           // 0-100
  sizingTier: "SKIP" | "HALF" | "FULL";
  reasons: string[];
  features: {
    mid: number;
    spread: number;
    spreadTax: number;
    fairValue: number;
    zScore: number;
    trendZ: number;
    distPct: number;
    efficiencyRatio: number;
    regSlope: number;
    regR2: number;
    varianceRatio: number;
    ofi20: number;
    intensityRatio: number;
    impulse30sPct: number;
    marketMode: MarketMode;
    signalMode: SignalMode;
    nearStructure: boolean;
    sweptLiquidity: boolean;
  };
}

export interface EngineSnapshot {
  regime: "GREEN" | "AMBER" | "RED";
  marketMode: MarketMode;
  status: "WARMING_UP" | "SCANNING" | "ARMED_LONG" | "ARMED_SHORT" | "VETOED";
  vetoCode: string | null;
  vetoReason: string | null;
  mid: number;
  bid: number;
  ask: number;
  spread: number;
  spreadTax: number;
  fairValue: number;
  regMidNow: number;
  regResidualStd: number;
  upperBand: number;
  lowerBand: number;
  zScore: number;
  trendZ: number;
  distPct: number;
  efficiencyRatio: number;
  regSlope: number;
  regR2: number;
  varianceRatio: number;        // Lo-MacKinlay VR(4): <0.88 mean-reverting, ~1 random walk, >1.12 trending
  ofi20: number;                // Signed tick order-flow imbalance [-1, +1]
  intensityRatio: number;
  impulse30sPct: number;
  consecutiveUpticks: number;
  consecutiveDownticks: number;
  signal: MicroSignal | null;
}

export const DEFAULT_QUANT_CONFIG: QuantConfig = {
  ticksPerBar: 50,
  ewmaAlpha: 0.06,
  erWindowTicks: 100,
  regWindowBars: 30,
  maxEfficiencyRatio: 0.25,
  maxParabolicER: 0.65,
  maxRegR2: 0.35,
  minIntensityRatio: 0.35,
  maxImpulse30sPct: 0.0008,
  maxSpreadTax: 0.15,
  minZScore: 1.85,
  minTrendPullbackZ: 1.05,
  minRawStretchPct: 0.00045,
  enableTrendPullbacks: true,
  ofiWindowTicks: 20,
  ofiClimaxThreshold: 0.35,
  ofiTriggerThreshold: 0.10,
  exhaustionTicks: 2,
  armedExpiryMs: 22000,
  targetPct: 0.0005,
  stopPct: 0.0008,
  limitOffsetPts: 0.15,
  limitTtlSec: 10,
  decayScratchStartSec: 90,
  timeStopSec: 240,
  minConfidence: 62,
};

/**
 * Layer 1 — Adaptive 3-Regime Noise Catcher (v2)
 * Routes every tick into:
 *  - CHOP (two-way mean-reversion fade around EWMA fair value when VR(4) confirms anti-persistence)
 *  - TREND_BULL / TREND_BEAR (one-way WITH-trend micro-pullbacks to the 30-bar regression midline)
 *  - RANDOM_WALK (caution tier — requires deeper stretch & capped at HALF sizing)
 *  - TOXIC (hard stand-down on shock flow, impulse spikes, parabolic drift, wide spread, or blackouts)
 */
export class MicroScalpQuantAgent {
  public config: QuantConfig;
  public ticks: Tick[] = [];
  public bars: TickBar[] = [];
  private currentBar: TickBar | null = null;
  private barCounter = 0;

  // Dynamic fair value & variance (EWMA updated per tick-bar)
  private fairValue = 0;
  private ewmaVar = 0;

  // Exhaustion, OFI & armed state
  private lastMid = 0;
  private consecutiveUpticks = 0;
  private consecutiveDownticks = 0;
  private armedSide: "LONG" | "SHORT" | null = null;
  private armedMode: SignalMode = "CHOP_FADE";
  private armedExtreme = 0;
  private armedOfiExtreme = 0;
  private armedAtTs = 0;
  private lastSignalTs = 0;
  private readonly signalCooldownMs = 15000;

  // Cached regression, variance ratio & intensity stats
  private regSlope = 0;
  private regR2 = 0;
  private regMidNow = 0;
  private regResidualStd = 0;
  private varianceRatio = 1.0;
  private medianBarDurationMs = 15000;
  private lastBarDurationMs = 15000;

  constructor(config?: Partial<QuantConfig>) {
    this.config = {
      ...DEFAULT_QUANT_CONFIG,
      ...config,
    };
  }

  public getCurrentBar(): TickBar | null {
    return this.currentBar ? { ...this.currentBar } : null;
  }

  public getArmedInfo(): {
    side: "LONG" | "SHORT" | null;
    mode: SignalMode;
    extreme: number;
    ofiExtreme: number;
    atTs: number;
    remainingMs: number;
  } {
    const nowTs = this.ticks.length > 0 ? this.ticks[this.ticks.length - 1].ts : Date.now();
    const remainingMs = this.armedSide ? Math.max(0, this.config.armedExpiryMs - (nowTs - this.armedAtTs)) : 0;
    return {
      side: this.armedSide,
      mode: this.armedMode,
      extreme: this.armedExtreme,
      ofiExtreme: this.armedOfiExtreme,
      atTs: this.armedAtTs,
      remainingMs,
    };
  }

  public getBarTiming(): { lastMs: number; medianMs: number; barIndex: number } {
    return {
      lastMs: this.lastBarDurationMs,
      medianMs: this.medianBarDurationMs,
      barIndex: this.barCounter,
    };
  }

  public getBandStd(): number {
    const mid = this.lastMid || this.fairValue || 6000;
    return Math.max(Math.sqrt(this.ewmaVar), mid * 0.00015);
  }

  public reset(): void {
    this.ticks = [];
    this.bars = [];
    this.currentBar = null;
    this.barCounter = 0;
    this.fairValue = 0;
    this.ewmaVar = 0;
    this.lastMid = 0;
    this.consecutiveUpticks = 0;
    this.consecutiveDownticks = 0;
    this.clearArmed();
    this.lastSignalTs = 0;
    this.regSlope = 0;
    this.regR2 = 0;
    this.regMidNow = 0;
    this.regResidualStd = 0;
    this.varianceRatio = 1.0;
    this.medianBarDurationMs = 15000;
    this.lastBarDurationMs = 15000;
  }

  public onTick(
    tick: Tick,
    externalLock: { locked: boolean; reason?: string },
    structureContext: { nearUpper: boolean; nearLower: boolean; sweptHigh: boolean; sweptLow: boolean }
  ): EngineSnapshot {
    const mid = (tick.bid + tick.ask) / 2;
    const spread = Math.max(0, tick.ask - tick.bid);
    this.ticks.push(tick);
    if (this.ticks.length > 600) this.ticks.shift();

    // Signed tick-delta streaks
    if (this.lastMid > 0) {
      if (mid > this.lastMid) {
        this.consecutiveUpticks++;
        this.consecutiveDownticks = 0;
      } else if (mid < this.lastMid) {
        this.consecutiveDownticks++;
        this.consecutiveUpticks = 0;
      }
    }
    this.lastMid = mid;

    // --- GATE 1: 50-TICK BAR AGGREGATION, EWMA FAIR VALUE & STATS ---
    if (!this.currentBar) {
      this.currentBar = {
        index: ++this.barCounter,
        open: mid, high: mid, low: mid, close: mid,
        startTs: tick.ts, endTs: tick.ts, durationMs: 0, tickCount: 1,
      };
      if (this.fairValue === 0) {
        this.fairValue = mid;
        this.ewmaVar = Math.pow(mid * 0.00028, 2);
      }
    } else {
      this.currentBar.high = Math.max(this.currentBar.high, mid);
      this.currentBar.low = Math.min(this.currentBar.low, mid);
      this.currentBar.close = mid;
      this.currentBar.endTs = tick.ts;
      this.currentBar.durationMs = Math.max(100, tick.ts - this.currentBar.startTs);
      this.currentBar.tickCount++;
    }

    if (this.currentBar.tickCount >= this.config.ticksPerBar) {
      const finished = this.currentBar;
      this.bars.push(finished);
      if (this.bars.length > 150) this.bars.shift();
      this.lastBarDurationMs = finished.durationMs;
      this.currentBar = null;

      const a = this.config.ewmaAlpha;
      const diff = finished.close - this.fairValue;
      this.fairValue = this.fairValue + a * diff;
      this.ewmaVar = (1 - a) * this.ewmaVar + a * (diff * diff);

      this.recomputeBarStats();
    }

    const std = Math.max(Math.sqrt(this.ewmaVar), mid * 0.00015);
    const zScore = (mid - this.fairValue) / std;
    const regMid = this.regMidNow > 0 ? this.regMidNow : this.fairValue;
    const regStd = Math.max(this.regResidualStd, mid * 0.00015);
    const trendZ = (mid - regMid) / regStd;
    const distPct = (mid - this.fairValue) / this.fairValue;
    const spreadTax = spread / (this.config.targetPct * mid);
    const efficiencyRatio = this.computeEfficiencyRatio();
    const impulse30sPct = this.computeImpulse30s(tick.ts, mid);
    const intensityRatio = this.lastBarDurationMs / Math.max(this.medianBarDurationMs, 1000);
    const ofi20 = this.computeOFI(this.config.ofiWindowTicks);

    const baseSnapshot = (
      regime: "GREEN" | "AMBER" | "RED",
      marketMode: MarketMode,
      status: EngineSnapshot["status"],
      vetoCode: string | null,
      vetoReason: string | null,
      signal: MicroSignal | null = null
    ): EngineSnapshot => ({
      regime,
      marketMode,
      status,
      vetoCode,
      vetoReason,
      mid,
      bid: tick.bid,
      ask: tick.ask,
      spread,
      spreadTax,
      fairValue: this.fairValue,
      regMidNow: regMid,
      regResidualStd: regStd,
      upperBand: this.fairValue + this.config.minZScore * std,
      lowerBand: this.fairValue - this.config.minZScore * std,
      zScore,
      trendZ,
      distPct,
      efficiencyRatio,
      regSlope: this.regSlope,
      regR2: this.regR2,
      varianceRatio: this.varianceRatio,
      ofi20,
      intensityRatio,
      impulse30sPct,
      consecutiveUpticks: this.consecutiveUpticks,
      consecutiveDownticks: this.consecutiveDownticks,
      signal,
    });

    if (this.bars.length < 15) {
      return baseSnapshot("AMBER", "RANDOM_WALK", "WARMING_UP", null, "Collecting initial tick bars");
    }

    // --- GATE 2: TOXIC STAND-DOWN SHIELD (ONLY TRUE DANGER) ---
    if (externalLock.locked) {
      this.clearArmed();
      return baseSnapshot("RED", "TOXIC", "VETOED", "EXTERNAL_LOCK", externalLock.reason || "Blackout / Cooldown / Kill-Switch");
    }
    if (spreadTax > this.config.maxSpreadTax) {
      this.clearArmed();
      return baseSnapshot("RED", "TOXIC", "VETOED", "SPREAD_TAX", `Spread eating ${(spreadTax * 100).toFixed(1)}% of 0.05% target`);
    }
    if (intensityRatio < this.config.minIntensityRatio) {
      this.clearArmed();
      return baseSnapshot("RED", "TOXIC", "VETOED", "TOXIC_FLOW", `Tick intensity ${(1 / Math.max(intensityRatio, 0.05)).toFixed(1)}× normal (shock flow)`);
    }
    if (Math.abs(impulse30sPct) > this.config.maxImpulse30sPct) {
      this.clearArmed();
      return baseSnapshot("RED", "TOXIC", "VETOED", "IMPULSE_SPIKE", `30s impulse ${(impulse30sPct * 100).toFixed(3)}% exceeds cap`);
    }
    if (efficiencyRatio > this.config.maxParabolicER) {
      this.clearArmed();
      return baseSnapshot(
        "RED",
        "TOXIC",
        "VETOED",
        "PARABOLIC_DRIFT",
        `Vertical breakout (ER ${efficiencyRatio.toFixed(2)} > ${this.config.maxParabolicER.toFixed(2)})`
      );
    }

    // --- GATE 3: 3-REGIME ADAPTIVE ROUTER ---
    const isHealthyTrendUp =
      this.config.enableTrendPullbacks &&
      this.regSlope > 0.02 &&
      (this.regR2 >= this.config.maxRegR2 || (efficiencyRatio >= this.config.maxEfficiencyRatio && this.varianceRatio > 1.05));

    const isHealthyTrendDown =
      this.config.enableTrendPullbacks &&
      this.regSlope < -0.02 &&
      (this.regR2 >= this.config.maxRegR2 || (efficiencyRatio >= this.config.maxEfficiencyRatio && this.varianceRatio > 1.05));

    let marketMode: MarketMode = "RANDOM_WALK";
    if (isHealthyTrendUp) {
      marketMode = "TREND_BULL";
    } else if (isHealthyTrendDown) {
      marketMode = "TREND_BEAR";
    } else if (efficiencyRatio > this.config.maxEfficiencyRatio && !this.config.enableTrendPullbacks) {
      this.clearArmed();
      return baseSnapshot("RED", "TOXIC", "VETOED", "TRENDING_REGIME", `Directional drift (ER ${efficiencyRatio.toFixed(2)}, R² ${this.regR2.toFixed(2)})`);
    } else if (efficiencyRatio <= this.config.maxEfficiencyRatio && this.regR2 < this.config.maxRegR2 && this.varianceRatio < 0.96) {
      marketMode = "CHOP";
    } else if (efficiencyRatio <= this.config.maxEfficiencyRatio && this.regR2 < this.config.maxRegR2) {
      marketMode = "RANDOM_WALK";
    }

    // Expire stale armed setups or setups invalidated by regime switch
    if (this.armedSide) {
      const expired = tick.ts - this.armedAtTs > this.config.armedExpiryMs;
      const modeFlip =
        (marketMode === "TREND_BULL" && this.armedSide === "SHORT") ||
        (marketMode === "TREND_BEAR" && this.armedSide === "LONG");
      const meanReset =
        this.armedMode === "CHOP_FADE" ? Math.abs(zScore) < 0.85 : Math.abs(trendZ) < 0.35;
      if (expired || modeFlip || meanReset) {
        this.clearArmed();
      }
    }

    // Volatility-adaptive raw distance floor (never chase tiny 1pt noise)
    const barVolFloor = Math.min(0.00055, Math.max(0.00035, (std / mid) * 1.4));
    const effRawFloor = Math.max(barVolFloor, this.config.minRawStretchPct);

    // Arm logic by Regime Mode
    if (marketMode === "CHOP" || marketMode === "RANDOM_WALK") {
      const reqZ = marketMode === "RANDOM_WALK" ? this.config.minZScore + 0.3 : this.config.minZScore;
      if (zScore >= reqZ && distPct >= effRawFloor) {
        this.armOrUpdate("SHORT", "CHOP_FADE", mid, ofi20, tick.ts);
      } else if (zScore <= -reqZ && distPct <= -effRawFloor) {
        this.armOrUpdate("LONG", "CHOP_FADE", mid, ofi20, tick.ts);
      }
    } else if (marketMode === "TREND_BULL") {
      // ONLY buy healthy micro-pullbacks inside intact uptrend (never short!)
      // Compute pullback from recent 120-tick high since lagging 30-bar reg line sits below accelerating trends
      const recentStart = Math.max(0, this.ticks.length - 120);
      let recentHigh = mid;
      for (let i = recentStart; i < this.ticks.length; i++) {
        const m = (this.ticks[i].bid + this.ticks[i].ask) / 2;
        if (m > recentHigh) recentHigh = m;
      }
      const pullbackPct = (recentHigh - mid) / recentHigh;
      const healthyDip =
        (trendZ <= 0.45 && trendZ >= -1.8) ||
        (pullbackPct >= 0.00025 && trendZ <= 1.8 && trendZ >= -1.8) ||
        structureContext.nearLower;
      if (healthyDip) {
        this.armOrUpdate("LONG", "TREND_PULLBACK", mid, ofi20, tick.ts);
      }
    } else if (marketMode === "TREND_BEAR") {
      // ONLY sell healthy micro-bounces inside intact downtrend (never long!)
      const recentStart = Math.max(0, this.ticks.length - 120);
      let recentLow = mid;
      for (let i = recentStart; i < this.ticks.length; i++) {
        const m = (this.ticks[i].bid + this.ticks[i].ask) / 2;
        if (m < recentLow) recentLow = m;
      }
      const bouncePct = (mid - recentLow) / recentLow;
      const healthyBounce =
        (trendZ >= -0.45 && trendZ <= 1.8) ||
        (bouncePct >= 0.00025 && trendZ >= -1.8 && trendZ <= 1.8) ||
        structureContext.nearUpper;
      if (healthyBounce) {
        this.armOrUpdate("SHORT", "TREND_PULLBACK", mid, ofi20, tick.ts);
      }
    }

    // Keep tracking climax OFI while armed
    if (this.armedSide === "LONG") this.armedOfiExtreme = Math.min(this.armedOfiExtreme, ofi20);
    if (this.armedSide === "SHORT") this.armedOfiExtreme = Math.max(this.armedOfiExtreme, ofi20);

    // --- GATE 4: SIGNED OFI ABSORPTION FLIP / MICRO-EXHAUSTION TRIGGER ---
    const isLongOfiFlip =
      this.armedSide === "LONG" &&
      this.armedOfiExtreme <= -this.config.ofiClimaxThreshold &&
      ofi20 >= this.config.ofiTriggerThreshold;

    const isShortOfiFlip =
      this.armedSide === "SHORT" &&
      this.armedOfiExtreme >= this.config.ofiClimaxThreshold &&
      ofi20 <= -this.config.ofiTriggerThreshold;

    const isLongTickExhaust =
      this.armedSide === "LONG" &&
      this.consecutiveUpticks >= this.config.exhaustionTicks &&
      mid > this.armedExtreme &&
      ofi20 >= 0;

    const isShortTickExhaust =
      this.armedSide === "SHORT" &&
      this.consecutiveDownticks >= this.config.exhaustionTicks &&
      mid < this.armedExtreme &&
      ofi20 <= 0;

    const inSignalCooldown = this.lastSignalTs > 0 && tick.ts - this.lastSignalTs < this.signalCooldownMs;

    if (!inSignalCooldown && (isLongOfiFlip || isShortOfiFlip || isLongTickExhaust || isShortTickExhaust)) {
      const side: "LONG" | "SHORT" = isLongOfiFlip || isLongTickExhaust ? "LONG" : "SHORT";
      const mode: SignalMode = this.armedMode;
      const usedOfiFlip = isLongOfiFlip || isShortOfiFlip;
      const nearStructure = side === "SHORT" ? structureContext.nearUpper : structureContext.nearLower;
      const sweptLiquidity = side === "SHORT" ? structureContext.sweptHigh : structureContext.sweptLow;
      const ofiSwing = Math.abs(ofi20 - this.armedOfiExtreme);

      const { score, reasons } = this.scoreSetup({
        mode,
        marketMode,
        zAbs: mode === "CHOP_FADE" ? Math.abs(zScore) : Math.abs(trendZ),
        efficiencyRatio,
        regR2: this.regR2,
        varianceRatio: this.varianceRatio,
        spreadTax,
        ofiSwing,
        usedOfiFlip,
        nearStructure,
        sweptLiquidity,
      });

      this.clearArmed();

      if (score >= this.config.minConfidence) {
        this.lastSignalTs = tick.ts;
        const entry = side === "SHORT" ? tick.bid : tick.ask;
        // Passive limit-offset entry improves fill price inside the spread (capped safely to half spread)
        const offset = Math.min(this.config.limitOffsetPts, Math.max(0.05, spread * 0.5));
        const limitEntry = side === "SHORT"
          ? Math.round((entry + offset) * 100) / 100
          : Math.round((entry - offset) * 100) / 100;

        // Calculate TP/SL from entry price (limit/market engine adjusts on actual fill)
        const tp = side === "SHORT" ? entry * (1 - this.config.targetPct) : entry * (1 + this.config.targetPct);
        const sl = side === "SHORT" ? entry * (1 + this.config.stopPct) : entry * (1 - this.config.stopPct);

        // Random-walk regime strictly caps at HALF tier
        let sizingTier: MicroSignal["sizingTier"] = score >= 75 ? "FULL" : score >= 58 ? "HALF" : "SKIP";
        if (marketMode === "RANDOM_WALK" && sizingTier === "FULL") {
          sizingTier = "HALF";
        }

        const signal: MicroSignal = {
          id: `SIG-${tick.ts}`,
          ts: tick.ts,
          side,
          mode,
          entry,
          limitEntry,
          tp,
          sl,
          timeStopSec: this.config.timeStopSec,
          confidence: Math.round(score),
          sizingTier,
          reasons,
          features: {
            mid,
            spread,
            spreadTax,
            fairValue: this.fairValue,
            zScore,
            trendZ,
            distPct,
            efficiencyRatio,
            regSlope: this.regSlope,
            regR2: this.regR2,
            varianceRatio: this.varianceRatio,
            ofi20,
            intensityRatio,
            impulse30sPct,
            marketMode,
            signalMode: mode,
            nearStructure,
            sweptLiquidity,
          },
        };

        const regimeOut: "GREEN" | "AMBER" = marketMode === "RANDOM_WALK" ? "AMBER" : "GREEN";
        return baseSnapshot(regimeOut, marketMode, "SCANNING", null, null, signal);
      }
    }

    const regime: "GREEN" | "AMBER" =
      marketMode === "RANDOM_WALK" || spreadTax > 0.125 ? "AMBER" : "GREEN";

    const status =
      this.armedSide === "SHORT"
        ? "ARMED_SHORT"
        : this.armedSide === "LONG"
          ? "ARMED_LONG"
          : "SCANNING";

    return baseSnapshot(regime, marketMode, status, null, null, null);
  }

  private armOrUpdate(side: "LONG" | "SHORT", mode: SignalMode, mid: number, ofi20: number, ts: number) {
    if (this.armedSide !== side || this.armedMode !== mode) {
      this.armedSide = side;
      this.armedMode = mode;
      this.armedExtreme = mid;
      this.armedOfiExtreme = ofi20;
      this.armedAtTs = ts;
    } else {
      this.armedExtreme = side === "SHORT" ? Math.max(this.armedExtreme, mid) : Math.min(this.armedExtreme, mid);
      this.armedOfiExtreme =
        side === "SHORT" ? Math.max(this.armedOfiExtreme, ofi20) : Math.min(this.armedOfiExtreme, ofi20);
    }
  }

  private clearArmed() {
    this.armedSide = null;
    this.armedExtreme = 0;
    this.armedOfiExtreme = 0;
    this.armedAtTs = 0;
  }

  private computeOFI(windowTicks: number): number {
    const start = Math.max(1, this.ticks.length - windowTicks);
    if (this.ticks.length - start < 4) return 0;
    let signed = 0;
    let total = 0;
    for (let i = start; i < this.ticks.length; i++) {
      const prev = (this.ticks[i - 1].bid + this.ticks[i - 1].ask) / 2;
      const curr = (this.ticks[i].bid + this.ticks[i].ask) / 2;
      const d = curr - prev;
      signed += d;
      total += Math.abs(d);
    }
    return total > 0 ? Math.max(-1, Math.min(1, signed / total)) : 0;
  }

  private computeEfficiencyRatio(): number {
    const n = Math.min(this.config.erWindowTicks, this.ticks.length - 1);
    if (n < 10) return 0;
    const start = this.ticks.length - 1 - n;
    const end = this.ticks.length - 1;
    const startMid = (this.ticks[start].bid + this.ticks[start].ask) / 2;
    const endMid = (this.ticks[end].bid + this.ticks[end].ask) / 2;
    let path = 0;
    for (let i = start + 1; i <= end; i++) {
      const prev = (this.ticks[i - 1].bid + this.ticks[i - 1].ask) / 2;
      const curr = (this.ticks[i].bid + this.ticks[i].ask) / 2;
      path += Math.abs(curr - prev);
    }
    return path > 0 ? Math.abs(endMid - startMid) / path : 0;
  }

  private computeImpulse30s(nowTs: number, currentMid: number): number {
    const targetTs = nowTs - 30000;
    for (let i = this.ticks.length - 1; i >= 0; i--) {
      if (this.ticks[i].ts <= targetTs) {
        const refMid = (this.ticks[i].bid + this.ticks[i].ask) / 2;
        return (currentMid - refMid) / refMid;
      }
    }
    return 0;
  }

  private recomputeBarStats() {
    const durSlice = this.bars.slice(-30).map((b) => b.durationMs).sort((a, b) => a - b);
    if (durSlice.length > 0) {
      this.medianBarDurationMs = durSlice[Math.floor(durSlice.length / 2)];
    }

    // Rolling 30-bar linear regression + residual std
    const slice = this.bars.slice(-this.config.regWindowBars);
    const n = slice.length;
    if (n >= 10) {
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
      this.regSlope = denX > 0 ? num / denX : 0;
      this.regR2 = denX > 0 && denY > 0 ? Math.pow(num, 2) / (denX * denY) : 0;
      const intercept = (sumY - this.regSlope * sumX) / n;
      this.regMidNow = intercept + this.regSlope * (n - 1);

      let sse = 0;
      for (let i = 0; i < n; i++) {
        const err = slice[i].close - (intercept + this.regSlope * i);
        sse += err * err;
      }
      this.regResidualStd = Math.max(0.5, Math.sqrt(sse / Math.max(1, n - 2)));
    }

    // Lo-MacKinlay Variance Ratio VR(4) on last 40 completed tick bars
    const vrSlice = this.bars.slice(-40);
    const q = 4;
    if (vrSlice.length >= q + 8) {
      const r1: number[] = [];
      for (let i = 1; i < vrSlice.length; i++) r1.push(vrSlice[i].close - vrSlice[i - 1].close);
      const rQ: number[] = [];
      for (let i = q; i < vrSlice.length; i++) rQ.push(vrSlice[i].close - vrSlice[i - q].close);

      const mean1 = r1.reduce((a, b) => a + b, 0) / r1.length;
      const var1 = r1.reduce((a, b) => a + (b - mean1) * (b - mean1), 0) / Math.max(1, r1.length - 1);

      const meanQ = rQ.reduce((a, b) => a + b, 0) / rQ.length;
      const varQ = rQ.reduce((a, b) => a + (b - meanQ) * (b - meanQ), 0) / Math.max(1, rQ.length - 1);

      this.varianceRatio = var1 > 1e-8 ? Math.max(0.2, Math.min(2.8, varQ / (q * var1))) : 1.0;
    } else {
      this.varianceRatio = 1.0;
    }
  }

  private scoreSetup(p: {
    mode: SignalMode;
    marketMode: MarketMode;
    zAbs: number;
    efficiencyRatio: number;
    regR2: number;
    varianceRatio: number;
    spreadTax: number;
    ofiSwing: number;
    usedOfiFlip: boolean;
    nearStructure: boolean;
    sweptLiquidity: boolean;
  }): { score: number; reasons: string[] } {
    const reasons: string[] = [];
    let score = 0;

    if (p.mode === "CHOP_FADE") {
      // Mean-reversion fade score
      const zPts = Math.min(26, Math.max(0, (p.zAbs - 1.3) * 18));
      const vrPts = p.varianceRatio < 0.85 ? 18 : p.varianceRatio < 0.96 ? 12 : 4;
      const chopPts = Math.min(18, Math.max(0, (0.30 - p.efficiencyRatio) * 75));
      const flatPts = Math.min(10, Math.max(0, (0.40 - p.regR2) * 28));
      score = zPts + vrPts + chopPts + flatPts;
      reasons.push(`Chop Fade ${p.zAbs.toFixed(2)}σ`);
      if (p.varianceRatio < 0.88) reasons.push(`Anti-Persist VR ${p.varianceRatio.toFixed(2)}`);
      else if (p.marketMode === "RANDOM_WALK") reasons.push(`Random-Walk VR ${p.varianceRatio.toFixed(2)} (HALF)`);
    } else {
      // Trend-aligned pullback score (positive drift + pullback work together!)
      const pbPts = Math.min(24, Math.max(0, (p.zAbs - 0.5) * 18));
      const trendPts = Math.min(24, 12 + p.regR2 * 22);
      const cleanPts = p.efficiencyRatio <= 0.55 ? 16 : 9;
      score = pbPts + trendPts + cleanPts;
      reasons.push(`Trend Pullback ${p.zAbs.toFixed(2)}σ`);
      reasons.push(`Aligned Drift (R² ${p.regR2.toFixed(2)})`);
    }

    // Shared execution quality factors
    const ofiPts = p.usedOfiFlip ? Math.min(14, 7 + p.ofiSwing * 8) : 5;
    const spreadPts = Math.min(8, Math.max(0, (0.15 - p.spreadTax) * 65));
    const structPts = p.nearStructure ? 10 : 0;
    const sweepPts = p.sweptLiquidity ? 8 : 0;

    score += ofiPts + spreadPts + structPts + sweepPts;

    if (p.usedOfiFlip) reasons.push(`OFI Absorption Flip (Δ${p.ofiSwing.toFixed(2)})`);
    else reasons.push("2-Tick Exhaustion Flip");
    if (p.nearStructure) reasons.push("S/R / Trendline Confluence");
    if (p.sweptLiquidity) reasons.push("Liquidity Sweep Reclaim");

    return { score: Math.min(100, score), reasons };
  }
}
