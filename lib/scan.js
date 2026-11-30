// Walks the input folder and sorts files by kind. Paths come out relative to the input root with
// forward slashes. Always skipped: .git, node_modules, out, and .meta files (Cocos and Unity
// sidecars). An engine adapter can add folders to skip at its project's root (see engines/).
"use strict";
var fs = require("fs");
var path = require("path");
var { looksLikeSheet } = require("./sheets");

var SKIP_DIRS = { ".git": 1, node_modules: 1, out: 1 };
var IMAGE = { ".png": 1, ".jpg": 1, ".jpeg": 1, ".webp": 1 };
var AUDIO = { ".mp3": 1, ".ogg": 1, ".opus": 1, ".wav": 1, ".m4a": 1, ".aac": 1 };

// project: an engine adapter's project or null. Its skipDirs apply only directly under its root.
function walk(root, project) {
  var skipAt = project ? path.resolve(project.root) : null;
  var skipNames = {};
  (project ? project.skipDirs : []).forEach(function (n) { skipNames[n] = 1; });
  var files = { images: [], atlases: [], sheets: [], skeletons: [], audio: [], other: 0 };
  (function visit(dir) {
    var entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    entries.forEach(function (e) {
      var full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (SKIP_DIRS[e.name]) return;
        if (skipNames[e.name] && path.resolve(dir) === skipAt) return;
        visit(full); return;
      }
      if (!e.isFile()) return;
      var ext = path.extname(e.name).toLowerCase();
      if (ext === ".meta") return;
      var rel = path.relative(root, full).split(path.sep).join("/");
      if (IMAGE[ext]) files.images.push(rel);
      else if (ext === ".atlas" || /\.atlas\.txt$/i.test(e.name)) files.atlases.push(rel);
      else if (AUDIO[ext]) files.audio.push(rel);
      else if (ext === ".plist") files.sheets.push(rel);
      else if (ext === ".json") { var k = jsonKind(full); if (k === "skeleton") files.skeletons.push(rel); else if (k === "sheet") files.sheets.push(rel); else files.other += 1; }
      else files.other += 1;
    });
  })(root);
  return files;
}

// A Spine JSON export starts with a "skeleton" object. A sprite-sheet JSON has "frames", "textures",
// "meta" or "file" near its start or end (sheets.js decides for sure).
function jsonKind(full) {
  try {
    var fd = fs.openSync(full, "r");
    var size = fs.fstatSync(fd).size;
    var head = Buffer.alloc(Math.min(400, size));
    fs.readSync(fd, head, 0, head.length, 0);
    var tail = Buffer.alloc(Math.min(400, size));
    fs.readSync(fd, tail, 0, tail.length, size - tail.length);
    fs.closeSync(fd);
    var h = head.toString("utf8").replace(/^\uFEFF/, "");
    if (/^\s*\{\s*"skeleton"\s*:/.test(h)) return "skeleton";
    if (looksLikeSheet(h, tail.toString("utf8"))) return "sheet";
  } catch (e) { /* not readable as JSON */ }
  return null;
}

module.exports = { walk: walk };
