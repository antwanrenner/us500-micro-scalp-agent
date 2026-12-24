import React from "react";
import { Calculator, AlertTriangle, ShieldCheck, RefreshCw } from "lucide-react";
import type { RiskSettings } from "../types/terminal";
import type { RiskCalculation } from "../utils/riskMath";

interface RiskTabProps {
  settings: RiskSettings;
  onUpdate: (next: RiskSettings) => void;
  calc: RiskCalculation;
  liveMid?: number;
  liveSpread?: number;
}

export const RiskTab: React.FC<RiskTabProps> = ({
  settings,
  onUpdate,
  calc,
  liveMid,
  liveSpread,
}) => {
  const patch = (p: Partial<RiskSettings>) => onUpdate({ ...settings, ...p });

  return (
    <div className="desktop-two-col">
      {/* LEFT: Editable Parameters */}
      <section className="card" id="risk-inputs-card">
        <div className="card-header">
          <h2 className="card-title">
            <Calculator size={13} color="#38BDF8" /> 1:200 Sizing Parameters
          </h2>
          <span className="badge muted">Persisted locally</span>
        </div>

        <div className="grid-2">
          <div className="input-group">
            <label className="input-label" htmlFor="risk-equity">
              Account Equity ($)
            </label>
            <input
              id="risk-equity"
              type="number"
              min={100}
              step={100}
              className="field"
              value={settings.equity}
              onChange={(e) => patch({ equity: Math.max(100, Number(e.target.value) || 0) })}
            />
          </div>

          <div className="input-group">
            <label className="input-label" htmlFor="risk-leverage">
              Leverage (1:X)
            </label>
            <input
              id="risk-leverage"
              type="number"
              min={1}
              max={500}
              step={10}
              className="field"
              value={settings.leverage}
              onChange={(e) => patch({ leverage: Math.max(1, Number(e.target.value) || 200) })}
            />
          </div>

          <div className="input-group">
            <label className="input-label" htmlFor="risk-mult">
              Multiplier ($/pt/lot)
            </label>
            <input
              id="risk-mult"
              type="number"
              min={0.1}
              step={0.1}
              className="field"
              value={settings.contractMultiplier}
              onChange={(e) => patch({ contractMultiplier: Math.max(0.1, Number(e.target.value) || 1) })}
            />
          </div>

          <div className="input-group">
            <label className="input-label" htmlFor="risk-daily-target">
              Daily Scalp Target
            </label>
            <input
              id="risk-daily-target"
              type="number"
              min={1}
              max={200}
              step={1}
              className="field"
              value={settings.dailyScalpTarget}
              onChange={(e) => patch({ dailyScalpTarget: Math.max(1, Number(e.target.value) || 20) })}
            />
          </div>

          <div className="input-group">
            <label className="input-label" htmlFor="risk-price">
              <span>US500 Price</span>
              <button
                type="button"
                className={`chip-toggle ${settings.autoSyncPrice ? "on" : ""}`}
                style={{ padding: "1px 5px", fontSize: 8.5 }}
                onClick={() => patch({ autoSyncPrice: !settings.autoSyncPrice, priceOverride: liveMid || settings.priceOverride })}
              >
                <RefreshCw size={8} /> {settings.autoSyncPrice ? "SYNC" : "EDIT"}
              </button>
            </label>
            <input
              id="risk-price"
              type="number"
              step={0.1}
              disabled={settings.autoSyncPrice}
              className="field"
              value={settings.autoSyncPrice ? calc.price.toFixed(1) : settings.priceOverride}
              onChange={(e) => patch({ priceOverride: Math.max(100, Number(e.target.value) || 6000) })}
            />
          </div>

          <div className="input-group">
            <label className="input-label" htmlFor="risk-spread">
              <span>Spread (pts)</span>
              <button
                type="button"
                className={`chip-toggle ${settings.autoSyncSpread ? "on" : ""}`}
                style={{ padding: "1px 5px", fontSize: 8.5 }}
                onClick={() => patch({ autoSyncSpread: !settings.autoSyncSpread, spreadOverride: liveSpread ?? settings.spreadOverride })}
              >
                <RefreshCw size={8} /> {settings.autoSyncSpread ? "SYNC" : "EDIT"}
              </button>
            </label>
            <input
              id="risk-spread"
              type="number"
              step={0.05}
              min={0}
              disabled={settings.autoSyncSpread}
              className="field"
              value={settings.autoSyncSpread ? calc.spread.toFixed(2) : settings.spreadOverride}
              onChange={(e) => patch({ spreadOverride: Math.max(0, Number(e.target.value) || 0) })}
            />
          </div>

          <div className="input-group">
            <label className="input-label" htmlFor="risk-tp-pct">
              Target % (default 0.05)
            </label>
            <input
              id="risk-tp-pct"
              type="number"
              step={0.01}
              min={0.01}
              max={1}
              className="field"
              value={(settings.targetPct * 100).toFixed(2)}
              onChange={(e) => patch({ targetPct: Math.max(0.0001, (Number(e.target.value) || 0.05) / 100) })}
            />
          </div>

          <div className="input-group">
            <label className="input-label" htmlFor="risk-sl-pct">
              Stop % (default 0.08)
            </label>
            <input
              id="risk-sl-pct"
              type="number"
              step={0.01}
              min={0.02}
              max={2}
              className="field"
              value={(settings.stopPct * 100).toFixed(2)}
              onChange={(e) => patch({ stopPct: Math.max(0.0002, (Number(e.target.value) || 0.08) / 100) })}
            />
          </div>
        </div>

        <div className="input-group">
          <label className="input-label" htmlFor="risk-per-trade">
            <span>Risk per Trade %</span>
            <span className="mono text-cyan">Budget: ${calc.riskBudgetUsd.toFixed(2)}</span>
          </label>
          <input
            id="risk-per-trade"
            type="range"
            className="term-range"
            min={0.1}
            max={2.0}
            step={0.05}
            value={settings.riskPerTradePct * 100}
            onChange={(e) => patch({ riskPerTradePct: Number(e.target.value) / 100 })}
          />
          <div className="stat-row" style={{ fontSize: 10.5, color: "#64748b" }}>
            <span>0.10%</span>
            <span className="mono text-primary">{(settings.riskPerTradePct * 100).toFixed(2)}%</span>
            <span>2.00%</span>
          </div>
        </div>
      </section>

      {/* RIGHT: Live Calculated Output Cards */}
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {/* Spread Tax Alert */}
        <div
          className={`gate-banner ${calc.spreadTaxWarning ? "red" : "green"}`}
          id="spread-tax-banner"
        >
          <div className="gate-banner-left">
            {calc.spreadTaxWarning ? (
              <AlertTriangle size={16} color="#f87171" />
            ) : (
              <ShieldCheck size={16} color="#34d399" />
            )}
            <div>
              <div className="gate-headline">
                SPREAD TAX: {calc.spreadTaxPct.toFixed(1)}% {calc.spreadTaxWarning ? "(EXCESSIVE > 15%)" : "(HEALTHY ≤ 15%)"}
              </div>
              <div className="gate-reason">
                {calc.spread.toFixed(2)} pt spread on {calc.targetPts.toFixed(2)} pt target
              </div>
            </div>
          </div>
        </div>

        <section className="card">
          <div className="card-header">
            <h2 className="card-title">Calculated Position Sizing</h2>
            <span className="badge cyan">0.1 Lot Step</span>
          </div>

          <div className="grid-2">
            <div className="metric-tile ok">
              <span className="metric-label">Recommended Size</span>
              <span className="metric-value" style={{ fontSize: 18 }}>
                {calc.recommendedLots.toFixed(1)} lots
              </span>
              <span className="metric-sub">
                Raw {calc.rawLots.toFixed(2)} · HALF {calc.halfLots.toFixed(1)}
              </span>
            </div>

            <div className={`metric-tile ${calc.breakevenWinRatePct > 70 ? "bad" : "warn"}`}>
              <span className="metric-label">Breakeven Win Rate</span>
              <span className="metric-value" style={{ fontSize: 18 }}>
                {calc.breakevenWinRatePct.toFixed(1)}%
              </span>
              <span className="metric-sub">Eff. R:R {calc.effectiveRR.toFixed(2)}R</span>
            </div>

            <div className="metric-tile ok">
              <span className="metric-label">Target / Net Win</span>
              <span className="metric-value">+{calc.targetPts.toFixed(2)} pt</span>
              <span className="metric-sub">
                Net {calc.netWinPts.toFixed(2)} pt (+${calc.netProfitAtTpUsd.toFixed(2)})
              </span>
            </div>

            <div className="metric-tile bad">
              <span className="metric-label">Stop / Net Loss</span>
              <span className="metric-value">-{calc.stopPts.toFixed(2)} pt</span>
              <span className="metric-sub">
                Net {calc.netLossPts.toFixed(2)} pt (-${calc.netLossAtSlUsd.toFixed(2)})
              </span>
            </div>
          </div>
        </section>

        <section className="card">
          <div className="card-header">
            <h2 className="card-title">Margin & IC Markets 50% Stop-Out</h2>
            <span className="badge muted">1:{settings.leverage}</span>
          </div>

          <div className="stat-row">
            <span className="stat-row-label">Margin Required</span>
            <span className="stat-row-val">
              ${calc.marginRequiredUsd.toFixed(2)} ({calc.marginPctOfEquity.toFixed(1)}% equity)
            </span>
          </div>
          <div className="stat-row">
            <span className="stat-row-label">Return on Margin per TP</span>
            <span className="stat-row-val text-green">+{calc.returnOnMarginPct.toFixed(1)}%</span>
          </div>
          <div className="stat-row">
            <span className="stat-row-label">Adverse Move to 50% Stop-Out (this size)</span>
            <span className="stat-row-val text-cyan">
              {calc.adversePctToStopOut.toFixed(2)}% ({calc.adversePtsToStopOut.toFixed(1)} pt)
            </span>
          </div>
          <div className="stat-row">
            <span className="stat-row-label">Full-Margin Stop-Out Distance (100% used)</span>
            <span className="stat-row-val text-red">
              {calc.maxMarginMoveToStopOutPct.toFixed(2)}% ({calc.maxMarginPtsToStopOut.toFixed(1)} pt)
            </span>
          </div>

          <div className="divider" />
          <p style={{ margin: 0, fontSize: 11, color: "#94a3b8", lineHeight: 1.45 }}>
            At <strong>1:200 leverage</strong>, a 0.05% win yields{" "}
            <span className="text-green">+10.0%</span> on used margin, while an unhedged{" "}
            <span className="text-red">0.25%</span> trend spike consumes 50% of margin — triggering IC Markets stop-out
            if over-levered. That is why Layer 1 prioritizes vetoing toxic flow and directional drift before entry.
          </p>
        </section>
      </div>
    </div>
  );
};
