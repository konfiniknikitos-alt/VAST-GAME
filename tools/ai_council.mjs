#!/usr/bin/env node
// tools/ai_council.mjs — VAST AI Council 1.1 orchestration (runs on the
// GitHub Actions runner; also usable locally).
//
// Participants:
//   - 4 independent TEXT experts (TylerTokens gateway, one model per family,
//     distinct model IDs — no single model with 4 prompts);
//   - 2 independent VISUAL auditors: Gemini (official OpenAI-compatible API,
//     GEMINI_API_KEY) and Local VLM (Gemma-3-4B, keyless, tools/local_vlm.js);
// both visual auditors receive the SAME two images (reference + screenshot)
// and never see each other's output.
//
// Rounds: R1 independent analysis → R2 mutual critique → R3 revision →
// script synthesis (no extra AI calls, honest raw digests).
//
// Outputs (repo root + ai-council/logs/):
//   LOCAL_VISUAL_REVIEW.md, GEMINI_VISUAL_REVIEW.md,
//   COUNCIL_DECISION.md, VISUAL_COUNCIL_DECISION.md,
//   ai-council/logs/<stamp>/round*-*.json
//
// Robustness: per-call timeout + one retry on 429/5xx, graceful skips with
// recorded reasons, secrets never logged, partial results preserved.

import fs from 'node:fs';
import path from 'node:path';
import { runLocalVLM } from './local_vlm.js';

const args = process.argv.slice(2);
const getArg = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? (args[i + 1] ?? true) : d; };

const SHOT_DIR = getArg('dir', 'screenshots');
const REF = getArg('ref', 'IMG_1563.jpeg');
const AUDITORS = getArg('auditors', 'auto'); // auto | local | gemini | none
const NO_GEMINI_SIM = process.env.VAST_COUNCIL_NO_GEMINI === '1' || getArg('no-gemini-sim', false) === true;
const LOG_DIR = path.join('ai-council', 'logs', new Date().toISOString().replace(/[:.]/g, '-'));
fs.mkdirSync(LOG_DIR, { recursive: true });

const STAMP = new Date().toISOString();
const log = (s) => console.log(`[council] ${s}`);
const saveLog = (name, obj) => {
  try { fs.writeFileSync(path.join(LOG_DIR, name), JSON.stringify(obj, null, 2)); } catch {}
};

// ---------------------------------------------------------------- providers
const TYLER_BASE = process.env.TYLER_TOKENS_BASE_URL || 'https://tyler-tokens.life/v1';
const TYLER_KEY = process.env.TYLER_TOKENS_API_KEY;
const GEMINI_KEY_RAW = process.env.GEMINI_API_KEY;
const GEMINI_KEY = NO_GEMINI_SIM ? null : GEMINI_KEY_RAW;
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
if (NO_GEMINI_SIM && GEMINI_KEY_RAW) log('mode test: GEMINI_API_KEY ignored (--no-gemini-sim)');

function b64(file) {
  return `data:${file.endsWith('.jpeg') || file.endsWith('.jpg') ? 'image/jpeg' : 'image/png'};base64,` +
    fs.readFileSync(file).toString('base64');
}

function extractJson(text) {
  if (!text) throw new Error('empty response');
  let t = text.trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) t = fence[1].trim();
  const a = t.indexOf('{'); const b = t.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error(`no JSON in: ${t.slice(0, 120)}`);
  return JSON.parse(t.slice(a, b + 1));
}

async function tylerChat(model, system, user, { maxTokens = 8000, timeoutMs = 420000 } = {}) {
  // Reasoning models (gpt-6.3-astra, gemini-4-argon, claude-opus, grok) can burn
  // the whole budget with thinking → content:null. Guard: generous max_tokens,
  // content fallback to reasoning_content/text, retry once (with doubled budget)
  // when the answer is empty.
  const call = async (mt) => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${TYLER_BASE}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${TYLER_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model, max_tokens: mt,
          messages: [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: user }],
        }),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        const err = new Error(`TylerTokens ${model} ${res.status}: ${body.slice(0, 220)}`);
        err.status = res.status;
        throw err;
      }
      const j = await res.json();
      const msg = j.choices?.[0]?.message ?? {};
      const content = String(msg.content ?? j.choices?.[0]?.text ?? '');
      const reasoning = String(msg.reasoning_content ?? '');
      const hasJson = (t) => { try { extractJson(t); return true; } catch { return false; } };
      if (hasJson(content)) return content;
      // Reasoning models may exhaust the budget while thinking (finish=length,
      // content null) — their reasoning text is NOT the answer: retry bigger.
      if (hasJson(reasoning)) return reasoning; // rare: JSON inside reasoning
      const err = new Error(`no JSON in answer (finish=${j.choices?.[0]?.finish_reason}, completion=${j.usage?.completion_tokens ?? '?'} tokens, model=${model})`);
      err.status = 599; err.empty = true;
      throw err;
    } finally { clearTimeout(t); }
  };
  try { return await call(maxTokens); }
  catch (err) {
    const retriable = err.status === 429 || (err.status >= 500 && err.status < 600) || err.name === 'AbortError' || err.empty;
    if (!retriable) throw err;
    log(`${model} ${err.status ?? 'timeout'} → retry in 25s${err.empty ? ' (doubled budget)' : ''}`);
    await new Promise((r) => setTimeout(r, 25000));
    return call(err.empty ? Math.min(maxTokens * 2, 24000) : maxTokens);
  }
}

async function geminiVision(system, userParts) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 120000);
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${GEMINI_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: GEMINI_MODEL, max_tokens: 2200,
        messages: [
          ...(system ? [{ role: 'system', content: system }] : []),
          { role: 'user', content: userParts },
        ],
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      const err = new Error(`Gemini ${res.status}: ${body.slice(0, 220)}`);
      err.status = res.status;
      throw err;
    }
    const j = await res.json();
    return j.choices?.[0]?.message?.content ?? '';
  } finally { clearTimeout(t); }
}

// --------------------------------------------------------- expert selection
// One expert = one model ID; families must differ. If the gateway offers
// fewer than 4 distinct families, we say so explicitly in the decision doc
// (no silent substitution).
const FAMILIES = [
  { fam: 'openai', re: /gpt|o[1-9]-|chatgpt/, prefer: [/gpt-6\.3-astra/, /gpt-6/, /gpt-5\.6-luna/, /gpt-5/, /gpt/] },
  { fam: 'google', re: /gemini|gemma/, prefer: [/gemini-3\.8/, /gemini-3\.5/, /gemini/] },
  { fam: 'anthropic', re: /claude/, prefer: [/opus/, /sonnet/, /claude/] },
  { fam: 'xai', re: /grok/, prefer: [/grok-4/, /grok-3/, /grok/] },
  { fam: 'deepseek', re: /deepseek/, prefer: [/chat/, /deepseek/] },
  { fam: 'meta', re: /llama/, prefer: [/70b/, /405b/, /llama/] },
  { fam: 'mistral', re: /mistral|magistral|pixtral/, prefer: [/large/, /mistral/] },
  { fam: 'alibaba', re: /qwen/, prefer: [/max/, /72b/, /qwen/] },
];
function familyOf(id) {
  const s = String(id).toLowerCase();
  return FAMILIES.find((f) => f.re.test(s))?.fam ?? 'other';
}

async function pickExperts() {
  const res = await fetch(`${TYLER_BASE}/models`, { headers: { Authorization: `Bearer ${TYLER_KEY}` } });
  if (!res.ok) throw new Error(`GET /models ${res.status}`);
  const j = await res.json();
  const ids = (j.data || []).map((m) => m.id).filter(Boolean);
  saveLog('gateway-models.json', { fetchedAt: STAMP, ids });

  const byFam = new Map();
  for (const id of ids) {
    const fam = familyOf(id);
    if (!byFam.has(fam)) byFam.set(fam, []);
    byFam.get(fam).push(id);
  }
  // order candidates within a family by the preference regexes
  const ordered = new Map();
  for (const [fam, list] of byFam) {
    const fl = FAMILIES.find((f) => f.fam === fam);
    const prefs = fl?.prefer ?? [];
    list.sort((a, b) => {
      const ra = prefs.findIndex((re) => re.test(a.toLowerCase())); 
      const rb = prefs.findIndex((re) => re.test(b.toLowerCase()));
      return (ra < 0 ? 99 : ra) - (rb < 0 ? 99 : rb);
    });
    ordered.set(fam, list);
  }
  const famOrder = ['openai', 'google', 'anthropic', 'xai', 'deepseek', 'meta', 'mistral', 'alibaba'];
  const picked = [];
  for (const fam of famOrder) {
    if (picked.length >= 4) break;
    if (ordered.has(fam)) picked.push({ fam, candidates: ordered.get(fam) });
  }
  for (const [fam, list] of ordered) { // leftovers fill remaining roles
    if (picked.length >= 4) break;
    if (!picked.some((p) => p.fam === fam)) picked.push({ fam, candidates: list });
  }
  return picked;
}

// ------------------------------------------------------------------ roles
const ROLES = [
  {
    key: 'architect', name: 'Chief Architect',
    system: `Ты — Chief Architect проекта VAST (браузерный survival-FPS на Three.js). Твоя зона: архитектура, структура модулей, корректность скелета/skinning/IK, взаимодействие систем (viewmodel ↔ оружие ↔ игрок ↔ рендер), масштабируемость и стабильность. Ты обязан анализировать код по существу, а не общими словами. Отвечай строго валидным JSON на русском, без markdown вне JSON.`,
  },
  {
    key: 'adversary', name: 'Adversarial Reviewer',
    system: `Ты — Adversarial Reviewer проекта VAST. Независимый критик: оспаривай слабые решения, ищи скрытые баги, проверяй предположения других, находи противоречия между кодом и заявленными целями. Не соглашайся с большинством ради консенсуса — только по техническим основаниям. Каждый твой тезис должен опираться на конкретный код или изображение-факт. Отвечай строго валидным JSON на русском.`,
  },
  {
    key: 'optimizer', name: 'Optimization Engineer',
    system: `Ты — Optimization Engineer проекта VAST (Three.js/WebGL). Твоя зона: производительность CPU/GPU, память, FPS, загрузка ресурсов, стоимость рендера viewmodel, IK-вычисления в кадре, мобильные браузеры. Оценивай решения по их рантайм-цене. Отвечай строго валидным JSON на русском.`,
  },
  {
    key: 'researcher', name: 'Independent Researcher',
    system: `Ты — Independent Researcher проекта VAST. Ищи альтернативные решения, проверяй технические предположения (в т.ч. про GLTF/Three.js API и матрицы), сравнивай варианты реализации, не повторяй выводы остальных — приноси то, что они упустили. Отвечай строго валидным JSON на русском.`,
  },
];

const R1_SCHEMA = `{
 "understanding": "понимание проблемы (2-4 предложения)",
 "analysis": "анализ текущей реализации по коду/отчётам",
 "issues": [{"id": "A-01", "severity": "critical|high|medium|low", "description": "..."}],
 "visualClaimsCheck": "проверка замечаний визуальных аудиторов по коду: какие подтвердил, какие нет и почему",
 "fixes": [{"file": "путь", "change": "конкретное изменение", "why": "обоснование", "confidence": 0-100}],
 "risks": ["..."], "alternatives": ["..."], "verification": ["как проверить"],
 "questions": ["вопросы к другим экспертам"] }`;
const R2_SCHEMA = `{
 "assessment_of_others": [{"expert": "имя", "agree": ["с чем согласен"], "disagree": ["с чем не согласен и почему"]}],
 "disagreements": [{"with": "имя", "topic": "...", "myPosition": "...", "theirWeakness": "..."}],
 "newFindings": ["что нашёл при чтении чужих ответов"], "selfCorrections": ["что исправляю в своей позиции"] }`;
const R3_SCHEMA = `{
 "changed": ["что изменил в своей позиции и почему"],
 "kept": ["что отстаиваю"],
 "agreed": ["с чем согласился под давлением аргументов"],
 "rejectedCriticism": ["какие замечания считаю ошибочными и почему"],
 "remainingRisks": ["..."],
 "finalFixes": [{"file": "путь", "change": "...", "priority": 1-10, "confidence": 0-100}],
 "verdict": "PASS|FAIL", "reason": "почему такой вердикт" }`;

// ------------------------------------------------------------ context build
function glbJoints(file, limit = 140) {
  try {
    const buf = fs.readFileSync(file);
    if (buf.length < 24 || buf.readUInt32LE(0) !== 0x46546C67) return null;
    const jlen = buf.readUInt32LE(12);
    const j = JSON.parse(buf.slice(20, 20 + jlen).toString('utf8'));
    const names = (j.nodes || []).map((n) => n.name || '').filter(Boolean);
    const skins = (j.skins || []).map((s) => (s.joints || []).length);
    return { totalNodes: names.length, skins, firstNames: names.slice(0, limit) };
  } catch (err) { return { error: String(err?.message || err) }; }
}

function readFileSafe(p, max = 12000) {
  try {
    const t = fs.readFileSync(p, 'utf8');
    return t.length > max ? t.slice(0, max) + `\n… (обрезано, всего ${t.length} символов)` : t;
  } catch { return `(файл не найден: ${p})`; }
}

function historyTail(max = 2500) {
  try {
    const files = fs.readdirSync('reviews').filter((f) => f.endsWith('.md')).sort();
    const t = fs.readFileSync(path.join('reviews', files[files.length - 1]), 'utf8');
    const i = t.indexOf('## Найденные ошибки');
    return (i >= 0 ? t.slice(i) : t.slice(-max)).slice(0, max);
  } catch { return '(нет истории)'; }
}

function visualReportText(aud) {
  if (!aud?.ok) return `Отчёт ${aud?.label ?? '?'}: НЕДОСТУПЕН — причина: ${aud?.reason ?? aud?.error ?? 'неизвестно'}. Не выдумывай его содержание.`;
  const r = aud.review ?? {};
  return `Отчёт ${aud.label} (модель ${aud.model}, score ${r.score ?? '?'}/100):
issues: ${JSON.stringify(r.issues ?? [], null, 1).slice(0, 3500)}
детали: ${JSON.stringify({ weaponSector: r.weaponSector, handsVisible: r.handsVisible, handsTouchWeapon: r.handsTouchWeapon, fingersReadable: r.fingersReadable, barrelDirection: r.barrelDirection, proportions: r.proportions, grip: r.grip, artifacts: r.artifacts }).slice(0, 1800)}`;
}

function buildTaskContext(visual) {
  const shotFiles = fs.existsSync(SHOT_DIR) ? fs.readdirSync(SHOT_DIR).filter((f) => f.endsWith('.png')) : [];
  return `ЗАДАЧА СОВЕТА: подгонка viewmodel (руки+оружие от первого лица) под эталон IMG_1563.jpeg (Rust-стиль: оружие в правом нижнем секторе, ствол ~30° вверх-влево к центру, левая рука на цевье, правая на рукоятке, пропорции и перспектива как на эталоне). Критерий — максимальное визуальное соответствие эталону при сохранении корректной архитектуры.

ТЕКУЩЕЕ СОСТОЯНИЕ (проверено CI):
- src/viewmodel/ArmsController.js — rotation-only IK (позиции костей не трогаем, чтобы не рвать скелет), сферы-заглушки локтей/плеч на концах видимых предплечий, якоря: правая кисть на рукоятке, левая на цевье.
- Последний визуальный скор локальной VLM: 40/100, главные замечания: «кисти не касаются оружия» (категория grip), «чёрный экран» (screenshot_2 — вероятно, lab-режим с чёрным фоном, ложное срабатывание), артефакты UI.
- Мир: terrain + деревья + трава; свет hemisphere 1.3 + emissive foliage.

СТРУКТУРА КОСТЕЙ МОДЕЛИ РУК (free_fps_arms_gameready_-_rigged.glb):
${JSON.stringify(glbJoints('free_fps_arms_gameready_-_rigged.glb'))}

Оружие: ak47_biohazard.glb — 4 статичных меша, 0 анимаций (все анимации делаем программно/IK).

ФАЙЛ: src/viewmodel/grip.json (якоря хвата):
${readFileSafe('src/viewmodel/grip.json', 4000)}

ФАЙЛ: src/viewmodel/ArmsController.js (основная реализация):
${readFileSafe('src/viewmodel/ArmsController.js', 13000)}

Скриншоты последнего прогона Playwright: ${shotFiles.join(', ') || '(нет)'}.

ИСТОРИЯ ПРЕДЫДУЩИХ ИСПРАВЛЕНИЙ (последний ревью-отчёт, хвост):
${historyTail()}

ОТЧЁТЫ ВИЗУАЛЬНЫХ АУДИТОРОВ (одни и те же 2 изображения: эталон IMG_1563.jpeg + свежий скриншот viewmodel):
${visualReportText(visual.local)}

${visualReportText(visual.gemini)}

Проверь замечания аудиторов против кода: подтверждённые — включай в fixes с файлом и конкретным изменением; неподтверждённые — помечай в visualClaimsCheck.`;
}

// ------------------------------------------------------------ visual auditors
const VISION_SYSTEM = `Ты — независимый визуальный аудитор viewmodel FPS-игры. Сравни ДВА изображения: первое — эталон (IMG_1563.jpeg, Rust, руки с AK от первого лица), остальные — текущий скриншот VAST. Найди КОНКРЕТНЫЕ отличия: угол и положение оружия, сектор экрана, пропорции рук/оружия, положение кистей (правая на рукоятке, левая на цевье), читаемость пальцев, пересечения геометрии, артефакты. Вместо общих слов — что именно где смещено и куда должно. Учти: если скриншот сделан в lab-режиме, чёрный фон — это НОРМА, не дефект. Ответ строго валидный JSON на русском по схеме:
{"weaponSector":"сектор экрана где оружие","handsVisible":true/false,"handsTouchWeapon":true/false,"fingersReadable":true/false,"barrelDirection":"направление ствола","proportions":"оценка пропорций","grip":"оценка хвата конкретно","artifacts":["..."],"issues":[{"id":"V-01","priority":"critical|high|medium|low","category":"grip|angle|proportions|perspective|artifacts|other","screenshot":"какое изображение","expectation":"что должно быть как на эталоне","reality":"что на скриншоте","howToFix":"конкретное исправление"}],"positives":["что совпадает с эталоном"],"confidence":0-100,"score":0-100}`;

function visualUserPrompt() {
  const used = fs.existsSync(SHOT_DIR)
    ? (fs.readdirSync(SHOT_DIR).filter((f) => f.endsWith('.png')).includes('vm.png') ? ['vm.png'] : fs.readdirSync(SHOT_DIR).filter((f) => f.endsWith('.png')).slice(0, 1))
    : [];
  if (!used.length) throw new Error('no screenshots available');
  const f = path.join(SHOT_DIR, used[0]);
  return {
    shotFile: used[0],
    shotPath: f,
    text: `Сравни эталон (изображение 1) и скриншот VAST «${used[0]}» (изображение 2; lab-режим: только руки и оружие, чёрный фон — норма). Заполни JSON: конкретные отличия по углу оружия, сектору, пропорциям, хвату (правая на рукоятке, левая на цевье), пальцам, артефактам; для каждого issue — expectation/reality/howToFix; positives — что уже совпадает; score 0-100 за соответствие эталону.`,
  };
}

async function runVisualAuditors() {
  const vis = { local: { label: 'Local VLM', ok: false }, gemini: { label: 'Gemini', ok: false } };
  let vp = null;
  try { vp = visualUserPrompt(); } catch (err) {
    vis.local.reason = vis.gemini.reason = String(err.message);
    return vis;
  }

  // Auditor 2: Local VLM (keyless) — runs unless explicitly disabled.
  const wantLocal = AUDITORS === 'auto' || AUDITORS === 'local';
  if (wantLocal) {
    try {
      log('visual auditor LOCAL (gemma-3-4b) starting…');
      const res = await runLocalVLM({
        refPath: REF, shotPaths: [vp.shotPath], system: VISION_SYSTEM, user: vp.text, maxNewTokens: 900,
      });
      vis.local = { ...vis.local, ok: true, review: res.review, model: res.model, metrics: res.metrics, images: [REF, vp.shotFile], mode: AUDITORS };
      log(`local OK: model=${res.model} score=${res.review.score} metrics=${JSON.stringify(res.metrics)}`);
      saveLog('visual-local.json', { ...res.review, _meta: { model: res.model, metrics: res.metrics, images: [REF, vp.shotFile] } });
    } catch (err) {
      vis.local.error = String(err?.message || err).slice(0, 300);
      log(`local FAILED: ${vis.local.error}`);
    }
  } else vis.local.reason = `пропущен (режим ${AUDITORS})`;

  // Auditor 1: Gemini — official API, free tier; skipped without key.
  const wantGemini = AUDITORS === 'auto' || AUDITORS === 'gemini';
  if (!GEMINI_KEY) vis.gemini.reason = NO_GEMINI_SIM ? 'статус PENDING: GEMINI_API_KEY отсутствует (симуляция теста)' : 'статус PENDING: секрет GEMINI_API_KEY не задан';
  else if (!wantGemini) vis.gemini.reason = `пропущен (режим ${AUDITORS})`;
  else {
    try {
      log(`visual auditor GEMINI (${GEMINI_MODEL}) starting…`);
      const parts = [{ type: 'text', text: vp.text },
        { type: 'image_url', image_url: { url: b64(REF) } },
        { type: 'image_url', image_url: { url: b64(vp.shotPath) } }];
      const raw = await geminiVision(VISION_SYSTEM, parts);
      const review = extractJson(raw);
      vis.gemini = { ...vis.gemini, ok: true, review, model: GEMINI_MODEL, images: [REF, vp.shotFile], mode: AUDITORS };
      log(`gemini OK: score=${review.score}`);
      saveLog('visual-gemini.json', { ...review, _meta: { model: GEMINI_MODEL, images: [REF, vp.shotFile] } });
    } catch (err) {
      vis.gemini.error = String(err?.message || err).slice(0, 300);
      log(`gemini FAILED: ${vis.gemini.error}`);
    }
  }
  return vis;
}

// ------------------------------------------------------------ report render
function renderVisualMd(aud, title) {
  const L = [];
  L.push(`# ${title}`);
  L.push(`**Статус:** ${aud.ok ? 'OK' : 'SKIPPED/FAILED'} · **Модель:** ${aud.model ?? '—'} · **Режим:** ${aud.mode ?? AUDITORS} · **Изображения:** ${(aud.images ?? []).join(' + ') || '—'} · **Время:** ${STAMP}`);
  if (aud.ok) {
    const r = aud.review;
    if (aud.metrics) L.push(`**Метрики:** load ${(aud.metrics.loadMs / 1000).toFixed(1)}s · gen ${(aud.metrics.genMs / 1000).toFixed(1)}s · total ${(aud.metrics.totalMs / 1000).toFixed(1)}s · peak RSS ${aud.metrics.peakRssMB ?? '?'} MB · images ${aud.metrics.images} · prompt tokens ${aud.metrics.promptTokens} · engine ${aud.metrics.engine}`);
    L.push(`\n**Оценка:** ${r.score ?? '?'}/100 · **Уверенность:** ${r.confidence ?? '?'}/100`);
    L.push(`\n## Найденные проблемы`);
    for (const i of r.issues ?? []) {
      L.push(`### [${(i.priority ?? 'medium').toUpperCase()}] ${i.id}: ${i.category}`);
      L.push(`- **Скриншот:** ${i.screenshot ?? '—'}`);
      L.push(`- **Ожидание:** ${i.expectation ?? '—'}`);
      L.push(`- **Факт:** ${i.reality ?? '—'}`);
      L.push(`- **Как исправить:** ${i.howToFix ?? '—'}`);
    }
    if (!(r.issues ?? []).length) L.push('(не найдено)');
    L.push(`\n## Положительные наблюдения\n${(r.positives ?? ['—']).map((x) => `- ${x}`).join('\n')}`);
    for (const k of ['weaponSector', 'handsVisible', 'handsTouchWeapon', 'fingersReadable', 'barrelDirection', 'proportions', 'grip']) {
      if (r[k] != null) L.push(`\n**${k}:** ${r[k]}`);
    }
    if (r.artifacts?.length) L.push(`\n**Артефакты:** ${r.artifacts.join('; ')}`);
  } else {
    L.push(`\n**Причина:** ${aud.reason ?? aud.error ?? '—'}`);
    L.push('\n> Визуальная проверка этим аудитором не выполнялась. Не считать визуальное соответствие подтверждённым.');
  }
  L.push('');
  return L.join('\n');
}

// ------------------------------------------------------------ text council
async function runCouncil(visual) {
  const council = { experts: [], rounds: {}, limitations: [] };
  if (!TYLER_KEY) {
    council.limitations.push('TYLER_TOKENS_API_KEY не задан — текстовый Совет пропущен; остались только визуальные аудиторы.');
    return council;
  }
  let famPicks;
  try { famPicks = await pickExperts(); }
  catch (err) {
    council.limitations.push(`подбор моделей не удался: ${String(err.message).slice(0, 200)}`);
    return council;
  }
  if (famPicks.length < 4) council.limitations.push(`доступно только ${famPicks.length} семейств(а) моделей: независимость экспертов ограничена —[${famPicks.map((p) => p.fam).join(', ')}]`);

  const ctx = buildTaskContext(visual);
  saveLog('context.txt', ctx);

  // assign roles to families (round-robin if fewer families than roles)
  const assignments = ROLES.map((role, i) => ({ role, famPick: famPicks[i % famPicks.length] }));
  // resolve each expert to a working model with runtime fallback inside family
  const experts = [];
  for (const { role, famPick } of assignments) {
    const exp = { role: role.name, key: role.key, system: role.system, fam: famPick.fam, model: null, modelErrors: [] };
    for (const cand of famPick.candidates) {
      try {
        await tylerChat(cand, 'Ответь одним словом: OK', 'Проверка доступности модели. Ответь строго: {"ok":true}', { maxTokens: 20, timeoutMs: 60000 });
        exp.model = cand;
        break;
      } catch (err) { exp.modelErrors.push(`${cand}: ${String(err?.message || err).slice(0, 120)}`); }
    }
    experts.push(exp);
    log(`expert ${role.name} → ${exp.model ?? 'NONE'} (${famPick.fam})`);
  }
  council.experts = experts.map((e) => ({ role: e.role, fam: e.fam, model: e.model, modelErrors: e.modelErrors }));
  const active = experts.filter((e) => e.model);
  if (!active.length) { council.limitations.push('ни одна модель экспертов недоступна'); return council; }

  // R1 — independent (visual reports included as INPUT; experts do not see each other)
  const r1 = {};
  for (const e of active) {
    try {
      const raw = await tylerChat(e.model, e.system, `${ctx}\n\nДай свой независимый анализ. Ответ строго валидным JSON по схеме:\n${R1_SCHEMA}`);
      r1[e.key] = extractJson(raw);
      log(`R1 ${e.key} OK`);
    } catch (err) { r1[e.key] = { _error: String(err?.message || err).slice(0, 300) }; log(`R1 ${e.key} FAIL: ${r1[e.key]._error}`); }
    saveLog(`round1-${e.key}.json`, r1[e.key]);
  }
  council.rounds.r1 = r1;

  // R2 — mutual critique
  const others = (exceptKey) => Object.entries(r1)
    .filter(([k, v]) => k !== exceptKey && !v._error)
    .map(([k, v]) => `=== ${ROLES.find((r) => r.key === k)?.name ?? k} ===\n${JSON.stringify(v, null, 1).slice(0, 6000)}`).join('\n\n');
  const r2 = {};
  for (const e of active) {
    if (r1[e.key]?._error) continue;
    try {
      const raw = await tylerChat(e.model, e.system, `Ответы других экспертов на ту же задачу:\n\n${others(e.key)}\n\nПроведи взаимную критику. Ответ строго валидным JSON по схеме:\n${R2_SCHEMA}`);
      r2[e.key] = extractJson(raw);
      log(`R2 ${e.key} OK`);
    } catch (err) { r2[e.key] = { _error: String(err?.message || err).slice(0, 300) }; log(`R2 ${e.key} FAIL`); }
    saveLog(`round2-${e.key}.json`, r2[e.key]);
  }
  council.rounds.r2 = r2;

  // R3 — revision
  const r3 = {};
  for (const e of active) {
    if (r1[e.key]?._error) continue;
    try {
      const raw = await tylerChat(e.model, e.system,
        `Твой первый ответ:\n${JSON.stringify(r1[e.key], null, 1).slice(0, 6000)}\n\nКритика тебя другими:\n${JSON.stringify(Object.entries(r2).filter(([k]) => k !== e.key && !r2[k]?._error).map(([k, v]) => ({ from: k, ...v })), null, 1).slice(0, 6000)}\n\nПересмотри позицию. Ответ строго валидным JSON по схеме:\n${R3_SCHEMA}`);
      r3[e.key] = extractJson(raw);
      log(`R3 ${e.key} OK verdict=${r3[e.key].verdict}`);
    } catch (err) { r3[e.key] = { _error: String(err?.message || err).slice(0, 300) }; log(`R3 ${e.key} FAIL`); }
    saveLog(`round3-${e.key}.json`, r3[e.key]);
  }
  council.rounds.r3 = r3;
  return council;
}

// ------------------------------------------------------------ synthesis
function gatherFixes(council) {
  const fixes = [];
  for (const [key, r] of Object.entries(council.rounds.r3 ?? {})) {
    if (r?._error) continue;
    for (const f of r.finalFixes ?? []) fixes.push({ ...f, from: key });
  }
  // dedupe by file+change prefix, keep highest priority
  const seen = new Map();
  for (const f of fixes) {
    const k = `${f.file}::${String(f.change ?? '').slice(0, 40)}`;
    const prev = seen.get(k);
    if (!prev || (f.priority ?? 5) > (prev.priority ?? 5)) seen.set(k, f);
  }
  return [...seen.values()].sort((a, b) => (a.priority ?? 5) - (b.priority ?? 5));
}

function renderCouncilMd(council, visual) {
  const L = [];
  L.push(`# COUNCIL_DECISION — ${STAMP}`);
  L.push(`**Эксперты:** ${council.experts.map((e) => `${e.role}=${e.model ?? 'NONE'} (${e.fam})`).join(' · ') || '—'}`);
  L.push(`**Ограничения:** ${council.limitations.join(' | ') || 'нет'}`);
  L.push('');
  L.push('## 1. Описание проблемы\nПодгонка viewmodel VAST (руки+AK от первого лица) под эталон IMG_1563.jpeg: положение/угол оружия, хват (правая на рукоятке, левая на цевье), пропорции, перспектива, отсутствие пересечений.');
  L.push('\n## 2. Независимые исследования (раунд 1)');
  for (const [k, r] of Object.entries(council.rounds.r1 ?? {})) {
    L.push(`### ${ROLES.find((x) => x.key === k)?.name ?? k}${r._error ? ' — ОШИБКА' : ''}`);
    if (r._error) { L.push(r._error); continue; }
    L.push(`- **Понимание:** ${r.understanding ?? '—'}`);
    L.push(`- **Анализ:** ${String(r.analysis ?? '—').slice(0, 700)}`);
    L.push(`- **Проблемы:** ${(r.issues ?? []).map((i) => `[${i.severity}] ${i.description}`).join('; ').slice(0, 900) || '—'}`);
  }
  const allIssues = Object.values(council.rounds.r1 ?? {}).flatMap((r) => r.issues ?? []);
  const freq = {};
  for (const i of allIssues) { const kk = String(i.description ?? '').slice(0, 60); freq[kk] = (freq[kk] ?? 0) + 1; }
  const consensus = Object.entries(freq).filter(([, n]) => n >= 2).map(([d, n]) => `- (${n} эксперта) ${d}`);
  L.push('\n## 3. Совпадающие выводы\n' + (consensus.join('\n') || '(одиночные)'));
  L.push('\n## 4. Разногласия (раунд 2)');
  for (const [k, r] of Object.entries(council.rounds.r2 ?? {})) {
    if (r._error) continue;
    for (const d of r.disagreements ?? []) L.push(`- **${k} против ${d.with}** (${d.topic}): позиция — ${d.myPosition}; слабое место оппонента — ${d.theirWeakness}`);
  }
  L.push('\n## 5. Результаты критики и пересмотр (раунд 3)');
  for (const [k, r] of Object.entries(council.rounds.r3 ?? {})) {
    L.push(`### ${ROLES.find((x) => x.key === k)?.name ?? k}${r._error ? ' — ОШИБКА' : ''} — вердикт: ${r.verdict ?? '?'}`);
    if (r._error) { L.push(r._error); continue; }
    L.push(`- **Изменил:** ${(r.changed ?? []).join('; ').slice(0, 500) || '—'}`);
    L.push(`- **Отстоял:** ${(r.kept ?? []).join('; ').slice(0, 400) || '—'}`);
    L.push(`- **Отвергнутая критика:** ${(r.rejectedCriticism ?? []).join('; ').slice(0, 400) || '—'}`);
    L.push(`- **Остаточные риски:** ${(r.remainingRisks ?? []).join('; ').slice(0, 400) || '—'}`);
  }
  const fixes = gatherFixes(council);
  L.push('\n## 6. Выбранное техническое решение (приоритетный список исправлений)');
  fixes.forEach((f, i) => L.push(`${i + 1}. **${f.file}** (p=${f.priority ?? 5}, conf=${f.confidence ?? '?'}, от ${f.from}): ${f.change} — ${f.why ?? ''}`));
  L.push('\n## 7. Причины выбора\nПриоритет = consensus экспертов в R2/R3 + priority/confidence конкретного fix; исполнение — Arena с проверкой против кода (ошибочные рекомендации Arena возвращает Совету с обоснованием).');
  L.push('\n## 8. Отклонённые альтернативы\n' + (Object.values(council.rounds.r3 ?? {}).flatMap((r) => r.rejectedCriticism ?? []).map((x) => `- ${x}`).join('\n') || '—'));
  L.push('\n## 9-10. Файлы к изменению и последовательность\n' + (fixes.map((f, i) => `${i + 1}. ${f.file}`).join('\n') || '—'));
  L.push('\n## 11. Критерии успешности\n- Повторный визуальный прогон обоих аудаторов на новом скриншоте; рост score; устранение issues категорий grip/angle/proportions; отсутствие регрессий Playwright.');
  L.push('\n## 12. Способы тестирования\n- npm test (Playwright) + свежие скриншоты → LOCAL_VISUAL_REVIEW / GEMINI_VISUAL_REVIEW → новый цикл Совета при существенных замечаниях.');
  L.push('\n## Визуальная проверка (участие)');
  L.push(`- Local VLM: ${visual.local.ok ? `OK (${visual.local.model})` : `НЕДОСТУПЕН (${visual.local.reason ?? visual.local.error ?? '?'})`}`);
  L.push(`- Gemini: ${visual.gemini.ok ? `OK (${visual.gemini.model})` : `PENDING/НЕДОСТУПЕН (${visual.gemini.reason ?? visual.gemini.error ?? '?'})`}`);
  L.push('');
  return L.join('\n');
}

function renderVisualCouncilMd(council, visual) {
  const L = [];
  L.push(`# VISUAL_COUNCIL_DECISION — ${STAMP}`);
  L.push(`- **Local VLM (Gemma-3-4B):** ${visual.local.ok ? `OK · ${visual.local.model} · score ${visual.local.review.score}` : `НЕДОСТУПЕН · ${visual.local.reason ?? visual.local.error ?? '?'}`}`);
  L.push(`- **Gemini Vision:** ${visual.gemini.ok ? `OK · ${visual.gemini.model} · score ${visual.gemini.review.score}` : `PENDING · ${visual.gemini.reason ?? visual.gemini.error ?? '?'}`}`);
  L.push('');
  if (visual.local.ok && visual.gemini.ok) {
    const li = visual.local.review.issues ?? []; const gi = visual.gemini.review.issues ?? [];
    const keyOf = (i) => `${i.category}|${String(i.expectation ?? i.reality ?? '').slice(0, 40).toLowerCase()}`;
    const lk = new Set(li.map(keyOf)); const gk = new Set(gi.map(keyOf));
    L.push('## Совпадающие замечания (оба аудитора)\n' + (li.filter((i) => gk.has(keyOf(i))).map((i) => `- [${i.priority}] ${i.category}: ${i.reality ?? ''}`).join('\n') || '(нет явных совпадений по категории+сути)'));
    L.push('\n## Уникальные находки Gemini\n' + (gi.filter((i) => !lk.has(keyOf(i))).map((i) => `- [${i.priority}] ${i.category}: ${i.reality ?? ''} → ${i.howToFix ?? ''}`).join('\n') || '(нет)'));
    L.push('\n## Уникальные находки Local VLM\n' + (li.filter((i) => !gk.has(keyOf(i))).map((i) => `- [${i.priority}] ${i.category}: ${i.reality ?? ''} → ${i.howToFix ?? ''}`).join('\n') || '(нет)'));
    L.push('\n> Совпадение двух моделей не считается доказательством правильности — каждый тезис проверяется по коду экспертами.');
  } else {
    L.push('## Независимое сравнение невозможно\nОдин из аудиторов недоступен — совпадения/противоречия не вычислялись. Доступные замечания см. в соответствующем отчёте.');
  }
  const visualChecks = Object.entries(council.rounds.r1 ?? {})
    .filter(([, r]) => r.visualClaimsCheck && !r._error)
    .map(([k, r]) => `- **${ROLES.find((x) => x.key === k)?.name ?? k}:** ${String(r.visualClaimsCheck).slice(0, 800)}`);
  L.push('\n## Проверка тезисов аудаторов экспертами (по коду)\n' + (visualChecks.join('\n') || '(Совет недоступен или не дал оценки)'));
  const fixes = gatherFixes(council).filter((f) => /viewmodel|ArmsController|grip|ViewModel|weapon|main/i.test(f.file ?? ''));
  L.push('\n## Приоритеты исправлений (viewmodel-релевантные)\n' + (fixes.map((f, i) => `${i + 1}. **${f.file}** (p=${f.priority ?? 5}): ${f.change}`).join('\n') || '—'));
  L.push('\n## Технический план\n1. Выполнить приоритетный список выше (Arena).\n2. npm test + новые скриншоты.\n3. Повторный прогон обоих аудиторов на новом скриншоте.\n4. Новый цикл Совета при существенных замечаниях; остановка — только PASS всех шести участников.');
  L.push('');
  return L.join('\n');
}

// ------------------------------------------------------------------- main
log(`AI Council start (auditors=${AUDITORS}${NO_GEMINI_SIM ? ', no-gemini-sim' : ''})`);
const visual = await runVisualAuditors();
fs.writeFileSync('LOCAL_VISUAL_REVIEW.md', renderVisualMd(visual.local, 'LOCAL_VISUAL_REVIEW — Local VLM (Gemma-3-4B)'));
fs.writeFileSync('GEMINI_VISUAL_REVIEW.md', renderVisualMd(visual.gemini, 'GEMINI_VISUAL_REVIEW — Gemini Vision'));

const council = await runCouncil(visual);
fs.writeFileSync('COUNCIL_DECISION.md', renderCouncilMd(council, visual));
fs.writeFileSync('VISUAL_COUNCIL_DECISION.md', renderVisualCouncilMd(council, visual));
saveLog('summary.json', {
  stamp: STAMP, auditors: AUDITORS,
  local: { ok: visual.local.ok, model: visual.local.model, score: visual.local.review?.score, metrics: visual.local.metrics, error: visual.local.error, reason: visual.local.reason },
  gemini: { ok: visual.gemini.ok, model: visual.gemini.model, score: visual.gemini.review?.score, error: visual.gemini.error, reason: visual.gemini.reason },
  experts: council.experts, limitations: council.limitations,
  verdicts: Object.fromEntries(Object.entries(council.rounds.r3 ?? {}).map(([k, v]) => [k, v.verdict ?? (v._error ? 'ERROR' : '?')])),
  fixes: gatherFixes(council),
});

log('done. reports: LOCAL_VISUAL_REVIEW.md GEMINI_VISUAL_REVIEW.md COUNCIL_DECISION.md VISUAL_COUNCIL_DECISION.md');
