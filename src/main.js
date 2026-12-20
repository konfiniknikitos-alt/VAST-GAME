import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ArmsRig } from './core/rig.js';
import { buildCorruptedAK } from './core/ak.js';
import { defaultPose, Viewmodel } from './core/pose.js';
import { makeAnchor } from './core/frames.js';
import { buildEnvironment } from './scene/environment.js';
import { createPanel } from './ui/panel.js';

const STORAGE_KEY = 'akpose.v2';

// ------------------------------------------------------------------ renderer
const view = document.getElementById('view');
const canvas = document.getElementById('canvas');
const renderer = new THREE.WebGLRenderer({
  canvas, antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;

// --------------------------------------------------------------------- scene
const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xcfe0ee, 120, 620);
const camera = new THREE.PerspectiveCamera(72, 16 / 9, 0.01, 2000);
camera.position.set(0, 1.6, 0);
scene.add(camera);

const env = buildEnvironment(scene, renderer);

// ----------------------------------------------------------------------- pose
function deepMerge(base, extra) {
  if (!extra || typeof extra !== 'object') return base;
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [k, v] of Object.entries(extra)) {
    if (Array.isArray(v)) out[k] = [...v];
    else if (v && typeof v === 'object' && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) {
      out[k] = deepMerge(out[k], v);
    } else out[k] = v;
  }
  return out;
}
let pose = defaultPose();
try {
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
  if (saved) pose = deepMerge(pose, saved);
} catch { /* ignore */ }

// ---------------------------------------------------------------------- boot
const loadingEl = document.getElementById('loading');
const statusEl = document.getElementById('status');
let rig = null;
let vm = null;
let gun = null;

const loader = new GLTFLoader();
loader.load('/models/fps_arms.glb', (gltf) => {
  rig = new ArmsRig(gltf);
  gun = buildCorruptedAK();
  vm = new Viewmodel({ rig, gun, camera });
  applyAll();
  loadingEl.classList.add('hidden');
  panel.sync();
}, (e) => {
  if (e.total) {
    loadingEl.querySelector('.pct').textContent =
      Math.round((e.loaded / e.total) * 100) + '%';
  }
}, (err) => {
  loadingEl.innerHTML = '<div class="err">Не удалось загрузить модель рук<br><code>' +
    String(err?.message || err) + '</code></div>';
});

// ------------------------------------------------------------------- viewport
function layout() {
  const w = view.clientWidth;
  const h = view.clientHeight;
  let cw = w;
  let ch = h;
  if (pose.view.frame169) {
    const target = 16 / 9;
    if (w / h > target) { ch = h; cw = h * target; } else { cw = w; ch = w / target; }
  }
  renderer.setSize(cw, ch, false);
  canvas.style.width = cw + 'px';
  canvas.style.height = ch + 'px';
  canvas.style.left = (w - cw) / 2 + 'px';
  canvas.style.top = (h - ch) / 2 + 'px';
  camera.aspect = cw / ch;
  camera.updateProjectionMatrix();

  const refImg = document.getElementById('reference');
  refImg.style.width = cw + 'px';
  refImg.style.height = ch + 'px';
  refImg.style.left = (w - cw) / 2 + 'px';
  refImg.style.top = (h - ch) / 2 + 'px';

  const grid = document.getElementById('grid');
  grid.style.width = cw + 'px';
  grid.style.height = ch + 'px';
  grid.style.left = (w - cw) / 2 + 'px';
  grid.style.top = (h - ch) / 2 + 'px';
}
window.addEventListener('resize', layout);

// ---------------------------------------------------------------- apply pose
function applyAll() {
  camera.fov = pose.camera.fov;
  camera.rotation.set(
    (pose.camera.pitch * Math.PI) / 180,
    ((pose.camera.yaw || 0) * Math.PI) / 180,
    0,
  );
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  renderer.toneMappingExposure = pose.camera.exposure ?? 1.05;
  env.group.visible = !!pose.view.environment;
  document.getElementById('reference').style.opacity = String(pose.view.referenceOpacity);
  document.getElementById('grid').style.display = pose.view.grid ? '' : 'none';
  if (!vm) return;
  vm.apply(pose);
}

function savePose() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(pose)); } catch { /* ignore */ }
}

let saveTimer = 0;
function onPoseChange() {
  applyAll();
  layout();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(savePose, 350);
}

// ----------------------------------------------------------------- the panel
const panel = createPanel({
  mount: document.getElementById('ui'),
  pose,
  onChange: onPoseChange,
  actions: [
    {
      label: 'Сброс',
      run: () => {
        try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
        location.reload();
      },
    },
    {
      label: 'Копировать JSON',
      run: async () => {
        const text = JSON.stringify(pose, null, 2);
        try {
          await navigator.clipboard.writeText(text);
          flash('Поза скопирована в буфер обмена');
        } catch {
          flash('Не удалось скопировать, смотрите консоль');
          console.log(text);
        }
      },
    },
    {
      label: 'Скриншот',
      primary: true,
      run: () => {
        renderer.render(scene, camera);
        const a = document.createElement('a');
        a.download = 'akpose.png';
        a.href = canvas.toDataURL('image/png');
        a.click();
        flash('Скриншот сохранён — пришлите его для сверки');
      },
    },
  ],
});

function flash(msg) {
  statusEl.textContent = msg;
  statusEl.classList.add('show');
  clearTimeout(flash.t);
  flash.t = setTimeout(() => statusEl.classList.remove('show'), 2600);
}

// ------------------------------------------------------- keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  if (e.key === 'h' || e.key === 'H' || e.key === 'з') panel.toggle();
  if (e.key === 'r' || e.key === 'R' || e.key === 'к') {
    pose.view.referenceOpacity = pose.view.referenceOpacity > 0.05 ? 0 : 0.45;
    panel.sync();
    onPoseChange();
  }
  if (e.key === 'g' || e.key === 'G' || e.key === 'п') {
    pose.view.grid = !pose.view.grid;
    panel.sync();
    onPoseChange();
  }
});

// --------------------------------------------------- load a custom weapon GLB
function prepareGunModel(object) {
  const root = new THREE.Group();
  root.add(object);
  root.updateMatrixWorld(true);

  let box = new THREE.Box3().setFromObject(object);
  let size = box.getSize(new THREE.Vector3());

  // orient: put the longest axis along -Z
  if (size.x > size.z) {
    object.rotation.y += Math.PI / 2;
    object.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(object);
    size = box.getSize(new THREE.Vector3());
  }
  // scale to AK length
  const len = Math.max(size.z, 1e-4);
  const s = 0.79 / len;
  object.scale.multiplyScalar(s);
  object.updateMatrixWorld(true);

  box = new THREE.Box3().setFromObject(object);
  const center = box.getCenter(new THREE.Vector3());
  // place origin at the rear-bottom area, roughly where a grip lives
  object.position.x -= center.x;
  object.position.y -= box.min.y + (box.max.y - box.min.y) * 0.30;
  object.position.z -= box.max.z - 0.17;
  object.updateMatrixWorld(true);

  box = new THREE.Box3().setFromObject(object);
  size = box.getSize(new THREE.Vector3());

  const g = new THREE.Group();
  g.name = 'CustomAK';
  g.add(object);
  const gripR = makeAnchor('anchor_gripR',
    [size.x * 0.5, box.min.y + size.y * 0.42, box.max.z - 0.13],
    [1, 0, 0], [0, -0.34, -0.94], g);
  const gripL = makeAnchor('anchor_gripL',
    [-size.x * 0.42, box.min.y + size.y * 0.45, box.max.z - 0.42],
    [-0.6, -0.8, 0], [0.62, 0.42, -0.66], g);
  g.userData.anchors = { gripR, gripL };
  return g;
}

function replaceGun(object3d, name = 'ваш GLB') {
  const next = prepareGunModel(object3d);
  gun = next;
  vm.setGun(next, next.userData.anchors);
  applyAll();
  flash(`Оружие заменено: ${name}. Точки хвата правятся в разделе «Точки хвата»`);
}

const dropHint = document.getElementById('drophint');
['dragenter', 'dragover'].forEach((ev) =>
  window.addEventListener(ev, (e) => { e.preventDefault(); dropHint.classList.add('show'); }));
['dragleave', 'drop'].forEach((ev) =>
  window.addEventListener(ev, (e) => { e.preventDefault(); dropHint.classList.remove('show'); }));

window.addEventListener('drop', (e) => {
  const file = e.dataTransfer?.files?.[0];
  if (!file) return;
  if (!/\.(glb|gltf)$/i.test(file.name)) { flash('Нужен файл .glb или .gltf'); return; }
  const url = URL.createObjectURL(file);
  flash('Загружаю ' + file.name + '…');
  loader.load(url, (gltf) => {
    replaceGun(gltf.scene, file.name);
    URL.revokeObjectURL(url);
  }, undefined, (err) => {
    flash('Ошибка загрузки: ' + (err?.message || err));
    URL.revokeObjectURL(url);
  });
});

// ------------------------------------------------------------------ the loop
const clock = new THREE.Clock();
function animate() {
  const t = clock.getElapsedTime();
  env.update(t);
  renderer.render(scene, camera);
  requestAnimationFrame(animate);
}

layout();
applyAll();
animate();
