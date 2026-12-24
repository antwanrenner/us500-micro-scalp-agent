import type { EngineSnapshot } from "./quantAgent";
import type {
  ActiveBlackout,
  DecisionLogEntry,
  SupervisorDirective,
  TradeRecord,
} from "../types/terminal";
import { computeDailyStats } from "../utils/riskMath";

export interface SupervisorContext {
  snapshot: EngineSnapshot | null;
  trades: TradeRecord[];
  decisionLog: DecisionLogEntry[];
  activeBlackout: ActiveBlackout;
  breakevenWinRatePct: number;
  consecutiveLosses: number;
  dayPnlUsd: number;
  equity: number;
}

export interface SupervisorResponse {
  directive: SupervisorDirective;
  rationale: string;
  reply: string;
  riskScore: number;
  source: "GROK_AI" | "QUANT_FALLBACK";
  headlineVerdict?: {
    severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
    blackoutTriggered: boolean;
    keywords: string[];
  };
}

const CRITICAL_KEYWORDS = [
  "fomc", "fed ", "powell", "rate decision", "rate cut", "rate hike", "cpi", "nfp",
  "nonfarm", "non-farm", "payrolls", "flash crash", "emergency", "circuit breaker",
  "war", "missile", "invasion", "tariff", "default", "bank failure", "downgrade",
];

const HIGH_KEYWORDS = [
  "ppi", "pce", "ism", "gdp", "retail sales", "jobless", "unemployment", "inflation",
  "treasury yield", "10-year", "vix", "spike", "selloff", "sell-off", "guidance",
  "earnings miss", "recession", "stagflation", "opec", "sanctions", "boj", "ecb",
];

const MEDIUM_KEYWORDS = [
  "consumer confidence", "pmi", "durable goods", "housing", "beige book", "auction",
  "fed speaker", "minutes", "debt ceiling", "stimulus", "china", "oil", "dollar",
];

export function evaluateHeadlineRisk(headline: string): SupervisorResponse {
  const lower = ` ${headline.toLowerCase()} `;
  const criticalHits = CRITICAL_KEYWORDS.filter((k) => lower.includes(k)).map((k) => k.trim().toUpperCase());
  const highHits = HIGH_KEYWORDS.filter((k) => lower.includes(k)).map((k) => k.trim().toUpperCase());
  const mediumHits = MEDIUM_KEYWORDS.filter((k) => lower.includes(k)).map((k) => k.trim().toUpperCase());

  const keywords = [...new Set([...criticalHits, ...highHits, ...mediumHits])];

  if (criticalHits.length > 0 || highHits.length >= 2) {
    return {
      directive: "PAUSE_TREND_RISK",
      rationale: `Macro shock headline (${keywords.slice(0, 3).join(", ")}) — 15m RED blackout engaged.`,
      reply: `CRITICAL MACRO RISK detected [${keywords.slice(0, 4).join(", ")}].\n\nAt 1:200 leverage, a 0.25% index jump consumes 50% of margin (IC Markets stop-out level). Mean-reversion fails immediately during repricing.\n\nAction: Triggered a 15-minute RED Macro Blackout and switched directive to PAUSE_TREND_RISK. Wait until tick intensity normalizes below 1.5x median and spread tax drops under 15%.`,
      riskScore: 95,
      source: "QUANT_FALLBACK",
      headlineVerdict: { severity: "CRITICAL", blackoutTriggered: true, keywords },
    };
  }

  if (highHits.length === 1) {
    return {
      directive: "PAUSE_TREND_RISK",
      rationale: `High-impact headline (${highHits[0]}) — 15m RED macro blackout engaged.`,
      reply: `HIGH MACRO RISK detected [${keywords.join(", ")}].\n\nPotential directional impulse exceeds the 0.08% 30s safety cap. Action: Triggered a 15-minute RED Macro Blackout and set directive to PAUSE_TREND_RISK until post-release spread and ER stabilize.`,
      riskScore: 80,
      source: "QUANT_FALLBACK",
      headlineVerdict: { severity: "HIGH", blackoutTriggered: true, keywords },
    };
  }

  if (mediumHits.length > 0) {
    return {
      directive: "HALF_SIZE",
      rationale: `Moderate macro catalyst (${mediumHits.join(", ")}) — throttling to HALF_SIZE.`,
      reply: `MEDIUM RISK detected [${keywords.join(", ")}].\n\nNot a hard blackout, but headline flow can nudge regression R² higher. Action: Set directive to HALF_SIZE to protect daily equity while monitoring Gate 2 ER and Tick Intensity.`,
      riskScore: 55,
      source: "QUANT_FALLBACK",
      headlineVerdict: { severity: "MEDIUM", blackoutTriggered: false, keywords },
    };
  }

  return {
    directive: "FULL_SIZE",
    rationale: "No tier-1/2 macro shock keywords detected. Standard Gate 2 controls remain active.",
    reply: `LOW MACRO RISK — "${headline.slice(0, 72)}${headline.length > 72 ? "…" : ""}" shows no tier-1 USD macro shock triggers (CPI/FOMC/NFP/PPI/ISM/Powell/geopolitical).\n\nNo blackout triggered. Layer 1 continues scanning with normal Gate 2 toxic-flow and spread-tax protection.`,
    riskScore: 22,
    source: "QUANT_FALLBACK",
    headlineVerdict: { severity: "LOW", blackoutTriggered: false, keywords: [] },
  };
}

/**
 * Attempt optional built-in host AI endpoint (zero external API key required);
 * gracefully falls back to deterministic quantitative supervisor engine in milliseconds.
 */
async function tryGrokHostAPI(prompt: string, ctx: SupervisorContext): Promise<string | null> {
  try {
    const w = window as unknown as Record<string, unknown>;
    const hostAi = w.grokAI as { ask?: (input: string) => Promise<string> } | undefined;
    if (hostAi && typeof hostAi.ask === "function") {
      const compactContext = JSON.stringify({
        regime: ctx.snapshot?.regime,
        status: ctx.snapshot?.status,
        vetoCode: ctx.snapshot?.vetoCode,
        zScore: ctx.snapshot?.zScore?.toFixed(2),
        er: ctx.snapshot?.efficiencyRatio?.toFixed(2),
        r2: ctx.snapshot?.regR2?.toFixed(2),
        spreadTaxPct: ctx.snapshot ? (ctx.snapshot.spreadTax * 100).toFixed(1) : null,
        impulse30sPct: ctx.snapshot ? (ctx.snapshot.impulse30sPct * 100).toFixed(3) : null,
        trades: ctx.trades.length,
        dayPnlUsd: ctx.dayPnlUsd.toFixed(2),
      });
      const res = await hostAi.ask(`US500 0.05% micro-scalp supervisor. Live state: ${compactContext}. User: ${prompt}`);
      if (typeof res === "string" && res.trim().length > 0) {
        return res.trim();
      }
    }
  } catch {
    // Offline or host API not exposed — fall through to quantitative engine
  }
  return null;
}

export async function runSupervisorQuery(
  prompt: string,
  ctx: SupervisorContext
): Promise<SupervisorResponse> {
  const q = prompt.trim().toLowerCase();
  const snap = ctx.snapshot;
  const stats = computeDailyStats(ctx.trades);

  // Derive deterministic risk score & directive from live telemetry + session stats
  let riskScore = 20;
  let directive: SupervisorDirective = "FULL_SIZE";
  const riskFactors: string[] = [];

  if (ctx.activeBlackout.active) {
    riskScore += 70;
    directive = "PAUSE_TREND_RISK";
    riskFactors.push(`Active blackout: ${ctx.activeBlackout.label}`);
  }
  if (snap) {
    if (snap.vetoCode === "TOXIC_FLOW" || snap.vetoCode === "IMPULSE_SPIKE" || snap.vetoCode === "PARABOLIC_DRIFT") {
      riskScore += 55;
      riskFactors.push(`Shock flow (${snap.vetoCode})`);
    } else if (snap.vetoCode === "SPREAD_TAX") {
      riskScore += 40;
      riskFactors.push(`Elevated spread tax ${(snap.spreadTax * 100).toFixed(1)}%`);
    } else if (snap.marketMode === "RANDOM_WALK") {
      riskScore += 22;
      riskFactors.push(`Random-walk VR(4) ${snap.varianceRatio.toFixed(2)} — HALF sizing`);
    } else if (snap.marketMode === "TREND_BULL" || snap.marketMode === "TREND_BEAR") {
      riskScore += 14;
      riskFactors.push(`${snap.marketMode}: with-trend pullbacks only`);
    }
    if (snap.efficiencyRatio > 0.55) riskScore += 15;
  }

  if (ctx.consecutiveLosses >= 2) {
    riskScore += 35;
    riskFactors.push(`${ctx.consecutiveLosses} consecutive losses`);
  }
  if (stats.total >= 5 && stats.winRatePct < ctx.breakevenWinRatePct - 8) {
    riskScore += 25;
    riskFactors.push(`Win rate ${stats.winRatePct.toFixed(1)}% below breakeven ${ctx.breakevenWinRatePct.toFixed(1)}%`);
  }

  riskScore = Math.min(100, riskScore);
  if (riskScore >= 70 || ctx.activeBlackout.active) directive = "PAUSE_TREND_RISK";
  else if (riskScore >= 42) directive = "HALF_SIZE";
  else directive = "FULL_SIZE";

  const rationale =
    riskFactors.length > 0
      ? riskFactors.slice(0, 2).join(" • ")
      : "Clean adaptive regime, tight spread tax, healthy VR(4) & stats.";

  // Check optional built-in Grok API first
  const hostReply = await tryGrokHostAPI(prompt, ctx);
  if (hostReply) {
    return { directive, rationale, reply: hostReply, riskScore, source: "GROK_AI" };
  }

  // Deterministic quantitative audit fallback tailored to prompt intent
  if ((q.includes("why") && q.includes("block")) || q.includes("veto")) {
    const vetoLogs = ctx.decisionLog.filter((l) => l.kind === "VETO").slice(0, 25);
    const counts: Record<string, number> = {};
    for (const v of vetoLogs) counts[v.code] = (counts[v.code] || 0) + (v.count || 1);
    const breakdown = Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .map(([code, cnt]) => `• ${code}: ${cnt} events`)
      .join("\n");

    const currentLine = snap?.vetoCode
      ? `Currently VETOED by [${snap.vetoCode}]: ${snap.vetoReason}`
      : `Toxic Shield is OPEN — active mode: ${snap?.marketMode ?? "WARMING_UP"} (${snap?.regime ?? "AMBER"}).`;

    return {
      directive,
      rationale,
      riskScore,
      source: "QUANT_FALLBACK",
      reply: `${currentLine}\n\nRecent Veto Attribution:\n${breakdown || "• No active vetoes logged yet."}\n\nv2 Router: Unlike v1, healthy trends (ER 0.25–0.65) are no longer vetoed — they route to WITH-TREND pullbacks only. Only shock flow, wide spreads, parabolic breakouts, and blackouts trigger a hard veto.`,
    };
  }

  if (q.includes("win") || q.includes("stat") || q.includes("review") || q.includes("drift") || q.includes("pnl")) {
    const wrGap = stats.winRatePct - ctx.breakevenWinRatePct;
    const skew =
      stats.total === 0
        ? "No completed trades yet."
        : `Chop Fade: ${stats.chopCount} | Trend Pullback: ${stats.trendCount}\n• Long: ${stats.longCount} (${stats.longWins}W) | Short: ${stats.shortCount} (${stats.shortWins}W)`;
    const maeLine =
      stats.wins > 0
        ? `• Winner MAE: Avg -${stats.avgWinnerMaePts.toFixed(2)}pt | P90 -${stats.p90WinnerMaePts.toFixed(2)}pt`
        : "• Winner MAE: Awaiting winning trades";
    const advice =
      stats.total < 5
        ? "Sample size < 5 trades. Keep Paper Auto-Trader running across Clean Chop & Uptrend Drift to validate v2."
        : wrGap >= 0
          ? `Edge positive (+${wrGap.toFixed(1)}% vs breakeven). Maintain ${directive} discipline.`
          : `Negative edge (${wrGap.toFixed(1)}% vs breakeven). Check P90 Winner MAE to calibrate SL and prefer passive limit fills.`;

    return {
      directive,
      rationale,
      riskScore,
      source: "QUANT_FALLBACK",
      reply: `Session Stats Audit (${stats.total} closed scalps):\n• Win Rate: ${stats.winRatePct.toFixed(1)}% vs ${ctx.breakevenWinRatePct.toFixed(1)}% breakeven\n• Profit Factor: ${stats.profitFactor === Infinity ? "∞" : stats.profitFactor.toFixed(2)}\n• Net P&L: ${ctx.dayPnlUsd >= 0 ? "+" : ""}$${ctx.dayPnlUsd.toFixed(2)}\n• ${skew}\n• Exits: TP ${stats.tpCount} | Scratch ${stats.decayScratchCount} | Kill ${stats.invalidationCount} | SL ${stats.slCount} | Time ${stats.timeStopCount}\n${maeLine}\n\nDirective: ${directive} — ${advice}`,
    };
  }

  if (q.includes("audit") || q.includes("regime") || !q) {
    if (!snap) {
      return {
        directive: "HALF_SIZE",
        rationale: "Awaiting first live tick snapshot.",
        riskScore: 40,
        source: "QUANT_FALLBACK",
        reply: "Engine is initializing tick history. Re-run audit in a few seconds.",
      };
    }
    const intensityX = (1 / Math.max(snap.intensityRatio, 0.05)).toFixed(2);
    return {
      directive,
      rationale,
      riskScore,
      source: "QUANT_FALLBACK",
      reply: `Live v2 Regime Audit — Mode: ${snap.marketMode} (${snap.regime} / ${snap.status})\n• Z-Score (FV): ${snap.zScore >= 0 ? "+" : ""}${snap.zScore.toFixed(2)}σ | Trend Z: ${snap.trendZ >= 0 ? "+" : ""}${snap.trendZ.toFixed(2)}σ\n• VR(4): ${snap.varianceRatio.toFixed(2)} (<0.88 chop, >1.12 trend)\n• OFI(20): ${snap.ofi20 >= 0 ? "+" : ""}${snap.ofi20.toFixed(2)} | ER: ${snap.efficiencyRatio.toFixed(2)} | R²: ${snap.regR2.toFixed(2)}\n• Intensity: ${intensityX}× normal | 30s Imp: ${(snap.impulse30sPct * 100).toFixed(3)}%\n• Spread Tax: ${(snap.spreadTax * 100).toFixed(1)}% (${snap.spread.toFixed(2)} pt)\n\nSupervisor Directive: ${directive} (Risk ${riskScore}/100). ${rationale}`,
    };
  }

  // General quantitative Q&A fallback
  return {
    directive,
    rationale,
    riskScore,
    source: "QUANT_FALLBACK",
    reply: `Supervisor Assessment (${directive}, Risk ${riskScore}/100):\nLive US500 mid is ${snap ? snap.mid.toFixed(1) : "—"} (ER ${snap ? snap.efficiencyRatio.toFixed(2) : "—"}, R² ${snap ? snap.regR2.toFixed(2) : "—"}, Z ${snap ? snap.zScore.toFixed(2) : "—"}σ, Spread Tax ${snap ? (snap.spreadTax * 100).toFixed(1) : "—"}%).\n\nRule of thumb: Only fade ≥2.0σ stretches when Gate 2 is GREEN/AMBER and wait for the 2-tick exhaustion flip. Use the Headline Risk Scanner for news or tap "Audit Live Regime" for full telemetry.`,
  };
}
