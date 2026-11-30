// Runs the v0.1 rules of protocol/rules.md over one input folder and returns the findings.json
// object. Reads files only.
"use strict";
var fs = require("fs");
var path = require("path");
var { walk } = require("./scan");
var { imageMeta } = require("./imagemeta");
var { parseAtlas } = require("./atlas");
var { parseSheet } = require("./sheets");
var { audioInfo } = require("./audio");
var { decodeAlpha, alphaBox } = require("./png");
var { spineRules } = require("./spinerules");
var { localeDuplicates, softDownscale, softOne } = require("./filerules");
var engines = require("./engines");

var VERSION = require("../package.json").version;
var MB = 1048576;
var r1 = function (x) { return Math.round(x * 10) / 10; };
var r2 = function (x) { return Math.round(x * 100) / 100; };
var kb = function (b) { return b >= MB ? r1(b / MB) + " MB" : Math.round(b / 1024) + " KB"; };

function check(root, opts) {
  opts = opts || {};
  var T = opts.thresholds || JSON.parse(fs.readFileSync(path.join(__dirname, "..", "protocol", "thresholds.json"), "utf8"));
  var project = engines.detect(root);
  var files = walk(root, project);
  var findings = [];
  var unreadable = [];
  var totals = { gpuMB: 0, audioMB: 0, removableKb: 0 };
  var read = function (rel) { return fs.readFileSync(path.join(root, rel)); };

  // Atlas pages, so texture rows can say an image is a page and atlas-usage can find page sizes.
  var pageOf = {};
  var atlases = [];
  var addAtlas = function (rel, format, pages) {
    atlases.push({ rel: rel, format: format, pages: pages });
    pages.forEach(function (p) { pageOf[path.posix.join(path.posix.dirname(rel), p.file)] = rel; });
  };
  var imageSet = {};
  files.images.forEach(function (rel) { imageSet[rel] = 1; });
  files.atlases.forEach(function (rel) {
    try {
      var buf = read(rel);
      // A LayaAir .atlas is JSON.
      if (/^\s*\{/.test(buf.toString("utf8", 0, 64).replace(/^\uFEFF/, ""))) {
        var sj = parseSheet(rel, buf);
        if (!sj) throw new Error("JSON 圖集格式不認得");
        addAtlas(rel, sj.format, sj.pages);
        return;
      }
      var pages = parseAtlas(buf.toString("utf8"));
      if (!pages.length) throw new Error("no pages");
      addAtlas(rel, "spine", pages);
    } catch (e) { unreadable.push(rel + "：" + e.message); }
  });
  // Sprite sheets (TexturePacker JSON, plist, ...). A candidate that is not a sheet counts as other.
  files.sheets.forEach(function (rel) {
    var sh;
    try { sh = parseSheet(rel, read(rel)); } catch (e) { sh = null; }
    if (!sh) { files.other += 1; return; }
    if (sh.missing) {
      // A plist without a texture name: the same base name with .png next to it, if there is one.
      var guess = rel.replace(/\.plist$/i, ".png");
      if (!imageSet[guess]) { unreadable.push(rel + "：plist 沒寫圖片檔名，旁邊也沒有同名 .png"); return; }
      sh = { format: "plist", pages: [{ file: path.posix.basename(guess), w: null, h: null, regions: sh.regions }] };
    }
    addAtlas(rel, sh.format, sh.pages);
  });
  files.atlases = atlases.map(function (a) { return a.rel; });

  // image-metadata and texture-size
  var dims = {};
  files.images.forEach(function (rel) {
    var buf;
    try { buf = read(rel); } catch (e) { unreadable.push(rel + "：" + e.message); return; }
    var info = imageMeta(buf);
    if (!info.type || !info.w || !info.h) { unreadable.push(rel + "：讀不到圖片尺寸"); return; }
    dims[rel] = info;
    var gpu = info.w * info.h * T.runtime.bytesPerPixel;
    totals.gpuMB += gpu / MB;
    var page = pageOf[rel] ? "圖集頁" : "圖";

    if (info.removable >= T.imageMetadata.minKb * 1024) {
      totals.removableKb += info.removable / 1024;
      var big = info.meta.filter(function (m) { return m.removable; }).sort(function (a, b) { return b.bytes - a.bytes; })[0];
      findings.push({
        rule: "image-metadata",
        level: info.removable / info.bytes >= T.imageMetadata.highShare ? "high" : "note",
        file: rel,
        title: "夾帶 " + kb(info.removable) + " 可拿掉的中繼資料（檔案 " + kb(info.bytes) + "）",
        detail: "最大的是 " + big.kind + (big.key ? "（" + big.key + "）" : "") + " " + kb(big.bytes) + "。拿掉後像素不變，可用 fix。",
        fixable: true,
        numbers: { bytes: info.bytes, removableKb: Math.round(info.removable / 1024), w: info.w, h: info.h, biggest: { kind: big.kind, key: big.key, kb: Math.round(big.bytes / 1024) } }
      });
    }

    var why = [];
    var level = "note";
    var side = Math.max(info.w, info.h);
    if (side > T.textureSize.maxSide) { why.push("單邊 " + side + " 超過 " + T.textureSize.maxSide + "，很多手機 GPU 的貼圖上限就是這個值"); level = "high"; }
    else if (side > T.textureSize.warnSide) why.push("單邊 " + side + " 超過 " + T.textureSize.warnSide);
    var bpp = info.bytes / (info.w * info.h);
    if (bpp > 4 && info.bytes >= T.textureSize.bloatMinKb * 1024) why.push("檔案比沒壓縮的像素還大（每像素 " + r1(bpp) + " bytes）" + (info.removable >= T.imageMetadata.minKb * 1024 ? "，見 image-metadata" : ""));
    if (why.length) {
      findings.push({
        rule: "texture-size",
        level: level,
        file: rel,
        title: page + " " + info.w + "×" + info.h + "，GPU 約 " + r1(gpu / MB) + " MB",
        detail: why.join("；") + "。",
        numbers: { w: info.w, h: info.h, gpuMb: r1(gpu / MB), bytes: info.bytes, bytesPerPixel: r2(bpp), atlas: pageOf[rel] }
      });
    }
  });

  // atlas-usage, transparent margins: regions on a PNG page whose drawn pixels cover little of the
  // packed rectangle. One finding per page.
  function trimRegions(a, p, imgRel) {
    if (!/\.png$/i.test(imgRel) || !dims[imgRel]) return;
    var img;
    try { img = decodeAlpha(read(imgRel)); } catch (e) { img = null; }
    if (!img) { unreadable.push(imgRel + "：無法解碼 PNG，透明邊未檢查"); return; }
    // soft-downscale for this page's regions, with the same decode.
    if (!opts.fast) { var sf = softOne(imgRel, img, p.regions, T); if (sf) findings.push(sf); }
    var hits = [];
    p.regions.forEach(function (r) {
      if (r.w * r.h < T.atlasUsage.minRegionPx) return;
      var pw = r.rotate ? r.h : r.w, ph = r.rotate ? r.w : r.h;
      var box = alphaBox(img, r.x, r.y, pw, ph);
      var content = box ? box.w * box.h : 0;
      var share = 1 - content / (pw * ph);
      if (share >= T.atlasUsage.trimShare) hits.push({ name: r.name, w: r.w, h: r.h, cw: box ? (r.rotate ? box.h : box.w) : 0, ch: box ? (r.rotate ? box.w : box.h) : 0, transparent: r2(share), px: pw * ph - content });
    });
    if (!hits.length) return;
    hits.sort(function (x, y) { return y.px - x.px; });
    var px = hits.reduce(function (s, x) { return s + x.px; }, 0);
    findings.push({
      rule: "atlas-usage",
      level: "note",
      file: imgRel,
      title: hits.length + " 個區塊的透明邊占區塊 " + Math.round(T.atlasUsage.trimShare * 100) + "% 以上，合計約占頁面 " + Math.round(px / (img.w * img.h) * 100) + "%",
      detail: hits.slice(0, 6).map(function (x) { return x.name + " " + x.w + "×" + x.h + (x.cw ? " → 內容 " + x.cw + "×" + x.ch : "（全透明）"); }).join("；") + (hits.length > 6 ? "；另 " + (hits.length - 6) + " 個" : "") + "。匯出時開啟裁切透明邊（strip whitespace），或在原圖裁掉。",
      numbers: { atlas: a.rel, regions: hits.slice(0, 20), pageShare: r2(px / (img.w * img.h)) }
    });
  }

  // atlas-usage: page use
  atlases.forEach(function (a) {
    a.pages.forEach(function (p) {
      var imgRel = path.posix.join(path.posix.dirname(a.rel), p.file);
      var w = p.w || (dims[imgRel] && dims[imgRel].w);
      var h = p.h || (dims[imgRel] && dims[imgRel].h);
      if (!w || !h) { unreadable.push(a.rel + "：讀不到 " + p.file + " 的尺寸"); return; }
      if (!opts.fast) trimRegions(a, p, imgRel);
      var area = w * h;
      if (area < T.atlasUsage.minPagePx) return;
      var used = p.regions.reduce(function (s, r) { return s + r.w * r.h; }, 0) / area;
      if (used >= T.atlasUsage.minUsed) return;
      var gpu = area * T.runtime.bytesPerPixel / MB;
      findings.push({
        rule: "atlas-usage",
        level: "note",
        file: imgRel,
        title: "圖集頁 " + w + "×" + h + " 只用了 " + Math.round(used * 100) + "%，重新排版最多省約 " + r1(gpu * (1 - used)) + " MB",
        detail: p.regions.length + " 個區塊，頁面 GPU 約 " + r1(gpu) + " MB。可省的量是上限，實際要看重新排版後的頁面尺寸。",
        numbers: { atlas: a.rel, w: w, h: h, gpuMb: r1(gpu), used: r2(used), regions: p.regions.length, saveMbMax: r1(gpu * (1 - used)) }
      });
    });
  });

  // audio-size
  var audioCount = 0, shortStereo = 0;
  files.audio.forEach(function (rel) {
    var info;
    try { info = audioInfo(read(rel), path.extname(rel)); } catch (e) { info = null; }
    if (!info || !(info.sec > 0)) { unreadable.push(rel + "：讀不到長度或聲道"); return; }
    audioCount += 1;
    var dec = info.sec * T.runtime.audioDecodeRate * info.channels * T.runtime.audioBytesPerSample / MB;
    totals.audioMB += dec;
    var why = [];
    if (info.channels >= 2 && info.sec <= T.audio.sfxMaxSec) { why.push("短音效是立體聲，轉成單聲道後解碼大小減半"); shortStereo += 1; }
    if (info.sec >= T.audio.longSec) why.push("長度 " + r1(info.sec) + " 秒");
    var high = dec >= T.audio.highMb;
    if (!why.length && !high) return;
    findings.push({
      rule: "audio-size",
      level: high ? "high" : "note",
      file: rel,
      title: r1(info.sec) + " 秒、" + (info.channels === 1 ? "單聲道" : info.channels + " 聲道") + "，解碼後約 " + r1(dec) + " MB",
      detail: (why.length ? why.join("；") + "。" : "") + "解碼後大小 = 長度 × " + T.runtime.audioDecodeRate + " × 聲道數 × " + T.runtime.audioBytesPerSample + " bytes（假設全部解碼成 PCM），跟檔案大小無關。",
      numbers: { sec: r2(info.sec), channels: info.channels, rate: info.rate, decodedMb: r1(dec), format: info.format }
    });
  });

  // Spine versions and the Spine rules (estimates)
  var design = opts.design || (project && project.design()) || null;
  var spine = {};
  var seenSkeleton = {};
  files.skeletons.forEach(function (rel) {
    var json, text = read(rel);
    try { json = JSON.parse(text.toString("utf8")); } catch (e) { unreadable.push(rel + "：JSON 解析失敗"); return; }
    var v = (json.skeleton && json.skeleton.spine) || "?";
    spine[v] = (spine[v] || 0) + 1;
    // A byte-identical skeleton (one per language folder, say) is listed once, with its copies.
    var hash = require("crypto").createHash("sha1").update(text).digest("hex");
    if (seenSkeleton[hash]) { seenSkeleton[hash].forEach(function (f) { (f.numbers.sameAs = f.numbers.sameAs || []).push(rel); }); return; }
    try {
      var fs2 = spineRules({ rel: rel, json: json, design: design, T: T, atlases: atlases });
      seenSkeleton[hash] = fs2;
      fs2.forEach(function (f) { findings.push(f); });
    }
    catch (e) { unreadable.push(rel + "：骨架計算失敗（" + String(e.message).slice(0, 60) + "）"); }
  });

  // locale-duplicates and soft-downscale
  var imgs = files.images.filter(function (r) { return dims[r]; });
  var regionsOf = {};
  atlases.forEach(function (a) { a.pages.forEach(function (p) { regionsOf[path.posix.join(path.posix.dirname(a.rel), p.file)] = p.regions; }); });
  localeDuplicates({ images: imgs, dims: dims, read: read, T: T }).forEach(function (f) { findings.push(f); });
  if (!opts.fast) softDownscale({ images: imgs, dims: dims, read: read, T: T, pages: regionsOf }).forEach(function (f) { findings.push(f); });

  var order = { high: 0, note: 1 };
  var ruleOrder = { "image-metadata": 0, "texture-size": 1, "atlas-usage": 2, "soft-downscale": 3, "locale-duplicates": 4, "fill-layers": 5, "alpha-hidden": 6, "setup-pose-hidden": 7, "batch-breaks": 8, "static-slots": 9, "audio-size": 10 };
  findings.sort(function (a, b) { return order[a.level] - order[b.level] || ruleOrder[a.rule] - ruleOrder[b.rule] || a.file.localeCompare(b.file); });

  totals.gpuMB = r1(totals.gpuMB);
  totals.audioMB = r1(totals.audioMB);
  totals.removableKb = Math.round(totals.removableKb);

  var count = function (rule) { return findings.filter(function (f) { return f.rule === rule; }); };
  var summary = [];
  summary.push("圖片 " + files.images.length + " 張，全部同時載入的 GPU 大小約 " + totals.gpuMB + " MB（上限，實際看遊戲當下載入哪些圖）。");
  var md = count("image-metadata");
  summary.push(md.length ? md.length + " 張圖夾帶可拿掉的中繼資料，共 " + kb(totals.removableKb * 1024) + "，可用 fix 無損拿掉。" : "沒有夾帶大量中繼資料的圖。");
  var ts = count("texture-size");
  if (ts.length) summary.push(ts.length + " 張圖尺寸過大或檔案比像素還大" + (ts.some(function (f) { return f.level === "high"; }) ? "，其中有超過 " + T.textureSize.maxSide + " 的" : "") + "。");
  var au = count("atlas-usage");
  var auPage = au.filter(function (f) { return f.numbers.used != null; });
  var auTrim = au.filter(function (f) { return f.numbers.used == null; });
  if (files.atlases.length) summary.push("圖集 " + files.atlases.length + " 個" + (auPage.length ? "，" + auPage.length + " 頁用量低於 " + Math.round(T.atlasUsage.minUsed * 100) + "%，重新排版最多省約 " + r1(auPage.reduce(function (s, f) { return s + f.numbers.saveMbMax; }, 0)) + " MB" : "，頁面用量都在門檻以上") + (auTrim.length ? "；" + auTrim.length + " 頁有透明邊很大的區塊" : "") + "。");
  if (files.audio.length) summary.push("音效 " + audioCount + " 個，解碼後合計約 " + totals.audioMB + " MB" + (shortStereo ? "；" + shortStereo + " 個短音效是立體聲" : "") + "。");
  var sv = Object.keys(spine);
  if (sv.length) {
    var fl = count("fill-layers");
    summary.push("Spine 骨架 " + files.skeletons.length + " 個（" + sv.map(function (v) { return v + " ×" + spine[v]; }).join("、") + "）。" +
      (design ? "以設計解析度 " + design.w + "×" + design.h + "（" + design.source + "）估算，" + (fl.length ? fl.length + " 個骨架最多同時畫 " + T.fillLayers.list + " 層全螢幕以上，最高約 " + r1(Math.max.apply(null, fl.map(function (f) { return f.numbers.peakLayers; }))) + " 層（估算）。" : "沒有骨架超過 " + T.fillLayers.list + " 層全螢幕（估算）。")
        : (project ? "專案裡讀不到設計解析度" : "沒有認出引擎專案，讀不到設計解析度") + "，fill-layers 沒有執行；用 --design 寬x高 指定後再跑。"));
    var spineCounts = [["alpha-hidden", "用 alpha 藏附件"], ["setup-pose-hidden", "初始姿勢掛著動畫一開始就關掉的附件"], ["batch-breaks", "draw call 偏多"], ["static-slots", "有多個完全不動的 slot"]]
      .map(function (x) { var n = count(x[0]).length; return n ? x[1] + " " + n + " 個" : null; }).filter(Boolean);
    if (spineCounts.length) summary.push("骨架另外列出：" + spineCounts.join("、") + "（估算）。");
  }
  var ld = count("locale-duplicates");
  if (ld.length) summary.push(ld.length + " 組語系資料夾有內容完全相同的圖，多出約 " + r1(ld.reduce(function (s, f) { return s + f.numbers.extraMb; }, 0)) + " MB 檔案。");
  var sd = count("soft-downscale");
  if (sd.length) summary.push(sd.length + " 張 PNG 有縮成一半也看不太出差別的部分，最多可省約 " + r1(sd.reduce(function (s, f) { return s + f.numbers.saveMbMax; }, 0)) + " MB GPU。");
  if (unreadable.length) summary.push(unreadable.length + " 個檔案讀不了，列在 unreadable。");

  return {
    tool: "art-preflight",
    version: VERSION,
    input: { name: inputName(root), kind: project ? project.kind : (files.skeletons.length ? "spine-export" : "folder"), files: { images: files.images.length, atlases: files.atlases.length, skeletons: files.skeletons.length, audio: files.audio.length, other: files.other } },
    design: design || null,
    spine: spine,
    summary: summary,
    findings: findings,
    totals: totals,
    unreadable: unreadable
  };
}

// The folder's name; a generic asset folder name (assets, res, resources, Assets) gets its parent's
// name in front so runs are told apart.
function inputName(root) {
  var full = path.resolve(root);
  var base = path.basename(full);
  return /^(assets|res|resources)$/i.test(base) ? path.basename(path.dirname(full)) + "-" + base : base;
}

module.exports = { check: check, inputName: inputName };
