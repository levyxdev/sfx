// Read, measure and find sounds: shared by the scripts here and by the repo's tools.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SR = 48000;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const RAW = 'https://raw.githubusercontent.com/levyxdev/sfx/main/';
const CACHE = path.join(process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), '.cache'), 'sfx');

let library;
export const sounds = () => (library ??= new Map(JSON.parse(readFileSync(path.join(HERE, '../sounds.json'), 'utf8')).sounds.map((s) => [s.id, s])));

// A library sound's WAV: a clone of the repo (SFX_HOME, or the repo this script sits in), else the cache, else GitHub.
export async function wav(s) {
  for (const root of [process.env.SFX_HOME, path.join(HERE, '../../..')]) if (root && existsSync(path.join(root, s.file))) return path.join(root, s.file);
  const cached = path.join(CACHE, `${s.sha256}.wav`);
  if (existsSync(cached)) return cached;
  const r = await fetch(RAW + s.file);
  if (!r.ok) throw Error(`${s.id}: ${r.status} from ${RAW + s.file}`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (createHash('sha256').update(buf).digest('hex') !== s.sha256) throw Error(`${s.id}: the file on GitHub has changed; update the skill (its sounds.json is older)`);
  mkdirSync(CACHE, { recursive: true });
  writeFileSync(`${cached}.part`, buf);
  renameSync(`${cached}.part`, cached);
  return cached;
}

// A library id or a path to any audio file -> a path.
export async function find(name) {
  if (sounds().has(name)) return wav(sounds().get(name));
  if (existsSync(name)) return name;
  throw Error(`${name}: neither a sound in the library nor a file`);
}

// input: ffmpeg options before the file (a cut); filter: an audio filter to hear it through.
export function decode(file, { input = [], filter } = {}) {
  const channels = parseInt(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=channels', '-of', 'csv=p=0', file]).toString());
  const raw = execFileSync('ffmpeg', ['-v', 'error', ...input, '-i', file, ...(filter ? ['-af', filter] : []), '-ar', `${SR}`, '-ac', `${channels}`, '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
  const all = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
  const n = all.length / channels;
  const ch = Array.from({ length: channels }, (_, c) => { const a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = all[i * channels + c]; return a; });
  return { channels, ch, n };
}

const biquad = (x, b, a) => {
  const y = new Float64Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b[0] * x[i] + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
};

// ITU-R BS.1770 K-weighting at 48 kHz.
function kweight(x) {
  const s = biquad(x, [1.53512485958697, -2.69169618940638, 1.19839281085285], [1, -1.69065929318241, 0.73248077421585]);
  return biquad(s, [1, -2, 1], [1, -1.99004745483398, 0.99007225036621]);
}

// Loudest 150 ms, K-weighted; a mono sound counts as played on both speakers.
export function loudest(ch, n) {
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

// The same through a phone or laptop speaker, which plays little under 400 Hz: a sound far lower here than in loudest()
// is mostly bass, and seems quiet there however its level reads. 24 dB an octave under 400 Hz.
export function onSmallSpeaker(ch, n) {
  const w = (2 * Math.PI * 400) / SR, c = Math.cos(w);
  const high = (s, q) => { const a = Math.sin(w) / (2 * q), k = 1 + a; return biquad(s, [(1 + c) / 2 / k, -(1 + c) / k, (1 + c) / 2 / k], [1, (-2 * c) / k, (1 - a) / k]); };
  return loudest(ch.map((s) => high(high(s, 0.54), 1.31)), n);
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
