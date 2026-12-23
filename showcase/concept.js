import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

function finish(color, roughness = .45, metalness = .18) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

function box(parent, material, size, position, radius = .025) {
  const mesh = new THREE.Mesh(new RoundedBoxGeometry(...size, 3, radius), material);
  mesh.position.set(...position);
  parent.add(mesh);
  return mesh;
}

function disc(parent, material, radius, depth, position) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, depth, 32), material);
  mesh.rotation.x = Math.PI / 2;
  mesh.position.set(...position);
  parent.add(mesh);
}

function label(parent, width, height, position, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = Math.round(512 * height / width);
  const context = canvas.getContext('2d');
  draw(context, canvas.width, canvas.height);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(width, height),
    new THREE.MeshBasicMaterial({ map, transparent: true, toneMapped: false }));
  plane.position.set(...position);
  parent.add(plane);
}

export function makeConcept() {
  const unit = new THREE.Group();
  const shell = finish(0xaaa9a4, .34, .12);
  const surround = finish(0x191a1a);
  const dark = finish(0x111313, .26);
  const drawer = finish(0xc9c7bf, .38, .15);
  const detail = finish(0x4a4b48, .29, .33);
  const lens = finish(0x2e3a3f, .13, .45);
  const indicator = new THREE.MeshBasicMaterial({ color: 0xcbd7d0 });
  const ceramic = finish(0xe1e0d7, .43, .11);

  box(unit, shell, [2.46, 2.93, 1.55], [0, .02, 0], .14);
  box(unit, surround, [2.29, 2.73, .12], [0, .03, .778], .084);
  box(unit, dark, [2.23, .75, .12], [0, .955, .851], .073);
  box(unit, detail, [1.59, .59, .035], [-.238, .97, .918], .055);
  box(unit, dark, [1.51, .53, .031], [-.238, .97, .944], .045);

  label(unit, 1.39, .445, [-.238, .97, .962], (ctx, width, height) => {
    const background = ctx.createLinearGradient(0, 0, width, height);
    background.addColorStop(0, '#2b3131');
    background.addColorStop(1, '#111515');
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = '#717b76';
    ctx.beginPath();
    ctx.moveTo(26, 51);
    ctx.lineTo(width - 26, 51);
    ctx.stroke();
    ctx.fillStyle = '#e0e5df';
    ctx.font = '21px Arial';
    ctx.fillText('ManageMed One', 27, 37);
    ctx.font = 'bold 31px Arial';
    ctx.fillText('Medication round', 27, 96);
    ctx.fillStyle = '#a0aaa4';
    ctx.font = '19px Arial';
    ctx.fillText('Ready for task selection', 27, 129);
    ctx.beginPath();
    ctx.arc(width - 38, 29, 5, 0, Math.PI * 2);
    ctx.fill();
  });

  disc(unit, surround, .19, .05, [.82, 1.022, .923]);
  disc(unit, detail, .133, .024, [.82, 1.022, .952]);
  disc(unit, dark, .099, .028, [.82, 1.022, .97]);
  disc(unit, lens, .064, .019, [.82, 1.022, .993]);
  disc(unit, indicator, .017, .01, [.82, .752, .922]);

  for (let slot = 0; slot < 4; slot++) {
    const y = .305 - slot * .466;
    box(unit, drawer, [2.13, .407, .13], [0, y, .867], .068);
    box(unit, surround, [.57, .121, .026], [.555, y, .938], .035);
    box(unit, detail, [.475, .027, .025], [.555, y - .033, .954], .011);
    disc(unit, surround, .029, .016, [.934, y, .943]);
    disc(unit, indicator, .013, .019, [.934, y, .954]);
    label(unit, .43, .18, [-.766, y, .936], (ctx, width, height) => {
      ctx.fillStyle = '#30322f';
      ctx.font = '600 109px Arial';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(slot + 1).padStart(2, '0'), width / 2, height / 2);
    });
  }

  box(unit, dark, [2.29, .13, 1.43], [0, -1.456, 0], .045);
  box(unit, surround, [2.2, 2.65, .047], [0, .02, -.787], .072);
  for (let slot = 0; slot < 5; slot++) {
    box(unit, detail, [1.35, .031, .014], [0, .47 - slot * .095, -.812], .009);
  }
  const sideLabel = box(unit, ceramic, [.013, .35, .32], [1.232, -.86, .19], .005);
  const sideText = new THREE.Group();
  sideText.position.copy(sideLabel.position);
  sideText.rotation.y = Math.PI / 2;
  unit.add(sideText);
  label(sideText, .27, .18, [0, 0, .009], (ctx, width, height) => {
    ctx.fillStyle = '#333';
    ctx.font = 'bold 84px Arial';
    ctx.textAlign = 'center';
    ctx.fillText('MM / ONE', width / 2, height * .67);
  });
  return unit;
}
