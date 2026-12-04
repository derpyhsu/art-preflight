// Runs the v0.1 rules of protocol/rules.md over one input folder and returns the findings.json
// object. Reads files only.
"use strict";
var fs = require("fs");
var path = require("path");
var { walk } = require("./scan");
var { imageMeta } = require("./imagemeta");
var { parseAtlas } = require("./atlas");
var { parseSheet } = require("./sheets");
var { audioInfo, stereoSame } = require("./audio");
var { decodeAlpha, alphaBox } = require("./png");
var { spineRules, atlasFor, regionAttachments } = require("./spinerules");
var { localeIndex, localeDuplicates, softDownscale, softOne } = require("./filerules");
var engines = require("./engines");

var VERSION = require("../package.json").version;
var MB = 1048576;
var r1 = function (x) { return Math.round(x * 10) / 10; };
var r2 = function (x) { return Math.round(x * 100) / 100; };
var kb = function (b) { return b >= MB ? r1(b / MB) + " MB" : Math.round(b / 1024) + " KB"; };
// "下載少 X，Fast 4G 約快 Y 秒"
function downloadText(bytes, rt) {
  var sec = bytes * 8 / (rt.downloadMbps * 1e6);
  return "下載少 " + kb(bytes) + (sec >= 0.05 ? "，" + rt.downloadLabel + " 約快 " + (sec >= 1 ? r1(sec) : r2(sec)) + " 秒" : "");
}

// P0: a picture that may not show at all (an image side over textureSize.maxSide), or layers drawn
//     at one moment reaching fillLayers.high for priority.p0MinSec.
// P1: other high findings (big memory, big download); layers reaching fillLayers.list for
//     priority.p0MinSec; many draw calls.
// P2: frame-rate or on-screen findings under those marks; memory or download over the priority
//     thresholds.
// P3: the rest.
// Visible layers (fill-layers) and layers drawn while invisible (alpha-hidden, only the listed
// slots) use the same marks. Hidden-by-alpha counts only when the runtime is assumed to draw alpha
// 0; draw counts are CPU and never above P1; a setup-pose flash depends on how code shows the
// skeleton, so P2 at most.
function layerPriority(overHigh, overList, P) {
  if (overHigh != null && overHigh >= P.p0MinSec) return "P0";
  if (overList != null && overList >= P.p0MinSec) return "P1";
  return "P2";
}
function priorityOf(f, T) {
  var o = f.outcome || {}, P = T.priority, n = f.numbers || {};
  if (f.rule === "texture-size" && f.level === "high") return "P0";
  // A skeleton fails to load or shows other pixels; an atlas no skeleton next to it uses may be a
  // leftover.
  if (f.rule === "missing-region") return "P0";
  if (f.rule === "atlas-mismatch") return n.paired ? "P0" : "P3";
  // A mesh picture stretched by what was stripped: plain to see from about 5% of its side.
  if (f.rule === "mesh-stripped") return (n.maxShare || 0) >= 0.05 ? "P1" : "P2";
  // A setup-pose peak (no animation) has no duration: it lasts as long as the skeleton shows.
  if (f.rule === "fill-layers") return n.overSec == null ? ((n.peakLayers || 0) >= T.fillLayers.high ? "P0" : "P1") : layerPriority(Math.max(n.overHighSec || 0, n.overHighSecMax || 0), Math.max(n.overSec || 0, n.overSecMax || 0), P);
  if (f.rule === "alpha-hidden") {
    if (!T.runtime.zeroAlphaDrawn) return "P3";
    if (n.peakLayers != null && n.peakLayers < T.alphaHidden.minorLayers) return "P3";
    return layerPriority(n.overHighSec, n.overListSec, P);
  }
  if (f.rule === "batch-breaks") return f.level === "high" ? "P1" : "P2";
  // CPU work like draw counts: never above P1.
  if (f.rule === "heavy-skeleton") return f.level === "high" ? "P1" : "P2";
  if (f.rule === "setup-pose-hidden") return "P2";
  if (f.rule === "static-slots") return "P3";
  if (f.level === "high") return "P1";
  if (o.kind === "memory" && (o.mb || 0) >= P.p2MemoryMb) return "P2";
  if (o.kind === "download" && (o.bytes || 0) >= P.p2DownloadMb * MB) return "P2";
  return "P3";
}

function check(root, opts) {
  opts = opts || {};
  var T = opts.thresholds || JSON.parse(fs.readFileSync(path.join(__dirname, "..", "protocol", "thresholds.json"), "utf8"));
  var project = engines.detect(root);
  // The project turns off drawing alpha-0 attachments (thresholds runtime zeroAlphaSkipCalls):
  // those pieces leave the counts of the skeletons it covers.
  var zeroSkip = T.runtime.zeroAlphaDrawn !== false && project && project.zeroAlphaSkip ? project.zeroAlphaSkip(T.runtime.zeroAlphaSkipCalls) : null;
  var zeroCached = 0;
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
        level: info.removable / info.bytes >= T.imageMetadata.highShare && info.removable >= T.imageMetadata.highMinKb * 1024 ? "high" : "note",
        file: rel, owner: "art",
        title: "夾帶 " + kb(info.removable) + " 用不到的編輯紀錄（檔案 " + kb(info.bytes) + "）",
        detail: "最大的一段是 " + big.kind + (big.key ? "（" + big.key + "）" : "") + " " + kb(big.bytes) + "。",
        fixable: true,
        where: { file: rel, atlas: pageOf[rel] || null },
        images: [{ file: rel, w: info.w, h: info.h }],
        outcome: { kind: "download", text: downloadText(info.removable, T.runtime) + "；畫面、記憶體不變", bytes: info.removable },
        certainty: "exact", risks: [],
        actions: [{ action: "strip-metadata", auto: true, safety: "lossless" }],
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
      var big2 = side > T.textureSize.warnSide;
      var save2 = r1(gpu / MB * (1 - Math.pow(T.textureSize.warnSide / side, 2)));
      findings.push({
        rule: "texture-size",
        level: level,
        file: rel, owner: "art",
        where: { file: rel, atlas: pageOf[rel] || null },
        images: [{ file: rel, w: info.w, h: info.h }],
        outcome: big2
          ? { kind: "memory", text: (side > T.textureSize.maxSide ? "貼圖上限 4096 的手機不再黑塊或缺圖；" : "") + "縮到單邊 " + T.textureSize.warnSide + " 以內，記憶體最多少約 " + save2 + " MB", mb: save2 }
          : { kind: "download", text: "檔案變小、下載變快；記憶體不變", bytes: 0 },
        certainty: big2 ? "upper" : "exact",
        risks: big2 ? ["changes-image-size"] : [],
        actions: [{ action: big2 ? "resize-image" : "strip-metadata", auto: !big2, safety: big2 ? "art-review" : "lossless" }],
        title: page + " " + info.w + "×" + info.h + "，GPU 約 " + r1(gpu / MB) + " MB",
        detail: why.join("；") + "。",
        numbers: { w: info.w, h: info.h, gpuMb: r1(gpu / MB), bytes: info.bytes, bytesPerPixel: r2(bpp), atlas: pageOf[rel] }
      });
    }
  });

  // A page image can be listed by several atlases (a skeleton exported twice, a stale copy, two
  // skeletons packed together). Each page is checked once. The atlas with the most regions on it
  // is the base; another atlas adds its regions only when it gives the page the same size and the
  // region does not overlap one already counted, so a stale packing of the same file name is not
  // counted twice and a page shared by two skeletons is not counted half used.
  var pageList = [], pageByImg = {};
  atlases.forEach(function (a) {
    a.pages.forEach(function (p) {
      var imgRel = path.posix.join(path.posix.dirname(a.rel), p.file);
      var e = pageByImg[imgRel];
      if (!e) { e = pageByImg[imgRel] = { imgRel: imgRel, sources: [], atlases: [] }; pageList.push(e); }
      e.atlases.push(a.rel);
      e.sources.push({ a: a, p: p });
    });
  });
  var rectOf = function (r) { return { x: r.x, y: r.y, w: r.rotate ? r.h : r.w, h: r.rotate ? r.w : r.h }; };
  var overlaps = function (r, q) { var A = rectOf(r), B = rectOf(q); return A.x < B.x + B.w && B.x < A.x + A.w && A.y < B.y + B.h && B.y < A.y + A.h; };
  pageList.forEach(function (e) {
    // Each .atlas is checked against the PNG on its own. One whose page size differs is listed as
    // atlas-mismatch; the base is an atlas that fits, if any, so a stale copy does not hide a good one.
    var d = dims[e.imgRel];
    var fits = function (s) { return !s.p.w || !s.p.h || !d || !d.w || !d.h || (s.p.w === d.w && s.p.h === d.h); };
    e.mismatch = e.sources.filter(function (s) { return !fits(s); });
    var src = e.sources.slice().sort(function (x, y) { return (fits(y) ? 1 : 0) - (fits(x) ? 1 : 0) || y.p.regions.length - x.p.regions.length; });
    var base = src[0];
    e.baseFits = fits(base);
    var regions = base.p.regions.slice();
    src.slice(1).forEach(function (o) {
      if (!fits(o) || (o.p.w && base.p.w && (o.p.w !== base.p.w || o.p.h !== base.p.h))) return;
      o.p.regions.forEach(function (r) { if (!regions.some(function (q) { return overlaps(r, q); })) regions.push(r); });
    });
    e.a = base.a;
    e.p = Object.assign({}, base.p, { regions: regions });
    delete e.sources;
  });
  // Each page belongs to one atlas (the base above), so every finding on the page links to it.
  var pageAtlas = {};
  pageList.forEach(function (e) { pageAtlas[e.imgRel] = e.a.rel; });

  // The smallest page (halving the longer side each step) that the regions still fit on.
  function smallerPage(w, h, regions) {
    var used = regions.reduce(function (s, r) { return s + r.w * r.h; }, 0);
    var fits = function (W, H) {
      if (used > W * H * T.atlasUsage.packEfficiency) return false;
      return regions.every(function (r) { return (r.w <= W && r.h <= H) || (r.h <= W && r.w <= H); });
    };
    var W = w, H = h;
    for (;;) {
      var nW = W >= H ? W / 2 : W, nH = W >= H ? H : H / 2;
      if (nW < 64 || nH < 64 || !fits(nW, nH)) break;
      W = nW; H = nH;
    }
    return { w: W, h: H };
  }

  // atlas-usage, transparent margins: regions on a PNG page whose drawn pixels cover little of the
  // packed rectangle. One finding per page.
  function trimRegions(a, p, imgRel, shared) {
    if (!/\.png$/i.test(imgRel) || !dims[imgRel]) return;
    var img;
    try { img = decodeAlpha(read(imgRel)); } catch (e) { img = null; }
    if (!img) { unreadable.push(imgRel + "：無法解碼 PNG，透明邊未檢查"); return; }
    // An .atlas that gives another page size than the PNG has (a stale .atlas, or the PNG replaced)
    // points at the wrong pixels: its regions are not read.
    if (p.w && p.h && (img.w !== p.w || img.h !== p.h)) return;
    // soft-downscale for this page's regions, with the same decode.
    if (!opts.fast) {
      var sf = softOne(imgRel, img, p.regions, T);
      if (sf) {
        sf.where.atlas = a.rel; sf.where.atlasFormat = a.format; sf.where.atlasPages = a.pages.length;
        // What the page becomes when these regions (or, for a one-page atlas packed at half, all of
        // them) are halved and the page is packed again: a page that cannot drop a size saves nothing.
        var hit = {};
        (sf.where.regions || []).forEach(function (nm) { hit[nm] = 1; });
        var half = function (all) { return p.regions.map(function (r) { return all || hit[r.name] ? Object.assign({}, r, { w: Math.ceil(r.w / 2), h: Math.ceil(r.h / 2) }) : r; }); };
        var whole = sf.numbers.share != null && sf.numbers.share >= 0.8 && a.pages.length === 1;
        var now = smallerPage(img.w, img.h, p.regions), to = smallerPage(img.w, img.h, half(whole));
        var save = (img.w * img.h - to.w * to.h) * T.runtime.bytesPerPixel / MB;
        var byRepack = (img.w * img.h - now.w * now.h) * T.runtime.bytesPerPixel / MB;
        sf.numbers.whole = whole; sf.numbers.toW = to.w; sf.numbers.toH = to.h; sf.numbers.saveMb = r1(save);
        // A page that cannot drop a size saves no memory: below the rule's line, not listed.
        if (save < T.softDownscale.minSaveMb) sf = null;
        else sf.outcome = { kind: "memory", text: "縮完重新打包，頁面 " + img.w + "×" + img.h + " → " + to.w + "×" + to.h + "，記憶體少約 " + r1(save) + " MB" + (byRepack > 0.05 ? "（其中約 " + r1(byRepack) + " MB 不縮、只重新排版也省得到）" : "") + "，下載也會變小", mb: r1(save) };
      }
      if (sf) {
        sf.certainty = "estimate";
        // The title's upper bound would contradict the repacked page above.
        sf.title = (sf.where.regions || []).length + " 個區塊縮成一半再放大，跟原圖幾乎一樣";
        findings.push(sf);
      }
    }
    var hits = [];
    p.regions.forEach(function (r) {
      if (r.w * r.h < T.atlasUsage.minRegionPx) return;
      var pw = r.rotate ? r.h : r.w, ph = r.rotate ? r.w : r.h;
      var box = alphaBox(img, r.x, r.y, pw, ph);
      var content = box ? box.w * box.h : 0;
      var share = 1 - content / (pw * ph);
      if (share >= T.atlasUsage.trimShare) hits.push({ name: r.name, x: r.x, y: r.y, pw: pw, ph: ph, w: r.w, h: r.h, cw: box ? (r.rotate ? box.h : box.w) : 0, ch: box ? (r.rotate ? box.w : box.h) : 0, transparent: r2(share), px: pw * ph - content });
    });
    if (!hits.length) return;
    hits.sort(function (x, y) { return y.px - x.px; });
    var px = hits.reduce(function (s, x) { return s + x.px; }, 0);
    var trimMb = px * T.runtime.bytesPerPixel / MB;
    if (trimMb < (T.atlasUsage.trimMinMb || 0)) return;
    var sharedNote = shared.length > 1 ? "這頁被 " + shared.length + " 個圖集共用：" + shared.map(function (x) { return path.posix.basename(x); }).join("、") + "。" : "";
    findings.push({
      rule: "atlas-usage",
      level: "note",
      file: imgRel, owner: "art",
      title: hits.length + " 個區塊四周透明邊很大，合計約占頁面 " + Math.round(px / (img.w * img.h) * 100) + "%",
      detail: hits.slice(0, 6).map(function (x) { return x.name + " " + x.w + "×" + x.h + (x.cw ? " → 有畫的只有 " + x.cw + "×" + x.ch : "（全透明）"); }).join("；") + (hits.length > 6 ? "；另 " + (hits.length - 6) + " 個" : "") + "。" + sharedNote,
      where: { file: imgRel, atlas: a.rel, atlases: shared, regions: hits.map(function (x) { return x.name; }) },
      images: [{ file: imgRel, w: img.w, h: img.h, marks: hits.slice(0, 300).map(function (x) { return { x: x.x, y: x.y, w: x.pw, h: x.ph }; }) }],
      outcome: { kind: "memory", text: "裁掉透明邊重新打包，頁面最多少約 " + r1(trimMb) + " MB 記憶體（頁面要能縮小才省得到）", mb: r1(trimMb) },
      certainty: "upper",
      overlaps: ["soft-downscale"],
      risks: shared.length > 1 ? ["moves-path"] : [],
      actions: [{ action: "trim-transparent", auto: false, safety: "art-review" }],
      numbers: { atlas: a.rel, atlases: shared, regions: hits.slice(0, 300), pageShare: r2(px / (img.w * img.h)), saveMbMax: r1(trimMb) }
    });
  }

  // atlas-usage: page use. Listed only when the regions fit on a smaller page, so the saving is real.
  pageList.forEach(function (e) {
    var a = e.a, p = e.p, imgRel = e.imgRel;
    var w = p.w || (dims[imgRel] && dims[imgRel].w);
    var h = p.h || (dims[imgRel] && dims[imgRel].h);
    if (!w || !h) { unreadable.push(a.rel + "：讀不到 " + p.file + " 的尺寸"); return; }
    // atlas-mismatch: an .atlas whose page size is not the PNG's points every region at other
    // pixels. When no atlas fits, nothing else on the page is checked. The priority waits for the
    // skeletons (paired: a skeleton next to that .atlas uses it).
    var d = dims[imgRel];
    e.mismatch.forEach(function (s) {
      var outside = s.p.regions.filter(function (r) { var R = rectOf(r); return R.x + R.w > d.w || R.y + R.h > d.h; }).length;
      findings.push({
        rule: "atlas-mismatch", level: "high", file: imgRel, owner: "art",
        title: "PNG 實際 " + d.w + "×" + d.h + "，" + path.posix.basename(s.a.rel) + " 記錄的是 " + s.p.w + "×" + s.p.h + "，兩個對不上",
        detail: (outside ? s.p.regions.length + " 個區塊有 " + outside + " 個落在 PNG 外面。" : "") + "畫出來會取到別的位置。" +
          (e.baseFits ? "另一個圖集 " + path.posix.basename(a.rel) + " 跟這張 PNG 對得上，這個 .atlas 可能是舊檔。" : ""),
        where: { file: imgRel, atlas: s.a.rel, atlases: e.atlases },
        // The frame is the larger of the PNG and the recorded page, so regions outside the PNG show.
        images: [{ file: imgRel, w: d.w, h: d.h, view: { w: Math.max(d.w, s.p.w), h: Math.max(d.h, s.p.h) }, marks: s.p.regions.slice(0, 400).map(rectOf) }],
        outcome: { kind: "glitch", text: "目標：PNG 和 .atlas 是同一次匯出（頁面尺寸、每個區塊的位置都對得上）" },
        certainty: "exact", risks: [],
        actions: [{ action: "reexport-atlas", auto: false, safety: "art-review" }],
        numbers: { atlas: s.a.rel, w: d.w, h: d.h, atlasW: s.p.w, atlasH: s.p.h, regions: s.p.regions.length, outside: outside, paired: false, otherFits: e.baseFits ? a.rel : null }
      });
    });
    if (!e.baseFits) return;
    if (!opts.fast) trimRegions(a, p, imgRel, e.atlases);
    var area = w * h;
    if (area < T.atlasUsage.minPagePx) return;
    var used = p.regions.reduce(function (s, r) { return s + r.w * r.h; }, 0) / area;
    if (used >= T.atlasUsage.minUsed) return;
    var gpu = area * T.runtime.bytesPerPixel / MB;
    var to = smallerPage(w, h, p.regions);
    var save = gpu - to.w * to.h * T.runtime.bytesPerPixel / MB;
    if (save < T.atlasUsage.minSaveMb) return;
    findings.push({
      rule: "atlas-usage",
      level: "note",
      file: imgRel, owner: "art",
      title: "圖集頁 " + w + "×" + h + " 只用了 " + Math.round(used * 100) + "%，排進 " + to.w + "×" + to.h + " 就放得下",
      detail: p.regions.length + " 個區塊，頁面記憶體約 " + r1(gpu) + " MB。" + (e.atlases.length > 1 ? "這頁被 " + e.atlases.length + " 個圖集共用：" + e.atlases.map(function (x) { return path.posix.basename(x); }).join("、") + "，要一起重新匯出。" : ""),
      where: { file: imgRel, atlas: a.rel, atlases: e.atlases },
      images: [{ file: imgRel, w: w, h: h, marks: dims[imgRel] && (dims[imgRel].w !== w || dims[imgRel].h !== h) ? null : p.regions.slice(0, 400).map(function (r) { return { x: r.x, y: r.y, w: r.rotate ? r.h : r.w, h: r.rotate ? r.w : r.h }; }) }],
      outcome: { kind: "memory", text: "記憶體少約 " + r1(save) + " MB（頁面 " + w + "×" + h + " → " + to.w + "×" + to.h + "），下載也會變小", mb: r1(save) },
      certainty: "estimate",
      risks: e.atlases.length > 1 ? ["moves-path"] : [],
      actions: [{ action: "repack-atlas", auto: false, safety: "art-review", params: { maxW: to.w, maxH: to.h } }],
      numbers: { atlas: a.rel, atlases: e.atlases, w: w, h: h, gpuMb: r1(gpu), used: r2(used), regions: p.regions.length, toW: to.w, toH: to.h, saveMb: r1(save) }
    });
  });

  // audio-size
  // Stereo files whose left and right channels are the same sound are listed together: mono halves
  // their memory and sounds the same. Stereo that differs is left alone; a format the reader cannot
  // compare is counted in the summary.
  var audioCount = 0, monoList = [], stereoUnknown = 0, streamed = 0;
  files.audio.forEach(function (rel) {
    var info, abuf;
    try { abuf = read(rel); info = audioInfo(abuf, path.extname(rel)); } catch (e) { info = null; }
    if (!info || !(info.sec > 0)) { unreadable.push(rel + "：讀不到長度或聲道"); return; }
    audioCount += 1;
    // Set by the engine to play from an <audio> element: decoded as it plays, not held whole.
    if (project && project.audioStreamed && project.audioStreamed(rel)) { streamed += 1; return; }
    var dec = info.sec * T.runtime.audioDecodeRate * info.channels * T.runtime.audioBytesPerSample / MB;
    totals.audioMB += dec;
    if (info.channels >= 2) {
      var same = null;
      try { same = stereoSame(abuf, path.extname(rel)); } catch (e) { same = null; }
      if (same === true) monoList.push({ file: rel, sec: r2(info.sec), decodedMb: r2(dec) });
      else if (same === null) stereoUnknown += 1;
    }
    var high = dec >= T.audio.highMb;
    if (info.sec < T.audio.longSec && !high) return;
    findings.push({
      rule: "audio-size",
      level: high ? "high" : "note",
      file: rel, owner: "audio",
      title: r1(info.sec) + " 秒、" + (info.channels === 1 ? "單聲道" : info.channels + " 聲道") + "，載入後一直占著約 " + r1(dec) + " MB 記憶體",
      detail: "載入時整段解碼成 32-bit 浮點，一直留在記憶體到釋放為止（" + T.runtime.audioDecodeRate + " Hz × 聲道數 × " + T.runtime.audioBytesPerSample + " bytes），跟檔案大小無關。",
      where: { file: rel },
      outcome: { kind: "memory", text: "改用 <audio> 邊播邊解碼，記憶體少約 " + r1(dec) + " MB；或循環段縮短一半，少約 " + r1(dec / 2) + " MB", mb: r1(dec) },
      certainty: "estimate",
      risks: [],
      actions: [{ action: "stream-bgm", auto: false, safety: "rd-confirm" }],
      numbers: { sec: r2(info.sec), channels: info.channels, rate: info.rate, decodedMb: r1(dec), format: info.format }
    });
  });
  if (monoList.length) {
    monoList.sort(function (a, b) { return b.decodedMb - a.decodedMb; });
    var stMb = monoList.reduce(function (s, x) { return s + x.decodedMb; }, 0);
    findings.push({
      rule: "audio-size", level: "note", file: monoList.length === 1 ? monoList[0].file : "（" + monoList.length + " 個音效）", owner: "audio",
      title: monoList.length + " 個立體聲音效的左右聲道一模一樣，載入後合計占著約 " + r1(stMb) + " MB 記憶體",
      detail: monoList.slice(0, 8).map(function (x) { return path.posix.basename(x.file) + "（" + x.sec + " 秒）"; }).join("、") + (monoList.length > 8 ? " 等" : "") + "。",
      where: { files: monoList.map(function (x) { return x.file; }) },
      outcome: { kind: "memory", text: "轉成單聲道，記憶體少約 " + r1(stMb / 2) + " MB（解碼後少一半），聽起來一樣", mb: r1(stMb / 2) },
      certainty: "estimate",
      risks: [],
      actions: [{ action: "mono-audio", auto: false, safety: "art-review" }],
      numbers: { files: monoList, decodedMb: r1(stMb), sameChannels: true }
    });
  }

  // Spine versions and the Spine rules (estimates)
  var design = opts.design || (project && project.design()) || null;
  var spine = {};
  var seenSkeleton = {};
  var pairedAtlas = {}, attachSize = {}, attachUse = {};
  files.skeletons.forEach(function (rel) {
    var json, text = read(rel);
    try { json = JSON.parse(text.toString("utf8")); } catch (e) { unreadable.push(rel + "：JSON 解析失敗"); return; }
    var v = (json.skeleton && json.skeleton.spine) || "?";
    spine[v] = (spine[v] || 0) + 1;
    var paired = atlasFor(rel, atlases).atlas;
    if (paired) {
      pairedAtlas[paired.rel] = 1;
      // Region attachment sizes, for the atlas's pack scale (orig ÷ attachment size).
      var sizes = attachSize[paired.rel] = attachSize[paired.rel] || {};
      var uses = attachUse[paired.rel] = attachUse[paired.rel] || {};
      regionAttachments(json).forEach(function (x) {
        if (x.type === "region" && x.w > 0 && x.h > 0) sizes[x.region] = { w: x.w, h: x.h };
        var u = uses[x.region] = uses[x.region] || { region: 0, mesh: 0, oldMesh: 0 };
        u[x.type === "region" ? "region" : "mesh"] += 1;
        // A 3.x runtime maps a mesh onto the packed rectangle without the stripped edges (mesh-stripped).
        if (x.type !== "region" && parseInt(v, 10) < 4) u.oldMesh += 1;
      });
    }
    // A byte-identical skeleton with a byte-identical atlas (one per language folder, say) is listed
    // once, with its copies.
    var hasher = require("crypto").createHash("sha1").update(text);
    if (paired) { try { hasher.update(read(paired.rel)); } catch (e) { /* no atlas text: the JSON alone */ } }
    var hash = hasher.digest("hex");
    if (seenSkeleton[hash]) { seenSkeleton[hash].forEach(function (f) { (f.numbers.sameAs = f.numbers.sameAs || []).push(rel); }); return; }
    try {
      var pl = project && project.placement ? project.placement(rel) : null;
      if (zeroSkip && pl && pl.cached) zeroCached += 1;
      var fs2 = spineRules({ rel: rel, json: json, design: design, T: T, atlases: atlases, dims: dims, placement: pl,
        zeroAlpha: zeroSkip ? (pl && pl.cached ? { drawn: true, cached: pl.cached } : { drawn: false }) : null });
      seenSkeleton[hash] = fs2;
      // The editor version that exported it: a fixed JSON goes back into that version.
      fs2.forEach(function (f) { if (v !== "?") (f.numbers = f.numbers || {}).spineVersion = v; findings.push(f); });
    }
    catch (e) { unreadable.push(rel + "：骨架計算失敗（" + String(e.message).slice(0, 60) + "）"); }
  });

  // The pack scale of a Spine atlas, when every region attachment on it says the same: the size
  // in the atlas before whitespace stripping (orig) over the attachment's size.
  var packScale = function (atlasRel) {
    var a = atlases.find(function (x) { return x.rel === atlasRel; }), sizes = attachSize[atlasRel];
    if (!a || !sizes) return null;
    var ratios = [];
    a.pages.forEach(function (p) { p.regions.forEach(function (r) { var s = sizes[r.name]; if (s && r.ow) ratios.push(r.ow / s.w, r.oh / s.h); }); });
    if (ratios.length < 2) return null;
    ratios.sort(function (x, y) { return x - y; });
    var mid = ratios[ratios.length >> 1];
    return ratios.every(function (x) { return Math.abs(x - mid) <= mid * 0.05; }) ? r2(mid) : null;
  };
  findings.forEach(function (f) {
    if (f.rule === "soft-downscale" && f.where.atlas && f.where.atlasFormat === "spine") {
      f.numbers.packScale = packScale(f.where.atlas);
      var us = attachUse[f.where.atlas] || {};
      f.numbers.uses = {};
      (f.numbers.regions || []).forEach(function (r) { if (us[r.name]) f.numbers.uses[r.name] = us[r.name]; });
      // Pictures only meshes use are not advised to shrink before trying: the saving is conditional.
      var meshOnly = (f.numbers.regions || []).every(function (r) { var u = us[r.name]; return u && !u.region && u.mesh; });
      if (meshOnly && f.outcome && f.outcome.mb) f.outcome.text = "網格在 Spine 裡試過沒問題的話：" + f.outcome.text;
    }
    // The pack scale also tells how a magnification on screen reads in Spine.
    if (f.rule === "fill-layers" && f.where.atlas) f.numbers.packScale = packScale(f.where.atlas);
    // Pictures a 3.x mesh uses must keep their transparent edges (mesh-stripped): named, and not
    // counted in what trimming saves. A page left with too little to save is not listed.
    if (f.rule === "atlas-usage") {
      var meshUse = {};
      (f.where.atlases && f.where.atlases.length ? f.where.atlases : [f.where.atlas]).forEach(function (ar) {
        var us2 = attachUse[ar] || {};
        Object.keys(us2).forEach(function (k) { if (us2[k].oldMesh) meshUse[k] = 1; });
      });
      if (f.numbers.used == null) {
        var hits2 = f.numbers.regions || [];
        var meshHits = hits2.filter(function (h) { return meshUse[h.name]; });
        if (!meshHits.length) return;
        var keep = hits2.filter(function (h) { return !meshUse[h.name]; });
        var kpx = keep.reduce(function (s, h) { return s + h.px; }, 0);
        var kmb = r1(kpx * T.runtime.bytesPerPixel / MB);
        f.numbers.meshRegions = meshHits.map(function (h) { return h.name; });
        if (!keep.length || kmb < (T.atlasUsage.trimMinMb || 0)) { f.dropped = true; return; }
        var img2 = (f.images || [])[0] || {};
        f.numbers.regions = keep; f.where.regions = keep.map(function (h) { return h.name; });
        f.numbers.saveMbMax = kmb; f.numbers.pageShare = img2.w ? r2(kpx / (img2.w * img2.h)) : f.numbers.pageShare;
        if (img2.marks) img2.marks = keep.map(function (h) { return { x: h.x, y: h.y, w: h.pw, h: h.ph }; });
        f.title = keep.length + " 個區塊四周透明邊很大，合計約占頁面 " + Math.round(f.numbers.pageShare * 100) + "%（另 " + meshHits.length + " 個用在 mesh，不能裁）";
        f.outcome = { kind: "memory", text: "裁掉透明邊重新打包（mesh 用的 " + meshHits.length + " 個不裁），頁面最多少約 " + kmb + " MB 記憶體（頁面要能縮小才省得到）", mb: kmb };
      } else {
        // A page to repack: its meshes' pictures must not be stripped on the way.
        var pg = null;
        atlases.forEach(function (a) { a.pages.forEach(function (p) { if (path.posix.join(path.posix.dirname(a.rel), p.file) === f.file) pg = p; }); });
        var mr = pg ? pg.regions.filter(function (r) { return meshUse[r.name]; }).map(function (r) { return r.name; }) : [];
        if (mr.length) f.numbers.meshRegions = mr;
      }
    }
  });
  findings = findings.filter(function (f) { return !f.dropped; });

  // An atlas whose PNG does not match is urgent only when a skeleton next to it uses it.
  findings.forEach(function (f) {
    if (f.rule !== "atlas-mismatch") return;
    f.numbers.paired = !!pairedAtlas[f.numbers.atlas];
  });

  // locale-duplicates and soft-downscale
  var imgs = files.images.filter(function (r) { return dims[r]; });
  var regionsOf = {};
  atlases.forEach(function (a) { a.pages.forEach(function (p) { regionsOf[path.posix.join(path.posix.dirname(a.rel), p.file)] = p.regions; }); });
  localeDuplicates({ images: imgs, dims: dims, read: read, T: T }).forEach(function (f) { findings.push(f); });
  if (!opts.fast) softDownscale({ images: imgs, dims: dims, read: read, T: T, pages: regionsOf }).forEach(function (f) { findings.push(f); });

  // Rows of one rule on files that only differ by language folder become one row. The key leaves
  // the title out, so languages whose numbers differ a little still merge; the row kept is the
  // most urgent one. A skeleton byte-identical to one already checked was folded into that
  // finding's numbers.sameAs; its language counts too. contents lists each distinct file content:
  // its languages, files, title and auto actions, so apply edits every copy with its own items.
  var loc = localeIndex(files.images.concat(files.atlases, files.skeletons, files.audio));
  var kindOf = function (f) { return f.rule === "atlas-usage" ? (f.numbers && f.numbers.used != null ? "page" : "trim") : ""; };
  var merged = [], byKey = {};
  findings.forEach(function (f) {
    // The copy checked first may sit outside the language folders; its language copies still count.
    var li = loc[f.file] || ((f.numbers && f.numbers.sameAs) || []).map(function (x) { return loc[x]; }).filter(Boolean)[0];
    if (!li) { merged.push(f); return; }
    var copies = [f.file].concat((f.numbers && f.numbers.sameAs) || []);
    var row = { f: f, locales: [], files: copies, others: [] };
    copies.forEach(function (x) { var lx = loc[x]; if (lx && lx.template === li.template) { if (row.locales.indexOf(lx.locale) < 0) row.locales.push(lx.locale); } else if (x !== f.file) row.others.push(x); });
    var key = f.rule + "|" + li.template + "|" + kindOf(f);
    if (!byKey[key]) { byKey[key] = { template: li.template, rows: [] }; merged.push(byKey[key]); }
    byKey[key].rows.push(row);
  });
  findings = merged.map(function (g) {
    if (!g.rows) return g;
    var rows = g.rows;
    var keep = rows.slice().sort(function (a, b) { return priorityOf(a.f, T).localeCompare(priorityOf(b.f, T)); })[0];
    var f = keep.f;
    var variants = [];
    rows.forEach(function (r) { r.locales.forEach(function (l) { if (variants.indexOf(l) < 0) variants.push(l); }); });
    if (variants.length < 2) return f;
    f.template = g.template;
    f.variants = variants.sort();
    if (keep.others.length) f.numbers.sameAs = keep.others; else if (f.numbers) delete f.numbers.sameAs;
    // One content per distinct file: rows whose files are byte-identical (an image copied to
    // several languages is a row each) are one content.
    var byHash = {}, contents = [];
    rows.forEach(function (r) {
      var h;
      try { h = require("crypto").createHash("sha1").update(read(r.f.file)).digest("hex"); } catch (e) { h = r.f.file; }
      var c = byHash[h];
      if (!c) { c = byHash[h] = { locales: [], files: [], title: r.f.title, actions: (r.f.actions || []).filter(function (a) { return a.auto; }) }; contents.push(c); }
      r.locales.forEach(function (l) { if (c.locales.indexOf(l) < 0) c.locales.push(l); });
      r.files.forEach(function (x) { if (c.files.indexOf(x) < 0) c.files.push(x); });
    });
    contents.forEach(function (c) { c.locales.sort(); });
    f.contents = contents;
    return f;
  });

  // Stable ids, so an agent or apply can pick findings.
  findings.forEach(function (f) {
    var w = f.where || {};
    f.id = f.rule.split("-").map(function (x) { return x[0]; }).join("") + "-" + require("crypto").createHash("sha1").update(f.rule + "|" + (f.template || f.file) + "|" + (w.anim || "") + "|" + (w.slots || []).slice(0, 3).join(",") + (f.rule === "atlas-mismatch" ? "|" + w.atlas : "")).digest("hex").slice(0, 8);
  });

  // A tiny picture (16×16 or less) shows as a block in the report: say when it is one flat color,
  // so it does not look broken. A pixel fact, read from the PNG.
  var decoded = {};
  findings.forEach(function (f) {
    (f.images || []).forEach(function (im) {
      var c = im.crop || { x: 0, y: 0, w: im.w, h: im.h };
      if (c.w * c.h > 256 || !/\.png$/i.test(im.file)) return;
      if (!(im.file in decoded)) { try { decoded[im.file] = decodeAlpha(read(im.file)); } catch (e) { decoded[im.file] = null; } }
      var img = decoded[im.file];
      if (!img || img.w !== im.w || img.h !== im.h) return;
      var first = null, flat = true, any = false;
      for (var y = c.y; y < c.y + c.h && flat; y++) for (var x = c.x; x < c.x + c.w; x++) {
        var i = (y * img.w + x) * 4;
        if (!img.rgba[i + 3]) continue;
        any = true;
        if (!first) first = [img.rgba[i], img.rgba[i + 1], img.rgba[i + 2]];
        else if (Math.abs(img.rgba[i] - first[0]) > 2 || Math.abs(img.rgba[i + 1] - first[1]) > 2 || Math.abs(img.rgba[i + 2] - first[2]) > 2) { flat = false; break; }
      }
      var w = c.rotate ? c.h : c.w, h = c.rotate ? c.w : c.h;
      im.note = w + "×" + h + (!any ? "，整張透明" : flat ? "，整張單一顏色" : "");
    });
  });

  // Priority P0–P3 (protocol/rules.md): frame rate and broken pictures first, then memory, then download.
  findings.forEach(function (f) { f.priority = priorityOf(f, T); });

  // Hidden by alpha, but every item only passes 0 between a fade out and in, and little at once:
  // nothing to change. Named in one line, not a card; taken out before findings are linked.
  var minorAlpha = [];
  findings = findings.filter(function (f) {
    var n = f.numbers || {};
    if (f.rule !== "alpha-hidden" || n.noFixCount !== n.count || n.peakLayers == null || n.peakLayers >= T.alphaHidden.minorLayers) return true;
    minorAlpha.push({ file: f.template || f.file, count: n.count, peakLayers: n.peakLayers });
    return false;
  });

  // Findings the report leaves out for now (protocol/rules.md, "暫不放進報告"): kept in findings.json,
  // marked held; nothing the report shows (counts, links, where-to-fix reasons) leans on them.
  var HOLD = (T.report && T.report.holdRules) || [];
  findings.forEach(function (f) { if (HOLD.indexOf(f.rule) >= 0) f.held = true; });

  // Findings on the same asset (a skeleton's .json, its .atlas and pages: same folder, same base
  // name) are linked. Each stands on its own; their numbers are not added up.
  var groupOf = function (f) {
    var w = f.where || {};
    var p = f.rule === "atlas-usage" ? w.atlas : pageAtlas[f.file] || (f.template || f.file);
    if (f.template && p !== f.template) { var li = loc[p]; if (li) p = li.template; }
    return p.replace(/(\.atlas)?(\.(json|png|jpe?g|webp|txt|skel|plist))?$/i, "");
  };
  var groups = {};
  findings.forEach(function (f) { f.group = groupOf(f); (groups[f.group] = groups[f.group] || []).push(f); });
  findings.forEach(function (f) {
    var rel2 = groups[f.group].filter(function (g) { return g !== f && (f.held || !g.held); }).map(function (g) { return g.id; });
    if (rel2.length) f.related = rel2;
  });

  // Where a skeleton's automatable fix is made (protocol/rules.md, "Where to fix"). A re-export from
  // the .spine project undoes an applied JSON: when the skeleton needs one anyway (work only the
  // editor can do, or a new atlas), everything goes into the project and is exported once. Many
  // items are left to apply, run again after every export. Otherwise apply now, and the change list
  // goes back into the project later.
  var FORCE = { "fill-layers": 1, "batch-breaks": 1, "missing-region": 1, "atlas-mismatch": 1, "mesh-stripped": 1, "atlas-usage": 1, "soft-downscale": 1 };
  Object.keys(groups).forEach(function (k) {
    var g = groups[k];
    var autos = g.filter(function (f) { return (f.rule === "alpha-hidden" || f.rule === "setup-pose-hidden") && (f.actions || []).some(function (a) { return a.auto; }); });
    if (!autos.length) return;
    var why = g.filter(function (f) {
      if (!FORCE[f.rule] || f.held) return false;
      if (f.rule === "soft-downscale" && (f.where || {}).atlasFormat !== "spine") return false;
      return f.rule === "atlas-mismatch" || f.rule === "missing-region" || f.rule === "mesh-stripped" || Number(f.priority.slice(1)) <= 2;
    }).map(function (f) { return f.rule; }).filter(function (v, i, a) { return a.indexOf(v) === i; });
    var curved = g.some(function (f) { return f.rule === "alpha-hidden" && (f.numbers.manualCount || 0) > 0; });
    // Keys to set by hand in the project (hidden spans, with slots hidden in many animations folded;
    // turning setup-pose attachments off is one click each).
    var autoN = autos.reduce(function (s, f) { return s + (f.rule === "alpha-hidden" ? (f.numbers.handKeys != null ? f.numbers.handKeys : f.numbers.autoCount || 0) : 0); }, 0);
    var kind = autoN > T.alphaHidden.maxHandEdits ? "apply-rerun" : (why.length || curved) ? "source" : "apply-backfill";
    autos.forEach(function (f) { f.numbers.route = { kind: kind, autoCount: autoN, ids: autos.map(function (x) { return x.id; }), why: why, curved: curved }; });
  });

  // What the suggested fix does to the picture (protocol/rules.md, "visual"): same (nothing to see
  // changes; a tool or an agent can do it and compare), intended (it shows wrong now and will look as
  // in the editor), close (nearly the same: try, compare, someone looks once), changes (the artist
  // decides what to give up).
  var VISUAL = { "alpha-hidden": "same", "setup-pose-hidden": "same", "image-metadata": "same", "atlas-usage": "same", "locale-duplicates": "same",
    "mesh-stripped": "intended", "atlas-mismatch": "intended", "missing-region": "intended",
    "soft-downscale": "close", "texture-size": "close", "batch-breaks": "close", "heavy-skeleton": "close", "static-slots": "close", "fill-layers": "changes" };
  findings.forEach(function (f) {
    var n = f.numbers || {};
    f.visual = VISUAL[f.rule] || "close";
    if (f.rule === "audio-size") f.visual = n.sameChannels ? "same" : "close";
    if (f.rule === "alpha-hidden") {
      var act = (n.slots || []).filter(function (s) { return s.kind === "auto" || s.kind === "curved"; });
      // Nothing to key off as it is: saving it means setting alpha to 0 first, which changes the look.
      if (!act.length) f.visual = "changes";
      // Off from frame 0: a mix from the animation before ends at once. Curved: frames are approximate.
      else if (act.some(function (s) { return s.kind === "curved" || s.whole || (s.invisible || []).some(function (x) { return x.curved || x.from < 0.005; }); })) f.visual = "close";
    }
  });
  // Fixes that keep the picture come first: one that changes it is a level lower (the report also
  // puts it last within its level). priorityBefore keeps the level the numbers alone give.
  var DOWN = { P0: "P1", P1: "P2", P2: "P3", P3: "P3" };
  findings.forEach(function (f) { if (f.visual === "changes" && DOWN[f.priority] !== f.priority) { f.priorityBefore = f.priority; f.priority = DOWN[f.priority]; } });

  // auto: apply can do it. unattended: safe to run without anyone looking (lossless only).
  var markUnattended = function (a) { a.unattended = !!a.auto && a.safety === "lossless"; };
  findings.forEach(function (f) { (f.actions || []).forEach(markUnattended); (f.contents || []).forEach(function (c) { c.actions.forEach(markUnattended); }); });
  var ruleOrder = { "missing-region": -2, "atlas-mismatch": -1, "mesh-stripped": 4.5, "image-metadata": 0, "texture-size": 1, "atlas-usage": 2, "soft-downscale": 3, "locale-duplicates": 4, "fill-layers": 5, "alpha-hidden": 6, "setup-pose-hidden": 7, "batch-breaks": 8, "heavy-skeleton": 8.5, "static-slots": 9, "audio-size": 10 };
  findings.sort(function (a, b) { return a.priority.localeCompare(b.priority) || (a.visual === "changes") - (b.visual === "changes") || ruleOrder[a.rule] - ruleOrder[b.rule] || a.file.localeCompare(b.file); });

  // One language: images outside language folders, plus the language with the most image memory.
  var perLoc = {}, sharedGpu = 0;
  files.images.forEach(function (rel) {
    if (!dims[rel]) return;
    var g = dims[rel].w * dims[rel].h * T.runtime.bytesPerPixel / MB;
    var li = loc[rel];
    if (li) perLoc[li.locale] = (perLoc[li.locale] || 0) + g; else sharedGpu += g;
  });
  var bigLoc = Object.keys(perLoc).sort(function (a, b) { return perLoc[b] - perLoc[a]; })[0];
  totals.gpuMBOneLocale = r1(sharedGpu + (bigLoc ? perLoc[bigLoc] : 0));
  totals.localeCount = Object.keys(perLoc).length;
  totals.gpuMB = r1(totals.gpuMB);
  totals.audioMB = r1(totals.audioMB);
  totals.removableKb = Math.round(totals.removableKb);

  var shown = findings.filter(function (f) { return !f.held; });
  var count = function (rule) { return shown.filter(function (f) { return f.rule === rule; }); };
  var summary = [];
  summary.push("列出 " + shown.length + " 條（" + Object.keys(groups).filter(function (k) { return groups[k].some(function (f) { return !f.held; }); }).length + " 個素材）：" + ["P0", "P1", "P2", "P3"].map(function (p) { return p + " " + shown.filter(function (f) { return f.priority === p; }).length + " 條"; }).join("、") + "。");
  summary.push("圖片 " + files.images.length + " 張，全部放進記憶體約 " + totals.gpuMB + " MB" + (totals.localeCount > 1 ? "；只算共用圖加一個語系約 " + totals.gpuMBOneLocale + " MB（共 " + totals.localeCount + " 個語系）" : "") + "。實際要看遊戲當下載入哪些圖。");
  var md = count("image-metadata");
  summary.push(md.length ? md.length + " 張圖夾帶用不到的編輯紀錄，共 " + kb(totals.removableKb * 1024) + "；fix 拿掉後" + downloadText(totals.removableKb * 1024, T.runtime) + "，畫面不變。" : "沒有夾帶大量編輯紀錄的圖。");
  var ts = count("texture-size");
  if (ts.length) summary.push(ts.length + " 張圖尺寸過大或檔案比像素還大" + (ts.some(function (f) { return f.level === "high"; }) ? "，其中有超過 " + T.textureSize.maxSide + " 的" : "") + "。");
  var au = count("atlas-usage");
  var auPage = au.filter(function (f) { return f.numbers.used != null; });
  var auTrim = au.filter(function (f) { return f.numbers.used == null; });
  if (files.atlases.length) summary.push("圖集 " + files.atlases.length + " 個、頁面 " + pageList.length + " 張" + (auPage.length ? "，" + auPage.length + " 頁可以排進更小的頁面，記憶體少約 " + r1(auPage.reduce(function (s, f) { return s + f.numbers.saveMb; }, 0)) + " MB" : "，沒有可以排進更小頁面的") + (auTrim.length ? "；" + auTrim.length + " 頁有透明邊很大的區塊" : "") + "。");
  if (files.audio.length) summary.push("音效 " + audioCount + " 個，載入後合計占著約 " + totals.audioMB + " MB 記憶體" + (streamed ? "（" + streamed + " 個設成邊播邊解碼，不算在內）" : "") + (monoList.length ? "；" + monoList.length + " 個立體聲的左右聲道一模一樣，可以轉單聲道" : "") + (stereoUnknown ? "；" + stereoUnknown + " 個立體聲的格式沒辦法比對左右聲道" : "") + "。");
  var sv = Object.keys(spine);
  if (sv.length) {
    var fl = count("fill-layers");
    summary.push("Spine 骨架 " + files.skeletons.length + " 個（" + sv.map(function (v) { var p = v.split("-from-"); return (p.length > 1 ? p[0] + "（原檔 " + p[p.length - 1] + "）" : v) + " ×" + spine[v]; }).join("、") + "）。" +
      (design ? "以設計解析度 " + design.w + "×" + design.h + "（" + design.source + "）計算" + (fl.length ? "。" : "，沒有骨架同時疊到 " + T.fillLayers.list + " 張全螢幕大小的圖。")
        : (project ? "專案裡讀不到設計解析度" : "沒有認出引擎專案，讀不到設計解析度") + "，fill-layers 沒有執行；用 --design 寬x高 指定後再跑。"));
    // How many screen-sized pictures one moment draws, one line per skeleton (the same on its
    // fill-layers and alpha-hidden findings).
    var stBy = {};
    shown.forEach(function (f) { if ((f.rule === "fill-layers" || f.rule === "alpha-hidden") && f.numbers && f.numbers.stack) stBy[f.file] = f.numbers.stack; });
    var stFiles = Object.keys(stBy), Hs = T.fillLayers.high, nm = function (k) { return path.posix.basename(k); };
    if (design && stFiles.length) {
      var overF = stFiles.filter(function (k) { return stBy[k].sheets > Hs; }).sort(function (x, y) { return stBy[y].sheets - stBy[x].sheets; });
      var hidF = stFiles.filter(function (k) { var g = stBy[k].gainAt; return g && g.sheets - g.after >= 1; }).sort(function (x, y) { var p = stBy[x].gainAt, q = stBy[y].gainAt; return (q.sheets - q.after) - (p.sheets - p.after); });
      var top = overF.length ? stBy[overF[0]] : null, g0 = hidF.length ? stBy[hidF[0]].gainAt : null;
      summary.push((overF.length ? overF.length + " 個骨架同一刻疊超過 " + Hs + " 張全螢幕大小的圖，最多約 " + r1(top.sheets) + " 張（" + nm(overF[0]) + (top.hidden >= 0.1 ? "，其中 " + r1(top.hidden) + " 張看不到" : "") + "）" : "列出的骨架同一刻都沒疊超過 " + Hs + " 張全螢幕大小的圖") +
        (hidF.length ? "；" + hidF.length + " 個骨架有整張以上看不到卻還在畫的圖，關掉畫面幾乎一樣，例 " + nm(hidF[0]) + " 動畫「" + g0.anim + "」" + r1(g0.sheets) + " → " + r1(g0.after) + " 張" : "") + "。");
    }
    var spineCounts = [["mesh-stripped", "mesh 的圖裁過透明邊"], ["alpha-hidden", "用透明度藏圖"], ["setup-pose-hidden", "初始姿勢露出不該看到的圖"], ["batch-breaks", "draw call 太多"], ["heavy-skeleton", "骨架太重（CPU）"], ["static-slots", "有整段不動的圖層"]]
      .map(function (x) { var n = count(x[0]).length; return n ? x[1] + " " + n + " 個" : null; }).filter(Boolean);
    if (zeroSkip) summary.push("專案呼叫了 " + zeroSkip.call + "()（" + zeroSkip.file + "）：網頁版不畫 alpha 剛好 0 的附件，這些已從疊層和「用透明度藏圖」扣掉，只算 alpha 大於 0 還在畫的" + (zeroCached ? "；" + zeroCached + " 個骨架在 prefab／場景設成動畫快取模式，不受影響，照舊算" : "") + "。");
    if (spineCounts.length || minorAlpha.length) summary.push((spineCounts.length ? "骨架另外列出：" + spineCounts.join("、") + "（估算）" : "") + (minorAlpha.length ? (spineCounts.length ? "；" : "") + "另有 " + minorAlpha.length + " 個骨架只是淡出淡入時短暫經過 0，不用改" : "") + "。");
  }
  var ld = count("locale-duplicates");
  if (ld.length) summary.push(ld.length + " 組語系資料夾有內容完全相同的圖，建置包多存約 " + r1(ld.reduce(function (s, f) { return s + f.numbers.extraMb; }, 0)) + " MB。");
  var sd = count("soft-downscale");
  if (sd.length) summary.push(sd.length + " 張 PNG 有縮成一半也看不太出差別的部分，記憶體最多少約 " + r1(sd.reduce(function (s, f) { return s + f.numbers.saveMbMax; }, 0)) + " MB（跟圖集透明邊的可省量會重疊，不能相加）。");
  if (unreadable.length) summary.push(unreadable.length + " 個檔案讀不了，列在 unreadable。");

  return {
    tool: "art-preflight",
    version: VERSION,
    input: { name: inputName(root), kind: project ? project.kind : (files.skeletons.length ? "spine-export" : "folder"), files: { images: files.images.length, atlases: files.atlases.length, skeletons: files.skeletons.length, audio: files.audio.length, other: files.other } },
    design: design || null,
    runtime: zeroSkip ? Object.assign({}, T.runtime, { zeroAlphaSkipped: { call: zeroSkip.call, file: zeroSkip.file, cachedSkeletons: zeroCached } }) : T.runtime,
    thresholds: T,
    riskNotes: Object.assign({}, (project && project.riskNotes) || {}, zeroSkip && project.zeroAlphaNote ? { "assumes-zero-alpha-drawn": project.zeroAlphaNote(zeroSkip) } : {}),
    actionNotes: (project && project.actionNotes) || {},
    checked: ["image-metadata", "texture-size", "atlas-usage", "soft-downscale", "locale-duplicates", "audio-size"]
      .concat(files.atlases.length ? ["atlas-mismatch"] : [])
      .concat(files.skeletons.length ? ["missing-region", "mesh-stripped", "fill-layers", "alpha-hidden", "setup-pose-hidden", "batch-breaks", "heavy-skeleton", "static-slots"] : [])
      .filter(function (r) { return !(opts.fast && r === "soft-downscale") && !(r === "fill-layers" && !design); }),
    spine: spine,
    summary: summary,
    findings: findings,
    // Checked and named, but nothing to change: no card.
    minor: { alphaDips: minorAlpha },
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
