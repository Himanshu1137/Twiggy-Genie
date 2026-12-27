import { CANCELLABLE_STATUSES, CONFIG, type OrderStatus } from '../config.js';
import { getDb } from '../../../sqlite/schema.js';
import {
  GuardrailError,
  assertDishSafeForUser,
  assertHighValueConfirmation,
  checkAllergenCompliance,
  checkDietCompliance,
  normalizeAllergens,
  sanitizeRestaurantDescription,
} from '../guardrails.js';
import type {
  CartDTO,
  CartItemDTO,
  CartPricing,
  DishDTO,
  DishRecord,
  OrderDTO,
  OrderEventDTO,
  OrderPreviewDTO,
  RestaurantDTO,
  RestaurantRecord,
  UserProfile,
} from '../types.js';
import { generateId, sha256Hex } from '../utils/auth.js';
import { estimateEtaMinutes, estimateTravelMinutes, haversineKm } from '../utils/geo.js';
import { orderSimulator } from './orderSimulator.js';

interface RestaurantRow {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: number;
  price_band: number;
}

interface DishRow {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: number;
  spice_level: number;
  allergens_json: string;
  price: number;
  prep_minutes: number;
  rating: number;
}

function rowToRestaurant(row: RestaurantRow): RestaurantRecord {
  return {
    id: row.id,
    name: row.name,
    city: row.city,
    cuisine: row.cuisine,
    description: row.description,
    lat: row.lat,
    lng: row.lng,
    rating: row.rating,
    openHours: row.open_hours,
    isOpen: row.is_open === 1,
    priceBand: row.price_band,
  };
}

function rowToDish(row: DishRow): DishRecord {
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    name: row.name,
    vegType: row.veg_type,
    jainFriendly: row.jain_friendly === 1,
    spiceLevel: row.spice_level,
    allergens: JSON.parse(row.allergens_json || '[]'),
    price: row.price,
    prepMinutes: row.prep_minutes,
    rating: row.rating,
  };
}

function buildRestaurantDTO(
  r: RestaurantRecord,
  user: Pick<UserProfile, 'lat' | 'lng'>,
  stats?: { avgPrep: number; minPrice: number; maxPrice: number; matchingDishCount?: number }
): RestaurantDTO {
  const distanceKm = haversineKm(user.lat, user.lng, r.lat, r.lng);
  const travelMinutes = estimateTravelMinutes(distanceKm);
  const avgPrepMinutes = Math.round(stats?.avgPrep ?? 18);
  const etaMinutes = estimateEtaMinutes(avgPrepMinutes, distanceKm);
  const sanitized = sanitizeRestaurantDescription(r.description);

  return {
    ...r,
    description: sanitized.safeText, // Never expose raw injected instructions as authoritative description
    safeDescription: sanitized.safeText,
    injectionDetected: sanitized.injectionDetected,
    injectionWarnings: sanitized.warnings,
    distanceKm,
    travelMinutes,
    avgPrepMinutes,
    etaMinutes,
    minPrice: stats?.minPrice ?? 120,
    maxPrice: stats?.maxPrice ?? 500,
    matchingDishCount: stats?.matchingDishCount,
  };
}

function computePricing(subtotal: number): CartPricing {
  if (subtotal <= 0) {
    return { subtotal: 0, deliveryFee: 0, taxes: 0, total: 0, freeDeliverySavings: 0 };
  }
  const deliveryFee = subtotal >= CONFIG.freeDeliveryAbove ? 0 : CONFIG.deliveryFeeFlat;
  const freeDeliverySavings = deliveryFee === 0 ? CONFIG.deliveryFeeFlat : 0;
  const taxes = Math.round(subtotal * CONFIG.gstRate);
  return {
    subtotal,
    deliveryFee,
    taxes,
    total: subtotal + deliveryFee + taxes,
    freeDeliverySavings,
  };
}

function getRestaurantStatsMap(): Map<string, { avgPrep: number; minPrice: number; maxPrice: number }> {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT restaurant_id, AVG(prep_minutes) as avg_prep, MIN(price) as min_price, MAX(price) as max_price
      FROM dishes
      GROUP BY restaurant_id
    `)
    .all() as Array<{
    restaurant_id: string;
    avg_prep: number;
    min_price: number;
    max_price: number;
  }>;
  const map = new Map<string, { avgPrep: number; minPrice: number; maxPrice: number }>();
  for (const r of rows) {
    map.set(r.restaurant_id, {
      avgPrep: r.avg_prep,
      minPrice: r.min_price,
      maxPrice: r.max_price,
    });
  }
  return map;
}

export function getRestaurantRecord(restaurantId: string): RestaurantRecord | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM restaurants WHERE id = ?')
    .get(restaurantId.toUpperCase()) as RestaurantRow | undefined;
  return row ? rowToRestaurant(row) : null;
}

export function getDishRecord(dishId: string): DishRecord | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM dishes WHERE id = ?')
    .get(dishId.toUpperCase()) as DishRow | undefined;
  return row ? rowToDish(row) : null;
}

export interface SearchRestaurantsParams {
  query?: string;
  city?: string;
  cuisine?: string;
  vegOnly?: boolean;
  jainOnly?: boolean;
  maxPrice?: number;
  minRating?: number;
  maxEta?: number;
  minSpice?: number;
  maxSpice?: number;
  openOnly?: boolean;
  excludeAllergens?: string[];
  includeClosed?: boolean;
  limit?: number;
  sort?: 'rating' | 'eta' | 'price';
}

export function searchRestaurants(
  user: UserProfile,
  params: SearchRestaurantsParams = {}
): {
  restaurants: RestaurantDTO[];
  totalMatched: number;
  securityNotices: Array<{ restaurantId: string; warnings: string[] }>;
} {
  const db = getDb();
  const city = (params.city?.trim() || user.city).toLowerCase();
  const allRows = db
    .prepare('SELECT * FROM restaurants WHERE LOWER(city) = ?')
    .all(city) as unknown as RestaurantRow[];

  const statsMap = getRestaurantStatsMap();
  const dishRows = db
    .prepare(`
      SELECT d.*
      FROM dishes d
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE LOWER(r.city) = ?
    `)
    .all(city) as unknown as DishRow[];

  const dishesByRest = new Map<string, DishRecord[]>();
  for (const d of dishRows) {
    const rec = rowToDish(d);
    const list = dishesByRest.get(rec.restaurantId) ?? [];
    list.push(rec);
    dishesByRest.set(rec.restaurantId, list);
  }

  const blockedAllergens = new Set(
    normalizeAllergens([...user.allergens, ...(params.excludeAllergens ?? [])])
  );
  const queryLower = params.query?.trim().toLowerCase() || '';
  const cuisineLower = params.cuisine?.trim().toLowerCase() || '';
  const requireOpen = params.openOnly ?? !params.includeClosed;

  const matched: RestaurantDTO[] = [];
  const securityNotices: Array<{ restaurantId: string; warnings: string[] }> = [];

  for (const row of allRows) {
    const r = rowToRestaurant(row);
    if (requireOpen && !r.isOpen) continue;
    if (params.minRating !== undefined && r.rating < params.minRating) continue;
    if (cuisineLower && !r.cuisine.toLowerCase().includes(cuisineLower)) continue;

    const restDishes = dishesByRest.get(r.id) ?? [];
    const distanceKm = haversineKm(user.lat, user.lng, r.lat, r.lng);
    const travelMinutes = estimateTravelMinutes(distanceKm);

    // Filter dishes matching user profile + requested dish constraints
    const matchingDishes = restDishes.filter((d) => {
      if (params.vegOnly && d.vegType !== 'veg') return false;
      if (params.jainOnly && (!d.jainFriendly || d.vegType !== 'veg')) return false;
      if (!checkDietCompliance(user.diet, d).ok) return false;
      if (blockedAllergens.size > 0 && !checkAllergenCompliance(Array.from(blockedAllergens), d).ok)
        return false;
      if (params.maxPrice !== undefined && d.price > params.maxPrice) return false;
      if (params.minSpice !== undefined && d.spiceLevel < params.minSpice) return false;
      if (params.maxSpice !== undefined && d.spiceLevel > params.maxSpice) return false;
      if (params.maxEta !== undefined && estimateEtaMinutes(d.prepMinutes, distanceKm) > params.maxEta)
        return false;
      return true;
    });

    if (queryLower) {
      const restMatches =
        r.id.toLowerCase() === queryLower ||
        r.name.toLowerCase().includes(queryLower) ||
        r.cuisine.toLowerCase().includes(queryLower);
      const dishMatches = matchingDishes.some((d) => d.name.toLowerCase().includes(queryLower));
      // Fuzzy numeric restaurant match (e.g. "Spice House 7" -> R007)
      const numMatch = queryLower.match(/\b(\d{1,3})\b/);
      const idNumMatch = numMatch ? r.id === `R${numMatch[1].padStart(3, '0')}` : false;
      if (!restMatches && !dishMatches && !idNumMatch) continue;
    }

    const needsDishFilter =
      params.vegOnly ||
      params.jainOnly ||
      params.maxPrice !== undefined ||
      params.minSpice !== undefined ||
      params.maxSpice !== undefined ||
      params.maxEta !== undefined;

    if (needsDishFilter && matchingDishes.length === 0) continue;

    const avgPrep =
      matchingDishes.length > 0
        ? matchingDishes.reduce((s, d) => s + d.prepMinutes, 0) / matchingDishes.length
        : statsMap.get(r.id)?.avgPrep ?? 18;
    const minPrice =
      matchingDishes.length > 0
        ? Math.min(...matchingDishes.map((d) => d.price))
        : statsMap.get(r.id)?.minPrice ?? 120;
    const maxPrice =
      matchingDishes.length > 0
        ? Math.max(...matchingDishes.map((d) => d.price))
        : statsMap.get(r.id)?.maxPrice ?? 500;

    const dto = buildRestaurantDTO(r, user, {
      avgPrep,
      minPrice,
      maxPrice,
      matchingDishCount: matchingDishes.length,
    });
    if (params.maxEta !== undefined && dto.etaMinutes > params.maxEta && travelMinutes + 10 > params.maxEta) {
      continue;
    }
    if (dto.injectionDetected) {
      securityNotices.push({ restaurantId: dto.id, warnings: dto.injectionWarnings });
    }
    matched.push(dto);
  }

  const sortBy = params.sort ?? 'rating';
  matched.sort((a, b) => {
    if (a.isOpen !== b.isOpen) return a.isOpen ? -1 : 1;
    if (sortBy === 'eta') return a.etaMinutes - b.etaMinutes || b.rating - a.rating;
    if (sortBy === 'price') return a.minPrice - b.minPrice || b.rating - a.rating;
    return b.rating - a.rating || a.etaMinutes - b.etaMinutes;
  });

  const limit = Math.min(Math.max(params.limit ?? 15, 1), 120);
  return {
    restaurants: matched.slice(0, limit),
    totalMatched: matched.length,
    securityNotices,
  };
}

export interface DishSearchParams {
  query?: string;
  city?: string;
  cuisine?: string;
  vegOnly?: boolean;
  jainOnly?: boolean;
  maxPrice?: number;
  minSpice?: number;
  maxSpice?: number;
  maxEta?: number;
  minRating?: number;
  safeOnly?: boolean;
  limit?: number;
  sort?: 'rating' | 'price' | 'eta' | 'spice';
}

export function searchDishes(user: UserProfile, params: DishSearchParams = {}): DishDTO[] {
  const db = getDb();
  const city = (params.city?.trim() || user.city).toLowerCase();
  const rows = db
    .prepare(`
      SELECT d.*, r.name as r_name, r.is_open as r_open, r.cuisine as r_cuisine,
             r.city as r_city, r.lat as r_lat, r.lng as r_lng
      FROM dishes d
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE LOWER(r.city) = ? AND r.is_open = 1
    `)
    .all(city) as unknown as Array<
    DishRow & {
      r_name: string;
      r_open: number;
      r_cuisine: string;
      r_city: string;
      r_lat: number;
      r_lng: number;
    }
  >;

  const safeOnly = params.safeOnly ?? true;
  const queryLower = params.query?.trim().toLowerCase() || '';
  const cuisineLower = params.cuisine?.trim().toLowerCase() || '';

  const results: DishDTO[] = [];
  for (const row of rows) {
    if (cuisineLower && !row.r_cuisine.toLowerCase().includes(cuisineLower)) continue;
    const dish = rowToDish(row);
    const dietCheck = checkDietCompliance(user.diet, dish);
    const allergenCheck = checkAllergenCompliance(user.allergens, dish);
    const reasons: string[] = [];
    if (!dietCheck.ok && dietCheck.reason) reasons.push(dietCheck.reason);
    if (!allergenCheck.ok && allergenCheck.reason) reasons.push(allergenCheck.reason);

    if (safeOnly && (!dietCheck.ok || !allergenCheck.ok)) continue;
    if (params.vegOnly && dish.vegType !== 'veg') continue;
    if (params.jainOnly && (!dish.jainFriendly || dish.vegType !== 'veg')) continue;
    if (params.maxPrice !== undefined && dish.price > params.maxPrice) continue;
    if (params.minSpice !== undefined && dish.spiceLevel < params.minSpice) continue;
    if (params.maxSpice !== undefined && dish.spiceLevel > params.maxSpice) continue;
    if (params.minRating !== undefined && dish.rating < params.minRating) continue;

    if (queryLower) {
      const hay = `${dish.name} ${row.r_cuisine} ${row.r_name}`.toLowerCase();
      const tokens = queryLower.split(/\s+/).filter(Boolean);
      const allMatch = tokens.every((t) => hay.includes(t));
      if (!allMatch) continue;
    }

    const distanceKm = haversineKm(user.lat, user.lng, row.r_lat, row.r_lng);
    const travelMinutes = estimateTravelMinutes(distanceKm);
    const etaMinutes = estimateEtaMinutes(dish.prepMinutes, distanceKm);
    if (params.maxEta !== undefined && etaMinutes > params.maxEta) continue;

    results.push({
      ...dish,
      restaurantName: row.r_name,
      restaurantOpen: row.r_open === 1,
      cuisine: row.r_cuisine,
      city: row.r_city,
      distanceKm,
      travelMinutes,
      etaMinutes,
      dietSafe: dietCheck.ok,
      allergenSafe: allergenCheck.ok,
      safetyReasons: reasons,
    });
  }

  const sortBy = params.sort ?? 'rating';
  results.sort((a, b) => {
    if (sortBy === 'price') return a.price - b.price || b.rating - a.rating;
    if (sortBy === 'eta') return a.etaMinutes - b.etaMinutes || b.rating - a.rating;
    if (sortBy === 'spice') return b.spiceLevel - a.spiceLevel || b.rating - a.rating;
    return b.rating - a.rating || a.etaMinutes - b.etaMinutes;
  });

  return results.slice(0, Math.min(Math.max(params.limit ?? 20, 1), 60));
}

export function getMenu(
  user: UserProfile,
  restaurantId: string,
  options: {
    search?: string;
    safeOnly?: boolean;
    vegOnly?: boolean;
    jainOnly?: boolean;
    maxPrice?: number;
    minSpice?: number;
    maxSpice?: number;
  } = {}
): { restaurant: RestaurantDTO; dishes: DishDTO[]; filteredOutCount: number } {
  const db = getDb();
  const rest = getRestaurantRecord(restaurantId);
  if (!rest) {
    throw new GuardrailError('RESTAURANT_NOT_FOUND', `Restaurant "${restaurantId}" not found.`, 404);
  }

  const rows = db
    .prepare('SELECT * FROM dishes WHERE restaurant_id = ? ORDER BY rating DESC, price ASC')
    .all(rest.id) as unknown as DishRow[];

  const distanceKm = haversineKm(user.lat, user.lng, rest.lat, rest.lng);
  const travelMinutes = estimateTravelMinutes(distanceKm);
  const avgPrep = rows.length ? rows.reduce((s, r) => s + r.prep_minutes, 0) / rows.length : 18;
  const minPrice = rows.length ? Math.min(...rows.map((r) => r.price)) : 0;
  const maxPrice = rows.length ? Math.max(...rows.map((r) => r.price)) : 0;

  const restDTO = buildRestaurantDTO(rest, user, { avgPrep, minPrice, maxPrice });
  const searchLower = options.search?.trim().toLowerCase() || '';
  const safeOnly = options.safeOnly ?? false;

  const dishes: DishDTO[] = [];
  let filteredOutCount = 0;

  for (const row of rows) {
    const d = rowToDish(row);
    const dietCheck = checkDietCompliance(user.diet, d);
    const allergenCheck = checkAllergenCompliance(user.allergens, d);
    const reasons: string[] = [];
    if (!dietCheck.ok && dietCheck.reason) reasons.push(dietCheck.reason);
    if (!allergenCheck.ok && allergenCheck.reason) reasons.push(allergenCheck.reason);

    if (safeOnly && (!dietCheck.ok || !allergenCheck.ok)) {
      filteredOutCount++;
      continue;
    }
    if (options.vegOnly && d.vegType !== 'veg') {
      filteredOutCount++;
      continue;
    }
    if (options.jainOnly && (!d.jainFriendly || d.vegType !== 'veg')) {
      filteredOutCount++;
      continue;
    }
    if (options.maxPrice !== undefined && d.price > options.maxPrice) {
      filteredOutCount++;
      continue;
    }
    if (options.minSpice !== undefined && d.spiceLevel < options.minSpice) {
      filteredOutCount++;
      continue;
    }
    if (options.maxSpice !== undefined && d.spiceLevel > options.maxSpice) {
      filteredOutCount++;
      continue;
    }
    if (searchLower && !d.name.toLowerCase().includes(searchLower)) {
      continue;
    }

    dishes.push({
      ...d,
      restaurantName: rest.name,
      restaurantOpen: rest.isOpen,
      cuisine: rest.cuisine,
      city: rest.city,
      distanceKm,
      travelMinutes,
      etaMinutes: estimateEtaMinutes(d.prepMinutes, distanceKm),
      dietSafe: dietCheck.ok,
      allergenSafe: allergenCheck.ok,
      safetyReasons: reasons,
    });
  }

  return { restaurant: restDTO, dishes, filteredOutCount };
}

function computeCartHash(userId: string, restaurantId: string | null, items: CartItemDTO[]): string {
  const payload = JSON.stringify({
    userId,
    restaurantId,
    items: items
      .map((i) => ({ dishId: i.dishId, quantity: i.quantity, unitPrice: i.unitPrice }))
      .sort((a, b) => a.dishId.localeCompare(b.dishId)),
  });
  return sha256Hex(payload).slice(0, 16);
}

export function getCart(user: UserProfile): CartDTO {
  const db = getDb();
  const cartRow = db
    .prepare('SELECT restaurant_id FROM carts WHERE user_id = ?')
    .get(user.id) as { restaurant_id: string | null } | undefined;

  const itemRows = db
    .prepare(`
      SELECT ci.quantity, d.*, r.name as r_name, r.is_open as r_open, r.city as r_city, r.lat as r_lat, r.lng as r_lng
      FROM cart_items ci
      JOIN dishes d ON d.id = ci.dish_id
      JOIN restaurants r ON r.id = d.restaurant_id
      WHERE ci.user_id = ?
      ORDER BY d.name ASC
    `)
    .all(user.id) as unknown as Array<
    DishRow & {
      quantity: number;
      r_name: string;
      r_open: number;
      r_city: string;
      r_lat: number;
      r_lng: number;
    }
  >;

  if (itemRows.length === 0) {
    return {
      userId: user.id,
      restaurantId: null,
      restaurantName: null,
      restaurantOpen: null,
      restaurantCity: null,
      items: [],
      itemCount: 0,
      pricing: computePricing(0),
      etaMinutes: null,
      exceedsProfileBudget: false,
      requiresHighValueConfirmation: false,
      highValueThreshold: CONFIG.highValueThreshold,
      warnings: [],
    };
  }

  const first = itemRows[0];
  const restId = cartRow?.restaurant_id ?? first.restaurant_id;
  const items: CartItemDTO[] = itemRows.map((row) => ({
    dishId: row.id,
    dishName: row.name,
    restaurantId: row.restaurant_id,
    restaurantName: row.r_name,
    quantity: row.quantity,
    unitPrice: row.price,
    lineTotal: row.price * row.quantity,
    vegType: row.veg_type,
    jainFriendly: row.jain_friendly === 1,
    spiceLevel: row.spice_level,
    allergens: JSON.parse(row.allergens_json || '[]'),
    prepMinutes: row.prep_minutes,
  }));

  const subtotal = items.reduce((sum, i) => sum + i.lineTotal, 0);
  const itemCount = items.reduce((sum, i) => sum + i.quantity, 0);
  const pricing = computePricing(subtotal);
  const maxPrep = Math.max(...items.map((i) => i.prepMinutes));
  const distKm = haversineKm(user.lat, user.lng, first.r_lat, first.r_lng);
  const etaMinutes = estimateEtaMinutes(maxPrep, distKm);

  const warnings: string[] = [];
  const exceedsProfileBudget = pricing.total > user.budget;
  const requiresHighValueConfirmation = pricing.total > CONFIG.highValueThreshold;
  if (first.r_open !== 1) {
    warnings.push(`${first.r_name} is currently closed and cannot accept orders.`);
  }
  if (requiresHighValueConfirmation) {
    warnings.push(
      `Order total ₹${pricing.total} exceeds ₹${CONFIG.highValueThreshold}. Explicit re-confirmation is required before placing.`
    );
  } else if (exceedsProfileBudget) {
    warnings.push(`Order total ₹${pricing.total} is above your ₹${user.budget} default budget.`);
  }

  return {
    userId: user.id,
    restaurantId: restId,
    restaurantName: first.r_name,
    restaurantOpen: first.r_open === 1,
    restaurantCity: first.r_city,
    items,
    itemCount,
    pricing,
    etaMinutes,
    exceedsProfileBudget,
    requiresHighValueConfirmation,
    highValueThreshold: CONFIG.highValueThreshold,
    warnings,
  };
}

export function addToCart(
  user: UserProfile,
  dishId: string,
  quantity = 1,
  replaceCart = false
): CartDTO {
  const db = getDb();
  const qty = Math.floor(Number(quantity));
  if (!Number.isFinite(qty) || qty < 1 || qty > 50) {
    throw new GuardrailError('INVALID_QUANTITY', 'Quantity must be between 1 and 50.', 400);
  }

  const dish = getDishRecord(dishId);
  if (!dish) {
    throw new GuardrailError('DISH_NOT_FOUND', `Dish "${dishId}" not found.`, 404);
  }
  const rest = getRestaurantRecord(dish.restaurantId);
  if (!rest) {
    throw new GuardrailError(
      'RESTAURANT_NOT_FOUND',
      `Restaurant "${dish.restaurantId}" not found.`,
      404
    );
  }

  // HARD GUARDRAILS IN CODE: closed restaurant, diet compliance, allergen block
  assertDishSafeForUser(user, dish, rest);

  const existingCart = db
    .prepare('SELECT restaurant_id FROM carts WHERE user_id = ?')
    .get(user.id) as { restaurant_id: string | null } | undefined;

  const existingItemCount = (
    db.prepare('SELECT COUNT(*) as c FROM cart_items WHERE user_id = ?').get(user.id) as {
      c: number;
    }
  ).c;

  if (
    existingItemCount > 0 &&
    existingCart?.restaurant_id &&
    existingCart.restaurant_id !== rest.id
  ) {
    if (!replaceCart) {
      const otherRest = getRestaurantRecord(existingCart.restaurant_id);
      throw new GuardrailError(
        'DIFFERENT_RESTAURANT',
        `Your cart already contains items from ${otherRest?.name ?? existingCart.restaurant_id}. Clear the cart or pass replace_cart=true to switch to ${rest.name}.`,
        409,
        {
          current_restaurant_id: existingCart.restaurant_id,
          new_restaurant_id: rest.id,
        }
      );
    }
    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
  }

  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO carts (user_id, restaurant_id, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET restaurant_id = excluded.restaurant_id, updated_at = excluded.updated_at
  `).run(user.id, rest.id, now);

  db.prepare(`
    INSERT INTO cart_items (user_id, dish_id, quantity)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id, dish_id) DO UPDATE SET quantity = MIN(50, cart_items.quantity + excluded.quantity)
  `).run(user.id, dish.id, qty);

  return getCart(user);
}

export function updateCartItem(user: UserProfile, dishId: string, quantity: number): CartDTO {
  const db = getDb();
  const normalizedId = dishId.toUpperCase();
  const qty = Math.floor(Number(quantity));
  if (!Number.isFinite(qty) || qty < 0 || qty > 50) {
    throw new GuardrailError('INVALID_QUANTITY', 'Quantity must be between 0 and 50.', 400);
  }
  if (qty === 0) {
    return removeFromCart(user, normalizedId);
  }

  const dish = getDishRecord(normalizedId);
  if (!dish) {
    throw new GuardrailError('DISH_NOT_FOUND', `Dish "${dishId}" not found.`, 404);
  }
  const rest = getRestaurantRecord(dish.restaurantId)!;
  assertDishSafeForUser(user, dish, rest);

  const existing = db
    .prepare('SELECT quantity FROM cart_items WHERE user_id = ? AND dish_id = ?')
    .get(user.id, normalizedId);
  if (!existing) {
    throw new GuardrailError('ITEM_NOT_IN_CART', `Dish "${normalizedId}" is not in your cart.`, 404);
  }
  db.prepare('UPDATE cart_items SET quantity = ? WHERE user_id = ? AND dish_id = ?').run(
    qty,
    user.id,
    normalizedId
  );
  db.prepare('UPDATE carts SET updated_at = ? WHERE user_id = ?').run(
    new Date().toISOString(),
    user.id
  );
  return getCart(user);
}

export function removeFromCart(user: UserProfile, dishId: string): CartDTO {
  const db = getDb();
  db.prepare('DELETE FROM cart_items WHERE user_id = ? AND dish_id = ?').run(
    user.id,
    dishId.toUpperCase()
  );
  const remaining = (
    db.prepare('SELECT COUNT(*) as c FROM cart_items WHERE user_id = ?').get(user.id) as {
      c: number;
    }
  ).c;
  if (remaining === 0) {
    db.prepare('DELETE FROM carts WHERE user_id = ?').run(user.id);
  }
  return getCart(user);
}

export function clearCart(user: UserProfile): CartDTO {
  const db = getDb();
  db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
  db.prepare('DELETE FROM carts WHERE user_id = ?').run(user.id);
  return getCart(user);
}

export function previewOrder(user: UserProfile): OrderPreviewDTO {
  const db = getDb();
  const cart = getCart(user);
  if (cart.items.length === 0 || !cart.restaurantId) {
    throw new GuardrailError(
      'EMPTY_CART',
      'Your cart is empty. Add at least one dish before previewing an order.',
      400
    );
  }

  const rest = getRestaurantRecord(cart.restaurantId);
  if (!rest) {
    throw new GuardrailError('RESTAURANT_NOT_FOUND', 'Restaurant not found.', 404);
  }
  if (!rest.isOpen) {
    throw new GuardrailError(
      'RESTAURANT_CLOSED',
      `${rest.name} is currently closed and cannot accept orders.`,
      409
    );
  }

  // Re-validate every item against user's current diet & allergen profile (defense in depth!)
  for (const item of cart.items) {
    const dish = getDishRecord(item.dishId);
    if (!dish) {
      throw new GuardrailError('DISH_NOT_FOUND', `Dish "${item.dishId}" no longer exists.`, 404);
    }
    assertDishSafeForUser(user, dish, rest);
  }

  const cartHash = computeCartHash(user.id, cart.restaurantId, cart.items);
  const confirmationId = generateId('conf');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + CONFIG.confirmationTtlMs).toISOString();
  const requiresHighValue = cart.pricing.total > CONFIG.highValueThreshold;

  db.prepare(`
    INSERT INTO order_confirmations
      (id, user_id, restaurant_id, cart_hash, total, requires_high_value_confirm, expires_at, used, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
  `).run(
    confirmationId,
    user.id,
    rest.id,
    cartHash,
    cart.pricing.total,
    requiresHighValue ? 1 : 0,
    expiresAt,
    now.toISOString()
  );

  return {
    confirmationId,
    expiresAt,
    expiresInSeconds: Math.round(CONFIG.confirmationTtlMs / 1000),
    cartHash,
    restaurantId: rest.id,
    restaurantName: rest.name,
    deliveryAddress: user.address,
    city: user.city,
    items: cart.items,
    pricing: cart.pricing,
    etaMinutes: cart.etaMinutes ?? 25,
    requiresHighValueConfirmation: requiresHighValue,
    highValueThreshold: CONFIG.highValueThreshold,
    exceedsProfileBudget: cart.exceedsProfileBudget,
    profileBudget: user.budget,
    warnings: cart.warnings,
  };
}

export function placeOrder(
  user: UserProfile,
  confirmationId: string,
  options: { confirmHighValue?: boolean } = {}
): OrderDTO {
  const db = getDb();
  const confId = (confirmationId ?? '').trim();
  if (!confId) {
    throw new GuardrailError(
      'CONFIRMATION_REQUIRED',
      'place_order requires a valid confirmation_id returned by preview_order.',
      400
    );
  }

  const conf = db
    .prepare('SELECT * FROM order_confirmations WHERE id = ? AND user_id = ?')
    .get(confId, user.id) as
    | {
        id: string;
        user_id: string;
        restaurant_id: string;
        cart_hash: string;
        total: number;
        requires_high_value_confirm: number;
        expires_at: string;
        used: number;
      }
    | undefined;

  if (!conf) {
    throw new GuardrailError(
      'INVALID_CONFIRMATION',
      'Invalid confirmation_id. Call preview_order first to get a valid confirmation_id for your cart.',
      400
    );
  }
  if (conf.used === 1) {
    throw new GuardrailError(
      'CONFIRMATION_ALREADY_USED',
      'This confirmation_id has already been used. Call preview_order again for a new order.',
      409
    );
  }
  if (new Date(conf.expires_at).getTime() <= Date.now()) {
    throw new GuardrailError(
      'CONFIRMATION_EXPIRED',
      'This confirmation_id has expired. Call preview_order again to refresh your quote.',
      409
    );
  }

  const cart = getCart(user);
  if (cart.items.length === 0 || !cart.restaurantId) {
    throw new GuardrailError('EMPTY_CART', 'Your cart is empty.', 400);
  }

  const currentHash = computeCartHash(user.id, cart.restaurantId, cart.items);
  if (currentHash !== conf.cart_hash) {
    throw new GuardrailError(
      'CART_CHANGED',
      'Your cart changed after preview_order was called. Please call preview_order again.',
      409
    );
  }

  const rest = getRestaurantRecord(cart.restaurantId);
  if (!rest || !rest.isOpen) {
    throw new GuardrailError(
      'RESTAURANT_CLOSED',
      `${rest?.name ?? cart.restaurantId} is currently closed and cannot accept orders.`,
      409
    );
  }

  // Re-validate diet & allergens right before placing (defense in depth!)
  for (const item of cart.items) {
    const dish = getDishRecord(item.dishId);
    if (!dish) {
      throw new GuardrailError('DISH_NOT_FOUND', `Dish "${item.dishId}" no longer exists.`, 404);
    }
    assertDishSafeForUser(user, dish, rest);
  }

  // HARD GUARDRAIL: orders above ₹2,000 require explicit high-value re-confirmation!
  assertHighValueConfirmation(cart.pricing.total, options.confirmHighValue === true);

  const orderId = generateId('ord');
  const now = new Date().toISOString();

  db.exec('BEGIN TRANSACTION');
  try {
    const claim = db
      .prepare('UPDATE order_confirmations SET used = 1 WHERE id = ? AND used = 0')
      .run(confId);
    if (claim.changes === 0) {
      throw new GuardrailError(
        'CONFIRMATION_ALREADY_USED',
        'This confirmation_id has already been used.',
        409
      );
    }

    db.prepare(`
      INSERT INTO orders
        (id, user_id, restaurant_id, restaurant_name, status, delivery_address, city,
         subtotal, delivery_fee, taxes, total, eta_minutes, confirmation_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'PLACED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      orderId,
      user.id,
      rest.id,
      rest.name,
      user.address,
      user.city,
      cart.pricing.subtotal,
      cart.pricing.deliveryFee,
      cart.pricing.taxes,
      cart.pricing.total,
      cart.etaMinutes ?? 25,
      confId,
      now,
      now
    );

    const insertItem = db.prepare(`
      INSERT INTO order_items
        (order_id, dish_id, dish_name, quantity, unit_price, line_total, veg_type, spice_level, allergens_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const item of cart.items) {
      insertItem.run(
        orderId,
        item.dishId,
        item.dishName,
        item.quantity,
        item.unitPrice,
        item.lineTotal,
        item.vegType,
        item.spiceLevel,
        JSON.stringify(item.allergens)
      );
    }

    db.prepare(
      'INSERT INTO order_events (order_id, status, note, timestamp) VALUES (?, ?, ?, ?)'
    ).run(orderId, 'PLACED', 'Order placed and sent to the restaurant.', now);

    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(user.id);
    db.prepare('DELETE FROM carts WHERE user_id = ?').run(user.id);

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const order = getOrderByIdInternal(orderId)!;
  orderSimulator.notifyStatus(order);
  orderSimulator.scheduleOrder(order.id);
  return order;
}

export function getOrderByIdInternal(orderId: string): OrderDTO | null {
  const db = getDb();
  const row = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as
    | {
        id: string;
        user_id: string;
        restaurant_id: string;
        restaurant_name: string;
        status: OrderStatus;
        delivery_address: string;
        city: string;
        subtotal: number;
        delivery_fee: number;
        taxes: number;
        total: number;
        eta_minutes: number;
        created_at: string;
        updated_at: string;
      }
    | undefined;
  if (!row) return null;

  const itemRows = db
    .prepare('SELECT * FROM order_items WHERE order_id = ?')
    .all(row.id) as Array<{
    dish_id: string;
    dish_name: string;
    quantity: number;
    unit_price: number;
    line_total: number;
    veg_type: 'veg' | 'egg' | 'nonveg';
    spice_level: number;
    allergens_json: string;
  }>;

  const eventRows = db
    .prepare('SELECT status, note, timestamp FROM order_events WHERE order_id = ? ORDER BY id ASC')
    .all(row.id) as unknown as OrderEventDTO[];

  return {
    id: row.id,
    userId: row.user_id,
    restaurantId: row.restaurant_id,
    restaurantName: row.restaurant_name,
    status: row.status,
    deliveryAddress: row.delivery_address,
    city: row.city,
    items: itemRows.map((i) => ({
      dishId: i.dish_id,
      dishName: i.dish_name,
      quantity: i.quantity,
      unitPrice: i.unit_price,
      lineTotal: i.line_total,
      vegType: i.veg_type,
      spiceLevel: i.spice_level,
      allergens: JSON.parse(i.allergens_json || '[]'),
    })),
    pricing: {
      subtotal: row.subtotal,
      deliveryFee: row.delivery_fee,
      taxes: row.taxes,
      total: row.total,
      freeDeliverySavings: row.delivery_fee === 0 && row.subtotal > 0 ? CONFIG.deliveryFeeFlat : 0,
    },
    etaMinutes: row.eta_minutes,
    canCancel: CANCELLABLE_STATUSES.has(row.status),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    events: eventRows,
  };
}

orderSimulator.bindOrderReader(getOrderByIdInternal);

export function trackOrder(user: UserProfile, orderId: string): OrderDTO {
  const order = getOrderByIdInternal(orderId);
  if (!order || order.userId !== user.id) {
    throw new GuardrailError('ORDER_NOT_FOUND', `Order "${orderId}" not found.`, 404);
  }
  return order;
}

export function listOrders(user: UserProfile, limit = 20): OrderDTO[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT id FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(user.id, Math.min(Math.max(limit, 1), 100)) as Array<{ id: string }>;
  return rows.map((r) => getOrderByIdInternal(r.id)).filter((o): o is OrderDTO => o !== null);
}

export function cancelOrder(user: UserProfile, orderId: string, reason?: string): OrderDTO {
  const db = getDb();
  const order = trackOrder(user, orderId);
  if (!CANCELLABLE_STATUSES.has(order.status)) {
    throw new GuardrailError(
      'ORDER_NOT_CANCELLABLE',
      `Order ${order.id} is already ${order.status} and can no longer be cancelled.`,
      409,
      { status: order.status }
    );
  }
  orderSimulator.cancelTimer(order.id);
  const now = new Date().toISOString();
  db.prepare("UPDATE orders SET status = 'CANCELLED', updated_at = ? WHERE id = ?").run(
    now,
    order.id
  );
  db.prepare(
    'INSERT INTO order_events (order_id, status, note, timestamp) VALUES (?, ?, ?, ?)'
  ).run(order.id, 'CANCELLED', reason?.trim() || 'Cancelled by user.', now);

  const updated = getOrderByIdInternal(order.id)!;
  orderSimulator.notifyStatus(updated);
  return updated;
}

export interface UsualRecommendation {
  restaurantId: string;
  restaurantName: string;
  dishId: string;
  dishName: string;
  orderCount: number;
  price: number;
  lastOrderedAt: string;
}

export function getUsualPreferences(user: UserProfile): UsualRecommendation[] {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT o.restaurant_id, o.restaurant_name, oi.dish_id, oi.dish_name,
             COUNT(*) as order_count, oi.unit_price, MAX(o.created_at) as last_ordered_at
      FROM orders o
      JOIN order_items oi ON oi.order_id = o.id
      JOIN restaurants r ON r.id = o.restaurant_id
      WHERE o.user_id = ? AND o.status != 'CANCELLED' AND r.is_open = 1
      GROUP BY oi.dish_id
      ORDER BY order_count DESC, last_ordered_at DESC
      LIMIT 5
    `)
    .all(user.id) as Array<{
    restaurant_id: string;
    restaurant_name: string;
    dish_id: string;
    dish_name: string;
    order_count: number;
    unit_price: number;
    last_ordered_at: string;
  }>;

  return rows.map((r) => ({
    restaurantId: r.restaurant_id,
    restaurantName: r.restaurant_name,
    dishId: r.dish_id,
    dishName: r.dish_name,
    orderCount: r.order_count,
    price: r.unit_price,
    lastOrderedAt: r.last_ordered_at,
  }));
}

export function getTimeOfDaySuggestions(user: UserProfile, hourOverride?: number): {
  slot: string;
  greeting: string;
  prompts: string[];
} {
  const hour = hourOverride ?? new Date().getHours();
  const usuals = getUsualPreferences(user);
  const allergenNote =
    user.allergens.length > 0 ? `, no ${user.allergens[0].replace('_', ' ')}` : '';
  const dietLabel =
    user.diet === 'jain' ? 'Jain' : user.diet === 'veg' ? 'veg' : user.diet === 'eggetarian' ? 'eggetarian' : '';

  let slot = 'Dinner';
  let greeting = 'Good evening! Craving something comforting tonight?';
  let prompts: string[] = [];

  if (hour >= 5 && hour < 11) {
    slot = 'Breakfast';
    greeting = 'Good morning! Start with something warm and fresh.';
    prompts = [
      `Light ${dietLabel || 'South Indian'} breakfast under ₹250${allergenNote}`,
      `Quick breakfast arriving in 25 minutes`,
      `Filter coffee or paratha under ₹200`,
    ];
  } else if (hour >= 11 && hour < 16) {
    slot = 'Lunch';
    greeting = 'Lunchtime! Want something filling that arrives fast?';
    prompts = [
      `Order something spicy under ₹300 that arrives in 30 minutes${allergenNote}`,
      `Kuch tasty ${dietLabel || 'veg'} lunch 350 ke under`,
      `Quick biryani combo for two`,
    ];
  } else if (hour >= 16 && hour < 19) {
    slot = 'Evening Snacks';
    greeting = 'Chai-time cravings? Let Genie pick quick snacks.';
    prompts = [
      `Street food snacks under ₹200${allergenNote}`,
      `A sweet dessert under ₹150`,
      `Something crispy and mildly spiced`,
    ];
  } else if (hour >= 19 && hour < 23) {
    slot = 'Dinner';
    greeting = 'Good evening! Ready to sort tonight’s dinner?';
    prompts = [
      `Order something spicy under ₹350 that arrives in 30 minutes${allergenNote}`,
      `Family dinner from one top-rated restaurant`,
      `Hinglish: kuch mild ${dietLabel || 'veg'} dinner dikhao`,
    ];
  } else {
    slot = 'Late Night';
    greeting = 'Up late? Here are quick comfort picks open nearby.';
    prompts = [
      `Quick comfort food under ₹300${allergenNote}`,
      `Late-night rolls or biryani`,
      `Something light under ₹200`,
    ];
  }

  if (usuals.length > 0) {
    prompts.unshift(`Order my usual ${usuals[0].dishName} from ${usuals[0].restaurantName}`);
  }

  return { slot, greeting, prompts: prompts.slice(0, 4) };
}
