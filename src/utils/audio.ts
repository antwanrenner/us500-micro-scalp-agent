// Subtle Web Audio API synthesizer for institutional micro-scalp alerts (zero audio files)

class TerminalAudio {
  private ctx: AudioContext | null = null;

  private ensureContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => undefined);
    }
    return this.ctx;
  }

  private tone(freq: number, duration: number, type: OscillatorType = "sine", gainPeak = 0.06, delay = 0): void {
    try {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, ctx.currentTime + delay);
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + delay);
      gain.gain.exponentialRampToValueAtTime(gainPeak, ctx.currentTime + delay + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + delay + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + delay);
      osc.stop(ctx.currentTime + delay + duration + 0.02);
    } catch {
      // Audio playback blocked before user gesture — fail silently
    }
  }

  public playSignal(): void {
    this.tone(740, 0.09, "triangle", 0.07, 0);
    this.tone(987.77, 0.14, "triangle", 0.08, 0.09);
  }

  public playArmed(): void {
    this.tone(523.25, 0.06, "sine", 0.035, 0);
  }

  public playWin(): void {
    this.tone(587.33, 0.08, "sine", 0.06, 0);
    this.tone(880, 0.16, "sine", 0.07, 0.08);
  }

  public playLoss(): void {
    this.tone(311.13, 0.12, "triangle", 0.055, 0);
    this.tone(246.94, 0.18, "triangle", 0.055, 0.11);
  }
}

export const terminalAudio = new TerminalAudio();
