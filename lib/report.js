// report.html from a findings.json object. Traditional Chinese.
// Sections by resource (Spine, atlas, image, audio), then by problem type. Each problem type says
// once how it costs, how the number is computed and when it is listed; each card shows the original
// picture, the asset, the problem with its numbers, the suggested change and what to expect.
// Pictures are the input's own files, copied next to the report (images/<relative path>); Spine
// cards crop the texture out of its atlas page. Words come from lib/catalog.js; numbers from the
// findings.
"use strict";
var fs = require("fs");
var path = require("path");
var { RULES, RISKS, ACTIONS } = require("./catalog");
var F = require("./frames");

var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
var r1 = function (x) { return Math.round(x * 10) / 10; };
var kb = function (b) { return b >= 1048576 ? r1(b / 1048576) + " MB" : Math.round(b / 1024) + " KB"; };
var base = function (p) { return String(p).split("/").pop(); };
var dirOf = function (p) { var s = String(p).split("/"); s.pop(); return s.join("/"); };
var pnum = function (f) { return Number(String(f.priority || "P3").slice(1)); };
var RES = [["spine", "Spine"], ["atlas", "圖集"], ["image", "圖片"], ["audio", "音訊"]];
// What the suggested fix does to the picture (findings.json visual).
var VIS = { same: "畫面不變", intended: "回到原本樣子", close: "畫面幾乎一樣", changes: "畫面會變" };
var VIS_AUDIO = { same: "聲音不變", close: "聽起來幾乎一樣" };
var visTag = function (f) { var w = (f.rule === "audio-size" && VIS_AUDIO[f.visual]) || VIS[f.visual]; return f.visual && w ? '<span class="vis ' + f.visual + '">' + w + "</span>" : ""; };
var RULE_ORDER = ["missing-region", "atlas-mismatch", "mesh-stripped", "fill-layers", "alpha-hidden", "batch-breaks", "setup-pose-hidden", "static-slots", "texture-size", "atlas-usage", "soft-downscale", "image-metadata", "locale-duplicates", "audio-size"];

// Order inside a priority: frame rate first, then memory, then download.
function weight(f) {
  var o = f.outcome || {};
  var lv = (3 - pnum(f)) * 1000;
  // Frame rate first: what the reference phone loses (fill-layers) or gets back (alpha-hidden).
  var r = (f.numbers || {}).refFps, hz = (r && r.hz) || 60;
  if (o.kind === "fill" && r) return lv + 300 + (f.rule === "alpha-hidden" ? Math.max(Math.max(r.fpsHidden || 0, r.fpsAlpha0 || 0, r.fps) - r.fps, r.gainAt ? r.gainAt.fpsHidden - r.gainAt.fps : 0) : hz - r.fps) * 10 + (o.layers || 0) * 0.1;
  if (o.kind === "fill") return lv + 300 + (o.layers || 0) * 10;
  if (o.kind === "draws") return lv + 280 + (o.from || 0);
  if (o.kind === "memory") return lv + 200 + (o.mb || 0);
  if (o.kind === "glitch") return lv + 150 + (o.layers || 0) * 10;
  return lv + 100 + (o.bytes || 0) / 1048576;
}

// Which resource section a finding belongs to: an image rule on an atlas page goes to the atlas.
function resourceOf(f) {
  var r = (RULES[f.rule] || {}).res || "image";
  if (r !== "image") return r;
  var w = f.where || {};
  if (f.rule === "soft-downscale" && w.regions) return "atlas";
  if ((f.rule === "texture-size" || f.rule === "image-metadata") && w.atlas) return "atlas";
  return "image";
}

function typeLabel(f) {
  var p = f.template || f.file;
  var ext = (/\.([a-z0-9]+)$/i.exec(p) || [])[1];
  if (f.rule === "locale-duplicates") return "語系資料夾";
  if (!ext) return "";
  ext = ext.toLowerCase();
  if (ext === "json") {
    // "3.7-from-3.8-from-4.0.62": a 3.7 JSON converted down from a 4.0.62 project through 3.8.
    var v = String((f.numbers || {}).spineVersion || "").split("-from-");
    var via = v.slice(1, -1).reverse();
    return "Spine " + (v[0] ? v[0] + " " : "") + "JSON" + (v.length > 1 ? "（原檔 " + v[v.length - 1] + "，" + (via.length ? "經 " + via.join("、") + " " : "") + "降到 " + v[0] + "）" : "");
  }
  if (ext === "skel") return "Spine 二進位";
  var name = { png: "PNG", jpg: "JPEG", jpeg: "JPEG", webp: "WebP", mp3: "MP3", ogg: "OGG", wav: "WAV", m4a: "M4A" }[ext] || ext.toUpperCase();
  return resourceOf(f) === "atlas" ? name + " 圖集頁" : name + (/^(mp3|ogg|wav|m4a)$/.test(ext) ? " 音效" : " 圖片");
}

// One original picture: a whole image, or a crop of an atlas page (upright when the page stores it
// rotated 90° counter-clockwise), with optional rectangles marked on it.
function pic(im) {
  var src = "images/" + im.file.split("/").map(encodeURIComponent).join("/");
  // view: a frame larger than the picture (an .atlas page bigger than its PNG); the rest stays empty.
  var V = !im.crop && im.view && (im.view.w > im.w || im.view.h > im.h) ? im.view : null;
  var c = im.crop || (V ? { x: 0, y: 0, w: V.w, h: V.h, rotate: false } : { x: 0, y: 0, w: im.w, h: im.h, rotate: false });
  var dw = c.rotate ? c.h : c.w, dh = c.rotate ? c.w : c.h;
  var bx = im.w > c.w ? c.x / (im.w - c.w) * 100 : 0, by = im.h > c.h ? c.y / (im.h - c.h) * 100 : 0;
  var inner = "background-image:url(&quot;" + esc(src) + "&quot;);background-size:" + (im.w / c.w * 100) + "% " + (im.h / c.h * 100) + "%;background-position:" + (V ? "0 0" : bx + "% " + by + "%") + ";";
  if (c.rotate) inner += "width:" + (dh / dw * 100) + "%;height:" + (dw / dh * 100) + "%;left:50%;top:50%;transform:translate(-50%,-50%) rotate(90deg);";
  else inner += "inset:0;";
  var marks = (im.marks || []).length ? '<svg viewBox="' + c.x + " " + c.y + " " + c.w + " " + c.h + '" preserveAspectRatio="none">' + im.marks.map(function (m) {
    return '<rect x="' + m.x + '" y="' + m.y + '" width="' + m.w + '" height="' + m.h + '"/>';
  }).join("") + "</svg>" : "";
  // Glow pictures are drawn added onto what is behind: shown on black. Tiny textures are shown
  // as pixels, not blurred.
  var cls = "frame" + (im.blend === "additive" || im.blend === "screen" ? " add" : "") + (dw <= 16 && dh <= 16 ? " px" : "");
  return '<span class="' + cls + '" style="aspect-ratio:' + dw + " / " + dh + ";--r:" + (dw / dh) + '"><span class="tex" style="' + inner + '">' + marks + "</span></span>";
}

function pics(f, have) {
  var list = (f.images || []).filter(function (im) { return im && im.file && im.w && im.h && have[im.file]; });
  if (!list.length) return '<div class="pics"><span class="noimg">' + esc(typeLabel(f).split(" ")[0] || "—") + "</span></div>";
  return '<div class="pics">' + list.map(function (im) {
    var label = (im.label || base(im.file)) + (im.note ? "（" + im.note + "）" : "") + (im.view ? "（框超出圖片的部分＝PNG 裡沒有）" : "");
    return '<figure class="pv" tabindex="0">' + pic(im) + "<figcaption>" + esc(label) + "</figcaption>" +
      '<span class="pop">' + pic(im) + '<span class="cap">' + esc(label) + (im.crop ? "（貼圖 " + (im.crop.rotate ? im.crop.h + "×" + im.crop.w : im.crop.w + "×" + im.crop.h) + "，取自 " + esc(base(im.file)) + "）" : "（" + im.w + "×" + im.h + "）") + "</span></span></figure>";
  }).join("") + "</div>";
}

// When a skeleton is over the line, in seconds and in frames (the timeline is read in frames):
// the whole animation, a moment, or spans.
// Frames from seconds at the skeleton's fps; a JSON exported without it is read at 30 (said once at
// the top of the page).
function frameOf(n) { var fps = F.fpsOf(n); return function (t) { return F.at(t, fps); }; }
function spans(n, label, anim, step) {
  var w = n.windows || [];
  if (!w.length) return "";
  var dur = n.animSec != null ? n.animSec : n.windowsAnimSec, fr = frameOf(n);
  var head = label + (anim ? "（動畫 " + anim + "）" : "") + "：";
  if (w.length === 1 && w[0].from <= 0.01 && dur != null && w[0].to >= dur - 0.01) return head + "整段都是（第 0–" + fr(dur) + " 幀，0–" + dur + " 秒）。";
  return head + w.slice(0, 3).map(function (x) {
    var brief = x.to - x.from <= (step || 0.1) + 1e-6;
    return "第 " + fr(x.from) + "–" + fr(x.to) + " 幀（" + x.from + "–" + x.to + " 秒" + (brief ? "，一下就過" : "") + "）";
  }).join("、") + (w.length > 3 ? " 等 " + w.length + " 段" : "") + "。";
}

// The problem, technically, with its numbers.
function problem(f, doc) {
  var n = f.numbers || {}, T = doc.thresholds || {};
  var bpp = (T.runtime || {}).bytesPerPixel || 4;
  var parts = [f.title + "。"];
  if (f.rule === "fill-layers" && n.byImage) {
    var big = n.byImage.filter(function (e, i) { return i === 0 || e.layers >= n.byImage[0].layers * 0.2; }).slice(0, 3);
    var tinyTex = function (e) { return e.texW && e.texW * e.texH <= 256; };
    parts.push("占最多的：" + big.map(function (e) {
      // A tiny texture stretched over the screen is a dimming base or a black cut: it is meant to cover.
      if (tinyTex(e) && (e.screensMax || 0) >= 1) return e.image + (e.pieces > 1 ? " ×" + e.pieces + " 片" : "") + "（" + e.texW + "×" + e.texH + " 小圖拉滿畫面，多半是壓暗底或黑幕，本來就占 1 層；共約 " + e.layers + " 層）";
      var sc = e.scaleMax != null && e.scaleMax >= 1.5 ? "，從貼圖到畫面放大 " + (e.scaleMin != null && Math.round(e.scaleMin) !== Math.round(e.scaleMax) ? Math.round(e.scaleMin) + "–" + Math.round(e.scaleMax) : Math.round(e.scaleMax)) + " 倍" : "";
      return e.image + (e.pieces > 1 ? " ×" + e.pieces + " 片" : "") + "（" + (e.texW ? "貼圖 " + e.texW + "×" + e.texH : "") + sc + (e.overScreen ? "，其中 " + e.overScreen + " 片比整個畫面大" : "") + "，共約 " + e.layers + " 層）";
    }).join("、") + "。");
    // A piece drawn bigger than the screen covers all of it: one layer however big. Tiny textures
    // (16×16 or less) are stretched on purpose, so they are not named here.
    var huge = (n.byImage || []).filter(function (e) { return e.overScreen && e.scaleMax >= 8 && !(e.texW && e.texW * e.texH <= 256); })
      .sort(function (a, b) { return (b.screensMax || 0) - (a.screensMax || 0); })[0];
    // The magnification is from the packed texture; Spine shows it times the atlas pack scale.
    if (huge && huge.screensMax >= 2) parts.push(huge.image + " 最大約 " + Math.round(huge.screensMax) + " 個畫面大（貼圖放大約 " + Math.round(huge.scaleMax) + " 倍" + (n.packScale && n.packScale < 0.95 ? "：骨骼和附件的縮放乘起來約 " + Math.round(huge.scaleMax * n.packScale) + " 倍，貼圖又在匯出時被 Texture Packer 的 Scale " + n.packScale + " 縮小" : "") + "），最多算 1 層，縮到比畫面小也只少一點。");
    // The pieces bigger than the screen, by slot, with the frames they are: keyed off there, each is
    // one layer less (the full list folds out under the card).
    var bm = bigMerged(f, doc), bfps = F.fpsOf(n);
    if (bm.length) {
      parts.push("比畫面大的 " + n.bigCount + " 片，在這些幀關掉，每片少 1 層" + (bm.some(function (b) { return b.merged; }) ? "（已跟「用透明度藏圖」同一片的 key 合併）" : "") + "：" + bm.slice(0, 5).map(function (b) {
        return named(b.slot, b.image) + spanKeys(b.spans, bfps);
      }).join("；") + (n.bigCount > 5 ? " 等，完整清單在下面" : "") + "。");
      var gone = bm.filter(function (b) { return b.visible != null && b.visible <= 0.3; });
      if (gone.length) parts.push("合起來有 " + gone.length + " 片只剩不到 0.3 秒看得到，等於刪掉：可以改成 1–2 片比較不透明的全螢幕霧，看起來接近、層數少很多。");
    }
    if ((n.others || []).length) parts.push("其他也超過 " + ((T.fillLayers || {}).list || 1.5) + " 層的動畫：" + n.others.map(function (x) { return x.anim + "（最高 " + x.layers + " 層" + (x.overSec ? "，超過 " + x.overSec + " 秒" : "") + (x.bigCount ? "；比畫面大的 " + x.bigCount + " 片，關掉約剩 " + x.afterBig + " 層" : "") + "）"; }).join("、") + "。" + (n.others.some(function (x) { return x.bigCount; }) ? "這些動畫的片要在各自的動畫裡關。" : ""));
    if (n.glowLayers) parts.push("加色或濾色的約 " + n.glowLayers + " 層。");
    // Invisible pieces are drawn too, but not counted above; what is really drawn is both.
    parts.push(spans(n, "超過 " + ((T.fillLayers || {}).list || 1.5) + " 層的時段", n.anim, (T.fillLayers || {}).sampleSec));
    if (n.hiddenAtPeak >= 0.1) parts.push("同一時刻另有約 " + n.hiddenAtPeak + " 層看不到卻還在畫（見「用透明度藏圖」），實際在畫約 " + r1(n.peakLayers + n.hiddenAtPeak) + " 層。");
  } else if (f.rule === "alpha-hidden") {
    var all = n.slots || [];
    var nAuto = n.autoCount || 0, nHand = n.manualCount || 0, nSkip = n.noFixCount || 0;
    parts.push([nAuto ? "可自動改 " + nAuto + " 處" : "", nHand ? "曲線淡出要手改 " + nHand + " 處" : "", nSkip ? "只是淡出淡入經過 0、不用改 " + nSkip + " 處" : ""].filter(Boolean).join("、") + "。");
    var col = n.collapse || [];
    if (col.length) parts.push("其中 " + col.slice(0, 3).map(function (c) { return c.slot; }).join("、") + (col.length > 3 ? " 等 " + col.length + " 個" : "") + " slot 在多段動畫整段都看不到：改成 SETUP 關掉、只在會出現的動畫第 0 幀補開，不用每段各關一次。");
    if (n.handKeys && (nAuto || nHand)) parts.push("照下面的清單，原檔要設約 " + n.handKeys + " 個 key。");
    var ex = all.filter(function (s) { return s.kind === "auto" || s.kind === "curved"; })[0];
    if (ex) parts.push("例：" + ex.anim + " 的 " + ex.slot + (ex.image && ex.image !== ex.slot ? "（圖 " + ex.image + "）" : " ") + hiddenKeys(ex, F.fpsOf(n)) + "。");
    parts.push(spans(n, "看不到卻還在畫的超過 " + ((T.fillLayers || {}).list || 1.5) + " 層的時段", n.windowsAnim, (T.fillLayers || {}).sampleSec));
  } else if (f.rule === "setup-pose-hidden") {
    var how = { attachment: "動畫用附件 key 關掉", alpha: "動畫用 alpha 0 藏起來", mixed: "部分動畫用 alpha 0 藏起來" };
    parts.push((n.slots || []).slice(0, 3).map(function (s) { return s.slot + "（圖 " + (s.image || s.attachment) + "，" + (how[s.hiddenBy] || "") + "）"; }).join("、") + "。");
  } else if (f.rule === "batch-breaks") {
    var top = (n.top || [])[0];
    var tag = function (slot, img) { return slot + (img && img !== slot ? "（圖 " + img + "）" : ""); };
    var segs = n.segments || [];
    if (segs.length) {
      // Draw order as Spine lists it: one entry per draw call, its first slot and blend; the page
      // only when the skeleton uses more than one.
      var pages = segs.map(function (s) { return s.page; }).filter(function (v, i, a) { return v != null && a.indexOf(v) === i; });
      var BZ = { normal: "一般", additive: "加色", screen: "濾色", multiply: "色彩增值" };
      parts.push("繪製順序（每段一個 draw call）：" + segs.slice(0, 8).map(function (s) {
        return s.slot + (s.n > 1 ? " 等 " + s.n + " 個" : "") + " " + (BZ[s.blend] || s.blend) + (pages.length > 1 && s.page ? "［" + s.page + "］" : "");
      }).join(" → ") + (n.draws > 8 ? " → …（前 8 段／共 " + n.draws + " 段）" : "") + "。");
    } else if (top) parts.push("最多的是" + top[0] + "（" + top[1] + " 次）" + ((n.edges || []).length ? "，例如 " + n.edges.slice(0, 2).map(function (e) { return tag(e.from, e.fromImage) + " → " + tag(e.to, e.toImage); }).join("、") : "") + "。");
  } else if (f.rule === "static-slots") {
    var gs = n.groups || [];
    if (gs.length) parts.push("可以合的" + (gs.length > 1 ? "（每組合成一張）" : "") + "：" + gs.slice(0, 3).map(function (g) { return g.slots.map(function (s) { return s.slot + (s.image && s.image !== s.slot ? "（圖 " + s.image + "）" : ""); }).join(" + "); }).join("；") + (gs.length > 3 ? " 等 " + gs.length + " 組" : "") + "。");
  } else if (f.rule === "texture-size") {
    parts.push(n.w + " × " + n.h + " × " + bpp + " bytes = " + n.gpuMb + " MB。" + (f.detail || ""));
  } else if (f.rule === "atlas-usage" && n.used == null && n.regions) {
    parts.push("例：" + n.regions.slice(0, 3).map(function (x) { return x.name + " " + x.w + "×" + x.h + (x.cw ? " → 有畫的只有 " + x.cw + "×" + x.ch : "（全透明）"); }).join("、") + (n.regions.length > 3 ? " 等" : "") + "。");
  } else if (f.rule === "soft-downscale") {
    parts.push(n.regions ? "例：" + n.regions.slice(0, 3).map(function (x) { return x.name + " " + x.w + "×" + x.h + "（PSNR " + x.psnr + " dB）"; }).join("、") + (n.regions.length > 3 ? " 等" : "") + "。" : "PSNR " + n.psnr + " dB。");
  } else if (f.rule === "audio-size" && n.files) {
    parts.push((n.files.length > 6 ? "例：" : "檔案：") + n.files.slice(0, 6).map(function (x) { return base(x.file) + "（" + x.sec + " 秒）"; }).join("、") + (n.files.length > 6 ? " 等，完整清單在下面" : "") + "。");
  } else if (f.rule === "atlas-usage" && n.used != null) {
    parts.push("頁面 " + n.w + " × " + n.h + " × " + bpp + " bytes = " + n.gpuMb + " MB，" + n.regions + " 個區塊只占 " + Math.round(n.used * 100) + "%。");
  } else if (f.rule === "audio-size" && n.sec != null) {
    parts.push(n.sec + " 秒 × " + ((T.runtime || {}).audioDecodeRate || 48000) + " Hz × " + n.channels + " 聲道 × " + ((T.runtime || {}).audioBytesPerSample || 4) + " bytes ≈ " + n.decodedMb + " MB。");
  } else if (f.detail) parts.push(f.detail);
  return parts.join("");
}

// The suggested change: the rule's usual fix, what the tool can do, and one note when a risk
// changes how the fix is made.
function advice(f, doc, common) {
  var c = RULES[f.rule] || {};
  var a = (f.actions || []).filter(function (x) { return x.auto; })[0];
  var out = esc(typeof c.fix === "function" ? c.fix(f) : (c.fix || ""));
  // The engine's own setting for the action, when the adapter knows it.
  var en = (f.actions || []).map(function (x) { return ((doc || {}).actionNotes || {})[x.action]; }).filter(Boolean)[0];
  if (en) out += "<br>" + esc(en);
  // A row that stands for several language folders: every one of them is changed.
  if (f.variants && f.variants.length > 1 && f.rule !== "locale-duplicates") {
    var cs = f.contents || [];
    var cname = function (c) { return c.locales.length > 2 ? c.locales[0] + " 等 " + c.locales.length + " 個" : c.locales.join("、"); };
    out += "<br>要改的語系資料夾：" + esc(f.variants.join("、")) + (cs.length > 1 ? "，共 " + cs.length + " 種內容（" + esc(cs.map(cname).join("｜")) + "），每種改一次、相同的複製" : "，內容都一樣，改一份再複製") + "。" +
      (a ? "自動修正會一起改這 " + f.variants.length + " 個語系。" : "");
  }
  if (a && a.unattended) out += '<br><span class="tool">工具可無損處理（' + esc(ACTIONS[a.action] || a.action) + "）：執行 fix，或用編號 <code>" + esc(f.id) + "</code> 執行 apply。</span>";
  else if (a && !(f.numbers || {}).route) out += '<br><span class="tool">工具可自動改：編號 <code>' + esc(f.id) + "</code>，見上方「可以自動修正的項目」。</span>";
  var note = (f.risks || []).map(function (k) { return RISKS[k]; }).filter(function (x) { return x && (common || []).indexOf(x) < 0; })[0];
  if (note) out += '<br><span class="warn">注意：' + esc(note) + "</span>";
  return out;
}

// 預期 for a computed saving; 目標 when the text is a threshold to reach by hand.
// Frame rate on the reference phone (thresholds fps): one definition for every card.
function stdLine(T) {
  var R = (T || {}).fps;
  if (!R) return "";
  var room = R.layersAt60 - R.baseLayers, ex = room + 2;
  return "一格塗 " + R.layersAt60 + " 層全螢幕剛好 " + R.hz + " fps；背景占 " + R.baseLayers + " 層，骨架只剩 " + room + " 層，超過就變慢（骨架 " + ex + " 層 → " + Math.round(R.hz * R.layersAt60 / (R.baseLayers + ex)) + " fps）。1 層＝塗滿畫面一次，透明的地方也算，看不到卻還掛著的圖也算。這裡的 fps 是手機每秒畫出幾張畫面，不是 Spine 動畫的 fps。";
}
// The headline of a fill-layers or alpha-hidden card: one frame-rate line per skeleton (the same
// on both cards): now, with the invisible pictures keyed off, with the pieces bigger than the screen
// off too, and what is still over the line.
function hit(f, T) {
  var n = f.numbers || {}, r = n.refFps, R = (T || {}).fps;
  if (!r || !R) return "";
  // The setup pose is one frame and not in the samples: its card keeps the layer text.
  if (f.rule === "fill-layers" && n.anim == null) return "";
  var hz = R.hz, at = "動畫「" + r.anim + "」第 " + r1(r.t) + " 秒";
  var low = "最低 <b>" + r.fps + " fps</b>（" + at + (r.slowSec ? "，低於 " + hz + " fps 約 " + r.slowSec + " 秒" : "") + "）";
  var room = "最重的一刻用掉 " + r1(r.used) + "／" + r.perFrame + " 層，再多 " + r1(Math.max(0, r.perFrame - r.used)) + " 層就會掉";
  var hid = r.fpsHidden != null && r.fpsHidden > r.fps, big = r.fpsBig != null && r.fpsBig > (hid ? r.fpsHidden : r.fps);
  var rest = r.needLayers > 0 ? "；回到 " + hz + " fps 還要再少約 " + r.needLayers + " 層" : "";
  if (f.rule === "fill-layers") {
    if (r.fps >= hz) return hz + " fps：" + room;
    return low + (hid ? "；先關掉看不到的圖 → " + r.fpsHidden + " fps" : "") + (big ? "；" + (hid ? "再" : "") + "關掉比畫面大的片 → " + r.fpsBig + " fps" : "") + rest;
  }
  if (f.rule === "alpha-hidden") {
    var off = r1(n.fixPeakLayers || n.peakLayers || 0);
    // The moment keying off gives back the most, then the lowest over the whole skeleton after it.
    var g = r.gainAt;
    if (g) {
      var whole = r.fpsHidden >= hz ? "，整個骨架都回到 " + hz + " fps" : "；整個骨架最低" + (r.fpsHidden > r.fps ? "變 " + r.fpsHidden + " fps" : "還是 " + r.fps + " fps") + "（動畫「" + r.hidAnim + "」，是看得到的疊層，見「同時疊太多層」）";
      return "現在" + low + "；關掉看不到的圖：<strong>動畫「" + g.anim + "」第 " + r1(g.t) + " 秒 " + g.fps + " → " + g.fpsHidden + " fps</strong>" + whole;
    }
    if (r.fpsAlpha0 != null && r.fpsAlpha0 > r.fps) return "照現在不用改；要省的話，把淡出的尾段改成 0 再關：" + r.fps + " → " + r.fpsAlpha0 + " fps";
    if (r.fps >= hz) return hz + " fps，不影響：" + room + "；關掉後同一刻最多少塗" + (off < 0.1 ? "不到 0.1" : " " + off) + " 層";
    return low + "；最重的那一刻不是這些圖，關掉後最低 fps 不變";
  }
  return "";
}
function expect(f) {
  var t = (f.outcome || {}).text || "";
  if (/^目標：/.test(t)) return { label: "目標", text: t.replace(/^目標：/, "") };
  return { label: "預期", text: t };
}

function wherePath(f) {
  var w = f.where || {};
  var p = f.rule === "locale-duplicates" ? (f.template || f.file) : dirOf(f.template || f.file);
  var bits = [p];
  var nn = f.numbers || {};
  if (w.anim) bits.push("動畫 " + w.anim + (w.t != null ? " 第 " + frameOf(nn)(w.t) + " 幀（" + w.t + " 秒）" : ""));
  if (f.variants) bits.push(f.variants.length + " 個語系" + (f.contents && f.contents.length > 1 ? "（" + f.contents.length + " 種內容，顯示最嚴重的那種）" : ""));
  if (f.numbers && f.numbers.sameAs && f.numbers.sameAs.length) bits.push("另有 " + f.numbers.sameAs.length + " 份內容相同：" + f.numbers.sameAs.slice(0, 3).join("、"));
  if (f.rule === "audio-size" && w.files) {
    var dirs = [];
    w.files.forEach(function (x) { var d = dirOf(x); if (dirs.indexOf(d) < 0) dirs.push(d); });
    bits = [w.files.length + " 個檔案，在 " + dirs.slice(0, 3).join("、") + (dirs.length > 3 ? " 等 " + dirs.length + " 個資料夾" : "")];
  }
  return bits.join(" · ");
}

// How a finding's numbers relate to the others on the same asset. Visible layers and layers drawn
// while invisible are different pieces at a moment: what is drawn is both together. Memory savings
// on one picture overlap.
function relNote(f, byId) {
  var rules = (f.related || []).map(function (id) { return (byId[id] || {}).rule; });
  var has = function (r) { return rules.indexOf(r) >= 0; };
  var mem = ["atlas-usage", "soft-downscale", "texture-size"];
  if (mem.indexOf(f.rule) >= 0 && mem.some(function (r) { return r !== f.rule && has(r); })) return "（同一張圖的記憶體可省量會重疊，不能相加）";
  return "";
}

// Spans as keys: "第 0 幀關、第 10 幀開". Off frames round up and on frames down (lib/frames.js): a key
// on them hides nothing that can be seen. A span to the end has no "on" key.
function spanKeys(spans, fps) {
  return (spans || []).map(function (x) {
    return "第 " + F.off(x.from, fps) + " 幀關" + (x.to == null ? "" : "、第 " + F.on(x.to, fps) + " 幀開") + (x.curved ? "（曲線，約略）" : "");
  }).join("、");
}
function hiddenKeys(s, fps) { return s.whole ? "整段都關（第 0 幀關）" : spanKeys(s.invisible, fps); }
// Spans [from, to] (to null: the end) put together: overlapping or touching ones (a frame apart) become one.
function unionSpans(list, dur) {
  var xs = list.map(function (x) { return { from: x.from, to: x.to == null ? dur : x.to, curved: !!x.curved }; }).sort(function (a, b) { return a.from - b.from; });
  var out = [];
  xs.forEach(function (x) { var l = out[out.length - 1]; if (l && x.from <= l.to + 0.034) { l.to = Math.max(l.to, x.to); l.curved = l.curved || x.curved; } else out.push(Object.assign({}, x)); });
  return out.map(function (x) { return { from: x.from, to: dur != null && x.to >= dur - 0.005 ? null : x.to, curved: x.curved }; });
}
// The other card of the same asset (fill-layers and alpha-hidden key the same slots).
function sibling(f, doc, rule) { return (doc.findings || []).filter(function (g) { return g.rule === rule && g.group === f.group; })[0] || null; }
// Pieces bigger than the screen in the peak animation, their spans put together with the hidden
// spans of the same slot there: one set of keys per slot, and how long it is still seen.
function bigMerged(f, doc) {
  var n = f.numbers || {}, dur = n.animSec, ah = sibling(f, doc, "alpha-hidden"), hid = {};
  ((ah && ah.numbers.slots) || []).forEach(function (s) { if (s.kind === "auto" || s.kind === "curved") hid[s.slot + "|" + s.anim] = s; });
  return (n.bigSlots || []).map(function (b) {
    var h = hid[b.slot + "|" + n.anim];
    var spans = unionSpans((b.windows || []).concat(h ? (h.whole ? [{ from: 0, to: null }] : h.invisible || []) : []), dur);
    var off = spans.reduce(function (s, x) { return s + ((x.to == null ? dur : x.to) - x.from); }, 0);
    return { slot: b.slot, image: b.image, spans: spans, merged: !!h, visible: dur != null ? Math.max(0, dur - off) : null };
  });
}
var named = function (slot, image) { return slot + (image && image !== slot ? "（圖 " + image + "）" : " "); };

// Every hidden item as keys to set in the .spine project: slots hidden in many animations folded,
// then by animation in timeline order, animations with the same keys on one line; the ones to leave
// as they are at the end. Every piece bigger than the screen, by picture, with the merged keys.
function itemList(f, doc) {
  var n = f.numbers || {};
  if (f.rule === "alpha-hidden") {
    var all = n.slots || [], fps = F.fpsOf(n);
    if (all.length < 2) return "";
    var collapse = n.collapse || [], folded = {};
    collapse.forEach(function (c) { folded[c.slot] = 1; });
    var fl = sibling(f, doc, "fill-layers"), inFill = {};
    if (fl) (fl.numbers.bigSlots || []).forEach(function (b) { inFill[b.slot + "|" + fl.numbers.anim] = 1; });
    var act = all.filter(function (s) { return (s.kind === "auto" || s.kind === "curved") && !(s.whole && folded[s.slot]); });
    var skip = all.filter(function (s) { return s.kind === "dip" || s.kind === "faint"; });
    var order = [], byAnim = {};
    act.forEach(function (s) { if (!byAnim[s.anim]) { byAnim[s.anim] = []; order.push(s.anim); } byAnim[s.anim].push(s); });
    var first = function (s) { return s.whole ? 0 : ((s.invisible || [])[0] || {}).from || 0; };
    var item = function (s, a) { return esc(named(s.slot, s.image) + hiddenKeys(s, fps) + (s.kind === "curved" ? "［手改］" : "") + (inFill[s.slot + "|" + a] ? "［疊層卡另要關，照疊層卡的合併版］" : "")); };
    var lines = [], byText = {};
    order.forEach(function (a) {
      var text = byAnim[a].sort(function (p, q) { return first(p) - first(q); }).map(function (s) { return item(s, a); }).join("；");
      if (byText[text]) byText[text].push(a); else { byText[text] = [a]; lines.push(text); }
    });
    var bySlot = {}, slotOrder = [];
    skip.forEach(function (s) { if (!bySlot[s.slot]) { bySlot[s.slot] = []; slotOrder.push(s.slot); } bySlot[s.slot].push(s.anim); });
    return '<details class="more"><summary>' + (act.length || collapse.length ? "原檔改法清單：要設約 " + (n.handKeys != null ? n.handKeys : act.length) + " 個 key" + (skip.length ? "、不用改 " + skip.length + " 處" : "") + "（相同的動畫合成一行）" : "清單：不用改 " + skip.length + " 處") + "</summary><ul>" +
      (collapse.length ? "<li><b>多段動畫整段都看不到</b>（SETUP 模式點掉附件的 visibility dot，只在會出現的動畫第 0 幀 key 開）：" + esc(collapse.map(function (c) { return named(c.slot, c.image) + c.whole + " 段整段看不到，" + (c.keyOnIn.length ? "在 " + c.keyOnIn.join("、") + " 第 0 幀 key 開" : "沒有會出現的動畫"); }).join("；")) + "</li>" : "") +
      lines.map(function (t) { return "<li><b>" + esc(byText[t].join("、")) + "</b>：" + t + "</li>"; }).join("") +
      (slotOrder.length ? "<li>不用改（只是淡出淡入經過 0；要省得先把那段 alpha 改成 0 再關，會改變觀感）：" + esc(slotOrder.map(function (k) { return k + "（" + bySlot[k].join("、") + "）"; }).join("、")) + "</li>" : "") + "</ul></details>";
  }
  if (f.rule === "fill-layers" && (n.bigSlots || []).length > 5) {
    var bm = bigMerged(f, doc), fps2 = F.fpsOf(n), byImg = {}, imgs = [];
    bm.forEach(function (b) { var k = b.image || b.slot; if (!byImg[k]) { byImg[k] = []; imgs.push(k); } byImg[k].push(b); });
    return '<details class="more"><summary>比畫面大的 ' + n.bigCount + " 片的 key（動畫 " + esc(n.anim) + "，依圖）</summary><ul>" +
      imgs.map(function (k) { return "<li><b>" + esc(k) + "</b>：" + esc(byImg[k].map(function (b) { return b.slot + " " + spanKeys(b.spans, fps2) + (b.merged ? "（含藏圖）" : ""); }).join("；")) + "</li>"; }).join("") +
      "</ul>" + (n.bigCount > n.bigSlots.length ? '<p class="note">只列前 ' + n.bigSlots.length + " 片。</p>" : "") + "</details>";
  }
  return "";
}

// Every file of a merged audio card, folded, when the text names only some.
function fullList(f) {
  var files = (f.numbers || {}).files;
  if (f.rule !== "audio-size" || !files || files.length <= 6) return "";
  return '<details class="more"><summary>全部 ' + files.length + " 個檔案</summary><ul>" + files.map(function (x) { return "<li>" + esc(x.file) + "（" + x.sec + " 秒）</li>"; }).join("") + "</ul></details>";
}

function card(f, doc, byId, have, common) {
  var e = expect(f);
  var me = base(f.template || f.file);
  var also = (f.related || []).map(function (id) {
    var g = byId[id]; if (!g) return "";
    var other = base(g.template || g.file);
    return '<a href="#f-' + esc(id) + '">' + esc(g.priority + " " + ((RULES[g.rule] || {}).name || g.rule) + (other !== me ? "（" + other + "）" : "")) + "</a>";
  }).filter(Boolean);
  var name = f.rule === "audio-size" && (f.where || {}).files ? "左右聲道相同的音效" : base(f.template || f.file);
  // Every card has its pictures in the left column, long thin ones too (hover shows them large).
  return '<article class="card" id="f-' + esc(f.id) + '">' + pics(f, have) +
    '<div class="body"><div class="head"><span class="lv ' + esc(f.priority) + '">' + esc(f.priority) + '</span><b class="name">' + esc(name) + '</b><span class="type">' + esc(typeLabel(f)) + "</span>" + visTag(f) + "</div>" +
    '<div class="path">' + esc(wherePath(f)) + "</div>" +
    "<dl><dt>問題</dt><dd>" + (function () { var h = hit(f, doc.thresholds); return h ? '<div class="hit">' + esc(h).replace(/&lt;(\/?)(b|strong)&gt;/g, "<$1$2>") + '</div><div class="fine">' + esc(problem(f, doc)) + "</div>" : esc(problem(f, doc)); })() + fullList(f) + itemList(f, doc) + "</dd>" +
    "<dt>建議</dt><dd>" + advice(f, doc, common) + "</dd>" +
    "<dt>" + e.label + "</dt><dd>" + esc(e.text) + "</dd></dl>" +
    '<div class="also">' + (also.length ? "同素材另有：" + also.join("、") + esc(relNote(f, byId)) + "　" : "") + "編號 " + esc(f.id) + "</div>" +
    "</div></article>";
}

// The input's own picture files the report shows; copied by cli.js into <out>/images/.
function imageFiles(doc) {
  var seen = {};
  doc.findings.forEach(function (f) { if (!f.held) (f.images || []).forEach(function (im) { if (im && im.file) seen[im.file] = 1; }); });
  return Object.keys(seen);
}
function copyImages(root, doc, outDir) {
  var have = {};
  imageFiles(doc).forEach(function (rel) {
    var src = path.join(root, rel), dest = path.join(outDir, "images", rel);
    if (path.relative(path.join(outDir, "images"), dest).startsWith("..")) return;
    try { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.copyFileSync(src, dest); have[rel] = 1; } catch (e) { /* missing source: no picture */ }
  });
  return have;
}

// What to do first: one row per asset (a skeleton with its atlas pages, or one file), the most
// urgent first, in the same order as the cards (weight). A picture that shows wrong is pinned on
// top and does not take one of the rows.
var FIRST_ROWS = 5;
function brief(f) {
  var n = f.numbers || {}, o = f.outcome || {};
  var rf = n.refFps, hz = (rf && rf.hz) || 60;
  if (f.rule === "fill-layers" && rf) return rf.fps >= hz ? "疊層 " + r1(n.peakLayers) + " 層，不掉幀" : "疊層：" + (rf.fpsBig != null && rf.fpsBig > Math.max(rf.fps, rf.fpsHidden || 0) ? "關掉比畫面大的片 → " + rf.fpsBig + " fps" + (rf.needLayers > 0 ? "，" : "") : "") + (rf.needLayers > 0 ? "回到 " + hz + " 還要少約 " + rf.needLayers + " 層" : "");
  if (f.rule === "alpha-hidden" && rf) { var kk = [n.autoCount ? n.autoCount + " 處自動" : "", n.manualCount ? n.manualCount + " 處手改" : ""].filter(Boolean).join("、"); var ga = rf.gainAt; return rf.fpsHidden != null && rf.fpsHidden > rf.fps ? "藏圖：關掉看不到的圖 → " + rf.fpsHidden + " fps" + (kk ? "（" + kk + "）" : "") : ga ? "藏圖：關掉後動畫「" + ga.anim + "」那段 " + ga.fps + " → " + ga.fpsHidden + " fps" + (kk ? "（" + kk + "）" : "") : "藏圖 " + r1(n.peakLayers) + " 層，不影響 fps"; }
  if (f.rule === "fill-layers") return "疊 " + r1(n.peakLayers) + " 層" + (n.afterBig != null ? "，關掉比畫面大的 " + n.bigCount + " 片約剩 " + n.afterBig + " 層" : "");
  if (f.rule === "alpha-hidden") { var k = [n.autoCount ? n.autoCount + " 處自動" : "", n.manualCount ? n.manualCount + " 處手改" : ""].filter(Boolean).join("、"); return "藏圖 " + r1(n.peakLayers) + " 層" + (k ? "（" + k + "）" : ""); }
  if (f.rule === "batch-breaks") return "draw call " + n.draws + " 次";
  if (f.rule === "setup-pose-hidden") return "初始姿勢可能閃一下";
  if (f.rule === "atlas-mismatch") return "PNG 和 .atlas 對不上，整組重新匯出";
  if (f.rule === "missing-region") return n.count + " 個附件找不到圖";
  if (f.rule === "mesh-stripped") return n.count + " 個 mesh 的圖被裁過、可能拉伸（最多差 " + Math.round((n.maxShare || 0) * 100) + "%）";
  if (f.rule === "audio-size") return n.sameChannels ? "左右聲道相同，轉單聲道" : "解碼後 " + n.decodedMb + " MB";
  return ((RULES[f.rule] || {}).name || f.rule) + (o.mb ? "（少約 " + o.mb + " MB）" : "");
}
function scopeOf(p) {
  var s = String(p).split("/");
  return s.slice(0, 2).concat(s[2] === "*" ? ["*"] : []).join("/");
}
function whereTo(list) {
  var r = list.map(function (f) { return (f.numbers || {}).route; }).filter(Boolean)[0];
  if (r) return r.kind === "source" ? "Spine 原檔，一起改、重新匯出一次" : r.kind === "apply-rerun" ? "自動修正 " + r.ids.join(",") + "，每次重新匯出後重跑" : "自動修正 " + r.ids.join(",") + "，再補回原檔";
  var c = RULES[list[0].rule] || {};
  var t = typeof c.fix === "function" ? c.fix(list[0]) : (c.fix || "");
  var i = t.indexOf("：");
  return i > 0 && i < 24 ? t.slice(0, i).replace(/（[^）]*）$/, "") : "—";
}
function copiesOf(f) {
  if (f.variants && f.variants.length > 1) return f.variants.length + " 個語系" + (f.contents && f.contents.length > 1 ? "（" + f.contents.length + " 種內容）" : "");
  var same = (f.numbers || {}).sameAs || [];
  return same.length ? (same.length + 1) + " 份相同" : "1";
}
function firstTable(doc, byId) {
  var R = (doc.thresholds || {}).fps || {}, hz = R.hz || 60, fpsHead = "最低 fps";
  var groups = {};
  doc.findings.forEach(function (f) { var k = f.group || f.template || f.file; (groups[k] = groups[k] || []).push(f); });
  var rows = Object.keys(groups).map(function (k) {
    var list = groups[k].slice().sort(function (a, b) { return weight(b) - weight(a); });
    var broken = list.some(function (f) { return (f.rule === "missing-region" || f.rule === "atlas-mismatch") && f.priority === "P0"; });
    return { list: list, top: list[0], best: Math.min.apply(null, list.map(pnum)), w: weight(list[0]), broken: broken };
  });
  var pinned = rows.filter(function (r) { return r.broken; });
  var rest = rows.filter(function (r) { return !r.broken; }).sort(function (a, b) { return b.w - a.w; });
  var shown = rest.filter(function (r) { return r.best <= 2; }).slice(0, FIRST_ROWS);
  if (!pinned.length && !shown.length) return "";
  var left = rest.filter(function (r) { return shown.indexOf(r) < 0; });
  var tr = function (r) {
    var f = r.top, p = "P" + r.best;
    var todo = r.list.filter(function (g) { return g.priority !== "P3" || r.best === 3; }).slice(0, 3).map(function (g) { return esc(brief(g)) + visTag(g); });
    var fr = r.list.map(function (g) { return ((g.numbers || {}).refFps || {}).fps; }).filter(function (x) { return x != null; });
    var low = fr.length ? Math.min.apply(null, fr) : null;
    return "<tr><td><a href=\"#f-" + esc(f.id) + "\">" + esc(base(f.template || f.file)) + "</a></td><td>" + esc(scopeOf(f.template || f.file)) + '</td><td><span class="lv ' + p + '">' + p + "</span>" + (r.broken ? "<br>顯示錯" : "") + "</td><td>" + (low == null ? "—" : low >= hz ? "不掉" : "<b>" + low + " fps</b>") + "</td><td>" + todo.join("；") + "</td><td>" + esc(whereTo(r.list)) + "</td><td>" + esc(copiesOf(f)) + "</td></tr>";
  };
  var cnt = { 1: 0, 2: 0, 3: 0, 0: 0 };
  left.forEach(function (r) { cnt[r.best] += 1; });
  return '<section><h2>先做這幾件 <span class="cnt">一個素材一行，同一個素材的問題一起改；等級高的在前，同級照影響排</span></h2>' +
    '<div class="scroll"><table><thead><tr><th>素材</th><th>範圍</th><th>等級</th><th>' + esc(fpsHead) + '</th><th>要做的事</th><th>改在哪</th><th>份數</th></tr></thead><tbody>' +
    pinned.concat(shown).map(tr).join("") + "</tbody></table></div>" +
    (left.length ? '<p class="note">其餘 ' + left.length + " 個素材（" + [0, 1, 2, 3].filter(function (k) { return cnt[k]; }).map(function (k) { return "P" + k + " " + cnt[k]; }).join("、") + "），見下面各節。</p>" : "") + "</section>";
}

// opts.images: { relPath: 1 } for pictures present under images/. Without it, no pictures.
// What each level means, with the thresholds this run used so a card can be checked against it.
function legend(T, list) {
  var has = function (r) { return (list || []).some(function (f) { return f.rule === r; }); };
  var L = (T && T.fillLayers) || {}, sec = ((T && T.priority) || {}).p0MinSec;
  var layers = function (n) { return n != null && sec != null ? "同一時刻疊 " + n + " 層全螢幕以上、持續 " + sec + " 秒以上（看得到的疊層，或看不到卻還在畫的，各自算）" : ""; };
  var p0 = layers(L.high), p1 = layers(L.list);
  return "P0：" + (p0 ? p0 + "，或" : "") + "圖可能顯示不出來" + (has("atlas-mismatch") || has("missing-region") ? "、顯示錯" : "") + "。" +
    "P1：" + (p1 ? p1 + "、" : "") + "記憶體大、draw call 很多" + (has("mesh-stripped") ? "、mesh 的圖可能明顯被拉伸" : "") + "。P2：初始姿勢可能閃一下，或影響較小。P3：效益小，有空再改。" + (T && T.fps ? "卡上的 fps 都照同一支" + T.fps.label + "算：" + stdLine(T) : "") +
    "每張卡標了改完畫面（音效是聲音）會怎樣：「畫面不變」" + ((list || []).some(function (f) { return f.visual === "intended"; }) ? "和「回到原本樣子」（現在顯示錯，改完跟 Spine 編輯器或原圖一樣）" : "") + "可以交給自動修正或 agent，改完比對確認；「畫面幾乎一樣」先試，改前改後比對，人看一眼；「畫面會變」由美術決定取捨。";
}

function html(doc, opts) {
  opts = opts || {};
  // Held findings stay in findings.json and out of the report (protocol/rules.md, "暫不放進報告").
  var hold = ((doc.thresholds || {}).report || {}).holdRules || [];
  doc = Object.assign({}, doc, { findings: (doc.findings || []).filter(function (f) { return !f.held; }), checked: (doc.checked || []).filter(function (r) { return hold.indexOf(r) < 0; }) });
  var have = opts.images || {};
  var T = doc.thresholds;
  var byId = {};
  doc.findings.forEach(function (f) { byId[f.id] = f; });
  var appliedOk = {};
  (doc.applied || []).forEach(function (r) { if (r.ok) String(r.id).split(",").forEach(function (id) { appliedOk[id] = 1; }); });

  // Assets (a skeleton with its atlas and pages, or one file), each at its highest priority.
  var groups = {};
  doc.findings.forEach(function (f) { var k = f.group || f.template || f.file; (groups[k] = groups[k] || []).push(f); });
  var byP = { P0: 0, P1: 0, P2: 0, P3: 0 };
  Object.keys(groups).forEach(function (k) { var best = groups[k].map(pnum).sort()[0]; byP["P" + best] += 1; });
  var nAssets = Object.keys(groups).length;
  var cands = doc.findings.filter(function (f) { return (f.actions || []).some(function (a) { return a.auto; }) && !appliedOk[f.id]; }).sort(function (a, b) { return weight(b) - weight(a); });
  var lossless = cands.filter(function (f) { return (f.actions || []).some(function (a) { return a.auto && a.unattended; }); });
  var fixed = doc.fixed ? doc.fixed.filter(function (x) { return x.pixelsSame && x.after < x.before; }) : null;
  var fixedBytes = fixed ? fixed.reduce(function (s, x) { return s + x.before - x.after; }, 0) : 0;

  var stat = function (k, v, n) { return '<div class="stat"><span class="k">' + esc(k) + '</span><span class="v">' + esc(v) + "</span>" + (n ? '<span class="n">' + n + "</span>" : "") + "</div>"; };
  var pchips = ["P0", "P1", "P2", "P3"].map(function (p) { return '<span class="lv ' + p + '">' + p + " " + byP[p] + "</span>"; }).join(" ");
  var header = '<div class="stats">' +
    stat("要處理的素材", nAssets + " 個", pchips + "<br>每個素材算它最高的那一級（共 " + doc.findings.length + " 條）") +
    (fixed ? stat("已經無損修好", fixed.length + " 個檔案", "下載少 " + esc(kb(fixedBytes)) + "，像素不變；用 fixed/ 覆蓋原檔")
      : stat("可以無損修好", lossless.length + " 條", "拿掉編輯紀錄，像素不變。執行 fix 時另外會把每張 PNG 試著無損重新壓縮")) +
    stat("可以自動修正", (cands.length - lossless.length) + " 條", "要看過畫面；選好編號再執行 apply") +
    "</div>" +
    '<p class="note">' + esc(legend(T, doc.findings)) + (doc.findings.some(function (f) { return (RULES[f.rule] || {}).res === "spine"; }) ? "時間點寫成幀數：照骨架記的 fps，沒記的以 30 fps 換算。" : "") + "</p>";

  var candSection = cands.length ? '<section><h2>可以自動修正的項目 <span class="cnt">有工具可以修正：選好編號後執行 apply，修正版寫到另一個資料夾，原始檔不動</span></h2>' +
    (function () {
      var rowOf = function (f) {
      var a = (f.actions || []).filter(function (x) { return x.auto; })[0];
      return '<tr><td><code>' + esc(f.id) + '</code></td><td><span class="lv ' + esc(f.priority) + '">' + esc(f.priority) + '</span></td><td><a href="#f-' + esc(f.id) + '">' + esc(base(f.template || f.file)) + "</a><br><span class=\"note\">" + esc((RULES[f.rule] || {}).name || f.rule) + "</span></td><td>" + esc(f.outcome && f.outcome.text) +
        '<br><span class="note">' + (a.unattended ? "無損，像素不變" : "改完在遊戲裡播一次確認") + "</span></td></tr>";
      };
      var head = '<thead><tr><th>編號</th><th>等級</th><th>素材</th><th>改了之後</th></tr></thead>';
      return '<div class="scroll"><table>' + head + "<tbody>" + cands.slice(0, 6).map(rowOf).join("") + "</tbody></table></div>" +
        (cands.length > 6 ? '<details class="more"><summary>其餘 ' + (cands.length - 6) + " 條</summary><div class=\"scroll\"><table>" + head + "<tbody>" + cands.slice(6).map(rowOf).join("") + "</tbody></table></div></details>" : "");
    })() +
    '<pre class="cmd">node cli.js apply &lt;資料夾&gt; --findings findings.json --ids 編號1,編號2</pre>' +
    // A fixed Spine JSON is lost on the next export from the .spine project unless it goes back in.
    (cands.some(function (f) { return /\.json$/i.test(f.template || f.file); }) ? '<p class="note">Spine 的修正只改匯出的 JSON，.spine 原檔沒改，下次重新匯出會蓋掉。要留下來，就照改動清單在原檔的 Spine 編輯器裡改一次，再照檔案類型寫的版本路徑重新匯出（例如「原檔 4.0.62，經 3.8 降到 3.7」就是 4.0.62 → 3.8 → 3.7，每一段都要做）。' + (doc.applied ? "改動清單在下面「自動修改結果」的「全部改動」。" : "每張卡的清單就是改動清單。") + "只寫「Spine 3.7.94 JSON」、沒寫原檔的，是 3.7 專案直接匯出，不用降版。要在原檔改、還是先用自動修正，看每張卡建議開頭的「改在哪」。" + '不要用「匯入資料」（Import Data）把這個 JSON 匯回原檔：遊戲用的 JSON 常是降版、或沒勾非必要資料（Nonessential data）的匯出，匯回後原檔才有的設定（網格邊線、圖片路徑等）會不見。</p>' : "") +
    "</section>" : "";

  var applySection = "";
  if (doc.applied) {
    var ok = doc.applied.filter(function (r) { return r.ok && r.action === "spine"; });
    var bad = doc.applied.filter(function (r) { return !r.ok; });
    var hb = ok.reduce(function (s, r) { return s + (r.hiddenDrawn ? r.hiddenDrawn.before : 0); }, 0), ha = ok.reduce(function (s, r) { return s + (r.hiddenDrawn ? r.hiddenDrawn.after : 0); }, 0);
    var must = function (r) { return (r.changes || []).filter(function (c) { return c.kind && c.kind !== "off"; }); };
    applySection = '<section><h2>自動修改結果 <span class="cnt">' + ok.length + " 個骨架</span></h2>" +
      '<p>修正版在 <code>fixed/</code>。看不見卻還在畫的量 ' + r1(hb) + " → " + r1(ha) + " " + esc(ok[0] && ok[0].hiddenDrawn ? ok[0].hiddenDrawn.unit : "") + "。每段動畫每 0.1 秒和每個關鍵影格都比對過，看得到的畫面不變；動畫之間的交叉淡化（mix）沒有模擬，下面的時間點要在 Spine 或遊戲裡播一次。</p>" +
      '<div class="scroll"><table><thead><tr><th>骨架</th><th>改了</th><th>要看的時間點</th><th>略過</th></tr></thead><tbody>' +
      ok.map(function (r) {
        var m = must(r);
        return "<tr><td><code>" + esc(r.file) + "</code></td><td>" + (r.changes || []).length + " 處</td><td>" + (m.length ? m.slice(0, 6).map(function (c) { return esc(c.text); }).join("<br>") + (m.length > 6 ? "<br>另 " + (m.length - 6) + " 處" : "") : "—") + "</td><td>" + ((r.skipped || []).length ? (r.skipped || []).length + " 處（要美術決定）" : "—") + "</td></tr>";
      }).join("") + "</tbody></table></div>" +
      // Every change, so the .spine project can be edited the same way by hand.
      ok.map(function (r) {
        var all = r.changes || [];
        return all.length ? '<details class="more"><summary>全部改動：' + esc(r.file) + "（" + all.length + " 處）</summary><ul>" + all.map(function (c) { return "<li>" + esc(c.text) + "</li>"; }).join("") + "</ul></details>" : "";
      }).join("") +
      (bad.length ? '<p class="note">沒有寫出：' + bad.map(function (r) { return esc((r.file || r.id) + "：" + r.reason); }).join("；") + "</p>" : "") + "</section>";
  }

  var fixSection = fixed && fixed.length ? '<section><h2>已經無損修好的檔案 <span class="cnt">' + fixed.length + " 個</span></h2>" +
    "<p>下載少 " + esc(kb(fixedBytes)) + "，像素逐位元組相同、記憶體不變。用 <code>fixed/</code> 裡的檔案覆蓋原檔（路徑相同）。</p>" +
    '<details><summary>檔案清單</summary><div class="scroll"><table><thead><tr><th>檔案</th><th>前</th><th>後</th><th>做了什麼</th></tr></thead><tbody>' + fixed.slice().sort(function (a, b) { return (b.before - b.after) - (a.before - a.after); }).map(function (x) {
      return "<tr><td><code>" + esc(x.file) + "</code></td><td>" + esc(kb(x.before)) + "</td><td>" + esc(kb(x.after)) + "</td><td>" + esc(x.steps.map(function (s) { return s === "metadata" ? "拿掉編輯紀錄" : s.indexOf("recompress") === 0 ? "重新壓縮" : s; }).join("、")) + "</td></tr>";
    }).join("") + "</tbody></table></div></details></section>" : "";

  // Resource sections, each split by problem type; the one with the most urgent finding first.
  var secs = RES.map(function (r) {
    var rows = doc.findings.filter(function (f) { return resourceOf(f) === r[0]; });
    return { key: r[0], name: r[1], rows: rows, best: rows.length ? Math.min.apply(null, rows.map(pnum)) : 9 };
  }).filter(function (s) { return s.rows.length; });
  secs.sort(function (a, b) { return a.best - b.best || RES.findIndex(function (x) { return x[0] === a.key; }) - RES.findIndex(function (x) { return x[0] === b.key; }); });
  var nav = '<nav class="nav">' + secs.map(function (s) { return '<a href="#r-' + s.key + '">' + esc(s.name) + " " + s.rows.length + "</a>"; }).join("") + "</nav>";
  var body = secs.map(function (s) {
    var rules = RULE_ORDER.filter(function (r) { return s.rows.some(function (f) { return f.rule === r; }); });
    return '<section class="res" id="r-' + s.key + '"><h2>' + esc(s.name) + ' <span class="cnt">' + s.rows.length + " 條</span></h2>" + rules.map(function (rule) {
      var c = RULES[rule] || { name: rule };
      var list = s.rows.filter(function (f) { return f.rule === rule; }).sort(function (a, b) { return weight(b) - weight(a); });
      var main = list.filter(function (f) { return f.priority !== "P3"; }), rest = list.filter(function (f) { return f.priority === "P3"; });
      var notesOf = function (f) { return (f.risks || []).map(function (k) { return RISKS[k]; }).filter(Boolean); };
      var common = list.length > 1 ? notesOf(list[0]).filter(function (x) { return list.every(function (f) { return notesOf(f).indexOf(x) >= 0; }); }) : [];
      var minor = rule === "alpha-hidden" ? ((doc.minor || {}).alphaDips || []) : [];
      var tech = "<dt>原理</dt><dd>" + esc(c.how) + "</dd>" +
        (c.formula && T ? "<dt>怎麼算</dt><dd>" + esc(c.formula(T)) + "</dd>" : "") +
        (c.judge && T ? "<dt>何時列出</dt><dd>" + esc(c.judge(T)) + "</dd>" : "") +
        (c.caveat ? "<dt>看不到的</dt><dd>" + esc(c.caveat) + "</dd>" : "");
      var act = (c.howTo ? "<dt>怎麼改</dt><dd>" + esc(c.howTo) + "</dd>" : "") +
        (common.length ? "<dt>注意</dt><dd>" + esc(common.join("")) + "</dd>" : "") +
        (c.verify ? "<dt>驗收</dt><dd>" + esc(c.verify) + "</dd>" : "");
      // A rule with a plain lead says what it costs first; the mechanism folds away in small print.
      var std = c.lead ? stdLine(T) : "";
      var docBox = c.lead ? '<p class="lead">' + esc(c.lead) + "</p>" + (std ? '<p class="note">' + esc(T.fps.label + "：" + std) + "</p>" : "") +
        '<dl class="doc">' + act + "</dl>" + '<details class="why"><summary>原理、怎麼算</summary><dl class="doc">' + tech + "</dl></details>"
        : '<dl class="doc">' + tech + act + "</dl>";
      return '<div class="rule"><h3>' + esc(c.name) + ' <span class="cnt">' + list.length + " 條</span></h3>" + docBox +
        main.map(function (f) { return card(f, doc, byId, have, common); }).join("") +
        (rest.length ? '<details class="more"' + (main.length ? "" : " open") + "><summary>P3 " + rest.length + " 條</summary>" + rest.map(function (f) { return card(f, doc, byId, have, common); }).join("") + "</details>" : "") +
        (minor.length ? '<p class="note">另有 ' + minor.length + " 個骨架只是淡出淡入時短暫經過 0、同一時刻不到 " + esc(T.alphaHidden.minorLayers) + " 層，不用改：" + esc(minor.map(function (m) { return base(m.file); }).join("、")) + "。</p>" : "") +
        "</div>";
    }).join("") + "</section>";
  }).join("");

  var clean = (doc.checked || []).filter(function (r) { return !doc.findings.some(function (f) { return f.rule === r; }) && !(r === "alpha-hidden" && ((doc.minor || {}).alphaDips || []).length); }).map(function (r) { return (RULES[r] || {}).name || r; });
  var t = doc.totals || {};
  return '<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>美術資源健檢 ' + esc(doc.input.name) + "</title><style>" +
    ":root{--bg:#f6f5f2;--surface:#fff;--fg:#22252b;--muted:#5d6470;--line:#dcdad4;--accent:#b3541e;--high:#b42318;--note:#9a6a00;--ok:#1f7a4d;--chk1:#e6e4df;--chk2:#fbfaf7;--mark:#e5484d}" +
    "@media (prefers-color-scheme:dark){:root{--bg:#17191d;--surface:#1f2228;--fg:#e8e6e1;--muted:#a2a8b3;--line:#343842;--accent:#e8925c;--high:#f97066;--note:#e0b24f;--ok:#5fc796;--chk1:#2b2f36;--chk2:#363b44;--mark:#ff6b6b}}" +
    'body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.7 "Noto Sans TC","Microsoft JhengHei",system-ui,sans-serif}' +
    ".wrap{max-width:1100px;margin:0 auto;padding:32px 16px 64px;display:grid;gap:20px}h1{margin:0;font-size:26px}h2{margin:0 0 10px;font-size:20px}h3{margin:18px 0 8px;font-size:17px}" +
    ".cnt,.n{color:var(--muted);font-weight:400;font-size:13px}.note{color:var(--muted);font-size:13px;margin:4px 0}" +
    ".stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}.stat{background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:10px 14px;display:grid;gap:2px}" +
    ".k{color:var(--muted);font-size:13px}.v{font-size:22px;font-weight:600;font-variant-numeric:tabular-nums}" +
    "section{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:18px;min-width:0}ul{margin:0;padding-left:1.3em}" +
    ".nav{display:flex;flex-wrap:wrap;gap:8px}.nav a{padding:4px 12px;border:1px solid var(--line);border-radius:999px;background:var(--surface);color:var(--fg);text-decoration:none;font-size:14px}" +
    "dl.doc{display:grid;grid-template-columns:6em 1fr;gap:2px 12px;margin:0 0 10px;padding:10px 12px;background:var(--bg);border-radius:8px;font-size:14px}dl.doc dt{color:var(--muted)}dl.doc dd{margin:0}" +
    ".card{display:grid;grid-template-columns:200px 1fr;gap:14px;border-top:1px solid var(--line);padding:14px 0}.body{min-width:0}" +
    ".head{display:flex;flex-wrap:wrap;gap:4px 10px;align-items:baseline}.name{font-size:16px;overflow-wrap:anywhere}.type{color:var(--muted);font-size:13px}" +
    ".path,.also{color:var(--muted);font-size:12px;overflow-wrap:anywhere}.also a{color:var(--muted)}" +
    ".hit{font-size:16px;font-weight:600;margin-bottom:4px}.hit b{color:var(--high)}.fine{color:var(--muted);font-size:13px}.lead{margin:0 0 4px;font-size:16px}details.why{margin:0 0 10px}details.why summary{color:var(--muted);font-size:13px;cursor:pointer}details.why dl.doc{margin-top:6px;font-size:13px}" +
    ".card dl{display:grid;grid-template-columns:3em 1fr;gap:4px 10px;margin:6px 0}.card dt{color:var(--muted);font-size:13px;padding-top:1px}.card dd{margin:0;overflow-wrap:anywhere}" +
    ".vis{font-size:12px;padding:1px 8px;border-radius:999px;background:var(--bg);white-space:nowrap;margin-left:4px}.vis.same,.vis.intended{color:var(--ok)}.vis.close{color:var(--note)}.vis.changes{color:var(--accent)}" +
    ".tool{color:var(--ok);font-size:14px}.warn{color:var(--note);font-size:14px}" +
    ".pics{display:grid;gap:8px;align-content:start}.pv{margin:0;position:relative;cursor:zoom-in;outline:none}.pv figcaption{color:var(--muted);font-size:12px;overflow-wrap:anywhere;line-height:1.4;margin-top:2px}" +
    ".frame{display:block;position:relative;width:min(100%,calc(var(--mh) * var(--r)));--mh:200px;overflow:hidden;border:1px solid var(--line);border-radius:6px;background:repeating-conic-gradient(var(--chk1) 0 25%,var(--chk2) 0 50%) 0 0/16px 16px}" +
    ".frame.add{background:#000}.frame.px .tex{image-rendering:pixelated}" +
    ".tex{position:absolute;display:block;background-repeat:no-repeat}.tex svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}.tex rect{fill:none;stroke:var(--mark);stroke-width:2;vector-effect:non-scaling-stroke}" +
    ".pop{display:none;position:fixed;right:16px;top:50%;transform:translateY(-50%);width:min(640px,calc(100vw - 32px));z-index:10;background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:10px;box-shadow:0 8px 28px rgba(0,0,0,.25)}" +
    ".pop .frame{--mh:min(70vh,640px)}.pv:hover .pop,.pv:focus .pop{display:block}.cap{display:block;color:var(--muted);font-size:13px;margin-top:6px}" +
    ".noimg{display:grid;place-items:center;height:80px;border:1px dashed var(--line);border-radius:6px;color:var(--muted);font-size:13px}" +
    "details.more>summary{cursor:pointer;color:var(--muted);padding:8px 0;border-top:1px solid var(--line)}" +
    ".scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:14px}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line);vertical-align:top}th{color:var(--muted);font-weight:500;font-size:13px}td a{color:var(--fg)}" +
    "code{font-family:ui-monospace,Consolas,monospace;font-size:.85em;overflow-wrap:anywhere}.cmd{white-space:pre-wrap;overflow-wrap:anywhere;background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:8px 10px;font:13px ui-monospace,Consolas,monospace;margin:10px 0 0}" +
    ".lv{font-size:12px;padding:1px 8px;border-radius:999px;border:1px solid currentColor;white-space:nowrap;font-weight:700}.lv.P0{color:var(--high)}.lv.P1{color:var(--accent)}.lv.P2{color:var(--note)}.lv.P3{color:var(--muted)}" +
    "@media (max-width:640px){.card{grid-template-columns:1fr}.pics{grid-template-columns:repeat(auto-fill,minmax(120px,1fr))}dl.doc{grid-template-columns:1fr}}" +
    "</style></head><body><div class=\"wrap\"><header><h1>美術資源健檢：" + esc(doc.input.name) + "</h1>" +
    '<p class="note">art-preflight ' + esc(doc.version) + "。只讀檔案，不改原始檔。數字是從檔案算的；程式在執行時做的事（位置、縮放、透明度）看不到。滑鼠移到圖上可以放大。</p></header>" +
    header + firstTable(doc, byId) + candSection + applySection + fixSection + nav + body +
    "<section><h2>摘要</h2><ul>" + doc.summary.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") +
    (clean.length ? "<li>已檢查、沒有問題：" + esc(clean.join("、")) + "。</li>" : "") + "</ul>" +
    '<p class="note">圖片全部放進 GPU 約 ' + esc(t.gpuMB) + " MB" + (t.localeCount > 1 ? "（共用圖加一個語系約 " + esc(t.gpuMBOneLocale) + " MB）" : "") + "；音效載入後約 " + esc(t.audioMB) + " MB。</p></section>" +
    (doc.unreadable && doc.unreadable.length ? "<section><h2>讀不了的檔案</h2><ul>" + doc.unreadable.map(function (s) { return "<li><code>" + esc(s) + "</code></li>"; }).join("") + "</ul></section>" : "") +
    "</div></body></html>";
}

module.exports = { html: html, copyImages: copyImages, imageFiles: imageFiles };
