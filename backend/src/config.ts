import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = __dirname.includes(path.join('backend', 'dist'))
  ? path.resolve(__dirname, '../../../..')
  : path.resolve(__dirname, '../..');

function loadDotEnv() {
  const candidates = [path.join(ROOT_DIR, '.env'), path.join(ROOT_DIR, 'backend', '.env')];
  for (const envPath of candidates) {
    if (!fs.existsSync(envPath)) continue;
    const raw = fs.readFileSync(envPath, 'utf-8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
      if (!(key in process.env)) {
        process.env[key] = val;
      }
    }
  }
}

loadDotEnv();

export const CONFIG = {
  port: Number(process.env.PORT ?? 3000),
  frontendUrl: process.env.FRONTEND_URL?.trim() || '',
  databasePath: process.env.DATABASE_PATH
    ? path.resolve(ROOT_DIR, process.env.DATABASE_PATH)
    : path.join(ROOT_DIR, 'sqlite', 'twiggy.db'),
  seedDir: path.join(ROOT_DIR, 'sqlite', 'seed'),
  webDistDir: path.join(ROOT_DIR, 'frontend', 'dist'),
  orderSimIntervalMs: Number(process.env.ORDER_SIM_INTERVAL_MS ?? 15000),
  confirmationTtlMs: Number(process.env.CONFIRMATION_TTL_MS ?? 5 * 60 * 1000),
  highValueThreshold: Number(process.env.HIGH_VALUE_THRESHOLD ?? 2000),
  sessionTtlMs: Number(process.env.SESSION_TTL_MS ?? 7 * 24 * 60 * 60 * 1000),
  deliveryFeeFlat: 25,
  freeDeliveryAbove: 499,
  gstRate: 0.05,
  geminiApiKey: process.env.GEMINI_API_KEY?.trim() || '',
  geminiModel: process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash',
  groqApiKey: process.env.GROQ_API_KEY?.trim() || '',
  groqModel: process.env.GROQ_MODEL?.trim() || 'llama-3.3-70b-versatile',
  openRouterApiKey: process.env.OPENROUTER_API_KEY?.trim() || '',
  openRouterModel: process.env.OPENROUTER_MODEL?.trim() || 'google/gemini-2.5-flash',
  openaiApiKey: process.env.OPENAI_API_KEY?.trim() || '',
  openaiModel: process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini',
  forceAgentMode: process.env.GENIE_AGENT_MODE?.trim() || '',
};

export interface CityInfo {
  name: string;
  lat: number;
  lng: number;
  defaultAddress: string;
}

export const CITIES: Record<string, CityInfo> = {
  Bengaluru: {
    name: 'Bengaluru',
    lat: 12.96801,
    lng: 77.5871,
    defaultAddress: '12th Main, Indiranagar, Bengaluru',
  },
  Mumbai: {
    name: 'Mumbai',
    lat: 19.05897,
    lng: 72.87822,
    defaultAddress: 'Linking Road, Bandra West, Mumbai',
  },
  Delhi: {
    name: 'Delhi',
    lat: 28.62248,
    lng: 77.21457,
    defaultAddress: 'Connaught Place, Block B, New Delhi',
  },
  Hyderabad: {
    name: 'Hyderabad',
    lat: 17.38923,
    lng: 78.48036,
    defaultAddress: 'Road No. 36, Jubilee Hills, Hyderabad',
  },
  Chennai: {
    name: 'Chennai',
    lat: 13.06893,
    lng: 80.27467,
    defaultAddress: 'Khader Nawaz Khan Rd, Nungambakkam, Chennai',
  },
  Pune: {
    name: 'Pune',
    lat: 18.51159,
    lng: 73.87447,
    defaultAddress: 'Lane 7, Koregaon Park, Pune',
  },
};

export const CANONICAL_ALLERGENS = [
  'dairy',
  'egg',
  'gluten',
  'peanut',
  'shellfish',
  'soy',
  'tree_nut',
] as const;

export type Allergen = (typeof CANONICAL_ALLERGENS)[number];
export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type VegType = 'veg' | 'egg' | 'nonveg';
export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export const ORDER_PROGRESSION: OrderStatus[] = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

export const CANCELLABLE_STATUSES: ReadonlySet<OrderStatus> = new Set([
  'PLACED',
  'ACCEPTED',
  'PREPARING',
]);

