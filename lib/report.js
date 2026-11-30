// report.html from a findings.json object. Self-contained, Traditional Chinese.
"use strict";

var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };

var RULES = [
  ["image-metadata", "圖檔夾帶的中繼資料", "Photoshop XMP、文字區塊等，不影響畫面但會跟著下載。拿掉後像素不變。"],
  ["texture-size", "圖片尺寸", "網頁上一律解碼成 RGBA8888，GPU 大小 = 寬 × 高 × 4 bytes。"],
  ["atlas-usage", "圖集用量與透明邊", "頁面裡實際有區塊的面積比例，以及區塊裡透明邊占多少。可省的量是上限。"],
  ["fill-layers", "同時畫幾層全螢幕（估算）", "Spine 附件面積加總 ÷ 設計解析度面積。依檔案估算，不扣畫面外的部分，看不到程式在執行時改的透明度與顯示；實測請用 slot-page-perf。"],
  ["audio-size", "音效", "瀏覽器把音效解碼成 32-bit 浮點，解碼後大小跟檔案大小無關。"]
];

function html(doc) {
  var card = function (k, v) { return '<div class="card"><span class="k">' + esc(k) + '</span><span class="v">' + esc(v) + "</span></div>"; };
  var fixed = doc.fixed ? doc.fixed.filter(function (x) { return x.pixelsSame; }) : null;
  var sections = RULES.map(function (r) {
    var rows = doc.findings.filter(function (f) { return f.rule === r[0]; });
    if (!rows.length) return "";
    return '<section><h2>' + esc(r[1]) + ' <span class="n">' + rows.length + '</span></h2><p class="note">' + esc(r[2]) + '</p><div class="scroll"><table><thead><tr><th></th><th>檔案</th><th>現況</th><th>說明</th></tr></thead><tbody>' +
      rows.map(function (f) {
        return '<tr><td><span class="lv ' + f.level + '">' + (f.level === "high" ? "高" : "列") + '</span></td><td><code>' + esc(f.file) + "</code></td><td>" + esc(f.title) + "</td><td>" + esc(f.detail) + "</td></tr>";
      }).join("") + "</tbody></table></div></section>";
  }).join("");
  return '<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>art-preflight ' + esc(doc.input.name) + '</title><style>' +
    ':root{--bg:#f6f5f2;--surface:#fff;--fg:#22252b;--muted:#5d6470;--line:#dcdad4;--accent:#b3541e;--high:#b42318;--note:#9a6a00}' +
    '@media (prefers-color-scheme:dark){:root{--bg:#17191d;--surface:#1f2228;--fg:#e8e6e1;--muted:#a2a8b3;--line:#343842;--accent:#e8925c;--high:#f97066;--note:#e0b24f}}' +
    'body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.7 "Noto Sans TC","Microsoft JhengHei",system-ui,sans-serif}' +
    '.wrap{max-width:1100px;margin:0 auto;padding:32px 16px 64px;display:grid;gap:24px}h1{margin:0;font-size:26px}h2{margin:0;font-size:18px}' +
    '.n{color:var(--muted);font-weight:400}.note{color:var(--muted);font-size:13px;margin:4px 0 10px}' +
    '.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px}.card{background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:10px 14px;display:grid}' +
    '.k{color:var(--muted);font-size:13px}.v{font-size:20px;font-weight:600;font-variant-numeric:tabular-nums}' +
    'section{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:18px}ul{margin:0;padding-left:1.3em}' +
    '.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:14px}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line);vertical-align:top}th{color:var(--muted);font-weight:500;font-size:13px}' +
    'code{font-family:ui-monospace,Consolas,monospace;font-size:.85em;overflow-wrap:anywhere}.lv{font-size:12px;padding:1px 8px;border-radius:999px;border:1px solid currentColor;white-space:nowrap}.lv.high{color:var(--high)}.lv.note{color:var(--note)}' +
    '</style></head><body><div class="wrap"><header><h1>art-preflight：' + esc(doc.input.name) + '</h1><p class="note">art-preflight ' + esc(doc.version) + '。只讀檔案，不改原始檔。數字是檔案本身的事實；要不要改由美術決定。實際 FPS、載入與記憶體請用 slot-page-perf 量。</p></header>' +
    '<div class="cards">' + card("圖片 GPU 合計（上限）", doc.totals.gpuMB + " MB") + card("音效解碼後合計", doc.totals.audioMB + " MB") + card("可無損拿掉的中繼資料", Math.round(doc.totals.removableKb / 102.4) / 10 + " MB") + card("列出的項目", doc.findings.length) + (fixed ? card("fix 寫出的檔案", fixed.length) : "") + "</div>" +
    "<section><h2>摘要</h2><ul>" + doc.summary.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") + "</ul></section>" +
    sections +
    (doc.unreadable && doc.unreadable.length ? "<section><h2>讀不了的檔案</h2><ul>" + doc.unreadable.map(function (s) { return "<li><code>" + esc(s) + "</code></li>"; }).join("") + "</ul></section>" : "") +
    "</div></body></html>";
}

module.exports = { html: html };
