# Net Fold Workshop

Live app: https://peterkuo.github.io/net-fold/

More tools: https://peterkuo.github.io/webApps/

**Net Fold Workshop** is a quiet, zero-dependency, 100% offline 2D↔3D geometry folding tool built for upper-elementary students, parents, and teachers.

## What’s Inside

- **All 11 valid cube nets** across the 4 classic families (`1-4-1` × 6, `2-3-1` × 3, `2-2-2` × 1, `3-3` × 1), mathematically verified to be unique under rotation and reflection.
- **4 overlap trap nets** (`2×2 Block`, `Same-Side Wings`, `1×6 Strip`, `3×2 Rectangle`) so students can fold them and see *exactly which faces collide* and how many faces are missing.
- **Cuboid & Triangular Prism** valid examples to compare opposite rectangles and triangular bases.
- **Single-slider live 2D↔3D folding** with smooth high-DPI Canvas rendering, orbit drag, zoom, play/pause animation, and live overlap detection.
- **Opposite-face color marking** with 4 muted paper swatches, eraser, adjacent-color warning, and one-tap **Show opposites**.
- **Pure-JS A4 printable PDF export** generating crisp vector cut lines, dashed fold lines, angled hatched glue tabs, optional face numbers, tinted face colors, and a physical millimeter scale bar—completely offline with zero third-party PDF libraries.
- **18 languages** with automatic browser-language detection and RTL support (`ar`), defaulting to English for unsupported locales.

## Platforms & Adding to Home Screen

Works on phones, tablets, and desktop browsers.

- **iPhone / iPad (Safari):** Tap **Share** → **Add to Home Screen** → **Add**.
- **Android (Chrome):** Tap **⋮** → **Install** or **Add to Home screen**, then follow the prompts.

## Updates & Offline Use

- **Regular browser tab / webApps directory:** Automatically checks for a newer version when loaded online; falls back to the last complete cache offline.
- **Installed Home Screen app:** Keeps its installed version and only updates when you tap **Check for updates and install** inside **?**.
- **Offline single-file HTML (`Ctrl+S` / `⌘S` or inside `?`):** Completely self-contained (`offline.html`) and never updates itself automatically, even online.
- **Version history:** Expand **Version history** inside **?** to open or download older releases (empty on initial `v001` release).

## Privacy

- All preferences, selected nets, and face colors stay strictly on your device in `localStorage`.
- Zero accounts, zero ads, zero external runtime CDNs.
- Share links encode only non-personal parameters (`#net=...&fold=...&c=...`) in the URL fragment.
- The live GitHub Pages site counts anonymous online page views via [GoatCounter](https://www.goatcounter.com/help/privacy) at fixed path `/net-fold/` without query parameters, fragments, or user data. Offline files and previews never send analytics.

## Development Commands

```sh
node tools/icons.mjs           # Regenerate original cube-net app icons
node tools/prepare-preview.mjs # Prepare release number and rebuild offline.html
node tools/preview.mjs         # Start local preview server on 127.0.0.1:4173
node --test tools/verify.mjs   # Run full static, geometry, PDF, i18n, and offline tests
```

## License

I write under the pen name **TaiOne**, which sounds like Taiwan. Released under the [MIT License](./LICENSE).
