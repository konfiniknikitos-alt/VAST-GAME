import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/**
 * Central asset loading: GLB files live in the repo root (dev server) and in
 * /models after a production build. Loader tries /models first, then root,
 * so the same code works in dev, build and CI preview.
 */
export class ModelLoader {
  constructor(loadingManager) {
    this.loader = new GLTFLoader(loadingManager);
    this.cache = new Map();
  }

  async loadGLB(file) {
    if (this.cache.has(file)) return this.cache.get(file);
    const path = await this._resolve(file);
    // Timeout so a stalled fetch surfaces as a boot error instead of hanging forever.
    const load = this.loader.loadAsync(path);
    const timer = new Promise((_, rej) => setTimeout(
      () => rej(new Error(`load timeout: ${path}`)), 45000));
    const gltf = await Promise.race([load, timer]);
    this.cache.set(file, gltf);
    return gltf;
  }

  async _resolve(file) {
    const encoded = encodeURIComponent(file);
    const candidates = [`models/${encoded}`, `/models/${encoded}`, `/${encoded}`];
    for (const c of candidates) {
      try {
        const res = await fetch(c, { method: 'HEAD', signal: AbortSignal.timeout(6000) });
        if (res.ok) return c;
      } catch { /* try next */ }
    }
    throw new Error(`Model not found: ${file} (tried ${candidates.join(', ')})`);
  }
}

/** Traverse a loaded scene and collect meshes with their transforms applied. */
export function collectMeshParts(root) {
  const parts = [];
  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    if (obj.isMesh || obj.isSkinnedMesh) {
      parts.push({ node: obj, material: obj.material });
    }
  });
  return parts;
}
