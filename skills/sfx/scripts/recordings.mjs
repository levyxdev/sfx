#!/usr/bin/env node
// Search 6,718 real recordings anyone may use (CC0) for something the library lacks, and fetch the ones you choose.
// node recordings.mjs find <words> [--min s] [--max s] [--not words] [--n 12]
// node recordings.mjs get <folder> <number>...
//   Words are matched in titles, tags and labels, so use plain English ones, and try others when little comes up:
//   "rain roof", "glass shatter", "dog bark". find prints each one's number, length, download size and Freesound page.
// They are the CC0 part of the FSD50K dataset (Freesound clips, sorted by people), as screened and hosted by sfx-skill
// (github.com/owoevan-dev/sfx-skill, MIT). The list, 1.7 MB, is fetched on first use into ~/.cache/sfx/.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { CACHE } from './audio.mjs';

const LIST = 'https://raw.githubusercontent.com/owoevan-dev/sfx-skill/cad4ea38253b9a2b24792e70d38effdb6df56dca/skills/sound-effects/assets/recordings/';
const PARTS = 'https://github.com/owoevan-dev/sfx-skill/releases/download/v0.1.3/fsd50k-cc0-0';
const FILES = ['dev-1', 'dev-2', 'dev-3', 'dev-4', 'dev-5', 'dev-6', 'eval-1', 'eval-2'].map((f) => `fsd50k-${f}.csv`);

function csv(text) {
  const rows = [[]];
  for (const m of text.matchAll(/("(?:[^"]|"")*"|[^,\r\n]*)(,|\r?\n|$)/g)) { rows.at(-1).push(m[1].startsWith('"') ? m[1].slice(1, -1).replaceAll('""', '"') : m[1]); if (m[2] !== ',') { if (m.index + m[0].length >= text.length) break; rows.push([]); } }
  const [head, ...body] = rows;
  return body.filter((r) => r.length === head.length).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

export async function list() {
  const dir = path.join(CACHE, 'recordings');
  mkdirSync(dir, { recursive: true });
  const texts = await Promise.all(FILES.map(async (f) => {
    const file = path.join(dir, f);
    if (existsSync(file)) return readFileSync(file, 'utf8');
    const r = await fetch(LIST + f);
    if (!r.ok) throw Error(`${r.status} from ${LIST + f}`);
    const text = await r.text();
    writeFileSync(`${file}.part`, text); renameSync(`${file}.part`, file);
    return text;
  }));
  return texts.flatMap(csv);
}

const words = (s) => s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z0-9]+/g) ?? [];
// A word's root, near enough that "steps", "stepped" and "stepping" meet "step", and "leaves" meets "leaf".
const ODD = { feet: 'foot', teeth: 'tooth', geese: 'goose', mice: 'mouse', wolves: 'wolf', leaves: 'leaf', knives: 'knife', hooves: 'hoof', men: 'man', women: 'woman', children: 'child' };
const root = (w) => ODD[w] ?? w.replace(/(?<=..[^aeious])(?:ies)$/, 'y').replace(/(?<=...)(?:ing|ed|es|s|y)$/, '').replace(/([^aeiou])\1$/, '$1').replace(/(?<=..)e$/, '');
const roots = (s) => { const w = words(s); return new Set([...w, ...w.slice(1).map((v, i) => w[i] + v)].map(root)); };
const MUSIC = /^(Music|Musical_instrument|.*instrument.*|.*[Gg]uitar|Piano|Organ|Keyboard_\(musical\)|Percussion|.*drum.*|Drum.*|.*[Cc]ymbal|Hi-hat|Cowbell|Tabla|Tambourine|Gong|Marimba_and_xylophone|Glockenspiel|Harp|Harmonica|Accordion|Trumpet|Strum|Scratching.*|Rattle_\(instrument\)|Mallet_percussion)$/;

// Best first: found in both title and labels, then in one of them, then only in tags; music last; among equals, the
// recording that stands furthest out of its own noise.
export function search(rows, query, { min = 0, max = Infinity, not = '' } = {}) {
  const want = [...new Set(words(query).map(root))], ban = [...new Set(words(not).map(root))], found = [];
  for (const r of rows) {
    const s = +r.seconds;
    if (s < min || s > max) continue;
    const title = roots(r.title.replace(/\.\w+$/, '')), labels = roots(r.labels), tags = roots(r.tags);
    if (ban.some((w) => title.has(w) || labels.has(w) || tags.has(w))) continue;
    let hits = 0, place = 0;
    for (const w of want) { const p = title.has(w) ? (labels.has(w) ? 3 : 2) : labels.has(w) ? 2 : tags.has(w) ? 1 : 0; if (p) hits++; place += p; }
    if (!hits) continue;
    const music = r.labels.split(' ').every((l) => MUSIC.test(l)) && !/music|instrument|drum|guitar|piano|bell|chime|gong/i.test(query);
    found.push({ ...r, hits, score: hits * 1000 + (music ? -500 : 0) + place * 60 + Math.min(60, +r.range_db) });
  }
  const best = found.reduce((a, f) => Math.max(a, f.hits), 0), whole = found.filter((f) => f.hits === best);
  return (whole.length >= 5 ? whole : found).sort((a, b) => b.score - a.score).map((f) => ({ ...f, all: f.hits === want.length }));
}

// One recording's bytes, out of the zip it lies in, checked against the list.
export async function fetchOne(r) {
  const start = +r.start, size = +r.bytes, url = `${PARTS}${+r.part + 1}.zip`;
  for (let tries = 1; ; tries++) {
    try {
      const a = await fetch(url, { headers: { Range: `bytes=${start}-${start + size - 1}` }, signal: AbortSignal.timeout(120000) });
      if (a.status !== 206) { a.body?.cancel(); throw Error(`${a.status} from ${url}, not the part asked for`); }
      const wav = inflateRawSync(Buffer.from(await a.arrayBuffer()));
      if (createHash('sha256').update(wav).digest('hex') !== r.sha256) throw Error('what came is not the recording in the list');
      return wav;
    } catch (e) { if (tries === 3) throw Error(`${r.file}: ${e.message}`); await new Promise((ok) => setTimeout(ok, 1500 * tries)); }
  }
}

if (process.argv[1]?.endsWith('recordings.mjs')) {
  const args = process.argv.slice(2);
  const opt = (name, def) => { const i = args.indexOf(name); return i < 0 ? def : args.splice(i, 2)[1]; };
  const min = +opt('--min', 0), max = +opt('--max', Infinity), not = opt('--not', ''), n = +opt('--n', 12), [what, ...rest] = args;
  const mb = (b) => `${(b / 1e6).toFixed(1)} MB`, page = (r) => `https://freesound.org/s/${r.file}/`;
  if (what === 'find' && rest.length) {
    const found = search(await list(), rest.join(' '), { min, max, not });
    for (const r of found.slice(0, n)) console.log(`${r.file.padStart(7)}  ${(+r.seconds).toFixed(1).padStart(5)} s  ${mb(+r.bytes).padStart(7)}  ${r.title}  [${r.labels.replaceAll('_', ' ').split(' ').slice(0, 8).join(' ')}]${r.all ? '' : '  (not every word)'}  ${page(r)}`);
    console.log(`${found.length} found. CC0 recordings by Freesound users; titles and labels from FSD50K (Fonseca et al., CC BY 4.0).`);
  } else if (what === 'get' && rest.length > 1) {
    const [folder, ...ids] = rest, rows = await list(), chosen = ids.map((id) => rows.find((r) => r.file === id) ?? (() => { throw Error(`${id}: not in the list`); })());
    mkdirSync(folder, { recursive: true });
    for (const r of chosen) {
      const file = path.join(folder, `${r.file}.wav`);
      if (!existsSync(file)) { const wav = await fetchOne(r); writeFileSync(`${file}.part`, wav); renameSync(`${file}.part`, file); }
      console.log(`${file}  "${r.title}" by ${r.author}, CC0, ${page(r)}`);
    }
  } else { console.error('node recordings.mjs find <words> [--min s] [--max s] [--not words] [--n 12]\nnode recordings.mjs get <folder> <number>...'); process.exit(1); }
}
