# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
# Development (two terminals)
npm run dev          # Vite dev server → http://localhost:3000
node server.js       # Express backend → http://localhost:3001

# Production
npm start            # prisma generate + db push + vite build + node server.js

# Build only
npm run build        # Outputs to dist/

# Type-check (no dedicated lint script)
npx tsc --noEmit

# Database
npx prisma db push   # Apply schema changes (uses --accept-data-loss in start script)
npx prisma studio    # GUI inspector

# Electron (Windows desktop app)
npm run electron:build    # NSIS installer
npm run electron:release  # Publish to GitHub releases
```

## Architecture

Full-stack TypeScript: **React 19 + Vite** frontend, **Express + Socket.io** backend, **PostgreSQL via Prisma**.

### Data flow

```
React pages/components
  └─ useDataSync() hook  (window event listeners: 'productsUpdated', 'salesUpdated', …)
       └─ src/store/data.ts  (in-memory AppState — the only source of truth on the frontend)
            ├─ Socket.io push  → server broadcasts 'data:changed' → triggers targeted model refresh
            └─ HTTP polling    → GET /api/sync/all every 30 s (reconnect fallback)
                  └─ Express endpoints (/api/*)
                       └─ Prisma → PostgreSQL
```

**`src/store/data.ts`** is the core of the frontend. It contains:
- All TypeScript types (`Product`, `Sale`, `Order`, `CashRegister`, `CashFlow`, `User`, `Role`, etc.)
- In-memory AppState (never localStorage, except `sessionId` + current user)
- Every API call (`apiFetch()` automatically injects `X-Session-Id` header)
- State getters (`getProducts()`, `getSales()`, …) and mutators (`saveProduct()`, `addSale()`, …)
- Session & permission helpers (`hasPermission()`, `getCurrentUser()`, `clearSession()`)
- `initializeDataPolling()` / `stopDataPolling()` — called once in `App.tsx`

### Reactivity pattern

Components subscribe to named window events via **`useDataSync(events[], callback)`** (`src/hooks/useDataSync.ts`). The store dispatches these events after every successful server sync. Components never call the server directly — they read from the store and dispatch actions through it.

### Key types (all in `src/store/data.ts`)

| Type | Notable fields |
|------|---------------|
| `Product` | `sellPrice`, `wholesalePrice`, `atacarejoPrice`, `boxPrice`, `boxQuantity`, `boxType`, `isWeighted`, `pricePerKg`, `packageWeightGrams`, `packagesConfig` (JSON) |
| `SaleItem` | `quantity`, `price`, `isBox`, `boxQuantity`, `isWeighted`, `weightGrams` |
| `Order` | `status` ('pending'→'dispatched'→'completed'), `source` ('local'/'ifood'/'ze') |
| `CashFlow` | `voided`, `voidedAt`, `reversalOf` — never deleted, only voided |
| `Permission` | `'dashboard'|'pdv'|'produtos'|'clientes'|'pedidos'|'caixa'|'relatorios'|'consumo'|'vendas'|'configuracoes'|'taxas_cartao'` |

### Authentication

- `POST /api/auth/login` → returns `{ sessionId, user }`
- Sessions stored in DB (`Session` table) + in-memory Map; TTL 24 h
- All API calls require `X-Session-Id` header (handled by `apiFetch()`)
- Frontend route guard: `<PrivateRoute permission="...">` in `App.tsx`
- Manager override (high-privilege ops): client-side SHA-256 hash verified against `CompanySettings.managerPassword`
- Rate limiting: 5 failed logins → 5-minute lockout

### Pricing tiers

Products have layered pricing: **Varejo** (`sellPrice`) → **Atacado** (`wholesalePrice`, min qty: `wholesaleMinQty`) → **Atacarejo** (`atacarejoPrice`) → **Caixa/Fardo** (`boxPrice`, `wholesaleBoxPrice`, qty: `boxQuantity`, type: `boxType`). Weighted products (`isWeighted=true`) sell by kg using `pricePerKg`; stock stored as kg float.

### Display helpers (`src/lib/utils.ts`)

- `getDisplayQuantity(qty, boxQuantity, isBox, boxType)` — returns e.g. `"3 UNIDADE"` or `"2 FARDO"`
- `getDisplayPrice(unitPrice, qty, boxQuantity, isBox)` — price per box vs. per unit
- `formatStockDisplay(stock, boxQuantity, isWeighted, boxType)` — stock label
- `parseCurrency()` / `formatCurrency()` — BRL formatting (comma as decimal separator)

### Server (`server.js`)

Single-file Express server. Pattern for all resources: `GET /api/{model}`, `POST /api/{model}/sync` (upsert), `PUT /api/{model}/:id`, `DELETE /api/{model}/:id`. Socket.io broadcasts `data:changed` with model name after each mutation. `GET /api/sync/all` returns all models in one payload (used for initial load).

### Public pages (no auth)

- `/catalogo` — retail catalog (`src/pages/Catalog.tsx`)
- `/atacado` — wholesale catalog (`src/pages/CatalogAtacado.tsx`)

Both are lazy-loaded but outside `<PrivateRoute>` in `App.tsx`.

## Environment variables

```env
DATABASE_URL=          # PostgreSQL connection string (required)
GEMINI_API_KEY=        # Google Gemini AI (optional features)
```

Firebase vars (`VITE_FIREBASE_*`) are only needed for the data import script (`importar_dados.js`).
