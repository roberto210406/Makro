import {
  initDatabase,
  getAllFoods,
  saveFood,
  deleteFood,
  getAllRecipes,
  saveRecipe,
  deleteRecipe,
  getLogsByDate,
  getAllLogs,
  saveLog,
  deleteLog,
  getAllWeights,
  saveWeight,
  deleteWeight,
  getGoals,
  saveGoals,
  getGeminiKey,
  saveGeminiKey,
  getTheme,
  saveTheme,
  getProfile,
  saveProfile,
  getActivityByDate,
  saveActivity,
  getActivitySyncConfig,
  saveActivitySyncConfig,
  getAiConfig,
  saveAiConfig,
  exportAllData,
  importAllData,
} from './db.js';
import { estimateMealWithAI, compressImageToBase64, AI_MODELS } from './ai.js';
import {
  ALL_UNITS,
  calcNutrition,
  formatAmount,
  getDefaultAmount,
  getQuickAmounts,
  getUnitHint,
  getUnitButtonLabel,
} from './units.js';
import { fetchByBarcode, searchOpenFoodFacts } from './off.js';
import { startBarcodeScanner } from './scanner.js';

// --- Service Worker ---
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

// --- Helpers ---
function toDateStr(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function shiftDate(dateStr, deltaDays) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d + deltaDays);
  return toDateStr(dt);
}

function formatDateLabel(dateStr) {
  const today = toDateStr();
  if (dateStr === today) return 'Heute';
  if (dateStr === shiftDate(today, -1)) return 'Gestern';
  if (dateStr === shiftDate(today, 1)) return 'Morgen';
  const [y, m, d] = dateStr.split('-');
  return `${d}.${m}.${y}`;
}

function formatTime(ts) {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg, undoCallback = null) {
  const el = document.getElementById('toast');
  if (undoCallback) {
    el.classList.add('interactive');
    el.innerHTML = `<span>${esc(msg)}</span><button class="toast-undo-btn" id="toast-undo-btn">Rückgängig</button>`;
    document.getElementById('toast-undo-btn').onclick = () => {
      clearTimeout(showToast._t);
      el.classList.remove('show', 'interactive');
      undoCallback();
    };
  } else {
    el.classList.remove('interactive');
    el.textContent = msg;
  }
  el.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => {
    el.classList.remove('show', 'interactive');
  }, undoCallback ? 4500 : 2200);
}

// #1: Automatischer iOS-Grabber & Swipe-to-Dismiss für alle Bottom-Sheets
function attachSheetGestures() {
  const sheet = modalRoot.querySelector('.sheet');
  const header = sheet?.querySelector('.sheet-header');
  if (!sheet || !header || sheet.dataset.gestureBound) return;
  sheet.dataset.gestureBound = '1';

  const grabber = document.createElement('div');
  grabber.className = 'sheet-grabber-wrap';
  grabber.innerHTML = '<div class="sheet-grabber"></div>';
  sheet.insertBefore(grabber, sheet.firstChild);

  let startY = 0;
  let dy = 0;
  let dragging = false;

  const onStart = (e) => {
    startY = e.touches[0].clientY;
    dy = 0;
    dragging = true;
    sheet.style.transition = 'none';
  };
  const onMove = (e) => {
    if (!dragging) return;
    dy = Math.max(0, e.touches[0].clientY - startY);
    if (dy > 0) sheet.style.transform = `translateY(${dy}px)`;
  };
  const onEnd = () => {
    if (!dragging) return;
    dragging = false;
    sheet.style.transition = 'transform 0.2s ease';
    if (dy > 95) {
      sheet.style.transform = 'translateY(100%)';
      setTimeout(closeModal, 180);
    } else {
      sheet.style.transform = '';
    }
  };

  [grabber, header].forEach((el) => {
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: true });
    el.addEventListener('touchend', onEnd);
  });
}

// Beobachte modalRoot, damit jedes geöffnete Sheet automatisch Grabber + Swipe-to-Dismiss bekommt
new MutationObserver(() => attachSheetGestures()).observe(document.getElementById('modal-root'), {
  childList: true,
});

// Hilfsfunktion für horizontales Wischen auf Karten (#2)
function bindHorizontalSwipe(el, onSwipeLeft, onSwipeRight) {
  if (!el) return;
  let sx = 0;
  let sy = 0;
  el.addEventListener('touchstart', (e) => {
    sx = e.touches[0].clientX;
    sy = e.touches[0].clientY;
  }, { passive: true });
  el.addEventListener('touchend', (e) => {
    if (sx < 24 || sx > window.innerWidth - 24) return; // iOS Edge-Swipe schützen
    const dx = e.changedTouches[0].clientX - sx;
    const dy = e.changedTouches[0].clientY - sy;
    if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      if (dx < 0) onSwipeLeft();
      else onSwipeRight();
    }
  });
}

const THEMES = [
  // 8 Dark Mode Presets
  { id: 'graphite-teal', name: 'Graphit & Türkis', mode: 'dark', bg: '#0d0f12', accent: '#22d3ee' },
  { id: 'oled-teal', name: 'OLED & Türkis', mode: 'dark', bg: '#000000', accent: '#2dd4bf' },
  { id: 'oled-emerald', name: 'OLED & Smaragd', mode: 'dark', bg: '#000000', accent: '#34d399' },
  { id: 'midnight-blue', name: 'Mitternacht Blau', mode: 'dark', bg: '#050811', accent: '#3b82f6' },
  { id: 'red-blue', name: 'Karmin & Eis', mode: 'dark', bg: '#000000', accent: '#f43f5e' },
  { id: 'amber-gold', name: 'Obsidian Gold', mode: 'dark', bg: '#080705', accent: '#f59e0b' },
  { id: 'night-violet', name: 'Nacht Violett', mode: 'dark', bg: '#090612', accent: '#a78bfa' },
  { id: 'forest-dark', name: 'Waldgrün', mode: 'dark', bg: '#060d09', accent: '#4ade80' },
  // 4 Light Mode Presets
  { id: 'light-teal', name: 'Alabaster Türkis', mode: 'light', bg: '#f4f7f9', accent: '#0d9488' },
  { id: 'light-blue', name: 'iOS Klassik Blau', mode: 'light', bg: '#f2f2f7', accent: '#007aff' },
  { id: 'light-sand', name: 'Warmes Papier', mode: 'light', bg: '#f7f3ec', accent: '#d97706' },
  { id: 'light-sage', name: 'Salbei Hell', mode: 'light', bg: '#f2f7f4', accent: '#059669' },
];

function applyTheme(themeId) {
  const root = document.documentElement;
  ['--bg', '--surface', '--surface-2', '--border', '--accent', '--accent-text', '--accent-dim', '--text', '--text-muted'].forEach((v) =>
    root.style.removeProperty(v)
  );
  const t = THEMES.find((x) => x.id === themeId) || THEMES[2];
  if (t.id === 'oled-emerald') {
    root.removeAttribute('data-theme');
  } else {
    root.dataset.theme = t.id;
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', t.bg);
}

function calculatePlan(p) {
  const weight = Math.max(30, Number(p.weightKg) || 75);
  const height = Math.max(120, Number(p.heightCm) || 178);
  const age = Math.max(12, Number(p.age) || 24);
  const act = Number(p.activity) || 1.55;
  const bmr = 10 * weight + 6.25 * height - 5 * age + (p.gender === 'f' ? -161 : 5);
  const tdee = Math.round(bmr * act);

  const rate = Math.max(0.1, Number(p.weeklyRateKg) || 0.5);
  const deltaPerDay = p.goalMode === 'lose' ? -Math.round((rate * 7700) / 7) : p.goalMode === 'gain' ? Math.round((rate * 7700) / 7) : 0;
  const kcal = Math.max(1200, tdee + deltaPerDay);

  let protein, fat, carbs;
  if (p.macroStyle === 'balanced') {
    protein = Math.round((kcal * 0.3) / 4);
    carbs = Math.round((kcal * 0.4) / 4);
    fat = Math.round((kcal * 0.3) / 9);
  } else if (p.macroStyle === 'low-carb') {
    protein = Math.round((kcal * 0.3) / 4);
    carbs = Math.round((kcal * 0.2) / 4);
    fat = Math.round((kcal * 0.5) / 9);
  } else {
    // ISSN-Goldstandard (Sportlich / High-Protein):
    // Protein: 2.1 g/kg im Defizit (Muskelschutz), sonst 2.0 g/kg
    // Fett: 25 % der Gesamtkalorien (mind. 0.8 g/kg für optimalen Hormonhaushalt)
    // Kohlenhydrate: Rest der Kalorien für Training & Regeneration
    const pFactor = p.goalMode === 'lose' ? 2.1 : 2.0;
    protein = Math.round(weight * pFactor);
    fat = Math.max(Math.round(weight * 0.8), Math.round((kcal * 0.25) / 9));
    carbs = Math.max(30, Math.round((kcal - protein * 4 - fat * 9) / 4));
  }

  const targetW = Number(p.targetWeightKg) || weight;
  const diffKg = Math.abs(targetW - weight);
  const weeks = p.goalMode === 'maintain' || diffKg < 0.1 ? 0 : Math.ceil(diffKg / rate);

  return { bmr: Math.round(bmr), tdee, kcal, protein, carbs, fat, weeks, diffKg: Math.round(diffKg * 10) / 10 };
}

// --- App State ---
const state = {
  tab: 'today',
  date: toDateStr(),
  goals: { kcal: 2200, protein: 160, carbs: 240, fat: 70 },
  foods: [],
  recipes: [],
  logs: [],
  weights: [],
  geminiKey: '',
  theme: 'oled-emerald',
  profile: null,
  activityKcal: 0,
  activitySync: { mode: 'manual', scriptUrl: '', userCode: 'ich' },
  aiConfig: { provider: 'gemini', model: 'gemini-flash-latest', openaiKey: '', claudeKey: '' },
  historyWeekOffset: 0,
  selectedHistoryDate: toDateStr(),
  activeStopScanner: null,
};

const mainEl = document.getElementById('main-content');
const modalRoot = document.getElementById('modal-root');
const fabBtn = document.getElementById('fab-add');
const fabDial = document.getElementById('fab-dial');

async function refreshData() {
  const [goals, foods, recipes, logs, weights, geminiKey, theme, profile, activityKcal, activitySync, aiConfig] = await Promise.all([
    getGoals(),
    getAllFoods(),
    getAllRecipes(),
    getLogsByDate(state.date),
    getAllWeights(),
    getGeminiKey(),
    getTheme(),
    getProfile(),
    getActivityByDate(state.date),
    getActivitySyncConfig(),
    getAiConfig(),
  ]);
  state.goals = goals || state.goals;
  state.foods = foods.sort(
    (a, b) => (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0) || (b.lastUsedAt || 0) - (a.lastUsedAt || 0)
  );
  state.recipes = recipes;
  state.logs = logs;
  state.weights = weights;
  state.geminiKey = geminiKey || '';
  state.theme = theme || 'oled-emerald';
  state.profile = profile;
  state.activityKcal = activityKcal || 0;
  state.activitySync = activitySync || { mode: 'manual', scriptUrl: '', userCode: 'ich' };
  state.aiConfig = aiConfig || { provider: 'gemini', model: 'gemini-flash-latest', openaiKey: '', claudeKey: '' };
  applyTheme(state.theme);
}

async function syncActivityFromCloud(dateStr = state.date, silent = false) {
  const cfg = state.activitySync;
  if (!cfg || cfg.mode !== 'cloud' || !cfg.scriptUrl) return false;
  try {
    const sep = cfg.scriptUrl.includes('?') ? '&' : '?';
    const url = `${cfg.scriptUrl.trim()}${sep}action=get&user=${encodeURIComponent(cfg.userCode || 'ich')}&date=${encodeURIComponent(dateStr)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    if (typeof data.kcal === 'number') {
      await saveActivity(dateStr, data.kcal);
      if (!silent) showToast(`Cloud-Sync: ${data.kcal} kcal`);
      await render();
      return true;
    }
    if (!silent) showToast('Heute noch kein Cloud-Wert vorhanden');
    return false;
  } catch (_) {
    if (!silent) showToast('Cloud-Sync fehlgeschlagen (URL/Netz prüfen)');
    return false;
  }
}

function closeModal() {
  if (state.activeStopScanner) {
    state.activeStopScanner();
    state.activeStopScanner = null;
  }
  modalRoot.innerHTML = '';
}

// --- Main Render ---
async function render() {
  await refreshData();
  document.querySelectorAll('.tab-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === state.tab);
  });
  fabBtn.classList.toggle('hidden', state.tab !== 'today');

  if (state.tab === 'today') renderToday();
  else if (state.tab === 'history') await renderHistory();
  else if (state.tab === 'more') renderMore();
}

// ==================== TAB 1: HEUTE ====================
function renderToday() {
  const totals = state.logs.reduce(
    (acc, l) => {
      acc.kcal += l.kcal || 0;
      acc.protein += l.protein || 0;
      acc.carbs += l.carbs || 0;
      acc.fat += l.fat || 0;
      return acc;
    },
    { kcal: 0, protein: 0, carbs: 0, fat: 0 }
  );

  const g = state.goals;
  const activityEnabled = state.activitySync?.mode !== 'off';
  const effectiveKcal = g.kcal + (activityEnabled ? state.activityKcal : 0);
  const kcalPct = Math.min(100, Math.round((totals.kcal / Math.max(1, effectiveKcal)) * 100));
  const remKcal = effectiveKcal - Math.round(totals.kcal);
  const pPct = Math.min(100, Math.round((totals.protein / Math.max(1, g.protein)) * 100));
  const cPct = Math.min(100, Math.round((totals.carbs / Math.max(1, g.carbs)) * 100));
  const fPct = Math.min(100, Math.round((totals.fat / Math.max(1, g.fat)) * 100));

  const logsHtml =
    state.logs.length === 0
      ? `<div class="empty-state">Noch keine Einträge für ${formatDateLabel(state.date)}.<br/>Tippe unten rechts auf <strong>+</strong>.</div>`
      : `<div class="log-list">
          ${state.logs
            .map(
              (l) => `
            <div class="log-swipe-wrap">
              <div class="log-swipe-bg" data-swipe-bg="${esc(l.id)}"></div>
              <div class="log-item" data-log-id="${esc(l.id)}">
                <div class="log-info">
                  <div class="log-name">${esc(l.name)}</div>
                  <div class="log-meta">${formatTime(l.timestamp)} · ${esc(l.amountLabel || '')} · P ${Math.round(l.protein)}g · KH ${Math.round(l.carbs)}g · F ${Math.round(l.fat)}g</div>
                </div>
                <div class="log-kcal">
                  <strong>${Math.round(l.kcal)}</strong>
                  <span>kcal</span>
                </div>
              </div>
            </div>`
            )
            .join('')}
        </div>`;

  mainEl.innerHTML = `
    <div class="top-bar">
      <h1 class="page-title">Makro</h1>
      <div class="date-nav">
        <button class="icon-btn" id="prev-day" aria-label="Vorheriger Tag">‹</button>
        <button class="date-pill" id="today-btn">${formatDateLabel(state.date)}</button>
        <button class="icon-btn" id="next-day" aria-label="Nächster Tag">›</button>
      </div>
    </div>

    <section class="card">
      <div class="kcal-row">
        <div>
          <span class="kcal-big">${Math.round(totals.kcal)}</span>
          <span class="kcal-sub"> / ${effectiveKcal} kcal</span>
        </div>
        <div class="kcal-sub">${remKcal >= 0 ? `${remKcal} übrig` : `${Math.abs(remKcal)} drüber`}</div>
      </div>
      <div class="progress-track">
        <div class="progress-fill ${totals.kcal > effectiveKcal ? 'over' : ''}" style="width:${kcalPct}%"></div>
      </div>

      ${
        activityEnabled
          ? `<button class="activity-chip" id="edit-activity-chip">
               <span>🔥</span>
               ${
                 state.activityKcal > 0
                   ? `<span>Aktivität: <strong>+${state.activityKcal} kcal</strong>${state.activitySync.mode === 'cloud' ? ' · ↻' : ''}</span>`
                   : `<span>${state.activitySync.mode === 'cloud' ? 'Cloud-Aktivität abrufen ↻' : 'Aktivität eintragen'}</span>`
               }
             </button>`
          : ''
      }

      <div class="macros-grid">
        <div class="macro-box">
          <div class="macro-label">Protein</div>
          <div class="macro-val">${Math.round(totals.protein)}<span> / ${g.protein}g</span></div>
          <div class="mini-track"><div class="mini-fill fill-p" style="width:${pPct}%"></div></div>
        </div>
        <div class="macro-box">
          <div class="macro-label">Kohlenh.</div>
          <div class="macro-val">${Math.round(totals.carbs)}<span> / ${g.carbs}g</span></div>
          <div class="mini-track"><div class="mini-fill fill-c" style="width:${cPct}%"></div></div>
        </div>
        <div class="macro-box">
          <div class="macro-label">Fett</div>
          <div class="macro-val">${Math.round(totals.fat)}<span> / ${g.fat}g</span></div>
          <div class="mini-track"><div class="mini-fill fill-f" style="width:${fPct}%"></div></div>
        </div>
      </div>
    </section>

    <div class="card-title">Einträge (${state.logs.length})</div>
    ${logsHtml}
  `;

  document.getElementById('prev-day').onclick = () => {
    state.date = shiftDate(state.date, -1);
    render();
  };
  document.getElementById('next-day').onclick = () => {
    state.date = shiftDate(state.date, 1);
    render();
  };
  document.getElementById('today-btn').onclick = () => {
    state.date = toDateStr();
    render();
  };
  const actChip = document.getElementById('edit-activity-chip');
  if (actChip) actChip.onclick = openActivityModal;

  // #2: Tageswechsel per Wisch auf der Kalorien-Karte
  bindHorizontalSwipe(
    mainEl.querySelector('.card'),
    () => { state.date = shiftDate(state.date, 1); render(); },
    () => { state.date = shiftDate(state.date, -1); render(); }
  );

  // #4 & #6: iOS-Swipe auf Log-Einträgen (links = rot + 🗑️ Löschen ab 95px + Undo, rechts = + Nochmal)
  mainEl.querySelectorAll('.log-item').forEach((el) => {
    const log = state.logs.find((x) => x.id === el.dataset.logId);
    if (!log) return;
    const bg = el.previousElementSibling;
    let sx = 0, sy = 0, dx = 0, swiping = false, moved = false;

    el.addEventListener('touchstart', (e) => {
      sx = e.touches[0].clientX;
      sy = e.touches[0].clientY;
      dx = 0;
      swiping = false;
      moved = false;
      el.style.transition = 'none';
    }, { passive: true });

    el.addEventListener('touchmove', (e) => {
      const curX = e.touches[0].clientX - sx;
      const curY = e.touches[0].clientY - sy;
      if (!swiping && Math.abs(curX) > 12 && Math.abs(curX) > Math.abs(curY) * 1.3) {
        swiping = true;
        moved = true;
      }
      if (!swiping) return;
      dx = Math.max(-140, Math.min(140, curX));
      el.style.transform = `translateX(${dx}px)`;
      if (bg) {
        if (dx < -10) {
          bg.className = 'log-swipe-bg right-del';
          bg.textContent = dx <= -95 ? '🗑️ Loslassen zum Löschen' : '🗑️ Löschen';
        } else if (dx > 10) {
          bg.className = 'log-swipe-bg left-dup';
          bg.textContent = dx >= 95 ? '＋ Loslassen: Nochmal' : '＋ Nochmal';
        }
      }
    }, { passive: true });

    el.addEventListener('touchend', async () => {
      el.style.transition = 'transform 0.2s ease';
      if (dx <= -95) {
        el.style.transform = 'translateX(-100%)';
        const deletedCopy = { ...log };
        await deleteLog(log.id);
        await render();
        showToast(`${deletedCopy.name} gelöscht`, async () => {
          await saveLog(deletedCopy);
          await render();
          showToast('Wiederhergestellt');
        });
      } else if (dx >= 95) {
        el.style.transform = '';
        const { id, timestamp, ...copy } = log;
        await saveLog({ ...copy, date: toDateStr(), timestamp: Date.now() });
        await render();
        showToast(`${log.name} nochmal eingetragen`);
      } else {
        el.style.transform = '';
      }
      swiping = false;
    });

    el.onclick = () => {
      if (moved) return;
      openLogActionModal(log);
    };
  });
}

function openLogActionModal(log) {
  const linkedFood = log.foodId ? state.foods.find((f) => f.id === log.foodId) : null;

  modalRoot.innerHTML = `
    <div class="modal-backdrop" id="backdrop">
      <div class="sheet">
        <div class="sheet-header">
          <h2 class="sheet-title">${esc(log.name)}</h2>
          <button class="icon-btn" id="close-modal">✕</button>
        </div>
        <div class="sheet-body">
          <div class="live-preview">
            <div><strong>${Math.round(log.kcal)}</strong><span>kcal</span></div>
            <div><strong>${log.protein}g</strong><span>Protein</span></div>
            <div><strong>${log.carbs}g</strong><span>KH</span></div>
            <div><strong>${log.fat}g</strong><span>Fett</span></div>
          </div>
          <p class="kcal-sub" style="margin:0 0 14px;">Menge: ${esc(log.amountLabel || '')} · ${formatTime(log.timestamp)}</p>
          ${
            linkedFood
              ? `<button class="btn btn-primary" id="edit-log-amount-btn" style="margin-bottom:10px;">Menge / Einheit ändern</button>`
              : `<form id="edit-log-manual" style="margin-bottom:12px;">
                   <div class="grid-4">
                     <div class="field"><label>kcal</label><input class="input" name="kcal" type="number" value="${Math.round(log.kcal)}" /></div>
                     <div class="field"><label>Protein</label><input class="input" name="protein" type="number" step="0.1" value="${log.protein}" /></div>
                     <div class="field"><label>KH</label><input class="input" name="carbs" type="number" step="0.1" value="${log.carbs}" /></div>
                     <div class="field"><label>Fett</label><input class="input" name="fat" type="number" step="0.1" value="${log.fat}" /></div>
                   </div>
                   <button class="btn btn-primary" type="submit">Werte speichern</button>
                 </form>`
          }
          <button class="btn btn-secondary" id="copy-today-btn" style="margin-bottom:10px;">Nochmal für heute eintragen</button>
          <button class="btn btn-danger" id="del-log-btn">Eintrag löschen</button>
        </div>
      </div>
    </div>
  `;
  document.getElementById('close-modal').onclick = closeModal;
  document.getElementById('backdrop').onclick = (e) => {
    if (e.target.id === 'backdrop') closeModal();
  };
  document.getElementById('copy-today-btn').onclick = async () => {
    const { id, timestamp, ...copy } = log;
    await saveLog({ ...copy, date: toDateStr(), timestamp: Date.now() });
    closeModal();
    showToast(`${log.name} für heute eingetragen`);
    render();
  };

  const editAmountBtn = document.getElementById('edit-log-amount-btn');
  if (editAmountBtn && linkedFood) {
    editAmountBtn.onclick = () => {
      openAmountPicker(
        { ...linkedFood, defaultUnit: log.unit || linkedFood.defaultUnit, defaultAmount: log.amount || linkedFood.defaultAmount },
        async ({ amount, unit, nutrition }) => {
          await saveLog({
            ...log,
            amount,
            unit,
            grams: nutrition.grams,
            amountLabel: formatAmount(amount, unit, nutrition.grams),
            kcal: nutrition.kcal,
            protein: nutrition.protein,
            carbs: nutrition.carbs,
            fat: nutrition.fat,
          });
          closeModal();
          showToast('Eintrag aktualisiert');
          render();
        },
        'Änderung speichern'
      );
    };
  }

  const manualForm = document.getElementById('edit-log-manual');
  if (manualForm) {
    manualForm.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      await saveLog({
        ...log,
        kcal: Math.round(Number(fd.get('kcal')) || 0),
        protein: Math.round((Number(fd.get('protein')) || 0) * 10) / 10,
        carbs: Math.round((Number(fd.get('carbs')) || 0) * 10) / 10,
        fat: Math.round((Number(fd.get('fat')) || 0) * 10) / 10,
      });
      closeModal();
      showToast('Eintrag aktualisiert');
      render();
    };
  }

  document.getElementById('del-log-btn').onclick = async () => {
    await deleteLog(log.id);
    closeModal();
    showToast('Eintrag gelöscht');
    render();
  };
}

// ==================== QUICK-ADD SHEET ====================
function openQuickAddSheet(initialMode = 'search', initialAiPrompt = '', autoRunAi = false) {
  let mode = initialMode;
  let searchQuery = '';
  let offResults = [];
  let offLoading = false;
  let offTimer = null;
  let lastOffQuery = '';
  let aiPrompt = initialAiPrompt || '';
  let aiImageBase64 = null;
  let aiImagePreviewUrl = '';
  let aiImageName = '';
  let aiItems = [];
  let aiLoading = false;
  let aiError = '';
  let aiReqCounter = 0;
  let aiAbortController = null;
  let aiJobLabel = '';
  let aiLastSig = '';
  let aiLastTime = '';

  function renderSheet() {
    if (state.activeStopScanner) {
      state.activeStopScanner();
      state.activeStopScanner = null;
    }

    modalRoot.innerHTML = `
      <div class="modal-backdrop" id="backdrop">
        <div class="sheet">
          <div class="sheet-header">
            <h2 class="sheet-title">Hinzufügen (${formatDateLabel(state.date)})</h2>
            <button class="icon-btn" id="close-modal">✕</button>
          </div>
          <div class="sheet-body">
            <div class="seg-tabs">
              <button class="seg-btn ${mode === 'search' ? 'active' : ''}" data-mode="search">Suche</button>
              <button class="seg-btn ${mode === 'recipes' ? 'active' : ''}" data-mode="recipes">Mahlzeiten</button>
              <button class="seg-btn ${mode === 'ai' ? 'active' : ''}" data-mode="ai">✨ KI</button>
              <button class="seg-btn ${mode === 'scan' ? 'active' : ''}" data-mode="scan">📷 Barcode</button>
              <button class="seg-btn ${mode === 'new' ? 'active' : ''}" data-mode="new">+ Neu</button>
            </div>
            <div id="sheet-mode-content"></div>
          </div>
        </div>
      </div>
    `;

    document.getElementById('close-modal').onclick = closeModal;
    document.getElementById('backdrop').onclick = (e) => {
      if (e.target.id === 'backdrop') closeModal();
    };
    modalRoot.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.onclick = () => {
        mode = btn.dataset.mode;
        renderSheet();
      };
    });

    const body = document.getElementById('sheet-mode-content');

    if (mode === 'search') {
      const renderSearchResults = () => {
        const container = document.getElementById('search-results-container');
        if (!container) return;
        const q = searchQuery.trim().toLowerCase();
        const localMatches = state.foods.filter(
          (f) => !q || f.name.toLowerCase().includes(q) || (f.brand || '').toLowerCase().includes(q)
        );
        const btn = document.getElementById('off-search-btn');
        if (btn) btn.textContent = offLoading ? '...' : 'Online';

        container.innerHTML = `
          ${
            offResults.length > 0
              ? `<div class="card-title">Open Food Facts</div>
                 <div class="result-list" id="off-list">
                   ${offResults
                     .map(
                       (f, idx) => `
                     <div class="result-item" data-off-idx="${idx}">
                       <div class="log-info">
                         <div class="log-name">${esc(f.name)}</div>
                         <div class="log-meta">${esc(f.brand || 'Open Food Facts')} · ${f.kcal100} kcal / 100g</div>
                       </div>
                       <div class="log-kcal"><strong>+</strong></div>
                     </div>`
                     )
                     .join('')}
                 </div>
                 <div class="divider"></div>`
              : ''
          }
          <div class="card-title">Lokal & Favoriten</div>
          <div class="result-list" id="local-list">
            ${localMatches
              .slice(0, 30)
              .map(
                (f) => `
              <div class="result-item" data-food-id="${esc(f.id)}">
                <button class="star-btn ${f.favorite ? 'active' : ''}" data-star-id="${esc(f.id)}" aria-label="Favorit">${f.favorite ? '★' : '☆'}</button>
                <div class="log-info">
                  <div class="log-name">${esc(f.name)}</div>
                  <div class="log-meta">${esc(f.brand || 'Basis')} · ${f.kcal100} kcal · P ${f.protein100}g · KH ${f.carbs100}g · F ${f.fat100}g</div>
                </div>
                <div class="log-kcal"><strong>+</strong></div>
              </div>`
              )
              .join('')}
          </div>
        `;

        container.querySelectorAll('[data-star-id]').forEach((btn) => {
          btn.onclick = async (e) => {
            e.stopPropagation();
            const food = state.foods.find((x) => x.id === btn.dataset.starId);
            if (!food) return;
            food.favorite = !food.favorite;
            await saveFood(food);
            state.foods.sort(
              (a, b) => (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0) || (b.lastUsedAt || 0) - (a.lastUsedAt || 0)
            );
            renderSearchResults();
          };
        });

        container.querySelectorAll('[data-food-id]').forEach((el) => {
          el.onclick = () => {
            const food = state.foods.find((x) => x.id === el.dataset.foodId);
            if (food) openAmountPicker(food, async (result) => logFoodEntry(food, result));
          };
        });

        container.querySelectorAll('[data-off-idx]').forEach((el) => {
          el.onclick = async () => {
            const food = offResults[Number(el.dataset.offIdx)];
            if (!food) return;
            const saved = await saveFood(food);
            openAmountPicker(saved, async (result) => logFoodEntry(saved, result));
          };
        });
      };

      const runOffSearch = async (q) => {
        const clean = q.trim();
        if (clean.length < 2 || clean === lastOffQuery) return;
        lastOffQuery = clean;
        offLoading = true;
        renderSearchResults();
        try {
          const res = await searchOpenFoodFacts(clean);
          if (searchQuery.trim() === clean) offResults = res;
        } catch (_) {}
        offLoading = false;
        renderSearchResults();
      };

      body.innerHTML = `
        <div class="input-row">
          <input class="input" id="food-search-input" type="search" placeholder="Lebensmittel suchen..." value="${esc(searchQuery)}" />
          <button class="btn btn-secondary btn-sm" id="off-search-btn">Online</button>
        </div>
        <div id="search-results-container"></div>
      `;

      const input = document.getElementById('food-search-input');
      input.oninput = (e) => {
        searchQuery = e.target.value;
        clearTimeout(offTimer);
        if (searchQuery.trim().length < 2) {
          offResults = [];
          lastOffQuery = '';
        } else {
          offTimer = setTimeout(() => runOffSearch(searchQuery), 450);
        }
        renderSearchResults();
      };
      input.onkeydown = (e) => {
        if (e.key === 'Enter') {
          clearTimeout(offTimer);
          lastOffQuery = '';
          runOffSearch(searchQuery);
        }
      };
      document.getElementById('off-search-btn').onclick = () => {
        clearTimeout(offTimer);
        lastOffQuery = '';
        runOffSearch(searchQuery);
      };

      renderSearchResults();
    } else if (mode === 'recipes') {
      body.innerHTML = `
        <button class="btn btn-primary" id="new-recipe-quick" style="margin-bottom:14px;">+ Neue Mahlzeit zusammenbauen</button>
        ${
          state.recipes.length === 0
            ? `<div class="empty-state">Noch keine eigenen Mahlzeiten gespeichert.<br/>Baue z. B. „Nudeln mit Tomatensoße“ aus einzelnen Zutaten.</div>`
            : `<div class="result-list">
                ${state.recipes
                  .map(
                    (r) => `
                  <div class="result-item" data-recipe-id="${esc(r.id)}">
                    <div class="log-info">
                      <div class="log-name">${esc(r.name)}</div>
                      <div class="log-meta">${r.ingredients.length} Zutaten · P ${Math.round(r.protein)}g · KH ${Math.round(r.carbs)}g · F ${Math.round(r.fat)}g</div>
                    </div>
                    <div class="log-kcal"><strong>${Math.round(r.kcal)}</strong><span>kcal</span></div>
                  </div>`
                  )
                  .join('')}
              </div>`
        }
      `;
      document.getElementById('new-recipe-quick').onclick = () => openRecipeBuilder(null, true);
      body.querySelectorAll('[data-recipe-id]').forEach((el) => {
        el.onclick = () => {
          const recipe = state.recipes.find((x) => x.id === el.dataset.recipeId);
          if (recipe) openRecipeLogModal(recipe);
        };
      });
    } else if (mode === 'ai') {
      const hasKey = Boolean(state.geminiKey);
      const getInputSig = () => `${aiPrompt.trim()}|${aiImageName}|${aiImageBase64 ? aiImageBase64.length : 0}`;
      const isStale = aiItems.length > 0 && aiLastSig && getInputSig() !== aiLastSig;
      const getModeBadgeText = () => {
        const hasText = aiPrompt.trim().length > 0;
        const hasImg = Boolean(aiImageBase64);
        if (hasText && hasImg) return '📝 + 📷 Foto & Text kombiniert';
        if (hasImg) return '📷 Nur Foto (optional Text für Details ergänzen)';
        if (hasText) return '📝 Nur Text (optional Foto für Mengen ergänzen)';
        return '📝 Text, 📷 Foto oder beides zusammen';
      };

      const aiTotal = aiItems.reduce(
        (acc, it) => ({
          kcal: acc.kcal + it.kcal,
          protein: acc.protein + it.protein,
          carbs: acc.carbs + it.carbs,
          fat: acc.fat + it.fat,
        }),
        { kcal: 0, protein: 0, carbs: 0, fat: 0 }
      );

      body.innerHTML = `
        ${
          !hasKey
            ? `<div class="card" style="background:var(--bg); margin-bottom:12px;">
                 <div class="log-name" style="margin-bottom:4px;">Kostenlosen Gemini API-Key hinterlegen</div>
                 <div class="log-meta">Trage unter <strong>Mehr → KI-Schätzung</strong> deinen kostenlosen Key von aistudio.google.com ein.</div>
               </div>`
            : ''
        }
        <div class="ai-mode-badge" id="ai-mode-badge">${getModeBadgeText()}</div>

        ${
          aiImagePreviewUrl
            ? `<div class="ai-thumb-box">
                 <img class="ai-thumb-img" src="${aiImagePreviewUrl}" alt="Foto-Vorschau" />
                 <div class="log-info">
                   <div class="log-name">Foto angehängt</div>
                   <div class="log-meta">${esc(aiImageName)} · Mengen werden im Bild erkannt</div>
                 </div>
                 <button class="icon-btn" id="ai-clear-photo" aria-label="Foto entfernen">✕</button>
               </div>`
            : ''
        }

        <div class="field">
          <label>Text-Beschreibung (z. B. Zutaten erklären, Foto zeigt die Mengen)</label>
          <textarea class="input" id="ai-prompt-input" rows="3" placeholder="z. B. Vollkornnudeln mit selbstgemachter Tomatensoße und Parmesan (siehe Foto für Menge)">${esc(aiPrompt)}</textarea>
        </div>
        <div class="grid-2" style="margin-bottom:6px;">
          <button class="btn btn-secondary" type="button" id="ai-photo-btn">📷 ${aiImageName ? 'Foto ändern' : '+ Foto / Bon'}</button>
          <button class="btn btn-primary" id="ai-run-btn" ${aiLoading ? 'disabled' : ''}>
            ${aiLoading ? 'Rechnet...' : 'Mit KI berechnen'}
          </button>
        </div>
        <input type="file" id="ai-photo-input" accept="image/*" style="display:none;" />

        ${
          aiLoading
            ? `<div class="ai-status-bar loading" style="justify-content:space-between;">
                 <div style="display:flex; align-items:center; gap:10px; min-width:0;">
                   <span class="ai-spinner"></span>
                   <div><strong>KI analysiert gerade:</strong><br/><span class="log-meta">${esc(aiJobLabel)}</span></div>
                 </div>
                 <button class="btn btn-danger btn-sm" id="ai-cancel-btn" type="button">✕ Abbrechen</button>
               </div>`
            : ''
        }
        ${
          !aiLoading && isStale
            ? `<div class="ai-status-bar stale" id="ai-stale-bar">
                 <span>⚠️ Eingabe geändert – Ergebnis unten ist veraltet. Tippe auf <strong>Mit KI berechnen</strong>.</span>
               </div>`
            : ''
        }
        ${
          !aiLoading && !isStale && aiItems.length > 0 && aiLastTime
            ? `<div class="ai-status-bar" id="ai-fresh-bar">
                 <span>✓ Aktuelles Ergebnis (${aiLastTime})</span>
               </div>`
            : ''
        }
        ${
          !aiLoading && !isStale && aiItems.length > 0 && (aiTotal.kcal > 2400 || aiItems.some((x) => x.kcal > 1800 || x.kcal === 0))
            ? `<div class="ai-status-bar stale">
                 <span>⚠️ Plausibilitäts-Check: Ein Wert wirkt ungewöhnlich hoch/niedrig – bitte kurz prüfen oder unten anpassen.</span>
               </div>`
            : ''
        }
        ${aiError ? `<div class="kcal-sub" style="color:var(--danger); margin-top:10px;">${esc(aiError)}</div>` : ''}
        ${
          aiItems.length > 0
            ? `
              <div class="ai-results-wrap ${isStale || aiLoading ? 'stale' : ''}" id="ai-results-wrap">
                <div class="live-preview" style="margin-top:12px;">
                  <div><strong>${Math.round(aiTotal.kcal)}</strong><span>kcal</span></div>
                  <div><strong>${Math.round(aiTotal.protein)}g</strong><span>Protein</span></div>
                  <div><strong>${Math.round(aiTotal.carbs)}g</strong><span>KH</span></div>
                  <div><strong>${Math.round(aiTotal.fat)}g</strong><span>Fett</span></div>
                </div>
                <div class="result-list" style="margin-bottom:12px;">
                  ${aiItems
                    .map(
                      (it, idx) => `
                    <div class="result-item" style="flex-direction:column; align-items:stretch;">
                      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                        <div class="log-info">
                          <div class="log-name">${esc(it.name)}</div>
                          <div class="log-meta">${esc(it.amountLabel)} · P ${it.protein}g · KH ${it.carbs}g · F ${it.fat}g</div>
                        </div>
                        <button class="icon-btn" data-rm-ai="${idx}" aria-label="Entfernen">✕</button>
                      </div>
                      <div class="ai-edit-row">
                        <label class="log-meta" style="margin:0;">g:</label>
                        <input class="ai-mini-input" type="number" data-ai-grams="${idx}" value="${it.grams}" />
                        <label class="log-meta" style="margin:0 0 0 6px;">kcal:</label>
                        <input class="ai-mini-input" type="number" data-ai-kcal="${idx}" value="${it.kcal}" />
                      </div>
                    </div>`
                    )
                    .join('')}
                </div>
                <button class="btn btn-primary" id="ai-log-all-btn">Alle (${aiItems.length}) eintragen</button>
              </div>
            `
            : ''
        }
      `;

      const ta = document.getElementById('ai-prompt-input');
      ta.oninput = (e) => {
        aiPrompt = e.target.value;
        const badge = document.getElementById('ai-mode-badge');
        if (badge) badge.textContent = getModeBadgeText();
        const wrap = document.getElementById('ai-results-wrap');
        if (wrap && aiItems.length > 0) {
          wrap.classList.toggle('stale', getInputSig() !== aiLastSig);
        }
      };

      const photoInput = document.getElementById('ai-photo-input');
      document.getElementById('ai-photo-btn').onclick = () => photoInput.click();
      photoInput.onchange = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          aiImageBase64 = await compressImageToBase64(file);
          aiImagePreviewUrl = `data:image/jpeg;base64,${aiImageBase64}`;
          aiImageName = file.name || 'Foto';
          renderSheet();
        } catch (err) {
          showToast(err.message || 'Foto konnte nicht geladen werden');
        }
      };
      const clrPhoto = document.getElementById('ai-clear-photo');
      if (clrPhoto) {
        clrPhoto.onclick = () => {
          aiImageBase64 = null;
          aiImagePreviewUrl = '';
          aiImageName = '';
          renderSheet();
        };
      }

      const cancelBtn = document.getElementById('ai-cancel-btn');
      if (cancelBtn) {
        cancelBtn.onclick = () => {
          if (aiAbortController) aiAbortController.abort();
          aiReqCounter++;
          aiLoading = false;
          aiError = 'Berechnung abgebrochen.';
          renderSheet();
        };
      }

      document.getElementById('ai-run-btn').onclick = async () => {
        if (!aiPrompt.trim() && !aiImageBase64) {
          showToast('Bitte beschreibe dein Essen oder wähle ein Foto');
          return;
        }
        if (aiAbortController) aiAbortController.abort();
        aiAbortController = new AbortController();
        const myReqId = ++aiReqCounter;
        const snapSig = getInputSig();
        const shortText = aiPrompt.trim().slice(0, 40) + (aiPrompt.trim().length > 40 ? '…' : '');
        aiJobLabel = aiImageBase64 && shortText
          ? `Foto + „${shortText}“`
          : aiImageBase64
          ? `Foto (${aiImageName})`
          : `„${shortText}“`;
        aiLoading = true;
        aiError = '';
        renderSheet();
        try {
          const result = await estimateMealWithAI(aiPrompt, state.geminiKey, {
            imageBase64: aiImageBase64,
            aiConfig: state.aiConfig,
            signal: aiAbortController.signal,
          });
          if (myReqId !== aiReqCounter) return;
          aiItems = result;
          aiLastSig = snapSig;
          aiLastTime = formatTime(Date.now());
          if (aiItems.length === 0) aiError = 'Keine Lebensmittel erkannt. Formuliere es etwas genauer.';
        } catch (err) {
          if (myReqId !== aiReqCounter) return;
          if (err?.name === 'AbortError' || err?.message === 'Abgebrochen') {
            aiError = 'Berechnung abgebrochen.';
          } else {
            aiError = err.message || 'Fehler bei der KI-Schätzung.';
          }
        }
        if (myReqId !== aiReqCounter) return;
        aiLoading = false;
        renderSheet();
      };

      body.querySelectorAll('[data-rm-ai]').forEach((b) => {
        b.onclick = () => {
          aiItems.splice(Number(b.dataset.rmAi), 1);
          renderSheet();
        };
      });

      body.querySelectorAll('[data-ai-grams]').forEach((inp) => {
        inp.onchange = (e) => {
          const idx = Number(inp.dataset.aiGrams);
          const it = aiItems[idx];
          const newG = Math.max(1, Number(e.target.value) || 0);
          if (it && it.grams > 0) {
            const ratio = newG / it.grams;
            it.grams = Math.round(newG);
            it.kcal = Math.round(it.kcal * ratio);
            it.protein = Math.round(it.protein * ratio * 10) / 10;
            it.carbs = Math.round(it.carbs * ratio * 10) / 10;
            it.fat = Math.round(it.fat * ratio * 10) / 10;
            it.amountLabel = `${it.grams} g`;
            renderSheet();
          }
        };
      });

      body.querySelectorAll('[data-ai-kcal]').forEach((inp) => {
        inp.onchange = (e) => {
          const idx = Number(inp.dataset.aiKcal);
          const it = aiItems[idx];
          const newKcal = Math.max(0, Number(e.target.value) || 0);
          if (it && it.kcal > 0) {
            const ratio = newKcal / it.kcal;
            it.kcal = Math.round(newKcal);
            it.protein = Math.round(it.protein * ratio * 10) / 10;
            it.carbs = Math.round(it.carbs * ratio * 10) / 10;
            it.fat = Math.round(it.fat * ratio * 10) / 10;
            renderSheet();
          } else if (it) {
            it.kcal = Math.round(newKcal);
            renderSheet();
          }
        };
      });

      const logAllBtn = document.getElementById('ai-log-all-btn');
      if (logAllBtn) {
        logAllBtn.onclick = async () => {
          for (const it of aiItems) {
            await saveLog({
              date: state.date,
              type: 'ai',
              name: it.name,
              amountLabel: `${it.amountLabel} (KI)`,
              grams: it.grams,
              kcal: it.kcal,
              protein: it.protein,
              carbs: it.carbs,
              fat: it.fat,
            });
          }
          closeModal();
          showToast(`${aiItems.length} KI-Einträge hinzugefügt`);
          render();
        };
      }
    } else if (mode === 'scan') {
      body.innerHTML = `
        <div id="qr-reader"></div>
        <div id="scan-status" class="kcal-sub" style="margin-bottom:12px;">Kamera wird gestartet...</div>
        <div class="input-row">
          <input class="input" id="manual-ean" type="text" inputmode="numeric" placeholder="Oder Barcode manuell eingeben..." />
          <button class="btn btn-secondary btn-sm" id="manual-ean-btn">Suchen</button>
        </div>
      `;

      const handleCode = async (code) => {
        const statusEl = document.getElementById('scan-status');
        if (statusEl) statusEl.textContent = `Suche Barcode ${code}...`;
        try {
          const prod = await fetchByBarcode(code);
          if (!prod) {
            showToast('Produkt nicht in Open Food Facts gefunden');
            if (statusEl) statusEl.textContent = `Barcode ${code} nicht gefunden. Du kannst es unter "Neu" anlegen.`;
            return;
          }
          const saved = await saveFood(prod);
          openAmountPicker(saved, async (result) => logFoodEntry(saved, result));
        } catch (_) {
          showToast('Fehler bei der Barcode-Abfrage');
        }
      };

      document.getElementById('manual-ean-btn').onclick = () => {
        const val = document.getElementById('manual-ean').value.trim();
        if (val) handleCode(val);
      };

      startBarcodeScanner(
        'qr-reader',
        (code) => handleCode(code),
        (errMsg) => {
          const statusEl = document.getElementById('scan-status');
          if (statusEl) statusEl.textContent = errMsg;
        }
      ).then((stopFn) => {
        state.activeStopScanner = stopFn;
      });
    } else if (mode === 'new') {
      body.innerHTML = `
        <form id="new-food-form">
          <div class="field">
            <label>Name</label>
            <input class="input" name="name" required placeholder="z. B. Skyr Natur" />
          </div>
          <div class="grid-4">
            <div class="field"><label>kcal / 100g</label><input class="input" name="kcal100" type="number" step="1" required /></div>
            <div class="field"><label>Protein</label><input class="input" name="protein100" type="number" step="0.1" value="0" /></div>
            <div class="field"><label>KH</label><input class="input" name="carbs100" type="number" step="0.1" value="0" /></div>
            <div class="field"><label>Fett</label><input class="input" name="fat100" type="number" step="0.1" value="0" /></div>
          </div>
          <div class="grid-2">
            <div class="field">
              <label>Standard-Einheit</label>
              <select class="select" name="defaultUnit">
                ${ALL_UNITS.map((u) => `<option value="${u}">${u}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label>Gewicht pro Stk / Portion (g, optional)</label>
              <input class="input" name="pieceWeightG" type="number" step="1" placeholder="z. B. 80" />
            </div>
          </div>
          <button class="btn btn-primary" type="submit">Speichern & Menge wählen</button>
        </form>
      `;

      document.getElementById('new-food-form').onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const pieceG = Number(fd.get('pieceWeightG')) || null;
        const unit = fd.get('defaultUnit') || 'g';
        const food = await saveFood({
          name: String(fd.get('name')).trim(),
          brand: 'Eigenes',
          kcal100: Number(fd.get('kcal100')) || 0,
          protein100: Number(fd.get('protein100')) || 0,
          carbs100: Number(fd.get('carbs100')) || 0,
          fat100: Number(fd.get('fat100')) || 0,
          defaultUnit: unit,
          defaultAmount: unit === 'g' || unit === 'ml' ? 100 : 1,
          pieceWeightG: pieceG,
          servingWeightG: pieceG,
          favorite: true,
          source: 'custom',
        });
        openAmountPicker(food, async (result) => logFoodEntry(food, result));
      };
    }
  }

  renderSheet();
  if (autoRunAi && mode === 'ai' && aiPrompt.trim()) {
    const runBtn = document.getElementById('ai-run-btn');
    if (runBtn) runBtn.click();
  }
}

async function logFoodEntry(food, { amount, unit, nutrition }) {
  await saveFood({ ...food, lastUsedAt: Date.now() });
  await saveLog({
    date: state.date,
    type: 'food',
    foodId: food.id,
    name: food.name,
    amount,
    unit,
    grams: nutrition.grams,
    amountLabel: formatAmount(amount, unit, nutrition.grams),
    kcal: nutrition.kcal,
    protein: nutrition.protein,
    carbs: nutrition.carbs,
    fat: nutrition.fat,
  });
  closeModal();
  showToast(`${food.name} eingetragen`);
  render();
}

// ==================== SMART UNIT & AMOUNT PICKER ====================
function openAmountPicker(food, onConfirm, confirmLabel = 'Eintragen') {
  let unit = food.defaultUnit || 'g';
  let amount = getDefaultAmount(food, unit);

  function renderPicker() {
    const n = calcNutrition(food, amount, unit);
    const quick = getQuickAmounts(unit);

    modalRoot.innerHTML = `
      <div class="modal-backdrop" id="backdrop">
        <div class="sheet">
          <div class="sheet-header">
            <h2 class="sheet-title">${esc(food.name)}</h2>
            <button class="icon-btn" id="close-modal">✕</button>
          </div>
          <div class="sheet-body">
            <div class="card-title">Einheit wählen · ${esc(getUnitHint(food, unit))}</div>
            <div class="pill-row">
              ${ALL_UNITS.map(
                (u) => `<button class="pill ${u === unit ? 'active' : ''}" data-unit="${u}">${esc(getUnitButtonLabel(food, u))}</button>`
              ).join('')}
            </div>

            <div class="field">
              <label>Menge (${unit})</label>
              <input class="input" id="amount-input" type="number" step="any" inputmode="decimal" value="${amount}" />
            </div>

            <div class="pill-row">
              ${quick
                .map(
                  (q) => `<button class="pill ${Number(amount) === q ? 'active' : ''}" data-q="${q}">${String(q).replace('.', ',')} ${unit}</button>`
                )
                .join('')}
            </div>

            <div class="live-preview">
              <div><strong>${n.kcal}</strong><span>kcal</span></div>
              <div><strong>${n.protein}g</strong><span>Protein</span></div>
              <div><strong>${n.carbs}g</strong><span>KH</span></div>
              <div><strong>${n.fat}g</strong><span>Fett</span></div>
            </div>

            <button class="btn btn-primary" id="confirm-amount-btn">${esc(confirmLabel)} (${Math.round(n.grams)} g)</button>
          </div>
        </div>
      </div>
    `;

    document.getElementById('close-modal').onclick = closeModal;
    document.getElementById('backdrop').onclick = (e) => {
      if (e.target.id === 'backdrop') closeModal();
    };

    modalRoot.querySelectorAll('[data-unit]').forEach((btn) => {
      btn.onclick = () => {
        unit = btn.dataset.unit;
        amount = unit === 'g' || unit === 'ml' ? 100 : 1;
        renderPicker();
      };
    });

    modalRoot.querySelectorAll('[data-q]').forEach((btn) => {
      btn.onclick = () => {
        amount = Number(btn.dataset.q);
        renderPicker();
      };
    });

    const inp = document.getElementById('amount-input');
    inp.oninput = (e) => {
      amount = Number(e.target.value) || 0;
      const live = calcNutrition(food, amount, unit);
      modalRoot.querySelector('.live-preview').innerHTML = `
        <div><strong>${live.kcal}</strong><span>kcal</span></div>
        <div><strong>${live.protein}g</strong><span>Protein</span></div>
        <div><strong>${live.carbs}g</strong><span>KH</span></div>
        <div><strong>${live.fat}g</strong><span>Fett</span></div>
      `;
      document.getElementById('confirm-amount-btn').textContent = `${confirmLabel} (${Math.round(live.grams)} g)`;
    };

    document.getElementById('confirm-amount-btn').onclick = () => {
      const finalN = calcNutrition(food, amount, unit);
      onConfirm({ amount, unit, nutrition: finalN });
    };
  }

  renderPicker();
}

// ==================== RECIPE LOG MODAL ====================
function openRecipeLogModal(recipe) {
  let factor = 1;

  function renderModal() {
    const kcal = Math.round(recipe.kcal * factor);
    const protein = Math.round(recipe.protein * factor * 10) / 10;
    const carbs = Math.round(recipe.carbs * factor * 10) / 10;
    const fat = Math.round(recipe.fat * factor * 10) / 10;

    modalRoot.innerHTML = `
      <div class="modal-backdrop" id="backdrop">
        <div class="sheet">
          <div class="sheet-header">
            <h2 class="sheet-title">${esc(recipe.name)}</h2>
            <button class="icon-btn" id="close-modal">✕</button>
          </div>
          <div class="sheet-body">
            <div class="card-title">Portion wählen</div>
            <div class="pill-row">
              ${[0.5, 1, 1.5, 2]
                .map(
                  (f) => `<button class="pill ${factor === f ? 'active' : ''}" data-f="${f}">${String(f).replace('.', ',')}×</button>`
                )
                .join('')}
            </div>

            <div class="live-preview">
              <div><strong>${kcal}</strong><span>kcal</span></div>
              <div><strong>${protein}g</strong><span>Protein</span></div>
              <div><strong>${carbs}g</strong><span>KH</span></div>
              <div><strong>${fat}g</strong><span>Fett</span></div>
            </div>

            <div class="card-title">Zutaten</div>
            <div class="log-meta" style="margin-bottom:16px;">
              ${recipe.ingredients.map((i) => `${esc(i.name)} (${esc(i.amountLabel)})`).join(' · ')}
            </div>

            <button class="btn btn-primary" id="log-recipe-btn">Mahlzeit eintragen</button>
          </div>
        </div>
      </div>
    `;

    document.getElementById('close-modal').onclick = closeModal;
    document.getElementById('backdrop').onclick = (e) => {
      if (e.target.id === 'backdrop') closeModal();
    };
    modalRoot.querySelectorAll('[data-f]').forEach((b) => {
      b.onclick = () => {
        factor = Number(b.dataset.f);
        renderModal();
      };
    });
    document.getElementById('log-recipe-btn').onclick = async () => {
      await saveLog({
        date: state.date,
        type: 'recipe',
        recipeId: recipe.id,
        name: recipe.name,
        amountLabel: `${String(factor).replace('.', ',')}× Mahlzeit`,
        kcal,
        protein,
        carbs,
        fat,
      });
      closeModal();
      showToast(`${recipe.name} eingetragen`);
      render();
    };
  }

  renderModal();
}

// ==================== RECIPE BUILDER (EIGENE MAHLZEIT) ====================
function openRecipeBuilder(existingRecipe = null, offerDirectLog = false) {
  let name = existingRecipe ? existingRecipe.name : '';
  let ingredients = existingRecipe ? [...existingRecipe.ingredients] : [];
  let ingQuery = '';
  let offIngResults = [];

  function calcTotals() {
    return ingredients.reduce(
      (acc, i) => {
        acc.kcal += i.kcal;
        acc.protein += i.protein;
        acc.carbs += i.carbs;
        acc.fat += i.fat;
        acc.grams += i.grams;
        return acc;
      },
      { kcal: 0, protein: 0, carbs: 0, fat: 0, grams: 0 }
    );
  }

  function renderBuilder() {
    const t = calcTotals();
    const q = ingQuery.trim().toLowerCase();
    const localFoods = state.foods.filter(
      (f) => !q || f.name.toLowerCase().includes(q) || (f.brand || '').toLowerCase().includes(q)
    );

    const ingResultsHtml = () => {
      const q = ingQuery.trim().toLowerCase();
      const localFoods = state.foods.filter(
        (f) => !q || f.name.toLowerCase().includes(q) || (f.brand || '').toLowerCase().includes(q)
      );
      return `
        ${offIngResults
          .map(
            (f, idx) => `
          <div class="result-item" data-add-off="${idx}">
            <div class="log-info">
              <div class="log-name">${esc(f.name)}</div>
              <div class="log-meta">${esc(f.brand || 'Online')} · ${f.kcal100} kcal/100g</div>
            </div>
            <strong>+</strong>
          </div>`
          )
          .join('')}
        ${localFoods
          .slice(0, 20)
          .map(
            (f) => `
          <div class="result-item" data-add-local="${esc(f.id)}">
            <div class="log-info">
              <div class="log-name">${esc(f.name)}</div>
              <div class="log-meta">${esc(f.brand || 'Basis')} · ${f.kcal100} kcal/100g · Standard: ${f.defaultUnit || 'g'}</div>
            </div>
            <strong>+</strong>
          </div>`
          )
          .join('')}
      `;
    };

    const bindIngResults = () => {
      const listEl = document.getElementById('ing-results-list');
      if (!listEl) return;
      listEl.innerHTML = ingResultsHtml();
      listEl.querySelectorAll('[data-add-local]').forEach((el) => {
        el.onclick = () => {
          const food = state.foods.find((x) => x.id === el.dataset.addLocal);
          if (food) pickFoodForRecipe(food);
        };
      });
      listEl.querySelectorAll('[data-add-off]').forEach((el) => {
        el.onclick = async () => {
          const food = offIngResults[Number(el.dataset.addOff)];
          if (!food) return;
          const saved = await saveFood(food);
          state.foods.unshift(saved);
          pickFoodForRecipe(saved);
        };
      });
    };

    modalRoot.innerHTML = `
      <div class="modal-backdrop" id="backdrop">
        <div class="sheet">
          <div class="sheet-header">
            <h2 class="sheet-title">${existingRecipe ? 'Mahlzeit bearbeiten' : 'Neue Mahlzeit bauen'}</h2>
            <button class="icon-btn" id="close-modal">✕</button>
          </div>
          <div class="sheet-body">
            <div class="field">
              <label>Name der Mahlzeit</label>
              <input class="input" id="rec-name" value="${esc(name)}" placeholder="z. B. Nudeln mit Tomatensoße" />
            </div>

            <div class="live-preview">
              <div><strong>${Math.round(t.kcal)}</strong><span>kcal</span></div>
              <div><strong>${Math.round(t.protein)}g</strong><span>Protein</span></div>
              <div><strong>${Math.round(t.carbs)}g</strong><span>KH</span></div>
              <div><strong>${Math.round(t.fat)}g</strong><span>Fett</span></div>
            </div>

            <div class="card-title">Zutaten (${ingredients.length})</div>
            ${
              ingredients.length === 0
                ? `<div class="kcal-sub" style="margin-bottom:10px;">Wähle unten deine Zutaten aus (z. B. Zwiebel, Dosentomaten, Nudeln, Öl, Käse).</div>`
                : `<div class="ing-scroll-box">
                    ${ingredients
                      .map(
                        (ing, idx) => `
                      <div class="ing-chip">
                        <div class="log-info">
                          <div class="log-name">${esc(ing.name)}</div>
                          <div class="log-meta">${esc(ing.amountLabel)} · ${Math.round(ing.kcal)} kcal</div>
                        </div>
                        <button class="icon-btn" data-rm-ing="${idx}" aria-label="Entfernen">✕</button>
                      </div>`
                      )
                      .join('')}
                  </div>`
            }

            <div class="divider"></div>
            <div class="card-title">Zutat hinzufügen</div>
            <div class="input-row">
              <input class="input" id="ing-search" type="search" value="${esc(ingQuery)}" placeholder="Zutat suchen..." />
              <button class="btn btn-secondary btn-sm" id="ing-off-btn">Online</button>
            </div>

            <div class="result-list" id="ing-results-list" style="max-height:240px; overflow-y:auto;"></div>
          </div>
          <div class="sheet-footer">
            <div class="grid-2">
              <button class="btn btn-secondary" id="save-rec-btn">Speichern</button>
              ${
                offerDirectLog
                  ? `<button class="btn btn-primary" id="save-log-rec-btn">Speichern & Loggen</button>`
                  : `<button class="btn btn-primary" id="save-rec-primary">Fertig</button>`
              }
            </div>
          </div>
        </div>
      </div>
    `;

    document.getElementById('close-modal').onclick = closeModal;
    document.getElementById('backdrop').onclick = (e) => {
      if (e.target.id === 'backdrop') closeModal();
    };
    document.getElementById('rec-name').oninput = (e) => {
      name = e.target.value;
    };

    let ingOffTimer = null;
    const ingSearch = document.getElementById('ing-search');
    ingSearch.oninput = (e) => {
      ingQuery = e.target.value;
      clearTimeout(ingOffTimer);
      if (ingQuery.trim().length < 2) {
        offIngResults = [];
      } else {
        ingOffTimer = setTimeout(async () => {
          try {
            const res = await searchOpenFoodFacts(ingQuery);
            offIngResults = res;
            bindIngResults();
          } catch (_) {}
        }, 450);
      }
      bindIngResults();
    };

    document.getElementById('ing-off-btn').onclick = async () => {
      if (!ingQuery.trim()) return;
      try {
        offIngResults = await searchOpenFoodFacts(ingQuery);
        bindIngResults();
      } catch (_) {
        showToast('Online-Suche nicht erreichbar');
      }
    };

    modalRoot.querySelectorAll('[data-rm-ing]').forEach((b) => {
      b.onclick = () => {
        ingredients.splice(Number(b.dataset.rmIng), 1);
        renderBuilder();
      };
    });

    const pickFoodForRecipe = (food) => {
      openAmountPicker(
        food,
        ({ amount, unit, nutrition }) => {
          ingredients.push({
            foodId: food.id,
            name: food.name,
            amount,
            unit,
            grams: nutrition.grams,
            amountLabel: formatAmount(amount, unit, nutrition.grams),
            kcal: nutrition.kcal,
            protein: nutrition.protein,
            carbs: nutrition.carbs,
            fat: nutrition.fat,
          });
          ingQuery = '';
          offIngResults = [];
          renderBuilder();
        },
        'Zur Mahlzeit hinzufügen'
      );
    };

    bindIngResults();

    const doSave = async (alsoLog) => {
      if (!name.trim()) {
        showToast('Bitte gib der Mahlzeit einen Namen');
        return;
      }
      if (ingredients.length === 0) {
        showToast('Füge mindestens eine Zutat hinzu');
        return;
      }
      const totals = calcTotals();
      const saved = await saveRecipe({
        id: existingRecipe?.id,
        name: name.trim(),
        ingredients,
        kcal: Math.round(totals.kcal),
        protein: Math.round(totals.protein * 10) / 10,
        carbs: Math.round(totals.carbs * 10) / 10,
        fat: Math.round(totals.fat * 10) / 10,
        grams: Math.round(totals.grams),
      });
      if (alsoLog) {
        await saveLog({
          date: state.date,
          type: 'recipe',
          recipeId: saved.id,
          name: saved.name,
          amountLabel: '1× Mahlzeit',
          kcal: saved.kcal,
          protein: saved.protein,
          carbs: saved.carbs,
          fat: saved.fat,
        });
        showToast(`${saved.name} gespeichert & geloggt`);
      } else {
        showToast(`${saved.name} gespeichert`);
      }
      closeModal();
      render();
    };

    document.getElementById('save-rec-btn').onclick = () => doSave(false);
    const logBtn = document.getElementById('save-log-rec-btn');
    if (logBtn) logBtn.onclick = () => doSave(true);
    const primBtn = document.getElementById('save-rec-primary');
    if (primBtn) primBtn.onclick = () => doSave(false);
  }

  renderBuilder();
}

// ==================== TAB 2: VERLAUF (KALENDERWOCHEN MO–SO) ====================
function getMondayOfWeek(offsetWeeks = 0) {
  const now = new Date();
  const day = now.getDay(); // 0=So, 1=Mo..6=Sa
  const diffToMon = (day === 0 ? -6 : 1 - day) + offsetWeeks * 7;
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToMon);
}

async function renderHistory() {
  const allLogs = await getAllLogs();
  const today = toDateStr();
  const monday = getMondayOfWeek(state.historyWeekOffset);
  const weekDayNames = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
  const days = [];
  for (let i = 0; i < 7; i++) {
    const dt = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
    const d = toDateStr(dt);
    const dayLogs = allLogs.filter((l) => l.date === d);
    const sum = dayLogs.reduce(
      (a, l) => {
        a.kcal += l.kcal || 0;
        a.protein += l.protein || 0;
        a.carbs += l.carbs || 0;
        a.fat += l.fat || 0;
        return a;
      },
      { kcal: 0, protein: 0, carbs: 0, fat: 0 }
    );
    days.push({
      date: d,
      dayName: weekDayNames[i],
      shortDate: `${d.slice(8, 10)}.${d.slice(5, 7)}`,
      count: dayLogs.length,
      ...sum,
    });
  }

  const weekLabel =
    state.historyWeekOffset === 0
      ? 'Diese Woche'
      : state.historyWeekOffset === -1
      ? 'Letzte Woche'
      : `${days[0].shortDate}. – ${days[6].shortDate}.`;

  const activeDays = days.filter((d) => d.kcal > 0);
  const div = Math.max(1, activeDays.length);
  const avg = {
    kcal: Math.round(activeDays.reduce((s, d) => s + d.kcal, 0) / div),
    protein: Math.round(activeDays.reduce((s, d) => s + d.protein, 0) / div),
    carbs: Math.round(activeDays.reduce((s, d) => s + d.carbs, 0) / div),
    fat: Math.round(activeDays.reduce((s, d) => s + d.fat, 0) / div),
  };

  const maxKcal = Math.max(state.goals.kcal, ...days.map((d) => d.kcal), 1);
  const selDay = days.find((d) => d.date === state.selectedHistoryDate) || days.find((d) => d.date === today) || days[0];

  mainEl.innerHTML = `
    <div class="top-bar">
      <h1 class="page-title">Verlauf</h1>
      <div class="date-nav">
        <button class="icon-btn" id="prev-week" aria-label="Vorherige Woche">‹</button>
        <button class="date-pill" id="this-week-btn">${weekLabel}</button>
        <button class="icon-btn" id="next-week" aria-label="Nächste Woche">›</button>
      </div>
    </div>

    <section class="card">
      <div class="card-title">Wochen-Ø (${days[0].shortDate}. – ${days[6].shortDate}. · ${activeDays.length} aktive Tage)</div>
      <div class="live-preview" style="margin-top:0;">
        <div><strong>${avg.kcal}</strong><span>Ø kcal</span></div>
        <div><strong>${avg.protein}g</strong><span>Ø Protein</span></div>
        <div><strong>${avg.carbs}g</strong><span>Ø KH</span></div>
        <div><strong>${avg.fat}g</strong><span>Ø Fett</span></div>
      </div>

      <div class="bar-chart">
        ${days
          .map((d) => {
            const h = Math.round((d.kcal / maxKcal) * 86);
            const over = d.kcal > state.goals.kcal;
            const isSel = d.date === selDay.date;
            return `
              <div class="bar-col ${isSel ? 'selected' : ''}" data-bar-date="${d.date}">
                <div class="bar-rect ${over ? 'over' : ''}" style="height:${Math.max(3, h)}px"></div>
                <div class="bar-label">${d.dayName}</div>
              </div>`;
          })
          .join('')}
      </div>

      <div class="bar-day-detail">
        <div class="log-info">
          <div class="log-name">${selDay.dayName}, ${selDay.shortDate}. · <strong>${Math.round(selDay.kcal)} kcal</strong></div>
          <div class="log-meta">P ${Math.round(selDay.protein)}g · KH ${Math.round(selDay.carbs)}g · F ${Math.round(selDay.fat)}g · ${selDay.count} Einträge</div>
        </div>
        <button class="btn btn-secondary btn-sm" id="open-sel-day-btn">Tag öffnen ›</button>
      </div>
    </section>

    <section class="card">
      <div class="card-title">Gewicht (gelegentlich eintragen)</div>
      ${
        state.profile && state.profile.targetWeightKg
          ? (() => {
              const latestKg = state.weights[0]?.kg || state.profile.weightKg;
              const diff = Math.round((state.profile.targetWeightKg - latestKg) * 10) / 10;
              return `<div class="log-meta" style="margin-bottom:10px;">
                Aktuell: <strong>${String(latestKg).replace('.', ',')} kg</strong> → Ziel: <strong>${String(state.profile.targetWeightKg).replace('.', ',')} kg</strong>
                (${diff === 0 ? 'Ziel erreicht!' : `${diff > 0 ? '+' : ''}${String(diff).replace('.', ',')} kg`})
              </div>`;
            })()
          : ''
      }
      <form id="weight-form" class="input-row">
        <input class="input" id="w-date" type="date" value="${today}" style="flex:1.2;" />
        <input class="input" id="w-kg" type="number" step="0.1" inputmode="decimal" placeholder="kg" required style="flex:0.8;" />
        <button class="btn btn-primary btn-sm" type="submit">+</button>
      </form>
      ${
        state.weights.length === 0
          ? `<div class="kcal-sub">Noch keine Gewichtseinträge.</div>`
          : `<div class="result-list">
              ${state.weights
                .map(
                  (w) => `
                <div class="result-item">
                  <div class="log-info">
                    <div class="log-name">${String(w.kg).replace('.', ',')} kg</div>
                    <div class="log-meta">${formatDateLabel(w.date)}</div>
                  </div>
                  <button class="icon-btn" data-del-w="${esc(w.id)}" aria-label="Löschen">✕</button>
                </div>`
                )
                .join('')}
            </div>`
      }
    </section>
  `;

  document.getElementById('prev-week').onclick = () => {
    state.historyWeekOffset -= 1;
    renderHistory();
  };
  document.getElementById('next-week').onclick = () => {
    if (state.historyWeekOffset < 0) {
      state.historyWeekOffset += 1;
      renderHistory();
    }
  };
  document.getElementById('this-week-btn').onclick = () => {
    state.historyWeekOffset = 0;
    state.selectedHistoryDate = today;
    renderHistory();
  };

  // #2: Wochenwechsel per Wisch auf der Wochen-Karte
  bindHorizontalSwipe(
    mainEl.querySelector('.card'),
    () => { if (state.historyWeekOffset < 0) { state.historyWeekOffset += 1; renderHistory(); } },
    () => { state.historyWeekOffset -= 1; renderHistory(); }
  );

  // #8: 1x Tap = Tagesbox, Doppelklick ODER Long-Press (~0.4s) = Tag öffnen
  mainEl.querySelectorAll('[data-bar-date]').forEach((el) => {
    let lpTimer = null;
    let lpTriggered = false;
    el.addEventListener('touchstart', () => {
      lpTriggered = false;
      lpTimer = setTimeout(() => {
        lpTriggered = true;
        state.date = el.dataset.barDate;
        state.tab = 'today';
        render();
      }, 420);
    }, { passive: true });
    el.addEventListener('touchend', () => clearTimeout(lpTimer));
    el.addEventListener('touchmove', () => clearTimeout(lpTimer), { passive: true });

    el.onclick = () => {
      if (lpTriggered) return;
      state.selectedHistoryDate = el.dataset.barDate;
      renderHistory();
    };
    el.ondblclick = () => {
      state.date = el.dataset.barDate;
      state.tab = 'today';
      render();
    };
  });

  document.getElementById('open-sel-day-btn').onclick = () => {
    state.date = selDay.date;
    state.tab = 'today';
    render();
  };

  document.getElementById('weight-form').onsubmit = async (e) => {
    e.preventDefault();
    const date = document.getElementById('w-date').value || today;
    const kg = Number(document.getElementById('w-kg').value);
    if (!kg) return;
    await saveWeight({ date, kg });
    showToast('Gewicht gespeichert');
    render();
  };

  mainEl.querySelectorAll('[data-del-w]').forEach((btn) => {
    btn.onclick = async () => {
      await deleteWeight(btn.dataset.delW);
      render();
    };
  });
}

// ==================== TAB 3: MEHR (AUFGERÄUMTES MENÜ) ====================
function renderMore() {
  const g = state.goals;
  const activeThemeName =
    state.theme === 'custom'
      ? 'Eigenes Design'
      : (THEMES.find((t) => t.id === state.theme) || THEMES[2]).name;

  mainEl.innerHTML = `
    <div class="top-bar">
      <h1 class="page-title">Mehr</h1>
    </div>

    <div class="menu-list">
      <button class="menu-row" id="menu-recipes">
        <div>
          <div class="menu-row-title">Eigene Mahlzeiten</div>
          <div class="menu-row-sub">${state.recipes.length} gespeichert · Rezepte bauen & teilen</div>
        </div>
        <span class="menu-chevron">›</span>
      </button>

      <button class="menu-row" id="menu-custom-foods">
        <div>
          <div class="menu-row-title">Eigene Lebensmittel</div>
          <div class="menu-row-sub">${state.foods.filter((x) => x.source === 'custom').length} selbst angelegt · verwalten</div>
        </div>
        <span class="menu-chevron">›</span>
      </button>

      <button class="menu-row" id="menu-goals">
        <div>
          <div class="menu-row-title">Tagesziele</div>
          <div class="menu-row-sub">${g.kcal} kcal · P ${g.protein}g · KH ${g.carbs}g · F ${g.fat}g</div>
        </div>
        <span class="menu-chevron">›</span>
      </button>

      <button class="menu-row" id="menu-design">
        <div>
          <div class="menu-row-title">Design & Farben</div>
          <div class="menu-row-sub">${esc((THEMES.find((t) => t.id === state.theme) || THEMES[2]).name)} · 12 Themes</div>
        </div>
        <span class="menu-chevron">›</span>
      </button>

      <button class="menu-row" id="menu-ai">
        <div>
          <div class="menu-row-title">KI-Schätzung (Gemini)</div>
          <div class="menu-row-sub">${state.geminiKey ? 'API-Key aktiv' : 'Optional · 0 € Key einrichten'}</div>
        </div>
        <span class="menu-chevron">›</span>
      </button>

      <button class="menu-row" id="menu-health">
        <div>
          <div class="menu-row-title">Aktivität & Watch Sync</div>
          <div class="menu-row-sub">${
            state.activitySync.mode === 'off'
              ? 'Aus (🔥-Symbol ausgeblendet)'
              : state.activitySync.mode === 'cloud'
              ? 'Cloud-Sync (Google Sheets)'
              : 'Manuell (🔥-Button)'
          }</div>
        </div>
        <span class="menu-chevron">›</span>
      </button>

      <button class="menu-row" id="menu-backup">
        <div>
          <div class="menu-row-title">Backup & Daten</div>
          <div class="menu-row-sub">Lokale Daten als JSON exportieren / importieren</div>
        </div>
        <span class="menu-chevron">›</span>
      </button>
    </div>
  `;

  document.getElementById('menu-recipes').onclick = openRecipesSheet;
  document.getElementById('menu-custom-foods').onclick = openCustomFoodsSheet;
  document.getElementById('menu-goals').onclick = openGoalsSheet;
  document.getElementById('menu-design').onclick = openDesignSheet;
  document.getElementById('menu-ai').onclick = openAiKeySheet;
  document.getElementById('menu-health').onclick = openHealthSyncSheet;
  document.getElementById('menu-backup').onclick = openBackupSheet;
}

function openRecipesSheet() {
  modalRoot.innerHTML = `
    <div class="modal-backdrop" id="backdrop">
      <div class="sheet">
        <div class="sheet-header">
          <h2 class="sheet-title">Eigene Mahlzeiten (${state.recipes.length})</h2>
          <button class="icon-btn" id="close-modal">✕</button>
        </div>
        <div class="sheet-body">
          <button class="btn btn-primary" id="more-new-recipe" style="margin-bottom:14px;">+ Neue Mahlzeit zusammenbauen</button>
          ${
            state.recipes.length === 0
              ? `<div class="empty-state">Noch keine Mahlzeiten gespeichert.</div>`
              : `<div class="result-list">
                  ${state.recipes
                    .map(
                      (r) => `
                    <div class="result-item">
                      <div class="log-info" data-edit-rec="${esc(r.id)}">
                        <div class="log-name">${esc(r.name)}</div>
                        <div class="log-meta">${r.ingredients.length} Zutaten · ${Math.round(r.kcal)} kcal</div>
                      </div>
                      <button class="icon-btn" data-share-rec="${esc(r.id)}" aria-label="Teilen">↗</button>
                      <button class="icon-btn" data-del-rec="${esc(r.id)}" aria-label="Löschen">✕</button>
                    </div>`
                    )
                    .join('')}
                </div>`
          }
        </div>
      </div>
    </div>
  `;
  document.getElementById('close-modal').onclick = closeModal;
  document.getElementById('backdrop').onclick = (e) => { if (e.target.id === 'backdrop') closeModal(); };
  document.getElementById('more-new-recipe').onclick = () => openRecipeBuilder(null, false);
  modalRoot.querySelectorAll('[data-edit-rec]').forEach((el) => {
    el.onclick = () => {
      const r = state.recipes.find((x) => x.id === el.dataset.editRec);
      if (r) openRecipeBuilder(r, false);
    };
  });
  modalRoot.querySelectorAll('[data-share-rec]').forEach((btn) => {
    btn.onclick = async () => {
      const r = state.recipes.find((x) => x.id === btn.dataset.shareRec);
      if (!r) return;
      const payload = { type: 'recipe', data: { name: r.name, ingredients: r.ingredients, kcal: r.kcal, protein: r.protein, carbs: r.carbs, fat: r.fat, grams: r.grams } };
      const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
      const shareUrl = `${window.location.origin}${window.location.pathname}#import=${encoded}`;
      if (navigator.share) {
        try {
          await navigator.share({ title: `Makro Rezept: ${r.name}`, url: shareUrl });
          return;
        } catch (_) {}
      }
      try {
        await navigator.clipboard.writeText(shareUrl);
        showToast('Rezept-Link kopiert!');
      } catch (_) {
        showToast('Link konnte nicht kopiert werden');
      }
    };
  });
  modalRoot.querySelectorAll('[data-del-rec]').forEach((btn) => {
    btn.onclick = async () => {
      await deleteRecipe(btn.dataset.delRec);
      showToast('Mahlzeit gelöscht');
      await refreshData();
      openRecipesSheet();
    };
  });
}

function openCustomFoodsSheet() {
  const customFoods = state.foods.filter((x) => x.source === 'custom');
  modalRoot.innerHTML = `
    <div class="modal-backdrop" id="backdrop">
      <div class="sheet">
        <div class="sheet-header">
          <h2 class="sheet-title">Eigene Lebensmittel (${customFoods.length})</h2>
          <button class="icon-btn" id="close-modal">✕</button>
        </div>
        <div class="sheet-body">
          ${
            customFoods.length === 0
              ? `<div class="empty-state">Noch keine eigenen Lebensmittel angelegt.<br/>Lege welche über <strong>+ → + Neu</strong> an.</div>`
              : `<div class="result-list">
                  ${customFoods
                    .map(
                      (f) => `
                    <div class="result-item">
                      <div class="log-info">
                        <div class="log-name">${esc(f.name)}</div>
                        <div class="log-meta">${f.kcal100} kcal · P ${f.protein100}g · KH ${f.carbs100}g · F ${f.fat100}g (je 100g)</div>
                      </div>
                      <button class="icon-btn" data-del-cf="${esc(f.id)}" aria-label="Löschen">✕</button>
                    </div>`
                    )
                    .join('')}
                </div>`
          }
        </div>
      </div>
    </div>
  `;
  document.getElementById('close-modal').onclick = closeModal;
  document.getElementById('backdrop').onclick = (e) => { if (e.target.id === 'backdrop') closeModal(); };
  modalRoot.querySelectorAll('[data-del-cf]').forEach((btn) => {
    btn.onclick = async () => {
      await deleteFood(btn.dataset.delCf);
      showToast('Lebensmittel gelöscht');
      await refreshData();
      openCustomFoodsSheet();
    };
  });
}

function openGoalsSheet() {
  const g = state.goals;
  const p = {
    gender: 'm',
    age: 22,
    heightCm: 180,
    weightKg: state.weights[0]?.kg || 78,
    targetWeightKg: 75,
    activity: 1.55,
    goalMode: 'lose',
    weeklyRateKg: 0.5,
    macroStyle: 'high-protein',
    ...(state.profile || {}),
  };

  function renderGoalsSheet() {
    const plan = calculatePlan(p);
    modalRoot.innerHTML = `
      <div class="modal-backdrop" id="backdrop">
        <div class="sheet">
          <div class="sheet-header">
            <h2 class="sheet-title">Tagesziele & Plan</h2>
            <button class="icon-btn" id="close-modal">✕</button>
          </div>
          <div class="sheet-body">
            <div class="card-title">Ziel-Rechner (Abnehmen / Halten / Zunehmen)</div>
            <div class="grid-2">
              <div class="field">
                <label>Geschlecht</label>
                <select class="select" id="p-gender">
                  <option value="m" ${p.gender === 'm' ? 'selected' : ''}>Männlich</option>
                  <option value="f" ${p.gender === 'f' ? 'selected' : ''}>Weiblich</option>
                </select>
              </div>
              <div class="field"><label>Alter (Jahre)</label><input class="input" id="p-age" type="number" value="${p.age}" /></div>
              <div class="field"><label>Größe (cm)</label><input class="input" id="p-height" type="number" value="${p.heightCm}" /></div>
              <div class="field"><label>Aktuelles Gewicht (kg)</label><input class="input" id="p-weight" type="number" step="0.1" value="${p.weightKg}" /></div>
              <div class="field"><label>Wunschgewicht (kg)</label><input class="input" id="p-target" type="number" step="0.1" value="${p.targetWeightKg}" /></div>
              <div class="field">
                <label>Ziel</label>
                <select class="select" id="p-mode">
                  <option value="lose" ${p.goalMode === 'lose' ? 'selected' : ''}>Abnehmen</option>
                  <option value="maintain" ${p.goalMode === 'maintain' ? 'selected' : ''}>Gewicht halten</option>
                  <option value="gain" ${p.goalMode === 'gain' ? 'selected' : ''}>Zunehmen</option>
                </select>
              </div>
            </div>

            <div class="grid-2">
              <div class="field">
                <label>Aktivität</label>
                <select class="select" id="p-act">
                  <option value="1.2" ${p.activity == 1.2 ? 'selected' : ''}>Wenig (Büro/Uni)</option>
                  <option value="1.375" ${p.activity == 1.375 ? 'selected' : ''}>Leicht (1–3× Sport)</option>
                  <option value="1.55" ${p.activity == 1.55 ? 'selected' : ''}>Mittel (3–5× Sport)</option>
                  <option value="1.725" ${p.activity == 1.725 ? 'selected' : ''}>Aktiv (6–7× Sport)</option>
                </select>
              </div>
              <div class="field">
                <label>Tempo (kg / Woche)</label>
                <select class="select" id="p-rate" ${p.goalMode === 'maintain' ? 'disabled' : ''}>
                  <option value="0.25" ${p.weeklyRateKg == 0.25 ? 'selected' : ''}>0,25 kg (sanft)</option>
                  <option value="0.5" ${p.weeklyRateKg == 0.5 ? 'selected' : ''}>0,5 kg (empfohlen)</option>
                  <option value="0.75" ${p.weeklyRateKg == 0.75 ? 'selected' : ''}>0,75 kg (flott)</option>
                </select>
              </div>
            </div>

            <div class="field">
              <label>Makro-Verteilung</label>
              <select class="select" id="p-macro">
                <option value="high-protein" ${p.macroStyle === 'high-protein' ? 'selected' : ''}>Sportlich / High-Protein (~2 g P/kg)</option>
                <option value="balanced" ${p.macroStyle === 'balanced' ? 'selected' : ''}>Ausgewogen (30 % P / 40 % KH / 30 % F)</option>
                <option value="low-carb" ${p.macroStyle === 'low-carb' ? 'selected' : ''}>Low-Carb (30 % P / 20 % KH / 50 % F)</option>
              </select>
            </div>

            <div class="live-preview">
              <div><strong>${plan.kcal}</strong><span>kcal/Tag</span></div>
              <div><strong>${plan.protein}g</strong><span>Protein</span></div>
              <div><strong>${plan.carbs}g</strong><span>KH</span></div>
              <div><strong>${plan.fat}g</strong><span>Fett</span></div>
            </div>
            <div class="log-meta" style="margin-bottom:12px;">
              Umsatz: ~${plan.tdee} kcal/Tag${plan.weeks > 0 ? ` · Dauer bis ${String(p.targetWeightKg).replace('.', ',')} kg: ca. ${plan.weeks} Wochen` : ''}
            </div>

            <button class="btn btn-primary" id="apply-plan-btn">Berechneten Plan übernehmen</button>

            <div class="divider"></div>
            <div class="card-title">Oder manuell feinjustieren</div>
            <form id="goals-form">
              <div class="grid-2">
                <div class="field"><label>Kalorien (kcal)</label><input class="input" name="kcal" type="number" value="${g.kcal}" /></div>
                <div class="field"><label>Protein (g)</label><input class="input" name="protein" type="number" value="${g.protein}" /></div>
                <div class="field"><label>Kohlenhydrate (g)</label><input class="input" name="carbs" type="number" value="${g.carbs}" /></div>
                <div class="field"><label>Fett (g)</label><input class="input" name="fat" type="number" value="${g.fat}" /></div>
              </div>
              <button class="btn btn-secondary" type="submit">Manuelle Ziele speichern</button>
            </form>
          </div>
        </div>
      </div>
    `;

    document.getElementById('close-modal').onclick = closeModal;
    document.getElementById('backdrop').onclick = (e) => { if (e.target.id === 'backdrop') closeModal(); };

    const syncProfile = () => {
      p.gender = document.getElementById('p-gender').value;
      p.age = Number(document.getElementById('p-age').value) || 22;
      p.heightCm = Number(document.getElementById('p-height').value) || 180;
      p.weightKg = Number(document.getElementById('p-weight').value) || 75;
      p.targetWeightKg = Number(document.getElementById('p-target').value) || 75;
      p.goalMode = document.getElementById('p-mode').value;
      p.activity = Number(document.getElementById('p-act').value) || 1.55;
      p.weeklyRateKg = Number(document.getElementById('p-rate').value) || 0.5;
      p.macroStyle = document.getElementById('p-macro').value;
      renderGoalsSheet();
    };

    ['p-gender', 'p-age', 'p-height', 'p-weight', 'p-target', 'p-mode', 'p-act', 'p-rate', 'p-macro'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.onchange = syncProfile;
    });

    document.getElementById('apply-plan-btn').onclick = async () => {
      const finalPlan = calculatePlan(p);
      await saveProfile(p);
      await saveGoals({
        kcal: finalPlan.kcal,
        protein: finalPlan.protein,
        carbs: finalPlan.carbs,
        fat: finalPlan.fat,
      });
      closeModal();
      showToast('Plan & Tagesziele übernommen');
      render();
    };

    document.getElementById('goals-form').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      await saveGoals({
        kcal: Number(fd.get('kcal')) || 2200,
        protein: Number(fd.get('protein')) || 160,
        carbs: Number(fd.get('carbs')) || 240,
        fat: Number(fd.get('fat')) || 70,
      });
      closeModal();
      showToast('Tagesziele gespeichert');
      render();
    };
  }

  renderGoalsSheet();
}

function openDesignSheet() {
  const darkThemes = THEMES.filter((t) => t.mode === 'dark');
  const lightThemes = THEMES.filter((t) => t.mode === 'light');
  modalRoot.innerHTML = `
    <div class="modal-backdrop" id="backdrop">
      <div class="sheet">
        <div class="sheet-header">
          <h2 class="sheet-title">Design & Farben</h2>
          <button class="icon-btn" id="close-modal">✕</button>
        </div>
        <div class="sheet-body">
          <div class="card-title">Dark Mode (8)</div>
          <div class="theme-grid" style="margin-bottom:16px;">
            ${darkThemes
              .map(
                (t) => `
              <button class="theme-card ${state.theme === t.id ? 'active' : ''}" data-theme-pick="${t.id}">
                <span class="theme-dot" style="background:${t.accent}; box-shadow: 0 0 0 2px ${t.bg};"></span>
                <span>${esc(t.name)}</span>
              </button>`
              )
              .join('')}
          </div>

          <div class="card-title">Light Mode (4)</div>
          <div class="theme-grid">
            ${lightThemes
              .map(
                (t) => `
              <button class="theme-card ${state.theme === t.id ? 'active' : ''}" data-theme-pick="${t.id}">
                <span class="theme-dot" style="background:${t.accent}; box-shadow: 0 0 0 2px ${t.bg};"></span>
                <span>${esc(t.name)}</span>
              </button>`
              )
              .join('')}
          </div>
        </div>
      </div>
    </div>
  `;
  document.getElementById('close-modal').onclick = closeModal;
  document.getElementById('backdrop').onclick = (e) => { if (e.target.id === 'backdrop') closeModal(); };

  modalRoot.querySelectorAll('[data-theme-pick]').forEach((btn) => {
    btn.onclick = async () => {
      state.theme = btn.dataset.themePick;
      applyTheme(state.theme);
      await saveTheme(state.theme);
      showToast('Design geändert');
      openDesignSheet();
    };
  });
}

function openAiKeySheet() {
  const cfg = { provider: 'gemini', model: 'gemini-flash-latest', openaiKey: '', claudeKey: '', ...(state.aiConfig || {}) };
  let gemKey = state.geminiKey || '';

  function renderAiSheet() {
    const models = AI_MODELS[cfg.provider] || AI_MODELS.gemini;
    if (!models.some((m) => m.id === cfg.model)) cfg.model = models[0].id;

    modalRoot.innerHTML = `
      <div class="modal-backdrop" id="backdrop">
        <div class="sheet">
          <div class="sheet-header">
            <h2 class="sheet-title">KI-Schätzung (Anbieter & Modell)</h2>
            <button class="icon-btn" id="close-modal">✕</button>
          </div>
          <div class="sheet-body">
            <div class="field">
              <label>KI-Anbieter</label>
              <select class="select" id="ai-provider-sel">
                <option value="gemini" ${cfg.provider === 'gemini' ? 'selected' : ''}>Google Gemini (Free & Paid)</option>
                <option value="openai" ${cfg.provider === 'openai' ? 'selected' : ''}>OpenAI / ChatGPT (API Key)</option>
                <option value="claude" ${cfg.provider === 'claude' ? 'selected' : ''}>Anthropic / Claude (API Key)</option>
              </select>
            </div>

            <div class="field">
              <label>Modell (Free vs. Paid / Genauigkeit)</label>
              <select class="select" id="ai-model-sel">
                ${models.map((m) => `<option value="${m.id}" ${cfg.model === m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}
              </select>
            </div>

            ${
              cfg.provider === 'gemini'
                ? `<div class="field">
                     <label>Google Gemini API-Key (kostenlos unter aistudio.google.com/apikey)</label>
                     <input class="input" id="ai-key-input" type="password" value="${esc(gemKey)}" placeholder="AIza..." />
                   </div>`
                : cfg.provider === 'openai'
                ? `<div class="field">
                     <label>OpenAI API-Key (platform.openai.com)</label>
                     <input class="input" id="ai-key-input" type="password" value="${esc(cfg.openaiKey)}" placeholder="sk-..." />
                   </div>`
                : `<div class="field">
                     <label>Anthropic Claude API-Key (console.anthropic.com)</label>
                     <input class="input" id="ai-key-input" type="password" value="${esc(cfg.claudeKey)}" placeholder="sk-ant-..." />
                   </div>`
            }

            <button class="btn btn-primary" id="save-ai-cfg-btn">KI-Einstellungen speichern</button>
          </div>
        </div>
      </div>
    `;

    document.getElementById('close-modal').onclick = closeModal;
    document.getElementById('backdrop').onclick = (e) => { if (e.target.id === 'backdrop') closeModal(); };

    const syncInputs = () => {
      const val = document.getElementById('ai-key-input').value.trim();
      if (cfg.provider === 'gemini') gemKey = val;
      else if (cfg.provider === 'openai') cfg.openaiKey = val;
      else cfg.claudeKey = val;
    };

    document.getElementById('ai-provider-sel').onchange = (e) => {
      syncInputs();
      cfg.provider = e.target.value;
      cfg.model = (AI_MODELS[cfg.provider] || AI_MODELS.gemini)[0].id;
      renderAiSheet();
    };
    document.getElementById('ai-model-sel').onchange = (e) => {
      cfg.model = e.target.value;
    };

    document.getElementById('save-ai-cfg-btn').onclick = async () => {
      syncInputs();
      await saveGeminiKey(gemKey);
      await saveAiConfig(cfg);
      closeModal();
      showToast('KI-Einstellungen gespeichert');
      render();
    };
  }

  renderAiSheet();
}

function openBackupSheet() {
  modalRoot.innerHTML = `
    <div class="modal-backdrop" id="backdrop">
      <div class="sheet">
        <div class="sheet-header">
          <h2 class="sheet-title">Backup & Daten</h2>
          <button class="icon-btn" id="close-modal">✕</button>
        </div>
        <div class="sheet-body">
          <p class="kcal-sub" style="margin:0 0 14px;">Alle Daten liegen lokal auf deinem iPhone. Hier kannst du sie als JSON-Datei sichern oder wiederherstellen.</p>
          <div class="grid-2">
            <button class="btn btn-primary" id="export-btn">Export (JSON)</button>
            <button class="btn btn-secondary" id="import-btn">Import (JSON)</button>
          </div>
          <input type="file" id="import-file" accept="application/json" style="display:none;" />
        </div>
      </div>
    </div>
  `;
  document.getElementById('close-modal').onclick = closeModal;
  document.getElementById('backdrop').onclick = (e) => { if (e.target.id === 'backdrop') closeModal(); };
  document.getElementById('export-btn').onclick = async () => {
    const data = await exportAllData();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `makro-backup-${toDateStr()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Backup heruntergeladen');
  };
  const fileInput = document.getElementById('import-file');
  document.getElementById('import-btn').onclick = () => fileInput.click();
  fileInput.onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      await importAllData(JSON.parse(text));
      closeModal();
      showToast('Backup wiederhergestellt');
      render();
    } catch (_) {
      showToast('Ungültige Backup-Datei');
    }
  };
}

// --- Activity Modal & Cloud Sync Sheet ---
function openActivityModal() {
  const isCloud = state.activitySync.mode === 'cloud' && Boolean(state.activitySync.scriptUrl);
  modalRoot.innerHTML = `
    <div class="modal-backdrop" id="backdrop">
      <div class="sheet">
        <div class="sheet-header">
          <h2 class="sheet-title">Aktivität (${formatDateLabel(state.date)})</h2>
          <button class="icon-btn" id="close-modal">✕</button>
        </div>
        <div class="sheet-body">
          ${
            isCloud
              ? `<button class="btn btn-primary" id="act-cloud-sync-now" style="margin-bottom:14px;">↻ Jetzt aus Google Sheets laden</button>`
              : ''
          }
          <form id="activity-form">
            <div class="field">
              <label>Verbrannte Aktivitätskalorien (kcal)</label>
              <input class="input" id="act-kcal-input" type="number" inputmode="numeric" value="${state.activityKcal || ''}" placeholder="z. B. 450" />
            </div>
            <div class="grid-2">
              <button class="btn btn-secondary" type="button" id="act-clear-btn">Zurücksetzen (0)</button>
              <button class="btn ${isCloud ? 'btn-secondary' : 'btn-primary'}" type="submit">Speichern</button>
            </div>
          </form>
        </div>
      </div>
    </div>
  `;
  document.getElementById('close-modal').onclick = closeModal;
  document.getElementById('backdrop').onclick = (e) => { if (e.target.id === 'backdrop') closeModal(); };
  const syncBtn = document.getElementById('act-cloud-sync-now');
  if (syncBtn) {
    syncBtn.onclick = async () => {
      syncBtn.textContent = 'Lädt...';
      await syncActivityFromCloud(state.date, false);
      closeModal();
    };
  }
  document.getElementById('act-clear-btn').onclick = async () => {
    await saveActivity(state.date, 0);
    closeModal();
    showToast('Aktivität zurückgesetzt');
    render();
  };
  document.getElementById('activity-form').onsubmit = async (e) => {
    e.preventDefault();
    const val = Number(document.getElementById('act-kcal-input').value) || 0;
    await saveActivity(state.date, val);
    closeModal();
    showToast(`Aktivität gespeichert (+${val} kcal)`);
    render();
  };
}

function openHealthSyncSheet() {
  const cfg = { mode: 'manual', scriptUrl: '', userCode: 'ich', ...state.activitySync };

  function renderSyncSheet() {
    const shortcutUrl = cfg.scriptUrl
      ? `${cfg.scriptUrl.trim()}${cfg.scriptUrl.includes('?') ? '&' : '?'}action=set&user=${encodeURIComponent(cfg.userCode || 'ich')}&kcal=`
      : '';

    modalRoot.innerHTML = `
      <div class="modal-backdrop" id="backdrop">
        <div class="sheet">
          <div class="sheet-header">
            <h2 class="sheet-title">Aktivität & Watch Sync</h2>
            <button class="icon-btn" id="close-modal">✕</button>
          </div>
          <div class="sheet-body">
            <div class="card-title">Eingabe-Modus</div>
            <div class="pill-row">
              <button class="pill ${cfg.mode === 'off' ? 'active' : ''}" data-sync-mode="off">Aus</button>
              <button class="pill ${cfg.mode === 'manual' ? 'active' : ''}" data-sync-mode="manual">Manuell (🔥)</button>
              <button class="pill ${cfg.mode === 'cloud' ? 'active' : ''}" data-sync-mode="cloud">Cloud-Sync</button>
            </div>

            ${
              cfg.mode === 'off'
                ? `<p class="kcal-sub" style="margin:8px 0 16px;">Das <strong>🔥-Symbol</strong> auf der Startseite wird komplett ausgeblendet – du trackst einfach entspannt gegen dein festes Tagesziel.</p>
                   <button class="btn btn-primary" id="save-sync-cfg">Speichern</button>`
                : cfg.mode === 'manual'
                ? `<p class="kcal-sub" style="margin:8px 0 16px;">Tippe auf der Heute-Seite einfach auf den <strong>🔥-Chip</strong>, um deine Sport- oder Uhr-Kalorien einzutragen.</p>
                   <button class="btn btn-primary" id="save-sync-cfg">Speichern</button>`
                : `
                  <div class="field">
                    <label>Google Apps Script Web-App URL</label>
                    <input class="input" id="sync-script-url" value="${esc(cfg.scriptUrl)}" placeholder="https://script.google.com/macros/s/.../exec" style="font-size:13px;" />
                  </div>
                  <div class="field">
                    <label>Dein persönlicher Sync-Code (z. B. dein Name)</label>
                    <input class="input" id="sync-user-code" value="${esc(cfg.userCode)}" placeholder="z. B. robin" />
                  </div>
                  <div class="grid-2" style="margin-bottom:14px;">
                    <button class="btn btn-primary" id="save-sync-cfg">Speichern</button>
                    <button class="btn btn-secondary" id="test-sync-btn">↻ Jetzt syncen</button>
                  </div>
                  ${
                    shortcutUrl
                      ? `<div class="divider"></div>
                         <div class="card-title">URL für Apple Kurzbefehl (Inhalte von URL abrufen)</div>
                         <div class="input-row">
                           <input class="input" id="shortcut-url-box" readonly value="${esc(shortcutUrl)}" style="font-size:12px;" />
                           <button class="btn btn-secondary btn-sm" id="copy-shortcut-url">Kopieren</button>
                         </div>`
                      : ''
                  }
                `
            }
          </div>
        </div>
      </div>
    `;

    document.getElementById('close-modal').onclick = closeModal;
    document.getElementById('backdrop').onclick = (e) => { if (e.target.id === 'backdrop') closeModal(); };

    modalRoot.querySelectorAll('[data-sync-mode]').forEach((btn) => {
      btn.onclick = () => {
        cfg.mode = btn.dataset.syncMode;
        renderSyncSheet();
      };
    });

    document.getElementById('save-sync-cfg').onclick = async () => {
      const urlEl = document.getElementById('sync-script-url');
      const codeEl = document.getElementById('sync-user-code');
      if (urlEl) cfg.scriptUrl = urlEl.value.trim();
      if (codeEl) cfg.userCode = codeEl.value.trim() || 'ich';
      state.activitySync = { ...cfg };
      await saveActivitySyncConfig(state.activitySync);
      showToast('Sync-Einstellungen gespeichert');
      if (cfg.mode === 'cloud' && cfg.scriptUrl) {
        await syncActivityFromCloud(state.date, false);
      }
      renderSyncSheet();
    };

    const testBtn = document.getElementById('test-sync-btn');
    if (testBtn) {
      testBtn.onclick = async () => {
        const urlEl = document.getElementById('sync-script-url');
        const codeEl = document.getElementById('sync-user-code');
        if (urlEl) cfg.scriptUrl = urlEl.value.trim();
        if (codeEl) cfg.userCode = codeEl.value.trim() || 'ich';
        state.activitySync = { ...cfg };
        await saveActivitySyncConfig(state.activitySync);
        await syncActivityFromCloud(state.date, false);
      };
    }

    const copyBtn = document.getElementById('copy-shortcut-url');
    if (copyBtn) {
      copyBtn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(shortcutUrl);
          showToast('Kurzbefehl-URL kopiert');
        } catch (_) {
          document.getElementById('shortcut-url-box').select();
          showToast('URL markiert – bitte kopieren');
        }
      };
    }
  }

  renderSyncSheet();
}

// --- Navigation, Gesten (#3, #5, #9, #10) & Init ---
const TAB_ORDER = ['today', 'history', 'more'];

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.onclick = () => {
    const target = btn.dataset.tab;
    fabDial.classList.add('hidden');
    // #3: Erneuter Tap auf aktiven Tab -> zurück zu Heute / Diese Woche
    if (state.tab === target) {
      if (target === 'today' && state.date !== toDateStr()) {
        state.date = toDateStr();
        render();
      } else if (target === 'history' && state.historyWeekOffset !== 0) {
        state.historyWeekOffset = 0;
        state.selectedHistoryDate = toDateStr();
        render();
      }
      return;
    }
    state.tab = target;
    render();
  };
});

// #10: Wischen über die schwebende Liquid-Glass-Tab-Bar wechselt Tabs
bindHorizontalSwipe(
  document.querySelector('.tab-bar'),
  () => {
    const idx = TAB_ORDER.indexOf(state.tab);
    if (idx < TAB_ORDER.length - 1) { state.tab = TAB_ORDER[idx + 1]; render(); }
  },
  () => {
    const idx = TAB_ORDER.indexOf(state.tab);
    if (idx > 0) { state.tab = TAB_ORDER[idx - 1]; render(); }
  }
);

// #5: Long-Press (~0.4s) auf +-FAB öffnet Speed-Dial (Barcode & KI)
let fabLpTimer = null;
let fabLpTriggered = false;
fabBtn.addEventListener('touchstart', () => {
  fabLpTriggered = false;
  fabLpTimer = setTimeout(() => {
    fabLpTriggered = true;
    fabDial.classList.toggle('hidden');
  }, 400);
}, { passive: true });
fabBtn.addEventListener('touchend', () => clearTimeout(fabLpTimer));
fabBtn.addEventListener('touchmove', () => clearTimeout(fabLpTimer), { passive: true });

fabBtn.onclick = () => {
  if (fabLpTriggered) return;
  fabDial.classList.add('hidden');
  openQuickAddSheet('search');
};

document.getElementById('dial-ai').onclick = () => {
  fabDial.classList.add('hidden');
  openQuickAddSheet('ai');
};
document.getElementById('dial-scan').onclick = () => {
  fabDial.classList.add('hidden');
  openQuickAddSheet('scan');
};
document.addEventListener('click', (e) => {
  if (!fabDial.classList.contains('hidden') && !fabDial.contains(e.target) && !fabBtn.contains(e.target)) {
    fabDial.classList.add('hidden');
  }
});

// #9: Pull-to-Refresh ganz oben auf Heute (lädt bei aktivem Cloud-Sync Google Sheets nach)
let ptrStartY = 0;
let ptrActive = false;
mainEl.addEventListener('touchstart', (e) => {
  if (state.tab === 'today' && window.scrollY <= 0 && state.activitySync?.mode === 'cloud' && state.activitySync?.scriptUrl) {
    ptrStartY = e.touches[0].clientY;
    ptrActive = true;
  } else {
    ptrActive = false;
  }
}, { passive: true });
mainEl.addEventListener('touchend', (e) => {
  if (!ptrActive) return;
  ptrActive = false;
  const dy = e.changedTouches[0].clientY - ptrStartY;
  if (dy > 85 && window.scrollY <= 0) {
    showToast('Cloud-Sync läuft...');
    syncActivityFromCloud(state.date, false);
  }
});

initDatabase().then(async () => {
  const params = new URLSearchParams(window.location.search);
  if (params.has('burned')) {
    const burned = Math.max(0, Math.round(Number(params.get('burned')) || 0));
    await saveActivity(toDateStr(), burned);
    history.replaceState({}, '', window.location.pathname);
    showToast(`Aktivität synchronisiert: ${burned} kcal`);
  }

  // Freunde-Share Import (#import=...)
  if (window.location.hash.startsWith('#import=')) {
    try {
      const b64 = window.location.hash.slice('#import='.length);
      const parsed = JSON.parse(decodeURIComponent(escape(atob(b64))));
      if (parsed?.type === 'recipe' && parsed?.data?.name) {
        await saveRecipe(parsed.data);
        showToast(`Rezept importiert: ${parsed.data.name}`);
      }
      history.replaceState({}, '', window.location.pathname);
    } catch (_) {
      showToast('Share-Link ungültig');
    }
  }

  await render();

  // Siri / Kurzbefehl Quick-AI (?quick=...)
  if (params.has('quick')) {
    const qText = params.get('quick') || '';
    history.replaceState({}, '', window.location.pathname);
    if (qText.trim()) {
      openQuickAddSheet('ai', qText, true);
    }
  }

  // Bei aktivem Google-Sheets-Cloud-Sync still im Hintergrund synchronisieren
  if (state.activitySync?.mode === 'cloud' && state.activitySync?.scriptUrl) {
    syncActivityFromCloud(state.date, true);
  }
});
