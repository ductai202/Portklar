# Portklar

AI Customs Pre-declaration & Advisory Workbench for Vietnamese import/export operations (ECUS5 / VNACCS).

## Problem

Existing customs tools focus on form entry and basic OCR, leaving declarants and customs brokers to manually solve the hardest part before filing in ECUS/VNACCS:

- Parsing heterogeneous document sets (scanned PDFs, multi-sheet Excel files, images, spec sheets, and `1C26TYY` VAT invoices) for Invoices, Packing Lists, Bills of Lading, and Certificates of Origin.
- Determining **standard VNACCS commodity descriptions**, **8-digit Vietnam AHTN HS codes**, and **customs regimes** (Commercial `A11`/`A12`/`B11` and Processing/Manufacturing `E21`/`E31`).
- Catching **cross-document discrepancies**, **local-charge CIF/FOB allocations**, and **specialized inspection / regulatory blocks** (e.g., KTCN LED lighting, QCVN, C/O form mismatches) before transmission.

## Architecture ($0/Month Free Cloud Stack)

- **API & AI Worker (`src/worker/`)**: TypeScript + Hono running on **Cloudflare Workers** (`workerd` with `nodejs_compat`). Handles multi-tenant JWT auth, shipment ingestion, deterministic Excel/AI document extraction, 2-tier HS classification (Tenant Memory + AHTN Hybrid RAG + LLM escalation), VNACCS rules & cross-document verification, and ECUS5 Excel / Portklar Open XML export.
- **Database (`src/worker/src/db/schema.sql`)**: **Neon PostgreSQL** with `pgvector` (Shared AHTN/Policy KB + isolated `Tenant -> Client` historical memory).
- **Object Storage**: **Cloudflare R2** (`portklar-documents` bucket) for uploaded commercial documents and VAT invoices.
- **Multi-Provider AI**: Configurable via `AI_PROVIDER=gemini | openai | anthropic` (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`).
- **Frontend (`src/frontend/`)**: React 19 + Vite 6 + TypeScript workbench deployed to **Cloudflare Pages**, featuring client-side ZIP unpacking (`fflate`) and a 5-screen human-in-the-loop review workspace.
- **4-Tier Eval Harness (`src/eval-harness/`)**: Python `pytest` evaluation harness and anonymized Golden Dataset v1 measuring extraction accuracy, HS hierarchy recall@3, compliance warning recall, and description quality.
- **Windows ECUS Autofill Helper (`docs/design/` & XML bridge)**: Exports **ECUS5 Import/Export `.xlsx`** (exact 25-column `A..Y` template) and **Portklar Open XML (`<PortklarDeclaration version="1.0">`)** for downstream ECUS / desktop autofill integration.

## Quickstart

### 1. Install Dependencies

```bash
npm install
```

### 2. Run All Tests & Build

```bash
# Worker unit & integration tests (Vitest)
npm --workspace src/worker test -- --run

# Frontend tests & production build
npm --workspace src/frontend test -- --run
npm --workspace src/frontend run build

# Python 4-tier eval harness tests
pytest src/eval-harness/tests -v

# End-to-end smoke check (in-process, no external DB/API keys required)
node scripts/smoke_e2e.mjs
```

### 3. Local Development

```bash
npm run dev:worker    # Starts Hono Worker via Wrangler
npm run dev:frontend  # Starts React + Vite dev server
```

### 4. Deploy for $0/month (Cloudflare + Neon)

Follow the step-by-step instructions in [Cloudflare + Neon Free Deployment Guide](docs/deploy/cloudflare-neon-free-guide.md).

## Repository Contents

- [Deployment Guide](docs/deploy/cloudflare-neon-free-guide.md) — Step-by-step $0/month deployment on Cloudflare Workers, R2, Pages, and Neon PostgreSQL.
- [Design Specification](docs/superpowers/specs/2026-12-29-ai-customs-workbench-design.md) — System architecture, domain workflows, 4-tier Eval harness, and zero-infra-cost deployment strategy.
- [Interactive UI Prototype](docs/design/index.html) — 5-screen interactive HTML/CSS/JS prototype.
