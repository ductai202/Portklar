# Portklar $0/month Free Cloud Deployment Guide (Cloudflare + Neon)

This guide deploys the full **Portklar** stack on **100% free-tier cloud infrastructure**:

| Layer | Provider | Free Tier Allowance |
|---|---|---|
| **API & AI Worker** | Cloudflare Workers | 100,000 requests/day, `workerd` edge runtime |
| **Database + Vector KB** | Neon PostgreSQL (`pgvector`) | 0.5 GB storage, 100 CU-hours/month |
| **Document Storage** | Cloudflare R2 | 10 GB storage/month, $0 egress |
| **Web Workbench** | Cloudflare Pages | Unlimited static requests & bandwidth |
| **AI Providers** | Gemini / OpenAI / Anthropic | Selectable via `AI_PROVIDER` (`gemini`, `openai`, `anthropic`) |

> **Security Note:** Never commit `.dev.vars`, real `DATABASE_URL` strings, `JWT_SECRET` values, or AI provider API keys into git.

---

## Prerequisites

- [Node.js](https://nodejs.org/) >= 20 (tested with Node 23)
- `psql` (PostgreSQL client) for running the initial schema migration
- A free [Cloudflare](https://dash.cloudflare.com/) account (`npx wrangler login`)
- A free [Neon](https://neon.tech/) account
- An API key for at least one AI provider (`GEMINI_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY`)

Install workspace dependencies from the repository root:

```bash
npm install
```

---

## Step 1: Create Neon PostgreSQL Database & Apply Schema

1. Sign in to [neon.tech](https://neon.tech/) and create a new project (e.g., `portklar-prod`, PostgreSQL 16+).
2. Copy the **Connection String** (pooled or direct) from the Neon dashboard.
3. Export `DATABASE_URL` in your shell and apply `src/worker/src/db/schema.sql` (which enables `pgvector` and creates `shared`, `identity`, `tenant_memory`, and `shipments` schemas):

```bash
export DATABASE_URL="postgresql://<user>:<password>@<host>/<db>?sslmode=require"
psql "$DATABASE_URL" -f src/worker/src/db/schema.sql
```

*(Windows PowerShell)*:

```powershell
$env:DATABASE_URL = "postgresql://<user>:<password>@<host>/<db>?sslmode=require"
psql "$env:DATABASE_URL" -f src/worker/src/db/schema.sql
```

---

## Step 2: Create Cloudflare R2 Bucket

Authenticate Wrangler with your Cloudflare account and create the `portklar-documents` R2 bucket (matching `src/worker/wrangler.toml`):

```bash
npx wrangler login
npx wrangler r2 bucket create portklar-documents
```

---

## Step 3: Set Worker Secrets

Set all required secrets in Cloudflare Workers (never in `wrangler.toml`):

```bash
# Required core secrets
npx --workspace src/worker wrangler secret put DATABASE_URL
npx --workspace src/worker wrangler secret put JWT_SECRET

# AI Provider keys (set the key matching your chosen AI_PROVIDER)
npx --workspace src/worker wrangler secret put GEMINI_API_KEY
npx --workspace src/worker wrangler secret put OPENAI_API_KEY
npx --workspace src/worker wrangler secret put ANTHROPIC_API_KEY
```

> **Tip:** Generate a strong `JWT_SECRET` with:
> `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`

---

## Step 4: Configure `AI_PROVIDER` and `CORS_ORIGIN`

Edit `src/worker/wrangler.toml`:

```toml
[vars]
ENVIRONMENT = "production"
AI_PROVIDER = "gemini" # "gemini" | "openai" | "anthropic"
CORS_ORIGIN = "https://portklar.pages.dev"
```

- If `AI_PROVIDER = "anthropic"`, Claude does not provide native embeddings; set `OPENAI_API_KEY` or `GEMINI_API_KEY` as well so Portklar can use it for `pgvector` semantic retrieval.
- `CORS_ORIGIN` accepts a comma-separated list of allowed frontend origins (e.g., `"https://portklar.pages.dev,http://localhost:5173"`). When omitted, it defaults to `"*"`.

---

## Step 5: Deploy the Cloudflare Worker

Verify the bundle compiles cleanly for `workerd` and deploy:

```bash
npm --workspace src/worker run deploy
```

Verify the live health endpoint:

```bash
curl https://portklar-worker.<your-subdomain>.workers.dev/api/health
```

Expected response:

```json
{"status":"ok","service":"portklar-worker","timestamp":"..."}
```

---

## Step 6: Deploy the Frontend to Cloudflare Pages

Build the React 19 + Vite 6 workbench pointing at your deployed Worker URL, then deploy to Cloudflare Pages:

```bash
VITE_API_BASE_URL="https://portklar-worker.<your-subdomain>.workers.dev" npm --workspace src/frontend run build
npx wrangler pages deploy src/frontend/dist --project-name portklar
```

*(Windows PowerShell)*:

```powershell
$env:VITE_API_BASE_URL = "https://portklar-worker.<your-subdomain>.workers.dev"
npm --workspace src/frontend run build
npx wrangler pages deploy src/frontend/dist --project-name portklar
```

---

## Step 7: Local Development & E2E Smoke Verification

### Local `.dev.vars` (git-ignored)

Create `src/worker/.dev.vars` for local `wrangler dev`:

```ini
DATABASE_URL=postgresql://...
JWT_SECRET=local-dev-secret-at-least-32-characters-long
AI_PROVIDER=gemini
GEMINI_API_KEY=your-key-here
```

Run the Worker and Frontend locally:

```bash
npm run dev:worker
npm run dev:frontend
```

### E2E Smoke Script

Run the self-contained in-process E2E smoke test (no external DB or API key needed):

```bash
node scripts/smoke_e2e.mjs
```

Or run the exact same E2E flow against your deployed Worker URL:

```bash
PORTKLAR_BASE_URL="https://portklar-worker.<your-subdomain>.workers.dev" node scripts/smoke_e2e.mjs
```

A successful run prints `E2E OK` and exits with code `0`.
