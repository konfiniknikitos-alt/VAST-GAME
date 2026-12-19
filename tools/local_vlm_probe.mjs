#!/usr/bin/env node
/**
 * VAST local VLM probe — free, keyless vision analysis on the CI runner.
 *
 * Runs a small vision-language model (transformers.js, CPU WASM) with the
 * reference IMG_1563.jpeg + the current vm.png screenshot, asks for a
 * structured grip/composition review, and writes a JSON report into
 * provider-tests/ (published to the branch by the workflow).
 *
 * Candidate models are tried in order; each attempt's status is recorded.
 * No API keys, no external services — model weights come from the HF hub
 * (runners have full internet access).
 */
import fs from 'node:fs';
import path from 'node:path';

const REF = 'IMG_1563.jpeg';
const SHOT = 'screenshots/vm.png';
const OUT_DIR = 'provider-tests';

const CANDIDATES = [
  { id: 'HuggingFaceTB/SmolVLM2-500M-Instruct', dtype: 'q4f16' },
  { id: 'HuggingFaceTB/SmolVLM2-500M-Instruct', dtype: 'q8' },
  { id: 'onnx-community/gemma-3-1b-it-ONNX', dtype: 'q4f16' },
];

const PROMPT = `Ты — визуальный контролёр качества игры VAST (FPS от первого лица). Изображение 1 — эталонный кадр Rust (IMG_1563): АК в правом нижнем секторе, правая рука на рукоятке, левая на цевье. Изображение 2 — текущий скриншот VAST (arms lab).
Сравни их и ответь ТОЛЬКО валидным JSON без markdown:
{"weaponSector":"правый нижний? да/нет","handsVisible":"да/нет","handsTouchWeapon":"да/нет","fingersReadable":"да/нет","barrelDirection":"описание кратко","proportions":"масштаб рук/оружия норм или нет","artifacts":["перечень видимых артефактов"],"issues":[{"title":"...","severity":"critical|high|medium|low","fix":"конкретное исправление"}],"score":0-100}`;

for (const f of [REF, SHOT]) {
  if (!fs.existsSync(f)) { console.error(`missing image: ${f}`); process.exit(2); }
}
fs.mkdirSync(OUT_DIR, { recursive: true });

const { pipeline, RawImage } = await import('@huggingface/transformers');

const ref = await RawImage.read(REF);
const shot = await RawImage.read(SHOT);
console.log(`images: ref=${ref.width}x${ref.height} shot=${shot.width}x${shot.height}`);

const messages = [{
  role: 'user',
  content: [
    { type: 'image', image: ref },
    { type: 'image', image: shot },
    { type: 'text', text: PROMPT },
  ],
}];

const report = { started: new Date().toISOString(), candidates: [], success: false };
const t0 = Date.now();

for (const cand of CANDIDATES) {
  const entry = { model: cand.id, dtype: cand.dtype };
  console.log(`\n=== trying ${cand.id} (${cand.dtype}) ===`);
  try {
    const tLoad = Date.now();
    const vlm = await pipeline('image-text-to-text', cand.id, {
      dtype: cand.dtype,
      progress_callback: (p) => {
        if (p.status === 'progress' && p.loaded % 25 === 0) console.log(`  load ${p.file}: ${Math.round(p.progress)}%`);
      },
    });
    entry.loadMs = Date.now() - tLoad;
    console.log(`model loaded in ${(entry.loadMs / 1000).toFixed(1)}s`);

    const tGen = Date.now();
    const out = await vlm(messages, { max_new_tokens: 350, do_sample: false });
    entry.genMs = Date.now() - tGen;
    entry.output = out?.[0]?.generated_text?.at(-1)?.content
      ?? out?.[0]?.generated_text
      ?? String(out).slice(0, 2000);
    console.log(`inference ${((entry.genMs) / 1000).toFixed(1)}s:\n${entry.output}`);

    // extract JSON if present
    const start = entry.output.indexOf('{');
    const end = entry.output.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try { entry.parsed = JSON.parse(entry.output.slice(start, end + 1)); entry.validJson = true; }
      catch { entry.validJson = false; }
    }
    entry.ok = true;
    report.candidates.push(entry);
    report.success = true;
    report.model = cand.id;
    report.totalMs = Date.now() - t0;
    break;
  } catch (err) {
    entry.error = String(err?.message || err).slice(0, 500);
    console.error(`FAILED: ${entry.error}`);
    report.candidates.push(entry);
  }
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outPath = path.join(OUT_DIR, `local-vlm-${stamp}.json`);
fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log(`\nreport: ${outPath} (success=${report.success}, total ${(report.totalMs / 1000 || 0).toFixed(0)}s)`);
process.exit(report.success ? 0 : 1);
