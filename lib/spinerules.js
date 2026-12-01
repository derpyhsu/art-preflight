// Spine rules: fill-layers, setup-pose-hidden, alpha-hidden, static-slots, batch-breaks.
// All estimates from the JSON (see protocol/rules.md). Each finding carries structured fields
// (where, outcome, risks, actions) that lib/catalog.js turns into words.
"use strict";
var path = require("path");
var { analyze, staticSlotsIn, alphaKeys, lowIntervals, animDuration } = require("./spine");
var { eachInTri } = require("./raster");

var r1 = function (x) { return Math.round(x * 10) / 10; };
var r2 = function (x) { return Math.round(x * 100) / 100; };
var BLEND = { normal: "一般", additive: "加色", screen: "濾色", multiply: "色彩增值" };

// ctx: { rel, json, design, T, atlases: [{ rel, pages }] }
function spineRules(ctx) {
  var T = ctx.T, design = ctx.design, rel = ctx.rel;
  var designArea = design ? design.w * design.h : null;
  var size = function (px) { return designArea ? r2(px / designArea) + " 層" : Math.round(px / 1000) / 10 + " 萬像素"; };
  var layersOf = function (px) { return designArea ? r2(px / designArea) : null; };
  // Pieces under half a percent of the screen are noise in a list.
  var minPiece = designArea ? designArea * 0.005 : T.atlasUsage.minRegionPx;

  // The skeleton's atlas: same folder, same base name, else the only atlas in that folder.
  var dir = path.posix.dirname(rel), base = path.posix.basename(rel, ".json");
  var here = ctx.atlases.filter(function (a) { return a.format === "spine" && path.posix.dirname(a.rel) === dir; });
  var atlas = here.find(function (a) { return path.posix.basename(a.rel).replace(/\.atlas(\.txt)?$/i, "") === base; }) || (here.length === 1 ? here[0] : null);
  var regionPage = null, regionByName = null, pageOfRegion = {};
  if (atlas) {
    regionPage = {}; regionByName = {};
    atlas.pages.forEach(function (p) { p.regions.forEach(function (r) { regionPage[r.name] = p.file; regionByName[r.name] = r; pageOfRegion[r.name] = p; }); });
  }
  // The original pixels of a region, for the report: its atlas page and the packed rectangle.
  var imageRef = function (name, label) {
    var r = regionByName && regionByName[name], p = pageOfRegion[name];
    if (!r || !p) return null;
    var file = path.posix.join(path.posix.dirname(atlas.rel), p.file), d = ctx.dims && ctx.dims[file];
    var W = p.w || (d && d.w), H = p.h || (d && d.h);
    if (!W || !H) return null;
    // The PNG must be the page the .atlas describes; a stale .atlas would crop the wrong pixels.
    if (d && d.w && d.h && (d.w !== W || d.h !== H)) return null;
    return { file: file, w: W, h: H, crop: { x: r.x, y: r.y, w: r.rotate ? r.h : r.w, h: r.rotate ? r.w : r.h, rotate: !!r.rotate }, label: label || name };
  };
  var imageRefs = function (list) {
    var seen = {};
    return list.filter(function (x) { if (!x || !x.name || seen[x.name]) return false; seen[x.name] = 1; return true; })
      .map(function (x) { return imageRef(x.name, x.label); }).filter(Boolean).slice(0, 3);
  };
  var clipBreaks = !!(T.runtime && T.runtime.clippingBreaksBatch);

  var res = analyze(ctx.json, {
    sampleSec: T.fillLayers.sampleSec,
    alphaVisible: T.fillLayers.alphaVisible,
    alphaHide: T.alphaHidden.maxAlpha,
    designArea: designArea,
    overLayers: designArea ? T.fillLayers.list : null,
    highLayers: designArea ? T.fillLayers.high : null,
    pageOf: regionPage ? function (name) { return regionPage[name]; } : null,
    regionOf: regionByName ? function (name) { return regionByName[name]; } : null,
    clipBreaks: clipBreaks
  });
  var out = [];
  var where = function (extra) { return Object.assign({ file: rel, skeleton: base, atlas: atlas ? atlas.rel : null }, extra); };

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
        var e = byImg[x.region] || (byImg[x.region] = { image: x.region, pieces: 0, layers: 0, texW: rg ? rg.w : null, texH: rg ? rg.h : null, scaleMin: null, scaleMax: null, overScreen: 0 });
        var px = x.tex || (x.w * x.h);
        var sc = px ? Math.sqrt(x.raw / px) : null;
        e.pieces += 1; e.layers += x.area / designArea;
        if (sc != null) { e.scaleMin = e.scaleMin == null ? sc : Math.min(e.scaleMin, sc); e.scaleMax = e.scaleMax == null ? sc : Math.max(e.scaleMax, sc); }
        if (x.raw > designArea) e.overScreen += 1;
      });
      var byImage = Object.keys(byImg).map(function (k) { var e = byImg[k]; e.layers = r2(e.layers); e.scaleMin = e.scaleMin == null ? null : r1(e.scaleMin); e.scaleMax = e.scaleMax == null ? null : r1(e.scaleMax); return e; })
        .sort(function (x, y) { return y.layers - x.layers; }).slice(0, 10);
      var fullPieces = vis.filter(function (x) { return x.raw > designArea; }).length;
      var glow = vis.filter(function (x) { return x.blend === "additive" || x.blend === "screen"; });
      var glowLayers = glow.reduce(function (s, x) { return s + x.area; }, 0) / designArea;
      var others = ranked.filter(function (x) { return x !== top && x.peak >= T.fillLayers.list; }).slice(0, 5);
      var overSec = useSetup ? null : r1(top.overSec);
      var overHighSec = useSetup ? null : r1(top.overHighSec);
      // Drawn at the same moment but invisible (alpha under alphaVisible): not in these layers; what
      // is really drawn then is both together.
      var hiddenAtPeak = layersOf(useSetup ? res.setup.hiddenPx : top.hiddenPx);
      out.push({
        rule: "fill-layers", level: peak >= T.fillLayers.high ? "high" : "note", file: rel, estimate: true, owner: "art",
        title: (useSetup ? "初始姿勢" : "動畫「" + top.name + "」第 " + r1(top.t) + " 秒") + "同時疊了約 " + r1(peak) + " 層全螢幕" + (overSec ? "，超過 " + T.fillLayers.list + " 層的時間約 " + overSec + " 秒" : ""),
        detail: "占最多的：" + slots.map(function (s) { return s.slot + "（圖 " + s.image + (s.texW ? "，貼圖 " + s.texW + "×" + s.texH : s.w ? "，JSON 尺寸 " + s.w + "×" + s.h : "") + (s.scale && s.scale >= 1.5 ? "，畫面上約放大 " + s.scale + " 倍" : "") + (s.screens > 1 ? "，單片約 " + s.screens + " 個畫面大、只算 1 層" : "") + "，" + (BLEND[s.blend] || s.blend) + "，" + s.layers + " 層）"; }).join("、") + "。" +
          (glow.length ? "其中加色或濾色的有 " + glow.length + " 片，共約 " + r1(glowLayers) + " 層。" : "") +
          (others.length ? "其他也超過門檻的動畫：" + others.map(function (x) { return x.name + " " + r1(x.peak) + " 層"; }).join("、") + "。" : ""),
        where: where({ anim: useSetup ? null : top.name, t: useSetup ? null : r2(top.t), slots: slots.map(function (s) { return s.slot; }) }),
        images: imageRefs(byImage.filter(function (e, i) { return i === 0 || e.layers >= byImage[0].layers * 0.2; }).map(function (e) { return { name: e.image, label: e.image + (e.pieces > 1 ? " ×" + e.pieces + " 片" : "") }; })),
        outcome: { kind: "fill", text: "目標：這一刻降到 " + T.fillLayers.list + " 層以下（現在約 " + r1(peak) + " 層，上限估算）" + (fullPieces ? "。有 " + fullPieces + " 片各自比整個畫面大、各算 1 層，每少 1 片約少 1 層" : ""), layers: r2(peak) },
        certainty: "estimate",
        risks: ["code-may-control"],
        actions: [{ action: "reduce-overdraw", auto: false, safety: "art-review" }],
        numbers: { peakLayers: r2(peak), anim: useSetup ? null : top.name, t: useSetup ? null : r2(top.t), overSec: overSec, overHighSec: overHighSec, hiddenAtPeak: hiddenAtPeak, setupLayers: r2(res.setup.layers), topSlots: slots, byImage: byImage, fullPieces: fullPieces, pieces: vis.length, glowLayers: r2(glowLayers), anims: ranked.slice(0, 10).map(function (x) { return { name: x.name, peak: r2(x.peak), t: r2(x.t), overSec: r1(x.overSec) }; }) }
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
      return Object.assign({}, x, { hiddenBy: byAlpha.length ? (byAlpha.length === res.anims.length ? "alpha" : "mixed") : "attachment", alphaAnims: byAlpha, shownIn: shownIn });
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
      e.inv = lowIntervals(alphaKeys(slotData[e.slot] || {}, (anim.slots || {})[e.slot] || {}), dur, T.fillLayers.alphaVisible)
        .filter(function (x) { return (x.e === Infinity ? dur : x.e) - x.s >= T.alphaHidden.minSec - 0.0001; });
      e.whole = e.inv.length === 1 && e.inv[0].s < 0.0001 && e.inv[0].e === Infinity;
      e.auto = e.inv.some(function (x) { return !x.curved; });
    });
    var autoItems = low.filter(function (e) { return e.auto; });
    // The most hidden at one moment, counting only the listed slots (a brief fade elsewhere does not
    // count), and the part of it apply can remove: moments inside a straight invisible span.
    var byKey = {};
    low.forEach(function (e) { byKey[e.slot + "|" + e.anim] = e; });
    var autoAt = function (e, t) { return e.inv.some(function (x) { return !x.curved && t >= x.s - 0.0001 && t <= (x.e === Infinity ? e.dur : x.e) + 0.0001; }); };
    var peakAt = { px: 0, anim: low[0].anim, t: 0 }, autoPeak = { px: 0, anim: null, t: 0 }, overListSec = 0, overHighSec = 0;
    res.anims.forEach(function (a) {
      var ol = 0, oh = 0;
      (a.lowTimeline || []).forEach(function (s) {
        var px = 0, apx = 0;
        s.items.forEach(function (it) {
          var e = byKey[it.slot + "|" + a.name];
          if (!e) return;
          px += it.px;
          if (e.auto && autoAt(e, s.t)) apx += it.px;
        });
        if (px > peakAt.px) peakAt = { px: px, anim: a.name, t: s.t };
        if (apx > autoPeak.px) autoPeak = { px: apx, anim: a.name, t: s.t };
        if (designArea && px >= T.fillLayers.list * designArea) ol += T.fillLayers.sampleSec;
        if (designArea && px >= T.fillLayers.high * designArea) oh += T.fillLayers.sampleSec;
      });
      overListSec = Math.max(overListSec, ol); overHighSec = Math.max(overHighSec, oh);
    });
    var peakPx = peakAt.px, peakAnim = { name: peakAt.anim, t: peakAt.t };
    var manual = low.length - autoItems.length;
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
      outcome: { kind: "fill", text: "看不到的圖不再畫：同一時刻最多少畫約 " + size(peakPx) + "（按 alpha 0 也照畫的假設）" +
        (autoItems.length ? "；其中可自動改的最多約 " + size(autoPeak.px) + "（" + autoItems.length + " 處）" : "") + (manual ? "，其餘 " + manual + " 處要手改" : ""), layers: layersOf(peakPx) },
      certainty: "estimate",
      risks: ["assumes-zero-alpha-drawn", "changes-mix", "code-may-control"],
      actions: [{ action: "spine-attachment-off-while-hidden", auto: autoItems.length > 0, safety: "art-review", params: { items: autoItems.map(function (e) { return { slot: e.slot, anim: e.anim, attachment: e.attachment }; }) } }],
      numbers: { slots: low.slice(0, 30).map(function (e) { return { slot: e.slot, anim: e.anim, animSec: r2(e.dur), whole: e.whole, invisible: e.inv.map(function (x) { return { from: r2(x.s), to: x.e === Infinity ? null : r2(x.e), curved: x.curved }; }), sec: r2(e.sec), minAlpha: r2(e.minAlpha), auto: e.auto, image: e.region, px: Math.round(e.area) }; }),
        autoCount: autoItems.length, manualCount: manual, peakPx: Math.round(peakPx), peakLayers: layersOf(peakPx), peakAnim: peakAnim.name, peakT: r2(peakAnim.t),
        autoPeakPx: Math.round(autoPeak.px), autoPeakLayers: layersOf(autoPeak.px), overListSec: r1(overListSec), overHighSec: r1(overHighSec) }
    });
  }

  // static-slots: per animation. A slot that moves in another animation is marked, since merging
  // it would break that animation.
  var staticOf = {};
  res.anims.forEach(function (a) { staticOf[a.name] = staticSlotsIn(ctx.json, a.name); });
  var stillRows = res.anims.map(function (a) {
    var names = staticOf[a.name];
    var vis = (a.vis0 || []).filter(function (x) { return names.indexOf(x.slot) >= 0 && x.area >= minPiece; }).sort(function (p, q) { return q.area - p.area; });
    vis = vis.map(function (x) {
      var moves = res.anims.filter(function (b) { return b !== a && (b.att0.indexOf(x.slot) >= 0 || b.shownLater.indexOf(x.slot) >= 0) && staticOf[b.name].indexOf(x.slot) < 0; }).map(function (b) { return b.name; });
      var y = Object.assign({}, x, { movesIn: moves });
      if (x.tris) Object.defineProperty(y, "tris", { enumerable: false, value: x.tris });
      return y;
    });
    return { anim: a.name, vis: vis, px: vis.reduce(function (s, x) { return s + x.area; }, 0) };
  }).filter(function (r) { return r.vis.length >= T.staticSlots.minCount && r.px >= T.staticSlots.minPx; })
    .sort(function (p, q) { return q.px - p.px; });
  if (stillRows.length) {
    var st = stillRows[0];
    var safe = st.vis.filter(function (x) { return !x.movesIn.length; });
    var safePx = safe.reduce(function (s, x) { return s + x.area; }, 0);
    var overlap = overlapPx(safe);
    if (overlap != null) overlap = Math.min(overlap, safePx - Math.max.apply(null, safe.map(function (x) { return x.area; }).concat([0])));
    var mergeText = safe.length < 2 ? "這些層在別的動畫會動，合併前要先確認"
      : overlap == null ? safe.length + " 個所有動畫都不動的層可合成一張底圖，少算 " + (safe.length - 1) + " 個 slot"
      : overlap > 0 && (!designArea || overlap / designArea >= 0.01) ? safe.length + " 個所有動畫都不動的層可合成一張底圖：彼此重疊的約 " + size(overlap) + "只要畫一次，少算 " + (safe.length - 1) + " 個 slot"
      : safe.length + " 個所有動畫都不動的層幾乎不重疊，合成一張省不到填色，只少算 " + (safe.length - 1) + " 個 slot";
    out.push({
      rule: "static-slots", level: "note", file: rel, estimate: true, owner: "art",
      title: "動畫「" + st.anim + "」有 " + st.vis.length + " 個 slot 從頭到尾不動，合計約 " + size(st.px) + (safe.length < st.vis.length ? "；其中 " + (st.vis.length - safe.length) + " 個在別的動畫會動" : ""),
      detail: st.vis.slice(0, 8).map(function (x) { return x.slot + "（" + size(x.area) + (x.movesIn.length ? "，在 " + x.movesIn.slice(0, 2).join("、") + " 會動" : "") + "）"; }).join("、") + (st.vis.length > 8 ? " 等" : "") + "。" +
        (stillRows.length > 1 ? "其他也有的動畫：" + stillRows.slice(1, 6).map(function (r) { return r.anim + " " + r.vis.length + " 個"; }).join("、") + "。" : ""),
      where: where({ anim: st.anim, slots: st.vis.map(function (x) { return x.slot; }) }),
      images: imageRefs((safe.length ? safe : st.vis).map(function (x) { return { name: x.region }; })),
      outcome: { kind: "fill", text: mergeText, layers: safe.length >= 2 && overlap != null ? layersOf(Math.max(0, overlap)) : null },
      certainty: "estimate",
      risks: ["removes-slot", "code-may-control", "loses-separate-layers"],
      actions: [{ action: "merge-static-layers", auto: false, safety: "rd-confirm", params: { slots: safe.map(function (x) { return x.slot; }) } }],
      numbers: { anim: st.anim, slots: st.vis.slice(0, 30).map(function (x) { return { slot: x.slot, image: x.region, px: Math.round(x.area), movesIn: x.movesIn }; }), count: st.vis.length, safeCount: safe.length, px: Math.round(st.px),
        overlapPx: overlap == null ? null : Math.round(Math.max(0, overlap)), overlapLayers: overlap == null ? null : layersOf(Math.max(0, overlap)),
        anims: stillRows.slice(0, 10).map(function (r) { return { anim: r.anim, count: r.vis.length, px: Math.round(r.px) }; }) }
    });
  }

  // batch-breaks
  if (regionPage) {
    var cand = res.anims.map(function (a) { return { name: a.name, draws: a.draws, t: a.drawsT, switches: a.switches, clips: a.clips, edges: a.edges, kinds: a.kinds }; });
    cand.push({ name: null, draws: res.setup.batch.draws, t: null, switches: res.setup.batch.switches, clips: res.setup.batch.clips, edges: res.setup.batch.edges, kinds: res.setup.batch.kinds });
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
        numbers: { draws: mx.draws, anim: mx.name, t: mx.t == null ? null : r2(mx.t), pageSwitches: pageSw, blendSwitches: blendSw, clips: mx.clips, atlas: atlas.rel, pages: atlas.pages.length, top: sw.slice(0, 8), edges: (mx.edges || []).slice(0, 12) }
      });
    }
  }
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

module.exports = { spineRules: spineRules };
