// Spine rules: fill-layers, setup-pose-hidden, alpha-hidden, static-slots, batch-breaks, heavy-skeleton.
// All estimates from the JSON (see protocol/rules.md). Each finding carries structured fields
// (where, outcome, risks, actions) that lib/catalog.js turns into words.
"use strict";
var path = require("path");
var { analyze, windowsOf, spanSec, mergeableSlots, drawOrders, drawableSlots, clipEnds, alphaKeys, lowIntervals, animDuration } = require("./spine");
var { eachInTri } = require("./raster");

var r1 = function (x) { return Math.round(x * 10) / 10; };
var r2 = function (x) { return Math.round(x * 100) / 100; };
var BLEND = { normal: "一般", additive: "加色", screen: "濾色", multiply: "色彩增值" };

// The skeleton's atlas: same folder, same base name, else the only atlas in that folder (byName
// false: a guess).
function atlasFor(rel, atlases) {
  var dir = path.posix.dirname(rel), base = path.posix.basename(rel, ".json");
  var here = atlases.filter(function (a) { return a.format === "spine" && path.posix.dirname(a.rel) === dir; });
  var named = here.find(function (a) { return path.posix.basename(a.rel).replace(/\.atlas(\.txt)?$/i, "") === base; });
  return { atlas: named || (here.length === 1 ? here[0] : null), byName: !!named };
}

// Attachments the runtime looks up in the atlas (region, mesh, linked mesh), by skin. A sequence
// (4.1) names one region per frame and is left out.
function regionAttachments(json) {
  var out = [];
  var visit = function (skin, map) {
    Object.keys(map || {}).forEach(function (slot) {
      Object.keys(map[slot] || {}).forEach(function (key) {
        var att = map[slot][key] || {}, type = att.type || "region";
        if ((type === "region" || type === "mesh" || type === "linkedmesh") && !att.sequence) out.push({ skin: skin, slot: slot, attachment: key, region: att.path || att.name || key, type: type, w: att.width, h: att.height });
      });
    });
  };
  if (Array.isArray(json.skins)) json.skins.forEach(function (s) { visit(s.name, s.attachments); });
  else Object.keys(json.skins || {}).forEach(function (k) { visit(k, json.skins[k]); });
  return out;
}

// ctx: { rel, json, design, T, atlases: [{ rel, pages }], placement }
// placement (from the engine adapter, may be null): { scale, sx, sy, file, node, uses,
//   clip: { rect: { x0, y0, x1, y1 } in skeleton units, w, h on screen, node, file } }.
// Only a scale other than 1 or a mask changes the areas.
function spineRules(ctx) {
  var T = ctx.T, design = ctx.design, rel = ctx.rel;
  var place = ctx.placement && (Math.abs(ctx.placement.scale - 1) > 0.01 || ctx.placement.clip) ? ctx.placement : null;
  var designArea = design ? design.w * design.h : null;
  var size = function (px) { return designArea ? r2(px / designArea) + " 層" : Math.round(px / 1000) / 10 + " 萬像素"; };
  var layersOf = function (px) { return designArea ? r2(px / designArea) : null; };
  // Pieces under half a percent of the screen are noise in a list.
  var minPiece = designArea ? designArea * 0.005 : T.atlasUsage.minRegionPx;

  var base = path.posix.basename(rel, ".json");
  var pair = atlasFor(rel, ctx.atlases), atlas = pair.atlas;
  var regionPage = null, regionByName = null, pageOfRegion = {};
  if (atlas) {
    regionPage = {}; regionByName = {};
    atlas.pages.forEach(function (p) { p.regions.forEach(function (r) { regionPage[r.name] = p.file; regionByName[r.name] = r; pageOfRegion[r.name] = p; }); });
  }
  // The original pixels of a region, for the report: its atlas page and the packed rectangle.
  var imageRef = function (name, label, blend) {
    var r = regionByName && regionByName[name], p = pageOfRegion[name];
    if (!r || !p) return null;
    var file = path.posix.join(path.posix.dirname(atlas.rel), p.file), d = ctx.dims && ctx.dims[file];
    var W = p.w || (d && d.w), H = p.h || (d && d.h);
    if (!W || !H) return null;
    // The PNG must be the page the .atlas describes; a stale .atlas would crop the wrong pixels.
    if (d && d.w && d.h && (d.w !== W || d.h !== H)) return null;
    return { file: file, w: W, h: H, crop: { x: r.x, y: r.y, w: r.rotate ? r.h : r.w, h: r.rotate ? r.w : r.h, rotate: !!r.rotate }, label: label || name, blend: blend && blend !== "normal" ? blend : undefined };
  };
  var imageRefs = function (list) {
    var seen = {};
    return list.filter(function (x) { if (!x || !x.name || seen[x.name]) return false; seen[x.name] = 1; return true; })
      .map(function (x) { return imageRef(x.name, x.label, x.blend); }).filter(Boolean).slice(0, 3);
  };
  var clipBreaks = !!(T.runtime && T.runtime.clippingBreaksBatch);
  // Frames for the report: the skeleton's own fps when exported with it, else Spine's default 30.
  var fps = (ctx.json.skeleton && ctx.json.skeleton.fps) || null;

  var zeroSkipped = !!(ctx.zeroAlpha && ctx.zeroAlpha.drawn === false);
  var res = analyze(ctx.json, {
    sampleSec: T.fillLayers.sampleSec,
    alphaVisible: T.fillLayers.alphaVisible,
    alphaHide: T.alphaHidden.maxAlpha,
    designArea: designArea,
    areaScale: place ? place.scale : 1,
    clipRect: place && place.clip ? place.clip.rect : null,
    overLayers: designArea ? T.fillLayers.list : null,
    highLayers: designArea ? T.fillLayers.high : null,
    pageOf: regionPage ? function (name) { return regionPage[name]; } : null,
    regionOf: regionByName ? function (name) { return regionByName[name]; } : null,
    clipBreaks: clipBreaks,
    // The project skips alpha-0 attachments for this skeleton (ctx.zeroAlpha from the adapter).
    zeroSkipped: zeroSkipped
  });
  var out = [];
  var where = function (extra) { return Object.assign({ file: rel, skeleton: base, atlas: atlas ? atlas.rel : null }, extra); };

  // missing-region: an attachment whose picture is not in the atlas. The runtime stops loading the
  // skeleton there. When the atlas was only guessed (the one atlas in the folder) and most names are
  // missing, it is the wrong atlas, not missing pictures: nothing is listed.
  if (atlas) {
    var needs = regionAttachments(ctx.json), seenR = {};
    var missing = needs.filter(function (x) { if (regionByName[x.region] || seenR[x.region]) return false; seenR[x.region] = 1; return true; });
    var names = needs.map(function (x) { return x.region; }).filter(function (v, i, a) { return a.indexOf(v) === i; });
    if (missing.length && (pair.byName || missing.length * 2 < names.length)) {
      out.push({
        rule: "missing-region", level: "high", file: rel, owner: "art",
        title: missing.length + " 個附件在 " + path.posix.basename(atlas.rel) + " 裡找不到圖，骨架載入時會報錯",
        detail: missing.slice(0, 6).map(function (x) { return x.slot + " 的 " + x.attachment + (x.region !== x.attachment ? "（找 " + x.region + "）" : ""); }).join("、") + (missing.length > 6 ? " 等" : "") + "。",
        where: where({ slots: missing.map(function (x) { return x.slot; }).filter(function (v, i, a) { return a.indexOf(v) === i; }) }),
        outcome: { kind: "glitch", text: "目標：每個附件都在圖集裡找得到圖" },
        certainty: "exact", risks: [],
        actions: [{ action: "reexport-atlas", auto: false, safety: "art-review" }],
        numbers: { missing: missing.slice(0, 30), count: missing.length, regions: names.length, atlas: atlas.rel }
      });
    }
  }

  // mesh-stripped: a mesh on a picture packed with its transparent edges stripped. The mesh's UVs
  // are from the whole picture; a 3.x runtime maps them onto the packed rectangle without the
  // offsets, so the picture is stretched and moved by what was stripped. 4.0 runtimes put it back.
  var major = parseInt(String((ctx.json.skeleton || {}).spine || ""), 10);
  if (atlas && major && major < 4) {
    var seenMs = {};
    var cut = regionAttachments(ctx.json).filter(function (x) {
      if (x.type === "region" || seenMs[x.slot + "|" + x.attachment]) return false;
      seenMs[x.slot + "|" + x.attachment] = 1;
      var r = regionByName[x.region];
      return r && r.ow && r.oh && (r.ow > r.w || r.oh > r.h);
    }).map(function (x) {
      var r = regionByName[x.region];
      return { slot: x.slot, attachment: x.attachment, region: x.region, w: r.w, h: r.h, ow: r.ow, oh: r.oh, share: r2(Math.max(1 - r.w / r.ow, 1 - r.h / r.oh)) };
    }).sort(function (p, q) { return q.share - p.share; });
    if (cut.length) {
      var maxShare = cut[0].share;
      out.push({
        rule: "mesh-stripped", level: maxShare >= 0.05 ? "high" : "note", file: rel, estimate: true, owner: "art",
        title: cut.length + " 個 mesh 附件的圖打包時裁過透明邊，Spine " + major + ".x 的執行程式不會還原，圖可能被拉伸、偏移",
        detail: cut.slice(0, 6).map(function (c) { return c.slot + (c.attachment !== c.slot ? " 的 " + c.attachment : "") + "（圖 " + c.region + "，原 " + c.ow + "×" + c.oh + " → 裁成 " + c.w + "×" + c.h + "，差 " + Math.round(c.share * 100) + "%）"; }).join("、") + (cut.length > 6 ? " 等" : "") + "。",
        where: where({ slots: cut.map(function (c) { return c.slot; }).filter(function (v, i, a) { return a.indexOf(v) === i; }) }),
        images: imageRefs(cut.map(function (c) { return { name: c.region }; })),
        outcome: { kind: "glitch", text: "目標：mesh 用的圖不裁透明邊，遊戲裡的樣子跟 Spine 編輯器一樣" },
        certainty: "estimate", risks: [],
        actions: [{ action: "unstrip-mesh-images", auto: false, safety: "art-review" }],
        numbers: { items: cut.slice(0, 60), count: cut.length, maxShare: maxShare, runtimeMajor: major, atlas: atlas.rel }
      });
    }
  }

  // fill-layers
  if (designArea) {
    var ranked = res.anims.slice().sort(function (x, y) { return y.peak - x.peak; });
    var top = ranked[0];
    var useSetup = !top || res.setup.layers > top.peak;
    var peak = useSetup ? res.setup.layers : top.peak;
    if (peak >= T.fillLayers.list) {
      var vis = useSetup ? res.setup.vis : top.vis;
      var bySlot = {};
      vis.forEach(function (x) {
        var rg = regionByName && regionByName[x.region];
        var e = bySlot[x.slot] || (bySlot[x.slot] = { slot: x.slot, attachment: x.attachment, image: x.region, blend: x.blend, layers: 0, w: Math.round(x.w), h: Math.round(x.h), texW: rg ? rg.w : null, texH: rg ? rg.h : null, raw: 0, tex: x.tex });
        e.layers += x.area / designArea;
        e.raw += x.raw;
      });
      // How much bigger than its texture a piece is drawn: sqrt(drawn area / texture pixels), from
      // the uncapped area (without the atlas, against the size in the JSON). screens: the piece's
      // own area in screens before the one-screen cap.
      var slots = Object.keys(bySlot).map(function (k) {
        var e = bySlot[k];
        var px = e.tex || (e.w * e.h);
        e.scale = px ? r1(Math.sqrt(e.raw / px)) : null;
        e.screens = r1(e.raw / designArea);
        e.layers = r2(e.layers);
        delete e.raw; delete e.tex;
        return e;
      }).sort(function (x, y) { return y.layers - x.layers; }).slice(0, T.fillLayers.topSlots);
      // The same picture used by many pieces is one fix: grouped by image.
      var byImg = {};
      vis.forEach(function (x) {
        var rg = regionByName && regionByName[x.region];
        var e = byImg[x.region] || (byImg[x.region] = { image: x.region, blend: x.blend, pieces: 0, layers: 0, texW: rg ? rg.w : null, texH: rg ? rg.h : null, scaleMin: null, scaleMax: null, overScreen: 0, screensMax: 0 });
        var px = x.tex || (x.w * x.h);
        var sc = px ? Math.sqrt(x.raw / px) : null;
        e.pieces += 1; e.layers += x.area / designArea;
        if (sc != null) { e.scaleMin = e.scaleMin == null ? sc : Math.min(e.scaleMin, sc); e.scaleMax = e.scaleMax == null ? sc : Math.max(e.scaleMax, sc); }
        if (x.raw > designArea) e.overScreen += 1;
        e.screensMax = Math.max(e.screensMax, x.raw / designArea);
      });
      var byImage = Object.keys(byImg).map(function (k) { var e = byImg[k]; e.layers = r2(e.layers); e.scaleMin = e.scaleMin == null ? null : r1(e.scaleMin); e.scaleMax = e.scaleMax == null ? null : r1(e.scaleMax); e.screensMax = r1(e.screensMax); return e; })
        .sort(function (x, y) { return y.layers - x.layers; }).slice(0, 10);
      var tiny = function (x) { return x.tex && x.tex <= 256; };
      var fullPieces = vis.filter(function (x) { return x.raw > designArea && !tiny(x); }).length;
      // Pieces bigger than the screen in the peak animation, with the frames they are: keyed off
      // there, each is one layer less; afterBig is the highest left at any moment.
      var big = useSetup ? [] : (top.big || []).slice().sort(function (p, q) { return spanSec(q.windows) - spanSec(p.windows); });
      var afterBig = big.length && top.noBig ? r1(Math.max(0, top.noBig.layers)) : null;
      var H = T.fillLayers.high, L = T.fillLayers.list;
      var glow = vis.filter(function (x) { return x.blend === "additive" || x.blend === "screen"; });
      var glowLayers = glow.reduce(function (s, x) { return s + x.area; }, 0) / designArea;
      var others = ranked.filter(function (x) { return x !== top && x.peak >= T.fillLayers.list; }).slice(0, 5);
      var afterOf = function (a) { return (a.big || []).length && a.noBig ? r1(Math.max(0, a.noBig.layers)) : null; };
      var overSec = useSetup ? null : r1(spanSec(top.overWindows));
      var overHighSec = useSetup ? null : r1(top.overHighSec);
      // The level comes from the longest time over the line in any animation, not only the peak one.
      var overSecMax = r1(Math.max.apply(null, res.anims.map(function (a) { return spanSec(a.overWindows); }).concat([0])));
      var overHighSecMax = r1(Math.max.apply(null, res.anims.map(function (a) { return a.overHighSec; }).concat([0])));
      // Drawn at the same moment but invisible (alpha under alphaVisible): not in these layers; what
      // is really drawn then is both together.
      var hiddenAtPeak = layersOf(useSetup ? res.setup.hiddenPx : top.hiddenPx);
      // The goal follows the level: over the high line long enough is P0, over the list line P1.
      var P0s = T.priority.p0MinSec;
      var isP0 = useSetup ? peak >= H : Math.max(overHighSec || 0, overHighSecMax) >= P0s;
      var isP1 = useSetup || Math.max(overSec || 0, overSecMax) >= P0s;
      out.push({
        rule: "fill-layers", level: peak >= T.fillLayers.high ? "high" : "note", file: rel, estimate: true, owner: "art",
        title: (useSetup ? "初始姿勢" : "動畫「" + top.name + "」第 " + r1(top.t) + " 秒") + "同時疊了約 " + r1(peak) + " 層全螢幕" + (overSec ? "，超過 " + T.fillLayers.list + " 層的時間約 " + overSec + " 秒" : ""),
        detail: "占最多的：" + slots.map(function (s) { return s.slot + "（圖 " + s.image + (s.texW ? "，貼圖 " + s.texW + "×" + s.texH : s.w ? "，JSON 尺寸 " + s.w + "×" + s.h : "") + (s.scale && s.scale >= 1.5 ? "，畫面上約放大 " + s.scale + " 倍" : "") + (s.screens > 1 ? "，單片約 " + s.screens + " 個畫面大、只算 1 層" : "") + "，" + (BLEND[s.blend] || s.blend) + "，" + s.layers + " 層）"; }).join("、") + "。" +
          (glow.length ? "其中加色或濾色的有 " + glow.length + " 片，共約 " + r1(glowLayers) + " 層。" : "") +
          (others.length ? "其他也超過門檻的動畫：" + others.map(function (x) { return x.name + " " + r1(x.peak) + " 層"; }).join("、") + "。" : ""),
        where: where({ anim: useSetup ? null : top.name, t: useSetup ? null : r2(top.t), slots: slots.map(function (s) { return s.slot; }) }),
        images: imageRefs(byImage.filter(function (e, i) { return i === 0 || e.layers >= byImage[0].layers * 0.2; }).map(function (e) { return { name: e.image, blend: e.blend, label: e.image + (e.pieces > 1 ? " ×" + e.pieces + " 片" : "") }; })),
        outcome: { kind: "fill", text: (isP0 ? "目標：先降到 " + H + " 層以下（脫離 P0），再往 " + L + " 層以下。" : isP1 ? "目標：降到 " + L + " 層以下。" : "目標：超過 " + L + " 層的時間很短（約 " + overSecMax + " 秒），影響小；要改的話降到 " + L + " 層以下。") + "現在約 " + r1(peak) + " 層（上限估算）" +
          (afterBig != null ? "；關掉比畫面大的 " + big.length + " 片，這段動畫最高約剩 " + afterBig + " 層" + (fullPieces < big.length ? "（這 " + big.length + " 片不是同時出現，最重那一刻只有 " + fullPieces + " 片）" : "") + (afterBig >= H ? "，還要再減" : "") : ""), layers: r2(peak) },
        certainty: "estimate",
        risks: ["code-may-control"],
        actions: [{ action: "reduce-overdraw", auto: false, safety: "art-review" }],
        numbers: { peakLayers: r2(peak), anim: useSetup ? null : top.name, t: useSetup ? null : r2(top.t), overSec: overSec, overHighSec: overHighSec, overSecMax: overSecMax, overHighSecMax: overHighSecMax,
          others: others.map(function (x) { return { anim: x.name, layers: r1(x.peak), overSec: r1(spanSec(x.overWindows)), bigCount: (x.big || []).length, afterBig: afterOf(x) }; }),
          bigSlots: big.slice(0, 60).map(function (b) { return { slot: b.slot, image: b.image, windows: b.windows.slice(0, 6) }; }), bigCount: big.length, afterBig: afterBig, high: H,
          windows: useSetup ? null : (top.overWindows || []).slice(0, 6), animSec: useSetup ? null : r2(top.dur), fps: fps, hiddenAtPeak: hiddenAtPeak, setupLayers: r2(res.setup.layers), topSlots: slots, byImage: byImage, fullPieces: fullPieces, pieces: vis.length, glowLayers: r2(glowLayers), anims: ranked.slice(0, 10).map(function (x) { return { name: x.name, peak: r2(x.peak), t: r2(x.t), overSec: r1(x.overSec) }; }) }
      });
    }
  }

  // setup-pose-hidden: shown in the setup pose, not visible at time 0 of any animation. How each
  // animation hides it matters for the fix: an attachment key, or alpha.
  if (res.anims.length) {
    var hidden = res.setup.vis.filter(function (x) {
      return res.anims.every(function (a) { return a.shown0.indexOf(x.slot) < 0; });
    }).map(function (x) {
      var byAlpha = res.anims.filter(function (a) { return a.att0.indexOf(x.slot) >= 0; }).map(function (a) { return a.name; });
      var shownIn = res.anims.filter(function (a) { return a.shownLater.indexOf(x.slot) >= 0; }).map(function (a) { return a.name; });
      return Object.assign({}, x, { hiddenBy: byAlpha.length ? (byAlpha.length === res.anims.length ? "alpha" : "mixed") : "attachment", alphaAnims: byAlpha.filter(function (n) { return shownIn.indexOf(n) >= 0; }), shownIn: shownIn });
    });
    var px = hidden.reduce(function (s, x) { return s + x.area; }, 0);
    if (hidden.length && px >= T.setupPoseHidden.minPx) {
      hidden.sort(function (a, b) { return b.area - a.area; });
      var how = function (x) { return x.hiddenBy === "attachment" ? "動畫用附件 key 關掉" : x.hiddenBy === "alpha" ? "動畫用 alpha 0 藏起來" : "部分動畫用 alpha 0 藏起來"; };
      out.push({
        rule: "setup-pose-hidden", level: designArea && px / designArea >= 1 ? "high" : "note", file: rel, estimate: true, owner: "art",
        title: hidden.length + " 個 slot 在初始姿勢是打開的，但每段動畫一開始都看不到，合計約 " + size(px),
        detail: hidden.slice(0, 6).map(function (x) { return x.slot + "（圖 " + x.attachment + "，" + size(x.area) + "，" + how(x) + (x.shownIn.length ? "，之後在 " + x.shownIn.slice(0, 3).join("、") + " 出現" : "，之後都沒有出現") + "）"; }).join("、") + (hidden.length > 6 ? " 等" : "") + "。",
        where: where({ slots: hidden.map(function (x) { return x.slot; }) }),
        images: imageRefs(hidden.map(function (x) { return { name: x.region }; })),
        outcome: { kind: "glitch", text: "骨架剛顯示、還沒套上動畫的那一幀，不會再閃出約 " + size(px) + "的圖", layers: layersOf(px) },
        certainty: "estimate",
        risks: ["code-may-control"].concat(hidden.some(function (x) { return x.hiddenBy !== "attachment"; }) ? ["alpha-shown-later"] : []),
        actions: [{ action: "spine-setup-attachment-off", auto: true, safety: "art-review", params: { slots: hidden.map(function (x) { return { slot: x.slot, attachment: x.attachment, addKeyIn: x.alphaAnims }; }) } }],
        numbers: { slots: hidden.slice(0, 20).map(function (x) { return { slot: x.slot, attachment: x.attachment, image: x.region, px: Math.round(x.area), hiddenBy: x.hiddenBy, alphaAnims: x.alphaAnims, shownIn: x.shownIn }; }), px: Math.round(px), layers: layersOf(px) }
      });
    }
  }

  var offAt = {};
  // alpha-hidden: attachment kept while alpha stays near 0 for a while. The level comes from the
  // most that is hidden at one moment of one animation, not a sum across animations.
  var low = res.lowAlpha.filter(function (e) { return e.sec >= T.alphaHidden.minSec && e.area >= T.alphaHidden.minPx; });
  if (low.length) {
    low.sort(function (a, b) { return b.area * b.sec - a.area * a.sec; });
    // The spans where the slot cannot be seen at all (alpha under fillLayers.alphaVisible): what
    // apply changes. The rest (alpha up to alphaHidden.maxAlpha, or a curved fade) is left to the artist.
    var slotData = {};
    (ctx.json.slots || []).forEach(function (s) { slotData[s.name] = s; });
    var span = function (x, dur) { return r2(x.s) + "–" + (x.e === Infinity ? "結尾" : r2(x.e)); };
    low.forEach(function (e) {
      var anim = ctx.json.animations[e.anim] || {};
      var dur = animDuration(anim);
      e.dur = dur;
      var ak = alphaKeys(slotData[e.slot] || {}, (anim.slots || {})[e.slot] || {});
      e.inv = lowIntervals(ak, dur, T.fillLayers.alphaVisible);
      // Spans at alpha exactly 0 are already left out by the project: nothing to key off there.
      if (zeroSkipped) e.inv = minusSpans(e.inv, lowIntervals(ak, dur, 1e-6), dur);
      e.inv = e.inv.filter(function (x) { return (x.e === Infinity ? dur : x.e) - x.s >= T.alphaHidden.minSec - 0.0001; });
      e.whole = e.inv.length === 1 && e.inv[0].s < 0.0001 && e.inv[0].e === Infinity;
      e.auto = e.inv.some(function (x) { return !x.curved; });
      e.curved = e.inv.some(function (x) { return x.curved; });
      // No span long enough to key off: alpha only passes 0 between a fade out and in (dip), or never
      // goes under the visible line (faint). Keying it off would change the picture: left as is.
      e.kind = e.auto ? "auto" : e.curved ? "curved" : e.minAlpha < T.fillLayers.alphaVisible ? "dip" : "faint";
    });
    var autoItems = low.filter(function (e) { return e.auto; });
    // The most hidden at one moment, counting only the listed slots (a brief fade elsewhere does not
    // count), and the part of it apply can remove: moments inside a straight invisible span.
    var byKey = {};
    low.forEach(function (e) { byKey[e.slot + "|" + e.anim] = e; });
    var inSpan = function (e, t, straight) { return e.inv.some(function (x) { return (!straight || !x.curved) && t >= x.s - 0.0001 && t <= (x.e === Infinity ? e.dur : x.e) + 0.0001; }); };
    var autoAt = function (e, t) { return inSpan(e, t, true); };
    var peakAt = { px: 0, anim: low[0].anim, t: 0 }, autoPeak = { px: 0, anim: null, t: 0 }, fixPeak = { px: 0 }, overListSec = 0, overHighSec = 0;
    var overWin = { sec: 0, anim: null, windows: [], dur: null };
    res.anims.forEach(function (a) {
      var ol = 0, oh = 0, times = [];
      (a.lowTimeline || []).forEach(function (s) {
        var px = 0, apx = 0, fpx = 0;
        s.items.forEach(function (it) {
          var e = byKey[it.slot + "|" + a.name];
          if (!e) return;
          px += it.px;
          if (e.auto && autoAt(e, s.t)) apx += it.px;
          if (inSpan(e, s.t, false)) fpx += it.px;
        });
        if (fpx > fixPeak.px) fixPeak = { px: fpx };
        if (px > peakAt.px) peakAt = { px: px, anim: a.name, t: s.t };
        if (apx > autoPeak.px) autoPeak = { px: apx, anim: a.name, t: s.t };
        if (designArea && px >= T.fillLayers.list * designArea) { ol += T.fillLayers.sampleSec; times.push(s.t); }
        if (designArea && px >= T.fillLayers.high * designArea) oh += T.fillLayers.sampleSec;
      });
      if (a.dur > 0) { ol = Math.min(ol, a.dur); oh = Math.min(oh, a.dur); }
      overListSec = Math.max(overListSec, ol); overHighSec = Math.max(overHighSec, oh);
      if (ol > overWin.sec) overWin = { sec: ol, anim: a.name, windows: windowsOf(times, T.fillLayers.sampleSec, a.dur), dur: a.dur };
    });
    var peakPx = peakAt.px, peakAnim = { name: peakAt.anim, t: peakAt.t };
    // What keying off would take away at each sample, for the frame rate below: fix, the listed slots
    // inside their invisible spans; all, every listed slot (dips and faint ones need alpha 0 first).
    res.anims.forEach(function (a) {
      (a.lowTimeline || []).forEach(function (s) {
        var fx = 0, al = 0, fixSlots = [];
        s.items.forEach(function (it) { var e = byKey[it.slot + "|" + a.name]; if (!e) return; al += it.px; if (inSpan(e, s.t, false)) { fx += it.px; fixSlots.push(it.slot); } });
        if (al) offAt[a.name + "|" + s.t] = { fix: fx, all: al, fixSlots: fixSlots };
      });
    });
    // Hand work: spans with a curved fade. No fix: dips and faint ones.
    var manual = low.filter(function (e) { return e.curved; }).length;
    var noFix = low.filter(function (e) { return e.kind === "dip" || e.kind === "faint"; }).length;
    // A slot hidden for the whole animation in many animations: its attachment off in the setup pose
    // and keyed on at frame 0 where it shows takes fewer keys than one off key per animation.
    var visibleIn = {};
    res.anims.forEach(function (a) { (a.shown0 || []).concat(a.shownLater || []).forEach(function (s) { (visibleIn[s] = visibleIn[s] || {})[a.name] = 1; }); });
    var wholeBy = {};
    low.forEach(function (e) { if (e.whole) (wholeBy[e.slot] = wholeBy[e.slot] || []).push(e); });
    var collapse = Object.keys(wholeBy).map(function (s) {
      return { slot: s, image: wholeBy[s][0].region, whole: wholeBy[s].length, wholeAnims: wholeBy[s].map(function (e) { return e.anim; }), keyOnIn: Object.keys(visibleIn[s] || {}) };
    }).filter(function (c) { return (slotData[c.slot] || {}).attachment && c.whole >= 3 && 1 + c.keyOnIn.length < c.whole; })
      .sort(function (p, q) { return q.whole - p.whole; });
    var collapsed = {};
    collapse.forEach(function (c) { collapsed[c.slot] = 1; });
    var spanKeys = function (e) { return e.whole ? 1 : e.inv.reduce(function (s, x) { return s + (x.e === Infinity ? 1 : 2); }, 0); };
    var handKeys = low.filter(function (e) { return e.kind === "auto" || e.kind === "curved"; }).reduce(function (s, e) { return s + (e.whole && collapsed[e.slot] ? 0 : spanKeys(e)); }, 0) +
      collapse.reduce(function (s, c) { return s + 1 + c.keyOnIn.length; }, 0);
    var where2 = function (e) {
      if (e.whole) return "整段都看不到";
      if (e.inv.length) return "看不到：第 " + e.inv.map(function (x) { return span(x) + (x.curved ? "（曲線淡出）" : ""); }).join("、") + " 秒";
      // Alpha reaches 0 only in passing (a fade out and back in): too short a span to key off.
      return e.minAlpha < T.fillLayers.alphaVisible ? "降到 0 的時間不到 " + T.alphaHidden.minSec + " 秒（淡出淡入經過）" : "alpha 最低 " + r2(e.minAlpha) + "，還看得到一點";
    };
    out.push({
      rule: "alpha-hidden", level: designArea && peakPx / designArea >= 1 ? "high" : "note", file: rel, estimate: true, owner: "art",
      title: low.length + " 處用 alpha 接近 0 藏圖，附件卻還掛著；同一時間最多約 " + size(peakPx) + "（動畫「" + peakAnim.name + "」第 " + r1(peakAnim.t) + " 秒）",
      detail: low.slice(0, 6).map(function (e) { return e.slot + "（動畫 " + e.anim + "，" + where2(e) + "，圖 " + e.region + "，" + size(e.area) + "）"; }).join("、") + (low.length > 6 ? " 等" : "") + "。" +
        "可自動改 " + autoItems.length + " 處" + (low.length > autoItems.length ? "；另 " + (low.length - autoItems.length) + " 處還看得到一點、是曲線淡出，或只是淡出淡入經過 0，要手改" : "") + "。",
      where: where({ anim: peakAnim.name, t: r2(peakAnim.t), slots: low.map(function (e) { return e.slot; }).filter(function (v, i, a) { return a.indexOf(v) === i; }) }),
      images: imageRefs(low.map(function (e) { return { name: e.region }; })),
      outcome: { kind: "fill", text: (noFix === low.length ? "要省的話，同一時刻最多少畫約 " + size(peakPx) + "，但得先把那幾段 alpha 改成 0，會改變觀感" : "看不到的圖不再畫：同一時刻最多少畫約 " + size(fixPeak.px) +
        (autoItems.length ? "；其中可自動改的最多約 " + size(autoPeak.px) + "（" + autoItems.length + " 處）" : "") + (manual ? "，曲線淡出 " + manual + " 處要手改" : "") + (noFix ? "；只是淡出經過 0 的 " + noFix + " 處不用改" : "")), layers: layersOf(fixPeak.px) },
      certainty: "estimate",
      risks: ["assumes-zero-alpha-drawn", "changes-mix", "code-may-control"],
      actions: [{ action: "spine-attachment-off-while-hidden", auto: autoItems.length > 0, safety: "art-review", params: { items: autoItems.map(function (e) { return { slot: e.slot, anim: e.anim, attachment: e.attachment }; }) } }],
      numbers: { slots: low.slice(0, 2000).map(function (e) { return { slot: e.slot, anim: e.anim, animSec: r2(e.dur), whole: e.whole, invisible: e.inv.map(function (x) { return { from: r2(x.s), to: x.e === Infinity ? null : r2(x.e), curved: x.curved }; }), sec: r2(e.sec), minAlpha: r2(e.minAlpha), auto: e.auto, kind: e.kind, image: e.region, px: Math.round(e.area) }; }),
        count: low.length, autoCount: autoItems.length, manualCount: manual, noFixCount: noFix, fixPeakLayers: layersOf(fixPeak.px), handKeys: handKeys,
        collapse: collapse.slice(0, 60).map(function (c) { return { slot: c.slot, image: c.image, whole: c.whole, wholeAnims: c.wholeAnims.slice(0, 100), keyOnIn: c.keyOnIn }; }), peakPx: Math.round(peakPx), peakLayers: layersOf(peakPx), peakAnim: peakAnim.name, peakT: r2(peakAnim.t),
        autoPeakPx: Math.round(autoPeak.px), autoPeakLayers: layersOf(autoPeak.px), overListSec: r1(overListSec), overHighSec: r1(overHighSec),
        windows: overWin.windows.slice(0, 6), windowsAnim: overWin.anim, windowsAnimSec: overWin.dur == null ? null : r2(overWin.dur), fps: fps }
    });
  }

  // How many screen-sized pictures are stacked, once per skeleton, the same on its fill-layers and
  // alpha-hidden cards (numbers.stack). At every sample of every animation: all that is drawn (seen
  // or not), that with the invisible listed slots keyed off (no visible change), and that with the
  // pieces bigger than the screen off too; each is its worst sample. need: how much is still over
  // fillLayers.high. gainAt: the sample where keying off takes away the most (the first one when
  // samples differ by under 0.01 of a screen).
  var cards = out.filter(function (f) { return f.rule === "fill-layers" || f.rule === "alpha-hidden"; });
  if (designArea && cards.length) {
    var H2 = T.fillLayers.high, worst = {}, overBy = {}, gain = null, gainAll = null;
    var keep = function (k, v, a, s, extra) { if (!worst[k] || v > worst[k].v) worst[k] = Object.assign({ v: v, anim: a, t: s.t }, extra || {}); };
    res.anims.forEach(function (a) {
      (a.samples || []).forEach(function (s) {
        var off = offAt[a.name + "|" + s.t] || { fix: 0, all: 0 };
        var hidden = s.invisPx / designArea, now = s.layers + hidden, hid = Math.max(0, now - off.fix / designArea);
        keep("now", now, a.name, s, { seen: s.layers, hidden: hidden });
        keep("hid", hid, a.name, s);
        keep("big", Math.max(0, hid - s.bigSheets), a.name, s);
        keep("all", Math.max(0, now - off.all / designArea), a.name, s);
        if (off.fix && (!gain || off.fix > gain.off + designArea * 0.01)) gain = { anim: a.name, t: s.t, now: now, seen: s.layers, hidden: hidden, off: off.fix };
        if (off.all && (!gainAll || off.all > gainAll.off + designArea * 0.01)) gainAll = { anim: a.name, t: s.t, now: now, seen: s.layers, hidden: hidden, off: off.all };
        if (now > H2 + 1e-9) overBy[a.name] = (overBy[a.name] || 0) + T.fillLayers.sampleSec;
      });
    });
    if (worst.now) {
      var anyFix = Object.keys(offAt).some(function (k) { return offAt[k].fix > 0; });
      var anyBig = res.anims.some(function (a) { return (a.samples || []).some(function (s) { return s.bigN > 0; }); });
      var durOf = function (n) { var a = res.anims.filter(function (x) { return x.name === n; })[0]; return a ? a.dur : 0; };
      var last = anyBig ? worst.big : worst.hid;
      var stack = { sheets: r1(worst.now.v), seen: r1(worst.now.seen), hidden: r1(worst.now.hidden), anim: worst.now.anim, t: r2(worst.now.t),
        overSec: r1(Math.min(overBy[worst.now.anim] || 0, durOf(worst.now.anim) || Infinity)), high: H2,
        afterHidden: anyFix ? r1(worst.hid.v) : null, hidAnim: anyFix ? worst.hid.anim : null,
        afterBig: anyBig ? r1(worst.big.v) : null,
        afterAlpha0: !anyFix && Object.keys(offAt).length ? r1(worst.all.v) : null,
        alpha0At: !anyFix && gainAll ? { anim: gainAll.anim, t: r2(gainAll.t), sheets: r1(gainAll.now), seen: r1(gainAll.seen), hidden: r1(gainAll.hidden), after: r1(Math.max(0, gainAll.now - gainAll.off / designArea)) } : null,
        need: r1(Math.max(0, last.v - H2)),
        gainAt: gain ? { anim: gain.anim, t: r2(gain.t), sheets: r1(gain.now), seen: r1(gain.seen), hidden: r1(gain.hidden), after: r1(Math.max(0, gain.now - gain.off / designArea)) } : null };
      // What a stage turns off at each sample of one animation for before | after captures
      // (numbers.sweep): the listed slots inside their invisible spans, and on fill-layers also the
      // pieces bigger than the screen; exactly what the card's headline counts. At most
      // T.capture.maxSec around the card's moment.
      var span = (T.capture && T.capture.maxSec) || 4;
      var sweep = function (name, at, withBig) {
        var a = res.anims.filter(function (x) { return x.name === name; })[0];
        if (!a) return null;
        var from = Math.max(0, Math.min(at - span / 2, a.dur - span)), to = Math.min(a.dur, from + span), names = [], idx = {};
        var frames = (a.samples || []).filter(function (s) { return s.t >= from - 1e-9 && s.t <= to + 1e-9; }).map(function (s) {
          var off = offAt[a.name + "|" + s.t] || { fix: 0, fixSlots: [] };
          var fixS = off.fixSlots || [], bigS = withBig ? (s.bigSlots || []).filter(function (n) { return fixS.indexOf(n) < 0; }) : [];
          var list = fixS.concat(bigS).filter(function (v, i, l) { return l.indexOf(v) === i; });
          var now = s.layers + s.invisPx / designArea;
          // big: how many of off are pieces bigger than the screen (the step that changes the look).
          return { t: r2(s.t), sheets: r1(now), after: r1(Math.max(0, now - off.fix / designArea - (withBig ? s.bigSheets : 0))), big: bigS.length,
            off: list.map(function (n) { if (idx[n] == null) idx[n] = names.push(n) - 1; return idx[n]; }) };
        });
        if (!frames.some(function (x) { return x.off.length; })) return null;
        return { anim: name, at: r2(at), from: r2(from), to: r2(to), step: T.fillLayers.sampleSec, slots: names, frames: frames };
      };
      cards.forEach(function (f) {
        f.numbers.stack = Object.assign({}, stack);
        var sw = f.rule === "alpha-hidden" ? (gain ? sweep(gain.anim, gain.t, false) : null)
          : f.numbers.anim != null ? sweep(worst.now.anim, worst.now.t, false) : null;
        if (sw) f.numbers.sweep = sw;
      });
    }
  }

  // static-slots, over the whole skeleton: slots that hold one and the same state in every
  // animation (mergeableSlots), in runs that stay next to each other in every draw order with the
  // same blend. A slot that can draw and is not one of them ends a run; slots that never draw do
  // not. Each run of two or more could become one picture.
  var mergeable = {};
  mergeableSlots(ctx.json).forEach(function (n) { mergeable[n] = 1; });
  var canDraw = drawableSlots(ctx.json), clipEnd = clipEnds(ctx.json);
  var slotList = ctx.json.slots || [];
  // The pieces as drawn: every member holds the same state in every animation, so time 0 of any
  // animation (or the setup pose) shows them where they always are.
  var still0 = res.anims.length ? res.anims[0].vis0 : res.setup.vis;
  var pieceOf = {};
  (still0 || []).forEach(function (x) { pieceOf[x.slot] = x; });
  var member = function (i) { var n = slotList[i].name; return mergeable[n] && pieceOf[n] ? true : false; };
  var blendOf = function (i) { return slotList[i].blend || "normal"; };
  var runs = [], cur = [];
  var close = function () { if (cur.length) runs.push(cur); cur = []; };
  slotList.forEach(function (sd, i) {
    if (member(i)) { if (cur.length && blendOf(cur[0]) !== blendOf(i)) close(); cur.push(i); }
    else if (canDraw[sd.name]) close();
    // A clip ends after this slot: what follows is not clipped, so it is another run.
    if (clipEnd[sd.name]) close();
  });
  close();
  // Each draw-order key can put another slot between members, or swap them: cut the run there.
  drawOrders(ctx.json).slice(1).forEach(function (order) {
    var pos = {};
    order.forEach(function (i, p) { pos[i] = p; });
    var next = [];
    runs.forEach(function (run) {
      var inRun = {};
      run.forEach(function (i) { inRun[i] = 1; });
      var lo = Math.min.apply(null, run.map(function (i) { return pos[i]; })), hi = Math.max.apply(null, run.map(function (i) { return pos[i]; }));
      var part = [];
      for (var q = lo; q <= hi; q++) {
        var i = order[q];
        if (inRun[i]) { if (part.length && i < part[part.length - 1]) { next.push(part); part = []; } part.push(i); }
        else if (canDraw[slotList[i].name]) { next.push(part); part = []; }
      }
      next.push(part);
    });
    runs = next;
  });
  var groups = runs.filter(function (r) { return r.length >= 2; }).map(function (r) {
    var pieces = r.map(function (i) { return pieceOf[slotList[i].name]; });
    var px = pieces.reduce(function (t, x) { return t + x.area; }, 0);
    var ov = overlapPx(pieces);
    if (ov != null) ov = Math.max(0, Math.min(ov, px - Math.max.apply(null, pieces.map(function (x) { return x.area; }))));
    return { pieces: pieces, px: px, overlap: ov, blend: blendOf(r[0]) };
  }).sort(function (p, q) { return (q.overlap || 0) - (p.overlap || 0) || q.px - p.px; });
  var nStill = groups.reduce(function (t, g) { return t + g.pieces.length; }, 0);
  var stillPx = groups.reduce(function (t, g) { return t + g.px; }, 0);
  if (groups.length && nStill >= T.staticSlots.minCount && stillPx >= T.staticSlots.minPx) {
    var ovKnown = groups.every(function (g) { return g.overlap != null; });
    var ovPx = groups.reduce(function (t, g) { return t + (g.overlap || 0); }, 0);
    var saved = nStill - groups.length;
    var mergeText = !ovKnown ? "合成 " + groups.length + " 張底圖，少算 " + saved + " 個 slot"
      : ovPx > 0 && (!designArea || ovPx / designArea >= 0.01) ? "合成 " + groups.length + " 張底圖：彼此重疊的約 " + size(ovPx) + "只要畫一次，少算 " + saved + " 個 slot"
      : "這些層幾乎不重疊，合成省不到填色，只少算 " + saved + " 個 slot";
    var flat = [];
    groups.forEach(function (g) { g.pieces.forEach(function (x) { flat.push(x); }); });
    out.push({
      rule: "static-slots", level: "note", file: rel, estimate: true, owner: "art",
      title: nStill + " 個 slot 在所有動畫都不動、繪製順序相鄰" + (groups.length > 1 ? "，分成 " + groups.length + " 組" : "") + "，合計約 " + size(stillPx),
      detail: groups.slice(0, 4).map(function (g) { return g.pieces.map(function (x) { return x.slot; }).join(" + "); }).join("；") + (groups.length > 4 ? " 等" : "") + "。",
      where: where({ slots: flat.map(function (x) { return x.slot; }) }),
      images: imageRefs(groups[0].pieces.map(function (x) { return { name: x.region, blend: x.blend }; })),
      outcome: { kind: "fill", text: mergeText, layers: ovKnown ? layersOf(ovPx) : null },
      certainty: "estimate",
      risks: ["removes-slot", "code-may-control", "loses-separate-layers"],
      actions: [{ action: "merge-static-layers", auto: false, safety: "rd-confirm", params: { slots: flat.map(function (x) { return x.slot; }), groups: groups.map(function (g) { return g.pieces.map(function (x) { return x.slot; }); }) } }],
      numbers: {
        slots: flat.slice(0, 30).map(function (x) { return { slot: x.slot, image: x.region, px: Math.round(x.area) }; }),
        groups: groups.slice(0, 10).map(function (g) { return { slots: g.pieces.map(function (x) { return { slot: x.slot, image: x.region }; }), px: Math.round(g.px), blend: g.blend, overlapPx: g.overlap == null ? null : Math.round(g.overlap) }; }),
        count: nStill, px: Math.round(stillPx),
        overlapPx: ovKnown ? Math.round(ovPx) : null, overlapLayers: ovKnown ? layersOf(ovPx) : null
      }
    });
  }

  // batch-breaks
  if (regionPage) {
    var cand = res.anims.map(function (a) { return { name: a.name, draws: a.draws, t: a.drawsT, switches: a.switches, clips: a.clips, edges: a.edges, kinds: a.kinds, segments: a.segments }; });
    cand.push({ name: null, draws: res.setup.batch.draws, t: null, switches: res.setup.batch.switches, clips: res.setup.batch.clips, edges: res.setup.batch.edges, kinds: res.setup.batch.kinds, segments: res.setup.batch.segments });
    cand.sort(function (a, b) { return b.draws - a.draws; });
    var mx = cand[0];
    if (mx && mx.draws >= T.batchBreaks.list) {
      var sw = Object.keys(mx.switches).map(function (k) { return [k, mx.switches[k]]; }).sort(function (a, b) { return b[1] - a[1]; });
      var pageSw = sw.filter(function (x) { return /^換圖集頁/.test(x[0]); }).reduce(function (s, x) { return s + x[1]; }, 0);
      var blendSw = sw.filter(function (x) { return /^換混合/.test(x[0]); }).reduce(function (s, x) { return s + x[1]; }, 0);
      var floor = (mx.kinds || 1) + (clipBreaks ? (mx.clips || 0) * 2 : 0);
      out.push({
        rule: "batch-breaks", level: mx.draws >= T.batchBreaks.high ? "high" : "note", file: rel, estimate: true, owner: "art",
        title: (mx.name ? "動畫「" + mx.name + "」第 " + r1(mx.t) + " 秒" : "初始姿勢") + "要分 " + mx.draws + " 次畫（換圖集頁 " + pageSw + " 次、換混合模式 " + blendSw + " 次" + (clipBreaks && mx.clips ? "、裁切遮罩 " + mx.clips + " 個" : "") + "）",
        detail: "最多的：" + sw.slice(0, 4).map(function (x) { return x[0] + "（" + x[1] + " 次）"; }).join("、") + "。例如：" + (mx.edges || []).slice(0, 4).map(function (e) { return e.from + " → " + e.to; }).join("、") + "。圖集 " + path.posix.basename(atlas.rel) + " 有 " + atlas.pages.length + " 頁。繪製順序的時間軸沒有計算。" + (mx.clips && !clipBreaks ? "另有 " + mx.clips + " 個裁切（clipping）：Spine 在 CPU 上裁三角形，不另外分批，但被裁的每個三角形都要多算。" : ""),
        where: where({ anim: mx.name, t: mx.t == null ? null : r2(mx.t), slots: (mx.edges || []).map(function (e) { return e.to; }) }),
        images: imageRefs((mx.edges || []).reduce(function (a, e) { return a.concat([{ name: e.fromImage }, { name: e.toImage }]); }, [])),
        outcome: { kind: "draws", text: "目標：往最少約 " + floor + " 次靠近（現在 " + mx.draws + " 次）。同一圖集頁、同一混合模式的 slot 排在一起才會合成一次；前後順序會改變遮擋，通常到不了最少", from: mx.draws, floor: floor },
        certainty: "estimate",
        risks: ["changes-draw-order", "assumes-zero-alpha-drawn"],
        actions: [{ action: "regroup-draw-order", auto: false, safety: "art-review" }],
        numbers: { draws: mx.draws, anim: mx.name, t: mx.t == null ? null : r2(mx.t), pageSwitches: pageSw, blendSwitches: blendSw, clips: mx.clips, atlas: atlas.rel, pages: atlas.pages.length, top: sw.slice(0, 8), edges: (mx.edges || []).slice(0, 12), segments: mx.segments || [] }
      });
    }
  }
  // heavy-skeleton: what the CPU works out every frame for one copy of this skeleton: every bone,
  // then each piece drawn turned into vertices (invisible ones too). Counts, no timing. A skeleton
  // every prefab and scene keeps in an animation cache mode replays baked frames: not listed.
  var H = T.heavySkeleton;
  if (H && !(ctx.placement && ctx.placement.allCached)) {
    var nBones = (ctx.json.bones || []).length, nSlots = (ctx.json.slots || []).length;
    var loads = res.anims.map(function (a) { return { anim: a.name, at: a.load, links: a.loadLinks }; }).concat([{ anim: null, at: res.setup.load, links: res.setup.load }]);
    var topP = loads.reduce(function (m, x) { return !m || x.at.pieces > m.at.pieces || (x.at.pieces === m.at.pieces && x.at.links > m.at.links) ? x : m; }, null);
    var topL = loads.reduce(function (m, x) { return !m || x.links.links > m.links.links ? x : m; }, null);
    var past = function (lim) { return topP.at.pieces >= lim.pieces || nBones >= lim.bones || topL.links.links >= lim.links; };
    if (past(H.list)) {
      var p = topP.at, at = function (a, t) { return a ? "動畫「" + a + "」第 " + r1(t) + " 秒" : "初始姿勢"; };
      var why = [p.pieces >= H.list.pieces ? "片數" : "", nBones >= H.list.bones ? "骨頭" : "", topL.links.links >= H.list.links ? "頂點" : ""].filter(Boolean);
      out.push({
        rule: "heavy-skeleton", level: past(H.high) ? "high" : "note", file: rel, estimate: true, owner: "art",
        title: at(topP.anim, p.t) + "同時要算 " + p.pieces + " 片圖" + (p.inv ? "（其中 " + p.inv + " 片看不到）" : "") + "、" + p.links + " 個頂點；骨架有 " + nBones + " 根骨頭、" + nSlots + " 個 slot",
        detail: "每一幀，CPU 都要更新全部 " + nBones + " 根骨頭，再把畫出的每一片算成頂點、送去畫；看不到的片也一樣算。" +
          (topL !== topP && topL.links.links > p.links ? "頂點最多在" + at(topL.anim, topL.links.t) + "：" + topL.links.pieces + " 片、" + topL.links.links + " 個頂點。" : "") +
          "超過的是：" + why.join("、") + "。這是一個骨架的量，同時放好幾個（例如滾輪上的符號）要乘上個數。",
        where: where({ anim: topP.anim, t: topP.anim ? r2(p.t) : null }),
        outcome: { kind: "cpu", text: "每幀要算的骨頭、片數、頂點變少；先把看不到的 " + (p.inv || 0) + " 片關掉，其餘靠拆骨架、合併不動的骨頭、減少 mesh 頂點", pieces: p.pieces },
        certainty: "estimate",
        risks: ["code-may-control"],
        actions: [{ action: "lighten-skeleton", auto: false, safety: "art-review" }],
        numbers: { bones: nBones, slots: nSlots, pieces: p.pieces, invisible: p.inv, verts: p.verts, links: p.links, anim: topP.anim, t: topP.anim ? r2(p.t) : null,
          maxLinks: topL.links.links, maxLinksAnim: topL.anim, maxLinksT: topL.anim ? r2(topL.links.t) : null, over: why }
      });
    }
  }
  // Whether alpha-0 pieces are in the counts: "skipped" (the project leaves them out, so they are
  // not), or the prefabs and scenes whose animation cache mode keeps drawing them.
  if (ctx.zeroAlpha) out.forEach(function (f) {
    if (f.rule !== "fill-layers" && f.rule !== "alpha-hidden" && f.rule !== "batch-breaks" && f.rule !== "heavy-skeleton") return;
    f.numbers.zeroAlpha = ctx.zeroAlpha.drawn === false ? "skipped" : { cached: ctx.zeroAlpha.cached };
  });
  // Where the areas came from when the node's scale or a mask changed them.
  if (place) out.forEach(function (f) {
    if (f.rule !== "fill-layers" && f.rule !== "alpha-hidden" && f.rule !== "setup-pose-hidden") return;
    f.numbers.placement = { file: place.file, node: place.node, scale: r2(place.scale), sx: r2(place.sx), sy: r2(place.sy), uses: place.uses, clip: place.clip ? { w: place.clip.w, h: place.clip.h, node: place.clip.node, file: place.clip.file } : null };
  });
  return out;
}

// Pixels where two or more pieces overlap (sum of areas minus their union), from the world
// triangles taken at time 0. Rasterized on a grid of at most about a million cells. Null when a
// piece has no triangles.
function overlapPx(pieces) {
  if (pieces.length < 2 || pieces.some(function (x) { return !x.tris || !x.tris.length; })) return null;
  var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  pieces.forEach(function (x) { x.tris.forEach(function (t) { t.forEach(function (q) { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); }); }); });
  var bw = x1 - x0, bh = y1 - y0;
  if (!(bw > 0 && bh > 0)) return 0;
  var cell = Math.max(1, Math.sqrt(bw * bh / 1e6));
  var W = Math.ceil(bw / cell) + 1, H = Math.ceil(bh / cell) + 1;
  var counts = new Uint8Array(W * H), stamp = new Uint32Array(W * H);
  var sum = 0, union = 0;
  pieces.forEach(function (x, n) {
    x.tris.forEach(function (t) {
      var p = t.map(function (q) { return [(q[0] - x0) / cell, (q[1] - y0) / cell]; });
      eachInTri(W, H, p[0], p[1], p[2], function (i) {
        if (stamp[i] === n + 1) return;
        stamp[i] = n + 1; sum += 1;
        if (!counts[i]) union += 1;
        if (counts[i] < 255) counts[i] += 1;
      });
    });
  });
  return (sum - union) * cell * cell;
}

// Spans ({ s, e, curved }, e = Infinity: to the end) with the parts inside `cut` taken out.
function minusSpans(list, cut, dur) {
  var end = function (x) { return x.e === Infinity ? dur : x.e; };
  var out = [];
  list.forEach(function (a) {
    var parts = [{ s: a.s, e: end(a) }];
    cut.forEach(function (z) {
      var zs = z.s, ze = end(z);
      parts = parts.reduce(function (acc, p) {
        if (ze <= p.s || zs >= p.e) { acc.push(p); return acc; }
        if (zs > p.s) acc.push({ s: p.s, e: zs });
        if (ze < p.e) acc.push({ s: ze, e: p.e });
        return acc;
      }, []);
    });
    parts.forEach(function (p) { if (p.e - p.s > 0.0001) out.push({ s: p.s, e: a.e === Infinity && p.e >= dur - 1e-9 ? Infinity : p.e, curved: a.curved }); });
  });
  return out;
}

module.exports = { spineRules: spineRules, atlasFor: atlasFor, regionAttachments: regionAttachments, minusSpans: minusSpans };
