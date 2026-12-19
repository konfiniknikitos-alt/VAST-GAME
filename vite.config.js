import { defineConfig } from 'vite';
import { copyFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

// GLB assets live in the repository root (originals are never moved or renamed).
// In dev they are served from the project root by Vite; on build we copy them
// into dist/models so `vite preview` serves the exact same URLs.
const MODELS = [
  'free_fps_arms_gameready_-_rigged.glb',
  'pine_tree.glb',
  'pine_tree 2.glb',
  'realtime_grass.glb',
  'ak47_biohazard.glb',
];

const copyModels = () => ({
  name: 'vast-copy-models',
  closeBundle() {
    mkdirSync(resolve(__dirname, 'dist/models'), { recursive: true });
    for (const f of MODELS) {
      copyFileSync(resolve(__dirname, f), resolve(__dirname, 'dist/models', f));
    }
  },
});

export default defineConfig({
  plugins: [copyModels()],
  build: { chunkSizeWarningLimit: 1500 },
  server: { host: true, port: 5173, allowedHosts: true },
  preview: { host: true, port: 4173, allowedHosts: true },
});
