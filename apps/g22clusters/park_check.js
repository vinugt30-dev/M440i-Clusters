// SPDX-License-Identifier: GPL-3.0-or-later
// M440i Clusters 1.7.0. Only field callbacks can confirm a standstill.
// The general signal store refreshes old values on unrelated RPM samples.
'use strict';

const { RPM, KOMBI } = require('./live_session');
const SPEED = 'de.bmw.infotainment.vehicle.Vehicle2';
const GEAR = 'de.bmw.infrastructure.VehicleInformation';
const SPEED_AGE = 2000;
const PARK_AGE = 60000; // Gearbox fields can be notification-only.
const fresh = (at, now, limit) => at !== null && at <= now && now - at < limit;

class ParkCheck {
  constructor(stop, live) {
    this.live = live;
    this.stop = stop;
    this.zeroAt = null;
    this.parkAt = null;
    this.sources = {};
    this.departed = false;
    this.blocked = {};
  }
  // Reconnects must bring new samples. Never reuse an earlier zero or P.
  lost(iface) {
    if (this.live) {
      if (iface === SPEED) this.live.at.speed = null;
      if (iface === GEAR) this.live.forward = {};
      if (iface === RPM) this.live.at.rpm = null;
      if (iface === KOMBI) this.live.at.warnings = null;
      this.live.fail('Vehicle signal disconnected.');
    }
    if (iface === RPM || iface === KOMBI) return;
    if (iface === SPEED) this.zeroAt = null;
    if (iface === GEAR) {
      this.parkAt = null;
      this.blocked = {};
    }
    this.stop('Waiting for live vehicle data.');
  }
  speed(raw, now) {
    if (raw > 0 && raw < 65535) this.departed = true;
    this.zeroAt = raw === 0 ? now : null;
    if (this.live) this.live.speed(raw, now);
    if (this.zeroAt === null && !(this.live && this.live.active())) this.stop('A live speed of zero is required.');
  }
  gear(field, park, now, drive, other) {
    if (drive || other) this.departed = true;
    if (this.live) this.live.gear(field, park, drive, other);
    // A non-P report before the layout is ready cancels startup.
    // A second source cannot overrule a conflicting selector.
    this.blocked[field] = !park;
    if (!park) {
      this.parkAt = null;
      if (!(this.live && this.live.active())) this.stop('Live Park confirmation is required.');
    } else this.parkAt = now;
  }
  connected(ids) {
    return ids.every((id) => {
      const sub = this.sources[id];
      return sub && sub.available === true && !sub.error;
    });
  }
  liveFeeds() {
    return this.connected([SPEED, GEAR, RPM, KOMBI]);
  }
  ready(now) {
    return this.connected([SPEED, GEAR]) && fresh(this.zeroAt, now, SPEED_AGE) && fresh(this.parkAt, now, PARK_AGE) &&
      !this.blocked.stage && !this.blocked.selection;
  }
  // Observe the original read-only fields and their own provider lifetimes.
  watch(signals, iface, fields, log) {
    const aux = this.live && (iface === RPM || iface === KOMBI);
    if (!aux && iface !== SPEED && iface !== GEAR) return signals.watch(iface, '1', fields, log);
    const opts = { onUnavailable: () => this.lost(iface) };
    if (aux) {
      const rpm = iface === RPM;
      const field = rpm ? 'statusEngineSpeed2' : 'statusMenuCCMessage';
      const handle = fields[field];
      if (handle) {
        fields[field] = (v) => {
          if (rpm) this.live.rpm(v, Date.now());
          else this.live.warnings(v, Date.now());
          if (!rpm || v) handle(v);
        };
        opts.pollFields = [field];
        opts.pollMs = 750;
      }
    }
    if (iface === SPEED) {
      opts.pollMs = 750;
      opts.pollFields = ['statusCarSpeed2'];
    }
    return signals.watch(iface, '1', fields, log, opts).then((sub) => {
      this.sources[iface] = sub;
      return sub;
    });
  }
}
module.exports = { ParkCheck, SPEED, GEAR, SPEED_AGE, PARK_AGE };
