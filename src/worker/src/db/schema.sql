-- Portklar MVP Schema (Neon PostgreSQL 16 + pgvector)
-- Tenancy Hierarchy: Tenant (Đại lý) -> Client (Doanh nghiệp ủy thác)
-- Every transactional table and tenant_memory query MUST hard-filter by tenant_id.

CREATE EXTENSION IF NOT EXISTS vector;

CREATE SCHEMA IF NOT EXISTS identity;
CREATE SCHEMA IF NOT EXISTS shared;
CREATE SCHEMA IF NOT EXISTS tenant_memory;
CREATE SCHEMA IF NOT EXISTS shipments;

-- ============================================================================
-- 1. Identity & Multi-Tenancy
-- ============================================================================

CREATE TABLE IF NOT EXISTS identity.tenants (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  tax_code    TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS identity.clients (
  id            TEXT PRIMARY KEY,
  tenant_id     TEXT NOT NULL REFERENCES identity.tenants(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  tax_code      TEXT NOT NULL,
  address       TEXT,
  contact_email TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, tax_code)
);

CREATE INDEX IF NOT EXISTS idx_identity_clients_tenant_id
  ON identity.clients (tenant_id);

CREATE TABLE IF NOT EXISTS identity.users (
  id            TEXT PRIMARY KEY,
  tenant_id     TEXT NOT NULL REFERENCES identity.tenants(id) ON DELETE CASCADE,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  full_name     TEXT,
  role          TEXT NOT NULL CHECK (role IN ('Admin', 'Declarant', 'Reviewer')) DEFAULT 'Declarant',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_identity_users_tenant_id
  ON identity.users (tenant_id);

-- ============================================================================
-- 2. Shared Legal MasterData (AHTN Tariff, Regimes, Compliance Rules)
-- ============================================================================

CREATE TABLE IF NOT EXISTS shared.tariff_items (
  hs8             TEXT PRIMARY KEY CHECK (hs8 ~ '^\d{8}$'),
  description_vi  TEXT NOT NULL,
  description_en  TEXT,
  unit            TEXT,
  mfn_rate        NUMERIC(8, 4),
  vat_rate        NUMERIC(8, 4),
  fta_rates       JSONB NOT NULL DEFAULT '{}'::jsonb,
  version_year    INTEGER NOT NULL,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS shared.regime_codes (
  code            TEXT PRIMARY KEY,
  direction       TEXT NOT NULL CHECK (direction IN ('IMPORT', 'EXPORT')),
  name_vi         TEXT NOT NULL,
  description_vi  TEXT,
  is_mvp_enabled  BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS shared.compliance_rules (
  id              TEXT PRIMARY KEY,
  hs_prefix       TEXT NOT NULL,
  rule_type       TEXT NOT NULL,
  authority       TEXT,
  legal_basis     TEXT NOT NULL,
  title_vi        TEXT NOT NULL,
  requirement_vi  TEXT NOT NULL,
  severity        TEXT NOT NULL CHECK (severity IN ('INFO', 'WARNING', 'BLOCKER')) DEFAULT 'WARNING',
  keywords        JSONB NOT NULL DEFAULT '[]'::jsonb,
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shared_compliance_rules_hs_prefix
  ON shared.compliance_rules (hs_prefix);

CREATE TABLE IF NOT EXISTS shared.system_settings (
  key             TEXT PRIMARY KEY,
  value           TEXT NOT NULL,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 3. Tenant Memory (Scoped RAG Knowledge with pgvector 768-dim embeddings)
-- ============================================================================

CREATE TABLE IF NOT EXISTS tenant_memory.entries (
  id                  TEXT PRIMARY KEY,
  tenant_id           TEXT NOT NULL REFERENCES identity.tenants(id) ON DELETE CASCADE,
  client_id           TEXT REFERENCES identity.clients(id) ON DELETE SET NULL,
  source_type         TEXT NOT NULL CHECK (source_type IN ('ECUS_QDTQ', 'APPROVED_DRAFT', 'MANUAL')),
  declaration_no      TEXT,
  direction           TEXT CHECK (direction IN ('IMPORT', 'EXPORT')),
  regime_code         TEXT,
  product_description TEXT NOT NULL,
  normalized_text     TEXT,
  hs8                 TEXT NOT NULL CHECK (hs8 ~ '^\d{8}$'),
  origin_country      TEXT,
  unit                TEXT,
  unit_price          NUMERIC(18, 4),
  currency            TEXT,
  metadata            JSONB NOT NULL DEFAULT '{}'::jsonb,
  embedding           vector(768),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tenant_memory_entries_tenant_id
  ON tenant_memory.entries (tenant_id);

CREATE INDEX IF NOT EXISTS idx_tenant_memory_entries_tenant_hs8
  ON tenant_memory.entries (tenant_id, hs8);

CREATE INDEX IF NOT EXISTS idx_tenant_memory_entries_fts
  ON tenant_memory.entries USING gin (to_tsvector('simple', coalesce(product_description, '') || ' ' || coalesce(normalized_text, '')));

-- ============================================================================
-- 4. Shipments, Documents, Line Items & Warnings
-- ============================================================================

CREATE TABLE IF NOT EXISTS shipments.shipments (
  id                  TEXT PRIMARY KEY,
  tenant_id           TEXT NOT NULL REFERENCES identity.tenants(id) ON DELETE CASCADE,
  client_id           TEXT NOT NULL REFERENCES identity.clients(id) ON DELETE RESTRICT,
  reference_no        TEXT NOT NULL,
  direction           TEXT NOT NULL CHECK (direction IN ('IMPORT', 'EXPORT')),
  regime_code         TEXT NOT NULL CHECK (regime_code IN ('A11', 'A12', 'B11')),
  status              TEXT NOT NULL CHECK (status IN ('DRAFT', 'UPLOADED', 'PROCESSING', 'READY_FOR_REVIEW', 'APPROVED', 'EXPORTED')) DEFAULT 'DRAFT',
  incoterms           TEXT,
  currency            TEXT DEFAULT 'USD',
  exchange_rate       NUMERIC(18, 4),
  header_data         JSONB NOT NULL DEFAULT '{}'::jsonb,
  progress_pct        INTEGER NOT NULL DEFAULT 0 CHECK (progress_pct >= 0 AND progress_pct <= 100),
  created_by          TEXT REFERENCES identity.users(id) ON DELETE SET NULL,
  approved_by         TEXT REFERENCES identity.users(id) ON DELETE SET NULL,
  approved_at         TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shipments_tenant_id
  ON shipments.shipments (tenant_id);

CREATE INDEX IF NOT EXISTS idx_shipments_tenant_client
  ON shipments.shipments (tenant_id, client_id);

CREATE TABLE IF NOT EXISTS shipments.documents (
  id            TEXT PRIMARY KEY,
  tenant_id     TEXT NOT NULL REFERENCES identity.tenants(id) ON DELETE CASCADE,
  shipment_id   TEXT NOT NULL REFERENCES shipments.shipments(id) ON DELETE CASCADE,
  file_name     TEXT NOT NULL,
  r2_key        TEXT NOT NULL,
  content_type  TEXT NOT NULL,
  size_bytes    INTEGER NOT NULL DEFAULT 0,
  doc_group     TEXT NOT NULL CHECK (doc_group IN ('CARGO_DOC', 'LOCAL_CHARGE_VAT', 'POST_CLEARANCE_NOISE')),
  doc_type      TEXT NOT NULL,
  parsed_data   JSONB,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shipments_documents_tenant_shipment
  ON shipments.documents (tenant_id, shipment_id);

CREATE TABLE IF NOT EXISTS shipments.line_items (
  id                    TEXT PRIMARY KEY,
  tenant_id             TEXT NOT NULL REFERENCES identity.tenants(id) ON DELETE CASCADE,
  shipment_id           TEXT NOT NULL REFERENCES shipments.shipments(id) ON DELETE CASCADE,
  line_no               INTEGER NOT NULL,
  description_raw       TEXT NOT NULL,
  description_vi        TEXT,
  origin_country        TEXT,
  quantity              NUMERIC(18, 4) NOT NULL DEFAULT 0,
  unit                  TEXT,
  unit_price            NUMERIC(18, 4) NOT NULL DEFAULT 0,
  invoice_value         NUMERIC(18, 4) NOT NULL DEFAULT 0,
  currency              TEXT DEFAULT 'USD',
  allocated_charge_vnd  NUMERIC(18, 2) NOT NULL DEFAULT 0,
  hs8_proposed          TEXT,
  hs8_final             TEXT,
  mfn_rate              NUMERIC(8, 4),
  vat_rate              NUMERIC(8, 4),
  fta_code              TEXT,
  classification_tier   TEXT,
  confidence            NUMERIC(5, 4),
  rationale             TEXT,
  metadata              JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shipments_line_items_tenant_shipment
  ON shipments.line_items (tenant_id, shipment_id);

CREATE TABLE IF NOT EXISTS shipments.warnings (
  id            TEXT PRIMARY KEY,
  tenant_id     TEXT NOT NULL REFERENCES identity.tenants(id) ON DELETE CASCADE,
  shipment_id   TEXT NOT NULL REFERENCES shipments.shipments(id) ON DELETE CASCADE,
  line_item_id  TEXT REFERENCES shipments.line_items(id) ON DELETE CASCADE,
  code          TEXT NOT NULL,
  severity      TEXT NOT NULL CHECK (severity IN ('INFO', 'WARNING', 'BLOCKER')),
  message_vi    TEXT NOT NULL,
  legal_basis   TEXT,
  resolved      BOOLEAN NOT NULL DEFAULT FALSE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shipments_warnings_tenant_shipment
  ON shipments.warnings (tenant_id, shipment_id);
