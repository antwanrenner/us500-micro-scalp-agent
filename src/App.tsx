import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Radar, BrainCircuit, Calculator, CalendarClock } from "lucide-react";
import {
  MicroScalpQuantAgent,
  type EngineSnapshot,
  type MicroSignal,
  type SignalMode,
  type Tick,
  type TickBar,
} from "./engine/quantAgent";
import { StructureEngine, type StructureSnapshot } from "./engine/structureEngine";
import { DualModeDataFeed } from "./engine/dataFeed";
import { evaluateHeadlineRisk, runSupervisorQuery } from "./engine/supervisorAgent";
import type {
  ActiveBlackout,
  AgentControls,
  ChartOverlays,
  ChatMessage,
  DecisionLogEntry,
  ExitReason,
  FeedMode,
  NewsEvent,
  OpenPosition,
  PendingLimitOrder,
  PersistedDayState,
  RiskSettings,
  SessionGuardrails,
  SimRegime,
  SupervisorDirective,
  SupervisorState,
  TabId,
  TradeRecord,
} from "./types/terminal";
import { calculateRiskMetrics, evaluateActiveBlackout } from "./utils/riskMath";
import {
  createEmptyDayState,
  loadAgentControls,
  loadDayState,
  loadGuardrails,
  loadNewsEvents,
  loadOverlays,
  loadRiskSettings,
  saveAgentControls,
  saveDayState,
  saveGuardrails,
  saveNewsEvents,
  saveOverlays,
  saveRiskSettings,
} from "./utils/storage";
import { terminalAudio } from "./utils/audio";
import { TopHeader } from "./components/TopHeader";
import { RadarTab } from "./components/RadarTab";
import { AgentTab } from "./components/AgentTab";
import { RiskTab } from "./components/RiskTab";
import { SessionTab } from "./components/SessionTab";
import { ConfirmModal } from "./components/ConfirmModal";

const MAX_LOG_ITEMS = 120;

export function App() {
  const [activeTab, setActiveTab] = useState<TabId>("radar");
  const [feedMode, setFeedMode] = useState<FeedMode>("STANDALONE");
  const [simRegime, setSimRegime] = useState<SimRegime>("CLEAN_CHOP");

  // Persisted user state (strictly localStorage)
  const [riskSettings, setRiskSettings] = useState<RiskSettings>(() => loadRiskSettings());
  const [controls, setControls] = useState<AgentControls>(() => loadAgentControls());
  const [guardrails, setGuardrails] = useState<SessionGuardrails>(() => loadGuardrails());
  const [newsEvents, setNewsEvents] = useState<NewsEvent[]>(() => loadNewsEvents());
  const [overlays, setOverlays] = useState<ChartOverlays>(() => loadOverlays());
  const [dayState, setDayState] = useState<PersistedDayState>(() => loadDayState(loadRiskSettings().equity));

  // Live quant engine state
  const [snapshot, setSnapshot] = useState<EngineSnapshot | null>(null);
  const [structure, setStructure] = useState<StructureSnapshot | null>(null);
  const [bars, setBars] = useState<TickBar[]>([]);
  const [currentBar, setCurrentBar] = useState<TickBar | null>(null);
  const [armedInfo, setArmedInfo] = useState<{
    side: "LONG" | "SHORT" | null;
    mode: SignalMode;
    extreme: number;
    ofiExtreme: number;
    atTs: number;
    remainingMs: number;
  }>({ side: null, mode: "CHOP_FADE", extreme: 0, ofiExtreme: 0, atTs: 0, remainingMs: 0 });
  const [barTiming, setBarTiming] = useState({ lastMs: 15000, medianMs: 15000, barIndex: 0 });

  const [latestSignal, setLatestSignal] = useState<MicroSignal | null>(null);
  const [pendingLimit, setPendingLimit] = useState<PendingLimitOrder | null>(null);
  const [openPosition, setOpenPosition] = useState<OpenPosition | null>(null);
  const [decisionLog, setDecisionLog] = useState<DecisionLogEntry[]>([]);
  const [cTraderArmed, setCTraderArmed] = useState(false);

  const [supervisor, setSupervisor] = useState<SupervisorState>({
    directive: "FULL_SIZE",
    rationale: "Adaptive v2 ready: 3-Regime Router (VR(4) + Trend-Pullback + OFI Flip).",
    updatedAt: Date.now(),
    source: "QUANT_FALLBACK",
    riskScore: 20,
    manualMacroBlackoutUntil: null,
    manualMacroReason: null,
  });

  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([
    {
      id: "MSG-INIT",
      ts: Date.now(),
      role: "assistant",
      source: "QUANT_FALLBACK",
      directive: "FULL_SIZE",
      content:
        "Adaptive v2 AI Supervisor online. Layer 1 now routes between CHOP (two-way fade), TREND_BULL/BEAR (with-trend pullbacks only), and TOXIC stand-down using VR(4) + OFI(20), passive limit entries, 90s decay-scratch exits, and thesis-invalidation early kills.",
    },
  ]);
  const [aiBusy, setAiBusy] = useState(false);

  const [showCTraderArmModal, setShowCTraderArmModal] = useState(false);
  const [showResetDayModal, setShowResetDayModal] = useState(false);
  const [toast, setToast] = useState<{ msg: string; cls: "green" | "amber" | "red" | "cyan" } | null>(null);

  // Refs for live tick closures
  const quantRef = useRef<MicroScalpQuantAgent | null>(null);
  const structureRef = useRef<StructureEngine | null>(null);
  const feedRef = useRef<DualModeDataFeed | null>(null);
  const controlsRef = useRef(controls);
  const riskRef = useRef(riskSettings);
  const guardrailsRef = useRef(guardrails);
  const newsRef = useRef(newsEvents);
  const supervisorRef = useRef(supervisor);
  const dayRef = useRef(dayState);
  const openPosRef = useRef<OpenPosition | null>(openPosition);
  const pendingLimitRef = useRef<PendingLimitOrder | null>(pendingLimit);
  const lastArmedSideRef = useRef<"LONG" | "SHORT" | null>(null);
  const lastTickRef = useRef<Tick | null>(null);

  useEffect(() => {
    controlsRef.current = controls;
    saveAgentControls(controls);
    if (quantRef.current) {
      quantRef.current.config = {
        ...quantRef.current.config,
        ...controls.quantConfig,
        targetPct: riskRef.current.targetPct,
        stopPct: riskRef.current.stopPct,
      };
    }
  }, [controls]);

  useEffect(() => {
    riskRef.current = riskSettings;
    saveRiskSettings(riskSettings);
    if (quantRef.current) {
      quantRef.current.config.targetPct = riskSettings.targetPct;
      quantRef.current.config.stopPct = riskSettings.stopPct;
    }
  }, [riskSettings]);

  useEffect(() => { guardrailsRef.current = guardrails; saveGuardrails(guardrails); }, [guardrails]);
  useEffect(() => { newsRef.current = newsEvents; saveNewsEvents(newsEvents); }, [newsEvents]);
  useEffect(() => { saveOverlays(overlays); }, [overlays]);
  useEffect(() => { dayRef.current = dayState; saveDayState(dayState); }, [dayState]);
  useEffect(() => { supervisorRef.current = supervisor; }, [supervisor]);
  useEffect(() => { openPosRef.current = openPosition; }, [openPosition]);
  useEffect(() => { pendingLimitRef.current = pendingLimit; }, [pendingLimit]);

  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback((msg: string, cls: "green" | "amber" | "red" | "cyan" = "cyan") => {
    setToast({ msg, cls });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  const pushLog = useCallback(
    (entry: Omit<DecisionLogEntry, "id" | "ts"> & { ts?: number }, dedupeWindowMs = 0) => {
      const ts = entry.ts ?? Date.now();
      setDecisionLog((prev) => {
        if (dedupeWindowMs > 0 && prev.length > 0) {
          const top = prev[0];
          if (top.kind === entry.kind && top.code === entry.code && ts - top.ts < dedupeWindowMs) {
            return [
              { ...top, ts, message: entry.message, detail: entry.detail ?? top.detail, count: (top.count || 1) + 1 },
              ...prev.slice(1),
            ];
          }
        }
        return [
          {
            id: `LOG-${ts}-${Math.random().toString(36).slice(2, 6)}`,
            ts,
            kind: entry.kind,
            code: entry.code,
            message: entry.message,
            detail: entry.detail,
            count: 1,
          },
          ...prev,
        ].slice(0, MAX_LOG_ITEMS);
      });
    },
    []
  );

  const closeOpenPosition = useCallback(
    (exitPrice: number, exitReason: ExitReason, exitTs = Date.now()) => {
      const pos = openPosRef.current;
      if (!pos) return;
      const mult = Math.max(0.01, riskRef.current.contractMultiplier);
      const pnlPts = pos.side === "LONG" ? exitPrice - pos.entryPrice : pos.entryPrice - exitPrice;
      const pnlUsd = pnlPts * mult * pos.lots;
      const slDistPts = Math.max(0.1, Math.abs(pos.entryPrice - pos.sl));
      const rMultiple = pnlPts / slDistPts;
      const win = pnlUsd > 0;
      const holdSec = Math.max(0.5, (exitTs - pos.entryTs) / 1000);

      const record: TradeRecord = {
        id: pos.id,
        signalId: pos.signalId,
        side: pos.side,
        mode: pos.mode,
        entryFillType: pos.entryFillType,
        entryTs: pos.entryTs,
        exitTs,
        holdSec,
        entryPrice: pos.entryPrice,
        exitPrice,
        tp: pos.originalTp,
        sl: pos.sl,
        lots: pos.lots,
        pnlPts,
        pnlUsd,
        rMultiple,
        win,
        exitReason,
        confidence: pos.confidence,
        sizingTier: pos.sizingTier,
        supervisorDirective: pos.supervisorDirective,
        regimeMode: pos.regimeMode,
        source: pos.source,
        reasons: pos.reasons,
        maxFavorablePts: pos.maxFavorablePts,
        maxAdversePts: pos.maxAdversePts,
        features: pos.features,
      };

      openPosRef.current = null;
      setOpenPosition(null);

      setDayState((prev) => {
        const trades = [...prev.trades, record];
        const consecutiveLosses = win ? 0 : prev.consecutiveLosses + 1;
        let cooldownUntilTs = prev.cooldownUntilTs;
        let killSwitchTriggered = prev.killSwitchTriggered;
        let killSwitchReason = prev.killSwitchReason;

        if (!win && consecutiveLosses >= controlsRef.current.autoCooldownLosses) {
          cooldownUntilTs = exitTs + controlsRef.current.autoCooldownMinutes * 60000;
        }
        const totalPnlUsd = trades.reduce((acc, t) => acc + t.pnlUsd, 0);
        const maxLossUsd = prev.startingEquity * (controlsRef.current.dailyDrawdownKillPct / 100);
        if (totalPnlUsd <= -maxLossUsd) {
          killSwitchTriggered = true;
          killSwitchReason = `Daily drawdown limit -${controlsRef.current.dailyDrawdownKillPct.toFixed(1)}% hit ($${totalPnlUsd.toFixed(2)})`;
        }
        return { ...prev, trades, consecutiveLosses, cooldownUntilTs, killSwitchTriggered, killSwitchReason };
      });

      if (controlsRef.current.soundChime) {
        if (win) terminalAudio.playWin();
        else terminalAudio.playLoss();
      }

      pushLog({
        ts: exitTs,
        kind: "TRADE_CLOSE",
        code: exitReason,
        message: `Closed ${pos.side} (${pos.mode === "TREND_PULLBACK" ? "TREND" : "CHOP"}) @ ${exitPrice.toFixed(1)} (${pnlUsd >= 0 ? "+" : ""}$${pnlUsd.toFixed(2)})`,
        detail: `${pnlPts >= 0 ? "+" : ""}${pnlPts.toFixed(2)}pt · ${holdSec.toFixed(0)}s · ${pos.entryFillType} · MAE -${pos.maxAdversePts.toFixed(1)}pt`,
      });
      showToast(
        `${exitReason}: ${pos.side} ${pnlUsd >= 0 ? "+" : ""}$${pnlUsd.toFixed(2)}`,
        exitReason === "DECAY_SCRATCH" ? "amber" : win ? "green" : "red"
      );
    },
    [pushLog, showToast]
  );

  const fillPosition = useCallback(
    (
      fillPrice: number,
      fillType: "MARKET" | "LIMIT",
      params: {
        signalId: string;
        side: "LONG" | "SHORT";
        mode: SignalMode;
        timeStopSec: number;
        lots: number;
        confidence: number;
        sizingTier: "FULL" | "HALF";
        supervisorDirective: SupervisorDirective;
        regimeMode: SimRegime;
        reasons: string[];
        features: MicroSignal["features"];
        source: "PAPER_AUTO" | "PAPER_MANUAL";
      },
      nowTs = Date.now()
    ) => {
      if (openPosRef.current) return;
      const tpPct = riskRef.current.targetPct;
      const slPct = riskRef.current.stopPct;
      const tp = params.side === "SHORT" ? fillPrice * (1 - tpPct) : fillPrice * (1 + tpPct);
      const sl = params.side === "SHORT" ? fillPrice * (1 + slPct) : fillPrice * (1 - slPct);

      const pos: OpenPosition = {
        id: `TRD-${nowTs}-${Math.random().toString(36).slice(2, 5)}`,
        signalId: params.signalId,
        side: params.side,
        mode: params.mode,
        entryFillType: fillType,
        entryPrice: fillPrice,
        entryMid: params.features.mid,
        entryTs: nowTs,
        tp,
        originalTp: tp,
        sl,
        decayActive: false,
        timeStopSec: params.timeStopSec,
        lots: params.lots,
        confidence: params.confidence,
        sizingTier: params.sizingTier,
        supervisorDirective: params.supervisorDirective,
        regimeMode: params.regimeMode,
        marketMode: params.features.marketMode,
        reasons: params.reasons,
        features: params.features,
        source: params.source,
        unrealizedPts: -params.features.spread,
        unrealizedUsd: -params.features.spread * riskRef.current.contractMultiplier * params.lots,
        maxFavorablePts: 0,
        maxAdversePts: fillType === "LIMIT" ? 0 : params.features.spread,
      };
      openPosRef.current = pos;
      setOpenPosition(pos);

      pushLog({
        ts: nowTs,
        kind: "TRADE_OPEN",
        code: `${fillType}_${params.side}`,
        message: `Filled ${params.side} ${params.lots.toFixed(1)}L @ ${fillPrice.toFixed(2)} (${params.mode === "TREND_PULLBACK" ? "TREND DIP" : "CHOP FADE"})`,
        detail: `TP ${tp.toFixed(1)} / SL ${sl.toFixed(1)} · Conf ${params.confidence}%`,
      });
      showToast(`${fillType} FILL: ${params.side} @ ${fillPrice.toFixed(2)}`, "green");
    },
    [pushLog, showToast]
  );

  const submitSignalEntry = useCallback(
    (signal: MicroSignal, source: "PAPER_AUTO" | "PAPER_MANUAL") => {
      if (openPosRef.current || pendingLimitRef.current) return;
      const calc = calculateRiskMetrics(riskRef.current, signal.features.mid, signal.features.spread);
      const supDir = supervisorRef.current.directive;
      const tier: "FULL" | "HALF" =
        supDir === "HALF_SIZE" || signal.sizingTier === "HALF" ? "HALF" : "FULL";
      const lots = tier === "HALF" ? calc.halfLots : calc.recommendedLots;

      if (controlsRef.current.passiveLimitEntry) {
        const ttlMs = (controlsRef.current.quantConfig.limitTtlSec || 10) * 1000;
        const lim: PendingLimitOrder = {
          id: `LIM-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          signalId: signal.id,
          side: signal.side,
          mode: signal.mode,
          limitPrice: signal.limitEntry,
          marketEntry: signal.entry,
          tp: signal.tp,
          sl: signal.sl,
          timeStopSec: signal.timeStopSec,
          lots,
          placedAtTs: Date.now(),
          expiresAtTs: Date.now() + ttlMs,
          confidence: signal.confidence,
          sizingTier: tier,
          supervisorDirective: supDir,
          regimeMode: feedRef.current?.getSimRegime() ?? "CLEAN_CHOP",
          reasons: signal.reasons,
          features: signal.features,
          source,
        };
        pendingLimitRef.current = lim;
        setPendingLimit(lim);
        setDayState((prev) => ({ ...prev, limitsPlaced: prev.limitsPlaced + 1 }));
        pushLog({
          kind: "LIMIT",
          code: `LIM_${lim.side}`,
          message: `Resting passive limit ${lim.side} @ ${lim.limitPrice.toFixed(2)} (${controlsRef.current.quantConfig.limitTtlSec}s TTL)`,
          detail: `Saves ${(Math.abs(lim.marketEntry - lim.limitPrice)).toFixed(2)}pt vs market`,
        });
        showToast(`Limit resting @ ${lim.limitPrice.toFixed(2)}`, "amber");
      } else {
        fillPosition(signal.entry, "MARKET", {
          signalId: signal.id,
          side: signal.side,
          mode: signal.mode,
          timeStopSec: signal.timeStopSec,
          lots,
          confidence: signal.confidence,
          sizingTier: tier,
          supervisorDirective: supDir,
          regimeMode: feedRef.current?.getSimRegime() ?? "CLEAN_CHOP",
          reasons: signal.reasons,
          features: signal.features,
          source,
        });
      }
    },
    [fillPosition, pushLog, showToast]
  );

  const computeExternalLock = useCallback((nowTs: number): { locked: boolean; reason?: string; blackout: ActiveBlackout } => {
    const day = dayRef.current;
    if (day.killSwitchTriggered) {
      return {
        locked: true,
        reason: day.killSwitchReason || "Daily drawdown kill-switch engaged",
        blackout: { active: true, code: "KILL_SWITCH", label: "Daily Drawdown Kill-Switch", untilTs: null },
      };
    }
    if (day.cooldownUntilTs && nowTs < day.cooldownUntilTs) {
      const mins = Math.max(1, Math.ceil((day.cooldownUntilTs - nowTs) / 60000));
      return {
        locked: true,
        reason: `2-loss cooldown (${mins}m remaining)`,
        blackout: { active: true, code: "COOLDOWN", label: `Loss Cooldown (${mins}m left)`, untilTs: day.cooldownUntilTs },
      };
    }
    if (supervisorRef.current.directive === "PAUSE_TREND_RISK") {
      return {
        locked: true,
        reason: "AI Supervisor: PAUSE_TREND_RISK",
        blackout: {
          active: true,
          code: "SUPERVISOR_PAUSE",
          label: supervisorRef.current.rationale || "Supervisor paused trading",
          untilTs: supervisorRef.current.manualMacroBlackoutUntil,
        },
      };
    }
    const bo = evaluateActiveBlackout(
      nowTs,
      guardrailsRef.current,
      newsRef.current,
      supervisorRef.current.manualMacroBlackoutUntil,
      supervisorRef.current.manualMacroReason
    );
    return { locked: bo.active, reason: bo.active ? bo.label : undefined, blackout: bo };
  }, []);

  // Initialize Engines + 60 Seeded 50-Tick Bars + Live Stream
  useEffect(() => {
    const quant = new MicroScalpQuantAgent({
      ...controlsRef.current.quantConfig,
      targetPct: riskRef.current.targetPct,
      stopPct: riskRef.current.stopPct,
    });
    const structEng = new StructureEngine();
    quantRef.current = quant;
    structureRef.current = structEng;

    const processTick = (tick: Tick, isLive: boolean) => {
      lastTickRef.current = tick;
      const curBar = quant.getCurrentBar();
      const nextBarIndex = curBar ? curBar.index : quant.bars.length + 1;
      const structSnap = structEng.analyze(quant.bars, quant.ticks, nextBarIndex, quant.config.regWindowBars);
      const lock: { locked: boolean; reason?: string } = isLive
        ? computeExternalLock(tick.ts)
        : { locked: false };
      const snap = quant.onTick(tick, { locked: lock.locked, reason: lock.reason }, structSnap.context);

      // Check pending passive limit fill or TTL expiration
      if (isLive && pendingLimitRef.current) {
        const lim = pendingLimitRef.current;
        const filled =
          lim.side === "LONG"
            ? tick.bid <= lim.limitPrice || tick.ask <= lim.limitPrice
            : tick.ask >= lim.limitPrice || tick.bid >= lim.limitPrice;
        if (filled) {
          pendingLimitRef.current = null;
          setPendingLimit(null);
          setDayState((prev) => ({ ...prev, limitsFilled: prev.limitsFilled + 1 }));
          fillPosition(lim.limitPrice, "LIMIT", lim, tick.ts);
        } else if (tick.ts >= lim.expiresAtTs) {
          pendingLimitRef.current = null;
          setPendingLimit(null);
          setDayState((prev) => ({ ...prev, limitsExpired: prev.limitsExpired + 1 }));
          pushLog({
            ts: tick.ts,
            kind: "LIMIT",
            code: "LIM_EXP",
            message: `Passive limit ${lim.side} @ ${lim.limitPrice.toFixed(2)} expired (no chase)`,
          });
        }
      }

      // Check active open position exits: TP, SL, 90s Decay Scratch, Thesis Invalidation, 240s Time-Stop
      if (isLive && openPosRef.current) {
        const pos = openPosRef.current;
        const exitPrice = pos.side === "LONG" ? tick.bid : tick.ask;
        const pts = pos.side === "LONG" ? exitPrice - pos.entryPrice : pos.entryPrice - exitPrice;
        const usd = pts * riskRef.current.contractMultiplier * pos.lots;
        const elapsedSec = (tick.ts - pos.entryTs) / 1000;
        const maxFav = Math.max(pos.maxFavorablePts, pts);
        const maxAdv = Math.max(pos.maxAdversePts, pts < 0 ? Math.abs(pts) : 0);

        let tp = pos.tp;
        let decayActive = pos.decayActive;
        if (
          controlsRef.current.enableDecayScratch &&
          !decayActive &&
          elapsedSec >= quant.config.decayScratchStartSec
        ) {
          decayActive = true;
          tp = pos.side === "LONG" ? pos.entryPrice + 0.15 : pos.entryPrice - 0.15;
          pushLog({
            ts: tick.ts,
            kind: "SYSTEM",
            code: "DECAY_ARM",
            message: `90s edge decay — pulled ${pos.side} TP to scratch @ ${tp.toFixed(2)}`,
          });
        }

        // Thesis-invalidation early kill
        let invalidated = false;
        if (controlsRef.current.enableInvalidationKill && elapsedSec >= 4) {
          if (pos.mode === "CHOP_FADE") {
            const adverseShock =
              snap.vetoCode === "TOXIC_FLOW" &&
              ((pos.side === "LONG" && snap.impulse30sPct < -0.0005) ||
                (pos.side === "SHORT" && snap.impulse30sPct > 0.0005));
            const parabolicAgainst =
              snap.vetoCode === "PARABOLIC_DRIFT" &&
              ((pos.side === "LONG" && snap.regSlope < 0) || (pos.side === "SHORT" && snap.regSlope > 0));
            if (adverseShock || parabolicAgainst) invalidated = true;
          } else {
            // Trend pullback thesis broken if regime flips outright opposite
            if (
              (pos.side === "LONG" && snap.marketMode === "TREND_BEAR") ||
              (pos.side === "SHORT" && snap.marketMode === "TREND_BULL")
            ) {
              invalidated = true;
            }
          }
        }

        const hitTp = pos.side === "LONG" ? tick.bid >= tp : tick.ask <= tp;
        const hitSl = pos.side === "LONG" ? tick.bid <= pos.sl : tick.ask >= pos.sl;
        const hitTime = elapsedSec >= pos.timeStopSec;

        if (hitTp) {
          closeOpenPosition(tp, decayActive ? "DECAY_SCRATCH" : "TP", tick.ts);
        } else if (hitSl) {
          closeOpenPosition(pos.sl, "SL", tick.ts);
        } else if (invalidated) {
          closeOpenPosition(exitPrice, "INVALIDATION", tick.ts);
        } else if (hitTime) {
          closeOpenPosition(exitPrice, "TIME_STOP", tick.ts);
        } else {
          const updated: OpenPosition = {
            ...pos,
            tp,
            decayActive,
            unrealizedPts: pts,
            unrealizedUsd: usd,
            maxFavorablePts: maxFav,
            maxAdversePts: maxAdv,
          };
          openPosRef.current = updated;
          setOpenPosition(updated);
        }
      }

      if (!isLive) return;

      setSnapshot(snap);
      setStructure(structSnap);
      setBars([...quant.bars]);
      setCurrentBar(quant.getCurrentBar());
      setArmedInfo(quant.getArmedInfo());
      setBarTiming(quant.getBarTiming());

      const nowArmed = quant.getArmedInfo();
      if (nowArmed.side && nowArmed.side !== lastArmedSideRef.current) {
        pushLog({
          ts: tick.ts,
          kind: "ARMED",
          code: `ARM_${nowArmed.side}`,
          message: `Armed ${nowArmed.side} (${nowArmed.mode === "TREND_PULLBACK" ? "TREND DIP" : "CHOP"}) — OFI ${snap.ofi20 >= 0 ? "+" : ""}${snap.ofi20.toFixed(2)}`,
          detail: `VR(4) ${snap.varianceRatio.toFixed(2)} · ER ${snap.efficiencyRatio.toFixed(2)}`,
        });
        if (controlsRef.current.soundChime) terminalAudio.playArmed();
      }
      lastArmedSideRef.current = nowArmed.side;

      if (snap.vetoCode) {
        pushLog(
          {
            ts: tick.ts,
            kind: "VETO",
            code: snap.vetoCode,
            message: `VETO [${snap.vetoCode}]: ${snap.vetoReason}`,
            detail: `ER ${snap.efficiencyRatio.toFixed(2)} · VR ${snap.varianceRatio.toFixed(2)} · Tax ${(snap.spreadTax * 100).toFixed(1)}%`,
          },
          10000
        );
      }

      if (snap.signal) {
        setLatestSignal(snap.signal);
        pushLog({
          ts: tick.ts,
          kind: "SIGNAL",
          code: `SIG_${snap.signal.side}`,
          message: `${snap.signal.side} (${snap.signal.mode === "TREND_PULLBACK" ? "TREND DIP" : "CHOP"}) @ ${snap.signal.entry.toFixed(1)} · Conf ${snap.signal.confidence}%`,
          detail: snap.signal.reasons.join(" · "),
        });
        if (controlsRef.current.soundChime) terminalAudio.playSignal();

        if (
          controlsRef.current.paperAutoTrader &&
          !openPosRef.current &&
          !pendingLimitRef.current &&
          snap.signal.sizingTier !== "SKIP" &&
          !lock.locked
        ) {
          submitSignalEntry(snap.signal, "PAPER_AUTO");
        } else if (!openPosRef.current && !pendingLimitRef.current) {
          showToast(
            `${snap.signal.side} ${snap.signal.mode === "TREND_PULLBACK" ? "Trend Dip" : "Chop Fade"} (${snap.signal.confidence}%)`,
            snap.signal.side === "LONG" ? "green" : "red"
          );
        }
      }
    };

    const feed = new DualModeDataFeed({
      onTick: (tick) => processTick(tick, true),
      onModeChange: (mode) => setFeedMode(mode),
      onAccountInfo: (info) => {
        setRiskSettings((prev) => ({
          ...prev,
          equity: Math.round(info.equity * 100) / 100,
          leverage: info.leverage || prev.leverage,
        }));
        pushLog({
          kind: "SYSTEM",
          code: "CTRADER",
          message: `Synced cTrader equity $${info.equity.toFixed(2)} (1:${info.leverage})`,
        });
      },
      onNotice: (msg) => {
        pushLog({ kind: "SYSTEM", code: "FEED", message: msg });
      },
    });
    feedRef.current = feed;

    const seedTicks = feed.initSeedHistory(60, quant.config.ticksPerBar);
    for (const st of seedTicks) processTick(st, false);

    const lastSeed = seedTicks[seedTicks.length - 1];
    if (lastSeed) processTick({ ...lastSeed, ts: Date.now() }, true);

    pushLog({
      kind: "SYSTEM",
      code: "BOOT_V2",
      message: `Adaptive v2 booted on ${quant.bars.length} seeded 50-tick bars (${seedTicks.length} ticks).`,
    });

    feed.start();
    return () => feed.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeBlackout = useMemo(
    () => computeExternalLock(Date.now()).blackout,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [snapshot?.mid, guardrails, newsEvents, supervisor, dayState.cooldownUntilTs, dayState.killSwitchTriggered]
  );

  const riskCalc = useMemo(
    () => calculateRiskMetrics(riskSettings, snapshot?.mid, snapshot?.spread),
    [riskSettings, snapshot?.mid, snapshot?.spread]
  );

  const dayPnlUsd = useMemo(
    () => dayState.trades.reduce((acc, t) => acc + t.pnlUsd, 0),
    [dayState.trades]
  );

  const cooldownRemainingSec = dayState.cooldownUntilTs
    ? Math.max(0, (dayState.cooldownUntilTs - Date.now()) / 1000)
    : 0;

  const handleChangeRegime = (regime: SimRegime) => {
    setSimRegime(regime);
    feedRef.current?.setSimRegime(regime);
    pushLog({
      kind: "SYSTEM",
      code: "SIM",
      message: `Simulator switched to ${regime.replace("_", " ")}`,
    });
    showToast(
      `Simulator: ${regime.replace("_", " ")}`,
      regime === "CLEAN_CHOP" ? "green" : regime === "UPTREND_DRIFT" ? "cyan" : "red"
    );
  };

  const handleAskSupervisor = async (prompt: string) => {
    setAiBusy(true);
    setChatMessages((prev) => [...prev, { id: `U-${Date.now()}`, ts: Date.now(), role: "user", content: prompt }]);
    try {
      const res = await runSupervisorQuery(prompt, {
        snapshot,
        trades: dayState.trades,
        decisionLog,
        activeBlackout,
        breakevenWinRatePct: riskCalc.breakevenWinRatePct,
        consecutiveLosses: dayState.consecutiveLosses,
        dayPnlUsd,
        equity: riskSettings.equity,
      });
      setSupervisor((prev) => ({
        ...prev,
        directive: res.directive,
        rationale: res.rationale,
        updatedAt: Date.now(),
        source: res.source,
        riskScore: res.riskScore,
      }));
      setChatMessages((prev) => [
        ...prev,
        {
          id: `A-${Date.now()}`,
          ts: Date.now(),
          role: "assistant",
          content: res.reply,
          directive: res.directive,
          source: res.source,
        },
      ]);
      pushLog({ kind: "SUPERVISOR", code: res.directive, message: `Supervisor audit: ${res.rationale}` });
    } finally {
      setAiBusy(false);
    }
  };

  const handleEvaluateHeadline = (headline: string) => {
    const res = evaluateHeadlineRisk(headline);
    const blackoutUntil = res.headlineVerdict?.blackoutTriggered ? Date.now() + 15 * 60000 : null;
    setSupervisor((prev) => ({
      ...prev,
      directive: res.directive,
      rationale: res.rationale,
      updatedAt: Date.now(),
      source: res.source,
      riskScore: res.riskScore,
      manualMacroBlackoutUntil: blackoutUntil ?? prev.manualMacroBlackoutUntil,
      manualMacroReason: blackoutUntil ? `Headline: ${headline.slice(0, 48)}` : prev.manualMacroReason,
    }));
    if (blackoutUntil) {
      setNewsEvents((prev) => [
        {
          id: `HDLN-${Date.now()}`,
          label: headline.slice(0, 42),
          timeBerlin: new Intl.DateTimeFormat("en-GB", {
            timeZone: "Europe/Berlin",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
          }).format(new Date()),
          dateIso: new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date()),
          enabled: true,
          impact: "HIGH",
          bufferBeforeMin: 0,
          bufferAfterMin: 15,
          source: "HEADLINE",
          expiresAtTs: blackoutUntil,
        },
        ...prev,
      ]);
      pushLog({ kind: "BLACKOUT", code: "MACRO_15M", message: `15m RED blackout: "${headline.slice(0, 64)}"` });
      showToast("15m Macro Blackout ENGAGED", "red");
    } else {
      showToast(`Headline risk: ${res.headlineVerdict?.severity}`, "amber");
    }
    setChatMessages((prev) => [
      ...prev,
      { id: `U-${Date.now()}`, ts: Date.now(), role: "user", content: `[HEADLINE] ${headline}` },
      {
        id: `A-${Date.now() + 1}`,
        ts: Date.now(),
        role: "assistant",
        content: res.reply,
        directive: res.directive,
        source: res.source,
        headlineVerdict: res.headlineVerdict,
      },
    ]);
  };

  const handleOverrideDirective = (d: SupervisorDirective) => {
    setSupervisor((prev) => ({
      ...prev,
      directive: d,
      rationale: `Manual operator override → ${d}`,
      updatedAt: Date.now(),
      riskScore: d === "PAUSE_TREND_RISK" ? 90 : d === "HALF_SIZE" ? 50 : 20,
    }));
    pushLog({ kind: "SUPERVISOR", code: d, message: `Manual directive override set to ${d}` });
    showToast(`Directive: ${d}`, d === "FULL_SIZE" ? "green" : d === "HALF_SIZE" ? "amber" : "red");
  };

  const handlePlaceCTraderOrder = async (signal: MicroSignal) => {
    if (!cTraderArmed || snapshot?.regime === "RED") {
      showToast("Blocked: cTrader disarmed or stand-down active", "red");
      return;
    }
    const lots = supervisor.directive === "HALF_SIZE" ? riskCalc.halfLots : riskCalc.recommendedLots;
    const res = await feedRef.current?.placeCTraderBracket({ side: signal.side, lots, tp: signal.tp, sl: signal.sl });
    if (res?.ok) showToast(`cTrader order sent (${res.orderId || "OK"})`, "green");
    else showToast(res?.error || "cTrader execution failed", "red");
  };

  const handleResetDay = () => {
    setShowResetDayModal(false);
    setDayState(createEmptyDayState(riskSettings.equity));
    setLatestSignal(null);
    pendingLimitRef.current = null;
    setPendingLimit(null);
    openPosRef.current = null;
    setOpenPosition(null);
    pushLog({ kind: "SYSTEM", code: "NEW_DAY", message: `Started new day. Baseline equity $${riskSettings.equity.toFixed(2)}.` });
    showToast("New trading day started", "cyan");
  };

  return (
    <div className="app-shell">
      <TopHeader
        snapshot={snapshot}
        feedMode={feedMode}
        simRegime={simRegime}
        onChangeRegime={handleChangeRegime}
        directive={supervisor.directive}
      />

      <main className="main-content">
        {activeTab === "radar" && (
          <RadarTab
            bars={bars}
            currentBar={currentBar}
            snapshot={snapshot}
            structure={structure}
            quantConfig={controls.quantConfig}
            overlays={overlays}
            onToggleOverlay={(key) => setOverlays((prev) => ({ ...prev, [key]: !prev[key] }))}
            latestSignal={latestSignal}
            openPosition={openPosition}
            pendingLimit={pendingLimit}
            armedInfo={armedInfo}
            riskCalc={riskCalc}
            directive={supervisor.directive}
            paperAutoTrader={controls.paperAutoTrader}
            passiveLimitEntry={controls.passiveLimitEntry}
            feedMode={feedMode}
            cTraderArmed={cTraderArmed}
            onTakePaperTrade={(sig) => submitSignalEntry(sig, "PAPER_MANUAL")}
            onCancelPendingLimit={() => {
              pendingLimitRef.current = null;
              setPendingLimit(null);
              showToast("Limit order cancelled", "amber");
            }}
            onForceFillLimit={() => {
              const lim = pendingLimitRef.current;
              const t = lastTickRef.current;
              if (!lim || !t) return;
              pendingLimitRef.current = null;
              setPendingLimit(null);
              fillPosition(lim.side === "LONG" ? t.ask : t.bid, "MARKET", lim, t.ts);
            }}
            onClosePosition={() => {
              const pos = openPosRef.current;
              const t = lastTickRef.current;
              if (!pos || !t) return;
              closeOpenPosition(pos.side === "LONG" ? t.bid : t.ask, "MANUAL", t.ts);
            }}
            onPlaceCTraderOrder={handlePlaceCTraderOrder}
            onToggleAutoTrader={() =>
              setControls((prev) => {
                const next = !prev.paperAutoTrader;
                showToast(`Paper Auto-Trader ${next ? "ENABLED" : "OFF"}`, next ? "green" : "amber");
                return { ...prev, paperAutoTrader: next };
              })
            }
            barTiming={barTiming}
          />
        )}

        {activeTab === "agent" && (
          <AgentTab
            supervisor={supervisor}
            messages={chatMessages}
            aiBusy={aiBusy}
            onAskSupervisor={handleAskSupervisor}
            onEvaluateHeadline={handleEvaluateHeadline}
            onOverrideDirective={handleOverrideDirective}
            onClearMacroBlackout={() =>
              setSupervisor((prev) => ({
                ...prev,
                manualMacroBlackoutUntil: null,
                manualMacroReason: null,
                directive: "FULL_SIZE",
                rationale: "Macro blackout cleared manually.",
                riskScore: 25,
              }))
            }
            controls={controls}
            onUpdateControls={setControls}
            decisionLog={decisionLog}
            onClearLog={() => setDecisionLog([])}
            feedMode={feedMode}
            cTraderArmed={cTraderArmed}
            onRequestToggleCTraderArm={() => {
              if (cTraderArmed) setCTraderArmed(false);
              else setShowCTraderArmModal(true);
            }}
            cooldownRemainingSec={cooldownRemainingSec}
            killSwitchTriggered={dayState.killSwitchTriggered}
            onResetKillSwitch={() =>
              setDayState((prev) => ({
                ...prev,
                consecutiveLosses: 0,
                cooldownUntilTs: null,
                killSwitchTriggered: false,
                killSwitchReason: null,
              }))
            }
          />
        )}

        {activeTab === "risk" && (
          <RiskTab
            settings={riskSettings}
            onUpdate={setRiskSettings}
            calc={riskCalc}
            liveMid={snapshot?.mid}
            liveSpread={snapshot?.spread}
          />
        )}

        {activeTab === "session" && (
          <SessionTab
            guardrails={guardrails}
            onUpdateGuardrails={setGuardrails}
            newsEvents={newsEvents}
            onAddNews={(ev) => setNewsEvents((prev) => [ev, ...prev])}
            onToggleNews={(id) =>
              setNewsEvents((prev) => prev.map((e) => (e.id === id ? { ...e, enabled: !e.enabled } : e)))
            }
            onDeleteNews={(id) => setNewsEvents((prev) => prev.filter((e) => e.id !== id))}
            activeBlackout={activeBlackout}
            trades={dayState.trades}
            limitsPlaced={dayState.limitsPlaced}
            limitsFilled={dayState.limitsFilled}
            limitsExpired={dayState.limitsExpired}
            dailyScalpTarget={riskSettings.dailyScalpTarget}
            breakevenWinRatePct={riskCalc.breakevenWinRatePct}
            onRequestResetDay={() => setShowResetDayModal(true)}
          />
        )}
      </main>

      {toast && (
        <div
          style={{
            position: "fixed",
            bottom: "calc(var(--nav-height) + var(--safe-bottom) + 12px)",
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 60,
            pointerEvents: "none",
            maxWidth: "90vw",
          }}
        >
          <span
            className={`badge ${toast.cls}`}
            style={{
              fontSize: 11,
              padding: "6px 12px",
              borderRadius: 99,
              boxShadow: "0 8px 24px rgba(0,0,0,0.65)",
              background: "#0d1320",
            }}
          >
            {toast.msg}
          </span>
        </div>
      )}

      <nav className="bottom-nav" aria-label="Primary Terminal Navigation">
        <div className="bottom-nav-inner">
          <button
            type="button"
            id="nav-tab-radar"
            className={`nav-tab ${activeTab === "radar" ? "active" : ""}`}
            onClick={() => setActiveTab("radar")}
          >
            <Radar size={19} strokeWidth={activeTab === "radar" ? 2.3 : 1.8} />
            <span>Radar</span>
            {(openPosition || pendingLimit) && <span className="nav-badge">{openPosition ? "1" : "L"}</span>}
          </button>

          <button
            type="button"
            id="nav-tab-agent"
            className={`nav-tab ${activeTab === "agent" ? "active" : ""}`}
            onClick={() => setActiveTab("agent")}
          >
            <BrainCircuit size={19} strokeWidth={activeTab === "agent" ? 2.3 : 1.8} />
            <span>Agent</span>
            {controls.paperAutoTrader && (
              <span className="nav-badge" style={{ background: "#38bdf8" }}>
                A
              </span>
            )}
          </button>

          <button
            type="button"
            id="nav-tab-risk"
            className={`nav-tab ${activeTab === "risk" ? "active" : ""}`}
            onClick={() => setActiveTab("risk")}
          >
            <Calculator size={19} strokeWidth={activeTab === "risk" ? 2.3 : 1.8} />
            <span>Risk</span>
          </button>

          <button
            type="button"
            id="nav-tab-session"
            className={`nav-tab ${activeTab === "session" ? "active" : ""}`}
            onClick={() => setActiveTab("session")}
          >
            <CalendarClock size={19} strokeWidth={activeTab === "session" ? 2.3 : 1.8} />
            <span>Session</span>
            {dayState.trades.length > 0 && (
              <span className="nav-badge" style={{ background: "#1e293b", color: "#e2e8f0" }}>
                {dayState.trades.length}
              </span>
            )}
          </button>
        </div>
      </nav>

      <ConfirmModal
        open={showCTraderArmModal}
        title="Arm Live 1-Tap cTrader Execution?"
        body="Enabling this switch allows sending live US500 bracket orders (0.05% TP / 0.08% SL) at 1:200 leverage directly through the cTrader WebView SDK. Orders remain blocked whenever Stand-Down is RED or the Daily Drawdown Kill-Switch is active."
        confirmLabel="I Understand — Arm Live"
        confirmVariant="danger"
        onConfirm={() => {
          setCTraderArmed(true);
          setShowCTraderArmModal(false);
          pushLog({ kind: "SYSTEM", code: "LIVE_ARM", message: "1-Tap cTrader bracket execution ARMED." });
        }}
        onCancel={() => setShowCTraderArmModal(false)}
      />

      <ConfirmModal
        open={showResetDayModal}
        title="Start New Trading Day?"
        body="This clears today's trade journal, limit fill stats, consecutive losses, cooldown, and kill-switch flags. Export your ML CSV dataset first if you want to keep today's feature vectors."
        confirmLabel="Start New Day"
        confirmVariant="amber"
        onConfirm={handleResetDay}
        onCancel={() => setShowResetDayModal(false)}
      />
    </div>
  );
}

export default App;
