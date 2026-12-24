import type {
  ActiveBlackout,
  NewsEvent,
  RiskSettings,
  SessionGuardrails,
  TradeRecord,
} from "../types/terminal";

export interface RiskCalculation {
  price: number;
  spread: number;
  targetPts: number;
  stopPts: number;
  netWinPts: number;
  netLossPts: number;
  spreadTaxPct: number;
  spreadTaxWarning: boolean;
  riskBudgetUsd: number;
  rawLots: number;
  recommendedLots: number;
  halfLots: number;
  netProfitAtTpUsd: number;
  netLossAtSlUsd: number;
  effectiveRR: number;
  breakevenWinRatePct: number;
  marginPerLotUsd: number;
  marginRequiredUsd: number;
  marginPctOfEquity: number;
  returnOnMarginPct: number;
  adversePtsToStopOut: number;
  adversePctToStopOut: number;
  maxMarginMoveToStopOutPct: number;
  maxMarginPtsToStopOut: number;
}

export function calculateRiskMetrics(
  settings: RiskSettings,
  liveMid?: number,
  liveSpread?: number
): RiskCalculation {
  const price = settings.autoSyncPrice && liveMid && liveMid > 0 ? liveMid : settings.priceOverride;
  const spread = settings.autoSyncSpread && liveSpread !== undefined && liveSpread >= 0 ? liveSpread : settings.spreadOverride;
  const mult = Math.max(0.01, settings.contractMultiplier);
  const equity = Math.max(10, settings.equity);
  const leverage = Math.max(1, settings.leverage);

  const targetPts = price * settings.targetPct;
  const stopPts = price * settings.stopPct;
  const netWinPts = Math.max(0.01, targetPts - spread);
  const netLossPts = Math.max(0.01, stopPts + spread);
  const spreadTaxPct = targetPts > 0 ? (spread / targetPts) * 100 : 100;
  const spreadTaxWarning = spreadTaxPct > 15;

  const riskBudgetUsd = equity * settings.riskPerTradePct;
  const lossPerLotUsd = netLossPts * mult;
  const rawLots = lossPerLotUsd > 0 ? riskBudgetUsd / lossPerLotUsd : 0.1;
  // Round to 0.1 lot step (minimum 0.1 lot for IC Markets US500 CFD)
  const recommendedLots = Math.max(0.1, Math.round(rawLots * 10) / 10);
  const halfLots = Math.max(0.1, Math.round((recommendedLots / 2) * 10) / 10);

  const netProfitAtTpUsd = netWinPts * mult * recommendedLots;
  const netLossAtSlUsd = netLossPts * mult * recommendedLots;
  const effectiveRR = netWinPts / netLossPts;
  const breakevenWinRatePct = (netLossPts / (netWinPts + netLossPts)) * 100;

  const marginPerLotUsd = (price * mult) / leverage;
  const marginRequiredUsd = marginPerLotUsd * recommendedLots;
  const marginPctOfEquity = (marginRequiredUsd / equity) * 100;
  const returnOnMarginPct = settings.targetPct * leverage * 100;

  // IC Markets 50% margin level stop-out
  const bufferUsd = Math.max(0, equity - 0.5 * marginRequiredUsd);
  const adversePtsToStopOut = bufferUsd / (recommendedLots * mult);
  const adversePctToStopOut = price > 0 ? (adversePtsToStopOut / price) * 100 : 0;

  const maxMarginMoveToStopOutPct = (0.5 / leverage) * 100; // 0.25% at 1:200
  const maxMarginPtsToStopOut = price * (0.5 / leverage);

  return {
    price,
    spread,
    targetPts,
    stopPts,
    netWinPts,
    netLossPts,
    spreadTaxPct,
    spreadTaxWarning,
    riskBudgetUsd,
    rawLots,
    recommendedLots,
    halfLots,
    netProfitAtTpUsd,
    netLossAtSlUsd,
    effectiveRR,
    breakevenWinRatePct,
    marginPerLotUsd,
    marginRequiredUsd,
    marginPctOfEquity,
    returnOnMarginPct,
    adversePtsToStopOut,
    adversePctToStopOut,
    maxMarginMoveToStopOutPct,
    maxMarginPtsToStopOut,
  };
}

export interface DailyStats {
  total: number;
  wins: number;
  losses: number;
  winRatePct: number;
  profitFactor: number;
  netPnlUsd: number;
  grossWinUsd: number;
  grossLossUsd: number;
  longCount: number;
  longWins: number;
  shortCount: number;
  shortWins: number;
  chopCount: number;
  trendCount: number;
  tpCount: number;
  slCount: number;
  decayScratchCount: number;
  invalidationCount: number;
  timeStopCount: number;
  avgHoldSec: number;
  avgWinnerMaePts: number;
  p90WinnerMaePts: number;
}

export function computeDailyStats(trades: TradeRecord[]): DailyStats {
  let wins = 0;
  let losses = 0;
  let grossWinUsd = 0;
  let grossLossUsd = 0;
  let longCount = 0;
  let longWins = 0;
  let shortCount = 0;
  let shortWins = 0;
  let chopCount = 0;
  let trendCount = 0;
  let tpCount = 0;
  let slCount = 0;
  let decayScratchCount = 0;
  let invalidationCount = 0;
  let timeStopCount = 0;
  let holdSum = 0;
  const winnerMaes: number[] = [];

  for (const t of trades) {
    if (t.win) {
      wins++;
      grossWinUsd += Math.max(0, t.pnlUsd);
      winnerMaes.push(t.maxAdversePts || 0);
    } else {
      losses++;
      grossLossUsd += Math.abs(Math.min(0, t.pnlUsd));
    }
    if (t.side === "LONG") {
      longCount++;
      if (t.win) longWins++;
    } else {
      shortCount++;
      if (t.win) shortWins++;
    }
    if (t.mode === "TREND_PULLBACK") trendCount++;
    else chopCount++;

    if (t.exitReason === "TP") tpCount++;
    else if (t.exitReason === "SL") slCount++;
    else if (t.exitReason === "DECAY_SCRATCH") decayScratchCount++;
    else if (t.exitReason === "INVALIDATION") invalidationCount++;
    else if (t.exitReason === "TIME_STOP") timeStopCount++;
    holdSum += t.holdSec;
  }

  const total = trades.length;
  const winRatePct = total > 0 ? (wins / total) * 100 : 0;
  const profitFactor = grossLossUsd > 0 ? grossWinUsd / grossLossUsd : grossWinUsd > 0 ? Infinity : 0;
  const netPnlUsd = grossWinUsd - grossLossUsd;
  const avgHoldSec = total > 0 ? holdSum / total : 0;

  winnerMaes.sort((a, b) => a - b);
  const avgWinnerMaePts =
    winnerMaes.length > 0 ? winnerMaes.reduce((a, b) => a + b, 0) / winnerMaes.length : 0;
  const p90WinnerMaePts =
    winnerMaes.length > 0 ? winnerMaes[Math.min(winnerMaes.length - 1, Math.floor(winnerMaes.length * 0.9))] : 0;

  return {
    total,
    wins,
    losses,
    winRatePct,
    profitFactor,
    netPnlUsd,
    grossWinUsd,
    grossLossUsd,
    longCount,
    longWins,
    shortCount,
    shortWins,
    chopCount,
    trendCount,
    tpCount,
    slCount,
    decayScratchCount,
    invalidationCount,
    timeStopCount,
    avgHoldSec,
    avgWinnerMaePts,
    p90WinnerMaePts,
  };
}

// --- TIMEZONE HELPERS (Europe/Berlin & America/New_York with exact DST) ---

export function getZonedParts(date: Date, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number; // 0=Sun..6=Sat
  minutesOfDay: number;
  dateIso: string;
  timeStr: string;
  tzName: string;
} {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    weekday: "short",
    hour12: false,
    timeZoneName: "short",
  });
  const parts = fmt.formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;

  const year = Number(map.year);
  const month = Number(map.month);
  const day = Number(map.day);
  const hour = Number(map.hour) === 24 ? 0 : Number(map.hour);
  const minute = Number(map.minute);
  const second = Number(map.second);
  const wdMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const weekday = wdMap[map.weekday] ?? 0;

  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    weekday,
    minutesOfDay: hour * 60 + minute,
    dateIso: `${year}-${pad(month)}-${pad(day)}`,
    timeStr: `${pad(hour)}:${pad(minute)}:${pad(second)}`,
    tzName: map.timeZoneName || (timeZone.includes("Berlin") ? "CET" : "ET"),
  };
}

/**
 * Dynamically convert an America/New_York wall-clock HH:mm today into Europe/Berlin HH:mm
 * accounting for exact US/EU DST offset differences.
 */
export function convertNYTimeToBerlin(nyHour: number, nyMinute: number, refDate = new Date()): string {
  const nyParts = getZonedParts(refDate, "America/New_York");
  // Approximate epoch using UTC then correct by NY offset
  const guessUtc = Date.UTC(nyParts.year, nyParts.month - 1, nyParts.day, nyHour, nyMinute, 0);
  const nyAtGuess = getZonedParts(new Date(guessUtc), "America/New_York");
  const nyOffsetMin =
    (Date.UTC(nyAtGuess.year, nyAtGuess.month - 1, nyAtGuess.day, nyAtGuess.hour, nyAtGuess.minute) - guessUtc) / 60000;
  const exactUtc = guessUtc - nyOffsetMin * 60000;
  const berlin = getZonedParts(new Date(exactUtc), "Europe/Berlin");
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(berlin.hour)}:${pad(berlin.minute)}`;
}

export function getBerlinDayKey(date = new Date()): string {
  return getZonedParts(date, "Europe/Berlin").dateIso;
}

/**
 * Check if current time falls inside any enabled session guardrail or USD news blackout.
 */
export function evaluateActiveBlackout(
  nowTs: number,
  guardrails: SessionGuardrails,
  newsEvents: NewsEvent[],
  manualMacroUntil: number | null,
  manualMacroReason: string | null
): ActiveBlackout {
  if (manualMacroUntil && nowTs < manualMacroUntil) {
    return {
      active: true,
      code: "MACRO_BLACKOUT",
      label: manualMacroReason || "AI Headline Macro Blackout",
      untilTs: manualMacroUntil,
    };
  }

  const nowDate = new Date(nowTs);
  const ny = getZonedParts(nowDate, "America/New_York");
  const berlin = getZonedParts(nowDate, "Europe/Berlin");

  // 1) US Cash Open Shock: Mon-Fri 09:25 - 09:45 ET
  if (guardrails.usCashOpen && ny.weekday >= 1 && ny.weekday <= 5) {
    if (ny.minutesOfDay >= 9 * 60 + 25 && ny.minutesOfDay < 9 * 60 + 45) {
      return {
        active: true,
        code: "US_CASH_OPEN",
        label: "US Cash Open Shock (09:25–09:45 ET)",
        untilTs: null,
      };
    }
  }

  // 2) IC Markets Daily HMR: Mon-Thu 16:30 - 18:15 ET (30m before 17:00 close to 15m after 18:00 reopen)
  if (guardrails.icDailyHmr && ny.weekday >= 1 && ny.weekday <= 4) {
    if (ny.minutesOfDay >= 16 * 60 + 30 && ny.minutesOfDay < 18 * 60 + 15) {
      return {
        active: true,
        code: "DAILY_HMR",
        label: "IC Markets Daily HMR Rollover",
        untilTs: null,
      };
    }
  }

  // 3) IC Markets Weekend HMR: Fri >= 15:00 ET, all Sat, Sun < 18:30 ET
  if (guardrails.icWeekendHmr) {
    const isFriLate = ny.weekday === 5 && ny.minutesOfDay >= 15 * 60;
    const isSat = ny.weekday === 6;
    const isSunEarly = ny.weekday === 0 && ny.minutesOfDay < 18 * 60 + 30;
    if (isFriLate || isSat || isSunEarly) {
      return {
        active: true,
        code: "WEEKEND_HMR",
        label: "IC Markets Weekend HMR Window",
        untilTs: null,
      };
    }
  }

  // 4) Scheduled USD News & Ad-hoc Headline Blackouts
  for (const ev of newsEvents) {
    if (!ev.enabled) continue;
    if (ev.expiresAtTs) {
      if (nowTs < ev.expiresAtTs) {
        return {
          active: true,
          code: "NEWS_BLACKOUT",
          label: `Headline Blackout: ${ev.label}`,
          untilTs: ev.expiresAtTs,
        };
      }
      continue;
    }
    if (ev.dateIso !== berlin.dateIso) continue;
    const [hh, mm] = ev.timeBerlin.split(":").map(Number);
    if (Number.isNaN(hh) || Number.isNaN(mm)) continue;
    const eventMin = hh * 60 + mm;
    const startMin = eventMin - ev.bufferBeforeMin;
    const endMin = eventMin + ev.bufferAfterMin;
    if (berlin.minutesOfDay >= startMin && berlin.minutesOfDay <= endMin) {
      return {
        active: true,
        code: "NEWS_BLACKOUT",
        label: `USD News: ${ev.label} (${ev.timeBerlin} CET ±${ev.bufferBeforeMin}m)`,
        untilTs: null,
      };
    }
  }

  return { active: false, code: "", label: "", untilTs: null };
}

export function formatCountdown(sec: number): string {
  const clamped = Math.max(0, Math.floor(sec));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
