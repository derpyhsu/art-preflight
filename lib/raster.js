// Small raster helpers for report previews: an RGBA canvas, filled triangles, rectangles, image
// scaling, and a PNG encoder. No dependencies.
"use strict";
var zlib = require("zlib");
var { crc32 } = require("./pngopt");

function Canvas(w, h, bg) {
  this.w = w; this.h = h;
  this.rgba = new Uint8ClampedArray(w * h * 4);
  if (bg) for (var i = 0; i < w * h; i += 1) { this.rgba[i * 4] = bg[0]; this.rgba[i * 4 + 1] = bg[1]; this.rgba[i * 4 + 2] = bg[2]; this.rgba[i * 4 + 3] = bg[3] == null ? 255 : bg[3]; }
}

// Blend color [r, g, b, a(0..1)] into pixel i.
Canvas.prototype.blend = function (i, c) {
  var d = this.rgba, a = c[3] == null ? 1 : c[3];
  d[i] = d[i] + (c[0] - d[i]) * a; d[i + 1] = d[i + 1] + (c[1] - d[i + 1]) * a; d[i + 2] = d[i + 2] + (c[2] - d[i + 2]) * a; d[i + 3] = 255;
};

// Pixels covered by a triangle (pixel centers), calling fn(index) once each.
function eachInTri(w, h, p, q, r, fn) {
  var minX = Math.max(0, Math.floor(Math.min(p[0], q[0], r[0]))), maxX = Math.min(w - 1, Math.ceil(Math.max(p[0], q[0], r[0])));
  var minY = Math.max(0, Math.floor(Math.min(p[1], q[1], r[1]))), maxY = Math.min(h - 1, Math.ceil(Math.max(p[1], q[1], r[1])));
  var area = (q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1]);
  if (Math.abs(area) < 1e-9) return;
  for (var y = minY; y <= maxY; y += 1) {
    var cy = y + 0.5;
    for (var x = minX; x <= maxX; x += 1) {
      var cx = x + 0.5;
      var w0 = (q[0] - cx) * (r[1] - cy) - (r[0] - cx) * (q[1] - cy);
      var w1 = (r[0] - cx) * (p[1] - cy) - (p[0] - cx) * (r[1] - cy);
      var w2 = (p[0] - cx) * (q[1] - cy) - (q[0] - cx) * (p[1] - cy);
      if ((w0 >= 0 && w1 >= 0 && w2 >= 0) || (w0 <= 0 && w1 <= 0 && w2 <= 0)) fn(y * w + x);
    }
  }
}

// Fill a list of triangles (one piece) once per pixel, even where its own triangles overlap.
Canvas.prototype.fillPiece = function (tris, color) {
  var self = this, seen = {};
  tris.forEach(function (t) { eachInTri(self.w, self.h, t[0], t[1], t[2], function (i) { if (!seen[i]) { seen[i] = 1; self.blend(i * 4, color); } }); });
};
// Add 1 to a count buffer for each pixel of a piece.
function countPiece(counts, w, h, tris) {
  var seen = {};
  tris.forEach(function (t) { eachInTri(w, h, t[0], t[1], t[2], function (i) { if (!seen[i]) { seen[i] = 1; counts[i] += 1; } }); });
}

Canvas.prototype.rect = function (x, y, w, h, color, fill) {
  x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
  for (var yy = Math.max(0, y); yy < Math.min(this.h, y + h); yy += 1) for (var xx = Math.max(0, x); xx < Math.min(this.w, x + w); xx += 1) {
    var edge = yy === y || yy === y + h - 1 || xx === x || xx === x + w - 1 || yy === y + 1 || yy === y + h - 2 || xx === x + 1 || xx === x + w - 2;
    if (fill || edge) this.blend((yy * this.w + xx) * 4, color);
  }
};

// Copy an RGBA image ({ w, h, rgba }) region scaled into the canvas at (dx, dy, dw, dh), box filtered
// (or nearest when enlarging), over a checkerboard so transparency shows.
Canvas.prototype.draw = function (img, sx, sy, sw, sh, dx, dy, dw, dh) {
  for (var y = 0; y < dh; y += 1) for (var x = 0; x < dw; x += 1) {
    var X = dx + x, Y = dy + y;
    if (X < 0 || Y < 0 || X >= this.w || Y >= this.h) continue;
    var x0 = sx + x * sw / dw, x1 = sx + (x + 1) * sw / dw, y0 = sy + y * sh / dh, y1 = sy + (y + 1) * sh / dh;
    var r = 0, g = 0, b = 0, a = 0, n = 0;
    for (var yy = Math.floor(y0); yy < Math.max(Math.floor(y0) + 1, Math.ceil(y1)); yy += 1) for (var xx = Math.floor(x0); xx < Math.max(Math.floor(x0) + 1, Math.ceil(x1)); xx += 1) {
      if (xx < 0 || yy < 0 || xx >= img.w || yy >= img.h) continue;
      var k = (yy * img.w + xx) * 4, al = img.rgba[k + 3] / 255;
      r += img.rgba[k] * al; g += img.rgba[k + 1] * al; b += img.rgba[k + 2] * al; a += al; n += 1;
    }
    if (!n) continue;
    var chk = ((X >> 3) + (Y >> 3)) & 1 ? 204 : 240;
    var A = a / n, i = (Y * this.w + X) * 4;
    this.rgba[i] = (a ? r / a : 0) * A + chk * (1 - A); this.rgba[i + 1] = (a ? g / a : 0) * A + chk * (1 - A); this.rgba[i + 2] = (a ? b / a : 0) * A + chk * (1 - A); this.rgba[i + 3] = 255;
  }
};

function chunk(type, data) {
  var len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  var td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  var crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
// RGB PNG (previews are opaque).
Canvas.prototype.png = function () {
  var w = this.w, h = this.h, raw = Buffer.alloc((w * 3 + 1) * h);
  for (var y = 0; y < h; y += 1) {
    raw[y * (w * 3 + 1)] = 0;
    for (var x = 0; x < w; x += 1) { var s = (y * w + x) * 4, d = y * (w * 3 + 1) + 1 + x * 3; raw[d] = this.rgba[s]; raw[d + 1] = this.rgba[s + 1]; raw[d + 2] = this.rgba[s + 2]; }
  }
  var ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
};

module.exports = { Canvas: Canvas, countPiece: countPiece, eachInTri: eachInTri };
