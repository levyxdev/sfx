#!/usr/bin/env node
// Copy sounds out of the library as files, for a game, an app or a page that plays them itself.
// node export.mjs <folder> <id|pattern|file>... [--format wav|ogg|mp3|m4a]
//   Writes the files and sounds.json: the takes of each sound (play them in turn or at random), and `at`, how many
//   seconds into the file the moment falls that should meet the event. The library's backgrounds (rain, wind, an engine)
//   come out as one seamless round, marked `loop`, and always as wav: mp3 and m4a add a gap where the end meets the start.
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { decode, find, matching, sounds, timing, writeWav } from './audio.mjs';
import { round } from './loop.mjs';

const args = process.argv.slice(2), i = args.indexOf('--format'), format = i < 0 ? 'wav' : args.splice(i, 2)[1], [folder, ...names] = args;
if (!names.length || !['wav', 'ogg', 'mp3', 'm4a'].includes(format)) { console.error('node export.mjs <folder> <id|pattern|file>... [--format wav|ogg|mp3|m4a]'); process.exit(1); }
const list = [...new Set(names.flatMap((n) => { const ids = n.includes('*') ? matching(n) : [n]; if (!ids.length) throw Error(`${n}: no sound matches`); return ids; }))];
// ogg: Vorbis where this ffmpeg has it, else Opus; left to itself ffmpeg may put FLAC in it.
const codec = { ogg: () => (execFileSync('ffmpeg', ['-v', 'error', '-encoders']).includes(' libvorbis ') ? ['-c:a', 'libvorbis', '-q:a', '6'] : ['-c:a', 'libopus', '-b:a', '128k']), mp3: () => ['-c:a', 'libmp3lame', '-q:a', '2'], m4a: () => ['-c:a', 'aac', '-b:a', '192k'], wav: () => ['-c:a', 'pcm_s24le'] }[format]();
const stem = (name) => path.basename(name).replace(/\.\w+$/, ''), twice = list.map(stem).find((s, k, all) => all.indexOf(s) !== k);
if (twice) throw Error(`two of these files are named ${twice}: rename one`);
mkdirSync(folder, { recursive: true });
const out = {};
for (const name of list) {
  const from = await find(name), s = sounds().get(name), id = stem(name), loop = s?.tags.includes('background'), file = `${id}.${loop ? 'wav' : format}`, to = path.join(folder, file);
  if (loop) { const { ch, n } = decode(from); writeWav(to, round(ch, n).ch); }
  else if (path.resolve(from) !== path.resolve(to)) { if (path.extname(from) === `.${format}`) copyFileSync(from, to); else execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', from, '-map', '0:a:0', '-map_metadata', '-1', ...codec, to]); }
  const at = loop ? 0 : s ? s.sync.at : (() => { const { ch, n } = decode(from); return timing(ch, n).onset; })();
  (out[id.replace(/-\d+$/, '')] ??= []).push({ file, at, ...(loop ? { loop } : {}) });
}
writeFileSync(path.join(folder, 'sounds.json'), `${JSON.stringify(out, null, 2)}\n`);
console.log(`${folder}  ${list.length} files of ${Object.keys(out).length} sounds`);
