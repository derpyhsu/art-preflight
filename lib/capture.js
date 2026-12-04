// Before | after captures for the cards that turn slots off (numbers.sweep): the engine adapter
// builds a stage (lib/engines/<engine>-stage.js), a local server serves it, a headless browser
// plays each card's samples with and without the card's slots, and saves stills and a video into
// <out>/captures/. The result goes into doc.captures for the report.
"use strict";
var fs = require("fs");
var path = require("path");
var http = require("http");
var cdp = require("./cdp");
var engines = require("./engines");

var TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".wasm": "application/wasm",
  ".css": "text/css", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".atlas": "text/plain", ".bin": "application/octet-stream", ".cconb": "application/octet-stream", ".webp": "image/webp", ".ttf": "font/ttf" };

// Serves dir; POST /save?name=<file> writes the body (raw bytes or a data URL) to saveDir/<file>.
function serve(dir, saveDir) {
  return new Promise(function (res) {
    var server = http.createServer(function (req, resp) {
      var u = new URL(req.url, "http://127.0.0.1");
      if (req.method === "POST" && u.pathname === "/save") {
        var name = path.basename(String(u.searchParams.get("name") || "")).replace(/[^\w.-]+/g, "_");
        var chunks = [];
        req.on("data", function (c) { chunks.push(c); });
        req.on("end", function () {
          var buf = Buffer.concat(chunks), head = buf.slice(0, 40).toString();
          if (/^data:[^;]+;base64,/.test(head)) buf = Buffer.from(buf.toString().replace(/^data:[^;]+;base64,/, ""), "base64");
          if (!name) { resp.writeHead(400); return resp.end(); }
          fs.writeFileSync(path.join(saveDir, name), buf);
          resp.writeHead(200, { "Content-Type": "text/plain" }); resp.end(name);
        });
        return;
      }
      var p = path.join(dir, decodeURIComponent(u.pathname));
      if (path.relative(dir, p).startsWith("..")) { resp.writeHead(403); return resp.end(); }
      try { if (fs.statSync(p).isDirectory()) p = path.join(p, "index.html"); } catch (e) { /* 404 below */ }
      fs.readFile(p, function (err, data) {
        if (err) { resp.writeHead(404); return resp.end(); }
        resp.writeHead(200, { "Content-Type": TYPES[path.extname(p).toLowerCase()] || "application/octet-stream", "Cache-Control": "no-store" });
        resp.end(data);
      });
    });
    server.listen(0, "127.0.0.1", function () { res(server); });
  });
}

// Which cards to capture: fill-layers and alpha-hidden with slots to turn off, P0 (high) only
// unless opts.all; opts.ids picks cards by id.
function pick(doc, opts) {
  var ids = opts.ids ? String(opts.ids).split(",").map(function (x) { return x.trim(); }) : null;
  return doc.findings.filter(function (f) {
    if (!f.numbers || !f.numbers.sweep || (f.rule !== "fill-layers" && f.rule !== "alpha-hidden")) return false;
    if (ids) return ids.indexOf(f.id) >= 0;
    return opts.all || f.level === "high";
  });
}

async function capture(root, doc, outDir, opts) {
  opts = opts || {};
  var log = opts.log || function (s) { console.error(s); };
  var result = { cards: {}, skipped: [], at: new Date().toISOString() };
  doc.captures = result;
  var cards = pick(doc, opts);
  if (!cards.length) { result.note = "沒有要截圖的卡片（只截 P0 的疊層、藏圖卡；--all 全部）"; return result; }
  var project = engines.detect(root);
  var st = project && project.stage ? project.stage() : null;
  if (!st) { result.note = "沒有認出引擎專案，不能截圖"; return result; }
  if (st.unsupported) { result.note = st.unsupported; return result; }
  var design = doc.design;
  if (!design) { result.note = "沒有設計解析度，不能截圖"; return result; }
  var built = await st.prepare({ creator: opts.creator, work: opts.work, reuse: opts.reuse, log: log });
  result.engine = "Cocos Creator " + st.version + " 網頁版";
  result.label = st.label;
  var capDir = path.join(outDir, "captures");
  fs.mkdirSync(capDir, { recursive: true });
  var server = await serve(built.dir, capDir), browser = null;
  try {
    browser = await cdp.launch({ browser: opts.browser, w: design.w, h: design.h });
    result.browser = path.basename(browser.exe, path.extname(browser.exe));
    var page = browser.page;
    await page.send("Page.navigate", { url: "http://127.0.0.1:" + server.address().port + "/index.html" });
    var ready = false;
    for (var i = 0; i < 240 && !ready; i += 1) {
      try { ready = await page.eval(st.ready, 10000); } catch (e) { /* loading */ }
      if (!ready) await new Promise(function (r) { setTimeout(r, 250); });
    }
    if (!ready) throw new Error("網頁版沒有啟動");
    await page.eval(st.page);
    // The bundles are the build's asset folders (2.x settings do not list them).
    var bundles = []; try { bundles = fs.readdirSync(path.join(built.dir, "assets"), { withFileTypes: true }).filter(function (e) { return e.isDirectory(); }).map(function (e) { return e.name; }); } catch (e) { /* none */ }
    var info = await page.eval("window.__stage.setup(" + JSON.stringify(bundles) + ")", 120000);
    if (info.canvas[0] !== design.w || info.canvas[1] !== design.h) log("畫布 " + info.canvas.join("×") + "，設計解析度 " + design.w + "×" + design.h);
    if (info.failed && info.failed.length) log("載不到的 bundle：" + info.failed.join("、"));
    for (var k = 0; k < cards.length; k += 1) {
      var f = cards[k], sw = f.numbers.sweep;
      var atF = sw.frames.filter(function (x) { return Math.abs(x.t - sw.at) < 1e-6; })[0];
      if (atF && atF.sheets - atF.after < 0.1) { result.skipped.push({ id: f.id, file: f.file, reason: "那一刻關掉後少不到 0.1 張" }); continue; }
      // The game keeps this skeleton in an animation cache mode, which draws alpha 0; the stage
      // plays it in realtime, where the project's alpha-0 skip would hide the difference.
      if (f.numbers.zeroAlpha && f.numbers.zeroAlpha.cached) { result.skipped.push({ id: f.id, file: f.file, reason: "遊戲裡是動畫快取模式（照畫 alpha 0），舞台只能用即時模式，專案的 alpha 0 不畫會讓改前改後看起來一樣" }); continue; }
      var plan = st.plan(f, root, project.placement ? project.placement(f.file) : null);
      if (plan.skip) { result.skipped.push({ id: f.id, file: f.file, reason: plan.skip }); continue; }
      log("截圖 " + (k + 1) + "/" + cards.length + "：" + f.file + " " + f.rule);
      var card = Object.assign({ id: f.id, anim: sw.anim, at: sw.at, step: sw.step, slots: sw.slots, frames: sw.frames, w: 360, video: { loops: 2 }, label: st.label }, plan);
      var r;
      try { r = await page.eval("window.__stage.capture(" + JSON.stringify(card) + ")", 600000); }
      catch (e) { result.skipped.push({ id: f.id, file: f.file, reason: "舞台出錯：" + String(e.message || e).split("\n")[0] }); continue; }
      if (r.error) { result.skipped.push({ id: f.id, file: f.file, reason: r.error }); continue; }
      var at = r.at || {}, rows = r.rows || [];
      var maxShare = rows.reduce(function (m, x) { return Math.max(m, x.diffShare); }, 0);
      var drawn = rows.reduce(function (m, x) { return Math.max(m, x.drawn || 0); }, 0);
      result.cards[f.id] = {
        file: f.file, rule: f.rule, prefab: r.prefabFile ? path.posix.basename(r.prefabFile) : null,
        // Not the prefab the numbers came from (its skeleton is swapped at load, or none holds it).
        otherPrefab: plan.want && r.prefabFile !== plan.want ? true : undefined, tried: r.tried && r.tried.length ? r.tried : undefined,
        node: r.node, scene: r.scene || undefined, anim: sw.anim, t: sw.at,
        before: r.before ? "captures/" + r.before : null, after: r.after ? "captures/" + r.after : null, beforeFull: r.beforeFull ? "captures/" + r.beforeFull : null, afterFull: r.afterFull ? "captures/" + r.afterFull : null,
        video: r.video && r.video.file ? "captures/" + r.video.file : null, videoSize: r.video && r.video.file ? r.video.w + "x" + r.video.h : null,
        sheets: at.sheets, sheetsAfter: at.after, diffPx: at.diffPx, diffShare: at.diffShare, drawsBefore: at.drawsBefore, drawsAfter: at.drawsAfter, trisBefore: at.trisBefore, trisAfter: at.trisAfter,
        frames: rows.length, maxDiffShare: maxShare, zeroFrames: rows.filter(function (x) { return x.diffPx === 0; }).length,
        offMissing: rows.reduce(function (m, x) { return Math.max(m, x.off - x.found); }, 0),
        control: r.control, drawn: drawn, drawnAt: at.drawn,
        // The diff counts only when the same moment drawn twice matched and some frame drew something.
        valid: r.control === 0 && drawn > 0.1,
        rows: rows.map(function (x) { return { t: x.t, sheets: x.sheets, after: x.after, diffShare: x.diffShare, drawn: x.drawn, drawsBefore: x.drawsBefore, drawsAfter: x.drawsAfter, trisBefore: x.trisBefore, trisAfter: x.trisAfter }; })
      };
    }
  } finally {
    if (browser) await browser.close();
    // Keep-alive sockets from the closed browser would hold the process open.
    if (server.closeAllConnections) server.closeAllConnections();
    server.close();
  }
  shrinkPngs(path.join(outDir, "captures"));
  return result;
}

// The browser's PNG encoder is quick, not small: each saved still is rewritten as the smallest
// lossless PNG (same pixels, lib/pngopt.js).
function shrinkPngs(dir) {
  var { recompress } = require("./pngopt");
  var names;
  try { names = fs.readdirSync(dir).filter(function (n) { return /\.png$/i.test(n); }); } catch (e) { return; }
  names.forEach(function (n) {
    var p = path.join(dir, n), buf = fs.readFileSync(p), small = recompress(buf);
    if (small && small.buf.length < buf.length) fs.writeFileSync(p, small.buf);
  });
}

module.exports = { capture: capture, pick: pick, serve: serve, shrinkPngs: shrinkPngs };
