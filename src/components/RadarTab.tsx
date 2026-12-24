import React, { useEffect, useState } from "react";
import {
  Crosshair,
  ShieldCheck,
  TrendingUp,
  TrendingDown,
  Clock,
  Zap,
  AlertCircle,
  CheckCircle2,
  ArrowUpRight,
  ArrowDownRight,
  Timer,
} from "lucide-react";
import type { EngineSnapshot, MicroSignal, QuantConfig, SignalMode, TickBar } from "../engine/quantAgent";
import type { StructureSnapshot } from "../engine/structureEngine";
import type {
  ChartOverlays,
  FeedMode,
  OpenPosition,
  PendingLimitOrder,
  SupervisorDirective,
} from "../types/terminal";
import type { RiskCalculation } from "../utils/riskMath";
import { formatCountdown } from "../utils/riskMath";
import { TickChartCanvas } from "./TickChartCanvas";

interface RadarTabProps {
  bars: TickBar[];
  currentBar: TickBar | null;
  snapshot: EngineSnapshot | null;
  structure: StructureSnapshot | null;
  quantConfig: QuantConfig;
  overlays: ChartOverlays;
  onToggleOverlay: (key: keyof ChartOverlays) => void;
  latestSignal: MicroSignal | null;
  openPosition: OpenPosition | null;
  pendingLimit: PendingLimitOrder | null;
  armedInfo: {
    side: "LONG" | "SHORT" | null;
    mode: SignalMode;
    extreme: number;
    ofiExtreme: number;
    atTs: number;
    remainingMs: number;
  };
  riskCalc: RiskCalculation;
  directive: SupervisorDirective;
  paperAutoTrader: boolean;
  passiveLimitEntry: boolean;
  feedMode: FeedMode;
  cTraderArmed: boolean;
  onTakePaperTrade: (signal: MicroSignal) => void;
  onCancelPendingLimit: () => void;
  onForceFillLimit: () => void;
  onClosePosition: () => void;
  onPlaceCTraderOrder: (signal: MicroSignal) => void;
  onToggleAutoTrader: () => void;
  barTiming: { lastMs: number; medianMs: number; barIndex: number };
}

export const RadarTab: React.FC<RadarTabProps> = ({
  bars,
  currentBar,
  snapshot,
  structure,
  quantConfig,
  overlays,
  onToggleOverlay,
  latestSignal,
  openPosition,
  pendingLimit,
  armedInfo,
  riskCalc,
  directive,
  paperAutoTrader,
  passiveLimitEntry,
  feedMode,
  cTraderArmed,
  onTakePaperTrade,
  onCancelPendingLimit,
  onForceFillLimit,
  onClosePosition,
  onPlaceCTraderOrder,
  onToggleAutoTrader,
  barTiming,
}) => {
  const [nowTs, setNowTs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowTs(Date.now()), 500);
    return () => window.clearInterval(id);
  }, []);

  const er = snapshot?.efficiencyRatio ?? 0;
  const r2 = snapshot?.regR2 ?? 0;
  const z = snapshot?.zScore ?? 0;
  const trendZ = snapshot?.trendZ ?? 0;
  const vr = snapshot?.varianceRatio ?? 1;
  const ofi = snapshot?.ofi20 ?? 0;
  const intensityRatio = snapshot?.intensityRatio ?? 1;
  const intensityX = 1 / Math.max(intensityRatio, 0.05);
  const impulsePct = snapshot ? snapshot.impulse30sPct * 100 : 0;
  const spreadTaxPct = snapshot ? snapshot.spreadTax * 100 : 0;

  const isTrendMode = snapshot?.marketMode === "TREND_BULL" || snapshot?.marketMode === "TREND_BEAR";
  const displayZ = isTrendMode ? trendZ : z;
  const zState = Math.abs(displayZ) >= (isTrendMode ? quantConfig.minTrendPullbackZ : quantConfig.minZScore) ? "warn" : "ok";
  const vrState = vr < 0.90 ? "ok" : vr <= 1.10 ? "warn" : "ok";
  const ofiState = Math.abs(ofi) >= quantConfig.ofiClimaxThreshold ? "warn" : "ok";
  const erState = er > quantConfig.maxParabolicER ? "bad" : er > quantConfig.maxEfficiencyRatio ? "warn" : "ok";
  const r2State = r2 >= quantConfig.maxRegR2 ? "ok" : "ok";
  const intState = intensityRatio < quantConfig.minIntensityRatio ? "bad" : intensityRatio < 0.55 ? "warn" : "ok";
  const impState = Math.abs(snapshot?.impulse30sPct ?? 0) > quantConfig.maxImpulse30sPct ? "bad" : Math.abs(snapshot?.impulse30sPct ?? 0) > 0.0005 ? "warn" : "ok";
  const taxState = spreadTaxPct > quantConfig.maxSpreadTax * 100 ? "bad" : spreadTaxPct > 12.5 ? "warn" : "ok";

  const effectiveLots = directive === "HALF_SIZE" ? riskCalc.halfLots : riskCalc.recommendedLots;

  const elapsedSec = openPosition ? Math.max(0, (nowTs - openPosition.entryTs) / 1000) : 0;
  const remainingSec = openPosition ? Math.max(0, openPosition.timeStopSec - elapsedSec) : 0;
  const timeProgress = openPosition ? Math.min(100, (elapsedSec / Math.max(1, openPosition.timeStopSec)) * 100) : 0;

  const limitRemainSec = pendingLimit ? Math.max(0, (pendingLimit.expiresAtTs - nowTs) / 1000) : 0;

  const signalAgeSec = latestSignal ? Math.floor((nowTs - latestSignal.ts) / 1000) : 999;
  const showActiveSignal = latestSignal && !openPosition && !pendingLimit && signalAgeSec <= 60;

  const overlayChips: { key: keyof ChartOverlays; label: string; color: string }[] = [
    { key: "trendlines", label: "Trendlines", color: "#f87171" },
    { key: "regChannel", label: "Reg Channel", color: "#fbbf24" },
    { key: "bands", label: "Bands", color: "#38bdf8" },
    { key: "sr", label: "S/R", color: "#94a3b8" },
  ];

  const modeBadgeCls =
    snapshot?.marketMode === "TOXIC"
      ? "red"
      : snapshot?.marketMode === "RANDOM_WALK"
        ? "amber"
        : snapshot?.marketMode === "TREND_BULL" || snapshot?.marketMode === "TREND_BEAR"
          ? "cyan"
          : "green";

  return (
    <div className="radar-desktop-grid">
      {/* LEFT COLUMN: 50-Tick Canvas Chart + Overlay Chips */}
      <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
        <section className="card chart-card" aria-label="Tick-Clock Chart">
          <div className="chart-meta-strip">
            <span>
              FV <strong className="text-cyan">{snapshot ? snapshot.fairValue.toFixed(1) : "—"}</strong> ·
              MED <strong style={{ color: "#e2e8f0" }}>{(barTiming.medianMs / 1000).toFixed(1)}s</strong> ·
              MODE <strong className={`text-${modeBadgeCls}`}>{snapshot?.marketMode ?? "WARM"}</strong>
            </span>
            <span>
              {structure?.sweepLabel ? (
                <strong className="text-amber">{structure.sweepLabel}</strong>
              ) : (
                <>
                  UP <strong className="text-green">{snapshot?.consecutiveUpticks ?? 0}</strong> / DN{" "}
                  <strong className="text-red">{snapshot?.consecutiveDownticks ?? 0}</strong>
                </>
              )}
            </span>
          </div>

          <TickChartCanvas
            bars={bars}
            currentBar={currentBar}
            ticksPerBar={quantConfig.ticksPerBar}
            snapshot={snapshot}
            structure={structure}
            overlays={overlays}
            openPosition={openPosition}
            pendingLimit={pendingLimit}
            armedExtreme={armedInfo.extreme}
            armedSide={armedInfo.side}
            ewmaAlpha={quantConfig.ewmaAlpha}
          />

          <div className="overlay-chips" role="group" aria-label="Chart overlay toggles">
            {overlayChips.map((chip) => {
              const on = overlays[chip.key];
              return (
                <button
                  key={chip.key}
                  id={`overlay-toggle-${chip.key}`}
                  type="button"
                  className={`chip-toggle ${on ? "on" : ""}`}
                  onClick={() => onToggleOverlay(chip.key)}
                >
                  <span
                    className="dot"
                    style={{ background: on ? chip.color : "#475569" }}
                  />
                  {chip.label}
                </button>
              );
            })}
            <button
              type="button"
              id="quick-autotrader-toggle"
              className={`chip-toggle ${paperAutoTrader ? "on" : ""}`}
              style={{
                marginLeft: "auto",
                borderColor: paperAutoTrader ? "rgba(16,185,129,0.5)" : undefined,
                color: paperAutoTrader ? "#34d399" : undefined,
              }}
              onClick={onToggleAutoTrader}
            >
              <Zap size={10} /> Auto {paperAutoTrader ? "ON" : "OFF"}
            </button>
          </div>
        </section>

        {/* Adaptive v2 Live Telemetry Grid (8 Tiles) */}
        <section className="card" aria-label="Adaptive Quant Telemetry">
          <div className="card-header">
            <h2 className="card-title">
              <ShieldCheck size={13} color="#38BDF8" /> Adaptive v2 Telemetry
            </h2>
            <span className={`badge ${modeBadgeCls}`} style={{ fontSize: 9 }}>
              {snapshot?.marketMode ?? "WARMING_UP"}
            </span>
          </div>

          <div className="telemetry-grid">
            <div className={`metric-tile ${zState}`}>
              <span className="metric-label">{isTrendMode ? "Trend Z" : "Z-Score"}</span>
              <span className="metric-value">{displayZ >= 0 ? "+" : ""}{displayZ.toFixed(2)}σ</span>
              <span className="metric-sub">
                Arm {isTrendMode ? `±${quantConfig.minTrendPullbackZ.toFixed(2)}` : `±${quantConfig.minZScore.toFixed(1)}`}σ
              </span>
              <div className="micro-bar">
                <div
                  className="micro-bar-fill"
                  style={{
                    width: `${Math.min(100, (Math.abs(displayZ) / 3.0) * 100)}%`,
                    background: zState === "warn" ? "#f59e0b" : "#38bdf8",
                  }}
                />
              </div>
            </div>

            <div className={`metric-tile ${vrState}`}>
              <span className="metric-label">VR(4) Ratio</span>
              <span className="metric-value">{vr.toFixed(2)}</span>
              <span className="metric-sub">{vr < 0.90 ? "Mean-Rev" : vr > 1.10 ? "Persist" : "Rand Walk"}</span>
              <div className="micro-bar">
                <div
                  className="micro-bar-fill"
                  style={{
                    width: `${Math.min(100, (vr / 1.8) * 100)}%`,
                    background: vr < 0.90 ? "#10b981" : vr > 1.10 ? "#38bdf8" : "#f59e0b",
                  }}
                />
              </div>
            </div>

            <div className={`metric-tile ${ofiState}`}>
              <span className="metric-label">OFI (20t)</span>
              <span className="metric-value">{ofi >= 0 ? "+" : ""}{ofi.toFixed(2)}</span>
              <span className="metric-sub">Flip ±{quantConfig.ofiClimaxThreshold.toFixed(2)}</span>
              <div className="micro-bar">
                <div
                  className="micro-bar-fill"
                  style={{
                    width: `${Math.min(100, Math.abs(ofi) * 100)}%`,
                    background: ofi > 0 ? "#10b981" : ofi < 0 ? "#ef4444" : "#64748b",
                  }}
                />
              </div>
            </div>

            <div className={`metric-tile ${erState}`}>
              <span className="metric-label">Eff. Ratio</span>
              <span className="metric-value">{er.toFixed(2)}</span>
              <span className="metric-sub">Cap ≤{quantConfig.maxParabolicER.toFixed(2)}</span>
              <div className="micro-bar">
                <div
                  className="micro-bar-fill"
                  style={{
                    width: `${Math.min(100, (er / 0.75) * 100)}%`,
                    background: erState === "bad" ? "#ef4444" : erState === "warn" ? "#38bdf8" : "#10b981",
                  }}
                />
              </div>
            </div>

            <div className={`metric-tile ${r2State}`}>
              <span className="metric-label">Reg R²</span>
              <span className="metric-value">{r2.toFixed(2)}</span>
              <span className="metric-sub">{r2 >= quantConfig.maxRegR2 ? "Trend Fit" : "Flat Ch."}</span>
              <div className="micro-bar">
                <div
                  className="micro-bar-fill"
                  style={{
                    width: `${Math.min(100, (r2 / 0.9) * 100)}%`,
                    background: r2 >= quantConfig.maxRegR2 ? "#38bdf8" : "#10b981",
                  }}
                />
              </div>
            </div>

            <div className={`metric-tile ${intState}`}>
              <span className="metric-label">Tick Intensity</span>
              <span className="metric-value">{intensityX.toFixed(2)}×</span>
              <span className="metric-sub">R {intensityRatio.toFixed(2)} (≥{quantConfig.minIntensityRatio.toFixed(2)})</span>
              <div className="micro-bar">
                <div
                  className="micro-bar-fill"
                  style={{
                    width: `${Math.min(100, (intensityX / 4.0) * 100)}%`,
                    background: intState === "bad" ? "#ef4444" : intState === "warn" ? "#f59e0b" : "#10b981",
                  }}
                />
              </div>
            </div>

            <div className={`metric-tile ${impState}`}>
              <span className="metric-label">30s Impulse</span>
              <span className="metric-value">{impulsePct >= 0 ? "+" : ""}{impulsePct.toFixed(3)}%</span>
              <span className="metric-sub">Cap ±{(quantConfig.maxImpulse30sPct * 100).toFixed(2)}%</span>
              <div className="micro-bar">
                <div
                  className="micro-bar-fill"
                  style={{
                    width: `${Math.min(100, (Math.abs(impulsePct) / 0.12) * 100)}%`,
                    background: impState === "bad" ? "#ef4444" : impState === "warn" ? "#f59e0b" : "#10b981",
                  }}
                />
              </div>
            </div>

            <div className={`metric-tile ${taxState}`}>
              <span className="metric-label">Spread Tax</span>
              <span className="metric-value">{spreadTaxPct.toFixed(1)}%</span>
              <span className="metric-sub">Cap ≤{(quantConfig.maxSpreadTax * 100).toFixed(0)}% TP</span>
              <div className="micro-bar">
                <div
                  className="micro-bar-fill"
                  style={{
                    width: `${Math.min(100, (spreadTaxPct / 30) * 100)}%`,
                    background: taxState === "bad" ? "#ef4444" : taxState === "warn" ? "#f59e0b" : "#10b981",
                  }}
                />
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* RIGHT COLUMN: Open Position / Pending Limit / Active Signal / Armed Setup */}
      <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
        {openPosition ? (
          <section
            className="card"
            id="open-position-card"
            style={{
              borderColor:
                openPosition.unrealizedUsd >= 0 ? "rgba(16,185,129,0.45)" : "rgba(239,68,68,0.45)",
            }}
          >
            <div className="card-header">
              <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                <span className={`badge ${openPosition.side === "LONG" ? "green" : "red"}`}>
                  {openPosition.side === "LONG" ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
                  {openPosition.side} · {openPosition.lots.toFixed(1)}L
                </span>
                <span className="badge cyan" style={{ fontSize: 9 }}>
                  {openPosition.mode === "TREND_PULLBACK" ? "TREND DIP" : "CHOP FADE"}
                </span>
                <span className="badge muted" style={{ fontSize: 9 }}>
                  {openPosition.entryFillType}
                </span>
              </div>
              <span
                className={`mono ${openPosition.unrealizedUsd >= 0 ? "text-green" : "text-red"}`}
                style={{ fontSize: 16, fontWeight: 700 }}
              >
                {openPosition.unrealizedUsd >= 0 ? "+" : ""}${openPosition.unrealizedUsd.toFixed(2)}
              </span>
            </div>

            {openPosition.decayActive && (
              <div
                className="badge amber"
                style={{ alignSelf: "flex-start", fontSize: 9.5 }}
              >
                DECAY SCRATCH ACTIVE — TP pulled to breakeven +0.15pt
              </div>
            )}

            <div className="grid-3">
              <div className="metric-tile">
                <span className="metric-label">Entry</span>
                <span className="metric-value" style={{ fontSize: 12.5 }}>{openPosition.entryPrice.toFixed(1)}</span>
              </div>
              <div className={`metric-tile ${openPosition.decayActive ? "warn" : "ok"}`}>
                <span className="metric-label">{openPosition.decayActive ? "Scratch TP" : "TP (+0.05%)"}</span>
                <span className="metric-value" style={{ fontSize: 12.5 }}>{openPosition.tp.toFixed(1)}</span>
              </div>
              <div className="metric-tile bad">
                <span className="metric-label">SL (-0.08%)</span>
                <span className="metric-value" style={{ fontSize: 12.5 }}>{openPosition.sl.toFixed(1)}</span>
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <div className="stat-row" style={{ fontSize: 11 }}>
                <span className="stat-row-label" style={{ display: "flex", alignItems: "center", gap: 5 }}>
                  <Clock size={12} color="#f59e0b" /> Time-Stop (Scratch @ 90s)
                </span>
                <span className={`stat-row-val ${remainingSec < 30 ? "text-red" : "text-amber"}`}>
                  {formatCountdown(remainingSec)}
                </span>
              </div>
              <div className="gauge-bar">
                <div
                  className="gauge-fill"
                  style={{
                    width: `${timeProgress}%`,
                    background: remainingSec < 30 ? "#ef4444" : openPosition.decayActive ? "#fbbf24" : "#38bdf8",
                  }}
                />
              </div>
            </div>

            <div className="stat-row" style={{ fontSize: 11 }}>
              <span className="stat-row-label">Unrealized / MFE / MAE</span>
              <span className="stat-row-val">
                {openPosition.unrealizedPts >= 0 ? "+" : ""}
                {openPosition.unrealizedPts.toFixed(2)}pt · +{openPosition.maxFavorablePts.toFixed(1)} / -
                {openPosition.maxAdversePts.toFixed(1)}
              </span>
            </div>

            <button type="button" className="btn btn-danger btn-block" onClick={onClosePosition} id="close-position-btn">
              Close Position at Market
            </button>
          </section>
        ) : pendingLimit ? (
          <section
            className="card"
            id="pending-limit-card"
            style={{ borderColor: "rgba(245,158,11,0.55)" }}
          >
            <div className="card-header">
              <span className="badge amber pulse-dot">
                <Timer size={11} /> RESTING LIMIT {pendingLimit.side}
              </span>
              <span className="mono text-amber" style={{ fontSize: 11, fontWeight: 700 }}>
                {limitRemainSec.toFixed(1)}s TTL
              </span>
            </div>
            <p style={{ margin: 0, fontSize: 12, color: "#cbd5e1" }}>
              Resting passive limit at <strong className="mono text-amber">{pendingLimit.limitPrice.toFixed(2)}</strong>{" "}
              (vs mkt {pendingLimit.marketEntry.toFixed(2)}) to reduce spread drag. Cancels automatically if unfilled.
            </p>
            <div className="grid-2">
              <button type="button" className="btn btn-primary btn-sm" onClick={onForceFillLimit}>
                Fill Market Now
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={onCancelPendingLimit}>
                Cancel Order
              </button>
            </div>
          </section>
        ) : showActiveSignal && latestSignal ? (
          <section
            className="card"
            id="active-signal-card"
            style={{
              borderColor:
                latestSignal.side === "LONG" ? "rgba(16,185,129,0.55)" : "rgba(239,68,68,0.55)",
            }}
          >
            <div className="card-header">
              <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                <span className={`badge pulse-dot ${latestSignal.side === "LONG" ? "green" : "red"}`}>
                  {latestSignal.side === "LONG" ? <ArrowUpRight size={12} /> : <ArrowDownRight size={12} />}
                  {latestSignal.side}
                </span>
                <span className="badge cyan" style={{ fontSize: 9 }}>
                  {latestSignal.mode === "TREND_PULLBACK" ? "TREND DIP" : "CHOP FADE"}
                </span>
                <span className={`badge ${latestSignal.sizingTier === "FULL" ? "green" : "amber"}`} style={{ fontSize: 9 }}>
                  {directive === "HALF_SIZE" ? "HALF (SUPV)" : latestSignal.sizingTier}
                </span>
              </div>
              <span className="mono text-muted" style={{ fontSize: 10 }}>
                {signalAgeSec}s ago
              </span>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <div className="stat-row" style={{ fontSize: 11.5 }}>
                <span className="stat-row-label">Setup Confidence</span>
                <span className={`stat-row-val ${latestSignal.confidence >= 75 ? "text-green" : "text-amber"}`}>
                  {latestSignal.confidence} / 100
                </span>
              </div>
              <div className="gauge-bar">
                <div
                  className="gauge-fill"
                  style={{
                    width: `${latestSignal.confidence}%`,
                    background: latestSignal.confidence >= 75 ? "#10b981" : "#f59e0b",
                  }}
                />
              </div>
            </div>

            <div className="grid-3">
              <div className="metric-tile">
                <span className="metric-label">{passiveLimitEntry ? "Limit Entry" : "Mkt Entry"}</span>
                <span className="metric-value" style={{ fontSize: 12 }}>
                  {(passiveLimitEntry ? latestSignal.limitEntry : latestSignal.entry).toFixed(2)}
                </span>
              </div>
              <div className="metric-tile ok">
                <span className="metric-label">TP (0.05%)</span>
                <span className="metric-value" style={{ fontSize: 12 }}>{latestSignal.tp.toFixed(1)}</span>
              </div>
              <div className="metric-tile bad">
                <span className="metric-label">SL (0.08%)</span>
                <span className="metric-value" style={{ fontSize: 12 }}>{latestSignal.sl.toFixed(1)}</span>
              </div>
            </div>

            <div className="reason-list">
              {latestSignal.reasons.map((r, i) => (
                <span key={i} className="reason-tag">
                  {r}
                </span>
              ))}
            </div>

            <div className="stat-row" style={{ fontSize: 11.5 }}>
              <span className="stat-row-label">Recommended Size</span>
              <span className="stat-row-val text-cyan">
                {effectiveLots.toFixed(1)} lots · Margin ${(effectiveLots * riskCalc.marginPerLotUsd).toFixed(2)}
              </span>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <button
                type="button"
                id="take-paper-trade-btn"
                className={`btn btn-block ${latestSignal.side === "LONG" ? "btn-primary" : "btn-danger"}`}
                onClick={() => onTakePaperTrade(latestSignal)}
              >
                <CheckCircle2 size={14} />{" "}
                {passiveLimitEntry
                  ? `Place Limit ${latestSignal.side} @ ${latestSignal.limitEntry.toFixed(2)}`
                  : `Take Market ${latestSignal.side} (${effectiveLots.toFixed(1)}L)`}
              </button>

              {feedMode === "CTRADER_LIVE" && (
                <button
                  type="button"
                  id="ctrader-bracket-btn"
                  className="btn btn-amber btn-block btn-sm"
                  disabled={!cTraderArmed || snapshot?.regime === "RED"}
                  onClick={() => onPlaceCTraderOrder(latestSignal)}
                >
                  {cTraderArmed
                    ? `1-Tap cTrader Bracket (${effectiveLots.toFixed(1)} lots)`
                    : "cTrader Armed Switch Locked (Tab 2)"}
                </button>
              )}
            </div>
          </section>
        ) : armedInfo.side ? (
          <section
            className="card"
            id="armed-setup-card"
            style={{ borderColor: "rgba(245,158,11,0.5)" }}
          >
            <div className="card-header">
              <span className="badge amber pulse-dot">
                <Crosshair size={11} /> ARMED {armedInfo.side} ({armedInfo.mode === "TREND_PULLBACK" ? "TREND DIP" : "CHOP"})
              </span>
              <span className="mono text-amber" style={{ fontSize: 11 }}>
                {(armedInfo.remainingMs / 1000).toFixed(0)}s TTL
              </span>
            </div>
            <p style={{ margin: 0, fontSize: 12, color: "#cbd5e1" }}>
              {armedInfo.mode === "TREND_PULLBACK"
                ? "Micro-pullback into regression midline detected. Waiting for signed OFI flip back WITH the trend."
                : "Mean-reversion stretch detected. Waiting for signed OFI absorption flip or exhaustion counter-ticks."}
            </p>
            <div className="grid-2">
              <div className="metric-tile warn">
                <span className="metric-label">Extreme / Climax OFI</span>
                <span className="metric-value" style={{ fontSize: 12 }}>
                  {armedInfo.extreme.toFixed(1)} · {armedInfo.ofiExtreme >= 0 ? "+" : ""}{armedInfo.ofiExtreme.toFixed(2)}
                </span>
              </div>
              <div className="metric-tile">
                <span className="metric-label">Live OFI / Ticks</span>
                <span className="metric-value" style={{ fontSize: 12 }}>
                  {ofi >= 0 ? "+" : ""}{ofi.toFixed(2)} ·{" "}
                  {armedInfo.side === "SHORT"
                    ? snapshot?.consecutiveDownticks ?? 0
                    : snapshot?.consecutiveUpticks ?? 0}
                  /{quantConfig.exhaustionTicks}
                </span>
              </div>
            </div>
          </section>
        ) : (
          <section className="card" id="scanning-status-card">
            <div className="card-header">
              <h2 className="card-title">
                <Crosshair size={13} color="#38BDF8" /> Adaptive v2 Ticket
              </h2>
              <span className={`badge ${snapshot?.regime === "RED" ? "red" : snapshot?.regime === "AMBER" ? "amber" : "green"}`}>
                {snapshot?.status ?? "WARMING_UP"}
              </span>
            </div>

            {snapshot?.regime === "RED" ? (
              <div
                style={{
                  display: "flex",
                  gap: 8,
                  alignItems: "flex-start",
                  padding: "9px 10px",
                  borderRadius: 8,
                  background: "rgba(239,68,68,0.09)",
                  border: "1px solid rgba(239,68,68,0.28)",
                }}
              >
                <AlertCircle size={15} color="#f87171" style={{ flexShrink: 0, marginTop: 1 }} />
                <div style={{ fontSize: 12, color: "#fca5a5" }}>
                  <strong>Stand-Down [{snapshot.vetoCode}]:</strong> {snapshot.vetoReason}. Toxic shield protects
                  1:200 margin until flow normalizes.
                </div>
              </div>
            ) : (
              <p style={{ margin: 0, fontSize: 12, color: "#94a3b8", lineHeight: 1.45 }}>
                {isTrendMode ? (
                  <>
                    <strong>{snapshot?.marketMode}</strong> active — engine refuses counter-trend fades and hunts{" "}
                    <strong>{snapshot?.marketMode === "TREND_BULL" ? "LONG dips" : "SHORT pops"}</strong> around
                    regression midline <span className="mono text-cyan">{snapshot?.regMidNow.toFixed(1)}</span>.
                  </>
                ) : (
                  <>
                    <strong>{snapshot?.marketMode ?? "CHOP"}</strong> active — hunting two-way{" "}
                    <strong>0.05%</strong> noise reversals using VR(4), ±2σ bands, and signed OFI absorption flips.
                  </>
                )}
              </p>
            )}

            <div className="divider" />

            <div className="stat-row" style={{ fontSize: 11.5 }}>
              <span className="stat-row-label">Upper / Lower 2σ Bands</span>
              <span className="stat-row-val">
                {snapshot ? `${snapshot.upperBand.toFixed(1)} / ${snapshot.lowerBand.toFixed(1)}` : "—"}
              </span>
            </div>
            <div className="stat-row" style={{ fontSize: 11.5 }}>
              <span className="stat-row-label">Entry Mode</span>
              <span className="stat-row-val text-amber">
                {passiveLimitEntry ? `Passive Limit (-${quantConfig.limitOffsetPts.toFixed(2)}pt)` : "Market"}
              </span>
            </div>
            <div className="stat-row" style={{ fontSize: 11.5 }}>
              <span className="stat-row-label">Next Lot Size ({directive})</span>
              <span className="stat-row-val text-cyan">{effectiveLots.toFixed(1)} lots</span>
            </div>
            <div className="stat-row" style={{ fontSize: 11.5 }}>
              <span className="stat-row-label">Spread-Adj. Breakeven WR</span>
              <span className={`stat-row-val ${riskCalc.spreadTaxWarning ? "text-red" : "text-amber"}`}>
                {riskCalc.breakevenWinRatePct.toFixed(1)}%
              </span>
            </div>
          </section>
        )}

        {/* Micro-Structure Summary Card */}
        <section className="card">
          <div className="card-header">
            <h2 className="card-title">Micro-Structure Read</h2>
            <span className="mono text-muted" style={{ fontSize: 10 }}>
              3-Bar Fractals · 0.8pt Clusters
            </span>
          </div>
          <div className="grid-2" style={{ gap: 6 }}>
            <div className="metric-tile">
              <span className="metric-label">Upper Trendline</span>
              <span className="metric-value" style={{ fontSize: 12 }}>
                {structure?.upperTrendline ? structure.upperTrendline.projectedNow.toFixed(1) : "—"}
              </span>
              <span className="metric-sub">
                {structure?.context.nearUpper ? "AT RESISTANCE" : `${structure?.swingHighs.length ?? 0} pivots`}
              </span>
            </div>
            <div className="metric-tile">
              <span className="metric-label">Lower Trendline</span>
              <span className="metric-value" style={{ fontSize: 12 }}>
                {structure?.lowerTrendline ? structure.lowerTrendline.projectedNow.toFixed(1) : "—"}
              </span>
              <span className="metric-sub">
                {structure?.context.nearLower ? "AT SUPPORT" : `${structure?.swingLows.length ?? 0} pivots`}
              </span>
            </div>
          </div>
          <div className="stat-row" style={{ fontSize: 11 }}>
            <span className="stat-row-label">Liquidity S/R Levels</span>
            <span className="stat-row-val">
              {structure && structure.srLevels.length > 0
                ? structure.srLevels
                    .slice(0, 3)
                    .map((s) => `${s.price.toFixed(1)} (${s.touches}×)`)
                    .join(" · ")
                : "Building clusters..."}
            </span>
          </div>
        </section>
      </div>
    </div>
  );
};
