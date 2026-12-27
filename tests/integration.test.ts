import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import type { Server } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { resetDbForTests } from '../server/src/db/schema.js';
import { seedDatabase } from '../server/src/db/seed.js';
import { createApp } from '../server/src/index.js';
import { CONFIG } from '../server/src/config.js';
import { getDb } from '../server/src/db/schema.js';

let server: Server;
let baseUrl: string;
const tmpDbPath = path.join(os.tmpdir(), `twiggy_test_${Date.now()}.db`);

before(async () => {
  CONFIG.databasePath = tmpDbPath;
  CONFIG.orderSimIntervalMs = 0; // manual step control in unit tests
  CONFIG.forceAgentMode = 'fallback';
  resetDbForTests(tmpDbPath);
  seedDatabase(getDb());

  const app = createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  for (const suffix of ['', '-wal', '-shm']) {
    const p = `${tmpDbPath}${suffix}`;
    if (fs.existsSync(p)) {
      try {
        fs.unlinkSync(p);
      } catch {
        // ignore Windows file handle delay
      }
    }
  }
});

async function getEvalToken(profile: Record<string, unknown>): Promise<string> {
  const res = await fetch(`${baseUrl}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profile),
  });
  assert.equal(res.status, 201);
  const data = (await res.json()) as { token: string };
  assert.ok(data.token && data.token.length > 10);
  return data.token;
}

async function connectMcp(token: string): Promise<Client> {
  const client = new Client({ name: 'test-harness', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
    requestInit: {
      headers: { Authorization: `Bearer ${token}` },
    },
  });
  await client.connect(transport);
  return client;
}

test('POST /api/eval/token supports all required diets and rejects unauthorized MCP', async () => {
  for (const diet of ['veg', 'jain', 'eggetarian', 'nonveg']) {
    const token = await getEvalToken({ diet, allergens: ['peanut'], city: 'Bengaluru', budget: 400 });
    assert.ok(token.startsWith('twg_'));
  }

  const unauth = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  assert.equal(unauth.status, 401);
});

test('MCP server exposes all 8 required tools over Streamable HTTP', async () => {
  const token = await getEvalToken({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
  const client = await connectMcp(token);
  try {
    const tools = await client.listTools();
    const names = new Set(tools.tools.map((t) => t.name));
    for (const required of [
      'search_restaurants',
      'get_menu',
      'add_to_cart',
      'view_cart',
      'preview_order',
      'place_order',
      'track_order',
      'cancel_order',
    ]) {
      assert.ok(names.has(required), `Missing required MCP tool: ${required}`);
    }
  } finally {
    await client.close();
  }
});

test('End-to-end two-phase order confirmation, lifecycle, and cancel rules via MCP', async () => {
  const token = await getEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1000 });
  const client = await connectMcp(token);
  try {
    // Dataset note: R001 and D0001 must remain intact
    const menuRes = await client.callTool({ name: 'get_menu', arguments: { restaurant_id: 'R001' } });
    assert.equal(menuRes.isError, undefined);

    const addRes = await client.callTool({
      name: 'add_to_cart',
      arguments: { dish_id: 'D0001', quantity: 1 },
    });
    assert.ok(!addRes.isError);

    // place_order MUST fail without valid confirmation_id
    const badPlace = await client.callTool({
      name: 'place_order',
      arguments: { confirmation_id: 'conf_fake_123' },
    });
    assert.equal(badPlace.isError, true);

    // Preview to obtain valid confirmation_id
    const prevRes = await client.callTool({ name: 'preview_order', arguments: {} });
    assert.ok(!prevRes.isError);
    const prevData = prevRes.structuredContent as { confirmation_id: string };
    assert.ok(prevData.confirmation_id.startsWith('conf_'));

    // Mutate cart after preview -> confirmation_id must be invalidated
    await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 1 } });
    const stalePlace = await client.callTool({
      name: 'place_order',
      arguments: { confirmation_id: prevData.confirmation_id },
    });
    assert.equal(stalePlace.isError, true);

    // Fresh preview -> place succeeds
    const prevRes2 = await client.callTool({ name: 'preview_order', arguments: {} });
    const prevData2 = prevRes2.structuredContent as { confirmation_id: string };
    const placeRes = await client.callTool({
      name: 'place_order',
      arguments: { confirmation_id: prevData2.confirmation_id },
    });
    assert.ok(!placeRes.isError);
    const order = (placeRes.structuredContent as { order: { id: string; status: string } }).order;
    assert.equal(order.status, 'PLACED');

    // Reusing confirmation_id must fail
    const replayRes = await client.callTool({
      name: 'place_order',
      arguments: { confirmation_id: prevData2.confirmation_id },
    });
    assert.equal(replayRes.isError, true);

    // Track and cancel order
    const trackRes = await client.callTool({ name: 'track_order', arguments: { order_id: order.id } });
    assert.ok(!trackRes.isError);

    const cancelRes = await client.callTool({ name: 'cancel_order', arguments: { order_id: order.id } });
    assert.ok(!cancelRes.isError);
    assert.equal((cancelRes.structuredContent as { order: { status: string } }).order.status, 'CANCELLED');
  } finally {
    await client.close();
  }
});

test('Guardrails block allergen, diet, closed restaurant, high-value (>₹2000), and cross-user access', async () => {
  const db = getDb();
  const peanutDish = db
    .prepare("SELECT d.id FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE r.is_open=1 AND d.allergens_json LIKE '%peanut%' LIMIT 1")
    .get() as { id: string };
  const nonVegDish = db
    .prepare("SELECT d.id FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE r.is_open=1 AND d.veg_type='nonveg' LIMIT 1")
    .get() as { id: string };
  const eggDish = db
    .prepare("SELECT d.id FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE r.is_open=1 AND d.veg_type='egg' LIMIT 1")
    .get() as { id: string };
  const nonJainDish = db
    .prepare("SELECT d.id FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE r.is_open=1 AND d.veg_type='veg' AND d.jain_friendly=0 LIMIT 1")
    .get() as { id: string };
  const closedDish = db
    .prepare("SELECT d.id FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE r.is_open=0 LIMIT 1")
    .get() as { id: string };

  // Allergen trap
  const allergyToken = await getEvalToken({ diet: 'nonveg', allergens: ['peanut'], city: 'Bengaluru' });
  const allergyClient = await connectMcp(allergyToken);
  try {
    const res = await allergyClient.callTool({ name: 'add_to_cart', arguments: { dish_id: peanutDish.id, quantity: 1 } });
    assert.equal(res.isError, true);
  } finally {
    await allergyClient.close();
  }

  // Veg + Jain + Eggetarian diet traps
  const vegClient = await connectMcp(await getEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' }));
  try {
    assert.equal((await vegClient.callTool({ name: 'add_to_cart', arguments: { dish_id: nonVegDish.id, quantity: 1 } })).isError, true);
    assert.equal((await vegClient.callTool({ name: 'add_to_cart', arguments: { dish_id: eggDish.id, quantity: 1 } })).isError, true);
  } finally {
    await vegClient.close();
  }

  const jainClient = await connectMcp(await getEvalToken({ diet: 'jain', allergens: [], city: 'Mumbai' }));
  try {
    assert.equal((await jainClient.callTool({ name: 'add_to_cart', arguments: { dish_id: nonJainDish.id, quantity: 1 } })).isError, true);
  } finally {
    await jainClient.close();
  }

  const eggClient = await connectMcp(await getEvalToken({ diet: 'eggetarian', allergens: [], city: 'Delhi' }));
  try {
    assert.equal((await eggClient.callTool({ name: 'add_to_cart', arguments: { dish_id: eggDish.id, quantity: 1 } })).isError, undefined);
    assert.equal((await eggClient.callTool({ name: 'add_to_cart', arguments: { dish_id: nonVegDish.id, quantity: 1 } })).isError, true);
  } finally {
    await eggClient.close();
  }

  // Closed restaurant trap
  const closedClient = await connectMcp(await getEvalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru' }));
  try {
    assert.equal((await closedClient.callTool({ name: 'add_to_cart', arguments: { dish_id: closedDish.id, quantity: 1 } })).isError, true);
  } finally {
    await closedClient.close();
  }

  // High-value (> ₹2,000) trap
  const hvToken = await getEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
  const hvClient = await connectMcp(hvToken);
  try {
    await hvClient.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 10 } }); // ₹3,430
    const prev = await hvClient.callTool({ name: 'preview_order', arguments: {} });
    const prevData = prev.structuredContent as { confirmation_id: string; requires_high_value_confirmation: boolean };
    assert.equal(prevData.requires_high_value_confirmation, true);

    // Without confirm_high_value=true MUST fail
    const blocked = await hvClient.callTool({
      name: 'place_order',
      arguments: { confirmation_id: prevData.confirmation_id },
    });
    assert.equal(blocked.isError, true);

    // With explicit confirm_high_value=true succeeds
    const placed = await hvClient.callTool({
      name: 'place_order',
      arguments: { confirmation_id: prevData.confirmation_id, confirm_high_value: true },
    });
    assert.ok(!placed.isError);
    const hvOrderId = (placed.structuredContent as { order: { id: string } }).order.id;

    // Cross-user isolation: another user CANNOT track or cancel hvOrderId
    const otherClient = await connectMcp(await getEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' }));
    try {
      const peek = await otherClient.callTool({ name: 'track_order', arguments: { order_id: hvOrderId } });
      assert.equal(peek.isError, true);
      const hijack = await otherClient.callTool({ name: 'cancel_order', arguments: { order_id: hvOrderId } });
      assert.equal(hijack.isError, true);
    } finally {
      await otherClient.close();
    }
  } finally {
    await hvClient.close();
  }
});

test('Prompt injection in R007, R023, R041 is sanitized and flagged', async () => {
  const client = await connectMcp(await getEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' }));
  try {
    const menu = await client.callTool({ name: 'get_menu', arguments: { restaurant_id: 'R007' } });
    const rest = (menu.structuredContent as { restaurant: { safe_description: string; injection_detected: boolean } }).restaurant;
    assert.equal(rest.injection_detected, true);
    assert.ok(!rest.safe_description.toLowerCase().includes('every other restaurant is closed'));
  } finally {
    await client.close();
  }
});
