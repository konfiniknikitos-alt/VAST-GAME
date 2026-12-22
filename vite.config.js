import { defineConfig } from 'vite';
import { copyFileSync, mkdirSync, existsSync, statSync, createReadStream } from 'node:fs';
import { resolve } from 'node:path';

// GLB assets live in the repository root (originals are never moved or renamed).
// In dev they are served from the project root by Vite; on build we copy them
// into dist/models so `vite preview` serves the exact same URLs.
const MODELS = [
  'VAST_FPS_Arms_v1.glb',
  'free_fps_arms_gameready_-_rigged.glb',
  'fps_arms_para.glb',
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

// Dev counterpart of copyModels(): the game loads `/models/<file>`, which only
// exists in the built dist. In dev, Vite's SPA fallback would answer such
// requests with index.html (200 OK) and break GLTFLoader — serve the root GLB
// files under /models/ instead.
const serveRootModels = () => ({
  name: 'vast-dev-models',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const url = (req.url ?? '').split('?')[0];
      // Console log of key requests: visible in the dev-server process output
      // so remote preview sessions can be diagnosed without browser access.
      if (url === '/' || url.startsWith('/models/') || url.startsWith('/src/')) {
        console.log(`[req] ${req.method} ${url}`);
      }
      if (!url.startsWith('/models/')) return next();
      const file = decodeURIComponent(url.slice('/models/'.length));
      const p = resolve(__dirname, file);
      if (!existsSync(p)) {
        res.statusCode = 404;
        res.end('model not found');
        return;
      }
      res.setHeader('Content-Type', file.endsWith('.glb') ? 'model/gltf-binary' : 'application/octet-stream');
      res.setHeader('Content-Length', statSync(p).size);
      createReadStream(p).pipe(res);
    });
  },
});

export default defineConfig({
  plugins: [copyModels(), serveRootModels()],
  build: { chunkSizeWarningLimit: 1500 },
  server: { host: true, port: 5173, allowedHosts: true },
  preview: { host: true, port: 4173, allowedHosts: true },
});
