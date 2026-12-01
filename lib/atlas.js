// Spine atlas (libGDX text format), both the 3.x layout (indented "xy:"/"size:" lines) and the
// 4.x one ("bounds:"). Returns pages with their regions: packed position and size (w, h, before
// rotation), and the size before whitespace was stripped (ow, oh) with the offset of the packed
// part inside it (ox, oy, from the bottom left), as the Spine runtime uses them.
"use strict";

function nums(v) { return v.split(",").map(function (s) { return Number(s.trim()); }); }

function parseAtlas(text) {
  var pages = [];
  var page = null;
  var region = null;
  var expectPage = true;
  text.replace(/\r/g, "").split("\n").forEach(function (raw) {
    var line = raw.trim();
    if (!line) { expectPage = true; region = null; return; }
    var colon = line.indexOf(":");
    if (colon < 0) {
      if (expectPage || !page) {
        page = { file: line, w: null, h: null, regions: [] };
        pages.push(page);
        region = null;
        expectPage = false;
      } else {
        region = { name: line, w: 0, h: 0, x: 0, y: 0, rotate: false, ow: 0, oh: 0, ox: 0, oy: 0 };
        page.regions.push(region);
      }
      return;
    }
    expectPage = false;
    var key = line.slice(0, colon).trim();
    var val = line.slice(colon + 1).trim();
    if (!region) {
      if (key === "size" && page) { var s = nums(val); page.w = s[0]; page.h = s[1]; }
      return;
    }
    if (key === "xy") { var xy = nums(val); region.x = xy[0]; region.y = xy[1]; }
    else if (key === "size") { var wh = nums(val); region.w = wh[0]; region.h = wh[1]; }
    else if (key === "bounds") { var b = nums(val); region.x = b[0]; region.y = b[1]; region.w = b[2]; region.h = b[3]; }
    else if (key === "orig") { var o = nums(val); region.ow = o[0]; region.oh = o[1]; }
    else if (key === "offset") { var of = nums(val); region.ox = of[0]; region.oy = of[1]; }
    else if (key === "offsets") { var os = nums(val); region.ox = os[0]; region.oy = os[1]; region.ow = os[2]; region.oh = os[3]; }
    else if (key === "rotate") region.rotate = val !== "false" && val !== "0";
  });
  pages.forEach(function (p) { p.regions.forEach(function (r) { if (!r.ow) r.ow = r.w; if (!r.oh) r.oh = r.h; }); });
  return pages;
}

module.exports = { parseAtlas: parseAtlas };
