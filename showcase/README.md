# ManageMed One showcase

The root page is the public showcase. `platform.html` preserves the original green landing page and links to `cloud/`.

The viewer currently renders a procedural cabinet concept. To replace it, put a self-contained GLB file in this folder and set `data-model="./showcase/prototype.glb"` on `#model-viewport` in `index.html`. Export the model front facing positive Z, with Y up. Keep textures embedded. For a smaller download, optimize geometry and textures before exporting. The viewer centers and scales the file on load. It keeps the concept if the configured model fails to load, and shows `concept.webp` when WebGL is unavailable. Update that poster when the final model is ready.

Three.js 0.164.1 and the included addons are vendored under `vendor/`. The license is included there.

The showcase uses Space Grotesk Variable and IBM Plex Mono, hosted locally under `fonts/` with their respective SIL Open Font Licenses.
