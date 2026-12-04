// The stage for before | after captures on Cocos Creator 2.x and 3.x: a copy of the project (never
// the project itself) built for the web with the project's own Creator version, and a plan per card.
// The page side is cocos-stage-page.js (both versions).
"use strict";
var fs = require("fs");
var os = require("os");
var path = require("path");
var cp = require("child_process");
var crypto = require("crypto");

// Not copied: generated folders and editor add-ons; on 3.x also the project's own scripts (they
// need packages the copy does not have). 2.x keeps them: its serializer fails on prefabs whose
// scripts are missing, and the page leaves the game's components out.
var SKIP_TOP = ["library", "temp", "build", "local", "profiles", "node_modules", ".git", "extensions", "build-templates", "preview-template", "native", "packages"];
var SCRIPT = /\.(ts|js|mjs|cjs|tsx|jsx)(\.meta)?$/i;
// Auto-atlas settings: packing them is slow and can crash the 2.x build worker; the stage draws
// Spine, whose atlases are its own.
var AUTOATLAS = /\.pac(\.meta)?$/i;

function creatorVersion(dir) {
  try { var p = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")); if (p.creator && p.creator.version) return String(p.creator.version); } catch (e) { /* none */ }
  try { var j = JSON.parse(fs.readFileSync(path.join(dir, "project.json"), "utf8")); if (j.version) return String(j.version); } catch (e) { /* none */ }
  return null;
}

function findCreator(ver, override) {
  var list = [override, process.env.ART_PREFLIGHT_CREATOR].filter(Boolean);
  if (ver) {
    if (process.platform === "win32") {
      [process.env.ProgramData || "C:\\ProgramData", process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean).forEach(function (d) {
        list.push(path.join(d, "cocos", "editors", "Creator", ver, "CocosCreator.exe"));
      });
      // Older installers: a folder per version at the drive root.
      ["C:", "D:"].forEach(function (d) { list.push(path.join(d + "\\", "CocosCreator_" + ver, "CocosCreator.exe")); });
    } else if (process.platform === "darwin") {
      list.push("/Applications/Cocos/Creator/" + ver + "/CocosCreator.app/Contents/MacOS/CocosCreator");
    }
  }
  return list.filter(function (p) { try { return fs.statSync(p).isFile(); } catch (e) { return false; } })[0] || null;
}

// At the top only assets/, settings/ and loose files (project.json, package.json, tsconfig).
function copyTree(src, dest, top, keepScripts) {
  fs.mkdirSync(dest, { recursive: true });
  fs.readdirSync(src, { withFileTypes: true }).forEach(function (e) {
    if (top && (SKIP_TOP.indexOf(e.name) >= 0 || (e.isDirectory() && e.name !== "assets" && e.name !== "settings"))) return;
    var s = path.join(src, e.name), d = path.join(dest, e.name);
    if (e.isDirectory()) copyTree(s, d, false, keepScripts);
    else if (e.isFile() && !(!top && ((!keepScripts && SCRIPT.test(e.name)) || AUTOATLAS.test(e.name)))) fs.copyFileSync(s, d);
  });
}

function stage(proj) {
  var ver = creatorVersion(proj.dir);
  var v2 = proj.v === 2;
  return {
    version: ver,
    label: "prefab 單獨播放／網頁版",
    // Copy and build; the copy keeps library/ between runs so Creator imports only what changed.
    prepare: async function (opts) {
      var log = opts.log || function () {};
      var exe = findCreator(ver, opts.creator);
      if (!exe) throw new Error("找不到 Cocos Creator " + (ver || "") + "；用 --creator <CocosCreator 執行檔> 指定");
      var work = path.resolve(opts.work || path.join(os.tmpdir(), "art-preflight-stage", path.basename(proj.dir) + "-" + crypto.createHash("sha1").update(proj.dir).digest("hex").slice(0, 8)));
      var rel = path.relative(proj.dir, work);
      if (!rel.startsWith("..") && !path.isAbsolute(rel)) throw new Error("暫存資料夾不能在專案裡面");
      var web = path.join(work, "build", "web-mobile");
      if (opts.reuse && fs.existsSync(path.join(web, "index.html"))) { log("沿用上次的建置：" + web); return { dir: web, work: work, creator: exe }; }
      ["assets", "settings", "build"].forEach(function (d) { fs.rmSync(path.join(work, d), { recursive: true, force: true }); });
      log("複製專案到 " + work);
      copyTree(proj.dir, work, true, v2);
      log("建置網頁版（Cocos Creator " + ver + "，第一次約 1–3 分鐘）");
      var logFile = path.join(work, "build.log");
      await new Promise(function (res) {
        var out = fs.openSync(logFile, "w");
        var child = cp.spawn(exe, [v2 ? "--path" : "--project", work, "--build", "platform=web-mobile;debug=true;md5Cache=false;sourceMaps=false"], { stdio: ["ignore", out, out] });
        var timer = setTimeout(function () { try { child.kill(); } catch (e) { /* gone */ } }, opts.buildTimeoutMs || 20 * 60 * 1000);
        child.on("exit", function () { clearTimeout(timer); fs.closeSync(out); res(); });
        child.on("error", function () { clearTimeout(timer); fs.closeSync(out); res(); });
      });
      if (!fs.existsSync(path.join(web, "index.html"))) throw new Error("建置失敗，看 " + logFile);
      return { dir: web, work: work, creator: exe };
    },
    page: fs.readFileSync(path.join(__dirname, "cocos-stage-page.js"), "utf8"),
    // The stage is ready when the engine and its Spine module are up.
    ready: v2 ? "!!(window.cc && window.sp && cc.director && cc.director.getScene() && cc.director.getScene().getComponentInChildren(cc.Canvas))" : "(async function () { if (!window.cc || !cc.director || !cc.director.getScene() || !cc.director.getScene().getComponentInChildren(cc.Canvas)) return false; if (!window.__sp) { var m = await System.import('cc'); window.__sp = m.sp; } return !!window.__sp; })()",
    // What the page needs for one card: the prefab the numbers came from (the one with the mask
    // when there is one), the skeleton by its uuid, and the card's own samples.
    plan: function (f, input, placement) {
      var uuid = function (file) { try { return JSON.parse(fs.readFileSync(file + ".meta", "utf8")).uuid; } catch (e) { return null; } };
      var skel = uuid(path.join(input, f.file));
      if (!skel) return { skip: "讀不到骨架的 .meta" };
      if (!placement) return { prefabs: [], skeleton: skel };
      var want = placement.clip ? placement.clip.file : placement.file, seen = {};
      var uses = (placement.all || []).filter(function (u) { var k = u.file + "|" + u.node; if (!/\.prefab$/i.test(u.file) || seen[k]) return false; seen[k] = 1; return true; })
        .sort(function (a, b) { return (b.file === want) - (a.file === want); });
      // Only in scenes: the skeleton alone, at the scene's scale and inside its mask.
      if (!uses.length) return { prefabs: [], skeleton: skel, want: want, scene: { file: path.basename(want), sx: placement.sx, sy: placement.sy, clip: placement.clip ? placement.clip.rect : null } };
      var prefabs = uses.map(function (u) { return { uuid: uuid(path.join(proj.dir, u.file)), file: u.file, node: u.node }; }).filter(function (u) { return u.uuid; });
      return { prefabs: prefabs, want: want, skeleton: skel };
    }
  };
}

module.exports = { stage: stage, creatorVersion: creatorVersion, findCreator: findCreator };
