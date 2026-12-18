#!/usr/bin/env node
/**
 * VAST provider probe — verifies an OpenAI-compatible vision provider:
 *   1) GET  /v1/models            → exact model IDs (never guessed)
 *   2) POST text round-trip
 *   3) POST single image (PNG)
 *   4) POST single image (JPEG)
 *   5) POST two images in one request
 *
 * Providers: --provider tyler|openai (default: tyler)
 * Model override: env TYLER_TOKENS_MODEL / OPENAI_MODEL (exact ID, no guessing).
 * Test images: --png/--jpeg file paths; fallback = embedded constants.
 * Keys from env: TYLER_TOKENS_API_KEY / OPENAI_API_KEY. Never printed.
 *
 * Exit codes: 0 all passed, 1 some failed, 2 config error.
 */
import fs from 'node:fs';

const args = process.argv.slice(2);
const getArg = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : def;
};

const PROVIDER = getArg('provider', 'tyler');
const OUT = getArg('out');
const PNG_PATH = getArg('png');
const JPEG_PATH = getArg('jpeg');

const CONFIG = {
  tyler: {
    label: 'TylerTokens',
    base: (process.env.TYLER_TOKENS_BASE_URL || 'https://tyler-tokens.life/v1').replace(/\/$/, ''),
    key: process.env.TYLER_TOKENS_API_KEY,
    keyEnv: 'TYLER_TOKENS_API_KEY',
    modelEnv: 'TYLER_TOKENS_MODEL',
    familyHint: /astra/i,
  },
  openai: {
    label: 'OpenAI',
    base: (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, ''),
    key: process.env.OPENAI_API_KEY,
    keyEnv: 'OPENAI_API_KEY',
    modelEnv: 'OPENAI_MODEL',
    familyHint: null,
  },
};

const cfg = CONFIG[PROVIDER];
if (!cfg) {
  console.error(`Unknown provider: ${PROVIDER}`);
  process.exit(2);
}

const result = {
  provider: PROVIDER, label: cfg.label, base: cfg.base,
  keyPresent: !!cfg.key, timestamp: new Date().toISOString(),
  modelId: null, steps: {}, ok: false,
};

// 8x8 red PNG (embedded fallback; PNG_PATH takes priority).
const RED_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAFklEQVR4nGP8z8Dwn4GBgYGRgQEAFpcD+PTGS1AAAAAASUVORK5CYII=';
// 1x1 white JPEG (embedded fallback).
const JPEG_B64 =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=';

function imgDataUrl(file, fallbackB64, mime) {
  if (file && fs.existsSync(file)) {
    return `data:${mime};base64,` + fs.readFileSync(file).toString('base64');
  }
  return `data:${mime};base64,${fallbackB64}`;
}
const PNG_URL = () => imgDataUrl(PNG_PATH, RED_PNG_B64, 'image/png');
const JPEG_URL = () => imgDataUrl(JPEG_PATH, JPEG_B64, 'image/jpeg');

function authHeaders(extra = {}) {
  const h = { 'Content-Type': 'application/json', ...extra };
  if (cfg.key) h.Authorization = `Bearer ${cfg.key}`;
  return h;
}

async function jsonOrText(res) {
  const text = await res.text();
  try { return JSON.parse(text); } catch { return { _raw: text.slice(0, 400) }; }
}

/** Extract required-token balance from a gateway error message. */
function extractRequiredTokens(errText) {
  const m = String(errText).match(/нужно\s*~?\s*([\d\s\u00A0\u202F.,]+)\s*токен/i);
  if (!m) return null;
  const digits = m[1].replace(/[^\d]/g, '');
  return digits ? parseInt(digits, 10) : null;
}

// --- Step 1: models list → exact IDs ---
let modelId = process.env[cfg.modelEnv] || null;
try {
  const res = await fetch(`${cfg.base}/models`, { headers: authHeaders() });
  const data = await jsonOrText(res);
  const ids = (data.data || []).map((m) => m.id).sort();
  result.steps.models = { status: res.status, count: ids.length, ids };
  console.log(`[models] HTTP ${res.status}, ${ids.length} models`);
  if (!modelId && res.ok && ids.length) {
    const matched = cfg.familyHint ? ids.filter((i) => cfg.familyHint.test(i)) : [];
    if (matched.length) {
      modelId = matched[0];
      console.log(`[models] selected exact ID: "${modelId}"`);
    } else {
      console.error(`[models] no model matches ${cfg.familyHint} — set ${cfg.modelEnv}.`);
    }
  }
} catch (err) {
  result.steps.models = { error: err.message };
  console.error('[models] FAILED:', err.message);
}
result.modelId = modelId || null;
if (!modelId) {
  console.error('Cannot continue without a model ID.');
  if (OUT) fs.writeFileSync(OUT, JSON.stringify(result, null, 2));
  process.exit(2);
}

async function chat(content, maxTokens = 16) {
  const res = await fetch(`${cfg.base}/chat/completions`, {
    method: 'POST', headers: authHeaders(),
    body: JSON.stringify({
      model: modelId,
      messages: [{ role: 'user', content }],
      max_tokens: maxTokens,
      temperature: 0,
    }),
  });
  const data = await jsonOrText(res);
  const errText = res.ok ? '' : (data._raw || JSON.stringify(data));
  return {
    status: res.status,
    answer: data.choices?.[0]?.message?.content
      ? String(data.choices[0].message.content).trim().slice(0, 120)
      : null,
    rawError: res.ok ? undefined : errText.slice(0, 1200),
    requiredTokens: res.ok ? null : extractRequiredTokens(errText),
  };
}

// --- Step 2: text ---
try {
  const t0 = Date.now();
  result.steps.text = { latencyMs: Date.now() - t0, ...(await chat('Ответь ровно одним словом: ГОТОВО')) };
  console.log(`[text] HTTP ${result.steps.text.status}: "${result.steps.text.answer ?? ''}"`);
} catch (err) { result.steps.text = { error: err.message }; console.error('[text] FAILED:', err.message); }

// --- Step 3: single PNG ---
try {
  const t0 = Date.now();
  result.steps.png = {
    latencyMs: Date.now() - t0, format: 'png', images: 1,
    ...(await chat([
      { type: 'text', text: 'Какого цвета этот квадрат? Одним словом.' },
      { type: 'image_url', image_url: { url: PNG_URL() } },
    ])),
  };
  console.log(`[png] HTTP ${result.steps.png.status}: "${result.steps.png.answer ?? ''}" reqTokens=${result.steps.png.requiredTokens}`);
} catch (err) { result.steps.png = { error: err.message }; console.error('[png] FAILED:', err.message); }

// --- Step 4: single JPEG ---
try {
  const t0 = Date.now();
  result.steps.jpeg = {
    latencyMs: Date.now() - t0, format: 'jpeg', images: 1,
    ...(await chat([
      { type: 'text', text: 'Какого цвета этот квадрат? Одним словом.' },
      { type: 'image_url', image_url: { url: JPEG_URL() } },
    ])),
  };
  console.log(`[jpeg] HTTP ${result.steps.jpeg.status}: "${result.steps.jpeg.answer ?? ''}" reqTokens=${result.steps.jpeg.requiredTokens}`);
} catch (err) { result.steps.jpeg = { error: err.message }; console.error('[jpeg] FAILED:', err.message); }

// --- Step 5: two images in ONE request ---
try {
  const t0 = Date.now();
  result.steps.twoImages = {
    latencyMs: Date.now() - t0, images: 2,
    ...(await chat([
      { type: 'text', text: 'Здесь два изображения. Назови их цвета, разделив запятой.' },
      { type: 'image_url', image_url: { url: PNG_URL() } },
      { type: 'image_url', image_url: { url: JPEG_URL() } },
    ])),
  };
  console.log(`[two] HTTP ${result.steps.twoImages.status}: "${result.steps.twoImages.answer ?? ''}" reqTokens=${result.steps.twoImages.requiredTokens}`);
} catch (err) { result.steps.twoImages = { error: err.message }; console.error('[two] FAILED:', err.message); }

result.ok = ['text', 'png', 'jpeg', 'twoImages'].every((k) => result.steps[k]?.status === 200);
console.log(result.ok ? 'PROBE: ALL TESTS PASSED' : 'PROBE: SOME TESTS FAILED');
if (OUT) fs.writeFileSync(OUT, JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
