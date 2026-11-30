// Walks the input folder and sorts files by kind. Paths come out relative to the input root with
// forward slashes. Cocos side folders (library, temp, build, local, node_modules) and .meta files
// are skipped.
"use strict";
var fs = require("fs");
var path = require("path");

var SKIP_DIRS = { ".git": 1, node_modules: 1, library: 1, temp: 1, local: 1, build: 1, profiles: 1, out: 1 };
var IMAGE = { ".png": 1, ".jpg": 1, ".jpeg": 1, ".webp": 1 };
var AUDIO = { ".mp3": 1, ".ogg": 1, ".opus": 1, ".wav": 1, ".m4a": 1, ".aac": 1 };

function walk(root) {
  var files = { images: [], atlases: [], skeletons: [], audio: [], other: 0 };
  (function visit(dir) {
    var entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    entries.forEach(function (e) {
      var full = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP_DIRS[e.name]) visit(full); return; }
      if (!e.isFile()) return;
      var ext = path.extname(e.name).toLowerCase();
      if (ext === ".meta") return;
      var rel = path.relative(root, full).split(path.sep).join("/");
      if (IMAGE[ext]) files.images.push(rel);
      else if (ext === ".atlas" || /\.atlas\.txt$/i.test(e.name)) files.atlases.push(rel);
      else if (AUDIO[ext]) files.audio.push(rel);
      else if (ext === ".json" && isSkeleton(full)) files.skeletons.push(rel);
      else files.other += 1;
    });
  })(root);
  return files;
}

// A Spine JSON export starts with a "skeleton" object; Cocos asset JSON does not.
function isSkeleton(full) {
  try {
    var fd = fs.openSync(full, "r");
    var head = Buffer.alloc(200);
    var n = fs.readSync(fd, head, 0, 200, 0);
    fs.closeSync(fd);
    return /^\s*\{\s*"skeleton"\s*:/.test(head.toString("utf8", 0, n));
  } catch (e) { return false; }
}

// What the input folder is, from the folder itself or its parent (for a Cocos project's assets/).
function kindOf(root) {
  var has = function (dir, name) { return fs.existsSync(path.join(dir, name)); };
  var dirs = [root, path.dirname(root)];
  for (var i = 0; i < dirs.length; i += 1) {
    if (has(dirs[i], path.join("settings", "v2"))) return "cocos-3x";
    if (has(dirs[i], "project.json") && has(dirs[i], "assets")) return "cocos-2x";
  }
  return null;
}

module.exports = { walk: walk, kindOf: kindOf };
