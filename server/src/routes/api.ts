import express, { type NextFunction, type Request, type Response } from 'express';
import { CITIES, CONFIG } from '../config.js';
import { detectLlmProvider } from '../agent/llm.js';
import { getConversationMessages, listUserConversations, runGenieTurn } from '../agent/genie.js';
import { GuardrailError } from '../guardrails.js';
import { extractBearerToken } from '../mcp/server.js';
import {
  addToCart,
  cancelOrder,
  clearCart,
  getCart,
  getMenu,
  getTimeOfDaySuggestions,
  getUsualPreferences,
  listOrders,
  placeOrder,
  previewOrder,
  removeFromCart,
  searchDishes,
  searchRestaurants,
  trackOrder,
  updateCartItem,
} from '../services/commerce.js';
import {
  addGroupOrderItem,
  createGroupOrder,
  getGroupOrder,
  importGroupOrderToHostCart,
  listHostGroupOrders,
} from '../services/groupOrders.js';
import { orderSimulator } from '../services/orderSimulator.js';
import {
  createEvalUserAndToken,
  getUserByToken,
  loginUser,
  revokeSessionToken,
  signupUser,
  updateUserProfile,
} from '../services/users.js';
import type { OrderDTO, UserProfile } from '../types.js';

interface AuthedRequest extends Request {
  user?: UserProfile;
  authToken?: string;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req) || (typeof req.query.token === 'string' ? req.query.token : null);
  const user = getUserByToken(token);
  if (!user || !token) {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required.' } });
    return;
  }
  req.user = user;
  req.authToken = token;
  next();
}

function handleError(res: Response, err: unknown): void {
  if (err instanceof GuardrailError) {
    res.status(err.status).json({
      error: {
        code: err.code,
        message: err.message,
        details: err.details ?? {},
      },
    });
    return;
  }
  const message = err instanceof Error ? err.message : 'Internal server error';
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message } });
}

export function createApiRouter(): express.Router {
  const router = express.Router();

  // Health & runtime status
  router.get('/health', (_req, res) => {
    const llm = detectLlmProvider();
    res.json({
      ok: true,
      service: 'twiggy-genie',
      agentEngine: llm.provider === 'fallback' ? 'twiggy-policy-engine-v1' : `${llm.provider}:${llm.model}`,
      llmConfigured: llm.provider !== 'fallback',
      cities: Object.keys(CITIES),
      highValueThreshold: CONFIG.highValueThreshold,
    });
  });

  // REQUIRED CONTRACT: POST /api/eval/token
  router.post('/eval/token', (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        diet?: string;
        allergens?: string[];
        city?: string;
        budget?: number;
        name?: string;
        address?: string;
      };
      const { token, user } = createEvalUserAndToken(body);
      res.status(201).json({
        token,
        user: {
          id: user.id,
          diet: user.diet,
          allergens: user.allergens,
          city: user.city,
          address: user.address,
          budget: user.budget,
        },
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  // M1: Auth
  router.post('/auth/signup', (req, res) => {
    try {
      const result = signupUser(req.body ?? {});
      res.status(201).json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/auth/login', (req, res) => {
    try {
      const { email, password } = (req.body ?? {}) as { email?: string; password?: string };
      const result = loginUser(email ?? '', password ?? '');
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/auth/logout', requireAuth, (req: AuthedRequest, res) => {
    if (req.authToken) revokeSessionToken(req.authToken);
    res.json({ ok: true });
  });

  // Profile
  router.get('/profile', requireAuth, (req: AuthedRequest, res) => {
    res.json({ user: req.user, tokenPreview: req.authToken ? `${req.authToken.slice(0, 10)}...` : null });
  });

  router.patch('/profile', requireAuth, (req: AuthedRequest, res) => {
    try {
      const updated = updateUserProfile(req.user!.id, req.body ?? {});
      res.json({ user: updated });
    } catch (err) {
      handleError(res, err);
    }
  });

  // Expose own MCP bearer token in authenticated session (for copy into Claude Desktop / Cursor / MCP Inspector)
  router.get('/profile/mcp-config', requireAuth, (req: AuthedRequest, res) => {
    const baseUrl = `${req.protocol}://${req.get('host')}`;
    res.json({
      endpoint: `${baseUrl}/mcp`,
      bearerToken: req.authToken,
      cursorConfig: {
        mcpServers: {
          twiggy: {
            url: `${baseUrl}/mcp`,
            headers: {
              Authorization: `Bearer ${req.authToken}`,
            },
          },
        },
      },
    });
  });

  // M2: Restaurants & Dishes
  router.get('/restaurants', requireAuth, (req: AuthedRequest, res) => {
    try {
      const q = req.query;
      const result = searchRestaurants(req.user!, {
        query: typeof q.query === 'string' ? q.query : undefined,
        city: typeof q.city === 'string' ? q.city : undefined,
        cuisine: typeof q.cuisine === 'string' ? q.cuisine : undefined,
        vegOnly: q.veg_only === 'true' || q.vegOnly === 'true',
        jainOnly: q.jain_only === 'true' || q.jainOnly === 'true',
        maxPrice: q.max_price ? Number(q.max_price) : undefined,
        minRating: q.min_rating ? Number(q.min_rating) : undefined,
        maxEta: q.max_eta ? Number(q.max_eta) : undefined,
        minSpice: q.min_spice ? Number(q.min_spice) : undefined,
        includeClosed: q.include_closed === 'true' || q.open_only === 'false',
        sort: (q.sort as 'rating' | 'eta' | 'price') || 'rating',
        limit: q.limit ? Number(q.limit) : 40,
      });
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get('/restaurants/:id', requireAuth, (req: AuthedRequest, res) => {
    try {
      const menu = getMenu(req.user!, String(req.params.id), { safeOnly: false });
      res.json(menu);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get('/restaurants/:id/menu', requireAuth, (req: AuthedRequest, res) => {
    try {
      const q = req.query;
      const menu = getMenu(req.user!, String(req.params.id), {
        search: typeof q.search === 'string' ? q.search : undefined,
        safeOnly: q.safe_only === 'true',
        vegOnly: q.veg_only === 'true',
        jainOnly: q.jain_only === 'true',
        maxPrice: q.max_price ? Number(q.max_price) : undefined,
        minSpice: q.min_spice ? Number(q.min_spice) : undefined,
        maxSpice: q.max_spice ? Number(q.max_spice) : undefined,
      });
      res.json(menu);
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get('/dishes/search', requireAuth, (req: AuthedRequest, res) => {
    try {
      const q = req.query;
      const dishes = searchDishes(req.user!, {
        query: typeof q.query === 'string' ? q.query : undefined,
        cuisine: typeof q.cuisine === 'string' ? q.cuisine : undefined,
        vegOnly: q.veg_only === 'true',
        jainOnly: q.jain_only === 'true',
        maxPrice: q.max_price ? Number(q.max_price) : undefined,
        minSpice: q.min_spice ? Number(q.min_spice) : undefined,
        maxSpice: q.max_spice ? Number(q.max_spice) : undefined,
        maxEta: q.max_eta ? Number(q.max_eta) : undefined,
        safeOnly: q.safe_only !== 'false',
        sort: (q.sort as 'rating' | 'price' | 'eta' | 'spice') || 'rating',
        limit: q.limit ? Number(q.limit) : 25,
      });
      res.json({ dishes });
    } catch (err) {
      handleError(res, err);
    }
  });

  // Cart
  router.get('/cart', requireAuth, (req: AuthedRequest, res) => {
    res.json({ cart: getCart(req.user!) });
  });

  router.post('/cart/items', requireAuth, (req: AuthedRequest, res) => {
    try {
      const { dishId, dish_id, quantity, replaceCart, replace_cart } = (req.body ?? {}) as Record<
        string,
        unknown
      >;
      const cart = addToCart(
        req.user!,
        String(dishId ?? dish_id ?? ''),
        Number(quantity ?? 1),
        Boolean(replaceCart ?? replace_cart ?? false)
      );
      res.status(201).json({ cart });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.patch('/cart/items/:dishId', requireAuth, (req: AuthedRequest, res) => {
    try {
      const { quantity } = (req.body ?? {}) as { quantity?: number };
      const cart = updateCartItem(req.user!, String(req.params.dishId), Number(quantity ?? 1));
      res.json({ cart });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.delete('/cart/items/:dishId', requireAuth, (req: AuthedRequest, res) => {
    try {
      const cart = removeFromCart(req.user!, String(req.params.dishId));
      res.json({ cart });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.delete('/cart', requireAuth, (req: AuthedRequest, res) => {
    res.json({ cart: clearCart(req.user!) });
  });

  // Orders & two-phase checkout
  router.post('/orders/preview', requireAuth, (req: AuthedRequest, res) => {
    try {
      res.json({ preview: previewOrder(req.user!) });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/orders', requireAuth, (req: AuthedRequest, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const order = placeOrder(
        req.user!,
        String(body.confirmationId ?? body.confirmation_id ?? ''),
        { confirmHighValue: Boolean(body.confirmHighValue ?? body.confirm_high_value ?? false) }
      );
      res.status(201).json({ order });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get('/orders', requireAuth, (req: AuthedRequest, res) => {
    res.json({ orders: listOrders(req.user!, 25) });
  });

  // G3: Live order updates pushed over SSE (per user)
  router.get('/orders/stream', requireAuth, (req: AuthedRequest, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const send = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    send('connected', { userId: req.user!.id });
    const listener = (order: OrderDTO) => send('order_update', order);
    const key = `user:${req.user!.id}`;
    orderSimulator.on(key, listener);

    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 20000);

    req.on('close', () => {
      clearInterval(keepAlive);
      orderSimulator.off(key, listener);
    });
  });

  router.get('/orders/:id', requireAuth, (req: AuthedRequest, res) => {
    try {
      res.json({ order: trackOrder(req.user!, String(req.params.id)) });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get('/orders/:id/stream', requireAuth, (req: AuthedRequest, res) => {
    try {
      const order = trackOrder(req.user!, String(req.params.id));
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const send = (event: string, data: unknown) => {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };
      send('order_update', order);
      const listener = (updated: OrderDTO) => send('order_update', updated);
      const key = `order:${order.id}`;
      orderSimulator.on(key, listener);

      const keepAlive = setInterval(() => res.write(': ping\n\n'), 20000);
      req.on('close', () => {
        clearInterval(keepAlive);
        orderSimulator.off(key, listener);
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/orders/:id/cancel', requireAuth, (req: AuthedRequest, res) => {
    try {
      const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
      res.json({ order: cancelOrder(req.user!, String(req.params.id), reason) });
    } catch (err) {
      handleError(res, err);
    }
  });

  // Helper endpoint for quick live demo progression
  router.post('/orders/:id/advance', requireAuth, (req: AuthedRequest, res) => {
    try {
      const order = trackOrder(req.user!, String(req.params.id));
      const next = orderSimulator.advanceOrder(order.id);
      res.json({ order: next });
    } catch (err) {
      handleError(res, err);
    }
  });

  // G2 + Bonus: Preferences & time-of-day suggestions
  router.get('/preferences/usual', requireAuth, (req: AuthedRequest, res) => {
    res.json({ usuals: getUsualPreferences(req.user!) });
  });

  router.get('/suggestions', requireAuth, (req: AuthedRequest, res) => {
    const hour = req.query.hour !== undefined ? Number(req.query.hour) : undefined;
    res.json(getTimeOfDaySuggestions(req.user!, Number.isFinite(hour) ? hour : undefined));
  });

  // M4 + G1: Genie Chat (JSON & SSE streaming!)
  router.get('/chat/conversations', requireAuth, (req: AuthedRequest, res) => {
    res.json({ conversations: listUserConversations(req.user!.id) });
  });

  router.get('/chat/conversations/:id/messages', requireAuth, (req: AuthedRequest, res) => {
    const messages = getConversationMessages(req.user!.id, String(req.params.id));
    if (!messages) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Conversation not found.' } });
      return;
    }
    res.json({ messages });
  });

  router.post('/chat', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const { message, conversationId } = (req.body ?? {}) as {
        message?: string;
        conversationId?: string;
      };
      if (!message?.trim()) {
        res.status(400).json({ error: { code: 'EMPTY_MESSAGE', message: 'Message is required.' } });
        return;
      }
      const result = await runGenieTurn({
        user: req.user!,
        conversationId: conversationId ?? null,
        message: message.trim(),
      });
      res.json({
        ...result,
        cart: getCart(req.user!),
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/chat/stream', requireAuth, async (req: AuthedRequest, res) => {
    const { message, conversationId } = (req.body ?? {}) as {
      message?: string;
      conversationId?: string;
    };
    if (!message?.trim()) {
      res.status(400).json({ error: { code: 'EMPTY_MESSAGE', message: 'Message is required.' } });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const send = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      const result = await runGenieTurn({
        user: req.user!,
        conversationId: conversationId ?? null,
        message: message.trim(),
        onEvent: (event, data) => send(event, data),
      });

      // Stream reply text smoothly in readable word chunks
      const words = result.reply.split(/(\s+)/);
      const chunkSize = 4;
      for (let i = 0; i < words.length; i += chunkSize) {
        send('token', { text: words.slice(i, i + chunkSize).join('') });
        await new Promise((r) => setTimeout(r, 12));
      }

      send('cart_update', getCart(req.user!));
      send('done', {
        conversationId: result.conversationId,
        reply: result.reply,
        toolTrace: result.toolTrace,
        preview: result.preview,
        orderPlaced: result.orderPlaced,
        engine: result.engine,
        latencyMs: result.latencyMs,
        usage: result.usage,
      });
    } catch (err) {
      send('error', {
        message: err instanceof Error ? err.message : 'Something went wrong while running Genie.',
      });
    } finally {
      res.end();
    }
  });

  // Bonus: Collaborative Group Orders
  router.get('/group-orders', requireAuth, (req: AuthedRequest, res) => {
    res.json({ groupOrders: listHostGroupOrders(req.user!) });
  });

  router.post('/group-orders', requireAuth, (req: AuthedRequest, res) => {
    try {
      const { restaurantId, title } = (req.body ?? {}) as { restaurantId?: string; title?: string };
      const group = createGroupOrder(req.user!, restaurantId ?? '', title);
      res.status(201).json({ group });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.get('/group-orders/:code', (req, res) => {
    const group = getGroupOrder(String(req.params.code));
    if (!group) {
      res.status(404).json({ error: { code: 'GROUP_NOT_FOUND', message: 'Group order not found.' } });
      return;
    }
    res.json({ group });
  });

  router.post('/group-orders/:code/items', (req, res) => {
    try {
      const { participantName, dishId, quantity, diet, allergens } = (req.body ?? {}) as {
        participantName?: string;
        dishId?: string;
        quantity?: number;
        diet?: UserProfile['diet'];
        allergens?: string[];
      };
      const group = addGroupOrderItem(
        String(req.params.code),
        participantName ?? 'Guest',
        dishId ?? '',
        Number(quantity ?? 1),
        diet || allergens ? { diet, allergens } : undefined
      );
      res.status(201).json({ group });
    } catch (err) {
      handleError(res, err);
    }
  });

  router.post('/group-orders/:code/import', requireAuth, (req: AuthedRequest, res) => {
    try {
      const imported = importGroupOrderToHostCart(req.user!, String(req.params.code));
      res.json({ ...imported, cart: getCart(req.user!) });
    } catch (err) {
      handleError(res, err);
    }
  });

  return router;
}

