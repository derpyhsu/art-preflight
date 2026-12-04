// Report thumbnails: one picture's crop (or the whole picture), its long side at most `max` px,
// scaled by area averaging on premultiplied alpha and written as the smallest lossless PNG. The
// report loads these instead of whole atlas pages.
"use strict";
var zlib = require("zlib");
var { decodeRGBA } = require("./png");
var { recompress, crc32 } = require("./pngopt");

function chunk(type, data) {
  var len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  var td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  var crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
// 8-bit RGBA PNG, no filtering; recompress picks the smallest lossless form afterwards.
function encodeRGBA(w, h, rgba) {
  var raw = Buffer.alloc((w * 4 + 1) * h);
  for (var y = 0; y < h; y += 1) { raw[y * (w * 4 + 1)] = 0; Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1); }
  var ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

// The rectangle c of img, scaled down so its long side is at most max (never up).
function scaled(img, c, max) {
  var s = Math.min(1, max / Math.max(c.w, c.h));
  var ow = Math.max(1, Math.round(c.w * s)), oh = Math.max(1, Math.round(c.h * s));
  var src = img.rgba, W = img.w, out = new Uint8Array(ow * oh * 4);
  for (var oy = 0; oy < oh; oy += 1) {
    var y0 = c.y + Math.floor(oy * c.h / oh), y1 = Math.max(y0 + 1, c.y + Math.floor((oy + 1) * c.h / oh));
    for (var ox = 0; ox < ow; ox += 1) {
      var x0 = c.x + Math.floor(ox * c.w / ow), x1 = Math.max(x0 + 1, c.x + Math.floor((ox + 1) * c.w / ow));
      var r = 0, g = 0, b = 0, a = 0, n = 0;
      for (var y = y0; y < y1; y += 1) {
        for (var x = x0, i = (y * W + x0) * 4; x < x1; x += 1, i += 4) { var A = src[i + 3]; r += src[i] * A; g += src[i + 1] * A; b += src[i + 2] * A; a += A; n += 1; }
      }
      var o = (oy * ow + ox) * 4;
      out[o + 3] = Math.round(a / n);
      if (a) { out[o] = Math.round(r / a); out[o + 1] = Math.round(g / a); out[o + 2] = Math.round(b / a); }
    }
  }
  return { w: ow, h: oh, rgba: out };
}

// thumb(png buffer, crop { x, y, w, h } or null, max) → { buf, w, h }, or null when the picture
// cannot be decoded (not a PNG, interlaced) or the crop is outside it.
function thumb(buf, crop, max, img) {
  img = img || decodeRGBA(buf);
  if (!img) return null;
  var c = crop ? { x: Math.max(0, Math.round(crop.x)), y: Math.max(0, Math.round(crop.y)) } : { x: 0, y: 0 };
  c.w = Math.min(img.w - c.x, crop ? Math.round(crop.w) : img.w); c.h = Math.min(img.h - c.y, crop ? Math.round(crop.h) : img.h);
  if (!(c.w > 0 && c.h > 0)) return null;
  var t = scaled(img, c, max);
  var png = encodeRGBA(t.w, t.h, t.rgba);
  var small = recompress(png);
  return { buf: small ? small.buf : png, w: t.w, h: t.h };
}

module.exports = { thumb: thumb, encodeRGBA: encodeRGBA, decodeRGBA: decodeRGBA };
