// fix: lossless only. Writes to <out>/fixed/, same relative paths, never into the input.
//   1. Metadata: the image-metadata findings, stripped (PNG, JPEG, WebP). Kept only when the
//      picture data hashes the same.
//   2. PNG recompression: every PNG, re-encoded (pngopt.js). Kept only when it decodes to the same
//      RGBA bytes and is smaller by at least fix.minSaveKb and fix.minSaveShare.
// A file is written once, with every step that helped.
"use strict";
var fs = require("fs");
var path = require("path");
var { strip, pixelData } = require("./strip");
var { recompress } = require("./pngopt");
var { walk } = require("./scan");
var engines = require("./engines");

function fix(root, doc, outDir, opts) {
  opts = opts || {};
  var T = opts.thresholds || JSON.parse(fs.readFileSync(path.join(__dirname, "..", "protocol", "thresholds.json"), "utf8"));
  var metaFiles = {};
  // Every language's copy when languages were merged into one row.
  doc.findings.filter(function (f) { return f.rule === "image-metadata" && f.fixable; }).forEach(function (f) {
    metaFiles[f.file] = 1;
    (f.contents || []).forEach(function (c) { c.files.forEach(function (x) { metaFiles[x] = 1; }); });
  });
  var files = walk(root, engines.detect(root)).images.filter(function (rel) { return (metaFiles[rel] || /\.png$/i.test(rel)) && (!opts.only || opts.only[rel]); });
  var done = [];
  files.forEach(function (rel, i) {
    if (opts.progress) opts.progress(i + 1, files.length);
    var src;
    try { src = fs.readFileSync(path.join(root, rel)); } catch (e) { return; }
    var cur = src, steps = [], same = true;
    if (metaFiles[rel]) {
      var res = strip(src);
      if (res.removed > 0) {
        if (pixelData(src) === pixelData(res.buf)) { cur = res.buf; steps.push("metadata"); }
        else same = false;
      }
    }
    if (/\.png$/i.test(rel)) {
      var r = null;
      var need = Math.max(T.fix.minSaveKb * 1024, cur.length * T.fix.minSaveShare);
      try { r = recompress(cur, { maxBytes: cur.length - need }); } catch (e) { r = null; }
      var save = r ? cur.length - r.buf.length : 0;
      if (r && save >= T.fix.minSaveKb * 1024 && save >= cur.length * T.fix.minSaveShare) { cur = r.buf; steps.push("recompress:" + r.kind); }
    }
    if (!steps.length) { if (!same) done.push({ file: rel, before: src.length, after: src.length, pixelsSame: false, steps: [] }); return; }
    var dest = path.join(outDir, "fixed", rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, cur);
    done.push({ file: rel, before: src.length, after: cur.length, pixelsSame: true, steps: steps });
  });
  return done;
}

module.exports = { fix: fix };
