import type { Diet, OrderStatus, VegType } from './config.js';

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
  isEval: boolean;
  createdAt: string;
}

export interface RestaurantRecord {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
}

export interface RestaurantDTO extends RestaurantRecord {
  distanceKm: number;
  travelMinutes: number;
  avgPrepMinutes: number;
  etaMinutes: number;
  minPrice: number;
  maxPrice: number;
  safeDescription: string;
  injectionDetected: boolean;
  injectionWarnings: string[];
  matchingDishCount?: number;
}

export interface DishRecord {
  id: string;
  restaurantId: string;
  name: string;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  price: number;
  prepMinutes: number;
  rating: number;
}

export interface DishDTO extends DishRecord {
  restaurantName: string;
  restaurantOpen: boolean;
  cuisine: string;
  city: string;
  distanceKm: number;
  travelMinutes: number;
  etaMinutes: number;
  dietSafe: boolean;
  allergenSafe: boolean;
  safetyReasons: string[];
}

export interface CartItemDTO {
  dishId: string;
  dishName: string;
  restaurantId: string;
  restaurantName: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  vegType: VegType;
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

export interface CartDTO {
  userId: string;
  restaurantId: string | null;
  restaurantName: string | null;
  restaurantOpen: boolean | null;
  restaurantCity: string | null;
  items: CartItemDTO[];
  itemCount: number;
  pricing: CartPricing;
  etaMinutes: number | null;
  exceedsProfileBudget: boolean;
  requiresHighValueConfirmation: boolean;
  highValueThreshold: number;
  warnings: string[];
}

export interface OrderPreviewDTO {
  confirmationId: string;
  expiresAt: string;
  expiresInSeconds: number;
  cartHash: string;
  restaurantId: string;
  restaurantName: string;
  deliveryAddress: string;
  city: string;
  items: CartItemDTO[];
  pricing: CartPricing;
  etaMinutes: number;
  requiresHighValueConfirmation: boolean;
  highValueThreshold: number;
  exceedsProfileBudget: boolean;
  profileBudget: number;
  warnings: string[];
}

export interface OrderEventDTO {
  status: OrderStatus;
  note: string;
  timestamp: string;
}

export interface OrderDTO {
  id: string;
  userId: string;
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
    vegType: VegType;
    spiceLevel: number;
    allergens: string[];
  }>;
  pricing: CartPricing;
  etaMinutes: number;
  canCancel: boolean;
  createdAt: string;
  updatedAt: string;
  events: OrderEventDTO[];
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

