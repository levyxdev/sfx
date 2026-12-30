#!/usr/bin/env node
// Mix sound effects from one cue list onto music and/or a voiceover, then report what you cannot hear for yourself.
// node mix.mjs <cues.json> <out.m4a|out.wav> [--music file] [--voice file] [--from s] [--to s] [--sfx-gain dB] [--music-gain dB] [--voice-gain dB]
//   cues.json: [{t, sound, gain?, rate?, length?, loop?, fade?, drop?, sync?}] or {duration, cues: [...]}; t is the moment on the timeline, in seconds.
//   sound: an id from sounds.json, a pattern like "hit-punch-heavy-*", the path of your own audio file (from the cue
//   list's folder), or a list of ids and paths; patterns and lists take turns. For a file, sync? is the second of it that meets t.
//   loop: true repeats its steady part until length (or the end), for a background; fade: seconds it fades out over, or [in, out].
//   drop: seconds of silence cut into the music just before t, so that a big hit lands harder.
// Writes <out> and <out>.report.json and prints one line per cue.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SR, decode, loudest, matching, onSmallSpeaker, sounds, timing, wav, writeWav } from './audio.mjs';
import { extend } from './loop.mjs';

const BY_ID = sounds();

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); if (i < 0) return def; const v = args[i + 1]; args.splice(i, 2); return v; };
const music = opt('--music'), voice = opt('--voice');
const from = +opt('--from', 0), sfxGain = +opt('--sfx-gain', 0), musicGain = +opt('--music-gain', -2), voiceGain = +opt('--voice-gain', 0);
let to = +opt('--to', NaN);
const windowed = !Number.isNaN(to);
const [cueFile, out] = args;
if (!out) { console.error(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 9).join('\n')); process.exit(1); }

// A file of your own as a sound: the loudest moment of what plays (or the cue's "sync", in seconds into the file) meets
// the moment. seconds: how much of the file a cue's length keeps, and fade the end of that which fades out.
const own = {};
const ownSound = (file, seconds, fade) => own[`${file}|${seconds}|${fade}`] ??= (() => {
  const { ch, n } = decode(file, seconds ? { input: ['-t', `${seconds}`], filter: `afade=t=out:st=${Math.max(0, seconds - fade)}:d=${Math.min(fade, seconds)}` } : {}), t = timing(ch, n);
  return { id: file, path: file, sync: { at: t.peak, meets: 'instant' }, timing: t, duration: n / SR, adapt: { rate: [0.5, 2] }, under_voiceover_db: -3, avoid_for: [] };
})();

let cues = JSON.parse(readFileSync(cueFile, 'utf8'));
if (!Array.isArray(cues)) { if (Number.isNaN(to) && cues.duration) to = cues.duration; cues = cues.cues; }
const probe = (f) => +execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString();
if (Number.isNaN(to)) to = music ? probe(music) : voice ? probe(voice) : Math.max(...cues.map((c) => c.t)) + 2;
const len = to - from;

// Resolve each cue to a sound; patterns and lists take turns through their matches.
const turn = {}, missing = [], late = [], KEYS = ['t', 'sound', 'gain', 'rate', 'length', 'loop', 'fade', 'drop', 'sync', 'note'];
const fileOf = (name) => { const f = path.resolve(path.dirname(cueFile), name); return /\.\w+$/.test(name) && existsSync(f) ? f : null; };
const matches = (spec) => {
  if (Array.isArray(spec)) return spec.flatMap((id) => (BY_ID.has(id) ? [id] : fileOf(id) ?? []));
  if (!spec.includes('*')) return BY_ID.has(spec) ? [spec] : [fileOf(spec)].filter(Boolean);
  return matching(spec);
};
const plan = [];
for (const c of [...cues].sort((a, b) => a.t - b.t)) {
  if (c.t >= to && !windowed) late.push({ t: c.t, sound: c.sound });
  // A background that began before the window still plays in it.
  const under = c.loop && c.t < from && (c.length == null || c.t + c.length > from);
  if ((c.t < from && !under) || c.t >= to) continue;
  const ids = matches(c.sound), key = JSON.stringify(c.sound);
  if (!ids.length) { missing.push({ t: c.t, sound: c.sound }); continue; }
  const id = ids[(turn[key] = (turn[key] ?? -1) + 1) % ids.length];
  const rate = c.rate ?? 1, [wantIn = 0, wantOut = 0.15] = Array.isArray(c.fade) ? c.fade : [0, c.fade];
  let s = BY_ID.get(id) ?? ownSound(id, ...(c.length && !c.loop && c.sync == null ? [c.length * rate, wantOut * rate] : []));
  if (s.path && c.sync != null) s = { ...s, sync: { ...s.sync, at: c.sync } };
  else if (s.path && c.loop) s = { ...s, sync: { ...s.sync, at: 0 } }; // a bed has no one moment: it starts at t
  const t = c.t - from, start = t - s.sync.at / rate;
  const trimIn = Math.max(0, -start) * rate; // seconds cut off the file's start when it would begin before 0
  // How long it plays, no further than the end of the mix, so that its fade is heard.
  const asked = c.length != null ? c.length - (under ? trimIn / rate : 0) : c.loop ? Infinity : c.fade != null ? (s.duration - trimIn) / rate : null;
  const length = asked == null ? undefined : +Math.min(asked, len - Math.max(0, start)).toFixed(3);
  const fadeIn = Math.min(Math.max(0, wantIn - (under ? trimIn / rate : 0)), length ?? Infinity), fadeOut = Math.min(wantOut, length ?? Infinity);
  const warn = [];
  if (Array.isArray(c.sound)) for (const name of c.sound) if (!matches([name]).length) warn.push(`left out ${JSON.stringify(name)}: no sound or file by that name`);
  const unknown = Object.keys(c).filter((k) => !KEYS.includes(k));
  if (unknown.length) warn.push(`ignores ${unknown.map((k) => JSON.stringify(k)).join(', ')}: a cue has no such field`);
  if (c.length && !c.loop && s.sync.at > trimIn + c.length * rate) warn.push(`its length ends it ${((s.sync.at - trimIn) / rate - c.length).toFixed(2)} s before its moment`);
  if (c.drop && !music) warn.push('drop does nothing without --music');
  if (rate < s.adapt.rate[0] || rate > s.adapt.rate[1]) warn.push(`rate ${rate} outside ${s.adapt.rate.join('–')}`);
  const sets = new Set(ids.map((id) => id.replace(/-\d+$/, '')));
  if (typeof c.sound === 'string' && sets.size > 1) warn.push(`${c.sound} takes turns through ${sets.size} sets (${[...sets].join(', ')}): name one`);
  plan.push({ t: +t.toFixed(3), sound: s.id, start: +Math.max(0, start).toFixed(3), trimIn, rate, length, loop: c.loop || undefined, fadeIn, fadeOut, drop: c.drop, gain: sfxGain + (c.gain ?? 0), s, warn });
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
  if (c.loop) body[1] = c.start + c.length;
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
  if (c.fadeIn || c.trimIn) f.push(`afade=t=in:d=${c.fadeIn || 0.02}`);
  if (c.length) f.push(`afade=t=out:st=${Math.max(0, c.length - c.fadeOut)}:d=${c.fadeOut}`);
  return f.join(',');
};
const fileArgs = (c) => [...(c.trimIn ? ['-ss', `${c.trimIn}`] : []), ...(c.length ? ['-t', `${c.length * c.rate}`] : []), '-i', c.path];
const ff = (a) => { const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-y', ...a], { encoding: 'utf8' }); if (r.status) throw Error(r.stderr); return r.stderr; };
// To stereo, with a mono file at its full level on both sides, as its loudness is measured; ffmpeg's own way takes 3 dB off.
const channels = {};
const fmt = (file) => {
  channels[file] ??= parseInt(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=channels', '-of', 'csv=p=0', file]).toString());
  return `aresample=48000,${channels[file] === 1 ? 'pan=stereo|c0=c0|c1=c0,' : ''}aformat=sample_fmts=fltp:channel_layouts=stereo`;
};
for (const c of plan) c.path = c.s.path ?? await wav(c.s);
const looped = [];
for (const [i, c] of plan.entries()) if (c.loop) {
  const { ch, n } = decode(c.path), need = c.trimIn + c.length * c.rate;
  if (need * SR <= n) continue;
  try {
    const long = extend(ch, n, need), file = `${out}.loop${i}.wav`;
    const seam = long.joins.find((j) => !j.gap && j.step > 5);
    if (seam) c.warn.push(`loops with a seam (${seam.step} dB apart): its middle isn't steady`);
    writeWav(file, long.ch); looped.push(file); c.path = file;
  } catch (e) { c.warn.push(`plays once: ${e.message}`); }
}

// The bed (music and voice) on its own, to measure each cue against.
const bedIn = [], bedChains = [];
// Out over 30 ms, back in over 5 ms at the hit; in 1 ms blocks, so the ramps don't step.
const dropped = plan.filter((c) => c.drop).map((c) => `,asetnsamples=n=48:p=0,volume='1-clip(min((t-${+(c.t - c.drop).toFixed(3)})/0.03,(${c.t}-t)/0.005),0,1)':eval=frame`).join('');
if (music) { bedIn.push('-ss', `${from}`, '-t', `${len}`, '-i', music); bedChains.push(`volume=${musicGain}dB${dropped},${fmt(music)}`); }
if (voice) { bedIn.push('-ss', `${from}`, '-t', `${len}`, '-i', voice); bedChains.push(`volume=${voiceGain}dB,${fmt(voice)}`); }
const bed = bedChains.length ? `${out}.bed.wav` : null;
if (bed) {
  const chains = bedChains.map((v, i) => `[${i}:a]${v},apad=whole_dur=${len}[b${i}]`);
  chains.push(`${bedChains.map((_, i) => `[b${i}]`).join('')}amix=inputs=${bedChains.length}:normalize=0:duration=longest,atrim=0:${len}[o]`);
  ff([...bedIn, '-filter_complex', chains.join(';'), '-map', '[o]', '-c:a', 'pcm_f32le', bed]);
}

// The mix.
const inputs = bed ? ['-i', bed] : ['-f', 'lavfi', '-t', `${len}`, '-i', 'anullsrc=r=48000:cl=stereo'];
const chains = [`[0:a]aformat=sample_fmts=fltp:channel_layouts=stereo,apad=whole_dur=${len}[m]`];
plan.forEach((c, i) => {
  inputs.push(...fileArgs(c));
  const ms = Math.round(c.start * 1000);
  chains.push(`[${i + 1}:a]${shape(c)},${fmt(c.path)},adelay=${ms}|${ms}[s${i}]`);
});
chains.push(`[m]${plan.map((_, i) => `[s${i}]`).join('')}amix=inputs=${plan.length + 1}:normalize=0:duration=first,asplit[raw],alimiter=limit=0.85:level=false${music ? `,afade=t=out:st=${Math.max(0, len - 0.5)}:d=0.5` : ''}[o]`);
const raw = `${out}.raw.wav`; // before the limiter, to see how much it takes off
const codec = out.endsWith('.wav') ? ['-c:a', 'pcm_s24le'] : ['-c:a', 'aac', '-b:a', '256k'];
ff([...inputs, '-filter_complex', chains.join(';'), '-map', '[o]', ...codec, out, '-map', '[raw]', '-c:a', 'pcm_f32le', raw]);

// Report: each cue's peak against the mean of the bed in the 0.4 s from its moment, then the whole mix.
const levels = {}, LIMIT = 20 * Math.log10(0.85);
const num = (s, re) => +(s.match(re)?.[1] ?? NaN);
for (const c of plan) {
  // How loud it plays, and on a phone or laptop speaker: to level cues of the same weight with each other.
  // Measured as the cue plays: cut, sped up and faded.
  const l = (levels[[c.path, ...fileArgs(c), shape(c)].join('|')] ??= (() => { const { ch, n } = decode(c.path, { input: fileArgs(c).slice(0, -2), filter: shape(c) }); let peak = 0, sum = 0; for (const x of ch) for (const v of x) { peak = Math.max(peak, Math.abs(v)); sum += v * v; } return [loudest(ch, n), onSmallSpeaker(ch, n), 20 * Math.log10(peak || 1e-6), 10 * Math.log10(sum / (n * ch.length) || 1e-12)]; })());
  [c.loud, c.small, c.peak, c.mean] = l.map((v) => +v.toFixed(1));
  if (!c.loop) {
    const over = num(ff(['-ss', `${Math.max(0, c.t - 0.05)}`, '-t', '0.45', '-i', raw, '-af', 'astats=measure_perchannel=none', '-f', 'null', '-']), /Peak level dB: (-?[\d.]+)/) - LIMIT;
    if (over > 3) c.warn.push(`the limiter takes ${over.toFixed(1)} dB off this moment: more gain won't be heard, lower the music instead`);
  }
  if (!bed) continue;
  // A background lies under the rest: its average against the average of what plays over it, and no threshold for it.
  c.bed = num(ff(['-ss', `${c.loop ? c.start : c.t}`, '-t', `${c.loop ? c.length : 0.4}`, '-i', bed, '-af', 'volumedetect', '-f', 'null', '-']), /mean_volume: (-?[\d.]+) dB/);
  c.margin = +((c.loop ? c.mean : Math.min(0, c.peak)) - c.bed).toFixed(1);
  if (c.loop) continue;
  if (!(c.bed > -50)) c.warn.push('nothing under it');
  else if (music && c.margin < 5) c.warn.push('buried');
  else if (music && c.margin > 17) c.warn.push('harsh');
}
// Layers on one moment are heard together: one is bright enough if another is.
for (const c of plan) if (c.loud - Math.max(...plan.filter((o) => o === c || (!c.loop && !o.loop && Math.abs(o.t - c.t) < 0.03)).map((o) => o.small)) > 10) c.warn.push('mostly bass: faint on a phone or laptop');
const whole = ff(['-i', out, '-af', 'ebur128=peak=true', '-f', 'null', '-']).split('Summary:').pop();
for (const f of [bed, raw, ...looped]) if (f) rmSync(f);
const report = {
  out, from, to, music, voice, sfxGain, musicGain, voiceGain,
  loudness: num(whole, /I:\s+(-?[\d.]+) LUFS/),
  truePeak: num(whole, /Peak:\s+(-?[\d.]+) dBFS/),
  speech,
  cues: plan.map(({ s, path: _, ...c }) => c),
  missing, late,
};
writeFileSync(`${out}.report.json`, JSON.stringify(report, null, 2));
for (const c of plan) console.log(`${c.t.toFixed(2).padStart(7)}  ${(c.s.path ? path.basename(c.sound) : c.sound).padEnd(28)} start ${c.start.toFixed(3)}  ${c.margin != null ? `margin ${String(c.margin).padStart(5)} dB` : `peak ${c.peak} dB`}  loud ${c.loud.toFixed(1)}  small ${c.small.toFixed(1)}${c.underVoice ? '  under voice' : ''}  ${c.warn.join('; ')}`);
for (const c of missing) console.log(`${c.t.toFixed(2).padStart(7)}  MISSING: no sound matches ${JSON.stringify(c.sound)}`);
for (const c of late) console.log(`${c.t.toFixed(2).padStart(7)}  LEFT OUT: ${JSON.stringify(c.sound)} comes after the end (${to} s)`);
const off = bed && (report.loudness < -16.5 || report.loudness > -13.5);
console.log(`mix ${len.toFixed(2)} s  loudness ${report.loudness} LUFS  true peak ${report.truePeak} dBFS${report.truePeak > -1 ? '  (over -1: lower the loudest cues or the music)' : ''}${off ? '  (loudness: aim for -14 to -16)' : ''}`);
