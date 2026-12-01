// Cocos Creator 2.x and 3.x. Detected by project.json + assets/ (2.x) or settings/v2 (3.x), from
// the input folder up to 6 folders above it. Design resolution: general.designResolution in 3.x
// settings, else the most common Canvas _designResolution in scenes. Never guesses.
"use strict";
var fs = require("fs");
var path = require("path");

var SKIP = ["library", "temp", "local", "build", "profiles", "settings", "extensions", "packages"];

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

function design(proj) {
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

function detect(input) {
  var proj = projectRoot(input);
  if (!proj) return null;
  return {
    kind: proj.v === 3 ? "cocos-3x" : "cocos-2x",
    root: proj.dir,
    skipDirs: SKIP,
    design: function () { return design(proj); },
    // Engine words for the generic risk codes in lib/catalog.js.
    riskNotes: {
      "moves-path": "Cocos：搬檔、改名請在編輯器裡做，或連同 .meta 一起搬，uuid 才不會變、引用才不會斷。",
      "changes-image-size": "Cocos：Sprite 的 sizeMode 是 TRIMMED 或 RAW 時，節點會跟著圖的尺寸變大小；九宮格要重設 border。",
      "code-may-control": "Cocos：slot 名稱可能寫在程式（findSlot、findBone、setAttachment、setSkin），也可能存在場景或 prefab 的元件欄位裡綁定；兩邊都要搜。",
      "assumes-zero-alpha-drawn": "Cocos 2.x 網頁版的 Spine 會畫 alpha 0 的附件；原生版會跳過 alpha 剛好 0 的。"
    },
    // Where the engine sets what an action changes.
    actionNotes: proj.v === 2 ? { "stream-bgm": "Cocos 2.x：在資源管理器選這個音效，屬性檢查器的 Load Mode 改成 DOM Audio。" } : {},
    // 2.x audio .meta: downloadMode 1 is DOM Audio (an <audio> element, decoded as it plays).
    audioStreamed: function (rel) {
      if (proj.v !== 2) return false;
      try { return JSON.parse(fs.readFileSync(path.join(input, rel) + ".meta", "utf8")).downloadMode === 1; } catch (e) { return false; }
    }
  };
}

module.exports = { id: "cocos", detect: detect };
