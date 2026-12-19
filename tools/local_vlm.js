// tools/local_vlm.js — keyless local VLM ("Local Vision" auditor #2).
// Extracted from the verified probe (CI run 50457451148, commit 79bfa1e):
//   gemma-3-4b-it-ONNX q4f16 primary, SmolVLM2-500M q8 fallback.
// Runs on the GitHub Actions runner via transformers.js v4 (WASM ORT) —
// no API key, no paid quota. Sandbox npm needs --ignore-scripts; the runner
// installs normally via npm ci.
//
// transformers.js v4 pitfalls encoded here (do not "simplify"):
//   - pipeline('image-text-to-text') does NOT exist in v4 → use raw
//     AutoModelForImageTextToText;
//   - apply_chat_template must be called with tokenize:false (v4 defaults to
//     true and returns tensors);
//   - the processor takes the STRING chat template + RawImage[] (it tokenizes
//     internally) — passing a tokenizer result breaks with "arr is not iterable".

import fs from 'node:fs';

const CANDIDATES = [
  { id: 'onnx-community/gemma-3-4b-it-ONNX', dtype: 'q4f16' },
  { id: 'HuggingFaceTB/SmolVLM2-500M-Instruct', dtype: 'q8' },
];

function peakRssMB() {
  try {
    const s = fs.readFileSync('/proc/self/status', 'utf8');
    const m = s.match(/VmHWM:\s+(\d+) kB/);
    if (m) return Math.round(Number(m[1]) / 1024);
  } catch { /* non-Linux */ }
  return null;
}

/**
 * Run the local VLM over [reference, ...screenshots] with a JSON-expecting prompt.
 * @param {object} opts
 *   refPath   — path to the reference image (IMG_1563.jpeg)
 *   shotPaths — array of screenshot paths (same images every auditor gets)
 *   system    — optional system prompt
 *   user      — user prompt text (JSON schema + criteria)
 *   maxNewTokens — generation cap (default 700)
 * @returns {{ review: object, model: string, metrics: object, raw: string }}
 */
export async function runLocalVLM({ refPath, shotPaths = [], system, user, maxNewTokens = 700 }) {
  const { AutoModelForImageTextToText, AutoProcessor, AutoTokenizer, RawImage } =
    await import('@huggingface/transformers');
  const t0 = Date.now();
  const images = [await RawImage.read(refPath)];
  for (const p of shotPaths) images.push(await RawImage.read(p));
  let lastErr = null;
  for (const cand of CANDIDATES) {
    try {
      const tLoad0 = Date.now();
      const [model, processor, tokenizer] = await Promise.all([
        AutoModelForImageTextToText.from_pretrained(cand.id, { dtype: cand.dtype }),
        AutoProcessor.from_pretrained(cand.id),
        AutoTokenizer.from_pretrained(cand.id),
      ]);
      const loadMs = Date.now() - tLoad0;
      const content = images.map((img) => ({ type: 'image', image: img }));
      content.push({ type: 'text', text: user });
      const messages = system
        ? [{ role: 'system', content: system }, { role: 'user', content }]
        : [{ role: 'user', content }];
      const prompt = tokenizer.apply_chat_template(messages, {
        add_generation_prompt: true, tokenize: false, // v4 defaults to tokenize:true!
      });
      const inputs = await processor(prompt, images);
      const promptLen = inputs.input_ids.dims[1];
      const tGen0 = Date.now();
      const ids = await model.generate({ ...inputs, max_new_tokens: maxNewTokens, do_sample: false });
      const genMs = Date.now() - tGen0;
      const text = tokenizer.batch_decode(ids.slice(null, [promptLen, null]), { skip_special_tokens: true })[0];
      const start = text.indexOf('{');
      const end = text.lastIndexOf('}');
      if (start < 0 || end <= start) throw new Error(`no JSON in output: ${text.slice(0, 120)}`);
      const review = JSON.parse(text.slice(start, end + 1));
      return {
        review,
        model: cand.id,
        metrics: {
          images: images.length,
          promptTokens: promptLen,
          loadMs, genMs, totalMs: Date.now() - t0,
          peakRssMB: peakRssMB(),
          dtype: cand.dtype,
          engine: '@huggingface/transformers (WASM ORT, CPU)',
        },
        raw: text,
      };
    } catch (err) {
      lastErr = err;
      console.error(`[local-vlm ${cand.id}] failed: ${String(err?.message || err).slice(0, 200)}`);
    }
  }
  throw lastErr ?? new Error('local VLM: no candidates');
}
