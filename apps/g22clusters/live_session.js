// SPDX-License-Identifier: GPL-3.0-or-later
// Updated 2026-12-27 for native text and lamp image acknowledgement.
// Session state for all bundled layouts. Never persisted or armed by incoming data.
'use strict';

const RPM = 'de.bmw.infotainment.vehicle.CDS';
const KOMBI = 'de.bmw.infotainment.KombiIF';
const AGE = 2000;
const recent = (t, now) => t !== null && t <= now && now - t < AGE;
const word = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;

class LiveSession {
  constructor(stop) {
    this.stop = stop;
    this.at = { speed: null, rpm: null, warnings: null };
    this.forward = {};
    this.speedRaw = null;
    this.reset();
  }
  reset() {
    this.parkOnly = false;
    this.key = null;
    this.ready = false;
    this.seenPanel = false;
    this.started = null;
    this.uploads = new Map();
    this.shownLayers = new Set();
  }
  active() { return this.key !== null; }
  start(key, now) {
    this.reset();
    this.key = key;
    this.started = now;
  }
  fail(reason) {
    if (this.active()) this.stop(reason);
    else if (this.onInvalid) this.onInvalid();
  }
  // Each timestamp belongs to one field. Another signal or a demo frame
  // must never extend a stale reading. A late reply cannot revive a session.
  sample(field, valid, now, reason) {
    const expired = !recent(this.at[field], now);
    this.at[field] = valid ? now : null;
    if (!valid || expired) this.fail(reason);
  }
  speed(n, now) {
    this.speedRaw = n;
    this.sample('speed', word(n, 330 * 64), now, 'Speed data lost.');
    if (n !== 0 && (this.parkOnly || !this.ready || !(this.forward.stage || this.forward.selection)))
      this.fail('Wait for live display in Park before selecting Drive.');
  }
  gear(field, park, drive, other) {
    // Preserve an already loaded layout when backing out from rest. Never
    // interpret an ambiguous NP or invalid selector as a gear.
    const direction = drive ? 'D' : other || null;
    const changed = this.forward[field] !== direction;
    this.forward[field] = direction;
    if (!park && (this.parkOnly || !direction || !this.ready || (other && changed && this.speedRaw !== 0)))
      this.fail('Check the selector and reselect in Park.');
  }
  rpm(v, now) {
    this.sample('rpm', !!v && word(v.actualValueRPMEngineCrankshaft, 9000 * 4),
      now, 'Engine speed data lost.');
  }
  warnings(v, now) {
    // The factory display renders these independently through a permanent
    // opening. Slot IDs are telemetry only, never an instruction to dismiss.
    const slots = [1, 2, 3].map((i) => v && v['numberCheckControlMessage' + i]);
    this.at.warnings = slots.every((n) => word(n, 65534)) ? now : null;
    this.ids = slots.filter((n) => n > 0 && n < 65534);
  }
  warningStatus(now) {
    if (!recent(this.at.warnings, now)) return 'BMW message list unavailable';
    return this.ids.length ? 'BMW message IDs ' + this.ids.join(', ') : 'No BMW messages listed';
  }
  issue(now) {
    if (!recent(this.at.speed, now)) return 'Waiting for live speed.';
    if (!recent(this.at.rpm, now)) return 'Waiting for live engine speed.';
    return '';
  }
  // A mapping alone is not a display acknowledgement. A new session
  // also needs the current layout's own required layers.
  panel(state, disabled, shown) {
    if (!this.active()) return;
    if (disabled || state === 'unavailable' || (this.seenPanel && state !== 'shown'))
      return this.fail('Renderer released the panel.');
    if (state === 'shown' && shown) this.seenPanel = true;
  }
  // An image or a texture-backed layer can be announced before the renderer receives its pixels.
  // Only a first upload in Park may wait. Never extend a deadline on repeats.
  imageEvent(engine, ref, state, parked, now) {
    if (!this.active() || !ref) return false;
    if (state === 'shown') {
      this.shownLayers.add(ref);
      this.uploads.delete(ref);
      return false;
    }
    const wasShown = this.shownLayers.delete(ref);
    if (this.ready || state !== 'stalled' || !parked || wasShown) return false;
    const image = engine.images.find(i => i.ref === ref);
    const piece = engine.pieces.find(p => p.ref === ref);
    const uploading = image && image.visible && !image.img.visibleWhen &&
      (!image.img.sprite || image.asset);
    const bound = piece && piece.visible && !piece.piece.visibleWhen &&
      !piece.piece.alert && (piece.texAsset || piece.piece.usesFont || piece.piece.stripRed);
    if (!uploading && !bound) return false;
    if (!this.uploads.has(ref)) this.uploads.set(ref, now);
    return true;
  }
  required(engine, ref) {
    return engine.images.some(i => i.ref === ref && !i.img.visibleWhen) ||
      engine.pieces.some(p => p.ref === ref && p.requiredGauge);
  }
  expiredUpload(now) {
    for (const [ref, start] of this.uploads) {
      if (now < start || now - start >= 5000) return ref;
    }
    return null;
  }
  // Only allocated objects have refs. Pending jobs still gate final readiness.
  stageReady(engine) {
    return !this.uploads.size &&
      engine.images.every(i => !i.ref || i.img.visibleWhen || this.shownLayers.has(i.ref)) &&
      engine.pieces.every(p => !p.requiredGauge || (p.ref && this.shownLayers.has(p.ref)));
  }
  checkPanel(engine, parked, now) {
    if (engine.failed === engine.theme) return 'Layout failed.';
    // Target notifications are change-only. Across a quick swap the panel
    // may stay verified. Only positive acknowledgements for the new, unique
    // image refs can substitute for a repeated target event on this connection.
    const confirmed = this.stageReady(engine);
    const mapped = /^shown(?:$|[ :])/.test(engine.targetState);
    if (!this.seenPanel && engine.shown && mapped && engine.panelRendering === 'verified' &&
        confirmed && engine.images.some(i => i.ref && !i.img.visibleWhen && this.shownLayers.has(i.ref)))
      this.seenPanel = true;
    const subscribed = engine.subscriptionReady() && (!this.parkOnly || engine.panelRendering === 'verified');
    const complete = mapped && subscribed && confirmed &&
      this.seenPanel && engine.shown && !engine.waiting.length;
    if (!this.ready) {
      if (!parked || now < this.started || now - this.started >= 30000)
        return 'Display did not finish loading in Park.';
      if (complete) this.ready = true;
    } else if (!complete) return 'Display interrupted.';
    return '';
  }
}

module.exports = { LiveSession, RPM, KOMBI };
