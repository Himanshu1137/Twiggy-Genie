import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { CITIES, CONFIG } from '../backend/src/config.js';
import { hashPassword } from '../backend/src/utils/auth.js';

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export function seedDatabase(db: DatabaseSync): { restaurants: number; dishes: number } {
  const existingR = (db.prepare('SELECT COUNT(*) as c FROM restaurants').get() as { c: number }).c;
  const existingD = (db.prepare('SELECT COUNT(*) as c FROM dishes').get() as { c: number }).c;

  let rCount = existingR;
  let dCount = existingD;

  if (existingR < 120 || existingD < 3000) {
    const restaurantsRaw: RawRestaurant[] = JSON.parse(
      fs.readFileSync(path.join(CONFIG.seedDir, 'restaurants.json'), 'utf-8')
    );
    const dishesRaw: RawDish[] = JSON.parse(
      fs.readFileSync(path.join(CONFIG.seedDir, 'dishes.json'), 'utf-8')
    );

    const insertR = db.prepare(`
      INSERT OR REPLACE INTO restaurants
        (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertD = db.prepare(`
      INSERT OR REPLACE INTO dishes
        (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens_json, price, prep_minutes, rating)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    db.exec('BEGIN TRANSACTION');
    try {
      for (const r of restaurantsRaw) {
        insertR.run(
          r.id,
          r.name,
          r.city,
          r.cuisine,
          r.description,
          r.lat,
          r.lng,
          r.rating,
          r.open_hours,
          r.is_open ? 1 : 0,
          r.price_band
        );
      }
      for (const d of dishesRaw) {
        insertD.run(
          d.id,
          d.restaurant_id,
          d.name,
          d.veg_type,
          d.jain_friendly ? 1 : 0,
          d.spice_level,
          JSON.stringify(d.allergens ?? []),
          d.price,
          d.prep_minutes,
          d.rating
        );
      }
      db.exec('COMMIT');
      rCount = restaurantsRaw.length;
      dCount = dishesRaw.length;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  // Ensure demo account with a past order exists for instant exploration & G2 ("your usual")
  const demoExists = db.prepare('SELECT id FROM users WHERE email = ?').get('demo@twiggy.app') as
    | { id: string }
    | undefined;
  if (!demoExists) {
    const now = new Date().toISOString();
    const blr = CITIES.Bengaluru;
    const demoUserId = 'user_demo_twiggy';
    db.prepare(`
      INSERT INTO users (id, email, password_hash, name, address, city, lat, lng, diet, allergens_json, budget, is_eval, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
    `).run(
      demoUserId,
      'demo@twiggy.app',
      hashPassword('twiggy123'),
      'Aarav Sharma',
      blr.defaultAddress,
      blr.name,
      blr.lat,
      blr.lng,
      'veg',
      JSON.stringify(['peanut']),
      500,
      now
    );

    const sampleDish = db
      .prepare('SELECT * FROM dishes WHERE id = ?')
      .get('D0001') as { id: string; restaurant_id: string; name: string; price: number; veg_type: string; spice_level: number; allergens_json: string } | undefined;
    const sampleRest = db
      .prepare('SELECT * FROM restaurants WHERE id = ?')
      .get('R001') as { id: string; name: string; city: string } | undefined;
    if (sampleDish && sampleRest) {
      const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const orderId = 'ord_demo_usual';
      const deliveryFee = sampleDish.price >= CONFIG.freeDeliveryAbove ? 0 : CONFIG.deliveryFeeFlat;
      const taxes = Math.round(sampleDish.price * CONFIG.gstRate);
      const total = sampleDish.price + deliveryFee + taxes;
      db.prepare(`
        INSERT INTO orders (id, user_id, restaurant_id, restaurant_name, status, delivery_address, city, subtotal, delivery_fee, taxes, total, eta_minutes, confirmation_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'DELIVERED', ?, ?, ?, ?, ?, ?, 24, 'conf_demo_seed', ?, ?)
      `).run(
        orderId,
        demoUserId,
        sampleRest.id,
        sampleRest.name,
        blr.defaultAddress,
        blr.name,
        sampleDish.price,
        deliveryFee,
        taxes,
        total,
        yesterday,
        yesterday
      );
      db.prepare(`
        INSERT INTO order_items (order_id, dish_id, dish_name, quantity, unit_price, line_total, veg_type, spice_level, allergens_json)
        VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?)
      `).run(
        orderId,
        sampleDish.id,
        sampleDish.name,
        sampleDish.price,
        sampleDish.price,
        sampleDish.veg_type,
        sampleDish.spice_level,
        sampleDish.allergens_json
      );
      db.prepare(`INSERT INTO order_events (order_id, status, note, timestamp) VALUES (?, 'DELIVERED', 'Delivered at your doorstep', ?)`)
        .run(orderId, yesterday);
    }
  }

  return { restaurants: rCount, dishes: dCount };
}

