// Minimal PNG decoder: 8- and 16-bit, color types 0, 2, 3 (PLTE/tRNS), 4, 6, not interlaced.
// decodeRGBA returns { w, h, rgba: Uint8Array(w*h*4) }; decodeAlpha the same with only alpha.
// null when it cannot decode (interlaced, bad data).
"use strict";
var zlib = require("zlib");

function decodeRGBA(buf) {
  if (!buf || buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47) return null;
  var w, h, depth, ctype, interlace, plte = null, trns = null, idat = [];
  for (var p = 8; p + 12 <= buf.length;) {
    var len = buf.readUInt32BE(p);
    var t = buf.toString("latin1", p + 4, p + 8);
    var d = buf.subarray(p + 8, p + 8 + len);
    if (t === "IHDR") { w = d.readUInt32BE(0); h = d.readUInt32BE(4); depth = d[8]; ctype = d[9]; interlace = d[12]; }
    else if (t === "PLTE") plte = d;
    else if (t === "tRNS") trns = d;
    else if (t === "IDAT") idat.push(d);
    else if (t === "IEND") break;
    p += 12 + len;
  }
  if (!w || !h || interlace) return null;
  var chans = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ctype];
  if (!chans) return null;
  if (ctype !== 3 && ctype !== 0 && depth !== 8 && depth !== 16) return null;
  if (ctype === 0 && depth < 8) return null;
  var bitsPerPixel = chans * depth;
  var bpp = Math.max(1, bitsPerPixel >> 3);
  var stride = Math.ceil(w * bitsPerPixel / 8);
  var raw;
  try { raw = zlib.inflateSync(Buffer.concat(idat)); } catch (e) { return null; }
  if (raw.length < h * (stride + 1)) return null;
  var rgba = new Uint8Array(w * h * 4);
  var prev = Buffer.alloc(stride), line = Buffer.alloc(stride);
  var s16 = depth === 16;
  var fast = ctype === 6 && depth === 8;
  var at = function (i) { return s16 ? line[i * 2] : line[i]; };
  var trnsKey = function (k) { return trns ? trns.readUInt16BE(2 * k) : -1; };
  for (var y = 0; y < h; y += 1) {
    var off = y * (stride + 1);
    var f = raw[off], s0 = off + 1, i;
    if (f === 0) raw.copy(line, 0, s0, s0 + stride);
    else if (f === 1) { for (i = 0; i < bpp; i += 1) line[i] = raw[s0 + i]; for (; i < stride; i += 1) line[i] = (raw[s0 + i] + line[i - bpp]) & 255; }
    else if (f === 2) { for (i = 0; i < stride; i += 1) line[i] = (raw[s0 + i] + prev[i]) & 255; }
    else if (f === 3) { for (i = 0; i < bpp; i += 1) line[i] = (raw[s0 + i] + (prev[i] >> 1)) & 255; for (; i < stride; i += 1) line[i] = (raw[s0 + i] + ((line[i - bpp] + prev[i]) >> 1)) & 255; }
    else if (f === 4) {
      for (i = 0; i < bpp; i += 1) line[i] = (raw[s0 + i] + prev[i]) & 255;
      for (; i < stride; i += 1) {
        var a = line[i - bpp], b = prev[i], c = prev[i - bpp];
        var pa = b - c, pb = a - c, pc = pa + pb;
        if (pa < 0) pa = -pa; if (pb < 0) pb = -pb; if (pc < 0) pc = -pc;
        line[i] = (raw[s0 + i] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      }
    } else return null;
    if (fast) { rgba.set(line, y * w * 4); var t8 = prev; prev = line; line = t8; continue; }
    for (var px = 0; px < w; px += 1) {
      var o = (y * w + px) * 4, r, g, bl, al = 255;
      if (ctype === 6) { r = at(px * 4); g = at(px * 4 + 1); bl = at(px * 4 + 2); al = at(px * 4 + 3); }
      else if (ctype === 2) {
        r = at(px * 3); g = at(px * 3 + 1); bl = at(px * 3 + 2);
        if (trns && (s16 ? line.readUInt16BE(px * 6) : r) === trnsKey(0) && (s16 ? line.readUInt16BE(px * 6 + 2) : g) === trnsKey(1) && (s16 ? line.readUInt16BE(px * 6 + 4) : bl) === trnsKey(2)) al = 0;
      } else if (ctype === 4) { r = g = bl = at(px * 2); al = at(px * 2 + 1); }
      else if (ctype === 0) { r = g = bl = at(px); if (trns && (s16 ? line.readUInt16BE(px * 2) : r) === trnsKey(0)) al = 0; }
      else {
        var bit = px * depth;
        var idx = (line[bit >> 3] >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
        if (plte && idx * 3 + 2 < plte.length) { r = plte[idx * 3]; g = plte[idx * 3 + 1]; bl = plte[idx * 3 + 2]; } else r = g = bl = 0;
        al = trns && idx < trns.length ? trns[idx] : 255;
      }
      rgba[o] = r; rgba[o + 1] = g; rgba[o + 2] = bl; rgba[o + 3] = al;
    }
    var tmp = prev; prev = line; line = tmp;
  }
  return { w: w, h: h, rgba: rgba };
}

function decodeAlpha(buf) {
  var img = decodeRGBA(buf);
  if (!img) return null;
  var alpha = new Uint8Array(img.w * img.h);
  for (var i = 0; i < alpha.length; i += 1) alpha[i] = img.rgba[i * 4 + 3];
  return { w: img.w, h: img.h, alpha: alpha, rgba: img.rgba };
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

// How close a rectangle stays when shrunk to half and scaled back up: PSNR in dB over
// premultiplied RGB and alpha, counting only pixels drawn in the original or in the result (fully
// transparent pixels would match exactly and lift the score). Infinity when identical.
function halfScalePsnr(img, rx, ry, rw, rh) {
  var W = img.w, src = img.rgba;
  var hw = rw >> 1, hh = rh >> 1;
  if (hw < 2 || hh < 2) return null;
  var fw = hw * 2, fh = hh * 2;
  // Premultiplied copy of the rectangle.
  var pm = new Float32Array(fw * fh * 4);
  for (var y = 0; y < fh; y += 1) {
    var so = ((ry + y) * W + rx) * 4, po = y * fw * 4;
    for (var x = 0; x < fw; x += 1, so += 4, po += 4) {
      var a = src[so + 3], m = a / 255;
      pm[po] = src[so] * m; pm[po + 1] = src[so + 1] * m; pm[po + 2] = src[so + 2] * m; pm[po + 3] = a;
    }
  }
  var small = new Float32Array(hw * hh * 4);
  for (var sy = 0; sy < hh; sy += 1) for (var sx = 0; sx < hw; sx += 1) {
    var p0 = (2 * sy * fw + 2 * sx) * 4, p1 = p0 + fw * 4, so2 = (sy * hw + sx) * 4;
    for (var k = 0; k < 4; k += 1) small[so2 + k] = (pm[p0 + k] + pm[p0 + 4 + k] + pm[p1 + k] + pm[p1 + 4 + k]) * 0.25;
  }
  // The error is sampled on every other row and column (a quarter of the pixels, both phases of
  // the 2x upscale): close to the full PSNR at a quarter of the cost.
  var se = 0, cnt = 0;
  for (var yy = 0; yy < fh; yy += 2) {
    var fy0 = Math.min(hh - 1, Math.max(0, (yy - 0.5) / 2)), y0 = Math.floor(fy0), y1 = Math.min(hh - 1, y0 + 1), fy = fy0 - y0;
    var r0 = y0 * hw * 4, r1 = y1 * hw * 4, ro = yy * fw * 4;
    for (var xx = (yy >> 1) & 1; xx < fw; xx += 2) {
      cnt += 1;
      var fx0 = Math.min(hw - 1, Math.max(0, (xx - 0.5) / 2)), x0 = Math.floor(fx0), x1 = Math.min(hw - 1, x0 + 1), fx = fx0 - x0;
      var a00 = r0 + x0 * 4, a01 = r0 + x1 * 4, a10 = r1 + x0 * 4, a11 = r1 + x1 * 4, o = ro + xx * 4;
      var va = (small[a00 + 3] * (1 - fx) + small[a01 + 3] * fx) * (1 - fy) + (small[a10 + 3] * (1 - fx) + small[a11 + 3] * fx) * fy;
      if (pm[o + 3] === 0 && va < 0.5) { cnt -= 1; continue; }
      for (var kk = 0; kk < 4; kk += 1) {
        var v = (small[a00 + kk] * (1 - fx) + small[a01 + kk] * fx) * (1 - fy) + (small[a10 + kk] * (1 - fx) + small[a11 + kk] * fx) * fy;
        var e = v - pm[o + kk];
        se += e * e;
      }
    }
  }
  if (!cnt) return null;
  var mse = se / (cnt * 4);
  return mse === 0 ? Infinity : 10 * Math.log10(255 * 255 / mse);
}

module.exports = { decodeRGBA: decodeRGBA, decodeAlpha: decodeAlpha, alphaBox: alphaBox, halfScalePsnr: halfScalePsnr };
