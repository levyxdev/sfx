#!/usr/bin/env node
// See what you cannot hear: measure sounds side by side, and draw them to one scale.
// node inspect.mjs <id or file>... [--png out.png]
// node inspect.mjs <file> --events: where each separate strike, step or drop in a long recording is, to cut it out.
//   Put the sound you made first and real ones after it, two to four in all if you draw them. The picture has a waveform and a spectrogram (40 Hz to 20 kHz,
//   low at the bottom) for each, top to bottom in the order given, all to the same length.
//   For each it also names the library sounds it is most like, and with two or more, how far the first is from each of the others.
import { spawnSync } from 'node:child_process';
import { SR, decode, events, find, loudest, onSmallSpeaker, timing } from './audio.mjs';
import { distance, mono, nearest, print, sharpness, spectrum } from './ear.mjs';

const args = process.argv.slice(2), split = args.indexOf('--events');
if (split >= 0) {
  args.splice(split, 1);
  for (const name of args) {
    const { ch, n } = decode(await find(name)), found = events(ch, n);
    for (const e of found) console.log(`from ${e.from.toFixed(3)} to ${e.to.toFixed(3)}  (${(e.to - e.from).toFixed(2)} s)  ${String(e.db).padStart(5)} dB${e.alone ? '  alone' : ''}`);
    console.log(`${name}: ${found.length} events; dB is under the loudest, alone means nothing else within 0.25 s`);
  }
  process.exit(0);
}
const i = args.indexOf('--png');
const png = i < 0 ? null : args.splice(i, 2)[1];
if (!args.length || (i >= 0 && !png)) { console.error('node inspect.mjs <id or file>... [--png out.png]'); process.exit(1); }

const BANDS = [[0, 80, '<80'], [80, 250, '80-250'], [250, 1000, '250-1k'], [1000, 4000, '1k-4k'], [4000, 10000, '4k-10k'], [10000, 24000, '>10k']];
const db = (v) => 10 * Math.log10(v || 1e-12);

// How spiky the sound is inside its own envelope: 0 for steady noise, higher for separate cracks, under 0 for tones.
function spikiness(x, peak) {
  const w = 0.03 * SR, p = new Float64Array(x.length + 1);
  for (let k = 0; k < x.length; k++) p[k + 1] = p[k] + x[k] * x[k];
  let s2 = 0, s4 = 0, n = 0;
  for (let k = w; k < x.length - w; k++) { const l = Math.sqrt((p[k + w] - p[k - w]) / (2 * w)); if (l < peak * 0.003) continue; const v = x[k] / l; s2 += v * v; s4 += v ** 4; n++; }
  return n > w ? s4 / n / (s2 / n) ** 2 - 3 : NaN;
}

const files = [], rows = [];
for (const name of args) {
  const file = await find(name), { ch, n } = decode(file), t = timing(ch, n);
  const x = mono(ch);
  let peak = 0, sum = 0, run = 0, clipped = 0;
  for (const c of ch) for (const v of c) { peak = Math.max(peak, Math.abs(v)); run = Math.abs(v) > 0.999 ? run + 1 : 0; if (run === 3) clipped++; }
  for (const v of x) sum += v;
  const P = spectrum(x), hz = SR / 4096, total = P.reduce((a, b) => a + b, 0), share = (lo, hi) => { let e = 0; for (let k = Math.ceil(lo / hz); k < Math.min(P.length, hi / hz); k++) e += P[k]; return db(e / total); };
  let last = 0; const tail = x.slice(-0.005 * SR); for (const v of tail) last += v * v / tail.length;
  const notes = [], lufs = loudest(ch, n), small = onSmallSpeaker(ch, n);
  if (clipped) notes.push('clipped');
  if (Math.abs(x[0]) > peak * 0.25) notes.push('starts with a click');
  if (Math.sqrt(last) > peak * 0.05) notes.push('cut off at its end');
  if (Math.abs(sum / x.length) > 0.01 * peak) notes.push('DC offset');
  if (lufs - small > 10) notes.push('mostly bass: faint on a phone or laptop');
  files.push(file);
  rows.push({
    sound: name.split('/').pop(), length: (n / SR).toFixed(2), attack: Math.round((t.peak - t.onset) * 1000), fall: Math.round((t.body_end - t.peak) * 1000), lufs: lufs.toFixed(1), small: small.toFixed(1), peak: (2 * db(peak)).toFixed(1),
    ...Object.fromEntries(BANDS.map(([lo, hi, label]) => [label, share(lo, hi).toFixed(0)])), spiky: spikiness(x, peak).toFixed(1), sharp: sharpness(P).toFixed(1), notes: notes.join('; '), n, print: print(x, t.onset),
  });
}

const cols = Object.keys(rows[0]).filter((c) => c !== 'n' && c !== 'print'), width = (c) => Math.max(c.length, ...rows.map((r) => String(r[c]).length));
for (const r of [Object.fromEntries(cols.map((c) => [c, c])), ...rows]) console.log(cols.map((c) => (c === 'sound' || c === 'notes' ? String(r[c]).padEnd(width(c)) : String(r[c]).padStart(width(c)))).join('  ').trimEnd());
console.log('length s; attack and fall (to 20 dB under the peak) ms; lufs is its loudest 150 ms, small the same on a phone or laptop speaker; bands in dB of the whole sound; sharp in acum');
const say = ([id, d]) => `${id} ${d.toFixed(1)}`;
console.log('\nmost like in the library (0 is the same; takes of one sound are mostly 3 to 6 apart, unrelated sounds about 20)');
for (const r of rows) console.log(`${r.sound.padEnd(width('sound'))}  ${nearest(r.print, 3, r.sound).map(say).join(', ')}`);
if (rows.length > 1) console.log(`${rows[0].sound} to ${rows.slice(1).map((r) => say([r.sound, distance(rows[0].print, r.print)])).join(', ')}`);

if (png) {
  const whole = Math.max(...rows.map((r) => r.n)) / SR + 0.05;
  const chains = files.map((_, k) => `[${k}:a]aformat=channel_layouts=mono,aresample=${SR},apad=whole_dur=${whole},volume=${-rows[k].peak - 1}dB,asplit[a${k}][b${k}];[a${k}]showwavespic=s=1000x70:colors=white[w${k}];[b${k}]showspectrumpic=s=1000x256:legend=0:scale=log:fscale=log:start=40:stop=20000:drange=80[s${k}];[w${k}]format=rgb24[x${k}];[s${k}]format=rgb24[y${k}]`);
  chains.push(`${files.map((_, k) => `[x${k}][y${k}]`).join('')}vstack=inputs=${files.length * 2}[o]`);
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...files.flatMap((f) => ['-i', f]), '-filter_complex', chains.join(';'), '-map', '[o]', '-frames:v', '1', png], { encoding: 'utf8' });
  if (r.status) throw Error(r.stderr);
  console.log(png);
}
