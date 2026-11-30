// Sprite-sheet atlases other than Spine's text format, read into the same page model as atlas.js:
//   [{ file, w, h, regions: [{ name, x, y, w, h, rotate }] }]
// Region w, h are the unrotated size; a rotated region takes h × w on the page.
//
// Formats:
//   TexturePacker JSON, hash or array ("frames" + "meta.image"), also used by Phaser, Pixi, Cocos
//     Creator 3.x imports and others
//   Phaser 3 multi-atlas ("textures": [{ image, size, frames }])
//   LayaAir .atlas (JSON; meta.image may list several pages, frame.idx picks one)
//   Egret sheet JSON ("file" + frames with x, y, w, h)
//   Apple / Cocos XML .plist, formats 0–3 (frames + metadata.textureFileName)
// parseSheet returns { format, pages } or null when the file is not a sheet (a particle plist,
// any other JSON). Never guesses a page image it cannot name.
"use strict";
var path = require("path");

// --- JSON sheets
function rect(f) {
  var fr = f.frame || f;
  if (!fr || typeof fr.x !== "number" || typeof fr.y !== "number") return null;
  var w = typeof fr.w === "number" ? fr.w : fr.width, h = typeof fr.h === "number" ? fr.h : fr.height;
  if (typeof w !== "number" || typeof h !== "number") return null;
  return { x: fr.x, y: fr.y, w: w, h: h, rotate: !!f.rotated, idx: typeof fr.idx === "number" ? fr.idx : 0 };
}

function framesOf(frames) {
  if (Array.isArray(frames)) return frames.map(function (f) { return [f.filename || f.name || "", f]; });
  if (frames && typeof frames === "object") return Object.keys(frames).map(function (k) { return [k, frames[k]]; });
  return null;
}

function regionsOf(frames) {
  var list = framesOf(frames);
  if (!list) return null;
  var out = [];
  for (var i = 0; i < list.length; i += 1) {
    var r = rect(list[i][1]);
    if (!r) return null;
    r.name = String(list[i][0]);
    out.push(r);
  }
  return out;
}

function size(s) { return s && typeof s.w === "number" ? { w: s.w, h: s.h } : { w: null, h: null }; }

function parseJsonSheet(j) {
  if (!j || typeof j !== "object") return null;
  // Phaser 3 multi-atlas
  if (Array.isArray(j.textures) && j.textures.length && j.textures.every(function (t) { return t && t.image && t.frames; })) {
    var pages = j.textures.map(function (t) {
      var regs = regionsOf(t.frames);
      if (!regs) return null;
      var s = size(t.size);
      return { file: t.image, w: s.w, h: s.h, regions: strip(regs) };
    });
    return pages.every(Boolean) ? { format: "phaser-multiatlas", pages: pages } : null;
  }
  // Egret
  if (typeof j.file === "string" && j.frames && !j.meta) {
    var er = regionsOf(j.frames);
    return er && er.length ? { format: "egret", pages: [{ file: j.file, w: null, h: null, regions: strip(er) }] } : null;
  }
  // TexturePacker hash / array, LayaAir
  if (j.frames && j.meta && typeof j.meta.image === "string") {
    var regs2 = regionsOf(j.frames);
    if (!regs2 || !regs2.length) return null;
    var images = j.meta.image.split(",").map(function (s) { return s.trim(); }).filter(Boolean);
    var prefix = typeof j.meta.prefix === "string" ? j.meta.prefix : "";
    var s2 = size(j.meta.size);
    var pages2 = images.map(function (img, i) {
      return { file: prefix + img, w: images.length === 1 ? s2.w : null, h: images.length === 1 ? s2.h : null, regions: strip(regs2.filter(function (r) { return r.idx === i; })) };
    });
    return { format: images.length > 1 || prefix ? "laya" : "texturepacker-json", pages: pages2 };
  }
  return null;
}

function strip(regs) { return regs.map(function (r) { return { name: r.name, x: r.x, y: r.y, w: r.w, h: r.h, rotate: r.rotate }; }); }

// --- XML plist
function parsePlist(text) {
  var re = /<(\/?)(dict|array|key|string|integer|real|true|false|data|date)(\s*\/)?>/g;
  var stack = [], root = null, key = null, m, textStart = 0, open = null;
  var put = function (v) {
    var top = stack[stack.length - 1];
    if (!top) { root = v; return; }
    if (Array.isArray(top)) top.push(v);
    else if (key != null) { top[key] = v; key = null; }
  };
  while ((m = re.exec(text))) {
    var close = m[1] === "/", tag = m[2], selfClose = !!m[3];
    if (tag === "dict" || tag === "array") {
      if (selfClose) { put(tag === "dict" ? {} : []); continue; }
      if (!close) { var v = tag === "dict" ? {} : []; put(v); stack.push(v); }
      else stack.pop();
      continue;
    }
    if (tag === "true" || tag === "false") { put(tag === "true"); continue; }
    if (!close) { if (selfClose) { if (tag === "key") key = ""; else put(""); continue; } open = tag; textStart = re.lastIndex; continue; }
    var raw = text.slice(textStart, m.index).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&amp;/g, "&");
    if (tag === "key") key = raw;
    else if (tag === "integer" || tag === "real") put(Number(raw));
    else put(raw);
    open = null;
  }
  return root;
}

function braces(s) { return typeof s === "string" ? (s.match(/-?\d+(\.\d+)?/g) || []).map(Number) : []; }

function parsePlistSheet(text, rel) {
  if (!/<plist[\s>]/.test(text)) return null;
  var p;
  try { p = parsePlist(text); } catch (e) { return null; }
  if (!p || !p.frames || typeof p.frames !== "object" || Array.isArray(p.frames)) return null;
  var meta = p.metadata || {};
  var regs = [];
  var names = Object.keys(p.frames);
  for (var i = 0; i < names.length; i += 1) {
    var f = p.frames[names[i]];
    if (!f || typeof f !== "object") return null;
    var r;
    if (typeof f.x === "number" && typeof f.width === "number") r = { x: f.x, y: f.y, w: f.width, h: f.height, rotate: false };
    else {
      var b = braces(f.frame || f.textureRect);
      if (b.length < 4) return null;
      r = { x: b[0], y: b[1], w: b[2], h: b[3], rotate: !!(f.rotated || f.textureRotated) };
    }
    r.name = names[i];
    regs.push(r);
  }
  if (!regs.length) return null;
  var file = meta.realTextureFileName || meta.textureFileName || (meta.target && meta.target.textureFileName) || null;
  if (!file) return { format: "plist", pages: [], missing: true, regions: regs };
  var sz = braces(meta.size);
  return { format: "plist", pages: [{ file: file, w: sz.length >= 2 ? sz[0] : null, h: sz.length >= 2 ? sz[1] : null, regions: regs }] };
}

// buf: file contents. rel: path, for the extension.
function parseSheet(rel, buf) {
  var text = buf.toString("utf8").replace(/^\uFEFF/, "");
  if (/\.plist$/i.test(rel)) return parsePlistSheet(text, rel);
  if (!/^\s*\{/.test(text)) return null;
  var j;
  try { j = JSON.parse(text); } catch (e) { return null; }
  return parseJsonSheet(j);
}

// A JSON file worth parsing as a sheet: one of the sheet keys near the top or at the end.
function looksLikeSheet(head, tail) {
  return /^\s*\{/.test(head) && /"(frames|textures|meta|file)"\s*:/.test(head + tail);
}

module.exports = { parseSheet: parseSheet, parsePlist: parsePlist, looksLikeSheet: looksLikeSheet };
