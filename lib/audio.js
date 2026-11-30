// Duration, sample rate and channel count from audio file headers: WAV, MP3 (frame walk, so VBR
// files without a Xing header are right too) and Ogg (Vorbis, Opus). Returns null for formats it
// cannot read; the caller lists those as unreadable instead of guessing.
"use strict";

function wav(b) {
  if (b.length < 12 || b.toString("latin1", 0, 4) !== "RIFF" || b.toString("latin1", 8, 12) !== "WAVE") return null;
  var ch = null, sr = null, bps = null, data = null;
  for (var p = 12; p + 8 <= b.length;) {
    var id = b.toString("latin1", p, p + 4);
    var len = b.readUInt32LE(p + 4);
    if (id === "fmt ") { ch = b.readUInt16LE(p + 10); sr = b.readUInt32LE(p + 12); bps = b.readUInt16LE(p + 22); }
    else if (id === "data") data = Math.min(len, b.length - p - 8);
    p += 8 + len + (len & 1);
  }
  if (!ch || !sr || !bps || data == null) return null;
  return { format: "wav", sec: data / (sr * ch * bps / 8), rate: sr, channels: ch };
}

var BR = {
  v1l1: [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  v1l2: [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  v1l3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  v2l1: [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  v2l23: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
};
var SR = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

function frameAt(b, p) {
  if (p + 4 > b.length || b[p] !== 0xff || (b[p + 1] & 0xe0) !== 0xe0) return null;
  var ver = (b[p + 1] >> 3) & 3, layer = (b[p + 1] >> 1) & 3;
  var bri = b[p + 2] >> 4, sri = (b[p + 2] >> 2) & 3, pad = (b[p + 2] >> 1) & 1;
  if (ver === 1 || layer === 0 || bri === 0 || bri === 15 || sri === 3) return null;
  var l = 4 - layer;
  var table = ver === 3 ? BR["v1l" + l] : l === 1 ? BR.v2l1 : BR.v2l23;
  var kbps = table[bri];
  var sr = SR[ver][sri];
  var samples = l === 1 ? 384 : l === 3 && ver !== 3 ? 576 : 1152;
  var len = l === 1 ? (Math.floor(12 * kbps * 1000 / sr) + pad) * 4 : Math.floor(samples / 8 * kbps * 1000 / sr) + pad;
  return { len: len, sr: sr, samples: samples, channels: ((b[p + 3] >> 6) & 3) === 3 ? 1 : 2 };
}

function mp3(b) {
  var p = 0;
  if (b.length > 10 && b.toString("latin1", 0, 3) === "ID3") p = 10 + ((b[6] & 0x7f) << 21 | (b[7] & 0x7f) << 14 | (b[8] & 0x7f) << 7 | (b[9] & 0x7f));
  var first = null;
  // Find two consecutive frames to lock on, so a stray 0xFF in a tag is not taken as a frame.
  for (var limit = Math.min(b.length, p + 65536); p < limit; p += 1) {
    var f = frameAt(b, p);
    if (f && f.len > 4 && frameAt(b, p + f.len)) { first = f; break; }
  }
  if (!first) return null;
  var samples = 0, frames = 0;
  while (p < b.length) {
    var g = frameAt(b, p);
    if (!g || g.len <= 4) break;
    samples += g.samples;
    frames += 1;
    p += g.len;
  }
  return { format: "mp3", sec: samples / first.sr, rate: first.sr, channels: first.channels, frames: frames };
}

function ogg(b) {
  if (b.length < 28 || b.toString("latin1", 0, 4) !== "OggS") return null;
  var body = 27 + b[26];
  var codec = null, ch = null, rate = null, preskip = 0;
  if (b[body] === 1 && b.toString("latin1", body + 1, body + 7) === "vorbis") { codec = "vorbis"; ch = b[body + 11]; rate = b.readUInt32LE(body + 12); }
  else if (b.toString("latin1", body, body + 8) === "OpusHead") { codec = "opus"; ch = b[body + 9]; preskip = b.readUInt16LE(body + 10); rate = 48000; }
  if (!codec) return null;
  var last = b.lastIndexOf("OggS", b.length - 4, "latin1");
  if (last < 0 || last + 14 > b.length) return null;
  var granule = Number(b.readBigUInt64LE(last + 6));
  return { format: "ogg-" + codec, sec: Math.max(0, granule - preskip) / rate, rate: codec === "opus" ? b.readUInt32LE(body + 12) || 48000 : rate, channels: ch };
}

function audioInfo(buf, ext) {
  ext = (ext || "").toLowerCase();
  if (ext === ".wav") return wav(buf);
  if (ext === ".mp3") return mp3(buf);
  if (ext === ".ogg" || ext === ".opus") return ogg(buf);
  return null;
}

module.exports = { audioInfo: audioInfo };
