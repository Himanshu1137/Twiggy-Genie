import type {
  Cart,
  Dish,
  GroupOrder,
  Order,
  OrderPreview,
  Restaurant,
  ToolTraceEntry,
  UserProfile,
  UsualPick,
} from './types';

const TOKEN_KEY = 'twiggy_genie_token';

/**
 * In production on Vercel, set VITE_API_BASE_URL to your Render backend URL
 * (e.g. https://twiggy-genie-backend.onrender.com).
 * In local dev/same-origin mode, leave it empty so relative /api calls work directly.
 */
export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '');

export function apiUrl(path: string): string {
  return `${API_BASE_URL}${path}`;
}

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) ?? {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(apiUrl(path), { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg = data?.error?.message || `Request failed (${res.status})`;
    const err = new Error(errMsg) as Error & { code?: string; status?: number };
    err.code = data?.error?.code;
    err.status = res.status;
    throw err;
  }
  return data as T;
}

export const api = {
  health: () =>
    request<{ ok: boolean; agentEngine: string; llmConfigured: boolean; cities: string[] }>(
      '/api/health'
    ),

  signup: (payload: {
    email: string;
    password: string;
    name: string;
    city: string;
    address: string;
    diet: string;
    allergens: string[];
    budget: number;
  }) => request<{ user: UserProfile; token: string }>('/api/auth/signup', { method: 'POST', body: JSON.stringify(payload) }),

  login: (email: string, password: string) =>
    request<{ user: UserProfile; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  getProfile: () => request<{ user: UserProfile }>('/api/profile'),

  updateProfile: (patch: Partial<Pick<UserProfile, 'name' | 'address' | 'city' | 'diet' | 'allergens' | 'budget'>>) =>
    request<{ user: UserProfile }>('/api/profile', { method: 'PATCH', body: JSON.stringify(patch) }),

  getMcpConfig: () =>
    request<{ endpoint: string; bearerToken: string; cursorConfig: unknown }>('/api/profile/mcp-config'),

  getSuggestions: () =>
    request<{ slot: string; greeting: string; prompts: string[] }>('/api/suggestions'),

  getUsuals: () => request<{ usuals: UsualPick[] }>('/api/preferences/usual'),

  searchRestaurants: (params: Record<string, string | number | boolean | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    }
    return request<{
      restaurants: Restaurant[];
      totalMatched: number;
      securityNotices: Array<{ restaurantId: string; warnings: string[] }>;
    }>(`/api/restaurants?${qs.toString()}`);
  },

  getMenu: (restaurantId: string, safeOnly = false) =>
    request<{ restaurant: Restaurant; dishes: Dish[]; filteredOutCount: number }>(
      `/api/restaurants/${restaurantId}/menu?safe_only=${safeOnly}`
    ),

  getCart: () => request<{ cart: Cart }>('/api/cart'),

  addToCart: (dishId: string, quantity = 1, replaceCart = false) =>
    request<{ cart: Cart }>('/api/cart/items', {
      method: 'POST',
      body: JSON.stringify({ dishId, quantity, replaceCart }),
    }),

  updateCartItem: (dishId: string, quantity: number) =>
    request<{ cart: Cart }>(`/api/cart/items/${dishId}`, {
      method: 'PATCH',
      body: JSON.stringify({ quantity }),
    }),

  removeFromCart: (dishId: string) =>
    request<{ cart: Cart }>(`/api/cart/items/${dishId}`, { method: 'DELETE' }),

  clearCart: () => request<{ cart: Cart }>('/api/cart', { method: 'DELETE' }),

  previewOrder: () => request<{ preview: OrderPreview }>('/api/orders/preview', { method: 'POST' }),

  placeOrder: (confirmationId: string, confirmHighValue = false) =>
    request<{ order: Order }>('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ confirmationId, confirmHighValue }),
    }),

  listOrders: () => request<{ orders: Order[] }>('/api/orders'),

  cancelOrder: (orderId: string) =>
    request<{ order: Order }>(`/api/orders/${orderId}/cancel`, { method: 'POST' }),

  advanceOrder: (orderId: string) =>
    request<{ order: Order }>(`/api/orders/${orderId}/advance`, { method: 'POST' }),

  listGroupOrders: () => request<{ groupOrders: GroupOrder[] }>('/api/group-orders'),

  createGroupOrder: (restaurantId: string, title?: string) =>
    request<{ group: GroupOrder }>('/api/group-orders', {
      method: 'POST',
      body: JSON.stringify({ restaurantId, title }),
    }),

  getGroupOrder: (code: string) => request<{ group: GroupOrder }>(`/api/group-orders/${code}`),

  addGroupOrderItem: (
    code: string,
    payload: { participantName: string; dishId: string; quantity: number; diet?: string; allergens?: string[] }
  ) =>
    request<{ group: GroupOrder }>(`/api/group-orders/${code}/items`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  importGroupOrder: (code: string) =>
    request<{ group: GroupOrder; cart: Cart; importedCount: number }>(
      `/api/group-orders/${code}/import`,
      { method: 'POST' }
    ),
};

export interface ChatStreamHandlers {
  onToolCall?: (data: { toolName: string; args: Record<string, unknown> }) => void;
  onToolResult?: (trace: ToolTraceEntry) => void;
  onSecurityEvent?: (data: { message: string; toolName: string }) => void;
  onToken?: (text: string) => void;
  onCartUpdate?: (cart: Cart | null) => void;
  onPreview?: (preview: OrderPreview) => void;
  onOrderPlaced?: (order: Order) => void;
  onDone?: (payload: {
    conversationId: string;
    reply: string;
    toolTrace: ToolTraceEntry[];
    preview: OrderPreview | null;
    orderPlaced: Order | null;
    engine: string;
    latencyMs: number;
  }) => void;
  onError?: (message: string) => void;
}

export async function streamChatMessage(
  message: string,
  conversationId: string | null,
  handlers: ChatStreamHandlers
): Promise<void> {
  const token = getStoredToken();
  const res = await fetch(apiUrl('/api/chat/stream'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ message, conversationId }),
  });

  if (!res.ok || !res.body) {
    handlers.onError?.(`Chat request failed (${res.status})`);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const blocks = buffer.split('\n\n');
    buffer = blocks.pop() ?? '';

    for (const block of blocks) {
      let event = 'message';
      let dataStr = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
      }
      if (!dataStr) continue;
      try {
        const data = JSON.parse(dataStr);
        if (event === 'tool_call') handlers.onToolCall?.(data);
        else if (event === 'tool_result') handlers.onToolResult?.(data);
        else if (event === 'security_event') handlers.onSecurityEvent?.(data);
        else if (event === 'token') handlers.onToken?.(data.text);
        else if (event === 'cart_update') handlers.onCartUpdate?.(data);
        else if (event === 'preview') handlers.onPreview?.(data);
        else if (event === 'order_placed') handlers.onOrderPlaced?.(data);
        else if (event === 'done') handlers.onDone?.(data);
        else if (event === 'error') handlers.onError?.(data.message);
      } catch {
        // ignore malformed chunk
      }
    }
  }
}

