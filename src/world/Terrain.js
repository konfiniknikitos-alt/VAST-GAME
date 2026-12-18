import * as THREE from 'three';
import { WORLD } from '../core/constants.js';

/**
 * Procedural heightfield terrain. The exact same analytic height function is
 * used for geometry displacement, physics (ground collision) and vegetation
 * placement, so everything agrees perfectly.
 */
function hash2(ix, iz) {
  const s = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function smooth(t) { return t * t * (3 - 2 * t); }

function valueNoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  const u = smooth(fx), v = smooth(fz);
  return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
}

export function terrainHeight(x, z) {
  // Layered value noise: broad hills, medium bumps, small detail.
  let h = 0;
  h += (valueNoise(x * 0.016, z * 0.016) - 0.5) * 10.5;
  h += (valueNoise(x * 0.045 + 7.3, z * 0.045 - 3.1) - 0.5) * 3.4;
  h += (valueNoise(x * 0.11 - 5.7, z * 0.11 + 9.2) - 0.5) * 0.9;
  // Flatten the spawn area so the player starts on even ground.
  const d = Math.sqrt(x * x + z * z);
  const f = THREE.MathUtils.smoothstep(d, 12, 46);
  return h * (0.12 + 0.88 * f);
}

export function terrainNormal(x, z, target = new THREE.Vector3()) {
  const e = 0.35;
  const hL = terrainHeight(x - e, z), hR = terrainHeight(x + e, z);
  const hD = terrainHeight(x, z - e), hU = terrainHeight(x, z + e);
  return target.set(hL - hR, 2 * e, hD - hU).normalize();
}

function makeGroundTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(256, 256);
  for (let i = 0; i < 256 * 256; i++) {
    const n = 200 + Math.floor(Math.random() * 55); // subtle grain, multiplied by vertex colors
    const px = i * 4;
    img.data[px] = n; img.data[px + 1] = n; img.data[px + 2] = n; img.data[px + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(22, 22);
  return tex;
}

export class Terrain {
  constructor(scene) {
    this.size = WORLD.SIZE;
    const geo = new THREE.PlaneGeometry(this.size, this.size, WORLD.SEGMENTS, WORLD.SEGMENTS);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const cGrass = new THREE.Color(0x55683c);
    const cDry = new THREE.Color(0x8a7d4e);
    const cDirt = new THREE.Color(0x6b5836);
    const cDark = new THREE.Color(0x3e4a2c);
    const tmp = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const h = terrainHeight(x, z);
      pos.setY(i, h);

      // Color mixing: variation noise + slope/height influence.
      const v = valueNoise(x * 0.06 + 40, z * 0.06 - 12);
      const v2 = valueNoise(x * 0.15 - 8, z * 0.15 + 3);
      tmp.copy(cGrass).lerp(cDry, THREE.MathUtils.clamp(v * 1.4 - 0.25, 0, 1));
      tmp.lerp(cDirt, THREE.MathUtils.clamp(v2 * 0.9 - 0.42, 0, 0.8));
      if (h < -1.2) tmp.lerp(cDark, THREE.MathUtils.clamp((-1.2 - h) / 2.2, 0, 1));
      if (h > 4.5) tmp.lerp(cDry, THREE.MathUtils.clamp((h - 4.5) / 3.0, 0, 0.6));
      colors[i * 3] = tmp.r; colors[i * 3 + 1] = tmp.g; colors[i * 3 + 2] = tmp.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: makeGroundTexture(),
      roughness: 1.0,
      metalness: 0.0,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.receiveShadow = true;
    this.mesh.name = 'Terrain';
    scene.add(this.mesh);
  }

  getHeight(x, z) { return terrainHeight(x, z); }
  getNormal(x, z, target) { return terrainNormal(x, z, target); }
}
