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
const margins = [
  '#version 100',
  '#ifdef GL_FRAGMENT_PRECISION_HIGH',
  'precision highp float;',
  '#else',
  'precision mediump float;',
  '#endif',
  'varying vec2 v_uv;',
  'uniform vec2 u_size;',
  'uniform vec4 u_inner;',
  'uniform vec4 u_window;',
  'void main() {',
  '  vec2 p = v_uv * u_size + vec2(0.0, u_inner.w);',
  '  bool innerArea = p.x >= u_inner.x && p.x < u_inner.y && p.y < u_inner.z;',
  '  bool messageArea = p.x >= u_window.x && p.x < u_window.y && p.y >= u_window.z;',
  '  bool gearArea = p.x >= 1196.0 && p.x < 1424.0 && p.y >= 658.0;',
  '  gl_FragColor = vec4(0.0, 0.0, 0.0, (innerArea || messageArea || gearArea) ? 0.0 : 1.0);',
  '}',
].join('\n');
module.exports = {create, margins, windowBounds:[WINDOW.x, WINDOW.x + WINDOW.w, WINDOW.y, 0]};
