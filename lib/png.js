// Minimal PNG decoder for the alpha channel: 8- and 16-bit, color types 0, 2, 3 (with tRNS), 4, 6,
// not interlaced. Returns { w, h, alpha: Uint8Array(w*h) } or null when it cannot decode
// (interlaced, palette without tRNS still decodes as opaque).
"use strict";
var zlib = require("zlib");

function decodeAlpha(buf) {
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47) return null;
  var w, h, depth, ctype, interlace, trns = null, idat = [];
  for (var p = 8; p + 12 <= buf.length;) {
    var len = buf.readUInt32BE(p);
    var t = buf.toString("latin1", p + 4, p + 8);
    var d = buf.subarray(p + 8, p + 8 + len);
    if (t === "IHDR") { w = d.readUInt32BE(0); h = d.readUInt32BE(4); depth = d[8]; ctype = d[9]; interlace = d[12]; }
    else if (t === "tRNS") trns = d;
    else if (t === "IDAT") idat.push(d);
    else if (t === "IEND") break;
    p += 12 + len;
  }
  if (!w || !h || interlace) return null;
  var alpha = new Uint8Array(w * h);
  if (ctype === 2 || ctype === 0) { alpha.fill(255); if (!trns) return { w: w, h: h, alpha: alpha }; }
  if ((depth !== 8 && depth !== 16) && ctype !== 3) return null;
  var chans = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ctype];
  if (!chans) return null;
  var bpp = ctype === 3 ? 1 : chans * depth / 8;
  var bitsPerPixel = ctype === 3 ? depth : chans * depth;
  var stride = Math.ceil(w * bitsPerPixel / 8);
  var raw;
  try { raw = zlib.inflateSync(Buffer.concat(idat)); } catch (e) { return null; }
  if (raw.length < h * (stride + 1)) return null;
  var prev = Buffer.alloc(stride);
  var line = Buffer.alloc(stride);
  for (var y = 0; y < h; y += 1) {
    var off = y * (stride + 1);
    var f = raw[off];
    for (var i = 0; i < stride; i += 1) {
      var x = raw[off + 1 + i];
      var a = i >= bpp ? line[i - bpp] : 0;
      var b = prev[i];
      var c = i >= bpp ? prev[i - bpp] : 0;
      var v;
      if (f === 0) v = x;
      else if (f === 1) v = x + a;
      else if (f === 2) v = x + b;
      else if (f === 3) v = x + ((a + b) >> 1);
      else if (f === 4) { var pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c); }
      else return null;
      line[i] = v & 255;
    }
    var row = y * w;
    if (ctype === 6) for (var x6 = 0; x6 < w; x6 += 1) alpha[row + x6] = line[x6 * bpp + bpp - (depth === 16 ? 2 : 1)];
    else if (ctype === 4) for (var x4 = 0; x4 < w; x4 += 1) alpha[row + x4] = line[x4 * bpp + bpp - (depth === 16 ? 2 : 1)];
    else if (ctype === 3) {
      for (var x3 = 0; x3 < w; x3 += 1) {
        var bit = x3 * depth;
        var idx = (line[bit >> 3] >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
        alpha[row + x3] = trns && idx < trns.length ? trns[idx] : 255;
      }
    } else if (trns) {
      // Gray or RGB with a single transparent color.
      for (var x0 = 0; x0 < w; x0 += 1) {
        var o = x0 * bpp;
        var same = true;
        for (var k = 0; k < chans; k += 1) { var s = depth === 16 ? line.readUInt16BE(o + 2 * k) : line[o + k]; if (s !== trns.readUInt16BE(2 * k)) { same = false; break; } }
        if (same) alpha[row + x0] = 0;
      }
    }
    var tmp = prev; prev = line; line = tmp;
  }
  return { w: w, h: h, alpha: alpha };
}

// Bounding box of non-zero alpha inside a rectangle, or null when all of it is transparent.
function alphaBox(img, rx, ry, rw, rh) {
  var x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  var xe = Math.min(img.w, rx + rw), ye = Math.min(img.h, ry + rh);
  for (var y = Math.max(0, ry); y < ye; y += 1) {
    var row = y * img.w;
    for (var x = Math.max(0, rx); x < xe; x += 1) {
      if (img.alpha[row + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

module.exports = { decodeAlpha: decodeAlpha, alphaBox: alphaBox };
