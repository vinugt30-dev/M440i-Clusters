# M440i Clusters 1.7.0

One app, 16 metric layouts for iDrive 7. Tap a layout in **Themes** to select it. The selection has no countdown or separate activation button. G22 appears first. **BMW original** releases the overlay and clears the startup selection.

**Experimental. Use only while parked or on a supervised closed course.** This community app draws over the instrument display. A renderer or instrument failure can obscure a warning, blank the cluster or interrupt the head-up display. Offline tests cannot establish visibility, accuracy or recovery on a car. Keep the factory instruments for public roads. Read the [upstream safety notes](https://github.com/ALMSTRA/idv7lol/blob/main/SECURITY.md) before installation. Do all setup and checks while parked.

## Install or update

1. Park in P, apply the parking brake and confirm the factory instruments are visible. Turn off other cluster overlays. If updating from 1.6.0, disable that version’s saved overlay first.
2. In **MGU Store → Sources**, refresh the existing source or add GitHub repository `vinugt30-dev/M440i-Clusters`, branch `main`.
3. Select **M440i Clusters 1.7.0**. Check the required components, cluster-render 0.8.15 or newer with cut-out support and mgu-deploy 0.8.27 or newer. MGU Store builds the package on the head unit. Follow any restart prompt.
4. Open **Themes**. Tap a picture, swipe to another layout or use **Theme** to advance. Each selection applies directly. Wait in Park until the status says **Live**. Check all readings and factory warnings. Change colours and shift lights in **Settings → Theme options** while parked.
5. Select **BMW original** to restore the factory view. Verify it has returned before relying on it. If it stays dark, remain parked and follow [upstream recovery instructions](https://github.com/ALMSTRA/idv7lol/blob/main/docs/user/DEPLOYMENT.md). To remove the app, return to BMW original first and uninstall M440i Clusters through the Store.

## Start with car

**Settings → Start with car** controls the layout. The package requests launch from the platform. Whether iDrive starts the app and supplies the required signals depends on the head unit.

- **Off** is the default, including upgrades. The factory display stays selected at startup. Choosing a theme applies it for the current app session.
- **On** requests the last successfully activated theme at the next app startup. A saved drive-mode assignment may override it at startup. A manual selection takes precedence. Choosing BMW original cancels restoration until a theme is selected again.

The app waits up to a minute at startup for valid parked inputs, a connected renderer and clear Check Control data. A confirmed departure cancels that attempt. The initial layout must finish loading in Park. A selection stays active while the app runs with valid data, including in Drive and when the menu loses focus. It cannot switch themes in motion. Power loss, platform shutdown or an interrupted connection can end the session.

## Display and data

- Speed is in km/h, range and distances in km, fuel volume in L and temperature in °C. Metric units override previous app preferences. The app leaves BMW’s own unit settings untouched.
- Ten layouts have numeric fuel readings. The other six keep their gauges or range display. The **Data** tab includes litres and range on every theme. Missing volume appears as dashes. Fuel bars show the fraction remaining. Picker thumbnails contain sample values.
- Selection requires confirmed Park within 60 seconds, zero speed, fresh engine speed, three clear Check Control slots and live signal providers. If the car cannot report those fields the display may remain unavailable. Do not shift gear to force activation.
- A warning, missing or stale critical input, invalid selector, renderer failure or system emergency stop requests release of the overlay. The app requests a warning cut-out before releasing its layers when it receives a warning. It preserves the factory bottom strip. These measures cannot guarantee visibility on real hardware. A dropped session requires a new parked selection. Never troubleshoot while moving.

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

G22 retains its normal tail lights. The brake animation is removed because the app has no brake-pedal feed. Corsa displays engine power in kW. Carbon shows power and torque. These readings depend on live engine speed and torque data. Unavailable readings may appear blank or as dashes. Atlas and RS Dynamic need a separate map feed for navigation imagery.

## Offline verification

With Python 3 and Node.js available, run these commands from the repository root.

```sh
python3 kit/tools/build.py g22clusters --preview-only
node verify.cjs
node test-preview.cjs
```

The check opens the staged app with its platform entry point stubbed, reads the menu data, unpacks each panel, checks font and image data and loads all thumbnails. The session tests exercise selection, headless and foreground starts, driving with the app hidden, warnings, stale readings and renderer failures using a simulated clock and an in-memory renderer. Preview output cannot be installed directly. The BMW SDK is excluded from this repository.

## Source and credits

Based on [ALMSTRA/idv7lol 0.2.38](https://github.com/ALMSTRA/idv7lol/tree/0787517dc137abf5d9a971256d3a45fec08a02de). This edition adds a separate app identity, bundled theme loader, 16 themed panels and previews, and drive-mode choices. See [LICENSE](LICENSE), [app notices](apps/g22clusters/NOTICE), [kit license](kit/LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.md). The app is distributed under GPL-3.0-or-later. The respective owners retain their marks. This community project has no affiliation with or endorsement from BMW or any other vehicle manufacturer.

[MGU Store publishing guide](https://github.com/robertnisipeanu/mgu-store/blob/main/docs/PUBLISHING.md) · [Upstream installation notes](https://github.com/ALMSTRA/idv7lol/blob/main/docs/user/DEPLOYMENT.md)
