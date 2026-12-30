#!/usr/bin/env node
// Mix sound effects from one cue list onto music and/or a voiceover, then report what you cannot hear for yourself.
// node mix.mjs <cues.json> <out.m4a|out.wav> [--music file] [--voice file] [--from s] [--to s] [--sfx-gain dB] [--music-gain dB] [--voice-gain dB]
//   cues.json: [{t, sound, gain?, rate?, length?, sync?}] or {duration, cues: [...]}; t is the moment on the timeline, in seconds.
//   sound: an id from sounds.json, a pattern like "hit-punch-heavy-*", the path of your own audio file (from the cue
//   list's folder), or a list of ids and paths; patterns and lists take turns. For a file, sync? is the second of it that meets t.
// Writes <out> and <out>.report.json and prints one line per cue.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decode, loudest, onSmallSpeaker, sounds, timing, wav } from './audio.mjs';

const BY_ID = sounds();

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); if (i < 0) return def; const v = args[i + 1]; args.splice(i, 2); return v; };
const music = opt('--music'), voice = opt('--voice');
const from = +opt('--from', 0), sfxGain = +opt('--sfx-gain', 0), musicGain = +opt('--music-gain', -2), voiceGain = +opt('--voice-gain', 0);
let to = +opt('--to', NaN);
const [cueFile, out] = args;
if (!out) { console.error(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 7).join('\n')); process.exit(1); }

// A file of your own as a sound: the loudest moment of what plays (or the cue's "sync", in seconds into the file) meets
// the moment. seconds: how much of the file a cue's length keeps, and fade the end of that which fades out.
const own = {};
const ownSound = (file, seconds, fade) => own[`${file}|${seconds}|${fade}`] ??= (() => {
  const { ch, n } = decode(file, seconds ? { input: ['-t', `${seconds}`], filter: `afade=t=out:st=${Math.max(0, seconds - fade)}:d=${fade}` } : {}), t = timing(ch, n);
  return { id: file, path: file, sync: { at: t.peak, meets: 'instant' }, timing: t, adapt: { rate: [0.5, 2] }, under_voiceover_db: -3, avoid_for: [] };
})();

let cues = JSON.parse(readFileSync(cueFile, 'utf8'));
if (!Array.isArray(cues)) { if (Number.isNaN(to) && cues.duration) to = cues.duration; cues = cues.cues; }
const probe = (f) => +execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString();
if (Number.isNaN(to)) to = music ? probe(music) : voice ? probe(voice) : Math.max(...cues.map((c) => c.t)) + 2;
const len = to - from;

// Resolve each cue to a sound; patterns and lists take turns through their matches.
const turn = {}, missing = [];
const fileOf = (name) => { const f = path.resolve(path.dirname(cueFile), name); return /\.\w+$/.test(name) && existsSync(f) ? f : null; };
const matches = (spec) => {
  if (Array.isArray(spec)) return spec.flatMap((id) => (BY_ID.has(id) ? [id] : fileOf(id) ?? []));
  if (!spec.includes('*')) return BY_ID.has(spec) ? [spec] : [fileOf(spec)].filter(Boolean);
  const re = new RegExp(`^${spec.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
  return [...BY_ID.keys()].filter((id) => re.test(id)).sort();
};
const plan = [];
for (const c of [...cues].sort((a, b) => a.t - b.t)) {
  if (c.t < from || c.t >= to) continue;
  const ids = matches(c.sound), key = JSON.stringify(c.sound);
  if (!ids.length) { missing.push({ t: c.t, sound: c.sound }); continue; }
  const id = ids[(turn[key] = (turn[key] ?? -1) + 1) % ids.length];
  const rate = c.rate ?? 1;
  let s = BY_ID.get(id) ?? ownSound(id, ...(c.length && c.sync == null ? [c.length * rate, 0.15 * rate] : []));
  if (s.path && c.sync != null) s = { ...s, sync: { ...s.sync, at: c.sync } };
  const t = c.t - from, start = t - s.sync.at / rate;
  const trimIn = Math.max(0, -start) * rate; // seconds cut off the file's start when it would begin before 0
  const warn = [];
  if (Array.isArray(c.sound)) for (const name of c.sound) if (!matches([name]).length) warn.push(`left out ${JSON.stringify(name)}: no sound or file by that name`);
  if (c.length && s.sync.at > trimIn + c.length * rate) warn.push(`its length ends it ${((s.sync.at - trimIn) / rate - c.length).toFixed(2)} s before its moment`);
  if (rate < s.adapt.rate[0] || rate > s.adapt.rate[1]) warn.push(`rate ${rate} outside ${s.adapt.rate.join('–')}`);
  const sets = new Set(ids.map((id) => id.replace(/-\d+$/, '')));
  if (typeof c.sound === 'string' && sets.size > 1) warn.push(`${c.sound} takes turns through ${sets.size} sets (${[...sets].join(', ')}): name one`);
  plan.push({ t: +t.toFixed(3), sound: s.id, start: +Math.max(0, start).toFixed(3), trimIn, rate, length: c.length, gain: sfxGain + (c.gain ?? 0), s, warn });
}
// Two cues of the same kind (two hits, two whooshes) under 0.15 s apart blur into one. Cues that share a t are a
// layer meant to meet one moment, and different kinds (a whoosh into a hit, a riser into a boom) are meant to overlap.
const lastAt = {};
for (const c of plan) {
  const k = c.s.sync.meets, p = lastAt[k];
  if (p != null && c.t > p && c.t - p < 0.15) c.warn.push(`${(c.t - p).toFixed(2)} s after the last ${k} cue: they blur into one`);
  lastAt[k] = c.t;
}

// Speech in the voiceover: where it is louder than -35 dB, ignoring pauses under 0.25 s.
let speech = [];
if (voice) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-ss', `${from}`, '-t', `${len}`, '-i', voice, '-af', 'silencedetect=n=-35dB:d=0.25', '-f', 'null', '-'], { encoding: 'utf8' });
  const starts = [...r.stderr.matchAll(/silence_start: (-?[\d.]+)/g)].map((m) => +m[1]), ends = [...r.stderr.matchAll(/silence_end: ([\d.]+)/g)].map((m) => +m[1]);
  let at = 0;
  starts.forEach((s, i) => { if (s > at) speech.push([at, s]); at = ends[i] ?? len; });
  const end = Math.min(len, probe(voice) - from);
  if (at < end) speech.push([at, end]);
  speech = speech.map(([a, b]) => [+a.toFixed(3), +Math.min(b, end).toFixed(3)]).filter(([a, b]) => b > a);
}
for (const c of plan) {
  const body = [c.start + (c.s.timing.onset - c.trimIn) / c.rate, c.start + (c.s.timing.body_end - c.trimIn) / c.rate];
  c.underVoice = speech.some(([a, b]) => a < body[1] && b > body[0]);
  if (c.underVoice) {
    c.gain += c.s.under_voiceover_db;
    if (c.s.avoid_for.some((a) => /^On top of speech/.test(a))) c.warn.push('competes with the voice even lowered');
  }
}

const shape = (c) => {
  const f = [];
  if (c.rate !== 1) f.push('aresample=48000', `asetrate=48000*${c.rate}`, 'aresample=48000');
  f.push(`volume=${c.gain}dB`);
  if (c.trimIn) f.push('afade=t=in:d=0.02');
  if (c.length) f.push(`afade=t=out:st=${Math.max(0, c.length - 0.15)}:d=0.15`);
  return f.join(',');
};
const fileArgs = (c) => [...(c.trimIn ? ['-ss', `${c.trimIn}`] : []), ...(c.length ? ['-t', `${c.length * c.rate}`] : []), '-i', c.path];
const ff = (a) => { const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-y', ...a], { encoding: 'utf8' }); if (r.status) throw Error(r.stderr); return r.stderr; };
const fmt = 'aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo';
for (const c of plan) c.path = c.s.path ?? await wav(c.s);

// The bed (music and voice) on its own, to measure each cue against.
const bedIn = [], bedChains = [];
if (music) { bedIn.push('-ss', `${from}`, '-t', `${len}`, '-i', music); bedChains.push(`volume=${musicGain}dB`); }
if (voice) { bedIn.push('-ss', `${from}`, '-t', `${len}`, '-i', voice); bedChains.push(`volume=${voiceGain}dB`); }
const bed = bedChains.length ? `${out}.bed.wav` : null;
if (bed) {
  const chains = bedChains.map((v, i) => `[${i}:a]${v},${fmt},apad=whole_dur=${len}[b${i}]`);
  chains.push(`${bedChains.map((_, i) => `[b${i}]`).join('')}amix=inputs=${bedChains.length}:normalize=0:duration=longest,atrim=0:${len}[o]`);
  ff([...bedIn, '-filter_complex', chains.join(';'), '-map', '[o]', '-c:a', 'pcm_f32le', bed]);
}

// The mix.
const inputs = bed ? ['-i', bed] : ['-f', 'lavfi', '-t', `${len}`, '-i', 'anullsrc=r=48000:cl=stereo'];
const chains = [`[0:a]${fmt},apad=whole_dur=${len}[m]`];
plan.forEach((c, i) => {
  inputs.push(...fileArgs(c));
  const ms = Math.round(c.start * 1000);
  chains.push(`[${i + 1}:a]${shape(c)},${fmt},adelay=${ms}|${ms}[s${i}]`);
});
chains.push(`[m]${plan.map((_, i) => `[s${i}]`).join('')}amix=inputs=${plan.length + 1}:normalize=0:duration=first,alimiter=limit=0.85:level=false${music ? `,afade=t=out:st=${Math.max(0, len - 0.5)}:d=0.5` : ''}[o]`);
const codec = out.endsWith('.wav') ? ['-c:a', 'pcm_s24le'] : ['-c:a', 'aac', '-b:a', '256k'];
ff([...inputs, '-filter_complex', chains.join(';'), '-map', '[o]', ...codec, out]);

// Report: each cue's peak against the mean of the bed in the 0.4 s from its moment, then the whole mix.
const levels = {};
const num = (s, re) => +(s.match(re)?.[1] ?? NaN);
for (const c of plan) {
  // How loud it plays, and on a phone or laptop speaker: to level cues of the same weight with each other.
  // Measured as the cue plays: cut, sped up and faded.
  const l = (levels[[c.path, ...fileArgs(c), shape(c)].join('|')] ??= (() => { const { ch, n } = decode(c.path, { input: fileArgs(c).slice(0, -2), filter: shape(c) }); return [loudest(ch, n), onSmallSpeaker(ch, n)]; })());
  [c.loud, c.small] = l.map((v) => +v.toFixed(1));
  if (l[0] - l[1] > 10) c.warn.push('mostly bass: faint on a phone or laptop');
  c.peak = num(ff([...fileArgs(c), '-af', `${shape(c)},volumedetect`, '-f', 'null', '-']), /max_volume: (-?[\d.]+) dB/);
  if (!bed) continue;
  c.bed = num(ff(['-ss', `${c.t}`, '-t', '0.4', '-i', bed, '-af', 'volumedetect', '-f', 'null', '-']), /mean_volume: (-?[\d.]+) dB/);
  c.margin = +(c.peak - c.bed).toFixed(1);
  if (!(c.bed > -50)) c.warn.push('nothing under it');
  else if (music && c.margin < 8) c.warn.push('buried');
  else if (music && c.margin > 20) c.warn.push('harsh');
}
const whole = ff(['-i', out, '-af', 'ebur128=peak=true', '-f', 'null', '-']).split('Summary:').pop();
if (bed) rmSync(bed);
const report = {
  out, from, to, music, voice, sfxGain, musicGain, voiceGain,
  loudness: num(whole, /I:\s+(-?[\d.]+) LUFS/),
  truePeak: num(whole, /Peak:\s+(-?[\d.]+) dBFS/),
  speech,
  cues: plan.map(({ s, path: _, ...c }) => c),
  missing,
};
writeFileSync(`${out}.report.json`, JSON.stringify(report, null, 2));
for (const c of plan) console.log(`${c.t.toFixed(2).padStart(7)}  ${(c.s.path ? path.basename(c.sound) : c.sound).padEnd(28)} start ${c.start.toFixed(3)}  ${c.margin != null ? `margin ${String(c.margin).padStart(5)} dB` : `peak ${c.peak} dB`}  loud ${c.loud.toFixed(1)}  small ${c.small.toFixed(1)}${c.underVoice ? '  under voice' : ''}  ${c.warn.join('; ')}`);
for (const c of missing) console.log(`${c.t.toFixed(2).padStart(7)}  MISSING: no sound matches ${JSON.stringify(c.sound)}`);
console.log(`mix ${len.toFixed(2)} s  loudness ${report.loudness} LUFS  true peak ${report.truePeak} dBFS${report.truePeak > -1 ? '  (over -1: lower the loudest cues or the music)' : ''}`);
