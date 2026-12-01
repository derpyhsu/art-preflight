// apply: carries out the automatable actions of chosen findings and writes the changed files to
// <out>/fixed/, same relative paths. Never writes into the input. Each change is checked before it
// is written; a file that fails the check is not written and the reason is recorded.
//
// Actions:
//   strip-metadata, recompress-png      lossless image steps (lib/fix.js), pixels compared
//   spine-attachment-off-while-hidden   while a slot's alpha stays under the visible threshold,
//                                       key its attachment off; key it back on where alpha rises
//   spine-setup-attachment-off          clear the setup-pose attachment; where an animation shows
//                                       the slot by alpha, key the attachment on at time 0 first
// Spine checks: every animation is sampled before and after (every sampleSec and at every key
// time); the slots drawn at alpha >= alphaVisible, with their attachments, must be the same.
"use strict";
var fs = require("fs");
var path = require("path");
var { Skeleton, analyze } = require("./spine");
var { fix } = require("./fix");

var EPS = 0.0001;
var round = function (t) { return Math.round(t * 10000) / 10000; };
function alphaOf(hex) { return typeof hex === "string" && hex.length >= 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1; }

// Slot alpha (slot color and color/alpha timelines, attachment color left out) as a piecewise
// linear function: breakpoints [{ t, a, stepped }].
function alphaKeys(slotData, tl) {
  var base = alphaOf(slotData.color);
  var color = tl.color || tl.rgba || tl.twoColor || tl.rgba2;
  var keys = color ? color.map(function (k) { return { t: k.time || 0, a: alphaOf(k.color || k.light), stepped: k.curve === "stepped" }; }) : [];
  if (tl.alpha) keys = tl.alpha.map(function (k) { return { t: k.time || 0, a: k.value == null ? 1 : k.value, stepped: k.curve === "stepped" }; });
  return { base: base, keys: keys };
}

// Intervals [s, e] in [0, dur] where alpha < thr. e = Infinity when it stays low to the end.
function lowIntervals(ak, dur, thr) {
  var k = ak.keys, segs = [];
  if (!k.length) return ak.base < thr ? [[0, Infinity]] : [];
  if (k[0].t > 0) segs.push({ a: 0, b: k[0].t, va: ak.base, vb: ak.base });
  k.forEach(function (x, i) {
    var n = k[i + 1];
    segs.push(n ? { a: x.t, b: n.t, va: x.a, vb: x.stepped ? x.a : n.a } : { a: x.t, b: Infinity, va: x.a, vb: x.a });
  });
  var out = [], open = null;
  segs.forEach(function (g) {
    var lowA = g.va < thr, lowB = g.vb < thr;
    if (lowA && lowB) { if (open == null) open = g.a; }
    else if (lowA) { if (open == null) open = g.a; out.push([open, g.a + (thr - g.va) / (g.vb - g.va) * (g.b - g.a)]); open = null; }
    else if (lowB) { if (open != null) { out.push([open, g.a]); } open = g.a + (g.va - thr) / (g.va - g.vb) * (g.b - g.a) + EPS; }
    else if (open != null) { out.push([open, g.a]); open = null; }
  });
  if (open != null) out.push([open, Infinity]);
  return out.filter(function (x) { return (x[1] === Infinity ? dur : x[1]) - x[0] > EPS; });
}

function animDuration(anim) {
  var max = 0;
  var scan = function (o) {
    if (Array.isArray(o)) o.forEach(function (k) { if (k && typeof k.time === "number" && k.time > max) max = k.time; if (k && typeof k === "object") scan(k); });
    else if (o && typeof o === "object") Object.keys(o).forEach(function (k) { scan(o[k]); });
  };
  scan(anim);
  return max;
}

// Attachment name a slot shows at time t in an animation (before any change).
function attachmentAt(slotData, tl, t) {
  var name = slotData.attachment || null;
  (tl.attachment || []).forEach(function (k) { if (t >= (k.time || 0)) name = k.name || null; });
  return name;
}

function setKey(keys, t, name) {
  t = round(t);
  var i = keys.findIndex(function (k) { return Math.abs((k.time || 0) - t) < EPS; });
  if (i >= 0) { keys[i].name = name; return; }
  keys.push({ time: t, name: name });
  keys.sort(function (a, b) { return (a.time || 0) - (b.time || 0); });
}

// What is drawn, per animation and sample time: "slot=attachment" for alpha >= alphaVisible.
function signature(json, step, alphaVisible) {
  var sk = new Skeleton(json);
  var sig = {};
  Object.keys(json.animations || {}).forEach(function (name) {
    var anim = json.animations[name];
    var dur = animDuration(anim);
    var times = {};
    for (var t = 0; t <= dur + 1e-9; t += step) times[round(t)] = 1;
    // Key times and just after them, where a change would show first.
    JSON.stringify(anim, function (k, v) { if (k === "time" && typeof v === "number") { times[round(v)] = 1; times[round(v + 0.001)] = 1; } return v; });
    Object.keys(times).map(Number).sort(function (a, b) { return a - b; }).forEach(function (t) {
      sk.pose(anim, t);
      sig[name + "@" + t] = sk.visible(anim, t, alphaVisible).filter(function (x) { return !x.clip; }).map(function (x) { return x.slot + "=" + x.attachment; }).join("|");
    });
  });
  return sig;
}
function setupDrawn(json, alphaVisible) {
  var sk = new Skeleton(json);
  sk.pose(null, 0);
  return sk.visible(null, 0, alphaVisible).filter(function (x) { return !x.clip; }).map(function (x) { return x.slot; });
}
function diff(a, b) { return Object.keys(a).filter(function (k) { return a[k] !== b[k]; }); }

// One skeleton JSON, one action. Returns { json, changes: [...], skipped: [...] }.
function editSpine(json, action, T) {
  var thr = T.fillLayers.alphaVisible;
  var slotData = {};
  (json.slots || []).forEach(function (s) { slotData[s.name] = s; });
  var changes = [], skipped = [];
  if (action.action === "spine-attachment-off-while-hidden") {
    (action.params.items || []).forEach(function (it) {
      var anim = (json.animations || {})[it.anim];
      var sd = slotData[it.slot];
      if (!anim || !sd) { skipped.push(it.slot + "（" + it.anim + "）：找不到"); return; }
      var tl = (anim.slots = anim.slots || {})[it.slot] = (anim.slots[it.slot] || {});
      var dur = animDuration(anim);
      var orig = JSON.parse(JSON.stringify(tl));
      var lows = lowIntervals(alphaKeys(sd, tl), dur, thr).filter(function (x) { return (x[1] === Infinity ? dur : x[1]) - x[0] >= T.alphaHidden.minSec - EPS; });
      if (!lows.length) { skipped.push(it.slot + "（" + it.anim + "）：alpha 沒有降到 " + thr + " 以下夠久，不是完全看不到，留給美術決定"); return; }
      var keys = tl.attachment = (tl.attachment || []).slice();
      lows.forEach(function (x) {
        var s = x[0], e = x[1];
        var back = e === Infinity ? null : attachmentAt(sd, orig, e);
        // Keys inside the hidden span would switch the picture back on; they are hidden anyway.
        keys.forEach(function (k) { var kt = k.time || 0; if (kt > s + EPS && (e === Infinity || kt < e - EPS)) k.name = null; });
        setKey(keys, s, null);
        if (back) setKey(keys, e, back);
        changes.push(it.slot + "（" + it.anim + "）第 " + round(s) + (e === Infinity ? " 秒到結尾" : "–" + round(e) + " 秒") + "關掉附件" + (back ? "，第 " + round(e) + " 秒換回 " + back : ""));
      });
    });
  } else if (action.action === "spine-setup-attachment-off") {
    (action.params.slots || []).forEach(function (it) {
      var sd = slotData[it.slot];
      if (!sd || !sd.attachment) { skipped.push(it.slot + "：初始姿勢沒有附件"); return; }
      var name = sd.attachment;
      (it.addKeyIn || []).forEach(function (an) {
        var anim = json.animations[an];
        if (!anim) return;
        var tl = (anim.slots = anim.slots || {})[it.slot] = (anim.slots[it.slot] || {});
        var keys = tl.attachment = (tl.attachment || []).slice();
        if (!keys.length || (keys[0].time || 0) > EPS) { setKey(keys, 0, name); changes.push(it.slot + "：動畫 " + an + " 第 0 秒補上附件 " + name); }
      });
      delete sd.attachment;
      changes.push(it.slot + "：初始姿勢的附件 " + name + " 關掉");
    });
  } else skipped.push(action.action + "：不是可自動的動作");
  return { json: json, changes: changes, skipped: skipped };
}

// doc: findings.json object; ids: finding ids to apply. Returns [{ id, file, action, ok, changes, skipped, reason }].
function apply(root, doc, ids, outDir, opts) {
  opts = opts || {};
  var T = opts.thresholds || JSON.parse(fs.readFileSync(path.join(__dirname, "..", "protocol", "thresholds.json"), "utf8"));
  var want = {};
  ids.forEach(function (id) { want[id] = 1; });
  var picked = doc.findings.filter(function (f) { return want[f.id]; });
  var results = [];
  ids.filter(function (id) { return !picked.some(function (f) { return f.id === id; }); }).forEach(function (id) { results.push({ id: id, ok: false, reason: "findings.json 裡沒有這個編號" }); });

  // Lossless image steps go through fix, limited to these files.
  var imgFiles = {};
  picked.forEach(function (f) { (f.actions || []).forEach(function (a) { if (a.auto && (a.action === "strip-metadata" || a.action === "recompress-png")) imgFiles[f.file] = f.id; }); });
  if (Object.keys(imgFiles).length) {
    fix(root, doc, outDir, { thresholds: T, only: imgFiles }).forEach(function (x) {
      results.push({ id: imgFiles[x.file], file: x.file, action: "lossless-image", ok: x.pixelsSame, changes: x.steps, before: x.before, after: x.after, reason: x.pixelsSame ? null : "像素比對不同，沒有寫出" });
    });
  }

  // Spine edits, per file, every picked action on that file in turn, then one check.
  var byFile = {};
  picked.forEach(function (f) {
    (f.actions || []).filter(function (a) { return a.auto && /^spine-/.test(a.action); }).forEach(function (a) {
      var files = f.variants ? f.variants.map(function (v) { return f.template.replace("*", v); }) : [f.file];
      (f.numbers && f.numbers.sameAs || []).forEach(function (x) { files.push(x); });
      files.forEach(function (file) { (byFile[file] = byFile[file] || []).push({ id: f.id, action: a }); });
    });
  });
  Object.keys(byFile).forEach(function (file) {
    var text;
    try { text = fs.readFileSync(path.join(root, file), "utf8"); } catch (e) { results.push({ id: byFile[file][0].id, file: file, ok: false, reason: "讀不到檔案" }); return; }
    var bom = text.charCodeAt(0) === 0xfeff;
    var json = JSON.parse(bom ? text.slice(1) : text);
    var before = signature(json, T.fillLayers.sampleSec, T.fillLayers.alphaVisible);
    var setupBefore = setupDrawn(json, T.fillLayers.alphaVisible);
    var log = [], skipped = [], setupOff = [];
    byFile[file].forEach(function (x) {
      var r = editSpine(json, x.action, T);
      log = log.concat(r.changes); skipped = skipped.concat(r.skipped);
      if (x.action.action === "spine-setup-attachment-off") (x.action.params.slots || []).forEach(function (s) { setupOff.push(s.slot); });
    });
    var after = signature(json, T.fillLayers.sampleSec, T.fillLayers.alphaVisible);
    var bad = diff(before, after);
    var setupAfter = setupDrawn(json, T.fillLayers.alphaVisible);
    var setupBad = setupBefore.filter(function (s) { return setupOff.indexOf(s) < 0 && setupAfter.indexOf(s) < 0; }).concat(setupAfter.filter(function (s) { return setupBefore.indexOf(s) < 0; }));
    var ids2 = byFile[file].map(function (x) { return x.id; }).filter(function (v, i, a) { return a.indexOf(v) === i; });
    if (bad.length || setupBad.length) {
      results.push({ id: ids2.join(","), file: file, action: "spine", ok: false, changes: log, skipped: skipped, reason: "改完後畫面不同（" + (bad.slice(0, 3).join("、") || "初始姿勢 " + setupBad.join("、")) + "），沒有寫出" });
      return;
    }
    if (!log.length) { results.push({ id: ids2.join(","), file: file, action: "spine", ok: false, changes: [], skipped: skipped, reason: "沒有可改的地方" }); return; }
    var dest = path.join(outDir, "fixed", file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    var pretty = /\n\s/.test(text.slice(0, 2000));
    fs.writeFileSync(dest, (bom ? "﻿" : "") + (pretty ? JSON.stringify(json, null, "\t") : JSON.stringify(json)));
    // Invisible but drawn, in screen-layer seconds (or pixel seconds without a design size).
    var hiddenWork = function (j) {
      var area = doc.design ? doc.design.w * doc.design.h : 1;
      var r = analyze(j, { sampleSec: T.fillLayers.sampleSec, alphaVisible: T.fillLayers.alphaVisible, alphaHide: T.fillLayers.alphaVisible, designArea: doc.design ? area : null });
      return Math.round(r.lowAlpha.reduce(function (s, e) { return s + e.area * e.sec; }, 0) / area * 10) / 10;
    };
    var hb = hiddenWork(JSON.parse(bom ? text.slice(1) : text)), ha = hiddenWork(json);
    results.push({ id: ids2.join(","), file: file, action: "spine", ok: true, changes: log, skipped: skipped, reason: null, hiddenDrawn: { before: hb, after: ha, unit: doc.design ? "層·秒" : "像素·秒" } });
  });
  return results;
}

module.exports = { apply: apply, lowIntervals: lowIntervals, alphaKeys: alphaKeys };
