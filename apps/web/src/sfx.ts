/** Small synthesized sound cues (no audio files): soft enough to leave on, mutable from the game menu. */
type Cue = "move" | "build" | "recruit" | "card" | "turn" | "hit" | "round" | "click";

const KEY = "heroes-sound";
let ctx: AudioContext | null = null;
let muted = (() => {
  try {
    return localStorage.getItem(KEY) === "off";
  } catch {
    return false;
  }
})();

export const soundOn = () => !muted;
export function setSound(on: boolean) {
  muted = !on;
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    // ignore
  }
}

function tone(freq: number, start: number, dur: number, type: OscillatorType, gain: number) {
  const c = ctx!;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, c.currentTime + start);
  g.gain.setValueAtTime(0, c.currentTime + start);
  g.gain.linearRampToValueAtTime(gain, c.currentTime + start + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + start + dur);
  o.connect(g).connect(c.destination);
  o.start(c.currentTime + start);
  o.stop(c.currentTime + start + dur + 0.05);
}

function noise(start: number, dur: number, gain: number, freq: number) {
  const c = ctx!;
  const buf = c.createBuffer(1, Math.ceil(c.sampleRate * dur), c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
  const src = c.createBufferSource();
  src.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = "bandpass";
  f.frequency.value = freq;
  const g = c.createGain();
  g.gain.value = gain;
  src.connect(f).connect(g).connect(c.destination);
  src.start(c.currentTime + start);
}

export function play(cue: Cue) {
  if (muted || typeof window === "undefined" || !("AudioContext" in window)) return;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    switch (cue) {
      case "click":
        tone(660, 0, 0.06, "triangle", 0.04);
        break;
      case "move":
        noise(0, 0.08, 0.25, 500);
        noise(0.12, 0.08, 0.2, 450);
        break;
      case "build":
        noise(0, 0.07, 0.5, 1800);
        noise(0.16, 0.07, 0.45, 1600);
        tone(220, 0.3, 0.25, "triangle", 0.05);
        break;
      case "recruit":
        tone(523, 0, 0.18, "triangle", 0.06);
        tone(659, 0.1, 0.18, "triangle", 0.06);
        tone(784, 0.2, 0.3, "triangle", 0.06);
        break;
      case "card":
        noise(0, 0.12, 0.18, 3000);
        break;
      case "turn":
        tone(196, 0, 0.9, "sine", 0.08);
        tone(294, 0.02, 0.8, "sine", 0.04);
        break;
      case "hit":
        noise(0, 0.15, 0.6, 900);
        tone(110, 0, 0.18, "square", 0.04);
        break;
      case "round":
        tone(392, 0, 0.25, "triangle", 0.06);
        tone(523, 0.18, 0.25, "triangle", 0.06);
        tone(659, 0.36, 0.5, "triangle", 0.06);
        break;
    }
  } catch {
    // audio unavailable: play silently
  }
}
