# US500 Micro-Scalp Agent (Adaptive v2) — Complete Technical Summary

This document is a full, detailed reference of everything in the [`us500-micro-scalp-agent`](https://github.com/antwanrenner/us500-micro-scalp-agent) repository — both the **React/TypeScript/Vite web terminal** and the **cloud-ready IC Markets cTrader C# cBot**.

---

## 1. Purpose & Quantitative Foundation

The system is engineered specifically for high-frequency, short-duration **`0.05%` scalping on US500** (`~3.0 pts` at index price `6000`) with **`1:200` leverage** (modeled on IC Markets cTrader).

### Core Market-Microstructure Math
- **Why 50-Tick Bars (Tick-Clock), not 1-minute candles:** A quiet minute might print 20 ticks while a spike prints 200 ticks in 8 seconds. Fixed **50-tick bars** normalize market speed and stabilize rolling variance.
- **Barrier-Hit Probability vs. Spread Tax:** At `US500 = 6000`, `TP = 0.05%` (`3.0 pts`), `SL = 0.08%` (`4.8 pts`), and `0.4 pt` spread (targets around mid):
  - Net winning trade: `+2.6 pts` | Net losing trade: `-5.2 pts`.
  - Blind random-walk hit rate: `4.8 / (3.0 + 4.8) = 61.5%`.
  - Spread-adjusted breakeven win rate: `5.2 / (2.6 + 5.2) = 66.7%`.
  - Blind expected value per trade: `-0.40 pts` (`-1 × spread`).
- **Leverage & Stop-Out Risk (`1:200`):**
  - A `0.05%` win represents `+10.0%` return on used margin.
  - At 100% margin utilization, a sudden `0.25%` (`~15 pts`) adverse move eats `50%` of margin — hitting IC Markets' **50% margin level stop-out**.
- **2-Layered Architecture:**
  - **Layer 1 (Deterministic, millisecond):** Runs on every tick to build tick-bars, detect regimes, shield toxic flow, compute order-flow exhaustion, draw auto-trendlines, and manage entries/exits.
  - **Layer 2 (Asynchronous AI Supervisor):** Audits live telemetry, veto history, win-rate stats, and breaking macro headlines to output a global risk directive (`FULL_SIZE`, `HALF_SIZE`, or `PAUSE_TREND_RISK`) that actively modulates Layer 1.

---

## 2. Repository Map

| File | Lines | Role |
|---|---:|---|
| `src/engine/quantAgent.ts` | 770 | **Layer 1 Adaptive v2 Quant Engine** (`MicroScalpQuantAgent`) |
| `src/engine/structureEngine.ts` | 391 | Fractal pivots, auto-trendlines, 30-bar reg channel, S/R clusters & 10s liquidity sweeps |
| `src/engine/dataFeed.ts` | 390 | cTrader WebView SDK scaffold + deterministic seeded US500 simulator (4 stress regimes) |
| `src/engine/supervisorAgent.ts` | 271 | **Layer 2 AI Supervisor** (host Grok AI hook + quant fallback + headline risk scanner) |
| `src/types/terminal.ts` | 216 | Shared TypeScript interfaces for signals, positions, limits, logs, blackouts, risk & day state |
| `src/utils/riskMath.ts` | 393 | 1:200 sizing, margin, stop-out buffer, DST timezone conversions, blackouts, MAE/MFE stats |
| `src/utils/storage.ts` | 266 | Safe `localStorage` persistence & ML-ready CSV/JSON exporters (43 CSV columns) |
| `src/utils/audio.ts` | 59 | Zero-asset Web Audio API synthesizer for subtle trade/signal/armed chimes |
| `src/App.tsx` | 1088 | Root state orchestration, tick loop, limit order TTL, decay/invalidation exits, modals & nav |
| `src/components/TopHeader.tsx` | 150 | Sticky header: BER/NYC clocks, feed badge, traffic-light gate banner, simulator regime pills |
| `src/components/TickChartCanvas.tsx` | 496 | HiDPI HTML5 Canvas 50-tick candlestick chart with all live overlays & position/limit lines |
| `src/components/RadarTab.tsx` | 728 | Tab 1: Chart, overlay toggles, 8-tile telemetry grid, active signal/limit/position ticket |
| `src/components/AgentTab.tsx` | 592 | Tab 2: Supervisor directive/chat, headline scanner, v2 toggles/sliders, cTrader gate, log feed |
| `src/components/RiskTab.tsx` | 307 | Tab 3: Editable 1:200 US500 sizing, spread tax, margin & IC Markets 50% stop-out calculator |
| `src/components/SessionTab.tsx` | 538 | Tab 4: Auto-DST guardrails, USD news scheduler, scoreboard, MAE stats, expandable ML journal |
| `src/components/ConfirmModal.tsx` | 59 | Reusable safety modal for live cTrader arming and trading-day reset |
| `src/index.css` | 1045 | OLED dark design system (`#07090E` canvas, `#111622` cards, `#1E293B` borders, safe areas) |
| `ctrader-cbot/US500AdaptiveNoiseCatcher.cs` | 821 | Cloud-ready cross-platform C# cBot (`AccessRights.None`) mirroring v2 logic |
| `ctrader-cbot/README.md` | 39 | Setup, real-tick backtesting, and cTrader Mobile Cloud execution instructions |

*(Total codebase: ~8,813 lines across TypeScript/React, CSS, C#, and docs.)*

---

## 3. End-to-End Runtime Flow

```mermaid
flowchart TD
    A["Incoming Tick (ts, bid, ask)"] --> B["Seeded US500 Simulator or cTrader WebView"]
    B --> C["StructureEngine.analyze()"]
    C --> D["External Lock Check (Kill-Switch / Cooldown / Supervisor / Blackouts)"]
    D --> E["MicroScalpQuantAgent.onTick()"]
    E --> F["Gate 1: 50-Tick Bar + EWMA FV + Reg + VR(4) + OFI(20)"]
    F --> G{"Gate 2: Toxic Stand-Down Shield"}
    G -- "SPREAD_TAX / TOXIC_FLOW / IMPULSE / PARABOLIC / LOCK" --> H["RED: VETOED (Clear Armed)"]
    G -- "Pass" --> I{"Gate 3: 3-Regime Adaptive Router"}
    I --> J["CHOP (Two-Way Fade)"]
    I --> K["TREND_BULL / TREND_BEAR (With-Trend Pullback Only)"]
    I --> L["RANDOM_WALK (Deeper Stretch, HALF Cap)"]
    J & K & L --> M{"Gate 4: OFI Absorption Flip / 2-Tick Exhaustion + 15s Cooldown"}
    M -- "Score >= MinConfidence" --> N["MicroSignal (Entry, LimitEntry, TP, SL, Confidence, Tier)"]
    N --> O["Passive Limit (10s TTL) or Market Entry"]
    O --> P["Open Position Manager: TP / SL / 90s Decay Scratch / Invalidation Kill / 240s Time-Stop"]
    P --> Q["TradeRecord -> localStorage Journal -> ML CSV/JSON Export"]
```

---

## 4. Layer 1 — `MicroScalpQuantAgent` (Adaptive v2)

Located in `src/engine/quantAgent.ts`. Maintains up to `600` recent ticks and `150` completed 50-tick bars.

### Gate 1: Tick-Clock Aggregation & Quantitative Features
On each tick (`mid = (bid + ask) / 2`, `spread = max(0, ask - bid)`):
- Updates consecutive signed uptick/downtick counters.
- Aggregates ticks into a `TickBar` until `tickCount >= 50`.
- On bar close, updates:
  - **EWMA Fair Value & Variance** (`ewmaAlpha = 0.06`):
    - `fairValue = fairValue + a * (close - fairValue)`
    - `ewmaVar = (1 - a) * ewmaVar + a * diff^2`
  - **Median Bar Duration** across the last 30 bars.
  - **30-Bar Linear Regression**: `regSlope`, `regR2`, `regMidNow`, `regResidualStd`.
  - **Lo-MacKinlay Variance Ratio `VR(4)`** over last 40 bars (`q = 4`):
    - `VR(4) = Var(close[i] - close[i-4]) / (4 * Var(close[i] - close[i-1]))`, clamped to `[0.2, 2.8]`.
    - `< 0.88` = mean-reverting (anti-persistent), `~1.0` = random walk, `> 1.12` = persistent/trending.
- Live per-tick features:
  - `std = max(sqrt(ewmaVar), mid * 0.00015)`
  - `zScore = (mid - fairValue) / std`
  - `trendZ = (mid - regMidNow) / max(regResidualStd, mid * 0.00015)`
  - `distPct = (mid - fairValue) / fairValue`
  - `spreadTax = spread / (targetPct * mid)`
  - `efficiencyRatio` (Kaufman ER over last `100` ticks = `|netMove| / sum(|stepMove|)`)
  - `impulse30sPct = (mid - mid_30s_ago) / mid_30s_ago`
  - `intensityRatio = lastBarDurationMs / max(medianBarDurationMs, 1000)` (lower ratio = faster/shock tick flow)
  - **`ofi20` (Signed Order-Flow Imbalance over last 20 ticks):** `sum(Δmid) / sum(|Δmid|)` in `[-1, +1]`

Requires at least `15` completed bars before leaving `WARMING_UP` (satisfied immediately on frame 1 in standalone mode via 60 seeded bars).

### Gate 2: Toxic Stand-Down Shield (Hard Vetoes)
Any trigger clears armed state and returns `regime = "RED"`, `marketMode = "TOXIC"`, `status = "VETOED"`:
1. **`EXTERNAL_LOCK`**: Kill-switch, 2-loss cooldown, Supervisor `PAUSE_TREND_RISK`, or active session/news blackout.
2. **`SPREAD_TAX`**: `spreadTax > maxSpreadTax` (`0.15`, i.e., spread > `15%` of `0.05%` target = `0.45 pt` at `6000`).
3. **`TOXIC_FLOW`**: `intensityRatio < minIntensityRatio` (`0.35`, i.e., tick rate `> 2.86×` normal median speed).
4. **`IMPULSE_SPIKE`**: `|impulse30sPct| > maxImpulse30sPct` (`0.0008`, `0.08%` in 30 seconds).
5. **`PARABOLIC_DRIFT`**: `efficiencyRatio > maxParabolicER` (`0.65`) — vertical waterfall/melt-up breakout.

### Gate 3: 3-Regime Adaptive Router & Arming
Instead of blocking every trend like v1, v2 routes healthy trends into with-trend pullbacks:
- **`TREND_BULL`**: `enableTrendPullbacks && regSlope > 0.02 && (regR2 >= 0.35 || (ER >= 0.25 && VR(4) > 1.05))`.
  - **Only arms `LONG` (`TREND_PULLBACK`)**, never shorts.
  - Arms on a healthy dip (`trendZ` in `[-1.8, 0.45]`, OR retraced `>= 0.025%` off the recent 120-tick high while `trendZ` in `[-1.8, 1.8]`, OR `nearLower` structure). Measuring pullback from the 120-tick high solves regression-midline lag during accelerating uptrends.
- **`TREND_BEAR`**: Exact mirror (`regSlope < -0.02`). **Only arms `SHORT` (`TREND_PULLBACK`)**.
- **`CHOP`**: `ER <= 0.25 && regR2 < 0.35 && VR(4) < 0.96`.
  - Two-way `CHOP_FADE`: arms `SHORT` on `zScore >= minZScore` & `distPct >= effRawFloor`; mirrors for `LONG`.
- **`RANDOM_WALK`**: Transitional / `VR(4) >= 0.96` without strong trend.
  - Requires **`minZScore + 0.30σ`** deeper stretch and strictly **caps sizing tier at `HALF`**.
- **Adaptive raw distance floor:** `effRawFloor = max(clamp((std/mid)*1.4, 0.035%, 0.055%), minRawStretchPct)`.
- **Armed expiry / reset:** Expires after `22000 ms`, if market mode flips opposite the armed side, or if price resets back inside value (`|zScore| < 0.85` for chop, `|trendZ| < 0.35` for trend).

### Gate 4: Trigger, Cooldown, Confidence Scoring & Pricing
- Triggers when NOT inside the **15-second post-signal cooldown** (`signalCooldownMs = 15000`) and either:
  - **OFI Absorption Flip:** Climax `armedOfiExtreme <= -0.35` crossing back `>= +0.10` (`LONG`), or mirror for `SHORT`.
  - **Micro-Exhaustion Fallback:** `>= 2` consecutive counter-ticks off `armedExtreme` with `ofi20` aligned (`>= 0` for `LONG`, `<= 0` for `SHORT`).
- **Confidence Score (`0–100`):**
  - *If `CHOP_FADE`:* Z-stretch (up to `26`) + `VR(4)` anti-persistence bonus (`18` if `<0.85`, `12` if `<0.96`, `4` else) + low ER chop bonus (up to `18`) + flat `R²` bonus (up to `10`).
  - *If `TREND_PULLBACK`:* pullback depth (up to `24`) + trend fit `R²` (up to `24`) + clean ER (`16` if `<=0.55`, `9` else).
  - *Shared execution quality:* OFI flip strength (up to `14`, else `5`) + spread efficiency (up to `8`) + `nearStructure` (`+10`) + `sweptLiquidity` (`+8`).
- Fires a `MicroSignal` if `score >= minConfidence` (`62` default):
  - `entry`: Market fill price (`ask` for `LONG`, `bid` for `SHORT`).
  - `limitEntry`: Passive limit improved inside spread by `min(limitOffsetPts, max(0.05, spread * 0.5))` (default `0.15 pt`).
  - `tp` / `sl`: `±targetPct (0.05%)` and `∓stopPct (0.08%)` from entry.
  - `sizingTier`: `FULL` (`>= 75`, unless `RANDOM_WALK`), `HALF` (`58–74`), `SKIP` (`< 58`).

### Default `QuantConfig` Parameters
`ticksPerBar: 50`, `ewmaAlpha: 0.06`, `erWindowTicks: 100`, `regWindowBars: 30`, `maxEfficiencyRatio: 0.25`, `maxParabolicER: 0.65`, `maxRegR2: 0.35`, `minIntensityRatio: 0.35`, `maxImpulse30sPct: 0.0008`, `maxSpreadTax: 0.15`, `minZScore: 1.85`, `minTrendPullbackZ: 1.05`, `minRawStretchPct: 0.00045`, `enableTrendPullbacks: true`, `ofiWindowTicks: 20`, `ofiClimaxThreshold: 0.35`, `ofiTriggerThreshold: 0.10`, `exhaustionTicks: 2`, `armedExpiryMs: 22000`, `targetPct: 0.0005`, `stopPct: 0.0008`, `limitOffsetPts: 0.15`, `limitTtlSec: 10`, `decayScratchStartSec: 90`, `timeStopSec: 240`, `minConfidence: 62`.

---

## 5. Micro-Structure Engine (`src/engine/structureEngine.ts`)

Recomputes bar geometry only when a new 50-tick bar closes (fast per-tick proximity & sweep checks):
- **3-Bar Fractal Pivots:** Swing high/low requires strictly exceeding 3 bars left and 3 bars right.
- **Auto-Trendlines (Upper & Lower):** Connects the last 2–3 unviolated pivot highs/lows (close tolerance `0.25 pt`), falling back to last 2 pivots if broken, projected forward to `currentBarIndex`.
- **Rolling 30-Bar Linear Regression Channel:** Midline plus `±2σ` residual standard deviation rails.
- **Horizontal Micro S/R Clusters:** Groups swing highs/lows within **`0.8 pt`** that were tested **`2+` times**; returns the top 6 most significant levels scored by `touches * 2 - distance * 0.25`.
- **Proximity Flags (`nearUpper` / `nearLower`):** Within `max(0.8, mid * 0.00015)` of trendline, regression rail, or S/R cluster.
- **10-Second Liquidity Sweep Detector (`sweptHigh` / `sweptLow`):** Flags `true` if ticks in the last 10 seconds poked **`0.5–1.5 pts`** beyond a recent swing high/S/R level and reclaimed back inside (highlights swept S/R line amber on chart).

---

## 6. Dual-Mode Data Feed & Seeded Simulator (`src/engine/dataFeed.ts`)

### cTrader Live Detection (Safe Scaffold)
- Detects `window.cTrader`, `window.spotware`, `window.__CTRADER_SDK__`, iOS WKWebView `messageHandlers.ctrader`, or `?ctrader=1` query flag.
- Implements safe `registerEvent` → `handleConfirmEvent` handshake for `getAccountInformation`, `subscribeQuotes("US500")`, `getDealList`, and optional `placeBracketOrder` — plus iframe `postMessage` fallback (`US500_QUOTE`). Never throws if absent.
- *Important note:* Standalone browsers do not bundle `@spotware-web-team/sdk`; connecting live browser ticks directly requires either hosting inside a cTrader WebView or running a server-side cTrader Open API bridge.

### Seeded US500 Simulator (Immediate Mobile Testing)
- Uses deterministic Mulberry32 PRNG centered at `6000.0` with liquid `0.34–0.38 pt` base spread (`~3.5–4.5` ticks/sec).
- Pre-seeds **60 historical 50-tick bars (`3,000` ticks)** synchronously on load so charts, trendlines, S/R levels, and v2 gates are live on frame 1 (`GREEN: CHOP`, `VR(4) ≈ 0.32`).
- **4 Stress-Test Regimes:**
  1. `CLEAN_CHOP`: Two-way Ornstein-Uhlenbeck swings reaching `±4.45 pts` with compact 4-tick exhaustion flips → fires alternating `LONG` & `SHORT` `CHOP_FADE` signals.
  2. `UPTREND_DRIFT`: Steady upward climb (`+0.022/tick`) + calm sinusoidal pullbacks (`0.13` amp) under impulse cap → routes to `TREND_BULL` and fires with-trend `LONG` `TREND_PULLBACK` signals.
  3. `TOXIC_SPIKE`: High-frequency burst (`55–100 ms/tick`, ~4× normal intensity) and directional shock moves → vetoes via `TOXIC_FLOW` and `IMPULSE_SPIKE`.
  4. `WIDE_SPREAD`: Quiet chop with spread blown out to `0.78–1.25 pts` (`26–42%` spread tax) → vetoes via `SPREAD_TAX`.

---

## 7. Layer 2 — AI Supervisor Agent (`src/engine/supervisorAgent.ts`)

- **Directives:** `FULL_SIZE`, `HALF_SIZE`, or `PAUSE_TREND_RISK` (actively engages `EXTERNAL_LOCK` on Layer 1).
- **Risk Score (`0–100`):** Starts at `20` and adds risk points for active blackouts (`+70`), shock vetoes (`+55`), wide spread (`+40`), random walk (`+22`), trend mode (`+14`), high ER (`+15`), 2+ consecutive losses (`+35`), and WR falling `>8%` below breakeven (`+25`). `>=70` → `PAUSE_TREND_RISK`, `>=42` → `HALF_SIZE`, else `FULL_SIZE`.
- **Host AI Hook + Quant Fallback:** Checks `window.grokAI.ask(...)` if exposed by the hosting environment; otherwise uses an instant deterministic quantitative engine with zero API keys required.
- **Quick Audit Actions:** `Audit Live Regime` (prints `VR(4)`, `OFI(20)`, `ER`, `R²`, `Z`/`Trend Z`, spread tax, intensity), `Why Are Trades Blocked?` (veto code attribution), and `Review My Win Rate & Drift` (WR vs breakeven, profit factor, mode split, exit breakdown, winner MAE).
- **Headline Risk Scanner (`evaluateHeadlineRisk`):** Scans pasted headlines against `CRITICAL` (`FOMC`, `FED `, `POWELL`, `CPI`, `NFP`, `RATE DECISION`, `TARIFF`, `WAR`, `FLASH CRASH`, etc.), `HIGH` (`PPI`, `PCE`, `ISM`, `GDP`, `RETAIL SALES`, `VIX`, `YIELDS`, `RECESSION`, etc.), and `MEDIUM` keyword sets. `CRITICAL` or `HIGH` automatically triggers a **15-minute RED macro blackout** (`PAUSE_TREND_RISK`) and inserts it into the Session scheduler.

---

## 8. Execution & Trade Lifecycle (`src/App.tsx`)

- **External Lock Hierarchy:** (1) Daily drawdown kill-switch (`-2.0%` default) → (2) 2-consecutive-loss cooldown (`15m` default) → (3) AI Supervisor `PAUSE_TREND_RISK` → (4) Session guardrails / scheduled USD news / 15m headline blackout.
- **Passive Limit Entry (`passiveLimitEntry = true`):** Rests a `PendingLimitOrder` at `signal.limitEntry` for `10s` TTL (`limitsPlaced++`). Fills cleanly at `limitPrice` if price reaches it (`limitsFilled++`), or expires with zero chasing (`limitsExpired++`). Also offers manual `Fill Market Now` and `Cancel Order`.
- **Open Position Management (on every tick):**
  - Tracks live unrealized P&L (`pts` and `$`), `maxFavorablePts` (MFE), and `maxAdversePts` (MAE).
  - **90s Decay-Scratch Exit (`enableDecayScratch = true`):** At `elapsedSec >= 90s`, pulls TP to breakeven `+0.15 pt` (`entryPrice ± 0.15`) and marks line amber (`SCRATCH TP`).
  - **Thesis-Invalidation Early Kill (`enableInvalidationKill = true`):** After `4s`, exits `CHOP_FADE` immediately if `TOXIC_FLOW` + opposing `|impulse30s| > 0.05%` or opposing `PARABOLIC_DRIFT` occurs; exits `TREND_PULLBACK` immediately if market mode flips to the opposite trend.
  - **240s Hard Time-Stop:** Closes at market when `elapsedSec >= timeStopSec`.
- **Deduplicated Decision Feed:** Keeps up to `120` timestamped entries; consecutive identical vetoes within `10s` collapse with a counter (`×N`) to prevent spam.
- **Gated Live cTrader Execution:** Read-only by default. Only enabled in `CTRADER_LIVE` mode after confirming a safety warning modal, and still blocked whenever Gate 2 is `RED` or kill-switch is engaged.

---

## 9. Risk Math, Timezones, Persistence & ML Export

### `src/utils/riskMath.ts`
- **Position Sizing:**
  - `targetPts = price * targetPct`, `stopPts = price * stopPct`
  - `netWinPts = max(0.01, targetPts - spread)`, `netLossPts = max(0.01, stopPts + spread)`
  - `recommendedLots = max(0.1, round((equity * riskPerTradePct) / (netLossPts * multiplier) * 10) / 10)` (`0.1` lot step)
  - `breakevenWinRatePct = (netLossPts / (netWinPts + netLossPts)) * 100`
  - `marginRequiredUsd = recommendedLots * ((price * multiplier) / leverage)`
  - `adversePtsToStopOut = (equity - 0.5 * marginRequiredUsd) / (recommendedLots * multiplier)`
  - `maxMarginMoveToStopOutPct = (0.5 / leverage) * 100` (`0.25%` at `1:200`)
- **Auto-DST Timezone Conversion:** Uses `Intl.DateTimeFormat` for `America/New_York` and `Europe/Berlin` so guardrails automatically adapt between winter/summer DST mismatches:
  - **US Cash Open Shock:** Mon–Fri `09:25–09:45 ET`
  - **IC Markets Daily HMR:** Mon–Thu `16:30–18:15 ET` (`-30m` close to `+15m` reopen)
  - **IC Markets Weekend HMR:** Fri `15:00 ET` → Sun `18:30 ET`
  - **USD News Presets:** CPI, FOMC, NFP, PPI, ISM, Powell + custom Berlin `HH:mm` events (`±15m` blackout)
- **Daily Analytics (`computeDailyStats`):** Win rate, profit factor, net/gross P&L, Long/Short split, Chop/Trend split, Exit counts (`TP`, `DECAY_SCRATCH`, `INVALIDATION`, `SL`, `TIME_STOP`), avg hold time, **`avgWinnerMaePts`**, and **`p90WinnerMaePts`** (for empirical SL calibration).

### `src/utils/storage.ts`
- Persists strictly in client-side `localStorage` under keys `us500_msa_risk_v1`, `us500_msa_controls_v1`, `us500_msa_guardrails_v1`, `us500_msa_news_v1`, `us500_msa_day_v1`, and `us500_msa_overlays_v1`.
- **ML-Ready Exporters (LightGBM meta-labeling):**
  - `exportTradesAsCsv()`: Exports 43 columns including trade outcome, `signal_mode`, `entry_fill_type`, `pnl_pts`, `r_multiple`, `exit_reason`, `max_favorable_pts`, `max_adverse_pts`, `confidence`, full entry feature vector (`f_z_score`, `f_trend_z`, `f_variance_ratio`, `f_ofi_20`, `f_efficiency_ratio`, `f_reg_slope`, `f_reg_r2`, `f_intensity_ratio`, `f_impulse_30s_pct`, `f_spread_tax`, `f_market_mode`, `f_near_structure`, `f_swept_liquidity`), reasons, and binary target `label_win`.
  - `exportTradesAsJson()`: Exports structured JSON archive with instrument, schema version, and full trade objects.

### `src/utils/audio.ts`
- Zero-asset Web Audio API oscillator chimes for Armed (`523 Hz`), Signal Fire (triangle chord), Win (`587 → 880 Hz`), and Loss (`311 → 247 Hz`).

---

## 10. OLED Mobile-First Terminal UI (4 Tabs)

- Optimized for **`390–430px` iPhone Safari** (zero horizontal scroll, iOS safe-area insets, PWA manifest, inline SVG favicon) and expands cleanly to a 2-column institutional layout at `>= 900px` desktop widths.
- **Tab 1 — Radar:** HiDPI Canvas 50-tick candlestick chart (live bid/ask ribbon, tick-progress bar, EWMA ±2σ bands, 30-bar regression channel, fractal trendlines, S/R clusters + sweep highlights, resting limit line, Entry/TP/SL/Scratch lines), overlay chips, 8-tile telemetry grid (`Z/Trend Z`, `VR(4)`, `OFI 20t`, `ER`, `Reg R²`, `Tick Intensity`, `30s Impulse`, `Spread Tax`), dynamic ticket card (Open Position → Pending Limit → Active Signal → Armed Setup → Scanning/Stand-Down), and micro-structure summary.
- **Tab 2 — Agent:** Layer 2 Supervisor card + manual override buttons + chat + quick audits + Headline Risk Scanner + toggles (Paper Auto-Trader, Web Audio, Trend-Pullback Mode, Passive Limit, Decay-Scratch, Invalidation Kill) + sliders (Min Confidence, Chop Z, Trend Pullback Z, Parabolic ER) + cooldown/kill-switch inputs + cTrader Live arming switch + filterable decision feed.
- **Tab 3 — Risk:** Editable account equity, leverage, contract multiplier, daily scalp target, price/spread auto-sync or manual override, TP%, SL%, risk/trade% slider, Spread Tax warning banner (`>15%`), lot sizing (`0.1` step), breakeven WR, margin usage, and 50% stop-out buffer math.
- **Tab 4 — Session:** Auto-DST session guardrails, USD news quick scheduler, Daily Scoreboard (scalps vs target, WR vs BE, PF, P&L, Chop/Trend split, L/S split, exit attribution, passive limit fill rate, Winner MAE Avg/P90), ML CSV/JSON export buttons, day reset modal, and expandable trade journal.

---

## 11. Cloud-Ready IC Markets cTrader C# cBot (`ctrader-cbot/US500AdaptiveNoiseCatcher.cs`)

Pure cross-platform `cAlgo.API` robot with **`AccessRights = AccessRights.None`** (no Windows DLLs, no local file dialogs), designed to run in **free cTrader Cloud Linux hosting** and be started/stopped/monitored directly from **cTrader Mobile**:
- Mirrors the web app's full v2 pipeline: 50-tick bars, EWMA FV, 30-bar regression, `VR(4)`, `OFI(20)`, 3-bar fractal S/R & 10s sweeps, 3-regime router (`Chop`, `TrendBull`, `TrendBear`, `RandomWalk`, `Toxic`), 15s post-signal cooldown, passive `PlaceLimitOrder` with `LimitTtlSec` cancellation, `90s` Decay-Scratch `ModifyPosition`, Thesis-Invalidation `ClosePosition`, `240s` hard Time-Stop, Auto-DST ET/Berlin guardrails, comma-separated `CustomBerlinNewsTimes`, 2-loss cooldown, and daily drawdown kill-switch.
- Logs `ML_CSV_HEADER:` and `ML_CSV:` rows (`exit_utc,side,mode,fill,entry,gross_usd,net_usd,mae_pts,mfe_pts,hold_sec,reason`) on every closed trade for MAE/MFE optimization.
- **One key workflow note:** Compile once on cTrader Desktop (Windows/Mac) with Cloud Sync enabled under your cTID → backtest on **real IC Markets US500 tick data** → start/stop on **cTrader Mobile → My cTrader → Algo** (Demo: 1 concurrent cloud bot up to 7 days restartable; Live: up to 10 concurrent 24/7 cloud bots).

---

## 12. Current Verification Status & Honest Limitations

### Verified
- **Production build:** `npm run build` (`tsc -b && vite build`) passes cleanly with zero errors.
- **v2 4-Regime Stress Test (Node 22):**
  - `CLEAN_CHOP`: Fired alternating two-way `LONG`/`SHORT` `CHOP_FADE` signals (`63–79%`, passive limit `0.15 pt` inside spread, zero clustering due to 15s cooldown).
  - `UPTREND_DRIFT`: Switched into `TREND_BULL`, stopped shorting, and fired with-trend `LONG [TREND_PULLBACK]` entries (`66%`, `74%`).
  - `TOXIC_SPIKE`: `0` signals (vetoed by `TOXIC_FLOW` & `IMPULSE_SPIKE`).
  - `WIDE_SPREAD`: `0` signals (vetoed by `SPREAD_TAX`).
- **Browser UI verification:** Verified zero JS/console errors, HTTP 200, desktop (`1280×712`) and mobile (`390×844`) zero horizontal overflow across all 4 tabs.

### Honest Limitations (Before Using Real Money)
1. **No guaranteed profitability:** Positive expectancy depends heavily on real IC Markets US500 spread distribution, execution latency, and slippage. Validate over **100+ trades** on real-tick backtesting and demo forward-testing first.
2. **Web app is standalone/sim until bridged:** Live browser quotes/orders require either wiring the real `@spotware-web-team/sdk` inside a cTrader WebView plugin or building a small server-side **cTrader Open API** WebSocket bridge (never put API secrets in client-side JS).
3. **cBot C# compilation check:** The Linux VM does not have cTrader's `.NET` / `cAlgo.API` compiler installed, so compile `US500AdaptiveNoiseCatcher.cs` once inside cTrader Desktop Algo and verify IC Markets `US500` `PipSize` / `PipValue` / `VolumeInUnitsMin` in real-tick backtesting.
4. **AI Supervisor offline mode:** Without a host `window.grokAI` API, Tab 2 uses the deterministic quantitative fallback (fast and reliable, rule-based rather than LLM-generated prose).
5. **Recommended next steps:** Backtest the C# cBot on IC Markets server ticks (`Use Passive Limit Entry = true` vs `false`), measure P90 Winner MAE to calibrate `Stop Loss (%)`, forward-test on Demo in cTrader Mobile Cloud, and optionally train a LightGBM meta-labeling filter on the exported `ML_CSV` dataset.
