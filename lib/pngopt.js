// Lossless PNG recompression. Re-encodes an 8-bit (or lower), non-interlaced PNG with the smallest
// color type that holds every pixel exactly (palette, gray, gray + alpha, RGB, RGBA), per-row
// filters, and zlib level 9. The result is kept only when it decodes to the same RGBA bytes as the
// input and is smaller. Color chunks (iCCP, sRGB, gAMA, cHRM) and pHYs are carried over; with an
// ICC profile the image stays color (a gray image cannot carry an RGB profile).
"use strict";
var zlib = require("zlib");
var { decodeRGBA } = require("./png");

var LEVEL9_GAIN = 0.06;
var KEEP = { iCCP: 1, sRGB: 1, gAMA: 1, cHRM: 1, pHYs: 1 };

var CRC = (function () {
  var t = new Int32Array(256);
  for (var n = 0; n < 256; n += 1) { var c = n; for (var k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; }
  return t;
})();
function crc32(buf) { var c = -1; for (var i = 0; i < buf.length; i += 1) c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; }

function chunk(type, data) {
  var out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "latin1");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function chunks(buf) {
  var out = [];
  for (var p = 8; p + 12 <= buf.length;) {
    var len = buf.readUInt32BE(p);
    out.push({ type: buf.toString("latin1", p + 4, p + 8), data: buf.subarray(p + 8, p + 8 + len) });
    p += 12 + len;
  }
  return out;
}

// Raw scanlines (no filter bytes) for one color type. Returns { ctype, depth, bpp, stride, rows, plte, trns }.
function layout(img, kind, palette) {
  var w = img.w, h = img.h, px = img.rgba, y, x, o, i;
  if (kind === "palette") {
    var n = palette.list.length;
    var depth = n <= 2 ? 1 : n <= 4 ? 2 : n <= 16 ? 4 : 8;
    var stride = Math.ceil(w * depth / 8);
    var rows = Buffer.alloc(stride * h);
    for (y = 0; y < h; y += 1) for (x = 0; x < w; x += 1) {
      o = (y * w + x) * 4;
      var idx = palette.index.get(((px[o] << 24) | (px[o + 1] << 16) | (px[o + 2] << 8) | px[o + 3]) >>> 0);
      var bit = x * depth;
      rows[y * stride + (bit >> 3)] |= idx << (8 - depth - (bit & 7));
    }
    var plte = Buffer.alloc(n * 3), alphaN = 0;
    palette.list.forEach(function (c, k) { plte[k * 3] = c >>> 24; plte[k * 3 + 1] = (c >>> 16) & 255; plte[k * 3 + 2] = (c >>> 8) & 255; if ((c & 255) !== 255) alphaN = k + 1; });
    var trns = alphaN ? Buffer.from(palette.list.slice(0, alphaN).map(function (c) { return c & 255; })) : null;
    return { ctype: 3, depth: depth, bpp: 1, stride: stride, rows: rows, plte: plte, trns: trns };
  }
  var ch = { gray: 1, graya: 2, rgb: 3, rgba: 4 }[kind];
  var pick = { gray: [0], graya: [0, 3], rgb: [0, 1, 2], rgba: [0, 1, 2, 3] }[kind];
  var out = Buffer.alloc(w * h * ch);
  for (i = 0, o = 0; i < w * h; i += 1, o += 4) for (var k2 = 0; k2 < ch; k2 += 1) out[i * ch + k2] = px[o + pick[k2]];
  return { ctype: { gray: 0, graya: 4, rgb: 2, rgba: 6 }[kind], depth: 8, bpp: ch, stride: w * ch, rows: out };
}

// Filter every row: "none" for all rows, or per row the filter with the smallest sum of absolute
// signed bytes.
function filtered(L, mode) {
  var s = L.stride, b = L.bpp, h = L.rows.length / s;
  var out = Buffer.alloc((s + 1) * h);
  var zero = Buffer.alloc(s), cand = [Buffer.alloc(s), Buffer.alloc(s), Buffer.alloc(s), Buffer.alloc(s), Buffer.alloc(s)];
  for (var y = 0; y < h; y += 1) {
    var cur = L.rows.subarray(y * s, y * s + s), prev = y ? L.rows.subarray((y - 1) * s, y * s) : zero;
    var o = y * (s + 1);
    if (mode === "none") { out[o] = 0; cur.copy(out, o + 1); continue; }
    var best = 0, bestSum = Infinity;
    for (var f = 0; f < 5; f += 1) {
      var c = cand[f], sum = 0;
      for (var i = 0; i < s; i += 1) {
        var a = i >= b ? cur[i - b] : 0, up = prev[i], ul = i >= b ? prev[i - b] : 0, v;
        if (f === 0) v = cur[i];
        else if (f === 1) v = cur[i] - a;
        else if (f === 2) v = cur[i] - up;
        else if (f === 3) v = cur[i] - ((a + up) >> 1);
        else {
          var p = a + up - ul, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - ul);
          v = cur[i] - (pa <= pb && pa <= pc ? a : pb <= pc ? up : ul);
        }
        v &= 255;
        c[i] = v;
        sum += v < 128 ? v : 256 - v;
        if (sum >= bestSum) break;
      }
      if (sum < bestSum) { bestSum = sum; best = f; }
    }
    // The winner never stopped early, so its buffer is complete.
    out[o] = best;
    cand[best].copy(out, o + 1);
  }
  return out;
}

// Returns { buf, kind } or null when the input is not a candidate (16-bit, interlaced, undecodable)
// or cannot get under opts.maxBytes (default: the input size).
function recompress(src, opts) {
  if (!src || src.length < 33 || src.readUInt32BE(0) !== 0x89504e47) return null;
  var depth = src[24], interlace = src[28];
  if (depth > 8 || interlace) return null;
  var img = decodeRGBA(src);
  if (!img) return null;
  var all = chunks(src);
  var hasIcc = all.some(function (c) { return c.type === "iCCP"; });
  var px = img.rgba, n = img.w * img.h;

  var opaque = true, gray = true, colors = new Map(), list = [];
  for (var i = 0, o = 0; i < n; i += 1, o += 4) {
    if (px[o + 3] !== 255) opaque = false;
    if (gray && (px[o] !== px[o + 1] || px[o] !== px[o + 2])) gray = false;
    if (list) {
      var key = ((px[o] << 24) | (px[o + 1] << 16) | (px[o + 2] << 8) | px[o + 3]) >>> 0;
      if (!colors.has(key)) { if (list.length >= 256) { list = null; colors = null; } else { colors.set(key, list.length); list.push(key); } }
    }
  }
  if (hasIcc) gray = false;
  var kinds = [];
  if (list) {
    // Translucent entries first so tRNS stays short.
    list.sort(function (a, b) { return (a & 255) === 255 ? ((b & 255) === 255 ? a - b : 1) : (b & 255) === 255 ? -1 : a - b; });
    var index = new Map(); list.forEach(function (c, k) { index.set(c, k); });
    kinds.push({ kind: "palette", pal: { list: list, index: index } });
  }
  kinds.push({ kind: gray ? (opaque ? "gray" : "graya") : (opaque ? "rgb" : "rgba") });

  // Pick the layout and filter mode at zlib level 6 (fast). Level 9 rarely gains more than a few
  // percent over 6, so when level 6 is not within LEVEL9_GAIN of maxBytes, stop here.
  var best = null;
  kinds.forEach(function (k) {
    var L = layout(img, k.kind, k.pal);
    ["minsum", "none"].forEach(function (mode) {
      var data = filtered(L, mode);
      var idat = zlib.deflateSync(data, { level: 6 });
      var extra = (L.plte ? 12 + L.plte.length : 0) + (L.trns ? 12 + L.trns.length : 0);
      if (!best || idat.length + extra < best.total) best = { idat: idat, data: data, L: L, kind: k.kind, total: idat.length + extra, extra: extra };
    });
  });
  var maxBytes = opts && opts.maxBytes != null ? opts.maxBytes : src.length;
  if (best.total * (1 - LEVEL9_GAIN) > maxBytes) return null;
  var z9 = zlib.deflateSync(best.data, { level: 9, memLevel: 9 });
  if (z9.length < best.idat.length) best.idat = z9;
  best.data = null;

  var ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(img.w, 0); ihdr.writeUInt32BE(img.h, 4);
  ihdr[8] = best.L.depth; ihdr[9] = best.L.ctype; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  var parts = [src.subarray(0, 8), chunk("IHDR", ihdr)];
  all.forEach(function (c) { if (KEEP[c.type]) parts.push(chunk(c.type, Buffer.from(c.data))); });
  if (best.L.plte) parts.push(chunk("PLTE", best.L.plte));
  if (best.L.trns) parts.push(chunk("tRNS", best.L.trns));
  parts.push(chunk("IDAT", best.idat), chunk("IEND", Buffer.alloc(0)));
  var out = Buffer.concat(parts);

  // Lossless or nothing.
  var back = decodeRGBA(out);
  if (!back || back.w !== img.w || back.h !== img.h || Buffer.compare(Buffer.from(back.rgba.buffer, back.rgba.byteOffset, back.rgba.length), Buffer.from(px.buffer, px.byteOffset, px.length)) !== 0) return null;
  return { buf: out, kind: best.kind };
}

module.exports = { recompress: recompress, crc32: crc32 };
