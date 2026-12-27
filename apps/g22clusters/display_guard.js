// SPDX-License-Identifier: GPL-3.0-or-later
// M440i Clusters, 2026-12-27. Settings history must never undo a panel loss.
'use strict';
const fs = require('fs');
const path = require('path');
const { randomBytes } = require('crypto');
const WINDOW_MS = 10000;
const KEY = '_displayGuard';

function validFault(t) {
  return !!t && typeof t.theme === 'string' && t.theme.trim().length > 0 &&
    Number.isFinite(t.at) && t.at >= 0 &&
    (t.ms === null || (Number.isFinite(t.ms) && t.ms >= 0)) &&
    (t.detail === undefined || typeof t.detail === 'string');
}

function read(file) {
  try { return fs.readFileSync(file, 'utf8'); }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

function record(first, latest) {
  // A local correlation number, independent of the VIN or the vehicle signals.
  return {format:1, caseId:randomBytes(12).toString('hex'), first, latest, used:false};
}

class DisplayGuard {
  constructor(settings, dir) {
    this.settings = settings;
    this.file = path.join(dir, 'display-fault.json');
    this.entry = null;
    this.problem = '';
    this.pending = null;
    this.running = null;
    this.invalid = this.file + '.invalid';
    if (settings.memoryOnly) {
      this.problem = 'Settings not available. Keep BMW original.';
      return;
    }
    try {
      if (read(this.invalid) !== null) throw Error('Unresolved storage fault');
      const prefs = read(path.join(dir, 'settings.json'));
      if (prefs !== null) {
        const disk = JSON.parse(prefs);
        if (!disk || typeof disk !== 'object' || Array.isArray(disk) ||
            disk[KEY] !== settings.get(KEY)) throw Error('Invalid stored preferences');
      }
      if (read(this.file + '.new') !== null) throw Error('Interrupted fault write');
      const saved = read(this.file);
      if (saved !== null) {
        const v = JSON.parse(saved);
        if (!v || v.format !== 1 || typeof v.caseId !== 'string' || !/^[a-f0-9]{24}$/.test(v.caseId) ||
            typeof v.used !== 'boolean' || !validFault(v.first) || !validFault(v.latest))
          throw Error('Unreadable fault history');
        this.entry = v;
      }
      this.importFault();
    } catch (_) {
      this.blockStorage();
    }
  }

  blockStorage() {
    // Do not let migration replace damaged evidence with healthy-looking defaults.
    // The kit checks memoryOnly before writing preferences and settings history.
    this.settings.memoryOnly = true;
    this.problem = 'Fault history unavailable. Keep BMW original.';
    this.cancel();
    try {
      const fd = fs.openSync(this.invalid, 'wx', 0o600);
      try { fs.writeFileSync(fd,'Fault history unavailable\n'); fs.fsyncSync(fd); }
      finally { fs.closeSync(fd); }
      const dir = fs.openSync(path.dirname(this.invalid), 'r');
      try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
    } catch (_) { /* Keep existing files intact even if the marker cannot be written. */ }
  }

  importFault() {
    try {
      const raw = this.settings.get(KEY);
      if (raw !== undefined && raw !== '') {
        const first = JSON.parse(raw);
        if (!validFault(first)) throw Error('Invalid legacy fault');
        if (!this.entry) this.save(record(first, first));
        else if (first.at !== this.entry.first.at || first.theme !== this.entry.first.theme ||
                 first.ms !== this.entry.first.ms) throw Error('Fault records disagree');
      } else if (this.entry) {
        this.settings.set(KEY, JSON.stringify(this.entry.first));
      }
    } catch (_) {
      this.blockStorage();
    }
  }

  trip() {
    return this.entry ? this.entry.first : this.problem ? {theme:'Unknown',detail:this.problem} : null;
  }

  save(next) {
    const tmp = this.file + '.new';
    try {
      const text = JSON.stringify(next);
      if (next.used && read(this.file) !== JSON.stringify(this.entry))
        throw Error('Stale review');
      const fd = fs.openSync(tmp, 'wx', 0o600);
      try {
        if (next.used && read(this.file) !== JSON.stringify(this.entry))
          throw Error('Review already consumed or superseded');
        fs.writeFileSync(fd, text);
        fs.fsyncSync(fd);
      }
      finally { fs.closeSync(fd); }
      fs.renameSync(tmp, this.file);
      const dir = fs.openSync(path.dirname(this.file), 'r');
      try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
      if (read(this.file) !== text) throw Error('Could not verify record');
      this.entry = next;
      return true;
    } catch (_) {
      this.problem = 'Cannot verify fault storage. Keep BMW original.';
      this.cancel();
      return false;
    }
  }

  lost(ms, hold, theme, now, reason) {
    // A recovery session must stop even outside the usual attribution window.
    if (!this.running && (hold || !(ms >= 0 && ms <= WINDOW_MS))) return false;
    this._turnOff(theme, Number.isFinite(ms) ? Math.max(0, Math.round(ms)) : null, now, reason);
    return true;
  }

  quarantined(theme, now, reason) {
    this._turnOff(theme, null, now, reason);
  }

  unavailable(theme, now, reason) {
    this._turnOff(theme, null, now, reason, true);
  }

  _turnOff(theme, ms, now, reason, unavailable) {
    this.cancel();
    const detail = String(reason || '').replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,72);
    const latest = {theme:String(theme), at:now, ms, detail};
    if (unavailable) latest.unavailable = true;
    const first = this.trip() || latest;
    if (!this.problem) {
      try { this.save(record(first, latest)); }
      catch (_) { this.problem = 'Fault record unavailable. Keep BMW original.'; }
    }
    if (!this.settings.get(KEY)) this.settings.set(KEY, JSON.stringify(first));
    this.settings.set('_restoreLayout', '');
    this.settings.set('startWithCar', 'off');
  }

  details() {
    if (this.problem) return ['Display protection active',this.problem];
    const e = this.entry;
    if (!e) return [];
    const last = e.latest;
    return [
      (this.running ? 'Parked check / previous loss / ' : 'Display protection active / ') + e.first.theme,
      (last.unavailable ? 'Panel unavailable' : last.ms === null ? 'Renderer quarantine' : 'Panel unavailable ' + last.ms + ' ms after display change') +
        ' / ' + last.theme,
      last.detail || 'No renderer reason supplied.',
      'Case ' + e.caseId,
    ];
  }

  cancel() { this.pending = this.running = null; }

  // The release team must verify the actual renderer and both firmware versions
  // against the bench report for this case. The hello flags cannot identify them.
  review(spec, now) {
    const e = this.entry;
    if (!Number.isFinite(now)) return null;
    const r = spec && spec.config && spec.config.reviewedRecovery;
    if (!e || e.used || this.problem || !r || !spec.version || r.version !== spec.version ||
        r.caseId !== e.caseId || r.backend !== 'id7' || r.panel !== '1920x720' ||
        !Number.isFinite(r.reviewedAt) || r.reviewedAt <= e.latest.at || now < r.reviewedAt ||
        !Number.isFinite(r.expiresAt) || now >= r.expiresAt || r.expiresAt - r.reviewedAt > 86400000 ||
        !['report','layout','renderer','mguFirmware','panelFirmware'].every(k =>
          typeof r[k] === 'string' && /^[a-zA-Z0-9_.-]{1,48}$/.test(r[k])) ||
        !['equipmentMatch','stableDisplay','warningsVisible','gaugesAccurate','releaseVerified']
          .every(k => r[k] === true)) return null;
    return r;
  }

  // Never record permission in preferences. Each button belongs to the
  // current confirmation step. A captured callback cannot grant a later one.
  check(spec, now, ready) {
    const r = this.review(spec,now);
    const p = this.pending;
    if (!ready || !r || !Number.isFinite(now) ||
        (p && (p.review !== r || now < p.last || now - p.start >= 30000))) {
      this.pending = null;
      return null;
    }
    if (p) p.last = now;
    return r;
  }

  advance(spec, now, ready, prior) {
    const r = this.check(spec,now,ready);
    if (!r || this.running || this.pending !== prior) return false;
    if (!prior || prior.phase === 'review') {
      this.pending = {review:r, phase:prior ? 'confirmed' : 'review',
        start:prior ? prior.start : now, last:now};
      return false;
    }
    if (prior.phase !== 'confirmed') return false;
    this.pending = null;
    // The exclusive writer re-reads the record before consuming the one use.
    if (!this.save(Object.assign({},this.entry,{used:true}))) return false;
    this.running = {layout:r.layout, last:now, expires:Math.min(now + 60000, r.expiresAt)};
    return true;
  }

  activeFor(layout, now) {
    const run = this.running;
    if (!run || run.layout !== layout || !Number.isFinite(now) ||
        now < run.last || now >= run.expires || this.problem) return false;
    run.last = now;
    return true;
  }
}
module.exports = {DisplayGuard,WINDOW_MS,KEY};
