// A headless Chrome or Edge driven over the DevTools protocol, with nothing to install: Node 22+
// has WebSocket built in. One page; a throwaway profile folder removed on close.
"use strict";
var fs = require("fs");
var os = require("os");
var path = require("path");
var cp = require("child_process");

function findBrowser(override) {
  var list = [override, process.env.ART_PREFLIGHT_BROWSER].filter(Boolean);
  if (process.platform === "win32") {
    var pf = [process.env["ProgramFiles"], process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA].filter(Boolean);
    pf.forEach(function (d) { list.push(path.join(d, "Google", "Chrome", "Application", "chrome.exe")); });
    pf.forEach(function (d) { list.push(path.join(d, "Microsoft", "Edge", "Application", "msedge.exe")); });
  } else if (process.platform === "darwin") {
    list.push("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge");
  } else {
    list.push("/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge");
  }
  return list.filter(function (p) { try { return fs.statSync(p).isFile(); } catch (e) { return false; } })[0] || null;
}

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

// { page: { send(method, params), eval(expression, timeoutMs) }, close() }
async function launch(opts) {
  if (typeof WebSocket === "undefined") throw new Error("需要 Node 22 以上（內建 WebSocket）");
  var exe = findBrowser(opts.browser);
  if (!exe) throw new Error("找不到 Chrome 或 Edge；用 --browser <路徑> 指定");
  var profile = fs.mkdtempSync(path.join(os.tmpdir(), "art-preflight-browser-"));
  var child = cp.spawn(exe, ["--headless=new", "--remote-debugging-port=0", "--user-data-dir=" + profile, "--no-first-run", "--no-default-browser-check",
    "--mute-audio", "--autoplay-policy=no-user-gesture-required", "--hide-scrollbars", "--window-size=" + opts.w + "," + opts.h, "about:blank"], { stdio: "ignore" });
  var closed = false;
  var close = async function () {
    if (closed) return;
    closed = true;
    try { ws && ws.close(); } catch (e) { /* already gone */ }
    if (process.platform === "win32") { try { cp.execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch (e) { /* exited */ } }
    else { try { child.kill("SIGKILL"); } catch (e) { /* exited */ } }
    for (var i = 0; i < 20; i += 1) { try { fs.rmSync(profile, { recursive: true, force: true }); break; } catch (e) { await sleep(250); } }
  };
  var ws = null;
  try {
    var portFile = path.join(profile, "DevToolsActivePort"), lines = null;
    for (var i = 0; i < 100 && !lines; i += 1) {
      try { var t = fs.readFileSync(portFile, "utf8").trim().split(/\r?\n/); if (t.length >= 2) lines = t; } catch (e) { /* not yet */ }
      if (!lines) await sleep(100);
    }
    if (!lines) throw new Error("瀏覽器沒有開出除錯埠：" + exe);
    ws = new WebSocket("ws://127.0.0.1:" + lines[0] + lines[1]);
    await new Promise(function (res, rej) { ws.onopen = res; ws.onerror = function () { rej(new Error("連不上瀏覽器")); }; });
    var seq = 0, waiting = {};
    ws.onmessage = function (ev) {
      var m = JSON.parse(typeof ev.data === "string" ? ev.data : Buffer.from(ev.data).toString());
      if (m.id && waiting[m.id]) { var w = waiting[m.id]; delete waiting[m.id]; if (m.error) w.rej(new Error(m.error.message)); else w.res(m.result); }
    };
    var send = function (method, params, sessionId) {
      return new Promise(function (res, rej) { seq += 1; waiting[seq] = { res: res, rej: rej }; ws.send(JSON.stringify({ id: seq, method: method, params: params || {}, sessionId: sessionId })); });
    };
    var target = await send("Target.createTarget", { url: "about:blank" });
    var sid = (await send("Target.attachToTarget", { targetId: target.targetId, flatten: true })).sessionId;
    var page = {
      send: function (method, params) { return send(method, params, sid); },
      // The value of an expression (a promise is awaited), or throws with the page's error.
      eval: async function (expression, timeoutMs) {
        var r = await Promise.race([
          send("Runtime.evaluate", { expression: expression, awaitPromise: true, returnByValue: true }, sid),
          sleep(timeoutMs || 120000).then(function () { throw new Error("頁面逾時：" + expression.slice(0, 60)); })
        ]);
        if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
        return r.result.value;
      }
    };
    await page.send("Emulation.setDeviceMetricsOverride", { width: opts.w, height: opts.h, deviceScaleFactor: 1, mobile: false });
    return { page: page, close: close, exe: exe };
  } catch (e) {
    await close();
    throw e;
  }
}

module.exports = { launch: launch, findBrowser: findBrowser };
