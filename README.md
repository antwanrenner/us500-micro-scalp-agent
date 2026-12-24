# US500 Micro-Scalp Agent (Adaptive v2)

Mobile-first OLED dark quantitative trading terminal and 2-layer AI micro-scalping agent engineered for two-way `0.05%` mean-reversion and with-trend pullback scalping on **US500** (`1:200` leverage, IC Markets cTrader).

Includes both:
1. **Web Terminal (React + TypeScript + Vite)** — Live 50-tick candlestick canvas chart, Adaptive v2 quant engine, seeded US500 stress-test simulator, Layer 2 AI Supervisor, 1:200 risk calculator, session/news blackouts, and ML-ready CSV/JSON trade journal.
2. **Cloud-Ready cTrader C# cBot** — [`ctrader-cbot/US500AdaptiveNoiseCatcher.cs`](ctrader-cbot/US500AdaptiveNoiseCatcher.cs) (`AccessRights.None`, cross-platform `cAlgo.API`) ready to backtest on real IC Markets US500 tick data and run 24/7 in free cTrader Cloud directly from **cTrader Mobile**.

---

## Architecture (Adaptive v2)

- **Tick-Clock Bars (`50 ticks/bar`)** instead of fixed 1-minute candles to normalize volatility and speed.
- **Toxic Stand-Down Shield**: Hard veto only on genuine danger (`SPREAD_TAX > 15%`, `TOXIC_FLOW` shock intensity, `IMPULSE_SPIKE > 0.08%`, `PARABOLIC_DRIFT ER > 0.65`, ET/CET session guardrails, USD news blackouts, 2-loss cooldown, and daily drawdown kill-switch).
- **3-Regime Adaptive Router** using Lo-MacKinlay Variance Ratio `VR(4)`, Kaufman `ER`, and 30-bar regression `R²`:
  - `CHOP` (`VR(4) < 0.96`, `ER <= 0.25`, `R² < 0.35`): Two-way mean-reversion fades around EWMA fair value.
  - `TREND_BULL` / `TREND_BEAR`: With-trend micro-pullbacks only (never counter-trend!).
  - `RANDOM_WALK`: Deeper stretch required, auto-capped to `HALF` sizing.
- **Execution Upgrades**:
  - Signed Order-Flow Imbalance (`OFI-20`) absorption flip + 15s post-signal cooldown.
  - Optional **Passive Limit-Offset Entry** (`0.15 pt` inside spread, `10s` TTL).
  - **90s Decay-Scratch Exit** (tightens TP to breakeven `+0.15 pt`).
  - **Thesis-Invalidation Early Kill** + `240s` hard Time-Stop.
- **Micro-Structure Engine**: 3-bar fractal auto-trendlines, rolling 30-bar linear regression channel, horizontal S/R clustering (`0.8 pt`), and 10-second liquidity sweep detection.

---

## Run the Web Terminal Locally

```bash
npm install
npm run dev
```

Build for production:

```bash
npm run build
```

Everything runs strictly client-side with zero external API keys required; all user preferences, risk settings, guardrails, news schedules, and trade history persist in `localStorage`.

---

## Project Structure

```
src/
  engine/
    quantAgent.ts         # Adaptive v2 3-Regime Noise Catcher engine
    structureEngine.ts    # Fractal auto-trendlines, reg channel, S/R & sweeps
    dataFeed.ts           # cTrader WebView SDK stub + seeded US500 simulator
    supervisorAgent.ts    # Layer 2 AI Supervisor + headline risk scanner
  components/
    TopHeader.tsx         # Traffic-light banner, BER/NYC clocks, regime pills
    TickChartCanvas.tsx   # HiDPI HTML5 Canvas 50-tick chart + overlays
    RadarTab.tsx          # Tab 1: Chart, 8-tile telemetry, signal/limit ticket
    AgentTab.tsx          # Tab 2: Supervisor chat, v2 toggles, decision feed
    RiskTab.tsx           # Tab 3: 1:200 sizing, margin & stop-out calculator
    SessionTab.tsx        # Tab 4: HMR/open blackouts, news, MAE/MFE ML journal
  utils/
    riskMath.ts           # Sizing, breakeven WR, MAE stats, DST timezone utils
    storage.ts            # localStorage persistence & ML CSV/JSON exporters
    audio.ts              # Zero-asset Web Audio API chimes
ctrader-cbot/
  US500AdaptiveNoiseCatcher.cs  # Cloud-ready IC Markets cTrader C# cBot
  README.md                     # Backtesting & cTrader Mobile Cloud setup guide
```

---

## cTrader Cloud & Mobile Setup

See [`ctrader-cbot/README.md`](ctrader-cbot/README.md) for step-by-step instructions to compile the C# cBot once on cTrader Desktop, backtest on real IC Markets tick data, and launch it in free **cTrader Cloud** from **cTrader Mobile**.

> **Risk Disclaimer:** This software is provided for research, simulation, and educational purposes only. No strategy can guarantee profit. Leveraged CFD micro-scalping carries high risk of loss; always validate with real-tick backtesting and demo forward-testing before risking live capital.
