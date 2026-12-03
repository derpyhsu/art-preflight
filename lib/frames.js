// Seconds to frames, for the report and apply's change list. The skeleton's own fps when exported
// with it, else Spine's default 30. Where a picture is keyed off, the "off" frame is never before
// alpha drops under the line and the "on" frame never after it rises: a key on these frames hides
// nothing that can be seen.
"use strict";
var EPS = 1e-6;
function fpsOf(n) { return (n && n.fps) || 30; }
function at(t, fps) { return Math.round(t * fps); }
function off(t, fps) { return Math.ceil(t * fps - EPS); }
function on(t, fps) { return Math.floor(t * fps + EPS); }
module.exports = { fpsOf: fpsOf, at: at, off: off, on: on };
