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
}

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

// [{ slot, attachment, blend, alpha, area }] for the current pose. Attachments under alphaMin are
// left out.
Skeleton.prototype.visible = function (anim, t, alphaMin) {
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
    var alpha = alphaOf(s.data.color);
    var colorKeys = tl.color || tl.rgba || tl.twoColor || tl.rgba2;
    if (colorKeys) alpha = sample(colorKeys, t, function (k) { return alphaOf(k.color || k.light); }, alpha);
    if (tl.alpha) alpha = sample(tl.alpha, t, function (k) { return k.value == null ? 1 : k.value; }, alpha);
    alpha *= alphaOf(att.color);
    if (alpha < alphaMin) return;
    var area = self.area(att, s);
    if (area > 0) out.push({ slot: s.data.name, attachment: attName, blend: s.blend, alpha: alpha, area: area });
  });
  return out;
};

Skeleton.prototype.area = function (att, slot) {
  var type = att.type || "region";
  var bone = slot.bone;
  if (type === "region") {
    var w = (att.width || 0) * (att.scaleX == null ? 1 : att.scaleX);
    var h = (att.height || 0) * (att.scaleY == null ? 1 : att.scaleY);
    return Math.abs(w * h * (bone.a * bone.d - bone.b * bone.c));
  }
  if (type === "linkedmesh") {
    var parent = (this.attachments[slot.data.name] || {})[att.parent];
    if (!parent) {
      var self = this;
      Object.keys(this.attachments).some(function (s) { parent = self.attachments[s][att.parent]; return parent && (parent.type === "mesh"); });
    }
    if (!parent || parent.type !== "mesh") return 0;
    att = parent;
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

// Peak fill per animation. designArea in px^2. Returns { setup, anims: [{ name, peak, t, top }] }.
function fillLayers(json, designArea, opts) {
  var sk = new Skeleton(json);
  var step = opts.sampleSec, alphaMin = opts.alphaVisible;
  var measure = function (anim, t) {
    sk.pose(anim, t);
    var vis = sk.visible(anim, t, alphaMin);
    // A piece cannot draw more than the whole screen: the part outside is not drawn.
    vis.forEach(function (x) { if (x.area > designArea) { x.area = designArea; x.capped = true; } });
    var total = vis.reduce(function (s, x) { return s + x.area; }, 0) / designArea;
    return { layers: total, vis: vis };
  };
  var setup = measure(null, 0);
  var anims = Object.keys(json.animations || {}).map(function (name) {
    var anim = json.animations[name];
    var dur = animDuration(anim);
    var best = null;
    for (var t = 0; ; t += step) {
      var tt = Math.min(t, dur);
      var m = measure(anim, tt);
      if (!best || m.layers > best.layers) best = { layers: m.layers, t: tt, vis: m.vis };
      if (tt >= dur) break;
    }
    return { name: name, dur: dur, peak: best.layers, t: best.t, vis: best.vis };
  });
  return { setup: setup.layers, setupVis: setup.vis, anims: anims };
}

module.exports = { fillLayers: fillLayers, Skeleton: Skeleton, sample: sample };
