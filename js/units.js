// Smarte Einheiten-Umrechnung & Re-Export des Lebensmittel-Katalogs
export { STARTER_FOODS } from './catalog.js';

export const ALL_UNITS = ['g', 'ml', 'EL', 'TL', 'Stk', 'Portion'];

export function getUnitGrams(food, unit) {
  switch (unit) {
    case 'g':
      return 1;
    case 'ml':
      return food.mlWeightG || 1;
    case 'EL':
      return food.tbspWeightG || 15;
    case 'TL':
      return food.tspWeightG || 5;
    case 'Stk':
      return food.pieceWeightG || 100;
    case 'Portion':
      return food.servingWeightG || 100;
    default:
      return 1;
  }
}

export function getUnitHint(food, unit) {
  if (unit === 'g') return 'Gramm';
  if (unit === 'ml') return 'Milliliter';
  const g = Math.round(getUnitGrams(food, unit));
  if (unit === 'EL') return `1 EL ≈ ${g} g`;
  if (unit === 'TL') return `1 TL ≈ ${g} g`;
  if (unit === 'Stk') return `1 Stk ≈ ${g} g`;
  if (unit === 'Portion') return `1 Portion ≈ ${g} g`;
  return '';
}

export function getUnitButtonLabel(food, unit) {
  if (unit === 'g' || unit === 'ml') return unit;
  const g = Math.round(getUnitGrams(food, unit));
  return `${unit} · ${g}g`;
}

export function getQuickAmounts(unit) {
  if (unit === 'g' || unit === 'ml') {
    return [10, 25, 50, 100, 150, 200, 250];
  }
  return [0.5, 1, 1.5, 2, 3, 4];
}

export function getDefaultAmount(food, unit) {
  const u = unit || food.defaultUnit || 'g';
  if (u === 'g' || u === 'ml') return food.defaultAmount || 100;
  return food.defaultAmount || 1;
}

export function calcNutrition(food, amount, unit) {
  const safeAmount = Math.max(0, Number(amount) || 0);
  const grams = safeAmount * getUnitGrams(food, unit);
  const factor = grams / 100;
  return {
    grams: Math.round(grams * 10) / 10,
    kcal: Math.round((food.kcal100 || 0) * factor),
    protein: Math.round((food.protein100 || 0) * factor * 10) / 10,
    carbs: Math.round((food.carbs100 || 0) * factor * 10) / 10,
    fat: Math.round((food.fat100 || 0) * factor * 10) / 10,
  };
}

export function formatAmount(amount, unit, grams) {
  const a = Number.isInteger(amount) ? String(amount) : String(Math.round(amount * 10) / 10).replace('.', ',');
  if (unit === 'g' || unit === 'ml') {
    return `${a} ${unit}`;
  }
  return `${a} ${unit} (${Math.round(grams)} g)`;
}
