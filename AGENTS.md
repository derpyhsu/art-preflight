# art-preflight

This repo checks game art before it is handed over: Spine exports, atlases, images and audio. It reads files only. A run is one input folder.

Before checking, read `skill/art-preflight/SKILL.md`, then `protocol/rules.md` and `protocol/thresholds.json`.

## Boundaries

- Never modify files in the input folder. `fix` writes to `out/<run>/fixed/` with the same relative paths; copying them back is the user's call.
- Fixes are lossless only (metadata blocks that do not change a pixel). Anything that changes content (resize, repack, mono audio, re-encode) is listed, never applied.
- A finding must match a rule in `protocol/rules.md` and come from `cli.js`. Do not hand-write findings, numbers or the report.
- Estimates (`fill-layers`, batch breaks) say they are estimates. They cannot see alpha, position or visibility that game code sets at runtime. Measured numbers need the running game; say so instead of guessing them.
- No score. These are file facts and estimates, not player experience.
- Paths in output are relative to the input root. Never write absolute paths, user names or machine names into `out/` or the report.
- Never read out what a metadata block holds (document IDs, file paths, comments). Only its kind, key and size.
- Do not guess the design resolution. Read it from the project, or ask for `--design WxH`.
- Spend few tokens: run the CLI, read the `summary` lines of `findings.json`, and link `report.html`. Do not paste whole reports into the conversation.

## Output

`node cli.js check <folder>` writes `out/<utc>-<slug>/findings.json` (per `protocol/schema.json`) and `report.html`. `node cli.js fix <folder>` also writes `fixed/`. The report is generated; do not edit it.
