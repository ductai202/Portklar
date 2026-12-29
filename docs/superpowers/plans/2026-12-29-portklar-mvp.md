# Portklar MVP Implementation Plan (Cloudflare Workers + Neon PostgreSQL)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build **Portklar** Phase 1 MVP — a 100% free-hosted ($0/month infra) AI Vietnamese Customs Pre-declaration & Advisory Workbench on **Cloudflare Workers + Neon PostgreSQL (`pgvector`) + Cloudflare Pages + Cloudflare R2**, plus a local **Python 4-Tier Eval Harness** and a **Windows ECUS Autofill Helper (Task 11)** that auto-fills ECUS5VNACCS Header fields via Windows UI Automation and loads ECUS Excel line items.

**Architecture:** A **TypeScript Modular Monolith on Cloudflare Workers (Hono)** owns multi-tenancy (`Tenant` → `Client`), MasterData (`shared` AHTN/policies + `tenant_memory` with `pgvector` on Neon PostgreSQL), Shipment lifecycle + R2 storage, deterministic `Rules & Compliance Engine`, Gemini 2.5 Flash/Pro multimodal extraction & 2-tier Hybrid RAG classification, and ECUS5VNACCS Excel / Portklar Open XML export. The **React + Vite + TypeScript Frontend** (Cloudflare Pages) safely unpacks nested `.zip`/`.rar` archives client-side and implements the 5-screen Maritime Manifest & Tariff Ledger workbench. Two lightweight local companions handle offline CI evaluation (**Python 4-Tier Eval Harness**) and 1-click ECUS form filling (**Windows UI Automation Helper**).

**Tech Stack:** TypeScript 5.8, Cloudflare Workers (Hono 4, Wrangler 4), Neon PostgreSQL 16 + `pgvector` (`@neondatabase/serverless`), `jose` (Web Crypto JWT), `exceljs`, `zod`, Vitest; React 19, Vite 6, TanStack Query, `fflate`; Python 3.12+ (`pytest`, `openpyxl`, `pywinauto`).

**Spec:** `docs/superpowers/specs/2026-12-29-ai-customs-workbench-design.md`

---

## Global Constraints

- **Scope (MVP Phase 1):** Commercial Import (`A11`, `A12`) and Commercial Export (`B11`) ONLY. Exclude Processing/Manufacturing (`E21`, `E31`), direct VNACCS EDI transmission, and USB Token signing (deferred to Phase 2).
- **100% Free Cloud Hosting ($0 Infra):** Backend MUST run on Cloudflare Workers Free Tier (pure Web-standard / Workers-compatible APIs — no Node-only native bindings in `src/worker/`), DB on Neon.tech PostgreSQL + `pgvector`, Storage on Cloudflare R2, Frontend on Cloudflare Pages.
- **Tenancy Hierarchy:** Strict `Tenant (Đại lý)` → `Client (Doanh nghiệp ủy thác)` isolation. Every transactional table and `tenant_memory` query MUST hard-filter by `tenant_id` (zero cross-tenant leakage).
- **Zero Hallucination Guarantee:** Every AI-proposed HS8 code MUST be validated against `shared.tariff_items` (AHTN 8-digit). Legal `shared` data (AHTN/PTPL/policies) MUST warn/override when conflicting with stale `tenant_memory`.
- **Compliance Recall Priority:** Prioritize Recall ≥ 95% on specialized inspections (KTCN) and document discrepancies; label LLM-inferred regulatory notes explicitly as *"Cần kiểm tra Thông tư/Nghị định"*.
- **No 50-Line Splitting:** ECUS Excel export outputs a single workbook (Import: 25 columns `A..Y`; Export: 15 columns `A..O`) matching exact ECUS5VNACCS headers and number formats.
- **No Proprietary Decryption:** Never decrypt or forge ECUS5VNACCS encrypted `.xml` files; use Portklar Open XML (unencrypted) + ECUS official Excel templates (`DSH Nhập`/`DSH Xuất`) + Windows UI Automation Helper (Task 11).
- **Privacy in Repo:** Never commit unredacted customer customs documents from `1.zip`; Golden Dataset fixtures MUST be anonymized before committing.

---

## Review Focus

1. **Client-Side Nested Archive Safety & Vietnamese Filenames (`Task 9`):** `.zip` containing nested `.zip` with path-traversal entries (`../../evil`), archive bombs (>50 MB uncompressed or depth >3), or UTF-8 Vietnamese filenames → reject traversal/oversize cleanly with structured error and decode Vietnamese names intact.
2. **Strict Multi-Tenant Isolation on Hybrid Vector + FTS Search (`Task 2` & `Task 7`):** Two tenants indexing identical product descriptions with different HS codes/prices → Tenant B's retrieval and memory listing MUST return zero rows from Tenant A.
3. **Hallucinated or Stale HS8 Override (`Task 4`):** LLM outputs a non-existent HS8 (`99999999`) or `tenant_memory` suggests a superseded HS8 → deterministic TypeScript Rules Engine flags `HS_NOT_FOUND` / `SHARED_POLICY_CONFLICT` and never silently passes invalid codes.
4. **Zero-Value / Zero-Quantity Edge Cases in `1C26TYY` Local-Charge Allocation (`Task 4`):** Sample/FOC line items with `invoiceValue = 0` or `quantity = 0` alongside a `1C26TYY` VAT invoice → proportional allocation falls back cleanly without `NaN`/`Infinity`, emitting `ALLOCATION_FALLBACK_EQUAL`.
5. **Exact ECUS5VNACCS Excel Headers & Portklar Open XML Round-Trip (`Task 5` & `Task 11`):** Import workbook col `Q` uses ECUS's literal header `"Mã biếu thuế TTĐB"` (25 cols `A..Y`), Export uses exact 15 cols `A..O`, Portklar Open XML preserves Vietnamese UTF-8 diacritics, decimals, and warnings across export → import → ECUS Autofill Helper parsing.

---

## File Structure

```text
d:\TAI\Code\logistic\
├── package.json                               # npm workspaces: src/worker, src/frontend
├── .env.example                               # DATABASE_URL (Neon), GEMINI_API_KEY, JWT_SECRET, R2 config
├── src/
│   ├── worker/                                # Cloudflare Workers (Hono) TypeScript Modular Monolith
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   ├── wrangler.toml                      # Cloudflare Worker + R2 binding + vars
│   │   ├── vitest.config.ts
│   │   ├── src/
│   │   │   ├── index.ts                       # Hono app entry, middleware, module route mounting
│   │   │   ├── env.ts                         # Bindings type (DATABASE_URL, GEMINI_API_KEY, JWT_SECRET, R2_BUCKET)
│   │   │   ├── db/
│   │   │   │   ├── schema.sql                 # PostgreSQL + pgvector DDL (identity, shared, tenant_memory, shipments)
│   │   │   │   └── client.ts                  # QueryExecutor interface + Neon serverless adapter
│   │   │   └── modules/
│   │   │       ├── identity/                  # Tenant, Client, User, PBKDF2 hash, jose JWT, auth middleware
│   │   │       ├── masterdata/                # Shared AHTN importer, Policies/Regimes seed, ECUS QDTQ importer, TenantMemory
│   │   │       ├── shipments/                 # Shipment CRUD, R2 document upload, 3-group classifier, status/progress
│   │   │       ├── rules/                     # Deterministic CrossDocumentVerifier, LocalChargeAllocator, TariffAndPolicyValidator
│   │   │       ├── export/                    # EcusExcelExporter (25/15 cols), PortklarXmlSerializer, Approve->Memory loop
│   │   │       └── ai/                        # LLMProvider + GeminiProvider, Multimodal Extractor, HybridRetriever, Tier 1/2 Classifier
│   │   └── tests/                             # Vitest unit & integration tests per module
│   ├── eval-harness/                          # Local/CI Python 4-Tier Evaluation Harness
│   │   ├── pyproject.toml
│   │   ├── portklar_eval/
│   │   │   ├── anonymize.py
│   │   │   ├── metrics.py
│   │   │   └── runner.py
│   │   ├── datasets/golden_v1/
│   │   └── tests/
│   ├── frontend/                              # React 19 + Vite 6 + TypeScript (Cloudflare Pages)
│   │   ├── package.json
│   │   ├── vite.config.ts
│   │   └── src/
│   │       ├── theme/tokens.css
│   │       ├── api/client.ts
│   │       ├── utils/archiveUnpacker.ts       # Safe client-side .zip unpacker (zip-slip/depth/size guard)
│   │       ├── pages/                         # 5 screens matching docs/design/index.html
│   │       └── __tests__/
│   └── ecus-autofill/                         # Task 11: Windows UI Automation Helper for ECUS5VNACCS
│       ├── pyproject.toml
│       ├── portklar_autofill/
│       │   ├── xml_reader.py                  # Parses Portklar Open XML into Header + Excel path
│       │   ├── field_map.py                   # ECUS5VNACCS control automation IDs & tab order
│       │   ├── uia_driver.py                  # Abstract UIADriver + PywinautoDriver + DryRunDriver
│       │   └── cli.py                         # `portklar-autofill --xml draft.xml --excel DSH_Nhap.xlsx [--dry-run]`
│       └── tests/
└── scripts/
    └── smoke_e2e.mjs                          # E2E smoke test against local Worker
```

---

### Task 1: Workspace Bootstrap, Neon Postgres Schema & Identity/Tenancy Module

**Files:**
- Create: `package.json`, `.env.example`
- Create: `src/worker/package.json`, `src/worker/tsconfig.json`, `src/worker/wrangler.toml`, `src/worker/vitest.config.ts`
- Create: `src/worker/src/env.ts`, `src/worker/src/db/schema.sql`, `src/worker/src/db/client.ts`
- Create: `src/worker/src/modules/identity/crypto.ts`, `jwt.ts`, `middleware.ts`, `routes.ts`
- Create: `src/worker/src/index.ts`
- Test: `src/worker/tests/identity.test.ts`

**Interfaces:**
- Consumes: Web Crypto API (`crypto.subtle`), `hono`, `jose`, `@neondatabase/serverless`, `zod`.
- Produces:
  - `QueryExecutor`: `{ query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]> }`
  - `TenantContext`: `{ tenantId: string; userId: string; email: string; role: 'Admin' | 'Declarant' | 'Reviewer' }`
  - `createApp(deps: AppDeps): Hono` (accepts injectable `QueryExecutor`, `R2Storage`, `LLMProvider` so all tests run fast without network)
  - Routes: `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/clients`, `GET /api/clients`
  - SQL DDL in `schema.sql` with `CREATE EXTENSION IF NOT EXISTS vector;` and schemas `identity`, `shared`, `tenant_memory`, `shipments`.

- [ ] **Step 1: Create root `package.json` workspaces, `.env.example`, and `src/worker/` config (`package.json`, `tsconfig.json`, `wrangler.toml`, `vitest.config.ts`) and run `npm install`**

- [ ] **Step 2: Write the failing test in `src/worker/tests/identity.test.ts`**

```ts
it("isolates GET /api/clients strictly by authenticated tenantId", async () => {
  // Register Tenant A + Tenant B, POST /api/clients for each
  // GET /api/clients with Tenant A Bearer token -> expect 1 client matching Tenant A only
});

it("returns 401 when Authorization header is missing or invalid", async () => {
  // GET /api/clients without header -> expect status 401
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm --workspace src/worker test -- --run tests/identity.test.ts`
Expected: FAIL (modules not created yet).

- [ ] **Step 4: Implement `schema.sql`, `client.ts`, `crypto.ts` (PBKDF2 via `crypto.subtle`), `jwt.ts` (`jose`), `middleware.ts`, `routes.ts`, and `index.ts`**

- [ ] **Step 5: Run tests to verify they pass**

Run: `npm --workspace src/worker test -- --run tests/identity.test.ts`
Expected: PASS (2 passed, 0 failed).

- [ ] **Step 6: Commit**

```bash
git add package.json .env.example src/worker/
git commit -m "feat(identity): bootstrap Cloudflare Worker monorepo, Neon schema, and multi-tenant auth"
```

---

### Task 2: MasterData & Knowledge Module (Shared AHTN Tariff, Policies & `tenant_memory`)

**Files:**
- Create: `src/worker/src/modules/masterdata/types.ts`
- Create: `src/worker/src/modules/masterdata/tariffImporter.ts`
- Create: `src/worker/src/modules/masterdata/ecusQdtqImporter.ts`
- Create: `src/worker/src/modules/masterdata/seedPolicies.ts`
- Create: `src/worker/src/modules/masterdata/routes.ts`
- Modify: `src/worker/src/index.ts` (mount `/api/masterdata`)
- Test: `src/worker/tests/masterdata.test.ts`

**Interfaces:**
- Consumes: `QueryExecutor`, `TenantContext` (Task 1), `exceljs`.
- Produces:
  - `normalizeHs8(raw: string): string | null` (strips dots/spaces, validates `^\d{8}$`)
  - `importTariffExcel(db: QueryExecutor, buffer: ArrayBuffer, versionYear: number): Promise<{ imported: number; skipped: number }>`
  - `importEcusQdtqExcel(db: QueryExecutor, buffer: ArrayBuffer, tenantId: string, clientId?: string): Promise<{ imported: number; direction: 'IMPORT' | 'EXPORT'; declarationNo: string }>` (parses 2-sheet `TKN`+`HANG` or `TKX`+`HANG`)
  - `MVP_REGIMES` (`A11`, `A12`, `B11`) and `MVP_COMPLIANCE_RULES` (LED/electrical, analytical instruments, used machinery QĐ 18/2019, labeling NĐ 43/2017)
  - Routes: `POST /api/masterdata/tariff/import`, `GET /api/masterdata/tariff/:hs8`, `POST /api/masterdata/memory/import-ecus`, `GET /api/masterdata/memory`

- [ ] **Step 1: Write the failing tests in `src/worker/tests/masterdata.test.ts`**

Include Review Focus #2 (cross-tenant isolation) and ECUS QDTQ 2-sheet parsing:

```ts
it("parses ECUS ToKhaiHQ7N_QDTQ (TKN + HANG) into tenant_memory scoped to tenantId", async () => {
  // Build in-memory ExcelJS workbook with TKN (MaLoaiHinh="A11") + HANG (MaHS="9405.11.91")
  // Assert imported === 2, direction === "IMPORT", hs8 === "94051191"
});

it("never leaks tenant_memory rows across tenants on GET /api/masterdata/memory", async () => {
  // Seed Tenant A (HS 94051191) and Tenant B (HS 94051199) for identical product
  // Query as Tenant B -> assert only HS 94051199 returned
});

it("normalizes dotted HS codes during tariff Excel import", async () => {
  // Import tariff row "9405.11.91", MFN 10% -> stored as "94051191", mfnRate 0.10
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --workspace src/worker test -- --run tests/masterdata.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `types.ts`, `tariffImporter.ts`, `ecusQdtqImporter.ts`, `seedPolicies.ts`, `routes.ts`, and mount in `src/worker/src/index.ts`**

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm --workspace src/worker test -- --run tests/masterdata.test.ts`
Expected: PASS (3 passed, 0 failed).

- [ ] **Step 5: Commit**

```bash
git add src/worker/src/modules/masterdata/ src/worker/src/index.ts src/worker/tests/masterdata.test.ts
git commit -m "feat(masterdata): add shared AHTN importer, MVP policies, and tenant_memory ECUS QDTQ importer"
```

---

### Task 3: Shipment & Document Management Module + R2 Storage + 3-Group Classifier

**Files:**
- Create: `src/worker/src/modules/shipments/storage.ts` (`ObjectStorage` interface + `R2ObjectStorage` + `InMemoryObjectStorage`)
- Create: `src/worker/src/modules/shipments/docClassifier.ts`
- Create: `src/worker/src/modules/shipments/types.ts`
- Create: `src/worker/src/modules/shipments/routes.ts`
- Modify: `src/worker/src/index.ts` (mount `/api/shipments`)
- Test: `src/worker/tests/shipments.test.ts`

**Interfaces:**
- Consumes: `QueryExecutor`, `TenantContext` (Task 1).
- Produces:
  - `ObjectStorage`: `{ put(key: string, data: ArrayBuffer, contentType: string): Promise<void>; get(key: string): Promise<ArrayBuffer | null> }`
  - `classifyDocument(fileName: string): { docGroup: 'CARGO_DOC' | 'LOCAL_CHARGE_VAT' | 'POST_CLEARANCE_NOISE'; docType: string }` (detects `1C26TYY_*` / `1C2*` VAT invoices, `MV.pdf` / `ToKhaiHQ7*_QDTQ_*` post-clearance noise, and `Invoice`/`PackingList`/`BillOfLading`/`CO`/`ArrivalNotice`)
  - Routes: `POST /api/shipments`, `POST /api/shipments/:id/documents`, `GET /api/shipments`, `GET /api/shipments/:id`, `GET /api/shipments/:id/status`, `PATCH /api/shipments/:id/lines/:lineId`

- [ ] **Step 1: Write the failing tests in `src/worker/tests/shipments.test.ts`**

```ts
it("classifies 1C26TYY VAT invoice, post-clearance noise, and cargo docs into 3 groups", () => {
  // "1C26TYY_00123.pdf" -> LOCAL_CHARGE_VAT
  // "ToKhaiHQ7N_QDTQ_308.xlsx", "MV.pdf" -> POST_CLEARANCE_NOISE
  // "INV-2026.pdf", "CO_FormE.pdf" -> CARGO_DOC
});

it("stores uploaded documents in ObjectStorage and blocks cross-tenant GET /api/shipments/:id with 404", async () => {
  // Tenant A creates shipment + uploads 2 files; Tenant B requests GET /api/shipments/:id -> 404
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --workspace src/worker test -- --run tests/shipments.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `storage.ts`, `docClassifier.ts`, `types.ts`, `routes.ts`, and mount in `src/worker/src/index.ts`**

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm --workspace src/worker test -- --run tests/shipments.test.ts`
Expected: PASS (2 passed, 0 failed).

- [ ] **Step 5: Commit**

```bash
git add src/worker/src/modules/shipments/ src/worker/src/index.ts src/worker/tests/shipments.test.ts
git commit -m "feat(shipments): add shipment CRUD, R2 storage adapter, and 3-group document classifier"
```

---

### Task 4: Deterministic Rules & Compliance Engine (TypeScript)

**Files:**
- Create: `src/worker/src/modules/rules/types.ts`
- Create: `src/worker/src/modules/rules/crossDocumentVerifier.ts`
- Create: `src/worker/src/modules/rules/localChargeAllocator.ts`
- Create: `src/worker/src/modules/rules/tariffPolicyValidator.ts`
- Create: `src/worker/src/modules/rules/index.ts`
- Test: `src/worker/tests/rules.test.ts`

**Interfaces:**
- Consumes: `QueryExecutor` (Task 1), `MVP_COMPLIANCE_RULES` (Task 2).
- Produces:
  - `verifyCrossDocuments(header: ExtractedHeader, lines: ExtractedLine[]): RuleWarning[]`
  - `allocateLocalCharges(lines: Array<{ lineNo: number; invoiceValue: number; quantity: number }>, totalLocalChargeVnd: number, exchangeRate: number): AllocationOutput`
  - `validateTariffAndPolicies(db: QueryExecutor, lines: ProposedLine[]): Promise<ValidationOutput>`
  - `evaluateShipmentRules(db: QueryExecutor, input: RulesEvaluationInput): Promise<RulesEvaluationResult>`

- [ ] **Step 1: Write the failing tests in `src/worker/tests/rules.test.ts`**

Include Review Focus #3 (hallucinated HS8 + stale `tenant_memory` override) and Review Focus #4 (zero invoice value / zero quantity local-charge allocation):

```ts
it("flags WEIGHT_NET_GT_GROSS and INVOICE_TOTAL_MISMATCH on discrepant header/lines", () => {
  // netWeight=120 > grossWeight=100; headerTotal=1000 vs sum(lines)=950
});

it("allocates 1C26TYY fees proportionally and falls back cleanly on zero-value FOC lines without NaN", () => {
  // Case A: [100, 300], fee=40 -> [10, 30]
  // Case B: [0, 0], qty=[2, 2], fee=40 -> [20, 20] + warning "ALLOCATION_FALLBACK_EQUAL"
  // Case C: [0, 0], qty=[0, 0], fee=40 -> [20, 20] + warning "ALLOCATION_FALLBACK_EQUAL", no NaN/Infinity
});

it("rejects hallucinated HS8 (HS_NOT_FOUND), flags SHARED_POLICY_CONFLICT, and attaches KTCN LED rule", async () => {
  // Line 1: HS "99999999" -> HS_NOT_FOUND (severity "ERROR")
  // Line 2: HS "94051191" from tenant_memory with outdated rate -> KTCN_LED_REQUIRED + SHARED_POLICY_CONFLICT
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --workspace src/worker test -- --run tests/rules.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `types.ts`, `crossDocumentVerifier.ts`, `localChargeAllocator.ts`, `tariffPolicyValidator.ts`, and `index.ts`**

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm --workspace src/worker test -- --run tests/rules.test.ts`
Expected: PASS (3 passed, 0 failed).

- [ ] **Step 5: Commit**

```bash
git add src/worker/src/modules/rules/ src/worker/tests/rules.test.ts
git commit -m "feat(rules): add deterministic cross-doc verifier, 1C26TYY allocator, and HS/policy validator"
```

---

### Task 5: Export & Integration Module (ECUS Excel 25/15-col + Portklar Open XML + HITL Memory Feedback)

**Files:**
- Create: `src/worker/src/modules/export/ecusExcelExporter.ts`
- Create: `src/worker/src/modules/export/portklarXml.ts`
- Create: `src/worker/src/modules/export/approvalService.ts`
- Create: `src/worker/src/modules/export/routes.ts`
- Modify: `src/worker/src/index.ts` (mount export/approval routes)
- Test: `src/worker/tests/export.test.ts`

**Interfaces:**
- Consumes: `QueryExecutor`, `TenantContext` (Task 1), `ShipmentRecord` (Task 3).
- Produces:
  - `exportEcusImportXlsx(shipment: FullShipment): Promise<Uint8Array>` (exact 25 cols `A..Y`, single sheet, no 50-line splitting)
  - `exportEcusExportXlsx(shipment: FullShipment): Promise<Uint8Array>` (exact 15 cols `A..O`, single sheet)
  - `serializePortklarXml(shipment: FullShipment): string` (`<PortklarDeclaration version="1.0">` UTF-8 unencrypted with `<Header>`, `<LocalCharges>`, `<Lines>`, `<Warnings>`)
  - `parsePortklarXml(xml: string): PortklarDeclarationDto`
  - `approveShipmentAndLearn(db: QueryExecutor, tenantId: string, shipmentId: string): Promise<{ learnedCount: number }>`
  - Routes: `POST /api/shipments/:id/approve`, `GET /api/shipments/:id/export/ecus-excel`, `GET /api/shipments/:id/export/portklar-xml`, `POST /api/shipments/import/portklar-xml`

- [ ] **Step 1: Write the failing tests in `src/worker/tests/export.test.ts`**

Include Review Focus #5 (exact 25/15 ECUS headers including col Q `"Mã biếu thuế TTĐB"`, 69-line non-split, and Portklar Open XML UTF-8 round-trip):

```ts
it("exports 69-line Import workbook in 1 sheet with exact 25 ECUS headers A..Y", async () => {
  // Assert A1..Y1 verbatim (Q1 === "Mã biếu thuế TTĐB") and rowCount === 70
});

it("exports Export workbook with exact 15 ECUS headers A..O", async () => {
  // Assert A1..O1 verbatim
});

it("round-trips Portklar Open XML preserving Vietnamese diacritics, decimals, and warnings", () => {
  // "Đèn LED chiếu sáng âm trần 220V", taxableValue=1234567.89, 2 warnings -> serialize -> parse -> deep equal
});

it("upserts approved lines into tenant_memory scoped to tenantId on approve", async () => {
  // Call approveShipmentAndLearn -> assert rows inserted with tenant_id and status='Approved'
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --workspace src/worker test -- --run tests/export.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `ecusExcelExporter.ts`, `portklarXml.ts`, `approvalService.ts`, `routes.ts`, and wire into `src/worker/src/index.ts`**

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm --workspace src/worker test -- --run tests/export.test.ts`
Expected: PASS (4 passed, 0 failed).

- [ ] **Step 5: Commit**

```bash
git add src/worker/src/modules/export/ src/worker/src/index.ts src/worker/tests/export.test.ts
git commit -m "feat(export): add ECUS 25/15-col Excel exporter, Portklar Open XML, and HITL memory feedback"
```

---

### Task 6: AI Provider Layer & Multimodal Document Extraction (Gemini 2.5 Flash/Pro)

**Files:**
- Create: `src/worker/src/modules/ai/providers/types.ts`
- Create: `src/worker/src/modules/ai/providers/geminiProvider.ts`
- Create: `src/worker/src/modules/ai/extractor.ts`
- Test: `src/worker/tests/aiExtractor.test.ts`

**Interfaces:**
- Consumes: `ObjectStorage` (Task 3), `ExtractedHeader` / `ExtractedLine` (Task 4).
- Produces:
  - `LLMProvider`: `{ generateJson<T>(req: GenerateJsonRequest): Promise<T>; embed(texts: string[]): Promise<number[][]> }`
  - `GeminiProvider(apiKey: string)` implementing `LLMProvider` using Gemini REST API (`gemini-2.5-flash` default, `gemini-2.5-pro` for Tier 2, `gemini-embedding-001` for vectors, native inline base64 PDF support — 100% Cloudflare Workers compatible via `fetch`).
  - `extractShipmentDocuments(docs: StoredDocInput[], storage: ObjectStorage, llm: LLMProvider): Promise<ExtractedShipment>` (skips `POST_CLEARANCE_NOISE`, parses Excel deterministically via `exceljs`, sends PDFs/images to `llm.generateJson`, extracts `1C26TYY` local-charge VND fees, attaches `provenance: { file, pageOrSheet, row }`).

- [ ] **Step 1: Write the failing tests in `src/worker/tests/aiExtractor.test.ts`**

```ts
it("skips POST_CLEARANCE_NOISE, parses Invoice PDF via mock LLMProvider, and extracts 1C26TYY local charge", async () => {
  // Feed 3 docs: INV.pdf (CARGO_DOC), 1C26TYY_01.pdf (LOCAL_CHARGE_VAT), MV.pdf (POST_CLEARANCE_NOISE)
  // Assert MV.pdf is skipped, lines extracted with provenance.file === "INV.pdf", localCharges total > 0
});

it("GeminiProvider formats multimodal PDF inlineData and responseMimeType application/json", async () => {
  // Mock global fetch -> verify URL, inlineData base64 part, and JSON response parsing
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --workspace src/worker test -- --run tests/aiExtractor.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `providers/types.ts`, `providers/geminiProvider.ts`, and `extractor.ts`**

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm --workspace src/worker test -- --run tests/aiExtractor.test.ts`
Expected: PASS (2 passed, 0 failed).

- [ ] **Step 5: Commit**

```bash
git add src/worker/src/modules/ai/ src/worker/tests/aiExtractor.test.ts
git commit -m "feat(ai): add Gemini 2.5 Flash/Pro provider and multimodal shipment extractor"
```

---

### Task 7: Hybrid `pgvector`+FTS Retriever, 2-Tier Classifier & Analyze Orchestrator

**Files:**
- Create: `src/worker/src/modules/ai/retriever.ts`
- Create: `src/worker/src/modules/ai/classifier.ts`
- Create: `src/worker/src/modules/ai/orchestrator.ts`
- Modify: `src/worker/src/modules/shipments/routes.ts` (wire `POST /api/shipments/:id/analyze` to `analyzeShipment` + `ctx.waitUntil` or sync await)
- Test: `src/worker/tests/aiClassify.test.ts`

**Interfaces:**
- Consumes: `QueryExecutor` (Task 1), `ObjectStorage` (Task 3), `evaluateShipmentRules` (Task 4), `LLMProvider` & `extractShipmentDocuments` (Task 6).
- Produces:
  - `hybridRetrieve(db: QueryExecutor, tenantId: string, queryText: string, queryVec: number[], topK?: number): Promise<RetrievalBundle>` (SQL MUST bind `WHERE tenant_id = $1` on `tenant_memory.entries`; merges vector + FTS via RRF).
  - `classifyLineItem(line: ExtractedLine, retrieval: RetrievalBundle, llm: LLMProvider, threshold?: number): Promise<LineAdvisory>` (Tier 1 uses `gemini-2.5-flash`; if `confidence < 0.78`, escalates to Tier 2 Deep Search with `gemini-2.5-pro` doing P/N + manufacturer spec inference & GRI hierarchy walk, tagging unverified regulatory notes with *"Cần kiểm tra Thông tư/Nghị định"*).
  - `analyzeShipment(deps, tenantId, shipmentId): Promise<AnalyzeSummary>` (runs Extract → Hybrid Retrieve → Tier 1/2 Classify → `evaluateShipmentRules` → persists `ReviewRequired` lines & warnings).

- [ ] **Step 1: Write the failing tests in `src/worker/tests/aiClassify.test.ts`**

Include Review Focus #2 (hard `tenant_id` SQL filter) and Tier 2 escalation test:

```ts
it("hybridRetrieve always binds tenant_id = $1 on tenant_memory queries", async () => {
  // Spy on QueryExecutor.query -> assert SQL contains "tenant_id = $1" and params[0] === TENANT_B
});

it("stays on Tier 1 (gemini-2.5-flash) when confidence >= 0.78 and escalates to Tier 2 (gemini-2.5-pro) when < 0.78", async () => {
  // High conf (0.91) -> 1 LLM call (flash), tierUsed === "TIER_1_FAST"
  // Low conf (0.55) with partNumber="G1311-60004" -> 2nd call uses model "gemini-2.5-pro", tierUsed === "TIER_2_DEEP"
});

it("analyzeShipment persists validated lines, allocated local charges, and transitions status to ReviewRequired", async () => {
  // End-to-end orchestrator test with mocked LLM + in-memory DB -> status === "ReviewRequired"
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm --workspace src/worker test -- --run tests/aiClassify.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `retriever.ts`, `classifier.ts`, `orchestrator.ts`, and wire `POST /api/shipments/:id/analyze`**

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm --workspace src/worker test -- --run tests/aiClassify.test.ts`
Expected: PASS (3 passed, 0 failed).

- [ ] **Step 5: Commit**

```bash
git add src/worker/src/modules/ai/ src/worker/src/modules/shipments/routes.ts src/worker/tests/aiClassify.test.ts
git commit -m "feat(ai): add hybrid pgvector+FTS retriever, Tier 1/2 classifier, and analyze orchestrator"
```

---

### Task 8: Python 4-Tier Evaluation Harness & Anonymized Seed Golden Dataset v1

**Files:**
- Create: `src/eval-harness/pyproject.toml`
- Create: `src/eval-harness/portklar_eval/__init__.py`
- Create: `src/eval-harness/portklar_eval/anonymize.py`
- Create: `src/eval-harness/portklar_eval/metrics.py`
- Create: `src/eval-harness/portklar_eval/runner.py`
- Create: `src/eval-harness/datasets/golden_v1/manifest.json` (anonymized schema & synthetic/redacted seed fixtures — zero customer PII)
- Test: `src/eval-harness/tests/test_eval_metrics.py`

**Interfaces:**
- Consumes: Worker HTTP API (`/api/shipments/:id/analyze`) or local JSON predictions.
- Produces:
  - `anonymize_text(text: str, mapping: dict[str, str]) -> str` (replaces real MSTs, company names, invoice numbers with deterministic placeholders `COMPANY_01`, `MST_01`, `INV_01`)
  - `score_tier1_extraction(pred, gold) -> Tier1Score`
  - `score_tier2_hs_hierarchy(pred_top3: list[str], gold_hs8: str) -> Tier2Score` (`hs2`, `hs4`, `hs6`, `hs8`, `recall_at_3`)
  - `score_tier3_regime_and_compliance(pred_regime, gold_regime, pred_flags, gold_flags) -> Tier3Score` (`passed_gate = recall >= 0.95`)
  - `score_tier4_description(pred_desc_vi, gold_desc_vi, judge_fn) -> Tier4Score` (1–5 VNACCS rubric)
  - CLI: `python -m portklar_eval.runner --dataset datasets/golden_v1 --predictions preds.json --out report.json`

- [ ] **Step 1: Create `pyproject.toml` and write failing tests in `src/eval-harness/tests/test_eval_metrics.py`**

```python
def test_tier2_hs_hierarchy_scores_partial_prefix_and_recall_at_3():
    # pred_top3=["94051199", "94051191", "94054290"], gold="94051191"
    # Assert hs2==1, hs4==1, hs6==1, hs8==0, recall_at_3==1

def test_tier3_compliance_fails_gate_when_recall_below_95_percent():
    # 20 gold flags, 18 predicted -> recall == 0.90 -> passed_gate is False

def test_anonymize_redacts_tax_codes_and_company_names():
    # Verify 10-digit MST and company names are replaced with deterministic placeholders
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pytest src/eval-harness/tests/test_eval_metrics.py -v`
Expected: FAIL.

- [ ] **Step 3: Implement `anonymize.py`, `metrics.py`, `runner.py`, and anonymized `datasets/golden_v1/manifest.json`**

- [ ] **Step 4: Run tests to verify they pass**

Run: `pytest src/eval-harness/tests/test_eval_metrics.py -v`
Expected: PASS (3 passed, 0 failed).

- [ ] **Step 5: Commit**

```bash
git add src/eval-harness/
git commit -m "feat(eval): add 4-tier Python evaluation harness and anonymized Golden Dataset v1"
```

---

### Task 9: TypeScript Web Frontend — 5-Screen Portklar Workbench & Safe Archive Unpacker

**Files:**
- Create: `src/frontend/package.json`, `vite.config.ts`, `tsconfig.json`, `index.html`
- Create: `src/frontend/src/theme/tokens.css` (Maritime Manifest & Tariff Ledger tokens matching `docs/design/index.html`: `#F7F8FA`, `#0F2942`, `#0D7A6F`, `#B45309`, `#B91C1C`, `Be Vietnam Pro` + `JetBrains Mono`)
- Create: `src/frontend/src/utils/archiveUnpacker.ts` (client-side recursive `.zip` unpacker via `fflate` with zip-slip check, max depth 3, max 50MB guard, UTF-8 Vietnamese filename preservation)
- Create: `src/frontend/src/api/client.ts`
- Create: `src/frontend/src/App.tsx`
- Create: `src/frontend/src/pages/ReviewWorkspacePage.tsx`, `ShipmentsListPage.tsx`, `UploadShipmentPage.tsx`, `KnowledgeMemoryPage.tsx`, `EvalDashboardPage.tsx`
- Test: `src/frontend/src/__tests__/archiveUnpacker.test.ts`, `src/frontend/src/__tests__/ReviewWorkspace.test.tsx`

**Interfaces:**
- Consumes: Worker REST API (`/api/auth/*`, `/api/clients`, `/api/shipments/*`, `/api/masterdata/*`) from Tasks 1–7.
- Produces:
  - `unpackArchiveSafe(fileBytes: Uint8Array, fileName: string, opts?: { maxDepth?: number; maxTotalBytes?: number }): Promise<UnpackedFile[]>`
  - Static Cloudflare Pages SPA (`src/frontend/dist`).

- [ ] **Step 1: Scaffold Vite + React 19 + TypeScript + Vitest + React Testing Library in `src/frontend/` and install deps**

- [ ] **Step 2: Write the failing tests in `archiveUnpacker.test.ts` (Review Focus #1) and `ReviewWorkspace.test.tsx`**

```ts
// archiveUnpacker.test.ts
it("rejects zip-slip path traversal entries and enforces maxTotalBytes", async () => {
  // Zip with "../../evil.txt" -> throws ArchiveSecurityError("PATH_TRAVERSAL")
});

it("extracts nested zip preserving Vietnamese UTF-8 filenames", async () => {
  // Nested zip containing "Hóa đơn_Đèn LED.pdf" -> extracted with intact name
});

// ReviewWorkspace.test.tsx
it("renders discrepancy banner, switches Top-3 HS, and triggers ECUS Excel + Portklar XML export", async () => {
  // Render ReviewWorkspacePage -> click 2nd HS candidate -> PATCH called; click export buttons -> export URLs called
});
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `npm --workspace src/frontend test -- --run`
Expected: FAIL.

- [ ] **Step 4: Implement `tokens.css`, `archiveUnpacker.ts`, `client.ts`, `App.tsx`, and all 5 screens faithfully matching `docs/design/index.html`**

- [ ] **Step 5: Run tests and production Vite build**

Run: `npm --workspace src/frontend test -- --run && npm --workspace src/frontend run build`
Expected: Vitest PASS and `dist/` built cleanly with 0 TypeScript errors.

- [ ] **Step 6: Commit**

```bash
git add src/frontend/
git commit -m "feat(frontend): implement 5-screen Portklar workbench and safe client-side archive unpacker"
```

---

### Task 10: Cloudflare Free-Tier Deployment Config, Docs & E2E Smoke Script

**Files:**
- Modify: `src/worker/wrangler.toml` (production R2 + env template, compatibility flags)
- Create: `docs/deploy/cloudflare-neon-free-guide.md` (step-by-step $0 deploy: Neon DB setup + `schema.sql` push, Cloudflare R2 bucket, `wrangler secret put`, `wrangler deploy`, Cloudflare Pages deploy)
- Create: `scripts/smoke_e2e.mjs` (runs against Worker app in-process or live URL: register → import tariff → create shipment → upload mock docs → analyze → approve → download ECUS Excel & Portklar Open XML → assert valid headers & XML round-trip)
- Modify: `README.md` (add quickstart & $0 Cloudflare+Neon architecture overview)

**Interfaces:**
- Consumes: `src/worker` (Tasks 1–7), `src/frontend` (Task 9).
- Produces: Verified E2E smoke script and 1-command deploy documentation.

- [ ] **Step 1: Write `scripts/smoke_e2e.mjs` and `docs/deploy/cloudflare-neon-free-guide.md`, and update `wrangler.toml` & `README.md`**

- [ ] **Step 2: Run full test suites across all packages + E2E smoke check**

Run:
- `npm --workspace src/worker test -- --run`
- `npm --workspace src/frontend test -- --run && npm --workspace src/frontend run build`
- `pytest src/eval-harness/tests -v`
- `node scripts/smoke_e2e.mjs`
Expected: All unit/integration tests PASS and `smoke_e2e.mjs` exits 0 (`E2E OK`).

- [ ] **Step 3: Commit**

```bash
git add src/worker/wrangler.toml docs/deploy/ scripts/smoke_e2e.mjs README.md
git commit -m "chore(deploy): add Cloudflare+Neon free deploy guide and E2E smoke check"
```

---

### Task 11: Portklar ECUS Autofill Helper (Windows UI Automation)

**Files:**
- Create: `src/ecus-autofill/pyproject.toml`
- Create: `src/ecus-autofill/portklar_autofill/__init__.py`
- Create: `src/ecus-autofill/portklar_autofill/xml_reader.py`
- Create: `src/ecus-autofill/portklar_autofill/field_map.py`
- Create: `src/ecus-autofill/portklar_autofill/uia_driver.py`
- Create: `src/ecus-autofill/portklar_autofill/cli.py`
- Test: `src/ecus-autofill/tests/test_autofill.py`

**Interfaces:**
- Consumes: Portklar Open XML (`<PortklarDeclaration version="1.0">`) produced by Task 5 and ECUS Excel (`DSH Nhập.xlsx` / `DSH Xuất.xlsx`).
- Produces:
  - `read_portklar_xml(xml_path: Path) -> AutofillPayload` (parses Header fields: `direction`, `regime_code`, `customs_office`, `bill_of_lading_no`, `invoice_no`, `invoice_date`, `incoterms`, `currency`, `total_packages`, `gross_weight`, `net_weight`, `local_charge_vnd`, plus line count)
  - `UIADriver` Protocol (`connect_ecus_window(title_regex: str)`, `set_field(control_id: str, value: str)`, `trigger_excel_import_f6(excel_path: Path)`) with `PywinautoDriver` (Windows live) and `DryRunDriver` (cross-platform test/preview)
  - `run_autofill(xml_path: Path, excel_path: Path | None, driver: UIADriver) -> AutofillReport`
  - CLI: `python -m portklar_autofill.cli --xml draft.xml --excel DSH_Nhap.xlsx --dry-run`

- [ ] **Step 1: Create `src/ecus-autofill/pyproject.toml` and write failing tests in `src/ecus-autofill/tests/test_autofill.py`**

Include Review Focus #5 (Portklar Open XML with Vietnamese diacritics consumed cleanly by Autofill Helper):

```python
def test_read_portklar_xml_extracts_header_and_vietnamese_fields(tmp_path):
    # Write valid <PortklarDeclaration version="1.0"> XML with regime "A11", invoice "INV-2026", Vietnamese shipper
    # Assert payload.regime_code == "A11" and payload.invoice_no == "INV-2026"

def test_run_autofill_fills_all_header_fields_and_triggers_f6_excel_import(tmp_path):
    # Use DryRunDriver -> assert connect_ecus_window called, mapped fields set in order, trigger_excel_import_f6 called with excel_path
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pytest src/ecus-autofill/tests/test_autofill.py -v`
Expected: FAIL.

- [ ] **Step 3: Implement `xml_reader.py`, `field_map.py`, `uia_driver.py`, and `cli.py`**

- [ ] **Step 4: Run tests to verify they pass**

Run: `pytest src/ecus-autofill/tests/test_autofill.py -v`
Expected: PASS (2 passed, 0 failed).

- [ ] **Step 5: Commit**

```bash
git add src/ecus-autofill/
git commit -m "feat(ecus-autofill): add Windows UI Automation helper reading Portklar Open XML + F6 Excel import"
```
