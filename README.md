# Sliding Doors Tool

A full-stack quoting, visualization, and AI-assisted sales platform for custom sliding patio doors (**Capri 3.0** and **Amalfi** series). Built as a TypeScript monorepo running on **Cloudflare Workers**, **React 19**, and **Supabase Postgres**, it combines deterministic pricing and parametric SVG engineering drawings with durable AI quoting workflows and edge-cached PDF generation.

---

## Visual Tour

| Quote Calculator & Live SVG Visualizer | Quotes Dashboard |
| :---: | :---: |
| ![Quote Calculator and SVG Visualizer](docs/screenshots/calculator.png) | ![Quotes Dashboard](docs/screenshots/dashboard.png) |
| *Parametric SVG elevation (Capri 3.0 + arched transom) with live floating retail & admin dealer-cost breakdown.* | *Searchable Grid/List quote workspace with series badges, filters, and role-scoped visibility.* |

| AI Quoting Assistant (`Dalibor`) | Product Vault (Live Catalog Governance) |
| :---: | :---: |
| ![AI Quoting Assistant](docs/screenshots/ai-assistant.png) | ![Product Vault](docs/screenshots/product-vault.png) |
| *Multi-door quote proposals with inline SVG previews, voice input, one-click Calculator handoff, and PDF export.* | *Versioned `sysadmin` catalog editor with automated 4-scenario pricing smoke checks and zero-redeploy publishing.* |

---

## Engineering Highlights

- **Single-Source Deterministic Pricing & SVG Engine (`@sliding-doors/shared`)**: One pure TypeScript package powers instant zero-latency client calculations, server-side quote validation, parametric SVG door elevations (panels, sidelites, rectangular/shaped transoms, RSO callouts), and HTML/PDF templates.
- **Durable AI Quoting Assistant (`Dalibor`)**: Built on **Cloudflare Workflows** and **Workers AI** (`@cf/qwen/qwen3.8-27b` with Llama 3.3 fallback). Long-running multi-step quote proposals survive browser refreshes, emit live progress updates, lock target quotes, and support one-click confirm/revert.
- **Voice-to-Quote Pipeline**: Client-side audio capture with silence trimming, private **Supabase Storage** persistence, and parallel transcription via **Workers AI Whisper** (`@cf/openai/whisper-large-v3-turbo`) primed with domain-specific door terminology.
- **Edge-Cached PDF Generation**: Server-rendered A4 customer quotes via **Cloudflare Browser Rendering** (`/pdf`), using SHA-256 content-addressed **Workers Cache API** keys and isolate-local single-flight request deduplication.
- **Live Product Vault & 3-Tier RBAC**: `sysadmin > admin > user` hierarchy with per-user product series access controls, server-only dealer cost breakdowns (`costService.ts`), and a versioned catalog override system (`draft -> publish -> rollback`) that updates pricing and AI tools without redeploying.
- **Concurrency, Presence & Edge Hardening**: Multi-user quote presence heartbeats, edit locking, idempotency keys, strict per-route HTTP body size limits, CSRF protection on cookie mutations, and native per-PoP **Cloudflare Rate Limiting** bindings.

---

## System Architecture

```mermaid
flowchart LR
    Client["React 19 SPA<br/>(Vite, Tailwind v4, Zustand, TanStack Query)"]

    subgraph Edge["Cloudflare Workers (Hono)"]
        API["REST API + Security Middleware<br/>(Rate Limits, CSRF, Body Limits, JWT)"]
        WF["Cloudflare Workflows<br/>(QuoteAgentWorkflow)"]
        AI["Workers AI<br/>(Qwen 3.8 + Whisper)"]
        PDF["Browser Rendering<br/>(Content-Addressed PDF Cache)"]
    end

    Shared["@sliding-doors/shared<br/>(Pricing, Catalog, Zod, SVG, PDF Templates)"]
    DB[("Supabase<br/>Postgres 17 + RLS + Auth + Storage")]

    Client -->|"HTTPS /api/*"| API
    Client -.->|"Shared pure math & SVG"| Shared
    API --> Shared
    API --> WF
    WF --> AI
    API --> AI
    API --> PDF
    API --> DB
    WF --> DB
```

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 19, TypeScript, Vite 7, Tailwind CSS v4, Radix UI, React Router 7, Zustand, TanStack Query, Motion |
| **Edge API & Runtime** | Cloudflare Workers, Hono, Cloudflare Workflows, Workers AI, Cloudflare Browser Rendering, Cron Triggers |
| **Shared Core** | `@sliding-doors/shared` (TypeScript, Zod v4, Vitest) |
| **Data & Auth** | Supabase (PostgreSQL 17, Row-Level Security, Auth, Private Storage) |
| **External APIs** | Google Places API (address autocomplete) |

---

## Repository Structure

```text
oraculus_quoting_system/
├── frontend/          # React 19 + Vite SPA (Calculator, Dashboard, AI Chat, Admin Vault)
├── worker/            # Cloudflare Worker (Hono API, Workflows, Workers AI, PDF service)
├── packages/
│   └── shared/        # Pure pricing engine, catalog tables, Zod contracts, SVG & PDF templates
├── supabase/
│   └── migrations/    # Ordered SQL migrations (RLS, RBAC, AI sessions, Vault, locking)
└── docs/
    └── screenshots/   # Anonymized UI screenshots for documentation
```

---

## API Overview

All API routes are served under `/api/*` by the Cloudflare Worker with request correlation IDs (`X-Request-Id`), structured JSON logging, and role-based access control.

| Domain | Base Path | Responsibilities |
| --- | --- | --- |
| **Auth & Profile** | `/api/auth` | Login, session refresh, profile updates, logout |
| **Quotes & Presence** | `/api/quotes` | CRUD, duplication, reassignment, line-item copy, presence & edit locks |
| **PDF Rendering** | `/api/quotes/:id/pdf` | Edge-cached A4 quote PDFs (with/without pricing) and live previews |
| **AI & Voice** | `/api/ai` | Conversations, durable agent runs, proposal confirm/revert, Whisper transcription |
| **Catalog & Vault** | `/api/catalog`, `/api/admin/vault` | Active compiled catalog, `sysadmin` draft/publish/rollback, spec docs |
| **Admin & Support** | `/api/admin/users`, `/api/support` | User provisioning, series access toggles, internal support messaging |
| **Address Lookup** | `/api/address` | Google Places autocomplete and place detail resolution |

---

## Local Development

### Prerequisites

- **Node.js 22+** and **pnpm** (frontend) / **npm** (worker & shared)
- A **Supabase** project with migrations from `supabase/migrations/` applied
- A **Cloudflare** account for Workers AI / Browser Rendering bindings

### 1. Configure Environment Variables

Copy the example Worker variables file and populate your credentials (never commit real secrets):

```bash
cp worker/.dev.vars.example worker/.dev.vars
```

Required keys in `worker/.dev.vars`:
- `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`
- `CF_ACCOUNT_ID`, `CF_BROWSER_RUN_TOKEN`
- `GOOGLE_PLACES_API_KEY`
- `ALLOWED_ORIGINS` (e.g., `http://localhost:5173,http://localhost:8787`)

### 2. Install Dependencies

```bash
npm --prefix packages/shared install
npm --prefix worker install
pnpm --dir frontend install
```

### 3. Run Locally

Start the Cloudflare Worker API (`http://localhost:8787`) and the Vite dev server (`http://localhost:5173`, which proxies `/api` to the Worker):

```bash
# Terminal 1 — Edge API Worker
npm --prefix worker run dev

# Terminal 2 — React Frontend
pnpm --dir frontend dev
```

### 4. Typecheck & Test

```bash
# Shared pricing, catalog, SVG, and PDF template unit tests
npm --prefix packages/shared run typecheck
npm --prefix packages/shared run test

# Worker typecheck
npm --prefix worker run typecheck

# Frontend lint & production build
pnpm --dir frontend lint
pnpm --dir frontend build
```

---

## Deployment

The Cloudflare Worker serves both `/api/*` and the compiled React SPA (`frontend/dist`) via Cloudflare Workers Static Assets:

```bash
pnpm --dir frontend build
npm --prefix worker run deploy
```

---

## License

Private — All rights reserved.
