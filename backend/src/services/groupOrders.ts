import crypto from 'node:crypto';
import { getDb } from '../../../sqlite/schema.js';
import { GuardrailError, assertDishSafeForUser } from '../guardrails.js';
import type { UserProfile } from '../types.js';
import { generateId } from '../utils/auth.js';
import { addToCart, clearCart, getDishRecord, getRestaurantRecord } from './commerce.js';

export interface GroupOrderDTO {
  code: string;
  title: string;
  hostUserId: string;
  restaurantId: string;
  restaurantName: string;
  status: string;
  createdAt: string;
  items: Array<{
    id: string;
    participantName: string;
    dishId: string;
    dishName: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
    vegType: string;
    allergens: string[];
  }>;
  total: number;
}

export function createGroupOrder(
  host: UserProfile,
  restaurantId: string,
  title?: string
): GroupOrderDTO {
  const db = getDb();
  const rest = getRestaurantRecord(restaurantId);
  if (!rest) {
    throw new GuardrailError('RESTAURANT_NOT_FOUND', `Restaurant "${restaurantId}" not found.`, 404);
  }
  if (!rest.isOpen) {
    throw new GuardrailError('RESTAURANT_CLOSED', `${rest.name} is currently closed.`, 409);
  }
  const code = crypto.randomBytes(3).toString('hex').toUpperCase();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO group_orders (code, host_user_id, restaurant_id, title, status, created_at)
    VALUES (?, ?, ?, ?, 'OPEN', ?)
  `).run(code, host.id, rest.id, (title?.trim() || `${host.name}'s Group Order`).slice(0, 80), now);
  return getGroupOrder(code)!;
}

export function getGroupOrder(code: string): GroupOrderDTO | null {
  const db = getDb();
  const row = db
    .prepare(`
      SELECT g.*, r.name as r_name
      FROM group_orders g
      JOIN restaurants r ON r.id = g.restaurant_id
      WHERE g.code = ?
    `)
    .get(code.toUpperCase()) as
    | {
        code: string;
        host_user_id: string;
        restaurant_id: string;
        r_name: string;
        title: string;
        status: string;
        created_at: string;
      }
    | undefined;
  if (!row) return null;

  const items = db
    .prepare(`
      SELECT gi.id, gi.participant_name, gi.dish_id, gi.quantity, d.name as d_name,
             d.price, d.veg_type, d.allergens_json
      FROM group_order_items gi
      JOIN dishes d ON d.id = gi.dish_id
      WHERE gi.group_code = ?
      ORDER BY gi.created_at ASC
    `)
    .all(row.code) as Array<{
    id: string;
    participant_name: string;
    dish_id: string;
    quantity: number;
    d_name: string;
    price: number;
    veg_type: string;
    allergens_json: string;
  }>;

  const mapped = items.map((i) => ({
    id: i.id,
    participantName: i.participant_name,
    dishId: i.dish_id,
    dishName: i.d_name,
    quantity: i.quantity,
    unitPrice: i.price,
    lineTotal: i.price * i.quantity,
    vegType: i.veg_type,
    allergens: JSON.parse(i.allergens_json || '[]'),
  }));

  return {
    code: row.code,
    title: row.title,
    hostUserId: row.host_user_id,
    restaurantId: row.restaurant_id,
    restaurantName: row.r_name,
    status: row.status,
    createdAt: row.created_at,
    items: mapped,
    total: mapped.reduce((s, i) => s + i.lineTotal, 0),
  };
}

export function listHostGroupOrders(host: UserProfile): GroupOrderDTO[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT code FROM group_orders WHERE host_user_id = ? ORDER BY created_at DESC LIMIT 10')
    .all(host.id) as Array<{ code: string }>;
  return rows.map((r) => getGroupOrder(r.code)).filter((g): g is GroupOrderDTO => g !== null);
}

export function addGroupOrderItem(
  code: string,
  participantName: string,
  dishId: string,
  quantity = 1,
  participantProfile?: { diet?: UserProfile['diet']; allergens?: string[] }
): GroupOrderDTO {
  const db = getDb();
  const group = getGroupOrder(code);
  if (!group) {
    throw new GuardrailError('GROUP_NOT_FOUND', `Group order "${code}" not found.`, 404);
  }
  if (group.status !== 'OPEN') {
    throw new GuardrailError('GROUP_CLOSED', 'This group order is no longer accepting items.', 409);
  }
  const dish = getDishRecord(dishId);
  if (!dish || dish.restaurantId !== group.restaurantId) {
    throw new GuardrailError(
      'INVALID_DISH',
      `Dish must belong to ${group.restaurantName} (${group.restaurantId}).`,
      400
    );
  }
  const rest = getRestaurantRecord(group.restaurantId)!;
  if (participantProfile) {
    assertDishSafeForUser(
      { diet: participantProfile.diet ?? 'nonveg', allergens: participantProfile.allergens ?? [] },
      dish,
      rest
    );
  } else if (!rest.isOpen) {
    throw new GuardrailError('RESTAURANT_CLOSED', `${rest.name} is currently closed.`, 409);
  }

  db.prepare(`
    INSERT INTO group_order_items (id, group_code, participant_name, dish_id, quantity, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    generateId('gi'),
    group.code,
    (participantName?.trim() || 'Guest').slice(0, 40),
    dish.id,
    Math.min(20, Math.max(1, Math.floor(quantity))),
    new Date().toISOString()
  );

  return getGroupOrder(group.code)!;
}

export function importGroupOrderToHostCart(host: UserProfile, code: string) {
  const group = getGroupOrder(code);
  if (!group || group.hostUserId !== host.id) {
    throw new GuardrailError('GROUP_NOT_FOUND', 'Group order not found.', 404);
  }
  if (group.items.length === 0) {
    throw new GuardrailError('EMPTY_GROUP', 'No items in this group order yet.', 400);
  }

  clearCart(host);
  for (const item of group.items) {
    addToCart(host, item.dishId, item.quantity, true);
  }
  const db = getDb();
  db.prepare("UPDATE group_orders SET status = 'LOCKED' WHERE code = ?").run(group.code);
  return { group: getGroupOrder(group.code)!, importedCount: group.items.length };
}

