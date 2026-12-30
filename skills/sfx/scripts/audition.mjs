#!/usr/bin/env node
// Make a page for a person to listen to sounds, judge each and send you what they think: one HTML file, opened offline.
// node audition.mjs <page.html> <id|pattern|file|list.json>... [--title text] [--over music]
//   The library's takes of one sound share a row, played one by one or in quick turn; its backgrounds loop. Each file of
//   yours gets its own row. --over: also hear them on this.
//   list.json: [{ "name": "Rain on a roof", "note": "for the opening", "sounds": ["rain-1", "mine.wav"], "loop": true }]
//   names and notes in the person's language; sounds are ids, or files from the list's folder. loop: played round and
//   round; a library sound is made seamless first, a file of yours is taken as it is (make it with loop.mjs).
// The page plays sounds at their own levels, so what is too quiet there is too quiet. It gives back lines such as
// "3 Rain on a roof: change (last played: take 2). Too much hiss", to paste into the chat.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { decode, find, matching, sounds, writeWav } from './audio.mjs';
import { round } from './loop.mjs';

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args.splice(i, 2)[1]; };
const title = opt('--title'), over = opt('--over'), [out, ...names] = args;
if (!names.length || !/\.html?$/.test(out)) { console.error('node audition.mjs <page.html> <id|pattern|file|list.json>... [--title text] [--over music]'); process.exit(1); }

const rows = [];
const add = (sound) => {
  const s = sounds().get(sound), key = s ? sound.replace(/-\d+$/, '') : path.basename(sound).replace(/\.\w+$/, ''), row = s && rows.find((r) => r.key === key);
  if (row) row.sounds.push(sound); else rows.push({ key: s && key, name: key, note: s?.description, loop: s?.tags.includes('background'), sounds: [sound] });
};
for (const name of names) {
  if (name.endsWith('.json')) {
    const dir = path.dirname(name);
    for (const r of JSON.parse(readFileSync(name, 'utf8'))) rows.push({ name: path.basename([r.sounds].flat()[0]).replace(/\.\w+$/, ''), ...r, sounds: [r.sounds].flat().map((s) => (sounds().has(s) ? s : path.resolve(dir, s))) });
  } else if (name.includes('*')) {
    const ids = matching(name);
    if (!ids.length) throw Error(`${name}: no sound matches`);
    ids.forEach(add);
  } else add(name);
}

// Loops stay lossless: AAC adds a gap where the end meets the start.
const data = (file, loop) => {
  const [args, mime] = loop ? [['-c:a', 'flac', '-sample_fmt', 's16', '-f', 'flac'], 'audio/flac'] : [['-c:a', 'aac', '-b:a', '160k', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4'], 'audio/mp4'];
  return `data:${mime};base64,${execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:a:0', '-map_metadata', '-1', ...args, '-'], { maxBuffer: 1 << 29 }).toString('base64')}`;
};
const around = async (id) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sfx-')), file = path.join(dir, 'round.wav'), { ch, n } = decode(await find(id));
  try { writeWav(file, round(ch, n).ch); return data(file, true); } finally { rmSync(dir, { recursive: true }); }
};
const items = [];
for (const r of rows) items.push({ name: r.name, note: r.note ?? '', loop: !!r.loop, files: r.sounds.map((s) => path.basename(s)), takes: await Promise.all(r.sounds.map(async (s) => (r.loop && sounds().has(s) ? around(s) : data(await find(s), r.loop)))) });
const page = { title: title ?? null, over: over ? data(over, true) : null, items };

writeFileSync(out, `<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title></title><style>
:root{color-scheme:light dark;--line:color-mix(in srgb,currentColor 18%,transparent);--on:#2563eb}
body{font:16px/1.5 system-ui,sans-serif;max-width:720px;margin:0 auto;padding:20px 16px 140px}
h1{font-size:22px;margin:0 0 4px}p{margin:0 0 12px;opacity:.75}ol{list-style:none;margin:0;padding:0}
li{padding:14px 0;border-top:1px solid var(--line);display:grid;grid-template-columns:2.2em 1fr;row-gap:8px}
li>b{font-variant-numeric:tabular-nums}li>div{grid-column:2;display:flex;flex-wrap:wrap;gap:8px;align-items:center}
small{display:block;opacity:.65;font-size:13px;overflow-wrap:anywhere}
button,label.v,input[type=text]{font:inherit;min-height:44px;box-sizing:border-box;border:1px solid var(--line);border-radius:10px;background:none;color:inherit}
button{cursor:pointer;padding:0 14px;min-width:44px}button.on{background:var(--on);border-color:var(--on);color:#fff}
label.v{display:inline-flex;align-items:center;padding:0 12px;cursor:pointer}label.v input{position:absolute;opacity:0}
label.v:has(:checked){background:var(--on);border-color:var(--on);color:#fff}
:focus-visible,label.v:has(:focus-visible){outline:3px solid color-mix(in srgb,var(--on) 60%,transparent);outline-offset:2px}
input[type=text]{flex:1 1 180px;padding:0 12px;min-width:0}
footer{position:fixed;inset:auto 0 0;background:Canvas;border-top:1px solid var(--line);padding:10px 16px calc(10px + env(safe-area-inset-bottom))}
footer>div{max-width:720px;margin:0 auto;display:flex;flex-wrap:wrap;gap:10px;align-items:center}footer output{flex:1 1 7em;font-size:14px;opacity:.8}
textarea{width:100%;height:7em;font:inherit;box-sizing:border-box}[hidden]{display:none!important}</style>
<h1></h1><p></p><ol></ol><footer><div><label class="v" id="over" hidden><input type="checkbox"><span></span></label><label class="v" id="phone"><input type="checkbox"><span></span></label><output aria-live="polite"></output><button id="copy"></button><textarea readonly hidden></textarea></div></footer>
<script type="application/json" id="data">${JSON.stringify(page).replace(/</g, '\\u003c')}</script><script>
const D = JSON.parse(document.getElementById('data').textContent), zh = /^zh/i.test(navigator.language) || /[\\u4e00-\\u9fff]/.test(D.title + D.items.map((i) => i.name)), $ = (s, e = document) => e.querySelector(s);
const T = zh ? { t: '试听', p: '点数字播放，再选留、改或不要，想到什么写什么。听完点“复制反馈”，粘贴到对话里。', keep: '留', change: '改', drop: '不要', quick: '连放', note: '哪里不对，想要什么样', copy: '复制反馈', done: '已复制，粘贴到对话里就行', by: '手动复制下面的文字', over: '垫着音乐听', phone: '手机喇叭', join: '听接口', n: (a, b) => '已选 ' + a + ' / ' + b, take: (n) => '最后听的是第 ' + n + ' 个', say: ['留', '改', '不要'], none: '还没选' }
  : { t: 'Listen', p: 'Press a number to play it, then choose keep, change or drop, and say why in your own words. Copy the feedback at the end and paste it into the chat.', keep: 'Keep', change: 'Change', drop: 'Drop', quick: 'In turn', note: 'What is off, what you want instead', copy: 'Copy feedback', done: 'Copied: paste it into the chat', by: 'Copy the text below', over: 'Over music', phone: 'As on a phone', join: 'Hear the join', n: (a, b) => a + ' of ' + b + ' judged', take: (n) => 'last played: take ' + n, say: ['keep', 'change', 'drop'], none: 'not judged' };
document.documentElement.lang = zh ? 'zh' : 'en'; document.title = $('h1').textContent = D.title || T.t; $('h1+p').textContent = T.p; $('#copy').textContent = T.copy; $('#over span').textContent = T.over; $('#phone span').textContent = T.phone; $('#over').hidden = !D.over;
let ctx, bus, playing = [], music, lit = [];
// At 48 kHz, as the files are: resampled, a loop can click at its join. The phone switch takes the lows away as a small speaker does.
const route = () => { bus.disconnect(); let at = bus; if ($('#phone input').checked) for (const Q of [-5.35, 2.35]) { const f = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 400, Q }); at.connect(f); at = f; } at.connect(ctx.destination); };
const wake = () => { if (!ctx) { ctx = new AudioContext({ sampleRate: 48000 }); bus = ctx.createGain(); route(); } ctx.resume(); };
$('#phone input').onchange = () => { wake(); route(); };
const cache = new Map(), buffer = (url) => { if (!cache.has(url)) { const s = atob(url.slice(url.indexOf(',') + 1)), b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); cache.set(url, ctx.decodeAudioData(b.buffer)); } return cache.get(url); };
const stop = () => { for (const s of playing) { s.onended = null; try { s.stop(); } catch {} } playing = []; for (const b of lit) b.classList.remove('on'); lit = []; };
let asked = 0;
async function play(btn, urls, { loop = false, gap, tail } = {}) {
  const same = btn.classList.contains('on'), me = ++asked; stop(); if (same) return;
  wake(); btn.classList.add('on'); lit = [btn];
  const bufs = await Promise.all(urls.map(buffer)); if (me !== asked) return;
  let at = ctx.currentTime + 0.03;
  bufs.forEach((b) => { const s = ctx.createBufferSource(); s.buffer = b; s.loop = loop; s.connect(bus); s.start(at, tail ? Math.max(0, b.duration - tail) : 0); at += gap ? Math.min(gap, b.duration) : b.duration; playing.push(s); });
  let left = playing.length; for (const s of playing) s.onended = () => { if (!--left) stop(); };
}
$('#over input').onchange = async (e) => { wake(); music?.stop(); music = null; if (!e.target.checked) return; const b = await buffer(D.over); if (!e.target.checked) return; music = ctx.createBufferSource(); music.buffer = b; music.loop = true; music.connect(bus); music.start(); };
const KEY = 'sfx:' + D.title + ':' + D.items.map((i) => i.name + i.takes.map((t) => t.length)).join(), saved = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } })();
const state = D.items.map((_, i) => ({ v: null, note: '', last: null, ...saved[i] }));
const show = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {} $('output').textContent = T.n(state.filter((s) => s.v !== null).length, state.length); };
D.items.forEach((it, i) => {
  const li = document.createElement('li'), s = state[i], many = it.takes.length > 1;
  li.innerHTML = '<b></b><span><strong></strong><small></small></span><div class="p"></div><div class="j"></div>';
  $('b', li).textContent = i + 1; $('strong', li).textContent = it.name; $('small', li).textContent = it.note;
  it.takes.forEach((u, k) => { const b = document.createElement('button'); b.textContent = '▶' + (many ? ' ' + (k + 1) : ''); b.title = it.files[k]; b.setAttribute('aria-label', it.name + ' ' + (k + 1)); b.onclick = () => { s.last = k + 1; play(b, [u], { loop: it.loop }); }; $('.p', li).append(b); });
  if (many && !it.loop) { const b = document.createElement('button'); b.textContent = T.quick; b.onclick = () => play(b, [...it.takes, ...it.takes].slice(0, Math.max(6, it.takes.length)), { gap: 0.35 }); $('.p', li).append(b); }
  if (it.loop) { const b = document.createElement('button'); b.textContent = T.join; b.onclick = () => play(b, [it.takes[(s.last || 1) - 1]], { loop: true, tail: 2 }); $('.p', li).append(b); }
  ['keep', 'change', 'drop'].forEach((k, v) => { const l = document.createElement('label'); l.className = 'v'; l.innerHTML = '<input type="radio" name="v' + i + '">'; l.append(T[k]); const r = $('input', l); r.checked = s.v === v; r.onclick = () => { s.v = v; if (many) s.heard = s.last; show(); }; $('.j', li).append(l); });
  const n = document.createElement('input'); n.type = 'text'; n.placeholder = T.note; n.setAttribute('aria-label', it.name + ': ' + T.note); n.value = s.note; n.oninput = () => { s.note = n.value; show(); }; $('.j', li).append(n);
  $('ol').append(li);
});
show();
$('#copy').onclick = async () => {
  const text = D.items.map((it, i) => { const s = state[i]; return (i + 1) + ' ' + it.name + ': ' + (s.v === null ? T.none : T.say[s.v]) + (s.v !== null && s.heard ? ' (' + T.take(s.heard) + ')' : '') + (s.note ? '. ' + s.note : ''); }).join('\\n');
  const box = $('textarea'); box.value = text;
  try { await navigator.clipboard.writeText(text); $('output').textContent = T.done; box.hidden = true; } catch { box.hidden = false; box.select(); $('output').textContent = T.by; }
};
</script></html>`);
console.log(`${out}  ${items.length} sounds, ${items.reduce((a, i) => a + i.takes.length, 0)} takes`);
