# Fullscreen Aspect Fill

A lightweight GNOME Shell extension (`45`–`51`) that eliminates black letterbox bars on **16:10** (and ultrawide) displays for **any** fullscreen window—YouTube in browsers, VLC, Stremio, Electron apps, Discord streams, or games.

## Features
- **One-key cycling (`Super+Z`)** while fullscreen:
  - **Normal (Off)** — `100%`
  - **16:9 Video → Fill Screen (Crop)** — `~111%` uniform zoom (removes 16:9 top/bottom bars on 16:10 screens with zero distortion)
  - **21:9 Cinema → Fill Screen (Crop)** — `~146%` uniform zoom (removes thick cinema bars)
  - **16:9 Video → Stretch to Fill** — vertical stretch with zero horizontal cropping
- **Reset anytime (`Super+Shift+Z`)** or automatically when exiting fullscreen.
- **Quick Settings menu** (`Aspect Fill`) with mode picker, live Custom Zoom slider (`100%–200%`), and optional auto-apply on fullscreen.
- **Overview-safe & clean teardown**: temporarily restores normal scale in Overview and cleans up unredirect inhibition on exit/disable.

## Install & Test
```bash
glib-compile-schemas schemas/
mkdir -p ~/.local/share/gnome-shell/extensions/fullscreen-aspect-fill@sahilbajaj
cp -a extension.js metadata.json modes.js prefs.js schemas ~/.local/share/gnome-shell/extensions/fullscreen-aspect-fill@sahilbajaj/
gnome-extensions enable fullscreen-aspect-fill@sahilbajaj
```
> **Note (Wayland):** If GNOME Shell doesn't pick up a brand-new extension UUID immediately, log out and back in once, then run `gnome-extensions enable fullscreen-aspect-fill@sahilbajaj`.

## Tests
```bash
gjs -m tests/test_modes.mjs
```
