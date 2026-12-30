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
export const CACHE = path.join(process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), '.cache'), 'sfx');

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

// The ids a pattern such as "footstep-wood-*" matches. A few released takes are the same recording twice: only the first
// of those is given, so that turns through them never repeat one.
export function matching(pattern) {
  const re = new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`), seen = new Set();
  return [...sounds().values()].filter((s) => re.test(s.id)).sort((a, b) => (a.id < b.id ? -1 : 1)).filter((s) => !seen.has(s.sha256) && seen.add(s.sha256)).map((s) => s.id);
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

// 48 kHz, 24-bit WAV from one array of samples per channel.
export function writeWav(file, ch, gain = 1) {
  const c = ch.length, n = ch[0].length, size = n * c * 3, buf = Buffer.alloc(44 + size);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + size, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(c, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 3 * c, 28); buf.writeUInt16LE(3 * c, 32); buf.writeUInt16LE(24, 34); buf.write('data', 36); buf.writeUInt32LE(size, 40);
  for (let i = 0; i < n; i++) for (let k = 0; k < c; k++) buf.writeIntLE(Math.round(Math.max(-1, Math.min(1, ch[k][i] * gain)) * 8388607), 44 + (i * c + k) * 3, 3);
  writeFileSync(file, buf);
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

// The separate events in a recording (strikes, steps, drops), to cut one out: [{ from, to, peak, db, alone }], seconds.
// Each starts 15 ms before its attack and ends where it has died away or the next one starts. db: under the loudest one;
// alone: nothing else within 0.25 s. Crackling material splits into many: take those as places to look.
export function events(ch, n) {
  const hop = 0.005 * SR, e = [];
  for (let i = 0; i + hop <= n; i += hop) { let s = 0; for (const c of ch) for (let j = i; j < i + hop; j++) s += c[j] * c[j]; e.push(10 * Math.log10(s / hop / ch.length + 1e-12)); }
  const floor = [...e].sort((a, b) => a - b)[Math.floor(e.length * 0.1)], top = e.reduce((a, v) => Math.max(a, v), -120), starts = [];
  for (let i = 1; i < e.length; i++) {
    let before = 0;
    const from = Math.max(0, i - 10);
    for (let j = from; j < i; j++) before += e[j] / (i - from);
    if (e[i] > before + 12 && e[i] > top - 40 && e[i] > floor + 6 && i - (starts.at(-1) ?? -99) > 10) starts.push(i);
  }
  return starts.map((a, k) => {
    const next = starts[k + 1] ?? e.length;
    let p = a;
    for (let i = a; i < Math.min(next, a + 40); i++) if (e[i] > e[p]) p = i;
    let end = p;
    while (end < next && Math.max(e[end], e[end + 1] ?? -120, e[end + 2] ?? -120) > Math.max(e[p] - 35, floor + 4)) end++;
    const s = (i) => +(i * 0.005).toFixed(3);
    return { from: Math.max(0, +(s(a) - 0.015).toFixed(3)), to: Math.min(+(n / SR).toFixed(3), +(s(end) + (end < next ? 0.02 : 0)).toFixed(3)), peak: s(p), db: +(e[p] - top).toFixed(1), alone: (k === 0 || a - starts[k - 1] > 50) && next - a > 50 };
  });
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
