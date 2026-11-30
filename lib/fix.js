// Writes metadata-stripped copies of the image-metadata findings to <out>/fixed/, same relative
// paths. A copy is kept only when its picture data hashes the same as the original's.
"use strict";
var fs = require("fs");
var path = require("path");
var { strip, pixelData } = require("./strip");

function fix(root, doc, outDir) {
  var done = [];
  doc.findings.filter(function (f) { return f.rule === "image-metadata" && f.fixable; }).forEach(function (f) {
    var src = fs.readFileSync(path.join(root, f.file));
    var res = strip(src);
    var same = res.removed > 0 && pixelData(src) === pixelData(res.buf);
    if (same) {
      var dest = path.join(outDir, "fixed", f.file);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, res.buf);
    }
    done.push({ file: f.file, before: src.length, after: same ? res.buf.length : src.length, pixelsSame: same });
  });
  return done;
}

module.exports = { fix: fix };
