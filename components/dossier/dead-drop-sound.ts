/**
 * Sound effects for the dead drop, made in the browser with the Web Audio
 * API, so there are no audio files: an alarm hit when the self-destruct
 * starts, a beep each second, crackling fire and an explosion.
 */

let context: AudioContext | null = null;
let master: GainNode | null = null;

/** Creates or wakes the audio. Call it from a click or key press: browsers keep pages silent until then. */
export function armSound(): void {
  if (!("AudioContext" in window)) return;
  if (!context) {
    context = new AudioContext();
    const compressor = context.createDynamicsCompressor();
    master = context.createGain();
    master.gain.value = 0.8;
    master.connect(compressor).connect(context.destination);
  }
  if (context.state === "suspended") void context.resume();
}

function audio(): { c: AudioContext; out: GainNode } | null {
  return context && master ? { c: context, out: master } : null;
}

/** White noise; with a density below 1, sparse clicks instead (for crackle). */
function noiseBuffer(c: AudioContext, seconds: number, density = 1) {
  const buffer = c.createBuffer(
    1,
    Math.ceil(c.sampleRate * seconds),
    c.sampleRate,
  );
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i += 1) {
    // Sound texture, not security.
    // eslint-disable-next-line sonarjs/pseudo-random
    data[i] = Math.random() < density ? Math.random() * 2 - 1 : 0;
  }
  return buffer;
}

/** A gain node that fades in to `peak` and back out. */
function envelope(
  c: AudioContext,
  out: AudioNode,
  start: number,
  peak: number,
  attack: number,
  release: number,
) {
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(peak, start + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, start + attack + release);
  g.connect(out);
  return g;
}

interface Tone {
  wave: OscillatorType;
  from: number;
  to?: number;
  start: number;
  peak: number;
  attack?: number;
  release: number;
  lowpass?: number;
}

function tone(c: AudioContext, out: AudioNode, t: Tone) {
  const attack = t.attack ?? 0.005;
  const end = t.start + attack + t.release;
  const osc = c.createOscillator();
  osc.type = t.wave;
  osc.frequency.setValueAtTime(t.from, t.start);
  if (t.to !== undefined) osc.frequency.exponentialRampToValueAtTime(t.to, end);
  let input: AudioNode = envelope(c, out, t.start, t.peak, attack, t.release);
  if (t.lowpass !== undefined) {
    const filter = c.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = t.lowpass;
    filter.connect(input);
    input = filter;
  }
  osc.connect(input);
  osc.start(t.start);
  osc.stop(end + 0.05);
}

/** A low, clashing brass-like hit as the self-destruct starts. */
export function playAlarmHit(): void {
  const a = audio();
  if (!a) return;
  const t = a.c.currentTime;
  // A and D sharp: a tritone, the tensest interval there is.
  for (const hz of [55, 77.78, 110, 155.56]) {
    tone(a.c, a.out, {
      wave: "sawtooth",
      from: hz,
      to: hz * 0.94,
      start: t,
      peak: 0.12,
      attack: 0.02,
      release: 1.4,
      lowpass: 900,
    });
  }
}

/** One beep per second of the countdown, higher and doubled near the end. */
export function playCountdownBeep(secondsLeft: number): void {
  const a = audio();
  if (!a) return;
  const t = a.c.currentTime;
  const hz = 1400 - secondsLeft * 120;
  const beeps = secondsLeft <= 2 ? [0, 0.16] : [0];
  for (const offset of beeps) {
    tone(a.c, a.out, {
      wave: "square",
      from: hz,
      start: t + offset,
      peak: 0.07,
      release: 0.11,
      lowpass: 3200,
    });
  }
}

/** Crackling fire that swells over the countdown. Returns a function that puts it out. */
export function startFire(): () => void {
  const a = audio();
  if (!a) return () => undefined;
  const { c, out } = a;
  const t = c.currentTime;

  const roar = c.createBufferSource();
  roar.buffer = noiseBuffer(c, 2);
  roar.loop = true;
  const low = c.createBiquadFilter();
  low.type = "lowpass";
  low.frequency.value = 600;

  const crackle = c.createBufferSource();
  crackle.buffer = noiseBuffer(c, 3, 0.002);
  crackle.loop = true;
  const high = c.createBiquadFilter();
  high.type = "highpass";
  high.frequency.value = 1500;

  const level = c.createGain();
  level.gain.setValueAtTime(0.0001, t);
  level.gain.exponentialRampToValueAtTime(0.5, t + 4.5);
  roar.connect(low).connect(level);
  crackle.connect(high).connect(level);
  level.connect(out);
  roar.start(t);
  crackle.start(t);

  return () => {
    const now = c.currentTime;
    level.gain.cancelScheduledValues(now);
    level.gain.setTargetAtTime(0, now, 0.08);
    roar.stop(now + 0.5);
    crackle.stop(now + 0.5);
  };
}

/** The explosion: a blast of noise that darkens as it fades, over a deep thump. */
export function playBoom(): void {
  const a = audio();
  if (!a) return;
  const { c, out } = a;
  const t = c.currentTime;

  const blast = c.createBufferSource();
  blast.buffer = noiseBuffer(c, 3);
  const muffle = c.createBiquadFilter();
  muffle.type = "lowpass";
  muffle.frequency.setValueAtTime(4000, t);
  muffle.frequency.exponentialRampToValueAtTime(60, t + 2.5);
  blast.connect(muffle).connect(envelope(c, out, t, 1, 0.01, 2.8));
  blast.start(t);
  blast.stop(t + 3);

  tone(c, out, {
    wave: "sine",
    from: 120,
    to: 28,
    start: t,
    peak: 1,
    attack: 0.01,
    release: 1.6,
  });
}
