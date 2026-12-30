// Measure a sound the way SFX Kit's data does: length, channels, timing, loudest 150 ms (K-weighted LUFS) and true peak.
// node tools/measure.mjs <file>...   prints one JSON line per file
import { fileURLToPath } from 'node:url';
import { measure } from '../skills/sfx/scripts/audio.mjs';

export { decode, measure } from '../skills/sfx/scripts/audio.mjs';

if (process.argv[1] === fileURLToPath(import.meta.url)) for (const f of process.argv.slice(2)) console.log(JSON.stringify({ file: f, ...measure(f) }));
