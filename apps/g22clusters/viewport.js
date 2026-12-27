// SPDX-License-Identifier: GPL-3.0-or-later
// All bundled artwork is authored at 1920 x 720. Only transform the final
// destination, so scales, texture coordinates and shader units stay intact.
'use strict';
const { WINDOW } = require('./check_control');
const sourceTop = 56;
const strip = 646;
const bottom = WINDOW.y - 6;
function create(camera, keepStrip) {
  const top = camera ? 112 : sourceTop;
  const scale = (bottom - top) / (strip - sourceTop);
  const x = (v) => Math.round(960 + (v - 960) * scale);
  const y = (v) => Math.round(top + (v - sourceTop) * scale);
  function project(rect) {
    const out = Object.assign({}, rect, {
      x: x(rect.x), y: y(rect.y),
      w: Math.max(1, x(rect.x + rect.w) - x(rect.x)),
      h: Math.max(1, y(rect.y + rect.h) - y(rect.y)),
    });
    if (rect.size) out.size = Math.max(1, Math.round(rect.size * scale));
    if (typeof rect.z === 'number') out.z = rect.z + 1;
    return out;
  }
  // Hide duplicate dial edges around the resized panel. The map space and
  // BMW message rectangle remain transparent even without the service stencil.
  // Optional edge trim stops above the top of BMW's gear and drive-mode text.
  const h = strip + (keepStrip ? 0 : 16) - top;
  return {project, top, h, inner:[x(0), x(1920), bottom, top]};
}
// Draw only the opaque strips. A single stretched solid tile per rectangle
// avoids running a custom fragment program over the whole instrument panel.
function margins(view) {
  const [left, right, bottom, top] = view.inner;
  const end = top + view.h;
  const rectangles = [];
  function add(x, y, x2, y2) {
    if (x < x2 && y < y2) rectangles.push({x, y, w: x2 - x, h: y2 - y});
  }
  add(0, top, left, bottom);
  add(right, top, 1920, bottom);
  add(0, bottom, 1920, WINDOW.y);
  add(0, WINDOW.y, WINDOW.x, end);
  // The right edge of the BMW opening overlaps the factory gear region.
  const rightEdge = WINDOW.x + WINDOW.w;
  add(rightEdge, WINDOW.y, 1920, Math.min(658, end));
  add(Math.max(rightEdge, 1424), 658, 1920, end);
  return rectangles;
}
module.exports = {create, margins};
