import * as THREE from 'three';

const viewport = document.querySelector('#model-viewport');
const canvas = document.querySelector('#model-canvas');
const hint = document.querySelector('#viewer-hint');
const initialYaw = Math.PI - .48;
const initialPitch = .11;

async function loadModel(url) {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const loader = new GLTFLoader();
  if (typeof DecompressionStream === 'function') {
    try {
      const response = await fetch(url + '.gz');
      if (response.ok && response.body) {
        const stream = response.body.pipeThrough(new DecompressionStream('gzip'));
        const buffer = await new Response(stream).arrayBuffer();
        return (await loader.parseAsync(buffer, '')).scene;
      }
    } catch {
      // Older caches may only have the original GLB.
    }
  }
  return (await loader.loadAsync(url)).scene;
}

async function start() {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  } catch {
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = .93;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1, .1, 35);
  scene.add(new THREE.HemisphereLight(0xf3f3ef, 0x4c4d4c, 2.4));
  for (const [position, strength] of [[[-4, 5, 5], 3], [[5, 3, -4], 3.9], [[3, -2, 5], .45]]) {
    const light = new THREE.DirectionalLight(0xffffff, strength);
    light.position.set(...position);
    scene.add(light);
  }

  const turntable = new THREE.Group();
  turntable.rotation.set(initialPitch, initialYaw, 0, 'YXZ');
  const configuredModel = viewport.dataset.model.trim();
  const model = await loadModel(configuredModel);
  const bounds = new THREE.Box3().setFromObject(model);
  const size = bounds.getSize(new THREE.Vector3());
  const largest = Math.max(size.x, size.y, size.z);
  if (!Number.isFinite(largest) || largest <= 0) throw new Error('Empty model');
  const wrapper = new THREE.Group();
  model.position.sub(bounds.getCenter(new THREE.Vector3()));
  wrapper.add(model);
  wrapper.scale.setScalar(3.1 / largest);
  turntable.add(wrapper);
  scene.add(turntable);

  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = shadowCanvas.height = 128;
  const brush = shadowCanvas.getContext('2d');
  const fade = brush.createRadialGradient(64, 64, 4, 64, 64, 64);
  fade.addColorStop(0, 'rgba(0,0,0,.79)');
  fade.addColorStop(.42, 'rgba(0,0,0,.49)');
  fade.addColorStop(1, 'rgba(0,0,0,0)');
  brush.fillStyle = fade;
  brush.fillRect(0, 0, 128, 128);
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(4.9, 3.05),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(shadowCanvas), transparent: true, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = -1.46;
  scene.add(shadow);

  function render() {
    renderer.render(scene, camera);
  }
  function sizeToPanel() {
    const { clientWidth: width, clientHeight: height } = viewport;
    if (!width || !height) return;
    camera.aspect = width / height;
    const distance = width < 500 ? 8.45 : 7.65;
    camera.position.set(0, 1.1, distance * Math.max(1, .92 / camera.aspect));
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    render();
  }
  function rotate(dx, dy = 0) {
    turntable.rotation.y += dx;
    const delta = turntable.rotation.y - initialYaw;
    if (Math.abs(delta - Math.round(delta / (2 * Math.PI)) * 2 * Math.PI) < 1e-10) {
      turntable.rotation.y = initialYaw;
    }
    turntable.rotation.x = THREE.MathUtils.clamp(turntable.rotation.x + dy, -.52, .52);
    render();
  }

  canvas.hidden = false;
  sizeToPanel();
  viewport.dataset.ready = '';
  hint.textContent = 'Drag to rotate · 360°';
  document.querySelector('#viewer-controls').hidden = false;
  new ResizeObserver(sizeToPanel).observe(viewport);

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
    turntable.rotation.set(initialPitch, initialYaw, 0, 'YXZ');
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
    document.querySelector('#viewer-controls').hidden = true;
    hint.textContent = 'Prototype view';
  });
  canvas.addEventListener('webglcontextrestored', () => {
    canvas.hidden = false;
    document.querySelector('#viewer-controls').hidden = false;
    viewport.dataset.ready = '';
    hint.textContent = 'Drag to rotate · 360°';
    sizeToPanel();
  });
}

start().catch(error => console.error('Prototype viewer could not start', error));
