# Stokka Android wrapper (starting point, NOT built or tested)

A thin Android app that opens Stokka's `/handheld` screen in a full-screen WebView and passes barcode scans from the
device's scan service to the page. It exists because a web page cannot read a scanner's trigger directly: Zebra
(DataWedge) and Honeywell scan engines can send each scan to an Android app as an *intent*, which is more robust than
pretending to be a keyboard.

**Status: written without an Android toolchain or a device. It has never been compiled or run.** Expect to fix small things the
first time you open it in Android Studio. The web side it talks to (`window.StokkaScan.scan(code)`) is tested.

## Set up
1. Open `tools/android-wrapper` in Android Studio. Set your address in `app/build.gradle.kts` (`STOKKA_URL`, e.g. `https://app.example.com/handheld`).
2. **Zebra:** in DataWedge create a profile for this app, enable *Intent output*: action `com.stokka.handheld.SCAN`, category none, delivery *Broadcast*. Turn *Keystroke output* off.
3. **Honeywell:** in Honeywell Data Collection settings enable *Data Intent*: action `com.stokka.handheld.SCAN`, extra key `data`.
4. Kiosk: on a dedicated device (Android Enterprise "dedicated device" / Fully Kiosk / your MDM) set this app as the lock-task app. `MainActivity` calls `startLockTask()` when the device allows it.

## What it does
- Full-screen WebView with cookies, local storage and IndexedDB enabled (so the offline copy and queue work).
- Receives scan broadcasts (`com.symbol.datawedge.data_string` or `data`) and calls `window.StokkaScan.scan(code)`.
- Keeps the screen awake, stays in portrait, and reloads the page when the network returns.
