import type { MarketMode, MicroSignal, QuantConfig, SignalMode } from "../engine/quantAgent";

export type TabId = "radar" | "agent" | "risk" | "session";

export type SimRegime = "CLEAN_CHOP" | "UPTREND_DRIFT" | "TOXIC_SPIKE" | "WIDE_SPREAD";

export type FeedMode = "STANDALONE" | "CTRADER_LIVE";

export type SupervisorDirective = "FULL_SIZE" | "HALF_SIZE" | "PAUSE_TREND_RISK";

export interface ChartOverlays {
  trendlines: boolean;
  regChannel: boolean;
  bands: boolean;
  sr: boolean;
}

export interface RiskSettings {
  equity: number;
  leverage: number;
  contractMultiplier: number; // $ per point per 1.0 lot (IC Markets US500 typically $1/pt)
  priceOverride: number;
  autoSyncPrice: boolean;
  spreadOverride: number;
  autoSyncSpread: boolean;
  targetPct: number; // e.g., 0.0005 (0.05%)
  stopPct: number;   // e.g., 0.0008 (0.08%)
  riskPerTradePct: number; // e.g., 0.005 (0.50%)
  dailyScalpTarget: number; // e.g., 20
}

export interface AgentControls {
  paperAutoTrader: boolean;
  soundChime: boolean;
  passiveLimitEntry: boolean;   // v2: rest limit order inside spread (saves ~0.15pt drag)
  enableDecayScratch: boolean;  // v2: tighten TP to BE+0.15pt after 90s
  enableInvalidationKill: boolean; // v2: cut early on toxic shock / thesis break
  autoCooldownLosses: number;   // consecutive losses trigger (default 2)
  autoCooldownMinutes: number;  // default 15
  dailyDrawdownKillPct: number; // default 2.0 (represents -2.0%)
  quantConfig: QuantConfig;
}

export interface PendingLimitOrder {
  id: string;
  signalId: string;
  side: "LONG" | "SHORT";
  mode: SignalMode;
  limitPrice: number;
  marketEntry: number;
  tp: number;
  sl: number;
  timeStopSec: number;
  lots: number;
  placedAtTs: number;
  expiresAtTs: number;
  confidence: number;
  sizingTier: "FULL" | "HALF";
  supervisorDirective: SupervisorDirective;
  regimeMode: SimRegime;
  reasons: string[];
  features: MicroSignal["features"];
  source: "PAPER_AUTO" | "PAPER_MANUAL";
}

export interface OpenPosition {
  id: string;
  signalId: string;
  side: "LONG" | "SHORT";
  mode: SignalMode;
  entryFillType: "MARKET" | "LIMIT";
  entryPrice: number;
  entryMid: number;
  entryTs: number;
  tp: number;
  originalTp: number;
  sl: number;
  decayActive: boolean;
  timeStopSec: number;
  lots: number;
  confidence: number;
  sizingTier: "FULL" | "HALF";
  supervisorDirective: SupervisorDirective;
  regimeMode: SimRegime;
  marketMode: MarketMode;
  reasons: string[];
  features: MicroSignal["features"];
  source: "PAPER_AUTO" | "PAPER_MANUAL" | "CTRADER_LIVE";
  unrealizedPts: number;
  unrealizedUsd: number;
  maxFavorablePts: number;
  maxAdversePts: number;
}

export type ExitReason =
  | "TP"
  | "SL"
  | "DECAY_SCRATCH"
  | "INVALIDATION"
  | "TIME_STOP"
  | "MANUAL"
  | "KILL_SWITCH";

export interface TradeRecord {
  id: string;
  signalId: string;
  side: "LONG" | "SHORT";
  mode: SignalMode;
  entryFillType: "MARKET" | "LIMIT";
  entryTs: number;
  exitTs: number;
  holdSec: number;
  entryPrice: number;
  exitPrice: number;
  tp: number;
  sl: number;
  lots: number;
  pnlPts: number;
  pnlUsd: number;
  rMultiple: number;
  win: boolean;
  exitReason: ExitReason;
  confidence: number;
  sizingTier: "FULL" | "HALF";
  supervisorDirective: SupervisorDirective;
  regimeMode: SimRegime;
  source: "PAPER_AUTO" | "PAPER_MANUAL" | "CTRADER_LIVE";
  reasons: string[];
  maxFavorablePts: number;
  maxAdversePts: number;
  features: MicroSignal["features"];
}

export interface DecisionLogEntry {
  id: string;
  ts: number;
  kind: "SIGNAL" | "VETO" | "ARMED" | "TRADE_OPEN" | "TRADE_CLOSE" | "LIMIT" | "SUPERVISOR" | "BLACKOUT" | "SYSTEM";
  code: string;
  message: string;
  detail?: string;
  count?: number;
}

export interface SupervisorState {
  directive: SupervisorDirective;
  rationale: string;
  updatedAt: number;
  source: "GROK_AI" | "QUANT_FALLBACK";
  riskScore: number; // 0-100 risk intensity
  manualMacroBlackoutUntil: number | null;
  manualMacroReason: string | null;
}

export interface ChatMessage {
  id: string;
  ts: number;
  role: "user" | "assistant";
  content: string;
  directive?: SupervisorDirective;
  source?: "GROK_AI" | "QUANT_FALLBACK";
  headlineVerdict?: {
    severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
    blackoutTriggered: boolean;
    keywords: string[];
  };
}

export interface NewsEvent {
  id: string;
  label: string;
  timeBerlin: string; // HH:mm in Europe/Berlin
  dateIso: string;    // YYYY-MM-DD in Europe/Berlin
  enabled: boolean;
  impact: "HIGH" | "MEDIUM";
  bufferBeforeMin: number;
  bufferAfterMin: number;
  source: "PRESET" | "CUSTOM" | "HEADLINE";
  expiresAtTs?: number;
}

export interface SessionGuardrails {
  usCashOpen: boolean;       // 09:25 - 09:45 ET
  icDailyHmr: boolean;       // 16:30 - 18:15 ET
  icWeekendHmr: boolean;     // Fri 15:00 ET -> Sun 18:30 ET
}

export interface ActiveBlackout {
  active: boolean;
  code: string;
  label: string;
  untilTs: number | null;
}

export interface CTraderAccountInfo {
  balance: number;
  equity: number;
  margin: number;
  leverage: number;
  accountId: string;
  currency: string;
  connected: boolean;
  todayDealsCount: number;
}

export interface PersistedDayState {
  dayKeyBerlin: string;
  startingEquity: number;
  trades: TradeRecord[];
  consecutiveLosses: number;
  cooldownUntilTs: number | null;
  killSwitchTriggered: boolean;
  killSwitchReason: string | null;
  limitsPlaced: number;
  limitsFilled: number;
  limitsExpired: number;
}
