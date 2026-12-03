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
var { Skeleton, analyze, alphaKeys, lowIntervals, animDuration } = require("./spine");
var { fix } = require("./fix");
var F = require("./frames");

var EPS = 0.0001;
var round = function (t) { return Math.round(t * 10000) / 10000; };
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

// One skeleton JSON, one action. Returns { json, changes: [...], skipped: [...] }. Each change is
// { kind, slot, anim, from, to, attachment, animSec, text }:
//   off       attachment keyed off from "from" to "to" (to null: to the end)
//   restore   attachment keyed back on at "from" (where alpha rises again); check this moment
//   key-on    attachment keyed on at 0 s (the animation used to rely on the setup pose)
//   setup-off setup-pose attachment cleared
function editSpine(json, action, T) {
  var thr = T.fillLayers.alphaVisible;
  var fps = F.fpsOf(json.skeleton);
  var sec = function (s, e) { return "（" + round(s) + (e === Infinity ? " 秒到結尾" : "–" + round(e) + " 秒") + "）"; };
  var slotData = {};
  (json.slots || []).forEach(function (s) { slotData[s.name] = s; });
  var changes = [], skipped = [];
  var add = function (c) { changes.push(c); };
  if (action.action === "spine-attachment-off-while-hidden") {
    (action.params.items || []).forEach(function (it) {
      var anim = (json.animations || {})[it.anim];
      var sd = slotData[it.slot];
      if (!anim || !sd) { skipped.push(it.slot + "（" + it.anim + "）：找不到"); return; }
      var tl = (anim.slots = anim.slots || {})[it.slot] = (anim.slots[it.slot] || {});
      var dur = animDuration(anim);
      var orig = JSON.parse(JSON.stringify(tl));
      var all = lowIntervals(alphaKeys(sd, tl), dur, thr).filter(function (x) { return (x.e === Infinity ? dur : x.e) - x.s >= T.alphaHidden.minSec - EPS; });
      var lows = all.filter(function (x) { return !x.curved; });
      if (all.length > lows.length) skipped.push(it.slot + "（" + it.anim + "）：" + (all.length - lows.length) + " 段的淡入淡出是曲線，沒有自動改，留給美術");
      if (!all.length) { skipped.push(it.slot + "（" + it.anim + "）：alpha 沒有降到 " + thr + " 以下夠久（還看得到一點，或只是淡出淡入經過 0），留給美術決定"); return; }
      if (!lows.length) return;
      var keys = tl.attachment = (tl.attachment || []).slice();
      lows.forEach(function (x) {
        var s = x.s, e = x.e;
        var back = e === Infinity ? null : attachmentAt(sd, orig, e);
        // Keys inside the hidden span would switch the picture back on; they are hidden anyway.
        keys.forEach(function (k) { var kt = k.time || 0; if (kt > s + EPS && (e === Infinity || kt < e - EPS)) k.name = null; });
        setKey(keys, s, null);
        if (back) setKey(keys, e, back);
        add({ kind: "off", slot: it.slot, anim: it.anim, from: round(s), to: e === Infinity ? null : round(e), animSec: round(dur), text: it.slot + "（" + it.anim + "）第 " + F.off(s, fps) + " 幀關掉附件" + (e === Infinity ? "到結尾" : "、第 " + F.on(e, fps) + " 幀打開") + sec(s, e) });
        if (back) add({ kind: "restore", slot: it.slot, anim: it.anim, from: round(e), attachment: back, animSec: round(dur), text: it.slot + "（" + it.anim + "）第 " + F.on(e, fps) + " 幀換回 " + back + "（" + round(e) + " 秒）" });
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
        if (!keys.length || (keys[0].time || 0) > EPS) { setKey(keys, 0, name); add({ kind: "key-on", slot: it.slot, anim: an, from: 0, attachment: name, animSec: round(animDuration(anim)), text: it.slot + "：動畫 " + an + " 第 0 幀補上附件 " + name }); }
      });
      delete sd.attachment;
      add({ kind: "setup-off", slot: it.slot, anim: null, attachment: name, text: it.slot + "：初始姿勢的附件 " + name + " 關掉" });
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

  // Each picked finding's files with the auto actions for them: every language's copy when
  // languages were merged (contents), else the file and its byte-identical copies.
  var targets = function (f) {
    if (f.contents) return f.contents.map(function (c) { return { files: c.files, actions: c.actions }; });
    return [{ files: [f.file].concat((f.numbers && f.numbers.sameAs) || []), actions: (f.actions || []).filter(function (a) { return a.auto; }) }];
  };

  // Lossless image steps go through fix, limited to these files.
  var imgFiles = {};
  picked.forEach(function (f) { targets(f).forEach(function (t) { t.actions.forEach(function (a) { if (a.action === "strip-metadata" || a.action === "recompress-png") t.files.forEach(function (file) { imgFiles[file] = f.id; }); }); }); });
  if (Object.keys(imgFiles).length) {
    fix(root, doc, outDir, { thresholds: T, only: imgFiles }).forEach(function (x) {
      results.push({ id: imgFiles[x.file], file: x.file, action: "lossless-image", ok: x.pixelsSame, changes: x.steps, before: x.before, after: x.after, reason: x.pixelsSame ? null : "像素比對不同，沒有寫出" });
    });
  }

  // Spine edits, per file, every picked action on that file in turn, then one check.
  var byFile = {};
  picked.forEach(function (f) {
    targets(f).forEach(function (t) {
      t.actions.filter(function (a) { return /^spine-/.test(a.action); }).forEach(function (a) {
        t.files.forEach(function (file) { (byFile[file] = byFile[file] || []).push({ id: f.id, action: a }); });
      });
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
    // Invisible but drawn, in screen-layer seconds (or pixel seconds without a design size). It
    // must go down, except for a setup-pose-only change.
    var hiddenWork = function (j) {
      var area = doc.design ? doc.design.w * doc.design.h : 1;
      var r = analyze(j, { sampleSec: T.fillLayers.sampleSec, alphaVisible: T.fillLayers.alphaVisible, alphaHide: T.fillLayers.alphaVisible, designArea: doc.design ? area : null });
      return Math.round(r.lowAlpha.reduce(function (s, e) { return s + e.area * e.sec; }, 0) / area * 10) / 10;
    };
    var hb = hiddenWork(JSON.parse(bom ? text.slice(1) : text)), ha = hiddenWork(json);
    if (!(ha < hb) && log.some(function (c) { return c.kind === "off"; }) && !log.some(function (c) { return c.kind === "setup-off"; })) {
      results.push({ id: ids2.join(","), file: file, action: "spine", ok: false, changes: log, skipped: skipped, reason: "改動太短（不到一個取樣間隔 " + T.fillLayers.sampleSec + " 秒），量不出變少，沒有寫出" });
      return;
    }
    var dest = path.join(outDir, "fixed", file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    // Keep the source's indentation so a diff shows only the change.
    var ind = /\n([ \t]+)"/.exec(text.slice(0, 4000));
    fs.writeFileSync(dest, (bom ? "﻿" : "") + (ind ? JSON.stringify(json, null, ind[1]) : JSON.stringify(json)));
    // The change list next to the fixed file: what to do in the .spine project, so the next export
    // from it keeps the fix (the card goes away once the fixed file is checked).
    var notes = dest.replace(/\.json$/i, "") + ".changes.txt";
    fs.writeFileSync(notes, "補改清單：" + file + "\n在 .spine 原檔照這些改，重新匯出才不會變回去。\n\n" + log.map(function (c) { return c.text; }).join("\n") +
      (skipped.length ? "\n\n沒有自動改（要美術決定）：\n" + skipped.join("\n") : "") + "\n");
    results.push({ id: ids2.join(","), file: file, action: "spine", ok: true, changes: log, skipped: skipped, reason: null, notes: path.relative(outDir, notes).split(path.sep).join("/"),
      hiddenDrawn: { before: hb, after: ha, unit: doc.design ? "層·秒" : "像素·秒" },
      checked: { animations: Object.keys(json.animations || {}).length, samples: Object.keys(after).length, sampleSec: T.fillLayers.sampleSec, alphaVisible: T.fillLayers.alphaVisible } });
  });
  return results;
}

module.exports = { apply: apply };
