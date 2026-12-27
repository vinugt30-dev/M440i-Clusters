# M440i Clusters 1.8.4

One app, 16 metric layouts for iDrive 7. Tap a layout in **Themes** to select it. The selection has no countdown or separate activation button. G22 appears first. **BMW original** releases the overlay and clears the startup selection.

**Experimental. Use only while parked or on a supervised closed course.** This community app draws over the instrument display. A renderer or instrument failure can obscure a warning, blank the cluster or interrupt the head-up display. Offline tests cannot establish visibility, accuracy or recovery on a car. Keep the factory instruments for public roads. Read the [upstream safety notes](https://github.com/ALMSTRA/idv7lol/blob/main/SECURITY.md) before installation. Do all setup and checks while parked.

## Install or update

1. Park in P, apply the parking brake and confirm the factory instruments are visible. Switch off any other cluster overlay, including Cluster Themes. Choose **BMW original** before updating this app. Leave **Start with car** off for the first check. If updating from 1.6.0, disable that version’s saved overlay first.
2. In **MGU Store → Sources**, refresh the existing source or add GitHub repository `vinugt30-dev/M440i-Clusters`, branch `main`.
3. Select **M440i Clusters 1.8.4**. Check the required components, cluster-render 0.8.15 or newer with cut-out support and mgu-deploy 0.8.27 or newer. MGU Store builds the package on the head unit. Follow any restart prompt.
4. Open **About** to confirm 1.8.4, then check **Renderer** with BMW original selected. **If the instrument panel has gone dark, even briefly, stop here.** Leave the overlay off pending hardware diagnosis. A saved loss or quarantine keeps display protection active across updates. Do not erase it to retry.
5. Select **BMW original** to restore the factory view. Verify it has returned before relying on it. If it stays dark, remain parked and follow [upstream recovery instructions](https://github.com/ALMSTRA/idv7lol/blob/main/docs/user/DEPLOYMENT.md). To remove the app, return to BMW original first and uninstall M440i Clusters through the Store.

## Panel loading and recovery in 1.8.4

This is an experimental source update. No vehicle test has established the cause of a brief panel interruption or confirmed this version prevents it. Keep BMW original selected on the road. A partial layout can be visible during loading. Verify the factory instruments and warnings independently after any interruption.

- **Startup** clears the previous automatic selection and sets Start with car to Off once on upgrade. A recorded display loss stays in effect. Selecting a theme cannot clear it.
- **Uploads** follow the renderer's reported bandwidth cap for font and sprite textures and pause on socket backpressure. A pair of identical, block-aligned ETC2 frames uses one frame. This halves that face's payload. Different frames and speed-driven animations are preserved. A refusal releases the overlay without sending a larger replacement texture.
- **Drawing** puts digital speed in the first batch. The engine adds at most two compiled pieces per 250 ms stage. Small rectangular images cover the outer dial edges, leaving the BMW warning area and gear opening clear in the layout geometry. The native cut-out remains mandatory.
- **Live** requires a shown panel, completed staging and current acknowledgements for required images and the speed, RPM and gear layers. A panel reporting `checking` pauses staging and cannot become Live. Older renderers that omit subscription state or report `unobservable` still require affirmative panel and layer events. Neither Live nor a verified subscription establishes physical visibility or correctness.
- **Protection** releases the overlay on loss of a required live layer, a panel interruption, expired uploads, invalid motion inputs or refusal. The app never forces a slot back. An early panel loss within ten seconds of a display change, outside a vehicle power transition, or a renderer quarantine disables theme activation and startup restoration. Choosing BMW original remains available.

For offline or bench diagnostics, **Renderer** shows subscription state, target details and the first fault reported for the activation. Uploads have a five-second preparation limit and a five-second limit from each initial supported stall. The entire selection must complete within 30 seconds in Park. A timeout or stale reading cannot be extended by more stall events. The first early loss record is retained across restarts. Ordinary per-layer diagnostics last for this process only.

See [published implementations and the verification plan](RENDERER_NOTES.md) for the code references, limits and test coverage.

## Start with car

**Settings → Start with car** controls the layout. The package requests launch from the platform. Whether iDrive starts the app and supplies the required signals depends on the head unit.

- **Off** is the default for new installs. Version 1.8.4 also resets automatic restoration once on upgrade. The factory display stays selected at startup. Choosing a theme applies it for the current app session.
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
node test-units.cjs
node test-shift.cjs
node test-extras.cjs
```

The check opens the staged app with its platform entry point stubbed, reads the menu data, unpacks each panel, checks font and image data and loads all thumbnails. The session tests exercise selection, headless and foreground starts, driving with the app hidden, warnings, stale readings and renderer failures using a simulated clock and an in-memory renderer. Preview output cannot be installed directly. The BMW SDK is excluded from this repository.

## Source and credits

Based on [ALMSTRA/idv7lol 0.2.38](https://github.com/ALMSTRA/idv7lol/tree/0787517dc137abf5d9a971256d3a45fec08a02de). This edition adds a separate app identity, bundled theme loader, 16 themed panels and previews, and drive-mode choices. See [LICENSE](LICENSE), [app notices](apps/g22clusters/NOTICE), [kit license](kit/LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.md). The app is distributed under GPL-3.0-or-later. The respective owners retain their marks. This community project has no affiliation with or endorsement from BMW or any other vehicle manufacturer.

[MGU Store publishing guide](https://github.com/robertnisipeanu/mgu-store/blob/main/docs/PUBLISHING.md) · [Upstream installation notes](https://github.com/ALMSTRA/idv7lol/blob/main/docs/user/DEPLOYMENT.md)
