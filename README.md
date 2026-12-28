# Portklar

AI Customs Pre-declaration & Advisory Workbench for Vietnamese import/export operations.

## Problem

Existing customs tools focus on form entry and basic OCR, leaving declarants and customs brokers to manually solve the hardest part before filing in ECUS/VNACCS:

- Parsing heterogeneous document sets (scanned PDFs, multi-sheet Excel files, images, spec sheets) for Invoices, Packing Lists, Bills of Lading, and Certificates of Origin.
- Determining **standard VNACCS commodity descriptions**, **8-digit Vietnam AHTN HS codes**, and **customs regimes** (Commercial `A11`/`A12`/`B11` and Processing/Manufacturing `E21`/`E31`).
- Catching **cross-document discrepancies** and **specialized inspection / regulatory blocks** before transmission.

## Planned Architecture (MVP)

- **Backend Core**: C# (.NET) Modular Monolith (`Identity & Tenancy`, `MasterData & Knowledge`, `Shipment & Documents`, `Rules & Compliance Engine`, `Export & Integration`)
- **AI & Document Worker**: Python (async via RabbitMQ) — multi-format document parsing, 2-tier HS classification (Fast Path Hybrid RAG + Deep Search escalation), and 4-tier Evaluation Harness
- **Database**: PostgreSQL + `pgvector` (Shared AHTN/PTPL/Policy KB + isolated `Tenant -> Client` historical memory)
- **Messaging & Cache**: RabbitMQ + Redis
- **Frontend**: TypeScript Web App (Human-in-the-loop review workbench & ECUS Excel export)

## Repository Contents

- [Design Specification](docs/superpowers/specs/2026-12-29-ai-customs-workbench-design.md) — System architecture, domain workflows, 4-tier Eval harness, and zero-infra-cost early testing deployment strategy.
- [Interactive UI Prototype](docs/design/index.html) — 5-screen interactive HTML/CSS/JS prototype (open directly in any browser).
