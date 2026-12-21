#!/usr/bin/env node
// Склейка GLB из текстовых частей, нарезанных редактором BlendeOS (кнопка
// "✂️ Разрезать файл на части"). Формат части:
//   VASTGLBPART <i>/<n> <имя_файла> <полный_размер>\n<base64...>
// Части — чистый ASCII (base64), безопасно передаются как текстовые файлы.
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

// собрать список файлов-частей
const files = [];
for (const p of inputs) {
  const st = fs.statSync(p);
  if (st.isDirectory()) {
    for (const f of fs.readdirSync(p)) if (/\.part\d+of\d+\.txt$/i.test(f)) files.push(path.join(p, f));
  } else files.push(p);
}
if (!files.length) { console.error('Части не найдены (*.part*NofM.txt)'); process.exit(1); }

// распарсить заголовки
const parts = [];
let nTotal = null, origName = null, origSize = null;
for (const f of files) {
  const raw = fs.readFileSync(f, 'utf8');
  const nl = raw.indexOf('\n');
  const head = nl === -1 ? raw : raw.slice(0, nl);
  const m = head.match(/^VASTGLBPART (\d+)\/(\d+) (.+?) (\d+)$/);
  if (!m) { console.error(`${f}: нет заголовка VASTGLBPART — не та файла?`); process.exit(1); }
  const i = +m[1], n = +m[2];
  if (nTotal === null) { nTotal = n; origName = m[3]; origSize = +m[4]; }
  else if (n !== nTotal) { console.error(`${f}: несовпадение n (${n} != ${nTotal})`); process.exit(1); }
  else if (m[3] !== origName || +m[4] !== origSize) { console.error(`${f}: имя/размер не совпали с другими частями`); process.exit(1); }
  const b64 = (nl === -1 ? '' : raw.slice(nl + 1)).replace(/\s+/g, '');
  parts.push({ i, f, buf: Buffer.from(b64, 'base64') });
}
parts.sort((a, b) => a.i - b.i);
if (parts.length !== nTotal) {
  console.error(`Не все части: есть ${parts.length} из ${nTotal}. Отсутствуют: ${
    Array.from({ length: nTotal }, (_, k) => k + 1).filter(k => !parts.some(p => p.i === k)).join(', ')}`);
  process.exit(1);
}
for (let k = 0; k < nTotal; k++) if (parts[k].i !== k + 1) { console.error('Дубликат/пропуск в нумерации'); process.exit(1); }

const full = Buffer.concat(parts.map(p => p.buf));
if (full.length !== origSize) {
  console.error(`Размер не сошёлся: ${full.length} != ${origSize} — передача повреждена`);
  process.exit(1);
}
fs.writeFileSync(outPath, full);
const magic = full.slice(0, 4).toString('ascii');
console.log(`OK: ${outPath} = ${full.length} байт (${origName}); magic="${magic}" ${magic === 'glTF' ? '→ валидный GLB' : '→ ОШИБКА: не glTF!'}`);
if (magic !== 'glTF') process.exit(2);
