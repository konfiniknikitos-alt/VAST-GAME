#!/usr/bin/env node
/**
 * VAST GPT Visual Reviewer.
 *
 * Takes Playwright screenshots + the Rust viewmodel reference
 * (IMG_1563.jpeg), asks a vision model (OpenAI) to compare them, and writes:
 *   - REVIEW.md            (top-level, always the latest review)
 *   - reviews/<stamp>.md   (history, never overwritten)
 *
 * Env: OPENAI_API_KEY. Set GPT_REVIEW_DRY_RUN=1 to validate the pipeline
 * without calling the API (output is clearly marked as a dry run).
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
};

const PROVIDER = PROVIDERS[PROVIDER_NAME];
if (!PROVIDER) {
  console.error(`Unknown VAST_REVIEW_PROVIDER: ${PROVIDER_NAME} (use openai|tyler|auto)`);
  process.exit(3);
}

/** Resolve the exact model ID. For tyler without TYLER_TOKENS_MODEL: query
 * /v1/models and match the Astra family (prefer 6.3). Never guess blindly. */
async function resolveModel() {
  if (PROVIDER.model) return PROVIDER.model;
  const res = await fetch(`${PROVIDER.base}/models`, {
    headers: { Authorization: `Bearer ${PROVIDER.key}` },
  });
  if (!res.ok) {
    throw new Error(`GET /models ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  const data = await res.json();
  const ids = (data.data || []).map((m) => m.id).sort();
  const exact63 = ids.filter((i) => /astra/i.test(i) && /6\.3/i.test(i));
  const astraAny = ids.filter((i) => /astra/i.test(i));
  const chosen = exact63[0] || astraAny[0];
  if (!chosen) {
    throw new Error(`No Astra-family model on ${PROVIDER.label}. Available: ${ids.join(', ')}`);
  }
  console.log(`[provider] auto-selected model: ${chosen} (of ${ids.join(', ')})`);
  return chosen;
}

async function callVisionProvider(images) {
  if (!PROVIDER.key) {
    throw new Error(`${PROVIDER.keyEnv} is not set`);
  }
  const model = await resolveModel();

  const body = {
    model,
    messages: [{ role: 'user', content: images }],
    temperature: 0.2,
    max_tokens: 3000,
    response_format: { type: 'json_object' },
  };

  const doCall = async (payload) => fetch(`${PROVIDER.base}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${PROVIDER.key}` },
    body: JSON.stringify(payload),
  });

  let res = await doCall(body);
  // Some gateways reject response_format — retry once without it.
  if (!res.ok && PROVIDER_NAME === 'tyler') {
    const errText = await res.clone().text().catch(() => '');
    if (/response_format|json_object/i.test(errText)) {
      delete body.response_format;
      res = await doCall(body);
    }
  }
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`${PROVIDER.label} API ${res.status}: ${errText.slice(0, 500)}`);
  }
  const data = await res.json();
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error(`${PROVIDER.label}: empty completion ${JSON.stringify(data).slice(0, 300)}`);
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


const SHOTS = [
  { file: 'world.png', label: 'Общий вид игрового мира (terrain, деревья, трава, свет)' },
  { file: 'fp.png', label: 'Вид от первого лица в игре (viewmodel поверх мира)' },
  { file: 'vm.png', label: 'Чистая viewmodel: руки и оружие без мира (lab mode)' },
  { file: 'vm-combat.png', label: 'Viewmodel в игре: прицеливание + выстрелы' },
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

function buildPrompt() {
  const prev = prevIssues();
  return `Ты — строгий визуальный контролёр качества игры VAST (браузерный survival-FPS на Three.js). Эталон стиля — viewmodel игры Rust (Facepunch).

Тебе даны:
1) РЕФЕРЕНС (Rust, руки с оружием от первого лица) — это эталон композиции, хвата, наклона оружия, пропорций и перспективы.
2) Скриншоты текущей сборки VAST (пронумерованы).

Проанализируй КАЖДЫЙ скриншот и сравни viewmodel с референсом. Проверь:
- положение оружия относительно камеры (в Rust оружие в правом нижнем секторе, ствол уходит вверх-влево);
- правая рука на рукоятке, левая на цевье, обе кисти КАСАЮТСЯ оружия;
- пальцы обхватывают рукоятку/цевье, не торчат и не парят;
- кисти не отвёрнуты от оружия (нет "плавающих" ладоней), пальцы не вывернуты назад;
- масштаб и перспектива оружия и рук (ракурсное сокращение, размер на экране);
- наклон оружия (в референсе ствол наклонён к центру экрана);
- деформации геометрии рук (растяжения вершин, изломы);
- мир: рельеф, деревья (стоят на земле?), трава, освещение, тени, туман, отсутствуют ли артефакты.

Ответь СТРОГО валидным JSON (без markdown) по схеме:
{
  "verdict": "pass" | "needs_work" | "fail",
  "score": 0-100,
  "referenceMatch": { "composition": "...", "grip": "...", "proportions": "...", "perspective": "..." },
  "screenshots": { "<имя файла>": { "ok": true|false, "notes": "..." } },
  "issues": [
    { "id": "V-001", "title": "...", "severity": "critical|high|medium|low",
      "category": "grip|hands|fingers|weapon|proportions|perspective|lighting|world|other",
      "screenshot": "<имя файла>", "expected": "...", "actual": "...",
      "fix": "КОНКРЕТНОЕ техническое исправление: какой файл/параметр/значение (например grip.json anchors.right.pos / curlAxis / FOV)" }
  ],
  "positives": ["..."],
  "nextSteps": ["приоритетный список действий"]
}
Не выдумывай то, чего нет на скриншотах. Если скриншот сломан/чёрный — фиксируй это как issue с severity critical.${prev ? `\n\nПРЕДЫДУЩИЙ ОТЧЁТ (${prev.file}), учти динамику — что исправлено, что осталось:\n${prev.excerpt}` : ''}`;
}

async function callOpenAI(images) {
  const content = [{ type: 'text', text: buildPrompt() }];
  content.push({ type: 'text', text: 'РЕФЕРЕНС (Rust):' });
  content.push({ type: 'image_url', image_url: { url: b64(REF), detail: 'high' } });
  for (const s of SHOTS) {
    const f = path.join(SHOT_DIR, s.file);
    if (!fs.existsSync(f)) continue;
    content.push({ type: 'text', text: `СКРИНШОТ ${s.file} — ${s.label}:` });
    content.push({ type: 'image_url', image_url: { url: b64(f), detail: 'high' } });
  }
  return callVisionProvider(content);
}

function sevRank(s) { return { critical: 0, high: 1, medium: 2, low: 3 }[s] ?? 4; }

function writeReport(review, meta) {
  fs.mkdirSync(HISTORY_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const issues = [...(review.issues || [])].sort((a, b) => sevRank(a.severity) - sevRank(b.severity));

  const md = `# VAST Visual Review — ${meta.date}
**Провайдер:** ${meta.provider ?? '—'} · **Модель:** ${meta.model ?? '—'} · **Run:** ${meta.runUrl} · **Вердикт:** \`${review.verdict}\` · **Оценка:** ${review.score ?? '?'}/100
${meta.dryRun ? '\n> ⚠️ **DRY RUN** — реальный вызов OpenAI не выполнялся.\n' : ''}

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
      nextSteps: ['Запустить реальный GPT-анализ (OPENAI_API_KEY + GPT_REVIEW_DRY_RUN unset)'],
    };
  } else {
    console.log(`Calling ${PROVIDER.label}…`);
    const { review: r, model } = await callOpenAI();
    review = r;
    meta.model = model;
    meta.provider = PROVIDER.label;
  }
  writeReport(review, meta);
  console.log(`REVIEW.md written (verdict: ${review.verdict}, provider: ${meta.provider}, model: ${meta.model}).`);
} catch (err) {
  console.error('REVIEW FAILED:', err.message);
  writeReport({
    verdict: 'fail', score: null,
    referenceMatch: {}, issues: [{
      id: 'AUTO-ERR', title: 'Автоматический анализ не выполнен', severity: 'critical',
      category: 'other', expected: 'Анализ OpenAI завершается успешно', actual: err.message,
      fix: 'Проверить OPENAI_API_KEY, лимиты API и формат запроса.',
    }],
    positives: [], nextSteps: ['Восстановить работу GPT Visual Reviewer'],
    screenshots: {},
  }, meta);
  process.exit(4);
}
