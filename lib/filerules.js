// locale-duplicates and soft-downscale (see protocol/rules.md).
"use strict";
var crypto = require("crypto");
var path = require("path");
var { decodeRGBA, halfScalePsnr } = require("./png");

var MB = 1048576;
var r1 = function (x) { return Math.round(x * 10) / 10; };

// A folder name shaped like a language: CHT, ENU, en, zh-TW, pt_BR ...
var LOCALE = /^([A-Za-z]{2,3}|[a-z]{2}[-_][A-Za-z]{2,4})$/;
// A parent folder that says its children are languages.
var HINT = /lang|locale|i18n|l10n|translat/i;
// Without such a parent, the name must be a known language code: ISO 639-1, common ISO 639-2,
// and Windows three-letter codes. "bg" is left out: it means background far more often.
var ISO1 = "aa ab af ak am an ar as av ay az ba be bi bm bn bo br bs ca ce ch co cr cs cu cv cy da de dv dz ee el en eo es et eu fa ff fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv kw ky la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om or os pa pi pl ps pt qu rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw ta te tg th ti tk tl tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo za zh zu";
var ISO3 = "eng chi zho jpn kor tha vie ind spa por deu ger fra fre ita rus ara hin msa may tur fil tgl ben mya khm lao";
var WIN = "enu eng cht chs jpn kor tha vit ind esp ptb pte deu fra ita rus ara trk nld plk ptg sve";
var KNOWN = {};
(ISO1 + " " + ISO3 + " " + WIN).split(" ").forEach(function (c) { KNOWN[c] = 1; });
var known = function (name) { return !!KNOWN[name.toLowerCase().split(/[-_]/)[0]]; };

// Is seg[i] a language folder? With a hinting parent, any language-shaped name counts. Otherwise
// it must be a known code with at least one known-code sibling folder.
function localeAt(seg, i, siblings) {
  if (!LOCALE.test(seg[i])) return false;
  if (i > 0 && HINT.test(seg[i - 1])) return true;
  if (!known(seg[i])) return false;
  var sib = siblings[seg.slice(0, i).join("/")] || {};
  return Object.keys(sib).filter(function (n) { return n !== seg[i] && LOCALE.test(n) && known(n); }).length >= 1;
}

// For each path, the language folder in it and the path with that folder as "*", or null.
// paths: every file path in the input, so sibling folders are known.
function localeIndex(paths) {
  var siblings = {};
  paths.forEach(function (rel) {
    var seg = rel.split("/");
    for (var i = 0; i < seg.length - 1; i += 1) { var p = seg.slice(0, i).join("/"); (siblings[p] = siblings[p] || {})[seg[i]] = 1; }
  });
  var out = {};
  paths.forEach(function (rel) {
    var seg = rel.split("/");
    for (var i = 0; i < seg.length - 1; i += 1) {
      if (localeAt(seg, i, siblings)) { out[rel] = { locale: seg[i], template: seg.slice(0, i).concat("*", seg.slice(i + 1)).join("/") }; return; }
    }
    out[rel] = null;
  });
  return out;
}

// ctx: { images: [rel], dims: { rel: { w, h, bytes } }, read(rel), T }
function localeDuplicates(ctx) {
  // Child folder names under each parent path, from the image paths.
  var siblings = {};
  ctx.images.forEach(function (rel) {
    var seg = rel.split("/");
    for (var i = 0; i < seg.length - 1; i += 1) { var p = seg.slice(0, i).join("/"); (siblings[p] = siblings[p] || {})[seg[i]] = 1; }
  });
  var groups = {};
  ctx.images.forEach(function (rel) {
    var seg = rel.split("/");
    for (var i = 0; i < seg.length - 1; i += 1) {
      if (!localeAt(seg, i, siblings)) continue;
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
    var hashes = Object.keys(byHash);
    hashes.forEach(function (h) {
      var same = byHash[h];
      if (same.length < 2) return;
      var d = ctx.dims[same[0].rel];
      var distinct = hashes.filter(function (k) { return k !== h; }).reduce(function (a, k) { return a.concat(byHash[k].map(function (x) { return x.locale; })); }, []);
      dupes.push({ key: key, copies: same.map(function (x) { return x.locale; }), distinct: distinct, file: same[0].rel, w: d && d.w, h: d && d.h, bytes: d ? d.bytes : 0 });
    });
  });
  // One finding per template folder.
  var byDir = {};
  dupes.forEach(function (d) { var k = path.posix.dirname(d.key); (byDir[k] = byDir[k] || []).push(d); });
  return Object.keys(byDir).filter(function (dir) {
    return byDir[dir].reduce(function (s, d) { return s + d.bytes * (d.copies.length - 1); }, 0) >= ctx.T.localeDuplicates.minMb * MB;
  }).map(function (dir) {
    var list = byDir[dir].sort(function (a, b) { return b.bytes * (b.copies.length - 1) - a.bytes * (a.copies.length - 1); });
    var extraBytes = list.reduce(function (s, d) { return s + d.bytes * (d.copies.length - 1); }, 0);
    var locales = {};
    list.forEach(function (d) { d.copies.forEach(function (c) { locales[c] = 1; }); });
    return {
      rule: "locale-duplicates", level: "note", file: dir, owner: "art+rd",
      title: list.length + " 張圖在 " + Object.keys(locales).length + " 個語系資料夾裡內容完全相同，建置包多存 " + r1(extraBytes / MB) + " MB",
      detail: list.slice(0, 5).map(function (d) { return path.posix.basename(d.key) + (d.w ? " " + d.w + "×" + d.h : "") + "（" + d.copies.slice().sort().join("、") + " 相同" + (d.distinct.length ? "；" + d.distinct.slice().sort().join("、") + " 是不同的版本" : "") + "）"; }).join("、") + (list.length > 5 ? " 等" : "") + "。",
      where: { file: dir, locales: Object.keys(locales).sort(), images: list.map(function (d) { return d.key; }) },
      images: list.filter(function (d) { return d.w; }).slice(0, 3).map(function (d) { return { file: d.file, w: d.w, h: d.h }; }),
      outcome: { kind: "storage", text: "建置包、熱更新、CDN 少存約 " + r1(extraBytes / MB) + " MB；玩家只下載自己的語系，下載量和記憶體都不變", bytes: extraBytes },
      certainty: "exact",
      risks: ["moves-path"],
      actions: [{ action: "locale-fallback", auto: false, safety: "rd-confirm" }],
      numbers: { images: list.length, locales: Object.keys(locales).sort(), extraMb: r1(extraBytes / MB), files: list.slice(0, 20).map(function (d) { return { name: path.posix.basename(d.key), copies: d.copies.length, locales: d.copies.slice().sort(), distinct: d.distinct.slice().sort(), w: d.w, h: d.h }; }) }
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
      if (psnr != null && psnr >= T.minPsnr) hits.push({ name: r.name, x: r.x, y: r.y, pw: r.w, ph: r.h, w: r.ow, h: r.oh, psnr: psnr === Infinity ? 99 : Math.round(psnr * 10) / 10, px: r.w * r.h });
    });
    if (!hits.length) return null;
    hits.sort(function (a, b) { return b.px - a.px; });
    var px = hits.reduce(function (s, x) { return s + x.px; }, 0);
    // How much of the page these regions are: most of it, and the whole atlas can be packed at half.
    var usedAll = regions ? regions.reduce(function (s, r) { return s + r.w * r.h; }, 0) : px;
    var saveMb = px * Tall.runtime.bytesPerPixel * 0.75 / MB;
    if (saveMb < T.minSaveMb) return null;
    var score = function (p) { return p + " 分" + (p >= 45 ? "（肉眼幾乎分不出）" : "（接近門檻，要疊圖比對）"); };
    return {
      rule: "soft-downscale", level: "note", file: rel, owner: regions ? "art" : "art+rd",
      title: (regions ? hits.length + " 個區塊" : "整張圖") + "縮成一半再放大，跟原圖幾乎一樣，最多可省約 " + r1(saveMb) + " MB 記憶體",
      detail: (regions ? hits.slice(0, 6).map(function (x) { return x.name + " " + x.w + "×" + x.h + "，差異分數 " + score(x.psnr); }).join("、") + (hits.length > 6 ? " 等" : "") + "。" : img.w + "×" + img.h + "，差異分數 " + score(hits[0].psnr) + "。"),
      where: { file: rel, regions: regions ? hits.map(function (x) { return x.name; }) : null },
      images: [{ file: rel, w: img.w, h: img.h, marks: regions ? hits.map(function (x) { return { x: x.x, y: x.y, w: x.pw, h: x.ph }; }) : null }],
      outcome: { kind: "memory", text: "記憶體最多少約 " + r1(saveMb) + " MB" + (regions ? "（圖集頁也要跟著縮小才省得到）" : "") + "，下載也會變小；FPS 不變", mb: r1(saveMb) },
      certainty: "upper",
      // In an atlas the attachment keeps its size on screen; a loose image changes size.
      risks: regions ? ["visual-softer"] : ["changes-image-size", "visual-softer"],
      actions: [{ action: "half-res-export", auto: false, safety: "art-review" }],
      numbers: { regions: regions ? hits.slice(0, 20).map(function (x) { return { name: x.name, x: x.x, y: x.y, w: x.w, h: x.h, psnr: x.psnr }; }) : null, psnr: regions ? null : hits[0].psnr, saveMbMax: r1(saveMb), share: usedAll ? Math.round(px / usedAll * 100) / 100 : null }
    };
  }
}

module.exports = { localeIndex: localeIndex, localeDuplicates: localeDuplicates, softDownscale: softDownscale, softOne: softOne };
