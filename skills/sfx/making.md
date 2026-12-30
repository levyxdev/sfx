# Making a sound

For a moment the library doesn't cover, or a sound that should be this project's own. What follows is what holds up in research and in listening tests; how you use it is up to you.

## Start from something real

If the thing exists in the world, start from a recording. It is the most consistent finding from people who listened: footsteps, doors, punches, creaks and thunder written from formulas mostly came across as fake, even ones that measured well, while reworked recordings passed. So, roughly in this order:

1. **A library sound, changed:** slowed down it is bigger and heavier, sped up smaller; cut, filtered or layered it becomes something else. Snow footsteps are a good crunch; a splash slowed down is thick liquid.
2. **A recording from elsewhere:** `scripts/recordings.mjs find` (6,718 CC0 ones, ready to fetch), [BigSoundBank](https://bigsoundbank.com) (CC0), [Freesound](https://freesound.org) filtered to CC0, Wikimedia Commons. Read the licence on the file's own page. `inspect.mjs <file> --events` lists the separate strikes, steps or drops in a long recording, for `load` to cut out with `from` and `to`. Or the user's phone, close to the thing in a quiet room: often the best source for something odd.
3. **A recording with code on top:** code adds what the recording lacks, such as weight, a sharper contact or wetness, and stays under it.
4. **Code alone** for what nothing in the world makes, or what is mostly air or tone: interface sounds, whooshes, risers, booms, magic, retro games, drips.

If you have to stand in for a real thing with code alone, say so when you hand it over.

## What the ear goes by

Picture the event before the waveform: what touches what, how big, how hard, and what happens next. Then:

- **Material is in how it dies away.** Wood, rubber and plastic stop almost at once; glass and free metal ring. A few clean notes ringing long are a bell, so something heavy wants a dense, short ring and a low thump with no clear pitch.
- **Size is low and long.** Bigger things sound lower, start slower and last longer.
- **Force is brightness, not only level.** A harder hit is a shorter contact, so it has more highs. Turned up, a soft hit is still a soft hit.
- **A hit has parts that land together:** the contact (a few ms), the body (what it is), the weight (a low tone falling in pitch), and the space after it. Give each its own part of the spectrum. Not every hit needs all four. Natural booms such as thunder are the exception: a falling tone under one makes it a drum.
- **Crunching and crumpling are many separate small cracks:** a few big ones, very many small ones, at random moments, thinning out. One burst of noise with a fade is a puff of air instead. A rumble is made the same way, of many low, uneven thumps; low noise alone is wind.
- **Breaking is several bounces out of step:** each piece lands and bounces on its own shrinking rhythm. One such rhythm alone is something bouncing.
- **Wet is bubbles:** short tones, higher when smaller, often sliding up a little, over a soft slippery noise. Noise alone is a hiss.
- **Movement changes the tone along with the level.** A whoosh whose filter stands still sounds like static.
- **Nature is uneven, machines are steady:** thunder, drips and gusts come in clusters with gaps between.
- **Far away is duller, with more room and less contact.**
- **Repeats need real differences:** another recording, or another seed with other timing, not the same file nudged in pitch.

## Parts to build with

[`scripts/synth.mjs`](scripts/synth.mjs) has small functions for this in plain Node, with nothing to install: `struck`, `scatter`, `bubble`, `noise`, `tone`, filters that move, `speed`, `drive`, `room`, `load` (a library id or any file), `mix` and `save` (on the library's loudness scale). Its comments say what each does. Use another tool if you know a better one for the job.

```js
import { rng, scatter, struck, high, mix, load, save } from '<skill-dir>/scripts/synth.mjs';

// Something brittle crushed: a real crunch, with sharper cracks over it. Three takes.
for (const n of [1, 2, 3]) {
  const r = rng(n);
  const cracks = scatter(0.25, r, { rate: (t) => 3500 * Math.exp(-t / 0.11), grain: (size) => struck(r, { hz: r.log(350, 3500), ring: 2.5, hard: 0.55 + 0.4 * size }) });
  await save(`crush-${n}.wav`, mix([[await load(`footstep-snow-${n}`), 0, 0], [high(cracks, 1200), 0.005, -3]]), { lufs: -22 });
}
```

In a cue, list the takes and they rotate: `{ "t": 1.2, "sound": ["crush-1.wav", "crush-2.wav", "crush-3.wav"] }`.

## Check it against the real thing

```
node <skill-dir>/scripts/inspect.mjs crush-1.wav footstep-snow-1 --png look.png
```

It measures them side by side, draws them, and names the library sounds yours is most like. Two questions to ask of it:

- **Is it most like the thing you meant?** A crunch whose nearest sound is a whoosh isn't a crunch yet, however right each part seemed.
- **What is the biggest difference from the real one?** Look at the picture, change that, and look again. There are no right values to hit, only a real sound to compare with: far spikier than the recording, a crunch needs more small cracks; with nothing under 1 kHz, it needs a body.

`sharp` is how piercing it is, to compare sounds with the same job: one that repeats, such as a click or a tick, should be among the less sharp, since sharpness is what tires people.

When code has to stand in for something real, let `fit` in `synth.mjs` search for the settings instead of guessing them. Name what can vary and some takes of the real thing, and keep a take or two out to compare with afterwards:

```js
const crunch = (v, r) => scatter(0.3, r, { rate: (t) => v.rate * Math.exp(-t / v.fade), grain: () => struck(r, { hz: r.log(v.low, v.low * 8), ring: v.ring }) });
const { v, distance, apart } = await fit(crunch, { rate: [800, 8000], fade: [0.03, 0.2], low: [120, 900], ring: [0.8, 8] }, ['footstep-snow-1', 'footstep-snow-2', 'footstep-snow-3']);
await save('crunch.wav', crunch(v, rng(7)));
```

`apart` is how far the real takes are from each other. A `distance` well over it means the sound lacks a part, and no setting will supply it. `distance` flatters, since the search aimed at those takes: judge by `inspect.mjs` against the ones you kept out. The crunch above comes out nearer a step on grass than on snow until it gets a body and some air.

All this finds mistakes; it doesn't tell good from bad. Sounds that passed every measurement, and even listening models, have been turned down by people. So let the user listen, before you build many sounds on one idea, and offer two or three different versions rather than one (`scripts/audition.mjs` puts them on a page that gives you back their notes). When a sound gets no better as you add to it, take parts away. What they say usually points somewhere:

| They say | Try first |
| --- | --- |
| Thin, no weight | A low tone falling in pitch under it; or the recording slowed down |
| Sounds like a synth, or a bell | A recording as the body; shorter rings; more, messier parts |
| Hiss, static, wind | Separate events in place of steady noise; less above 4 kHz |
| Harsh | Less at 2 to 5 kHz; a softer contact |
| Muddy | Lows from one layer only; `high` on the others |
| Too quiet beside the others | Compare `small` in `inspect.mjs`, its loudness on a phone or laptop: if only that is low, `drive` on the lows or a layer above 400 Hz; if `lufs` is low too, raise it in `save` |
| Like a machine gun | More takes |

## Where this comes from

- Thunder, rumble and uneven timing: the listening notes in [sfx-generator-skill](https://github.com/thisisvela/sfx-generator-skill/blob/main/skills/make-sound-effect/references/lessons.md).
- Recordings over formulas: listening notes in [earshot](https://github.com/Leonxlnx/earshot/blob/main/docs/VALIDATION.md) and [sfxwright](https://github.com/m4bwav/sfxwright/blob/main/skills/sfxwright/LEARNINGS.md); a [test of synthesized thunder](https://arxiv.org/abs/2204.08026).
- Material: Klatzky, Pai and Krotkov, [Perception of Material from Contact Sounds](https://www.cs.ubc.ca/labs/lci/papers/docs2000/pai-KlaPai00.pdf) (2000). Hard contacts: van den Doel, Kry and Pai, FoleyAutomatic (2001).
- Crumpling: Houle and Sethna, [Acoustic emission from crumpling paper](https://arxiv.org/abs/cond-mat/9512055) (1996). Breaking and bouncing: Warren and Verbrugge (1984).
- Sharpness: DIN 45692 (Zwicker and Fastl, Psychoacoustics), with a simplified loudness model.
- Bubbles: van den Doel, [Physically based models for liquid sounds](https://dl.acm.org/doi/10.1145/1101530.1101554) (2005).
- Layers, wording and complaints also draw on [sfx-skill](https://github.com/owoevan-dev/sfx-skill), [sfx-generator-skill](https://github.com/thisisvela/sfx-generator-skill) and [procedural-sfx](https://github.com/bianbianzhu/procedural-sfx).
