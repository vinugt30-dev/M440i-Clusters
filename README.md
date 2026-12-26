# M440i Clusters 1.6.1

Sixteen selectable layouts for iDrive 7, bundled in one independent [idv7lol](https://github.com/ALMSTRA/idv7lol) edition. The app opens with **G22** selected. The app only requests a cluster overlay for a timed preview while parked.

**Experimental software for parked testing.** The package has passed offline checks with simulated inputs. Compatibility, display timing, warning visibility and restoration on a real car remain unverified. Never depend on an experimental display for driving information.

## Install from MGU Store

Requires a compatible iDrive 7 system with MGU Store already installed and a working connection. Keep the car parked in P with the parking brake engaged. Turn off any other cluster overlay first and confirm you see the factory display.

If upgrading from 1.6.0, turn off **Show on the cluster** in the old version first. Confirm the factory cluster is visible. Refresh the existing source in MGU Store and select the **1.6.1** update. The app ignores a previously saved Show preference.

For a new installation, follow these steps.

1. Open **MGU Store → Sources → Add GitHub repository**.
2. Enter `vinugt30-dev/M440i-Clusters` and select **main**.
3. Select **M440i Clusters** and review the dependencies before installing. The app requires cluster-render 0.8.7 or later and mgu-deploy 0.8.27 or later. The Store builds the app on the head unit. Follow any restart prompt.
4. Open **M440i Clusters → Themes → G22 → Try 10 s**. Leave Demo data off.
5. Confirm the factory display returns after the trial. To end the trial early, use **Stop** or **End the trial**. If the display does not return, stop testing, keep the vehicle parked and restore the factory display before driving.

To remove this edition, end any trial, confirm the factory cluster is back, then uninstall **M440i Clusters** through the Store. This edition has its own app ID, `g22clusters`.

## Preview controls

**Try 10 s** previews the selected theme. **Mode test** previews the current drive mode’s assigned theme. Both time out ten seconds after you press the button, including loading time. There is no continuous display switch. Leaving the app, a renderer disconnect or loss of valid parking data ends the preview. Returning to Park never starts a preview by itself.

The app requires an available speed and selector feed, zero speed reported within two seconds, an explicit P report within one minute, and no conflicting selector reading. The parking brake alone cannot enable a preview. A car that sends selector data only when it changes may stop qualifying. If the app cannot confirm Park, keep the factory display active. Do not change gear to force a preview.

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

Each layout includes colour and shift-light choices. G22 also offers car, wheel and brake caliper settings. Mode test follows the selected layout until you assign a different theme in Settings. The online theme store, drive recording and simulated data are off by default.

G22 retains its normal tail lights. The brake animation is removed because the app has no brake-pedal feed. Corsa displays engine power in kW. Carbon shows power and torque. These readings depend on live engine speed and torque data. Unavailable readings may appear blank or as dashes. Atlas and RS Dynamic need a separate map feed for navigation imagery.

## Offline verification

With Python 3 and Node.js available, run these commands from the repository root.

```sh
python3 kit/tools/build.py g22clusters --preview-only
node verify.cjs
node test-preview.cjs
```

The check opens the staged app with its platform entry point stubbed, reads the menu data, unpacks each panel, checks font and image data and loads all thumbnails. The preview tests exercise the UI, selector and speed events, timeouts, and cancellation using a simulated clock and an in-memory renderer. Preview output cannot be installed directly. The BMW SDK is excluded from this repository.

## Source and credits

Based on [ALMSTRA/idv7lol 0.2.38](https://github.com/ALMSTRA/idv7lol/tree/0787517dc137abf5d9a971256d3a45fec08a02de). This edition adds a separate app identity, bundled theme loader, 16 themed panels and previews, and drive-mode choices. See [LICENSE](LICENSE), [app notices](apps/g22clusters/NOTICE), [kit license](kit/LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.md). The app is distributed under GPL-3.0-or-later. The respective owners retain their marks. This community project has no affiliation with or endorsement from BMW or any other vehicle manufacturer.

[MGU Store publishing guide](https://github.com/robertnisipeanu/mgu-store/blob/main/docs/PUBLISHING.md) · [Upstream installation notes](https://github.com/ALMSTRA/idv7lol/blob/main/docs/user/DEPLOYMENT.md)
