/**
 * Lightweight inspector panel (no dependencies) bound to the pose object by path.
 */
export function createPanel({ mount, pose, onChange, actions = [] }) {
  const root = document.createElement('div');
  root.className = 'panel';
  mount.appendChild(root);

  const header = document.createElement('div');
  header.className = 'panel-head';
  header.innerHTML = '<span>AK · POSE STUDIO</span><button class="collapse" title="Свернуть">–</button>';
  root.appendChild(header);
  const body = document.createElement('div');
  body.className = 'panel-body';
  root.appendChild(body);

  header.querySelector('.collapse').addEventListener('click', () => {
    root.classList.toggle('collapsed');
    header.querySelector('.collapse').textContent = root.classList.contains('collapsed') ? '+' : '–';
  });

  const get = (path) => path.split('.').reduce((o, k) => o?.[k], pose);
  const set = (path, v) => {
    const parts = path.split('.');
    const leaf = parts.pop();
    const obj = parts.reduce((o, k) => o[k], pose);
    obj[leaf] = v;
  };

  const syncers = [];

  function slider(group, { label, path, min, max, step, fmt = (v) => v.toFixed(2) }) {
    const row = document.createElement('label');
    row.className = 'row';
    const name = document.createElement('span');
    name.className = 'rlabel';
    name.textContent = label;
    const val = document.createElement('span');
    val.className = 'rval';
    const input = document.createElement('input');
    input.type = 'range';
    input.min = min; input.max = max; input.step = step;
    input.value = get(path);
    val.textContent = fmt(+input.value);
    input.addEventListener('input', () => {
      const v = +input.value;
      set(path, v);
      val.textContent = fmt(v);
      onChange(path);
    });
    row.append(name, val);
    const wrap = document.createElement('div');
    wrap.className = 'slider-wrap';
    wrap.appendChild(input);
    group.append(row, wrap);
    syncers.push(() => {
      input.value = get(path);
      val.textContent = fmt(+input.value);
    });
    return input;
  }

  function vec3(group, label, base, { min, max, step }) {
    const row = document.createElement('div');
    row.className = 'vec3';
    const t = document.createElement('div');
    t.className = 'veclabel';
    t.textContent = label;
    row.appendChild(t);
    ['X', 'Y', 'Z'].forEach((axis, i) => {
      const cell = document.createElement('div');
      cell.className = 'vec-cell';
      const tag = document.createElement('span');
      tag.textContent = axis;
      const input = document.createElement('input');
      input.type = 'number';
      input.step = step;
      input.min = min; input.max = max;
      input.value = (+get(`${base}.${i}`)).toFixed(3);
      input.addEventListener('input', () => {
        set(`${base}.${i}`, +input.value);
        onChange(`${base}.${i}`);
      });
      cell.append(tag, input);
      row.appendChild(cell);
      syncers.push(() => { input.value = (+get(`${base}.${i}`)).toFixed(3); });
    });
    group.appendChild(row);
  }

  function toggle(group, { label, path }) {
    const row = document.createElement('label');
    row.className = 'row toggle';
    row.innerHTML = `<span class="rlabel">${label}</span>`;
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = !!get(path);
    input.addEventListener('change', () => { set(path, input.checked); onChange(path); });
    row.appendChild(input);
    group.appendChild(row);
    syncers.push(() => { input.checked = !!get(path); });
  }

  function select(group, { label, path, options }) {
    const row = document.createElement('label');
    row.className = 'row';
    row.innerHTML = `<span class="rlabel">${label}</span>`;
    const sel = document.createElement('select');
    options.forEach(([v, t]) => {
      const o = document.createElement('option');
      o.value = v; o.textContent = t;
      sel.appendChild(o);
    });
    sel.value = get(path);
    sel.addEventListener('change', () => { set(path, sel.value); onChange(path); });
    row.appendChild(sel);
    group.appendChild(row);
    syncers.push(() => { sel.value = get(path); });
  }

  function section(title, open = false) {
    const sec = document.createElement('section');
    sec.className = 'section' + (open ? ' open' : '');
    const h = document.createElement('button');
    h.className = 'sec-head';
    h.innerHTML = `<span>${title}</span><i>▾</i>`;
    h.addEventListener('click', () => sec.classList.toggle('open'));
    const inner = document.createElement('div');
    inner.className = 'sec-body';
    sec.append(h, inner);
    body.appendChild(sec);
    return inner;
  }

  // ------------------------------------------------------------------ schema
  const cam = section('Камера', true);
  slider(cam, { label: 'FOV', path: 'camera.fov', min: 40, max: 110, step: 0.5, fmt: (v) => v.toFixed(0) });
  slider(cam, { label: 'Наклон (вниз)', path: 'camera.pitch', min: -30, max: 15, step: 0.5 });
  slider(cam, { label: 'Экспозиция', path: 'camera.exposure', min: 0.4, max: 2.2, step: 0.02 });

  const gun = section('Оружие', true);
  vec3(gun, 'Позиция', 'gun.pos', { min: -2, max: 2, step: 0.005 });
  vec3(gun, 'Поворот', 'gun.rot', { min: -180, max: 180, step: 0.5 });
  slider(gun, { label: 'Масштаб', path: 'gun.scale', min: 0.6, max: 1.8, step: 0.01 });

  const right = section('Правая рука (пистолетная рукоять)', true);
  select(right, { label: 'Фиксация', path: 'right.lock', options: [['knuckle', 'по кулаку'], ['palm', 'по ладони']] });
  slider(right, { label: 'Смещение от рукояти', path: 'right.depth', min: -0.02, max: 0.05, step: 0.001, fmt: (v) => (v * 1000).toFixed(0) + ' мм' });
  slider(right, { label: 'Сгиб пальцев', path: 'right.curl', min: 0, max: 1.2, step: 0.01 });
  slider(right, { label: 'Большой палец', path: 'right.thumb', min: 0, max: 1.5, step: 0.01 });
  vec3(right, 'Сдвиг', 'right.pos', { min: -0.1, max: 0.1, step: 0.002 });
  vec3(right, 'Доворот', 'right.rot', { min: -90, max: 90, step: 0.5 });
  vec3(right, 'Локоть (pole)', 'poles.R', { min: -2, max: 2, step: 0.02 });

  const left = section('Левая рука (цевьё)', true);
  toggle(left, { label: 'Показывать левую руку', path: 'showLeftArm' });
  select(left, { label: 'Фиксация', path: 'left.lock', options: [['knuckle', 'по кулаку'], ['palm', 'по ладони']] });
  slider(left, { label: 'Смещение от цевья', path: 'left.depth', min: -0.02, max: 0.05, step: 0.001, fmt: (v) => (v * 1000).toFixed(0) + ' мм' });
  slider(left, { label: 'Сгиб пальцев', path: 'left.curl', min: 0, max: 1.2, step: 0.01 });
  slider(left, { label: 'Большой палец', path: 'left.thumb', min: 0, max: 1.5, step: 0.01 });
  vec3(left, 'Сдвиг', 'left.pos', { min: -0.1, max: 0.1, step: 0.002 });
  vec3(left, 'Доворот', 'left.rot', { min: -90, max: 90, step: 0.5 });
  vec3(left, 'Локоть (pole)', 'poles.L', { min: -2, max: 2, step: 0.02 });

  const arms = section('Плечи / риг');
  vec3(arms, 'Позиция', 'arms.pos', { min: -3, max: 3, step: 0.005 });
  vec3(arms, 'Поворот', 'arms.rot', { min: -90, max: 90, step: 0.5 });
  slider(arms, { label: 'Масштаб', path: 'arms.scale', min: 0.6, max: 1.6, step: 0.01 });

  const fingers = section('Пальцы (множители)');
  for (const side of ['R', 'L']) {
    const t = document.createElement('div');
    t.className = 'veclabel';
    t.textContent = side === 'R' ? 'правая' : 'левая';
    fingers.appendChild(t);
    for (let f = 1; f <= 5; f++) {
      slider(fingers, { label: `палец ${f}`, path: `fingers.${side}.${f}`, min: 0, max: 1.8, step: 0.02 });
    }
  }

  const anchors = section('Точки хвата (для своего GLB)');
  for (const [label, key] of [['рукоять', 'gripR'], ['цевьё', 'gripL']]) {
    const t = document.createElement('div');
    t.className = 'veclabel';
    t.textContent = label;
    anchors.appendChild(t);
    vec3(anchors, 'Позиция', `anchorOffsets.${key}.pos`, { min: -1, max: 1, step: 0.002 });
    vec3(anchors, 'Поворот', `anchorOffsets.${key}.rot`, { min: -180, max: 180, step: 1 });
  }

  const view = section('Вид и сравнение');
  slider(view, { label: 'Референс, прозрачность', path: 'view.referenceOpacity', min: 0, max: 1, step: 0.01 });
  toggle(view, { label: '16:9 кадр', path: 'view.frame169' });
  toggle(view, { label: 'Сетка', path: 'view.grid' });
  toggle(view, { label: 'Окружение', path: 'view.environment' });

  // ---------------------------------------------------------------- actions
  const actionsBar = document.createElement('div');
  actionsBar.className = 'actions';
  for (const a of actions) {
    const b = document.createElement('button');
    b.textContent = a.label;
    b.className = a.primary ? 'primary' : '';
    b.addEventListener('click', a.run);
    actionsBar.appendChild(b);
  }
  body.appendChild(actionsBar);

  const fileRow = document.createElement('div');
  fileRow.className = 'hint';
  fileRow.innerHTML = 'Перетащите свой <b>.glb</b> в окно, чтобы заменить оружие.';
  body.appendChild(fileRow);

  return {
    root,
    sync() { syncers.forEach((f) => f()); },
    toggle(force) {
      if (force === false) root.style.display = 'none';
      else if (force === true) root.style.display = '';
      else root.style.display = root.style.display === 'none' ? '' : 'none';
    },
  };
}
