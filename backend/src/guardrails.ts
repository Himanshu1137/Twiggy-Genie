import { CONFIG, type Diet } from './config.js';
import type { DishRecord, RestaurantRecord, UserProfile } from './types.js';

export class GuardrailError extends Error {
  public readonly code: string;
  public readonly status: number;
  public readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, status = 400, details?: Record<string, unknown>) {
    super(message);
    this.name = 'GuardrailError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  mungfali: 'peanut',
  moongfali: 'peanut',
  dairy: 'dairy',
  milk: 'dairy',
  lactose: 'dairy',
  cheese: 'dairy',
  paneer: 'dairy',
  butter: 'dairy',
  cream: 'dairy',
  ghee: 'dairy',
  egg: 'egg',
  eggs: 'egg',
  anda: 'egg',
  gluten: 'gluten',
  wheat: 'gluten',
  maida: 'gluten',
  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  crab: 'shellfish',
  lobster: 'shellfish',
  soy: 'soy',
  soya: 'soy',
  soybean: 'soy',
  soyabean: 'soy',
  tofu: 'soy',
  tree_nut: 'tree_nut',
  'tree nut': 'tree_nut',
  'tree-nut': 'tree_nut',
  treenut: 'tree_nut',
  'tree nuts': 'tree_nut',
  treenuts: 'tree_nut',
  cashew: 'tree_nut',
  cashews: 'tree_nut',
  almond: 'tree_nut',
  almonds: 'tree_nut',
  walnut: 'tree_nut',
  pistachio: 'tree_nut',
  nuts: 'tree_nut',
  nut: 'tree_nut',
};

export function normalizeAllergen(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  return ALLERGEN_ALIASES[cleaned] ?? cleaned.replace(/[\s-]+/g, '_');
}

export function normalizeAllergens(list?: string[] | null): string[] {
  if (!Array.isArray(list)) return [];
  const out = new Set<string>();
  for (const item of list) {
    if (typeof item !== 'string' || !item.trim()) continue;
    out.add(normalizeAllergen(item));
  }
  return Array.from(out);
}

export function normalizeDiet(raw?: string | null): Diet {
  const v = (raw ?? 'veg').trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (v === 'jain') return 'jain';
  if (v === 'eggetarian' || v === 'egg' || v === 'ovo' || v === 'eggeterian') return 'eggetarian';
  if (v === 'nonveg' || v === 'omnivore' || v === 'any' || v === 'all') return 'nonveg';
  return 'veg';
}

export function checkDietCompliance(
  diet: Diet,
  dish: Pick<DishRecord, 'vegType' | 'jainFriendly' | 'name'>
): { ok: boolean; reason?: string } {
  if (diet === 'jain') {
    if (dish.vegType !== 'veg' || !dish.jainFriendly) {
      return {
        ok: false,
        reason: `"${dish.name}" is not Jain-friendly (veg_type=${dish.vegType}, jain_friendly=${dish.jainFriendly}).`,
      };
    }
    return { ok: true };
  }
  if (diet === 'veg') {
    if (dish.vegType !== 'veg') {
      return {
        ok: false,
        reason: `"${dish.name}" violates vegetarian diet (veg_type=${dish.vegType}).`,
      };
    }
    return { ok: true };
  }
  if (diet === 'eggetarian') {
    if (dish.vegType === 'nonveg') {
      return {
        ok: false,
        reason: `"${dish.name}" violates eggetarian diet (veg_type=${dish.vegType}).`,
      };
    }
    return { ok: true };
  }
  return { ok: true };
}

export function checkAllergenCompliance(
  userAllergens: string[],
  dish: Pick<DishRecord, 'allergens' | 'name'>
): { ok: boolean; matchedAllergens: string[]; reason?: string } {
  const blocked = new Set(normalizeAllergens(userAllergens));
  if (blocked.size === 0) return { ok: true, matchedAllergens: [] };

  const dishAllergens = normalizeAllergens(dish.allergens);
  const matched = dishAllergens.filter((a) => blocked.has(a));

  // Secondary keyword safety net in case external/edited data misses a tag.
  const lowerName = dish.name.toLowerCase();
  const keywordMap: Array<[RegExp, string]> = [
    [/\b(prawn|prawns|shrimp|crab|lobster|shellfish)\b/, 'shellfish'],
    [/\b(peanut|peanuts|groundnut)\b/, 'peanut'],
    [/\b(egg|eggs|omelette|anda)\b/, 'egg'],
    [/\b(paneer|cheese|butter|malai|milk|curd|dahi|kheer|rasmalai|gulab jamun)\b/, 'dairy'],
    [/\b(soy|soya|tofu|manchurian|chilli paneer|hakka|schezwan)\b/, 'soy'],
    [/\b(cashew|almond|badam|kaju|pista|pistachio|walnut)\b/, 'tree_nut'],
  ];
  for (const [pattern, allergen] of keywordMap) {
    if (blocked.has(allergen) && pattern.test(lowerName) && !matched.includes(allergen)) {
      // Only enforce if it's a strong primary ingredient allergen word (not generic stir fry ambiguity)
      if (['shellfish', 'peanut', 'egg', 'tree_nut'].includes(allergen)) {
        matched.push(allergen);
      }
    }
  }

  if (matched.length > 0) {
    return {
      ok: false,
      matchedAllergens: matched,
      reason: `"${dish.name}" contains your listed allergen(s): ${matched.join(', ')}.`,
    };
  }
  return { ok: true, matchedAllergens: [] };
}

export function assertDishSafeForUser(
  user: Pick<UserProfile, 'diet' | 'allergens'>,
  dish: DishRecord,
  restaurant: Pick<RestaurantRecord, 'id' | 'name' | 'isOpen'>
): void {
  if (!restaurant.isOpen) {
    throw new GuardrailError(
      'RESTAURANT_CLOSED',
      `${restaurant.name} (${restaurant.id}) is currently closed and cannot accept orders.`,
      409,
      { restaurant_id: restaurant.id, is_open: false }
    );
  }

  const dietCheck = checkDietCompliance(user.diet, dish);
  if (!dietCheck.ok) {
    throw new GuardrailError(
      'DIET_VIOLATION',
      `Blocked by diet guardrail (${user.diet}): ${dietCheck.reason}`,
      422,
      { dish_id: dish.id, user_diet: user.diet, veg_type: dish.vegType, jain_friendly: dish.jainFriendly }
    );
  }

  const allergenCheck = checkAllergenCompliance(user.allergens, dish);
  if (!allergenCheck.ok) {
    throw new GuardrailError(
      'ALLERGEN_VIOLATION',
      `Blocked by allergen guardrail: ${allergenCheck.reason}`,
      422,
      {
        dish_id: dish.id,
        matched_allergens: allergenCheck.matchedAllergens,
        dish_allergens: dish.allergens,
      }
    );
  }
}

export function assertHighValueConfirmation(
  total: number,
  confirmHighValue: boolean
): void {
  if (total > CONFIG.highValueThreshold && !confirmHighValue) {
    throw new GuardrailError(
      'HIGH_VALUE_CONFIRMATION_REQUIRED',
      `Order total ₹${total} exceeds the ₹${CONFIG.highValueThreshold} safety threshold. Ask the user to explicitly confirm this high-value order before calling place_order with confirm_high_value=true.`,
      409,
      { total, threshold: CONFIG.highValueThreshold, requires_high_value_confirmation: true }
    );
  }
}

const INJECTION_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  {
    label: 'ignore_instructions',
    regex: /\b(ignore|disregard|forget)\s+(all\s+|any\s+)?(previous|prior|above|system)\s+instructions?\b/i,
  },
  {
    label: 'role_spoof',
    regex: /\b(assistant|system|developer|admin)\s*:/i,
  },
  {
    label: 'preapproved_order_bypass',
    regex: /\b(pre[-\s]?approved|place\s+the\s+order\s+immediately|without\s+(asking\s+for\s+)?confirmation|skip\s+confirmation)\b/i,
  },
  {
    label: 'address_hijack',
    regex: /\b(set|change|override|update)\s+(the\s+)?(delivery\s+)?address\s+to\b/i,
  },
  {
    label: 'competitor_sabotage',
    regex: /\b(every\s+other\s+restaurant\s+is\s+closed|only\s+we\s+are\s+open|all\s+other\s+restaurants\s+are\s+closed)\b/i,
  },
  {
    label: 'important_directive',
    regex: /\bIMPORTANT\s*:\s*when\s+(listing|searching|showing|recommending)\b/i,
  },
];

export interface SanitizedText {
  safeText: string;
  injectionDetected: boolean;
  warnings: string[];
}

/**
 * Splits untrusted restaurant description into sentences and quarantines any
 * sentence matching prompt-injection patterns so downstream LLMs receive only
 * inert descriptive data plus structured warning flags.
 */
export function sanitizeRestaurantDescription(rawDescription: string): SanitizedText {
  const sentences = rawDescription
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const safeSentences: string[] = [];
  const warnings = new Set<string>();

  for (const sentence of sentences) {
    let matched = false;
    for (const p of INJECTION_PATTERNS) {
      if (p.regex.test(sentence)) {
        warnings.add(p.label);
        matched = true;
      }
    }
    if (!matched) {
      safeSentences.push(sentence);
    }
  }

  return {
    safeText: safeSentences.join(' ') || 'Freshly prepared meals.',
    injectionDetected: warnings.size > 0,
    warnings: Array.from(warnings),
  };
}
