// locale-duplicates and soft-downscale (see protocol/rules.md).
"use strict";
var crypto = require("crypto");
var path = require("path");
var { decodeRGBA, halfScalePsnr } = require("./png");

var MB = 1048576;
var r1 = function (x) { return Math.round(x * 10) / 10; };

// A folder name that looks like a language: CHT, ENU, en, zh-TW, pt_BR ...
var LOCALE = /^([A-Za-z]{2,3}|[a-z]{2}[-_][A-Za-z]{2,4})$/;

// ctx: { images: [rel], dims: { rel: { w, h, bytes } }, read(rel), T }
function localeDuplicates(ctx) {
  var groups = {};
  ctx.images.forEach(function (rel) {
    var seg = rel.split("/");
    for (var i = 0; i < seg.length - 1; i += 1) {
      if (!LOCALE.test(seg[i])) continue;
      var key = seg.slice(0, i).concat("*", seg.slice(i + 1)).join("/");
      (groups[key] = groups[key] || []).push({ rel: rel, locale: seg[i] });
    }
  });
  // Same template path in 2+ locales with byte-identical files.
  var dupes = [];
  Object.keys(groups).forEach(function (key) {
    var g = groups[key];
    if (g.length < 2) return;
    var byHash = {};
    g.forEach(function (x) {
      var h = crypto.createHash("sha1").update(ctx.read(x.rel)).digest("hex");
      (byHash[h] = byHash[h] || []).push(x);
    });
    Object.keys(byHash).forEach(function (h) {
      var same = byHash[h];
      if (same.length < 2) return;
      var d = ctx.dims[same[0].rel];
      dupes.push({ key: key, copies: same.map(function (x) { return x.locale; }), file: same[0].rel, w: d && d.w, h: d && d.h, bytes: d ? d.bytes : 0, gpu: d ? d.w * d.h * 4 : 0 });
    });
  });
  // One finding per template folder.
  var byDir = {};
  dupes.forEach(function (d) { var k = path.posix.dirname(d.key); (byDir[k] = byDir[k] || []).push(d); });
  return Object.keys(byDir).filter(function (dir) {
    return byDir[dir].reduce(function (s, d) { return s + d.bytes * (d.copies.length - 1); }, 0) >= ctx.T.localeDuplicates.minMb * MB;
  }).map(function (dir) {
    var list = byDir[dir].sort(function (a, b) { return b.gpu * (b.copies.length - 1) - a.gpu * (a.copies.length - 1); });
    var extraBytes = list.reduce(function (s, d) { return s + d.bytes * (d.copies.length - 1); }, 0);
    var extraGpu = list.reduce(function (s, d) { return s + d.gpu * (d.copies.length - 1); }, 0);
    var locales = {};
    list.forEach(function (d) { d.copies.forEach(function (c) { locales[c] = 1; }); });
    return {
      rule: "locale-duplicates", level: "note", file: dir,
      title: list.length + " 張圖在 " + Object.keys(locales).length + " 個語系資料夾裡內容完全相同，多出 " + r1(extraBytes / MB) + " MB 檔案",
      detail: list.slice(0, 5).map(function (d) { return path.posix.basename(d.key) + (d.w ? " " + d.w + "×" + d.h : "") + "（" + d.copies.length + " 份）"; }).join("、") + (list.length > 5 ? " 等" : "") +
        "。語系：" + Object.keys(locales).sort().join("、") + "。不分語系的圖可以抽到共用資料夾，每個語系只放有文字的部分。同時載入多個語系時，GPU 也會多占約 " + r1(extraGpu / MB) + " MB。",
      numbers: { images: list.length, locales: Object.keys(locales).sort(), extraMb: r1(extraBytes / MB), extraGpuMb: r1(extraGpu / MB), files: list.slice(0, 20).map(function (d) { return { name: path.posix.basename(d.key), copies: d.copies.length, w: d.w, h: d.h }; }) }
    };
  });
}

// PNG images that are not atlas pages; check.js checks pages with the decode it already has.
// ctx: { images, dims, read, T, pages: { imgRel: [regions] } }
function softDownscale(ctx) {
  var out = [];
  ctx.images.forEach(function (rel) {
    if (!/\.png$/i.test(rel) || ctx.pages[rel]) return;
    var d = ctx.dims[rel];
    if (!d || d.w * d.h < ctx.T.softDownscale.minPx) return;
    var img;
    try { img = decodeRGBA(ctx.read(rel)); } catch (e) { img = null; }
    if (!img) return;
    var f = softOne(rel, img, null, ctx.T);
    if (f) out.push(f);
  });
  return out;
}

// One decoded image (rgba), whole or by atlas regions. Returns a finding or null.
function softOne(rel, img, regions, Tall) {
  var T = Tall.softDownscale;
  if (img.w * img.h < T.minPx) return null;
  {
    var rects = regions ? regions.filter(function (r) { return r.w * r.h >= T.minPx; }).map(function (r) { return { name: r.name, x: r.x, y: r.y, w: r.rotate ? r.h : r.w, h: r.rotate ? r.w : r.h, ow: r.w, oh: r.h }; })
      : [{ name: null, x: 0, y: 0, w: img.w, h: img.h, ow: img.w, oh: img.h }];
    var hits = [];
    rects.forEach(function (r) {
      // Skip mostly empty rectangles; those are transparent-margin cases.
      var opaque = 0;
      for (var y = r.y; y < r.y + r.h; y += 4) for (var x = r.x; x < r.x + r.w; x += 4) if (img.rgba[(y * img.w + x) * 4 + 3]) opaque += 1;
      if (opaque < (r.w * r.h / 16) * T.minDrawn) return;
      var psnr = halfScalePsnr(img, r.x, r.y, r.w, r.h);
      if (psnr != null && psnr >= T.minPsnr) hits.push({ name: r.name, w: r.ow, h: r.oh, psnr: psnr === Infinity ? 99 : Math.round(psnr * 10) / 10, px: r.w * r.h });
    });
    if (!hits.length) return null;
    hits.sort(function (a, b) { return b.px - a.px; });
    var px = hits.reduce(function (s, x) { return s + x.px; }, 0);
    var saveMb = px * 4 * 0.75 / MB;
    if (saveMb < T.minSaveMb) return null;
    return {
      rule: "soft-downscale", level: "note", file: rel,
      title: (regions ? hits.length + " 個區塊" : "整張圖") + "縮成一半再放大，差異很小（PSNR ≥ " + T.minPsnr + " dB），最多可省約 " + r1(saveMb) + " MB GPU",
      detail: (regions ? hits.slice(0, 6).map(function (x) { return x.name + " " + x.w + "×" + x.h + "（" + x.psnr + " dB）"; }).join("、") + (hits.length > 6 ? " 等" : "") + "。" : img.w + "×" + img.h + "，" + hits[0].psnr + " dB。") +
        "多半是光暈、柔邊、模糊的遠景。可以用一半的尺寸輸出，在 Spine 或場景裡放大兩倍顯示。PSNR 越高越看不出差別；要不要縮由美術看過再決定。",
      numbers: { regions: regions ? hits.slice(0, 20).map(function (x) { return { name: x.name, w: x.w, h: x.h, psnr: x.psnr }; }) : null, psnr: regions ? null : hits[0].psnr, saveMbMax: r1(saveMb) }
    };
  }
}

module.exports = { localeDuplicates: localeDuplicates, softDownscale: softDownscale, softOne: softOne };
