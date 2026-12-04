// Engine adapters. The rules never look at the engine; an adapter only adds what a project layout
// can tell: folders the engine generates (skipped, only at that project's root) and the design
// resolution. With no adapter matching, the input is a plain folder: generic skips only, and the
// design resolution comes from --design.
//
// An adapter: { id, detect(input) -> project | null }, where project is
//   { kind, root, skipDirs: [names at root], design() -> { w, h, source } | null }, and optionally
//   placement(rel) -> where a skeleton file sits (scale, mask) for its areas on screen, and
//   stage() -> a stage for before | after captures (lib/capture.js), or { unsupported: reason }.
// Add an adapter only with a real project or a fixture to test it against.
"use strict";
var path = require("path");

var ADAPTERS = [require("./cocos")];

function detect(input) {
  var full = path.resolve(input);
  for (var i = 0; i < ADAPTERS.length; i += 1) {
    var p = ADAPTERS[i].detect(full);
    if (p) return p;
  }
  return null;
}

module.exports = { detect: detect, ADAPTERS: ADAPTERS };
