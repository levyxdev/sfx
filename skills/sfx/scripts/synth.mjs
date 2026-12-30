// Parts for making a sound in code, or building one on recordings. No dependencies but ffmpeg (to read files).
//
//   import { rng, noise, scatter, struck, high, mix, load, save } from '<skill-dir>/scripts/synth.mjs';
//   const r = rng(1);
//   const cracks = scatter(0.3, r, { rate: (t) => 3500 * Math.exp(-t / 0.11), grain: (size) => struck(r, { hz: r.log(350, 3500), ring: 2.5, hard: 0.55 + 0.4 * size }) });
//   await save('crunch.wav', mix([[await load('footstep-snow-1'), 0, 0], [high(cracks, 1200), 0.005, -3]]));
//
// Every sound is a mono Float64Array at 48 kHz, times are in seconds, and the same seed gives the same sound. Where a
// frequency is asked for, a function of time (t => Hz) moves it. These are parts, not presets: write your own beside them.
import { writeFileSync } from 'node:fs';
import { SR, decode, find, loudest, timing, truePeak } from './audio.mjs';
import { distance, mono, print } from './ear.mjs';

export { SR };
const len = (s) => Math.max(1, Math.round(s * SR));
const gain = (db) => 10 ** (db / 20);
const at = (v, t) => (typeof v === 'function' ? v(t) : v);
const peakOf = (x) => { let p = 0; for (const v of x) p = Math.max(p, Math.abs(v)); return p; };

// Seeded chance: r() is 0..1; r.range(a, b) even; r.log(a, b) even in octaves (frequencies, sizes); r.gauss() normal.
export function rng(seed) {
  let s = (seed * 2654435761) >>> 0;
  const r = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  r.range = (a, b) => a + (b - a) * r();
  r.log = (a, b) => a * (b / a) ** r();
  r.gauss = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  return r;
}

// ---- sources ----

export function noise(seconds, r, color = 'white') {
  const x = new Float64Array(len(seconds));
  if (color === 'brown') { let y = 0; for (let i = 0; i < x.length; i++) x[i] = y = 0.998 * y + 0.063 * r.gauss(); return x; }
  let a = 0, b = 0, c = 0;
  for (let i = 0; i < x.length; i++) {
    const w = r.gauss();
    if (color !== 'pink') { x[i] = w; continue; }
    a = 0.99765 * a + w * 0.099046; b = 0.963 * b + w * 0.2965164; c = 0.57 * c + w * 1.0526913; // Kellet's pink filter
    x[i] = (a + b + c + w * 0.1848) * 0.35;
  }
  return x;
}

// A sine. A falling one (t => 40 + 80 * Math.exp(-t / 0.03)) is the weight under a hit.
export function tone(hz, seconds) {
  const x = new Float64Array(len(seconds));
  let ph = 0;
  for (let i = 0; i < x.length; i++) { x[i] = Math.sin(ph); ph += (2 * Math.PI * at(hz, i / SR)) / SR; }
  return x;
}

// Something struck: modes from `hz` up, each dying away in ring / its frequency seconds, which is what tells the ear
// the material: about 3 is wood or rubber, over 100 glass, over 400 steel left free to ring; held or loaded things ring
// far less. hard 0..1 is how short the contact is: harder is brighter. ratios: the modes' frequencies over the lowest
// (default: a bar's, slightly detuned; give your own for a plate, a pot, a shell).
export function struck(r, { hz, ring = 3, hard = 0.6, ratios = [1, 2.78, 5.44, 9, 13.4, 18.8], seconds } = {}) {
  const modes = ratios.map((k) => hz * k * r.range(0.97, 1.03)).filter((f) => f < 20000);
  const whole = (7 * ring) / hz + 0.005, x = new Float64Array(len(seconds ?? Math.min(4, whole)));
  const contact = 300 * (20000 / 300) ** hard; // the force pulse passes modes up to about here
  modes.forEach((f, k) => {
    const a = Math.exp(-0.35 * (f / contact) ** 2) / (k + 1) ** (1.6 - 1.2 * hard) * r.range(0.6, 1), w = (2 * Math.PI * f) / SR, d = Math.exp(-f / ring / SR);
    let e = a;
    for (let i = 0; i < x.length && e > 1e-6; i++, e *= d) x[i] += e * Math.sin(w * i);
  });
  // Stopped while still ringing (at 4 s, or at your seconds): the last quarter fades instead of breaking off.
  if (x.length < len(whole)) for (let i = 0, q = Math.ceil(x.length / 4); i < q; i++) x[x.length - 1 - i] *= i / q;
  return x;
}

// One bubble in liquid (van den Doel 2005): smaller is higher and shorter. mm: its radius, 0.3 (10 kHz) to 15 (200 Hz).
// rise 0.1 is a drop near the surface; 0 stays level, deeper down; much more is a cartoon blip.
export function bubble(mm, rise = 0.1) {
  const m = mm / 1000, f = 3 / m, d = 0.13 / m + 0.0072 * m ** -1.5;
  const x = new Float64Array(len(7 / d));
  for (let i = 0; i < x.length; i++) { const t = i / SR; x[i] = Math.sin(2 * Math.PI * f * (t + 0.5 * rise * d * t * t)) * Math.exp(-d * t); }
  return x;
}

// Many small events at random moments: crunching, crumpling, debris, fizz, drips. rate is events a second (a function
// of time to swell or die away). grain(size, t) returns one event; size 0..1 is its share of the largest one's level.
// Sizes follow the power law measured in crumpling paper (energies E^-1.5 over `span` dB): a few big, very many small.
export function scatter(seconds, r, { rate, grain, span = 40 }) {
  const events = [], step = 0.001, most = 10 ** (span / 20);
  for (let t = 0; t < seconds; t += step) {
    let expect = at(rate, t) * step;
    for (; expect > 0; expect--) if (r() < expect) events.push([t + r() * step, 1 / (1 + r() * (most - 1))]);
  }
  let out = new Float64Array(len(seconds + 1)), end = len(seconds);
  for (const [t, size] of events) {
    const g = grain(size, t), i0 = Math.round(t * SR), stop = i0 + g.length;
    if (stop > out.length) { const more = new Float64Array(Math.max(stop, out.length * 2)); more.set(out); out = more; } // each event rings out whole
    for (let i = 0; i < g.length; i++) out[i0 + i] += size * g[i];
    end = Math.max(end, stop);
  }
  return out.slice(0, end);
}

// A library sound by id, or any audio file (an m4a, the sound of a video), as mono; from and to cut it.
export async function load(name, { from = 0, to } = {}) {
  const { ch, n, channels } = decode(await find(name));
  const a = Math.round(from * SR), b = Math.min(n, to ? Math.round(to * SR) : n), x = new Float64Array(Math.max(1, b - a));
  for (const c of ch) for (let i = 0; i < x.length; i++) x[i] += c[a + i] / channels;
  return x;
}

// ---- shaping ----

// 12 dB an octave, stable while hz moves. q over 0.7 rings at hz: 1-2 colours noise, 5 and up whistles.
function filter(x, hz, q, pick) {
  const y = new Float64Array(x.length);
  let s1 = 0, s2 = 0, g, a1, a2, a3;
  const k = 1 / q;
  for (let i = 0; i < x.length; i++) {
    if (i % 16 === 0 && (i === 0 || typeof hz === 'function')) {
      g = Math.tan((Math.PI * Math.min(Math.max(at(hz, i / SR), 5), 21000)) / SR); a1 = 1 / (1 + g * (g + k)); a2 = g * a1; a3 = g * a2;
    }
    const v3 = x[i] - s2, v1 = a1 * s1 + a2 * v3, v2 = s2 + a2 * s1 + a3 * v3;
    s1 = 2 * v1 - s1; s2 = 2 * v2 - s2;
    y[i] = pick(v2, k * v1, x[i] - k * v1 - v2);
  }
  return y;
}
export const low = (x, hz, q = 0.7) => filter(x, hz, q, (l) => l);
export const band = (x, hz, q = 1) => filter(x, hz, q, (_, b) => b);
export const high = (x, hz, q = 0.7) => filter(x, hz, q, (_, __, h) => h);

// Level over time: points [[t, level], ...] joined by straight lines, or a function of time.
export function shape(x, env) {
  let k = 0;
  const f = typeof env === 'function' ? env : (t) => {
    while (k < env.length - 2 && t > env[k + 1][0]) k++;
    const [t0, v0] = env[k], [t1, v1] = env[k + 1] ?? env[k];
    return t <= t0 ? v0 : t >= t1 ? v1 : v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
  };
  return x.map((v, i) => v * f(i / SR));
}

// A rise of `attack` seconds, then a fall to 37% every tau seconds.
export const decay = (x, tau, attack = 0.001) => shape(x, (t) => (t < attack ? t / attack : 1) * Math.exp(-Math.max(0, t - attack) / tau));

// Play faster (over 1) or slower, pitch and all, as tape does: slower is bigger and heavier.
export function speed(x, rate) {
  const src = rate > 1 ? low(low(x, 20000 / rate), 20000 / rate) : x;
  return Float64Array.from({ length: Math.max(1, Math.floor(x.length / rate)) }, (_, i) => {
    const p = i * rate, j = Math.floor(p), f = p - j, a = src[j - 1] ?? 0, b = src[j], c = src[j + 1] ?? 0, d = src[j + 2] ?? 0;
    return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a))); // Catmull-Rom
  });
}

// Saturation: denser, and gives a low sound harmonics that small speakers can play. 1 is gentle, 4 is rough.
export const drive = (x, amount = 2) => { const p = peakOf(x) || 1; return x.map((v) => Math.tanh((amount * v) / p)); };

// The space it happens in: a few early reflections and a darkening tail. A small wet share glues layers together.
export function room(x, r, { seconds = 0.25, wet = 0.15, dark = 5000 } = {}) {
  const taps = [], n = len(seconds);
  for (let i = 0; i < 8; i++) taps.push([len(r.range(0.003, 0.03)), r.range(0.3, 0.7) * (r() < 0.5 ? -1 : 1)]);
  for (let i = 0; i < 700; i++) { const t = r(); taps.push([len(0.01) + Math.floor(t * n), 0.35 * r.gauss() * Math.exp(-6.9 * t)]); }
  const tail = new Float64Array(x.length + len(0.04) + n);
  for (const [d, a] of taps) for (let i = 0; i < x.length; i++) tail[i + d] += a * x[i];
  const soft = low(tail, dark), k = (wet * peakOf(x)) / (peakOf(soft) || 1);
  return soft.map((v, i) => v * k + (x[i] ?? 0));
}

// Layers [[sound, start, dB], ...] in one: each is brought to the same peak first, so dB compares them. A start before
// 0 moves every layer later by as much, so that nothing is lost.
export function mix(layers) {
  const first = Math.min(0, ...layers.map(([, t = 0]) => Math.round(t * SR))), from = (t) => Math.round(t * SR) - first;
  const out = new Float64Array(Math.max(...layers.map(([x, t = 0]) => from(t) + x.length)));
  for (const [x, t = 0, db = 0] of layers) { const k = gain(db) / (peakOf(x) || 1), i0 = from(t); for (let i = 0; i < x.length; i++) out[i0 + i] += k * x[i]; }
  return out;
}

// ---- out ----

// Write a 48 kHz, 24-bit WAV on the library's loudness scale (its loudest 150 ms; light hits -25, medium -20.5, heavy
// -19), peaks under -3 dBTP, its silent end trimmed. Its start stays, so a time in your code is the same time in the file. Sharp sounds may stop short of lufs at the peak ceiling.
export async function save(file, x, { lufs = -20.5 } = {}) {
  let y = high(x, 20);
  const p = peakOf(y);
  if (!(p > 0)) throw Error(`${file}: silence, or not a number somewhere in it`);
  const loud = (v) => Math.abs(v) > p * 0.0005, b = Math.min(y.length, y.findLastIndex(loud) + len(0.01));
  y = y.slice(0, b);
  const fi = Math.min(len(0.0005), y.length), fo = Math.min(len(0.01), y.length);
  for (let i = 0; i < fi; i++) y[i] *= i / fi;
  for (let i = 0; i < fo; i++) y[y.length - 1 - i] *= i / fo;
  let k = gain(lufs - loudest([y], y.length));
  const write = () => {
    const buf = Buffer.alloc(44 + y.length * 3);
    buf.write('RIFF', 0); buf.writeUInt32LE(36 + y.length * 3, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 3, 28); buf.writeUInt16LE(3, 32); buf.writeUInt16LE(24, 34); buf.write('data', 36); buf.writeUInt32LE(y.length * 3, 40);
    for (let i = 0; i < y.length; i++) buf.writeIntLE(Math.round(Math.max(-1, Math.min(1, y[i] * k)) * 8388607), 44 + i * 3, 3);
    writeFileSync(file, buf);
  };
  k = Math.min(k, gain(-3) / peakOf(y));
  write();
  const over = truePeak(file) + 3;
  if (over > 0) { k *= gain(-over - 0.05); write(); }
  return file;
}

// ---- fitting to a real sound ----

// Find the settings that bring your sound nearest to real ones, by trying many. make(v, r) builds the sound from settings
// v and seeded chance r; ranges is { name: [low, high] }; real is ids or files, several takes of one thing. Gives
// { v, distance, apart }: the best settings, how far they are from the real takes, and how far those are from each other.
// Nearer in numbers is not yet good to the ear: listen, and keep a take out to compare with afterwards.
export async function fit(make, ranges, real, { tries = 200, seed = 1 } = {}) {
  const refs = [];
  for (const name of [real].flat()) { const { ch, n } = decode(await find(name)); refs.push(print(mono(ch), timing(ch, n).onset)); }
  const pairs = refs.flatMap((a, i) => refs.slice(i + 1).map((b) => distance(a, b)));
  const mean = (l) => l.reduce((a, b) => a + b, 0) / l.length, r = rng(seed), names = Object.keys(ranges);
  const value = (u) => Object.fromEntries(names.map((k, i) => { const [a, b] = ranges[k]; return [k, a > 0 ? a * (b / a) ** u[i] : a + (b - a) * u[i]]; }));
  // Each try is judged on two seeds, so a lucky one doesn't win.
  const score = (u) => mean([seed, seed + 1].flatMap((s) => { const p = print(make(value(u), rng(s))); return refs.map((q) => distance(p, q)); }));
  let best = names.map(() => 0.5), least = score(best);
  for (let i = 1; i < tries; i++) {
    const wide = 0.3 * (1 - i / tries) + 0.02;
    const u = i < tries / 3 ? names.map(() => r()) : best.map((b) => (r() < 0.6 ? Math.max(0, Math.min(1, b + wide * r.gauss())) : b));
    const d = score(u);
    if (d < least) { least = d; best = u; }
  }
  return { v: value(best), distance: least, apart: pairs.length ? mean(pairs) : null };
}
