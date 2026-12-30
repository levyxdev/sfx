// Hearing by numbers: how alike two sounds are, what a sound is most like, and how sharp it is.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SR, timing } from './audio.mjs';

const tables = {};
export function fft(re, im) {
  const n = re.length, tw = (tables[n] ??= Array.from({ length: n / 2 }, (_, k) => [Math.cos((-2 * Math.PI * k) / n), Math.sin((-2 * Math.PI * k) / n)]));
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let m = 2, step = n / 2; m <= n; m <<= 1, step >>= 1) for (let k = 0; k < m / 2; k++) {
    const [c, s] = tw[k * step];
    for (let i = k; i < n; i += m) { const j = i + m / 2, a = re[j] * c - im[j] * s, b = re[j] * s + im[j] * c; re[j] = re[i] - a; im[j] = im[i] - b; re[i] += a; im[i] += b; }
  }
}

// Power in each of 2048 steps of 11.7 Hz, over the whole sound.
export function spectrum(x) {
  const N = 4096, P = new Float64Array(N / 2);
  for (let s = -N / 2; s < x.length; s += N / 2) {
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let k = 0; k < N; k++) re[k] = (x[s + k] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * k) / N));
    fft(re, im);
    for (let k = 0; k < N / 2; k++) P[k] += re[k] ** 2 + im[k] ** 2;
  }
  return P;
}

export const mono = (ch) => (ch.length === 1 ? ch[0] : ch[0].map((v, i) => (v + ch[1][i]) / 2));

// ---- likeness ----

// A sound's print: its level in 24 bands (60 Hz to 16 kHz) in 12 steps of time that start fine at the onset and widen,
// in dB under its loudest cell, and how jumpy it is in 4 wide bands. Its overall level doesn't count.
const BANDS = Array.from({ length: 24 }, (_, k) => 60 * (16000 / 60) ** (k / 23));
const EDGES = [-10, 0, 3, 6, 12, 24, 48, 96, 192, 384, 768, 1536, 3072].map((ms) => ms / 1000);
const CELLS = BANDS.length * (EDGES.length - 1), FLOOR = 50;

function band(x, hz, q) {
  const g = Math.tan((Math.PI * hz) / SR), k = 1 / q, a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2, y = new Float64Array(x.length);
  let s1 = 0, s2 = 0;
  for (let i = 0; i < x.length; i++) { const v3 = x[i] - s2, v1 = a1 * s1 + a2 * v3, v2 = s2 + a2 * s1 + a3 * v3; s1 = 2 * v1 - s1; s2 = 2 * v2 - s2; y[i] = k * v1; }
  return y;
}

export function print(whole, onset = timing([whole], whole.length).onset) {
  const x = whole.slice(0, Math.round((onset + EDGES.at(-1)) * SR)), n = x.length, clip = (t) => Math.max(0, Math.min(n, Math.round((onset + t) * SR)));
  const cells = [], jump = [];
  for (const hz of BANDS) {
    const y = band(band(x, hz, 3), hz, 3), sum = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + y[i] * y[i];
    for (let j = 1; j < EDGES.length; j++) cells.push((sum[clip(EDGES[j])] - sum[clip(EDGES[j - 1])]) / (EDGES[j] - EDGES[j - 1]));
  }
  const top = cells.reduce((a, b) => Math.max(a, b), 1e-20);
  for (const hz of [200, 800, 2500, 7000]) {
    const y = band(x, hz, 0.8), h = 96, e = [];
    let peak = 1e-12, change = 0, count = 0;
    for (let i = 0; i + h <= n; i += h) { let q = 0; for (let j = i; j < i + h; j++) q += y[j] * y[j]; e.push(Math.sqrt(q / h)); peak = Math.max(peak, e.at(-1)); }
    for (let i = 1; i < e.length; i++) if (e[i] > peak * 0.03 || e[i - 1] > peak * 0.03) { change += Math.abs(Math.log((e[i] + peak * 1e-3) / (e[i - 1] + peak * 1e-3))); count++; }
    jump.push(count ? change / count : 0);
  }
  return [...cells.map((c) => Math.max(-FLOOR, 10 * Math.log10(c / top || 1e-12))), ...jump];
}

// How far apart two prints are, in dB: the mean difference where either has sound, plus the difference in jumpiness.
export function distance(a, b) {
  let d = 0, n = 0, j = 0;
  for (let i = 0; i < CELLS; i++) if (a[i] > -FLOOR || b[i] > -FLOOR) { d += Math.abs(a[i] - b[i]); n++; }
  for (let i = CELLS; i < CELLS + 4; i++) j += Math.abs(a[i] - b[i]) / 4;
  return d / (n || 1) + 6 * j;
}

// The library's prints, built by the repo's tools/build.mjs: a byte a number.
const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../prints.json');
export const pack = (p) => Buffer.from(p.map((v, i) => Math.max(0, Math.min(255, Math.round(i < CELLS ? -v * 5 : v * 100))))).toString('base64');
const unpack = (s) => [...Buffer.from(s, 'base64')].map((v, i) => (i < CELLS ? -v / 5 : v / 100));
let library;
export const prints = () => (library ??= existsSync(FILE) ? Object.entries(JSON.parse(readFileSync(FILE, 'utf8'))).map(([id, s]) => [id, unpack(s)]) : []);

// The library sounds a print is most like, one per set of takes: [[id, distance], ...].
export function nearest(p, count = 3, not) {
  const seen = new Set();
  return prints().filter(([id]) => id !== not).map(([id, q]) => [id, distance(p, q)]).sort((a, b) => a[1] - b[1])
    .filter(([id]) => { const set = id.replace(/-\d+$/, ''); return !seen.has(set) && seen.add(set); }).slice(0, count);
}

// ---- sharpness ----

// Sharpness in acum, after DIN 45692 with a simplified loudness model: 1 is a narrow noise at 1 kHz; the more of a
// sound's loudness lies high up, the sharper, the more piercing and the more tiring when it repeats.
const bark = (f) => 13 * Math.atan(0.00076 * f) + 3.5 * Math.atan((f / 7500) ** 2);
const quiet = (f) => 3.64 * (f / 1000) ** -0.8 - 6.5 * Math.exp(-0.6 * (f / 1000 - 3.3) ** 2) + 0.001 * (f / 1000) ** 4;
export function sharpness(P, hz = SR / 2 / P.length) {
  const step = 0.25, E = new Float64Array(96), Q = new Float64Array(96).fill(200);
  for (let k = 2; k < P.length; k++) { const f = k * hz, z = Math.min(95, Math.floor(bark(f) / step)); E[z] += P[k]; Q[z] = Math.min(Q[z], quiet(f)); }
  const total = E.reduce((a, b) => a + b, 0) || 1, spread = new Float64Array(96);
  for (let i = 0; i < 96; i++) if (E[i] > 0) for (let j = 0; j < 96; j++) spread[j] += (E[i] / total) * 1e7 * 10 ** (((j < i ? 27 : -12) * (j - i) * step) / 10); // played at 70 dB
  let sum = 0, loud = 0;
  for (let j = 0; j < 96; j++) {
    const z = (j + 0.5) * step, th = 10 ** (Math.max(Q[j] < 200 ? Q[j] : 0, -5) / 10), n = Math.max(0, (1 + spread[j] / (th * 4)) ** 0.23 - 1) * th ** 0.23;
    loud += n; sum += n * z * (z > 15.8 ? 0.15 * Math.exp(0.42 * (z - 15.8)) + 0.85 : 1);
  }
  return loud ? (0.11 * sum) / loud : 0;
}
