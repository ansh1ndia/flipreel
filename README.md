# Flipstudio

A fast, zero-backend **boomerang video & photo stretch studio** built with **Astro**, **TypeScript**, GPU-backed `ImageBitmap` frames, and an off-main-thread Web Worker for GIF encoding. Everything runs locally in your browser.

**Live site:** https://ansh1ndia.github.io/flipreel/

## Features

### Video boomerangs
- **Drag & drop any MP4, WebM, or MOV** clip (or test instantly with the built-in pendulum sample)
- **Silky bidirectional preview** using GPU-backed `ImageBitmap` frames and `O(log n)` binary-search timing
- **Visual filmstrip timeline** with draggable & keyboard-accessible start/end trim handles and frame-by-frame stepping (`Space`, `←`, `→`)
- **Motion controls:** Bounce, Rev, Fwd, Back, speed (`0.5×`–`3.0×`), bounce feel (Linear, Smooth, Snap), and turnaround pause
- **Frame & Vertical stretch:** Aspect ratio presets (`Orig`, `1:1`, `9:16`, `4:5`, `16:9`), **Crop** or **Stretch** fit mode (`16:9 → 9:16` full-frame vertical stretch with live intensity slider), resolution (`480p`–`1080p`), frame rate (`12`–`30`), and horizontal mirror
- **Local exports:** MP4/WebM video (`captureStream(0)` + `requestFrame()` when supported) and continuously looping GIF encoded off-thread in a Web Worker via `gifenc`

### Photo edit & stretch
- **Video | Photo** topbar switcher (keeps both active sessions loaded in memory)
- **Crop or Vertical stretch** (`16:9 → 9:16` at `3.16×` with live intensity slider), rotation (`90°`), and mirror
- **Adjustments:** Brightness, Contrast, Saturation, Warmth, Sepia, and Blur with **Hold original** compare
- **Local exports:** PNG, JPEG, or WebP (`720p`, `1080p`, or `Full`)

### Appearance
- **Apple-minimal light mode** and **true `#000000` OLED dark mode** toggle with smooth scoped crossfade and `localStorage` persistence

## Local development

```bash
npm install
npm run dev       # http://127.0.0.1:5173
npm run typecheck # tsc --noEmit
npm run build     # static build to dist/
npm run preview   # preview dist/
```
