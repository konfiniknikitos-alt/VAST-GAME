import * as THREE from 'three';
import { ModelLoader } from './loaders/ModelLoader.js';

import { World } from './world/World.js';
import { Input } from './player/Input.js';
import { Player } from './player/Player.js';
import { Weapon, WeaponState } from './weapons/Weapon.js';
import { Viewmodel } from './viewmodel/Viewmodel.js';
import { ArmsController } from './viewmodel/ArmsController.js';
import { CAMERA, PLAYER } from './core/constants.js';
import gripConfig from './viewmodel/grip.json';

const params = new URLSearchParams(location.search);
const startMode = params.get('mode') === 'lab' ? 'lab' : 'game';

class Game {
  constructor() {
    this.readyPromise = null;
    this.mode = startMode;
    this.frames = 0; this.fpsT0 = performance.now(); this.fps = 0;
  }

  async init() {
    window.VAST_BootLog?.('движок 19.12.5: модули загружены, старт');
    const app = document.getElementById('app');
    const bar = document.querySelector('#bar .fill');
    const loadmsg = document.getElementById('loadmsg');
    const loaderEl = document.getElementById('loader');

    const onProgress = (url, loaded, total) => {
      if (total) bar.style.width = `${Math.round((loaded / total) * 100)}%`;
      const name = url ? url.split('/').pop().replace(/%20/g, ' ') : '';
      const pct = total ? ` ${Math.round((loaded / total) * 100)}%` : ` ${Math.round(loaded / 1024)}KB`;
      const lm = document.getElementById('loadmsg');
      if (lm && name) lm.textContent = `загрузка ${name}${pct}`;
      if (url) window.VAST_BootLog?.(`progress ${Math.round(loaded / 1024)}KB ${name}`);
    };

    const manager = new THREE.LoadingManager();
    manager.onProgress = onProgress;
    manager.onError = (url) => {
      window.VAST_BOOT_ERROR = `loading manager error: ${url}`;
      loadmsg.textContent = `ошибка загрузки: ${url}`;
    };
    const renderer = this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setSize(innerWidth, innerHeight);
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    app.appendChild(renderer.domElement);

    const camera = this.camera = new THREE.PerspectiveCamera(
      CAMERA.WORLD_FOV, innerWidth / innerHeight, CAMERA.NEAR, CAMERA.FAR);
    camera.rotation.order = 'YXZ';

    // --- canvas sizing: keep buffer + world-camera aspect in sync with the window ---
    // Canvas was sized once at boot; on iPad rotation it stayed portrait-sized
    // (right half black), while Viewmodel.setAspect used the live window aspect
    // every frame -> the weapon was rendered for a wide aspect into a stale
    // portrait buffer (squished). Resize must re-sync renderer + world camera;
    // the viewmodel FOV-lock already follows every frame.
    const onResize = () => {
      const w = innerWidth, h = innerHeight;
      if (!w || !h) return;
      this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      this.renderer.setSize(w, h);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    };
    this._onResize = onResize;
    addEventListener('resize', onResize);
    addEventListener('orientationchange', () => {
      onResize();
      setTimeout(onResize, 300); // iOS may report stale innerWidth during rotation
    });
    if (window.visualViewport) window.visualViewport.addEventListener('resize', onResize);

    this.loader = new ModelLoader(manager);
    this.scene = new THREE.Scene();

    // --- world ---
    this.world = new World(this.scene, renderer, this.loader);

    // --- viewmodel (separate scene + FOV) ---
    this.vm = new Viewmodel(camera);
    this.vm.baseFov = CAMERA.VM_FOV;
    this.vm.aimFov = CAMERA.VM_FOV_AIM;

    // --- player & input ---
    this.player = new Player(camera, this.world);
    this.input = new Input(renderer.domElement);
    this.weapon = new Weapon();

    // --- arms + weapon models ---
    const bootLog0 = (msg) => window.VAST_BootLog?.(msg);
    bootLog0('модели рук/оружия…');
    const [weaponGltf, bakedGltf] = await Promise.all([
      this.loader.loadGLB('ak47_biohazard.glb'),
      // запечённый вьюмодель (руки+АК, клипы VAST_Draw/VAST_Grip) — контент
      // сверен с фото-референсом: scale 0.88 + vmOffset.hip (grip.json)
      this.loader.loadGLB('VAST_FPS_Arms_v1.glb').catch((e) => {
        console.warn('VAST_FPS_Arms_v1.glb не загрузился, процедурный фолбэк', e);
        return null;
      }),
    ]);
    bootLog0('модель оружия подключена');
    this.weaponObject = weaponGltf.scene.clone(true);
    this.weaponObject.scale.setScalar(gripConfig.weaponScale);
    this.weaponObject.rotation.y = THREE.MathUtils.degToRad(gripConfig.weaponYawDeg);
    this.vm.weaponRoot.add(this.weaponObject);
    this.vm.weaponRoot.traverse((o) => { if (o.isMesh || o.isSkinnedMesh) { o.frustumCulled = false; } });

    // --- запечённый вьюмодель с хореографией Draw ---
    this.vmBaked = null;
    this.vmMixer = null;
    if (bakedGltf) {
      this.vmBaked = bakedGltf.scene;
      this.vmBaked.scale.setScalar(0.88); // сверено с фото-референсом (--wscale 0.88)
      this.vm.root.add(this.vmBaked);
      this.vmBaked.traverse((o) => { if (o.isMesh || o.isSkinnedMesh) { o.frustumCulled = false; } });
      this.vmMixer = new THREE.AnimationMixer(this.vmBaked);
      const drawClip = THREE.AnimationClip.findByName(bakedGltf.animations, 'VAST_Draw');
      if (drawClip) {
        const action = this.vmMixer.clipAction(drawClip);
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true; // финал == VAST_Grip (поза удержания)
        action.play();
      }
      // процедурные руки/оружие скрываем — их заменяет запечённый контент
      this.weaponObject.visible = false;
      this.armsHidden = true;
      bootLog0('запечённый вьюмодель подключён (VAST_Draw)');
    }

    this.arms = new ArmsController(this.vm.scene, gripConfig);
    await this.arms.build(this.loader);
    this.arms.attachWeapon(this.vm.weaponRoot, this.weaponObject);
    if (this.armsHidden) this.arms.group.visible = false; // заменён запечённым контентом

    bootLog0('растительность…');
    await this.world.ready;
    bootLog0('мир готов');

    // --- HUD ---
    this.ui = {
      crosshair: document.getElementById('crosshair'),
      ammo: document.querySelector('#ammo .count'),
      ammoBox: document.getElementById('ammo'),
      hint: document.getElementById('hint'),
      lock: document.getElementById('lock'),
    };
    this.ui.lock.addEventListener('click', () => this.input.requestLock());
    renderer.domElement.addEventListener('click', () => { if (this.mode === 'game') this.input.requestLock(); });
    this.input.onLockChange = (locked) => {
      if (this.ui.lockSuppressed && !locked) return; // stay hidden (CI mode)
      this.ui.lock.classList.toggle('hidden', locked);
    };

    this.weapon.onShot = () => { /* muzzle flash hooks later */ };

    // --- debug/test API ---
    this._bindTestAPI();

    // --- boot (each step logged so CI page snapshots show progress) ---
    const bootLog = (msg) => window.VAST_BootLog?.(msg);
    this.setMode(this.mode);
    bootLog('компиляция шейдеров…');
    renderer.compile(this.scene, camera);
    renderer.compile(this.vm.scene, this.vm.camera);
    bootLog('шейдеры готовы, запуск…');
    loaderEl.classList.add('hidden');
    window.VAST_BOOT_OK = true; // watchdog in index.html stops firing
    // Hide the diagnostic boot log shortly after a successful start (it stays
    // visible during boot and returns on any error for debugging).
    window.setTimeout(() => window.VAST_QuietBootLog?.(), 4000);
    // Touch devices: no pointer lock — arm the touch UI instead.
    if (this.input.isTouch) {
      this.ui.lock.classList.add('hidden');
      this.ui.lockSuppressed = true;
      this.input.locked = true;
      document.getElementById('touchui').classList.add('on');
      const hint = document.getElementById('hint');
      if (hint) hint.textContent = 'Левая половина — движение · Правая — обзор · Кнопки справа';
    }
    this.ui.ammoBox.classList.remove('hidden');
    this.ui.hint.classList.remove('hidden');
    this.ui.crosshair.classList.remove('hidden');

    this.clock = new THREE.Clock();
    this.readyPromise = true;
    this._loop();
  }

  setMode(mode) {
    this.mode = mode;
    this.lab = mode === 'lab';
    this.scene.visible = !this.lab;
    this.camera.position.set(0, 0, 0);
    this.camera.rotation.set(0, 0, 0);
    document.getElementById('lock').classList.toggle('hidden', this.lab);
    if (this.lab) document.exitPointerLock?.();
  }

  _bindTestAPI() {
    const self = this;
    window.VAST = {
      get ready() { return !!self.readyPromise; },
      weapon: self.weapon,
      player: self.player,
      arms: self.arms,
      setMode: (m) => self.setMode(m),
      setBootlogVisible: (v) => {
        const b = document.getElementById('bootlog');
        if (b) b.style.display = v ? 'block' : 'none';
      },
      setLockVisible: (v) => {
        // Sticky hide: when suppressed, pointer-lock changes must not re-show
        // the overlay (CI screenshots need a clean frame).
        self.ui.lockSuppressed = !v;
        self.ui.lock.classList.toggle('hidden', !v);
      },
      setAim: (v) => { self.weapon.aiming = v; self.input.aimDown = v; },
      fire: (n = 1) => { for (let i = 0; i < n; i++) { self.input.fireDown = true; self.weapon.update(0.02, self.input); } self.input.fireDown = false; },
      reload: () => self.weapon.tryReload(),
      holster: () => self.weapon.tryHolster(),
      teleport: (x, z, yawDeg = 0) => {
        self.player.pos.set(x, self.world.getHeight(x, z), z);
        self.player.yaw = THREE.MathUtils.degToRad(yawDeg);
        self.player.vel.set(0, 0, 0);
      },
      stats() {
        const r = self.renderer.info;
        return { drawCalls: r.render.calls, triangles: r.render.triangles, fps: self.fps, mode: self.mode };
      },
      gripConfig: (patch) => {
        if (!patch) return self.arms.grip;
        self.arms.setOpts(patch);
        return self.arms.opts;
      },
      /** Visual debugging of the arms render path: replace skinned-mesh
       * materials with flat colors to separate geometry vs material/texture
       * defects in screenshots ('flat' = magenta arms, 'normal' = geometry
       * shading, 'restore' = original materials). */
      armDebug: (mode) => {
        const meshes = [];
        self.arms.group.traverse((o) => { if (o.isSkinnedMesh) meshes.push(o); });
        // CPU-skinned static meshes live directly in the vm scene.
        self.vm.scene.traverse((o) => { if (o.name && o.name.endsWith('_CPU')) meshes.push(o); });
        // Skeleton experiments in 'probe' need real skinned meshes only.
        const skinnedOnly = meshes.filter((m) => m.isSkinnedMesh);
        // Renderer stats from the last frame: if the arms draw call happens,
        // triangles will exceed the weapon-only baseline (~35k); if the
        // program fails to compile the mesh is silently skipped.
        const info = self.renderer.info;
        const stats = {
          frame: info.render.frame,
          drawCalls: info.render.calls,
          triangles: info.render.triangles,
          programs: info.programs.length,
          geometries: info.memory.geometries,
          textures: info.memory.textures,
          weaponTris: (() => { let t = 0; self.vm.weaponRoot.traverse((o) => { if (o.isMesh || o.isSkinnedMesh) t += (o.geometry.index?.count ?? o.geometry.getAttribute('position').count) / 3; }); return Math.round(t); })(),
          armsTris: (() => { let t = 0; meshes.forEach((o) => { t += (o.geometry.index?.count ?? o.geometry.getAttribute('position').count) / 3; }); return Math.round(t); })(),
        };
        const cam = self.vm.camera;
        const out = { renderStats: stats, meshes: meshes.map((m) => {
          const info = {
            name: m.name,
            worldPos: m.matrixWorld ? [+m.matrixWorld.elements[12].toFixed(3), +m.matrixWorld.elements[13].toFixed(3), +m.matrixWorld.elements[14].toFixed(3)] : null,
            camNear: cam.near, camFar: cam.far, camFov: +cam.fov.toFixed(1),
            camWorldPos: (() => { const p = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld); return [+p.x.toFixed(3), +p.y.toFixed(3), +p.z.toFixed(3)]; })(),
            materialType: m.material?.type,
            hasMap: !!m.material?.map,
            color: m.material?.color ? `#${m.material.color.getHexString()}` : null,
            visible: m.visible,
            bones: m.skeleton?.bones.length ?? 0,
            bindMode: m.bindMode,
            groupScale: self.arms.group.scale.x,
            groupPos: self.arms.group.position.toArray().map((v) => +v.toFixed(3)),
            palmDebug: (() => {
              const p = self.arms.bones?.R?.wrist;
              if (!p) return null;
              const rest = self.arms.rest?.get(p);
              return {
                name: p.name,
                worldPos: new THREE.Vector3().setFromMatrixPosition(p.matrixWorld).toArray().map((v) => +v.toFixed(3)),
                worldQuat: p.getWorldQuaternion(new THREE.Quaternion()).toArray().map((v) => +v.toFixed(3)),
                localQuat: [p.quaternion.x, p.quaternion.y, p.quaternion.z, p.quaternion.w].map((v) => +v.toFixed(3)),
                restLocalQuat: rest ? [rest.quat.x, rest.quat.y, rest.quat.z, rest.quat.w].map((v) => +v.toFixed(3)) : null,
                targetDist: (() => { const t = self.arms.targetR?.pos; return t ? +p.getWorldPosition(new THREE.Vector3()).distanceTo(t).toFixed(3) : null; })(),
              };
            })(),
            boneSampleNames: (() => { const b = m.skeleton?.bones; return b ? b.filter((_, i) => i % 8 === 0).map((x) => x.name) : null; })(),
            matrixDump: (() => {
              if (!m.skeleton) return null;   // CPU-skinned static mesh
              m.skeleton.update();
              const bone0 = m.skeleton.bones[0];
              return {
                meshWorld: Array.from(m.matrixWorld.elements).slice(0, 12).map((v) => +v.toFixed(3)),
                bindMatrix: Array.from(m.bindMatrix.elements).slice(0, 12).map((v) => +v.toFixed(3)),
                bindMatrixInverse: Array.from(m.bindMatrixInverse.elements).slice(0, 12).map((v) => +v.toFixed(3)),
                bone0World: Array.from(bone0.matrixWorld.elements).slice(0, 12).map((v) => +v.toFixed(3)),
                bone0Inverse: Array.from(m.skeleton.boneInverses[0].elements).slice(0, 12).map((v) => +v.toFixed(3)),
                bone0Matrix: Array.from(m.skeleton.boneMatrices.slice(0, 12)).map((v) => +v.toFixed(3)),
                palmWorld: (() => { const p = self.arms.bones?.R?.wrist; return p ? Array.from(p.matrixWorld.elements).slice(0, 12).map((v) => +v.toFixed(3)) : null; })(),
                palmInverse: (() => { const p = self.arms.bones?.R?.wrist; const idx = m.skeleton.bones.indexOf(p); return idx >= 0 ? Array.from(m.skeleton.boneInverses[idx].elements).slice(0, 12).map((v) => +v.toFixed(3)) : null; })(),
                palmMatrix: (() => { const p = self.arms.bones?.R?.wrist; const idx = m.skeleton.bones.indexOf(p); return idx >= 0 ? Array.from(m.skeleton.boneMatrices.slice(idx * 16, idx * 16 + 12)).map((v) => +v.toFixed(3)) : null; })(),
              };
            })(),
            boneChain: (() => {
              const b = m.skeleton?.bones?.[5];
              if (!b) return null;
              const chain = [];
              for (let n = b; n; n = n.parent) {
                chain.push({ name: n.name || n.type, sx: +n.matrixWorld.elements[0].toFixed(3) });
              }
              return chain;
            })(),
            bindMatrix: m.bindMatrix ? Array.from(m.bindMatrix.elements).slice(0, 4).map((v) => +v.toFixed(3)) : null,
            boneInverse0: m.skeleton?.boneInverses?.[0] ? Array.from(m.skeleton.boneInverses[0].elements).slice(0, 4).map((v) => +v.toFixed(3)) : null,
          };
          // CPU-skinned static mesh: world-space positions already posed.
          if (!m.skeleton) {
            const pos = m.geometry.getAttribute('position');
            const boxC = { min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] };
            const pv = new THREE.Vector3();
            for (let i = 0; i < pos.count; i += 7) {
              pv.fromBufferAttribute(pos, i);
              for (const k of [0, 1, 2]) {
                const c = pv.getComponent(k);
                boxC.min[k] = Math.min(boxC.min[k], c); boxC.max[k] = Math.max(boxC.max[k], c);
              }
            }
            info.cpuSkinned = true;
            info.skinnedBBoxMin = boxC.min.map((x) => +x.toFixed(3));
            info.skinnedBBoxMax = boxC.max.map((x) => +x.toFixed(3));
            const cc = new THREE.Vector3((boxC.min[0] + boxC.max[0]) / 2, (boxC.min[1] + boxC.max[1]) / 2, (boxC.min[2] + boxC.max[2]) / 2);
            const ndcC = cc.clone().project(cam);
            info.ndcCenter = [+ndcC.x.toFixed(2), +ndcC.y.toFixed(2), +ndcC.z.toFixed(2)];
            return info;
          }
          // GPU LBS exactly like the renderer (boneMatrices), then project
          // the resulting world bbox through the viewmodel camera → NDC.
          {
            const pos = m.geometry.getAttribute('position');
            const si = m.geometry.getAttribute('skinIndex');
            const sw = m.geometry.getAttribute('skinWeight');
            m.skeleton.update();
            const bm = m.bindMatrix, bmi = m.bindMatrixInverse;
            const v = new THREE.Vector3(), t = new THREE.Vector3();
            const box = { min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] };
            for (let i = 0; i < pos.count; i += 7) {
              t.fromBufferAttribute(pos, i).applyMatrix4(bm);
              const acc = new THREE.Vector3();
              const tmpM = new THREE.Matrix4();
              const tv = new THREE.Vector3();
              for (let k = 0; k < 4; k++) {
                const w = sw.getComponent(i, k);
                if (w < 1e-4) continue;
                const bi = si.getComponent(i, k);
                // skeleton.boneMatrices[i] = boneWorld · boneInverse (set by
                // skeleton.update()); shader applies bindMatrixInverse around it.
                tmpM.fromArray(m.skeleton.boneMatrices, bi * 16);
                tv.copy(t).applyMatrix4(tmpM).multiplyScalar(w);
                acc.add(tv);
              }
              v.copy(acc).applyMatrix4(bmi).applyMatrix4(m.matrixWorld);
              for (const k of [0, 1, 2]) {
                const c = k === 0 ? v.x : k === 1 ? v.y : v.z;
                box.min[k] = Math.min(box.min[k], c); box.max[k] = Math.max(box.max[k], c);
              }
            }
            info.skinnedBBoxMin = box.min.map((x) => +x.toFixed(3));
            info.skinnedBBoxMax = box.max.map((x) => +x.toFixed(3));
            const c = new THREE.Vector3((box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2);
            const ndc = c.clone().project(cam);
            info.ndcCenter = [+ndc.x.toFixed(2), +ndc.y.toFixed(2), +ndc.z.toFixed(2)];
          }
          return info;
        }) };
        if (mode === 'flat') {
          for (const m of meshes) {
            m.userData._origMat ??= m.material;
            m.material = new THREE.MeshBasicMaterial({ color: 0x00ff00, side: THREE.DoubleSide });
          }
        } else if (mode === 'normal') {
          for (const m of meshes) {
            m.userData._origMat ??= m.material;
            m.material = new THREE.MeshNormalMaterial({ side: THREE.DoubleSide });
          }
        } else if (mode === 'restore') {
          for (const m of meshes) if (m.userData._origMat) m.material = m.userData._origMat;
        } else if (mode === 'probe') {
          // GPU-side discriminator: count green pixels for (a) the skinned
          // meshes as-is, (b) a plain static box placed at the skinned mesh's
          // world position, (c) the skinned meshes with an identity skeleton,
          // (d) bind-to-current (boneInverses = inverse(bone.matrixWorld) NOW —
          // per-frame self-consistent bind, mesh must appear at raw pose),
          // (e) rest pose + bind-to-current, (f) static boxes at bone worlds,
          // (g) real-material pixel count in the arms screen region.
          const r = self.renderer;
          const cam = self.vm.camera;
          const gl2 = r.getContext();
          const W = gl2.drawingBufferWidth, H = gl2.drawingBufferHeight;
          const countColor = (test) => {
            const px = new Uint8Array(W * H * 4);
            gl2.readPixels(0, 0, W, H, gl2.RGBA, gl2.UNSIGNED_BYTE, px);
            let c = 0;
            for (let i = 0; i < px.length; i += 4) {
              if (test(px[i], px[i + 1], px[i + 2])) c++;
            }
            return c;
          };
          const green = (r0, g0, b0) => g0 > 110 && r0 < 110 && b0 < 110;
          const skin = (r0, g0, b0) => r0 > 110 && g0 > 45 && b0 > 25 && r0 > g0 && g0 >= b0;
          const probeScene = self.vm.scene;
          const savedMats = [];
          for (const m of meshes) {
            savedMats.push(m.material);
            m.material = new THREE.MeshBasicMaterial({ color: 0x00ff00, side: THREE.DoubleSide });
          }
          const res = {};
          r.render(probeScene, cam);
          res.skinned = countColor(green);
          // (b) static box at each skinned mesh world position
          const boxes = [];
          for (const m of skinnedOnly) {
            m.visible = false;
            const box = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2),
              new THREE.MeshBasicMaterial({ color: 0x00ff00 }));
            box.position.setFromMatrixPosition(m.matrixWorld);
            probeScene.add(box);
            boxes.push(box);
          }
          probeScene.updateMatrixWorld(true);
          r.render(probeScene, cam);
          res.staticBoxAtMeshPos = countColor(green);
          for (const b of boxes) probeScene.remove(b);
          // (c) identity-skeleton skinning
          for (const m of skinnedOnly) {
            m.visible = true;
            m.userData._savedBind = { bm: m.bindMatrix.clone(), bmi: m.bindMatrixInverse.clone(), bi: m.skeleton.boneInverses.map((x) => x.clone()) };
            const meshWorldInv = m.matrixWorld.clone().invert();
            m.bindMatrix = m.matrixWorld.clone();
            m.bindMatrixInverse = meshWorldInv;
            m.skeleton.boneInverses = m.skeleton.bones.map(() => new THREE.Matrix4());
          }
          probeScene.updateMatrixWorld(true);
          r.render(probeScene, cam);
          res.identitySkeleton = countColor(green);
          // (d) bind-to-current: inverses = inverse(bone.matrixWorld) NOW.
          // GPU then renders the mesh exactly at its RAW (unskinned) place.
          for (const m of skinnedOnly) {
            m.skeleton.boneInverses = m.skeleton.bones.map((b) => b.matrixWorld.clone().invert());
          }
          probeScene.updateMatrixWorld(true);
          r.render(probeScene, cam);
          res.bindToCurrent = countColor(green);
          // (e) rest pose + bind-to-current: the bind-pose blob must be visible.
          for (const [b, rr] of self.arms.rest) { b.position.copy(rr.pos); b.quaternion.copy(rr.quat); }
          probeScene.updateMatrixWorld(true);
          r.render(probeScene, cam);
          res.restBindToCurrent = countColor(green);
          // restore skeleton + pose
          for (const m of skinnedOnly) {
            const s = m.userData._savedBind;
            m.bindMatrix.copy(s.bm);
            m.bindMatrixInverse.copy(s.bmi);
            m.skeleton.boneInverses = s.bi;
            m.material = savedMats.shift();
          }
          for (const [b, rr] of self.arms.rest) { b.position.copy(rr.pos); b.quaternion.copy(rr.quat); }
          // (f) static boxes at the bone worlds (hands/elbows) — in frame?
          const boneBoxes = [];
          for (const side of ['L', 'R']) {
            for (const role of ['shoulder', 'elbow', 'wrist']) {
              const b = self.arms.bones[side][role];
              if (!b) continue;
              const bx = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.05),
                new THREE.MeshBasicMaterial({ color: 0x00ff00 }));
              bx.position.setFromMatrixPosition(b.matrixWorld);
              probeScene.add(bx);
              boneBoxes.push(bx);
            }
          }
          probeScene.updateMatrixWorld(true);
          r.render(probeScene, cam);
          res.boneBoxes = countColor(green);
          for (const bx of boneBoxes) probeScene.remove(bx);
          // (g) real materials: skin-colored pixels anywhere on screen
          r.render(probeScene, cam);
          res.realMaterialSkinPixels = countColor(skin);
          probeScene.updateMatrixWorld(true);
          out.probe = res;
        }
        return out;
      },

      /** Runtime LBS verification: exact linear-blend-skinning evaluation of
       * the arm meshes (same math the GPU does) + bone chain report. */
      armsGripReport: () => {
        const arms = self.arms;
        const out = { chains: {}, meshes: [], dupNames: 0 };
        const names = new Map();
        arms.group.traverse((o) => { if (o.name) names.set(o.name, (names.get(o.name) || 0) + 1); });
        for (const [n, c] of names) if (c > 1) out.dupNames++;
        for (const side of ['L', 'R']) {
          const { shoulder, elbow, wrist } = arms.bones[side];
          const v = (b) => new THREE.Vector3().setFromMatrixPosition(b.matrixWorld);
          const S = v(shoulder), E = v(elbow), W = v(wrist);
          const target = side === 'R' ? arms.targetR.pos : arms.targetL.pos;
          out.chains[side] = {
            l1: arms.lengths[side].l1, l2: arms.lengths[side].l2,
            SE: S.distanceTo(E), EW: E.distanceTo(W), SW: S.distanceTo(W),
            targetDist: W.distanceTo(target),
          };
        }
        const pos = new THREE.Vector3();
        self.vm.scene.traverse((m) => {
          if (!m.isSkinnedMesh) return;
          const p = m.geometry.getAttribute('position');
          const si = m.geometry.getAttribute('skinIndex');
          const sw = m.geometry.getAttribute('skinWeight');
          const box = { min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] };
          const bm = new THREE.Matrix4();
          const acc = new THREE.Vector3();
          for (let i = 0; i < p.count; i++) {
            pos.fromBufferAttribute(p, i).applyMatrix4(m.bindMatrix);
            acc.set(0, 0, 0);
            let wsum = 0;
            for (let k = 0; k < 4; k++) {
              const w = sw.getComponent(i, k);
              if (w < 1e-4) continue;
              const bone = m.skeleton.bones[si.getComponent(i, k)];
              if (!bone) continue;
              bm.copy(bone.matrixWorld).multiply(m.skeleton.boneInverses[si.getComponent(i, k)]);
              acc.add(pos.clone().applyMatrix4(bm).multiplyScalar(w));
              wsum += w;
            }
            if (wsum > 0) acc.multiplyScalar(1 / wsum);
            acc.applyMatrix4(m.bindMatrixInverse).applyMatrix4(m.matrixWorld);
            for (let a = 0; a < 3; a++) {
              box.min[a] = Math.min(box.min[a], acc.getComponent(a));
              box.max[a] = Math.max(box.max[a], acc.getComponent(a));
            }
          }
          const size = new THREE.Vector3(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]);
          out.meshes.push({ name: m.name, verts: p.count, diag: +size.length().toFixed(4), box });
        });
        return out;
      },
    };
  }

  _updateCamera() {
    const aimK = this._aimK ??= 0;
    const targetWorld = this.weapon.isAiming() ? CAMERA.WORLD_FOV_AIM : CAMERA.WORLD_FOV;
    const targetVm = this.weapon.isAiming() ? CAMERA.VM_FOV_AIM : CAMERA.VM_FOV;
    this.camera.fov += (targetWorld - this.camera.fov) * Math.min(1, 10 * this._dt);
    this.camera.updateProjectionMatrix();
    // Animate the REFERENCE fov; the viewmodel derives the real vertical fov
    // from aspect internally (horizontal-FOV-locked projection).
    this.vm.setFov(this.vm.refFov + (targetVm - this.vm.refFov) * Math.min(1, 10 * this._dt));
    this.ui.crosshair.style.opacity = this.weapon.isAiming() ? '0.35' : '1';
  }

  _loop = () => {
    requestAnimationFrame(this._loop);
    const dt = this._dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;

    // fps counter
    this.frames++;
    if (performance.now() - this.fpsT0 > 500) {
      this.fps = Math.round(this.frames * 1000 / (performance.now() - this.fpsT0));
      this.frames = 0; this.fpsT0 = performance.now();
    }

    if (!this.lab) {
      this.player.update(dt, this.input, this.weapon);
      this.world.update(dt, t, this.player.pos);
    }
    this.weapon.update(dt, this.input);

    // --- viewmodel procedural motion ---
    const w = this.weapon;
    const aimTarget = w.isAiming() ? 1 : 0;
    this._aimK = (this._aimK ?? 0) + (aimTarget - (this._aimK ?? 0)) * Math.min(1, 9 * dt);

    const off = gripConfig.vmOffset;
    const hipP = new THREE.Vector3().fromArray(off.hip.pos);
    const hipR = new THREE.Euler(...off.hip.rotDeg.map(THREE.MathUtils.degToRad));
    const aimP = new THREE.Vector3().fromArray(off.aim.pos);
    const aimR = new THREE.Euler(...off.aim.rotDeg.map(THREE.MathUtils.degToRad));
    const k = this._aimK;
    const pos = hipP.lerp(aimP, k);
    const rot = new THREE.Euler(
      THREE.MathUtils.lerp(hipR.x, aimR.x, k),
      THREE.MathUtils.lerp(hipR.y, aimR.y, k),
      THREE.MathUtils.lerp(hipR.z, aimR.z, k));

    // idle sway + breathing
    pos.x += Math.sin(t * 1.15) * 0.0022;
    pos.y += Math.sin(t * 1.55) * 0.0028 - 0.001;
    rot.z += Math.sin(t * 0.9) * 0.0035;

    // walk bob (figure-8, scaled by movement)
    const move = Math.min(this.player.speed2D / PLAYER.SPRINT_SPEED, 1);
    const bobAmt = this.player.grounded ? move : 0;
    pos.x += Math.sin(this.player.bobPhase) * 0.0075 * bobAmt;
    pos.y += Math.abs(Math.cos(this.player.bobPhase)) * 0.006 * bobAmt;
    rot.z += Math.sin(this.player.bobPhase * 0.5) * 0.01 * bobAmt;

    // recoil kick
    const recoil = w.recoilLevel(performance.now() / 1000);
    pos.z += recoil * 0.055;
    rot.x += recoil * 0.07;
    rot.z += (Math.random() - 0.5) * recoil * 0.02;

    // state dips (equip / holster / reload lower the gun)
    // equip: Dip отключён — вместо него играет запечённый VAST_Draw
    if (w.state !== WeaponState.IDLE && !(w.state === WeaponState.EQUIP && this.vmMixer)) {
      const dur = { equip: 0.9, holster: 0.7, reload: 2.4, fire: 1 }[w.state] || 1;
      const dip = Math.sin(Math.min(w.stateTime / dur, 1) * Math.PI);
      pos.y -= dip * 0.14;
      rot.x -= dip * 0.4;
      rot.z += dip * 0.35;
    }

    this.vm.root.position.copy(pos);
    this.vm.root.rotation.copy(rot);

    // Arms root follows the same hip↔aim blend so both hands stay in IK
    // reach in every pose (measured reach optima, see grip.json).
    const aHip = new THREE.Vector3().fromArray(gripConfig.armsOffset);
    if (gripConfig.armsOffsetAim) {
      aHip.lerp(new THREE.Vector3().fromArray(gripConfig.armsOffsetAim), k);
    }
    this.arms.group.position.copy(aHip);

    this.arms.markTargetsDirty();
    this.arms.pose();
    if (this.vmMixer) this.vmMixer.update(dt); // запечённая хореография VAST_Draw
    this.vm.setAspect(innerWidth, innerHeight);
    this._updateCamera();

    // --- render ---
    const r = this.renderer;
    r.autoClear = true;
    if (!this.lab) r.render(this.scene, this.camera);
    else { r.clear(); }
    this.vm.render(r, this.camera);
  };
}

const game = new Game();
game.init().catch((err) => {
  console.error('BOOT ERROR', err);
  window.VAST_BOOT_ERROR = String(err?.stack || err?.message || err);
  const lm = document.getElementById('loadmsg');
  if (lm) lm.textContent = `ошибка загрузки: ${err.message}`;
});

