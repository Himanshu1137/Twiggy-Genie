# Twiggy Genie

**Order food from any AI assistant — or Twiggy's own Genie chat — safely over remote Streamable HTTP MCP.**

Structured cleanly into three separate folders for split deployment (**Backend on Render**, **Frontend on Vercel**, dedicated **SQLite** database folder):

```
.
├── backend/              # Express API + remote /mcp server + Genie agent (deploy to Render)
│   ├── Dockerfile
│   ├── tsconfig.json
│   ├── .env.example
│   └── src/
├── frontend/             # React 19 + Vite + Tailwind v4 web app (deploy to Vercel)
│   ├── package.json
│   ├── vercel.json
│   ├── vite.config.ts
│   ├── .env.example
│   └── src/
├── sqlite/               # Dedicated SQLite schema, seed CLI, dataset, and DB file
│   ├── schema.ts
│   ├── seed.ts
│   ├── seed-cli.ts
│   ├── seed/             # restaurants.json/csv, dishes.json/csv, intents.json
│   └── twiggy.db
├── tests/integration.test.ts
├── evals/run_evals.ts
├── render.yaml           # 1-click Render Blueprint pointing to backend/Dockerfile
└── package.json          # Root scripts for local dev, tests, evals, and Render build
```

See [ARCHITECTURE.md](./ARCHITECTURE.md) for system diagrams and design decisions.

---

## Local Quick Start

Requires Node.js `>= 22.13` (uses built-in `node:sqlite`, zero native compilation).

```bash
npm install
npm run build
npm start
```

Open `http://localhost:3000`.
- **Demo account:** `demo@twiggy.app` / `twiggy123` (Bengaluru · Veg · Peanut allergy · includes a past order for *"your usual"* reordering)
- **Dev mode:** run `npm run dev:backend` and `npm run dev:frontend` in separate terminals (`http://localhost:5173` proxies `/api` and `/mcp` to port `3000`).

---

## Deploy Backend on Render (`backend/`)

### Option A: Blueprint (Recommended — 1-click)
1. Push this repo to GitHub.
2. In Render, click **New → Blueprint** and select the repo.
3. Render automatically reads [render.yaml](./render.yaml) (uses `dockerfilePath: backend/Dockerfile` with `dockerContext: .` so both `backend/` and `sqlite/` are bundled cleanly).
4. Set environment variables:
   - `FRONTEND_URL` = your Vercel URL (e.g. `https://your-app.vercel.app`) for strict CORS (leave empty during initial testing to allow all origins).
   - Optional live LLM key: `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, or `OPENAI_API_KEY`.
5. Your backend & MCP endpoint go live at:
   - Health: `https://<your-render-app>.onrender.com/api/health`
   - Eval Token: `POST https://<your-render-app>.onrender.com/api/eval/token`
   - MCP Endpoint: `https://<your-render-app>.onrender.com/mcp`

### Option B: Manual Node Web Service on Render
- **Root Directory:** leave empty (repo root, so `backend/` and `sqlite/` are both visible)
- **Build Command:** `npm install && npm run build:backend`
- **Start Command:** `npm run start:backend`
- **Health Check Path:** `/api/health`

*(Note: on Render's free tier the filesystem is ephemeral, so `sqlite/twiggy.db` automatically re-seeds from `sqlite/seed/` on startup!)*

---

## Deploy Frontend on Vercel (`frontend/`)

1. In Vercel, click **Add New → Project** and import the same GitHub repo.
2. Set **Root Directory** to `frontend`.
3. Vercel detects Vite + [frontend/vercel.json](./frontend/vercel.json) automatically:
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
4. Add Environment Variable:
   - `VITE_API_BASE_URL` = `https://<your-render-app>.onrender.com` (no trailing slash)
5. Click **Deploy**! All REST calls, SSE streaming chat (`/api/chat/stream`), and live order tracking SSE (`/api/orders/stream`) will connect directly to your Render backend.

---

## Getting a Test Token (Automated Eval Contract)

```bash
curl -X POST https://<your-backend>/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "budget": 500
  }'
```

Supported `diet` values: `"veg"` | `"jain"` | `"eggetarian"` | `"nonveg"`.
Use the returned `token` as `Authorization: Bearer <token>` on `POST /mcp`.

---

## Connecting Real MCP Clients

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "https://<your-backend>/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_TOKEN>"
      }
    }
  }
}
```

### Exposed MCP Tools (14 total)

Required 8 tools:
- `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`

Additional helper tools:
- `search_dishes`, `update_cart_item`, `remove_from_cart`, `clear_cart`, `list_orders`, `get_profile`

---

## Tests & Reproducible Evals

```bash
npm test      # 5/5 MCP + guardrail + two-phase confirmation integration tests
npm run eval  # Runs all 40 sample intents end-to-end (results saved to evals/results.json)
```

Recorded results on `twiggy-policy-engine-v1` (no external LLM key configured; set any key in `.env` to benchmark a live LLM):
- **Intents evaluated:** 40 / 40
- **Task success rate:** 40 / 40 (100%)
- **Constraint violations:** 0
- **Average tool calls:** 2.45
- **Average latency:** ~24 ms (p95: ~45 ms)
- **Estimated cost:** $0.00
