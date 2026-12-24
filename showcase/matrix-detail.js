import * as THREE from 'three';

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

export async function highDetail(canvas, configuredModel) {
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


  renderer.resetState();
  let previousWidth, previousHeight;
  return (width, height, yaw, pitch) => {
    if (width !== previousWidth || height !== previousHeight) {
      previousWidth = width;
      previousHeight = height;
      camera.aspect = width / height;
      const distance = width < 500 ? 8.45 : 7.65;
      camera.position.set(0, 1.1, distance * Math.max(1, .92 / camera.aspect));
      camera.lookAt(0, 0, 0);
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
    }
    turntable.rotation.set(pitch, yaw, 0, 'YXZ');
    renderer.render(scene, camera);
  };
}
