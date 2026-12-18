// Lokale IndexedDB-Datenbank (zero dependencies, 100 % offline auf dem iPhone)
import { STARTER_FOODS } from './units.js';

const DB_NAME = 'makro-tracker-db';
const DB_VERSION = 3;

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('foods')) {
        db.createObjectStore('foods', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('recipes')) {
        db.createObjectStore('recipes', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('logs')) {
        const logStore = db.createObjectStore('logs', { keyPath: 'id' });
        logStore.createIndex('date', 'date', { unique: false });
      }
      if (!db.objectStoreNames.contains('weights')) {
        db.createObjectStore('weights', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('activities')) {
        db.createObjectStore('activities', { keyPath: 'date' });
      }
      if (!db.objectStoreNames.contains('cache')) {
        db.createObjectStore('cache', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(storeName, mode = 'readonly') {
  return openDB().then((db) => db.transaction(storeName, mode).objectStore(storeName));
}

function promisify(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function initDatabase() {
  const foods = await getAllFoods();
  const existingIds = new Set(foods.map((x) => x.id));
  for (const f of STARTER_FOODS) {
    if (!existingIds.has(f.id)) {
      await saveFood(f);
    }
  }
  const goals = await getGoals();
  if (!goals) {
    await saveGoals({ kcal: 2200, protein: 160, carbs: 240, fat: 70 });
  }
}

// --- Foods ---
export async function getAllFoods() {
  const store = await tx('foods');
  return promisify(store.getAll());
}

export async function saveFood(food) {
  const store = await tx('foods', 'readwrite');
  const item = {
    ...food,
    id: food.id || `food-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    updatedAt: Date.now(),
  };
  await promisify(store.put(item));
  return item;
}

export async function deleteFood(id) {
  const store = await tx('foods', 'readwrite');
  return promisify(store.delete(id));
}

// --- Recipes (Eigene Mahlzeiten) ---
export async function getAllRecipes() {
  const store = await tx('recipes');
  const list = await promisify(store.getAll());
  return list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export async function saveRecipe(recipe) {
  const store = await tx('recipes', 'readwrite');
  const item = {
    ...recipe,
    id: recipe.id || `recipe-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    updatedAt: Date.now(),
  };
  await promisify(store.put(item));
  return item;
}

export async function deleteRecipe(id) {
  const store = await tx('recipes', 'readwrite');
  return promisify(store.delete(id));
}

// --- Logs ---
export async function getLogsByDate(dateStr) {
  const store = await tx('logs');
  const index = store.index('date');
  const list = await promisify(index.getAll(dateStr));
  return list.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
}

export async function getAllLogs() {
  const store = await tx('logs');
  return promisify(store.getAll());
}

export async function saveLog(entry) {
  const store = await tx('logs', 'readwrite');
  const item = {
    ...entry,
    id: entry.id || `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: entry.timestamp || Date.now(),
  };
  await promisify(store.put(item));
  return item;
}

export async function deleteLog(id) {
  const store = await tx('logs', 'readwrite');
  return promisify(store.delete(id));
}

// --- Weights ---
export async function getAllWeights() {
  const store = await tx('weights');
  const list = await promisify(store.getAll());
  return list.sort((a, b) => b.date.localeCompare(a.date));
}

export async function saveWeight(entry) {
  const store = await tx('weights', 'readwrite');
  const item = {
    id: entry.id || `w-${entry.date}-${Date.now()}`,
    date: entry.date,
    kg: Math.round(Number(entry.kg) * 10) / 10,
  };
  await promisify(store.put(item));
  return item;
}

export async function deleteWeight(id) {
  const store = await tx('weights', 'readwrite');
  return promisify(store.delete(id));
}

// --- Settings / Goals ---
export async function getGoals() {
  const store = await tx('settings');
  const res = await promisify(store.get('goals'));
  return res ? res.value : null;
}

export async function saveGoals(goals) {
  const store = await tx('settings', 'readwrite');
  await promisify(store.put({ key: 'goals', value: goals }));
  return goals;
}

export async function getGeminiKey() {
  const store = await tx('settings');
  const res = await promisify(store.get('geminiKey'));
  return res ? res.value : '';
}

export async function saveGeminiKey(apiKey) {
  const store = await tx('settings', 'readwrite');
  await promisify(store.put({ key: 'geminiKey', value: String(apiKey || '').trim() }));
}

export async function getTheme() {
  const store = await tx('settings');
  const res = await promisify(store.get('theme'));
  return res ? res.value : 'oled-emerald';
}

export async function saveTheme(themeId) {
  const store = await tx('settings', 'readwrite');
  await promisify(store.put({ key: 'theme', value: themeId }));
}

export async function getCustomColors() {
  const store = await tx('settings');
  const res = await promisify(store.get('customColors'));
  return res
    ? res.value
    : { bg: '#0d0f12', surface: '#16191f', accent: '#22d3ee', text: '#f5f5f7', intensity: 100 };
}

export async function saveCustomColors(colors) {
  const store = await tx('settings', 'readwrite');
  await promisify(store.put({ key: 'customColors', value: colors }));
}

export async function getProfile() {
  const store = await tx('settings');
  const res = await promisify(store.get('profile'));
  return res ? res.value : null;
}

export async function saveProfile(profile) {
  const store = await tx('settings', 'readwrite');
  await promisify(store.put({ key: 'profile', value: profile }));
}

// --- Activities (Verbrannte Kalorien pro Tag) ---
export async function getActivityByDate(dateStr) {
  const store = await tx('activities');
  const res = await promisify(store.get(dateStr));
  return res ? Number(res.kcal) || 0 : 0;
}

export async function getAllActivities() {
  const store = await tx('activities');
  return promisify(store.getAll());
}

export async function saveActivity(dateStr, kcal) {
  const store = await tx('activities', 'readwrite');
  await promisify(store.put({ date: dateStr, kcal: Math.max(0, Math.round(Number(kcal) || 0)) }));
}

export async function getActivitySyncConfig() {
  const store = await tx('settings');
  const res = await promisify(store.get('activitySync'));
  return res
    ? res.value
    : { mode: 'manual', scriptUrl: '', userCode: 'ich' };
}

export async function saveActivitySyncConfig(cfg) {
  const store = await tx('settings', 'readwrite');
  await promisify(store.put({ key: 'activitySync', value: cfg }));
}

export async function getFallbackAiConfig() {
  const store = await tx('settings');
  const res = await promisify(store.get('fallbackAi'));
  return res ? res.value : { provider: 'none', apiKey: '' };
}

export async function saveFallbackAiConfig(cfg) {
  const store = await tx('settings', 'readwrite');
  await promisify(store.put({ key: 'fallbackAi', value: cfg }));
}

export async function getAiConfig() {
  const store = await tx('settings');
  const res = await promisify(store.get('aiConfig'));
  return res
    ? res.value
    : { provider: 'gemini', model: 'gemini-flash-latest', openaiKey: '', claudeKey: '' };
}

export async function saveAiConfig(cfg) {
  const store = await tx('settings', 'readwrite');
  await promisify(store.put({ key: 'aiConfig', value: cfg }));
}

// --- Kompakter Cache (max. 200 Einträge für OFF & KI) ---
export async function getCache(key) {
  try {
    const store = await tx('cache');
    const res = await promisify(store.get(key));
    return res ? res.value : null;
  } catch (_) {
    return null;
  }
}

export async function setCache(key, value) {
  try {
    const store = await tx('cache', 'readwrite');
    await promisify(store.put({ key, value, ts: Date.now() }));
    const all = await promisify(store.getAll());
    if (all.length > 200) {
      all.sort((a, b) => (a.ts || 0) - (b.ts || 0));
      const toDelete = all.slice(0, all.length - 200);
      for (const item of toDelete) {
        await promisify(store.delete(item.key));
      }
    }
  } catch (_) {}
}

// --- Vollständiges Backup Export / Import ---
export async function exportAllData() {
  const [foods, recipes, logs, weights, goals, activities, profile, theme, customColors, activitySync] = await Promise.all([
    getAllFoods(),
    getAllRecipes(),
    getAllLogs(),
    getAllWeights(),
    getGoals(),
    getAllActivities(),
    getProfile(),
    getTheme(),
    getCustomColors(),
    getActivitySyncConfig(),
  ]);
  return {
    version: 3,
    exportedAt: new Date().toISOString(),
    goals,
    profile,
    theme,
    customColors,
    activitySync,
    foods,
    recipes,
    logs,
    weights,
    activities,
  };
}

export async function importAllData(data) {
  if (!data || typeof data !== 'object') throw new Error('Ungültige Backup-Datei');
  if (data.goals) await saveGoals(data.goals);
  if (data.profile) await saveProfile(data.profile);
  if (data.theme) await saveTheme(data.theme);
  if (data.customColors) await saveCustomColors(data.customColors);
  if (data.activitySync) await saveActivitySyncConfig(data.activitySync);
  if (Array.isArray(data.foods)) {
    for (const f of data.foods) await saveFood(f);
  }
  if (Array.isArray(data.recipes)) {
    for (const r of data.recipes) await saveRecipe(r);
  }
  if (Array.isArray(data.logs)) {
    for (const l of data.logs) await saveLog(l);
  }
  if (Array.isArray(data.weights)) {
    for (const w of data.weights) await saveWeight(w);
  }
  if (Array.isArray(data.activities)) {
    for (const a of data.activities) await saveActivity(a.date, a.kcal);
  }
}
