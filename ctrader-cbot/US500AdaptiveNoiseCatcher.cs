// -----------------------------------------------------------------------------
// US500 Adaptive Noise Catcher v2 — Cloud-Ready cTrader Automate cBot (C#)
// -----------------------------------------------------------------------------
// Runs 24/7 in cTrader Cloud (manageable directly from cTrader Mobile!) or
// locally in cTrader Windows/Mac for real-tick backtesting on IC Markets US500.
//
// Core Architecture (Pure Cross-Platform cAlgo.API, AccessRights.None):
//  1) 50-Tick Bar Clock (normalizes market speed vs. 1-minute candles)
//  2) Toxic Stand-Down Shield (Spread Tax, Toxic Flow Intensity, 30s Impulse,
//     Parabolic ER, ET/CET Session Guardrails, News Windows, 2L Cooldown, DD Kill)
//  3) Adaptive 3-Regime Router:
//     - CHOP (VR(4) < 0.96, ER <= 0.25, R^2 < 0.35): Two-way EWMA fade
//     - TREND_BULL / TREND_BEAR (healthy slope + R^2 >= 0.35): With-trend pullbacks ONLY
//     - RANDOM_WALK: Deeper stretch required, auto-capped to HALF risk
//  4) Signed Order-Flow Imbalance (OFI-20) absorption flip + fractal S/R & sweeps
//  5) Execution Upgrades:
//     - Optional Passive Limit-Offset Entry inside spread (10s cancel TTL, no chase)
//     - 90s Decay-Scratch TP tightening (breakeven + scratch buffer)
//     - Thesis-Invalidation early kill on opposing toxic shock / regime flip
//     - 240s hard Time-Stop + ML-ready CSV rows printed to cBot Log
// -----------------------------------------------------------------------------

using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using cAlgo.API;

namespace cAlgo.Robots
{
    [Robot(TimeZone = TimeZones.UTC, AccessRights = AccessRights.None)]
    public class US500AdaptiveNoiseCatcher : Robot
    {
        // --- Risk & Execution ---
        [Parameter("Risk per Trade (%)", DefaultValue = 0.50, MinValue = 0.05, MaxValue = 2.0, Group = "Risk & Sizing")]
        public double RiskPerTradePct { get; set; }

        [Parameter("Target (%)", DefaultValue = 0.05, MinValue = 0.01, MaxValue = 1.0, Group = "Risk & Sizing")]
        public double TargetPct { get; set; }

        [Parameter("Stop Loss (%)", DefaultValue = 0.08, MinValue = 0.02, MaxValue = 2.0, Group = "Risk & Sizing")]
        public double StopPct { get; set; }

        [Parameter("Max Daily Drawdown (%)", DefaultValue = 2.0, MinValue = 0.5, MaxValue = 10.0, Group = "Risk & Sizing")]
        public double DailyDrawdownKillPct { get; set; }

        [Parameter("Cooldown After N Losses", DefaultValue = 2, MinValue = 1, MaxValue = 10, Group = "Risk & Sizing")]
        public int AutoCooldownLosses { get; set; }

        [Parameter("Cooldown Minutes", DefaultValue = 15, MinValue = 1, MaxValue = 120, Group = "Risk & Sizing")]
        public int AutoCooldownMinutes { get; set; }

        // --- Execution Upgrades (v2) ---
        [Parameter("Use Passive Limit Entry", DefaultValue = true, Group = "Execution v2")]
        public bool UsePassiveLimitEntry { get; set; }

        [Parameter("Limit Offset (pts)", DefaultValue = 0.15, MinValue = 0.0, MaxValue = 1.0, Group = "Execution v2")]
        public double LimitOffsetPts { get; set; }

        [Parameter("Limit TTL (sec)", DefaultValue = 10, MinValue = 2, MaxValue = 60, Group = "Execution v2")]
        public int LimitTtlSec { get; set; }

        [Parameter("Enable 90s Decay Scratch", DefaultValue = true, Group = "Execution v2")]
        public bool EnableDecayScratch { get; set; }

        [Parameter("Decay Scratch Start (sec)", DefaultValue = 90, MinValue = 20, MaxValue = 240, Group = "Execution v2")]
        public int DecayScratchStartSec { get; set; }

        [Parameter("Scratch TP Buffer (pts)", DefaultValue = 0.15, MinValue = 0.0, MaxValue = 1.0, Group = "Execution v2")]
        public double ScratchBufferPts { get; set; }

        [Parameter("Enable Thesis Invalidation Kill", DefaultValue = true, Group = "Execution v2")]
        public bool EnableInvalidationKill { get; set; }

        [Parameter("Hard Time-Stop (sec)", DefaultValue = 240, MinValue = 30, MaxValue = 900, Group = "Execution v2")]
        public int TimeStopSec { get; set; }

        // --- Adaptive 3-Regime Engine ---
        [Parameter("Ticks Per Bar", DefaultValue = 50, MinValue = 10, MaxValue = 200, Group = "Quant Engine v2")]
        public int TicksPerBar { get; set; }

        [Parameter("EWMA Alpha", DefaultValue = 0.06, MinValue = 0.01, MaxValue = 0.30, Group = "Quant Engine v2")]
        public double EwmaAlpha { get; set; }

        [Parameter("Enable Trend Pullbacks", DefaultValue = true, Group = "Quant Engine v2")]
        public bool EnableTrendPullbacks { get; set; }

        [Parameter("Max Chop ER", DefaultValue = 0.25, MinValue = 0.10, MaxValue = 0.50, Group = "Quant Engine v2")]
        public double MaxChopER { get; set; }

        [Parameter("Max Parabolic ER (Hard Veto)", DefaultValue = 0.65, MinValue = 0.35, MaxValue = 0.95, Group = "Quant Engine v2")]
        public double MaxParabolicER { get; set; }

        [Parameter("Reg R2 Trend Threshold", DefaultValue = 0.35, MinValue = 0.15, MaxValue = 0.85, Group = "Quant Engine v2")]
        public double RegR2Threshold { get; set; }

        [Parameter("Min Intensity Ratio", DefaultValue = 0.35, MinValue = 0.10, MaxValue = 0.80, Group = "Quant Engine v2")]
        public double MinIntensityRatio { get; set; }

        [Parameter("Max 30s Impulse (%)", DefaultValue = 0.08, MinValue = 0.02, MaxValue = 0.50, Group = "Quant Engine v2")]
        public double MaxImpulse30sPct { get; set; }

        [Parameter("Max Spread Tax (%)", DefaultValue = 15.0, MinValue = 5.0, MaxValue = 40.0, Group = "Quant Engine v2")]
        public double MaxSpreadTaxPct { get; set; }

        [Parameter("Chop Min Z-Score", DefaultValue = 1.85, MinValue = 1.2, MaxValue = 3.5, Group = "Quant Engine v2")]
        public double MinChopZ { get; set; }

        [Parameter("Trend Pullback Min Z", DefaultValue = 1.05, MinValue = 0.5, MaxValue = 2.5, Group = "Quant Engine v2")]
        public double MinTrendPullbackZ { get; set; }

        [Parameter("Min Raw Stretch (%)", DefaultValue = 0.045, MinValue = 0.01, MaxValue = 0.20, Group = "Quant Engine v2")]
        public double MinRawStretchPct { get; set; }

        [Parameter("OFI Climax Threshold", DefaultValue = 0.35, MinValue = 0.10, MaxValue = 0.80, Group = "Quant Engine v2")]
        public double OfiClimaxThreshold { get; set; }

        [Parameter("OFI Trigger Threshold", DefaultValue = 0.10, MinValue = 0.0, MaxValue = 0.50, Group = "Quant Engine v2")]
        public double OfiTriggerThreshold { get; set; }

        [Parameter("Min Confidence (0-100)", DefaultValue = 62, MinValue = 40, MaxValue = 95, Group = "Quant Engine v2")]
        public int MinConfidence { get; set; }

        // --- Session Guardrails ---
        [Parameter("Block US Cash Open (09:25-09:45 ET)", DefaultValue = true, Group = "Session Guardrails")]
        public bool BlockUsCashOpen { get; set; }

        [Parameter("Block Daily HMR (16:30-18:15 ET)", DefaultValue = true, Group = "Session Guardrails")]
        public bool BlockDailyHmr { get; set; }

        [Parameter("Block Weekend HMR", DefaultValue = true, Group = "Session Guardrails")]
        public bool BlockWeekendHmr { get; set; }

        [Parameter("Custom Berlin News HH:mm (comma-sep)", DefaultValue = "", Group = "Session Guardrails")]
        public string CustomBerlinNewsTimes { get; set; }

        [Parameter("News Buffer (± min)", DefaultValue = 15, MinValue = 5, MaxValue = 60, Group = "Session Guardrails")]
        public int NewsBufferMinutes { get; set; }

        [Parameter("Bot Label", DefaultValue = "US500_ANC_V2", Group = "Session Guardrails")]
        public string BotLabel { get; set; }

        // --- Internal Structs ---
        private struct TickSample { public long Ms; public double Bid; public double Ask; public double Mid; }
        private sealed class TickBar
        {
            public int Index;
            public double Open, High, Low, Close;
            public long StartMs, EndMs, DurationMs;
            public int TickCount;
        }
        private enum MarketMode { Chop, TrendBull, TrendBear, RandomWalk, Toxic }
        private enum SignalMode { ChopFade, TrendPullback }

        // --- State ---
        private readonly List<TickSample> _ticks = new List<TickSample>(640);
        private readonly List<TickBar> _bars = new List<TickBar>(180);
        private TickBar _currentBar;
        private int _barCounter;

        private double _fairValue;
        private double _ewmaVar;
        private double _lastMid;
        private int _consecUp;
        private int _consecDown;

        private TradeType? _armedSide;
        private SignalMode _armedMode = SignalMode.ChopFade;
        private double _armedExtreme;
        private double _armedOfiExtreme;
        private long _armedAtMs;
        private long _lastSignalMs;
        private const long SignalCooldownMs = 15000;

        private double _regSlope;
        private double _regR2;
        private double _regMidNow;
        private double _regResidualStd = 0.8;
        private double _varianceRatio = 1.0;
        private long _medianBarDurMs = 15000;
        private long _lastBarDurMs = 15000;

        // Tracked active trade meta
        private string _activeTradeMode = "CHOP_FADE";
        private string _activeFillType = "MARKET";
        private bool _decayApplied;
        private double _activeMaePts;
        private double _activeMfePts;
        private DateTime _pendingLimitPlacedUtc;
        private double _pendingLimitPrice;

        // Daily risk & cooldown
        private string _dayKeyBerlin = "";
        private double _dayStartEquity;
        private int _consecutiveLosses;
        private DateTime _cooldownUntilUtc = DateTime.MinValue;
        private bool _killSwitchHit;

        private TimeZoneInfo _tzNy;
        private TimeZoneInfo _tzBerlin;

        protected override void OnStart()
        {
            _tzNy = ResolveTimeZone("America/New_York", "Eastern Standard Time");
            _tzBerlin = ResolveTimeZone("Europe/Berlin", "W. Europe Standard Time");

            _dayKeyBerlin = GetBerlinDayKey(Server.TimeInUtc);
            _dayStartEquity = Account.Equity;

            Positions.Closed += OnPositionClosed;
            PendingOrders.Filled += OnPendingOrderFilled;

            Print("ML_CSV_HEADER: exit_utc,side,mode,fill,entry,gross_usd,net_usd,mae_pts,mfe_pts,hold_sec,reason");
            Print($"[{BotLabel}] Started on {SymbolName} | Equity={Account.Equity:F2} | Limit={UsePassiveLimitEntry} | TrendPB={EnableTrendPullbacks}");
        }

        protected override void OnStop()
        {
            Positions.Closed -= OnPositionClosed;
            PendingOrders.Filled -= OnPendingOrderFilled;
            CancelExpiredLimits(force: true);
        }

        protected override void OnTick()
        {
            var nowUtc = Server.TimeInUtc;
            long nowMs = new DateTimeOffset(nowUtc).ToUnixTimeMilliseconds();
            double bid = Symbol.Bid;
            double ask = Symbol.Ask;
            double mid = (bid + ask) * 0.5;
            double spread = Math.Max(0.0, ask - bid);

            CheckDailyReset(nowUtc);

            _ticks.Add(new TickSample { Ms = nowMs, Bid = bid, Ask = ask, Mid = mid });
            if (_ticks.Count > 600) _ticks.RemoveAt(0);

            if (_lastMid > 0)
            {
                if (mid > _lastMid) { _consecUp++; _consecDown = 0; }
                else if (mid < _lastMid) { _consecDown++; _consecUp = 0; }
            }
            _lastMid = mid;

            // 1) Aggregate 50-tick bar
            UpdateTickBar(nowMs, mid);

            // Compute live features
            double std = Math.Max(Math.Sqrt(_ewmaVar), mid * 0.00015);
            double zScore = _fairValue > 0 ? (mid - _fairValue) / std : 0;
            double regMid = _regMidNow > 0 ? _regMidNow : _fairValue;
            double regStd = Math.Max(_regResidualStd, mid * 0.00015);
            double trendZ = (mid - regMid) / regStd;
            double distPct = _fairValue > 0 ? (mid - _fairValue) / _fairValue : 0;
            double targetPts = (TargetPct / 100.0) * mid;
            double spreadTaxPct = targetPts > 0 ? (spread / targetPts) * 100.0 : 100.0;
            double er = ComputeEfficiencyRatio(100);
            double imp30sPct = ComputeImpulse30sPct(nowMs, mid);
            double intensityRatio = (double)_lastBarDurMs / Math.Max(_medianBarDurMs, 1000.0);
            double ofi20 = ComputeOfi(20);

            // Manage existing pending limits & open position FIRST
            CancelExpiredLimits(force: false);
            var openPos = Positions.Find(BotLabel, SymbolName);
            bool toxicFlow = intensityRatio < MinIntensityRatio;
            bool parabolic = er > MaxParabolicER;
            MarketMode mode = ClassifyRegime(er, toxicFlow, spreadTaxPct, imp30sPct, parabolic, nowUtc);

            if (openPos != null)
            {
                ManageOpenPosition(openPos, mid, bid, ask, mode, toxicFlow, parabolic, imp30sPct, nowUtc);
                return;
            }

            // Skip if resting limit order already active
            if (PendingOrders.Any(o => o.Label == BotLabel && o.SymbolName == SymbolName))
                return;

            // Require minimum bar warmup
            if (_bars.Count < 15) return;

            // 2) Hard Toxic Stand-Down check
            if (mode == MarketMode.Toxic)
            {
                ClearArmed();
                return;
            }

            // 3) Structure check (3-bar fractal pivots + S/R + 10s sweep)
            GetStructureContext(mid, nowMs, out bool nearUpper, out bool nearLower, out bool sweptHigh, out bool sweptLow);

            // Expire stale armed setups
            if (_armedSide.HasValue)
            {
                bool expired = nowMs - _armedAtMs > 22000;
                bool flip = (mode == MarketMode.TrendBull && _armedSide == TradeType.Sell)
                         || (mode == MarketMode.TrendBear && _armedSide == TradeType.Buy);
                bool reset = _armedMode == SignalMode.ChopFade ? Math.Abs(zScore) < 0.85 : Math.Abs(trendZ) < 0.35;
                if (expired || flip || reset) ClearArmed();
            }

            // Adaptive raw stretch floor
            double barVolFloorPct = Math.Min(0.055, Math.Max(0.035, (std / mid) * 140.0));
            double effRawFloorPct = Math.Max(barVolFloorPct, MinRawStretchPct);

            // Arm logic by 3-regime mode
            if (mode == MarketMode.Chop || mode == MarketMode.RandomWalk)
            {
                double reqZ = mode == MarketMode.RandomWalk ? MinChopZ + 0.30 : MinChopZ;
                if (zScore >= reqZ && distPct * 100.0 >= effRawFloorPct)
                    ArmOrUpdate(TradeType.Sell, SignalMode.ChopFade, mid, ofi20, nowMs);
                else if (zScore <= -reqZ && distPct * 100.0 <= -effRawFloorPct)
                    ArmOrUpdate(TradeType.Buy, SignalMode.ChopFade, mid, ofi20, nowMs);
            }
            else if (mode == MarketMode.TrendBull)
            {
                int start = Math.Max(0, _ticks.Count - 120);
                double recentHigh = mid;
                for (int i = start; i < _ticks.Count; i++) if (_ticks[i].Mid > recentHigh) recentHigh = _ticks[i].Mid;
                double pbPct = (recentHigh - mid) / recentHigh;
                bool healthyDip = (trendZ <= 0.45 && trendZ >= -1.8)
                               || (pbPct >= 0.00025 && trendZ <= 1.8 && trendZ >= -1.8)
                               || nearLower;
                if (healthyDip)
                    ArmOrUpdate(TradeType.Buy, SignalMode.TrendPullback, mid, ofi20, nowMs);
            }
            else if (mode == MarketMode.TrendBear)
            {
                int start = Math.Max(0, _ticks.Count - 120);
                double recentLow = mid;
                for (int i = start; i < _ticks.Count; i++) if (_ticks[i].Mid < recentLow) recentLow = _ticks[i].Mid;
                double bncPct = (mid - recentLow) / recentLow;
                bool healthyBounce = (trendZ >= -0.45 && trendZ <= 1.8)
                                  || (bncPct >= 0.00025 && trendZ >= -1.8 && trendZ <= 1.8)
                                  || nearUpper;
                if (healthyBounce)
                    ArmOrUpdate(TradeType.Sell, SignalMode.TrendPullback, mid, ofi20, nowMs);
            }

            if (_armedSide == TradeType.Buy) _armedOfiExtreme = Math.Min(_armedOfiExtreme, ofi20);
            if (_armedSide == TradeType.Sell) _armedOfiExtreme = Math.Max(_armedOfiExtreme, ofi20);

            // 4) OFI Absorption Flip / Exhaustion Trigger
            bool longOfi = _armedSide == TradeType.Buy && _armedOfiExtreme <= -OfiClimaxThreshold && ofi20 >= OfiTriggerThreshold;
            bool shortOfi = _armedSide == TradeType.Sell && _armedOfiExtreme >= OfiClimaxThreshold && ofi20 <= -OfiTriggerThreshold;
            bool longExh = _armedSide == TradeType.Buy && _consecUp >= 2 && mid > _armedExtreme && ofi20 >= 0;
            bool shortExh = _armedSide == TradeType.Sell && _consecDown >= 2 && mid < _armedExtreme && ofi20 <= 0;

            if (nowMs - _lastSignalMs < SignalCooldownMs) return;
            if (!(longOfi || shortOfi || longExh || shortExh)) return;

            var side = (longOfi || longExh) ? TradeType.Buy : TradeType.Sell;
            var sigMode = _armedMode;
            bool usedOfi = longOfi || shortOfi;
            double ofiSwing = Math.Abs(ofi20 - _armedOfiExtreme);
            bool nearStruct = side == TradeType.Sell ? nearUpper : nearLower;
            bool swept = side == TradeType.Sell ? sweptHigh : sweptLow;
            double zAbs = sigMode == SignalMode.ChopFade ? Math.Abs(zScore) : Math.Abs(trendZ);

            double score = ScoreSetup(sigMode, mode, zAbs, er, _regR2, _varianceRatio, spreadTaxPct, ofiSwing, usedOfi, nearStruct, swept);
            ClearArmed();

            if (score < MinConfidence) return;
            _lastSignalMs = nowMs;

            // Sizing: Random-Walk or mid-confidence caps at HALF risk
            double riskMult = (mode == MarketMode.RandomWalk || score < 75) ? 0.5 : 1.0;
            double entryRef = side == TradeType.Buy ? ask : bid;
            double slPts = entryRef * (StopPct / 100.0);
            double tpPts = entryRef * (TargetPct / 100.0);
            double volumeUnits = ComputeVolumeUnits(slPts + spread, riskMult);
            if (volumeUnits <= 0) return;

            double slPips = slPts / Symbol.PipSize;
            double tpPips = tpPts / Symbol.PipSize;

            _activeTradeMode = sigMode == SignalMode.TrendPullback ? "TREND_PULLBACK" : "CHOP_FADE";
            _decayApplied = false;
            _activeMaePts = 0;
            _activeMfePts = 0;

            if (UsePassiveLimitEntry)
            {
                double offset = Math.Min(LimitOffsetPts, Math.Max(0.05, spread * 0.5));
                double limitPrice = side == TradeType.Buy ? entryRef - offset : entryRef + offset;
                limitPrice = Math.Round(limitPrice, Symbol.Digits);
                var expiry = nowUtc.AddSeconds(LimitTtlSec);

                _activeFillType = "LIMIT";
                _pendingLimitPlacedUtc = nowUtc;
                _pendingLimitPrice = limitPrice;

                var res = PlaceLimitOrder(side, SymbolName, volumeUnits, limitPrice, BotLabel, slPips, tpPips, expiry);
                if (res.IsSuccessful)
                    Print($"[LIMIT] {side} {limitPrice:F2} ({_activeTradeMode}) Conf={score:F0} VR={_varianceRatio:F2} OFI={ofi20:F2}");
            }
            else
            {
                _activeFillType = "MARKET";
                var res = ExecuteMarketOrder(side, SymbolName, volumeUnits, BotLabel, slPips, tpPips);
                if (res.IsSuccessful)
                    Print($"[MKT] {side} {res.Position.EntryPrice:F2} ({_activeTradeMode}) Conf={score:F0} VR={_varianceRatio:F2} OFI={ofi20:F2}");
            }
        }

        private void ManageOpenPosition(
            Position pos,
            double mid,
            double bid,
            double ask,
            MarketMode mode,
            bool toxicFlow,
            bool parabolic,
            double imp30sPct,
            DateTime nowUtc)
        {
            double exitPx = pos.TradeType == TradeType.Buy ? bid : ask;
            double pnlPts = pos.TradeType == TradeType.Buy ? exitPx - pos.EntryPrice : pos.EntryPrice - exitPx;
            if (pnlPts > _activeMfePts) _activeMfePts = pnlPts;
            if (pnlPts < 0 && Math.Abs(pnlPts) > _activeMaePts) _activeMaePts = Math.Abs(pnlPts);

            double elapsedSec = (nowUtc - pos.EntryTime).TotalSeconds;

            // 1) Hard Time-Stop
            if (elapsedSec >= TimeStopSec)
            {
                Print($"[TIME_STOP] Closing {pos.TradeType} after {elapsedSec:F0}s (PnL={pnlPts:F2}pt)");
                ClosePosition(pos);
                return;
            }

            // 2) Thesis-Invalidation Early Kill
            if (EnableInvalidationKill && elapsedSec >= 4)
            {
                bool kill = false;
                if (_activeTradeMode == "CHOP_FADE")
                {
                    bool shockAgainst = toxicFlow &&
                        ((pos.TradeType == TradeType.Buy && imp30sPct < -0.05) ||
                         (pos.TradeType == TradeType.Sell && imp30sPct > 0.05));
                    bool paraAgainst = parabolic &&
                        ((pos.TradeType == TradeType.Buy && _regSlope < 0) ||
                         (pos.TradeType == TradeType.Sell && _regSlope > 0));
                    kill = shockAgainst || paraAgainst;
                }
                else
                {
                    kill = (pos.TradeType == TradeType.Buy && mode == MarketMode.TrendBear)
                        || (pos.TradeType == TradeType.Sell && mode == MarketMode.TrendBull);
                }

                if (kill)
                {
                    Print($"[INVALIDATION] Early kill {pos.TradeType} ({_activeTradeMode}) imp30s={imp30sPct:F3}%");
                    ClosePosition(pos);
                    return;
                }
            }

            // 3) 90s Decay-Scratch TP Tightening
            if (EnableDecayScratch && !_decayApplied && elapsedSec >= DecayScratchStartSec)
            {
                double scratchTp = pos.TradeType == TradeType.Buy
                    ? Math.Round(pos.EntryPrice + ScratchBufferPts, Symbol.Digits)
                    : Math.Round(pos.EntryPrice - ScratchBufferPts, Symbol.Digits);
                ModifyPosition(pos, pos.StopLoss, scratchTp);
                _decayApplied = true;
                Print($"[DECAY_SCRATCH] Pulled {pos.TradeType} TP -> {scratchTp:F2}");
            }
        }

        private MarketMode ClassifyRegime(double er, bool toxicFlow, double spreadTaxPct, double imp30sPct, bool parabolic, DateTime nowUtc)
        {
            if (IsExternallyLocked(nowUtc)) return MarketMode.Toxic;
            if (spreadTaxPct > MaxSpreadTaxPct) return MarketMode.Toxic;
            if (toxicFlow) return MarketMode.Toxic;
            if (Math.Abs(imp30sPct) > MaxImpulse30sPct) return MarketMode.Toxic;
            if (parabolic) return MarketMode.Toxic;

            bool trendUp = EnableTrendPullbacks && _regSlope > 0.02 && (_regR2 >= RegR2Threshold || (er >= MaxChopER && _varianceRatio > 1.05));
            bool trendDn = EnableTrendPullbacks && _regSlope < -0.02 && (_regR2 >= RegR2Threshold || (er >= MaxChopER && _varianceRatio > 1.05));

            if (trendUp) return MarketMode.TrendBull;
            if (trendDn) return MarketMode.TrendBear;
            if (er > MaxChopER && !EnableTrendPullbacks) return MarketMode.Toxic;
            if (er <= MaxChopER && _regR2 < RegR2Threshold && _varianceRatio < 0.96) return MarketMode.Chop;
            return MarketMode.RandomWalk;
        }

        private bool IsExternallyLocked(DateTime nowUtc)
        {
            if (_killSwitchHit) return true;
            if (nowUtc < _cooldownUntilUtc) return true;

            var ny = TimeZoneInfo.ConvertTimeFromUtc(nowUtc, _tzNy);
            int nyMin = ny.Hour * 60 + ny.Minute;
            var dow = ny.DayOfWeek;

            if (BlockUsCashOpen && dow >= DayOfWeek.Monday && dow <= DayOfWeek.Friday)
            {
                if (nyMin >= 9 * 60 + 25 && nyMin < 9 * 60 + 45) return true;
            }
            if (BlockDailyHmr && dow >= DayOfWeek.Monday && dow <= DayOfWeek.Thursday)
            {
                if (nyMin >= 16 * 60 + 30 && nyMin < 18 * 60 + 15) return true;
            }
            if (BlockWeekendHmr)
            {
                if ((dow == DayOfWeek.Friday && nyMin >= 15 * 60) || dow == DayOfWeek.Saturday || (dow == DayOfWeek.Sunday && nyMin < 18 * 60 + 30))
                    return true;
            }

            if (!string.IsNullOrWhiteSpace(CustomBerlinNewsTimes))
            {
                var ber = TimeZoneInfo.ConvertTimeFromUtc(nowUtc, _tzBerlin);
                int berMin = ber.Hour * 60 + ber.Minute;
                foreach (var raw in CustomBerlinNewsTimes.Split(','))
                {
                    if (TimeSpan.TryParseExact(raw.Trim(), @"hh\:mm", CultureInfo.InvariantCulture, out var ts))
                    {
                        int evMin = (int)ts.TotalMinutes;
                        if (Math.Abs(berMin - evMin) <= NewsBufferMinutes) return true;
                    }
                }
            }
            return false;
        }

        private void CheckDailyReset(DateTime nowUtc)
        {
            string key = GetBerlinDayKey(nowUtc);
            if (key != _dayKeyBerlin)
            {
                _dayKeyBerlin = key;
                _dayStartEquity = Account.Equity;
                _consecutiveLosses = 0;
                _killSwitchHit = false;
                _cooldownUntilUtc = DateTime.MinValue;
                Print($"[NEW_DAY] {key} baseline equity={_dayStartEquity:F2}");
            }
        }

        private void OnPendingOrderFilled(PendingOrderFilledEventArgs args)
        {
            if (args.PendingOrder.Label == BotLabel)
            {
                Print($"[LIMIT_FILLED] {args.Position.TradeType} @ {args.Position.EntryPrice:F2} (saved {_pendingLimitPrice - args.Position.EntryPrice:F2})");
            }
        }

        private void OnPositionClosed(PositionClosedEventArgs args)
        {
            var pos = args.Position;
            if (pos.Label != BotLabel || pos.SymbolName != SymbolName) return;

            bool win = pos.NetProfit > 0;
            double holdSec = (Server.TimeInUtc - pos.EntryTime).TotalSeconds;
            if (win) _consecutiveLosses = 0;
            else
            {
                _consecutiveLosses++;
                if (_consecutiveLosses >= AutoCooldownLosses)
                    _cooldownUntilUtc = Server.TimeInUtc.AddMinutes(AutoCooldownMinutes);
            }

            double dayPnl = Account.Equity - _dayStartEquity;
            double maxLoss = _dayStartEquity * (DailyDrawdownKillPct / 100.0);
            if (dayPnl <= -maxLoss)
            {
                _killSwitchHit = true;
                Print($"[KILL_SWITCH] Daily DD limit reached: {dayPnl:F2}");
            }

            Print($"ML_CSV: {Server.TimeInUtc:O},{pos.TradeType},{_activeTradeMode},{_activeFillType},{pos.EntryPrice:F2},{pos.GrossProfit:F2},{pos.NetProfit:F2},{_activeMaePts:F2},{_activeMfePts:F2},{holdSec:F1},{args.Reason}");
        }

        private void CancelExpiredLimits(bool force)
        {
            foreach (var order in PendingOrders.ToList())
            {
                if (order.Label != BotLabel || order.SymbolName != SymbolName) continue;
                if (force || (Server.TimeInUtc - _pendingLimitPlacedUtc).TotalSeconds >= LimitTtlSec)
                {
                    CancelPendingOrder(order);
                }
            }
        }

        private void UpdateTickBar(long nowMs, double mid)
        {
            if (_currentBar == null)
            {
                _currentBar = new TickBar
                {
                    Index = ++_barCounter,
                    Open = mid, High = mid, Low = mid, Close = mid,
                    StartMs = nowMs, EndMs = nowMs, DurationMs = 0, TickCount = 1
                };
                if (_fairValue == 0)
                {
                    _fairValue = mid;
                    _ewmaVar = Math.Pow(mid * 0.00028, 2);
                }
                return;
            }

            _currentBar.High = Math.Max(_currentBar.High, mid);
            _currentBar.Low = Math.Min(_currentBar.Low, mid);
            _currentBar.Close = mid;
            _currentBar.EndMs = nowMs;
            _currentBar.DurationMs = Math.Max(100, nowMs - _currentBar.StartMs);
            _currentBar.TickCount++;

            if (_currentBar.TickCount >= TicksPerBar)
            {
                var done = _currentBar;
                _bars.Add(done);
                if (_bars.Count > 150) _bars.RemoveAt(0);
                _lastBarDurMs = done.DurationMs;
                _currentBar = null;

                double diff = done.Close - _fairValue;
                _fairValue += EwmaAlpha * diff;
                _ewmaVar = (1 - EwmaAlpha) * _ewmaVar + EwmaAlpha * (diff * diff);

                RecomputeBarStats();
            }
        }

        private void RecomputeBarStats()
        {
            var durs = _bars.Skip(Math.Max(0, _bars.Count - 30)).Select(b => b.DurationMs).OrderBy(x => x).ToList();
            if (durs.Count > 0) _medianBarDurMs = durs[durs.Count / 2];

            var slice = _bars.Skip(Math.Max(0, _bars.Count - 30)).ToList();
            int n = slice.Count;
            if (n >= 10)
            {
                double sx = 0, sy = 0, sxy = 0, sx2 = 0, sy2 = 0;
                for (int i = 0; i < n; i++)
                {
                    double y = slice[i].Close;
                    sx += i; sy += y; sxy += i * y; sx2 += i * i; sy2 += y * y;
                }
                double num = n * sxy - sx * sy;
                double dx = n * sx2 - sx * sx;
                double dy = n * sy2 - sy * sy;
                _regSlope = dx > 0 ? num / dx : 0;
                _regR2 = (dx > 0 && dy > 0) ? (num * num) / (dx * dy) : 0;
                double intercept = (sy - _regSlope * sx) / n;
                _regMidNow = intercept + _regSlope * (n - 1);

                double sse = 0;
                for (int i = 0; i < n; i++)
                {
                    double err = slice[i].Close - (intercept + _regSlope * i);
                    sse += err * err;
                }
                _regResidualStd = Math.Max(0.5, Math.Sqrt(sse / Math.Max(1, n - 2)));
            }

            // Lo-MacKinlay Variance Ratio VR(4)
            var vrSlice = _bars.Skip(Math.Max(0, _bars.Count - 40)).ToList();
            const int q = 4;
            if (vrSlice.Count >= q + 8)
            {
                var r1 = new List<double>();
                for (int i = 1; i < vrSlice.Count; i++) r1.Add(vrSlice[i].Close - vrSlice[i - 1].Close);
                var rQ = new List<double>();
                for (int i = q; i < vrSlice.Count; i++) rQ.Add(vrSlice[i].Close - vrSlice[i - q].Close);

                double m1 = r1.Average();
                double v1 = r1.Sum(x => (x - m1) * (x - m1)) / Math.Max(1, r1.Count - 1);
                double mQ = rQ.Average();
                double vQ = rQ.Sum(x => (x - mQ) * (x - mQ)) / Math.Max(1, rQ.Count - 1);
                _varianceRatio = v1 > 1e-8 ? Math.Max(0.2, Math.Min(2.8, vQ / (q * v1))) : 1.0;
            }
        }

        private void GetStructureContext(double mid, long nowMs, out bool nearUpper, out bool nearLower, out bool sweptHigh, out bool sweptLow)
        {
            nearUpper = false; nearLower = false; sweptHigh = false; sweptLow = false;
            var highs = new List<double>();
            var lows = new List<double>();
            const int lb = 3;
            for (int i = lb; i < _bars.Count - lb; i++)
            {
                bool isH = true, isL = true;
                for (int j = i - lb; j <= i + lb; j++)
                {
                    if (j == i) continue;
                    if (_bars[j].High >= _bars[i].High) isH = false;
                    if (_bars[j].Low <= _bars[i].Low) isL = false;
                }
                if (isH) highs.Add(_bars[i].High);
                if (isL) lows.Add(_bars[i].Low);
            }

            double tol = Math.Max(0.8, mid * 0.00015);
            if (Math.Abs(mid - (_regMidNow + 2 * _regResidualStd)) <= tol) nearUpper = true;
            if (Math.Abs(mid - (_regMidNow - 2 * _regResidualStd)) <= tol) nearLower = true;

            foreach (var h in highs.Skip(Math.Max(0, highs.Count - 4)))
                if (Math.Abs(mid - h) <= tol) nearUpper = true;
            foreach (var l in lows.Skip(Math.Max(0, lows.Count - 4)))
                if (Math.Abs(mid - l) <= tol) nearLower = true;

            long winStart = nowMs - 10000;
            double rMax = double.MinValue, rMin = double.MaxValue;
            for (int i = _ticks.Count - 1; i >= 0; i--)
            {
                if (_ticks[i].Ms < winStart) break;
                if (_ticks[i].Mid > rMax) rMax = _ticks[i].Mid;
                if (_ticks[i].Mid < rMin) rMin = _ticks[i].Mid;
            }
            foreach (var h in highs.Skip(Math.Max(0, highs.Count - 4)))
                if (rMax - h >= 0.5 && rMax - h <= 1.5 && mid < h) { sweptHigh = true; break; }
            foreach (var l in lows.Skip(Math.Max(0, lows.Count - 4)))
                if (l - rMin >= 0.5 && l - rMin <= 1.5 && mid > l) { sweptLow = true; break; }
        }

        private double ComputeOfi(int window)
        {
            int start = Math.Max(1, _ticks.Count - window);
            if (_ticks.Count - start < 4) return 0;
            double signed = 0, total = 0;
            for (int i = start; i < _ticks.Count; i++)
            {
                double d = _ticks[i].Mid - _ticks[i - 1].Mid;
                signed += d;
                total += Math.Abs(d);
            }
            return total > 0 ? Math.Max(-1.0, Math.Min(1.0, signed / total)) : 0;
        }

        private double ComputeEfficiencyRatio(int window)
        {
            int n = Math.Min(window, _ticks.Count - 1);
            if (n < 10) return 0;
            int start = _ticks.Count - 1 - n;
            int end = _ticks.Count - 1;
            double path = 0;
            for (int i = start + 1; i <= end; i++)
                path += Math.Abs(_ticks[i].Mid - _ticks[i - 1].Mid);
            return path > 0 ? Math.Abs(_ticks[end].Mid - _ticks[start].Mid) / path : 0;
        }

        private double ComputeImpulse30sPct(long nowMs, double currentMid)
        {
            long target = nowMs - 30000;
            for (int i = _ticks.Count - 1; i >= 0; i--)
                if (_ticks[i].Ms <= target)
                    return ((currentMid - _ticks[i].Mid) / _ticks[i].Mid) * 100.0;
            return 0;
        }

        private double ScoreSetup(
            SignalMode sigMode, MarketMode mode, double zAbs, double er, double r2,
            double vr, double spreadTaxPct, double ofiSwing, bool usedOfi, bool nearStruct, bool swept)
        {
            double score;
            if (sigMode == SignalMode.ChopFade)
            {
                score = Math.Min(26, Math.Max(0, (zAbs - 1.3) * 18))
                      + (vr < 0.85 ? 18 : vr < 0.96 ? 12 : 4)
                      + Math.Min(18, Math.Max(0, (0.30 - er) * 75))
                      + Math.Min(10, Math.Max(0, (0.40 - r2) * 28));
            }
            else
            {
                score = Math.Min(24, Math.Max(0, (zAbs - 0.5) * 18))
                      + Math.Min(24, 12 + r2 * 22)
                      + (er <= 0.55 ? 16 : 9);
            }
            score += usedOfi ? Math.Min(14, 7 + ofiSwing * 8) : 5;
            score += Math.Min(8, Math.Max(0, (15.0 - spreadTaxPct) * 0.65));
            if (nearStruct) score += 10;
            if (swept) score += 8;
            return Math.Min(100, score);
        }

        private double ComputeVolumeUnits(double riskPts, double riskMult)
        {
            if (riskPts <= 0) return 0;
            double riskUsd = Account.Equity * (RiskPerTradePct / 100.0) * riskMult;
            double riskPips = riskPts / Symbol.PipSize;
            double lossPerUnit = riskPips * Symbol.PipValue;
            if (lossPerUnit <= 0) return 0;
            double rawUnits = riskUsd / lossPerUnit;
            double norm = Symbol.NormalizeVolumeInUnits(rawUnits, RoundingMode.Down);
            return Math.Max(Symbol.VolumeInUnitsMin, norm);
        }

        private void ArmOrUpdate(TradeType side, SignalMode mode, double mid, double ofi, long nowMs)
        {
            if (_armedSide != side || _armedMode != mode)
            {
                _armedSide = side; _armedMode = mode; _armedExtreme = mid; _armedOfiExtreme = ofi; _armedAtMs = nowMs;
            }
            else
            {
                _armedExtreme = side == TradeType.Sell ? Math.Max(_armedExtreme, mid) : Math.Min(_armedExtreme, mid);
                _armedOfiExtreme = side == TradeType.Sell ? Math.Max(_armedOfiExtreme, ofi) : Math.Min(_armedOfiExtreme, ofi);
            }
        }

        private void ClearArmed()
        {
            _armedSide = null; _armedExtreme = 0; _armedOfiExtreme = 0; _armedAtMs = 0;
        }

        private string GetBerlinDayKey(DateTime utc) => TimeZoneInfo.ConvertTimeFromUtc(utc, _tzBerlin).ToString("yyyy-MM-dd");

        private static TimeZoneInfo ResolveTimeZone(string ianaId, string windowsId)
        {
            try { return TimeZoneInfo.FindSystemTimeZoneById(ianaId); } catch { }
            try { return TimeZoneInfo.FindSystemTimeZoneById(windowsId); } catch { }
            return TimeZoneInfo.Utc;
        }
    }
}
