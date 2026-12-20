# Sliding Doors Tool — Frontend

React 19 + TypeScript single-page application for the **Sliding Doors Tool** quoting and visualization platform. Provides an interactive multi-option sliding patio door configurator, real-time parametric SVG elevation previews, an embedded AI quoting assistant with voice input, and role-gated administration screens.

---

## Visual Preview

| Quote Calculator & SVG Visualizer | AI Quoting Assistant (`Dalibor`) |
| :---: | :---: |
| ![Quote Calculator](docs/screenshots/calculator.png) | ![AI Quoting Assistant](docs/screenshots/ai-assistant.png) |

| Quotes Dashboard | Product Vault |
| :---: | :---: |
| ![Quotes Dashboard](docs/screenshots/dashboard.png) | ![Product Vault](docs/screenshots/product-vault.png) |

---

## Features

- **Interactive Door Calculator (`/calculator`)**: Multi-option quote tabs, instant deterministic pricing via `@sliding-doors/shared`, live parametric SVG door visualizer (2/3/4-panel layouts, sidelites, rectangular & shaped transoms), floating draggable price breakdown, global bulk option editor, undo/change history, and unsaved-changes navigation guard.
- **Quotes Dashboard (`/dashboard`)**: Searchable, filterable Grid and List views of saved quotes with duplication, reassignment, quick preview, and collaborative presence/lock indicators.
- **AI Quoting Assistant (`/assistant` & embedded drawer)**: Conversational quote builder backed by Cloudflare Workflows + Workers AI, with recorded voice notes, client-side silence trimming, transcript toggles, and atomic draft hydration.
- **Quote PDF Preview (`/quote/preview/:id`)**: In-app preview and export of edge-rendered A4 customer quotes.
- **Role-Based Admin Suite**:
  - `admin` / `sysadmin`: User management and provisioning (`/all-users`, `/admin/create-user`).
  - `sysadmin`: Live **Product Vault** (`/admin/vault`) for editing, publishing, and rolling back catalog pricing overrides without redeploys.
- **Light & Dark Theme**: System-aware theming powered by `next-themes`, Tailwind CSS v4, and the Satoshi typeface.

---

## Tech Stack

- **Core**: React 19, TypeScript 5.9, Vite 7, React Router 7 (`createBrowserRouter`)
- **State & Data**: Zustand 5, TanStack Query 5, Axios, React Hook Form + Zod v4
- **UI & Motion**: Tailwind CSS v4, Radix UI primitives, Motion, Lucide icons, Sonner toasts
- **Shared Core**: `@sliding-doors/shared` (resolved via Vite alias to `../packages/shared/src`)

---

## Project Structure

```text
src/
├── app/
│   ├── hooks/          # Pricing calculator, active catalog, address autocomplete, presence
│   ├── layout/         # Responsive sidebar shell
│   ├── routes/         # Lazy-loaded pages (Dashboard, Calculator, AiAssistant, Profile, Admin/*)
│   └── store/          # Zustand quote state & draft management
├── components/
│   ├── ai/             # AI chat panel & voice note UI
│   ├── calculator/     # DoorVisualizer, ConfigPanel, FramePanel, modals, floating breakdown
│   └── ui/             # Reusable Radix + Tailwind primitives
├── context/            # AuthContext (session & RBAC role state)
├── lib/                # Query client, crash draft buffer, clipboard helpers
└── services/           # Typed API client & calculator types
```

---

## Local Development

### Prerequisites

- **Node.js 22+** and **pnpm**
- Running Worker API at `http://localhost:8787` (or set `VITE_DEV_WORKER_URL` to override the Vite `/api` proxy target)

### Commands

```bash
# Install dependencies
pnpm install

# Start Vite dev server (http://localhost:5173)
pnpm dev

# Lint codebase
pnpm lint

# Typecheck & build production bundle (outputs to dist/)
pnpm build

# Preview production build locally
pnpm preview
```

---

## Build & Integration

`vite.config.ts` bundles vendor chunks (`react-vendor`, `motion-vendor`, `lucide-vendor`, `tanstack-vendor`, `pdf-templates`) and outputs static assets to `dist/`, which are served directly by the companion Cloudflare Worker (`worker/wrangler.jsonc`).
