// report.html from a findings.json object. Self-contained, Traditional Chinese.
// Every row leads with what changes after the fix (outcome), then where, why, what a player sees,
// risks and how to fix it. The words come from lib/catalog.js; the numbers from the findings.
// A switch shows the artist's view, the developer's view, or both.
"use strict";
var { RULES, RISKS, ACTIONS, SAFETY, OWNER } = require("./catalog");

var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
var ORDER = ["fill-layers", "alpha-hidden", "batch-breaks", "setup-pose-hidden", "static-slots", "texture-size", "atlas-usage", "soft-downscale", "audio-size", "image-metadata", "locale-duplicates"];
var CERT = { exact: "實際數字", estimate: "估算", upper: "最多（上限）" };
var KIND = { fill: "掉幀", draws: "掉幀", glitch: "畫面瑕疵", memory: "記憶體", download: "下載" };
var PRIO = { P0: "P0：明顯掉幀，或圖可能顯示不出來", P1: "P1：記憶體、下載量大，或畫面會閃", P2: "P2：影響較小的掉幀因素，或記憶體、下載量中等", P3: "P3：順手可改" };
var r1 = function (x) { return Math.round(x * 10) / 10; };
var kb = function (b) { return b >= 1048576 ? r1(b / 1048576) + " MB" : Math.round(b / 1024) + " KB"; };

// Rough rank for "看這幾條": frame-rate first, then memory, then download.
function weight(f) {
  var o = f.outcome || {};
  var lv = (3 - Number(String(f.priority || "P3").slice(1))) * 1000;
  if (o.kind === "fill") return lv + 300 + (o.layers || 0) * 10;
  if (o.kind === "draws") return lv + 280 + (o.from || 0);
  if (o.kind === "memory") return lv + 200 + (o.mb || 0);
  if (o.kind === "glitch") return lv + 150 + (o.layers || 0) * 10;
  return lv + 100 + (o.bytes || 0) / 1048576;
}

function row(f, doc) {
  var c = RULES[f.rule] || {};
  var notes = doc.riskNotes || {};
  var risks = (f.risks || []).map(function (k) {
    var r = RISKS[k] || {};
    return (r.art ? '<li class="r-art">' + esc(r.art) + "</li>" : "") + (r.rd ? '<li class="r-rd">' + esc(r.rd) + (notes[k] ? "<br>" + esc(notes[k]) : "") + "</li>" : (notes[k] ? '<li class="r-rd">' + esc(notes[k]) + "</li>" : ""));
  }).join("");
  var acts = (f.actions || []).map(function (a) {
    return "<li>" + esc(ACTIONS[a.action] || a.action) + (a.auto ? '：<code>node cli.js apply &lt;資料夾&gt; --ids ' + esc(f.id) + "</code>" : "") + "</li>";
  }).join("");
  var place = f.template ? f.template + "（" + f.variants.length + " 個語系：" + f.variants.join("、") + "）" : f.file;
  var same = f.numbers && f.numbers.sameAs ? "；另有 " + f.numbers.sameAs.length + " 份內容相同：" + f.numbers.sameAs.slice(0, 5).join("、") : "";
  return '<details class="f" data-owner="' + esc(f.owner || "art") + '"><summary>' +
    '<span class="lv ' + esc(f.priority || "P3") + '" title="' + esc(PRIO[f.priority] || "") + '">' + esc(f.priority || "P3") + "</span>" +
    '<span class="kind">' + esc(KIND[(f.outcome || {}).kind] || "") + "</span>" +
    '<span class="out">' + esc((f.outcome || {}).text || f.title) + "</span>" +
    '<span class="sub">' + esc(f.title) + "</span>" +
    '<code class="path">' + esc(place) + esc(same) + "</code></summary>" +
    '<dl>' +
    "<dt>在哪</dt><dd>" + esc(f.detail) + (f.where && f.where.anim ? "<br>動畫：<code>" + esc(f.where.anim) + "</code>" + (f.where.t != null ? "，第 " + esc(f.where.t) + " 秒" : "") : "") + "</dd>" +
    "<dt>為什麼</dt><dd>" + esc(c.why) + "</dd>" +
    "<dt>玩家會看到</dt><dd>" + esc(c.player) + "</dd>" +
    (risks ? "<dt>改之前注意</dt><dd><ul>" + risks + "</ul></dd>" : "") +
    '<dt class="r-art">美術怎麼改</dt><dd class="r-art">' + esc(c.art) + "</dd>" +
    '<dt class="r-rd">RD 怎麼做</dt><dd class="r-rd">' + esc(c.rd) + "</dd>" +
    (acts ? "<dt>可用的動作</dt><dd><ul>" + acts + "</ul></dd>" : "") +
    "<dt>數字</dt><dd>" + esc(CERT[f.certainty] || "") + (f.overlaps ? "；跟 " + f.overlaps.map(function (x) { return (RULES[x] || {}).name || x; }).join("、") + " 的可省量重疊，不能相加" : "") + "；負責：" + esc(OWNER[f.owner] || "美術") + "；編號 <code>" + esc(f.id) + "</code></dd>" +
    "</dl></details>";
}

function html(doc) {
  var card = function (k, v, n) { return '<div class="card"><span class="k">' + esc(k) + '</span><span class="v">' + esc(v) + "</span>" + (n ? '<span class="n">' + esc(n) + "</span>" : "") + "</div>"; };
  var fixed = doc.fixed ? doc.fixed.filter(function (x) { return x.pixelsSame && x.after < x.before; }) : null;
  var fixedBytes = fixed ? fixed.reduce(function (s, x) { return s + x.before - x.after; }, 0) : 0;
  var rt = doc.runtime || { downloadMbps: 9, downloadLabel: "Fast 4G" };
  var secOf = function (b) { return r1(b * 8 / (rt.downloadMbps * 1e6)); };

  var top = doc.findings.slice().sort(function (a, b) { return weight(b) - weight(a); }).slice(0, 10);
  var byRule = ORDER.filter(function (r) { return (doc.checked || ORDER).indexOf(r) >= 0 || doc.findings.some(function (f) { return f.rule === r; }); }).map(function (r) {
    var rows = doc.findings.filter(function (f) { return f.rule === r; }).sort(function (a, b) { return weight(b) - weight(a); });
    var c = RULES[r] || { name: r };
    return '<section><h2>' + esc(c.name) + ' <span class="cnt">' + (rows.length ? rows.length + " 條" : "已檢查，0 條") + "</span></h2>" + (rows.length ? rows.map(function (f) { return row(f, doc); }).join("") : "") + "</section>";
  }).join("");
  var files = {};
  doc.findings.forEach(function (f) { var k = f.template || f.file; (files[k] = files[k] || []).push(f); });
  var byFile = Object.keys(files).sort(function (a, b) {
    return Math.max.apply(null, files[b].map(weight)) - Math.max.apply(null, files[a].map(weight));
  }).map(function (k) {
    return "<section><h2><code>" + esc(k) + '</code> <span class="cnt">' + files[k].length + " 條</span></h2>" + files[k].map(function (f) { return row(f, doc); }).join("") + "</section>";
  }).join("");

  var fixSection = fixed ? "<section><h2>已經無損修好的檔案 <span class=\"cnt\">" + fixed.length + " 個</span></h2>" +
    '<p class="lead">' + (fixed.length ? "下載少 " + esc(kb(fixedBytes)) + "，" + esc(rt.downloadLabel) + " 約快 " + esc(secOf(fixedBytes)) + " 秒。畫面像素逐位元組相同、記憶體不變。直接用 <code>fixed/</code> 裡的檔案覆蓋原檔（路徑相同），不用重新打包或改 Spine。" : "沒有可以無損變小的檔案。") + "</p>" +
    (fixed.length ? '<div class="scroll"><table><thead><tr><th>檔案</th><th>前</th><th>後</th><th>做了什麼</th></tr></thead><tbody>' + fixed.sort(function (a, b) { return (b.before - b.after) - (a.before - a.after); }).map(function (x) {
      return "<tr><td><code>" + esc(x.file) + "</code></td><td>" + esc(kb(x.before)) + "</td><td>" + esc(kb(x.after)) + "</td><td>" + esc(x.steps.map(function (s) { return s === "metadata" ? "拿掉編輯紀錄" : s.indexOf("recompress") === 0 ? "重新壓縮" : s; }).join("、")) + "</td></tr>";
    }).join("") + "</tbody></table></div>" : "") + "</section>" : "";

  var t = doc.totals;
  return '<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>art-preflight ' + esc(doc.input.name) + '</title><style>' +
    ':root{--bg:#f6f5f2;--surface:#fff;--fg:#22252b;--muted:#5d6470;--line:#dcdad4;--accent:#b3541e;--high:#b42318;--note:#9a6a00}' +
    '@media (prefers-color-scheme:dark){:root{--bg:#17191d;--surface:#1f2228;--fg:#e8e6e1;--muted:#a2a8b3;--line:#343842;--accent:#e8925c;--high:#f97066;--note:#e0b24f}}' +
    'body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.7 "Noto Sans TC","Microsoft JhengHei",system-ui,sans-serif}' +
    '.wrap{max-width:1100px;margin:0 auto;padding:32px 16px 64px;display:grid;gap:20px}h1{margin:0;font-size:26px}h2{margin:0 0 8px;font-size:18px}' +
    '.cnt,.n{color:var(--muted);font-weight:400;font-size:13px}.note{color:var(--muted);font-size:13px;margin:4px 0}.lead{margin:0 0 10px}' +
    '.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}.card{background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:10px 14px;display:grid}' +
    '.k{color:var(--muted);font-size:13px}.v{font-size:20px;font-weight:600;font-variant-numeric:tabular-nums}' +
    'section{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:18px}ul{margin:0;padding-left:1.3em}' +
    '.bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.bar button{font:inherit;font-size:14px;padding:4px 12px;border-radius:999px;border:1px solid var(--line);background:var(--surface);color:var(--fg);cursor:pointer}.bar button[aria-pressed=true]{border-color:var(--accent);color:var(--accent);font-weight:600}' +
    'details.f{border-top:1px solid var(--line);padding:8px 0}details.f summary{cursor:pointer;display:flex;flex-wrap:wrap;gap:4px 10px;align-items:baseline}' +
    '.out{font-weight:600}.sub{color:var(--muted);font-size:13px;flex-basis:100%}.path{flex-basis:100%;color:var(--muted)}' +
    'dl{display:grid;grid-template-columns:7em 1fr;gap:4px 12px;margin:8px 0 4px}dt{color:var(--muted);font-size:13px}dd{margin:0}' +
    '@media (max-width:640px){dl{grid-template-columns:1fr}}' +
    '.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:14px}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line);vertical-align:top}th{color:var(--muted);font-weight:500;font-size:13px}' +
    'code{font-family:ui-monospace,Consolas,monospace;font-size:.85em;overflow-wrap:anywhere}.lv,.kind{font-size:12px;padding:1px 8px;border-radius:999px;border:1px solid currentColor;white-space:nowrap}.lv{font-weight:600}.lv.P0{color:var(--high)}.lv.P1{color:var(--accent)}.lv.P2{color:var(--note)}.lv.P3{color:var(--muted)}.kind{color:var(--muted)}' +
    '#byrule,#byfile{display:grid;gap:20px}body[data-role=art] .r-rd,body[data-role=rd] .r-art{display:none}body[data-view=rule] #byfile,body[data-view=file] #byrule{display:none}' +
    '</style></head><body data-role="all" data-view="rule"><div class="wrap"><header><h1>art-preflight：' + esc(doc.input.name) + "</h1>" +
    '<p class="note">art-preflight ' + esc(doc.version) + "。只讀檔案，不改原始檔。每條先寫「改了之後會怎樣」。標「估算」的是只看 Spine 檔算出來的，看不到程式在執行時做的事；實際 FPS、載入、記憶體請用 slot-page-perf 量。下載時間按 " + esc(rt.downloadLabel) + " 換算。要不要改由美術和 RD 決定。</p><p class=\"note\">P0：明顯掉幀，或圖可能顯示不出來。P1：記憶體、下載量大，或畫面會閃。P2：影響較小的掉幀因素，或記憶體、下載量中等。P3：順手可改。</p></header>" +
    '<div class="cards">' + card("圖片放進記憶體", t.gpuMB + " MB", t.localeCount > 1 ? "共用圖＋一個語系約 " + t.gpuMBOneLocale + " MB" : "") + card("音效播放時記憶體", t.audioMB + " MB") +
    (fixed ? card("已無損修好", fixed.length + " 個檔案", "下載少 " + kb(fixedBytes) + "，約快 " + secOf(fixedBytes) + " 秒") : "") + card("列出的項目", doc.findings.length, ["P0", "P1", "P2", "P3"].map(function (p) { return p + " " + doc.findings.filter(function (f) { return f.priority === p; }).length; }).join("、")) + "</div>" +
    "<section><h2>摘要</h2><ul>" + doc.summary.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") + "</ul></section>" +
    fixSection +
    '<section><div class="bar"><span class="note">誰在看：</span><button data-role="all" aria-pressed="true">全部</button><button data-role="art" aria-pressed="false">美術</button><button data-role="rd" aria-pressed="false">RD</button>' +
    '<span class="note">　排列：</span><button data-view="rule" aria-pressed="true">依問題</button><button data-view="file" aria-pressed="false">依檔案</button></div></section>' +
    "<section><h2>先看這幾條</h2>" + top.map(function (f) { return row(f, doc); }).join("") + "</section>" +
    '<div id="byrule">' + byRule + "</div>" +
    '<div id="byfile">' + byFile + "</div>" +
    (doc.unreadable && doc.unreadable.length ? "<section><h2>讀不了的檔案</h2><ul>" + doc.unreadable.map(function (s) { return "<li><code>" + esc(s) + "</code></li>"; }).join("") + "</ul></section>" : "") +
    "</div><script>document.querySelectorAll('.bar button').forEach(function(b){b.addEventListener('click',function(){var k=b.dataset.role?'role':'view';document.body.dataset[k]=b.dataset[k];document.querySelectorAll('.bar button[data-'+k+']').forEach(function(x){x.setAttribute('aria-pressed',String(x===b));});});});</script></body></html>";
}

module.exports = { html: html };
