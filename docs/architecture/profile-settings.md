# Profile & Settings Navigation Architecture

## Current Implementation — Option A (In-Page Settings Sidebar + Mobile Drill-Down)

- **Desktop (`>= 768px`)**: Keeps the main `AppSidebar` intact and renders a lightweight, unboxed, sticky vertical settings menu (`w-56`) on the left of `/profile/*` paired with the active settings module on the right.
- **Mobile (`< 768px`)**: Native iOS-style **Master → Detail** drill-down:
  - `/profile` shows a compact identity header card + grouped settings menu with live value previews (`Account`, `Appearance`, `Language`, `Support`).
  - `/profile/:section` shows a `← Profile & Settings` back bar + full-width module view, preserving native swipe-back / browser Back history.
- **Declarative Module Registry**: All sections live as isolated components under `frontend/src/app/routes/Profile/modules/` and are registered in `frontend/src/app/routes/Profile/settingsNav.ts`.

### Adding a New Settings Module
1. Create `frontend/src/app/routes/Profile/modules/<ModuleName>Settings.tsx`.
2. Add its ID to `ProfileSectionId` and `VALID_PROFILE_SECTIONS`, and add its entry to `SETTINGS_NAV_ITEMS` in `frontend/src/app/routes/Profile/settingsNav.ts`.
3. Map the ID in `renderSectionModule()` inside `frontend/src/app/routes/Profile/index.tsx`.

---

## Future Upgrade Path — Option B (Full Settings Mode Sidebar)

### When to Migrate
Switch from Option A to Option B once Settings expands beyond **6–7 modules** (for example: Security & Sessions, Notifications, Quote & PDF Defaults, Team/Org Preferences, API/Integrations, Billing) or when individual settings modules need full-width tables/editors that feel constrained next to two vertical menus.

### How Option B Works
- Entering `/profile/*` (or `/settings/*`) temporarily **replaces the main workspace navigation inside `AppSidebar`** with a dedicated Settings Sidebar featuring:
  - A prominent `← Back to Workspace` header button returning to the last workspace route (default `/dashboard`).
  - Grouped settings categories (`General`, `Preferences`, `Workspace`, `Security`, `Help`) rendered directly in the primary sidebar slot using the exact same `SETTINGS_GROUPS` and `SETTINGS_NAV_ITEMS` registry from `settingsNav.ts`.
- On mobile (`< 768px`), keep the Master → Detail drill-down or switch the sidebar sheet to Settings mode with a clear `← Back to Workspace` action.

### Why Migration Will Be Low-Effort
Because every module in `frontend/src/app/routes/Profile/modules/` is already decoupled from layout chrome and driven by `/profile/:section` + `settingsNav.ts`, moving to Option B requires **zero module rewrites**—only:
1. Adding a route-aware settings mode branch in `frontend/src/app/layout/Sidebar.tsx` reading `SETTINGS_GROUPS` / `SETTINGS_NAV_ITEMS`.
2. Removing the in-page `<aside>` wrapper from `frontend/src/app/routes/Profile/index.tsx`.
