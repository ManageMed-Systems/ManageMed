import { t } from './i18n.js';

const viewport = document.querySelector('#model-viewport');
const canvas = document.querySelector('#model-canvas');
const hint = document.querySelector('#viewer-hint');
const initialYaw = Math.PI - .48;
const initialPitch = .11;

let yaw = initialYaw;
let pitch = initialPitch;
let draw;
let preview;
let frame;
const controls = document.querySelector('#viewer-controls');
let hintKey = 'viewer.loading';

function setHint(key) {
  hintKey = key;
  hint.textContent = t(key);
}
window.addEventListener('languagechange', () => setHint(hintKey));

function render() {
  const { clientWidth: width, clientHeight: height } = viewport;
  if (draw && width && height) draw(width, height, yaw, pitch);
}

function rotate(dx, dy = 0) {
  yaw += dx;
  const turns = (yaw - initialYaw) / (2 * Math.PI);
  if (Math.abs(turns - Math.round(turns)) < 1e-10) yaw = initialYaw;
  pitch = Math.max(-.52, Math.min(.52, pitch + dy));
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(render);
}

function show(renderer, quality) {
  draw = renderer;
  canvas.hidden = false;
  render();
  viewport.dataset.ready = quality;
  setHint('viewer.drag');
  controls.hidden = false;
}

async function start() {
  setHint('viewer.loading');
  try {
    const { quickView } = await import('./matrix-preview.js?v=range');
    preview = await quickView(canvas);
    show(preview.render, 'preview');
  } catch {
    // The full viewer also handles browsers without streaming decompression.
  }
  try {
    const { highDetail } = await import('./matrix-detail.js');
    const full = await highDetail(canvas, viewport.dataset.model);
    if (full) {
      preview?.dispose();
      show(full, 'full');
    }
  } catch (error) {
    if (!draw) {
      setHint('viewer.unavailable');
      console.error('Unable to load the cabinet', error);
    }
  }
}

new ResizeObserver(render).observe(viewport);
let drag;
canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0) return;
  canvas.setPointerCapture(event.pointerId);
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
});
canvas.addEventListener('pointermove', event => {
  if (drag?.id !== event.pointerId) return;
  rotate((event.clientX - drag.x) * .011, (event.clientY - drag.y) * .008);
  drag.x = event.clientX;
  drag.y = event.clientY;
});
canvas.addEventListener('lostpointercapture', () => { drag = undefined; });

document.querySelector('#rotate-left').onclick = () => rotate(-Math.PI / 8);
document.querySelector('#rotate-right').onclick = () => rotate(Math.PI / 8);
document.querySelector('#reset-view').onclick = () => {
  yaw = initialYaw;
  pitch = initialPitch;
  render();
};
canvas.addEventListener('keydown', event => {
  const offsets = { ArrowLeft: [-.23, 0], ArrowRight: [.23, 0], ArrowUp: [0, -.12], ArrowDown: [0, .12] };
  if (!(event.key in offsets)) return;
  event.preventDefault();
  rotate(...offsets[event.key]);
});
canvas.addEventListener('webglcontextlost', event => {
  event.preventDefault();
  canvas.hidden = true;
  delete viewport.dataset.ready;
  controls.hidden = true;
  setHint('viewer.restoring');
});
canvas.addEventListener('webglcontextrestored', () => {
  draw = undefined;
  start();
});

start();
