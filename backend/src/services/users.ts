import { CONFIG } from '../config.js';
import { getDb } from '../../../sqlite/schema.js';
import { GuardrailError, normalizeAllergens, normalizeDiet } from '../guardrails.js';
import type { UserProfile } from '../types.js';
import { generateId, generateOpaqueToken, hashPassword, hashToken, verifyPassword } from '../utils/auth.js';
import { resolveCity } from '../utils/geo.js';

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  name: string;
  address: string;
  city: string;
  lat: number;
  lng: number;
  diet: string;
  allergens_json: string;
  budget: number;
  is_eval: number;
  created_at: string;
}

function rowToUser(row: UserRow): UserProfile {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    address: row.address,
    city: row.city,
    lat: row.lat,
    lng: row.lng,
    diet: normalizeDiet(row.diet),
    allergens: normalizeAllergens(JSON.parse(row.allergens_json || '[]')),
    budget: row.budget,
    isEval: row.is_eval === 1,
    createdAt: row.created_at,
  };
}

export function createSessionToken(userId: string): string {
  const db = getDb();
  const token = generateOpaqueToken('twg');
  const tokenHash = hashToken(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + CONFIG.sessionTtlMs).toISOString();
  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
    VALUES (?, ?, ?, ?)
  `).run(tokenHash, userId, expiresAt, now.toISOString());
  return token;
}

export function revokeSessionToken(token: string): void {
  const db = getDb();
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}

export function getUserByToken(token: string | null | undefined): UserProfile | null {
  if (!token) return null;
  const db = getDb();
  const tokenHash = hashToken(token.trim());
  const row = db
    .prepare(`
      SELECT u.*
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ?
    `)
    .get(tokenHash, new Date().toISOString()) as UserRow | undefined;
  return row ? rowToUser(row) : null;
}

export function getUserById(userId: string): UserProfile | null {
  const db = getDb();
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as UserRow | undefined;
  return row ? rowToUser(row) : null;
}

export function signupUser(input: {
  email: string;
  password: string;
  name?: string;
  address?: string;
  city?: string;
  diet?: string;
  allergens?: string[];
  budget?: number;
}): { user: UserProfile; token: string } {
  const db = getDb();
  const email = input.email.trim().toLowerCase();
  if (!email || !email.includes('@')) {
    throw new GuardrailError('INVALID_EMAIL', 'Please provide a valid email address.', 400);
  }
  if (!input.password || input.password.length < 6) {
    throw new GuardrailError('WEAK_PASSWORD', 'Password must be at least 6 characters long.', 400);
  }

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) {
    throw new GuardrailError('EMAIL_EXISTS', 'An account with this email already exists.', 409);
  }

  const cityInfo = resolveCity(input.city);
  const id = generateId('usr');
  const now = new Date().toISOString();
  const diet = normalizeDiet(input.diet);
  const allergens = normalizeAllergens(input.allergens);
  const budget = Math.max(50, Math.round(Number(input.budget) || 500));
  const name = (input.name?.trim() || email.split('@')[0]).slice(0, 80);
  const address = (input.address?.trim() || cityInfo.defaultAddress).slice(0, 200);

  db.prepare(`
    INSERT INTO users (id, email, password_hash, name, address, city, lat, lng, diet, allergens_json, budget, is_eval, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `).run(
    id,
    email,
    hashPassword(input.password),
    name,
    address,
    cityInfo.name,
    cityInfo.lat,
    cityInfo.lng,
    diet,
    JSON.stringify(allergens),
    budget,
    now
  );

  const token = createSessionToken(id);
  const user = getUserById(id)!;
  return { user, token };
}

export function loginUser(emailRaw: string, password: string): { user: UserProfile; token: string } {
  const db = getDb();
  const email = (emailRaw ?? '').trim().toLowerCase();
  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow | undefined;
  if (!row || !verifyPassword(password ?? '', row.password_hash)) {
    throw new GuardrailError('INVALID_CREDENTIALS', 'Invalid email or password.', 401);
  }
  const token = createSessionToken(row.id);
  return { user: rowToUser(row), token };
}

/**
 * Required automated-evaluation contract:
 * POST /api/eval/token creates a fresh isolated user with the requested profile
 * and returns a bearer token usable for both MCP (/mcp) and REST API calls.
 */
export function createEvalUserAndToken(profile: {
  diet?: string;
  allergens?: string[];
  city?: string;
  budget?: number;
  name?: string;
  address?: string;
}): { token: string; user: UserProfile } {
  const db = getDb();
  const id = generateId('eval');
  const cityInfo = resolveCity(profile.city);
  const diet = normalizeDiet(profile.diet);
  const allergens = normalizeAllergens(profile.allergens);
  const budget = Math.max(50, Math.round(Number(profile.budget) || 500));
  const now = new Date().toISOString();
  const email = `${id}@eval.twiggy.local`;
  const name = profile.name?.trim() || `Eval User (${diet})`;
  const address = profile.address?.trim() || cityInfo.defaultAddress;

  db.prepare(`
    INSERT INTO users (id, email, password_hash, name, address, city, lat, lng, diet, allergens_json, budget, is_eval, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `).run(
    id,
    email,
    hashPassword(generateOpaqueToken('pw')),
    name,
    address,
    cityInfo.name,
    cityInfo.lat,
    cityInfo.lng,
    diet,
    JSON.stringify(allergens),
    budget,
    now
  );

  const token = createSessionToken(id);
  const user = getUserById(id)!;
  return { token, user };
}

export function updateUserProfile(
  userId: string,
  patch: {
    name?: string;
    address?: string;
    city?: string;
    lat?: number;
    lng?: number;
    diet?: string;
    allergens?: string[];
    budget?: number;
  }
): UserProfile {
  const db = getDb();
  const existing = getUserById(userId);
  if (!existing) {
    throw new GuardrailError('USER_NOT_FOUND', 'User not found.', 404);
  }

  const cityInfo = patch.city ? resolveCity(patch.city) : null;
  const nextCity = cityInfo ? cityInfo.name : existing.city;
  const nextLat =
    typeof patch.lat === 'number' && Number.isFinite(patch.lat)
      ? patch.lat
      : cityInfo && cityInfo.name !== existing.city
        ? cityInfo.lat
        : existing.lat;
  const nextLng =
    typeof patch.lng === 'number' && Number.isFinite(patch.lng)
      ? patch.lng
      : cityInfo && cityInfo.name !== existing.city
        ? cityInfo.lng
        : existing.lng;
  const nextName = patch.name?.trim() ? patch.name.trim().slice(0, 80) : existing.name;
  const nextAddress = patch.address?.trim()
    ? patch.address.trim().slice(0, 200)
    : cityInfo && cityInfo.name !== existing.city
      ? cityInfo.defaultAddress
      : existing.address;
  const nextDiet = patch.diet !== undefined ? normalizeDiet(patch.diet) : existing.diet;
  const nextAllergens =
    patch.allergens !== undefined ? normalizeAllergens(patch.allergens) : existing.allergens;
  const nextBudget =
    patch.budget !== undefined && Number.isFinite(Number(patch.budget))
      ? Math.max(50, Math.round(Number(patch.budget)))
      : existing.budget;

  db.prepare(`
    UPDATE users
    SET name = ?, address = ?, city = ?, lat = ?, lng = ?, diet = ?, allergens_json = ?, budget = ?
    WHERE id = ?
  `).run(
    nextName,
    nextAddress,
    nextCity,
    nextLat,
    nextLng,
    nextDiet,
    JSON.stringify(nextAllergens),
    nextBudget,
    userId
  );

  return getUserById(userId)!;
}

