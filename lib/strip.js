// Lossless metadata removal: drops exactly the blocks lib/imagemeta.js marks removable and copies
// every other byte. pixelData() returns the bytes that hold the picture, so a caller can check the
// stripped file draws the same pixels.
"use strict";
var crypto = require("crypto");
var { imageMeta } = require("./imagemeta");

function strip(buf) {
  var info = imageMeta(buf);
  var drop = info.meta.filter(function (m) { return m.removable; }).sort(function (a, b) { return a.at - b.at; });
  if (!drop.length) return { buf: buf, removed: 0, type: info.type };
  var parts = [];
  var pos = 0;
  drop.forEach(function (m) { parts.push(buf.subarray(pos, m.at)); pos = m.at + m.bytes; });
  parts.push(buf.subarray(pos));
  var out = Buffer.concat(parts);
  if (info.type === "webp") {
    out.writeUInt32LE(out.length - 8, 4);
    if (out.toString("latin1", 12, 16) === "VP8X") {
      var kinds = drop.map(function (m) { return m.kind; });
      if (kinds.indexOf("EXIF") >= 0) out[20] &= ~0x08;
      if (kinds.indexOf("XMP") >= 0) out[20] &= ~0x04;
    }
  }
  return { buf: out, removed: buf.length - out.length, type: info.type };
}

// Hash of the picture data only: PNG IDAT/fdAT payloads, JPEG from the first SOS to the end, WebP
// image chunks (VP8, VP8L, ALPH, ANMF).
function pixelData(buf) {
  var h = crypto.createHash("sha1");
  var type = imageMeta(buf).type;
  if (type === "png") {
    for (var p = 8; p + 12 <= buf.length;) {
      var len = buf.readUInt32BE(p);
      var t = buf.toString("latin1", p + 4, p + 8);
      if (t === "IDAT" || t === "fdAT" || t === "IHDR" || t === "PLTE" || t === "tRNS") h.update(buf.subarray(p + 4, p + 8 + len));
      if (t === "IEND") break;
      p += 12 + len;
    }
  } else if (type === "jpeg") {
    var q = 2;
    while (q + 4 <= buf.length && buf[q] === 0xff) {
      var m = buf[q + 1];
      if (m === 0xda) break;
      if (m === 0xff || (m >= 0xd0 && m <= 0xd7) || m === 0x01) { q += m === 0xff ? 1 : 2; continue; }
      var seg = 2 + buf.readUInt16BE(q + 2);
      if (!(m >= 0xe0 && m <= 0xef) && m !== 0xfe) h.update(buf.subarray(q, q + seg));
      q += seg;
    }
    h.update(buf.subarray(q));
  } else if (type === "webp") {
    for (var r = 12; r + 8 <= buf.length;) {
      var ct = buf.toString("latin1", r, r + 4);
      var cl = buf.readUInt32LE(r + 4);
      if (ct === "VP8 " || ct === "VP8L" || ct === "ALPH" || ct === "ANMF") h.update(buf.subarray(r, r + 8 + cl));
      r += 8 + cl + (cl & 1);
    }
  } else return null;
  return h.digest("hex");
}

module.exports = { strip: strip, pixelData: pixelData };
