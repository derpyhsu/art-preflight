// Spine JSON pose math for fill-layers: bone world transforms (all five inheritance modes) from the setup
// pose plus rotate/translate/scale/shear timelines, and each visible attachment's world area.
// Curves are taken as linear, "stepped" as a step. IK, transform and path constraints and deform
// timelines are not computed, and each piece counts at most one full screen; an estimate.
// Reads the 3.7/3.8 JSON layout and the 4.x one (skins as an array, "value" keys, rgba/alpha).
"use strict";

var RAD = Math.PI / 180;

function alphaOf(hex) { return typeof hex === "string" && hex.length >= 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1; }

// Value of a keyed timeline at time t. get(key) returns a number or array; before the first key the
// caller's fallback applies.
function sample(keys, t, get, fallback) {
  if (!keys || !keys.length) return fallback;
  var k0 = keys[0];
  var t0 = k0.time || 0;
  if (t < t0) return fallback;
  for (var i = 0; i < keys.length - 1; i += 1) {
    var a = keys[i], b = keys[i + 1];
    var ta = a.time || 0, tb = b.time || 0;
    if (t >= ta && t < tb) {
      var va = get(a), vb = get(b);
      if (a.curve === "stepped" || tb === ta) return va;
      var f = (t - ta) / (tb - ta);
      if (Array.isArray(va)) return va.map(function (x, j) { return x + (vb[j] - x) * f; });
      return va + (vb - va) * f;
    }
  }
  return get(keys[keys.length - 1]);
}

function skinAttachments(json) {
  // { slotName: { attachmentName: attachment } }, default skin first, other skins fill gaps.
  var out = {};
  var add = function (map) { Object.keys(map || {}).forEach(function (s) { out[s] = out[s] || {}; Object.keys(map[s]).forEach(function (a) { if (!out[s][a]) out[s][a] = map[s][a]; }); }); };
  if (Array.isArray(json.skins)) {
    var def = json.skins.find(function (s) { return s.name === "default"; });
    if (def) add(def.attachments);
    json.skins.forEach(function (s) { if (s !== def) add(s.attachments); });
  } else if (json.skins) {
    add(json.skins.default);
    Object.keys(json.skins).forEach(function (k) { if (k !== "default") add(json.skins[k]); });
  }
  return out;
}

function animDuration(anim) {
  var max = 0;
  var scan = function (o) {
    if (Array.isArray(o)) o.forEach(function (k) { if (k && typeof k.time === "number" && k.time > max) max = k.time; if (k && typeof k === "object") scan(k); });
    else if (o && typeof o === "object") Object.keys(o).forEach(function (k) { scan(o[k]); });
  };
  scan(anim);
  return max;
}

function Skeleton(json) {
  this.json = json;
  this.bones = (json.bones || []).map(function (b) {
    return { data: b, parent: null, x: 0, y: 0, rot: 0, sx: 1, sy: 1, shx: 0, shy: 0, a: 1, b: 0, c: 0, d: 1, wx: 0, wy: 0 };
  });
  var byName = {};
  this.bones.forEach(function (b) { byName[b.data.name] = b; });
  this.bones.forEach(function (b) { b.parent = b.data.parent ? byName[b.data.parent] || null : null; });
  this.boneByName = byName;
  this.boneIndex = {};
  var idx = this.boneIndex;
  this.bones.forEach(function (b, i) { idx[b.data.name] = i; });
  this.slots = (json.slots || []).map(function (s) { return { data: s, bone: byName[s.bone], blend: s.blend || "normal" }; });
  this.attachments = skinAttachments(json);
  // regionOf(name) -> atlas region { w, h, ow, oh, ox, oy } when the atlas is known.
  this.regionOf = null;
}

// Local corners [x1, y1, x2, y2] of a region attachment's quad before its rotation, as the
// runtime builds it: with whitespace stripped in the atlas, only the packed part is drawn.
Skeleton.prototype.regionQuad = function (att, name) {
  var w = att.width || 0, h = att.height || 0;
  var sx = att.scaleX == null ? 1 : att.scaleX, sy = att.scaleY == null ? 1 : att.scaleY;
  var r = this.regionOf ? this.regionOf(name) : null;
  if (!r || !r.ow || !r.oh || (r.w === r.ow && r.h === r.oh)) return [-w / 2 * sx, -h / 2 * sy, w / 2 * sx, h / 2 * sy];
  var rsx = w / r.ow * sx, rsy = h / r.oh * sy;
  var x1 = -w / 2 * sx + r.ox * rsx, y1 = -h / 2 * sy + r.oy * rsy;
  return [x1, y1, x1 + r.w * rsx, y1 + r.h * rsy];
};

// Texture pixels an attachment shows: the packed region for a region attachment, the UV-covered
// part of the region for a mesh. Null without the atlas.
Skeleton.prototype.texPixels = function (att, slot, name) {
  var r = this.regionOf ? this.regionOf(name) : null;
  if (!r) return null;
  var type = att.type || "region";
  if (type === "region") return r.w * r.h;
  var mesh = type === "linkedmesh" ? this.parentMesh(att, slot) : att;
  if (!mesh) return null;
  var uv = mesh.uvs || [], tr = mesh.triangles || [], sum = 0;
  for (var i = 0; i + 2 < tr.length; i += 3) {
    var a = tr[i] * 2, b = tr[i + 1] * 2, c = tr[i + 2] * 2;
    sum += Math.abs((uv[b] - uv[a]) * (uv[c + 1] - uv[a + 1]) - (uv[c] - uv[a]) * (uv[b + 1] - uv[a + 1])) / 2;
  }
  return sum * r.ow * r.oh;
};

Skeleton.prototype.parentMesh = function (att, slot) {
  var parent = (this.attachments[slot.data.name] || {})[att.parent];
  if (!parent) { var self = this; Object.keys(this.attachments).some(function (k) { parent = self.attachments[k][att.parent]; return parent && parent.type === "mesh"; }); }
  return parent && parent.type === "mesh" ? parent : null;
};

Skeleton.prototype.pose = function (anim, t) {
  var animBones = anim && anim.bones || {};
  this.bones.forEach(function (b) {
    var d = b.data;
    var tl = animBones[d.name] || {};
    var sx = d.scaleX == null ? 1 : d.scaleX, sy = d.scaleY == null ? 1 : d.scaleY;
    b.rot = (d.rotation || 0) + sample(tl.rotate, t, function (k) { return k.angle != null ? k.angle : k.value || 0; }, 0);
    var tr = sample(tl.translate, t, function (k) { return [k.x || 0, k.y || 0]; }, [0, 0]);
    b.x = (d.x || 0) + tr[0]; b.y = (d.y || 0) + tr[1];
    var sc = sample(tl.scale, t, function (k) { return [k.x == null ? 1 : k.x, k.y == null ? 1 : k.y]; }, [1, 1]);
    b.sx = sx * sc[0]; b.sy = sy * sc[1];
    var sh = sample(tl.shear, t, function (k) { return [k.x || 0, k.y || 0]; }, [0, 0]);
    b.shx = (d.shearX || 0) + sh[0]; b.shy = (d.shearY || 0) + sh[1];
  });
  // Bones are listed parents first in Spine exports. Inheritance follows the runtime's
  // Bone.updateWorldTransform for the five transform modes (skeleton scale 1).
  this.bones.forEach(function (b) {
    var rx = (b.rot + b.shx) * RAD, ry = (b.rot + 90 + b.shy) * RAD;
    var la = Math.cos(rx) * b.sx, lb = Math.cos(ry) * b.sy, lc = Math.sin(rx) * b.sx, ld = Math.sin(ry) * b.sy;
    var p = b.parent;
    if (!p) { b.a = la; b.b = lb; b.c = lc; b.d = ld; b.wx = b.x; b.wy = b.y; return; }
    var pa = p.a, pb = p.b, pc = p.c, pd = p.d;
    b.wx = pa * b.x + pb * b.y + p.wx;
    b.wy = pc * b.x + pd * b.y + p.wy;
    var mode = b.data.transform || "normal";
    if (mode === "onlyTranslation") { b.a = la; b.b = lb; b.c = lc; b.d = ld; return; }
    if (mode === "noRotationOrReflection") {
      var s = pa * pa + pc * pc, prx;
      if (s > 0.0001) { s = Math.abs(pa * pd - pb * pc) / s; pb = pc * s; pd = pa * s; prx = Math.atan2(pc, pa) / RAD; }
      else { pa = 0; pc = 0; prx = 90 - Math.atan2(pd, pb) / RAD; }
      var rx2 = (b.rot + b.shx - prx) * RAD, ry2 = (b.rot + b.shy - prx + 90) * RAD;
      la = Math.cos(rx2) * b.sx; lb = Math.cos(ry2) * b.sy; lc = Math.sin(rx2) * b.sx; ld = Math.sin(ry2) * b.sy;
      b.a = pa * la - pb * lc; b.b = pa * lb - pb * ld; b.c = pc * la + pd * lc; b.d = pc * lb + pd * ld;
      return;
    }
    if (mode === "noScale" || mode === "noScaleOrReflection") {
      var cs = Math.cos(b.rot * RAD), sn = Math.sin(b.rot * RAD);
      var za = pa * cs + pb * sn, zc = pc * cs + pd * sn;
      var len = Math.sqrt(za * za + zc * zc);
      if (len > 0.00001) { za /= len; zc /= len; }
      len = Math.sqrt(za * za + zc * zc);
      if (mode === "noScale" && pa * pd - pb * pc < 0) len = -len;
      var r = Math.PI / 2 + Math.atan2(zc, za);
      var zb = Math.cos(r) * len, zd = Math.sin(r) * len;
      la = Math.cos(b.shx * RAD) * b.sx; lb = Math.cos((90 + b.shy) * RAD) * b.sy; lc = Math.sin(b.shx * RAD) * b.sx; ld = Math.sin((90 + b.shy) * RAD) * b.sy;
      b.a = za * la + zb * lc; b.b = za * lb + zb * ld; b.c = zc * la + zd * lc; b.d = zc * lb + zd * ld;
      return;
    }
    b.a = pa * la + pb * lc; b.b = pa * lb + pb * ld;
    b.c = pc * la + pd * lc; b.d = pc * lb + pd * ld;
  });
};

// [{ slot, attachment, region, blend, alpha, area, order }] for the current pose, in draw order
// (setup slot order; drawOrder timelines are not applied). Attachments under alphaMin are left
// out; pass -1 to keep all. A clipping attachment comes out as { slot, clip: true }.
Skeleton.prototype.visible = function (anim, t, alphaMin, withTris) {
  var self = this;
  var animSlots = anim && anim.slots || {};
  var out = [];
  this.slots.forEach(function (s) {
    var tl = animSlots[s.data.name] || {};
    var attName = s.data.attachment || null;
    if (tl.attachment && tl.attachment.length && t >= (tl.attachment[0].time || 0)) {
      var cur = tl.attachment[0];
      tl.attachment.forEach(function (k) { if (t >= (k.time || 0)) cur = k; });
      attName = cur.name || null;
    }
    if (!attName || !s.bone) return;
    var att = (self.attachments[s.data.name] || {})[attName];
    if (!att) return;
    if (att.type === "clipping") { out.push({ slot: s.data.name, attachment: attName, clip: true, area: 0 }); return; }
    var alpha = alphaOf(s.data.color);
    var colorKeys = tl.color || tl.rgba || tl.twoColor || tl.rgba2;
    if (colorKeys) alpha = sample(colorKeys, t, function (k) { return alphaOf(k.color || k.light); }, alpha);
    if (tl.alpha) alpha = sample(tl.alpha, t, function (k) { return k.value == null ? 1 : k.value; }, alpha);
    alpha *= alphaOf(att.color);
    if (alpha < alphaMin) return;
    var region = att.path || attName;
    var area = self.area(att, s, region);
    if (area > 0) {
      var piece = { slot: s.data.name, attachment: attName, region: region, blend: s.blend, alpha: alpha, area: area, w: att.width || 0, h: att.height || 0, tex: self.texPixels(att, s, region) };
      // World triangles of this pose, taken now (the pose changes with the next sample).
      if (withTris) Object.defineProperty(piece, "tris", { enumerable: false, value: self.triangles(att, s, region) });
      Object.defineProperty(piece, "cost", { enumerable: false, value: self.vertexCost(att, s) });
      out.push(piece);
    }
  });
  return out;
};

// What the runtime works out for one attachment every frame: v vertices (a region 4, a mesh its
// own), links vertex-bone pairs (a weighted vertex follows each bone it names).
Skeleton.prototype.vertexCost = function (att, slot) {
  var type = att.type || "region";
  if (type !== "mesh" && type !== "linkedmesh") return { v: 4, links: 4 };
  var mesh = type === "linkedmesh" ? this.parentMesh(att, slot) : att;
  if (!mesh) return { v: 0, links: 0 };
  var n = (mesh.uvs || []).length / 2, vs = mesh.vertices || [];
  if (vs.length <= n * 2) return { v: n, links: n };
  var links = 0;
  for (var i = 0; i < vs.length;) { var b = vs[i]; links += b; i += 1 + b * 4; }
  return { v: n, links: links };
};

Skeleton.prototype.area = function (att, slot, name) {
  var type = att.type || "region";
  var bone = slot.bone;
  if (type === "region") {
    var q = this.regionQuad(att, name);
    return Math.abs((q[2] - q[0]) * (q[3] - q[1]) * (bone.a * bone.d - bone.b * bone.c));
  }
  if (type === "linkedmesh") {
    att = this.parentMesh(att, slot);
    if (!att) return 0;
    type = "mesh";
  }
  if (type === "mesh") {
    var pts = this.meshWorld(att, bone);
    var tris = att.triangles || [];
    var sum = 0;
    for (var i = 0; i + 2 < tris.length; i += 3) {
      var p = pts[tris[i]], q = pts[tris[i + 1]], r = pts[tris[i + 2]];
      if (!p || !q || !r) continue;
      sum += Math.abs((q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1])) / 2;
    }
    return sum;
  }
  return 0;
};

Skeleton.prototype.meshWorld = function (att, bone) {
  var v = att.vertices || [];
  var n = (att.uvs || []).length / 2;
  var pts = [];
  if (v.length === n * 2) {
    for (var i = 0; i < n; i += 1) {
      var x = v[i * 2], y = v[i * 2 + 1];
      pts.push([bone.a * x + bone.b * y + bone.wx, bone.c * x + bone.d * y + bone.wy]);
    }
    return pts;
  }
  // Weighted: per vertex [boneCount, (boneIndex, x, y, weight) x boneCount].
  for (var k = 0; k < v.length && pts.length < n;) {
    var count = v[k++];
    var wx = 0, wy = 0;
    for (var j = 0; j < count; j += 1) {
      var b = this.bones[v[k]], bx = v[k + 1], by = v[k + 2], wt = v[k + 3];
      k += 4;
      if (!b) continue;
      wx += (b.a * bx + b.b * by + b.wx) * wt;
      wy += (b.c * bx + b.d * by + b.wy) * wt;
    }
    pts.push([wx, wy]);
  }
  return pts;
};

// World-space triangles [[x, y], [x, y], [x, y]] of an attachment on the current pose (y up).
// Region: the drawn quad after its own offset, rotation and scale, then the bone.
Skeleton.prototype.triangles = function (att, slot, name) {
  var type = att.type || "region";
  var bone = slot.bone;
  if (type === "region") {
    var q = this.regionQuad(att, name);
    var r = (att.rotation || 0) * RAD, cs = Math.cos(r), sn = Math.sin(r);
    var pts = [[q[0], q[1]], [q[2], q[1]], [q[2], q[3]], [q[0], q[3]]].map(function (p) {
      var lx = p[0], ly = p[1];
      var x = cs * lx - sn * ly + (att.x || 0), y = sn * lx + cs * ly + (att.y || 0);
      return [bone.a * x + bone.b * y + bone.wx, bone.c * x + bone.d * y + bone.wy];
    });
    return [[pts[0], pts[1], pts[2]], [pts[0], pts[2], pts[3]]];
  }
  if (type === "linkedmesh") {
    att = this.parentMesh(att, slot);
    if (!att) return [];
    type = "mesh";
  }
  if (type === "mesh") {
    var m = this.meshWorld(att, bone), tr = att.triangles || [], out = [];
    for (var i = 0; i + 2 < tr.length; i += 3) if (m[tr[i]] && m[tr[i + 1]] && m[tr[i + 2]]) out.push([m[tr[i]], m[tr[i + 1]], m[tr[i + 2]]]);
    return out;
  }
  return [];
};

// Batches in draw order: a new draw call each time the atlas page or blend mode changes.
// pageOf(regionName) gives the page, or undefined when the region is not in the skeleton's atlas.
// Spine runtimes clip on the CPU and keep clipped pieces in the batch; clipBreaks (an engine that
// clips with a stencil mask instead) also breaks the batch at a clipping attachment.
var BLEND_ZH = { normal: "一般", additive: "加色", screen: "濾色", multiply: "色彩增值" };
function batches(all, pageOf, clipBreaks) {
  // segments: one per draw call, in draw order (first slot, page, blend, how many slots).
  var draws = 0, prev = null, prevSlot = null, prevRegion = null, switches = {}, clips = 0, edges = [], kinds = {}, segments = [];
  all.forEach(function (x) {
    if (x.clip) { clips += 1; if (clipBreaks) { prev = null; prevSlot = null; prevRegion = null; } return; }
    var page = pageOf ? pageOf(x.region) : undefined;
    var key = (page == null ? "?" : page) + "|" + x.blend;
    kinds[key] = 1;
    if (key !== prev) {
      draws += 1;
      if (segments.length < 60) segments.push({ slot: x.slot, page: page == null ? null : page, blend: x.blend, n: 0 });
      if (prev) {
        var from = prev.split("|"), to = key.split("|");
        var kind = from[0] !== to[0] ? "page" : "blend";
        var why = kind === "page" ? "換圖集頁 " + from[0] + "→" + to[0] : "換混合模式 " + (BLEND_ZH[from[1]] || from[1]) + "→" + (BLEND_ZH[to[1]] || to[1]);
        switches[why] = (switches[why] || 0) + 1;
        if (edges.length < 12) edges.push({ kind: kind, from: prevSlot, to: x.slot, fromImage: prevRegion, toImage: x.region, why: why });
      }
      prev = key;
    }
    if (segments.length && draws <= 60) segments[segments.length - 1].n += 1;
    prevSlot = x.slot; prevRegion = x.region;
  });
  return { draws: draws, switches: switches, clips: clips, edges: edges, kinds: Object.keys(kinds).length, segments: segments };
}

// One pass over the setup pose and every animation, sampled every o.sampleSec:
//   fill layers (needs o.designArea; each piece capped at one screen; o.regionOf for stripped
//     whitespace and texture sizes),
//   draw calls by page and blend (needs o.pageOf; o.clipBreaks),
//   attachments kept while alpha is under o.alphaHide,
//   which slots show at time 0 of each animation.
function analyze(json, o) {
  var sk = new Skeleton(json);
  sk.regionOf = o.regionOf || null;
  var step = o.sampleSec;
  // o.areaScale: the node's scale on screen (x times y). o.clipRect: the mask above it, in skeleton
  // units ({ x0, y0, x1, y1 }); each piece counts only its part inside. Each piece is capped at one
  // screen.
  var sc = o.areaScale || 1, rect = o.clipRect || null;
  var cap = function (a) { a *= sc; return o.designArea ? Math.min(a, o.designArea) : a; };
  var lowAlpha = {};
  // raw: the piece's whole area on screen, before the mask and the one-screen cap.
  var capped = function (x) { var y = Object.assign({}, x, { area: cap(x.area), raw: (x.full != null ? x.full : x.area) * sc }); if (x.tris) Object.defineProperty(y, "tris", { enumerable: false, value: x.tris }); return y; };
  var measure = function (anim, t, name) {
    sk.pose(anim, t);
    var all = sk.visible(anim, t, -1, t === 0 || !!rect);
    if (rect) all.forEach(function (x) {
      if (x.clip || !x.tris) return;
      x.full = x.area;
      x.area = Math.min(x.full, x.tris.reduce(function (s, tr) { return s + polyArea(clipRect(tr, rect)); }, 0));
    });
    var vis = all.filter(function (x) { return !x.clip && x.alpha >= o.alphaVisible; }).map(capped);
    var layers = o.designArea ? vis.reduce(function (s, x) { return s + x.area; }, 0) / o.designArea : null;
    // What the runtime draws: with o.zeroSkipped, an attachment at alpha exactly 0 is not drawn
    // (still in `all`, which says what is attached).
    var drawn = o.zeroSkipped ? all.filter(function (x) { return x.clip || x.alpha > 0; }) : all;
    // Drawn but invisible at this moment (alpha under alphaVisible): not in the layers above.
    var invisPx = drawn.reduce(function (s, x) { return s + (!x.clip && x.alpha < o.alphaVisible ? cap(x.area) : 0); }, 0);
    var lowItems = [];
    if (name != null) {
      drawn.forEach(function (x) {
        if (x.clip || x.alpha >= o.alphaHide) return;
        lowItems.push({ slot: x.slot, px: cap(x.area) });
        var k = x.slot + "\u0000" + name;
        var e = lowAlpha[k] || (lowAlpha[k] = { slot: x.slot, attachment: x.attachment, anim: name, region: x.region, sec: 0, area: 0, minAlpha: 1, t0: t, t1: t });
        e.sec += step; e.area = Math.max(e.area, cap(x.area)); e.minAlpha = Math.min(e.minAlpha, x.alpha); e.t1 = t;
      });
    }
    // CPU work at this moment: the pieces drawn, how many of them cannot be seen, their vertices.
    var pcs = drawn.filter(function (x) { return !x.clip; });
    var load = { pieces: pcs.length, inv: pcs.filter(function (x) { return x.alpha < o.alphaVisible; }).length,
      verts: pcs.reduce(function (s, x) { return s + (x.cost ? x.cost.v : 0); }, 0), links: pcs.reduce(function (s, x) { return s + (x.cost ? x.cost.links : 0); }, 0) };
    return { layers: layers, vis: vis, all: all, invisPx: invisPx, lowItems: lowItems, batch: batches(drawn, o.pageOf, o.clipBreaks), load: load };
  };
  var s = measure(null, 0, null);
  var setup = { layers: s.layers, vis: s.vis, batch: s.batch, shown: s.vis.map(function (x) { return x.slot; }), hiddenPx: s.invisPx, load: Object.assign({ t: 0 }, s.load) };
  var anims = Object.keys(json.animations || {}).map(function (name) {
    var anim = json.animations[name];
    var dur = animDuration(anim);
    var best = null, most = null, shown0 = null, vis0 = null, att0 = null, shownLater = {}, over = 0, overHigh = 0, lowTimeline = [], overTimes = [];
    // The moment with the most pieces drawn (then the most vertex links), and the most links.
    var heavy = null, heavyLinks = null;
    // Every sample: layers seen, pixels drawn but not seen, pieces bigger than the screen (for the
    // frame rate on the reference phone, worked out by the rules).
    var samples = [];
    // Pieces drawn bigger than the screen (a tiny stretched texture, a dimming base, left out): when,
    // per slot, and the highest layers left at any moment with them keyed off there.
    var bigTimes = {}, bigImage = {}, noBig = null;
    for (var t = 0; ; t += step) {
      var tt = Math.min(t, dur);
      var m = measure(anim, tt, name);
      if (shown0 == null) { vis0 = m.vis; shown0 = m.vis.map(function (x) { return x.slot; }); att0 = m.all.filter(function (x) { return !x.clip; }).map(function (x) { return x.slot; }); }
      else m.vis.forEach(function (x) { shownLater[x.slot] = 1; });
      if (o.overLayers != null && m.layers >= o.overLayers) { over += step; overTimes.push(tt); }
      if (o.highLayers != null && m.layers >= o.highLayers) overHigh += step;
      // Who is kept at low alpha at each sample; the rules decide which of them count.
      if (m.lowItems.length) lowTimeline.push({ t: tt, items: m.lowItems });
      if (!best || m.layers > best.layers) best = { layers: m.layers, t: tt, vis: m.vis, hiddenPx: m.invisPx };
      if (o.designArea) {
        var big = m.vis.filter(function (x) { return x.raw > o.designArea && !(x.tex && x.tex <= 256); });
        big.forEach(function (x) { (bigTimes[x.slot] = bigTimes[x.slot] || []).push(tt); bigImage[x.slot] = x.region; });
        // Each is one screen, less under a mask.
        var bigSheets = big.reduce(function (s, x) { return s + x.area; }, 0) / o.designArea;
        var left = m.layers - bigSheets;
        if (!noBig || left > noBig.layers) noBig = { layers: left, t: tt };
        samples.push({ t: tt, layers: m.layers, invisPx: m.invisPx, bigN: big.length, bigSheets: bigSheets, bigSlots: big.map(function (x) { return x.slot; }) });
      }
      if (!heavy || m.load.pieces > heavy.pieces || (m.load.pieces === heavy.pieces && m.load.links > heavy.links)) heavy = Object.assign({ t: tt }, m.load);
      if (!heavyLinks || m.load.links > heavyLinks.links) heavyLinks = Object.assign({ t: tt }, m.load);
      if (!most || m.batch.draws > most.draws) most = { draws: m.batch.draws, t: tt, switches: m.batch.switches, clips: m.batch.clips, edges: m.batch.edges, kinds: m.batch.kinds, segments: m.batch.segments };
      if (tt >= dur) break;
    }
    // Samples sit at both ends, so the counted time can pass the animation's length.
    if (dur > 0) { over = Math.min(over, dur); overHigh = Math.min(overHigh, dur); }
    return { name: name, dur: dur, peak: best.layers, t: best.t, vis: best.vis, hiddenPx: best.hiddenPx, load: heavy, loadLinks: heavyLinks, draws: most.draws, drawsT: most.t, switches: most.switches, clips: most.clips, edges: most.edges, kinds: most.kinds, segments: most.segments,
      shown0: shown0, vis0: vis0, att0: att0, shownLater: Object.keys(shownLater), overSec: over, overHighSec: overHigh, samples: samples, overWindows: windowsOf(overTimes, step, dur), lowTimeline: lowTimeline,
      big: Object.keys(bigTimes).map(function (k) { return { slot: k, image: bigImage[k], windows: windowsOf(bigTimes[k], step, dur) }; }), noBig: noBig };
  });
  return { setup: setup, anims: anims, lowAlpha: Object.keys(lowAlpha).map(function (k) { return lowAlpha[k]; }) };
}

// A polygon ([[x, y], ...]) cut to an axis-aligned rectangle, and a polygon's area.
function clipRect(poly, r) {
  var cut = function (p, inside, at) {
    var out = [];
    for (var i = 0; i < p.length; i += 1) {
      var a = p[i], b = p[(i + 1) % p.length], ia = inside(a), ib = inside(b);
      if (ia) out.push(a);
      if (ia !== ib) out.push(at(a, b));
    }
    return out;
  };
  var atX = function (v) { return function (a, b) { var k = (v - a[0]) / (b[0] - a[0]); return [v, a[1] + k * (b[1] - a[1])]; }; };
  var atY = function (v) { return function (a, b) { var k = (v - a[1]) / (b[1] - a[1]); return [a[0] + k * (b[0] - a[0]), v]; }; };
  poly = cut(poly, function (p) { return p[0] >= r.x0; }, atX(r.x0));
  if (poly.length) poly = cut(poly, function (p) { return p[0] <= r.x1; }, atX(r.x1));
  if (poly.length) poly = cut(poly, function (p) { return p[1] >= r.y0; }, atY(r.y0));
  if (poly.length) poly = cut(poly, function (p) { return p[1] <= r.y1; }, atY(r.y1));
  return poly;
}
function polyArea(p) {
  var s = 0;
  for (var i = 0; i < p.length; i += 1) { var a = p[i], b = p[(i + 1) % p.length]; s += a[0] * b[1] - b[0] * a[1]; }
  return Math.abs(s) / 2;
}

// A timeline that holds one value the whole time (every key the same apart from time and curve).
// Sample times (ascending) as spans [{ from, to }]: samples one step apart belong to one span.
function windowsOf(times, step, dur) {
  var out = [];
  times.forEach(function (t) {
    var w = out[out.length - 1], end = dur != null ? Math.min(t + step, dur) : t + step;
    if (w && t <= w.to + step * 0.5 + 1e-9) w.to = Math.max(w.to, end); else out.push({ from: t, to: Math.max(t, end) });
  });
  return out.map(function (w) { return { from: Math.round(w.from * 100) / 100, to: Math.round(w.to * 100) / 100 }; });
}
// Seconds covered by spans.
function spanSec(ws) { return (ws || []).reduce(function (s, w) { return s + (w.to - w.from); }, 0); }

// A key's value without its time and curve.
function keyValue(k) { var o = {}; Object.keys(k || {}).forEach(function (f) { if (!/^(time|curve|c[2-4])$/.test(f)) o[f] = k[f]; }); return JSON.stringify(o); }
function holds(keys) {
  if (!Array.isArray(keys) || keys.length < 2) return true;
  var first = keyValue(keys[0]);
  return keys.every(function (k) { return keyValue(k) === first; });
}

// Slots that do not change during one animation: every slot timeline holds one value, no deform,
// and every bone timeline on their bone or any bone above it holds one value. Bones under a
// constraint count as moving. Slots the animation does not key at all count too, so a slot shown
// in the setup pose and never touched is static in every animation.
function staticSlotsIn(json, name) {
  var a = (json.animations || {})[name] || {};
  var moved = {}, changed = {};
  Object.keys(a.bones || {}).forEach(function (b) {
    var tl = a.bones[b];
    if (Object.keys(tl).some(function (k) { return !holds(tl[k]); })) moved[b] = 1;
  });
  Object.keys(a.slots || {}).forEach(function (s) {
    var tl = a.slots[s];
    if (Object.keys(tl).some(function (k) { return !holds(tl[k]); })) changed[s] = 1;
  });
  [a.deform, a.attachments].forEach(function (d) { Object.keys(d || {}).forEach(function (skin) { Object.keys(d[skin] || {}).forEach(function (s) { changed[s] = 1; }); }); });
  ["ik", "transform", "path"].forEach(function (k) { (json[k] || []).forEach(function (c) { (c.bones || []).forEach(function (b) { moved[b] = 1; }); }); });
  // 4.2 physics: one bone each.
  (json.physics || []).forEach(function (c) { if (c.bone) moved[c.bone] = 1; });
  var parent = {};
  (json.bones || []).forEach(function (b) { parent[b.name] = b.parent || null; });
  var still = function (b) { for (var x = b; x; x = parent[x]) if (moved[x]) return false; return true; };
  return (json.slots || []).filter(function (s) { return !changed[s.name] && still(s.bone); }).map(function (s) { return s.name; });
}

// The draw orders a skeleton can show: the setup order (json.slots) and one per draw-order key,
// as lists of slot indexes from back to front (the runtime's offset rule).
function drawOrderKeys(json) {
  var keys = [];
  Object.keys(json.animations || {}).forEach(function (n) { var A = json.animations[n]; (A.drawOrder || A.draworder || []).forEach(function (k) { keys.push(k); }); });
  return keys;
}
function drawOrders(json) {
  var slots = json.slots || [], count = slots.length, index = {};
  slots.forEach(function (s, i) { index[s.name] = i; });
  var setup = slots.map(function (s, i) { return i; });
  var out = [setup];
  drawOrderKeys(json).forEach(function (k) {
    var offsets = (k.offsets || []).filter(function (o) { return index[o.slot] != null; });
    if (!offsets.length) return;
    var order = new Array(count).fill(-1), unchanged = [], orig = 0;
    offsets.forEach(function (o) {
      var at = index[o.slot];
      while (orig !== at) unchanged.push(orig++);
      var to = orig + (o.offset || 0);
      if (to >= 0 && to < count) order[to] = orig;
      orig++;
    });
    while (orig < count) unchanged.push(orig++);
    for (var i = count - 1; i >= 0; i--) if (order[i] === -1) order[i] = unchanged.pop();
    out.push(order);
  });
  return out;
}

// Slots that can be merged into one picture with others, judged over the whole skeleton: in every
// animation the slot holds one state (staticSlotsIn), and it is the same state in every animation
// (keyed the same from time 0 everywhere, or never keyed: a slot keyed in some animations and not
// others shows whatever played before). No draw-order key moves it, and at most one skin gives it
// an attachment. Whether merging also keeps the stacking is decided on runs of these (see
// spinerules), against every draw order.
function mergeableSlots(json) {
  var names = Object.keys(json.animations || {});
  var parent = {};
  (json.bones || []).forEach(function (b) { parent[b.name] = b.parent || null; });
  var still = names.map(function (n) { var s = {}; staticSlotsIn(json, n).forEach(function (x) { s[x] = 1; }); return s; });
  var moved = {};
  drawOrderKeys(json).forEach(function (k) { (k.offsets || []).forEach(function (o) { moved[o.slot] = 1; }); });
  var skins = {};
  var countSkin = function (map) { Object.keys(map || {}).forEach(function (s) { skins[s] = (skins[s] || 0) + 1; }); };
  if (Array.isArray(json.skins)) json.skins.forEach(function (s) { countSkin(s.attachments); });
  else Object.keys(json.skins || {}).forEach(function (k) { countSkin(json.skins[k]); });
  // The held value of every timeline on the slot and on its bones; null when one starts after 0.
  var sig = function (slot, A) {
    var parts = [], late = false;
    var add = function (label, tl) {
      Object.keys(tl || {}).sort().forEach(function (k) {
        var first = (tl[k] || [])[0];
        if (first && (first.time || 0) > 0) late = true;
        parts.push(label + k + "=" + keyValue(first));
      });
    };
    add("", (A.slots || {})[slot.name]);
    for (var b = slot.bone; b; b = parent[b]) add(b + ".", (A.bones || {})[b]);
    return late ? null : parts.join("|");
  };
  // A weighted mesh follows the bones its vertices name, not only the slot's bone: those bones and
  // the bones above them must have no timeline in any animation and no constraint.
  var keyed = {};
  names.forEach(function (n) { Object.keys(json.animations[n].bones || {}).forEach(function (b) { keyed[b] = 1; }); });
  ["ik", "transform", "path"].forEach(function (k) { (json[k] || []).forEach(function (c) { (c.bones || []).forEach(function (b) { keyed[b] = 1; }); }); });
  (json.physics || []).forEach(function (c) { if (c.bone) keyed[c.bone] = 1; });
  var boneNames = (json.bones || []).map(function (b) { return b.name; });
  var atts = {};
  var collect = function (map) { Object.keys(map || {}).forEach(function (slot) { Object.keys(map[slot] || {}).forEach(function (k) { (atts[slot] = atts[slot] || {})[k] = map[slot][k] || {}; }); }); };
  if (Array.isArray(json.skins)) json.skins.forEach(function (s) { collect(s.attachments); });
  else Object.keys(json.skins || {}).forEach(function (k) { collect(json.skins[k]); });
  var meshFollowsMoving = function (slotName) {
    var mine = atts[slotName] || {};
    return Object.keys(mine).some(function (k) {
      var a = mine[k], m = a.type === "linkedmesh" ? (mine[a.parent] || {}) : a;
      if ((a.type !== "mesh" && a.type !== "linkedmesh") || !m.vertices || !m.uvs || m.vertices.length <= m.uvs.length) return false;
      var v = m.vertices;
      for (var i = 0; i < v.length;) {
        var n = v[i++];
        for (var j = 0; j < n; j += 1, i += 4) for (var b = boneNames[v[i]]; b; b = parent[b]) if (keyed[b]) return true;
      }
      return false;
    });
  };
  return (json.slots || []).filter(function (s) {
    if (moved[s.name] || (skins[s.name] || 0) > 1) return false;
    if (!still.every(function (set) { return set[s.name]; })) return false;
    if (meshFollowsMoving(s.name)) return false;
    var sigs = names.map(function (n) { return sig(s, json.animations[n]); });
    return sigs.every(function (x) { return x != null && x === sigs[0]; });
  }).map(function (s) { return s.name; });
}

// Slots that can ever draw or clip: an attachment in the setup pose, or one keyed on in some
// animation, that is not a path, bounding box or point (those draw nothing).
// Slots a clipping attachment ends on: the clipped range stops after them.
function clipEnds(json) {
  var ends = {};
  var visit = function (map) { Object.keys(map || {}).forEach(function (slot) { Object.keys(map[slot] || {}).forEach(function (k) { var a = map[slot][k] || {}; if (a.type === "clipping" && a.end) ends[a.end] = 1; }); }); };
  if (Array.isArray(json.skins)) json.skins.forEach(function (s) { visit(s.attachments); });
  else Object.keys(json.skins || {}).forEach(function (k) { visit(json.skins[k]); });
  return ends;
}

function drawableSlots(json) {
  var types = {};
  var add = function (map) { Object.keys(map || {}).forEach(function (slot) { Object.keys(map[slot] || {}).forEach(function (key) { var a = map[slot][key] || {}; (types[slot] = types[slot] || {})[key] = a.type || "region"; }); }); };
  if (Array.isArray(json.skins)) json.skins.forEach(function (s) { add(s.attachments); });
  else Object.keys(json.skins || {}).forEach(function (k) { add(json.skins[k]); });
  var draws = function (slot, name) { var t = (types[slot] || {})[name]; return t !== "path" && t !== "boundingbox" && t !== "point"; };
  var can = {};
  (json.slots || []).forEach(function (s) { if (s.attachment && draws(s.name, s.attachment)) can[s.name] = 1; });
  Object.keys(json.animations || {}).forEach(function (n) {
    var sl = json.animations[n].slots || {};
    Object.keys(sl).forEach(function (s) { if ((sl[s].attachment || []).some(function (k) { return k.name != null && draws(s, k.name); })) can[s] = 1; });
  });
  return can;
}

// Slot alpha in one animation (slot color, then color/rgba/twoColor or alpha timelines; the
// attachment color left out) as keys [{ t, a, stepped, bezier }] plus the value before the first key.
function alphaKeys(slotData, tl) {
  var base = alphaOf(slotData.color);
  var curveKind = function (k) { return { stepped: k.curve === "stepped", bezier: Array.isArray(k.curve) || typeof k.curve === "number" || k.c2 != null }; };
  var color = tl.color || tl.rgba || tl.twoColor || tl.rgba2;
  var keys = color ? color.map(function (k) { return Object.assign({ t: k.time || 0, a: alphaOf(k.color || k.light) }, curveKind(k)); }) : [];
  if (tl.alpha) keys = tl.alpha.map(function (k) { return Object.assign({ t: k.time || 0, a: k.value == null ? 1 : k.value }, curveKind(k)); });
  return { base: base, keys: keys };
}

// Intervals [s, e] where alpha < thr (e = Infinity: to the end), and whether each is safe to act
// on: a bezier segment between two different values is not followed exactly here, so an interval
// that touches one is marked curved.
var EPS = 0.0001;
function lowIntervals(ak, dur, thr) {
  var k = ak.keys, segs = [];
  if (!k.length) return ak.base < thr ? [{ s: 0, e: Infinity, curved: false }] : [];
  if (k[0].t > 0) segs.push({ a: 0, b: k[0].t, va: ak.base, vb: ak.base, bezier: false });
  k.forEach(function (x, i) {
    var n = k[i + 1];
    segs.push(n ? { a: x.t, b: n.t, va: x.a, vb: x.stepped ? x.a : n.a, bezier: x.bezier && !x.stepped && x.a !== n.a } : { a: x.t, b: Infinity, va: x.a, vb: x.a, bezier: false });
  });
  var out = [], open = null, curved = false;
  segs.forEach(function (g) {
    var lowA = g.va < thr, lowB = g.vb < thr;
    if (lowA || lowB) curved = curved || g.bezier;
    if (lowA && lowB) { if (open == null) open = g.a; }
    else if (lowA) { if (open == null) open = g.a; out.push({ s: open, e: g.a + (thr - g.va) / (g.vb - g.va) * (g.b - g.a), curved: curved }); open = null; curved = false; }
    else if (lowB) { if (open != null) out.push({ s: open, e: g.a, curved: curved }); open = g.a + (g.va - thr) / (g.va - g.vb) * (g.b - g.a) + EPS; curved = g.bezier; }
    else { if (open != null) { out.push({ s: open, e: g.a, curved: curved }); open = null; } curved = false; }
  });
  if (open != null) out.push({ s: open, e: Infinity, curved: curved });
  return out.filter(function (x) { return (x.e === Infinity ? dur : x.e) - x.s > EPS; });
}

module.exports = { alphaKeys: alphaKeys, lowIntervals: lowIntervals, animDuration: animDuration, analyze: analyze, windowsOf: windowsOf, spanSec: spanSec, staticSlotsIn: staticSlotsIn, mergeableSlots: mergeableSlots, drawOrders: drawOrders, drawableSlots: drawableSlots, clipEnds: clipEnds, Skeleton: Skeleton, sample: sample };
