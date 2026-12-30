#!/usr/bin/env node
// Make a sound last longer, or make a file that repeats without a gap (rain, wind, a crowd, a ticking clock, a hum).
// node loop.mjs <id|file> <out.wav> [--seconds s] [--from s] [--to s]
//   Without --seconds: one round, to repeat end to start in a game or on a page. With it: the sound made that long.
//   from, to: the part to loop, when only some of the file is steady.
// The mixer does this by itself for a cue with "loop": true.
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SR, decode, find, timing, writeWav } from './audio.mjs';

const HOP = SR / 200; // the sound is compared with itself in 5 ms steps
const FLOOR = -45; // dB under its loudest: quieter than this counts as silence

// How the sound goes: its level in dB in four bands (and as a whole), every 5 ms.
function course(x) {
  const lp = (v, hz) => { const y = new Float64Array(v.length), k = 1 - Math.exp((-2 * Math.PI * hz) / SR); let s = 0; for (let i = 0; i < v.length; i++) y[i] = s += k * (v[i] - s); return y; };
  const cuts = [300, 1200, 4800].map((hz) => lp(x, hz)), bands = [cuts[0], cuts[1].map((v, i) => v - cuts[0][i]), cuts[2].map((v, i) => v - cuts[1][i]), x.map((v, i) => v - cuts[2][i]), x];
  const frames = Math.floor(x.length / HOP);
  return bands.map((b) => {
    const e = Float64Array.from({ length: frames }, (_, f) => { let s = 0; for (let i = f * HOP; i < (f + 1) * HOP; i++) s += b[i] * b[i]; return s / HOP; });
    const smooth = e.map((_, f) => { let s = 0, k = 0; for (let j = Math.max(0, f - 2); j <= Math.min(frames - 1, f + 2); j++) { s += e[j]; k++; } return s / k; });
    const top = 10 * Math.log10(smooth.reduce((a, v) => Math.max(a, v), 0) || 1e-12);
    return smooth.map((v) => Math.max(FLOOR, 10 * Math.log10(v || 1e-12) - top));
  });
}

// Places where the sound can jump back and carry on as if it hadn't: [{ end, start, fade, step, gap }], best first, in samples.
// step is how far the level or tone changes across the join, in dB (random crackles or drops don't count); gap: the jump is made in a
// silence, where unlike sides don't show.
export function joins(ch, n, { from, to } = {}) {
  const x = new Float64Array(n);
  for (const c of ch) for (let i = 0; i < n; i++) x[i] += c[i] / ch.length;
  const t = timing(ch, n), a = Math.round((from ?? t.onset) * SR / HOP), b = Math.min(Math.floor(n / HOP), Math.round((to ?? t.body_end) * SR / HOP));
  const bands = course(x), body = b - a, half = Math.min(100, Math.floor(body / 6)); // compared over up to a second around the jump
  if (body < 20) throw Error('too short to loop: under 0.1 s of steady sound');
  const found = [];
  for (let lag = Math.max(10, Math.floor(body * 0.25)); lag <= body - 2 * half; lag++) {
    // Everything that lies `lag` apart, compared; then the stretch of 2 * half that is most alike.
    const span = body - lag, diff = new Float64Array(span + 1);
    for (let i = 0; i < span; i++) { let d = 0; for (const c of bands) d += Math.abs(c[a + i] - c[a + i + lag]); diff[i + 1] = diff[i] + d / bands.length; }
    let best = { off: Infinity };
    for (let i = 0; i + 2 * half <= span; i++) { const off = (diff[i + 2 * half] - diff[i]) / (2 * half); if (off < best.off) best = { off, mid: a + i + half }; }
    if (best.mid) found.push({ ...best, lag });
  }
  if (!found.length) throw Error('too short to loop');
  // A longer round repeats less often, so a longer one wins over one slightly more alike, the more so when none is much alike (typing).
  const score = (f) => f.off + (f.off + 1.5) * (1 - f.lag / body);
  found.sort((p, q) => score(p) - score(q));
  const kept = [];
  for (const f of found) { if (kept.length === 3 || score(f) > score(found[0]) + 1) break; if (kept.every((k) => Math.abs(k.lag - f.lag) > 10)) kept.push(f); }
  const whole = bands.at(-1);
  return kept.map(({ lag, mid }) => {
    // Cut in a gap when there is one near, with a short fade; else fade slowly through the steady sound.
    let q = mid;
    for (let i = mid - half; i <= mid + half; i++) if (whole[i] + whole[i + lag] < whole[q] + whole[q + lag]) q = i;
    let top = FLOOR;
    for (let i = mid - half; i < mid + half; i++) top = Math.max(top, whole[i]);
    const gap = Math.max(whole[q], whole[q + lag]) < top - 20, room = Math.min(q - 3, Math.floor(n / HOP) - q - lag - 3, half, (lag - 2) >> 1) * 2 * HOP;
    const fade = Math.max(HOP, Math.min(room, Math.round((gap ? 0.02 : 0.4) * SR)));
    const start = q * HOP, end = start + lag * HOP;
    // Line the two up to the sample, within 5 ms.
    const w = Math.min(fade, 4096) >> 1;
    let shift = 0, most = -Infinity;
    for (let s = -HOP; s <= HOP; s++) { let c = 0; for (let i = -w; i < w; i += 2) c += x[start + s + i] * x[end + i]; if (c > most) { most = c; shift = s; } }
    // The two sides as they are on average, band by band.
    const mean = (c, i) => { let s = 0; for (let j = i - half; j < i + half; j++) s += c[j] / (2 * half); return s; };
    const step = Math.max(...bands.map((c) => Math.abs(mean(c, mid) - mean(c, mid + lag))));
    return { end, start: start + shift, fade, gap, step: +step.toFixed(1) };
  });
}

// Write b over the end of a's fade: two gains whose sum keeps the same power, however alike the two are.
function cross(out, at, src, from, to, fade) {
  const half = fade >> 1, list = src.map((c, k) => [c, out[k]]);
  let ab = 0, aa = 0, bb = 0;
  for (const [c] of list) for (let i = -half; i < half; i++) { const p = c[to + i] ?? 0, q = c[from + i] ?? 0; ab += p * q; aa += p * p; bb += q * q; }
  const alike = Math.max(0, ab / (Math.sqrt(aa * bb) || 1));
  for (const [c, o] of list) for (let i = -half; i < half; i++) {
    const u = (i + half + 0.5) / (2 * half), k = 1 / Math.sqrt(u * u + (1 - u) * (1 - u) + 2 * u * (1 - u) * alike);
    o[at + i] = k * ((1 - u) * (c[to + i] ?? 0) + u * (c[from + i] ?? 0));
  }
}

// The sound made `seconds` long: it starts as it does, then goes round its steady part, taking turns through the best joins.
export function extend(ch, n, seconds, opts) {
  const want = Math.round(seconds * SR), js = joins(ch, n, opts), out = ch.map(() => new Float32Array(want + n));
  let at = 0, src = 0; // out[at] continues from ch[src]
  for (let turn = 0; at < want; turn++) {
    // The next join in turn that isn't behind us already; the one just used never is.
    const j = [...js.keys()].map((k) => js[(turn + k) % js.length]).find((v) => v.end - (v.fade >> 1) >= src);
    const ahead = j.end - src;
    ch.forEach((c, k) => out[k].set(c.subarray(src, j.end + (j.fade >> 1)), at));
    at += ahead;
    cross(out, at, ch, j.start, j.end, j.fade);
    at += j.fade >> 1; src = j.start + (j.fade >> 1);
  }
  return { ch: out.map((c) => c.subarray(0, want)), n: want, joins: js };
}

// One round, whose end runs into its own start.
export function round(ch, n, opts) {
  const [j] = joins(ch, n, opts), half = j.fade >> 1, first = j.start + half, len = j.end - j.start;
  const out = ch.map((c) => { const o = new Float32Array(len + n); o.set(c.subarray(first, j.end + half)); return o; });
  cross(out, len - half, ch, j.start, j.end, j.fade);
  return { ch: out.map((c) => c.subarray(0, len)), n: len, joins: [j] };
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : +args.splice(i, 2)[1]; };
  const seconds = opt('--seconds'), from = opt('--from'), to = opt('--to'), [name, out] = args;
  if (!out) { console.error('node loop.mjs <id|file> <out.wav> [--seconds s] [--from s] [--to s]'); process.exit(1); }
  const { ch, n } = decode(await find(name)), made = seconds ? extend(ch, n, seconds, { from, to }) : round(ch, n, { from, to });
  writeWav(out, made.ch);
  const j = made.joins[0];
  console.log(`${out}  ${(made.n / SR).toFixed(3)} s  ${made.joins.map((j) => `jumps from ${(j.end / SR).toFixed(2)} to ${(j.start / SR).toFixed(2)} s over ${Math.round((j.fade / SR) * 1000)} ms (${j.step} dB apart)`).join(', ')}`);
}
