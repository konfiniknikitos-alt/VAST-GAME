import * as THREE from 'three';

/** Bright Mediterranean beach: gradient sky, cumulus billboards, calm sea, wet sand. */
export function buildEnvironment(scene, renderer) {
  const group = new THREE.Group();
  group.name = 'environment';
  scene.add(group);

  // ------------------------------------------------------------------ sky
  const skyGeo = new THREE.SphereGeometry(600, 32, 20);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      top: { value: new THREE.Color('#2f7fd6') },
      mid: { value: new THREE.Color('#8fc4ec') },
      bottom: { value: new THREE.Color('#dfeaf2') },
      sunDir: { value: new THREE.Vector3(-0.45, 0.42, -0.78).normalize() },
    },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 top; uniform vec3 mid; uniform vec3 bottom; uniform vec3 sunDir;
      varying vec3 vDir;
      void main() {
        float h = clamp(vDir.y, -1.0, 1.0);
        vec3 c = mix(bottom, mid, smoothstep(-0.05, 0.22, h));
        c = mix(c, top, smoothstep(0.18, 0.85, h));
        float sun = pow(max(dot(normalize(vDir), normalize(sunDir)), 0.0), 220.0);
        float glow = pow(max(dot(normalize(vDir), normalize(sunDir)), 0.0), 6.0);
        c += vec3(1.0, 0.93, 0.78) * sun * 1.6;
        c += vec3(1.0, 0.95, 0.85) * glow * 0.10;
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.frustumCulled = false;
  group.add(sky);

  // ---------------------------------------------------------------- clouds
  const cloudTex = makeCloudTexture();
  const cloudMat = new THREE.MeshBasicMaterial({
    map: cloudTex, transparent: true, depthWrite: false, opacity: 0.95,
    color: 0xffffff, fog: false,
  });
  const clouds = new THREE.Group();
  group.add(clouds);
  const rnd = mulberry(20240612);
  for (let i = 0; i < 22; i++) {
    const angle = rnd() * Math.PI * 2;
    const radius = 300 + rnd() * 120;
    const h = 40 + rnd() * 110;
    const s = 70 + rnd() * 130;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(s, s * 0.42), cloudMat.clone());
    m.material.opacity = 0.55 + rnd() * 0.4;
    m.position.set(Math.cos(angle) * radius, h, Math.sin(angle) * radius);
    m.lookAt(0, h * 0.6, 0);
    clouds.add(m);
  }

  // ------------------------------------------------------------------- sea
  const seaNormal = makeWaterNormalTexture();
  seaNormal.wrapS = seaNormal.wrapT = THREE.RepeatWrapping;
  seaNormal.repeat.set(90, 90);
  const seaMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#12456e'),
    roughness: 0.16,
    metalness: 0.35,
    normalMap: seaNormal,
    normalScale: new THREE.Vector2(0.35, 0.35),
    envMapIntensity: 0.9,
  });
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(2400, 2400, 1, 1), seaMat);
  sea.rotation.x = -Math.PI / 2;
  sea.position.set(0, -0.06, -700);
  group.add(sea);

  // ------------------------------------------------------------- shoreline
  const sandTex = makeSandTexture();
  sandTex.wrapS = sandTex.wrapT = THREE.RepeatWrapping;
  sandTex.repeat.set(24, 24);
  const sandMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#cbb894'),
    roughness: 0.92,
    metalness: 0.0,
    map: sandTex,
    normalMap: sandTex,
    normalScale: new THREE.Vector2(0.35, 0.35),
    envMapIntensity: 0.45,
  });
  const sand = new THREE.Mesh(new THREE.PlaneGeometry(220, 220, 1, 1), sandMat);
  sand.rotation.x = -Math.PI / 2;
  sand.position.set(0, -1.58, -60);
  group.add(sand);

  // wet strip right at the water line
  const wetMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#9d8a6b'), roughness: 0.42, metalness: 0.05,
    transparent: true, opacity: 0.9, envMapIntensity: 0.8,
  });
  const wet = new THREE.Mesh(new THREE.PlaneGeometry(220, 9), wetMat);
  wet.rotation.x = -Math.PI / 2;
  wet.position.set(0, -1.565, -11);
  group.add(wet);

  // distant port silhouettes on the left horizon (as in the reference)
  const portMat = new THREE.MeshStandardMaterial({ color: 0x39404a, roughness: 0.9 });
  const craneMat = new THREE.MeshStandardMaterial({ color: 0x2b3138, roughness: 0.85 });
  const port = new THREE.Group();
  port.position.set(-260, -1.5, -420);
  group.add(port);
  const blocks = [
    [-30, 8, 18, 26], [10, 6, 14, 18], [46, 10, 20, 30], [-70, 5, 12, 16],
  ];
  for (const [x, h, w, d] of blocks) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), portMat);
    b.position.set(x, h / 2, 0);
    port.add(b);
  }
  for (const [x, h] of [[-10, 34], [30, 26]]) {
    const mast = new THREE.Mesh(new THREE.BoxGeometry(1.2, h, 1.2), craneMat);
    mast.position.set(x, h / 2, -6);
    port.add(mast);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(26, 1.6, 1.6), craneMat);
    arm.position.set(x + 10, h - 3, -6);
    arm.rotation.z = -0.16;
    port.add(arm);
  }

  // ----------------------------------------------------------------- lights
  const hemi = new THREE.HemisphereLight(0xa8cdf5, 0xd8c9a6, 1.15);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff2dc, 2.5);
  sun.position.set(-14, 16, -22);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0xbfd8ff, 0.55);
  fill.position.set(9, 5, 8);
  scene.add(fill);

  // ------------------------------------------------------ environment map
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envEquirect = makeSkyEquirect();
  envEquirect.mapping = THREE.EquirectangularReflectionMapping;
  const envRT = pmrem.fromEquirectangular(envEquirect);
  scene.environment = envRT.texture;
  if ('environmentIntensity' in scene) scene.environmentIntensity = 0.85;
  envEquirect.dispose();
  pmrem.dispose();

  return {
    group,
    sea,
    update(t) {
      seaNormal.offset.set(t * 0.004, t * 0.0025);
      // keep the sky centred on the camera so it never clips
      clouds.rotation.y = t * 0.0016;
    },
  };
}

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCloudTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.clearRect(0, 0, size, size);
  const rnd = mulberry(7);
  for (let i = 0; i < 26; i++) {
    const x = size * (0.2 + rnd() * 0.6);
    const y = size * (0.45 + rnd() * 0.3);
    const r = size * (0.07 + rnd() * 0.16);
    const grad = g.createRadialGradient(x, y - r * 0.2, r * 0.1, x, y, r);
    grad.addColorStop(0, 'rgba(255,255,255,0.95)');
    grad.addColorStop(0.55, 'rgba(250,252,255,0.55)');
    grad.addColorStop(1, 'rgba(240,246,255,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeWaterNormalTexture() {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = '#8080ff';
  g.fillRect(0, 0, size, size);
  const rnd = mulberry(99);
  for (let i = 0; i < 900; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const w = 6 + rnd() * 26;
    const h = 1.2 + rnd() * 2.4;
    const a = 0.05 + rnd() * 0.16;
    const gx = 128 + (rnd() - 0.5) * 90;
    const gy = 128 + (rnd() - 0.5) * 90;
    g.fillStyle = `rgba(${gx | 0},${gy | 0},255,${a})`;
    g.beginPath();
    g.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

function makeSandTexture() {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = '#c9b593';
  g.fillRect(0, 0, size, size);
  const rnd = mulberry(1234);
  for (let i = 0; i < 24000; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const r = rnd() * 1.6;
    const v = 150 + rnd() * 90;
    g.fillStyle = `rgba(${v | 0},${(v * 0.93) | 0},${(v * 0.8) | 0},0.5)`;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  // faint ripple lines
  g.globalAlpha = 0.12;
  g.strokeStyle = '#ffffff';
  for (let i = 0; i < 26; i++) {
    g.beginPath();
    const y = i * 20 + rnd() * 10;
    g.moveTo(0, y);
    for (let x = 0; x <= size; x += 16) g.lineTo(x, y + Math.sin(x * 0.03 + i) * 3);
    g.stroke();
  }
  g.globalAlpha = 1;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeSkyEquirect() {
  const w = 512, h = 256;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#1e6cc4');
  grad.addColorStop(0.42, '#69a9e0');
  grad.addColorStop(0.5, '#cfe0ee');
  grad.addColorStop(0.56, '#b8a888');
  grad.addColorStop(1, '#6b5b45');
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  const sun = g.createRadialGradient(w * 0.3, h * 0.3, 4, w * 0.3, h * 0.3, 60);
  sun.addColorStop(0, 'rgba(255,250,235,1)');
  sun.addColorStop(1, 'rgba(255,250,235,0)');
  g.fillStyle = sun;
  g.fillRect(0, 0, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.mapping = THREE.EquirectangularReflectionMapping;
  return t;
}
