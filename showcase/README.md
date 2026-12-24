# ManageMed One showcase

The root page is the public showcase. `platform.html` preserves the original green landing page and links to `cloud/`.

The viewer loads `cabinets-matrix-v2.glb` from the `data-model` attribute on `#model-viewport` in `index.html`. The GLB contains the 41 parts of the Cabinets Matrix v2 STEP assembly grouped into two materials: a black body and transparent doors. The viewer centers and scales the model on load. `cabinets-matrix-v2.glb.gz` is the gzip copy the viewer fetches first (falling back to the `.glb`), so regenerate it whenever the GLB changes. Its matching `cabinets-matrix-v2.webp` poster remains visible while loading and when WebGL or the model is unavailable. When replacing the model, update the poster and check the initial camera angle.

Three.js 0.164.1 and the included addons are vendored under `vendor/`. The license is included there.

The showcase uses Space Grotesk Variable and IBM Plex Mono, hosted locally under `fonts/` with their respective SIL Open Font Licenses.

The page copy and viewer hints are localised by `i18n.js` (English / 中文, remembered in `localStorage`). Text nodes carry `data-i18n` keys; add new keys to both language tables there.
