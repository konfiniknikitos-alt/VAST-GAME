import * as THREE from 'three';

/**
 * Materials for the "corrupted" AK.
 * `mode: 'node'` skips canvas textures so the module can be used by offline tools.
 */
export function createMaterials({ node = false } = {}) {
  const tex = node ? null : makeDecalTexture();

  const purple = new THREE.MeshStandardMaterial({
    name: 'ak_purple',
    color: new THREE.Color('#5b2ca8'),
    roughness: 0.34,
    metalness: 0.72,
    envMapIntensity: 1.15,
  });

  const purpleDark = new THREE.MeshStandardMaterial({
    name: 'ak_purple_dark',
    color: new THREE.Color('#2b1060'),
    roughness: 0.45,
    metalness: 0.65,
    envMapIntensity: 1.0,
  });

  const purpleLight = new THREE.MeshStandardMaterial({
    name: 'ak_purple_light',
    color: new THREE.Color('#7b45cf'),
    roughness: 0.28,
    metalness: 0.8,
    envMapIntensity: 1.3,
  });

  const gold = new THREE.MeshStandardMaterial({
    name: 'ak_gold',
    color: new THREE.Color('#c9a233'),
    roughness: 0.24,
    metalness: 1.0,
    envMapIntensity: 1.5,
  });

  const goldDark = new THREE.MeshStandardMaterial({
    name: 'ak_gold_dark',
    color: new THREE.Color('#8d701f'),
    roughness: 0.3,
    metalness: 1.0,
    envMapIntensity: 1.2,
  });

  const steel = new THREE.MeshStandardMaterial({
    name: 'ak_steel',
    color: new THREE.Color('#1a1024'),
    roughness: 0.38,
    metalness: 0.95,
    envMapIntensity: 1.0,
  });

  const rubber = new THREE.MeshStandardMaterial({
    name: 'ak_rubber',
    color: new THREE.Color('#150c22'),
    roughness: 0.85,
    metalness: 0.1,
  });

  const decal = new THREE.MeshStandardMaterial({
    name: 'ak_decal',
    map: tex,
    transparent: true,
    roughness: 0.5,
    metalness: 0.2,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  return { purple, purpleDark, purpleLight, gold, goldDark, steel, rubber, decal };
}

function makeDecalTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 512, 512);
  g.save();
  g.translate(256, 190);
  g.rotate(-0.06);
  g.fillStyle = '#e6bf46';
  g.strokeStyle = 'rgba(60,30,10,0.55)';
  g.lineWidth = 6;
  g.font = 'bold 96px "Arial Black", Impact, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.strokeText('JUST', 0, -56);
  g.fillText('JUST', 0, -56);
  g.strokeText('PULL DOWN', 0, 58);
  g.fillText('PULL DOWN', 0, 58);
  // arrow
  g.beginPath();
  g.moveTo(0, 230);
  g.lineTo(-34, 178);
  g.lineTo(-12, 178);
  g.lineTo(-12, 128);
  g.lineTo(12, 128);
  g.lineTo(12, 178);
  g.lineTo(34, 178);
  g.closePath();
  g.fill();
  g.restore();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
