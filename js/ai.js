// Kostenlose KI-Schätzung: Google Gemini (Text + Foto/Kassenbon) + optionaler Groq/OpenRouter Fallback
import { getCache, setCache } from './db.js';

let cachedModel = 'gemini-flash-latest';

async function findAvailableModel(apiKey) {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`
  );
  if (!res.ok) return null;
  const data = await res.json();
  const models = (data.models || []).filter(
    (m) =>
      Array.isArray(m.supportedGenerationMethods) &&
      m.supportedGenerationMethods.includes('generateContent') &&
      m.name &&
      m.name.includes('gemini')
  );
  const preferred =
    models.find((m) => m.name.includes('flash') && !m.name.includes('lite')) ||
    models.find((m) => m.name.includes('flash')) ||
    models[0];
  return preferred ? preferred.name.replace(/^models\//, '') : null;
}

async function callGemini(model, parts, apiKey) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: 0.2,
      },
    }),
  });
}

async function callFallbackProvider(prompt, fallbackCfg) {
  if (!fallbackCfg || !fallbackCfg.apiKey || fallbackCfg.provider === 'none') return null;
  const isGroq = fallbackCfg.provider === 'groq';
  const url = isGroq
    ? 'https://api.groq.com/openai/v1/chat/completions'
    : 'https://openrouter.ai/api/v1/chat/completions';
  const model = isGroq ? 'llama-3.3-70b-versatile' : 'google/gemini-2.0-flash-exp:free';

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${fallbackCfg.apiKey.trim()}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  if (!res.ok) return null;
  const data = await res.json();
  return data?.choices?.[0]?.message?.content || null;
}

function normalizeItems(rawText) {
  const parsed = JSON.parse(rawText);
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

export async function compressImageToBase64(file, maxDim = 900) {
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
      const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
      resolve(dataUrl.split(',')[1]);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Bild konnte nicht gelesen werden.'));
    };
    img.src = url;
  });
}

export async function estimateMealWithAI(description, apiKey, options = {}) {
  const { imageBase64 = null, fallbackCfg = null } = options;
  const key = String(apiKey || '').trim();
  if (!key) {
    throw new Error('Bitte trage zuerst deinen kostenlosen Gemini API-Key unter „Mehr“ ein.');
  }

  // Kompakter Cache für identische Text-Anfragen (spart API-Quota)
  const cacheKey = !imageBase64 ? `ai:${description.trim().toLowerCase()}` : null;
  if (cacheKey) {
    const cached = await getCache(cacheKey);
    if (Array.isArray(cached) && cached.length > 0) return cached.map((x) => ({ ...x }));
  }

  const prompt = imageBase64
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

  const parts = imageBase64
    ? [{ text: prompt }, { inline_data: { mime_type: 'image/jpeg', data: imageBase64 } }]
    : [{ text: prompt }];

  let res = await callGemini(cachedModel, parts, key);

  if (res.status === 404) {
    const discovered = await findAvailableModel(key);
    if (discovered && discovered !== cachedModel) {
      cachedModel = discovered;
      res = await callGemini(cachedModel, parts, key);
    }
  }

  if (res.status === 503 || res.status === 429) {
    res = await callGemini('gemini-flash-lite-latest', parts, key);
  }

  if (!res.ok && !imageBase64 && fallbackCfg?.apiKey) {
    const fbRaw = await callFallbackProvider(prompt, fallbackCfg);
    if (fbRaw) {
      const fbItems = normalizeItems(fbRaw);
      if (cacheKey && fbItems.length > 0) await setCache(cacheKey, fbItems);
      return fbItems;
    }
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    if (res.status === 400 || res.status === 403) {
      throw new Error('API-Key ungültig oder nicht berechtigt. Bitte unter „Mehr“ prüfen.');
    }
    if (res.status === 429) {
      throw new Error('Kostenloses Minuten-Limit kurz erreicht – bitte in ein paar Sekunden erneut versuchen.');
    }
    throw new Error(`KI-Anfrage fehlgeschlagen (${res.status}): ${errText.slice(0, 120)}`);
  }

  const data = await res.json();
  const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const items = normalizeItems(raw);
  if (cacheKey && items.length > 0) await setCache(cacheKey, items);
  return items;
}
