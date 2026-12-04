// report.html from a findings.json object. Traditional Chinese.
// Sections by resource (Spine, atlas, image, audio), then by problem type. Each problem type says
// once how it costs, how the number is computed and when it is listed; each card shows the original
// picture, the asset, the problem with its numbers, the suggested change and what to expect.
// Pictures are thumbnails of the input's own files next to the report (images/, see copyImages);
// Spine cards show just the texture's crop of its atlas page. Words come from lib/catalog.js; numbers from the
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
// Card pictures: long side at most this many px (thumbnails made by copyImages).
var THUMB = 200;
var RULE_ORDER = ["missing-region", "atlas-mismatch", "mesh-stripped", "fill-layers", "alpha-hidden", "batch-breaks", "heavy-skeleton", "setup-pose-hidden", "static-slots", "texture-size", "atlas-usage", "soft-downscale", "image-metadata", "locale-duplicates", "audio-size"];

// Order inside a priority: fixes that keep the picture before one that changes it; then frame rate,
// memory, download.
function weight(f) {
  var o = f.outcome || {};
  var lv = (3 - pnum(f)) * 100000 + (f.visual === "changes" ? 0 : 50000);
  if (o.kind === "fill" && f.rule === "fill-layers" && (f.numbers || {}).stack) return lv + 300 + f.numbers.stack.sheets * 10;
  if (o.kind === "fill") return lv + 300 + (o.layers || 0) * 10;
  if (o.kind === "draws") return lv + 280 + (o.from || 0);
  if (o.kind === "cpu") return lv + 270 + (o.pieces || 0) / 10;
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
// ref (from copyImages): { src, cut } — the thumbnail of just that crop (cut), or the whole file
// when it could not be made (a picture that is not a PNG), cropped here.
function pic(im, ref) {
  // view: a frame larger than the picture (an .atlas page bigger than its PNG); the rest stays empty.
  var V = !im.crop && im.view && (im.view.w > im.w || im.view.h > im.h) ? im.view : null;
  var c = im.crop || (V ? { x: 0, y: 0, w: V.w, h: V.h, rotate: false } : { x: 0, y: 0, w: im.w, h: im.h, rotate: false });
  var dw = c.rotate ? c.h : c.w, dh = c.rotate ? c.w : c.h;
  var bx = im.w > c.w ? c.x / (im.w - c.w) * 100 : 0, by = im.h > c.h ? c.y / (im.h - c.h) * 100 : 0;
  // A thumbnail is an <img> the browser loads only near the screen (and not inside a closed
  // section); the whole-file fallback is cropped as a background.
  var inner = ref.cut ? "" : "background-image:url(&quot;" + esc(ref.src) + "&quot;);background-size:" + (im.w / c.w * 100) + "% " + (im.h / c.h * 100) + "%;background-position:" + (V ? "0 0" : bx + "% " + by + "%") + ";";
  var img = ref.cut ? '<img src="' + esc(ref.src) + '" alt="" loading="lazy" decoding="async" style="width:' + (V ? im.w / V.w * 100 : 100) + "%;height:" + (V ? im.h / V.h * 100 : 100) + '%">' : "";
  if (c.rotate) inner += "width:" + (dh / dw * 100) + "%;height:" + (dw / dh * 100) + "%;left:50%;top:50%;transform:translate(-50%,-50%) rotate(90deg);";
  else inner += "inset:0;";
  var marks = (im.marks || []).length ? '<svg viewBox="' + c.x + " " + c.y + " " + c.w + " " + c.h + '" preserveAspectRatio="none">' + im.marks.map(function (m) {
    return '<rect x="' + m.x + '" y="' + m.y + '" width="' + m.w + '" height="' + m.h + '"/>';
  }).join("") + "</svg>" : "";
  // Glow pictures are drawn added onto what is behind: shown on black. Tiny textures are shown
  // as pixels, not blurred.
  var cls = "frame" + (im.blend === "additive" || im.blend === "screen" ? " add" : "") + (dw <= 16 && dh <= 16 ? " px" : "");
  // Long side at most THUMB px, the picture's own proportions; tiny textures shown as pixels.
  var L = cls.indexOf(" px") >= 0 ? 96 : Math.min(THUMB, Math.max(dw, dh)), fw = dw >= dh ? L : L * dw / dh;
  return '<span class="' + cls + '" style="aspect-ratio:' + dw + " / " + dh + ";--fw:" + Math.round(fw * 100) / 100 + 'px"><span class="tex" style="' + inner + '">' + img + marks + "</span></span>";
}

function pics(f, have) {
  var list = (f.images || []).filter(function (im) { return im && im.file && im.w && im.h && have[thumbKey(im)]; });
  if (!list.length) return '<div class="pics"><span class="noimg">' + esc(typeLabel(f).split(" ")[0] || "—") + "</span></div>";
  return '<div class="pics">' + list.map(function (im) {
    var label = (im.label || base(im.file)) + (im.note ? "（" + im.note + "）" : "") + (im.view ? "（框超出圖片的部分＝PNG 裡沒有）" : "");
    var size = im.crop ? "貼圖 " + (im.crop.rotate ? im.crop.h + "×" + im.crop.w : im.crop.w + "×" + im.crop.h) + "，取自 " + base(im.file) : im.w + "×" + im.h;
    return '<figure class="pv">' + pic(im, have[thumbKey(im)]) + "<figcaption>" + esc(label) + "<br>" + esc(size) + "</figcaption></figure>";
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
// How many screen-sized pictures one moment draws (numbers.stack): one line per skeleton, the same
// on its fill-layers and alpha-hidden cards.
function sheetsDef(T) {
  var H = ((T || {}).fillLayers || {}).high || 3;
  return "1 張＝跟整個畫面一樣大的一張圖；比畫面大的也只算 1 張，小的照面積算（半個畫面算 0.5 張）。看不到卻還掛著的圖手機也要畫，一樣算。超過 " + H + " 張列為最優先。這是骨架本身的量，背景和 UI 另外加。專案裡找得到骨架放在哪個 prefab 時，照節點縮放算、遮罩外的部分不算；找不到的照骨架原尺寸算。都是上限。小字裡的「層」就是這裡的「張」。";
}
// Where the skeleton sits when its scale or a mask changed the count (numbers.placement).
function placeText(pl) {
  if (!pl) return "";
  var b = [], r2 = function (x) { return Math.round(x * 100) / 100; };
  if (Math.abs(pl.scale - 1) > 0.01) b.push("縮放 " + (pl.sx != null && Math.abs(pl.sx - pl.sy) > 0.01 ? r2(pl.sx) + "×" + r2(pl.sy) : r2(pl.sx != null ? pl.sx : Math.sqrt(pl.scale))) + " 倍，照縮放算");
  if (pl.clip) b.push("在遮罩「" + pl.clip.node + "」（" + pl.clip.w + "×" + pl.clip.h + "）裡，遮罩外的不算");
  return "放在 " + path.posix.basename(pl.clip ? pl.clip.file : pl.file) + (pl.uses > 1 ? " 等 " + pl.uses + " 處（取最大的）" : "") + "：" + b.join("；");
}
var sh = function (x) { return x < 0.1 ? "不到 0.1" : String(r1(x)); };
// One cell per screen-sized picture: seen (solid), drawn but not seen (hatched); cells up to the
// high line are outlined when empty, and the line is marked.
function stackBar(seen, hidden, H) {
  var total = seen + hidden, n = Math.min(30, Math.max(Math.ceil(total - 1e-9), H)), out = [];
  for (var i = 0; i < n; i++) {
    var hi = Math.min(i + 1, total), s = Math.max(0, Math.min(hi, seen) - i), h = Math.max(0, hi - Math.max(i, seen)), rest = Math.max(0, 1 - s - h);
    out.push('<span class="cell' + (i === H ? " line" : "") + (s + h === 0 ? " e" : "") + '">' + (s > 0 ? '<i class="s" style="flex:' + r1(s * 10) + '"></i>' : "") + (h > 0 ? '<i class="h" style="flex:' + r1(h * 10) + '"></i>' : "") + (rest > 0 && s + h > 0 ? '<i style="flex:' + r1(rest * 10) + '"></i>' : "") + "</span>");
  }
  return '<div class="stack">' + out.join("") + (total > 30 ? '<span class="more">…共 ' + r1(total) + " 張</span>" : "") + "</div>";
}
function barKey(T) {
  var H = ((T || {}).fillLayers || {}).high || 3;
  return '<p class="note key"><span class="cell"><i class="s"></i></span> 看得到　<span class="cell"><i class="h"></i></span> 看不到，手機照樣要畫　│ ' + H + " 張的線（超過列最優先）</p>";
}
// The headline of a fill-layers or alpha-hidden card, with the stack it draws.
function hit(f, T) {
  var n = f.numbers || {}, k = n.stack;
  if (!k) return null;
  // The setup pose is one frame and not in the samples: its card keeps the layer text.
  if (f.rule === "fill-layers" && n.anim == null) return null;
  var H = k.high, at = function (a, t) { return "動畫「" + a + "」第 " + r1(t) + " 秒"; };
  if (f.rule === "fill-layers") {
    if (k.sheets <= H) return { text: "最多同時疊約 " + sh(k.sheets) + " 張全螢幕大小的圖，沒超過 " + H + " 張", seen: k.seen, hidden: k.hidden };
    var head = at(k.anim, k.t) + "同時疊了約 <b>" + sh(k.sheets) + " 張</b>全螢幕大小的圖" + (k.hidden >= 0.1 ? (k.seen < 0.1 ? "（幾乎全是看不到卻還在畫的）" : "（看得到 " + sh(k.seen) + " 張、看不到卻還在畫 " + sh(k.hidden) + " 張）") : "") + (k.overSec ? "，超過 " + H + " 張約 " + k.overSec + " 秒" : "");
    var steps = [], hid = k.afterHidden != null && k.afterHidden < k.sheets - 0.05;
    if (hid) steps.push("先關掉看不到的圖 → 最多 " + sh(k.afterHidden) + " 張");
    var big = k.afterBig != null && k.afterBig < (hid ? k.afterHidden : k.sheets) - 0.05;
    if (big) steps.push((hid ? "再" : "") + "關掉比畫面大的片 → 最多 " + sh(k.afterBig) + " 張（畫面會變）");
    steps.push(k.need > 0 ? "要到 " + H + " 張以內" + (steps.length ? "還要再" : "要") + "少約 " + sh(k.need) + " 張" : "就到 " + H + " 張以內");
    return { text: head + "；" + steps.join("；"), seen: k.seen, hidden: k.hidden };
  }
  if (f.rule === "alpha-hidden") {
    var g = k.gainAt;
    if (g) return { text: at(g.anim, g.t) + "同時疊了約 " + sh(g.sheets) + " 張全螢幕大小的圖，其中 <b>" + sh(g.hidden) + " 張看不到</b>，手機照樣要畫；關掉後剩 " + sh(g.after) + " 張，畫面幾乎一樣" +
      (k.afterHidden != null && k.afterHidden > H ? "；整個骨架最多還有 " + sh(k.afterHidden) + " 張（動畫「" + k.hidAnim + "」，多半是看得到的，見「同時疊太多層」）" : ""), seen: g.seen, hidden: g.hidden };
    var a0 = k.alpha0At;
    if (a0) return { text: "照現在不用改：這些只是淡出淡入時短暫經過 0。" + at(a0.anim, a0.t) + "同時疊了約 " + sh(a0.sheets) + " 張，其中 " + sh(a0.hidden) + " 張看不到；要省的話，把淡出的尾段改成 0 再關，剩 " + sh(a0.after) + " 張，觀感會變", seen: a0.seen, hidden: a0.hidden };
  }
  return null;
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
  if (nn.placement) bits.push(placeText(nn.placement));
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

// Card videos load nothing up front (preload none) and start a little before they come on screen,
// pausing when they leave; hovering loads the large copy and plays it in step.
var VIDEO_JS = "<script>(function(){var io='IntersectionObserver' in window?new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting)e.target.play().catch(function(){});else e.target.pause();});},{rootMargin:'300px 0px'}):null;" +
  "document.querySelectorAll('.vid').forEach(function(v){var s=v.querySelector(':scope>video'),b=v.querySelector('.pop video');if(io)io.observe(s);else s.autoplay=true;" +
  "var on=function(){if(!b.src)b.src=b.getAttribute('data-src');try{b.currentTime=s.currentTime;}catch(e){}b.play().catch(function(){});},off=function(){b.pause();};" +
  "v.addEventListener('mouseenter',on);v.addEventListener('focus',on);v.addEventListener('mouseleave',off);v.addEventListener('blur',off);});})();</script>";

// Where the stage put the skeleton, for the capture's small print.
function where(c) {
  if (c.prefab) return c.prefab + (c.otherPrefab ? "（算張數的 prefab 載入後換成別的骨架，改用這個）" : "") + "，";
  if (c.scene) return "骨架放在場景 " + c.scene + "，單獨照場景的縮放和遮罩放在畫面中央，";
  return "找不到放它的 prefab，骨架單獨放在畫面中央，";
}

// The card's moment played on the engine (doc.captures, from `capture`): the frame as is and with
// the card's slots keyed off, side by side, the pixel difference and draw calls in small print.
function beforeAfter(f, doc) {
  var c = ((doc.captures || {}).cards || {})[f.id];
  if (!c || !c.before || !c.after) return "";
  var src = function (p) { return esc(p.split("/").map(encodeURIComponent).join("/")); };
  var diffText = !c.valid ? "這次截圖同一刻畫兩次不一樣，差異不算"
    : c.diffPx === 0 ? "畫面差異 0 像素" + (c.frames > 1 ? "（播放的 " + c.frames + " 格" + (c.zeroFrames === c.frames ? "都是 0" : "有 " + c.zeroFrames + " 格是 0，最多 " + c.maxDiffShare + "%") + "）" : "")
    : "畫面差異 " + c.diffShare + "%" + (c.frames > 1 ? "（播放的 " + c.frames + " 格最多 " + c.maxDiffShare + "%）" : "");
  // Were the unseen pieces drawn at all? Triangles drop when they are keyed off; when no frame drops,
  // this build already skips them (the engine or the project leaves alpha 0 out).
  var rowsT = (c.rows || []).filter(function (r) { return r.trisBefore != null; });
  // The card's moment decides: same triangles there means what the headline counts is not drawn.
  var drawnHidden = c.trisBefore != null ? c.trisAfter < c.trisBefore : null;
  var dropFrames = rowsT.filter(function (r) { return r.trisAfter < r.trisBefore; }).length;
  var notDrawn = drawnHidden === false ? "這一刻這些看不到的圖本來就沒有畫（關掉前後三角形一樣：引擎或專案已經跳過 alpha 剛好 0 的圖）" +
    (dropFrames ? "；播放的 " + rowsT.length + " 格裡有 " + dropFrames + " 格關掉後三角形變少（alpha 接近 0 但不是 0 的那幾格）。" : "，整段都一樣，關掉不會更省。") : "";
  // What "after" turned off at that moment, from the card's own samples.
  var sw = (f.numbers || {}).sweep, fr = sw && sw.frames.filter(function (x) { return Math.abs(x.t - sw.at) < 1e-6; })[0];
  var nBig = fr ? fr.big || 0 : 0, nHid = fr ? fr.off.length - nBig : 0;
  var what = fr ? "關掉" + (nHid ? " " + nHid + " 個看不到的" : "") + (nBig ? (nHid ? "＋" : " ") + nBig + " 片比畫面大的（這一步畫面會變）" : "") : "";
  // The side-by-side video in the card (plays while on screen; hovering shows it large), the two
  // stills when there is no video; the stills at their own size (PNG) are linked.
  var head = "改前・同時畫 " + sh(c.sheets) + " 張　｜　改後・" + sh(c.sheetsAfter) + " 張" + (what ? "（" + what + "）" : "");
  var full = c.beforeFull && c.afterFull ? '　原尺寸：<a href="' + src(c.beforeFull) + '" target="_blank">改前 PNG</a>｜<a href="' + src(c.afterFull) + '" target="_blank">改後 PNG</a>' : "";
  if (c.video) {
    return '<div class="ba"><div class="vid" tabindex="0"><video src="' + src(c.video) + '" muted loop playsinline preload="none"></video>' +
      '<span class="pop"><video data-src="' + src(c.video) + '" muted loop playsinline preload="none"></video></span></div>' +
      '<p class="fine"><b>' + esc(head) + "</b><br>" +
      esc((doc.captures.label || "") + (doc.captures.engine ? "（" + doc.captures.engine + "）" : "") + "：" +
        where(c) +
        "動畫「" + c.anim + "」第 " + c.t + " 秒" + (c.drawnAt != null && c.drawnAt < 0.1 ? (drawnHidden === false ? "（這一刻整個骨架都看不到）" : "（這一刻整個骨架都看不到，手機照樣在畫）") : "") + "。" + diffText + "；draw call " + c.drawsBefore + " → " + c.drawsAfter + (c.trisBefore != null ? "，三角形 " + c.trisBefore + " → " + c.trisAfter : "") + "。" + notDrawn) +
      "滑鼠移上去放大。" + full + "</p></div>";
  }
  var img = function (thumb, fullP, alt) { var i = '<img src="' + src(thumb) + '" alt="' + alt + '" loading="lazy">'; return fullP ? '<a href="' + src(fullP) + '" target="_blank" title="原尺寸">' + i + "</a>" : i; };
  return '<div class="ba"><figure>' + img(c.before, c.beforeFull, "改前") + "<figcaption>改前・同時畫 " + esc(sh(c.sheets)) + " 張</figcaption></figure>" +
    "<figure>" + img(c.after, c.afterFull, "改後") + "<figcaption>改後・" + esc(sh(c.sheetsAfter)) + " 張" + (what ? "<br>" + esc(what) : "") + "</figcaption></figure>" +
    '<p class="fine">' + esc((doc.captures.label || "") + (doc.captures.engine ? "（" + doc.captures.engine + "）" : "") + "：" +
      where(c) +
      "動畫「" + c.anim + "」第 " + c.t + " 秒" + (c.drawnAt != null && c.drawnAt < 0.1 ? (drawnHidden === false ? "（這一刻整個骨架都看不到）" : "（這一刻整個骨架都看不到，手機照樣在畫）") : "") + "。" + diffText + "；draw call " + c.drawsBefore + " → " + c.drawsAfter + (c.trisBefore != null ? "，三角形 " + c.trisBefore + " → " + c.trisAfter : "") + "。" + notDrawn) +
    (c.video ? ' <a href="' + src(c.video) + '" target="_blank">播放改前｜改後' + (c.videoSize ? "（" + esc(c.videoSize) + "）" : "") + "</a>" : "") + (c.beforeFull ? "　點圖看原尺寸" : "") + "</p></div>";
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
  // Every card has its pictures in the left column, long thin ones too (small thumbnails).
  return '<article class="card" id="f-' + esc(f.id) + '">' + pics(f, have) +
    '<div class="body"><div class="head"><span class="lv ' + esc(f.priority) + '">' + esc(f.priority) + '</span><b class="name">' + esc(name) + '</b><span class="type">' + esc(typeLabel(f)) + "</span>" + visTag(f) + "</div>" +
    '<div class="path">' + esc(wherePath(f)) + "</div>" +
    "<dl><dt>問題</dt><dd>" + (function () { var h = hit(f, doc.thresholds); return h ? '<div class="hit">' + esc(h.text).split("&lt;b&gt;").join("<b>").split("&lt;/b&gt;").join("</b>") + "</div>" + stackBar(h.seen, h.hidden, f.numbers.stack.high) + beforeAfter(f, doc) + '<div class="fine">' + esc(problem(f, doc)) + "</div>" : esc(problem(f, doc)); })() + fullList(f) + itemList(f, doc) + "</dd>" +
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
// One thumbnail per picture and crop: images/<hash>.png, long side at most THUMB px, the smallest
// lossless PNG (lib/thumb.js), so the report never loads whole atlas pages. A file that cannot be
// decoded (not a PNG) is copied whole to images/<relative path> and cropped by the page.
// Returns { thumbKey: { src, cut } }.
function thumbKey(im) { return im.file + (im.crop ? "@" + [im.crop.x, im.crop.y, im.crop.w, im.crop.h].join(",") : ""); }
function copyImages(root, doc, outDir) {
  var have = {}, byFile = {};
  var { thumb, decodeRGBA } = require("./thumb");
  var hash = function (s) { return require("crypto").createHash("sha1").update(s).digest("hex").slice(0, 16); };
  doc.findings.forEach(function (f) {
    if (!f.held) (f.images || []).forEach(function (im) { if (im && im.file) (byFile[im.file] = byFile[im.file] || {})[thumbKey(im)] = im.crop || null; });
  });
  fs.mkdirSync(path.join(outDir, "images"), { recursive: true });
  // One file at a time: a decoded atlas page is let go before the next.
  Object.keys(byFile).forEach(function (rel) {
    var src = path.join(root, rel), buf;
    if (path.relative(root, src).startsWith("..")) return;
    try { buf = fs.readFileSync(src); } catch (e) { return; }
    var img = decodeRGBA(buf), copied = false;
    Object.keys(byFile[rel]).forEach(function (key) {
      var t = img ? thumb(buf, byFile[rel][key], THUMB, img) : null;
      if (t) {
        var name = "images/" + hash(key) + ".png";
        fs.writeFileSync(path.join(outDir, name), t.buf);
        have[key] = { src: name, cut: true };
        return;
      }
      var dest = path.join(outDir, "images", rel);
      if (path.relative(path.join(outDir, "images"), dest).startsWith("..")) return;
      if (!copied) { try { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.copyFileSync(src, dest); copied = true; } catch (e) { return; } }
      have[key] = { src: "images/" + rel.split("/").map(encodeURIComponent).join("/"), cut: false };
    });
  });
  return have;
}

// What to do first: one row per asset (a skeleton with its atlas pages, or one file), the most
// urgent first, in the same order as the cards (weight). A picture that shows wrong is pinned on
// top and does not take one of the rows.
var FIRST_ROWS = 5;
function brief(f) {
  var n = f.numbers || {}, o = f.outcome || {};
  var k = n.stack;
  if (f.rule === "fill-layers" && k) { var bg = k.afterBig != null && k.afterBig < Math.min(k.sheets, k.afterHidden == null ? Infinity : k.afterHidden) - 0.05; var fin = k.afterBig != null ? k.afterBig : k.afterHidden; return k.sheets <= k.high ? "疊層最多 " + sh(k.sheets) + " 張，沒超過 " + k.high + " 張" : "疊層：最多 " + sh(k.sheets) + " 張" + (fin != null && fin < k.sheets - 0.05 ? "，照建議改完最多 " + sh(fin) + " 張" : "") + (k.need > 0 ? "，要到 " + k.high + " 張還要少約 " + sh(k.need) + " 張" : ""); }
  if (f.rule === "alpha-hidden" && k && k.gainAt) { var kk = [n.autoCount ? n.autoCount + " 處自動" : "", n.manualCount ? n.manualCount + " 處手改" : ""].filter(Boolean).join("、"); return "藏圖：" + sh(k.gainAt.sheets) + " 張裡 " + sh(k.gainAt.hidden) + " 張看不到，關掉剩 " + sh(k.gainAt.after) + " 張" + (kk ? "（" + kk + "）" : ""); }
  if (f.rule === "fill-layers") return "疊 " + r1(n.peakLayers) + " 層" + (n.afterBig != null ? "，關掉比畫面大的 " + n.bigCount + " 片約剩 " + n.afterBig + " 層" : "");
  if (f.rule === "alpha-hidden") { var k = [n.autoCount ? n.autoCount + " 處自動" : "", n.manualCount ? n.manualCount + " 處手改" : ""].filter(Boolean).join("、"); return "藏圖 " + r1(n.peakLayers) + " 層" + (k ? "（" + k + "）" : ""); }
  if (f.rule === "batch-breaks") return "draw call " + n.draws + " 次";
  if (f.rule === "heavy-skeleton") return "同時算 " + n.pieces + " 片、" + n.bones + " 根骨頭" + (n.invisible ? "（" + n.invisible + " 片看不到）" : "");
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
  var stackHead = "最多疊幾張";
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
    var st = r.list.map(function (g) { return ((g.numbers || {}).stack || {}).sheets; }).filter(function (x) { return x != null; });
    var most = st.length ? Math.max.apply(null, st) : null;
    return "<tr><td><a href=\"#f-" + esc(f.id) + "\">" + esc(base(f.template || f.file)) + "</a></td><td>" + esc(scopeOf(f.template || f.file)) + '</td><td><span class="lv ' + p + '">' + p + "</span>" + (r.broken ? "<br>顯示錯" : "") + "</td><td>" + (most == null ? "—" : most > ((doc.thresholds || {}).fillLayers || {}).high ? "<b>" + sh(most) + " 張</b>" : sh(most) + " 張") + "</td><td>" + todo.join("；") + "</td><td>" + esc(whereTo(r.list)) + "</td><td>" + esc(copiesOf(f)) + "</td></tr>";
  };
  var cnt = { 1: 0, 2: 0, 3: 0, 0: 0 };
  left.forEach(function (r) { cnt[r.best] += 1; });
  return '<section><h2>先做這幾件 <span class="cnt">一個素材一行，同一個素材的問題一起改；等級高的在前，同級照影響排</span></h2>' +
    '<div class="scroll"><table><thead><tr><th>素材</th><th>範圍</th><th>等級</th><th>' + esc(stackHead) + '</th><th>要做的事</th><th>改在哪</th><th>份數</th></tr></thead><tbody>' +
    pinned.concat(shown).map(tr).join("") + "</tbody></table></div>" +
    (left.length ? '<p class="note">其餘 ' + left.length + " 個素材（" + [0, 1, 2, 3].filter(function (k) { return cnt[k]; }).map(function (k) { return "P" + k + " " + cnt[k]; }).join("、") + "），見下面各節。</p>" : "") + "</section>";
}

// opts.images: copyImages' { thumbKey: { src, cut } } for pictures present under images/. Without
// it, no pictures.
// What each level means, with the thresholds this run used so a card can be checked against it.
function legend(T, list) {
  var has = function (r) { return (list || []).some(function (f) { return f.rule === r; }); };
  var L = (T && T.fillLayers) || {}, sec = ((T && T.priority) || {}).p0MinSec;
  var layers = function (n) { return n != null && sec != null ? "同一時刻疊 " + n + " 張全螢幕大小的圖以上、持續 " + sec + " 秒以上（看得到的，或看不到卻還在畫的，各自算）" : ""; };
  var p0 = layers(L.high), p1 = layers(L.list);
  return "P0：" + (p0 ? p0 + "，或" : "") + "圖可能顯示不出來" + (has("atlas-mismatch") || has("missing-region") ? "、顯示錯" : "") + "。" +
    "P1：" + (p1 ? p1 + "、" : "") + "記憶體大、draw call 很多" + (has("mesh-stripped") ? "、mesh 的圖可能明顯被拉伸" : "") + "。P2：初始姿勢可能閃一下，或影響較小。P3：效益小，有空再改。改完畫面會變的降一級，同一級排在最後：先做畫面不變的。" + (T && T.fillLayers ? "卡上的「張」＝全螢幕大小的圖：" + sheetsDef(T) : "") +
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
      // Catalog text may depend on the thresholds and this document's runtime.
      var txt = function (v) { return typeof v === "function" ? v(T, doc.runtime || {}) : v; };
      var tech = "<dt>原理</dt><dd>" + esc(c.how) + "</dd>" +
        (c.formula && T ? "<dt>怎麼算</dt><dd>" + esc(c.formula(T)) + "</dd>" : "") +
        (c.judge && T ? "<dt>何時列出</dt><dd>" + esc(c.judge(T)) + "</dd>" : "") +
        (c.caveat ? "<dt>看不到的</dt><dd>" + esc(txt(c.caveat)) + "</dd>" : "");
      var act = (c.howTo ? "<dt>怎麼改</dt><dd>" + esc(c.howTo) + "</dd>" : "") +
        (common.length ? "<dt>注意</dt><dd>" + esc(common.join("")) + "</dd>" : "") +
        (c.verify ? "<dt>驗收</dt><dd>" + esc(c.verify) + "</dd>" : "");
      // A rule with a plain lead says what it costs first; the mechanism folds away in small print.
      var docBox = c.lead ? '<p class="lead">' + esc(txt(c.lead)) + "</p>" + '<p class="note">' + esc(sheetsDef(T)) + "</p>" + barKey(T) +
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
    ".hit{font-size:16px;font-weight:600;margin-bottom:4px}.hit b{color:var(--high)}.stack{display:flex;flex-wrap:wrap;gap:2px;margin:2px 0 6px;align-items:center}.cell{display:inline-flex;width:14px;height:16px;border-radius:2px;overflow:hidden;vertical-align:-3px;outline:1px solid var(--line);outline-offset:-1px}.cell.e{outline-style:dashed}.cell.line{margin-left:6px;box-shadow:-4px 0 0 -2px var(--fg)}.cell i{display:block;height:100%}.cell i.s{flex:1;background:var(--muted)}.cell i.h{flex:1;background:repeating-linear-gradient(135deg,var(--high) 0 2px,transparent 2px 5px)}.stack .more{font-size:12px;color:var(--muted);margin-left:4px}.key .cell{margin:0 2px}.fine{color:var(--muted);font-size:13px}.vid{position:relative;width:min(100%,420px);outline:none;cursor:zoom-in}.vid>video{display:block;width:100%;border:1px solid var(--line);border-radius:6px;background:#1b1d22}.vid .pop{width:min(1100px,calc(100vw - 32px))}.vid .pop video{display:block;width:100%;max-height:calc(100vh - 60px);background:#1b1d22;border-radius:6px}.vid:hover .pop,.vid:focus .pop{display:block}.ba{display:flex;flex-wrap:wrap;gap:8px;margin:4px 0 8px;align-items:flex-start}.ba figure{margin:0;width:150px}.ba img{display:block;width:100%;border:1px solid var(--line);border-radius:6px;background:#484848}.ba figcaption{font-size:13px;margin-top:2px}.ba p{flex:1 1 100%;margin:0}.ba a{color:var(--muted)}.lead{margin:0 0 4px;font-size:16px}details.why{margin:0 0 10px}details.why summary{color:var(--muted);font-size:13px;cursor:pointer}details.why dl.doc{margin-top:6px;font-size:13px}" +
    ".card dl{display:grid;grid-template-columns:3em 1fr;gap:4px 10px;margin:6px 0}.card dt{color:var(--muted);font-size:13px;padding-top:1px}.card dd{margin:0;overflow-wrap:anywhere}" +
    ".vis{font-size:12px;padding:1px 8px;border-radius:999px;background:var(--bg);white-space:nowrap;margin-left:4px}.vis.same,.vis.intended{color:var(--ok)}.vis.close{color:var(--note)}.vis.changes{color:var(--accent)}" +
    ".tool{color:var(--ok);font-size:14px}.warn{color:var(--note);font-size:14px}" +
    ".pics{display:grid;gap:8px;align-content:start}.pv{margin:0;position:relative}.pv figcaption{color:var(--muted);font-size:12px;overflow-wrap:anywhere;line-height:1.4;margin-top:2px}" +
    ".frame{display:block;position:relative;width:min(100%,var(--fw,200px));overflow:hidden;border:1px solid var(--line);border-radius:6px;background:repeating-conic-gradient(var(--chk1) 0 25%,var(--chk2) 0 50%) 0 0/16px 16px}" +
    ".frame.add{background:#000}.frame.px .tex{image-rendering:pixelated}" +
    ".tex{position:absolute;display:block;background-repeat:no-repeat}.tex img{position:absolute;left:0;top:0;display:block;max-width:none}.tex svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}.tex rect{fill:none;stroke:var(--mark);stroke-width:2;vector-effect:non-scaling-stroke}" +
    ".pop{display:none;position:fixed;right:16px;top:50%;transform:translateY(-50%);width:min(640px,calc(100vw - 32px));z-index:10;background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:10px;box-shadow:0 8px 28px rgba(0,0,0,.25)}" +
    "" +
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
    "</div>" + (Object.keys((doc.captures || {}).cards || {}).length ? VIDEO_JS : "") + "</body></html>";
}

module.exports = { html: html, copyImages: copyImages, imageFiles: imageFiles };
