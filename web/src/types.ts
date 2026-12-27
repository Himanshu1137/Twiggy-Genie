export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  address: string;
  city: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  budget: number;
  isEval?: boolean;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  safeDescription: string;
  injectionDetected: boolean;
  injectionWarnings: string[];
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
  distanceKm: number;
  travelMinutes: number;
  avgPrepMinutes: number;
  etaMinutes: number;
  minPrice: number;
  maxPrice: number;
  matchingDishCount?: number;
}

export interface Dish {
  id: string;
  restaurantId: string;
  restaurantName: string;
  restaurantOpen: boolean;
  cuisine: string;
  city: string;
  name: string;
  vegType: 'veg' | 'egg' | 'nonveg';
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  price: number;
  prepMinutes: number;
  etaMinutes: number;
  rating: number;
  dietSafe: boolean;
  allergenSafe: boolean;
  safetyReasons: string[];
}

export interface CartItem {
  dishId: string;
  dishName: string;
  restaurantId: string;
  restaurantName: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  vegType: 'veg' | 'egg' | 'nonveg';
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  prepMinutes: number;
}

export interface CartPricing {
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  total: number;
  freeDeliverySavings: number;
}

export interface Cart {
  userId: string;
  restaurantId: string | null;
  restaurantName: string | null;
  restaurantOpen: boolean | null;
  restaurantCity: string | null;
  items: CartItem[];
  itemCount: number;
  pricing: CartPricing;
  etaMinutes: number | null;
  exceedsProfileBudget: boolean;
  requiresHighValueConfirmation: boolean;
  highValueThreshold: number;
  warnings: string[];
}

export interface OrderPreview {
  confirmation_id?: string;
  confirmationId?: string;
  restaurant_name?: string;
  restaurantName?: string;
  delivery_address?: string;
  deliveryAddress?: string;
  eta_minutes?: number;
  etaMinutes?: number;
  pricing: {
    subtotal: number;
    delivery_fee?: number;
    deliveryFee?: number;
    taxes: number;
    total: number;
  };
  items: Array<{
    dish_id?: string;
    dishId?: string;
    dish_name?: string;
    dishName?: string;
    quantity: number;
    line_total?: number;
    lineTotal?: number;
  }>;
  requires_high_value_confirmation?: boolean;
  requiresHighValueConfirmation?: boolean;
  high_value_threshold?: number;
  highValueThreshold?: number;
  warnings?: string[];
}

export interface OrderEvent {
  status: OrderStatus;
  note: string;
  timestamp: string;
}

export interface Order {
  id: string;
  restaurantId: string;
  restaurantName: string;
  status: OrderStatus;
  deliveryAddress: string;
  city: string;
  items: Array<{
    dishId: string;
    dishName: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }>;
  pricing: CartPricing;
  etaMinutes: number;
  canCancel: boolean;
  createdAt: string;
  updatedAt: string;
  events: OrderEvent[];
}

export interface ToolTraceEntry {
  id: string;
  toolName: string;
  args: Record<string, unknown>;
  ok: boolean;
  durationMs: number;
  summary: string;
  result?: unknown;
  securityAlert?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  toolTrace?: ToolTraceEntry[];
  preview?: OrderPreview | null;
  streaming?: boolean;
  orderUpdate?: Order | null;
  createdAt: string;
}

export interface UsualPick {
  restaurantId: string;
  restaurantName: string;
  dishId: string;
  dishName: string;
  orderCount: number;
  price: number;
  lastOrderedAt: string;
}

export interface GroupOrder {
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

