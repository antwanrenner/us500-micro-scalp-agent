import type { Tick } from "./quantAgent";
import type { CTraderAccountInfo, FeedMode, SimRegime } from "../types/terminal";

export interface TickCallback {
  (tick: Tick): void;
}

export interface DataFeedCallbacks {
  onTick: TickCallback;
  onModeChange?: (mode: FeedMode) => void;
  onAccountInfo?: (info: CTraderAccountInfo) => void;
  onNotice?: (message: string) => void;
}

interface CTraderBridge {
  registerEvent?: (type: number, callback: (payload: unknown) => void) => void;
  handleConfirmEvent?: (type: number, payload?: unknown) => void;
  send?: (msg: unknown) => void;
  getAccountInformation?: () => Promise<Partial<CTraderAccountInfo>>;
  subscribeQuotes?: (symbol: string, cb: (q: { bid: number; ask: number; timestamp?: number }) => void) => void;
  getDealList?: (fromTs: number, toTs: number) => Promise<unknown[]>;
  placeBracketOrder?: (params: {
    symbol: string;
    side: "LONG" | "SHORT";
    lots: number;
    tp: number;
    sl: number;
  }) => Promise<{ ok: boolean; orderId?: string; error?: string }>;
}

// Safely detect cTrader WebView host without throwing in standalone browsers
export function detectCTraderHost(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as Record<string, unknown>;
  const hasGlobal =
    Boolean(w.cTrader) ||
    Boolean(w.spotware) ||
    Boolean(w.__CTRADER_SDK__) ||
    Boolean(w.webkit && (w.webkit as Record<string, unknown>).messageHandlers && ((w.webkit as Record<string, unknown>).messageHandlers as Record<string, unknown>).ctrader);
  const urlFlag = window.location.search.includes("ctrader=1") || window.location.search.includes("webview=ctrader");
  return hasGlobal || urlFlag;
}

export class SeededUS500Simulator {
  private regime: SimRegime = "CLEAN_CHOP";
  private mid = 6000.0;
  private anchor = 6000.0;
  private velocity = 0;
  private wavePhase = 0;
  private timerId: number | null = null;
  private onTick: TickCallback;
  private running = false;
  private tickCounter = 0;
  private excursionTicksLeft = 0;
  private excursionDir = 0;

  // Deterministic PRNG (Mulberry32) so initial 60 bars are consistently rich & chop-balanced
  private rngState = 0x55500a1f;

  constructor(onTick: TickCallback) {
    this.onTick = onTick;
  }

  private rand(): number {
    let t = (this.rngState += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  private randNormal(): number {
    const u1 = Math.max(1e-7, this.rand());
    const u2 = this.rand();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  }

  public setRegime(regime: SimRegime): void {
    this.regime = regime;
    if (regime === "CLEAN_CHOP") {
      this.anchor = this.mid;
      this.velocity = 0;
    } else if (regime === "UPTREND_DRIFT") {
      this.velocity = 0.08;
    } else if (regime === "TOXIC_SPIKE") {
      this.excursionDir = this.rand() > 0.5 ? 1 : -1;
      this.excursionTicksLeft = 45;
    }
  }

  public getRegime(): SimRegime {
    return this.regime;
  }

  /**
   * Generate 60 realistic historical 50-tick bars (= 3,000 ticks) ending right at `nowTs`
   * so chart, auto-trendlines, S/R, and all 4 Quant gates are live on frame 1.
   */
  public generateSeedTicks(barCount = 60, ticksPerBar = 50, nowTs = Date.now()): Tick[] {
    const totalTicks = barCount * ticksPerBar;
    const avgTickMs = 300; // ~3.3 ticks/sec -> ~15s per 50-tick bar
    let ts = nowTs - totalTicks * avgTickMs;

    this.mid = 6000.0;
    this.anchor = 6000.0;
    this.velocity = 0;
    this.wavePhase = 0.4;
    const out: Tick[] = [];

    for (let i = 0; i < totalTicks; i++) {
      // Multi-frequency choppy oscillation around 6000 creating repeatable fractal pivots & S/R clusters
      this.wavePhase += 0.023;
      const sineTarget =
        this.anchor +
        1.7 * Math.sin(this.wavePhase) +
        0.95 * Math.sin(this.wavePhase * 2.4 + 0.9) +
        0.4 * Math.cos(this.wavePhase * 0.7);

      const meanRevert = (sineTarget - this.mid) * 0.045;
      const microNoise = this.randNormal() * 0.21;
      this.velocity = this.velocity * 0.4 + meanRevert + microNoise * 0.22;
      this.mid += this.velocity + microNoise * 0.45;
      if (this.mid > 6003.8) this.mid -= 0.35;
      if (this.mid < 5996.2) this.mid += 0.35;

      const spread = 0.35;
      const roundedMid = Math.round(this.mid * 10) / 10;
      const bid = Math.round((roundedMid - spread / 2) * 100) / 100;
      const ask = Math.round((bid + spread) * 100) / 100;

      ts += Math.round(250 + this.rand() * 100);
      out.push({ ts, bid, ask });
    }

    // Finish the last 100 seed ticks centered near fair value with clean low-ER chop
    this.mid = Math.round(this.mid * 10) / 10;
    this.anchor = 6000.0;
    this.velocity = 0;
    return out;
  }

  public start(): void {
    if (this.running) return;
    this.running = true;
    this.scheduleNextTick();
  }

  public stop(): void {
    this.running = false;
    if (this.timerId !== null) {
      window.clearTimeout(this.timerId);
      this.timerId = null;
    }
  }

  private scheduleNextTick(): void {
    if (!this.running) return;
    let delayMs = 220 + this.rand() * 110; // ~3.5 - 4.5 ticks/sec normally
    if (this.regime === "TOXIC_SPIKE") {
      delayMs = 55 + this.rand() * 45; // 10 - 18 ticks/sec shock flow -> crushes bar duration
    } else if (this.regime === "WIDE_SPREAD") {
      delayMs = 260 + this.rand() * 130;
    }
    this.timerId = window.setTimeout(() => {
      if (!this.running) return;
      this.emitNextTick();
      this.scheduleNextTick();
    }, delayMs);
  }

  private emitNextTick(): void {
    this.tickCounter++;
    const now = Date.now();
    let spread = 0.35;

    if (this.regime === "CLEAN_CHOP") {
      // Gentle two-way Ornstein-Uhlenbeck oscillation that periodically pokes ±4.3 pts
      // (sweeping fractal micro S/R liquidity while staying under the 0.08% 30s impulse cap,
      // keeping ER < 0.16 and R² < 0.15) — then prints a crisp 2-3 tick exhaustion flip.
      this.wavePhase += 0.055;

      if (this.excursionTicksLeft <= 0 && this.tickCounter % 58 === 0) {
        this.excursionDir =
          this.mid > this.anchor + 0.5 ? -1 : this.mid < this.anchor - 0.5 ? 1 : (this.tickCounter % 116 === 0 ? 1 : -1);
        this.excursionTicksLeft = 28;
      }

      if (this.excursionTicksLeft > 0) {
        this.excursionTicksLeft--;
        if (this.excursionTicksLeft >= 4) {
          const target = this.anchor + this.excursionDir * 4.45;
          const pullToExt = (target - this.mid) * 0.17;
          const noise = this.randNormal() * 0.09;
          this.mid += pullToExt + noise;
        } else {
          // Compact 4-tick exhaustion flip right off the liquidity sweep
          this.mid -= this.excursionDir * 0.22;
        }
      } else if (Math.abs(this.mid - this.anchor) > 3.1) {
        const revDir = -Math.sign(this.mid - this.anchor);
        this.mid += revDir * (0.22 + this.rand() * 0.08);
      } else {
        const pull = (this.anchor - this.mid) * 0.06;
        const osc = Math.sin(this.wavePhase) * 0.08;
        const noise = this.randNormal() * 0.18;
        this.mid += pull + osc + noise;
      }

      spread = this.rand() > 0.85 ? 0.38 : 0.34;
    } else if (this.regime === "UPTREND_DRIFT") {
      // Realistic healthy institutional uptrend (steady climb + calm micro-pullbacks under 30s impulse cap)
      // Keeps ER ~0.28-0.55 and R² >= 0.45 so v2 routes to TREND_BULL (LONG pullbacks only, never SHORT!)
      this.wavePhase += 0.085;
      const baseDrift = 0.022;
      const wavePullback = Math.sin(this.wavePhase) * 0.13;
      const noise = this.randNormal() * 0.09;
      this.mid += baseDrift + wavePullback + noise;
      if (this.mid > this.anchor + 25) {
        this.anchor = this.mid - 8;
      }
      spread = 0.34;
    } else if (this.regime === "TOXIC_SPIKE") {
      // Shock liquidation / news breakout -> tick intensity > 3x normal & 30s impulse >> 0.08%
      // Keep spread near 0.42 pt so the veto specifically displays TOXIC_FLOW / IMPULSE_SPIKE
      if (this.excursionTicksLeft <= 0) {
        this.excursionDir = -this.excursionDir || 1;
        this.excursionTicksLeft = 40 + Math.floor(this.rand() * 25);
      }
      this.excursionTicksLeft--;
      const shock = this.excursionDir * (0.18 + this.rand() * 0.2);
      const noise = this.randNormal() * 0.18;
      this.mid += shock + noise;
      spread = 0.42;
    } else if (this.regime === "WIDE_SPREAD") {
      // Quiet chop with blown-out spread (0.75 - 1.25 pt => spreadTax 25% - 42% >> 15% cap)
      const pull = (this.anchor - this.mid) * 0.04;
      this.mid += pull + this.randNormal() * 0.22;
      spread = 0.78 + this.rand() * 0.47;
    }

    const roundedMid = Math.round(this.mid * 10) / 10;
    const roundedSpread = Math.round(spread * 100) / 100;
    const bid = Math.round((roundedMid - roundedSpread / 2) * 100) / 100;
    const ask = Math.round((bid + roundedSpread) * 100) / 100;

    this.onTick({ ts: now, bid, ask });
  }
}

export class DualModeDataFeed {
  public mode: FeedMode = "STANDALONE";
  private simulator: SeededUS500Simulator;
  private bridge: CTraderBridge | null = null;
  private callbacks: DataFeedCallbacks;
  private messageListener: ((ev: MessageEvent) => void) | null = null;

  constructor(callbacks: DataFeedCallbacks) {
    this.callbacks = callbacks;
    this.simulator = new SeededUS500Simulator(callbacks.onTick);
  }

  public initSeedHistory(bars = 60, ticksPerBar = 50): Tick[] {
    return this.simulator.generateSeedTicks(bars, ticksPerBar, Date.now());
  }

  public start(): void {
    const isCTrader = detectCTraderHost();
    if (isCTrader) {
      const ok = this.tryConnectCTrader();
      if (ok) {
        this.mode = "CTRADER_LIVE";
        this.callbacks.onModeChange?.("CTRADER_LIVE");
        this.callbacks.onNotice?.("cTrader WebView SDK detected — Live US500 feed initialized");
        return;
      }
    }
    this.mode = "STANDALONE";
    this.callbacks.onModeChange?.("STANDALONE");
    this.simulator.start();
  }

  public stop(): void {
    this.simulator.stop();
    if (this.messageListener) {
      window.removeEventListener("message", this.messageListener);
      this.messageListener = null;
    }
  }

  public setSimRegime(regime: SimRegime): void {
    this.simulator.setRegime(regime);
  }

  public getSimRegime(): SimRegime {
    return this.simulator.getRegime();
  }

  public getCTraderBridge(): CTraderBridge | null {
    return this.bridge;
  }

  private tryConnectCTrader(): boolean {
    try {
      const w = window as unknown as Record<string, unknown>;
      const sdk = (w.__CTRADER_SDK__ || w.cTrader || w.spotware) as CTraderBridge | undefined;
      if (sdk && typeof sdk.registerEvent === "function") {
        this.bridge = sdk;
        // Register event -> handleConfirmEvent handshake compatible with @spotware-web-team/sdk
        sdk.registerEvent(1, (payload: unknown) => {
          sdk.handleConfirmEvent?.(1, payload);
          const p = payload as Partial<CTraderAccountInfo> | undefined;
          if (p && typeof p.equity === "number") {
            this.callbacks.onAccountInfo?.({
              balance: p.balance ?? p.equity,
              equity: p.equity,
              margin: p.margin ?? 0,
              leverage: p.leverage ?? 200,
              accountId: p.accountId ?? "CTRADER",
              currency: p.currency ?? "USD",
              connected: true,
              todayDealsCount: p.todayDealsCount ?? 0,
            });
          }
        });
        sdk.registerEvent(2, (payload: unknown) => {
          sdk.handleConfirmEvent?.(2, payload);
          const q = payload as { bid?: number; ask?: number; timestamp?: number } | undefined;
          if (q && typeof q.bid === "number" && typeof q.ask === "number") {
            this.callbacks.onTick({
              ts: q.timestamp ?? Date.now(),
              bid: q.bid,
              ask: q.ask,
            });
          }
        });
        // Trigger initial subscriptions safely
        sdk.getAccountInformation?.().then((info) => {
          if (info && typeof info.equity === "number") {
            this.callbacks.onAccountInfo?.({
              balance: info.balance ?? info.equity,
              equity: info.equity,
              margin: info.margin ?? 0,
              leverage: info.leverage ?? 200,
              accountId: info.accountId ?? "CTRADER",
              currency: info.currency ?? "USD",
              connected: true,
              todayDealsCount: info.todayDealsCount ?? 0,
            });
          }
        }).catch(() => undefined);
        sdk.subscribeQuotes?.("US500", (q) => {
          this.callbacks.onTick({ ts: q.timestamp ?? Date.now(), bid: q.bid, ask: q.ask });
        });
        sdk.getDealList?.(Date.now() - 86400000, Date.now()).then((deals) => {
          if (Array.isArray(deals)) {
            this.callbacks.onNotice?.(`Synced ${deals.length} today cTrader deals`);
          }
        }).catch(() => undefined);
        return true;
      }

      // Also listen for postMessage quote events if embedded in an iframe WebView
      if (window.parent && window.parent !== window && window.location.search.includes("ctrader=1")) {
        this.messageListener = (ev: MessageEvent) => {
          const data = ev.data as { type?: string; bid?: number; ask?: number; timestamp?: number } | null;
          if (data && data.type === "US500_QUOTE" && typeof data.bid === "number" && typeof data.ask === "number") {
            this.callbacks.onTick({ ts: data.timestamp ?? Date.now(), bid: data.bid, ask: data.ask });
          }
        };
        window.addEventListener("message", this.messageListener);
        window.parent.postMessage({ type: "CTRADER_SUBSCRIBE", symbol: "US500" }, "*");
        return true;
      }
    } catch {
      // Never crash when cTrader SDK is absent
    }
    return false;
  }

  public async placeCTraderBracket(params: {
    side: "LONG" | "SHORT";
    lots: number;
    tp: number;
    sl: number;
  }): Promise<{ ok: boolean; orderId?: string; error?: string }> {
    if (this.mode !== "CTRADER_LIVE" || !this.bridge?.placeBracketOrder) {
      return { ok: false, error: "cTrader execution bridge unavailable in standalone mode." };
    }
    return this.bridge.placeBracketOrder({ symbol: "US500", ...params });
  }
}
