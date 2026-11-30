---
name: art-preflight
description: Check game art before handover - Spine JSON exports, atlases, PNG/JPEG/WebP images and audio in a folder - for metadata bloat, oversized or half-empty atlas pages, estimated full-screen fill per Spine animation, and audio decoded size; strip metadata losslessly into a separate folder. Use when the user asks to 健檢, preflight, 交件前檢查, or check an art/Spine/assets folder. Reads files only; for measuring a running game URL use slot-page-perf.
---

# art-preflight

Read [AGENTS.md](../../AGENTS.md), [rules](../../protocol/rules.md) and [thresholds](../../protocol/thresholds.json) first.

## Run

1. Get the folder path from the user: any art folder: a Spine export, a handover package, or an engine project's asset folder. The rules read file formats only, not the engine. Not a build output.
2. `node cli.js check "<folder>"`. Add `--design WxH` when the user gives a design resolution; otherwise the CLI reads it from a recognized project (`lib/engines/`, currently Cocos Creator 2.x and 3.x). A 2000-image project takes 25–40 s; `--fast` (about 20 s) skips PNG decoding, so no `soft-downscale` and no atlas transparent margins.
3. Read only `summary` from the printed `findings.json` path. Relay it in a few lines, give the `report.html` path, and say which findings are estimates.
4. If `summary` says the design resolution was not found, ask the user for it and run again with `--design`. Do not guess one.
5. Offer `fix` (strips metadata and recompresses PNGs losslessly; a 2000-image project takes a few minutes). Only on a yes: `node cli.js fix "<folder>"`. Tell the user where `fixed/` is, how many files and bytes it saved, and that every written file decodes to the same pixels (or which did not and were left out). Copying the files back is the user's call; never write into the input folder.

## Say

- Facts and where: file, numbers, how much could be saved. The artist decides what to change.
- For `fill-layers`, `alpha-hidden`, `setup-pose-hidden`, `batch-breaks` and `static-slots`, say they are estimated from the file and cannot see what game code does at runtime. For real FPS and draw calls, point to slot-page-perf.
- For `soft-downscale`, say the artist should look before halving; PSNR is a hint, not a verdict.
- Never paste metadata contents, absolute paths, or the whole report into the conversation.
