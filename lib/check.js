// Runs the v0.1 rules of protocol/rules.md over one input folder and returns the findings.json
// object. Reads files only.
"use strict";
var fs = require("fs");
var path = require("path");
var { walk, kindOf } = require("./scan");
var { imageMeta } = require("./imagemeta");
var { parseAtlas } = require("./atlas");
var { audioInfo } = require("./audio");

var VERSION = require("../package.json").version;
var MB = 1048576;
var r1 = function (x) { return Math.round(x * 10) / 10; };
var r2 = function (x) { return Math.round(x * 100) / 100; };
var kb = function (b) { return b >= MB ? r1(b / MB) + " MB" : Math.round(b / 1024) + " KB"; };

function check(root, opts) {
  opts = opts || {};
  var T = opts.thresholds || JSON.parse(fs.readFileSync(path.join(__dirname, "..", "protocol", "thresholds.json"), "utf8"));
  var files = walk(root);
  var findings = [];
  var unreadable = [];
  var totals = { gpuMB: 0, audioMB: 0, removableKb: 0 };
  var read = function (rel) { return fs.readFileSync(path.join(root, rel)); };

  // Atlas pages, so texture rows can say an image is a page and atlas-usage can find page sizes.
  var pageOf = {};
  var atlases = [];
  files.atlases.forEach(function (rel) {
    try {
      var pages = parseAtlas(read(rel).toString("utf8"));
      if (!pages.length) throw new Error("no pages");
      atlases.push({ rel: rel, pages: pages });
      pages.forEach(function (p) { pageOf[path.posix.join(path.posix.dirname(rel), p.file)] = rel; });
    } catch (e) { unreadable.push(rel + "：" + e.message); }
  });

  // image-metadata and texture-size
  var dims = {};
  files.images.forEach(function (rel) {
    var buf;
    try { buf = read(rel); } catch (e) { unreadable.push(rel + "：" + e.message); return; }
    var info = imageMeta(buf);
    if (!info.type || !info.w || !info.h) { unreadable.push(rel + "：讀不到圖片尺寸"); return; }
    dims[rel] = info;
    var gpu = info.w * info.h * 4;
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

  // atlas-usage: page use
  atlases.forEach(function (a) {
    a.pages.forEach(function (p) {
      var imgRel = path.posix.join(path.posix.dirname(a.rel), p.file);
      var w = p.w || (dims[imgRel] && dims[imgRel].w);
      var h = p.h || (dims[imgRel] && dims[imgRel].h);
      if (!w || !h) { unreadable.push(a.rel + "：讀不到 " + p.file + " 的尺寸"); return; }
      var area = w * h;
      if (area < T.atlasUsage.minPagePx) return;
      var used = p.regions.reduce(function (s, r) { return s + r.w * r.h; }, 0) / area;
      if (used >= T.atlasUsage.minUsed) return;
      var gpu = area * 4 / MB;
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
    var dec = info.sec * T.audio.decodeRate * info.channels * 4 / MB;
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
      detail: (why.length ? why.join("；") + "。" : "") + "解碼後大小 = 長度 × " + T.audio.decodeRate + " × 聲道數 × 4 bytes，跟檔案大小無關。",
      numbers: { sec: r2(info.sec), channels: info.channels, rate: info.rate, decodedMb: r1(dec), format: info.format }
    });
  });

  // Spine versions
  var spine = {};
  files.skeletons.forEach(function (rel) {
    try { var v = JSON.parse(read(rel).toString("utf8")).skeleton.spine || "?"; spine[v] = (spine[v] || 0) + 1; }
    catch (e) { unreadable.push(rel + "：JSON 解析失敗"); }
  });

  var order = { high: 0, note: 1 };
  var ruleOrder = { "image-metadata": 0, "texture-size": 1, "atlas-usage": 2, "audio-size": 3 };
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
  if (files.atlases.length) summary.push("圖集 " + files.atlases.length + " 個" + (au.length ? "，" + au.length + " 頁用量低於 " + Math.round(T.atlasUsage.minUsed * 100) + "%，重新排版最多省約 " + r1(au.reduce(function (s, f) { return s + f.numbers.saveMbMax; }, 0)) + " MB" : "，頁面用量都在門檻以上") + "。");
  if (files.audio.length) summary.push("音效 " + audioCount + " 個，解碼後合計約 " + totals.audioMB + " MB" + (shortStereo ? "；" + shortStereo + " 個短音效是立體聲" : "") + "。");
  var sv = Object.keys(spine);
  if (sv.length) summary.push("Spine 骨架 " + files.skeletons.length + " 個（" + sv.map(function (v) { return v + " ×" + spine[v]; }).join("、") + "）。fill-layers 在 v0.2 才會執行。");
  if (unreadable.length) summary.push(unreadable.length + " 個檔案讀不了，列在 unreadable。");

  return {
    tool: "art-preflight",
    version: VERSION,
    input: { name: inputName(root), kind: kindOf(path.resolve(root)) || (files.skeletons.length ? "spine-export" : "folder"), files: { images: files.images.length, atlases: files.atlases.length, skeletons: files.skeletons.length, audio: files.audio.length, other: files.other } },
    design: null,
    spine: spine,
    summary: summary,
    findings: findings,
    totals: totals,
    unreadable: unreadable
  };
}

// The folder's name; a Cocos assets/ folder gets its project's name in front so runs are told apart.
function inputName(root) {
  var full = path.resolve(root);
  var base = path.basename(full);
  return /^assets$/i.test(base) ? path.basename(path.dirname(full)) + "-" + base : base;
}

module.exports = { check: check, inputName: inputName };
