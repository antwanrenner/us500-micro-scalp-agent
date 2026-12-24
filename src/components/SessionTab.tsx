import React, { useMemo, useState } from "react";
import {
  CalendarClock,
  ShieldAlert,
  Plus,
  Trash2,
  Download,
  RotateCcw,
  Trophy,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import type {
  ActiveBlackout,
  NewsEvent,
  SessionGuardrails,
  TradeRecord,
} from "../types/terminal";
import {
  computeDailyStats,
  convertNYTimeToBerlin,
  getBerlinDayKey,
  getZonedParts,
} from "../utils/riskMath";
import { exportTradesAsCsv, exportTradesAsJson } from "../utils/storage";

interface SessionTabProps {
  guardrails: SessionGuardrails;
  onUpdateGuardrails: (next: SessionGuardrails) => void;
  newsEvents: NewsEvent[];
  onAddNews: (ev: NewsEvent) => void;
  onToggleNews: (id: string) => void;
  onDeleteNews: (id: string) => void;
  activeBlackout: ActiveBlackout;
  trades: TradeRecord[];
  limitsPlaced: number;
  limitsFilled: number;
  limitsExpired: number;
  dailyScalpTarget: number;
  breakevenWinRatePct: number;
  onRequestResetDay: () => void;
}

const NEWS_PRESETS = [
  { label: "CPI", defaultTime: "14:30" },
  { label: "FOMC", defaultTime: "20:00" },
  { label: "NFP", defaultTime: "14:30" },
  { label: "PPI", defaultTime: "14:30" },
  { label: "ISM", defaultTime: "16:00" },
  { label: "Powell", defaultTime: "18:00" },
];

export const SessionTab: React.FC<SessionTabProps> = ({
  guardrails,
  onUpdateGuardrails,
  newsEvents,
  onAddNews,
  onToggleNews,
  onDeleteNews,
  activeBlackout,
  trades,
  limitsPlaced,
  limitsFilled,
  limitsExpired,
  dailyScalpTarget,
  breakevenWinRatePct,
  onRequestResetDay,
}) => {
  const [customLabel, setCustomLabel] = useState("");
  const [customTime, setCustomTime] = useState("14:30");
  const [journalFilter, setJournalFilter] = useState<"ALL" | "WIN" | "LOSS" | "TIME_STOP">("ALL");
  const [expandedTradeId, setExpandedTradeId] = useState<string | null>(null);

  const stats = useMemo(() => computeDailyStats(trades), [trades]);
  const todayBerlin = getBerlinDayKey();
  const berlinNow = getZonedParts(new Date(), "Europe/Berlin");

  // Auto-convert ET institutional guardrails to exact Europe/Berlin (CET/CEST) time
  const usOpenStartBer = convertNYTimeToBerlin(9, 25);
  const usOpenEndBer = convertNYTimeToBerlin(9, 45);
  const hmrStartBer = convertNYTimeToBerlin(16, 30);
  const hmrEndBer = convertNYTimeToBerlin(18, 15);
  const wkndStartBer = convertNYTimeToBerlin(15, 0);
  const wkndEndBer = convertNYTimeToBerlin(18, 30);

  const handleAddPreset = (label: string, defaultTime: string) => {
    onAddNews({
      id: `NEWS-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label,
      timeBerlin: defaultTime,
      dateIso: todayBerlin,
      enabled: true,
      impact: "HIGH",
      bufferBeforeMin: 15,
      bufferAfterMin: 15,
      source: "PRESET",
    });
  };

  const handleAddCustom = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customLabel.trim()) return;
    onAddNews({
      id: `NEWS-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label: customLabel.trim(),
      timeBerlin: customTime,
      dateIso: todayBerlin,
      enabled: true,
      impact: "HIGH",
      bufferBeforeMin: 15,
      bufferAfterMin: 15,
      source: "CUSTOM",
    });
    setCustomLabel("");
  };

  const filteredTrades = trades
    .slice()
    .reverse()
    .filter((t) => {
      if (journalFilter === "WIN") return t.win;
      if (journalFilter === "LOSS") return !t.win;
      if (journalFilter === "TIME_STOP") return t.exitReason === "TIME_STOP";
      return true;
    });

  const scalpProgress = Math.min(100, (stats.total / Math.max(1, dailyScalpTarget)) * 100);

  return (
    <div className="desktop-two-col">
      {/* LEFT: Guardrails & USD News Scheduler */}
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {activeBlackout.active && (
          <div className="gate-banner red" id="session-blackout-alert">
            <div className="gate-banner-left">
              <ShieldAlert size={16} color="#f87171" />
              <div>
                <div className="gate-headline">ACTIVE BLACKOUT — {activeBlackout.code}</div>
                <div className="gate-reason">{activeBlackout.label}</div>
              </div>
            </div>
          </div>
        )}

        <section className="card" id="guardrails-card">
          <div className="card-header">
            <h2 className="card-title">
              <ShieldAlert size={13} color="#fbbf24" /> Session Guardrails ({berlinNow.tzName})
            </h2>
            <span className="badge muted">Auto DST</span>
          </div>

          <div className="toggle-row">
            <div className="toggle-meta">
              <span className="toggle-title">US Cash Open Shock</span>
              <span className="toggle-desc mono">
                {usOpenStartBer}–{usOpenEndBer} {berlinNow.tzName} (09:25–09:45 ET)
              </span>
            </div>
            <button
              type="button"
              id="guardrail-us-open"
              className={`switch ${guardrails.usCashOpen ? "on" : ""}`}
              onClick={() => onUpdateGuardrails({ ...guardrails, usCashOpen: !guardrails.usCashOpen })}
            />
          </div>

          <div className="divider" />

          <div className="toggle-row">
            <div className="toggle-meta">
              <span className="toggle-title">IC Markets Daily HMR</span>
              <span className="toggle-desc mono">
                {hmrStartBer}–{hmrEndBer} {berlinNow.tzName} (-30m close / +15m open)
              </span>
            </div>
            <button
              type="button"
              id="guardrail-daily-hmr"
              className={`switch ${guardrails.icDailyHmr ? "on" : ""}`}
              onClick={() => onUpdateGuardrails({ ...guardrails, icDailyHmr: !guardrails.icDailyHmr })}
            />
          </div>

          <div className="divider" />

          <div className="toggle-row">
            <div className="toggle-meta">
              <span className="toggle-title">IC Markets Weekend HMR</span>
              <span className="toggle-desc mono">
                Fri {wkndStartBer} {berlinNow.tzName} → Mon {wkndEndBer} {berlinNow.tzName} (Sun 18:30 ET)
              </span>
            </div>
            <button
              type="button"
              id="guardrail-weekend-hmr"
              className={`switch ${guardrails.icWeekendHmr ? "on" : ""}`}
              onClick={() => onUpdateGuardrails({ ...guardrails, icWeekendHmr: !guardrails.icWeekendHmr })}
            />
          </div>
        </section>

        <section className="card" id="news-scheduler-card">
          <div className="card-header">
            <h2 className="card-title">
              <CalendarClock size={13} color="#38BDF8" /> USD News Quick Scheduler
            </h2>
            <span className="badge amber">±15m RED</span>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
            {NEWS_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                id={`news-preset-${p.label.toLowerCase()}`}
                className="btn btn-ghost btn-sm"
                onClick={() => handleAddPreset(p.label, p.defaultTime)}
              >
                <Plus size={11} /> {p.label} ({p.defaultTime})
              </button>
            ))}
          </div>

          <form onSubmit={handleAddCustom} style={{ display: "grid", gridTemplateColumns: "1fr 94px auto", gap: 6 }}>
            <input
              type="text"
              className="field field-text"
              placeholder="Custom event label"
              value={customLabel}
              onChange={(e) => setCustomLabel(e.target.value)}
            />
            <input
              type="time"
              className="field"
              value={customTime}
              onChange={(e) => setCustomTime(e.target.value)}
            />
            <button type="submit" className="btn btn-cyan btn-sm" disabled={!customLabel.trim()}>
              Add
            </button>
          </form>

          {newsEvents.length === 0 ? (
            <div style={{ fontSize: 11.5, color: "#64748b", textAlign: "center", padding: "6px 0" }}>
              No USD news events scheduled for {todayBerlin}.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {newsEvents.map((ev) => {
                const isHeadline = Boolean(ev.expiresAtTs);
                const expired = isHeadline && ev.expiresAtTs! < Date.now();
                let statusLabel = "SCHEDULED";
                let statusCls = "muted";
                if (expired) {
                  statusLabel = "EXPIRED";
                } else if (isHeadline && ev.enabled) {
                  statusLabel = `ACTIVE ${Math.max(1, Math.ceil((ev.expiresAtTs! - Date.now()) / 60000))}m`;
                  statusCls = "red";
                } else if (ev.enabled && ev.dateIso === todayBerlin) {
                  const [hh, mm] = ev.timeBerlin.split(":").map(Number);
                  const evMin = hh * 60 + mm;
                  if (berlinNow.minutesOfDay >= evMin - ev.bufferBeforeMin && berlinNow.minutesOfDay <= evMin + ev.bufferAfterMin) {
                    statusLabel = "ACTIVE NOW";
                    statusCls = "red";
                  } else if (berlinNow.minutesOfDay < evMin - ev.bufferBeforeMin) {
                    statusLabel = `IN ${evMin - ev.bufferBeforeMin - berlinNow.minutesOfDay}m`;
                    statusCls = "amber";
                  } else {
                    statusLabel = "PASSED";
                  }
                }
                return (
                  <div
                    key={ev.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      padding: "7px 9px",
                      borderRadius: 7,
                      background: "#0b0f18",
                      border: "1px solid #1e293b",
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <strong style={{ fontSize: 12, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                          {ev.label}
                        </strong>
                        <span className={`badge ${statusCls}`} style={{ fontSize: 8.5 }}>
                          {statusLabel}
                        </span>
                      </div>
                      <div className="mono text-muted" style={{ fontSize: 10 }}>
                        {isHeadline
                          ? "AI Headline 15m blackout"
                          : `${ev.timeBerlin} ${berlinNow.tzName} (block ±${ev.bufferBeforeMin}m)`}
                      </div>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                      <button
                        type="button"
                        className={`switch ${ev.enabled ? "on" : ""}`}
                        style={{ transform: "scale(0.84)" }}
                        onClick={() => onToggleNews(ev.id)}
                        aria-label={`Toggle ${ev.label}`}
                      />
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ padding: "4px 6px" }}
                        onClick={() => onDeleteNews(ev.id)}
                        aria-label={`Delete ${ev.label}`}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* RIGHT: Daily Scoreboard & ML-Ready Trade Journal */}
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <section className="card" id="daily-scoreboard-card">
          <div className="card-header">
            <h2 className="card-title">
              <Trophy size={13} color="#10b981" /> Daily Scoreboard
            </h2>
            <span className="mono text-muted" style={{ fontSize: 10 }}>
              {todayBerlin}
            </span>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div className="stat-row" style={{ fontSize: 11.5 }}>
              <span className="stat-row-label">Scalps vs Daily Target</span>
              <span className="stat-row-val text-cyan">
                {stats.total} / {dailyScalpTarget}
              </span>
            </div>
            <div className="gauge-bar">
              <div className="gauge-fill" style={{ width: `${scalpProgress}%`, background: "#38bdf8" }} />
            </div>
          </div>

          <div className="grid-3">
            <div className={`metric-tile ${stats.total === 0 ? "" : stats.winRatePct >= breakevenWinRatePct ? "ok" : "bad"}`}>
              <span className="metric-label">Win Rate</span>
              <span className="metric-value">{stats.winRatePct.toFixed(1)}%</span>
              <span className="metric-sub">BE {breakevenWinRatePct.toFixed(1)}%</span>
            </div>
            <div className={`metric-tile ${stats.profitFactor >= 1 ? "ok" : stats.total > 0 ? "bad" : ""}`}>
              <span className="metric-label">Profit Factor</span>
              <span className="metric-value">
                {stats.profitFactor === Infinity ? "∞" : stats.profitFactor.toFixed(2)}
              </span>
              <span className="metric-sub">
                {stats.wins}W / {stats.losses}L
              </span>
            </div>
            <div className={`metric-tile ${stats.netPnlUsd > 0 ? "ok" : stats.netPnlUsd < 0 ? "bad" : ""}`}>
              <span className="metric-label">Net P&L</span>
              <span className="metric-value">
                {stats.netPnlUsd >= 0 ? "+" : ""}${stats.netPnlUsd.toFixed(1)}
              </span>
              <span className="metric-sub">Avg {stats.avgHoldSec.toFixed(0)}s</span>
            </div>
          </div>

          <div className="stat-row" style={{ fontSize: 11 }}>
            <span className="stat-row-label">Mode Split (Chop / Trend)</span>
            <span className="stat-row-val">
              CHOP {stats.chopCount} · TREND {stats.trendCount}
            </span>
          </div>
          <div className="stat-row" style={{ fontSize: 11 }}>
            <span className="stat-row-label">Long / Short Split</span>
            <span className="stat-row-val">
              L {stats.longCount} ({stats.longWins}W) · S {stats.shortCount} ({stats.shortWins}W)
            </span>
          </div>
          <div className="stat-row" style={{ fontSize: 11 }}>
            <span className="stat-row-label">Exit Attribution</span>
            <span className="stat-row-val" style={{ fontSize: 10 }}>
              <span className="text-green">TP {stats.tpCount}</span> ·{" "}
              <span className="text-amber">SCR {stats.decayScratchCount}</span> ·{" "}
              <span className="text-cyan">KILL {stats.invalidationCount}</span> ·{" "}
              <span className="text-red">SL {stats.slCount}</span> ·{" "}
              <span>T {stats.timeStopCount}</span>
            </span>
          </div>
          <div className="stat-row" style={{ fontSize: 11 }}>
            <span className="stat-row-label">Passive Limit Fill Rate</span>
            <span className="stat-row-val">
              {limitsPlaced > 0
                ? `${Math.round((limitsFilled / limitsPlaced) * 100)}% (${limitsFilled}/${limitsPlaced}, ${limitsExpired} exp)`
                : "No limits yet"}
            </span>
          </div>
          <div className="stat-row" style={{ fontSize: 11 }}>
            <span className="stat-row-label">Winner MAE (Avg / P90)</span>
            <span className="stat-row-val text-cyan">
              {stats.wins > 0
                ? `-${stats.avgWinnerMaePts.toFixed(2)}pt / -${stats.p90WinnerMaePts.toFixed(2)}pt`
                : "—"}
            </span>
          </div>

          <div className="grid-2" style={{ marginTop: 2 }}>
            <button
              type="button"
              id="export-csv-btn"
              className="btn btn-cyan btn-sm"
              disabled={trades.length === 0}
              onClick={() => exportTradesAsCsv(trades)}
            >
              <Download size={12} /> Export ML CSV
            </button>
            <button
              type="button"
              id="export-json-btn"
              className="btn btn-ghost btn-sm"
              disabled={trades.length === 0}
              onClick={() => exportTradesAsJson(trades)}
            >
              <Download size={12} /> Export JSON
            </button>
          </div>
          <button
            type="button"
            id="reset-day-btn"
            className="btn btn-ghost btn-sm btn-block"
            style={{ color: "#f87171", borderColor: "rgba(239,68,68,0.28)" }}
            onClick={onRequestResetDay}
          >
            <RotateCcw size={12} /> Start New Trading Day
          </button>
        </section>

        {/* Full ML-Ready Trade Journal */}
        <section className="card" id="trade-journal-card">
          <div className="card-header">
            <h2 className="card-title">ML-Ready Trade Journal ({filteredTrades.length})</h2>
            <div style={{ display: "flex", gap: 3 }}>
              {(["ALL", "WIN", "LOSS", "TIME_STOP"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  className={`chip-toggle ${journalFilter === f ? "on" : ""}`}
                  style={{ padding: "2px 5px", fontSize: 9 }}
                  onClick={() => setJournalFilter(f)}
                >
                  {f === "TIME_STOP" ? "TIME" : f}
                </button>
              ))}
            </div>
          </div>

          {filteredTrades.length === 0 ? (
            <div style={{ fontSize: 11.5, color: "#64748b", textAlign: "center", padding: "12px 4px" }}>
              No closed trades yet. Enable <strong>Paper Auto-Trader</strong> on Tab 1/2 or take manual signals in
              Clean Chop to populate your LightGBM-ready dataset.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 340, overflowY: "auto" }}>
              {filteredTrades.map((t) => {
                const expanded = expandedTradeId === t.id;
                return (
                  <div
                    key={t.id}
                    className="journal-row"
                    onClick={() => setExpandedTradeId(expanded ? null : t.id)}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                        <span className={`badge ${t.side === "LONG" ? "green" : "red"}`} style={{ fontSize: 9 }}>
                          {t.side}
                        </span>
                        <span className={`badge ${t.exitReason === "TP" ? "green" : t.exitReason === "SL" ? "red" : "amber"}`} style={{ fontSize: 9 }}>
                          {t.exitReason}
                        </span>
                        <span className="mono text-muted" style={{ fontSize: 10 }}>
                          {t.holdSec.toFixed(0)}s · C{t.confidence}
                        </span>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                        <span className={`mono ${t.win ? "text-green" : "text-red"}`} style={{ fontWeight: 700, fontSize: 12 }}>
                          {t.pnlUsd >= 0 ? "+" : ""}${t.pnlUsd.toFixed(2)}
                        </span>
                        {expanded ? <ChevronUp size={13} color="#64748b" /> : <ChevronDown size={13} color="#64748b" />}
                      </div>
                    </div>

                    <div className="mono text-muted" style={{ fontSize: 10 }}>
                      {t.entryPrice.toFixed(1)} → {t.exitPrice.toFixed(1)} ({t.pnlPts >= 0 ? "+" : ""}
                      {t.pnlPts.toFixed(2)}pt) · {t.lots.toFixed(1)}L · {t.regimeMode}
                    </div>

                    {expanded && (
                      <div
                        style={{
                          marginTop: 4,
                          paddingTop: 6,
                          borderTop: "1px solid #1e293b",
                          display: "grid",
                          gridTemplateColumns: "repeat(3, 1fr)",
                          gap: 5,
                          fontSize: 10,
                        }}
                        className="mono"
                      >
                        <div>Z: {t.features.zScore.toFixed(2)}σ</div>
                        <div>ER: {t.features.efficiencyRatio.toFixed(2)}</div>
                        <div>R²: {t.features.regR2.toFixed(2)}</div>
                        <div>VR4: {(t.features.varianceRatio ?? 1).toFixed(2)}</div>
                        <div>OFI: {(t.features.ofi20 ?? 0).toFixed(2)}</div>
                        <div>Tax: {(t.features.spreadTax * 100).toFixed(1)}%</div>
                        <div>Mode: {t.mode === "TREND_PULLBACK" ? "TREND" : "CHOP"}</div>
                        <div>Fill: {t.entryFillType || "MKT"}</div>
                        <div>MAE: -{t.maxAdversePts.toFixed(1)}pt</div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
