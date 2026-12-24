# US500 Adaptive Noise Catcher v2 — cTrader Cloud & Mobile Guide

This folder contains the exact **cross-platform C# cBot** port (`AccessRights.None`, no Windows DLLs) of our v2 Adaptive 3-Regime Noise Catcher — ready to backtest on **real IC Markets US500 tick data** and run **24/7 in free cTrader Cloud** directly from **cTrader Mobile** on your phone.

## Step-by-Step Setup (Takes ~3 Minutes)

1. **Build once on cTrader Desktop (Windows or Mac)**
   - Open cTrader Desktop logged into your **cTrader ID (cTID)** with **Cloud Sync** enabled.
   - Click the **Algo** tab → **New cBot** → choose **C#** → name it `US500AdaptiveNoiseCatcher`.
   - Replace the generated code with the contents of [US500AdaptiveNoiseCatcher.cs](US500AdaptiveNoiseCatcher.cs).
   - Click **Build** (Ctrl/Cmd + B). Confirm **0 errors**.

2. **Backtest on REAL IC Markets Tick Data FIRST (Crucial!)**
   - In cTrader Desktop Algo → **Backtesting** tab:
     - Symbol: `US500`
     - Timeframe: any (the bot builds its own **50-tick bars** from `OnTick()`)
     - Data mode: **Tick data from server (accurate)**
     - Spread: IC Markets live / realistic (`0.3–0.4 pt`)
   - Test with both `Use Passive Limit Entry = true` and `false` to compare fill rates vs. real-world slippage.
   - Copy the `ML_CSV:` lines from the **Log** tab into a spreadsheet to inspect **Winner MAE (90th percentile)**: if 90% of winners never pull back past `-0.06%`, tighten `Stop Loss (%)` from `0.08` → `0.06`.

3. **Launch on Your Phone via Free cTrader Cloud**
   - Open **cTrader Mobile** (same cTID) → **My cTrader → Algo**.
   - `US500AdaptiveNoiseCatcher` appears automatically via Cloud Sync.
   - Select your **IC Markets Demo** account first (1 free cloud instance, 7-day auto-stop/restart; Live allows up to 10 concurrent 24/7 cloud instances).
   - Set **Custom Berlin News HH:mm** for today's USD events (e.g., `14:30,20:00` for CPI/FOMC — bot blocks `±15m`).
   - Tap **Start** → your phone can now be locked/closed while the bot runs 24/7 in cTrader Cloud.

## Key Parameters Explained
| Parameter | Default | Purpose |
|---|---|---|
| `Use Passive Limit Entry` | `true` | Rests limit `0.15 pt` inside spread (`10s` TTL) to lower breakeven WR |
| `Enable Trend Pullbacks` | `true` | Buys dips in `TREND_BULL` / sells pops in `TREND_BEAR` instead of blocking |
| `Enable 90s Decay Scratch` | `true` | Tightens TP to `entry ± 0.15 pt` after 90s to exit stalled setups |
| `Enable Thesis Invalidation Kill` | `true` | Cuts chop fades early on opposing toxic flow or opposite regime flips |
| `Max Spread Tax (%)` | `15.0` | Blocks entries when spread eats >15% of the `0.05%` target |
| `Max Daily Drawdown (%)` | `2.0` | Hard daily kill-switch (auto-resets next Berlin day) |

> **Important Risk Warning:** Micro-scalping at 1:200 leverage is unforgiving to slippage and wide spreads. Never deploy live capital until the cBot proves positive net expectancy across **at least 100+ trades on real IC Markets tick backtesting AND live demo forward-testing**.
