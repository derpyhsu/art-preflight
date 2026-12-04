// Runs inside a Cocos Creator 3.x web build (evaluated by lib/capture.js, never required by Node).
// Puts one prefab (or a bare skeleton) on the empty Canvas, freezes its Spine at each sample of the
// card, and saves before | after frames and a video through the serving page (POST /save).
(function () {
  var cc = window.cc, sp = window.__sp;
  var frame = function () { return new Promise(function (r) { cc.director.once(cc.Director.EVENT_AFTER_DRAW, function () { r(); }); }); };
  var frames = async function (n) { for (var i = 0; i < n; i += 1) await frame(); };
  var dev = function () { return cc.director.root.device; };
  // The canvas as PNG right after a frame is drawn, with that frame's draw calls.
  var grab = function () {
    return new Promise(function (r) {
      cc.director.once(cc.Director.EVENT_AFTER_DRAW, function () { r({ url: cc.game.canvas.toDataURL("image/png"), draws: dev().numDrawCalls }); });
    });
  };
  var image = function (url) { return new Promise(function (res, rej) { var im = new Image(); im.onload = function () { res(im); }; im.onerror = rej; im.src = url; }); };
  var pixels = async function (url) {
    var im = await image(url), c = document.createElement("canvas");
    c.width = im.width; c.height = im.height;
    var g = c.getContext("2d"); g.drawImage(im, 0, 0);
    return g.getImageData(0, 0, im.width, im.height);
  };
  var jpeg = async function (url, w) {
    var im = await image(url), c = document.createElement("canvas");
    c.width = w; c.height = Math.round(im.height * w / im.width);
    c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.85);
  };
  // At its own size unless w is smaller (no upscaling, no resampling at full size).
  var bitmap = async function (url, w) { var im = await image(url); return w >= im.width ? createImageBitmap(im) : createImageBitmap(im, { resizeWidth: w, resizeHeight: Math.round(im.height * w / im.width), resizeQuality: "high" }); };
  var save = function (name, body) { return fetch("/save?name=" + encodeURIComponent(name), { method: "POST", body: body }).then(function (r) { if (!r.ok) throw new Error("save " + name); return name; }); };
  var BG = [72, 72, 72];
  // Pixels that differ by more than tol (0–255) in any channel, and their share of the frame; drawn:
  // the share of a that is not the clear colour (none in any frame: off screen or not drawn).
  var diff = async function (a, b, tol) {
    var A = await pixels(a), B = await pixels(b), n = 0, m = 0, t = tol == null ? 8 : tol, d = A.data, e = B.data;
    for (var i = 0; i < d.length; i += 4) {
      if (Math.abs(d[i] - e[i]) > t || Math.abs(d[i + 1] - e[i + 1]) > t || Math.abs(d[i + 2] - e[i + 2]) > t) n += 1;
      if (Math.abs(d[i] - BG[0]) > t || Math.abs(d[i + 1] - BG[1]) > t || Math.abs(d[i + 2] - BG[2]) > t) m += 1;
    }
    var all = A.width * A.height;
    return { px: n, share: Math.round(n / all * 100000) / 1000, drawn: Math.round(m / all * 1000) / 10 };
  };
  var canvasNode = function () { return cc.director.getScene().getComponentInChildren(cc.Canvas).node; };
  // The game's scripts are not in the build: their components come back null.
  var dropNull = function (root) { root.walk(function (n) { n._components = n._components.filter(Boolean); }); };
  var clear = function () {
    dropNull(cc.director.getScene());
    canvasNode().children.slice().forEach(function (k) { if (!k.getComponent(cc.Camera)) k.destroy(); });
  };
  var loadBundle = function (name) { return new Promise(function (res) { cc.assetManager.loadBundle(name, function (e, b) { res(e ? null : b); }); }); };
  var loadUuid = function (uuid) { return new Promise(function (res, rej) { cc.assetManager.loadAny({ uuid: uuid }, function (e, a) { if (e) rej(e); else res(a); }); }); };
  var uuidOf = function (a) { return a && (a.uuid || a._uuid); };
  var seek = function (sk, anim, t) {
    sk.paused = false;
    sk.clearTracks();
    sk.setToSetupPose();
    var e = sk.setAnimation(0, anim, false);
    e.trackTime = t;
    sk.updateAnimation(0);
    sk.paused = true;
    if (sk.markForUpdateRenderData) sk.markForUpdateRenderData();
  };
  // Every slot named in the list keyed off, as the card says to do.
  var keyOff = function (sk, names) {
    var n = 0;
    names.forEach(function (name) { var s = sk.findSlot(name); if (s) { s.setAttachment(null); n += 1; } });
    if (sk.markForUpdateRenderData) sk.markForUpdateRenderData();
    return n;
  };
  // Slots drawn but not seen right now (skeleton × slot × attachment alpha under 1%): a cross-check
  // only; what is keyed off is the card's own list.
  var unseen = function (sk) {
    var skel = sk._skeleton, list = skel.slots, out = 0, n = list.length != null ? list.length : list.size();
    for (var i = 0; i < n; i += 1) {
      var s = list.get ? list.get(i) : list[i], att = s.getAttachment ? s.getAttachment() : s.attachment;
      if (att && att.color && skel.color.a * s.color.a * att.color.a < 0.01) out += 1;
    }
    return out;
  };

  window.__stage = {
    setup: async function () {
      if (cc.profiler) cc.profiler.hideStats();
      var cam = cc.director.getScene().getComponentInChildren(cc.Camera);
      if (cam) cam.clearColor = new cc.Color(BG[0], BG[1], BG[2], 255);
      clear();
      var names = [];
      try { names = cc.settings.querySettings("assets", "projectBundles") || []; } catch (e) { /* older settings */ }
      for (var i = 0; i < names.length; i += 1) await loadBundle(names[i]);
      await frames(2);
      return { design: cc.view.getDesignResolutionSize(), canvas: [cc.game.canvas.width, cc.game.canvas.height], bundles: names };
    },
    // card: { id, prefabs: [{ uuid, file, node }] (the one the numbers came from first), skeleton
    //   (uuid), anim, at, slots, frames: [{ t, sheets, after, off }], w, video: { w, loops }, label }
    // A prefab whose skeleton is swapped at load (a nested prefab's override) is passed over; with
    // none left, the skeleton alone at the centre.
    capture: async function (card) {
      clear();
      var root = null, sk = null, used = null, tried = [];
      for (var q = 0; q < (card.prefabs || []).length && !sk; q += 1) {
        var pf = card.prefabs[q], p;
        try { p = await loadUuid(pf.uuid); } catch (e) { tried.push(pf.file + " 載入失敗"); continue; }
        root = cc.instantiate(p);
        dropNull(root);
        canvasNode().addChild(root);
        root.setPosition(0, 0, 0);
        root.walk(function (n) { n.active = true; });
        var all = root.getComponentsInChildren(sp.Skeleton).filter(function (s) { return uuidOf(s.skeletonData) === card.skeleton; });
        sk = all.filter(function (s) { return s.node.name === pf.node; })[0] || all[0] || null;
        if (sk) used = pf.file; else { tried.push(pf.file + " 裡沒有"); root.destroy(); root = null; }
      }
      if (!sk) {
        var data = await loadUuid(card.skeleton);
        root = new cc.Node("stage-skeleton");
        root.layer = canvasNode().layer;
        canvasNode().addChild(root);
        sk = root.addComponent(sp.Skeleton);
        sk.skeletonData = data;
      }
      // Only this skeleton draws: other renderers and effects off; a mask's own stencil stays.
      root.getComponentsInChildren(cc.Animation).forEach(function (a) { a.stop(); a.enabled = false; });
      root.getComponentsInChildren(cc.UIOpacity).forEach(function (o) { o.opacity = 255; });
      var R = cc.UIRenderer || cc.Renderable2D;
      if (R) root.getComponentsInChildren(R).forEach(function (r) { if (r !== sk && !r.node.getComponent(cc.Mask)) r.enabled = false; });
      if (cc.ParticleSystem2D) root.getComponentsInChildren(cc.ParticleSystem2D).forEach(function (p) { p.enabled = false; });
      sk.enabled = true;
      if (!sk.findAnimation(card.anim)) return { error: "骨架沒有動畫「" + card.anim + "」" };
      // W: the report's thumbnail width; V: each video panel's width, the canvas's own by default.
      var W = card.w || 360, V = (card.video && card.video.w) || cc.game.canvas.width, rows = [], pics = [], out = { id: card.id, node: sk.node.name, prefabFile: used, tried: tried };
      // Control: the same moment drawn twice must match, or the diff below means nothing.
      seek(sk, card.anim, card.at); await frames(2);
      var c1 = await grab();
      seek(sk, card.anim, card.at); await frames(2);
      var c2 = await grab();
      out.control = (await diff(c1.url, c2.url)).px;
      for (var i = 0; i < card.frames.length; i += 1) {
        var f = card.frames[i], names = f.off.map(function (k) { return card.slots[k]; });
        seek(sk, card.anim, f.t); await frames(2);
        var b = await grab(), seen = unseen(sk);
        seek(sk, card.anim, f.t);
        var found = keyOff(sk, names);
        await frames(2);
        var a = await grab(), d = await diff(b.url, a.url);
        var row = { t: f.t, sheets: f.sheets, after: f.after, off: names.length, found: found, unseen: seen, diffPx: d.px, diffShare: d.share, drawn: d.drawn, drawsBefore: b.draws, drawsAfter: a.draws };
        rows.push(row);
        pics.push({ row: row, b: await bitmap(b.url, V), a: await bitmap(a.url, V) });
        if (Math.abs(f.t - card.at) < 1e-6) {
          // A small JPEG for the card, and the frame itself as PNG (lossless) to open from it.
          out.before = await save(card.id + "-before.jpg", await jpeg(b.url, W));
          out.after = await save(card.id + "-after.jpg", await jpeg(a.url, W));
          out.beforeFull = await save(card.id + "-before.png", b.url);
          out.afterFull = await save(card.id + "-after.png", a.url);
          out.at = row;
        }
      }
      out.rows = rows;
      // Video: before | after side by side at the animation's speed, each panel at the canvas's own
      // size; text and bitrate grow with the panel.
      var H = pics[0].b.height, k = V / 300, top = Math.round(30 * k), foot = Math.round(46 * k), gap = Math.round(12 * k), cv = document.createElement("canvas");
      cv.width = V * 2 + gap; cv.height = top + H + foot;
      cv.width += cv.width % 2; cv.height += cv.height % 2;
      var g = cv.getContext("2d"), chunks = [], px = function (n) { return Math.round(n * k) + "px sans-serif"; };
      var bps = Math.min(20000000, Math.round(1500000 * k * k));
      out.video = { w: cv.width, h: cv.height, bps: bps };
      var draw = function (p) {
        var r = p.row;
        g.fillStyle = "#1b1d22"; g.fillRect(0, 0, cv.width, cv.height);
        g.drawImage(p.b, 0, top); g.drawImage(p.a, V + gap, top);
        g.fillStyle = "#e8e6e1"; g.font = "bold " + px(15);
        g.fillText("改前", 8 * k, 20 * k); g.fillText("改後", V + gap + 8 * k, 20 * k);
        g.font = px(12); g.fillStyle = "#a2a8b3";
        g.textAlign = "right"; g.fillText(card.anim + "  " + r.t.toFixed(2) + " 秒", cv.width - 8 * k, 20 * k); g.textAlign = "left";
        g.fillStyle = "#e8e6e1"; g.font = px(14);
        g.fillText("同時畫 " + r.sheets + " 張全螢幕大小的圖", 8 * k, top + H + 20 * k); g.fillText("同時畫 " + r.after + " 張", V + gap + 8 * k, top + H + 20 * k);
        g.fillStyle = "#a2a8b3"; g.font = px(12);
        g.fillText(card.label || "", 8 * k, top + H + 38 * k);
        g.fillText("畫面差異 " + (r.diffPx === 0 ? "0 像素" : r.diffShare + "%"), V + gap + 8 * k, top + H + 38 * k);
      };
      var step = (card.step || 0.1) * 1000, wait = function (ms) { return new Promise(function (res) { setTimeout(res, ms); }); };
      // The encoder sometimes hands back only a header (no frames) when it starts cold on a large
      // canvas: warm up on the first frame, and record again when the file comes back that small.
      var record = async function () {
        chunks = [];
        var rec = new MediaRecorder(cv.captureStream(30), { mimeType: "video/webm;codecs=vp9", videoBitsPerSecond: bps });
        rec.ondataavailable = function (e) { if (e.data.size) chunks.push(e.data); };
        var done = new Promise(function (r) { rec.onstop = r; });
        draw(pics[0]); rec.start(1000); await wait(300);
        for (var loop = 0; loop < ((card.video && card.video.loops) || 2); loop += 1) {
          for (var j = 0; j < pics.length; j += 1) { draw(pics[j]); await wait(step); }
        }
        rec.stop(); await done;
        return new Blob(chunks, { type: "video/webm" });
      };
      var blob = null;
      for (var tries = 0; tries < 3 && (!blob || blob.size < 10000); tries += 1) blob = await record();
      out.video.bytes = blob.size; out.video.tries = tries;
      out.video.file = blob.size ? await save(card.id + ".webm", blob) : null;
      clear();
      return out;
    }
  };
  return "stage ready";
})();
