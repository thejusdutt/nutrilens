# Browser Compatibility

Expected support, from each browser's documented features (the app has no
build-time browser targets beyond ES2022). **Only Chrome is tested
automatically**, on desktop and in phone emulation (`npm run test:mobile`).
Firefox and Safari have not been: check a real iPhone before relying on it.

| Capability | Chrome/Edge ≥ 113 | Firefox ≥ 128 | Safari ≥ 17 |
|---|---|---|---|
| Core app (ES modules, module workers) | ✅ | ✅ | ✅ |
| ONNX Runtime WASM SIMD | ✅ | ✅ | ✅ |
| Multi-threaded WASM (needs COOP/COEP) | ✅ | ✅ | ✅ (16.4+) |
| PWA install prompt | ✅ | ➖ (manual) | ✅ (Add to Home Screen) |
| Camera (getUserMedia) | ✅ | ✅ | ✅ |
| Service worker + Cache Storage (180 MB) | ✅ | ✅ | ✅ (quota prompts possible) |
| IndexedDB history | ✅ | ✅ | ✅ |
| `createImageBitmap` EXIF orientation | ✅ | ✅ | ✅ 17+ |

Notes:

- **Storage quota**: models occupy ~180 MB of Cache Storage. Chromium grants
  this silently; Safari may evict under pressure — the app re-downloads
  transparently (cache-first with network fallback).
- **No COOP/COEP**: everything still works; WASM runs single-threaded
  (first-classification latency roughly 2–4× higher).
- **iOS specifics**: camera capture falls back to `<input capture>` if
  getUserMedia is denied; PWA install is via Share → Add to Home Screen.
- **iOS runtime**: the app loads ONNX Runtime's plain WASM build. The asyncify and
  JSEP builds are reported to crash Safari on iOS 26.2 (microsoft/onnxruntime
  issue 26827).
- **iOS storage**: Safari deletes a site's saved data after 7 days of use without a
  visit; Home Screen apps are exempt and keep their own storage. The diary screen
  says so in a Safari tab.
- **Graceful degradation order**: threaded WASM → single-thread WASM. SlimSAM/portion stage is lazy; if it fails, the app falls
  back to typical-serving portions and stays functional.
- Private/incognito windows may block service workers or IndexedDB; the app
  still analyzes photos (models re-download each visit; history disabled by
  the browser).
