// Schnelle KI-Schätzung: Google Gemini, OpenAI (ChatGPT) & Anthropic (Claude) mit AbortController & Timeout
import { getCache, setCache } from './db.js';

export const AI_MODELS = {
  gemini: [
    { id: 'gemini-flash-latest', name: 'Gemini Flash (Free / Schnell – empfohlen)' },
    { id: 'gemini-flash-lite-latest', name: 'Gemini Flash-Lite (Ultra-Schnell)' },
    { id: 'gemini-pro-latest', name: 'Gemini Pro (Paid / Höchste Genauigkeit)' },
  ],
  openai: [
    { id: 'gpt-4o-mini', name: 'GPT-4o mini (Schnell & günstig)' },
    { id: 'gpt-4o', name: 'GPT-4o (Paid / Höchste Genauigkeit)' },
  ],
  claude: [
    { id: 'claude-3-5-haiku-latest', name: 'Claude 3.5 Haiku (Schnell & günstig)' },
    { id: 'claude-sonnet-4-20250514', name: 'Claude Sonnet (Paid / Höchste Genauigkeit)' },
  ],
};

function fetchWithTimeout(url, options, externalSignal, timeoutMs = 45000) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', () => {
        clearTimeout(timer);
        controller.abort();
      }, { once: true });
    }
  }
  return fetch(url, { ...options, signal: controller.signal })
    .catch((err) => {
      if (timedOut) throw new Error('Zeitüberschreitung (45 Sek.) – bitte erneut versuchen.');
      throw err;
    })
    .finally(() => clearTimeout(timer));
}

function buildPrompt(description, hasImage) {
  return hasImage
    ? `Du bist ein präziser Ernährungs-Assistent für Deutschland.
Analysiere dieses Foto (Teller mit Essen ODER Supermarkt-Kassenbon).
${description ? `Zusatzhinweis des Nutzers: "${description}"` : ''}
Zerlege alle erkennbaren Lebensmittel in einzelne Positionen mit realistischen Grammzahlen und Nährwerten (kcal, Protein, Kohlenhydrate, Fett).

Antworte ausschließlich als gültiges JSON:
{"items":[{"name":"Gemüseschnitzel","amountLabel":"1 Stk (150 g)","grams":150,"kcal":310,"protein":11.0,"carbs":28.0,"fat":16.5}]}`
    : `Du bist ein präziser Ernährungs-Assistent für Deutschland.
Zerlege die folgende Essensbeschreibung in einzelne Positionen und schätze realistische Portionsgrößen sowie Nährwerte (kcal, Protein, Kohlenhydrate, Fett).

Beschreibung: "${description}"

Antworte ausschließlich als gültiges JSON:
{"items":[{"name":"Gemüseschnitzel","amountLabel":"1 Stk (150 g)","grams":150,"kcal":310,"protein":11.0,"carbs":28.0,"fat":16.5}]}`;
}

function normalizeItems(rawText) {
  const cleaned = String(rawText || '').replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
  const parsed = JSON.parse(cleaned);
  const items = Array.isArray(parsed?.items) ? parsed.items : [];
  return items.map((it) => ({
    name: String(it.name || 'Eintrag').trim(),
    amountLabel: String(it.amountLabel || `${Math.round(Number(it.grams) || 100)} g`),
    grams: Math.round(Number(it.grams) || 0),
    kcal: Math.round(Number(it.kcal) || 0),
    protein: Math.round((Number(it.protein) || 0) * 10) / 10,
    carbs: Math.round((Number(it.carbs) || 0) * 10) / 10,
    fat: Math.round((Number(it.fat) || 0) * 10) / 10,
  }));
}

export async function compressImageToBase64(file, maxDim = 800) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const scale = maxDim / Math.max(width, height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d').drawImage(img, 0, 0, width, height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.76);
      resolve(dataUrl.split(',')[1]);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Bild konnte nicht gelesen werden.'));
    };
    img.src = url;
  });
}

async function callGemini(model, parts, apiKey, signal, useThinkingZero = true) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const genConfig = {
    responseMimeType: 'application/json',
    temperature: 0.2,
  };
  if (useThinkingZero && model.includes('flash')) {
    genConfig.thinkingConfig = { thinkingBudget: 0 };
  }
  return fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts }], generationConfig: genConfig }),
    },
    signal
  );
}

async function callOpenAI(model, prompt, imageBase64, apiKey, signal) {
  const content = imageBase64
    ? [
        { type: 'text', text: prompt },
        { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${imageBase64}` } },
      ]
    : prompt;
  const res = await fetchWithTimeout(
    'https://api.openai.com/v1/chat/completions',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey.trim()}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [{ role: 'user', content }],
      }),
    },
    signal
  );
  if (!res.ok) throw new Error(`OpenAI Fehler (${res.status}) – API-Key oder Guthaben prüfen.`);
  const data = await res.json();
  return data?.choices?.[0]?.message?.content || '';
}

async function callClaude(model, prompt, imageBase64, apiKey, signal) {
  const content = imageBase64
    ? [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: imageBase64 } },
        { type: 'text', text: prompt },
      ]
    : [{ type: 'text', text: prompt }];
  const res = await fetchWithTimeout(
    'https://api.anthropic.com/v1/messages',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey.trim(),
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model,
        max_tokens: 1024,
        temperature: 0.2,
        messages: [{ role: 'user', content }],
      }),
    },
    signal
  );
  if (!res.ok) throw new Error(`Claude Fehler (${res.status}) – API-Key oder Guthaben prüfen.`);
  const data = await res.json();
  return data?.content?.[0]?.text || '';
}

export async function estimateMealWithAI(description, apiKey, options = {}) {
  const { imageBase64 = null, aiConfig = null, signal = null } = options;
  const provider = aiConfig?.provider || 'gemini';
  const model = aiConfig?.model || 'gemini-flash-latest';

  const cacheKey = !imageBase64 ? `ai:${provider}:${model}:${description.trim().toLowerCase()}` : null;
  if (cacheKey) {
    const cached = await getCache(cacheKey);
    if (Array.isArray(cached) && cached.length > 0) return cached.map((x) => ({ ...x }));
  }

  const prompt = buildPrompt(description, Boolean(imageBase64));

  if (provider === 'openai') {
    const key = (aiConfig?.openaiKey || '').trim();
    if (!key) throw new Error('Bitte trage deinen OpenAI API-Key unter „Mehr → KI-Schätzung“ ein.');
    const raw = await callOpenAI(model, prompt, imageBase64, key, signal);
    const items = normalizeItems(raw);
    if (cacheKey && items.length > 0) await setCache(cacheKey, items);
    return items;
  }

  if (provider === 'claude') {
    const key = (aiConfig?.claudeKey || '').trim();
    if (!key) throw new Error('Bitte trage deinen Anthropic (Claude) API-Key unter „Mehr → KI-Schätzung“ ein.');
    const raw = await callClaude(model, prompt, imageBase64, key, signal);
    const items = normalizeItems(raw);
    if (cacheKey && items.length > 0) await setCache(cacheKey, items);
    return items;
  }

  // Standard: Google Gemini
  const key = String(apiKey || '').trim();
  if (!key) {
    throw new Error('Bitte trage zuerst deinen kostenlosen Gemini API-Key unter „Mehr → KI-Schätzung“ ein.');
  }

  const parts = imageBase64
    ? [{ text: prompt }, { inline_data: { mime_type: 'image/jpeg', data: imageBase64 } }]
    : [{ text: prompt }];

  let usedModel = model;
  let res = await callGemini(usedModel, parts, key, signal, true);

  if (res.status === 400) {
    res = await callGemini(usedModel, parts, key, signal, false);
  }

  if (res.status === 503 || res.status === 429) {
    usedModel = 'gemini-flash-lite-latest';
    res = await callGemini(usedModel, parts, key, signal, false);
  }

  if (!res.ok) {
    let detail = '';
    try {
      const j = await res.json();
      detail = j?.error?.message || JSON.stringify(j);
    } catch (_) {
      detail = await res.text().catch(() => '');
    }
    throw new Error(`[${usedModel} | HTTP ${res.status}] ${String(detail).slice(0, 180)}`);
  }

  const data = await res.json();
  const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const items = normalizeItems(raw);
  if (cacheKey && items.length > 0) await setCache(cacheKey, items);
  return items;
}
