#!/usr/bin/env node
/**
 * VAST GPT Visual Reviewer.
 *
 * Takes Playwright screenshots + the Rust viewmodel reference
 * (IMG_1563.jpeg), asks a vision model to compare them, and writes:
 *   - REVIEW.md            (top-level, always the latest review)
 *   - reviews/<stamp>.md   (history, never overwritten)
 *
 * Providers: TylerTokens (primary; vision model chain Gemini → GPT → Claude)
 * and OpenAI (fallback). Env:
 *   TYLER_TOKENS_API_KEY / OPENAI_API_KEY  — keys (never logged);
 *   VAST_REVIEW_PROVIDER = auto | tyler | openai;
 *   VAST_REVIEW_MODEL    — overrides the head of the model chain (exact ID);
 *   VAST_REVIEW_MAX_SHOTS — screenshots sent per call (default 1; balance!).
 * Set GPT_REVIEW_DRY_RUN=1 to validate the pipeline without calling the API.
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const getArg = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};

const SHOT_DIR = getArg('dir', 'screenshots');
const REF = getArg('ref', 'IMG_1563.jpeg');
const OUT = getArg('out', 'REVIEW.md');
const HISTORY_DIR = getArg('history', 'reviews');
const DRY = process.env.GPT_REVIEW_DRY_RUN === '1';

/**
 * Provider selection: VAST_REVIEW_PROVIDER = auto (default) | openai | tyler.
 * "auto" → TylerTokens when TYLER_TOKENS_API_KEY is set, otherwise OpenAI.
 * Both speak the OpenAI Chat Completions protocol (vision via image_url/base64).
 */
const PROVIDER_NAME = (() => {
  const p = (process.env.VAST_REVIEW_PROVIDER || 'auto').toLowerCase();
  if (p !== 'auto') return p;
  return process.env.TYLER_TOKENS_API_KEY ? 'tyler' : 'openai';
})();

const PROVIDERS = {
  openai: {
    label: 'OpenAI',
    base: (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, ''),
    key: process.env.OPENAI_API_KEY,
    keyEnv: 'OPENAI_API_KEY',
    model: process.env.OPENAI_MODEL || 'gpt-4o',
  },
  tyler: {
    label: 'TylerTokens',
    base: (process.env.TYLER_TOKENS_BASE_URL || 'https://tyler-tokens.life/v1').replace(/\/$/, ''),
    key: process.env.TYLER_TOKENS_API_KEY,
    keyEnv: 'TYLER_TOKENS_API_KEY',
    model: process.env.TYLER_TOKENS_MODEL || null, // null → auto-discover below
  },
  gemini: {
    label: 'Gemini (free tier)',
    base: (process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta/openai').replace(/\/$/, ''),
    key: process.env.GEMINI_API_KEY,
    keyEnv: 'GEMINI_API_KEY',
    model: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  },
  // Keyless: small VLM runs on the Actions runner itself (transformers.js).
  local: {
    label: 'Local VLM (Gemma-3-4B on runner)',
    base: '', key: null, keyEnv: null,
    model: null,
  },
};

const PROVIDER = PROVIDERS[PROVIDER_NAME];
if (!PROVIDER) {
  console.error(`Unknown VAST_REVIEW_PROVIDER: ${PROVIDER_NAME} (use openai|tyler|auto)`);
  process.exit(3);
}

/** Vision model priority on the TylerTokens gateway — one entry per family
 * (Gemini primary per project decision, then GPT, then Claude). All three
 * families live on the SAME gateway, so this is a model chain, not provider
 * chain. VAST_REVIEW_MODEL (comma-separated) overrides the head of the list. */
const TYLER_MODEL_PRIORITY = [
  ...(process.env.VAST_REVIEW_MODEL || 'gemini-4-argon').split(',').map((s) => s.trim()).filter(Boolean),
  'gemini-4-argon', 'gpt-6.3-astra', 'claude-opus-5.5',
];

/** TylerTokens pre-charges balance per image (~212.5M tokens per image as of
 * 2026-12-18), so the number of images per call is capped. Reference + 1
 * screenshot = 2 images by default; raise via VAST_REVIEW_MAX_SHOTS. */
const MAX_SHOTS = Math.max(1, parseInt(process.env.VAST_REVIEW_MAX_SHOTS || '1', 10) || 1);

/** Resolve candidate model IDs for a provider. TylerTokens: the family
 * priority list validated against GET /v1/models (exact IDs — never guessed).
 * OpenAI: the configured model. */
async function resolveModelsOn(p) {
  if (p.model) return [p.model];
  if (p === PROVIDERS.local) return ['local']; // dispatched via callVisionLocal()
  const res = await fetch(`${p.base}/models`, {
    headers: { Authorization: `Bearer ${p.key}` },
  });
  if (!res.ok) {
    throw new Error(`GET /models ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  const data = await res.json();
  const ids = (data.data || []).map((m) => m.id);
  const available = new Set(ids);
  const candidates = /tyler/i.test(p.label)
    ? [...new Set(TYLER_MODEL_PRIORITY)].filter((m) => available.has(m))
    : ids.slice(0, 1);
  if (!candidates.length) {
    throw new Error(`No usable vision model on ${p.label}. Available: ${ids.join(', ')}`);
  }
  console.log(`[provider ${p.label}] model chain: ${candidates.join(' → ')}`);
  return candidates;
}


async function callVisionProviderOn(p, model, messages) {
  const body = {
    model,
    messages,
    temperature: 0.2,
    max_tokens: 3500,
    response_format: { type: 'json_object' },
  };

  const doCall = async (payload) => fetch(`${p.base}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p.key}` },
    body: JSON.stringify(payload),
  });

  let res = await doCall(body);
  // Some gateways reject response_format — retry once without it.
  if (!res.ok && /tyler/i.test(p.label)) {
    const errText = await res.clone().text().catch(() => '');
    if (/response_format|json_object/i.test(errText)) {
      delete body.response_format;
      res = await doCall(body);
    }
  }
  if (!res.ok) {
    const errText = await res.text();
    const err = new Error(`${p.label} API ${res.status}: ${errText.slice(0, 500)}`);
    err.quota = /insufficient_quota|credit_balance_exhausted|Недостаточно токенов/i.test(errText)
      || (res.status === 403 || res.status === 429);
    throw err;
  }
  const data = await res.json();
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error(`${p.label}: empty completion ${JSON.stringify(data).slice(0, 300)}`);

  // Some gateways wrap/serialize the content — extract the JSON object robustly.
  const parseReview = (raw) => {
    let text = String(raw);
    for (let depth = 0; depth < 3; depth++) {
      try {
        const obj = JSON.parse(text);
        // Gateway may serialize the whole completion into content — unwrap it.
        if (obj && typeof obj === 'object' && obj.choices?.[0]?.message?.content) {
          text = String(obj.choices[0].message.content);
          continue;
        }
        return obj;
      } catch { /* try brace extraction */ }
      const start = text.indexOf('{');
      const end = text.lastIndexOf('}');
      if (start >= 0 && end > start) { text = text.slice(start, end + 1); continue; }
      break;
    }
    throw new Error(`Cannot parse review JSON from content: ${String(raw).slice(0, 200)}…`);
  };
  return { review: parseReview(String(content)), model };
}


/** Keyless local vision: runs a small VLM on the runner via transformers.js
 * (CPU WASM). Candidates in priority order; first success wins. The images
 * array mirrors buildImages() order: reference first, then screenshots. */
async function callVisionLocal(refPath, shotPaths, system, user) {
  const { AutoModelForImageTextToText, AutoProcessor, AutoTokenizer, RawImage } =
    await import('@huggingface/transformers');
  const CANDIDATES = [
    { id: 'onnx-community/gemma-3-4b-it-ONNX', dtype: 'q4f16' },
    { id: 'HuggingFaceTB/SmolVLM2-500M-Instruct', dtype: 'q8' },
  ];
  let lastErr = null;
  for (const cand of CANDIDATES) {
    try {
      const [model, processor, tokenizer] = await Promise.all([
        AutoModelForImageTextToText.from_pretrained(cand.id, { dtype: cand.dtype }),
        AutoProcessor.from_pretrained(cand.id),
        AutoTokenizer.from_pretrained(cand.id),
      ]);
      const images = [await RawImage.read(refPath)];
      for (const sp of shotPaths) images.push(await RawImage.read(sp));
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
      const ids = await model.generate({ ...inputs, max_new_tokens: 700, do_sample: false });
      const text = tokenizer.batch_decode(ids.slice(null, [promptLen, null]), { skip_special_tokens: true })[0];
      console.log(`[local ${cand.id}] output:\n${text.slice(0, 800)}`);
      const start = text.indexOf('{');
      const end = text.lastIndexOf('}');
      if (start < 0 || end <= start) throw new Error(`no JSON in local VLM output: ${text.slice(0, 120)}`);
      return { review: JSON.parse(text.slice(start, end + 1)), model: cand.id };
    } catch (err) {
      lastErr = err;
      console.error(`[local ${cand.id}] failed: ${String(err?.message || err).slice(0, 160)}`);
    }
  }
  throw lastErr ?? new Error('local VLM: no candidates');
}

const SHOTS = [
  { file: 'vm.png', label: 'Чистая viewmodel: руки и оружие без мира (lab mode) — главный приоритет сравнения' },
  { file: 'fp.png', label: 'Вид от первого лица в игре (viewmodel поверх мира)' },
  { file: 'vm-combat.png', label: 'Viewmodel в игре: прицеливание + выстрелы' },
  { file: 'world.png', label: 'Общий вид игрового мира (terrain, деревья, трава, свет)' },
];

function b64(file) {
  return `data:${file.endsWith('.jpeg') || file.endsWith('.jpg') ? 'image/jpeg' : 'image/png'};base64,` +
    fs.readFileSync(file).toString('base64');
}

function prevIssues() {
  if (!fs.existsSync(HISTORY_DIR)) return null;
  const files = fs.readdirSync(HISTORY_DIR).filter((f) => f.endsWith('.md')).sort();
  const last = files[files.length - 1];
  if (!last) return null;
  const text = fs.readFileSync(path.join(HISTORY_DIR, last), 'utf8');
  // Pass a compact tail: the "Оставшиеся проблемы" section is most relevant.
  const idx = text.indexOf('## Оставшиеся проблемы');
  return { file: last, excerpt: idx >= 0 ? text.slice(idx, idx + 4000) : text.slice(-4000) };
}

/** Persistent system prompt: reviewer role, criteria and output schema —
 * stable across runs so the model keeps its role (works for Gemini/GPT/Claude
 * on the OpenAI-compatible gateway). */
const SYSTEM_PROMPT = `Ты — постоянный Visual Reviewer проекта VAST: браузерный survival-FPS на Three.js. Визуальный эталон — viewmodel игры Rust (Facepunch) и референс IMG_1563.jpeg (руки с АК от первого лица).

Твоя роль — строгий арт-директор и технический ревизор. Критерии проверки (приоритет по убыванию):
1. ХВАТ: правая рука на рукоятке, левая на цевье; обе кисти КАСАЮТСЯ оружия; пальцы обхватывают рукоятку/цевье, не торчат и не парят; «плавающие» или вывернутые кисти — severity critical.
2. КОМПОЗИЦИЯ: оружие в правом нижнем секторе кадра, ствол наклонён ~30° вверх-влево к центру экрана, как в эталоне.
3. ПРОПОРЦИИ И ПЕРСПЕКТИВА: масштаб рук и оружия, ракурсное сокращение, FOV viewmodel, наклон оружия.
4. МИР: рельеф, деревья стоят на земле, трава без чёрных карточек, листва без тёмных дисков, освещение/тени/туман близки к Rust.
5. UI/АРТЕФАКТЫ: bootlog, оверлеи захвата курсора, чёрные или битые скриншоты — severity critical.

Правила:
- Не выдумывай то, чего нет на изображениях. Если изображение сломано/чёрное — фиксируй как critical issue.
- Для каждого issue давай КОНКРЕТНОЕ техническое исправление: файл/параметр/значение (например grip.json anchors.right.pos, fingerCurl, weaponScale, FOV камеры, свет в Environment.js, Vegetation.js alphaTest).
- Оценивай честно: verdict pass только когда критерии 1–2 выполнены полностью.

Ответь ТОЛЬКО валидным JSON без markdown-ограждений, по схеме:
{"verdict":"pass|needs_work|fail","score":0-100,"referenceMatch":{"composition":"...","grip":"...","proportions":"...","perspective":"..."},"screenshots":{"<имя файла>":{"ok":true|false,"notes":"..."}},"issues":[{"id":"V-001","title":"...","severity":"critical|high|medium|low","category":"grip|hands|fingers|weapon|proportions|perspective|lighting|world|other","screenshot":"<имя файла>","expected":"...","actual":"...","fix":"КОНКРЕТНОЕ исправление"}],"positives":["..."],"nextSteps":["приоритетный список действий"]}`;

function buildUserPrompt() {
  const prev = prevIssues();
  return `Проанализируй переданные изображения. ИЗОБРАЖЕНИЕ 1 — РЕФЕРЕНС (Rust, IMG_1563.jpeg): эталон композиции, хвата, наклона оружия, пропорций и перспективы. Следующие изображения — скриншоты текущей сборки VAST (каждый подписан). Сравни КАЖДЫЙ скриншот с референсом по критериям системы и верни JSON по схеме. При анализе опирайся на реально видимые детали (пальцы, контакт кистей с оружием, направление ствола).${prev ? `\n\nПРЕДЫДУЩИЙ ОТЧЁТ (${prev.file}), учти динамику — что исправлено, что осталось:\n${prev.excerpt}` : ''}`;
}

function buildImages() {
  const content = [{ type: 'text', text: buildUserPrompt() }];
  content.push({ type: 'text', text: 'ИЗОБРАЖЕНИЕ 1 — РЕФЕРЕНС (Rust, эталон):' });
  content.push({ type: 'image_url', image_url: { url: b64(REF), detail: 'high' } });
  const used = [];
  for (const s of SHOTS.slice(0, MAX_SHOTS)) {
    const f = path.join(SHOT_DIR, s.file);
    if (!fs.existsSync(f)) continue;
    used.push(s.file);
    content.push({ type: 'text', text: `ИЗОБРАЖЕНИЕ ${used.length + 1} — СКРИНШОТ ${s.file} — ${s.label}:` });
    content.push({ type: 'image_url', image_url: { url: b64(f), detail: 'high' } });
  }
  return { images: content, usedShots: used };
}

function sevRank(s) { return { critical: 0, high: 1, medium: 2, low: 3 }[s] ?? 4; }

function writeReport(review, meta) {
  fs.mkdirSync(HISTORY_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const issues = [...(review.issues || [])].sort((a, b) => sevRank(a.severity) - sevRank(b.severity));

  const md = `# VAST Visual Review — ${meta.date}
**Провайдер:** ${meta.provider ?? '—'} · **Модель:** ${meta.model ?? '—'} · **Изображения:** эталон + ${(meta.usedShots || []).join(', ') || '—'} · **Run:** ${meta.runUrl} · **Вердикт:** \`${review.verdict}\` · **Оценка:** ${review.score ?? '?'}/100
${meta.dryRun ? '\n> ⚠️ **DRY RUN** — реальный вызов провайдера не выполнялся.\n' : ''}
${meta.attempts?.length ? `\n## Провайдеры (попытки)\n${meta.attempts.map((a) => `- **${a.provider}**: ${a.error}${a.quota ? ' _(квота/баланс)_' : ''}`).join('\n')}\n` : ''}

## Соответствие референсу (Rust / IMG_1563.jpeg)
- Композиция: ${review.referenceMatch?.composition ?? '—'}
- Хват: ${review.referenceMatch?.grip ?? '—'}
- Пропорции: ${review.referenceMatch?.proportions ?? '—'}
- Перспектива: ${review.referenceMatch?.perspective ?? '—'}

## Найденные ошибки (по приоритету)
${issues.length ? issues.map((i) => `### [${i.severity.toUpperCase()}] ${i.id}: ${i.title}
- **Скриншот:** ${i.screenshot || '—'} · **Категория:** ${i.category}
- **Ожидание:** ${i.expected}
- **Факт:** ${i.actual}
- **Как исправить:** ${i.fix}`).join('\n') : 'Ошибок не найдено.'}

## Положительные моменты
${(review.positives || []).map((p) => `- ${p}`).join('\n') || '—'}

## Скриншоты
${Object.entries(review.screenshots || {}).map(([f, s]) => `- **${f}**: ${s.ok ? '✅' : '❌'} ${s.notes}`).join('\n') || '—'}

## Следующие шаги
${(review.nextSteps || []).map((s, i) => `${i + 1}. ${s}`).join('\n') || '—'}

## Оставшиеся проблемы
См. «Найденные ошибки» выше. Прогресс относительно прошлой проверки отражён в «Соответствие референсу» и «Следующие шаги».
`;
  fs.writeFileSync(OUT, md);
  fs.writeFileSync(path.join(HISTORY_DIR, `${stamp}.md`), md);
  return md;
}

// --- main ---
const missing = SHOTS.filter((s) => !fs.existsSync(path.join(SHOT_DIR, s.file)));
if (missing.length === SHOTS.length) {
  console.error(`No screenshots found in ${SHOT_DIR}/ — run playwright tests first.`);
  process.exit(2);
}
if (!fs.existsSync(REF)) {
  console.error(`Reference image not found: ${REF}`);
  process.exit(2);
}

const meta = {
  date: new Date().toISOString(),
  model: null,
  provider: null,
  runUrl: process.env.GITHUB_SERVER_URL ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : 'local',
  dryRun: DRY,
};

try {
  let review;
  if (DRY) {
    review = {
      verdict: 'needs_work', score: null,
      referenceMatch: { composition: '—', grip: '—', proportions: '—', perspective: '—' },
      screenshots: {}, issues: [], positives: [],
      nextSteps: ['Запустить реальный GPT-анализ (ключ провайдера + GPT_REVIEW_DRY_RUN unset)'],
    };
  } else {
    // Chain: provider (per VAST_REVIEW_PROVIDER/auto) → vision models per family.
    // auto = Gemini free tier (when key present) → keyless local VLM on the
    // runner → TylerTokens → OpenAI. Local never fails on quota.
    const order = [];
    if (PROVIDER_NAME !== 'auto') order.push(PROVIDER_NAME);
    else {
      if (process.env.GEMINI_API_KEY) order.push('gemini');
      order.push('local');
      if (process.env.TYLER_TOKENS_API_KEY) order.push('tyler');
      if (process.env.OPENAI_API_KEY) order.push('openai');
    }
    // Keyless last resort: even with an explicit provider (legacy repo vars),
    // a failed paid/provider chain still gets a real vision analysis.
    if (!order.includes('local')) order.push('local');
    const attempts = [];
    let solved = false;
    const { images, usedShots } = buildImages();
    console.log(`Vision request: reference IMG_1563.jpeg + ${usedShots.length} screenshot(s): ${usedShots.join(', ') || 'none'}`);
    for (const name of order) {
      const p = PROVIDERS[name];
      if (!p.key && name !== 'local') { attempts.push({ provider: p.label, error: `${p.keyEnv} not set` }); continue; }
      let models;
      try {
        models = await resolveModelsOn(p);
      } catch (err) {
        attempts.push({ provider: p.label, error: err.message });
        continue;
      }
      for (const model of models) {
        console.log(`Calling ${p.label} · ${model}…`);
        try {
          let r, usedModel = model;
          if (name === 'local') {
            const refPath = REF;
            const shotPaths = [];
            for (const sFile of usedShots) {
              const fp = path.join(SHOT_DIR, sFile);
              if (fs.existsSync(fp)) shotPaths.push(fp);
            }
            const localRes = await callVisionLocal(refPath, shotPaths, SYSTEM_PROMPT, buildUserPrompt());
            r = localRes.review;
            usedModel = localRes.model;
          } else {
            const messages = [
              { role: 'system', content: SYSTEM_PROMPT },
              { role: 'user', content: images },
            ];
            ({ review: r } = await callVisionProviderOn(p, model, messages));
          }
          // Normalize: derive verdict/score when the model omits them.
          if (r && r.verdict == null) {
            const sc = typeof r.score === 'number' ? r.score : null;
            r.verdict = sc == null ? 'needs_work' : (sc >= 80 ? 'pass' : sc >= 55 ? 'needs_work' : 'fail');
          }
          review = r;
          meta.model = usedModel;
          meta.provider = p.label;
          meta.usedShots = usedShots;
          meta.fallbackAttempts = attempts;
          solved = true;
          break;
        } catch (err) {
          attempts.push({
            provider: `${p.label}/${model}`,
            error: err.message,
            quota: !!err.quota,
          });
          console.error(`${p.label}/${model} failed (${err.quota ? 'quota/balance' : 'error'}): ${err.message.slice(0, 160)}`);
        }
      }
      if (solved) break;
    }
    meta.attempts = attempts;
    if (!solved && attempts.length) {
      throw Object.assign(new Error(attempts.map((a) => `${a.provider}: ${a.error}`).join(' | ')), { attempts });
    }
  }
  writeReport(review, meta);
  console.log(`REVIEW.md written (verdict: ${review.verdict}, provider: ${meta.provider}, model: ${meta.model}).`);
} catch (err) {
  console.error('REVIEW FAILED:', err.message);
  writeReport({
    verdict: 'fail', score: null,
    referenceMatch: {}, issues: [{
      id: 'AUTO-ERR', title: 'Автоматический анализ не выполнен', severity: 'critical',
      category: 'other', expected: 'Анализ через vision-провайдера завершается успешно', actual: err.message,
      fix: 'Проверить баланс провайдера (TylerTokens: нужен ~212.5M токенов на ключе для vision-запросов; OpenAI: пополнить кредиты) и секреты (TYLER_TOKENS_API_KEY / OPENAI_API_KEY).',
    }],
    positives: [], nextSteps: ['Восстановить работу GPT Visual Reviewer'],
    screenshots: {},
  }, meta);
  process.exit(4);
}
