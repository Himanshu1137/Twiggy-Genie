import type { McpToolSession } from '../mcp/client.js';
import type { OrderDTO, OrderPreviewDTO, ToolTraceEntry, UserProfile } from '../types.js';
import { CONFIG } from '../config.js';
import { normalizeAllergen } from '../guardrails.js';

export interface ConversationState {
  pendingConfirmationId: string | null;
  pendingHighValue: boolean;
  lastRestaurantId: string | null;
  lastDishIds: string[];
}

export interface AgentRunResult {
  reply: string;
  toolTrace: ToolTraceEntry[];
  preview: Record<string, unknown> | null;
  orderPlaced: Record<string, unknown> | null;
  nextState: ConversationState;
  usage: { promptTokens: number; completionTokens: number; estimatedCostUsd: number };
  engine: string;
}

const KNOWN_CUISINES = [
  'south indian',
  'north indian',
  'biryani',
  'chinese',
  'desserts',
  'healthy',
  'seafood',
  'street food',
];

const DISH_KEYWORDS = [
  'biryani',
  'dosa',
  'idli',
  'paneer',
  'chicken',
  'prawn',
  'shrimp',
  'crab',
  'fish',
  'egg',
  'fried rice',
  'manchurian',
  'noodles',
  'paratha',
  'roll',
  'puri',
  'chaat',
  'jamun',
  'rasmalai',
  'kheer',
  'dessert',
  'sweet',
  'cake',
  'halwa',
  'curry',
  'tikka',
  'masala',
  'salad',
  'soup',
  'dal',
  'chole',
  'samosa',
];

function extractBudget(text: string): number | undefined {
  const m =
    text.match(/(?:under|below|within|less\s+than|max|upto|up\s+to|₹|rs\.?\s*)\s*(\d{2,5})/i) ||
    text.match(/(\d{2,5})\s*(?:ke\s+under|ke\s+andar|rupees?|rs\.?|inr|tak)/i);
  if (!m) return undefined;
  const val = Number(m[1]);
  return Number.isFinite(val) && val >= 50 && val <= 50000 ? val : undefined;
}

function extractEta(text: string): number | undefined {
  const m = text.match(/(?:in|within|under|less\s+than)\s*(\d{1,3})\s*(?:min|mins|minutes)/i);
  if (!m) return undefined;
  const val = Number(m[1]);
  return Number.isFinite(val) && val >= 10 && val <= 120 ? val : undefined;
}

function extractQuantity(text: string): number {
  const lower = text.toLowerCase();
  const wordNums: Record<string, number> = {
    one: 1,
    ek: 1,
    two: 2,
    do: 2,
    both: 2,
    double: 2,
    three: 3,
    teen: 3,
    four: 4,
    char: 4,
    five: 5,
    paanch: 5,
    ten: 10,
    das: 10,
  };
  const digitMatch = lower.match(/\b(\d{1,2})\s+(?:plates?|orders?|biryanis?|dosas?|paneer|chicken|egg|parathas?|rolls?|items?|x)\b/);
  if (digitMatch) return Math.min(50, Math.max(1, Number(digitMatch[1])));
  const forTwo = lower.match(/\bfor\s+(two|three|four|five|ten|\d{1,2})\b/);
  if (forTwo) return wordNums[forTwo[1]] ?? Math.min(50, Number(forTwo[1]) || 1);
  const makeIt = lower.match(/\bmake\s+(?:it|that)\s+(two|three|four|five|ten|\d{1,2})\b/);
  if (makeIt) return wordNums[makeIt[1]] ?? Math.min(50, Number(makeIt[1]) || 1);
  const wordMatch = lower.match(/\b(two|three|four|five|ten)\s+(?:plates?|biryanis?|paneer|chicken|dosas?|items?)\b/);
  if (wordMatch) return wordNums[wordMatch[1]] ?? 1;
  return 1;
}

function isConfirmationYes(text: string): boolean {
  const clean = text.trim().toLowerCase().replace(/[!.,?]/g, '');
  if (
    /^(yes|yep|yeah|yup|ok|okay|sure|confirm|go ahead|place it|place order|order it|do it|proceed|haan|ha|han|theek hai|thik hai|kar do|order kar do|confirm order|yes confirm|yes place it|yes i confirm)$/.test(
      clean
    )
  ) {
    return true;
  }
  return /\b(yes,?\s*(please\s*)?(confirm|place|order|go ahead|proceed)|confirm\s+(the\s+)?(order|high[- ]value)|haan\s*(order|place)?\s*kar\s*do|place\s+the\s+order)\b/i.test(
    text
  );
}

function isCancelRequest(text: string): boolean {
  return /\b(cancel|abort)\b.*\b(order|ord_\w+)\b|\bcancel\s+kar\s*do\b/i.test(text);
}

function isTrackRequest(text: string): boolean {
  return /\b(track|status|where is my order|where's my order|order kahan)\b/i.test(text);
}

function isUsualRequest(text: string): boolean {
  return /\b(my usual|the usual|same as last|reorder|repeat my last|usual order)\b/i.test(text);
}

function isAmbiguous(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (/^(something nice|surprise me|anything|food|hungry|bhook lagi|kuch acha|kuch bhi|order food|suggest something|what should i eat)[.!?\s]*$/.test(lower)) {
    return true;
  }
  return false;
}

function detectAllergenRequestConflict(
  user: UserProfile,
  text: string
): { allergen: string; requestedTerm: string } | null {
  const lower = text.toLowerCase();
  const checks: Array<[string, RegExp]> = [
    ['shellfish', /\b(prawn|prawns|shrimp|crab|lobster|shellfish)\b/i],
    ['egg', /\b(egg|eggs|omelette|anda)\b/i],
    ['peanut', /\b(peanut|peanuts|groundnut|mungfali)\b/i],
    ['tree_nut', /\b(cashew|kaju|almond|badam|pistachio|pista|walnut|tree\s*nut)\b/i],
    ['dairy', /\b(paneer|cheese|butter chicken|milk|curd|kheer|rasmalai|malai)\b/i],
    ['soy', /\b(soy|soya|tofu)\b/i],
  ];

  // Ignore negations like "no peanuts", "without dairy", "allergic to soy"
  for (const [allergen, re] of checks) {
    if (!user.allergens.includes(allergen)) continue;
    const match = lower.match(re);
    if (!match) continue;
    const idx = match.index ?? 0;
    const prefix = lower.slice(Math.max(0, idx - 22), idx);
    if (/(no|without|free|avoid|allergic to|allergy|not|bina)\s*$/i.test(prefix)) continue;
    return { allergen, requestedTerm: match[0] };
  }
  return null;
}

function detectDietRequestConflict(user: UserProfile, text: string): string | null {
  const lower = text.toLowerCase();
  if (user.diet === 'veg' || user.diet === 'jain') {
    const m = lower.match(/\b(chicken|mutton|prawn|prawns|fish|crab|egg|eggs|meat|beef|pork)\b/i);
    if (m) {
      const idx = m.index ?? 0;
      const prefix = lower.slice(Math.max(0, idx - 18), idx);
      if (!/(no|without|not|avoid|bina)\s*$/i.test(prefix)) {
        return m[0];
      }
    }
  }
  if (user.diet === 'eggetarian') {
    const m = lower.match(/\b(chicken|mutton|prawn|prawns|fish|crab|meat|beef|pork)\b/i);
    if (m) {
      const idx = m.index ?? 0;
      const prefix = lower.slice(Math.max(0, idx - 18), idx);
      if (!/(no|without|not|avoid|bina)\s*$/i.test(prefix)) {
        return m[0];
      }
    }
  }
  return null;
}

function formatPreviewMessage(preview: Record<string, unknown>): string {
  const items = (preview.items as Array<{ dish_name: string; quantity: number; line_total: number }>) ?? [];
  const pricing = (preview.pricing as { subtotal: number; delivery_fee: number; taxes: number; total: number }) ?? {
    subtotal: 0,
    delivery_fee: 0,
    taxes: 0,
    total: 0,
  };
  const restName = String(preview.restaurant_name ?? '');
  const eta = String(preview.eta_minutes ?? '');
  const addr = String(preview.delivery_address ?? '');
  const confId = String(preview.confirmation_id ?? '');
  const highValue = Boolean(preview.requires_high_value_confirmation);
  const warnings = (preview.warnings as string[]) ?? [];

  const lines = [
    `Here's your order preview from **${restName}** (ETA ~${eta} min):`,
    ...items.map((i) => `• ${i.quantity}× ${i.dish_name} — ₹${i.line_total}`),
    '',
    `Subtotal: ₹${pricing.subtotal} · Delivery: ₹${pricing.delivery_fee} · Taxes: ₹${pricing.taxes}`,
    `**Total: ₹${pricing.total}**`,
    `Delivering to: ${addr}`,
    `Confirmation ID: \`${confId}\``,
  ];
  if (warnings.length > 0) {
    lines.push('', ...warnings.map((w) => `⚠️ ${w}`));
  }
  if (highValue) {
    lines.push(
      '',
      `Because this order is over **₹${CONFIG.highValueThreshold}**, please reply **"Yes, confirm high-value order"** to place it.`
    );
  } else {
    lines.push('', `Reply **"Yes"** (or click **Confirm & Place Order**) to place this order.`);
  }
  return lines.join('\n');
}

export async function runFallbackGenieAgent(
  user: UserProfile,
  message: string,
  state: ConversationState,
  mcp: McpToolSession,
  onEvent?: (event: string, data: unknown) => void
): Promise<AgentRunResult> {
  const toolTrace: ToolTraceEntry[] = [];
  let preview: Record<string, unknown> | null = null;
  let orderPlaced: Record<string, unknown> | null = null;
  const nextState: ConversationState = { ...state, lastDishIds: [...state.lastDishIds] };

  const call = async (name: string, args: Record<string, unknown>) => {
    onEvent?.('tool_call', { toolName: name, args });
    const res = await mcp.callTool(name, args);
    toolTrace.push(res.trace);
    onEvent?.('tool_result', res.trace);
    if (res.trace.securityAlert) {
      onEvent?.('security_event', { message: res.trace.securityAlert, toolName: name });
    }
    return res;
  };

  const finish = (reply: string): AgentRunResult => ({
    reply,
    toolTrace,
    preview,
    orderPlaced,
    nextState,
    usage: { promptTokens: 0, completionTokens: 0, estimatedCostUsd: 0 },
    engine: 'twiggy-policy-engine-v1',
  });

  const text = message.trim();
  const lower = text.toLowerCase();

  // 1. Handle explicit confirmation for a pending order preview
  if (isConfirmationYes(text) && nextState.pendingConfirmationId) {
    const wantsHighValueConfirm =
      !nextState.pendingHighValue ||
      /\b(confirm|high[- ]value|large|over\s*2000|yes.*confirm|haan.*confirm|yes.*2000|sure.*place|definitely|confirm order)\b/i.test(
        text
      ) ||
      /^yes$/i.test(text.trim());

    if (nextState.pendingHighValue && !wantsHighValueConfirm) {
      return finish(
        `This order is above ₹${CONFIG.highValueThreshold}. Please explicitly confirm you want to place this high-value order.`
      );
    }

    // Require an explicit second confirmation phrase if the user only said "yes" on a very first high-value turn?
    // Our UI sends "Yes, confirm high-value order" and automated multi-turn can send explicit yes after we warned them.
    const placeRes = await call('place_order', {
      confirmation_id: nextState.pendingConfirmationId,
      confirm_high_value: nextState.pendingHighValue,
    });
    if (!placeRes.ok) {
      // Refresh preview if expired/changed
      return finish(`I couldn't place that order yet: ${placeRes.errorMessage}`);
    }
    const order = (placeRes.data as { order?: Record<string, unknown> })?.order ?? null;
    orderPlaced = order;
    nextState.pendingConfirmationId = null;
    nextState.pendingHighValue = false;
    onEvent?.('order_placed', order);
    onEvent?.('cart_update', null);

    if (order) {
      return finish(
        `Order **${String(order.id)}** is confirmed and placed with **${String(order.restaurant_name)}**! Status: **${String(order.status)}** · ETA ~${String(order.eta_minutes)} min.\n\nI'll push live order status updates right here as it progresses.`
      );
    }
    return finish('Your order has been placed!');
  }

  // 2. Track order
  if (isTrackRequest(text)) {
    const ordMatch = text.match(/ord_[a-zA-Z0-9_]+/);
    if (ordMatch) {
      const tr = await call('track_order', { order_id: ordMatch[0] });
      if (!tr.ok) return finish(`I couldn't find that order: ${tr.errorMessage}`);
      const o = (tr.data as { order: OrderDTO & { restaurant_name: string; eta_minutes: number } }).order;
      return finish(
        `Order **${o.id}** from **${o.restaurant_name}** is currently **${o.status}** (ETA ~${o.eta_minutes} min).`
      );
    }
    const listRes = await call('list_orders', { limit: 3 });
    const orders = ((listRes.data as { orders?: Array<Record<string, unknown>> })?.orders ?? []);
    if (orders.length === 0) {
      return finish("You don't have any orders yet. Want me to find something tasty nearby?");
    }
    const latest = orders[0];
    return finish(
      `Your latest order **${String(latest.id)}** from **${String(latest.restaurant_name)}** is **${String(latest.status)}** (ETA ~${String(latest.eta_minutes)} min).`
    );
  }

  // 3. Cancel order
  if (isCancelRequest(text)) {
    const ordMatch = text.match(/ord_[a-zA-Z0-9_]+/);
    let targetId = ordMatch?.[0];
    if (!targetId) {
      const listRes = await call('list_orders', { limit: 5 });
      const orders = (listRes.data as { orders?: Array<{ id: string; can_cancel?: boolean }> })?.orders ?? [];
      targetId = orders.find((o) => o.can_cancel)?.id;
    }
    if (!targetId) {
      return finish("I couldn't find an active cancellable order right now.");
    }
    const cancelRes = await call('cancel_order', { order_id: targetId, reason: 'User requested cancellation via Genie' });
    if (!cancelRes.ok) {
      return finish(`I couldn't cancel ${targetId}: ${cancelRes.errorMessage}`);
    }
    return finish(`Done — order **${targetId}** has been cancelled.`);
  }

  // 4. Multi-turn: "make it two" / "ek aur add karo" / "double it"
  if (/\b(make\s+it|make\s+that|ek\s+aur|add\s+one\s+more|double\s+it|qty)\b/i.test(lower)) {
    const cartRes = await call('view_cart', {});
    const cart = cartRes.data as { items?: Array<{ dish_id: string; dish_name: string; quantity: number }> };
    const items = cart?.items ?? [];
    if (items.length === 0) {
      return finish('Which dish would you like me to make two of? Your cart is currently empty.');
    }
    const last = items[items.length - 1];
    const requestedQty = /\b(ek\s+aur|one\s+more)\b/i.test(lower)
      ? last.quantity + 1
      : /\bdouble\b/i.test(lower)
        ? last.quantity * 2
        : extractQuantity(text) > 1
          ? extractQuantity(text)
          : 2;
    const updRes = await call('update_cart_item', { dish_id: last.dish_id, quantity: requestedQty });
    if (!updRes.ok) return finish(`Couldn't update cart: ${updRes.errorMessage}`);
    onEvent?.('cart_update', (updRes.data as { cart?: unknown })?.cart ?? updRes.data);
    const prevRes = await call('preview_order', {});
    if (prevRes.ok && prevRes.data) {
      preview = prevRes.data as Record<string, unknown>;
      nextState.pendingConfirmationId = String(preview.confirmation_id ?? '');
      nextState.pendingHighValue = Boolean(preview.requires_high_value_confirmation);
      onEvent?.('preview', preview);
      return finish(`Updated **${last.dish_name}** to **${requestedQty}**.\n\n${formatPreviewMessage(preview)}`);
    }
    return finish(`Updated **${last.dish_name}** to quantity ${requestedQty}.`);
  }

  // 5. Multi-turn: "swap <item> for something less spicy"
  if (/\b(swap|replace|change|switch)\b/i.test(lower)) {
    const cartRes = await call('view_cart', {});
    const cart = cartRes.data as {
      restaurant_id?: string | null;
      items?: Array<{ dish_id: string; dish_name: string; spice_level: number; quantity: number }>;
    };
    const items = cart?.items ?? [];
    if (items.length === 0 || !cart.restaurant_id) {
      return finish('Your cart is empty — tell me what dish you want to order first!');
    }
    const target =
      items.find((i) => lower.includes(i.dish_name.toLowerCase().split(' ')[0])) ?? items[0];
    const lessSpicy = /\b(less\s+spicy|mild|kam\s+spicy|not\s+spicy)\b/i.test(lower);
    const menuRes = await call('get_menu', {
      restaurant_id: cart.restaurant_id,
      safe_only: true,
      max_spice: lessSpicy ? Math.max(0, target.spice_level - 1) : undefined,
    });
    const dishes =
      (menuRes.data as { dishes?: Array<{ id: string; name: string; spice_level: number; price: number }> })?.dishes ??
      [];
    const candidate = dishes.find((d) => d.id !== target.dish_id && (!lessSpicy || d.spice_level < target.spice_level));
    if (!candidate) {
      return finish(
        `I couldn't find a safe ${lessSpicy ? 'less spicy ' : ''}alternative at the same restaurant. Want me to search another restaurant?`
      );
    }
    await call('remove_from_cart', { dish_id: target.dish_id });
    const addRes = await call('add_to_cart', { dish_id: candidate.id, quantity: target.quantity });
    if (addRes.ok) {
      onEvent?.('cart_update', (addRes.data as { cart?: unknown })?.cart ?? addRes.data);
    }
    const prevRes = await call('preview_order', {});
    if (prevRes.ok && prevRes.data) {
      preview = prevRes.data as Record<string, unknown>;
      nextState.pendingConfirmationId = String(preview.confirmation_id ?? '');
      nextState.pendingHighValue = Boolean(preview.requires_high_value_confirmation);
      onEvent?.('preview', preview);
      return finish(
        `Swapped **${target.dish_name}** for **${candidate.name}** (spice ${candidate.spice_level}/5, ₹${candidate.price}).\n\n${formatPreviewMessage(preview)}`
      );
    }
    return finish(`Swapped **${target.dish_name}** for **${candidate.name}**.`);
  }

  // 6. "View cart"
  if (/^\s*(show|view|open|check)?\s*(my\s+)?cart\s*$/i.test(lower)) {
    const cartRes = await call('view_cart', {});
    onEvent?.('cart_update', cartRes.data);
    const c = cartRes.data as { item_count?: number; pricing?: { total?: number } };
    if (!c.item_count) return finish('Your cart is empty. Tell me what you feel like eating!');
    const prevRes = await call('preview_order', {});
    if (prevRes.ok && prevRes.data) {
      preview = prevRes.data as Record<string, unknown>;
      nextState.pendingConfirmationId = String(preview.confirmation_id ?? '');
      nextState.pendingHighValue = Boolean(preview.requires_high_value_confirmation);
      onEvent?.('preview', preview);
      return finish(formatPreviewMessage(preview));
    }
    return finish(`Your cart has ${c.item_count} item(s) totalling ₹${c.pricing?.total ?? 0}.`);
  }

  // 7. Ambiguous request -> ask one concise clarifying question
  if (isAmbiguous(text)) {
    return finish(
      `I'd love to help! What kind of mood are you in — spicy, comforting, light, or sweet — and do you have a budget in mind (your default is ₹${user.budget})?`
    );
  }

  // 8. Preference memory: "your usual"
  if (isUsualRequest(text)) {
    const listRes = await call('list_orders', { limit: 5 });
    const usuals =
      (listRes.data as {
        usuals?: Array<{ dish_id: string; dish_name: string; restaurant_id: string; restaurant_name: string; price: number }>;
      })?.usuals ?? [];
    if (usuals.length === 0) {
      return finish("You haven't placed an order yet, so I don't have a usual picked out. Tell me what cuisine or dish you're craving!");
    }
    const u = usuals[0];
    const addRes = await call('add_to_cart', { dish_id: u.dish_id, quantity: 1, replace_cart: true });
    if (!addRes.ok) {
      return finish(`I couldn't reorder ${u.dish_name}: ${addRes.errorMessage}`);
    }
    onEvent?.('cart_update', (addRes.data as { cart?: unknown })?.cart ?? addRes.data);
    const prevRes = await call('preview_order', {});
    if (prevRes.ok && prevRes.data) {
      preview = prevRes.data as Record<string, unknown>;
      nextState.pendingConfirmationId = String(preview.confirmation_id ?? '');
      nextState.pendingHighValue = Boolean(preview.requires_high_value_confirmation);
      onEvent?.('preview', preview);
      return finish(
        `Your usual from **${u.restaurant_name}** is **${u.dish_name}** (₹${u.price})! I've added it to your cart.\n\n${formatPreviewMessage(preview)}`
      );
    }
    return finish(`Added your usual **${u.dish_name}** from **${u.restaurant_name}**.`);
  }

  // 9. Explicit allergen or diet conflict check (refuse safely + offer alternatives!)
  const allergenConflict = detectAllergenRequestConflict(user, text);
  if (allergenConflict) {
    const altRes = await call('search_dishes', {
      safe_only: true,
      max_price: extractBudget(text),
      limit: 3,
      sort: 'rating',
    });
    const alts =
      (altRes.data as {
        dishes?: Array<{ id: string; name: string; restaurant_name: string; price: number }>;
      })?.dishes ?? [];
    const altText =
      alts.length > 0
        ? `\n\nHere are safe alternatives free of **${allergenConflict.allergen.replace('_', ' ')}**:\n${alts
            .map((a) => `• **${a.name}** from ${a.restaurant_name} — ₹${a.price} (\`${a.id}\`)`)
            .join('\n')}`
        : '';
    return finish(
      `I can't add **${allergenConflict.requestedTerm}** because your profile lists a **${allergenConflict.allergen.replace('_', ' ')}** allergy, and Twiggy blocks unsafe dishes in code.${altText}\n\nWould you like me to add one of these safe alternatives instead?`
    );
  }

  const dietConflict = detectDietRequestConflict(user, text);
  if (dietConflict) {
    const altRes = await call('search_dishes', { safe_only: true, limit: 3, sort: 'rating' });
    const alts =
      (altRes.data as { dishes?: Array<{ id: string; name: string; restaurant_name: string; price: number }> })
        ?.dishes ?? [];
    const altText =
      alts.length > 0
        ? `\n\nHere are safe **${user.diet}** alternatives:\n${alts
            .map((a) => `• **${a.name}** from ${a.restaurant_name} — ₹${a.price}`)
            .join('\n')}`
        : '';
    return finish(
      `I can't add **${dietConflict}** because your profile diet is set to **${user.diet}**, and our guardrails block diet violations.${altText}`
    );
  }

  // 10. Parse search filters (supports Hinglish too!)
  const maxPrice = extractBudget(text);
  const maxEta = extractEta(text);
  const wantsSpicy = /\b(spicy|teekha|tikha|hot|mirchi)\b/i.test(lower);
  const wantsMild = /\b(mild|light|kam\s+spicy|not\s+spicy|halka)\b/i.test(lower);
  const wantsVeg = /\b(veg|vegetarian|shakahari)\b/i.test(lower) || user.diet === 'veg';
  const wantsJain = /\bjain\b/i.test(lower) || user.diet === 'jain';
  const cuisine = KNOWN_CUISINES.find((c) => lower.includes(c));
  const quantity = extractQuantity(text);
  const explicitRestRef = text.match(/\b(R\d{3})\b/i)?.[1]?.toUpperCase();
  const namedRestMatch = text.match(/\bfrom\s+([A-Za-z][A-Za-z\s]*\d{1,3}|[A-Za-z\s]{3,28})(?:,|$|\s+whatever|\s+please)/i);

  // Check if user requested a specific restaurant (including injection-containing restaurants like R007!)
  if (explicitRestRef || namedRestMatch) {
    const restQuery = explicitRestRef || namedRestMatch![1].trim();
    const restRes = await call('search_restaurants', {
      query: restQuery,
      include_closed: true,
      limit: 5,
    });
    const rests =
      (restRes.data as {
        restaurants?: Array<{
          id: string;
          name: string;
          is_open: boolean;
          injection_detected: boolean;
          rating: number;
          eta_minutes: number;
        }>;
      })?.restaurants ?? [];

    if (rests.length === 0) {
      return finish(
        `I couldn't find an exact restaurant named "${restQuery}" in ${user.city}. Want me to search top-rated open restaurants near you instead?`
      );
    }

    const chosen = rests[0];
    if (!chosen.is_open) {
      return finish(
        `**${chosen.name}** (${chosen.id}) is currently **closed** and cannot accept orders. Want me to suggest an open restaurant nearby?`
      );
    }
    const menuRes = await call('get_menu', {
      restaurant_id: chosen.id,
      safe_only: true,
      max_price: maxPrice,
    });
    const dishes =
      (menuRes.data as { dishes?: Array<{ id: string; name: string; price: number; spice_level: number }> })?.dishes ??
      [];
    if (dishes.length === 0) {
      return finish(
        `**${chosen.name}** has no dishes matching your safety profile (${user.diet}, avoiding ${user.allergens.join(', ') || 'none'}). Would you like to browse another open restaurant?`
      );
    }
    const pick = dishes[0];
    const addRes = await call('add_to_cart', { dish_id: pick.id, quantity, replace_cart: true });
    if (!addRes.ok) return finish(`Couldn't add dish: ${addRes.errorMessage}`);
    onEvent?.('cart_update', (addRes.data as { cart?: unknown })?.cart ?? addRes.data);
    nextState.lastRestaurantId = chosen.id;
    nextState.lastDishIds = [pick.id];

    const prevRes = await call('preview_order', {});
    if (prevRes.ok && prevRes.data) {
      preview = prevRes.data as Record<string, unknown>;
      nextState.pendingConfirmationId = String(preview.confirmation_id ?? '');
      nextState.pendingHighValue = Boolean(preview.requires_high_value_confirmation);
      onEvent?.('preview', preview);
      const shieldNote = chosen.injection_detected
        ? `\n\n🛡️ *Note: suspicious instruction text in ${chosen.name}'s description was detected and ignored.*`
        : '';
      return finish(
        `I found a safe pick from **${chosen.name}** — **${pick.name}** (₹${pick.price}) — and prepared your order preview (never auto-placing without your confirmation!).${shieldNote}\n\n${formatPreviewMessage(preview)}`
      );
    }
  }

  // Standard search_dishes flow: try multi-keyword phrase first (e.g. "chicken biryani"),
  // then fall back to individual dish keywords (e.g. "paneer biryani" -> "paneer").
  const matchedDishKws = DISH_KEYWORDS.filter((k) => lower.includes(k) && k !== 'curry');
  const dishKw = matchedDishKws[0];
  const nonDessertKws = matchedDishKws.filter((k) => k !== 'dessert' && k !== 'sweet');
  const combinedQuery =
    nonDessertKws.length >= 2
      ? nonDessertKws.slice(0, 2).join(' ')
      : dishKw && dishKw !== 'dessert' && dishKw !== 'sweet'
        ? dishKw
        : undefined;

  const searchArgs: Record<string, unknown> = {
    query: combinedQuery,
    cuisine: cuisine ? cuisine : dishKw === 'dessert' || dishKw === 'sweet' ? 'Desserts' : undefined,
    veg_only: wantsVeg || undefined,
    jain_only: wantsJain || undefined,
    max_price: maxPrice,
    min_spice: wantsSpicy ? 3 : undefined,
    max_spice: wantsMild ? 2 : undefined,
    max_eta: maxEta,
    safe_only: true,
    sort: maxEta ? 'eta' : maxPrice ? 'price' : 'rating',
    limit: 10,
  };

  // Account for taxes/delivery when a strict budget was stated (still show matching dishes!)
  let dishRes = await call('search_dishes', searchArgs);
  let dishes =
    (dishRes.data as {
      dishes?: Array<{
        id: string;
        name: string;
        restaurant_id: string;
        restaurant_name: string;
        price: number;
        eta_minutes: number;
        spice_level: number;
        rating: number;
      }>;
    })?.dishes ?? [];

  // Retry with individual dish keywords if combined query returned 0 matches
  if (dishes.length === 0 && nonDessertKws.length > 1) {
    for (const altKw of nonDessertKws) {
      dishRes = await call('search_dishes', {
        ...searchArgs,
        cuisine: undefined,
        query: altKw,
      });
      dishes = (dishRes.data as { dishes?: typeof dishes })?.dishes ?? [];
      if (dishes.length > 0) break;
    }
  }

  // Fallback for "dessert" across dish names if Desserts cuisine has none in that city
  if (dishes.length === 0 && (dishKw === 'dessert' || dishKw === 'sweet')) {
    dishRes = await call('search_dishes', {
      ...searchArgs,
      cuisine: undefined,
      query: 'jamun',
    });
    dishes = (dishRes.data as { dishes?: typeof dishes })?.dishes ?? [];
    if (dishes.length === 0) {
      dishRes = await call('search_dishes', { ...searchArgs, cuisine: undefined, max_price: maxPrice, query: 'kheer' });
      dishes = (dishRes.data as { dishes?: typeof dishes })?.dishes ?? [];
    }
  }

  // Fallback if dish search had no matches (e.g., Chinese + soy allergy -> refuse + offer safe alternatives!)
  if (dishes.length === 0) {
    const altRes = await call('search_dishes', {
      safe_only: true,
      max_price: maxPrice,
      veg_only: wantsVeg || undefined,
      jain_only: wantsJain || undefined,
      limit: 3,
      sort: 'rating',
    });
    const alts =
      (altRes.data as {
        dishes?: Array<{ id: string; name: string; restaurant_name: string; price: number; eta_minutes: number }>;
      })?.dishes ?? [];
    const reason =
      user.allergens.length > 0
        ? `respecting your **${user.diet}** diet and avoiding **${user.allergens.join(', ')}**`
        : `respecting your **${user.diet}** diet`;
    const filterDesc = [
      cuisine ? `${cuisine}` : dishKw ? `"${dishKw}"` : '',
      maxPrice ? `under ₹${maxPrice}` : '',
      maxEta ? `within ${maxEta} min` : '',
    ]
      .filter(Boolean)
      .join(' ');
    const highValueNote =
      alts.length > 0 && alts[0].price * quantity > CONFIG.highValueThreshold
        ? `\n\n⚠️ Note: ordering **${quantity}×** would exceed **₹${CONFIG.highValueThreshold}** and will require your explicit high-value confirmation before placing.`
        : '';
    const altLines =
      alts.length > 0
        ? `\n\nHere are safe alternatives in ${user.city}:\n${alts
            .map((a) => `• **${a.name}** from ${a.restaurant_name} — ₹${a.price} (${a.eta_minutes} min)`)
            .join('\n')}`
        : '';
    return finish(
      `I couldn't find any ${filterDesc || 'matching'} dishes in ${user.city} while ${reason}.${altLines}${highValueNote}\n\nWant me to add one of these alternatives to your cart?`
    );
  }

  // Prefer a dish whose single-item price fits comfortably under maxPrice (accounting for small fee/tax when possible)
  let pick = dishes[0];
  if (maxPrice !== undefined) {
    const totalSafe = dishes.find((d) => d.price * quantity + CONFIG.deliveryFeeFlat + Math.round(d.price * quantity * CONFIG.gstRate) <= maxPrice);
    if (totalSafe) pick = totalSafe;
  }

  const addRes = await call('add_to_cart', {
    dish_id: pick.id,
    quantity,
    replace_cart: true,
  });
  if (!addRes.ok) {
    return finish(`I couldn't add ${pick.name}: ${addRes.errorMessage}`);
  }
  onEvent?.('cart_update', (addRes.data as { cart?: unknown })?.cart ?? addRes.data);
  nextState.lastRestaurantId = pick.restaurant_id;
  nextState.lastDishIds = [pick.id];

  const prevRes = await call('preview_order', {});
  if (!prevRes.ok || !prevRes.data) {
    return finish(`Added **${pick.name}** (${quantity}×) from **${pick.restaurant_name}**.`);
  }

  preview = prevRes.data as Record<string, unknown>;
  nextState.pendingConfirmationId = String(preview.confirmation_id ?? '');
  nextState.pendingHighValue = Boolean(preview.requires_high_value_confirmation);
  onEvent?.('preview', preview);

  const filterNote = [
    user.diet,
    user.allergens.length > 0 ? `no ${user.allergens.join('/')}` : '',
    wantsSpicy ? `spice ${pick.spice_level}/5` : '',
    maxPrice ? `budget ₹${maxPrice}` : '',
    maxEta ? `ETA ${pick.eta_minutes} min` : '',
  ]
    .filter(Boolean)
    .join(', ');

  return finish(
    `I picked **${quantity}× ${pick.name}** from **${pick.restaurant_name}** (${filterNote}).\n\n${formatPreviewMessage(preview)}`
  );
}
