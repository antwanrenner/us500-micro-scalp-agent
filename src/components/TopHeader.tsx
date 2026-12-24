import React, { useEffect, useState } from "react";
import { Activity, ShieldAlert, Radio, Cpu } from "lucide-react";
import type { EngineSnapshot } from "../engine/quantAgent";
import type { FeedMode, SimRegime, SupervisorDirective } from "../types/terminal";
import { getZonedParts } from "../utils/riskMath";

interface TopHeaderProps {
  snapshot: EngineSnapshot | null;
  feedMode: FeedMode;
  simRegime: SimRegime;
  onChangeRegime: (regime: SimRegime) => void;
  directive: SupervisorDirective;
}

const REGIMES: { id: SimRegime; label: string; cls: string }[] = [
  { id: "CLEAN_CHOP", label: "Clean Chop", cls: "chop" },
  { id: "UPTREND_DRIFT", label: "Uptrend Drift", cls: "drift" },
  { id: "TOXIC_SPIKE", label: "Toxic Spike", cls: "spike" },
  { id: "WIDE_SPREAD", label: "Wide Spread", cls: "spread" },
];

export const TopHeader: React.FC<TopHeaderProps> = ({
  snapshot,
  feedMode,
  simRegime,
  onChangeRegime,
  directive,
}) => {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const berlin = getZonedParts(now, "Europe/Berlin");
  const ny = getZonedParts(now, "America/New_York");

  const regime = snapshot?.regime ?? "AMBER";
  const bannerClass = regime === "GREEN" ? "green" : regime === "RED" ? "red" : "amber";

  let headline = "WARMING UP";
  let reasonText = "Collecting initial 50-tick bars";
  if (snapshot) {
    if (snapshot.regime === "RED") {
      headline = `RED: VETOED — ${snapshot.vetoCode || "LOCKED"}`;
      reasonText = snapshot.vetoReason || "Protective shield engaged";
    } else if (snapshot.status === "ARMED_LONG") {
      headline =
        snapshot.marketMode === "TREND_BULL"
          ? "AMBER: ARMED LONG — TREND DIP"
          : "AMBER: ARMED LONG — CHOP FADE";
      reasonText = `Stretched ${snapshot.marketMode === "TREND_BULL" ? snapshot.trendZ.toFixed(2) : snapshot.zScore.toFixed(2)}σ · OFI ${snapshot.ofi20 >= 0 ? "+" : ""}${snapshot.ofi20.toFixed(2)}`;
    } else if (snapshot.status === "ARMED_SHORT") {
      headline =
        snapshot.marketMode === "TREND_BEAR"
          ? "AMBER: ARMED SHORT — TREND POP"
          : "AMBER: ARMED SHORT — CHOP FADE";
      reasonText = `Stretched ${snapshot.marketMode === "TREND_BEAR" ? snapshot.trendZ.toFixed(2) : snapshot.zScore.toFixed(2)}σ · OFI ${snapshot.ofi20 >= 0 ? "+" : ""}${snapshot.ofi20.toFixed(2)}`;
    } else if (snapshot.marketMode === "TREND_BULL") {
      headline = "GREEN: TREND BULL — LONG DIPS ONLY";
      reasonText = `VR ${snapshot.varianceRatio.toFixed(2)} · R² ${snapshot.regR2.toFixed(2)} · Buying pullbacks`;
    } else if (snapshot.marketMode === "TREND_BEAR") {
      headline = "GREEN: TREND BEAR — SHORT POPS ONLY";
      reasonText = `VR ${snapshot.varianceRatio.toFixed(2)} · R² ${snapshot.regR2.toFixed(2)} · Selling bounces`;
    } else if (snapshot.marketMode === "RANDOM_WALK") {
      headline = "AMBER: RANDOM WALK — HALF SIZE";
      reasonText = `VR(4) ${snapshot.varianceRatio.toFixed(2)} ≈ 1.0 · Deeper stretch required`;
    } else {
      headline = "GREEN: CHOP — TWO-WAY FADE";
      reasonText = `VR(4) ${snapshot.varianceRatio.toFixed(2)} · ER ${snapshot.efficiencyRatio.toFixed(2)} · Hunting noise`;
    }
  }

  return (
    <header className="top-header" id="terminal-header">
      <div className="brand-row">
        <div className="brand-left">
          <Activity size={17} color="#38BDF8" strokeWidth={2.3} />
          <div style={{ minWidth: 0 }}>
            <h1 className="brand-title">US500 Micro-Scalp Agent</h1>
            <div className="brand-sub">ADAPTIVE v2 · 0.05% · 1:200 · {directive}</div>
          </div>
        </div>
        <div className={`mode-pill ${feedMode === "CTRADER_LIVE" ? "live" : "sim"}`} id="feed-mode-pill">
          {feedMode === "CTRADER_LIVE" ? (
            <>
              <Radio size={11} /> cTrader Live
            </>
          ) : (
            <>
              <Cpu size={11} /> Standalone Sim
            </>
          )}
        </div>
      </div>

      <div className="clocks-row">
        <div className="clock-pair">
          <span className="clock-chip">
            BER <strong>{berlin.timeStr}</strong> {berlin.tzName}
          </span>
          <span className="clock-chip">
            NYC <strong>{ny.timeStr}</strong> ET
          </span>
        </div>
        <span className="clock-chip">
          SPRD <strong>{snapshot ? snapshot.spread.toFixed(2) : "—"}</strong>pt
        </span>
      </div>

      <div className={`gate-banner ${bannerClass}`} id="gate-banner" role="status" aria-live="polite">
        <div className="gate-banner-left">
          <span className={`gate-dot ${snapshot?.regime === "GREEN" ? "pulse-dot" : ""}`} />
          <div style={{ minWidth: 0 }}>
            <div className="gate-headline">{headline}</div>
            <div className="gate-reason">{reasonText}</div>
          </div>
        </div>
        <div className="gate-price">
          <div className="gate-price-main">{snapshot ? snapshot.mid.toFixed(1) : "6000.0"}</div>
          <div className="gate-price-sub">
            {snapshot ? `${snapshot.bid.toFixed(1)} / ${snapshot.ask.toFixed(1)}` : "BID / ASK"}
          </div>
        </div>
      </div>

      {feedMode === "STANDALONE" ? (
        <div className="regime-bar" role="group" aria-label="Simulator regime switcher">
          {REGIMES.map((r) => (
            <button
              key={r.id}
              id={`sim-regime-${r.id.toLowerCase()}`}
              type="button"
              className={`regime-pill ${r.cls} ${simRegime === r.id ? "active" : ""}`}
              onClick={() => onChangeRegime(r.id)}
            >
              {r.label}
            </button>
          ))}
        </div>
      ) : (
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 10.5, color: "#94a3b8" }}>
          <ShieldAlert size={12} color="#10b981" />
          Connected to IC Markets cTrader WebView feed. Simulator switcher hidden in live mode.
        </div>
      )}
    </header>
  );
};
