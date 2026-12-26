// SPDX-License-Identifier: GPL-3.0-or-later
// M440i Clusters 1.6.1. Only field callbacks can confirm a standstill.
// The general signal store refreshes old values on unrelated RPM samples.
'use strict';

const SPEED = 'de.bmw.infotainment.vehicle.Vehicle2';
const GEAR = 'de.bmw.infrastructure.VehicleInformation';
const SPEED_AGE = 2000;
const PARK_AGE = 60000; // Gearbox fields can be notification-only.
const fresh = (at, now, limit) => at !== null && at <= now && now - at < limit;

class ParkCheck {
  constructor(stop) {
    this.stop = stop;
    this.zeroAt = null;
    this.parkAt = null;
    this.sources = {};
    this.blocked = {};
  }
  // Reconnects must bring new samples. Never reuse an earlier zero or P.
  lost(iface) {
    if (iface === SPEED) this.zeroAt = null;
    if (iface === GEAR) {
      this.parkAt = null;
      this.blocked = {};
    }
    this.stop('Waiting for live vehicle data.');
  }
  speed(raw, now) {
    this.zeroAt = raw === 0 ? now : null;
    if (this.zeroAt === null) this.stop('A live speed of zero is required.');
  }
  gear(field, park, now) {
    // A single non-P report cancels immediately, even between render ticks.
    // A second source cannot overrule a conflicting selector.
    this.blocked[field] = !park;
    if (!park) {
      this.parkAt = null;
      this.stop('Live Park confirmation is required.');
    } else this.parkAt = now;
  }
  ready(now) {
    return [SPEED, GEAR].every((id) => {
      const sub = this.sources[id];
      return sub && sub.available === true && !sub.error;
    }) && fresh(this.zeroAt, now, SPEED_AGE) && fresh(this.parkAt, now, PARK_AGE) &&
      !this.blocked.stage && !this.blocked.selection;
  }
  // Reuse the car's two existing subscriptions and permissions.
  watch(signals, iface, fields, log) {
    if (iface !== SPEED && iface !== GEAR) return signals.watch(iface, '1', fields, log);
    const opts = { onUnavailable: () => this.lost(iface) };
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
