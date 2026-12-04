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
var { audioInfo, stereoSame } = require("../lib/audio");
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
// Same header, a tone on the left only: the channels differ.
var panBuf = Buffer.from(wavBuf); for (var pi = 44; pi + 4 <= panBuf.length; pi += 4) panBuf.writeInt16LE(Math.round(8000 * Math.sin(pi / 40)), pi);
put("sfx/pan.wav", panBuf);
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
assert.strictEqual(stereoSame(wavBuf, ".wav"), true, "wav with equal channels");
assert.strictEqual(stereoSame(panBuf, ".wav"), false, "wav with a tone on one side");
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
var sfx = doc.findings.find(function (f) { return f.rule === "audio-size" && f.numbers.files; });
assert.ok(sfx && sfx.numbers.sameChannels && sfx.where.files.indexOf("sfx/click.wav") >= 0, "stereo files with equal channels in one row");
assert.ok(sfx.where.files.indexOf("sfx/pan.wav") < 0 && sfx.where.files.indexOf("sfx/coin.ogg") < 0, "different channels, or a format that cannot be compared, not listed");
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

// --- v0.2: PNG alpha decode (all five filters), atlas transparent margins, fill-layers
var { decodeAlpha } = require("../lib/png");
var root2 = fs.mkdtempSync(path.join(os.tmpdir(), "art-preflight-v2-"));
var put2 = function (rel, buf) { var f = path.join(root2, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, buf); };
var pngRGBA = function (w, h, alphaAt, colorAt) {
  var ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  var stride = w * 4, rows = [], prev = Buffer.alloc(stride);
  for (var y = 0; y < h; y++) {
    var line = Buffer.alloc(stride);
    for (var x = 0; x < w; x++) { var cc = colorAt ? colorAt(x, y) : [(x * 7 + y) & 255, y & 255, 90]; line[x * 4] = cc[0]; line[x * 4 + 1] = cc[1]; line[x * 4 + 2] = cc[2]; line[x * 4 + 3] = alphaAt(x, y); }
    var ft = y % 5, out = Buffer.alloc(stride + 1); out[0] = ft;
    for (var i = 0; i < stride; i++) {
      var a = i >= 4 ? line[i - 4] : 0, b = prev[i], c = i >= 4 ? prev[i - 4] : 0, pr;
      if (ft === 0) pr = 0; else if (ft === 1) pr = a; else if (ft === 2) pr = b; else if (ft === 3) pr = (a + b) >> 1;
      else { var pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[1 + i] = (line[i] - pr) & 255;
    }
    rows.push(out); prev = line;
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
};
// Left 128x128 region: only a 32x32 square in the middle is drawn. Right region: fully opaque.
var alphaAt = function (x, y) { return x >= 128 || (x >= 48 && x < 80 && y >= 48 && y < 80) ? 255 : 0; };
var pagePng = pngRGBA(256, 128, alphaAt);
var dec = decodeAlpha(pagePng);
assert.ok(dec && dec.w === 256 && dec.h === 128, "png decode size");
for (var yy = 0; yy < 128; yy += 7) for (var xx = 0; xx < 256; xx += 5) assert.strictEqual(dec.alpha[yy * 256 + xx], alphaAt(xx, yy), "alpha " + xx + "," + yy);
put2("fx/trim.png", pagePng);
put2("fx/trim.atlas", "\ntrim.png\nsize: 256,128\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\nsparse\n  rotate: false\n  xy: 0, 0\n  size: 128, 128\n  orig: 128, 128\n  offset: 0, 0\n  index: -1\nsolid\n  rotate: false\n  xy: 128, 0\n  size: 128, 128\n  orig: 128, 128\n  offset: 0, 0\n  index: -1\n");

// Skeleton with known areas on a 100x100 design: s1 on a bone scaled 2 (50x50 -> 1 layer); s2 on a
// noScale child (0.25); s3 additive 100x100 fading to alpha 0 over 1 s (1 layer while visible);
// s4 a mesh triangle switched on at 0.45 s (0.5); s5 a 1000x1000 region capped at 1 layer.
put2("spine/fx.json", JSON.stringify({
  skeleton: { hash: "t", spine: "3.8.99" },
  bones: [{ name: "root" }, { name: "big", parent: "root", scaleX: 2, scaleY: 2 }, { name: "ns", parent: "big", transform: "noScale" }],
  slots: [{ name: "s1", bone: "big", attachment: "a" }, { name: "s2", bone: "ns", attachment: "a" }, { name: "s3", bone: "root", attachment: "g", blend: "additive" }, { name: "s4", bone: "root" }, { name: "s5", bone: "root", attachment: "huge" }],
  skins: [{ name: "default", attachments: {
    s1: { a: { width: 50, height: 50 } }, s2: { a: { width: 50, height: 50 } }, s3: { g: { width: 100, height: 100 } },
    s4: { m: { type: "mesh", uvs: [0, 0, 1, 0, 0, 1], vertices: [0, 0, 100, 0, 0, 100], triangles: [0, 1, 2], hull: 3 } },
    s5: { huge: { width: 1000, height: 1000 } }
  } }],
  animations: { a: {
    bones: { big: { rotate: [{ angle: 0 }, { time: 1, angle: 90 }] } },
    slots: { s3: { color: [{ color: "ffffffff" }, { time: 1, color: "ffffff00" }] }, s4: { attachment: [{ time: 0.45, name: "m" }] } }
  } }
}));
var T2 = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "protocol", "thresholds.json"), "utf8")); T2.atlasUsage.trimMinMb = 0;
var doc2 = check(root2, { design: { w: 100, h: 100, source: "test" }, thresholds: T2 });
var trim = doc2.findings.find(function (f) { return f.rule === "atlas-usage" && f.file === "fx/trim.png"; });
assert.ok(trim && trim.numbers.regions.length === 1 && trim.numbers.regions[0].name === "sparse" && trim.numbers.regions[0].cw === 32, "trim finding " + JSON.stringify(trim && trim.numbers));
var fl = doc2.findings.find(function (f) { return f.rule === "fill-layers"; });
assert.ok(fl && fl.estimate, "fill-layers finding");
assert.strictEqual(fl.numbers.setupLayers, 3.25, "setup layers");
assert.strictEqual(fl.numbers.peakLayers, 3.75, "peak layers");
assert.strictEqual(fl.numbers.anim, "a");
assert.ok(Math.abs(fl.numbers.t - 0.5) < 1e-6, "peak time");
assert.strictEqual(fl.level, "high");
assert.strictEqual(fl.numbers.glowLayers, 1, "additive layers");
// The stack: 3.75 screen-sized pictures at the peak, over the 3 line for a while; s5 is bigger than
// the screen, so with it off the worst moment is 2.75, under the line.
var st = fl.numbers.stack;
assert.ok(st && st.sheets === 3.8 && st.seen === 3.8 && st.hidden === 0 && st.high === 3 && st.anim === "a", "fill-layers stack " + JSON.stringify(st));
assert.ok(st.overSec > 0 && st.afterBig === 2.8 && st.need === 0, "over the line, s5 off " + JSON.stringify(st));
doc2.findings.filter(function (f) { return f.rule === "alpha-hidden" && f.file === fl.file; }).forEach(function (f) { assert.deepStrictEqual(f.numbers.stack, fl.numbers.stack, "one stack per skeleton"); });
var none = check(root2, {});
assert.ok(!none.findings.some(function (f) { return f.rule === "fill-layers"; }) && none.summary.some(function (s) { return /--design/.test(s); }), "no design, no guess");
fs.rmSync(root2, { recursive: true, force: true });

// --- v0.3: setup-pose-hidden, alpha-hidden, static-slots, batch-breaks, locale-duplicates,
// soft-downscale, identical skeletons listed once.
var root3 = fs.mkdtempSync(path.join(os.tmpdir(), "art-preflight-v3-"));
var put3 = function (rel, buf) { var f = path.join(root3, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, buf); };
var reg = function (n) { return { width: 300, height: 300, path: n }; };
var skel = {
  skeleton: { hash: "u", spine: "3.7.94" },
  bones: [{ name: "root" }, { name: "mover", parent: "root" }],
  // st1..st3 never change; flash is shown in setup but every animation hides it at 0 s;
  // fade sits at alpha 0 for 1 s with its attachment kept; p1..p6 alternate pages and blends.
  slots: [{ name: "st1", bone: "root", attachment: "r1" }, { name: "st2", bone: "root", attachment: "r2" }, { name: "st3", bone: "root", attachment: "r3" },
    { name: "flash", bone: "mover", attachment: "r1" }, { name: "fade", bone: "mover", attachment: "r2" }].concat([1, 2, 3, 4, 5, 6].map(function (i) { return { name: "p" + i, bone: "mover", attachment: "q" + i, blend: i % 3 === 0 ? "additive" : "normal" }; })),
  skins: { default: (function () {
    var s = { st1: { r1: reg("r1") }, st2: { r2: reg("r2") }, st3: { r3: reg("r3") }, flash: { r1: reg("r1") }, fade: { r2: reg("r2") } };
    [1, 2, 3, 4, 5, 6].forEach(function (i) { s["p" + i] = {}; s["p" + i]["q" + i] = reg(i % 2 ? "r1" : "pg2"); });
    return s;
  })() },
  animations: {
    play: { bones: { mover: { translate: [{ x: 0 }, { time: 1, x: 10 }] } }, slots: { flash: { attachment: [{ time: 0, name: null }] }, fade: { color: [{ color: "ffffff00" }, { time: 1, color: "ffffff00" }] } } },
    idle: { bones: { mover: { rotate: [{ angle: 0 }, { time: 0.5, angle: 10 }] } }, slots: { flash: { color: [{ color: "ffffff00" }] } } }
  }
};
put3("spine/fx.json", JSON.stringify(skel));
put3("spine/fx.atlas", "\nfx.png\nsize: 1024,1024\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\nr1\n  rotate: false\n  xy: 0, 0\n  size: 300, 300\n  orig: 300, 300\n  offset: 0, 0\n  index: -1\nr2\n  rotate: false\n  xy: 300, 0\n  size: 300, 300\n  orig: 300, 300\n  offset: 0, 0\n  index: -1\nr3\n  rotate: false\n  xy: 600, 0\n  size: 300, 300\n  orig: 300, 300\n  offset: 0, 0\n  index: -1\n\nfx2.png\nsize: 512,512\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\npg2\n  rotate: false\n  xy: 0, 0\n  size: 300, 300\n  orig: 300, 300\n  offset: 0, 0\n  index: -1\n");
put3("spine/fx.png", png(1024, 1024));
// Layers switched on by the animation itself (nothing in the setup pose): sky, far and hill are
// keyed once and never change, the hill bone holds one offset; cloud moves.
put3("spine/bg.json", JSON.stringify({
  skeleton: { hash: "bg", spine: "3.8.99" },
  bones: [{ name: "root" }, { name: "hillB", parent: "root" }, { name: "cloudB", parent: "root" }],
  slots: [{ name: "sky", bone: "root" }, { name: "far", bone: "root" }, { name: "hill", bone: "hillB" }, { name: "cloud", bone: "cloudB" }],
  skins: { default: { sky: { r1: reg("r1") }, far: { r2: reg("r2") }, hill: { r3: reg("r3") }, cloud: { r1: reg("r1") } } },
  animations: { loop: {
    slots: { sky: { attachment: [{ time: 0, name: "r1" }] }, far: { attachment: [{ time: 0, name: "r2" }], color: [{ color: "ffffffff" }, { time: 2, color: "ffffffff" }] },
      hill: { attachment: [{ time: 0, name: "r3" }] }, cloud: { attachment: [{ time: 0, name: "r1" }] } },
    bones: { hillB: { translate: [{ x: 5, y: 0 }, { time: 2, x: 5, y: 0 }] }, cloudB: { translate: [{ x: 0 }, { time: 2, x: 50 }] } }
  } }
}));
put3("spine/fx2.png", png(512, 512));
// The same skeleton in two language folders: listed once, with the copy.
var skel2 = JSON.parse(JSON.stringify(skel)); skel2.skeleton.hash = "v";
put3("lang/ENU/fx.json", JSON.stringify(skel2));
put3("lang/CHT/fx.json", JSON.stringify(skel2));
// A third language with different content, and a copy outside the language folders.
var skel3 = JSON.parse(JSON.stringify(skel2)); skel3.skeleton.hash = "w"; skel3.animations.play.bones.mover.translate[1].time = 2;
put3("lang/JPN/fx.json", JSON.stringify(skel3));
put3("zcopy/fx.json", JSON.stringify(skel2));
// Same image in three language folders, one that differs.
var bigX = pngRGBA(400, 300, function () { return 255; });
var padded = bigX;
put3("lang/ENU/ui/panel.png", padded); put3("lang/CHT/ui/panel.png", padded); put3("lang/ESP/ui/panel.png", padded);
// Asset folders that only look like codes are not languages; known codes are, even without a lang parent.
put3("ui/icon.png", padded); put3("fx/icon.png", padded); put3("bg/x.png", padded); put3("id/x.png", padded);
put3("text/en/t.png", padded); put3("text/ja/t.png", padded);
put3("lang/THB/ui/panel.png",pngRGBA(400, 300, function (x) { return x & 255; }));
// A smooth gradient scales down cleanly; noise does not.
var smooth = pngRGBA(600, 600, function () { return 255; }, function (x, y) { return [x * 255 / 600 | 0, y * 255 / 600 | 0, 128]; });
put3("fx/glow.png", smooth);
var noisy = (function () { var seed = 1; return pngRGBA(600, 600, function () { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed & 255; }); })();
put3("fx/noise.png", noisy);
var T3 = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "protocol", "thresholds.json"), "utf8"));
T3.localeDuplicates.minMb = 0; T3.batchBreaks.list = 6;
var doc3 = check(root3, { design: { w: 600, h: 600, source: "test" }, thresholds: T3 });
var rule3 = function (r, file) { return doc3.findings.filter(function (f) { return f.rule === r && (!file || f.file === file); }); };
var sp = rule3("setup-pose-hidden", "spine/fx.json")[0];
assert.ok(sp && sp.numbers.slots.length === 1 && sp.numbers.slots[0].slot === "flash", "setup-pose-hidden " + JSON.stringify(sp && sp.numbers));
var ah = rule3("alpha-hidden", "spine/fx.json")[0];
assert.ok(ah && ah.numbers.slots.some(function (s) { return s.slot === "fade" && s.anim === "play" && s.sec >= 1; }), "alpha-hidden " + JSON.stringify(ah && ah.numbers));
var st = rule3("static-slots", "spine/fx.json")[0];
assert.deepStrictEqual(st && st.numbers.slots.map(function (x) { return x.slot; }).sort(), ["st1", "st2", "st3"], "static-slots");
var stbg = rule3("static-slots", "spine/bg.json")[0];
assert.deepStrictEqual(stbg && stbg.numbers.slots.map(function (x) { return x.slot; }).sort(), ["far", "hill", "sky"], "static-slots keyed by the animation " + JSON.stringify(stbg && stbg.numbers));
var bb = rule3("batch-breaks", "spine/fx.json")[0];
assert.ok(bb && bb.numbers.draws >= 6 && bb.numbers.pageSwitches + bb.numbers.blendSwitches >= 5, "batch-breaks " + JSON.stringify(bb && bb.numbers));
var once = rule3("static-slots").filter(function (f) { return /lang\//.test(f.file); });
assert.strictEqual(once.length, 1, "identical skeletons listed once");
assert.ok(once[0].template === "lang/*/fx.json" && once[0].variants.join() === "CHT,ENU,JPN" && once[0].contents.length === 2, "languages merged with their identical copies " + JSON.stringify({ v: once[0].variants, c: once[0].contents }));
var sameContent = once[0].contents.find(function (c) { return c.locales.join() === "CHT,ENU"; });
assert.ok(sameContent && sameContent.files.indexOf("zcopy/fx.json") >= 0 && once[0].numbers.sameAs.join() === "zcopy/fx.json", "copy outside the languages kept with its content");
var ld3 = rule3("locale-duplicates", "lang/*/ui")[0];
assert.ok(!rule3("locale-duplicates").some(function (f) { return f.file === "*"; }), "ui/fx/bg/id are not languages");
var ld4 = rule3("locale-duplicates", "text/*")[0];
assert.ok(ld4 && ld4.numbers.locales.join() === "en,ja", "known codes without a lang parent");
assert.ok(ld3 &&ld3.numbers.locales.join() === "CHT,ENU,ESP", "locale-duplicates " + JSON.stringify(ld3 && ld3.numbers));
assert.ok(ld3.numbers.files[0].locales.join() === "CHT,ENU,ESP" && ld3.numbers.files[0].distinct.join() === "THB", "same and different languages listed per image " + JSON.stringify(ld3.numbers.files));
assert.ok(rule3("soft-downscale", "fx/glow.png").length === 1, "smooth image can halve");
assert.ok(rule3("soft-downscale", "fx/noise.png").length === 0, "noise cannot");
var fast3 = check(root3, { design: { w: 600, h: 600, source: "test" }, thresholds: T3, fast: true });
assert.ok(!fast3.findings.some(function (f) { return f.rule === "soft-downscale"; }), "--fast skips soft-downscale");

// --- Evidence fields and apply.
doc3.findings.forEach(function (f) { assert.ok(f.id && /^P[0-3]$/.test(f.priority) && f.outcome && f.outcome.text && Array.isArray(f.risks) && Array.isArray(f.actions), "structured fields on " + f.rule); });
assert.strictEqual(by("texture-size", "big/huge.png").priority, "P0", "over 4096 is P0");
assert.strictEqual(new Set(doc3.findings.map(function (f) { return f.id; })).size, doc3.findings.length, "ids unique");
// flash is hidden by an attachment key in "play" and by alpha in "idle". idle never shows it (alpha 0
// the whole time), so nothing needs keying on there: only animations that show it later do.
assert.ok(sp.numbers.slots[0].hiddenBy === "mixed" && sp.numbers.slots[0].alphaAnims.length === 0, "hiddenBy " + JSON.stringify(sp.numbers.slots[0]));
var { apply } = require("../lib/apply");
// Curved fades are not followed exactly, so a span that starts in one is marked and left alone.
var { lowIntervals } = require("../lib/spine");
var li1 = lowIntervals({ base: 1, keys: [{ t: 0, a: 1, bezier: true }, { t: 1, a: 0 }, { t: 2, a: 0 }] }, 2, 0.01);
assert.ok(li1.length === 1 && li1[0].curved && li1[0].e === Infinity, "curved fade marked " + JSON.stringify(li1));
var li2 = lowIntervals({ base: 1, keys: [{ t: 0, a: 1 }, { t: 1, a: 0, bezier: true }, { t: 2, a: 0 }, { t: 3, a: 1 }] }, 3, 0.01);
assert.ok(li2.length === 1 && !li2[0].curved && Math.abs(li2[0].s - 1) < 0.01 && li2[0].e > 2, "bezier between equal values is fine " + JSON.stringify(li2));
// Same skeleton's findings are linked; only lossless actions run unattended.
assert.ok(ah.related && ah.related.indexOf(sp.id) >= 0, "related on the same skeleton");
assert.ok(doc3.findings.every(function (f) { return (f.actions || []).every(function (x) { return x.unattended === (!!x.auto && x.safety === "lossless"); }); }), "unattended only lossless");
assert.ok(ah.numbers.slots.some(function (x) { return x.slot === "fade" && x.whole; }), "fade hidden for the whole animation");
var outA = fs.mkdtempSync(path.join(os.tmpdir(), "art-preflight-apply-"));
var resA = apply(root3, doc3, [sp.id, ah.id], outA, { thresholds: T3 });
var okA = resA.filter(function (r) { return r.ok && r.file === "spine/fx.json"; })[0];
assert.ok(okA, "apply wrote fx.json " + JSON.stringify(resA));
var fx2 = JSON.parse(fs.readFileSync(path.join(outA, "fixed", "spine", "fx.json"), "utf8"));
assert.ok(!fx2.slots.find(function (s) { return s.name === "flash"; }).attachment, "setup attachment off");
// idle keeps flash at alpha 0 the whole time, so alpha-hidden keys it off at 0 s; either way idle
// now sets it at 0 s instead of relying on the setup pose.
assert.ok(fx2.animations.idle.slots.flash.attachment && (fx2.animations.idle.slots.flash.attachment[0].time || 0) === 0, "idle keys flash at 0 s");
assert.strictEqual(fx2.animations.play.slots.fade.attachment[0].name, null, "fade keyed off while alpha is 0");
var docA = check(path.join(outA, "fixed"), { design: { w: 600, h: 600, source: "test" }, thresholds: T3 });
assert.ok(!docA.findings.some(function (f) { return f.file === "spine/fx.json" && (f.rule === "alpha-hidden" || f.rule === "setup-pose-hidden"); }), "fixed skeleton no longer listed");
// A change that would alter the picture is refused: key a visible slot off by hand and check.
var bad = JSON.parse(JSON.stringify(doc3));
bad.findings = [{ id: "x1", rule: "alpha-hidden", file: "spine/fx.json", actions: [{ action: "spine-attachment-off-while-hidden", auto: true, params: { items: [{ slot: "p1", anim: "play" }] } }] }];
var resB = apply(root3, bad, ["x1"], fs.mkdtempSync(path.join(os.tmpdir(), "art-preflight-apply-")), { thresholds: T3 });
assert.ok(resB.every(function (r) { return !r.ok; }), "nothing written for a visible slot");
fs.rmSync(outA, { recursive: true, force: true });
// Merged languages: every copy is edited with its own content's items.
var ahL = doc3.findings.find(function (f) { return f.rule === "alpha-hidden" && f.template === "lang/*/fx.json"; });
var outL = fs.mkdtempSync(path.join(os.tmpdir(), "art-preflight-apply-"));
var resL = apply(root3, doc3, [ahL.id], outL, { thresholds: T3 });
["lang/CHT/fx.json", "lang/ENU/fx.json", "lang/JPN/fx.json", "zcopy/fx.json"].forEach(function (f) {
  assert.ok(resL.some(function (r) { return r.ok && r.file === f; }), "apply wrote " + f + " " + JSON.stringify(resL.map(function (r) { return [r.file, r.ok, r.reason]; })));
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(outL, "fixed", f), "utf8")).animations.play.slots.fade.attachment[0].name, null, "fade keyed off in " + f);
});
fs.rmSync(outL, { recursive: true, force: true });
// Static layers: only their overlap is saved by merging. sky, far and hill are 300x300 at the
// origin (hill 5 to the side), so about 2 x 300 x 295 overlaps.
assert.ok(Math.abs(stbg.numbers.overlapPx - 2 * 300 * 295) / (2 * 300 * 295) < 0.03, "static overlap " + stbg.numbers.overlapPx);
// The report: pictures are the input's own files copied to images/, every one it points to exists.
(function () {
  var { html, copyImages } = require("../lib/report");
  var outR = fs.mkdtempSync(path.join(os.tmpdir(), "art-preflight-report-"));
  var page = html(doc3, { images: copyImages(root3, doc3, outR) });
  assert.ok(!/slot-page-perf/.test(page) && !/data-role/.test(page), "report has no other tool and no role views");
  // The stack first on fill and hidden cards; the mechanism folded away; no frame rate, no device hedge.
  if (doc3.findings.some(function (f) { return (f.rule === "fill-layers" || f.rule === "alpha-hidden") && f.numbers.stack; })) assert.ok(/class="hit"/.test(page) && /class="stack"/.test(page) && /原理、怎麼算/.test(page) && /最多疊幾張/.test(page), "stack headline, bar, folded mechanism, stack column");
  assert.ok(!/實機/.test(page) && !/基準手機/.test(page), "no device hedge, no reference phone");
  var urls = (page.match(/url\(&quot;images\/[^&]+&quot;\)/g) || []).map(function (u) { return decodeURIComponent(u.slice(10, -7)); });
  assert.ok(urls.length > 0, "report shows pictures");
  urls.forEach(function (u) { assert.ok(fs.existsSync(path.join(outR, u)), "picture copied: " + u); });
  // Each picture is its own thumbnail: just the crop, long side at most 200 px, no hover copy.
  var { decodeRGBA } = require("../lib/png");
  // (These test PNGs hold only a few rows and cannot be decoded: their files are copied whole.)
  urls.forEach(function (u) { if (!/^images\/[0-9a-f]{16}\.png$/.test(u)) return assert.ok(!decodeRGBA(fs.readFileSync(path.join(outR, u))), "only an undecodable file is copied whole: " + u); var im = decodeRGBA(fs.readFileSync(path.join(outR, u))); assert.ok(im && Math.max(im.w, im.h) <= 200, "thumbnail at most 200 px: " + u); });
  assert.ok(!/class="pv" tabindex/.test(page) && !/\.pv:hover/.test(page), "card pictures do not enlarge on hover");
  // A made thumbnail is an <img> the browser loads only near the screen.
  var fake = {};
  doc3.findings.forEach(function (f) { (f.images || []).forEach(function (im) { if (im && im.file) fake[im.file + (im.crop ? "@" + [im.crop.x, im.crop.y, im.crop.w, im.crop.h].join(",") : "")] = { src: "images/t.png", cut: true }; }); });
  var lazyPage = html(doc3, { images: fake });
  assert.ok(/<img src="images\/t\.png" alt="" loading="lazy"/.test(lazyPage) && !/url\(&quot;images\/t\.png/.test(lazyPage), "thumbnails load lazily as images, not backgrounds");
  (function () {
    var { thumb, encodeRGBA } = require("../lib/thumb");
    // 400x100, left half opaque red, right half transparent: the crop of the left half comes out
    // 200x100 red; the whole picture 200x50.
    var W = 400, H = 100, px = new Uint8Array(W * H * 4);
    for (var y = 0; y < H; y += 1) for (var x = 0; x < 200; x += 1) { var i = (y * W + x) * 4; px[i] = 255; px[i + 3] = 255; }
    var src = encodeRGBA(W, H, px);
    var t = thumb(src, { x: 0, y: 0, w: 200, h: 100 }, 200), whole = thumb(src, null, 200);
    var a = decodeRGBA(t.buf), b = decodeRGBA(whole.buf);
    assert.ok(a.w === 200 && a.h === 100 && a.rgba[0] === 255 && a.rgba[3] === 255 && a.rgba[(100 * 200 - 1) * 4 + 3] === 255, "crop thumbnail keeps the crop at its size");
    assert.ok(b.w === 200 && b.h === 50 && b.rgba[3] === 255 && b.rgba[199 * 4 + 3] === 0, "whole picture scaled to a 200 px long side");
  })();
  assert.ok(doc3.findings.filter(function (f) { return f.rule === "alpha-hidden" && f.file === "spine/fx.json"; })[0].images[0].crop, "Spine card crops its texture from the atlas page");
  fs.rmSync(outR, { recursive: true, force: true });
})();
var root3Keep = root3;
// --- Engines: a plain folder keeps local/ and build/; a Cocos project skips them only at its root.
var root4 = fs.mkdtempSync(path.join(os.tmpdir(), "art-preflight-eng-"));
var put4 = function (rel, buf) { var f = path.join(root4, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, buf); };
put4("plain/local/a.png", png(64, 64)); put4("plain/build/b.png", png(64, 64)); put4("plain/temp/c.png", png(64, 64));
put4("plain/spine/fx.json", JSON.stringify(skel)); put4("plain/spine/fx.atlas", fs.readFileSync(path.join(root3Keep, "spine/fx.atlas")));
var d4 = check(path.join(root4, "plain"), {});
assert.strictEqual(d4.input.kind, "spine-export", "plain folder is not an engine project");
assert.strictEqual(d4.input.files.images, 3, "plain folder keeps local/, build/, temp/");
assert.ok(d4.design === null && d4.summary.some(function (x) { return /沒有認出引擎專案/.test(x); }), "no design without --design");
var d4d = check(path.join(root4, "plain"), { design: { w: 600, h: 600, source: "--design" }, thresholds: T3 });
["fill-layers", "setup-pose-hidden", "alpha-hidden", "static-slots", "batch-breaks"].forEach(function (r) {
  assert.ok(d4d.findings.some(function (f) { return f.rule === r; }), r + " runs on a plain folder with --design");
});
// Captures: the cards that turn slots off carry their samples (numbers.sweep), each sample's
// slots by index; the report shows before | after when doc.captures has the card.
(function () {
  var cap = require("../lib/capture");
  var sw = d4d.findings.filter(function (f) { return f.numbers && f.numbers.sweep; });
  assert.ok(sw.length && sw.every(function (f) { return f.rule === "fill-layers" || f.rule === "alpha-hidden"; }), "sweep only on fill-layers and alpha-hidden");
  sw.forEach(function (f) {
    var s = f.numbers.sweep;
    assert.ok(s.frames.some(function (x) { return Math.abs(x.t - s.at) < 1e-9; }), "the card's moment is one of the samples");
    assert.ok(s.frames.every(function (x) { return x.off.every(function (k) { return s.slots[k] != null; }) && x.after <= x.sheets; }), "slots by index, after never above before");
  });
  assert.deepStrictEqual(cap.pick(d4d, { all: true }).map(function (f) { return f.id; }), sw.map(function (f) { return f.id; }), "pick --all takes every card with a sweep");
  var f0 = sw[0];
  d4d.captures = { label: "prefab 單獨播放／網頁版", engine: "Cocos Creator 3.8.2 網頁版", cards: {}, skipped: [] };
  d4d.captures.cards[f0.id] = { before: "captures/a-before.jpg", after: "captures/a-after.jpg", video: "captures/a.webm", sheets: 4.2, sheetsAfter: 1.1, diffPx: 0, diffShare: 0, frames: 5, zeroFrames: 5, maxDiffShare: 0, drawsBefore: 4, drawsAfter: 1, anim: "a", t: 0.5, prefab: "x.prefab", valid: true };
  var html = require("../lib/report").html, page = html(d4d, { images: {} });
  assert.ok(/class="ba"/.test(page) && /畫面差異 0 像素（播放的 5 格都是 0）/.test(page) && /captures\/a\.webm/.test(page), "report shows before | after with the diff");
  assert.ok(/<video src="captures\/a\.webm"[^>]*preload="none"/.test(page) && /rootMargin/.test(page), "card videos load nothing until they come near the screen");
  d4d.captures.cards[f0.id].valid = false;
  assert.ok(/差異不算/.test(html(d4d, { images: {} })), "an unstable capture does not claim a diff");
  delete d4d.captures;
})();
put4("game/project.json", "{}");
put4("game/assets/scene/main.fire", JSON.stringify([{ __type__: "cc.Canvas", _designResolution: { __type__: "cc.Size", width: 1280, height: 720 } }]));
put4("game/assets/local/d.png", png(64, 64)); put4("game/assets/e.png", png(64, 64));
put4("game/library/x.png", png(64, 64)); put4("game/local/y.png", png(64, 64)); put4("game/build/z.png", png(64, 64));
var d5 = check(path.join(root4, "game"), {});
assert.strictEqual(d5.input.kind, "cocos-2x", "Cocos 2.x detected");
assert.strictEqual(d5.input.files.images, 2, "Cocos root folders skipped, assets/local kept");
assert.ok(d5.design && d5.design.w === 1280 && d5.design.h === 720, "design from Canvas");
(function () { var st2 = require("../lib/engines").detect(path.join(root4, "game")).stage(); assert.ok(!st2.unsupported && /window.sp/.test(st2.ready), "Cocos 2.x has a capture stage (2.x engine globals)"); })();
// A 2.x project that turns off drawing alpha-0 attachments: one full-screen piece at alpha 0 and
// one at about 0.02. Under the call only the 0.02 one is drawn; a skeleton kept in an animation
// cache mode still draws both. A comment or the function's own definition is not a call.
(function () {
  put4("gz/project.json", "{}");
  put4("gz/assets/main.fire", JSON.stringify([{ __type__: "cc.Canvas", _designResolution: { __type__: "cc.Size", width: 600, height: 600 } }]));
  var sk = { skeleton: { spine: "3.8.99" }, bones: [{ name: "root" }],
    slots: [{ name: "a", bone: "root", attachment: "a", color: "ffffff00" }, { name: "b", bone: "root", attachment: "b", color: "ffffff05" }],
    skins: { default: { a: { a: { width: 600, height: 600 } }, b: { b: { width: 600, height: 600 } } } },
    animations: { idle: { slots: { a: { color: [{ time: 0, color: "ffffff00" }, { time: 1, color: "ffffff00" }] } } } } };
  put4("gz/assets/fx/z.json", JSON.stringify(sk)); put4("gz/assets/fx/z.json.meta", JSON.stringify({ uuid: "u-z" }));
  put4("gz/assets/fx/c.json", JSON.stringify(Object.assign({}, sk, { bones: [{ name: "root", x: 1 }] }))); put4("gz/assets/fx/c.json.meta", JSON.stringify({ uuid: "u-c" }));
  put4("gz/assets/p/fx.prefab", JSON.stringify([
    { __type__: "cc.Prefab" },
    { __type__: "cc.Node", _name: "z", _parent: null, _components: [{ __id__: 2 }] },
    { __type__: "sp.Skeleton", node: { __id__: 1 }, _N$skeletonData: { __uuid__: "u-z" }, _cacheMode: 0 },
    { __type__: "cc.Node", _name: "c", _parent: null, _components: [{ __id__: 4 }] },
    { __type__: "sp.Skeleton", node: { __id__: 3 }, _N$skeletonData: { __uuid__: "u-c" }, _cacheMode: 1, _N$_defaultCacheMode: 1 }
  ]));
  put4("gz/assets/lib/skip.ts", "/**\n * Call enableSpineTransparentSlotSkip() once at the top of a game script.\n */\nexport function enableSpineTransparentSlotSkip(): void {\n  // enableSpineTransparentSlotSkip();\n}\n");
  var Tz = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "protocol", "thresholds.json"), "utf8"));
  var eng = require("../lib/engines").detect(path.join(root4, "gz"));
  assert.strictEqual(eng.zeroAlphaSkip(Tz.runtime.zeroAlphaSkipCalls), null, "a comment or the definition is not a call");
  var dNo = check(path.join(root4, "gz"), {});
  put4("gz/assets/game/enable.ts", "import { enableSpineTransparentSlotSkip } from \"../lib/skip\";\n\nenableSpineTransparentSlotSkip();\n");
  assert.deepStrictEqual(eng.zeroAlphaSkip(Tz.runtime.zeroAlphaSkipCalls), { call: "enableSpineTransparentSlotSkip", file: "assets/game/enable.ts" }, "the call is found");
  assert.strictEqual(eng.zeroAlphaSkip([{ engine: "cocos-3x", call: "enableSpineTransparentSlotSkip" }]), null, "a call listed for another engine does not count");
  var dz = check(path.join(root4, "gz"), {});
  var ahOf = function (d, f) { return d.findings.filter(function (x) { return x.rule === "alpha-hidden" && x.file === f; })[0]; };
  assert.ok(!dNo.runtime.zeroAlphaSkipped && Math.abs(ahOf(dNo, "assets/fx/z.json").numbers.peakLayers - 2) < 0.01, "without the call both pieces count");
  assert.ok(dz.runtime.zeroAlphaSkipped && dz.runtime.zeroAlphaSkipped.cachedSkeletons === 1 && dz.summary.some(function (s) { return /enableSpineTransparentSlotSkip/.test(s); }), "the call is named in runtime and the summary");
  var z = ahOf(dz, "assets/fx/z.json"), c = ahOf(dz, "assets/fx/c.json");
  assert.ok(z && Math.abs(z.numbers.peakLayers - 1) < 0.01 && z.numbers.zeroAlpha === "skipped" && z.numbers.slots.every(function (s) { return s.slot === "b"; }), "under the call only the piece above 0 counts");
  assert.ok(c && Math.abs(c.numbers.peakLayers - 2) < 0.01 && c.numbers.zeroAlpha.cached[0] === "assets/p/fx.prefab", "a cached skeleton still counts alpha 0");
  assert.ok(z.visual === "changes" && z.priorityBefore, "nothing to key off as it is: the fix changes the look and goes a level down");
  assert.ok(/還看得到一點/.test(require("../lib/catalog").RULES["alpha-hidden"].fix(z)), "a faint piece is not called a pass through 0");
  var page = require("../lib/report").html(dz, { images: {} });
  assert.ok(/已經不畫 alpha 剛好 0/.test(page) && /assets\/game\/enable\.ts/.test(page), "the report says which alpha-0 pieces are left out and where");
  var { minusSpans } = require("../lib/spinerules");
  assert.deepStrictEqual(minusSpans([{ s: 0, e: Infinity, curved: false }], [{ s: 1, e: 2 }], 5), [{ s: 0, e: 1, curved: false }, { s: 2, e: Infinity, curved: false }], "spans minus spans");
})();
// heavy-skeleton: 210 region pieces on one bone (one at alpha 0) passes the high piece count;
// 50 do not; a skeleton every use keeps in an animation cache mode is not listed.
(function () {
  var { spineRules } = require("../lib/spinerules");
  var Th = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "protocol", "thresholds.json"), "utf8"));
  var make = function (n) {
    var slots = [], skin = {};
    for (var i = 0; i < n; i += 1) { slots.push({ name: "s" + i, bone: "root", attachment: "a" }); skin["s" + i] = { a: { width: 10, height: 10 } }; }
    slots[0].color = "ffffff00";
    return { skeleton: { spine: "3.8.99" }, bones: [{ name: "root" }], slots: slots, skins: { default: skin }, animations: { idle: {} } };
  };
  var heavyOf = function (j, extra) { return spineRules(Object.assign({ rel: "h.json", json: j, design: null, T: Th, atlases: [], dims: {} }, extra || {})).filter(function (x) { return x.rule === "heavy-skeleton"; })[0]; };
  var h = heavyOf(make(210));
  assert.ok(h && h.level === "high" && h.numbers.pieces === 210 && h.numbers.invisible === 1 && h.numbers.links === 840 && h.numbers.bones === 1 && h.outcome.kind === "cpu", "heavy-skeleton counts pieces, invisible ones and vertices: " + JSON.stringify(h && h.numbers));
  assert.ok(!heavyOf(make(50)), "a light skeleton is not listed");
  assert.ok(!heavyOf(make(210), { placement: { scale: 1, sx: 1, sy: 1, clip: null, allCached: true } }), "every use cached: not listed");
  assert.ok(/片數達 100/.test(require("../lib/catalog").RULES["heavy-skeleton"].judge(Th)) && /看不到的 1 片/.test(require("../lib/catalog").RULES["heavy-skeleton"].fix(h)), "rule text from the thresholds and the card's numbers");
})();
var d6 = check(path.join(root4, "game", "assets", "local"), {});
assert.ok(d6.input.kind === "cocos-2x" && d6.design && d6.design.w === 1280, "subfolder finds its project");
// Cocos 3.x placement: a 100x100 mask at scale 2 with the skeleton 50 to its right. In skeleton
// units the mask is x -100..0, y -50..50; a 100x100 piece at the origin keeps its left half,
// 5000 units, times the scale on screen (4) = 20000 px.
(function () {
  put4("g3/settings/v2/packages/project.json", JSON.stringify({ general: { designResolution: { width: 600, height: 600 } } }));
  var sk = { skeleton: { spine: "3.8.99" }, bones: [{ name: "root" }], slots: [{ name: "a", bone: "root", attachment: "a" }], skins: { default: { a: { a: { width: 100, height: 100 } } } }, animations: { idle: {} } };
  put4("g3/assets/fx/m.json", JSON.stringify(sk)); put4("g3/assets/fx/m.json.meta", JSON.stringify({ uuid: "u-m" }));
  put4("g3/assets/fx/free.json", JSON.stringify(Object.assign({}, sk, { skins: { default: { a: { a: { width: 90, height: 90 } } } } }))); put4("g3/assets/fx/free.json.meta", JSON.stringify({ uuid: "u-free" }));
  var V = function (x, y) { return { __type__: "cc.Vec3", x: x, y: y, z: 1 }; };
  put4("g3/assets/p/view.prefab", JSON.stringify([
    { __type__: "cc.Prefab" },
    { __type__: "cc.Node", _name: "root", _parent: null, _lpos: V(0, 0), _lscale: V(1, 1), _components: [] },
    { __type__: "cc.Node", _name: "Mask", _parent: { __id__: 1 }, _lpos: V(30, 0), _lscale: V(2, 2), _components: [{ __id__: 4 }, { __id__: 5 }] },
    { __type__: "cc.Node", _name: "fx", _parent: { __id__: 2 }, _lpos: V(50, 0), _lscale: V(1, 1), _components: [{ __id__: 6 }] },
    { __type__: "cc.UITransform", node: { __id__: 2 }, _contentSize: { width: 100, height: 100 } },
    { __type__: "cc.Mask", node: { __id__: 2 }, _enabled: true, _type: 0, _inverted: false },
    { __type__: "sp.Skeleton", node: { __id__: 3 }, _enabled: true, _skeletonData: { __uuid__: "u-m" } },
    { __type__: "cc.Node", _name: "free", _parent: { __id__: 1 }, _lpos: V(0, 0), _lscale: V(1.5, 1.5), _components: [{ __id__: 8 }] },
    { __type__: "sp.Skeleton", node: { __id__: 7 }, _enabled: true, _skeletonData: { __uuid__: "u-free" } }
  ]));
  // A scene: the scene node's saved scale (an editor zoom) does not count; the Canvas child's does.
  put4("g3/assets/fx/s.json", JSON.stringify(sk)); put4("g3/assets/fx/s.json.meta", JSON.stringify({ uuid: "u-s" }));
  put4("g3/assets/main.scene", JSON.stringify([
    { __type__: "cc.SceneAsset" },
    { __type__: "cc.Scene", _name: "", _parent: null, _lpos: V(0, 0), _lscale: V(0.25, 0.25), _components: [] },
    { __type__: "cc.Node", _name: "Canvas", _parent: { __id__: 1 }, _lpos: V(0, 0), _lscale: V(1, 1), _components: [] },
    { __type__: "cc.Node", _name: "fx", _parent: { __id__: 2 }, _lpos: V(0, 0), _lscale: V(1.5, 1.5), _components: [{ __id__: 4 }] },
    { __type__: "sp.Skeleton", node: { __id__: 3 }, _enabled: true, _skeletonData: { __uuid__: "u-s" } }
  ]));
  var eng = require("../lib/engines").detect(path.join(root4, "g3", "assets"));
  var pm = eng.placement("fx/m.json"), pf = eng.placement("fx/free.json");
  assert.ok(Math.abs(eng.placement("fx/s.json").scale - 2.25) < 1e-9, "the scene node's scale is left out");
  assert.ok(pm && pm.scale === 4 && pm.clip && pm.clip.w === 200 && pm.clip.h === 200, "mask size on screen from the prefab");
  assert.deepStrictEqual(pm.clip.rect, { x0: -100, y0: -50, x1: 0, y1: 50 }, "mask in skeleton units");
  assert.ok(pf && pf.clip === null && Math.abs(pf.scale - 2.25) < 1e-9, "scale without a mask");
  assert.strictEqual(eng.placement("fx/none.json"), null, "no meta, no placement");
  var { analyze } = require("../lib/spine");
  var base = { sampleSec: 0.1, alphaVisible: 0.01, alphaHide: 0.05, designArea: 360000 };
  var a1 = analyze(sk, Object.assign({ areaScale: pm.scale, clipRect: pm.clip.rect }, base));
  assert.ok(Math.abs(a1.setup.vis[0].area - 20000) < 1e-6 && Math.abs(a1.setup.vis[0].raw - 40000) < 1e-6, "only the part inside the mask counts; raw keeps the whole piece");
  var d7 = check(path.join(root4, "g3", "assets"), { thresholds: T3 });
  var fl = d7.findings.filter(function (f) { return f.numbers && f.numbers.placement; });
  fl.forEach(function (f) { assert.ok(f.file === "fx/m.json" || f.file === "fx/free.json", "placement only on placed skeletons"); });
})();
fs.rmSync(root4, { recursive: true, force: true });
fs.rmSync(root3Keep, { recursive: true, force: true });
// --- Whitespace stripped in the atlas, clipping, half-scale PSNR, a page shared by two atlases.
(function () {
  var { analyze } = require("../lib/spine");
  // A 100x100 attachment whose atlas region keeps only its middle 50x50: only that quad is drawn.
  var j = { skeleton: { spine: "3.8.99" }, bones: [{ name: "root" }, { name: "b", parent: "root", scaleX: 4, scaleY: 4 }],
    slots: [{ name: "a", bone: "b", attachment: "a" }, { name: "c", bone: "root", attachment: "clip" }, { name: "d", bone: "root", attachment: "a" }],
    skins: { default: { a: { a: { width: 100, height: 100 } }, c: { clip: { type: "clipping", end: "d", vertexCount: 3, vertices: [0, 0, 10, 0, 0, 10] } }, d: { a: { width: 100, height: 100 } } } } };
  var region = { name: "a", w: 50, h: 50, ow: 100, oh: 100, ox: 25, oy: 25 };
  var o = { sampleSec: 0.1, alphaVisible: 0.01, alphaHide: 0.05, designArea: 1e6, regionOf: function (n) { return n === "a" ? region : null; }, pageOf: function () { return "p.png"; } };
  var r = analyze(j, o);
  var pa = r.setup.vis.find(function (x) { return x.slot === "a"; });
  assert.ok(Math.abs(pa.raw - 2500 * 16) < 1e-6 && pa.tex === 2500, "trimmed quad area " + JSON.stringify(pa));
  assert.strictEqual(r.setup.batch.draws, 1, "clipping keeps the batch by default");
  assert.strictEqual(analyze(j, Object.assign({}, o, { clipBreaks: true })).setup.batch.draws, 2, "clipBreaks splits it");
  var { parseAtlas } = require("../lib/atlas");
  var at = parseAtlas(["", "p.png", "size: 64,64", "format: RGBA8888", "filter: Linear,Linear", "repeat: none", "a", "  rotate: false", "  xy: 0, 0", "  size: 50, 50", "  orig: 100, 100", "  offset: 25, 25", "  index: -1", ""].join("\n"));
  assert.ok(at[0].regions[0].ow === 100 && at[0].regions[0].ox === 25, "atlas orig/offset read");
  var at4 = parseAtlas(["p.png", "size:64,64", "a", "bounds:0,0,50,50", "offsets:25,25,100,100", ""].join("\n"));
  assert.ok(at4[0].regions[0].oh === 100 && at4[0].regions[0].oy === 25, "4.x offsets read " + JSON.stringify(at4));
  // Noise in a small corner of a transparent image: transparent pixels do not lift the score.
  var { halfScalePsnr } = require("../lib/png");
  var seed = 7, W = 64, rgba = new Uint8Array(W * W * 4);
  for (var y = 0; y < 8; y += 1) for (var x = 0; x < 8; x += 1) { var k = (y * W + x) * 4; for (var c = 0; c < 3; c += 1) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; rgba[k + c] = seed & 255; } rgba[k + 3] = 255; }
  var ps = halfScalePsnr({ w: W, h: W, rgba: rgba }, 0, 0, W, W);
  assert.ok(ps < 20, "psnr counts drawn pixels only " + ps);
})();
(function () {
  // Two atlases list the same 2048 page with different regions: the page's use is their union.
  var root6 = fs.mkdtempSync(path.join(os.tmpdir(), "art-preflight-shared-"));
  var put6 = function (rel, buf) { var f = path.join(root6, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, buf); };
  var region6 = function (n, x) { return [n, "  rotate: false", "  xy: " + x + ", 0", "  size: 600, 600", "  orig: 600, 600", "  offset: 0, 0", "  index: -1", ""].join("\n"); };
  var head6 = ["", "page.png", "size: 2048,2048", "format: RGBA8888", "filter: Linear,Linear", "repeat: none", ""].join("\n");
  put6("s/a.atlas", head6 + region6("one", 0)); put6("s/b.atlas", head6 + region6("two", 700));
  // A stale atlas that packed the same file name differently: its overlapping region is not counted again.
  put6("s/c.atlas", head6 + region6("stale", 100));
  put6("s/page.png", png(2048, 2048));
  var d6 = check(root6, { fast: true });
  var au6 = d6.findings.find(function (f) { return f.rule === "atlas-usage" && f.file === "s/page.png"; });
  assert.ok(au6 && Math.abs(au6.numbers.used - 720000 / (2048 * 2048)) < 0.01 && au6.numbers.regions === 2, "shared page counts both atlases " + JSON.stringify(au6 && au6.numbers));
  fs.rmSync(root6, { recursive: true, force: true });
})();
(function () {
  // "big" sits at alpha 0 for the whole animation; "blip" drops to 0 for one sample only (under
  // alphaHidden.minSec), so it is not listed and must not lift the peak; v1 and blip are visible.
  var root7 = fs.mkdtempSync(path.join(os.tmpdir(), "art-preflight-peak-"));
  var sq = function () { return { width: 100, height: 100 }; };
  fs.mkdirSync(path.join(root7, "s"), { recursive: true });
  fs.writeFileSync(path.join(root7, "s", "p.json"), JSON.stringify({
    skeleton: { spine: "3.8.99" }, bones: [{ name: "root" }],
    slots: [{ name: "v1", bone: "root", attachment: "a" }, { name: "big", bone: "root", attachment: "a", color: "ffffff00" }, { name: "blip", bone: "root", attachment: "a" }],
    skins: { default: { v1: { a: sq() }, big: { a: sq() }, blip: { a: sq() } } },
    animations: { a: { slots: {
      big: { color: [{ time: 0, color: "ffffff00" }, { time: 1, color: "ffffff00" }] },
      blip: { color: [{ time: 0, color: "ffffffff", curve: "stepped" }, { time: 0.5, color: "ffffff00", curve: "stepped" }, { time: 0.55, color: "ffffffff" }, { time: 1, color: "ffffffff" }] }
    } } }
  }));
  var T7 = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "protocol", "thresholds.json"), "utf8"));
  T7.alphaHidden.minPx = 0;
  var d7 = check(root7, { design: { w: 100, h: 100, source: "test" }, thresholds: T7 });
  var ah7 = d7.findings.find(function (f) { return f.rule === "alpha-hidden"; });
  var fl7 = d7.findings.find(function (f) { return f.rule === "fill-layers"; });
  assert.ok(ah7 && ah7.numbers.peakLayers === 1 && ah7.numbers.slots.length === 1, "peak counts only listed slots " + JSON.stringify(ah7 && ah7.numbers));
  assert.ok(ah7.numbers.autoPeakLayers === 1 && ah7.numbers.manualCount === 0, "auto part of the peak");
  assert.ok(fl7 && fl7.numbers.peakLayers === 2 && fl7.numbers.hiddenAtPeak === 1, "fill says what is hidden at its peak " + JSON.stringify(fl7 && fl7.numbers));
  assert.ok(fl7.priority === "P2" && fl7.priorityBefore === "P1", "2 visible layers for the whole animation: P1, a level lower since the fix changes the picture");
  assert.strictEqual(ah7.priority, "P2", "1 hidden layer: under the same marks, P2");
  fs.rmSync(root7, { recursive: true, force: true });
})();
console.log("smoke ok");

// --- Sprite sheets other than Spine's atlas.
(function () {
  var { parseSheet } = require("../lib/sheets");
  var B = function (s) { return Buffer.from(typeof s === "string" ? s : JSON.stringify(s)); };
  var tpHash = parseSheet("a.json", B({ frames: { "a.png": { frame: { x: 0, y: 0, w: 100, h: 50 }, rotated: true, trimmed: false }, "b.png": { frame: { x: 50, y: 0, w: 10, h: 10 }, rotated: false } }, meta: { image: "a.png", size: { w: 256, h: 128 } } }));
  assert.ok(tpHash && tpHash.format === "texturepacker-json" && tpHash.pages[0].w === 256 && tpHash.pages[0].regions.length === 2 && tpHash.pages[0].regions[0].rotate === true, "TexturePacker hash");
  var tpArr = parseSheet("a.json", B({ frames: [{ filename: "x", frame: { x: 1, y: 2, w: 3, h: 4 } }], meta: { image: "s.png", size: { w: 8, h: 8 } } }));
  assert.ok(tpArr && tpArr.pages[0].regions[0].name === "x" && tpArr.pages[0].regions[0].h === 4, "TexturePacker array");
  var multi = parseSheet("m.json", B({ textures: [{ image: "m0.png", size: { w: 64, h: 64 }, frames: [{ filename: "p", frame: { x: 0, y: 0, w: 8, h: 8 } }] }, { image: "m1.png", size: { w: 32, h: 32 }, frames: [] }] }));
  assert.ok(multi && multi.format === "phaser-multiatlas" && multi.pages.length === 2 && multi.pages[1].file === "m1.png", "Phaser multi-atlas");
  var laya = parseSheet("ui.atlas", B({ frames: { "ui/a.png": { frame: { idx: 1, x: 0, y: 0, w: 20, h: 20 } }, "ui/b.png": { frame: { idx: 0, x: 0, y: 0, w: 10, h: 10 } } }, meta: { image: "ui.png,ui1.png", prefix: "" } }));
  assert.ok(laya && laya.pages.length === 2 && laya.pages[1].regions[0].name === "ui/a.png", "LayaAir pages by idx");
  var egret = parseSheet("e.json", B({ file: "e.png", frames: { f: { x: 0, y: 0, w: 5, h: 6, offX: 0, offY: 0 } } }));
  assert.ok(egret && egret.format === "egret" && egret.pages[0].file === "e.png" && egret.pages[0].regions[0].h === 6, "Egret");
  assert.strictEqual(parseSheet("p.json", B({ name: "prefab", data: [1, 2] })), null, "other JSON is not a sheet");
  var plist = function (frames, meta) {
    return '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>frames</key><dict>' + frames + "</dict>" + (meta ? "<key>metadata</key><dict>" + meta + "</dict>" : "") + "</dict></plist>";
  };
  var p2 = parseSheet("s.plist", B(plist("<key>a.png</key><dict><key>frame</key><string>{{2,4},{30,40}}</string><key>offset</key><string>{0,0}</string><key>rotated</key><true/></dict>", "<key>format</key><integer>2</integer><key>textureFileName</key><string>s.png</string><key>size</key><string>{512,256}</string>")));
  assert.ok(p2 && p2.pages[0].file === "s.png" && p2.pages[0].w === 512 && p2.pages[0].regions[0].w === 30 && p2.pages[0].regions[0].rotate, "plist format 2");
  var p3 = parseSheet("s.plist", B(plist("<key>b</key><dict><key>textureRect</key><string>{{0,0},{16,8}}</string><key>textureRotated</key><false/></dict>", "<key>format</key><integer>3</integer><key>realTextureFileName</key><string>t.png</string>")));
  assert.ok(p3 && p3.pages[0].file === "t.png" && p3.pages[0].regions[0].h === 8, "plist format 3");
  var p0 = parseSheet("s.plist", B(plist("<key>c</key><dict><key>x</key><integer>1</integer><key>y</key><integer>2</integer><key>width</key><integer>3</integer><key>height</key><integer>4</integer></dict>", "<key>format</key><integer>0</integer><key>textureFileName</key><string>u.png</string>")));
  assert.ok(p0 && p0.pages[0].regions[0].w === 3, "plist format 0");
  var particle = '<?xml version="1.0"?><plist version="1.0"><dict><key>maxParticles</key><real>50</real><key>textureFileName</key><string>p.png</string></dict></plist>';
  assert.strictEqual(parseSheet("fx.plist", B(particle)), null, "particle plist is not a sheet");

  // In a check: a TexturePacker page with low use is listed; a plist without a texture name uses
  // the .png beside it; a particle plist is not unreadable; Spine skeletons ignore these sheets.
  var root5 = fs.mkdtempSync(path.join(os.tmpdir(), "art-preflight-sheet-"));
  var put5 = function (rel, buf) { var f = path.join(root5, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, buf); };
  put5("ui/big.png", png(2048, 2048));
  put5("ui/big.json", B({ frames: { a: { frame: { x: 0, y: 0, w: 512, h: 512 } } }, meta: { image: "big.png", size: { w: 2048, h: 2048 } } }));
  put5("ui/icons.png", png(1024, 1024));
  put5("ui/icons.plist", B(plist("<key>i</key><dict><key>frame</key><string>{{0,0},{100,100}}</string></dict>", "<key>format</key><integer>2</integer>")));
  put5("fx/spark.plist", B(particle));
  var d7 = check(root5, {});
  var au = d7.findings.filter(function (f) { return f.rule === "atlas-usage" && typeof f.numbers.used === "number"; });
  assert.ok(au.some(function (f) { return f.file === "ui/big.png" && f.numbers.atlas === "ui/big.json"; }), "TexturePacker page use");
  assert.ok(au.some(function (f) { return f.file === "ui/icons.png" && f.numbers.atlas === "ui/icons.plist"; }), "plist page from the .png beside it");
  assert.strictEqual(d7.input.files.atlases, 2, "two sheets counted as atlases");
  assert.ok(!(d7.unreadable || []).some(function (u) { return /spark/.test(u); }), "particle plist not unreadable");
  fs.rmSync(root5, { recursive: true, force: true });
  console.log("sheets ok");
})();

// --- Lossless PNG recompression.
(function () {
  var { recompress, crc32 } = require("../lib/pngopt");
  var { decodeRGBA } = require("../lib/png");
  var same = function (a, b) { var x = decodeRGBA(a), y = decodeRGBA(b); return x.w === y.w && x.h === y.h && Buffer.compare(Buffer.from(x.rgba), Buffer.from(y.rgba)) === 0; };
  var withChunk = function (buf, type, data) {
    var c = Buffer.alloc(12 + data.length); c.writeUInt32BE(data.length, 0); c.write(type, 4, "latin1"); data.copy(c, 8);
    c.writeUInt32BE(crc32(c.subarray(4, 8 + data.length)), 8 + data.length);
    return Buffer.concat([buf.subarray(0, 33), c, buf.subarray(33)]);
  };
  // Four colors, stored as RGBA: becomes a palette image.
  var few = pngRGBA(300, 300, function (x) { return x < 150 ? 255 : 0; }, function (x, y) { return (x >> 4) & 1 ? [255, 0, 0] : y & 1 ? [0, 0, 255] : [10, 20, 30]; });
  var r1 = recompress(few);
  assert.ok(r1 && r1.kind === "palette" && r1.buf.length < few.length && same(few, r1.buf), "few colors → palette, lossless");
  // Gray, opaque, many levels: becomes gray.
  var grayImg = pngRGBA(300, 300, function () { return 255; }, function (x, y) { var v = (x + y * 3) & 255; return [v, v, v]; });
  var r2 = recompress(grayImg);
  assert.ok(r2 && r2.kind === "gray" && same(grayImg, r2.buf), "gray → gray");
  // With an ICC profile it stays color, and keeps the profile.
  var icc = withChunk(grayImg, "iCCP", Buffer.concat([Buffer.from("p\0\0"), zlib.deflateSync(Buffer.alloc(64))]));
  var r3 = recompress(icc);
  assert.ok(r3 && r3.kind !== "gray" && r3.kind !== "graya" && r3.buf.indexOf("iCCP") > 0 && same(icc, r3.buf), "ICC keeps color type and profile");
  // 16-bit is left alone.
  var b16 = Buffer.from(grayImg); b16[24] = 16;
  assert.strictEqual(recompress(b16), null, "16-bit skipped");
  // fix writes it with the step named.
  var root6 = fs.mkdtempSync(path.join(os.tmpdir(), "art-preflight-opt-"));
  fs.mkdirSync(path.join(root6, "in", "ui"), { recursive: true });
  fs.writeFileSync(path.join(root6, "in", "ui", "few.png"), few);
  var d8 = check(path.join(root6, "in"), {});
  var T8 = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "protocol", "thresholds.json"), "utf8")); T8.fix.minSaveKb = 1;
  var out8 = fix(path.join(root6, "in"), d8, path.join(root6, "out"), { thresholds: T8 });
  assert.ok(out8.length === 1 && out8[0].steps[0] === "recompress:palette" && out8[0].after < out8[0].before, "fix recompresses " + JSON.stringify(out8));
  assert.ok(same(few, fs.readFileSync(path.join(root6, "out", "fixed", "ui", "few.png"))), "fixed file decodes the same");
  assert.ok(Buffer.compare(fs.readFileSync(path.join(root6, "in", "ui", "few.png")), few) === 0, "input untouched");
  fs.rmSync(root6, { recursive: true, force: true });
  console.log("pngopt ok");
})();

// --- static-slots over the whole skeleton: a slot one animation switches off, a moving slot
// between still ones, a draw-order key, and a second skin each keep slots out of a merge group.
(function () {
  var root8 = fs.mkdtempSync(path.join(os.tmpdir(), "art-preflight-merge-"));
  var put8 = function (rel, s) { var f = path.join(root8, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
  var reg8 = function () { return { width: 300, height: 300 }; };
  var names1 = ["s1", "s2", "mv", "s3", "s4", "off1", "off2", "do1", "do2", "sk1", "sk2"];
  var skin1 = {};
  names1.forEach(function (n) { skin1[n] = {}; skin1[n]["img_" + n] = reg8(); });
  put8("spine/merge1.json", JSON.stringify({
    skeleton: { hash: "m1", spine: "3.8.99" },
    bones: [{ name: "root" }, { name: "mover", parent: "root" }],
    slots: names1.map(function (n) { return { name: n, bone: n === "mv" ? "mover" : "root", attachment: "img_" + n }; }),
    skins: { default: skin1, alt: { sk1: { img_sk1: reg8() } } },
    animations: {
      A: { bones: { mover: { translate: [{ x: 0 }, { time: 1, x: 40 }] } }, drawOrder: [{ time: 0, offsets: [{ slot: "do1", offset: 1 }] }] },
      B: { slots: { off1: { attachment: [{ time: 0, name: null }] } } }
    }
  }));
  var names2 = ["a", "b", "c", "d", "m"], skin2 = {};
  names2.forEach(function (n) { skin2[n] = {}; skin2[n]["img_" + n] = reg8(); });
  put8("spine/merge2.json", JSON.stringify({
    skeleton: { hash: "m2", spine: "3.8.99" },
    bones: [{ name: "root" }, { name: "mover", parent: "root" }],
    slots: names2.map(function (n) { return { name: n, bone: n === "m" ? "mover" : "root", attachment: "img_" + n }; }),
    skins: { default: skin2 },
    animations: { X: { bones: { mover: { translate: [{ x: 0 }, { time: 1, x: 40 }] } }, drawOrder: [{ time: 0.5, offsets: [{ slot: "m", offset: -2 }] }] } }
  }));
  var d = check(root8, { design: { w: 600, h: 600, source: "test" } });
  var groupsOf = function (file) {
    var f = d.findings.filter(function (x) { return x.rule === "static-slots" && x.file === file; })[0];
    return f ? f.numbers.groups.map(function (g) { return g.slots.map(function (s) { return s.slot; }); }).sort() : null;
  };
  assert.deepStrictEqual(groupsOf("spine/merge1.json"), [["s1", "s2"], ["s3", "s4"]], "a moving slot splits the run; switched off in one animation, a draw-order key, a second skin leave slots out");
  assert.deepStrictEqual(groupsOf("spine/merge2.json"), [["a", "b"], ["c", "d"]], "a draw-order key that puts a slot between still ones splits the run");
  fs.rmSync(root8, { recursive: true, force: true });
  console.log("merge ok");
})();

// --- atlas-mismatch and missing-region.
(function () {
  var root9 = fs.mkdtempSync(path.join(os.tmpdir(), "art-preflight-atlas-"));
  var put9 = function (rel, s) { var f = path.join(root9, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
  var region = function (n, x) { return n + "\n  rotate: false\n  xy: " + x + ", 0\n  size: 300, 300\n  orig: 300, 300\n  offset: 0, 0\n  index: -1\n"; };
  var atlasText = function (pageFile, w, h, names) { return "\n" + pageFile + "\nsize: " + w + "," + h + "\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\n" + names.map(function (n, i) { return region(n, i * 300); }).join(""); };
  var skelOf = function (names) {
    var skin = {};
    names.forEach(function (n) { skin["s_" + n] = {}; skin["s_" + n][n] = { width: 300, height: 300 }; });
    return JSON.stringify({ skeleton: { hash: names.join(""), spine: "3.8.99" }, bones: [{ name: "root" }], slots: names.map(function (n) { return { name: "s_" + n, bone: "root", attachment: n }; }), skins: { default: skin }, animations: {} });
  };
  // A skeleton whose PNG was replaced by a smaller one: the third region falls outside it.
  put9("spine/bad.json", skelOf(["a", "b", "c"]));
  put9("spine/bad.atlas", atlasText("bad.png", 1024, 512, ["a", "b", "c"]));
  put9("spine/bad.png", png(700, 300));
  // The same mismatch with no skeleton next to it.
  put9("old/left.atlas", atlasText("left.png", 1024, 512, ["a"]));
  put9("old/left.png", png(512, 512));
  // A skeleton that asks for a picture its atlas does not have.
  put9("spine/miss.json", skelOf(["a", "b"]));
  put9("spine/miss.atlas", atlasText("miss.png", 1024, 512, ["a"]));
  put9("spine/miss.png", png(1024, 512));
  var d = check(root9, { design: { w: 600, h: 600, source: "test" } });
  var one = function (rule, file) { return d.findings.filter(function (f) { return f.rule === rule && f.file === file; })[0]; };
  var bad = one("atlas-mismatch", "spine/bad.png");
  assert.ok(bad && bad.priority === "P0" && bad.numbers.outside === 1 && bad.numbers.paired, "mismatch next to its skeleton is P0 " + JSON.stringify(bad && bad.numbers));
  var left = one("atlas-mismatch", "old/left.png");
  assert.ok(left && left.priority === "P3" && !left.numbers.paired, "mismatch with no skeleton is P3");
  assert.ok(!d.unreadable.some(function (u) { return /bad\.png|left\.png/.test(u); }), "a mismatch is a finding, not an unreadable file");
  assert.ok(!d.findings.some(function (f) { return (f.rule === "atlas-usage" || f.rule === "soft-downscale") && f.file === "spine/bad.png"; }), "a mismatched page is not checked further");
  var miss = one("missing-region", "spine/miss.json");
  assert.ok(miss && miss.priority === "P0" && miss.numbers.count === 1 && miss.numbers.missing[0].region === "b", "missing region " + JSON.stringify(miss && miss.numbers));
  assert.ok(!one("missing-region", "spine/bad.json"), "every region found");
  assert.ok(bad.held && left.held && miss.held, "held: kept in findings.json");
  var shown9 = d.findings.filter(function (f) { return !f.held; });
  assert.ok(d.summary[0].indexOf("列出 " + shown9.length + " 條") === 0, "held findings are not counted " + d.summary[0]);
  var page9 = require("../lib/report").html(d, { images: {} });
  assert.ok(page9.indexOf("圖集頁跟 PNG 對不上") < 0 && page9.indexOf("骨架找不到圖") < 0 && page9.indexOf("回到原本樣子") < 0, "held rules are not in the report, nor listed as clean");
  fs.rmSync(root9, { recursive: true, force: true });
  console.log("atlas ok");
})();

// --- Review round two: two .atlas files on one page, clip ends, weighted meshes, priority over
// every animation, and the report's wording.
(function () {
  var root10 = fs.mkdtempSync(path.join(os.tmpdir(), "art-preflight-r2-"));
  var put10 = function (rel, s) { var f = path.join(root10, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
  var sq = function () { return { width: 300, height: 300 }; };
  var region = function (n, x) { return n + "\n  rotate: false\n  xy: " + x + ", 0\n  size: 300, 300\n  orig: 300, 300\n  offset: 0, 0\n  index: -1\n"; };
  var atlasText = function (pageFile, w, h, names) { return "\n" + pageFile + "\nsize: " + w + "," + h + "\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\n" + names.map(function (n, i) { return region(n, i * 300); }).join(""); };
  var still = function (names, extra) {
    var skin = {};
    names.forEach(function (n) { skin[n] = {}; skin[n]["i_" + n] = sq(); });
    return Object.assign({ skeleton: { hash: names.join(""), spine: "3.8.99" }, bones: [{ name: "root" }, { name: "mover", parent: "root" }],
      slots: names.map(function (n) { return { name: n, bone: "root", attachment: "i_" + n }; }), skins: { default: skin },
      animations: { go: { bones: { mover: { translate: [{ x: 0 }, { time: 1, x: 40 }] } } } } }, extra || {});
  };

  // One page listed by two .atlas files: pair.atlas fits the PNG and its skeleton uses it; old.atlas
  // records another size and nothing uses it.
  put10("a/pair.json", JSON.stringify(still(["a", "b"])));
  put10("a/pair.atlas", atlasText("pair.png", 1024, 512, ["i_a", "i_b"]));
  put10("a/old.atlas", atlasText("pair.png", 2048, 2048, ["i_a"]));
  put10("a/pair.png", png(1024, 512));

  // A clipping attachment that ends on b2: b1 + b2 are clipped, b3 + b4 are not.
  var clip = still(["b1", "b2", "b3", "b4"]);
  clip.slots.unshift({ name: "clip", bone: "root", attachment: "mask" });
  clip.skins.default.clip = { mask: { type: "clipping", end: "b2", vertexCount: 4, vertices: [-300, -300, 300, -300, 300, 300, -300, 300] } };
  put10("c/clip.json", JSON.stringify(clip));

  // w2 sits on the still root bone but its mesh is weighted to the moving bone.
  var wm = still(["w1", "w2", "w3", "w4", "w5"]);
  wm.skins.default.w2 = { i_w2: { type: "mesh", uvs: [0, 0, 1, 0, 1, 1, 0, 1], triangles: [0, 1, 2, 2, 3, 0], hull: 4, width: 300, height: 300,
    vertices: [1, 1, -150, -150, 1, 1, 1, 150, -150, 1, 1, 1, 150, 150, 1, 1, 1, -150, 150, 1] } };
  put10("w/weighted.json", JSON.stringify(wm));

  // "spike" peaks highest for one sample; "long" stays at 3 layers for 2 s: the level is P0.
  var names13 = []; for (var i = 0; i < 13; i++) names13.push("f" + i);
  var skinF = {}; names13.forEach(function (n) { skinF[n] = {}; skinF[n]["i_" + n] = sq(); });
  var on = function (list, off) { var s = {}; list.forEach(function (n) { s[n] = { attachment: [{ time: 0, name: "i_" + n }].concat(off != null ? [{ time: off, name: null }] : []) }; }); return s; };
  put10("f/fill.json", JSON.stringify({
    skeleton: { hash: "f", spine: "3.7-from-3.8-from-4.0.62" }, bones: [{ name: "root" }],
    slots: names13.map(function (n) { return { name: n, bone: "root" }; }), skins: { default: skinF },
    animations: { spike: { slots: Object.assign(on(names13, 0.1), { f0: { attachment: [{ time: 0, name: "i_f0" }, { time: 0.1, name: null }, { time: 1, name: null }] } }) },
      long: { slots: Object.assign(on(names13.slice(0, 12)), { f0: { attachment: [{ time: 0, name: "i_f0" }, { time: 2, name: "i_f0" }] } }) } }
  }));

  var d = check(root10, { design: { w: 600, h: 600, source: "test" } });
  var rows = function (rule, file) { return d.findings.filter(function (f) { return f.rule === rule && (!file || f.file === file); }); };
  var mm = rows("atlas-mismatch", "a/pair.png");
  assert.ok(mm.length === 1 && mm[0].where.atlas === "a/old.atlas" && mm[0].priority === "P3" && mm[0].numbers.otherFits === "a/pair.atlas", "the stale .atlas is listed, unpaired " + JSON.stringify(mm.map(function (f) { return f.numbers; })));
  var groups = function (file) { var f = rows("static-slots", file)[0]; return f ? f.numbers.groups.map(function (g) { return g.slots.map(function (s) { return s.slot; }); }).sort() : null; };
  assert.deepStrictEqual(groups("c/clip.json"), [["b1", "b2"], ["b3", "b4"]], "a clip's end splits the run");
  var wg = groups("w/weighted.json");
  assert.ok(!wg || !wg.some(function (g) { return g.indexOf("w2") >= 0; }), "a mesh weighted to a moving bone is not merged " + JSON.stringify(wg));
  var fl = rows("fill-layers", "f/fill.json")[0];
  assert.ok(fl && fl.numbers.anim === "spike" && fl.priorityBefore === "P0" && fl.priority === "P1", "the level comes from the animation over the line longest (one lower: the fix changes the picture) " + JSON.stringify(fl && { p: fl.priority, n: fl.numbers.overHighSecMax }));
  var page = require("../lib/report").html(d, { images: {} });
  assert.ok(page.indexOf("原檔 4.0.62，經 3.8 降到 3.7") >= 0, "the version chain is named");
  assert.ok(page.indexOf("匯回專案再存檔") < 0, "no import-back advice");
  assert.ok(/幀（[\d.]+ 秒）/.test(page) && page.indexOf("沒記的以 30 fps 換算") >= 0 && page.indexOf("秒，以 30 fps 換算") < 0, "frames with seconds; 30 fps said once at the top");
  fs.rmSync(root10, { recursive: true, force: true });
  console.log("round2 ok");
})();

// --- Review round three: every hidden item listed in frames, items that only pass 0 left alone,
// where an automatable fix is made, pieces bigger than the screen, and the table of what to do first.
(function () {
  var root11 = fs.mkdtempSync(path.join(os.tmpdir(), "art-preflight-r3-"));
  var put11 = function (rel, s) { var f = path.join(root11, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
  var sq = function () { return { width: 300, height: 300 }; };
  // n slots of 300x300 on a 600x600 design (a quarter layer each); "hidden" ones stay at alpha 0 in
  // "go", the rest are visible. bones: extra bones; on: the bone each visible slot uses.
  var skel = function (hidden, visible, opts) {
    opts = opts || {};
    var names = [], skin = {}, slots = [], anim = { slots: {}, bones: { mover: { translate: [{ x: 0 }, { time: 1, x: 40 }] } } };
    for (var i = 0; i < hidden; i++) names.push("h" + i);
    for (var j = 0; j < visible; j++) names.push("v" + j);
    names.forEach(function (n) {
      skin[n] = {}; skin[n]["i_" + n] = sq();
      slots.push(Object.assign({ name: n, bone: n.charAt(0) === "v" && opts.on ? opts.on : "root", attachment: "i_" + n }, n.charAt(0) === "h" && !opts.dip ? { color: "ffffff00" } : {}));
      if (n.charAt(0) === "h") anim.slots[n] = opts.dip ? { color: [{ time: 0, color: "ffffffff" }, { time: 0.4, color: "ffffff0a" }, { time: 0.5, color: "ffffff00" }, { time: 0.6, color: "ffffff0a" }, { time: 1, color: "ffffffff" }] }
        : { color: [{ time: 0, color: "ffffff00" }, { time: 1, color: "ffffff00" }] };
    });
    return { skeleton: { hash: "r3" + hidden + "-" + visible, spine: "3.8.99" }, bones: [{ name: "root" }, { name: "mover", parent: "root" }].concat(opts.bones || []), slots: slots, skins: { default: skin }, animations: { go: anim } };
  };
  put11("many/many.json", JSON.stringify(skel(160, 0)));
  put11("some/some.json", JSON.stringify(skel(35, 0)));
  put11("both/both.json", JSON.stringify(skel(4, 8)));
  put11("one/one.json", JSON.stringify(skel(1, 0)));
  put11("dip/dip.json", JSON.stringify(skel(1, 0, { dip: true })));
  // Four pieces on a bone scaled 3x: 900x900 on a 600x600 screen, one layer each.
  put11("big/big.json", JSON.stringify(skel(0, 6, { bones: [{ name: "huge", parent: "root", scaleX: 3, scaleY: 3 }] })));
  var bigJ = JSON.parse(fs.readFileSync(path.join(root11, "big/big.json"), "utf8"));
  bigJ.slots.forEach(function (s, i) { s.bone = i < 4 ? "huge" : "root"; });
  put11("big/big.json", JSON.stringify(bigJ));

  var d = check(root11, { design: { w: 600, h: 600, source: "test" } });
  var one = function (rule, file) { return d.findings.filter(function (f) { return f.rule === rule && f.file === file; })[0]; };
  var many = one("alpha-hidden", "many/many.json"), some = one("alpha-hidden", "some/some.json"), both = one("alpha-hidden", "both/both.json");
  assert.ok(many && many.numbers.slots.length === 160 && many.numbers.count === 160, "every hidden item is kept, not the first 30");
  assert.strictEqual(many.numbers.route.kind, "apply-rerun", "more than maxHandEdits: apply, again after every export");
  assert.strictEqual(some.numbers.route.kind, "apply-backfill", "only auto items: apply, then into the project");
  assert.ok(one("fill-layers", "both/both.json") && both.numbers.route.kind === "source" && both.numbers.route.why.indexOf("fill-layers") >= 0, "work only the editor can do: everything in the project " + JSON.stringify(both && both.numbers.route));
  assert.strictEqual(one("alpha-hidden", "one/one.json").priority, "P3", "little hidden at once is P3");
  assert.ok(!one("alpha-hidden", "dip/dip.json") && d.minor.alphaDips.some(function (m) { return m.file === "dip/dip.json"; }), "only passing 0, little at once: named, no card");
  var big = one("fill-layers", "big/big.json");
  assert.ok(big && big.numbers.bigCount === 4 && big.numbers.afterBig != null && big.numbers.afterBig < big.numbers.peakLayers - 3.5, "pieces bigger than the screen and what is left " + JSON.stringify(big && { c: big.numbers.bigCount, a: big.numbers.afterBig, p: big.numbers.peakLayers }));
  var page = require("../lib/report").html(d, { images: {} });
  assert.ok(page.indexOf("先做這幾件") >= 0 && page.indexOf("改在哪：") >= 0, "the first table and where to fix");
  assert.ok(page.indexOf("第 0 幀關") >= 0 && page.indexOf("原檔改法清單：要設約 160 個 key") >= 0, "the full list in frames");
  assert.ok(page.indexOf("只是淡出淡入時短暫經過 0") >= 0, "items that only pass 0 named in one line");
  assert.ok(page.indexOf("比畫面大的 4 片") >= 0, "pieces bigger than the screen named");
  assert.ok(many.visual === "close" && big.visual === "changes" && page.indexOf("畫面幾乎一樣") >= 0 && page.indexOf("畫面會變") >= 0, "what the fix does to the picture is tagged");
  // Frames: an "off" key never before alpha drops, an "on" key never after it rises.
  var F = require("../lib/frames");
  assert.ok(F.off(0.345, 30) === 11 && F.on(0.345, 30) === 10 && F.off(1, 30) === 30 && F.on(1, 30) === 30, "off rounds up, on rounds down");
  var outR = fs.mkdtempSync(path.join(os.tmpdir(), "art-preflight-r3apply-"));
  var res = require("../lib/apply").apply(root11, d, [some.id], outR);
  assert.ok(res.some(function (r) { return r.ok && (r.changes || []).some(function (c) { return /第 0 幀關掉附件/.test(c.text); }); }), "the change list is in frames " + JSON.stringify(res.map(function (r) { return [r.ok, r.reason, (r.changes || [])[0]]; })));
  assert.ok(res.some(function (r) { return r.ok && r.notes && fs.existsSync(path.join(outR, r.notes)) && /補改清單/.test(fs.readFileSync(path.join(outR, r.notes), "utf8")); }), "the change list is kept next to the fixed file");
  fs.rmSync(outR, { recursive: true, force: true });
  fs.rmSync(root11, { recursive: true, force: true });
  console.log("round3 ok");
})();

// --- Meshes on stripped pictures: a 3.x runtime stretches them; trimming advice leaves them out.
(function () {
  var root12 = fs.mkdtempSync(path.join(os.tmpdir(), "art-preflight-r4-"));
  var put12 = function (rel, s) { var f = path.join(root12, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
  var mesh = { type: "mesh", uvs: [0, 0, 1, 0, 1, 1, 0, 1], triangles: [0, 1, 2, 2, 3, 0], hull: 4, width: 300, height: 300, vertices: [-150, -150, 150, -150, 150, 150, -150, 150] };
  var skel = function (ver) {
    return JSON.stringify({ skeleton: { hash: "m" + ver, spine: ver }, bones: [{ name: "root" }],
      slots: [{ name: "s1", bone: "root", attachment: "a" }, { name: "s2", bone: "root", attachment: "b" }],
      skins: { default: { s1: { a: { width: 300, height: 300 } }, s2: { b: mesh } } }, animations: { go: { bones: { root: { translate: [{ x: 0 }, { time: 1, x: 10 }] } } } } });
  };
  var atlasText = function (page) { return "\n" + page + "\nsize: 1024,1024\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\n" +
    "a\n  rotate: false\n  xy: 0, 0\n  size: 300, 300\n  orig: 300, 300\n  offset: 0, 0\n  index: -1\n" +
    "b\n  rotate: false\n  xy: 300, 0\n  size: 280, 280\n  orig: 300, 300\n  offset: 10, 10\n  index: -1\n"; };
  put12("old/m.json", skel("3.8.99")); put12("old/m.atlas", atlasText("m.png")); put12("old/m.png", png(1024, 1024));
  put12("new/m.json", skel("4.0.64")); put12("new/m.atlas", atlasText("m.png")); put12("new/m.png", png(1024, 1024));
  var d = check(root12, { design: { w: 600, h: 600, source: "test" } });
  var ms = d.findings.filter(function (f) { return f.rule === "mesh-stripped"; });
  assert.ok(ms.length === 1 && ms[0].file === "old/m.json" && ms[0].priority === "P1" && ms[0].numbers.items[0].slot === "s2", "a 3.x mesh on a stripped picture, not a region, not 4.x " + JSON.stringify(ms.map(function (f) { return [f.file, f.priority, f.numbers.maxShare]; })));
  var au = d.findings.filter(function (f) { return f.rule === "atlas-usage" && f.numbers.used != null; });
  var auOld = au.filter(function (f) { return f.file === "old/m.png"; })[0], auNew = au.filter(function (f) { return f.file === "new/m.png"; })[0];
  assert.ok(auOld && (auOld.numbers.meshRegions || []).indexOf("b") >= 0 && !(auNew && auNew.numbers.meshRegions), "repacking a page names the 3.x mesh pictures " + JSON.stringify(au.map(function (f) { return [f.file, f.numbers.meshRegions]; })));
  var page = require("../lib/report").html(d, { images: {} });
  assert.ok(page.indexOf("用在 mesh 附件，不能被裁") >= 0 && page.indexOf("mesh 的圖裁過透明邊") < 0 && ms[0].held, "the advice is named; the held rule stays out of the report");
  fs.rmSync(root12, { recursive: true, force: true });
  console.log("round4 ok");
})();

// --- Round five: a slot hidden in many animations folded to fewer keys; a piece bigger than the
// screen and hidden by alpha in the same animation gets one set of keys.
(function () {
  var root13 = fs.mkdtempSync(path.join(os.tmpdir(), "art-preflight-r5-"));
  var put13 = function (rel, s) { var f = path.join(root13, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
  var sq = function () { return { width: 300, height: 300 }; };
  var hide = { color: [{ time: 0, color: "ffffff00" }, { time: 1, color: "ffffff00" }] };
  var mv = { mover: { translate: [{ x: 0 }, { time: 1, x: 10 }] } };
  // "c" is hidden the whole time in a1..a4 and shown in a5.
  put13("fold/fold.json", JSON.stringify({ skeleton: { hash: "fold", spine: "3.8.99" }, bones: [{ name: "root" }, { name: "mover", parent: "root" }],
    slots: [{ name: "c", bone: "root", attachment: "i_c" }], skins: { default: { c: { i_c: sq() } } },
    animations: { a1: { bones: mv, slots: { c: hide } }, a2: { bones: mv, slots: { c: hide } }, a3: { bones: mv, slots: { c: hide } }, a4: { bones: mv, slots: { c: hide } }, a5: { bones: mv } } }));
  // b1..b3 are 900x900 on a 600x600 screen; b1 turns invisible at 0.5 s.
  var names = ["b1", "b2", "b3"], skin = {};
  names.forEach(function (n) { skin[n] = {}; skin[n]["i_" + n] = sq(); });
  put13("merge/merge.json", JSON.stringify({ skeleton: { hash: "merge", spine: "3.8.99" }, bones: [{ name: "root" }, { name: "huge", parent: "root", scaleX: 3, scaleY: 3 }, { name: "mover", parent: "root" }],
    slots: names.map(function (n) { return { name: n, bone: "huge", attachment: "i_" + n }; }), skins: { default: skin },
    animations: { go: { bones: mv, slots: { b1: { color: [{ time: 0, color: "ffffffff", curve: "stepped" }, { time: 0.5, color: "ffffff00" }, { time: 1, color: "ffffff00" }] } } } } }));
  var d = check(root13, { design: { w: 600, h: 600, source: "test" } });
  var ah = d.findings.filter(function (f) { return f.rule === "alpha-hidden" && f.file === "fold/fold.json"; })[0];
  assert.ok(ah && ah.numbers.collapse.length === 1 && ah.numbers.collapse[0].slot === "c" && ah.numbers.collapse[0].keyOnIn.join() === "a5" && ah.numbers.handKeys === 2,
    "hidden in four animations, shown in one: setup off and one key on " + JSON.stringify(ah && { c: ah.numbers.collapse, k: ah.numbers.handKeys }));
  var page = require("../lib/report").html(d, { images: {} });
  assert.ok(page.indexOf("多段動畫整段都看不到") >= 0, "folded slots listed");
  assert.ok(page.indexOf("已跟「用透明度藏圖」同一片的 key 合併") >= 0 && page.indexOf("只剩不到 0.3 秒看得到") >= 0, "one set of keys for a piece both cards key " + (page.match(/比畫面大的[^。]*。/) || [""])[0]);
  fs.rmSync(root13, { recursive: true, force: true });
  console.log("round5 ok");
})();
