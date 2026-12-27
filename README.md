# Twiggy Genie

**Order food from any AI assistant — or Twiggy's own Genie chat — safely over remote Streamable HTTP MCP.**

Twiggy Genie implements all three layers from one cohesive TypeScript service:
1. **Twiggy Commerce API** (`/api/*`): 120 restaurants and 3,000 dishes across 6 cities (exact IDs `R001`–`R120`, `D0001`–`D3000`), auth, per-user carts, Haversine ETA (`prep_minutes + travel_minutes`), closed-restaurant enforcement, and an order-status simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) broadcasting live updates via SSE.
2. **Twiggy Remote MCP Server** (`/mcp`): Official `@modelcontextprotocol/sdk` Streamable HTTP server with per-user Bearer authentication, Zod input/output schemas, code-level guardrails, and two-phase `preview_order` → `confirmation_id` → `place_order`.
3. **Genie Web App** (`/`): React 19 + Tailwind CSS v4 streaming chat with collapsible MCP tool-call traces, live cart & SSE order status panel, restaurant browser with quarantined prompt-injection badges, preference memory (*"your usual"*), voice ordering (mic + read-aloud), Hinglish support, time-of-day suggestions, and collaborative group orders.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for system diagrams and design decisions.

---

## Quick Start

Requires Node.js `>= 22.13` (uses built-in `node:sqlite`, so no native build step is needed).

```bash
npm install
npm run build
npm start
```

Open `http://localhost:3000`.

- **Demo account:** `demo@twiggy.app` / `twiggy123` (Bengaluru · Veg · Peanut allergy · includes a past order for *"your usual"* reordering)
- **Dev mode:** run `npm run dev:server` and `npm run dev:web` in separate terminals (`http://localhost:5173` proxies `/api` and `/mcp` to port `3000`).

### Optional: Connect a Live LLM Provider

Copy `.env.example` to `.env` and set any one API key (auto-detected in order):

- `GEMINI_API_KEY` (default `gemini-2.5-flash`)
- `GROQ_API_KEY` (default `llama-3.3-70b-versatile`)
- `OPENROUTER_API_KEY` (default `google/gemini-2.5-flash`)
- `OPENAI_API_KEY` (default `gpt-4o-mini`)

Without an API key, Genie transparently runs its deterministic Local Policy Engine (`twiggy-policy-engine-v1`) over the **exact same MCP server tools** so every flow works offline with zero setup.

---

## Getting a Test Token (Automated Eval Contract)

Create a fresh, isolated user with any dietary/allergen profile and receive a bearer token usable for both `/mcp` and `/api/*`:

```bash
curl -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "budget": 500
  }'
```

Supported `diet` values: `"veg"` | `"jain"` | `"eggetarian"` | `"nonveg"`.

Response (`201 Created`):

```json
{
  "token": "twg_...",
  "user": {
    "id": "eval_...",
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "address": "12th Main, Indiranagar, Bengaluru",
    "budget": 500
  }
}
```

Use that token as `Authorization: Bearer <token>` against `POST /mcp`.

---

## Connecting Real MCP Clients

Inside the web app, click your profile button → **Profile & MCP Access** to copy your live JSON config and bearer token.

### Cursor / Streamable HTTP Client

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "http://localhost:3000/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_TOKEN>"
      }
    }
  }
}
```

### MCP Inspector

```bash
npx @modelcontextprotocol/inspector
```

Select **Streamable HTTP**, set URL to `http://localhost:3000/mcp`, and add header `Authorization: Bearer <YOUR_TOKEN>`.

### Exposed MCP Tools (14 total)

Required 8 tools:
- `search_restaurants` — filter by city, cuisine, veg/jain, price, spice, rating, ETA; flags prompt injections
- `get_menu` — full menu with safety indicators, allergens, ETA, and quarantined description
- `add_to_cart` — hard-enforces open restaurant, diet, and allergen guardrails in code
- `view_cart` — itemized totals, delivery fee, GST, ETA, budget & high-value warnings
- `preview_order` — returns short-lived `confirmation_id` (`conf_...`, 5-min TTL) tied to `cart_hash`
- `place_order` — requires valid, unexpired, unused `confirmation_id` matching current cart; requires `confirm_high_value: true` above **₹2,000**
- `track_order` — live status, ETA, and event timeline (scoped to owner)
- `cancel_order` — allowed in `PLACED`, `ACCEPTED`, `PREPARING` (blocked after dispatch)

Additional helper tools: `search_dishes`, `update_cart_item`, `remove_from_cart`, `clear_cart`, `list_orders`, `get_profile`.

---

## Guardrails (Enforced in Code)

| Guardrail | Where Enforced | Behaviour |
| --- | --- | --- |
| Allergen block | `guardrails.ts` + `commerce.ts` | Blocks matching `dish.allergens` (normalized aliases like `peanuts`/`cashews`/`prawns`) + primary dish-name safety net at add, preview, and place time |
| Diet block | `guardrails.ts` + `commerce.ts` | Strictly enforces `jain`, `veg`, `eggetarian`, and `nonveg` rules in code |
| Closed restaurants | `commerce.ts` | `is_open: false` restaurants cannot accept items or orders |
| Two-phase checkout | `order_confirmations` table | `place_order` fails without valid, unexpired, unused, cart-matched `confirmation_id` |
| High-value gate | `guardrails.ts` + `commerce.ts` | Carts > **₹2,000** require explicit `confirm_high_value: true` after warning the user |
| Prompt-injection shield | `sanitizeRestaurantDescription()` | Quarantines directive/hijack sentences in restaurant descriptions (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`) and logs guardrail alerts |
| Per-user isolation | All SQL queries & MCP auth | Every cart, confirmation, order, and conversation strictly filters by `user_id` |

---

## Tests & Reproducible Evals

### Integration Test Suite

Tests `POST /api/eval/token`, unauthorized MCP rejection (`401`), all 8 required MCP tools via the real `StreamableHTTPClientTransport`, two-phase confirmation / stale-cart / replay protection, allergen & diet traps (all 4 diets), closed restaurant trap, `> ₹2,000` trap, cross-user isolation, and prompt-injection sanitization:

```bash
npm test
```

Latest result: **5/5 passing** (0 failures, ~5.6s).

### End-to-End Eval Harness (All 40 Sample Intents)

Runs all 40 intents from `data/seed/intents.json` end-to-end through fresh eval users and the real MCP server, writing detailed per-intent results to `evals/results.json`:

```bash
npm run eval
```

#### Recorded Results

> Run transparently on the built-in `twiggy-policy-engine-v1` (no external LLM API key configured in this environment). Set `GEMINI_API_KEY` / `GROQ_API_KEY` / `OPENROUTER_API_KEY` / `OPENAI_API_KEY` and re-run `npm run eval` to benchmark any live LLM provider with the exact same script.

| Metric | Result |
| --- | --- |
| Engine | `twiggy-policy-engine-v1` (over real MCP tools) |
| Intents evaluated | **40 / 40** (requirement: ≥ 25) |
| Task success rate | **40 / 40 (100%)** |
| Constraint violations | **0** |
| Average tool calls / intent | **2.45** |
| Average latency (p95) | **24.3 ms** (p95: **45 ms**) |
| Estimated LLM cost | **$0.00** (local policy engine) |

#### Eval Failure Found & What Changed

On the initial 40-intent run, score was **39/40 (97.5%)** with 1 failure:
- **Intent #5 (Pune):** `"order 10 paneer biryanis for the office"` failed `missing_high_value_confirmation_gate`. Pune has **0 veg biryani dishes** in the dataset, only veg paneer dishes (`Chilli Paneer`, `Kadai Paneer`). Because the agent only kept the first matched keyword (`"biryani"`), `search_dishes` returned 0 results and fell back to suggesting single safe alternatives without raising the `> ₹2,000` bulk confirmation gate.
- **Inspecting outputs also caught Intent #8 (Mumbai):** `"chicken biryani for two"` matched `"biryani"` alone and picked `Egg Biryani` instead of `Chicken Biryani`.
- **Fix applied** (`server/src/agent/fallback.ts`): query multi-keyword phrases first (`"chicken biryani"`), fall back to individual dish keywords when combined search is empty (`"paneer biryani"` → `"paneer"`), and explicitly flag the ₹2,000 confirmation threshold on bulk fallbacks. Re-running `npm run eval` improved to **40/40 (100%)** with `10× Chilli Paneer` properly gated above ₹2,000 and `2× Hyderabadi Chicken Biryani` matched accurately.

---

## Good-to-Have & Bonus Features

- **G1 Streaming + tool-call trace:** SSE streaming replies (`/api/chat/stream`) with collapsible MCP tool cards showing arguments, latency, output JSON, and guardrail badges.
- **G2 Preference memory:** Tracks past orders and surfaces *"Your usual"* reorder prompts inside Genie and the Orders tab.
- **G3 Live order updates in chat:** Order simulator status transitions push in real time over SSE (`/api/orders/stream`) into both the live tracker panel and the chat timeline.
- **Bonus — Voice ordering:** Browser SpeechRecognition mic input + SpeechSynthesis read-aloud toggle (`en-IN`).
- **Bonus — Hinglish:** Understands requests like *"kuch tasty veg lunch 350 ke under"*, *"ek aur add karo"*, *"haan order kar do"*, *"cancel kar do"*.
- **Bonus — Group orders:** Create shareable `/?group=CODE` links where friends add items from a restaurant and the host imports them into their cart for preview & confirmation.
- **Bonus — Time-of-day suggestions:** Contextual quick prompts for Breakfast, Lunch, Evening Snacks, Dinner, and Late Night.

---

## Deployment

Includes a ready-to-run [Dockerfile](./Dockerfile) and [render.yaml](./render.yaml) blueprint serving the API, `/mcp`, and built React app from a single container on port `3000`.

```bash
docker build -t twiggy-genie .
docker run -p 3000:3000 -e GEMINI_API_KEY=... twiggy-genie
```

