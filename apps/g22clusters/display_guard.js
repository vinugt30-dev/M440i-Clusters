'use strict';
/**
 * Keep the first early panel loss or renderer quarantine across launches.
 * A panel-only interruption does not establish a cluster or HUD restart.
 * Only the renderer knows why the service withdrew the target.
 */

/** cluster-render's own window for a loss it puts down to an app (loss_guard_window_ms). */
const WINDOW_MS = 10000;
/** The setting the last trip is kept in (JSON text, '' for none). */
const KEY = '_displayGuard';

class DisplayGuard {
  /** settings: the kit's (get, set). */
  constructor(settings) {
    this.settings = settings;
  }

  /** The trip that turned the layout off: { theme, at, ms }, or null. */
  trip() {
    try {
      const t = JSON.parse(this.settings.get(KEY) || 'null');
      return t && typeof t === 'object' && typeof t.theme === 'string' ? t : null;
    } catch (_e) {
      return null;
    }
  }

  /**
   * The display service went away `ms` after the layout last changed on the display. `hold` is
   * vehicle.js hold(): while the car switches on or off the service goes away by itself.
   * Returns whether the layout was turned off.
   */
  lost(ms, hold, theme, now, reason) {
    if (hold || !(ms >= 0 && ms <= WINDOW_MS)) return false;
    this._turnOff(theme, ms, now, reason);
    return true;
  }

  /** The renderer itself keeps the app off (its quarantine event). */
  quarantined(theme, now, reason) {
    this._turnOff(theme, null, now, reason);
  }

  _turnOff(theme, ms, now, reason) {
    const detail = String(reason || '').replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 72);
    if (!this.trip()) this.settings.set(KEY, JSON.stringify({ theme: String(theme), at: now, ms, detail }));
    this.settings.set('_restoreLayout', '');
    this.settings.set('startWithCar', 'off');
  }

  details() {
    const t = this.trip();
    if (!t) return [];
    return ['Display protection active / ' + t.theme,
      t.ms === null ? 'Renderer quarantine' : 'Panel unavailable ' + t.ms + ' ms after display change',
      t.detail || 'No renderer reason supplied.',
      'Keep BMW original. No further theme tests.'];
  }
}

module.exports = { DisplayGuard, WINDOW_MS, KEY };
