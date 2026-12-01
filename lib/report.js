// report.html from a findings.json object. Self-contained, Traditional Chinese.
// The top says, in a few lines, how many assets need work, who does it, and what can be done now.
// Each row's summary line shows priority, who, how sure the number is, whether apply can do it,
// and whether it may touch code, then what changes after the fix. Opened, it says where, why,
// what a player sees, what to watch out for, and how the artist, the developer and QA each act.
// Words come from lib/catalog.js; numbers from the findings.
"use strict";
var { RULES, RISKS, ACTIONS, OWNER, QA, RISK_QA } = require("./catalog");

var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
var ORDER = ["fill-layers", "alpha-hidden", "batch-breaks", "setup-pose-hidden", "static-slots", "texture-size", "atlas-usage", "soft-downscale", "audio-size", "image-metadata", "locale-duplicates"];
var CERT = { exact: "實際數字", estimate: "估算", upper: "最多" };
var KIND = { fill: "掉幀", draws: "掉幀", glitch: "畫面瑕疵", memory: "記憶體", download: "下載" };
var PRIO_TEXT = "P0：明顯掉幀，或圖可能顯示不出來。P1：記憶體、下載量大，或繪製次數很多。P2：影響較小的掉幀因素、畫面可能閃一下，或記憶體、下載量中等。P3：效益小，有空再改。";
var CODE_RISKS = ["code-may-control", "moves-path", "removes-slot"];
var r1 = function (x) { return Math.round(x * 10) / 10; };
var kb = function (b) { return b >= 1048576 ? r1(b / 1048576) + " MB" : Math.round(b / 1024) + " KB"; };
var base = function (p) { return String(p).split("/").pop(); };
var pnum = function (f) { return Number(String(f.priority || "P3").slice(1)); };

// Order inside a priority: frame rate first, then memory, then download.
function weight(f) {
  var o = f.outcome || {};
  var lv = (3 - pnum(f)) * 1000;
  if (o.kind === "fill") return lv + 300 + (o.layers || 0) * 10;
  if (o.kind === "draws") return lv + 280 + (o.from || 0);
  if (o.kind === "memory") return lv + 200 + (o.mb || 0);
  if (o.kind === "glitch") return lv + 150 + (o.layers || 0) * 10;
  return lv + 100 + (o.bytes || 0) / 1048576;
}

function badges(f, applied) {
  var b = [];
  b.push('<span class="lv ' + esc(f.priority) + '">' + esc(f.priority) + "</span>");
  b.push('<span class="tag">' + esc(OWNER[f.owner] || "美術") + "</span>");
  b.push('<span class="tag">' + esc(CERT[f.certainty] || "") + "</span>");
  var a = (f.actions || [])[0] || {};
  if (applied[f.id]) b.push('<span class="tag ok">已產生修正版</span>');
  else if (a.unattended) b.push('<span class="tag ok">無損（需確認）</span>');
  else if (a.auto) b.push('<span class="tag">可自動修正（需確認）</span>');
  else b.push('<span class="tag">手動</span>');
  if ((f.risks || []).some(function (k) { return CODE_RISKS.indexOf(k) >= 0; })) b.push('<span class="tag warn">⚠ 可能牽動程式</span>');
  if (f.related && f.related.length) b.push('<span class="tag">同素材另有 ' + f.related.length + " 條</span>");
  return b.join("");
}

function where1(f) {
  var w = f.where || {};
  var parts = [];
  if (w.skeleton) parts.push(w.skeleton);
  if (w.anim) parts.push("動畫 " + w.anim + (w.t != null ? " 第 " + w.t + " 秒" : ""));
  var slots = (w.slots || []).filter(function (v, i, a) { return a.indexOf(v) === i; });
  if (slots.length) parts.push(slots.slice(0, 3).join("、") + (slots.length > 3 ? " 等 " + slots.length + " 個" : ""));
  if (w.regions && w.regions.length) parts.push(w.regions.slice(0, 3).join("、") + (w.regions.length > 3 ? " 等 " + w.regions.length + " 個" : ""));
  if (!parts.length) parts.push(base(f.template || f.file));
  if (f.variants) parts.push(f.variants.length + " 個語系");
  return parts.join(" · ");
}

function row(f, doc, byId, applied) {
  var c = RULES[f.rule] || {};
  var notes = doc.riskNotes || {};
  var risks = (f.risks || []).map(function (k) {
    var r = RISKS[k] || {};
    return (r.art ? '<li class="r-art">' + esc(r.art) + "</li>" : "") + (r.rd || notes[k] ? '<li class="r-rd">' + esc(r.rd || "") + (notes[k] ? (r.rd ? "<br>" : "") + esc(notes[k]) : "") + "</li>" : "");
  }).join("");
  var acts = (f.actions || []).map(function (a) {
    return "<li>" + esc(ACTIONS[a.action] || a.action) + (a.auto ? '<span class="r-rd">：<code>node cli.js apply &lt;資料夾&gt; --findings findings.json --ids ' + esc(f.id) + "</code></span>" : "") + "</li>";
  }).join("");
  var w = f.where || {};
  var qa = (w.anim ? "播動畫「" + w.anim + "」" + (w.t != null ? "，看第 " + w.t + " 秒前後" : "") + "。" : "") + (QA[f.rule] || "") +
    (f.risks || []).map(function (k) { return RISK_QA[k] ? " " + RISK_QA[k] : ""; }).join("");
  var place = f.template ? f.template + "（" + f.variants.join("、") + "）" : f.file;
  var same = f.numbers && f.numbers.sameAs ? "；另有 " + f.numbers.sameAs.length + " 份內容相同：" + f.numbers.sameAs.slice(0, 5).join("、") : "";
  var rel = (f.related || []).map(function (id) { var g = byId[id]; return g ? "<li>" + esc(g.priority) + " " + esc((RULES[g.rule] || {}).name || g.rule) + "：" + esc(g.outcome && g.outcome.text) + "</li>" : ""; }).join("");
  return '<details class="f"><summary><span class="badges">' + badges(f, applied) + "</span>" +
    '<span class="out">' + esc((f.outcome || {}).text || f.title) + "</span>" +
    '<span class="sub">' + esc(KIND[(f.outcome || {}).kind] || "") + "｜" + esc((RULES[f.rule] || {}).name || f.rule) + "｜" + esc(where1(f)) + "</span></summary>" +
    "<dl>" +
    "<dt>現況</dt><dd>" + esc(f.title) + "</dd>" +
    "<dt>在哪</dt><dd>" + esc(f.detail) + '<br><code class="path">' + esc(place) + esc(same) + "</code></dd>" +
    "<dt>為什麼</dt><dd>" + esc(c.why) + "</dd>" +
    "<dt>玩家會看到</dt><dd>" + esc(c.player) + "</dd>" +
    (risks ? "<dt>改之前注意</dt><dd><ul>" + risks + "</ul></dd>" : "") +
    '<dt class="r-art">美術怎麼改</dt><dd class="r-art">' + esc(c.art) + "</dd>" +
    '<dt class="r-rd">RD 怎麼做</dt><dd class="r-rd">' + esc(c.rd) + "</dd>" +
    '<dt class="r-qa">QA 測什麼</dt><dd class="r-qa">' + esc(qa) + "</dd>" +
    (acts ? "<dt>可用的動作</dt><dd><ul>" + acts + "</ul></dd>" : "") +
    (rel ? "<dt>同素材的其他條</dt><dd><ul>" + rel + "</ul>層數、可省量不要相加：改了一條，另一條通常也會變少。</dd>" : "") +
    "<dt>數字</dt><dd>" + esc(CERT[f.certainty] || "") + (f.overlaps ? "；跟 " + f.overlaps.map(function (x) { return (RULES[x] || {}).name || x; }).join("、") + " 的可省量重疊，不能相加" : "") + "；編號 <code>" + esc(f.id) + "</code></dd>" +
    "</dl></details>";
}

function html(doc) {
  var card = function (k, v, n) { return '<div class="card"><span class="k">' + esc(k) + '</span><span class="v">' + esc(v) + "</span>" + (n ? '<span class="n">' + esc(n) + "</span>" : "") + "</div>"; };
  var fixed = doc.fixed ? doc.fixed.filter(function (x) { return x.pixelsSame && x.after < x.before; }) : null;
  var fixedBytes = fixed ? fixed.reduce(function (s, x) { return s + x.before - x.after; }, 0) : 0;
  var rt = doc.runtime || { downloadMbps: 9, downloadLabel: "Fast 4G" };
  var secOf = function (b) { return r1(b * 8 / (rt.downloadMbps * 1e6)); };
  var byId = {};
  doc.findings.forEach(function (f) { byId[f.id] = f; });
  var appliedOk = {};
  (doc.applied || []).forEach(function (r) { if (r.ok) String(r.id).split(",").forEach(function (id) { appliedOk[id] = 1; }); });

  // Assets (a skeleton with its atlas and pages, or one file), each at its highest priority.
  var groups = {};
  doc.findings.forEach(function (f) { var k = f.group || f.template || f.file; (groups[k] = groups[k] || []).push(f); });
  var gkeys = Object.keys(groups).sort(function (a, b) { return Math.max.apply(null, groups[b].map(weight)) - Math.max.apply(null, groups[a].map(weight)); });
  var gTop = function (k) { return groups[k].slice().sort(function (a, b) { return weight(b) - weight(a); })[0]; };
  var byP = { P0: 0, P1: 0, P2: 0, P3: 0 };
  gkeys.forEach(function (k) { byP[gTop(k).priority] += 1; });
  var who = {};
  gkeys.forEach(function (k) { var o = gTop(k).owner || "art"; who[o] = (who[o] || 0) + 1; });
  var autoN = doc.findings.filter(function (f) { return (f.actions || []).some(function (a) { return a.auto; }) && !appliedOk[f.id]; }).length;
  var manualN = doc.findings.filter(function (f) { return !(f.actions || []).some(function (a) { return a.auto; }); }).length;
  var est = doc.findings.filter(function (f) { return f.certainty === "estimate"; }).length;
  var overview = "<section><h2>總覽</h2><ul>" +
    "<li>要處理的素材 <b>" + gkeys.length + " 個</b>：" + ["P0", "P1", "P2", "P3"].map(function (p) { return p + " " + byP[p] + " 個"; }).join("、") + "（同一個骨架的多條問題算一個，以最高等級計）。</li>" +
    "<li>分工：" + Object.keys(who).map(function (o) { return (OWNER[o] || o) + " " + who[o] + " 個"; }).join("、") + "。標「⚠ 可能牽動程式」的，改之前先問 RD。</li>" +
    (fixed ? "<li>現在就能做（無損，不用看畫面）：用 <code>fixed/</code> 的 " + fixed.length + " 個檔案覆蓋原檔，" + (fixed.length ? "下載少 " + esc(kb(fixedBytes)) + "（" + esc(rt.downloadLabel) + " 約快 " + secOf(fixedBytes) + " 秒）" : "這次沒有可以無損變小的檔案") + "。</li>" : "") +
    "<li>可以自動修正的候選 " + autoN + " 條：工具不會自己改，在下方「可以自動修正的項目」勾選確認後才產生修正版。要手動：" + manualN + " 條。</li>" +
    "<li>" + est + " 條是只看檔案算出來的估算，看不到程式在執行時做的事；實際 FPS、記憶體請用 slot-page-perf 改前改後各量一次。</li>" +
    "</ul><p class=\"note\">" + esc(PRIO_TEXT) + "</p></section>";

  var top = gkeys.slice(0, 10).map(function (k) { return row(gTop(k), doc, byId, appliedOk); }).join("");
  var byRule = ORDER.filter(function (r) { return (doc.checked || ORDER).indexOf(r) >= 0 || doc.findings.some(function (f) { return f.rule === r; }); }).map(function (r) {
    var rows = doc.findings.filter(function (f) { return f.rule === r; }).sort(function (a, b) { return weight(b) - weight(a); });
    var c = RULES[r] || { name: r };
    return '<section><h2>' + esc(c.name) + ' <span class="cnt">' + (rows.length ? rows.length + " 條" : "已檢查，0 條") + "</span></h2>" + rows.map(function (f) { return row(f, doc, byId, appliedOk); }).join("") + "</section>";
  }).join("");
  var byFile = gkeys.map(function (k) {
    var rows = groups[k].slice().sort(function (a, b) { return weight(b) - weight(a); });
    var counts = ["P0", "P1", "P2", "P3"].map(function (p) { var n = rows.filter(function (f) { return f.priority === p; }).length; return n ? p + "×" + n : ""; }).filter(Boolean).join(" ");
    return "<section><h2>" + esc(base(k)) + ' <span class="cnt">' + esc(counts) + '</span></h2><p class="note"><code>' + esc(k) + "</code></p>" + rows.map(function (f) { return row(f, doc, byId, appliedOk); }).join("") + "</section>";
  }).join("");

  var fixSection = fixed && fixed.length ? "<section><h2>已經無損修好的檔案 <span class=\"cnt\">" + fixed.length + " 個</span></h2>" +
    '<p class="lead">下載少 ' + esc(kb(fixedBytes)) + "，" + esc(rt.downloadLabel) + " 約快 " + esc(secOf(fixedBytes)) + " 秒。畫面像素逐位元組相同、記憶體不變。用 <code>fixed/</code> 裡的檔案覆蓋原檔（路徑相同），不用重新打包或改 Spine。</p>" +
    '<details><summary>檔案清單</summary><div class="scroll"><table><thead><tr><th>檔案</th><th>前</th><th>後</th><th>做了什麼</th></tr></thead><tbody>' + fixed.sort(function (a, b) { return (b.before - b.after) - (a.before - a.after); }).map(function (x) {
      return "<tr><td><code>" + esc(x.file) + "</code></td><td>" + esc(kb(x.before)) + "</td><td>" + esc(kb(x.after)) + "</td><td>" + esc(x.steps.map(function (s) { return s === "metadata" ? "拿掉編輯紀錄" : s.indexOf("recompress") === 0 ? "重新壓縮" : s; }).join("、")) + "</td></tr>";
    }).join("") + "</tbody></table></div></details></section>" : "";

  // Candidates apply could carry out. Nothing is changed until a person picks them here and runs
  // the command; the boxes start unticked.
  var cands = doc.findings.filter(function (f) { return (f.actions || []).some(function (a) { return a.auto; }) && !appliedOk[f.id]; })
    .sort(function (a, b) { return weight(b) - weight(a); });
  var candSection = cands.length ? "<section><h2>可以自動修正的項目 <span class=\"cnt\">" + cands.length + " 條，要你確認</span></h2>" +
    '<p class="lead">工具不會自己改。勾選要修的項目，把下面的指令交給 RD 執行；修正版寫到另一個資料夾的 <code>fixed/</code>，原始檔不動，確認畫面沒問題再覆蓋回去。</p>' +
    '<div class="scroll"><table class="cand"><thead><tr><th></th><th>等級</th><th>改了之後</th><th>在哪</th><th>注意</th></tr></thead><tbody>' +
    cands.map(function (f) {
      var a = (f.actions || []).filter(function (x) { return x.auto; })[0];
      var warn = (f.risks || []).filter(function (k) { return RISKS[k] && RISKS[k].art; }).map(function (k) { return RISKS[k].art; });
      return '<tr><td><input type="checkbox" class="pick" value="' + esc(f.id) + '" aria-label="選取 ' + esc(f.id) + '"></td><td><span class="lv ' + esc(f.priority) + '">' + esc(f.priority) + "</span></td><td>" + esc(f.outcome && f.outcome.text) +
        '<br><span class="tag' + (a.unattended ? " ok" : "") + '">' + (a.unattended ? "無損，畫面不變" : "改完要在 Spine 播一次") + "</span></td><td>" + esc(where1(f)) + "</td><td>" + (warn.length ? esc(warn[0]) : "—") + "</td></tr>";
    }).join("") + "</tbody></table></div>" +
    '<p class="note">已選 <b id="pickn">0</b> 條。指令：</p><pre id="pickcmd" class="cmd">（還沒有勾選）</pre></section>' : "";

  var applySection = "";
  if (doc.applied) {
    var ok = doc.applied.filter(function (r) { return r.ok && r.action === "spine"; });
    var bad = doc.applied.filter(function (r) { return !r.ok; });
    var hb = ok.reduce(function (s, r) { return s + (r.hiddenDrawn ? r.hiddenDrawn.before : 0); }, 0), ha = ok.reduce(function (s, r) { return s + (r.hiddenDrawn ? r.hiddenDrawn.after : 0); }, 0);
    var must = function (r) { return (r.changes || []).filter(function (c) { return c.kind && c.kind !== "off"; }); };
    applySection = "<section><h2>自動修改結果 <span class=\"cnt\">" + ok.length + " 個骨架</span></h2>" +
      '<p class="lead">修正版在 <code>fixed/</code>。看不見卻還在畫的量 ' + r1(hb) + " → " + r1(ha) + " " + esc(ok[0] && ok[0].hiddenDrawn ? ok[0].hiddenDrawn.unit : "") + "。每段動畫每 0.1 秒和每個關鍵影格都比對過，看得到的畫面不變；但動畫之間的交叉淡化（mix）沒有模擬，下面「必看」的時間點要在 Spine 或遊戲裡播一次。</p>" +
      '<div class="scroll"><table><thead><tr><th>骨架</th><th>改了</th><th>必看（換回附件、補 key、初始姿勢）</th><th>略過</th></tr></thead><tbody>' +
      ok.map(function (r) {
        var m = must(r);
        return "<tr><td><code>" + esc(r.file) + "</code></td><td>" + (r.changes || []).length + " 處</td><td>" + (m.length ? m.slice(0, 6).map(function (c) { return esc(c.text); }).join("<br>") + (m.length > 6 ? "<br>另 " + (m.length - 6) + " 處" : "") : "—") + "</td><td>" + ((r.skipped || []).length ? (r.skipped || []).length + " 處（要美術決定）" : "—") + "</td></tr>";
      }).join("") + "</tbody></table></div>" +
      (bad.length ? '<p class="note">沒有寫出：' + bad.map(function (r) { return esc((r.file || r.id) + "：" + r.reason); }).join("；") + "</p>" : "") + "</section>";
  }

  var t = doc.totals;
  return '<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>art-preflight ' + esc(doc.input.name) + '</title><style>' +
    ':root{--bg:#f6f5f2;--surface:#fff;--fg:#22252b;--muted:#5d6470;--line:#dcdad4;--accent:#b3541e;--high:#b42318;--note:#9a6a00;--ok:#1f7a4d}' +
    '@media (prefers-color-scheme:dark){:root{--bg:#17191d;--surface:#1f2228;--fg:#e8e6e1;--muted:#a2a8b3;--line:#343842;--accent:#e8925c;--high:#f97066;--note:#e0b24f;--ok:#5fc796}}' +
    'body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.7 "Noto Sans TC","Microsoft JhengHei",system-ui,sans-serif}' +
    '.wrap{max-width:1100px;margin:0 auto;padding:32px 16px 64px;display:grid;gap:20px}h1{margin:0;font-size:26px}h2{margin:0 0 8px;font-size:18px}' +
    '.cnt,.n{color:var(--muted);font-weight:400;font-size:13px}.note{color:var(--muted);font-size:13px;margin:4px 0}.lead{margin:0 0 10px}' +
    '.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}.card{background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:10px 14px;display:grid}' +
    '.k{color:var(--muted);font-size:13px}.v{font-size:20px;font-weight:600;font-variant-numeric:tabular-nums}' +
    'section{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:18px}ul{margin:0;padding-left:1.3em}' +
    '.bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.bar button{font:inherit;font-size:14px;padding:4px 12px;border-radius:999px;border:1px solid var(--line);background:var(--surface);color:var(--fg);cursor:pointer}.bar button[aria-pressed=true]{border-color:var(--accent);color:var(--accent);font-weight:600}' +
    'details.f{border-top:1px solid var(--line);padding:8px 0}details.f>summary{cursor:pointer;display:flex;flex-wrap:wrap;gap:4px 10px;align-items:baseline}' +
    '.badges{display:flex;flex-wrap:wrap;gap:4px}.out{font-weight:600;flex-basis:100%}.sub{color:var(--muted);font-size:13px;flex-basis:100%}.path{color:var(--muted)}' +
    'dl{display:grid;grid-template-columns:7em 1fr;gap:4px 12px;margin:8px 0 4px}dt{color:var(--muted);font-size:13px}dd{margin:0}' +
    '@media (max-width:640px){dl{grid-template-columns:1fr}}' +
    '.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:14px}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line);vertical-align:top}th{color:var(--muted);font-weight:500;font-size:13px}' +
    'code{font-family:ui-monospace,Consolas,monospace;font-size:.85em;overflow-wrap:anywhere}' +
    '.lv,.tag{font-size:12px;padding:1px 8px;border-radius:999px;border:1px solid currentColor;white-space:nowrap}.tag{color:var(--muted)}.tag.ok{color:var(--ok)}.tag.warn{color:var(--high)}' +
    '.lv{font-weight:700}.lv.P0{color:var(--high)}.lv.P1{color:var(--accent)}.lv.P2{color:var(--note)}.lv.P3{color:var(--muted)}' +
    '#byrule,#byfile{display:grid;gap:20px}.cmd{white-space:pre-wrap;overflow-wrap:anywhere;background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:8px 10px;font:13px ui-monospace,Consolas,monospace;margin:0}' +
    'body[data-role=art] .r-rd,body[data-role=art] .r-qa,body[data-role=rd] .r-art,body[data-role=rd] .r-qa,body[data-role=qa] .r-art,body[data-role=qa] .r-rd{display:none}' +
    'body[data-view=rule] #byfile,body[data-view=file] #byrule{display:none}' +
    '</style></head><body data-role="all" data-view="rule"><div class="wrap"><header><h1>art-preflight：' + esc(doc.input.name) + "</h1>" +
    '<p class="note">art-preflight ' + esc(doc.version) + "。只讀檔案，不改原始檔。每條先寫「改了之後會怎樣」。下載時間按 " + esc(rt.downloadLabel) + " 換算。要不要改由美術和 RD 決定。</p></header>" +
    overview +
    '<div class="cards">' + card("圖片放進記憶體", t.gpuMB + " MB", t.localeCount > 1 ? "共用圖＋一個語系約 " + t.gpuMBOneLocale + " MB" : "") + card("音效播放時記憶體", t.audioMB + " MB") +
    card("列出", doc.findings.length + " 條", ["P0", "P1", "P2", "P3"].map(function (p) { return p + " " + doc.findings.filter(function (f) { return f.priority === p; }).length; }).join("、")) + "</div>" +
    candSection + applySection + fixSection +
    '<section><div class="bar"><span class="note">誰在看：</span><button data-role="all" aria-pressed="true">全部</button><button data-role="art" aria-pressed="false">美術</button><button data-role="rd" aria-pressed="false">RD</button><button data-role="qa" aria-pressed="false">QA</button>' +
    '<span class="note">　排列：</span><button data-view="rule" aria-pressed="true">依問題</button><button data-view="file" aria-pressed="false">依素材</button></div></section>' +
    "<section><h2>先看這幾個素材</h2><p class=\"note\">每個素材只列最重要的一條；同素材的其他條在「依素材」裡。</p>" + top + "</section>" +
    '<div id="byrule">' + byRule + "</div>" +
    '<div id="byfile">' + byFile + "</div>" +
    "<section><h2>摘要</h2><ul>" + doc.summary.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") + "</ul></section>" +
    (doc.unreadable && doc.unreadable.length ? "<section><h2>讀不了的檔案</h2><ul>" + doc.unreadable.map(function (s) { return "<li><code>" + esc(s) + "</code></li>"; }).join("") + "</ul></section>" : "") +
    "</div><script>document.querySelectorAll('.bar button').forEach(function(b){b.addEventListener('click',function(){var k=b.dataset.role?'role':'view';document.body.dataset[k]=b.dataset[k];document.querySelectorAll('.bar button[data-'+k+']').forEach(function(x){x.setAttribute('aria-pressed',String(x===b));});});});" +
    "var picks=document.querySelectorAll('.pick');picks.forEach(function(c){c.addEventListener('change',function(){var ids=[].filter.call(picks,function(x){return x.checked;}).map(function(x){return x.value;});" +
    "document.getElementById('pickn').textContent=ids.length;document.getElementById('pickcmd').textContent=ids.length?'node cli.js apply \"<遊戲資源資料夾>\" --findings \"<這份報告旁的 findings.json>\" --ids '+ids.join(','):'（還沒有勾選）';});});</script></body></html>";
}

module.exports = { html: html };
