---
name: art-preflight
description: Check game art before handover - Spine JSON exports, atlases, PNG/JPEG/WebP images and audio in a folder - for metadata bloat, oversized or half-empty atlas pages, estimated full-screen fill per Spine animation, and audio decoded size; strip metadata losslessly into a separate folder. Use when the user asks to 健檢, preflight, 交件前檢查, or check an art/Spine/assets folder. Reads files only; it does not measure a running game.
---

# art-preflight

Read [AGENTS.md](../../AGENTS.md), [rules](../../protocol/rules.md) and [thresholds](../../protocol/thresholds.json) first.

## Run

1. Get the folder path from the user: any art folder: a Spine export, a handover package, or an engine project's asset folder. The rules read file formats only, not the engine. Not a build output.
2. `node cli.js check "<folder>"`. Add `--design WxH` when the user gives a design resolution; otherwise the CLI reads it from a recognized project (`lib/engines/`, currently Cocos Creator 2.x and 3.x). A 2000-image project takes 10–75 s (the first read is the slowest); `--fast` (about 20 s) skips PNG decoding, so no `soft-downscale` and no atlas transparent margins.
3. Read only `summary` from the printed `findings.json` path. Relay it in a few lines, give the report folder path (report.html plus images/, the pictures it shows; pass on the whole folder), and say which findings are estimates.
4. If `summary` says the design resolution was not found, ask the user for it and run again with `--design`. Do not guess one.
5. Offer `fix` (strips metadata and recompresses PNGs losslessly; a 2000-image project takes a few minutes). Only on a yes: `node cli.js fix "<folder>"`. Tell the user where `fixed/` is, how many files and bytes it saved, and that every written file decodes to the same pixels (or which did not and were left out). Copying the files back is the user's call; never write into the input folder.

## Decide and apply (one-click optimization)

Nothing is changed unless the user picks it. The report's "可以自動修正的項目" section lists the candidates with their ids; the user names the ids to fix. Never run apply on your own initiative or on every candidate.

When the user asks which findings to fix, or to fix them:

1. Read `findings.json`: each finding has `id`, `priority`, `outcome` (what changes, plain words first), `certainty`, `risks`, `actions` (`auto`, `unattended`, `safety`), `owner`, `where`, `related`. Do not read `report.html` for this. Count assets by `group`, not findings, and never add up numbers of `related` findings.
2. Propose a list grouped by `safety`: `lossless` (safe), `art-review` with `auto: true` (apply writes a version; an artist plays it once in Spine), and the rest (manual; name the owner). Order by `priority` (P0 first) and say the P label for each item. Say which numbers are estimates, and never add up savings listed in `overlaps`.
3. Only `unattended: true` actions are safe without a person looking; for every other `auto` action, say an artist must play the result. Only on the user's yes: `node cli.js apply "<folder>" --findings "<findings.json>" --ids <id,...>`. It writes `out/<utc>-<name>/fixed/` and `applied.json`; the input folder is never touched.
4. Relay from `applied.json`: files written, the moments to check (changes with `kind` restore, key-on, setup-off), "看不見卻還在畫" before → after, what was skipped and why (for example alpha above the invisible threshold, left to the artist). Every Spine file written was checked: the visible picture is the same at every sample and key time.
5. Copying `fixed/` back into the project is the user's call.

## Say

- Facts and where: file, numbers, how much could be saved. The artist decides what to change.
- For `fill-layers`, `alpha-hidden`, `setup-pose-hidden`, `batch-breaks` and `static-slots`, say they are estimated from the file and cannot see what game code does at runtime. Real FPS and draw calls need a measurement of the running game.
- For `soft-downscale`, say the artist should look before halving; PSNR is a hint, not a verdict.
- Never paste metadata contents, absolute paths, or the whole report into the conversation.
