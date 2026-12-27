// M440i Clusters changes, 2026-12-27. Based on idv7lol 0.2.38. GPL-3.0-or-later.
'use strict';
/**
 * idv7lol - your own layout on the whole instrument cluster of a BMW iDrive 7 (MGU) car.
 *
 * The app runs on the head unit (Node 8). It reads the car's signals
 * (vehicle.js), loads a theme compiled by the idv7lol Studio / theme
 * compiler (panel_*.wad) and draws it through the cluster-render service
 * (engine.js). Its own page on the central display (page.js) shows the
 * themes, the car's data and diagnostics; everything else is in the Settings
 * the kit builds from app.json. With "Online store" on, its Store tab offers
 * the themes of idv7lol.com (store.js), while the car is parked.
 *
 * 1.8.0: one selection applies a bundled layout. Restoring a previously
 * confirmed selection at startup is optional. Both paths require live Park.
 */
const fs = require('fs');
const path = require('path');
const mgu = require('./kit/mgu');
const { ClusterRender } = require('./cluster_render_client');
const { ClusterEngine, STRIP_Y, SETTLE_MS, STAGE_MS } = require('./engine');
const { LiveSession } = require('./live_session');
const { ParkCheck } = require('./park_check');
const { DisplayGuard } = require('./display_guard');
const bench = require('./bench_panel');
const { startVehicle } = require('./vehicle');
const tz = require('./tz');
const index = require('./themes_index');
const SHADERS = require('./shaders');
const { ThemeLibrary, UsbWatcher, PREFIX } = require('./usb_themes');
const units = require('./units');
const extras = require('./extras');
const panelView = require('./viewport');
const themeOptions = require('./options');
const { Store } = require('./store');
const net = require('./net');
const STORE_KEYS = require('./store_keys');
const qr = require('./kit/qr');
const thumbs = require('./thumbs');
const driveThemes = require('./drive_themes');
const checkControl = require('./check_control');
const { DriveRecorder } = require('./drive_recorder');

const G = require('./kit/gauges');
const { getLanguage, t: translate } = require('./kit/i18n');
const page = require('./page');

const W = page.W,
  H = page.H;
const APP_ID = 'g22clusters';
const builtIn = require('./panels');
const formatLabel = getLanguage() === 'zh-CN' ? translate : page.ascii;
const STORE_TAB = page.MODERN_TABS.indexOf('Store');
const SPORT_TAB = page.MODERN_TABS.indexOf('Sport');
const DATA_TAB = page.MODERN_TABS.indexOf('Data');
// the store looks for the catalog, then for themes sent from a phone, this often while it shows
const STORE_LOOK_MS = 15000;
// and for the catalog again once the one on show is this old (half a minute when the tab opens)
const STORE_CATALOG_MS = 5 * 60 * 1000;
const drawLabel = page.labels(formatLabel);

function loadFonts(theme) {
  const fonts = {};
  theme.fonts.forEach((fam) => {
    const metrics = require('./font_' + fam);
    const pixels = fs.readFileSync(path.join(__dirname, 'font_' + fam + '.wad'));
    fonts[fam] = { metrics, pixels };
  });
  return fonts;
}

/** A bundled theme by id, or one installed from USB by its "usb:<id>" key. */
function loadTheme(key, library) {
  if (library && String(key).indexOf(PREFIX) === 0) {
    const got = library.load(key);
    return { key, theme: got.theme, fonts: loadFonts(got.theme), imageDir: got.imageDir };
  }
  const entry = index.themes.find((t) => t.id === key) || index.themes[0];
  if (!entry) throw new Error('no themes bundled');
  const pkg = builtIn.read(entry);
  return { key: entry.id, theme: pkg.theme, fonts: loadFonts(pkg.theme), pixels: pkg.images };
}

mgu.run({
  // MGU may start a service without providing any screens. Do not create
  // a second vehicle connection if the normal UI is in this process.
  async background(ctx) {
    if (!ctx.app.rhmiApplication && ctx.settings.get('startWithCar') === 'on' &&
        ctx.settings.get('_restoreLayout')) return runClusters(ctx);
  },
  start: runClusters,
});

async function runClusters(ctx) {
    const { ui, settings, log } = ctx;
    const version = (ctx.spec && ctx.spec.version) || '0.0.0';
    log.info(
      'M440i Clusters ' + version + ' starting; themes: ' + index.themes.map((t) => t.id).join(', '),
    );

    // Read the protection record before any migration can rewrite preferences.
    const guard = new DisplayGuard(settings, ctx.dataDir || process.cwd());
    // Never import a 1.6.0 display preference as startup consent.
    if (settings.get('show') === 'on') settings.set('show', 'off');
    // Older profiles could have a speed preset labelled in miles.
    if (['canada', 'metric', 'custom'].indexOf(settings.get('units')) < 0)
      settings.set('units', 'custom');
    const saved = () => settings.get('_restoreLayout') || '';
    const remember = (key) => {
      if (guard.trip()) key = '';
      if (saved() !== key) settings.set('_restoreLayout', key);
    };
    // A successful start on an older renderer path cannot arm this one.
    // Do not erase a recorded display loss during this one-time migration.
    if (settings.get('_panel185') !== 1) {
      remember('');
      if (settings.get('startWithCar') === 'on') settings.set('startWithCar', 'off');
      settings.set('_panel185', 1);
    }
    const boot = Date.now();
    let restoreKey = '';
    let pending = settings.get('startWithCar') === 'on' ? saved() : '';
    let layoutNote = '';
    let engine;
    const session = new LiveSession((why) => endDisplay(why));
    session.onInvalid = () => { if (guard.pending) guard.cancel(); };
    const showing = () => session.active();
    const endDisplay = (reason) => {
      guard.cancel();
      pending = '';
      if (!session.active() && !(engine && engine.shown)) return;
      session.reset();
      layoutNote = reason || '';
      if (engine) {
        engine.wantSince = null;
        engine.setShown(false);
        if (cutOpen) followCheckControl();
      }
    };
    const rendererFault = (why) => {
      if (session.active()) remember('');
      endDisplay(why);
    };
    const parkCheck = new ParkCheck((why) => {
      // An initial provider can still be starting. Only a clear departure
      // cancels a pending boot. A running session loses permission immediately.
      if (guard.pending || session.active() || parkCheck.departed) endDisplay(why);
    }, session);
    if (ctx.app && ctx.app.on) ctx.app.on('shutdown', () => endDisplay());
    // Panic always wins. Clearing it never re-arms a layout.
    let stopAll = false;
    if (ctx.onPanic)
      ctx.onPanic((on) => {
        stopAll = !!on;
        if (stopAll) { remember(''); endDisplay('Display cancelled.'); }
      });
    // the Time zone setting (daylight saving included, tz.js); 'offset' uses the fixed Clock offset
    const utcOffset = () =>
      tz.offsetMinutes(
        settings.get('timeZone'),
        Date.now(),
        Number(settings.get('utcOffset')) || 0,
      );
    let sportVisible = false;
    // Check Control slots provide optional status, independent of the window.
    const vehicle = startVehicle(ctx, {
      parkCheck,
      redline: 7000,
      // The raw KombiIF callback is monitored by parkCheck.watch before dispatch.
      wanted: () => {
        const ids = showing() && engine ? engine.theme.signals : [];
        return sportVisible ? ids.concat(['engine.intake.temp', 'engine.boost']) : ids;
      },
    });

    const library = new ThemeLibrary({ dataDir: ctx.dataDir || process.cwd(), log });
    const themeKeys = () => index.themes.map((t) => t.id).concat(library.list().map((t) => t.key));
    // The cluster's theme is the setting "clusterTheme". It was "theme", which is the kit's own
    // key for the colours of this page: a theme chosen under the old name is carried over once.
    const THEME = 'clusterTheme';
    if (settings.get('_clusterThemeMoved') !== 1) {
      const old = settings.get('theme');
      const item = settings.item(THEME);
      if (
        typeof old === 'string' &&
        item &&
        settings.get(THEME) === item.default &&
        old !== item.default &&
        themeKeys().indexOf(old) >= 0
      )
        settings.set(THEME, old);
      settings.set('_clusterThemeMoved', 1);
    }
    let current;
    try {
      current = loadTheme(settings.get(THEME), library);
    } catch (e) {
      log.warn('theme ' + settings.get(THEME) + ' failed, using the first bundled one: ' + e);
      current = loadTheme(index.themes[0].id);
    }
    // Only commit changes while parked. An active selection survives movement.
    let dirtyLayout = false;
    const modeFilter = new driveThemes.ModeFilter();
    let choice = { key: current.key, mode: null, factory: false, from: 'theme' };
    let loadError = ''; // why the theme wanted could not be loaded, for the page
    let usbNote = '';
    // '' or why a theme from a stick could not be saved here (Status page)
    let storage = library.storage();
    if (storage) log.warn('usb: ' + storage);
    // M440i built-in themes. Use the filtered choice and keep the saved options untouched.
    const modeLook = () => driveThemes.modePreset(
      choice, current, settings.get('palette'));
    let shownColour = null;
    const currentChoices = () => {
      const values = themeOptions.choicesFor(settings, current.key, current.theme);
      const look = modeLook();
      if (look) values.colour = look.colour;
      return values;
    };
    const basePaletteId = () => {
      const look = modeLook();
      if (look) return look.palette;
      const manual = settings.get('palette');
      const sel = current.theme.paletteSelection;
      if (manual && manual !== 'auto' && sel.allowManual && current.theme.palettes[manual])
        return manual;
      const raw = vehicle.store.get('drive.mode');
      const mode = raw && raw.valid && raw.value === 'SPORT_INDIVIDUAL' &&
        !sel.byDriveMode.SPORT_INDIVIDUAL ? { valid: true, value: 'SPORT' } : raw;
      if (
        mode &&
        mode.valid &&
        sel.byDriveMode[mode.value] &&
        current.theme.palettes[sel.byDriveMode[mode.value]]
      )
        return sel.byDriveMode[mode.value];
      return sel.default;
    };

    const paletteId = () => extras.paletteId(basePaletteId(), settings, vehicle.store);
    const groups = () => units.unitGroups(settings);
    const temperatureText = (v) => units.readout(v, 'temperature', settings);
    const themeShown = () => {
      const values = currentChoices();
      shownColour = values.colour;
      const base = themeOptions.applyOptions(current.theme, values, []);
      return extras.apply(units.applyUnits(base, groups()), settings, vehicle.store, utcOffset());
    };

    let cutOpen = false; // the Check Control cut-out is open (followCheckControl)
    // Keep a recorded loss latched across selection and startup.
    if (guard.trip()) {
      pending = '';
      remember('');
      if (settings.get('startWithCar') === 'on') settings.set('startWithCar', 'off');
    }
    const turnedOff = (why) => {
      captureFault('display protection', null, why);
      rendererFault('Display protection active. Keep BMW original.');
      log.warn(
        why +
          ': display stopped. Theme ' +
          current.key +
          ', Check Control window ' +
          (cutOpen ? 'open' : 'closed'),
      );
    };

    const client = new ClusterRender(APP_ID);
    function available() {
      return !stopAll &&
        client.ready && !client.quarantine && settings.get('demo') !== 'on' &&
        !vehicle.car.data().demo && vehicle.live() && !vehicle.hold();
    }
    function parked() {
      return available() && parkCheck.ready(Date.now());
    }
    function liveIssue(now) {
      if (guard.trip() && (!guard.activeFor(current.key,now) || !parked() ||
          client.backend !== 'id7' || !onReviewPage() || !recentService(now)))
        return 'Display protection active. Keep BMW original.';
      return signalIssue(now);
    }
    function signalIssue(now) {
      if (!available()) return 'Live vehicle data and a connected renderer are required. Turn demo off.';
      if (engine && engine.dcsmDown) return 'BMW display service unavailable. Keep BMW original.';
      if (!client.cuts) return 'Update cluster-render for Check Control support.';
      if (!client.texts) return 'Native renderer text required. Keep BMW original.';
      if (!/(^|,)panel:1920x720(,|$)/.test(String(client.targets || '')))
        return 'BMW message window requires a 1920 x 720 panel.';
      if (!parkCheck.liveFeeds()) return 'Waiting for speed, gear and RPM connections.';
      return session.issue(now);
    }
    function permitted() {
      if (!session.active()) return false;
      const now = Date.now();
      if (uploadExpired(now)) return false;
      const wasReady = session.ready;
      const reason = liveIssue(now) || (!cutOpen && 'BMW message window unavailable.') ||
        (session.key !== current.key && 'Layout changed.') ||
        session.checkPanel(engine, parkCheck.ready(now), now);
      if (reason) {
        if (engine.failed === engine.theme) {
          captureFault('load error', null, engine.loadFault || reason);
          rendererFault('Layout failed. See Renderer.');
        }
        else if (reason === 'Display interrupted.' || reason === 'Display did not finish loading in Park.') {
          captureFault('panel incomplete', null, panelStatus());
          rendererFault(reason);
        } else endDisplay(reason);
        return false;
      }
      if (!wasReady && session.ready) remember(restoreKey);
      return true;
    }
    let retryMs = 0;
    function panelStatus() {
      return 'Panel ' + (engine.targetState || 'unknown') +
        ' / rendering ' + (engine.panelRendering || 'unreported') +
        (retryMs ? ' / retry ' + retryMs + ' ms' : '');
    }
    // Capture a fault before teardown discards the layer references.
    // Never let diagnostics interrupt the existing fault and shutdown handlers.
    let lastFault = [];
    let captured = false;
    function captureFault(kind, ref, reason) {
      try {
        if (captured || !session.active()) return;
        const clean = (v, n) => String(v == null ? '' : v).slice(0, n)
          .replace(/[\x00-\x1f\x7f]/g, ' ').trim();
        let key = 'unmapped';
        if (ref && kind.indexOf('refused ') !== 0) {
          const piece = engine.pieces.find(p => p.ref === ref);
          const image = engine.images.find(i => i.ref === ref || i.asset === ref);
          const font = Object.keys(engine.fontRefs).find(f => engine.fontRefs[f] === ref);
          if (piece) key = 'piece ' + piece.piece.key;
          else if (image) key = 'image ' + image.img.key;
          else if (font) key = 'font ' + font;
        }
        const detail = clean(reason, 192) || 'No reason supplied';
        lastFault = [
          'Last fault  ' + clean(current.theme.name, 28) + ' / ' + clean(kind, 32),
          'Ref ' + (clean(ref, 16) || '?') + ' / ' + clean(key, 46),
          'Reason  ' + detail.slice(0, 64)
        ];
        for (let i = 64; i < detail.length; i += 64) lastFault.push(detail.slice(i, i + 64));
        captured = true;
      } catch (_) {
        // Best effort only. Do not change renderer state.
      }
    }
    function uploadExpired(now) {
      const ref = session.expiredUpload(now);
      if (ref === null) return false;
      captureFault('stalled', ref, 'No image shown within 5 seconds.');
      rendererFault('Image timeout. See Renderer.');
      return true;
    }
    client.on('layer', (ref, state, reason) => {
      if (state === 'error') return captureFault(state, ref, reason);
      const now = Date.now();
      if (uploadExpired(now)) return;
      if (session.ready && state !== 'shown' && session.required(engine, ref)) {
        captureFault('layer ' + state, ref, reason || 'Required layer no longer shown');
        return rendererFault('Instrument layer lost. See Renderer.');
      }
      if (session.imageEvent(engine, ref, state, state === 'stalled' && parkCheck.ready(now), now)) return;
      if (state === 'stalled') captureFault(state, ref, reason);
    });
    client.on('refused', (op, ref, reason) => captureFault('refused ' + op, ref, reason));
    engine = new ClusterEngine({
      client,
      log,
      target: 'panel',
      theme: themeShown(),
      fonts: current.fonts,
      paletteId,
      shiftSettings: settings,
      viewport: () => panelView.create(settings.get('driverCamera') === 'on', settings.get('keepStrip') !== 'off'),
      // Renderer grace periods cannot override a lost vehicle signal.
      enabled: permitted,
      verifiedStages: () => session.parkOnly,
      stageReady: activeEngine => session.active() && session.stageReady(activeEngine),
      onTickError: () => {
        captureFault('update failed', null, engine.loadFault || 'Layout update failed.');
        rendererFault('Layout update failed. See Renderer.');
      },
      beforeSwap: () => session.fail('Layout changed. Reselect in Park.'),
      live: vehicle.live,
      signals: vehicle.store,
      loadImage: (img) => current.pixels ? current.pixels[img.file] : fs.readFileSync(path.join(current.imageDir, img.file)),
      sweep: () => false,
      // a theme's map window shows the map another app draws, unless switched off
      map: () => settings.get('map') !== 'off',
      utcOffsetMinutes: utcOffset,
      // Keep every dial inside the original logical drawing bounds.
      stripY: () => STRIP_Y,
      hold: vehicle.hold,
      settleMs: SETTLE_MS,
      stageMs: STAGE_MS,
      onLoss: (ms, reason) => {
        if (guard.lost(ms, vehicle.hold(), current.theme.name, Date.now(), reason))
          turnedOff(
            'panel unavailable ' + Math.round(ms) + ' ms after the layout changed on it',
          );
      },
    });
    let idlePanel = false, serviceAt = null, serviceUptime = null;
    let serviceNote = 'Waiting for display service report.';
    function recentService(now) {
      return serviceAt !== null && now >= serviceAt && now - serviceAt < 7500;
    }
    function cancelCheck() {
      if (guard.pending || guard.running) endDisplay('Parked check stopped.');
    }
    client.on('ready', () => {
      idlePanel = false;
      serviceAt = null;
      serviceUptime = null;
      serviceNote = 'Waiting for display service report.';
      cancelCheck();
      log.info('cluster-render connected: ' + client.backend + ' ' + client.targets);
      client.status();
    });
    client.on('status', (report) => {
      // The renderer reports slot state, not exact equipment identity.
      const now = Date.now();
      const state = bench.readReport(report, APP_ID, !!guard.running, session.seenPanel, session.ready);
      const restarted = !state.issue && serviceUptime !== null && state.uptime < serviceUptime;
      const expired = !recentService(now);
      serviceNote = restarted ? 'Display service restarted.' : state.issue;
      serviceAt = serviceNote ? null : now;
      if (!state.issue) serviceUptime = state.uptime;
      if ((guard.pending || guard.running) && (state.loss || restarted || engine.dcsmDown)) {
        const why = serviceNote || 'BMW display service unavailable';
        guard.unavailable(current.theme.name, now, why);
        return turnedOff(why);
      }
      if ((guard.pending || guard.running) && (expired || serviceNote)) cancelCheck();
      if (!engine.dcsmDown || !showing()) return;
      const why = 'BMW display service unavailable';
      if (engine.shown && engine.targetState.indexOf('shown') === 0 &&
          guard.lost(Date.now() - engine.changedAt, vehicle.hold(), current.theme.name, Date.now(), why))
        return turnedOff(why);
      captureFault('panel unavailable', null, why);
      rendererFault(why);
    });
    client.on('disconnected', () => {
      idlePanel = false;
      serviceAt = null;
      serviceUptime = null;
      serviceNote = 'Renderer disconnected.';
      retryMs = 0;
      captureFault('connection lost', null, 'Renderer disconnected');
      rendererFault('Renderer disconnected.');
      log.warn('cluster-render disconnected');
    });
    client.on('target', (target, state, holder, reason, guideDisabled, disabled, rendering, retry, flagsOK) => {
      if (target !== 'panel') return;
      retryMs = Number.isFinite(retry) && retry > 0 ? retry : 0;
      idlePanel = bench.idleEvent(state, holder, reason, rendering, retry, flagsOK);
      if (!guard.running && !idlePanel) serviceAt = null;
      if ((guard.pending || guard.running) && state === 'unavailable') {
        guard.unavailable(current.theme.name, Date.now(), reason || 'Panel unavailable');
        return turnedOff('Panel unavailable during parked check');
      }
      if (guard.pending && !idlePanel) guard.cancel();
      if (guard.running) {
        const shown = state === 'shown';
        const verifying = rendering === 'checking' && !session.ready;
        if (!flagsOK || retry !== -1 || reason !== '' ||
            (shown && (holder !== 'us' || (!verifying && rendering !== 'verified'))) ||
            (!shown && !idlePanel && state !== 'acquiring'))
          return rendererFault('Panel verification lost.');
      }
      if (session.ready && state === 'shown' && !engine.subscriptionReady()) {
        captureFault('panel subscription', null, panelStatus());
        return rendererFault('Panel subscription lost. See Renderer.');
      }
      if (session.active() && (disabled || state === 'unavailable' ||
          (session.seenPanel && state !== 'shown'))) {
        captureFault('panel ' + state, null, panelStatus());
        remember('');
      }
      session.panel(state, disabled, engine.shown);
      if (state === 'unavailable') endDisplay('Cluster unavailable.');
    });
    client.on('refused', () => rendererFault('Request refused. See Renderer.'));
    client.on('layer', (ref, state) => {
      if (state === 'stalled' && session.uploads.has(ref)) {
        permitted(); // Recheck Park, fresh signals, warning window and renderer.
        return;
      }
      if (state === 'error' || state === 'stalled') rendererFault('Layer failed. See Renderer.');
    });
    // cluster-render 0.9.0 and newer report quarantine. An empty reason
    // means the connection closed and does not remove display protection.
    client.on('quarantine', (reason) => {
      if (!reason) return;
      log.warn('cluster-render keeps the layout off the cluster: ' + reason);
      // Quarantine can arrive in place of the hello, before any session.
      pending = '';
      guard.quarantined(current.theme.name, Date.now(), reason);
      turnedOff('kept off by the renderer');
    });
    client.on('budget', (cap, max, reason) =>
      log.info(
        'upload budget ' + cap + ' / ' + max + ' KB/s' + (reason ? ' (' + reason + ')' : ''),
      ),
    );
    client.connect();
    engine.start();
    setupThemeOptions();
    /**
     * "Theme options" at the bottom of Settings, where the kit draws its own rows: the options of
     * the theme on show (options.js). A change draws the layout again once, as units do.
     */
    function setupThemeOptions() {
      if (!ctx.settingsRow) return;
      const sheet = require('./kit/sheet');
      const optionSettings = themeOptions.sheetSettings({
        settings,
        current: () => current,
        changed: () => {
          log.info(
            'theme options: ' +
              JSON.stringify(themeOptions.choicesFor(settings, current.key, current.theme)),
          );
          const reapply = session.active() && parked();
          if (!session.active() || reapply) {
            endDisplay();
            engine.setTheme(themeShown(), current.fonts);
            if (reapply) selectLayout(restoreKey || current.key, false);
          }
          redraw();
        },
      });
      ctx.settingsRow({
        label: 'Theme options',
        value: () =>
          themeOptions.summary(
            current.theme,
            themeOptions.choicesFor(settings, current.key, current.theme),
          ),
        open: () =>
          themeOptions.optionsOf(current.theme).length
            ? sheet.listSheet(optionSettings, 'Theme options')
            : null,
      });
    }
    /**
     * A theme key the app has (bundled or from USB). Asked several times a second, so the USB
     * themes' list (read from disk) is taken again at most every 5 s.
     */
    let usbKeys = null;
    let usbKeysAt = 0;
    const knownKey = (k) => {
      if (typeof k !== 'string') return false;
      if (index.themes.some((t) => t.id === k)) return true;
      if (k.indexOf(PREFIX) !== 0) return false;
      const now = Date.now();
      if (!usbKeys || now - usbKeysAt > 5000 || now < usbKeysAt) {
        usbKeys = library.list().map((t) => t.key);
        usbKeysAt = now;
      }
      return usbKeys.indexOf(k) >= 0;
    };
    /** The Theme setting's theme: the one the Themes tab shows and steps from. */
    const pickedKey = () => (knownKey(settings.get(THEME)) ? settings.get(THEME) : current.key);
    const bundled = (key) => index.themes.some((t) => t.id === key);
    function loadChoice(next) {
      const key = next.key;
      if (!key || !knownKey(key)) return false;
      try {
        const changed = current.key !== key;
        if (changed) {
          const pkg = loadTheme(key, library);
          if (pkg.key !== key) throw new Error('Missing layout');
          current = pkg;
        }
        choice = next;
        loadError = '';
        if (dirtyLayout || changed || shownColour !== currentChoices().colour || engine.failed === engine.theme) {
          engine.setTheme(themeShown(), current.fonts);
          dirtyLayout = false;
        }
        return true;
      } catch (e) {
        loadError = 'Could not load ' + key + '. Pick another theme.';
        log.warn(loadError + ' ' + e);
        return false;
      }
    }
    function selectLayout(key, automatic, filteredMode) {
      pending = '';
      if (!parked()) {
        layoutNote = 'Choose in Park at zero speed with live data and demo off.';
        return;
      }
      if (guard.trip()) {
        endDisplay();
        layoutNote = 'Display protection active. Keep BMW original. See Renderer.';
        return;
      }
      if (automatic && settings.get('startWithCar') !== 'on') return;
      const issue = liveIssue(Date.now());
      if (issue || !bundled(key)) {
        layoutNote = issue || 'Select a built-in theme.';
        return;
      }
      const m = vehicle.store.get('drive.mode');
      const mode = filteredMode || (m && m.valid ? m.value : null);
      const next = driveThemes.choose(settings, mode, key, knownKey);
      if (next.factory) {
        endDisplay();
        layoutNote = 'BMW original assigned in ' + driveThemes.modeName(mode) + '. Select again in another mode.';
        return;
      }
      if (!bundled(next.key)) return;
      if (session.active() && session.key === next.key && !dirtyLayout && choice.mode === mode) {
        restoreKey = key;
        if (session.ready) remember(key);
        return;
      }
      endDisplay();
      beginLayout(next, key, automatic);
    }
    function beginLayout(next, key, automatic) {
      // Disarm before a new layout loads. Only a fresh panel acknowledgement
      // and completed staging can make a selection eligible for the next boot.
      remember('');
      if (!loadChoice(next)) { layoutNote = loadError; return; }
      layoutNote = liveIssue(Date.now());
      if (layoutNote || !parked()) return;
      restoreKey = key;
      captured = false;
      session.start(current.key, Date.now());
      session.parkOnly = !!guard.running;
      followCheckControl();
      permitted();
      log.info((automatic ? 'restored ' : 'selected ') + current.key);
    }
    function followChoice() {
      if (guard.trip()) { pending = ''; return; }
      const now = Date.now();
      const m = vehicle.store.get('drive.mode');
      const mode = modeFilter.update(m && m.valid ? m.value : null, now);
      if (session.active()) {
        if (!parked() || !session.ready) return;
        const changedMode = settings.get('byMode') === 'on' && mode &&
          m && m.valid && mode === m.value && mode !== choice.mode;
        if (dirtyLayout || changedMode) selectLayout(restoreKey || pickedKey(), false, mode);
        return;
      }
      // This is one startup opportunity, never a reconnect or return-to-P switch.
      if (!pending) return;
      if (stopAll || parkCheck.departed || guard.trip() || now < boot || now - boot >= 60000 ||
          !bundled(pending) || settings.get('startWithCar') !== 'on') {
        pending = '';
        return;
      }
      if (parked() && !liveIssue(now)) selectLayout(pending, true);
    }
    // Set the native opening BEFORE any layer, including when no Check
    // Control list is published. Release it only after removing our layers.
    function followCheckControl() {
      const want = session.active();
      if (want === cutOpen) return;
      try {
        client.cutout('panel', want ? checkControl.WINDOW : null, checkControl.CUTOUT_ID);
        cutOpen = want;
      } catch (e) {
        log.warn('BMW window unavailable: ' + e);
        if (want) rendererFault('BMW message window unavailable.');
        else cutOpen = false;
      }
    }
    followChoice();
    setInterval(() => {
      // Also check when the renderer is idle. A lost signal never auto-resumes.
      if (guard.pending) guard.check(ctx.spec, Date.now(), canRecover());
      if (showing()) permitted();
      followChoice();
      followCheckControl();
    }, 250);

    setInterval(() => { if (client.ready && !client.blocked) client.status(); }, 5000);
    if (!ui) return; // headless automatic start, no screen APIs or USB tasks

    const sport = new extras.Sport(settings, vehicle.store, utcOffset);
    setInterval(() => {
      sport.sample(Date.now(), vehicle.live() && !vehicle.car.data().demo && !vehicle.hold());
    }, 100);
    // "Record drives": the signals to a recording the Studio replays (drive_recorder.js)
    const recorder = new DriveRecorder({ dataDir: ctx.dataDir || process.cwd(), log });
    const recordOn = () =>
      settings.get('recordDrive') === 'on' && vehicle.live() && !vehicle.car.data().demo;
    setInterval(() => recorder.tick(vehicle.store, Date.now(), recordOn()), 100);
    setInterval(() => recorder.copyToSticks(), 30000);

    /* ---------- the app's own page (drawing in page.js) ---------- */
    // "modern": tabs with the themes' sketches and the car's data, then the four text pages.
    // "classic": the four text pages alone, as the app was before.
    const classic = () => settings.get('interface') === 'classic';
    let tab = 0; // modern: index into page.MODERN_TABS
    let textPageNo = 0; // classic: 0 status, 1 signals, 2 renderer, 3 about
    let drawn = null; // what the last frame showed: the page is drawn again only when it changes
    let dragX = 0; // Themes tab: how far a finger has pulled the sketches sideways (page px)
    let touchDown = null; // where that finger went down
    let dragBusy = false; // a frame of that pull is being drawn
    const redraw = () => {
      drawn = null;
    };

    function onReviewPage() {
      return !!ui && ui.isVisible('MAIN') && ui.hasFocus('MAIN') &&
        (classic() ? textPageNo === 2 : tab === page.MODERN_TABS.indexOf('Renderer'));
    }
    function canRecover() {
      const now = Date.now();
      return onReviewPage() && !session.active() && !engine.shown && !engine.preload &&
        !cutOpen && !client.cutouts.size && !client.layers.size && !client.layerHosts.size &&
        client.backend === 'id7' && !client.blocked && idlePanel && recentService(now) &&
        !pending && !saved() && settings.get('startWithCar') === 'off' &&
        parked() && !signalIssue(now);
    }
    function recoveryModel() {
      if (!guard.trip()) return null;
      if (guard.running) return {lines:[
        (session.ready ? 'Parked check active' : 'Loading parked check') + ' / BMW original ends this check.',
        'Confirm gauges and BMW warnings remain visible. Stay in Park.'
      ]};
      if (guard.problem) return null;
      if (guard.entry.used) return {lines:['Check already used. Keep BMW original.']};
      const now = Date.now();
      const r = guard.review(ctx.spec, now);
      if (!r || !bundled(r.layout)) {
        guard.cancel();
        const lines = ['Matching hardware review required. Keep BMW original.'];
        lines.push(serviceNote || (!recentService(now) ? 'Waiting for a current display report.' :
          idlePanel ? 'Display service available / idle panel reported.' : 'Waiting for idle panel.'));
        return {lines};
      }
      const lines = [
        'Bench report ' + r.report + ' / renderer ' + r.renderer,
        'MGU ' + r.mguFirmware + ' / instrument firmware ' + r.panelFirmware
      ];
      if (!guard.check(ctx.spec, now, canRecover())) {
        lines.push(serviceNote || signalIssue(now) || 'Requires Park, fresh data and a confirmed idle panel.');
        return {lines};
      }
      const prior = guard.pending;
      const step = !prior ? 0 : prior.phase === 'review' ? 1 : 2;
      const name = index.themes.find(t => t.id === r.layout).name || r.layout;
      lines.push('Isolated bench only / ' + name + ' / one check up to 60 seconds.');
      lines.push(['Review the hardware match before continuing.',
        'Confirm all factory gauges and warnings are visible.',
        'Stay in Park. BMW original ends the check.'][step]);
      return {lines, step, label:['Review hardware match','Confirm BMW original','Show ' + name + ' in Park'][step],
        act:() => {
          if (guard.review(ctx.spec, Date.now()) !== r || !bundled(r.layout)) return show();
          if (guard.advance(ctx.spec, Date.now(), canRecover(), prior)) {
            try {
              beginLayout({key:r.layout, mode:null, factory:false, from:'theme'}, '', false);
            } catch (e) {
              rendererFault('Parked check failed. Keep BMW original.');
            } finally {
              if (!session.active()) guard.cancel();
            }
          }
          return show();
        }};
    }

    // A theme's data for its sketch, without its fonts and pictures (kept: the page shows three).
    const sketches = {};
    const sketchOf = (key) => {
      if (key === current.key) return current.theme;
      if (!sketches[key]) {
        try {
          if (String(key).indexOf(PREFIX) === 0) sketches[key] = library.load(key).theme;
          else {
            const entry = index.themes.find((t) => t.id === key);
            sketches[key] = entry ? index.cards[entry.id] : null;
          }
        } catch (e) {
          log.warn('sketch of ' + key + ': ' + e);
          sketches[key] = null;
        }
      }
      return sketches[key];
    };
    // The bundled themes' pictures (thumbs.js); a theme without one shows its sketch.
    const pictures = thumbs.library(__dirname, log);
    const pictureOf = (key) => {
      const entry = index.themes.find((t) => t.id === key);
      return entry && entry.thumb ? pictures.get(entry.thumb) : null;
    };
    const forgetUsbSketches = () => {
      usbKeys = null; // the USB themes changed: knownKey reads them again
      Object.keys(sketches).forEach((k) => {
        if (k.indexOf(PREFIX) === 0) delete sketches[k];
      });
    };

    const stateNow = () => {
      const st = engine.status();
      const vs = vehicle.status();
      return page.stateOf({
        showing: showing(),
        session: session.active(),
        complete: session.ready,
        trip: guard.trip(),
        recovering: !!guard.running,
        connected: st.connected,
        quarantine: st.quarantine,
        failed: st.failed,
        shown: st.shown,
        hold: vehicle.hold(),
        live: vehicle.live(),
        demo: vs.demo,
        theme: current.theme.name,
        palette: st.palette,
        stopAll,
        factory: null,
        loadError,
      });
    };
    const text = (id) => {
      const s = vehicle.store.get(id);
      return s && s.value !== undefined && s.value !== null ? String(s.value) : '';
    };

    function removeUsbTheme() {
      if (current.key.indexOf(PREFIX) !== 0) {
        usbNote = 'Only themes installed from USB can be removed. This one is built in.';
        return;
      }
      const name = current.theme.name;
      library.remove(current.key);
      forgetUsbSketches();
      settings.set(THEME, index.themes[0].id);
      usbNote = 'Removed ' + name + '.';
    }

    /* ---------- the online store: the Store tab (store.js) ---------- */
    const dataDir = ctx.dataDir || process.cwd();
    const storeOn = () => settings.get('store') === 'on';
    const onStore = () => !classic() && tab === STORE_TAB && storeOn();
    let storeSel = 0; // which theme of the catalog the tab shows
    let storeArmed = false; // Install was pressed once: the next press installs
    let storeLooked = 0; // when the store last asked the site for anything
    let storeShown = false; // the Store tab was the one on show at the last frame
    let leaseRead = { at: 0, lease: null }; // the uplink's lease, read once a second at most
    let phoneQr = null;
    const store = new Store({
      dataDir,
      library,
      log,
      appVersion: builtIn.parserVersion,
      shaders: SHADERS,
      fonts: index.fonts.length ? index.fonts : ['sans'],
      keys: STORE_KEYS,
      get: net.get,
      lease: () => {
        const now = Date.now();
        if (now - leaseRead.at > 1000 || now < leaseRead.at)
          leaseRead = { at: now, lease: net.readLease(dataDir) };
        return leaseRead.lease;
      },
      // parked: no speed known (a bench), or one under walking pace
      moving: () => {
        const v = vehicle.store.number('vehicle.speed');
        return page.isNum(v) && v > 3;
      },
      bundled: index.themes.map((th) => th.id),
      onChange: () => {
        forgetUsbSketches();
        if (onStore()) show();
      },
      onInstalled: (meta) => {
        storage = library.storage();
        // a new copy of the theme on show replaced its files: reload it, as from a stick
        if (meta.key !== current.key) return;
        try {
          current = loadTheme(current.key, library);
          engine.setTheme(themeShown(), current.fonts);
        } catch (e) {
          log.warn('theme reload failed: ' + e);
        }
      },
    });
    // a car that moves off ends a download, whatever is on screen by then
    setInterval(() => store.tick(), 1000);
    /** The site's page for this car as a QR code, the smallest that holds it. */
    const phoneCode = () => {
      if (!phoneQr) {
        const bytes = Buffer.from(store.phoneUrl(), 'utf8');
        let v = 1;
        while (v < 40 && qr.capacity(v, 'M') < bytes.length) v++;
        phoneQr = qr.encode(bytes, { version: v, ecl: 'M' });
      }
      return phoneQr;
    };
    /** Ask the site again: the catalog while there is none, then what a phone sent. */
    const storeLook = (opening) => {
      if (!onStore() || store.busy) return;
      storeLooked = Date.now();
      const age = Date.now() - store.loadedAt;
      if (!store.loaded || age > STORE_CATALOG_MS || age < 0 || (opening && age > 30000))
        store.refresh(() => store.loaded && store.checkInbox());
      else store.checkInbox();
    };
    const storeModel = () => {
      const m = { format: formatLabel, qr: null, lines: null, item: null };
      if (!storeOn()) {
        m.lines = [
          'The online store is off',
          'Themes from idv7lol.com, installed here without a USB stick.',
          'Turn it on in Settings > Online store.',
          'It needs internet for apps: mgu-uplink from the MGU Store and a phone hotspot.',
          'It works only while the car is parked.',
        ];
        return m;
      }
      m.qr = phoneCode();
      const blocked = store.blocked();
      if (!store.items.length) {
        m.lines = [
          'Online store',
          blocked ||
            store.error ||
            (store.busy || !store.loaded ? 'Loading the catalog...' : 'The catalog has no themes.'),
        ];
        return m;
      }
      storeSel = Math.max(0, Math.min(store.items.length - 1, storeSel));
      const it = store.items[storeSel];
      m.item = Object.assign({}, it, { status: store.statusOf(it) });
      m.at = storeSel + 1;
      m.count = store.items.length;
      m.progress =
        store.busy === it.id && store.progress ? store.progress.bytes / store.progress.total : null;
      m.note = store.error || blocked || store.note;
      m.bad = !!(store.error || blocked);
      m.hint = storeArmed
        ? 'Install ' + it.name + '? Press Yes, install. Next cancels.'
        : 'Next: another theme   ·   Install: this one   ·   From your phone: they install by themselves';
      return m;
    };
    // The bar's Theme and Palette buttons are Next and Install while the store shows.
    let barShown = '';
    const syncBar = () => {
      const want = onStore() ? (storeArmed ? 'armed' : 'store') : 'main';
      if (want === barShown) return;
      barShown = want;
      ui.text('BTN_THEME', translate(want === 'main' ? 'Theme' : 'Next'));
      ui.text(
        'BTN_PALETTE',
        translate(want === 'main' ? 'Palette' : want === 'armed' ? 'Yes, install' : 'Install'),
      );
    };
    function storeNext() {
      storeArmed = false;
      if (store.items.length) storeSel = (storeSel + 1) % store.items.length;
      store.note = '';
      store.error = '';
      return show();
    }
    function storeInstall() {
      const it = store.items[storeSel];
      if (!it || store.busy) return show();
      const status = store.statusOf(it);
      if (status === 'installed' || status === 'bundled') {
        storeArmed = false;
        store.note = it.name + ' is already in the car. Pick it in the Themes tab.';
        return show();
      }
      if (!storeArmed) {
        storeArmed = true;
        return show();
      }
      storeArmed = false;
      store.install(it);
      return show();
    }

    let presetChanging = false;
    const refreshKeys = extras.layoutKeys.concat([
      'driverCamera', 'keepStrip', 'temperature', 'pressure', 'power', 'byMode', 'timeZone', 'utcOffset',
      'shiftStyle',
    ]);
    settings.onChange((k) => {
      if (k[0] !== '_') cancelCheck();
      if (!guard.trip() && settings.get('_displayGuard')) {
        guard.importFault();
        endDisplay('Display protection active. Keep BMW original.');
      }
      if (guard.trip()) {
        if (saved()) remember('');
        if (settings.get('startWithCar') === 'on') settings.set('startWithCar', 'off');
      }
      if (k === 'units' && settings.get(k) !== 'custom' && !presetChanging) {
        const canada = settings.get(k) === 'canada';
        presetChanging = true;
        try {
          settings.set('temperature', 'celsius');
          settings.set('pressure', canada ? 'psi' : 'bar');
          settings.set('power', canada ? 'hp' : 'kw');
        } finally { presetChanging = false; }
      }
      if (['temperature','pressure','power'].indexOf(k) >= 0 && !presetChanging &&
          settings.get('units') !== 'custom') settings.set('units', 'custom');
      if (refreshKeys.indexOf(k) >= 0 || /^modeTheme/.test(k)) dirtyLayout = true;
      redraw();
      if (k === THEME) selectLayout(settings.get(THEME), false);
      if (k === 'startWithCar') {
        pending = '';
        if (guard.trip() && settings.get(k) === 'on') settings.set(k, 'off');
      }
      if (k === 'demo' && settings.get(k) === 'on') endDisplay('Demo data enabled.');
      if (k === 'palette' && parked()) {
        if (shownColour !== currentChoices().colour) {
          const reapply = session.active();
          endDisplay();
          engine.setTheme(themeShown(), current.fonts);
          if (reapply) selectLayout(restoreKey || current.key, false);
        } else {
          try { engine.recolour(); }
          catch (e) {
            captureFault('palette update failed', null, e.message);
            rendererFault('Palette update failed. See Renderer.');
          }
        }
      }
      // the store switched off: nothing more comes from the site, a download under way too
      if (k === 'store' && !storeOn()) store.cancel();
      // "Theme from USB on show > Remove it from the car" is a one-off: it goes back to Keep
      if (k === 'usbRemove' && settings.get('usbRemove') === 'remove') {
        removeUsbTheme();
        settings.set('usbRemove', 'keep');
      }
    });

    function draw() {
      const t = ctx.theme();
      const cv = ctx.canvas(W, H).clear(t.bg);
      const st = engine.status();
      const vs = vehicle.status();
      const state = stateNow();
      const signals = vehicle.store;
      const pid = basePaletteId();
      const modern = !classic();
      sportVisible = modern && tab === SPORT_TAB;
      if (modern && tab === 0) {
        // the Theme setting's theme, which the cluster shows unless a drive mode chose another
        const keys = themeKeys();
        const picked = showing() ? current.key : pickedKey();
        const i = Math.max(0, keys.indexOf(picked));
        const side = (d) => {
          if (keys.length < 2 || (keys.length === 2 && d < 0)) return null;
          const key = keys[(i + d + keys.length) % keys.length];
          const th = sketchOf(key);
          return th
            ? { theme: th, palette: th.paletteSelection.default, pic: pictureOf(key) }
            : null;
        };
        const mid = sketchOf(picked) || current.theme;
        const midPid = picked === current.key ? pid : mid.paletteSelection.default;
        page.themesPage(cv, t, {
          format: formatLabel,
          themes: [side(-1), { theme: mid, palette: midPid, pic: pictureOf(picked) }, side(1)],
          layer: G.layer,
          state,
          layers: mid.layers,
          paletteName: settings.get('palette') === 'auto' ? 'Auto (' + midPid + ')' : midPid,
          note: layoutNote || usbNote || state.detail,
          count: keys.length,
          at: i + 1,
          dx: dragX,
          go: stepTheme,
          select: () => choose(picked),
        });
      } else if (modern && tab === STORE_TAB) {
        page.storePage(cv, t, storeModel());
      } else if (sportVisible) {
        sport.draw(cv, t, Date.now());
      } else if (modern && tab === DATA_TAB) {
        const litres = signals.number('fuel.volume');
        const range = signals.number('vehicle.range');
        page.dataPage(cv, t, {
          temperatureText,
          format: formatLabel,
          layer: G.layer,
          theme: { theme: current.theme, palette: pid, pic: pictureOf(current.key) },
          state,
          mode: text('drive.mode'),
          source: vs.demo ? 'Demo' : vehicle.live() ? 'Live' : 'Not live',
          speed: signals.number('vehicle.speed'),
          rpm: signals.number('engine.rpm'),
          redline: Number(settings.get('redlineRpm')) || 7000,
          gear: text('transmission.gear'),
          programme: text('transmission.mode'),
          fuelPct: signals.number('fuel.level'),
          fuelLitres: litres,
          fuelText: page.isNum(range) ? page.fmt(range) + ' km' : '',
          oil: signals.number('engine.oil.temp'),
          coolant: signals.number('engine.coolant.temp'),
        });
      } else {
        const n = modern ? tab - page.TEXT_TABS_FROM : textPageNo;
        const now = Date.now();
        page.textPage(cv, t, n, {
          recovery: n === 2 ? recoveryModel() : null,
          format: formatLabel,
          version,
          state,
          themeLine:
            current.theme.name +
            '  ·  ' +
            (st.shown ? st.layers + ' planned layers' : current.theme.layers + ' compiled layers') +
            '  ·  ' +
            current.theme.compiledWith,
          warningLine: (cutOpen ? 'Window reserved' : 'BMW original') + '  ·  ' + session.warningStatus(now),
          mapLine: st.map || 'Available in Atlas and RS Dynamic with Maps on cluster',
          rendererLine:
            (st.connected ? 'connected (' + st.backend + ')' : 'not connected') +
            '  ·  panel: ' +
            st.target +
            '  ·  refused ops: ' +
            st.refused +
            (st.textLayers ? '  ·  text layers: ' + st.textLayers : '') +
            (st.connected ? '  ·  cut-outs: ' + (client.cuts ? 'yes' : 'no') : ''),
          carLine:
            (vs.demo ? 'DEMO' : vehicle.live() ? 'live' : 'not live') +
            '  ·  ' +
            page.fmt(signals.number('vehicle.speed')) +
            ' km/h  ·  ' +
            page.fmt(signals.number('engine.rpm')) +
            ' rpm  ·  gear ' +
            (text('transmission.gear') || '-') +
            '  ·  oil ' +
            temperatureText(signals.number('engine.oil.temp')) +
            '  ·  coolant ' +
            temperatureText(signals.number('engine.coolant.temp')),
          modeLine:
            (text('drive.mode') || '-') +
            '  ·  shift programme ' +
            (text('transmission.mode') || '-') +
            '  ·  layout: ' +
            (session.ready ? current.theme.name : showing() ? 'Loading' : 'BMW original'),
          fuel: vs.fuel,
          providers: vs.providers,
          recording:
            settings.get('recordDrive') === 'on' || recorder.list().length ? recorder.status() : '',
          usb:
            library.list().length +
            ' installed  ·  ' +
            (usbNote ||
              (storage
                ? 'Themes cannot be saved: ' + storage
                : 'Copy themes to idv7lol/themes on a USB stick and plug it in.')),
          demo: vs.demo,
          signals: signals
            .ids()
            .sort()
            .map((id) => {
              const s = signals.get(id);
              const v = typeof s.value === 'number' ? Math.round(s.value * 100) / 100 : s.value;
              return {
                text: id + '  =  ' + v + '   (' + Math.round((now - s.at) / 100) / 10 + ' s)',
                fresh: s.valid && now - s.at < 3000,
              };
            }),
          raw: Object.keys(vs.raw).map((k) => k + ': ' + vs.raw[k]),
          connected: st.connected,
          quarantine: st.quarantine,
          lines: guard.details().concat([panelStatus(),
            'Native text ' + (!client.ready ? 'unknown' : client.texts ? 'supported' : 'unavailable') +
            ' / active runs ' + st.textLayers]).concat(engine.preload ? ['Preparing textures / remaining: ' + engine.preload.queue.length +
            (client.blocked ? ' / waiting for connection' : '')] : []).concat(lastFault, (engine.rendererStatus || '')
            .split('\n')
            .filter((l) => !/effect of idv7lol/.test(l))),
          footer:
            'messages sent: ' +
            st.messages +
            '   layers: ' +
            st.layers +
            '   targets: ' +
            st.targets,
          versions:
            'Versions: app ' +
            version +
            '  ·  theme ' +
            current.theme.version +
            '  ·  compiler ' +
            current.theme.compiledWith,
        });
        if (!modern)
          drawLabel(
            cv,
            'Layout: ' +
              (session.ready ? 'Live' : showing() ? 'Loading' : 'BMW original') +
              '   ·   Theme: ' +
              current.theme.name +
              '   ·   Palette: ' +
              settings.get('palette') +
              '   ·   page ' +
              (textPageNo + 1) +
              '/' +
              page.CLASSIC_PAGES,
            48,
            504,
            15,
            t.dim,
          );
      }
      if (modern) G.frame(cv, t, page.MODERN_TABS, tab, [
        { text: units.clockText(Date.now(), utcOffset(), settings) }, vs.demo && { text: 'DEMO' },
      ]);
      return cv;
    }

    /** What the page shows now, as one string: it is drawn again only when this changes. */
    function shownNow() {
      const signals = vehicle.store;
      const state = stateNow();
      const modern = !classic();
      const parts = [
        Math.floor(Date.now() / 60000), session.warningStatus(Date.now()),
        modern ? 'm' + tab : 'c' + textPageNo,
        state.label,
        state.detail,
        current.key,
        paletteId(),
        settings.get('palette'),
        usbNote,
        ctx.theme().name,
        Math.round(dragX / 4),
        groups().join(','),
        layoutNote, lastFault.join("|"),
        settings.get(THEME),
        parked(),
      ];
      const n = (id, step) => {
        const v = signals.number(id);
        return page.isNum(v) ? Math.round(v / step) * step : '-';
      };
      if (modern && tab === 0) parts.push(themeKeys().length);
      else if (modern && tab === STORE_TAB) {
        const it = store.items[storeSel];
        parts.push(
          storeOn(),
          storeSel,
          storeArmed,
          store.items.length,
          store.busy,
          store.progress ? Math.floor((store.progress.bytes * 20) / store.progress.total) : '',
          store.note,
          store.error,
          storeOn() ? store.blocked() : '',
          it ? store.statusOf(it) : '',
        );
      } else if (modern && tab === SPORT_TAB) parts.push(Math.floor(Date.now() / 250));
      else if (modern && tab === DATA_TAB)
        parts.push(
          n('vehicle.speed', 1),
          n('engine.rpm', 20),
          text('transmission.gear'),
          text('transmission.mode'),
          text('drive.mode'),
          n('fuel.level', 1),
          n('fuel.volume', 1),
          n('vehicle.range', 1),
          n('engine.oil.temp', 1),
          n('engine.coolant.temp', 1),
          vehicle.status().demo,
          vehicle.live(),
        );
      // the text pages show values and their ages: twice a second (About: never by itself)
      else if ((modern ? tab - page.TEXT_TABS_FROM : textPageNo) !== 3)
        parts.push(Math.floor(Date.now() / 500));
      return parts.join('|');
    }

    function render(force) {
      syncBar();
      if (onStore()) {
        if (!storeShown) storeLook(true);
        else if (Date.now() - storeLooked >= STORE_LOOK_MS) storeLook(false);
      } else storeArmed = false;
      storeShown = onStore();
      const now = shownNow();
      if (!force && now === drawn) return Promise.resolve();
      drawn = now;
      return ui.image('MAIN_GFX', draw());
    }
    // A button's own frame at once; a failure there is logged, never thrown at the kit.
    const show = () => render(true).catch((e) => log.warn('page: ' + ((e && e.stack) || e)));

    ui.onClick('BTN_ORIGINAL', () => {
      endDisplay();
      remember('');
      layoutNote = '';
      return show();
    });
    function choose(key) {
      if (!parked() || !ui.isVisible('MAIN') || !ui.hasFocus('MAIN')) {
        if (!showing()) layoutNote = 'Select a theme in Park at zero speed with live car data.';
        return show();
      }
      usbNote = '';
      if (key === settings.get(THEME)) selectLayout(key, false);
      else settings.set(THEME, key);
      return show();
    }
    function stepTheme(d) {
      const ids = themeKeys();
      if (ids.length < 2) return show();
      const i = Math.max(0, ids.indexOf(showing() ? current.key : pickedKey()));
      return choose(ids[(i + d + ids.length) % ids.length]);
    }
    ui.onClick('BTN_THEME', () => onStore() ? storeNext() : stepTheme(1));
    // Themes tab, where the kit hands the page a finger's whole gesture: the sketches follow it,
    // far enough sideways is the next theme (to the left) or the one before, and a tap on a
    // neighbour's sketch is that theme. Anywhere else the kit keeps the touch.
    if (ctx.onTouch)
      ctx.onTouch((phase, x, y) => {
        if (!parked()) {
          touchDown = null;
          dragX = 0;
          return false;
        }
        if (phase === 1) {
          touchDown = null;
          if (classic() || tab !== 0 || y < page.TOP || y > page.BOTTOM) return false;
          touchDown = { x, y, far: 0 };
          return true;
        }
        if (!touchDown) return false;
        const dx = x - touchDown.x;
        touchDown.far = Math.max(touchDown.far, Math.abs(dx), Math.abs(y - touchDown.y));
        if (phase === 2) {
          dragX = Math.abs(dx) < 12 ? 0 : dx;
          // a frame per move, one at a time (the page's own loop runs twice a second)
          if (!dragBusy) {
            dragBusy = true;
            const done = () => {
              dragBusy = false;
            };
            render(true).then(done, done);
          }
          return true;
        }
        const down = touchDown;
        touchDown = null;
        dragX = 0;
        if (Math.abs(dx) >= page.THEMES.swipe) stepTheme(dx < 0 ? 1 : -1);
        else if (down.far < 30 && page.centreAt(x, y)) choose(showing() ? current.key : pickedKey());
        else if (down.far < 30 && page.themeAt(x, y)) stepTheme(page.themeAt(x, y));
        else show();
        return true;
      });
    ui.onClick('BTN_PALETTE', () => {
      if (!parked()) return show();
      if (onStore()) return storeInstall();
      const ids = ['auto'].concat(Object.keys(current.theme.palettes));
      const i = ids.indexOf(settings.get('palette'));
      settings.set('palette', ids[(i + 1) % ids.length]);
      return show();
    });
    // Page: the next tab (the kit leaves this button out where its tabs can be tapped)
    ui.onClick('BTN_PAGE', () => {
      cancelCheck();
      if (classic()) textPageNo = (textPageNo + 1) % page.CLASSIC_PAGES;
      else tab = (tab + 1) % page.MODERN_TABS.length;
      return show();
    });
    ctx.onTab((i) => {
      if (classic() || i === tab || i < 0 || i >= page.MODERN_TABS.length) return;
      cancelCheck();
      tab = i;
      show();
    });
    if (ctx.onLayout) ctx.onLayout(redraw);
    ui.onVisible((name, on) => {
      if (name === 'MAIN') {
        if (!on) cancelCheck();
        sportVisible = !!on && !classic() && tab === SPORT_TAB;
        if (on) redraw();
      }
    });
    if (ui.onFocus)
      ui.onFocus((name, on) => {
        if (name === 'MAIN' && !on) cancelCheck();
        if (name === 'MAIN' && on) redraw();
      });

    ctx.loop('MAIN', 2, () => render(false));
    show();

    // Themes on a USB stick install by themselves; the driver picks them with Theme. Started
    // last: a stick that is in already reports at once, and by then the page can be drawn.
    const usb = new UsbWatcher({
      library,
      log,
      appVersion: builtIn.parserVersion,
      shaders: SHADERS,
      fonts: index.fonts.length ? index.fonts : ['sans'],
      onChange: (results) => {
        const ok = results.filter((r) => r.ok).map((r) => r.theme.name);
        const bad = results.filter((r) => !r.ok);
        forgetUsbSketches();
        storage = library.storage();
        // A new copy of the theme on show replaced its files: reload it so the
        // layout and its pictures come from the same version.
        if (results.some((r) => r.ok && r.theme.key === current.key)) {
          try {
            current = loadTheme(current.key, library);
            engine.setTheme(themeShown(), current.fonts);
          } catch (e) {
            log.warn('theme reload failed: ' + e);
          }
        }
        usbNote =
          (ok.length ? 'Installed from USB: ' + ok.join(', ') + '. Press Theme to pick it.' : '') +
          (bad.length
            ? (ok.length ? '  ' : '') +
              'Refused ' +
              bad.map((r) => r.file + ' (' + r.reason + ')').join(', ')
            : '');
        show();
      },
    });
    usb.start();
}
