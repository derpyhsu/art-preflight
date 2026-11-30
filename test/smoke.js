// Builds a small art folder from scratch (PNG, JPEG, WebP with metadata, an atlas with a
// half-empty page, a Spine JSON, WAV, MP3 and Ogg), then checks check(), fix() and the CLI.
// No file comes from a real project.
"use strict";
var assert = require("assert");
var fs = require("fs");
var os = require("os");
var path = require("path");
var zlib = require("zlib");
var { check } = require("../lib/check");
var { fix } = require("../lib/fix");
var { strip, pixelData } = require("../lib/strip");
var { imageMeta } = require("../lib/imagemeta");
var { parseAtlas } = require("../lib/atlas");
var { audioInfo } = require("../lib/audio");
var { main } = require("../cli");

var root = fs.mkdtempSync(path.join(os.tmpdir(), "art-preflight-in-"));
var outRoot = fs.mkdtempSync(path.join(os.tmpdir(), "art-preflight-out-"));
var put = function (rel, buf) { var f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, buf); };

// PNG
var crcTable = (function () { var t = []; for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
var crc = function (b) { var c = 0xffffffff; for (var i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
var chunk = function (type, data) { var l = Buffer.alloc(4); l.writeUInt32BE(data.length); var td = Buffer.concat([Buffer.from(type, "latin1"), data]); var c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
var png = function (w, h, extra) {
  var ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  var raw = Buffer.alloc(Math.min(h, 4) * (1 + w * 4));
  var idat = zlib.deflateSync(raw);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("iCCP", Buffer.from("ICC Profile\0\0abc", "latin1"))].concat(extra || []).concat([chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0))]));
};
var xmp = Buffer.concat([Buffer.from("XML:com.adobe.xmp\0\0\0\0\0", "latin1"), Buffer.alloc(60 * 1024, 0x41)]);
put("ui/frame.png", png(64, 64, [chunk("iTXt", xmp), chunk("tEXt", Buffer.from("Software\0x", "latin1"))]));
put("ui/clean.png", png(32, 32));
put("big/huge.png", png(4100, 16));

// JPEG: SOI, APP0 JFIF, APP1 XMP, COM, SOF0, SOS + data, EOI
var seg = function (m, body) { var h = Buffer.from([0xff, m, 0, 0]); h.writeUInt16BE(body.length + 2, 2); return Buffer.concat([h, body]); };
var sof = Buffer.from([8, 0, 20, 0, 30, 1, 1, 0x11, 0]);
var jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe0, Buffer.from("JFIF\0\x01\x01\0\0\x01\0\x01\0\0", "latin1")), seg(0xe1, Buffer.concat([Buffer.from("http://ns.adobe.com/xap/1.0/\0", "latin1"), Buffer.alloc(30 * 1024, 0x42)])), seg(0xfe, Buffer.from("comment")), seg(0xc0, sof), seg(0xda, Buffer.from([1, 1, 0, 0, 0x3f, 0])), Buffer.from([1, 2, 3, 4, 0xff, 0xd9])]);
put("bg/loading.jpg", jpeg);

// WebP: VP8X (flags XMP) + VP8L + XMP
var riff = function (chunks) { var body = Buffer.concat([Buffer.from("WEBP")].concat(chunks)); var h = Buffer.from("RIFF0000"); h.writeUInt32LE(body.length, 4); return Buffer.concat([h, body]); };
var wchunk = function (id, data) { var h = Buffer.alloc(8); h.write(id, 0, "latin1"); h.writeUInt32LE(data.length, 4); return Buffer.concat([h, data, data.length & 1 ? Buffer.alloc(1) : Buffer.alloc(0)]); };
var vp8x = Buffer.alloc(10); vp8x[0] = 0x04; vp8x.writeUIntLE(99, 4, 3); vp8x.writeUIntLE(49, 7, 3);
var vp8l = Buffer.from([0x2f, 0, 0, 0, 0, 1, 2, 3]); vp8l.writeUInt32LE((100 - 1) | ((50 - 1) << 14), 1);
put("fx/glow.webp", riff([wchunk("VP8X", vp8x), wchunk("VP8L", vp8l), wchunk("XMP ", Buffer.alloc(25 * 1024, 0x43))]));

// Atlas (3.x layout) with a 2048x2048 page holding two small regions, and a 4.x atlas.
put("spine/sym.atlas", "\nsym.png\nsize: 2048,2048\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\na\n  rotate: false\n  xy: 2, 2\n  size: 500, 500\n  orig: 500, 500\n  offset: 0, 0\n  index: -1\nb\n  rotate: true\n  xy: 504, 2\n  size: 300, 200\n  orig: 300, 200\n  offset: 0, 0\n  index: -1\n");
put("spine/sym.png", png(2048, 2048));
put("spine/sym.json", JSON.stringify({ skeleton: { hash: "x", spine: "3.8.99", width: 10, height: 10 }, bones: [{ name: "root" }] }));
put("spine4/fx.atlas", "fx.png\nsize:1024,1024\nfilter:Linear,Linear\nglow\nbounds:0,0,1000,1000\n");
put("spine4/fx.png", png(1024, 1024));
put("data/config.json", JSON.stringify({ a: 1 }));

// WAV stereo 1 s at 44.1 kHz 16-bit
var wavBuf = (function () { var data = 44100 * 2 * 2; var b = Buffer.alloc(44 + data); b.write("RIFF", 0); b.writeUInt32LE(36 + data, 4); b.write("WAVE", 8); b.write("fmt ", 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(44100, 24); b.writeUInt32LE(44100 * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(data, 40); return b; })();
put("sfx/click.wav", wavBuf);
// MP3: MPEG-1 Layer III 128 kbps 44.1 kHz, mono, 2000 frames (~52 s), behind an ID3v2 tag.
var frame = Buffer.alloc(417); frame[0] = 0xff; frame[1] = 0xfb; frame[2] = 0x90; frame[3] = 0xc0;
var id3 = Buffer.concat([Buffer.from("ID3\x03\x00\x00\x00\x00\x00\x0a", "latin1"), Buffer.alloc(10, 0xff)]);
var frames = []; for (var i = 0; i < 2000; i++) frames.push(frame);
put("bgm/main.mp3", Buffer.concat([id3].concat(frames)));
// Ogg Vorbis stereo 48 kHz, last granule 96000 (2 s)
var oggPage = function (granule, packet) { var h = Buffer.alloc(27); h.write("OggS", 0); h.writeBigUInt64LE(BigInt(granule), 6); h[26] = 1; return Buffer.concat([h, Buffer.from([packet.length]), packet]); };
var vid = Buffer.alloc(30); vid[0] = 1; vid.write("vorbis", 1, "latin1"); vid[11] = 2; vid.writeUInt32LE(48000, 12);
put("sfx/coin.ogg", Buffer.concat([oggPage(0, vid), oggPage(96000, Buffer.alloc(10))]));
put("sfx/voice.m4a", Buffer.alloc(100));

// --- parsers
assert.strictEqual(parseAtlas(fs.readFileSync(path.join(root, "spine/sym.atlas"), "utf8"))[0].regions.length, 2, "3.x atlas regions");
var a4 = parseAtlas(fs.readFileSync(path.join(root, "spine4/fx.atlas"), "utf8"));
assert.deepStrictEqual([a4[0].w, a4[0].regions[0].w], [1024, 1000], "4.x atlas");
var w = audioInfo(wavBuf, ".wav"); assert.ok(Math.abs(w.sec - 1) < 1e-6 && w.channels === 2, "wav");
var m = audioInfo(fs.readFileSync(path.join(root, "bgm/main.mp3")), ".mp3"); assert.ok(m.frames === 2000 && m.channels === 1 && Math.abs(m.sec - 2000 * 1152 / 44100) < 0.01, "mp3 " + JSON.stringify(m));
var o = audioInfo(fs.readFileSync(path.join(root, "sfx/coin.ogg")), ".ogg"); assert.ok(o.sec === 2 && o.channels === 2, "ogg");
var wb = imageMeta(fs.readFileSync(path.join(root, "fx/glow.webp"))); assert.deepStrictEqual([wb.w, wb.h], [100, 50], "webp size");

// --- check
var doc = check(root, {});
var by = function (rule, file) { return doc.findings.find(function (f) { return f.rule === rule && f.file === file; }); };
assert.ok(by("image-metadata", "ui/frame.png") && by("image-metadata", "ui/frame.png").fixable, "png metadata");
assert.ok(by("image-metadata", "bg/loading.jpg"), "jpeg metadata");
assert.ok(by("image-metadata", "fx/glow.webp"), "webp metadata");
assert.ok(!by("image-metadata", "ui/clean.png"), "clean png not listed (iCCP kept)");
assert.strictEqual(by("texture-size", "big/huge.png").level, "high", "over 4096 is high");
var au = by("atlas-usage", "spine/sym.png");
assert.ok(au && au.numbers.used < 0.1 && au.numbers.atlas === "spine/sym.atlas", "half-empty page");
assert.ok(!by("atlas-usage", "spine4/fx.png"), "full 4.x page not listed");
assert.ok(/立體聲/.test(by("audio-size", "sfx/click.wav").detail), "short stereo wav");
assert.ok(/立體聲/.test(by("audio-size", "sfx/coin.ogg").detail), "short stereo ogg");
assert.ok(by("audio-size", "bgm/main.mp3"), "long mp3");
assert.ok(doc.unreadable.some(function (u) { return /voice\.m4a/.test(u); }), "m4a unreadable");
assert.deepStrictEqual(doc.spine, { "3.8.99": 1 }, "spine versions");
assert.strictEqual(doc.input.files.skeletons, 1, "config.json is not a skeleton");
doc.findings.forEach(function (f) { assert.ok(!path.isAbsolute(f.file) && f.file.indexOf("\\") < 0, "relative path " + f.file); });
assert.ok(JSON.stringify(doc).indexOf("AAAA") < 0, "metadata content never read out");

// --- fix
var fixed = fix(root, doc, outRoot);
assert.strictEqual(fixed.length, 3);
fixed.forEach(function (x) {
  assert.ok(x.pixelsSame && x.after < x.before, "fixed " + x.file);
  var before = fs.readFileSync(path.join(root, x.file));
  var after = fs.readFileSync(path.join(outRoot, "fixed", x.file));
  assert.strictEqual(pixelData(before), pixelData(after));
  assert.strictEqual(imageMeta(after).removable, 0, "nothing removable left in " + x.file);
});
var png2 = fs.readFileSync(path.join(outRoot, "fixed", "ui/frame.png"));
assert.ok(imageMeta(png2).meta.some(function (mm) { return mm.kind === "iCCP"; }), "iCCP kept");
var jpg2 = fs.readFileSync(path.join(outRoot, "fixed", "bg/loading.jpg"));
assert.ok(imageMeta(jpg2).meta.some(function (mm) { return mm.kind === "APP0"; }), "JFIF kept");
var web2 = fs.readFileSync(path.join(outRoot, "fixed", "fx/glow.webp"));
assert.strictEqual(web2.readUInt32LE(4), web2.length - 8, "riff size");
assert.strictEqual(web2[20] & 0x04, 0, "vp8x xmp flag cleared");
assert.strictEqual(strip(fs.readFileSync(path.join(root, "ui/clean.png"))).removed, 0, "clean untouched");
assert.ok(fs.readFileSync(path.join(root, "ui/frame.png")).length > png2.length, "source not modified");

// --- CLI
var log = console.log; var lines = []; console.log = function (s) { lines.push(String(s)); };
var code = main(["fix", root, "--out", outRoot]);
console.log = log;
assert.strictEqual(code, 0);
var fj = lines.find(function (l) { return /^findings: /.test(l); }).slice(10);
var out = JSON.parse(fs.readFileSync(fj, "utf8"));
assert.ok(out.fixed.length === 3 && fs.existsSync(path.join(path.dirname(fj), "report.html")), "cli outputs");
assert.ok(fs.readFileSync(path.join(path.dirname(fj), "report.html"), "utf8").indexOf(root) < 0, "report has no absolute input path");
assert.strictEqual(main(["check", root, "--out", path.join(root, "x")]), 2, "refuses output inside input");

fs.rmSync(root, { recursive: true, force: true });
fs.rmSync(outRoot, { recursive: true, force: true });
console.log("smoke ok");
