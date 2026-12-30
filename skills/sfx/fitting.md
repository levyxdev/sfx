# Fitting a sound

How to change a sound to fit a moment, and how its level works. Adapted from SFX Kit's guide; it holds for the recorded sounds too, whose `adapt` is set more cautiously.

## Rate, length and loops

- **Rate:** `adapt.rate` is how far a sound can be slowed or sped up; its pitch moves with it, and so do its times (divide them by the rate). Sounds with `[1, 1]` keep their rate: the tuned ones, and a few whose pitch must stay true.
- **Fitting a length:** a sound that runs with an action, builds up to an arrival or follows a release has a `span_seconds`: the length of moment it fits at rate 1. The rate that fits a moment exactly is `span_seconds` ÷ the moment's length, within `adapt.rate` (`fits_seconds` is that range). A whoosh has no span: its `fits_seconds` are the lengths of move it suits.
- **Losing the end:** a cue's `length` does this, fade included. It suits a sound that runs with an action (`action-start`), cut where the action ends. To drop a later part of a sound, end it just before that part's time in `parts`.
- **Losing the start:** a build that ends on its sync point (`arrival`) is shortened from its quiet start; `length` would cut off the arrival itself. The mixer trims a start only when the sound would begin before the timeline does, so make a shorter file (below).
- **Loops:** backgrounds, clocks, typing, applause, static and chatter loop well; a cue's `"loop": true` finds where, keeping a clock's beat. For a file that repeats end to start, or a sound made longer: `node <skill-dir>/scripts/loop.mjs rain-gentle rain-loop.wav [--seconds 30]`.

`adapt.notes` says more for each sound.

### Making the edited file

`scripts/synth.mjs` cuts, fades and joins library sounds; the cue then takes the file's path as its `sound`. Here a two-second riser loses its first 0.8 s:

```js
import { load, save, shape } from '<skill-dir>/scripts/synth.mjs';

const riser = await load('riser-2s-soft', { from: 0.8 });
await save('riser-short.wav', shape(riser, [[0, 0], [0.02, 1]]), { lufs: -24 });
```

- Give `save` the original's `level.lufs`, so it keeps its place on the loudness scale. The file comes out mono.
- Its loudest moment meets `t`, which is right for a build. For any other sound, set the cue's `sync` to the original's `sync.at` minus what you cut from the start.
- Under speech the mixer lowers any file of yours by 3 dB and doesn't warn that it covers the voice. Where the original's `under_voiceover_db` is lower, put the difference in the cue's `gain`, and heed its `avoid_for`.
- Fade a cut start over 10 to 30 ms and a cut end over 20 to 50 ms (300 ms or more for a long tail), or it clicks.

## Tuning

The tuned sounds are in C major, so they agree with each other, and each has a `tuning`. Most use only its pentatonic notes (C, D, E, G and A: `C major pentatonic`), which also sit with music in G or F major, or in A, E or D minor; three use a B or an F as well (`C major`), and the 808-style basses sit on C.

## Levels

Gains here are relative to each file as it is (0 dB).

- **Matched levels.** Every file sits on one loudness scale (`level.lufs`, its loudest 150 ms), so the sounds are level with each other as they are, and a category's intensities differ in level on purpose: soft is quieter than hard.
- **A reference.** At 0 dB, a medium effect's loudest moment is about −20.5 LUFS: a few dB under a voiceover mixed to about −16 LUFS integrated, a common level for online video.
- **Under speech.** `under_voiceover_db` (−1 to −8 dB) is how far a sound comes down, wherever its body (`timing.onset` to `timing.body_end`) overlaps speech, for the voice to stay clear over it. It's larger for sounds that compete more with a voice.
- **Sounds that cover a voice.** A sound with an `avoid_for` entry that starts "On top of speech" masks or competes with a voice even when it's lowered: the bass-heavy sounds, stings, rings, the alarm, busy celebrations and noisy glitches.

## Layering

A sound's `pairs_with` lists categories it layers well with and how. The common ones:

- **Something landing:** a whoosh on the move (its sync point at the move's fastest point) and an impact on the frame it lands, the whoosh a step softer than the impact.
- **Something arriving and appearing:** a whoosh during the move and a pop as it lands, the pop lower than the whoosh.
- **A reveal:** a riser into the reveal, ending on a shimmer or a boom at its sync point.
