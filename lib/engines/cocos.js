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

function files(dir, re, out) {
  var entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return out; }
  entries.forEach(function (e) {
    var full = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== "node_modules") files(full, re, out); }
    else if (re.test(e.name)) out.push(full);
  });
  return out;
}

// A node's own scale: 3.x _lscale, 2.x _trs (x, y at 7, 8) or older _scale / _scaleX.
function scaleOf(n) {
  if (n._lscale) return [n._lscale.x, n._lscale.y];
  if (n._trs && n._trs.array) return [n._trs.array[7], n._trs.array[8]];
  if (n._scale && typeof n._scale === "object") return [n._scale.x, n._scale.y];
  if (n._scaleX != null) return [n._scaleX, n._scaleY != null ? n._scaleY : n._scaleX];
  return [1, 1];
}
// A node's position, scale and whether it turns: 3.x _lpos/_lscale/_lrot, 2.x _trs (position at
// 0, 1, quaternion at 3–6, scale at 7, 8) or older _position/_scale. Null when the file does not
// hold it (a prefab placed inside this one keeps its transform in overrides).
function transformOf(n) {
  var turned = function (q) { return !!q && (Math.abs(q[0]) > 1e-4 || Math.abs(q[1]) > 1e-4 || Math.abs(q[2]) > 1e-4); };
  if (n._lpos) return { x: n._lpos.x, y: n._lpos.y, s: scaleOf(n), turned: turned(n._lrot && [n._lrot.x, n._lrot.y, n._lrot.z]) };
  if (n._trs && n._trs.array) { var a = n._trs.array; return { x: a[0], y: a[1], s: [a[7], a[8]], turned: turned([a[3], a[4], a[5]]) }; }
  if (n._position) return { x: n._position.x, y: n._position.y, s: scaleOf(n), turned: !!(n._rotationX || n._rotationY) };
  return null;
}
function comps(j, n) { return (n._components || []).map(function (c) { return c && j[c.__id__]; }).filter(Boolean); }
// The rectangle a mask clips to, in its node's own units: 2.x node _contentSize/_anchorPoint, 3.x
// UITransform. Inverted masks and 3.x graphics stencils (a drawn shape) clip to nothing known.
function maskRect(j, n, v) {
  var m = comps(j, n).filter(function (c) { return c.__type__ === "cc.Mask" && c._enabled !== false; })[0];
  if (!m || m._inverted || m._N$inverted || (v === 3 && m._type === 2)) return null;
  var ut = comps(j, n).filter(function (c) { return c.__type__ === "cc.UITransform"; })[0] || n;
  var cs = ut._contentSize, ap = ut._anchorPoint || { x: 0.5, y: 0.5 };
  if (!cs || !cs.width || !cs.height) return null;
  return { x0: -ap.x * cs.width, y0: -ap.y * cs.height, x1: (1 - ap.x) * cs.width, y1: (1 - ap.y) * cs.height };
}
// The skeleton node's scale on screen inside this file, and the nearest mask above it as a
// rectangle in skeleton units. The mask is left out when a node between them turns or its
// transform is not in this file.
function placeIn(j, id, v) {
  var chain = [], n = j[id];
  // The scene node's own scale is what the editor saved, not what the game draws with.
  while (n && n.__type__ !== "cc.Scene" && chain.length < 200) { chain.push(n); n = n._parent ? j[n._parent.__id__] : null; }
  if (!chain.length) return null;
  var sx = 1, sy = 1;
  chain.forEach(function (c) { var s = scaleOf(c); sx *= Math.abs(s[0]); sy *= Math.abs(s[1]); });
  // A node kept at scale 0 is grown by code; its size is unknown.
  if (!(sx > 0 && sy > 0)) return null;
  var clip = null, px = 0, py = 0, kx = 1, ky = 1;
  for (var k = 1; k < chain.length; k += 1) {
    var tf = transformOf(chain[k - 1]);
    if (!tf || tf.turned || !tf.s[0] || !tf.s[1]) break;
    // The skeleton's units in chain[k]'s units: p = (px, py) + (kx, ky) * q.
    px = tf.x + tf.s[0] * px; py = tf.y + tf.s[1] * py; kx *= tf.s[0]; ky *= tf.s[1];
    var r = maskRect(j, chain[k], v);
    if (!r) continue;
    var ax = (r.x0 - px) / kx, bx = (r.x1 - px) / kx, ay = (r.y0 - py) / ky, by = (r.y1 - py) / ky;
    var rect = { x0: Math.min(ax, bx), x1: Math.max(ax, bx), y0: Math.min(ay, by), y1: Math.max(ay, by) };
    clip = { rect: rect, w: Math.round((rect.x1 - rect.x0) * sx), h: Math.round((rect.y1 - rect.y0) * sy), node: chain[k]._name || "" };
    break;
  }
  return { scale: sx * sy, sx: sx, sy: sy, node: chain[0]._name || "", clip: clip };
}
// Every sp.Skeleton in the project's prefabs and scenes, by skeleton data uuid. Only the file that
// holds the component: a prefab placed inside another prefab or scene is not followed.
function placements(proj) {
  var by = {};
  files(path.join(proj.dir, "assets"), /\.(prefab|scene|fire)$/i, []).forEach(function (f) {
    var j;
    try { j = JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return; }
    if (!Array.isArray(j)) return;
    j.forEach(function (o) {
      if (!o || o.__type__ !== "sp.Skeleton" || o._enabled === false || !o.node) return;
      var ref = o._skeletonData || o._N$skeletonData, uuid = ref && ref.__uuid__;
      if (!uuid) return;
      var p = placeIn(j, o.node.__id__, proj.v);
      if (!p) return;
      p.file = path.relative(proj.dir, f).split(path.sep).join("/");
      // Animation cache mode: 0 REALTIME, 1 SHARED_CACHE, 2 PRIVATE_CACHE (2.x keeps both names).
      var mode = o._cacheMode != null ? o._cacheMode : o._N$_defaultCacheMode;
      p.cached = mode > 0;
      (by[uuid] = by[uuid] || []).push(p);
    });
  });
  return by;
}

// The first project script (assets/, .ts or .js) that calls one of these functions. Comments are
// taken out first; `function name(`, `name(): void {` and `name() {` are definitions, not calls.
function scriptCall(proj, names) {
  var list = files(path.join(proj.dir, "assets"), /\.(ts|js)$/i, []).filter(function (f) { return !/\.d\.ts$/i.test(f); }).sort();
  for (var i = 0; i < list.length; i += 1) {
    var text;
    try { text = fs.readFileSync(list[i], "utf8"); } catch (e) { continue; }
    if (!names.some(function (n) { return text.indexOf(n) >= 0; })) continue;
    text = text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
    for (var k = 0; k < names.length; k += 1) {
      var re = new RegExp("(^|[^\\w$.])" + names[k] + "\\s*\\(\\s*\\)\\s*([^\\s])?", "g"), m;
      while ((m = re.exec(text))) {
        var before = text.slice(Math.max(0, m.index - 20), m.index + m[1].length);
        if (/function\s*$/.test(before) || m[2] === "{" || m[2] === ":") continue;
        return { call: names[k], file: path.relative(proj.dir, list[i]).split(path.sep).join("/") };
      }
    }
  }
  return null;
}

function detect(input) {
  var proj = projectRoot(input);
  if (!proj) return null;
  var placed = null;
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
    // Where a skeleton file is used, for its areas on screen (null when no prefab or scene holds
    // it). Kept an upper bound over every use: the largest scale, and a mask only when every use
    // has one (then the rectangle around them all, named after the largest).
    placement: function (rel) {
      var uuid;
      try { uuid = JSON.parse(fs.readFileSync(path.join(input, rel) + ".meta", "utf8")).uuid; } catch (e) { return null; }
      if (!placed) placed = placements(proj);
      var ps = uuid && placed[uuid];
      if (!ps || !ps.length) return null;
      var top = ps.reduce(function (a, b) { return b.scale > a.scale ? b : a; });
      var clip = null;
      if (ps.every(function (p) { return p.clip; })) {
        var big = ps.reduce(function (a, b) { return b.clip.w * b.clip.h > a.clip.w * a.clip.h ? b : a; });
        var r = ps.reduce(function (u, p) { var q = p.clip.rect; return { x0: Math.min(u.x0, q.x0), y0: Math.min(u.y0, q.y0), x1: Math.max(u.x1, q.x1), y1: Math.max(u.y1, q.y1) }; }, { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
        clip = { rect: r, w: Math.round((r.x1 - r.x0) * top.sx), h: Math.round((r.y1 - r.y0) * top.sy), node: big.clip.node, file: big.file, skNode: big.node };
      }
      var cached = ps.filter(function (p) { return p.cached; });
      return { scale: top.scale, sx: top.sx, sy: top.sy, file: top.file, node: top.node, uses: ps.length, clip: clip,
        cached: cached.length ? cached.map(function (p) { return p.file; }).filter(function (f, i, a) { return a.indexOf(f) === i; }) : null,
        // Every use replays baked frames (no bones or vertices worked out per frame).
        allCached: cached.length === ps.length,
        all: ps.map(function (p) { return { file: p.file, node: p.node }; }) };
    },
    // A project script that turns off drawing alpha-0 attachments (thresholds runtime
    // zeroAlphaSkipCalls, for this engine): { call, file } or null. Only a call counts: comments and
    // the function's own definition are left out. The skip covers realtime skeletons only; a
    // skeleton kept in an animation cache mode by any prefab or scene still draws alpha 0.
    zeroAlphaSkip: function (list) {
      var kind = proj.v === 3 ? "cocos-3x" : "cocos-2x";
      var names = (list || []).filter(function (e) { return e && e.call && (!e.engine || e.engine === kind); }).map(function (e) { return e.call; });
      return names.length ? scriptCall(proj, names) : null;
    },
    zeroAlphaNote: function (z) { return "這個專案呼叫了 " + z.call + "()（" + z.file + "）：網頁版、即時模式的 Spine 不畫 alpha 剛好 0 的附件，alpha 大於 0 的照畫；設成動畫快取模式（SHARED_CACHE／PRIVATE_CACHE）的骨架也照畫。"; },
    // Before | after captures on a web build of a copy of the project (lib/capture.js).
    stage: function () { return require("./cocos-stage").stage(proj); },
    // 2.x audio .meta: downloadMode 1 is DOM Audio (an <audio> element, decoded as it plays).
    audioStreamed: function (rel) {
      if (proj.v !== 2) return false;
      try { return JSON.parse(fs.readFileSync(path.join(input, rel) + ".meta", "utf8")).downloadMode === 1; } catch (e) { return false; }
    }
  };
}

module.exports = { id: "cocos", detect: detect };
