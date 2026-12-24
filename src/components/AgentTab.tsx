import React, { useRef, useState } from "react";
import {
  BrainCircuit,
  Send,
  Newspaper,
  Sliders,
  ScrollText,
  Lock,
  Unlock,
  Volume2,
  VolumeX,
  Zap,
  Trash2,
} from "lucide-react";
import type {
  AgentControls,
  ChatMessage,
  DecisionLogEntry,
  FeedMode,
  SupervisorDirective,
  SupervisorState,
} from "../types/terminal";

interface AgentTabProps {
  supervisor: SupervisorState;
  messages: ChatMessage[];
  aiBusy: boolean;
  onAskSupervisor: (prompt: string) => void;
  onEvaluateHeadline: (headline: string) => void;
  onOverrideDirective: (d: SupervisorDirective) => void;
  onClearMacroBlackout: () => void;
  controls: AgentControls;
  onUpdateControls: (next: AgentControls) => void;
  decisionLog: DecisionLogEntry[];
  onClearLog: () => void;
  feedMode: FeedMode;
  cTraderArmed: boolean;
  onRequestToggleCTraderArm: () => void;
  cooldownRemainingSec: number;
  killSwitchTriggered: boolean;
  onResetKillSwitch: () => void;
}

const QUICK_ACTIONS = [
  "Audit Live Regime",
  "Why Are Trades Blocked?",
  "Review My Win Rate & Drift",
];

function formatTimeBerlinShort(ts: number): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Berlin",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date(ts));
}

export const AgentTab: React.FC<AgentTabProps> = ({
  supervisor,
  messages,
  aiBusy,
  onAskSupervisor,
  onEvaluateHeadline,
  onOverrideDirective,
  onClearMacroBlackout,
  controls,
  onUpdateControls,
  decisionLog,
  onClearLog,
  feedMode,
  cTraderArmed,
  onRequestToggleCTraderArm,
  cooldownRemainingSec,
  killSwitchTriggered,
  onResetKillSwitch,
}) => {
  const [chatInput, setChatInput] = useState("");
  const [headlineInput, setHeadlineInput] = useState("");
  const [feedFilter, setFeedFilter] = useState<"ALL" | "VETO" | "TRADE">("ALL");
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const directiveColor =
    supervisor.directive === "FULL_SIZE"
      ? "green"
      : supervisor.directive === "HALF_SIZE"
        ? "amber"
        : "red";

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim() || aiBusy) return;
    onAskSupervisor(chatInput.trim());
    setChatInput("");
    window.setTimeout(() => chatEndRef.current?.scrollIntoView({ behavior: "smooth" }), 120);
  };

  const handleHeadlineSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!headlineInput.trim()) return;
    onEvaluateHeadline(headlineInput.trim());
    setHeadlineInput("");
  };

  const filteredLog = decisionLog.filter((item) => {
    if (feedFilter === "VETO") return item.kind === "VETO" || item.kind === "BLACKOUT";
    if (feedFilter === "TRADE") return item.kind === "SIGNAL" || item.kind === "TRADE_OPEN" || item.kind === "TRADE_CLOSE";
    return true;
  });

  const qc = controls.quantConfig;
  const setQc = (patch: Partial<typeof qc>) =>
    onUpdateControls({ ...controls, quantConfig: { ...qc, ...patch } });

  return (
    <div className="desktop-two-col">
      {/* LEFT: Layer 2 AI Supervisor & Headline Scanner */}
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <section className="card" id="supervisor-card">
          <div className="card-header">
            <h2 className="card-title">
              <BrainCircuit size={14} color="#38BDF8" /> Layer 2 — AI Supervisor
            </h2>
            <span className={`badge ${directiveColor}`} id="supervisor-directive-badge">
              {supervisor.directive}
            </span>
          </div>

          <div
            style={{
              background: "#0b0f18",
              border: "1px solid #1e293b",
              borderRadius: 8,
              padding: "8px 10px",
              display: "flex",
              flexDirection: "column",
              gap: 5,
            }}
          >
            <div className="stat-row" style={{ fontSize: 11 }}>
              <span className="stat-row-label">Risk Score</span>
              <span className={`stat-row-val text-${directiveColor}`}>
                {supervisor.riskScore} / 100 · {supervisor.source === "GROK_AI" ? "Grok AI" : "Quant Engine"}
              </span>
            </div>
            <div className="gauge-bar">
              <div
                className="gauge-fill"
                style={{
                  width: `${supervisor.riskScore}%`,
                  background:
                    supervisor.riskScore >= 70 ? "#ef4444" : supervisor.riskScore >= 42 ? "#f59e0b" : "#10b981",
                }}
              />
            </div>
            <div style={{ fontSize: 11.5, color: "#cbd5e1", marginTop: 2 }}>{supervisor.rationale}</div>

            {supervisor.manualMacroBlackoutUntil && Date.now() < supervisor.manualMacroBlackoutUntil && (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 4 }}>
                <span className="badge red">15m Macro Blackout Active</span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={onClearMacroBlackout}>
                  Clear
                </button>
              </div>
            )}
          </div>

          {/* Manual Directive Override Pills */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 5 }}>
            {(["FULL_SIZE", "HALF_SIZE", "PAUSE_TREND_RISK"] as SupervisorDirective[]).map((d) => (
              <button
                key={d}
                type="button"
                id={`directive-btn-${d.toLowerCase()}`}
                className={`btn btn-sm ${supervisor.directive === d ? (d === "FULL_SIZE" ? "btn-primary" : d === "HALF_SIZE" ? "btn-amber" : "btn-danger") : "btn-ghost"}`}
                style={{ fontSize: 10 }}
                onClick={() => onOverrideDirective(d)}
              >
                {d === "PAUSE_TREND_RISK" ? "PAUSE" : d.replace("_", " ")}
              </button>
            ))}
          </div>

          {/* Quick Actions */}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
            {QUICK_ACTIONS.map((q) => (
              <button
                key={q}
                type="button"
                className="btn btn-cyan btn-sm"
                disabled={aiBusy}
                onClick={() => onAskSupervisor(q)}
              >
                {q}
              </button>
            ))}
          </div>

          {/* Chat Thread */}
          <div className="chat-messages">
            {messages.map((m) => (
              <div key={m.id} className={`chat-bubble ${m.role}`}>
                {m.content}
                {m.headlineVerdict && (
                  <div style={{ marginTop: 5, display: "flex", gap: 4, flexWrap: "wrap" }}>
                    <span
                      className={`badge ${
                        m.headlineVerdict.severity === "CRITICAL" || m.headlineVerdict.severity === "HIGH"
                          ? "red"
                          : m.headlineVerdict.severity === "MEDIUM"
                            ? "amber"
                            : "green"
                      }`}
                    >
                      {m.headlineVerdict.severity} RISK
                    </span>
                    {m.headlineVerdict.blackoutTriggered && <span className="badge red">15m BLACKOUT ON</span>}
                  </div>
                )}
              </div>
            ))}
            <div ref={chatEndRef} />
          </div>

          <form onSubmit={handleSendChat} style={{ display: "flex", gap: 6 }}>
            <input
              type="text"
              id="supervisor-chat-input"
              className="field field-text"
              placeholder="Ask Supervisor about ER, R², sizing, vetoes..."
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
            />
            <button type="submit" className="btn btn-cyan btn-sm" disabled={aiBusy || !chatInput.trim()} aria-label="Send message">
              <Send size={14} />
            </button>
          </form>
        </section>

        {/* Dedicated Headline Risk Scanner */}
        <section className="card" id="headline-scanner-card">
          <div className="card-header">
            <h2 className="card-title">
              <Newspaper size={13} color="#fbbf24" /> Evaluate News Headline
            </h2>
            <span className="badge amber">Auto 15m Shield</span>
          </div>
          <p style={{ margin: 0, fontSize: 11.5, color: "#94a3b8" }}>
            Paste a breaking macro headline (e.g. CPI surprise, Fed Powell remark, tariff shock). Tier-1/2 shocks
            auto-trigger a 15-minute RED blackout.
          </p>
          <form onSubmit={handleHeadlineSubmit} style={{ display: "flex", flexDirection: "column", gap: 7 }}>
            <input
              type="text"
              id="headline-input"
              className="field field-text"
              placeholder="e.g. US CPI prints hotter than expected, yields spike..."
              value={headlineInput}
              onChange={(e) => setHeadlineInput(e.target.value)}
            />
            <button type="submit" id="evaluate-headline-btn" className="btn btn-amber btn-sm btn-block" disabled={!headlineInput.trim()}>
              Scan Headline & Update Risk Directive
            </button>
          </form>
        </section>
      </div>

      {/* RIGHT: Live Controls, Tuning Sliders, cTrader Safety Gate & Decision Feed */}
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <section className="card" id="agent-controls-card">
          <div className="card-header">
            <h2 className="card-title">
              <Sliders size={13} color="#38BDF8" /> Live Controls & Quant Tuning
            </h2>
          </div>

          <div className="toggle-row">
            <div className="toggle-meta">
              <span className="toggle-title" style={{ display: "flex", alignItems: "center", gap: 5 }}>
                <Zap size={13} color="#10b981" /> Paper Auto-Trader
              </span>
              <span className="toggle-desc">Auto-executes valid MicroSignals & closes on TP / SL / 4m Time-Stop</span>
            </div>
            <button
              type="button"
              id="toggle-paper-autotrader"
              className={`switch ${controls.paperAutoTrader ? "on" : ""}`}
              aria-pressed={controls.paperAutoTrader}
              onClick={() => onUpdateControls({ ...controls, paperAutoTrader: !controls.paperAutoTrader })}
            />
          </div>

          <div className="divider" />

          <div className="toggle-row">
            <div className="toggle-meta">
              <span className="toggle-title" style={{ display: "flex", alignItems: "center", gap: 5 }}>
                {controls.soundChime ? <Volume2 size={13} color="#38bdf8" /> : <VolumeX size={13} color="#64748b" />}
                Web Audio Chime
              </span>
              <span className="toggle-desc">Subtle synth chime on Armed, Signal Fire, TP & SL</span>
            </div>
            <button
              type="button"
              id="toggle-sound-chime"
              className={`switch ${controls.soundChime ? "on" : ""}`}
              aria-pressed={controls.soundChime}
              onClick={() => onUpdateControls({ ...controls, soundChime: !controls.soundChime })}
            />
          </div>

          <div className="divider" />

          <div className="toggle-row">
            <div className="toggle-meta">
              <span className="toggle-title">Trend-Pullback Mode (v2)</span>
              <span className="toggle-desc">Buy dips in TREND_BULL / sell pops in TREND_BEAR instead of blocking</span>
            </div>
            <button
              type="button"
              id="toggle-trend-pullbacks"
              className={`switch ${qc.enableTrendPullbacks ? "on" : ""}`}
              onClick={() => setQc({ enableTrendPullbacks: !qc.enableTrendPullbacks })}
            />
          </div>

          <div className="divider" />

          <div className="toggle-row">
            <div className="toggle-meta">
              <span className="toggle-title">Passive Limit Entry (-{qc.limitOffsetPts.toFixed(2)}pt)</span>
              <span className="toggle-desc">Rest limit inside spread ({qc.limitTtlSec}s TTL) to cut spread tax</span>
            </div>
            <button
              type="button"
              id="toggle-passive-limit"
              className={`switch ${controls.passiveLimitEntry ? "on" : ""}`}
              onClick={() => onUpdateControls({ ...controls, passiveLimitEntry: !controls.passiveLimitEntry })}
            />
          </div>

          <div className="divider" />

          <div className="toggle-row">
            <div className="toggle-meta">
              <span className="toggle-title">Decay-Scratch Exit (@ {qc.decayScratchStartSec}s)</span>
              <span className="toggle-desc">Pull TP to breakeven +0.15pt on stalled trades</span>
            </div>
            <button
              type="button"
              id="toggle-decay-scratch"
              className={`switch ${controls.enableDecayScratch ? "on" : ""}`}
              onClick={() => onUpdateControls({ ...controls, enableDecayScratch: !controls.enableDecayScratch })}
            />
          </div>

          <div className="divider" />

          <div className="toggle-row">
            <div className="toggle-meta">
              <span className="toggle-title">Thesis-Invalidation Kill</span>
              <span className="toggle-desc">Cut chop fades early if opposing toxic shock erupts</span>
            </div>
            <button
              type="button"
              id="toggle-invalidation-kill"
              className={`switch ${controls.enableInvalidationKill ? "on" : ""}`}
              onClick={() => onUpdateControls({ ...controls, enableInvalidationKill: !controls.enableInvalidationKill })}
            />
          </div>

          <div className="divider" />

          {/* Sliders */}
          <div className="slider-row">
            <div className="slider-top">
              <span className="stat-row-label">Min Confidence</span>
              <span className="stat-row-val text-cyan">{qc.minConfidence}%</span>
            </div>
            <input
              type="range"
              className="term-range"
              min={50}
              max={90}
              step={1}
              value={qc.minConfidence}
              onChange={(e) => setQc({ minConfidence: Number(e.target.value) })}
            />
          </div>

          <div className="slider-row">
            <div className="slider-top">
              <span className="stat-row-label">Chop Min Z-Score Stretch</span>
              <span className="stat-row-val text-cyan">{qc.minZScore.toFixed(2)}σ</span>
            </div>
            <input
              type="range"
              className="term-range"
              min={1.4}
              max={3.0}
              step={0.05}
              value={qc.minZScore}
              onChange={(e) => setQc({ minZScore: Number(e.target.value) })}
            />
          </div>

          <div className="slider-row">
            <div className="slider-top">
              <span className="stat-row-label">Trend Pullback Min Z</span>
              <span className="stat-row-val text-cyan">{qc.minTrendPullbackZ.toFixed(2)}σ</span>
            </div>
            <input
              type="range"
              className="term-range"
              min={0.6}
              max={2.0}
              step={0.05}
              value={qc.minTrendPullbackZ}
              onChange={(e) => setQc({ minTrendPullbackZ: Number(e.target.value) })}
            />
          </div>

          <div className="slider-row">
            <div className="slider-top">
              <span className="stat-row-label">Parabolic ER Hard Cap</span>
              <span className="stat-row-val text-cyan">{qc.maxParabolicER.toFixed(2)}</span>
            </div>
            <input
              type="range"
              className="term-range"
              min={0.35}
              max={0.85}
              step={0.01}
              value={qc.maxParabolicER}
              onChange={(e) => setQc({ maxParabolicER: Number(e.target.value) })}
            />
          </div>

          <div className="grid-2" style={{ marginTop: 2 }}>
            <div className="input-group">
              <label className="input-label" htmlFor="cooldown-min-input">
                Cooldown (2L) min
              </label>
              <input
                id="cooldown-min-input"
                type="number"
                min={5}
                max={60}
                className="field"
                value={controls.autoCooldownMinutes}
                onChange={(e) =>
                  onUpdateControls({ ...controls, autoCooldownMinutes: Math.max(1, Number(e.target.value) || 15) })
                }
              />
            </div>
            <div className="input-group">
              <label className="input-label" htmlFor="kill-dd-input">
                Kill-Switch DD %
              </label>
              <input
                id="kill-dd-input"
                type="number"
                min={0.5}
                max={10}
                step={0.5}
                className="field"
                value={controls.dailyDrawdownKillPct}
                onChange={(e) =>
                  onUpdateControls({ ...controls, dailyDrawdownKillPct: Math.max(0.5, Number(e.target.value) || 2.0) })
                }
              />
            </div>
          </div>

          {(cooldownRemainingSec > 0 || killSwitchTriggered) && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "7px 9px",
                borderRadius: 7,
                background: "rgba(239,68,68,0.12)",
                border: "1px solid rgba(239,68,68,0.35)",
                fontSize: 11.5,
              }}
            >
              <span className="text-red">
                {killSwitchTriggered
                  ? "Daily Drawdown Kill-Switch Engaged"
                  : `Loss Cooldown Active (${Math.ceil(cooldownRemainingSec / 60)}m left)`}
              </span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={onResetKillSwitch}>
                Override
              </button>
            </div>
          )}

          <div className="divider" />

          {/* Gated 1-Tap cTrader Execution Switch */}
          <div className="toggle-row">
            <div className="toggle-meta">
              <span className="toggle-title" style={{ display: "flex", alignItems: "center", gap: 5 }}>
                {cTraderArmed ? <Unlock size={13} color="#ef4444" /> : <Lock size={13} color="#94a3b8" />}
                Arm 1-Tap cTrader Bracket
              </span>
              <span className="toggle-desc">
                {feedMode === "CTRADER_LIVE"
                  ? "Locked behind safety modal & hard Gate 2 checks"
                  : "Read-only in Standalone mode (requires cTrader WebView)"}
              </span>
            </div>
            <button
              type="button"
              id="toggle-ctrader-arm"
              className={`switch danger ${cTraderArmed ? "on" : ""}`}
              disabled={feedMode !== "CTRADER_LIVE"}
              onClick={onRequestToggleCTraderArm}
            />
          </div>
        </section>

        {/* Timestamped Live Decision Feed */}
        <section className="card" id="decision-feed-card">
          <div className="card-header">
            <h2 className="card-title">
              <ScrollText size={13} color="#38BDF8" /> Live Decision Feed ({filteredLog.length})
            </h2>
            <div style={{ display: "flex", gap: 4 }}>
              {(["ALL", "VETO", "TRADE"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  className={`chip-toggle ${feedFilter === f ? "on" : ""}`}
                  style={{ padding: "2px 6px", fontSize: 9.5 }}
                  onClick={() => setFeedFilter(f)}
                >
                  {f}
                </button>
              ))}
              <button type="button" className="btn btn-ghost btn-sm" style={{ padding: "2px 6px" }} onClick={onClearLog} aria-label="Clear feed">
                <Trash2 size={11} />
              </button>
            </div>
          </div>

          <div className="feed-list">
            {filteredLog.length === 0 ? (
              <div style={{ fontSize: 11.5, color: "#64748b", padding: 8, textAlign: "center" }}>
                No decision entries match filter yet.
              </div>
            ) : (
              filteredLog.map((entry) => {
                const badgeCls =
                  entry.kind === "VETO" || entry.kind === "BLACKOUT"
                    ? "red"
                    : entry.kind === "SIGNAL" || entry.kind === "TRADE_OPEN"
                      ? "green"
                      : entry.kind === "ARMED"
                        ? "amber"
                        : entry.kind === "TRADE_CLOSE"
                          ? "cyan"
                          : "muted";
                return (
                  <div key={entry.id} className="feed-item">
                    <span className="feed-time">{formatTimeBerlinShort(entry.ts)}</span>
                    <div className="feed-body">
                      <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
                        <span className={`badge ${badgeCls}`} style={{ fontSize: 9, padding: "1px 5px" }}>
                          {entry.code}
                        </span>
                        {entry.count && entry.count > 1 && (
                          <span className="mono text-muted" style={{ fontSize: 9.5 }}>
                            ×{entry.count}
                          </span>
                        )}
                      </div>
                      <div style={{ marginTop: 2 }}>{entry.message}</div>
                      {entry.detail && <div className="feed-detail">{entry.detail}</div>}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
