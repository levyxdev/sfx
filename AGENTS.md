# sfx

A CC0 sound-effect library and the agent skill that uses it. The skill (`skills/sfx/`) is what users install; the WAVs stay in this repo and the skill's mixer fetches them from GitHub by path and `sha256`.

## Layout

- `sounds/<category>/<id>.wav`: every sound. SFX Kit's categories hold its files as released; the categories in `tools/recorded.json` are built from `sources/`.
- `sources/`: originals as downloaded. `sources/sfx-kit/` holds SFX Kit's data and docs (its WAVs are in `sounds/`); the other folders are recordings, with any licence file that came with them.
- `tools/recorded.json`: the recordings' sources, categories and groups (files, id, description, uses, level target, sync kind).
- `tools/build.mjs`: converts the recordings to 48 kHz, 24-bit WAV at their group's level under the −3 dBTP ceiling, measures them, and writes `skills/sfx/sounds.json`, `skills/sfx/catalogue.md` and `skills/sfx/prints.json` (each sound in the form `ear.mjs` compares) from SFX Kit's data plus the recordings. `tools/measure.mjs` measures the way SFX Kit does (it matches the kit's own `lufs` and `true_peak_dbtp`), with the code in `skills/sfx/scripts/audio.mjs`.
- `skills/sfx/`: the skill. `SKILL.md`, `moments.md`, `fitting.md` and `making.md` are written by hand; `sounds.json`, `catalogue.md` and `prints.json` are built; `sounds.schema.json` is SFX Kit's schema plus `origin` and `source`. Each script in `scripts/` says what it does in its first lines; they run on Node and ffmpeg alone, so a user has nothing to install.
- `making.md` says what makes a sound convincing and leaves the how to the agent. Add to it only what research or a listener has confirmed, not recipes or settings.

## Adding a sound

1. Only CC0 or public-domain sources. Put the original in `sources/<source>/` and, for a new source, add it to `sources` in `tools/recorded.json` with its `origin`. A Freesound file goes in `sources/freesound/<number>.wav`, with its title, author and page under `files` there, after checking the licence on that page: `skills/sfx/scripts/recordings.mjs` finds and fetches CC0 ones, but a few of their pages now say otherwise. Leave out a clip whose author doesn't say where it comes from.
2. Add a group to `tools/recorded.json`: its files (or `cuts` for clips from a long file), an id, the category, what it is and when to use it, `target_lufs` beside similar sounds in the kit (a light hit −25, medium −22, heavy −19; a medium whoosh −20.5; clicks −27), and its `sync` kind when it isn't `instant`. Cuts fade in over 50 ms, which dulls a hit: give hits a `fade` such as `[0.01, 0.06]` (in and out, seconds) and start the cut 15 ms before the sound; `inspect.mjs <file> --events` lists where they are. A background is a steady 8 to 14 s, tagged `background`, `sync` `action-start`, with `target_average` −36 instead of `target_lufs`. A sound that leads in to its moment (thunder before the crack) says where that is with `at`. If a take comes out quieter than its group because of the ceiling, lower the group's `target_lufs` so they match. The build names new takes that are the same recording twice, and stereo ones whose sides cancel out.
3. `node tools/build.mjs`, then add a row to `skills/sfx/moments.md` when it serves a moment the table lacks, and update the counts in `README.md` and the total in the GitHub repo's description (ask the user first), the only hand-written places that have them.

Ids are stable: installed skills fetch WAVs by path and check their `sha256`, so a changed file breaks every install until it updates. Add a new id rather than changing a released file. `build.mjs` enforces this: it re-measures released recordings without re-encoding them, gives a new take the next unused number in its group, and stops if a released id would disappear or a released file no longer matches its `sha256`.

## Checking

- `node tools/build.mjs` prints each group's count and the total. Validate the data with `uvx --from check-jsonschema check-jsonschema --schemafile skills/sfx/sounds.schema.json skills/sfx/sounds.json`.
- Mix a cue list that uses the changed sounds with `skills/sfx/scripts/mix.mjs` and read the report. Nobody here can hear: give the user the file to listen to.
- After a change to `synth.mjs`, make a sound with it and compare it with a library recording in `inspect.mjs`. After a change to `print()` in `ear.mjs`, delete `skills/sfx/prints.json` and build.
- The installed path, once pushed (new WAVs aren't on GitHub before that): copy `skills/sfx/` somewhere outside the repo, unset `SFX_HOME`, set `XDG_CACHE_HOME` to an empty folder, and mix once, so the WAVs come from GitHub.

## Committing is releasing

Commit means commit and push: every commit goes to `main` and is pushed right away, because installs fetch WAVs from there. It is done when `git status -sb` shows `main` level with `origin/main`. Users update with `npx skills update sfx`.
