export function createSoundglassAudio() {
  let context: AudioContext | undefined;
  let muted = false;
  const unlock = () => {
    if (context) { void context.resume().catch(() => undefined); return; }
    try {
      const Audio = window.AudioContext ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Audio) return;
      context = new Audio(); void context.resume().catch(() => undefined);
    } catch { context = undefined; }
  };
  const tone = (frequency: number, duration: number, volume: number, type: OscillatorType = "sine") => {
    if (muted || !context || context.state !== "running") return;
    const now = context.currentTime;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = type; oscillator.frequency.setValueAtTime(frequency, now);
    if (type === "sine") oscillator.frequency.exponentialRampToValueAtTime(frequency * 0.988, now + duration);
    gain.gain.setValueAtTime(0.0001, now); gain.gain.exponentialRampToValueAtTime(volume, now + 0.012); gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    oscillator.connect(gain); gain.connect(context.destination); oscillator.start(now); oscillator.stop(now + duration + 0.02);
    oscillator.addEventListener("ended", () => { oscillator.disconnect(); gain.disconnect(); }, { once: true });
  };
  return {
    unlock,
    setMuted(value: boolean) { muted = value; if (value) void context?.suspend().catch(() => undefined); else unlock(); },
    bell(pitch: number) { tone(523.25 + pitch * 100, 0.85, 0.11); setTimeout(() => tone(1046.5 + pitch * 110, 0.4, 0.035), 32); },
    chime(index: number) { tone(index ? 659.25 : 392, 1.35, 0.09); },
    door() { tone(146.8, 0.35, 0.055, "triangle"); tone(220, 0.5, 0.03); },
    footstep() { tone(85, 0.045, 0.022, "triangle"); },
    success() { [392, 523.25, 659.25].forEach((frequency, i) => setTimeout(() => tone(frequency, 0.6, 0.06), i * 130)); },
    failure() { tone(196, 0.75, 0.07, "triangle"); },
    dispose() { void context?.close().catch(() => undefined); context = undefined; }
  };
}
