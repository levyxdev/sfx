// Measure a sound the way SFX Kit's data does: length, channels, timing, loudest 150 ms (K-weighted LUFS) and true peak.
// node tools/measure.mjs <file>...   prints one JSON line per file
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SR = 48000;

export function decode(file) {
  const channels = parseInt(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=channels', '-of', 'csv=p=0', file]).toString());
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ar', `${SR}`, '-ac', `${channels}`, '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
  const all = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
  const n = all.length / channels;
  const ch = Array.from({ length: channels }, (_, c) => { const a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = all[i * channels + c]; return a; });
  return { channels, ch, n };
}

// ITU-R BS.1770 K-weighting at 48 kHz.
function kweight(x) {
  const biquad = (x, b, a) => {
    const y = new Float64Array(x.length);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < x.length; i++) {
      const v = b[0] * x[i] + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2;
      x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
    }
    return y;
  };
  const s = biquad(x, [1.53512485958697, -2.69169618940638, 1.19839281085285], [1, -1.69065929318241, 0.73248077421585]);
  return biquad(s, [1, -2, 1], [1, -1.99004745483398, 0.99007225036621]);
}

// Loudest 150 ms, K-weighted; a mono sound counts as played on both speakers.
function loudest(ch, n) {
  const w = Math.round(0.15 * SR), hop = Math.round(0.005 * SR);
  const sq = ch.map((c) => { const k = kweight(c); const p = new Float64Array(n + 1); for (let i = 0; i < n; i++) p[i + 1] = p[i] + k[i] * k[i]; return p; });
  const weight = ch.length === 1 ? 2 : 1;
  let best = 0;
  for (let i = 0; i + w <= Math.max(n, w); i += hop) {
    const end = Math.min(n, i + w);
    let e = 0;
    for (const p of sq) e += (p[end] - p[i]) / w;
    best = Math.max(best, e * weight);
  }
  return -0.691 + 10 * Math.log10(best || 1e-12);
}

// Envelope: RMS over 10 ms windows every 1 ms, all channels together.
function envelope(ch, n) {
  const w = Math.round(0.01 * SR), hop = SR / 1000;
  const env = [];
  for (let i = 0; i < n; i += hop) {
    let e = 0, k = 0;
    for (const c of ch) for (let j = Math.max(0, i - w / 2); j < Math.min(n, i + w / 2); j++) { e += c[j] * c[j]; k++; }
    env.push(Math.sqrt(e / Math.max(k, 1)));
  }
  return env;
}

export function timing(ch, n) {
  const env = envelope(ch, n);
  // A loop, not Math.max(...env): env has one value per millisecond, too many arguments past about two minutes.
  let peakI = 0;
  for (let i = 1; i < env.length; i++) if (env[i] > env[peakI]) peakI = i;
  const at = (db) => env[peakI] * 10 ** (db / 20);
  const first = (db) => env.findIndex((v) => v >= at(db));
  const last = (db) => env.findLastIndex((v) => v >= at(db));
  const s = (i) => +(i / 1000).toFixed(3);
  return { audible_start: s(first(-40)), onset: s(first(-20)), peak: s(peakI), body_end: s(last(-20)), audible_end: s(last(-40)) };
}

export function truePeak(file) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-'], { encoding: 'utf8' });
  return +r.stderr.split('Summary:').pop().match(/Peak:\s+(-?[\d.inf]+) dBFS/)[1];
}

export function measure(file) {
  const { channels, ch, n } = decode(file);
  return {
    duration: +(n / SR).toFixed(3),
    channels,
    timing: timing(ch, n),
    lufs: +loudest(ch, n).toFixed(1),
    true_peak_dbtp: +truePeak(file).toFixed(1),
    sha256: createHash('sha256').update(readFileSync(file)).digest('hex'),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) for (const f of process.argv.slice(2)) console.log(JSON.stringify({ file: f, ...measure(f) }));
