# sfx

A CC0 sound-effect library and the agent skill that uses it. The skill (`skills/sfx/`) is what users install; the WAVs stay in this repo and the skill's mixer fetches them from GitHub by path and `sha256`.

## Layout

- `sounds/<category>/<id>.wav`: every sound. SFX Kit's categories hold its files as released; the recorded categories (`footsteps`, `material-hits`, `game-ui`, `air-whooshes`, `crowds`, `animals`, `crunches-and-snaps`, `glass-breaking`, `wet-and-soft`, `table-objects`) are built from `sources/`.
- `sources/`: originals as downloaded. `sources/sfx-kit/` holds SFX Kit's data and docs (its WAVs are in `sounds/`); the other folders are recordings, with any licence file that came with them.
- `tools/recorded.json`: the recordings' sources, categories and groups (files, id, description, uses, level target, sync kind).
- `tools/build.mjs`: converts the recordings to 48 kHz, 24-bit WAV at their group's level under the −3 dBTP ceiling, measures them, and writes `skills/sfx/sounds.json`, `skills/sfx/catalogue.md` and `skills/sfx/prints.json` (each sound in the form `ear.mjs` compares; delete it before building after a change to `print()`) from SFX Kit's data plus the recordings. `tools/measure.mjs` measures the way SFX Kit does (it matches the kit's own `lufs` and `true_peak_dbtp`), with the code in `skills/sfx/scripts/audio.mjs`.
- `skills/sfx/`: the skill. `SKILL.md`, `moments.md`, `fitting.md` and `making.md` are written by hand; `sounds.json`, `catalogue.md` and `prints.json` are built; `sounds.schema.json` is SFX Kit's schema plus `origin` and `source`. In `scripts/`: `mix.mjs` mixes a cue list, `synth.mjs` has parts for making a sound, `inspect.mjs` compares sounds in numbers and a picture, `ear.mjs` says how alike two sounds are and how sharp one is, and `audio.mjs` is what they share. Nothing to install but Node and ffmpeg.
- `making.md` says what makes a sound convincing and leaves the how to the agent. Add to it only what research or a listener has confirmed, not recipes or settings.

## Adding a sound

1. Only CC0 or public-domain sources. Put the original in `sources/<source>/` and, for a new source, add it to `sources` in `tools/recorded.json` with its `origin`. A Freesound file goes in `sources/freesound/<number>.wav`, with its title, author and page under `files` there, after checking the licence on that page.
2. Add a group to `tools/recorded.json`: its files (or `cuts` for clips from a long file), an id, the category, what it is and when to use it, `target_lufs` beside similar sounds in the kit (a light hit −25, medium −22, heavy −19; a medium whoosh −20.5; clicks −27), and its `sync` kind when it isn't `instant`. Cuts fade in over 50 ms, which dulls a hit: give hits a `fade` such as `[0.01, 0.06]` (in and out, seconds) and start the cut 15 ms before the sound. If a take comes out quieter than its group because of the ceiling, lower the group's `target_lufs` so they match.
3. `node tools/build.mjs`, then add a row to `skills/sfx/moments.md` when it serves a moment the table lacks, and update the counts in `README.md` and the skill's description.

Ids are stable: installed skills fetch WAVs by path and check their `sha256`, so a changed file breaks every install until it updates. Add a new id rather than changing a released file. `build.mjs` enforces this: it re-measures released recordings without re-encoding them, gives a new take the next unused number in its group, and stops if a released id would disappear or a released file no longer matches its `sha256`.

## Checking

- `node tools/build.mjs` prints each group's count and the total. Validate the data with `uvx --from check-jsonschema check-jsonschema --schemafile skills/sfx/sounds.schema.json skills/sfx/sounds.json`.
- Mix a cue list that uses the changed sounds with `skills/sfx/scripts/mix.mjs` and read the report. After a change to `synth.mjs`, make a sound with it and compare it with a library recording in `inspect.mjs`. Nobody here can hear: give the user the file to listen to.
- The installed path: copy `skills/sfx/` somewhere outside the repo, unset `SFX_HOME`, clear `~/.cache/sfx/`, and mix once, so the WAVs come from GitHub.

## Committing is releasing

Commit means commit and push: every commit goes to `main` and is pushed right away, because installs fetch WAVs from there. It is done when `git status -sb` shows `main` level with `origin/main`. Users update with `npx skills update sfx`.
