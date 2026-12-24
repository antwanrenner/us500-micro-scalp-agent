import { DEFAULT_QUANT_CONFIG } from "../engine/quantAgent";
import type {
  AgentControls,
  NewsEvent,
  PersistedDayState,
  RiskSettings,
  SessionGuardrails,
  TradeRecord,
} from "../types/terminal";
import { getBerlinDayKey } from "./riskMath";

const KEYS = {
  risk: "us500_msa_risk_v1",
  controls: "us500_msa_controls_v1",
  guardrails: "us500_msa_guardrails_v1",
  news: "us500_msa_news_v1",
  day: "us500_msa_day_v1",
  overlays: "us500_msa_overlays_v1",
};

export const DEFAULT_RISK_SETTINGS: RiskSettings = {
  equity: 10000,
  leverage: 200,
  contractMultiplier: 1.0,
  priceOverride: 6000.0,
  autoSyncPrice: true,
  spreadOverride: 0.4,
  autoSyncSpread: true,
  targetPct: 0.0005,
  stopPct: 0.0008,
  riskPerTradePct: 0.005,
  dailyScalpTarget: 20,
};

export const DEFAULT_AGENT_CONTROLS: AgentControls = {
  paperAutoTrader: false,
  soundChime: true,
  passiveLimitEntry: true,
  enableDecayScratch: true,
  enableInvalidationKill: true,
  autoCooldownLosses: 2,
  autoCooldownMinutes: 15,
  dailyDrawdownKillPct: 2.0,
  quantConfig: { ...DEFAULT_QUANT_CONFIG },
};

export const DEFAULT_GUARDRAILS: SessionGuardrails = {
  usCashOpen: true,
  icDailyHmr: true,
  icWeekendHmr: true,
};

export function createEmptyDayState(startingEquity = 10000): PersistedDayState {
  return {
    dayKeyBerlin: getBerlinDayKey(),
    startingEquity,
    trades: [],
    consecutiveLosses: 0,
    cooldownUntilTs: null,
    killSwitchTriggered: false,
    killSwitchReason: null,
    limitsPlaced: 0,
    limitsFilled: 0,
    limitsExpired: 0,
  };
}

export function safeLoad<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as T;
    if (typeof fallback === "object" && fallback !== null && typeof parsed === "object" && parsed !== null) {
      return { ...fallback, ...parsed };
    }
    return parsed;
  } catch {
    return fallback;
  }
}

export function safeSave<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export const loadRiskSettings = () => safeLoad<RiskSettings>(KEYS.risk, DEFAULT_RISK_SETTINGS);
export const saveRiskSettings = (v: RiskSettings) => safeSave(KEYS.risk, v);

export const loadAgentControls = (): AgentControls => {
  const loaded = safeLoad<AgentControls>(KEYS.controls, DEFAULT_AGENT_CONTROLS);
  return {
    ...DEFAULT_AGENT_CONTROLS,
    ...loaded,
    quantConfig: { ...DEFAULT_QUANT_CONFIG, ...(loaded.quantConfig || {}) },
  };
};
export const saveAgentControls = (v: AgentControls) => safeSave(KEYS.controls, v);

export const loadGuardrails = () => safeLoad<SessionGuardrails>(KEYS.guardrails, DEFAULT_GUARDRAILS);
export const saveGuardrails = (v: SessionGuardrails) => safeSave(KEYS.guardrails, v);

export const loadNewsEvents = (): NewsEvent[] => {
  try {
    const raw = window.localStorage.getItem(KEYS.news);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};
export const saveNewsEvents = (v: NewsEvent[]) => safeSave(KEYS.news, v);

export const loadDayState = (equity: number): PersistedDayState => {
  const empty = createEmptyDayState(equity);
  const loaded = safeLoad<PersistedDayState>(KEYS.day, empty);
  if (!Array.isArray(loaded.trades)) loaded.trades = [];
  if (typeof loaded.limitsPlaced !== "number") loaded.limitsPlaced = 0;
  if (typeof loaded.limitsFilled !== "number") loaded.limitsFilled = 0;
  if (typeof loaded.limitsExpired !== "number") loaded.limitsExpired = 0;
  return loaded;
};
export const saveDayState = (v: PersistedDayState) => safeSave(KEYS.day, v);

export const loadOverlays = () =>
  safeLoad(KEYS.overlays, { trendlines: true, regChannel: true, bands: true, sr: true });
export const saveOverlays = (v: { trendlines: boolean; regChannel: boolean; bands: boolean; sr: boolean }) =>
  safeSave(KEYS.overlays, v);

// --- ML-Ready Dataset Exporters (CSV & JSON for LightGBM meta-labeling) ---

function escapeCsv(val: unknown): string {
  const s = String(val ?? "");
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function exportTradesAsCsv(trades: TradeRecord[]): void {
  const headers = [
    "trade_id",
    "signal_id",
    "entry_ts",
    "exit_ts",
    "hold_sec",
    "side",
    "signal_mode",
    "entry_fill_type",
    "source",
    "regime_mode",
    "supervisor_directive",
    "sizing_tier",
    "lots",
    "entry_price",
    "exit_price",
    "tp_price",
    "sl_price",
    "pnl_pts",
    "pnl_usd",
    "r_multiple",
    "exit_reason",
    "max_favorable_pts",
    "max_adverse_pts",
    "confidence",
    "f_mid",
    "f_spread",
    "f_spread_tax",
    "f_fair_value",
    "f_z_score",
    "f_trend_z",
    "f_dist_pct",
    "f_efficiency_ratio",
    "f_reg_slope",
    "f_reg_r2",
    "f_variance_ratio",
    "f_ofi_20",
    "f_intensity_ratio",
    "f_impulse_30s_pct",
    "f_market_mode",
    "f_near_structure",
    "f_swept_liquidity",
    "reasons",
    "label_win",
  ];

  const rows = trades.map((t) => [
    t.id,
    t.signalId,
    new Date(t.entryTs).toISOString(),
    new Date(t.exitTs).toISOString(),
    t.holdSec.toFixed(1),
    t.side,
    t.mode || t.features.signalMode || "CHOP_FADE",
    t.entryFillType || "MARKET",
    t.source,
    t.regimeMode,
    t.supervisorDirective,
    t.sizingTier,
    t.lots.toFixed(1),
    t.entryPrice.toFixed(2),
    t.exitPrice.toFixed(2),
    t.tp.toFixed(2),
    t.sl.toFixed(2),
    t.pnlPts.toFixed(2),
    t.pnlUsd.toFixed(2),
    t.rMultiple.toFixed(3),
    t.exitReason,
    t.maxFavorablePts.toFixed(2),
    t.maxAdversePts.toFixed(2),
    t.confidence,
    t.features.mid.toFixed(2),
    t.features.spread.toFixed(2),
    t.features.spreadTax.toFixed(4),
    t.features.fairValue.toFixed(2),
    t.features.zScore.toFixed(4),
    (t.features.trendZ ?? 0).toFixed(4),
    t.features.distPct.toFixed(6),
    t.features.efficiencyRatio.toFixed(4),
    t.features.regSlope.toFixed(5),
    t.features.regR2.toFixed(4),
    (t.features.varianceRatio ?? 1).toFixed(4),
    (t.features.ofi20 ?? 0).toFixed(4),
    t.features.intensityRatio.toFixed(4),
    t.features.impulse30sPct.toFixed(6),
    t.features.marketMode ?? "CHOP",
    t.features.nearStructure ? 1 : 0,
    t.features.sweptLiquidity ? 1 : 0,
    t.reasons.join(" | "),
    t.win ? 1 : 0,
  ]);

  const csv = [headers.join(","), ...rows.map((r) => r.map(escapeCsv).join(","))].join("\n");
  triggerDownload(csv, `us500-ml-trades-${getBerlinDayKey()}.csv`, "text/csv;charset=utf-8");
}

export function exportTradesAsJson(trades: TradeRecord[]): void {
  const payload = {
    instrument: "US500",
    exportedAt: new Date().toISOString(),
    schemaVersion: "1.0",
    count: trades.length,
    trades,
  };
  triggerDownload(
    JSON.stringify(payload, null, 2),
    `us500-ml-trades-${getBerlinDayKey()}.json`,
    "application/json;charset=utf-8"
  );
}

function triggerDownload(content: string, filename: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
