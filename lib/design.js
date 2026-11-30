// Design resolution from the Cocos project the input folder sits in: Canvas _designResolution in
// 2.x scenes, general.designResolution in 3.x settings. Looks up to 6 folders above the input for
// the project root. Returns { w, h, source } or null; never guesses.
"use strict";
var fs = require("fs");
var path = require("path");

function projectRoot(dir) {
  for (var i = 0; i < 7 && dir; i += 1) {
    if (fs.existsSync(path.join(dir, "settings", "v2", "packages", "project.json"))) return { dir: dir, v: 3 };
    if (fs.existsSync(path.join(dir, "project.json")) && fs.existsSync(path.join(dir, "assets"))) return { dir: dir, v: 2 };
    var up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}

function scenes(dir, out) {
  var entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return out; }
  entries.forEach(function (e) {
    var full = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== "node_modules") scenes(full, out); }
    else if (/\.(fire|scene)$/i.test(e.name)) out.push(full);
  });
  return out;
}

function findDesign(input) {
  var proj = projectRoot(input);
  if (!proj) return null;
  if (proj.v === 3) {
    try {
      var j = JSON.parse(fs.readFileSync(path.join(proj.dir, "settings", "v2", "packages", "project.json"), "utf8"));
      var d = j.general && j.general.designResolution;
      if (d && d.width && d.height) return { w: d.width, h: d.height, source: "Cocos 3.x 專案設定" };
    } catch (e) { /* fall through to scenes */ }
  }
  var counts = {};
  scenes(path.join(proj.dir, "assets"), []).forEach(function (f) {
    var text;
    try { text = fs.readFileSync(f, "utf8"); } catch (e) { return; }
    var re = /"_designResolution"\s*:\s*\{[^}]*?"width"\s*:\s*(\d+)[^}]*?"height"\s*:\s*(\d+)/g, m;
    while ((m = re.exec(text))) { var k = m[1] + "x" + m[2]; counts[k] = (counts[k] || 0) + 1; }
  });
  var keys = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; });
  if (!keys.length) return null;
  var wh = keys[0].split("x").map(Number);
  return { w: wh[0], h: wh[1], source: "場景 Canvas" + (keys.length > 1 ? "（另有 " + keys.slice(1).join("、") + "，取最常出現的）" : "") };
}

module.exports = { findDesign: findDesign };
