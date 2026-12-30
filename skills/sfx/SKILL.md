---
name: sfx
description: Sound effects from a CC0 library (synthesized, recorded and game-UI), placed on the frame and mixed onto music or a voiceover, with a report to check the mix without hearing it, and tools to find or make a sound the library lacks. Use when adding sound effects, ambience, foley or UI sounds to a video, animation, game or demo, or when making or improving a sound effect.
---

# sfx

A library of sound effects that are free for any use ([CC0](https://github.com/levyxdev/sfx/blob/main/LICENSE)): SFX Kit's code-synthesized sounds, and recordings, all as 48 kHz WAVs on one loudness scale. The WAVs live in the [repo](https://github.com/levyxdev/sfx), and `scripts/mix.mjs` fetches the ones a mix uses.

When the job is a sound itself, to make or improve one, go straight to [making.md](making.md).

## 1. Choose

Start from the picture: list every moment that should make a sound, with its time and what happens. Then pick a sound for each:

- [moments.md](moments.md) maps common on-screen moments to sounds.
- [catalogue.md](catalogue.md) has every sound in one line: grep it for a word, or read a category whole.
- `sounds.json` has each sound's full record: when to use and avoid it, its timing, rates and level. It is over a megabyte, so print only the records of the sounds you are choosing between:

  ```
  node -p 'JSON.stringify(require("<absolute skill-dir>/sounds.json").sounds.filter((s) => ["riser-2s-soft", "riser-2s-strong"].includes(s.id)), null, 1)'
  ```

- A sound's `origin` sets its character. **synthesized** (SFX Kit) is clean and consistent; **recorded** has natural texture; **designed** (Kenney's game UI) is playful and game-like. Keep one character through a video, and mix origins only on purpose.

When nothing fits, search 6,718 more CC0 recordings in plain English words (each a few hundred KB, fetched one at a time), or read [making.md](making.md) to change a sound that is close or make your own:

```
node <skill-dir>/scripts/recordings.mjs find glass bottle
node <skill-dir>/scripts/recordings.mjs get my-sounds 273647
```

For a game, an app or a page that plays the sounds itself, copy them out with [`scripts/export.mjs`](scripts/export.mjs) instead of mixing; it lists each sound's takes and sync points for the code, and makes the backgrounds seamless loops.

A moment repeats (a list, footsteps, several pops): name it with a pattern such as `footstep-wood-*` or a list of ids, and the takes rotate so the repeats don't sound mechanical. For a sound that should stay monotonous on purpose (an alarm), name one id.

## 2. Place

Write the cue list, `cues.json`:

```json
{ "duration": 12.5, "cues": [
  { "t": 0.80, "sound": "whoosh-medium-soft" },
  { "t": 1.30, "sound": "impact-light-firm", "gain": -2 },
  { "t": 3.30, "sound": "data-countup-medium", "rate": 1.1, "length": 1.1 }
] }
```

`t` is the moment on the timeline the sound should meet. The mixer starts each sound at `t − sync.at`, so its sync point lands on `t`: write the moment itself, even where a record's `sync.how` gives the subtraction. What that moment is depends on the sound's `sync.meets`:

| `sync.meets` | Put `t` on |
| --- | --- |
| `instant` | the frame it happens: a hit, a press, something appearing or landing |
| `action-start` | the first frame of the action the sound runs with (typing, writing, a count-up, a crowd talking) |
| `move-peak` | the move's fastest point: the middle of an ease-in-out, a quarter in for an ease-out |
| `arrival` | what a build leads to: the reveal, the cut, the landing |
| `release` | the frame something is let go or sent off |

- `gain` is dB on top of the sound's own level; `rate` speeds it up or slows it down, pitch with it, within its `adapt.rate`; `length` keeps that many seconds of it on the timeline, from its start, and fades the end.
- A background (`ambience`, a crowd, a clock) takes `"loop": true`: its steady part repeats without a seam for `length` seconds, or to the end. `fade` is how long the end fades, or `[in, out]`: `{ "t": 0, "sound": "rain-gentle", "loop": true, "fade": [1, 2] }`. Where the scene changes, overlap the old and the new background by their fades.
- `drop` cuts the music for that many seconds just before `t`, so the biggest hit of a video lands harder: 0.15 to 0.5, once or twice in a video. A riser into that hit ends where the silence starts, at `t − drop`.
- A sound that runs with an action (`fits_seconds` in its data) fits a moment exactly at `rate = span_seconds ÷ the moment's length`. Read [fitting.md](fitting.md) before trimming a build, layering several on one moment, or matching the music's key.
- Keep cues of the same kind (two hits, two whooshes) at least 0.15 s apart; closer, they blur into one. Sounds layered on one moment (a boom on a riser's end, a shimmer on a whoosh's sync point) share its `t`; a whoosh into a hit overlaps on purpose.
- `sound` can also be the path of your own audio file, relative to the cue list; its loudest moment (of the part `length` keeps) meets `t`, or the second you give as `sync`.
- When the video's picture is code, keep its cue list beside the animation's timeline, from the same constants, so a change to one moves both.

## 3. Mix

```
node <skill-dir>/scripts/mix.mjs cues.json out.m4a [--music song.mp3] [--voice voiceover.wav] [--from s] [--to s] [--sfx-gain dB] [--music-gain dB] [--voice-gain dB]
```

It writes the mixed track (`.m4a`, or `.wav` for 24-bit), and `out.m4a.report.json`. Merge the track into the silent video with ffmpeg. `--from`/`--to` cut a window from the music and the cue list, and the report's times then count from `--from`; `duration` in the cue file sets the length when there's no music.

Levels to start from:

- **Voiceover-led:** the defaults. Every sound comes down by its `under_voiceover_db` where its body overlaps speech in `--voice`.
- **Music-led** (no voice, loud mastered music): `--sfx-gain 8 --music-gain -4`, then adjust per cue.

The WAVs come from a clone of the repo when one is found (`SFX_HOME`, or the repo the script sits in), else from `~/.cache/sfx/`, else from GitHub, checked against their `sha256`.

## 4. Check

You can't hear the mix, so judge it by the report: fix what it flags and mix again, until every flag left is one you chose and can explain. Each cue line has its **margin**: the cue's peak over the mean of the music and voice in the 0.4 s from its moment. A looped background's is its average over theirs, usually below 0, and nothing flags it: it should lie under the rest.

- `buried` (under 8 dB over music): raise its `gain`, or pick a harder variant.
- `harsh` (over 20 dB over music): lower it, or pick a softer variant.
- `under voice`: already lowered for speech. `competes with the voice even lowered`: move it off the speech or choose another sound.
- `they blur into one`: two cues of the same kind under 0.15 s apart; move one of the two, or drop it. Layers on one moment share a `t` and aren't flagged.
- `nothing under it`: the music is shorter than the video; extend the music first.
- `MISSING`: no sound matches that id or pattern; fix the name from the catalogue.
- `left out "x"`: that entry of a list matches no sound or file; the rest still take turns. Fix the name or path.
- `its length ends it N s before its moment`: the trim cuts the sound off before its sync point; use a longer `length`, or for a build, shorten its start instead ([fitting.md](fitting.md)).
- `loops with a seam`, `plays once`: the sound has no steady stretch to repeat; choose another.
- `the limiter takes N dB off`: the moment is already as loud as the mix can go. Lower the music (`--music-gain`) rather than raising the hit.
- `LEFT OUT`: the cue comes after the end; fix its `t` or the `duration`.
- `takes turns through N sets`: the pattern matches more than one weight or intensity; name one, such as `hit-wood-medium-*`.
- `loud` and `small`: the cue's loudest 150 ms in LUFS, as it plays (cut, sped up, with its gain), and the same on a phone or laptop speaker. Moments of the same weight should sit within a few dB of each other in `small` too; even them out with `gain`.
- `mostly bass`: on a phone or laptop it nearly disappears. Raising it only booms elsewhere: layer something brighter on it, or choose another sound.
- The whole mix: true peak under −1 dBFS, and over music or a voiceover, loudness between −14 and −16 LUFS. Effects on their own measure far lower, which is right. When they are a video's whole soundtrack, raise them together with `--sfx-gain` until the true peak nears −1, which keeps their balance.

The thresholds were set by ear on music-led short videos (a clear mix sat at 10–15 dB). A report that passes means the numbers are right; give the person the file to listen to, and leave the judgment of how it sounds to them. To let them compare single sounds or versions, make a page where they play each (backgrounds go round, so the join can be heard), mark it keep, change or drop, and copy their notes back to you:

```
node <skill-dir>/scripts/audition.mjs listen.html 'hit-wood-medium-*' mine-1.wav mine-2.wav --over song.mp3
```

A CC0 or public-domain recording that filled a gap is worth having in the library for every project after this one: suggest it to the user (the repo's `AGENTS.md` says how to add it).
