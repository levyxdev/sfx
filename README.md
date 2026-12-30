# sfx

704 sound effects for videos, animations and interfaces, free for any use ([CC0](LICENSE)), each with the data to choose it, place it on the frame and mix it. Made to be used by AI agents as much as by people.

| Origin | Sounds | What they're like | From |
| --- | --: | --- | --- |
| Synthesized | 320 | Clean and consistent: whooshes, pops, risers, booms, UI, typing, writing, notifications, data, stings | [SFX Kit](https://github.com/wyzowl/sfx-kit) by Wyzowl |
| Recorded | 284 | Natural texture: footsteps on eight surfaces, rain, wind, fire, waves and birds to loop under a scene, thunder, explosions, gunshots, swords, cars, dogs and cats, hits on metal, glass, wood and more, glass shattering, chips, nuts and vegetables crushed and snapped, squelches and splats, dice, chips and keys, punches, air whooshes, crowd chatter, a lion | [Kenney Impact Sounds](https://kenney.nl/assets/impact-sounds), [Kenney Casino Audio](https://kenney.nl/assets/casino-audio), [BigSoundBank](https://bigsoundbank.com), [Freesound](https://freesound.org) (CC0 files only), [Keyboard Soundpack #1](https://opengameart.org/content/keyboard-soundpack-1-typing-and-single-keystrokes), [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Lion_raring-sound1TamilNadu178.ogg) |
| Designed | 100 | Playful game UI: clicks, toggles, confirmations, errors, sweeps | [Kenney Interface Sounds](https://kenney.nl/assets/interface-sounds) |

Every sound is a 48 kHz, 24-bit WAV, on one loudness scale (the loudest 150 ms, K-weighted) with true peaks at or under −3 dBTP, so they sit level with each other as they are. Every sound's record in [`sounds.json`](skills/sfx/sounds.json) says what it is, when to use it and when not to, its **sync point** (the part of it that should meet the moment on screen), its timing, level, how far it comes down under a voiceover, and how far it can be sped up or slowed down.

## For agents

Install the skill:

```
npx skills add levyxdev/sfx
```

It holds the data, a [catalogue](skills/sfx/catalogue.md) with one line per sound, a mixer, and [a guide and tools for making a sound](skills/sfx/making.md) the library lacks. Write a cue list (`{t, sound}`, where `t` is the moment the sound should meet), and the mixer places every sound by its sync point, fetches the WAVs it needs from this repo, mixes them onto music or a voiceover, and reports each cue's level against what's under it, so the mix can be checked without hearing it. It also loops a background without a seam and can drop the music just before a big hit:

```
node .agents/skills/sfx/scripts/mix.mjs cues.json out.m4a --music song.mp3
```

To make a sound, build it on a recording or in code with `scripts/synth.mjs` (plain Node, nothing to install), then compare it with real ones in numbers and a picture, see which library sounds it is most like, and let `fit` search for the settings that bring it nearest to a recording:

```
node .agents/skills/sfx/scripts/inspect.mjs mine.wav footstep-snow-1 --png look.png
```

When the library lacks a sound, `recordings.mjs` searches 6,718 more CC0 recordings and fetches the ones you choose. `audition.mjs` makes a page for a person to listen, judge and send notes back, `loop.mjs` makes seamless loops, and `export.mjs` copies sounds out for a game or an app.

[`SKILL.md`](skills/sfx/SKILL.md) has the whole process.

## For people

Browse [`sounds/`](sounds) by category, or search the [catalogue](skills/sfx/catalogue.md) for a word.

## Credits and licence

All sounds and data are [CC0 1.0](LICENSE): use them for anything, commercial or not, with no need to credit. The sources are CC0 or public domain too; credit is welcome but never required: SFX Kit by Wyzowl, Kenney (kenney.nl), BigSoundBank, the Freesound authors named in each record's `source`, unicae_games, Wikimedia Commons. The wider search uses the CC0 part of [FSD50K](https://doi.org/10.5281/zenodo.4060432) (titles and labels CC BY 4.0) as screened and hosted by [sfx-skill](https://github.com/owoevan-dev/sfx-skill).

The recordings were converted to the kit's format and levels; each record's `source` names its original file. Their descriptions come from the original files' names rather than from listening, so they may be off: corrections are welcome.
