#!/usr/bin/env node
// art-preflight CLI.
//   node cli.js check <folder> [--design WxH] [--out <dir>] [--fast]
//   node cli.js fix   <folder> [--out <dir>]
// Writes out/<utc>-<slug>/findings.json and report.html; fix also writes fixed/. Never writes into
// the input folder.
"use strict";
var fs = require("fs");
var path = require("path");
var { check } = require("./lib/check");
var { fix } = require("./lib/fix");
var { html } = require("./lib/report");

function main(argv) {
  var cmd = argv[0];
  var args = { _: [] };
  for (var i = 1; i < argv.length; i += 1) {
    if (argv[i].slice(0, 2) === "--") {
      var name = argv[i].slice(2);
      if (name === "fast") { args.fast = true; continue; }
      args[name] = argv[i + 1]; i += 1;
    }
    else args._.push(argv[i]);
  }
  var input = args._[0];
  if ((cmd !== "check" && cmd !== "fix") || !input) {
    console.log("usage: node cli.js check|fix <folder> [--design WxH] [--out <dir>] [--fast]");
    return 2;
  }
  var root = path.resolve(input);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) { console.error("不是資料夾：" + input); return 2; }

  var design = null;
  if (args.design) {
    var m = /^(\d+)\s*[x×*]\s*(\d+)$/i.exec(args.design);
    if (!m) { console.error("--design 要寫成 寬x高，例如 1280x720"); return 2; }
    design = { w: Number(m[1]), h: Number(m[2]), source: "--design 參數" };
  }
  var doc = check(root, { design: design, fast: !!args.fast });
  if (args.fast) doc.summary.push("--fast：沒有解碼 PNG，soft-downscale 和圖集透明邊沒有執行。");

  var stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  var slug = doc.input.name.replace(/[^\w.-]+/g, "-").slice(0, 40) || "input";
  var outDir = path.resolve(args.out || path.join(__dirname, "out"), stamp + "-" + slug);
  var rel = path.relative(root, outDir);
  if (!rel.startsWith("..") && !path.isAbsolute(rel)) { console.error("輸出資料夾不能在輸入資料夾裡面"); return 2; }
  fs.mkdirSync(outDir, { recursive: true });

  if (cmd === "fix") {
    var last = 0;
    doc.fixed = fix(root, doc, outDir, { progress: function (i, n) {
      var now = Date.now();
      if (process.stderr.isTTY && (now - last > 500 || i === n)) { last = now; process.stderr.write("\rfix " + i + "/" + n + (i === n ? "\n" : "")); }
    } });
    var ok = doc.fixed.filter(function (x) { return x.pixelsSame; });
    var saved = ok.reduce(function (s, x) { return s + x.before - x.after; }, 0);
    var nMeta = ok.filter(function (x) { return x.steps.indexOf("metadata") >= 0; }).length;
    var nPng = ok.filter(function (x) { return x.steps.some(function (s) { return /^recompress/.test(s); }); }).length;
    doc.summary.push("fix：寫出 " + ok.length + " 個檔案到 fixed/（拿掉中繼資料 " + nMeta + " 個、PNG 重新壓縮 " + nPng + " 個），共少了 " + (saved >= 1048576 ? Math.round(saved / 104857.6) / 10 + " MB" : Math.round(saved / 1024) + " KB") + "，解碼後像素逐位元組相同" + (ok.length < doc.fixed.length ? "；" + (doc.fixed.length - ok.length) + " 個比對不同，沒有寫出" : "") + "。");
  }

  fs.writeFileSync(path.join(outDir, "findings.json"), JSON.stringify(doc, null, 2));
  fs.writeFileSync(path.join(outDir, "report.html"), html(doc));
  doc.summary.forEach(function (s) { console.log("- " + s); });
  console.log("findings: " + path.join(outDir, "findings.json"));
  console.log("report:   " + path.join(outDir, "report.html"));
  if (cmd === "fix") console.log("fixed:    " + path.join(outDir, "fixed"));
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { main: main };
