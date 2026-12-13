// Open Food Facts API (kostenlos, ohne API-Key, mit kompaktem lokalem Cache)
import { getCache, setCache } from './db.js';

function normalizeProduct(p) {
  const n = p.nutriments || {};
  const kcal =
    n['energy-kcal_100g'] ??
    n['energy-kcal'] ??
    (n['energy_100g'] ? Math.round(n['energy_100g'] / 4.184) : 0);

  const name = p.product_name_de || p.product_name || 'Unbekanntes Produkt';
  const brand = (p.brands || '').split(',')[0].trim();
  const servingQty = parseFloat(p.serving_quantity) || null;

  return {
    id: `off-${p.code || Date.now()}`,
    barcode: p.code || '',
    name: name.trim(),
    brand,
    kcal100: Math.round(Number(kcal) || 0),
    protein100: Math.round((Number(n.proteins_100g) || 0) * 10) / 10,
    carbs100: Math.round((Number(n.carbohydrates_100g) || 0) * 10) / 10,
    fat100: Math.round((Number(n.fat_100g) || 0) * 10) / 10,
    servingWeightG: servingQty && servingQty > 0 ? servingQty : null,
    defaultUnit: 'g',
    defaultAmount: 100,
    source: 'off',
  };
}

export async function fetchByBarcode(code) {
  const clean = String(code).replace(/\D/g, '');
  if (!clean) return null;
  const cacheKey = `off:ean:${clean}`;
  const cached = await getCache(cacheKey);
  if (cached) return cached;

  const url = `https://world.openfoodfacts.org/api/v2/product/${clean}.json?fields=code,product_name,product_name_de,brands,nutriments,serving_quantity`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const data = await res.json();
  if (data.status !== 1 || !data.product) return null;
  const prod = normalizeProduct(data.product);
  await setCache(cacheKey, prod);
  return prod;
}

export async function searchOpenFoodFacts(query) {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return [];
  const cacheKey = `off:q:${trimmed}`;
  const cached = await getCache(cacheKey);
  if (Array.isArray(cached)) return cached;

  const q = encodeURIComponent(trimmed);
  const url = `https://de.openfoodfacts.org/cgi/search.pl?search_terms=${q}&search_simple=1&action=process&json=1&page_size=15&fields=code,product_name,product_name_de,brands,nutriments,serving_quantity`;
  const res = await fetch(url);
  if (!res.ok) return [];
  const data = await res.json();
  const products = Array.isArray(data.products) ? data.products : [];
  const list = products
    .filter((p) => (p.product_name_de || p.product_name) && p.nutriments)
    .map(normalizeProduct);
  if (list.length > 0) await setCache(cacheKey, list);
  return list;
}
