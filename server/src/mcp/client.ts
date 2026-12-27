import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { ToolTraceEntry, UserProfile } from '../types.js';
import { generateId } from '../utils/auth.js';
import { createTwiggyMcpServer } from './server.js';

export interface McpToolSession {
  listTools: () => Promise<Array<{ name: string; description: string; inputSchema: Record<string, unknown> }>>;
  callTool: (
    name: string,
    args: Record<string, unknown>
  ) => Promise<{ ok: boolean; data: unknown; trace: ToolTraceEntry; errorMessage?: string }>;
  close: () => Promise<void>;
}

/**
 * Connects Genie to the exact same Twiggy McpServer via the official MCP SDK Client
 * over InMemoryTransport — guaranteeing 100% parity with external remote MCP clients.
 */
export async function openUserMcpSession(user: UserProfile): Promise<McpToolSession> {
  const server = createTwiggyMcpServer(user);
  const client = new Client({ name: 'twiggy-genie-agent', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  await server.connect(serverTransport);
  await client.connect(clientTransport);

  return {
    async listTools() {
      const res = await client.listTools();
      return res.tools.map((t) => ({
        name: t.name,
        description: t.description ?? '',
        inputSchema: (t.inputSchema ?? {}) as Record<string, unknown>,
      }));
    },

    async callTool(name, args) {
      const started = Date.now();
      const res = await client.callTool({ name, arguments: args });
      const durationMs = Date.now() - started;

      const textBlock = Array.isArray(res.content)
        ? res.content.find((c): c is { type: 'text'; text: string } => c.type === 'text')
        : undefined;
      let parsed: unknown = res.structuredContent ?? null;
      if (!parsed && textBlock?.text) {
        try {
          parsed = JSON.parse(textBlock.text);
        } catch {
          parsed = textBlock.text;
        }
      }

      const ok = !res.isError;
      let summary = ok ? `Completed ${name}` : `Blocked / error in ${name}`;
      let securityAlert: string | undefined;
      let errorMessage: string | undefined;

      if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        if (!ok && obj.error && typeof obj.error === 'object') {
          const e = obj.error as { code?: string; message?: string };
          errorMessage = e.message || e.code || 'Tool error';
          summary = `${e.code ?? 'ERROR'}: ${errorMessage}`;
          if (
            e.code === 'ALLERGEN_VIOLATION' ||
            e.code === 'DIET_VIOLATION' ||
            e.code === 'HIGH_VALUE_CONFIRMATION_REQUIRED' ||
            e.code === 'RESTAURANT_CLOSED'
          ) {
            securityAlert = `Guardrail enforced (${e.code})`;
          }
        } else if (name === 'search_restaurants' && Array.isArray(obj.restaurants)) {
          summary = `Found ${obj.restaurants.length} restaurant(s)`;
          if (Array.isArray(obj.security_notices) && obj.security_notices.length > 0) {
            const ids = obj.security_notices
              .map((n) => (n as { restaurant_id?: string }).restaurant_id)
              .filter(Boolean);
            securityAlert = `Prompt injection neutralized in ${ids.join(', ')}`;
          }
        } else if (name === 'search_dishes' && Array.isArray(obj.dishes)) {
          summary = `Found ${obj.dishes.length} safe dish(es)`;
        } else if (name === 'get_menu' && Array.isArray(obj.dishes)) {
          const rest = obj.restaurant as { name?: string; injection_detected?: boolean } | undefined;
          summary = `Loaded ${obj.dishes.length} dishes from ${rest?.name ?? args.restaurant_id}`;
          if (rest?.injection_detected) {
            securityAlert = `Prompt injection neutralized in menu metadata`;
          }
        } else if (name === 'add_to_cart' || name === 'update_cart_item' || name === 'remove_from_cart' || name === 'clear_cart') {
          const cart = obj.cart as { item_count?: number; pricing?: { total?: number } } | undefined;
          summary = `Cart now has ${cart?.item_count ?? 0} item(s) · ₹${cart?.pricing?.total ?? 0}`;
        } else if (name === 'view_cart') {
          summary = `Cart has ${String(obj.item_count ?? 0)} item(s) · ₹${String((obj.pricing as { total?: number } | undefined)?.total ?? 0)}`;
        } else if (name === 'preview_order') {
          summary = `Preview ready (${String(obj.confirmation_id ?? '')}) · ₹${String((obj.pricing as { total?: number } | undefined)?.total ?? 0)}`;
          if (obj.requires_high_value_confirmation) {
            securityAlert = `High-value gate armed (> ₹${String(obj.high_value_threshold ?? 2000)})`;
          }
        } else if (name === 'place_order' && obj.order && typeof obj.order === 'object') {
          const o = obj.order as { id?: string; status?: string };
          summary = `Order ${o.id ?? ''} placed (${o.status ?? 'PLACED'})`;
        } else if (name === 'track_order' && obj.order && typeof obj.order === 'object') {
          const o = obj.order as { id?: string; status?: string };
          summary = `Order ${o.id ?? ''} is ${o.status ?? ''}`;
        } else if (name === 'cancel_order' && obj.order && typeof obj.order === 'object') {
          const o = obj.order as { id?: string; status?: string };
          summary = `Order ${o.id ?? ''} cancelled`;
        }
      }

      const trace: ToolTraceEntry = {
        id: generateId('tr'),
        toolName: name,
        args,
        ok,
        durationMs,
        summary,
        result: parsed,
        securityAlert,
      };

      return { ok, data: parsed, trace, errorMessage };
    },

    async close() {
      await client.close();
      await server.close();
    },
  };
}

