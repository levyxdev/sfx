#!/usr/bin/env node
// Build the library: convert the recordings in sources/ to the kit's standard, measure them, and merge them
// with SFX Kit's data into skills/sfx/sounds.json, skills/sfx/catalogue.md and skills/sfx/prints.json.
// node tools/build.mjs   (run from anywhere; converts new recordings into sounds/<category>/, keeps released ones, rewrites the three)
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mono, pack, print } from '../skills/sfx/scripts/ear.mjs';
import { decode, measure } from './measure.mjs';
import { loudest } from '../skills/sfx/scripts/audio.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKILL = path.join(ROOT, 'skills/sfx');
const kit = JSON.parse(readFileSync(path.join(ROOT, 'sources/sfx-kit/sounds.json'), 'utf8'));
const rec = JSON.parse(readFileSync(path.join(ROOT, 'tools/recorded.json'), 'utf8'));
const CEILING = kit.loudness.true_peak_ceiling_dbtp;

const HOW = {
  instant: 'Put the sync point on the frame it happens.',
  'action-start': 'Start it with the action; trim its end where the action ends, with a short fade.',
  'move-peak': kit.sounds.find((s) => s.sync.meets === 'move-peak').sync.how,
  arrival: 'Place it so its sync point lands on the arrival: start = that moment − sync.at.',
  release: 'Put the sync point on the moment of release.',
};
const MEETS = { instant: 'meets the moment it happens', 'action-start': 'meets the start of the action', 'move-peak': "meets the move's fastest point", arrival: 'meets the arrival', release: 'meets the release' };
const UNDER_VOICE = { light: -2, medium: -3, heavy: -4 };

const glob = (pattern) => {
  const dir = path.dirname(pattern), re = new RegExp(`^${path.basename(pattern).replace(/\./g, '\\.').replace(/\*/g, '.*')}$`);
  return readdirSync(path.join(ROOT, 'sources', dir)).filter((f) => re.test(f)).sort().map((f) => ({ file: path.join(dir, f) }));
};

// Convert one source to a 48 kHz, 24-bit WAV at the group's level, under the kit's true-peak ceiling.
// A cut fades in and out (seconds); a group's own fade keeps a hit's attack.
// one: keep only this channel of a stereo recording whose two sides cancel each other out.
// average: level a background by its average loudness instead of its loudest moment, so a few loud drops or crackles don't
// leave the rest too quiet; what then sticks out over -6 dBFS is held down.
function convert(src, out, { target_lufs: target, target_average: average, fade: [fadeIn, fadeOut] = [0.05, 0.15], channel: one }) {
  const input = [...(src.start != null ? ['-ss', `${src.start}`, '-t', `${src.length}`] : []), '-i', path.join(ROOT, 'sources', src.file)];
  const fades = src.start != null ? `,afade=t=in:d=${fadeIn},afade=t=out:st=${src.length - fadeOut}:d=${fadeOut}` : '';
  const tmp = `${out}.tmp.wav`;
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...input, '-af', `${one == null ? '' : `pan=mono|c0=c${one},`}aresample=48000${fades}`, '-c:a', 'pcm_f32le', tmp]);
  const { ch } = decode(tmp);
  const mono = ch.length === 2 && ch[0].every((v, i) => Math.abs(v - ch[1][i]) < 1e-4);
  const m = measure(tmp);
  let gain, hold = '';
  if (average != null) {
    gain = average - +spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', tmp, '-af', 'ebur128', '-f', 'null', '-'], { encoding: 'utf8' }).stderr.split('Summary:').pop().match(/I:\s+(-?[\d.]+) LUFS/)[1];
    if (m.true_peak_dbtp + gain > -6) hold = ',alimiter=limit=0.5:level=false:attack=2:release=60:latency=1';
  } else {
    gain = target - m.lufs;
    if (m.true_peak_dbtp + gain > CEILING) gain = CEILING - m.true_peak_dbtp - 0.1;
  }
  // bitexact: no encoder version in the file, so the same source gives the same bytes on any ffmpeg.
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', tmp, '-af', `volume=${gain.toFixed(2)}dB${hold}`, ...(mono ? ['-ac', '1'] : []), '-ar', '48000', '-c:a', 'pcm_s24le', '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:a', '+bitexact', out]);
  rmSync(tmp);
}

// Released recordings keep their id and their file as it is: installs fetch them by path and check their sha256.
// A source already released is measured again but never re-encoded; only new sources are converted.
const srcKey = (src) => [src.file, src.start, src.length].join('|');
const released = new Map(JSON.parse(readFileSync(path.join(SKILL, 'sounds.json'), 'utf8')).sounds
  .filter((s) => s.origin !== 'synthesized').map((s) => [srcKey(s.source), s]));
const taken = new Set([...released.values()].map((s) => s.id));

// Two takes that are the same recording make turns repeat: how alike two sounds are as waves, lined up at their peaks
// (1: the same; different takes of one thing stay under about 0.9).
const waves = {};
const wave = (file) => waves[file] ??= (() => { const { ch, n } = decode(path.join(ROOT, file), { filter: 'aresample=8000,aresample=48000' }), x = mono(ch); let p = 0; for (let i = 0; i < n; i++) if (Math.abs(x[i]) > Math.abs(x[p])) p = i; return { x, p }; })();
function alike(f, g) {
  const a = wave(f), b = wave(g), len = 9600;
  let best = 0;
  for (let s = -240; s <= 240; s += 3) {
    let ab = 0, aa = 0, bb = 0;
    for (let i = -480; i < len; i += 3) { const v = a.x[a.p + i] ?? 0, w = b.x[b.p + s + i] ?? 0; ab += v * w; aa += v * v; bb += w * w; }
    best = Math.max(best, Math.abs(ab) / (Math.sqrt(aa * bb) || 1));
  }
  return best;
}
const fresh = [];

const sounds = [];
const recordedCategories = rec.categories.map((c) => ({ ...c, folder: `sounds/${c.id}`, count: 0, origin: undefined }));

for (const g of rec.groups) {
  const srcs = g.cuts ?? (Array.isArray(g.files) ? g.files.map((file) => ({ file })) : glob(g.files));
  const meets = g.sync ?? 'instant';
  mkdirSync(path.join(ROOT, 'sounds', g.category), { recursive: true });
  srcs.forEach((src, i) => {
    const from = rec.sources[src.file.split('/')[0]], source = { ...from, ...from.files?.[path.basename(src.file)] };
    const old = released.get(srcKey(src));
    let id = old?.id, file = old?.file;
    if (old) {
      if (!existsSync(path.join(ROOT, file))) throw Error(`${id}: released file ${file} is missing; restore it from git, don't rebuild it`);
    } else {
      // A new take gets the next number its group hasn't used, so released ids never move.
      id = srcs.length > 1 ? `${g.id}-${i + 1}` : g.id;
      for (let n = i + 2; taken.has(id); n++) id = `${g.id}-${n}`;
      taken.add(id);
      file = `sounds/${g.category}/${id}.wav`;
      convert(src, path.join(ROOT, file), g);
      fresh.push({ id, file, group: g.id });
    }
    const m = measure(path.join(ROOT, file));
    if (old && m.sha256 !== old.sha256) throw Error(`${id}: ${file} differs from its released sha256; restore it from git`);
    const take = srcs.length > 1 ? (id.slice(g.id.length).match(/^-(\d+)$/)?.[1] ?? '1') : null;
    let at = { instant: m.timing.onset, 'action-start': m.timing.audible_start, 'move-peak': m.timing.peak, arrival: m.timing.peak, release: m.timing.audible_start }[meets];
    if (g.at != null) at = g.at; // a sound that leads in to its moment, such as thunder before the crack
    const rate = g.rate ?? [0.9, 1.1];
    sounds.push({
      id, group: g.id, name: take ? `${g.name} ${take}` : g.name, category: g.category, file,
      variant: { ...g.variant, ...(take ? { take } : {}) },
      description: g.description, use_for: g.use_for, avoid_for: g.avoid_for, tags: g.tags,
      duration: m.duration, channels: m.channels,
      sync: { at, meets, how: HOW[meets] },
      timing: m.timing,
      level: { lufs: m.lufs, true_peak_dbtp: m.true_peak_dbtp, tier: g.tier },
      under_voiceover_db: g.under_voiceover_db ?? (g.category === 'game-ui' || g.category === 'footsteps' ? -2 : UNDER_VOICE[g.tier]),
      adapt: { rate, notes: g.notes ?? (rate[0] === 1 && rate[1] === 1 ? 'Keep its rate.' : `${take ? "Its takes differ a little; rotate through them so repeats don't sound mechanical. " : ''}Small rate changes (${rate[0]}–${rate[1]}) vary it${take ? ' further' : ''}.`) },
      pairs_with: [],
      character: g.character,
      origin: source.origin,
      source: { name: source.name, url: source.url, license: source.license, file: src.file, ...(src.start != null ? { start: src.start, length: src.length } : {}) },
      sha256: m.sha256,
    });
    recordedCategories.find((c) => c.id === g.category).count++;
  });
  console.log(`${g.id}: ${srcs.length}`);
}
for (const f of fresh) {
  for (const s of sounds) if (s.group === f.group && s.id !== f.id) { const k = alike(f.file, s.file); if (k > 0.98) console.log(`${f.id} is the same recording as ${s.id} (${k.toFixed(3)}): leave one out`); }
  const { ch, n } = decode(path.join(ROOT, f.file)), both = ch.length === 2 ? loudest(ch, n) - loudest([mono(ch)], n) : 0;
  if (both > 3) console.log(`${f.id} loses ${both.toFixed(1)} dB on one speaker: its two sides cancel out; give its group "channel": 0 to keep one`);
}
for (const s of sounds) delete s.group;
const kept = new Set(sounds.map((s) => s.id));
const dropped = [...released.values()].filter((s) => !kept.has(s.id)).map((s) => s.id);
if (dropped.length) throw Error(`released ids no longer built (their sources or groups are gone): ${dropped.join(', ')}. Ids are stable: add new ones rather than removing these.`);

const kitSource = { name: 'SFX Kit 1.0.0 by Wyzowl', url: 'https://github.com/wyzowl/sfx-kit', license: 'CC0-1.0' };
const all = [...kit.sounds.map((s) => ({ ...s, origin: 'synthesized', source: { ...kitSource, file: s.file } })), ...sounds];
const categories = [
  ...kit.categories.map((c) => ({ ...c, origin: 'synthesized' })),
  ...recordedCategories.map((c) => ({ ...c, origin: [...new Set(sounds.filter((s) => s.category === c.id).map((s) => s.origin))].join(', ') })),
];

const data = {
  $schema: './sounds.schema.json',
  name: 'sfx',
  version: '1.0.0',
  description: `${all.length} sound effects for videos, animations and interfaces, with the data to choose, place and mix each one: SFX Kit's ${kit.sounds.length} synthesized sounds and ${sounds.length} recordings, on one loudness scale.`,
  homepage: 'https://github.com/levyxdev/sfx',
  license: 'CC0-1.0',
  credit: 'Not required. Sources: SFX Kit by Wyzowl, Kenney, BigSoundBank, Freesound, unicae_games, Wikimedia Commons.',
  origins: {
    synthesized: 'Synthesized by code (SFX Kit): clean and consistent, every sound listened to by its makers.',
    recorded: 'Recorded from real things: natural texture. Descriptions come from the source files\' names, not from listening.',
    designed: 'Made by a sound designer for game interfaces (Kenney): playful, game-like.',
  },
  format: kit.format,
  how_to_use: kit.how_to_use,
  loudness: kit.loudness,
  categories,
  sounds: all,
};
data.how_to_use = { ...kit.how_to_use, levels: kit.how_to_use.levels.replace("whose avoid_for starts", 'with an avoid_for entry that starts'), find: 'Read catalogue.md, one line per sound. A sound\'s use_for, avoid_for and tags say what it suits; its variant how it differs from its siblings; fits_seconds the length of moment it fits; origin whether it was synthesized, recorded or designed.' };
writeFileSync(path.join(SKILL, 'sounds.json'), `${JSON.stringify(data, null, 2)}\n`);

// The catalogue: one line per sound, by category.
const lower = (s) => s[0].toLowerCase() + s.slice(1);
const lines = [
  '# Catalogue',
  '',
  `Every sound, one line each: its id, length, sync point (start it at the moment it should meet minus this) and the kind of moment that is, what it sounds like, and its main use. Each category says where its sounds come from. The full data is in [sounds.json](sounds.json).`,
  '',
];
// The tags the rest of the line doesn't say already, so that a search for any of them finds it.
const also = (s) => { const said = `${s.id} ${s.description} ${s.use_for[0]}`.toLowerCase(), more = s.tags.filter((t) => !said.includes(t.toLowerCase())); return more.length ? ` Also: ${more.join(', ')}.` : ''; };
for (const c of categories) {
  const list = all.filter((s) => s.category === c.id);
  lines.push(`## ${c.title}`, '', `<a id="${c.id}"></a>${c.description}. ${list.length} sounds, ${c.origin}.`, '');
  for (const s of list) lines.push(`- \`${s.id}\` ${s.duration.toFixed(2)} s, sync ${s.sync.at.toFixed(3)} s (${MEETS[s.sync.meets]}): ${s.description} For: ${lower(s.use_for[0]).replace(/\.$/, '')}.${also(s)}`);
  lines.push('');
}
writeFileSync(path.join(SKILL, 'catalogue.md'), lines.join('\n'));
// Each sound's print, for inspect.mjs to say what a sound is like. Files never change, so a print is kept once made;
// after a change to print() in ear.mjs, delete prints.json first.
const PRINTS = path.join(SKILL, 'prints.json'), made = existsSync(PRINTS) ? JSON.parse(readFileSync(PRINTS, 'utf8')) : {};
const prints = Object.fromEntries(all.map((s) => [s.id, made[s.id] ?? pack(print(mono(decode(path.join(ROOT, s.file)).ch)))]));
writeFileSync(PRINTS, `${JSON.stringify(prints, null, 0).replaceAll(',', ',\n')}\n`);
console.log(`${all.length} sounds (${sounds.length} recorded) in ${categories.length} categories`);
