import React, { useEffect, useRef } from "react";
import type { EngineSnapshot, TickBar } from "../engine/quantAgent";
import type { StructureSnapshot } from "../engine/structureEngine";
import type { ChartOverlays, OpenPosition, PendingLimitOrder } from "../types/terminal";

interface TickChartCanvasProps {
  bars: TickBar[];
  currentBar: TickBar | null;
  ticksPerBar: number;
  snapshot: EngineSnapshot | null;
  structure: StructureSnapshot | null;
  overlays: ChartOverlays;
  openPosition: OpenPosition | null;
  pendingLimit: PendingLimitOrder | null;
  armedExtreme: number;
  armedSide: "LONG" | "SHORT" | null;
  ewmaAlpha: number;
}

/**
 * High-DPI HTML5 Canvas 50-Tick Candlestick Chart with:
 * - Bid/Ask spread ribbon
 * - EWMA Fair Value & ±2σ Mean-Reversion Bands
 * - Auto-Drawn Upper & Lower Micro-Trendlines (fractal pivots)
 * - Rolling 30-bar Linear Regression Channel
 * - Horizontal Micro S/R liquidity lines (+ sweep highlight)
 * - Active Entry / Green TP / Red SL lines
 */
export const TickChartCanvas: React.FC<TickChartCanvasProps> = ({
  bars,
  currentBar,
  ticksPerBar,
  snapshot,
  structure,
  overlays,
  openPosition,
  pendingLimit,
  armedExtreme,
  armedSide,
  ewmaAlpha,
}) => {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sizeRef = useRef<{ w: number; h: number }>({ w: 360, h: 272 });
  const drawRef = useRef<() => void>(() => {});

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        sizeRef.current = {
          w: Math.max(240, Math.floor(entry.contentRect.width)),
          h: Math.max(200, Math.floor(entry.contentRect.height)),
        };
      }
      drawRef.current();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const draw = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const { w, h } = sizeRef.current;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Background OLED plot area
    ctx.fillStyle = "#080b12";
    ctx.fillRect(0, 0, w, h);

    const allBars: TickBar[] = currentBar ? [...bars, currentBar] : [...bars];
    if (allBars.length === 0) {
      ctx.fillStyle = "#64748b";
      ctx.font = "12px JetBrains Mono, monospace";
      ctx.textAlign = "center";
      ctx.fillText("Waiting for tick bars...", w / 2, h / 2);
      return;
    }

    // Show last 52 tick-bars for mobile readability
    const maxVisible = w >= 600 ? 64 : 46;
    const visible = allBars.slice(-maxVisible);
    const padRight = 58;
    const padTop = 14;
    const padBottom = 22;
    const padLeft = 8;
    const plotW = w - padLeft - padRight;
    const plotH = h - padTop - padBottom;

    // Reconstruct local EWMA band history across visible bars so bands curve smoothly
    const bandSeries: { fv: number; upper: number; lower: number }[] = [];
    if (bars.length > 0) {
      let fv = allBars[0].close;
      let evar = Math.pow(fv * 0.0003, 2);
      const startIndex = Math.max(0, allBars.length - visible.length);
      for (let i = 0; i < allBars.length; i++) {
        const b = allBars[i];
        const diff = b.close - fv;
        fv = fv + ewmaAlpha * diff;
        evar = (1 - ewmaAlpha) * evar + ewmaAlpha * diff * diff;
        if (i >= startIndex) {
          const std = Math.max(Math.sqrt(evar), b.close * 0.00015);
          bandSeries.push({ fv, upper: fv + 2 * std, lower: fv - 2 * std });
        }
      }
      // Override final point with exact live snapshot values
      if (snapshot && bandSeries.length > 0) {
        bandSeries[bandSeries.length - 1] = {
          fv: snapshot.fairValue,
          upper: snapshot.upperBand,
          lower: snapshot.lowerBand,
        };
      }
    }

    // Compute Y range dynamically from candles + visible overlays + active position
    let minP = Infinity;
    let maxP = -Infinity;
    for (const b of visible) {
      if (b.low < minP) minP = b.low;
      if (b.high > maxP) maxP = b.high;
    }
    if (overlays.bands) {
      for (const bd of bandSeries) {
        if (bd.lower < minP) minP = bd.lower;
        if (bd.upper > maxP) maxP = bd.upper;
      }
    }
    if (snapshot) {
      minP = Math.min(minP, snapshot.bid);
      maxP = Math.max(maxP, snapshot.ask);
    }
    if (openPosition) {
      minP = Math.min(minP, openPosition.sl, openPosition.tp, openPosition.entryPrice);
      maxP = Math.max(maxP, openPosition.sl, openPosition.tp, openPosition.entryPrice);
    }
    if (maxP - minP < 2.2) {
      const center = (maxP + minP) / 2;
      minP = center - 1.1;
      maxP = center + 1.1;
    }
    const yPad = (maxP - minP) * 0.12;
    minP -= yPad;
    maxP += yPad;

    const firstBarIdx = visible[0].index;
    const stepX = plotW / Math.max(1, visible.length);
    const barIndexToX = (bIdx: number) => padLeft + (bIdx - firstBarIdx + 0.5) * stepX;
    const priceToY = (p: number) => padTop + ((maxP - p) / (maxP - minP)) * plotH;

    // Subtle horizontal price grid
    const gridSteps = 5;
    ctx.strokeStyle = "rgba(30, 41, 59, 0.55)";
    ctx.lineWidth = 1;
    ctx.font = "10px JetBrains Mono, monospace";
    ctx.fillStyle = "#64748b";
    ctx.textAlign = "left";
    for (let i = 0; i <= gridSteps; i++) {
      const p = minP + ((maxP - minP) * i) / gridSteps;
      const y = Math.round(priceToY(p)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(w - padRight, y);
      ctx.stroke();
      ctx.fillText(p.toFixed(1), w - padRight + 5, y + 3);
    }

    // Clip to plot area for overlays & candles
    ctx.save();
    ctx.beginPath();
    ctx.rect(padLeft, padTop, plotW, plotH);
    ctx.clip();

    // --- OVERLAY 1: Linear Regression Channel ---
    if (overlays.regChannel && structure?.regChannel) {
      const rc = structure.regChannel;
      const x1 = barIndexToX(rc.startBarIndex);
      const x2 = barIndexToX(rc.endBarIndex);
      const y1Mid = priceToY(rc.startMid);
      const y2Mid = priceToY(rc.endMid);
      const offsetPx = Math.abs(priceToY(rc.endMid) - priceToY(rc.endMid + 2 * rc.residualStd));

      // Shaded channel zone
      ctx.fillStyle = "rgba(245, 158, 11, 0.06)";
      ctx.beginPath();
      ctx.moveTo(x1, y1Mid - offsetPx);
      ctx.lineTo(x2, y2Mid - offsetPx);
      ctx.lineTo(x2, y2Mid + offsetPx);
      ctx.lineTo(x1, y1Mid + offsetPx);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = "rgba(245, 158, 11, 0.45)";
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(x1, y1Mid - offsetPx);
      ctx.lineTo(x2, y2Mid - offsetPx);
      ctx.moveTo(x1, y1Mid + offsetPx);
      ctx.lineTo(x2, y2Mid + offsetPx);
      ctx.stroke();

      ctx.strokeStyle = "rgba(245, 158, 11, 0.65)";
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(x1, y1Mid);
      ctx.lineTo(x2, y2Mid);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // --- OVERLAY 2: EWMA Fair Value & ±2σ Bands ---
    if (overlays.bands && bandSeries.length === visible.length) {
      ctx.fillStyle = "rgba(56, 189, 248, 0.06)";
      ctx.beginPath();
      for (let i = 0; i < visible.length; i++) {
        const x = padLeft + (i + 0.5) * stepX;
        const y = priceToY(bandSeries[i].upper);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      for (let i = visible.length - 1; i >= 0; i--) {
        const x = padLeft + (i + 0.5) * stepX;
        ctx.lineTo(x, priceToY(bandSeries[i].lower));
      }
      ctx.closePath();
      ctx.fill();

      // Upper & lower ±2σ rails
      ctx.strokeStyle = "rgba(56, 189, 248, 0.42)";
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      bandSeries.forEach((bd, i) => {
        const x = padLeft + (i + 0.5) * stepX;
        const y = priceToY(bd.upper);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.beginPath();
      bandSeries.forEach((bd, i) => {
        const x = padLeft + (i + 0.5) * stepX;
        const y = priceToY(bd.lower);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();

      // Fair Value midline
      ctx.strokeStyle = "rgba(56, 189, 248, 0.85)";
      ctx.lineWidth = 1.25;
      ctx.setLineDash([]);
      ctx.beginPath();
      bandSeries.forEach((bd, i) => {
        const x = padLeft + (i + 0.5) * stepX;
        const y = priceToY(bd.fv);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }

    // --- OVERLAY 3: Horizontal Micro S/R Liquidity Lines ---
    if (overlays.sr && structure) {
      for (const sr of structure.srLevels) {
        const y = priceToY(sr.price);
        if (y < padTop || y > padTop + plotH) continue;
        ctx.strokeStyle = sr.sweptRecently
          ? "#fbbf24"
          : sr.kind === "RESISTANCE"
            ? "rgba(239, 68, 68, 0.4)"
            : sr.kind === "SUPPORT"
              ? "rgba(16, 185, 129, 0.4)"
              : "rgba(148, 163, 184, 0.35)";
        ctx.lineWidth = sr.sweptRecently ? 1.8 : 1;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(padLeft, y);
        ctx.lineTo(w - padRight, y);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = sr.sweptRecently ? "#fbbf24" : "#64748b";
        ctx.font = "9px JetBrains Mono, monospace";
        ctx.textAlign = "left";
        const tag = `${sr.kind === "RESISTANCE" ? "R" : sr.kind === "SUPPORT" ? "S" : "P"}×${sr.touches}${sr.sweptRecently ? " SWEEP" : ""}`;
        ctx.fillText(tag, padLeft + 3, y - 3);
      }
    }

    // --- 50-TICK CANDLESTICKS ---
    const candleW = Math.max(2.5, Math.min(9, stepX * 0.62));
    for (let i = 0; i < visible.length; i++) {
      const b = visible[i];
      const x = padLeft + (i + 0.5) * stepX;
      const yO = priceToY(b.open);
      const yC = priceToY(b.close);
      const yH = priceToY(b.high);
      const yL = priceToY(b.low);
      const bullish = b.close >= b.open;
      const isLive = currentBar && i === visible.length - 1;
      const color = bullish ? "#10b981" : "#ef4444";

      // Wick
      ctx.strokeStyle = isLive ? (bullish ? "#34d399" : "#f87171") : color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, yH);
      ctx.lineTo(Math.round(x) + 0.5, yL);
      ctx.stroke();

      // Body
      const bodyTop = Math.min(yO, yC);
      const bodyH = Math.max(1.5, Math.abs(yC - yO));
      ctx.fillStyle = color;
      ctx.globalAlpha = isLive ? 0.95 : 0.85;
      ctx.fillRect(x - candleW / 2, bodyTop, candleW, bodyH);
      ctx.globalAlpha = 1;
    }

    // --- OVERLAY 4: Auto-Drawn Fractal Micro-Trendlines ---
    if (overlays.trendlines && structure) {
      const drawTL = (tl: NonNullable<StructureSnapshot["upperTrendline"]>, color: string) => {
        const x1 = barIndexToX(tl.startBarIndex);
        const y1 = priceToY(tl.startPrice);
        const x2 = barIndexToX(tl.endBarIndex);
        const y2 = priceToY(tl.endPrice);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.6;
        ctx.setLineDash([5, 3]);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        ctx.setLineDash([]);

        // Anchor dots on pivots
        ctx.fillStyle = color;
        for (const a of tl.anchors) {
          const ax = barIndexToX(a.barIndex);
          const ay = priceToY(a.price);
          ctx.beginPath();
          ctx.arc(ax, ay, 2.7, 0, Math.PI * 2);
          ctx.fill();
        }
      };

      if (structure.upperTrendline) drawTL(structure.upperTrendline, "#f87171");
      if (structure.lowerTrendline) drawTL(structure.lowerTrendline, "#34d399");
    }

    // --- Live Bid/Ask Spread Ribbon ---
    if (snapshot) {
      const yAsk = priceToY(snapshot.ask);
      const yBid = priceToY(snapshot.bid);
      const ribbonTop = Math.min(yAsk, yBid);
      const ribbonH = Math.max(2, Math.abs(yBid - yAsk));
      ctx.fillStyle = "rgba(56, 189, 248, 0.22)";
      ctx.fillRect(padLeft, ribbonTop, plotW, ribbonH);

      const yMid = priceToY(snapshot.mid);
      ctx.strokeStyle = "rgba(241, 245, 249, 0.55)";
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(padLeft, yMid);
      ctx.lineTo(w - padRight, yMid);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // --- Armed Extreme Line ---
    if (armedSide && armedExtreme > 0) {
      const yArm = priceToY(armedExtreme);
      ctx.strokeStyle = "rgba(245, 158, 11, 0.85)";
      ctx.lineWidth = 1.2;
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      ctx.moveTo(w - padRight - 95, yArm);
      ctx.lineTo(w - padRight, yArm);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // --- Pending Passive Limit Order Line ---
    if (pendingLimit && !openPosition) {
      const yLim = priceToY(pendingLimit.limitPrice);
      ctx.strokeStyle = "#fbbf24";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(padLeft, yLim);
      ctx.lineTo(w - padRight, yLim);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "#fbbf24";
      ctx.font = "bold 9px JetBrains Mono, monospace";
      ctx.textAlign = "left";
      ctx.fillText(`LIMIT ${pendingLimit.side} ${pendingLimit.limitPrice.toFixed(1)}`, padLeft + 4, yLim - 3);
    }

    // --- Active Position Lines (Entry / Green TP / Red SL) ---
    if (openPosition) {
      const drawPosLine = (price: number, color: string, label: string, dash: number[] = []) => {
        const y = priceToY(price);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.setLineDash(dash);
        ctx.beginPath();
        ctx.moveTo(padLeft, y);
        ctx.lineTo(w - padRight, y);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = color;
        ctx.font = "bold 9px JetBrains Mono, monospace";
        ctx.textAlign = "left";
        ctx.fillText(`${label} ${price.toFixed(1)}`, padLeft + 4, y - 3);
      };

      drawPosLine(
        openPosition.tp,
        openPosition.decayActive ? "#fbbf24" : "#10b981",
        openPosition.decayActive ? "SCRATCH TP" : "TP"
      );
      drawPosLine(openPosition.entryPrice, "#38bdf8", `${openPosition.side} (${openPosition.entryFillType})`, [4, 2]);
      drawPosLine(openPosition.sl, "#ef4444", "SL");
    }

    ctx.restore();

    // --- Right Axis Price Tags ---
    const drawAxisTag = (price: number, bg: string, fg: string) => {
      const y = Math.max(padTop + 7, Math.min(padTop + plotH - 7, priceToY(price)));
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.roundRect(w - padRight + 2, y - 8, padRight - 5, 16, 3);
      ctx.fill();
      ctx.fillStyle = fg;
      ctx.font = "bold 10px JetBrains Mono, monospace";
      ctx.textAlign = "center";
      ctx.fillText(price.toFixed(1), w - padRight + 2 + (padRight - 5) / 2, y + 3.5);
    };

    if (openPosition) {
      drawAxisTag(openPosition.tp, "#10b981", "#042116");
      drawAxisTag(openPosition.sl, "#ef4444", "#ffffff");
    }
    if (snapshot) {
      const midBg =
        snapshot.regime === "GREEN" ? "#10b981" : snapshot.regime === "RED" ? "#ef4444" : "#f59e0b";
      drawAxisTag(snapshot.mid, midBg, snapshot.regime === "RED" ? "#fff" : "#07110d");
    }

    // --- Bottom Tick-Clock Progress Strip ---
    const tickCount = currentBar?.tickCount ?? 0;
    const progress = Math.min(1, tickCount / Math.max(1, ticksPerBar));
    ctx.fillStyle = "#111827";
    ctx.fillRect(padLeft, h - 14, plotW, 5);
    ctx.fillStyle = "#38bdf8";
    ctx.fillRect(padLeft, h - 14, plotW * progress, 5);

    ctx.fillStyle = "#64748b";
    ctx.font = "9px JetBrains Mono, monospace";
    ctx.textAlign = "left";
    ctx.fillText(`50-TICK BAR #${currentBar?.index ?? bars[bars.length - 1]?.index ?? 0} (${tickCount}/${ticksPerBar})`, padLeft, h - 1);
    ctx.textAlign = "right";
    if (structure?.regChannel) {
      ctx.fillText(`REG R² ${structure.regChannel.r2.toFixed(2)}`, w - padRight, h - 1);
    }
  };

  drawRef.current = draw;

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => drawRef.current());
    return () => window.cancelAnimationFrame(raf);
  });

  return (
    <div className="chart-canvas-wrap" ref={wrapRef} id="tick-chart-container">
      <canvas ref={canvasRef} aria-label="US500 50-Tick Candlestick Chart" />
    </div>
  );
};
