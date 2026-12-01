// Spine rules: fill-layers, setup-pose-hidden, alpha-hidden, static-slots, batch-breaks.
// All estimates from the JSON (see protocol/rules.md).
"use strict";
var path = require("path");
var { analyze, staticSlotsIn } = require("./spine");

var r1 = function (x) { return Math.round(x * 10) / 10; };
var r2 = function (x) { return Math.round(x * 100) / 100; };
var BLEND = { normal: "一般", additive: "加色", screen: "濾色", multiply: "色彩增值" };
var NOTE = "依檔案估算，看不到程式在執行時改的透明度與顯示；實測請用 slot-page-perf。";

// ctx: { rel, json, design, T, atlases: [{ rel, pages }] }
function spineRules(ctx) {
  var T = ctx.T, design = ctx.design, rel = ctx.rel;
  var designArea = design ? design.w * design.h : null;
  var size = function (px) { return designArea ? r2(px / designArea) + " 層" : Math.round(px / 1000) / 10 + " 萬像素"; };

  // The skeleton's atlas: same folder, same base name, else the only atlas in that folder.
  var dir = path.posix.dirname(rel), base = path.posix.basename(rel, ".json");
  var here = ctx.atlases.filter(function (a) { return a.format === "spine" && path.posix.dirname(a.rel) === dir; });
  var atlas = here.find(function (a) { return path.posix.basename(a.rel).replace(/\.atlas(\.txt)?$/i, "") === base; }) || (here.length === 1 ? here[0] : null);
  var regionPage = null;
  if (atlas) {
    regionPage = {};
    atlas.pages.forEach(function (p) { p.regions.forEach(function (r) { regionPage[r.name] = p.file; }); });
  }

  var res = analyze(ctx.json, {
    sampleSec: T.fillLayers.sampleSec,
    alphaVisible: T.fillLayers.alphaVisible,
    alphaHide: T.alphaHidden.maxAlpha,
    designArea: designArea,
    pageOf: regionPage ? function (name) { return regionPage[name]; } : null
  });
  var out = [];

  // fill-layers
  if (designArea) {
    var ranked = res.anims.slice().sort(function (x, y) { return y.peak - x.peak; });
    var top = ranked[0];
    var useSetup = !top || res.setup.layers > top.peak;
    var peak = useSetup ? res.setup.layers : top.peak;
    if (peak >= T.fillLayers.list) {
      var vis = useSetup ? res.setup.vis : top.vis;
      var bySlot = {};
      vis.forEach(function (x) { var e = bySlot[x.slot] || (bySlot[x.slot] = { slot: x.slot, attachment: x.attachment, blend: x.blend, layers: 0 }); e.layers += x.area / designArea; });
      var slots = Object.keys(bySlot).map(function (k) { bySlot[k].layers = r2(bySlot[k].layers); return bySlot[k]; }).sort(function (x, y) { return y.layers - x.layers; }).slice(0, T.fillLayers.topSlots);
      var glow = vis.filter(function (x) { return x.blend === "additive" || x.blend === "screen"; });
      var glowLayers = glow.reduce(function (s, x) { return s + x.area; }, 0) / designArea;
      var others = ranked.filter(function (x) { return x !== top && x.peak >= T.fillLayers.list; }).slice(0, 5);
      out.push({
        rule: "fill-layers", level: peak >= T.fillLayers.high ? "high" : "note", file: rel, estimate: true,
        title: (useSetup ? "初始姿勢" : "動畫 " + top.name + " 第 " + r1(top.t) + " 秒") + "約 " + r1(peak) + " 層全螢幕（估算）",
        detail: "占最多的：" + slots.map(function (s) { return s.slot + "（" + (BLEND[s.blend] || s.blend) + "，" + s.layers + " 層）"; }).join("、") + "。" +
          (glow.length ? "其中加色或濾色的有 " + glow.length + " 片，共約 " + r1(glowLayers) + " 層。" : "") +
          (others.length ? "其他也超過門檻的動畫：" + others.map(function (x) { return x.name + " " + r1(x.peak); }).join("、") + "。" : "") +
          "不扣畫面外的部分，每片最多算 1 層。" + NOTE,
        numbers: { peakLayers: r2(peak), anim: useSetup ? null : top.name, t: useSetup ? null : r2(top.t), setupLayers: r2(res.setup.layers), topSlots: slots, glowLayers: r2(glowLayers), anims: ranked.slice(0, 10).map(function (x) { return { name: x.name, peak: r2(x.peak), t: r2(x.t) }; }) }
      });
    }
  }

  // setup-pose-hidden: shown in the setup pose, hidden at time 0 of every animation.
  if (res.anims.length) {
    var hidden = res.setup.vis.filter(function (x) {
      return res.anims.every(function (a) { return a.shown0.indexOf(x.slot) < 0; });
    });
    var px = hidden.reduce(function (s, x) { return s + x.area; }, 0);
    if (hidden.length && px >= T.setupPoseHidden.minPx) {
      hidden.sort(function (a, b) { return b.area - a.area; });
      out.push({
        rule: "setup-pose-hidden", level: designArea && px / designArea >= 1 ? "high" : "note", file: rel, estimate: true,
        title: hidden.length + " 個 slot 在初始姿勢掛著附件，每段動畫一開始卻都關掉，合計約 " + size(px),
        detail: hidden.slice(0, 6).map(function (x) { return x.slot + "（" + size(x.area) + "）"; }).join("、") + (hidden.length > 6 ? " 等" : "") +
          "。骨架在還沒播動畫、或播完停在初始姿勢時，這些會整片畫出來。初始姿勢不掛附件，只在動畫裡顯示，就不會發生。" + NOTE,
        numbers: { slots: hidden.slice(0, 20).map(function (x) { return { slot: x.slot, attachment: x.attachment, px: Math.round(x.area) }; }), px: Math.round(px), layers: designArea ? r2(px / designArea) : null }
      });
    }
  }

  // alpha-hidden: attachment kept while alpha stays near 0 for a while.
  var low = res.lowAlpha.filter(function (e) { return e.sec >= T.alphaHidden.minSec && e.area >= T.alphaHidden.minPx; });
  if (low.length) {
    var bySlotLow = {};
    low.forEach(function (e) { var k = bySlotLow[e.slot]; if (!k || e.area * e.sec > k.area * k.sec) bySlotLow[e.slot] = e; });
    var rows = Object.keys(bySlotLow).map(function (k) { return bySlotLow[k]; }).sort(function (a, b) { return b.area - a.area; });
    var lowPx = rows.reduce(function (s, e) { return s + e.area; }, 0);
    out.push({
      rule: "alpha-hidden", level: designArea && lowPx / designArea >= 1 ? "high" : "note", file: rel, estimate: true,
      title: rows.length + " 個 slot 用 alpha 接近 0 藏起來，附件卻還掛著，合計約 " + size(lowPx),
      detail: rows.slice(0, 6).map(function (e) { return e.slot + "（" + e.anim + "，約 " + r1(e.sec) + " 秒，alpha " + r2(e.minAlpha) + "，" + size(e.area) + "）"; }).join("、") +
        "。看不到，但引擎照樣整片畫。在動畫裡把附件關掉（attachment 設成空），而不是只把 alpha 調低。" + NOTE,
      numbers: { slots: rows.slice(0, 20).map(function (e) { return { slot: e.slot, anim: e.anim, sec: r2(e.sec), minAlpha: r2(e.minAlpha), px: Math.round(e.area) }; }), px: Math.round(lowPx) }
    });
  }

  // static-slots
  var stillRows = res.anims.map(function (a) {
    var names = staticSlotsIn(ctx.json, a.name);
    var vis = (a.vis0 || []).filter(function (x) { return names.indexOf(x.slot) >= 0; }).sort(function (p, q) { return q.area - p.area; });
    return { anim: a.name, vis: vis, px: vis.reduce(function (s, x) { return s + x.area; }, 0) };
  }).filter(function (r) { return r.vis.length >= T.staticSlots.minCount && r.px >= T.staticSlots.minPx; })
    .sort(function (p, q) { return q.px - p.px; });
  if (stillRows.length) {
    var st = stillRows[0];
    out.push({
      rule: "static-slots", level: "note", file: rel, estimate: true,
      title: "動畫「" + st.anim + "」有 " + st.vis.length + " 個 slot 從頭到尾不動，合計約 " + size(st.px),
      detail: st.vis.slice(0, 8).map(function (x) { return x.slot + "（" + size(x.area) + "）"; }).join("、") + (st.vis.length > 8 ? " 等" : "") +
        "。整段動畫裡位置、透明度、附件都不變，上層骨骼也不動。疊在一起的靜態層可以考慮合成一張圖，少畫幾層、少幾張貼圖。" +
        (stillRows.length > 1 ? "其他也有的動畫：" + stillRows.slice(1, 6).map(function (r) { return r.anim + " " + r.vis.length + " 個"; }).join("、") + "。" : "") +
        "程式是否另外控制它們，檔案裡看不到。",
      numbers: { anim: st.anim, slots: st.vis.slice(0, 30).map(function (x) { return x.slot; }), count: st.vis.length, px: Math.round(st.px),
        anims: stillRows.slice(0, 10).map(function (r) { return { anim: r.anim, count: r.vis.length, px: Math.round(r.px) }; }) }
    });
  }

  // batch-breaks
  if (regionPage) {
    var cand = res.anims.map(function (a) { return { name: a.name, draws: a.draws, t: a.drawsT, switches: a.switches, clips: a.clips }; });
    cand.push({ name: null, draws: res.setup.batch.draws, t: null, switches: res.setup.batch.switches, clips: res.setup.batch.clips });
    cand.sort(function (a, b) { return b.draws - a.draws; });
    var mx = cand[0];
    if (mx && mx.draws >= T.batchBreaks.list) {
      var sw = Object.keys(mx.switches).map(function (k) { return [k, mx.switches[k]]; }).sort(function (a, b) { return b[1] - a[1]; });
      var pageSw = sw.filter(function (x) { return /^換圖集頁/.test(x[0]); }).reduce(function (s, x) { return s + x[1]; }, 0);
      var blendSw = sw.filter(function (x) { return /^換混合/.test(x[0]); }).reduce(function (s, x) { return s + x[1]; }, 0);
      out.push({
        rule: "batch-breaks", level: mx.draws >= T.batchBreaks.high ? "high" : "note", file: rel, estimate: true,
        title: (mx.name ? "動畫 " + mx.name + " 第 " + r1(mx.t) + " 秒" : "初始姿勢") + "約 " + mx.draws + " 個 draw call（估算）",
        detail: "依繪製順序，換圖集頁 " + pageSw + " 次、換混合模式 " + blendSw + " 次" + (mx.clips ? "、遮罩（clipping）" + mx.clips + " 個" : "") + "。最多的：" + sw.slice(0, 4).map(function (x) { return x[0] + "（" + x[1] + " 次）"; }).join("、") +
          "。同一頁、同一混合模式的附件排在一起就能合成一次。圖集 " + path.posix.basename(atlas.rel) + " 有 " + atlas.pages.length + " 頁。繪製順序的時間軸沒有計算。" + NOTE,
        numbers: { draws: mx.draws, anim: mx.name, t: mx.t == null ? null : r2(mx.t), pageSwitches: pageSw, blendSwitches: blendSw, clips: mx.clips, atlas: atlas.rel, pages: atlas.pages.length, top: sw.slice(0, 8) }
      });
    }
  }
  return out;
}

module.exports = { spineRules: spineRules };
