#!/usr/bin/env node
/**
 * VAST provider probe — verifies an OpenAI-compatible vision provider end-to-end:
 *   1) GET  /v1/models        → exact model IDs (never guessed)
 *   2) POST /v1/chat/completions (text)      → minimal round-trip
 *   3) POST /v1/chat/completions (image_url) → vision support check
 *
 * Providers: --provider tyler|openai (default: tyler)
 * Keys come from env: TYLER_TOKENS_API_KEY / OPENAI_API_KEY. Never printed.
 *
 * Output: human log to stdout + JSON result file (arg --out, default stdout only).
 * Exit codes: 0 all tests passed, 1 some failed, 2 config error.
 */
import fs from 'node:fs';

const args = process.argv.slice(2);
const getArg = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : def;
};

const PROVIDER = getArg('provider', 'tyler');
const OUT = getArg('out');

const CONFIG = {
  tyler: {
    label: 'TylerTokens',
    base: (process.env.TYLER_TOKENS_BASE_URL || 'https://tyler-tokens.life/v1').replace(/\/$/, ''),
    key: process.env.TYLER_TOKENS_API_KEY,
    keyEnv: 'TYLER_TOKENS_API_KEY',
    modelEnv: 'TYLER_TOKENS_MODEL',
    match: /astra/i,          // target family per VAST request: "Chat-6.3 Astra"
    prefer: /6\.3/i,          // prefer exact 6.3 variant if present
  },
  openai: {
    label: 'OpenAI',
    base: (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, ''),
    key: process.env.OPENAI_API_KEY,
    keyEnv: 'OPENAI_API_KEY',
    modelEnv: 'OPENAI_MODEL',
    match: /^gpt-4o$/i,
    prefer: null,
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
  steps: {}, ok: false,
};

function authHeaders(extra = {}) {
  const h = { 'Content-Type': 'application/json', ...extra };
  if (cfg.key) h.Authorization = `Bearer ${cfg.key}`;
  return h;
}

async function jsonOrText(res) {
  const text = await res.text();
  try { return JSON.parse(text); } catch { return { _raw: text.slice(0, 400) }; }
}

// --- Step 1: models list → exact IDs ---
let modelId = process.env[cfg.modelEnv] || null;
try {
  const res = await fetch(`${cfg.base}/models`, { headers: authHeaders() });
  const data = await jsonOrText(res);
  const ids = (data.data || []).map((m) => m.id).sort();
  result.steps.models = { status: res.status, count: ids.length, ids };
  console.log(`[models] HTTP ${res.status}, ${ids.length} models`);
  console.log(ids.map((i) => `  - ${i}`).join('\n') || '  (no ids in response)');

  if (!modelId) {
    if (res.ok && ids.length) {
      const preferred = cfg.prefer ? ids.filter((i) => cfg.prefer.test(i) && cfg.match.test(i)) : [];
      const matched = preferred.length ? preferred
        : ids.filter((i) => cfg.match.test(i));
      if (matched.length) {
        modelId = matched[0];
        console.log(`[models] selected exact ID: "${modelId}"`);
      } else {
        console.error(`[models] no model matches ${cfg.match} — NOT guessing. Set ${cfg.modelEnv} explicitly.`);
      }
    } else if (res.status === 401) {
      console.error(`[models] 401 Unauthorized — ${cfg.keyEnv} missing/invalid.`);
    }
  }
} catch (err) {
  result.steps.models = { error: err.message };
  console.error('[models] FAILED:', err.message);
}
result.modelId = modelId || null;
if (!modelId) {
  console.error('Cannot continue without a model ID.');
  if (OUT) { fs.writeFileSync(OUT, JSON.stringify(result, null, 2)); }
  process.exit(result.steps.models?.status === 401 || !cfg.key ? 2 : 1);
}

// --- helper ---
async function chat(body) {
  const res = await fetch(`${cfg.base}/chat/completions`, {
    method: 'POST', headers: authHeaders(), body: JSON.stringify(body),
  });
  return { res, data: await jsonOrText(res) };
}

// --- Step 2: minimal text round-trip ---
try {
  const t0 = Date.now();
  const { res, data } = await chat({
    model: modelId,
    messages: [{ role: 'user', content: 'Ответь ровно одним словом: ГОТОВО' }],
    max_tokens: 16,
    temperature: 0,
  });
  const answer = data.choices?.[0]?.message?.content ?? JSON.stringify(data).slice(0, 200);
  result.steps.text = {
    status: res.status, latencyMs: Date.now() - t0,
    answer: String(answer).trim().slice(0, 100),
    usage: data.usage || null,
  };
  console.log(`[text] HTTP ${res.status} (${result.steps.text.latencyMs}ms): "${result.steps.text.answer}"`);
} catch (err) {
  result.steps.text = { error: err.message };
  console.error('[text] FAILED:', err.message);
}

// --- Step 3: vision check (image_url, base64) ---
// 8x8 red PNG, generated in-process — no external dependency.
const RED_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAFklEQVR4nGP8z8Dwn4GBgYGRgQEAFpcD+PTGS1AAAAAASUVORK5CYII=';
try {
  const t0 = Date.now();
  const { res, data } = await chat({
    model: modelId,
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: 'Какого цвета этот квадрат? Ответь одним словом.' },
        { type: 'image_url', image_url: { url: `data:image/png;base64,${RED_PNG_B64}` } },
      ],
    }],
    max_tokens: 16,
    temperature: 0,
  });
  const answer = data.choices?.[0]?.message?.content ?? null;
  result.steps.image = {
    status: res.status, latencyMs: Date.now() - t0,
    answer: answer ? String(answer).trim().slice(0, 100) : null,
    rawError: res.ok ? undefined : JSON.stringify(data).slice(0, 300),
  };
  console.log(`[image] HTTP ${res.status} (${result.steps.image.latencyMs}ms): "${result.steps.image.answer ?? result.steps.image.rawError}"`);
} catch (err) {
  result.steps.image = { error: err.message };
  console.error('[image] FAILED:', err.message);
}

result.ok = result.steps.text?.status === 200 && result.steps.image?.status === 200;
console.log(result.ok ? 'PROBE: ALL TESTS PASSED' : 'PROBE: SOME TESTS FAILED');
if (OUT) fs.writeFileSync(OUT, JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
