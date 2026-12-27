# M440i Clusters 1.8.5

This experimental bench release contains 16 metric layouts for iDrive 7. **BMW original** releases the overlay and clears the startup selection. A saved display loss blocks activation. Keep the factory display selected.

**Experimental. Isolated hardware testing only.** A renderer or instrument failure can obscure a warning or blank the cluster. Offline tests cannot establish visibility, accuracy or recovery on a car. Keep the factory instruments for public roads. See the [upstream safety notes](https://github.com/ALMSTRA/idv7lol/blob/main/SECURITY.md).

## Bench testing only

This source update is for an isolated test rig. The cause of a reported instrument panel blackout remains unresolved. No in-car recovery or display accuracy has been verified. Keep the factory instruments active and **Start with car** off. Updating the source does not clear a stored display fault.

### Recovery after a panel loss

A saved loss keeps the overlay off. The Renderer tab shows a case number, the latest reason when supplied, and whether a matching hardware review is available. A renderer connection alone cannot establish that the instrument panel is safe to use. This version includes **no hardware approval**. Do not retry on a vehicle that experienced an interruption.

The app keeps the first fault and the latest incident in its data directory separately from settings history. It migrates existing incidents and blocks use when it cannot validate the record. Restoring defaults, pressing BMW original, reopening the app and reconnecting the renderer cannot authorize a check. Renderer quarantine always takes precedence.

An isolated bench review must document the exact renderer, head unit and instrument firmware, stable display operation, warning visibility, gauge accuracy and return to the factory display. The renderer reports capabilities and slot state. The reviewer must verify the equipment match independently. Only the private build configuration can carry a review for a specific incident, version and bundled layout. This relies on the integrity of the reviewed package. It does not authenticate the hardware.

A matching review is valid for at most 24 hours. The bench operator has 30 seconds to review the match, confirm the factory display and deliberately start one parked check from Renderer. The app consumes that review on disk before requesting any display change. No menu preference arms this path. The check requires live zero speed, Park, the native warning area, native text, reported idle status before loading and a verified subscription to finish loading. It ends within 60 seconds or earlier on loss of focus, missing data, renderer problems, a settings change or BMW original. The fault history stays in place and startup stays off. A new panel loss requires a new review.

### Renderer checks in 1.8.5

An idle slot can also mean that BMW's display service is down. A parked check now needs both a clean idle event with no retry and a current renderer status confirming service availability, accepted subscriptions and a slot table. Another client's reported panel layers or a file scene block the check. A new panel or service loss during confirmation invalidates the review. No additional gauge batches are staged before the renderer confirms the panel subscription. A settings migration leaves damaged preferences intact and blocks subsequent startups when the incident history cannot be read.

[Renderer 0.11.4](https://github.com/robertnisipeanu/idrive-apps/pull/456) changes the handling of replacement scene files. These layouts send layer operations. Another app may use a scene file on the same display. Treat both renderer versions as unverified until tested with matching physical equipment.

### MGU Store source

The existing source is `vinugt30-dev/M440i-Clusters`, branch `main`. Refreshing the source lists **M440i Clusters 1.8.5**. The Store uses the app source and the head unit’s SDK. No SDK or installable archive is distributed here.

The declared dependencies are cluster-render 0.8.15 or newer and mgu-deploy 0.8.27 or newer. The renderer must report native text and cut-out support. The app checks these capabilities separately. The minimum version alone does not establish compatibility.

**After a blackout, leave BMW original selected.** Do not retry in the vehicle, erase the saved fault or bypass renderer quarantine. Recovery requires independent hardware review.

## Panel loading and recovery in 1.8.5

The comparison used [Cluster Themes 0.19.11](https://github.com/bimmer-lab/apps/blob/bfecc14c23053159a461fe39f8977fa9686d66bf/shared/hud.js#L2092-L2180), including the [M](https://github.com/bimmer-lab/apps/blob/bfecc14c23053159a461fe39f8977fa9686d66bf/apps/cluster_themes/hud/layouts/m.json) and [Sport](https://github.com/bimmer-lab/apps/blob/bfecc14c23053159a461fe39f8977fa9686d66bf/apps/cluster_themes/hud/layouts/sport.json) layouts. That app combines compatible widgets on bitmap sheets and redraws changed areas. This implementation uses partial updates on the shift-light strip. It keeps the existing gauge timing, BMW cut-out, single renderer connection and manual recovery safeguards.

This candidate changes the panel drawing code. The previous **Texts drawn by the renderer** choice has been retired. Bundled layouts now require the renderer to advertise native text support before a panel is requested. Font, text or strip rejection releases the overlay. There is no fallback to the previous text or shift-light effects.

- Each reading and smaller unit gets its own native text run from the existing font atlas. Layout uses projected pixels, so individual glyphs can move slightly. Check unit spacing, decimal points, warning colours and all speed and gear digits on the bench.
- Either shift-light Off choice omits both compiled lamp effects when building the layout. Otherwise, one 256 × 16 RGBA image draws the sixteen lamps. Intermediate changes coalesce for 100 ms. A clear or a transition to or from solid red skips that delay. The original threshold and cold-oil calculations still apply. After the first frame, the app sends up to two changed rectangles when that takes fewer bytes. It falls back to a complete frame for larger changes.
- The planner skips an empty arc only when it recognises the bundled shader, sees zero track and fill widths, no redline or animations and a separate needle. The needle stays in place. Native text and images still use the renderer’s GPU resources. See the [text protocol](https://github.com/robertnisipeanu/idrive-apps/blob/8eda04aa2e0911653b96a176038319caf6255101/native/cluster-render/PROTOCOL.md#L383-L448).

On an isolated iDrive 7 bench, record the firmware, renderer version, advertised capabilities and panel state. Verify BMW original first. Compare Stealth and Alpina with the lamps off and enabled using simulated signals only. Check cold and warm cues, the 6,000 rpm threshold, gauge accuracy, warning visibility, display stability, lost inputs, panel interruption and clean release. Stop on any blackout or missing warning. Preserve the guard and logs. Check the rest of the layouts before considering a vehicle trial.

No vehicle test has established the cause of a brief panel interruption or confirmed this version prevents it. Keep BMW original selected on the road. A partial layout can be visible during loading. Verify the factory instruments and warnings independently after any interruption.

- **Startup** clears the previous automatic selection and sets Start with car to Off once on upgrade. A recorded display loss stays in effect. Selecting a theme cannot clear it.
- **Uploads** follow the renderer's reported bandwidth cap for font and sprite textures and pause on socket backpressure. A pair of identical, block-aligned ETC2 frames uses one frame. This halves that face's payload. Different frames and speed-driven animations are preserved. A refusal releases the overlay without sending a larger replacement texture.
- **Drawing** starts with digital speed and one face. At most two drawing layers are created per 250 ms stage, including delayed artwork and edge masks. The app waits for acknowledgements of required gauges and images already sent and pauses on stalled uploads or socket backpressure. Staging can take longer. Allow for partial artwork before completion. The five-second stalled upload and 30-second session loading limits remain in force. The BMW warning area and gear opening stay clear in layout geometry. The native cut-out remains mandatory.
- **Live** requires a shown panel, completed staging and current acknowledgements for required images and the speed, RPM, gear and enabled lamp layers. A panel reporting `checking` pauses staging and cannot become Live. Older renderers that omit subscription state or report `unobservable` still require affirmative panel and layer events. Neither Live nor a verified subscription establishes physical visibility or correctness.
- **Protection** releases the overlay on loss of a required live layer, a panel interruption, expired uploads, invalid motion inputs or refusal. The app never forces a slot back. An early panel loss within ten seconds of a display change, outside a vehicle power transition, or a renderer quarantine disables theme activation and startup restoration. Choosing BMW original remains available.

For offline or bench diagnostics, **Renderer** shows subscription state, target details and the first fault reported for the activation. Uploads have a five-second preparation limit and a five-second limit from each initial supported stall. The entire selection must complete within 30 seconds in Park. A timeout or stale reading cannot be extended by more stall events. The first early loss record is retained across restarts. Ordinary per-layer diagnostics last for this process only.

The [1.8.4 renderer notes](RENDERER_NOTES.md) document the preceding implementation. The sections above describe the 1.8.5 changes.

## Start with car

**Settings → Start with car** controls the layout. The package requests launch from the platform. Whether iDrive starts the app and supplies the required signals depends on the head unit.

- **Off** is the default for new installs. Version 1.8.5 also resets automatic restoration once on upgrade. The factory display stays selected at startup. Choosing a theme applies it for the current app session.
- **On** requests the last successfully activated theme at the next app startup. When drive-mode mapping is enabled the current mode may override the base selection. Choosing BMW original cancels restoration until a theme is selected again.

The app waits up to a minute at startup for valid parked inputs, a supported renderer and fresh speed and RPM. A confirmed departure cancels that attempt. The initial layout must finish loading in Park. A selection stays active while the app runs with valid data, including in Drive and when the menu loses focus. It cannot switch themes in motion. Power loss, platform shutdown or an interrupted connection can end the session.

## BMW Check Control

Every theme reserves an opening for BMW messages before the first layer appears. The opening stays until the overlay comes down. A stored notice, an empty slot or a missing Check Control feed no longer blocks a theme. The app does not clear, acknowledge or silence a BMW message. **Status → BMW Check Control** reports the window state and any IDs recently supplied by the car. A missing list tells you nothing about actual warnings.

The renderer must support cut-outs and report a 1920 × 720 panel. The lower-centre opening is 580 × 150 pixels at (740, 570), an estimate from the upstream project. Gauges are scaled together above it. While parked, compare a naturally occurring BMW pop-up, the warning lamps and the bottom strip with the original instruments. A stored notice on the centre screen alone cannot verify the pop-up position. If anything is hidden, misaligned or unreadable, choose **BMW original** immediately and keep the overlay off.

Selection requires confirmed Park within 60 seconds, zero speed, fresh engine speed and live motion signals. Never shift gear to force activation. Missing or stale speed or RPM, an invalid selector, a renderer refusal or a system emergency stop requests release of the overlay. A dropped session does not resume automatically. Keep the overlay off after a panel interruption. Never troubleshoot while moving.

## Display and data

- **Drive modes** are optional. Choose a base theme, enable **Change theme with drive mode in Park** and assign each mode a layout or BMW original. A stable mode change takes effect in Park. Selecting BMW original ends the session. Re-select a theme in Park to start again. Hybrid and Electric assignments depend on a matching named signal from the vehicle.
- **Units** always keep speed in km/h, distances in km and volume in L. The Canadian preset uses °C, psi and hp. The metric preset uses °C, bar and kW. Override temperature, pressure or power separately. The app clock supports 12 or 24 hours, Toronto daylight saving and a fixed UTC offset. BMW’s own preferences stay unchanged.
- **Fuel** uses reported litres on ten panels and the Data tab. The other panels retain their gauge or range display. Missing volume appears as dashes. Tank size controls the fallback fill fraction when a measured percentage is unavailable. Picker thumbnails contain sample values.
- **Shift lights** default to a 7,000 rpm display redline and a 1,000 rpm lead, giving a 6,000 rpm solid cue with warm oil. Choose a fixed, rate-based or progressive lead-in, theme RPM, or Off. Cold-engine guard lowers the display cue when oil is cold or unknown. These controls do not change the engine limiter or transmission.
- **Sport** on the modern centre display has seven selectable readouts, badge options, oil, coolant and boost alerts, and a G-meter with adjustable range, trail and axes. Personal thresholds are visual preferences. The existing artwork stays in the instrument layouts. The boost and temperature visibility controls apply to supported digital readouts. Night colours can follow low beams. Holiday palettes are optional.
- **Driver camera** adds top clearance. **Leave BMW's bottom strip clear** is on by default. Turning it off extends the dark edge trim by up to 16 pixels with space for the gear display. Neither choice closes the BMW message window.
- **Waze** can appear inside Atlas and RS Dynamic when a separate Maps on cluster service provides the map. Check the Waze line in **Status**. Turning off the map setting returns the feed to its usual position.
- **Demo data** is for the centre display. The panel requires live vehicle data. Keep Demo off for physical checks.

## Layouts

| # | Theme | # | Theme |
|---|---|---|---|
| 01 | Apex | 09 | RS Performance |
| 02 | Atlas | 10 | RS Dynamic |
| 03 | G22 | 11 | M Sport Horizon |
| 04 | Heritage | 12 | Monza |
| 05 | Ford | 13 | Weissach |
| 06 | M iDrive 7 | 14 | Carbon |
| 07 | M Lite | 15 | Alpina |
| 08 | Corsa | 16 | Stealth |

Each layout includes colour and shift-light choices. G22 also offers car, wheel and brake caliper settings. The online theme store, drive recording and simulated data are off by default.

G22 retains its normal tail lights. The brake animation is removed because the app has no brake-pedal feed. Corsa displays engine power in the chosen unit. Carbon shows power and torque. These readings depend on live engine speed and torque data. Unavailable readings may appear blank or as dashes. Atlas and RS Dynamic need a separate map feed for navigation imagery.

## Offline verification

With Python 3 and Node.js available, run these commands from the repository root.

```sh
python3 kit/tools/build.py g22clusters --preview-only
node verify.cjs
node test-preview.cjs
node test-image-loading.cjs
node test-bundled-images.cjs
node test-native-panel.cjs
node test-recovery.cjs
node test-units.cjs
node test-shift.cjs
node test-extras.cjs
```

For a separate source comparison, point the following test at two local checkouts of [idrive-apps](https://github.com/robertnisipeanu/idrive-apps). Use commits `8eda04aa2e0911653b96a176038319caf6255101` and `65de32b58e7a17707edf4f9ed79deda08ecace23`, respectively. The test checks the server fields and replays synthetic protocol events through the app's bundled client. It does not execute the native service.

```sh
node test-render-contract.cjs ../idrive-0113/native/cluster-render ../idrive-0114/native/cluster-render
```

The check opens the staged app with its platform entry point stubbed, reads the menu data, unpacks each panel, checks font and image data and loads all thumbnails. The session tests exercise selection, headless and foreground starts, driving with the app hidden, warnings, stale readings and renderer failures using a simulated clock and an in-memory renderer. Preview output cannot be installed directly. The BMW SDK is excluded from this repository.

## Source and credits

Based on [ALMSTRA/idv7lol 0.2.38](https://github.com/ALMSTRA/idv7lol/tree/0787517dc137abf5d9a971256d3a45fec08a02de). This edition adds a separate app identity, bundled theme loader, 16 themed panels and previews, and drive-mode choices. See [LICENSE](LICENSE), [app notices](apps/g22clusters/NOTICE), [kit license](kit/LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.md). The app is distributed under GPL-3.0-or-later. The respective owners retain their marks. This community project has no affiliation with or endorsement from BMW or any other vehicle manufacturer.

[MGU Store publishing guide](https://github.com/robertnisipeanu/mgu-store/blob/main/docs/PUBLISHING.md) · [Upstream installation notes](https://github.com/ALMSTRA/idv7lol/blob/main/docs/user/DEPLOYMENT.md)
