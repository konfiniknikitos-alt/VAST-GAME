#!/usr/bin/env node
/**
 * VAST local VLM probe — free, keyless vision analysis on the CI runner.
 *
 * Runs a small vision-language model (transformers.js raw API, CPU WASM) with
 * the reference IMG_1563.jpeg + the current vm.png screenshot, asks for a
 * structured grip/composition review, and writes a JSON report into
 * provider-tests/ (published to the branch by the workflow).
 *
 * No API keys, no external services — model weights come from the HF hub.
 */
import fs from 'node:fs';
import path from 'node:path';

const REF = 'IMG_1563.jpeg';
const SHOT = 'screenshots/vm.png';
const OUT_DIR = 'provider-tests';

const CANDIDATES = [
  { id: 'HuggingFaceTB/SmolVLM2-500M-Instruct', dtype: 'q4f16' },
  { id: 'HuggingFaceTB/SmolVLM2-500M-Instruct', dtype: 'q8' },
  { id: 'onnx-community/gemma-3-4b-it-ONNX', dtype: 'q4f16' },
];

const PROMPT = `Ты — визуальный контролёр качества игры VAST (FPS от первого лица). Изображение 1 — эталонный кадр Rust (IMG_1563): АК в правом нижнем секторе, правая рука на рукоятке, левая на цевье. Изображение 2 — текущий скриншот VAST (arms lab).
Сравни их и ответь ТОЛЬКО валидным JSON без markdown:
{"weaponSector":"правый нижний? да/нет","handsVisible":"да/нет","handsTouchWeapon":"да/нет","fingersReadable":"да/нет","barrelDirection":"описание кратко","proportions":"масштаб рук/оружия норм или нет","artifacts":["перечень видимых артефактов"],"issues":[{"title":"...","severity":"critical|high|medium|low","fix":"конкретное исправление"}],"score":0-100}`;

for (const f of [REF, SHOT]) {
  if (!fs.existsSync(f)) { console.error(`missing image: ${f}`); process.exit(2); }
}
fs.mkdirSync(OUT_DIR, { recursive: true });

const {
  AutoModelForImageTextToText, AutoProcessor, AutoTokenizer, RawImage,
} = await import('@huggingface/transformers');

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
    const [model, processor, tokenizer] = await Promise.all([
      AutoModelForImageTextToText.from_pretrained(cand.id, {
        dtype: cand.dtype,
        progress_callback: (p) => {
          if (p.status === 'progress' && Math.round(p.progress) % 25 === 0) console.log(`  load ${p.file}: ${Math.round(p.progress)}%`);
        },
      }),
      AutoProcessor.from_pretrained(cand.id),
      AutoTokenizer.from_pretrained(cand.id),
    ]);
    entry.loadMs = Date.now() - tLoad;
    console.log(`model loaded in ${(entry.loadMs / 1000).toFixed(1)}s`);

    const tGen = Date.now();
    // NOTE: both Idefics3(SmolVLM) and Gemma3 processors tokenize internally —
    // they expect the RAW chat-template string (with <image> placeholders).
    const prompt = tokenizer.apply_chat_template(messages, { add_generation_prompt: true, tokenize: false });
    const inputs = await processor(prompt, [ref, shot]);
    const promptLen = inputs.input_ids.dims[1];
    const ids = await model.generate({ ...inputs, max_new_tokens: 350, do_sample: false });
    entry.output = tokenizer.batch_decode(ids.slice(null, [promptLen, null]), { skip_special_tokens: true })[0];
    entry.genMs = Date.now() - tGen;
    console.log(`inference ${(entry.genMs / 1000).toFixed(1)}s:\n${entry.output}`);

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
console.log(`\nreport: ${outPath} (success=${report.success}, total ${((report.totalMs || 0) / 1000).toFixed(0)}s)`);
process.exit(report.success ? 0 : 1);
