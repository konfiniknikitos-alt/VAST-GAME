#!/usr/bin/env node
// Склейка GLB из частей, нарезанных редактором BlendeOS (кнопка
// "✂️ Разрезать GLB на 2 файла"). Части — сырые байты исходного файла:
//   <имя>.part1of2.glb = байты 0..X, <имя>.part2of2.glb = байты X..конец
// Поддержан и старый текстовый формат (VASTGLBPART ... + base64).
// Проверки: полнота нумерации, magic="glTF", длина из заголовка GLB.
// Использование:
//   node tools/merge_glb_parts.mjs <dir|files...> -o out.glb
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const oi = args.indexOf('-o');
if (oi === -1 || !args[oi + 1]) {
  console.error('Использование: node tools/merge_glb_parts.mjs <dir|files...> -o out.glb');
  process.exit(1);
}
const outPath = args[oi + 1];
const inputs = args.filter((a, i) => i !== oi && i !== oi + 1);

const files = [];
for (const p of inputs) {
  const st = fs.statSync(p);
  if (st.isDirectory()) {
    for (const f of fs.readdirSync(p)) if (/\.part\d+of\d+\.(glb|txt)$/i.test(f)) files.push(path.join(p, f));
  } else files.push(p);
}
if (!files.length) { console.error('Части не найдены (*.part*NofM.glb|txt)'); process.exit(1); }

const parts = [];
for (const f of files) {
  const base = path.basename(f);
  const m = base.match(/\.part(\d+)of(\d+)\./i);
  if (!m) { console.error(`${base}: нет номера части в имени`); process.exit(1); }
  const raw = fs.readFileSync(f);
  if (raw.slice(0, 11).toString('ascii') === 'VASTGLBPART') {
    // старый текстовый формат
    const nl = raw.indexOf('\n');
    const head = raw.slice(0, nl).toString('utf8');
    const hm = head.match(/^VASTGLBPART (\d+)\/(\d+) (.+?) (\d+)$/);
    if (!hm) { console.error(`${base}: битый заголовок VASTGLBPART`); process.exit(1); }
    parts.push({ i: +hm[1], n: +hm[2], buf: Buffer.from(raw.slice(nl + 1).toString('utf8').replace(/\s+/g, ''), 'base64'), f: base });
  } else {
    parts.push({ i: +m[1], n: +m[2], buf: raw, f: base });
  }
}
const nTotal = parts[0].n;
if (parts.some(p => p.n !== nTotal)) { console.error('Несовпадение общего числа частей между файлами'); process.exit(1); }
parts.sort((a, b) => a.i - b.i);
if (parts.length !== nTotal) {
  console.error(`Не все части: есть ${parts.length} из ${nTotal}. Отсутствуют: ${
    Array.from({ length: nTotal }, (_, k) => k + 1).filter(k => !parts.some(p => p.i === k)).join(', ')}`);
  process.exit(1);
}
for (let k = 0; k < nTotal; k++) if (parts[k].i !== k + 1) { console.error('Дубликат/пропуск в нумерации'); process.exit(1); }

const full = Buffer.concat(parts.map(p => p.buf));
if (full.slice(0, 4).toString('ascii') !== 'glTF') {
  console.error(`magic="${full.slice(0, 4).toString('ascii')}" — НЕ glTF, передача повреждена`);
  process.exit(2);
}
const version = full.readUInt32LE(4);
const declared = full.readUInt32LE(8);
if (full.length !== declared) {
  console.error(`Длина не сошлась: файл ${full.length} байт, заголовок GLB обещает ${declared}`);
  process.exit(2);
}
fs.writeFileSync(outPath, full);
console.log(`OK: ${outPath} = ${full.length} байт, glTF v${version}, частей ${nTotal} → валидный GLB`);
