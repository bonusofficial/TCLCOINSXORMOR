# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## Two apps, one repository

This directory holds **two independent Next.js 16 apps** that share one MariaDB database:

- Repo root — the **customer site** (port 3000): landing page, `/queue` (booking), `/profile`, legal pages.
- `admin/` — the **admin dashboard** (port 3001), a fully separate Next app with its own `package.json`, `node_modules`, `.env`, `prisma/schema.prisma`, and near-duplicate copies of `lib/` and `lib/server/`. Root `tsconfig.json` excludes it; root `next.config.ts` does not know about it.

Consequences worth internalizing:

- Run `npm` commands from inside the app you are changing. Root `npm run dev` starts only the customer site.
- Shared helpers (`lib/booking.ts`, `lib/server/time.ts`, `lib/server/stock.ts`, `lib/server/audit.ts`, `lib/server/middleware.ts`, `prisma/schema.prisma`, …) exist **twice**. They have already drifted (e.g. the admin schema documents more audit actions). When a change touches shared behavior — booking rules, stock math, audit actions, schema — decide explicitly whether the sibling copy needs the same edit, and say so.
- `app/dashboard/` and `components/dashboard/` in the root app are empty leftovers. Dashboard UI lives in `admin/app/dashboard/`. `proxy.ts` redirects `/dashboard` on the public host to the `dashboard.<domain>` subdomain in production.
- The root app still serves a few `/api/v1/*` routes it uses itself (`profile/delivery-address`, `profile/unique`, `upload/image`, `setting/*` via `app/demo/`). The rest of root `app/api/v1/` duplicates admin endpoints and is effectively dead.

## Commands

```bash
npm run dev        # customer site :3000   (admin/: npm run dev → :3001)
npm run build      # production build + Next build-time checks
npm run lint       # ESLint — no test framework configured
npm run dbgenerate # regenerate Prisma client into generated/prisma/
npm run dbpush     # push schema to DB (no migration files in this project)
```

Database scripts (`scripts/`, run with `tsx`, shared by both apps):

```bash
npm run db:backup          # dump every model to ./backups/*.json
npm run db:restore         # restore from a backup JSON
npm run db:sync            # SOURCE_DATABASE_URL → TARGET_DATABASE_URL upsert by id
npm run db:migrate-legacy  # import a Laravel-era SQL/ZIP dump; dry-run unless MIGRATE_CONFIRM=yes
```

## API architecture: Elysia inside Next route handlers

Every API route is an **Elysia app mounted on a Next route handler**, not a plain Next handler:

```ts
const app = new Elysia({ prefix: "/api/v1/products" })  // prefix = full URL path
  .use(loggerPlugin).use(errorPlugin).use(authMacros)
  .get("/", async () => ({ ok: true as const, data }), { requireRole: "admin" });

export type ProductsApp = typeof app;   // consumed by lib/eden.ts
export const GET = app.handle;          // one export per HTTP method used
```

Adding an endpoint means four things: the `prefix` must equal the full route path, one `export const <METHOD> = app.handle` per method, an exported `typeof app` type, and a `treaty<…>` registration in `lib/eden.ts`. Skip the last and the client is untyped; skip the type export and `lib/eden.ts` fails to compile.

Versioning is a security boundary, not chronology:

- `app/api/v0/*` — **public / customer**. Unauthenticated or `authPlugin`-only (role read for pricing tiers).
- `app/api/v1/*` — **privileged**. Guarded with `requireAuth` / `requireRole("admin")` macros from `lib/server/middleware.ts`.

Responses follow `{ ok: true, data }` / `{ ok: false, message }`, with Thai user-facing messages. `errorPlugin` maps Elysia `VALIDATION` → 422, `PARSE` → 400, unknown → 500.

## Auth

`better-auth` with the Prisma adapter, configured in `lib/auth.ts`. Non-obvious points:

- **The two apps deliberately have separate logins**: cookie prefix `ormor-user` (customer) vs `ormor-admin` (admin). Sessions are 15 minutes with `cookieCache` disabled, so every request hits the DB. New hostnames must be added to `trustedOrigins` in *both* apps.
- Roles are a free-form `user.role` string (`member` | `vip` | `agent` | `admin`), compared lowercased and defaulting to `member`. There is no enum.
- Password verification falls back to **bcrypt** for legacy `$2a/$2b/$2y` hashes and scrypt otherwise — migrated Laravel accounts depend on this.
- `databaseHooks.user.create.before` assigns the running, unique `memberNo` (displayed as `OMTC-xxxxx`).
- `app/api/auth/[...all]/route.ts` wraps better-auth's handler to write audit rows for sign-in/out/up, update-user, change/delete password. Editing that file means preserving the request/response cloning around the wrapped handler.
- `proxy.ts` is Next 16's renamed `middleware.ts`. It reads `x-forwarded-host` first (Cloudflare Tunnel) and does cookie-presence checks only — never DB lookups.

## Booking domain rules

The booking flow (`app/api/v0/bookings/route.ts`, ~640 lines) is the heart of the product. Rules that must not be weakened:

- **Time is server truth, Asia/Bangkok.** Use `lib/server/time.ts`; never trust a client-supplied date, time, or timezone. `bookingDate` is stored as UTC midnight of the Thai day.
- **Prices are recomputed server-side** from the product row: agent/admin get `agentPrice`, VIP gets `agentPrice - discountAmount`, everyone else `price`. Client-sent prices are ignored.
- **Concurrency**: everything happens in one `prisma.$transaction` that starts with `lockProductForBooking` (row lock). Per-user daily quota (`maxPerUserPerDay`), per-round capacity, and the stock decrement (`updateMany … where stock >= qty`) all run under that lock. Booking codes are `MB|VIP|AG|ADM-DDMMYYYY-XXXX` with a uniqueness retry loop.
- **Statuses are Thai string literals** — `รอตรวจสอบ`, `กำลังดำเนินการ`, `สำเร็จ`, `ยกเลิก` (`BOOKING_STATUSES` in `lib/booking.ts`). They are compared by value throughout API and UI; only `ยกเลิก` returns stock.
- Products carry `saleSchedules` JSON (`[{date, bookingStart, bookingEnd, rounds:[…]}]`). Older rows only have `saleDates` + `timeSlots`, so both read paths parse schedules with a legacy fallback that synthesizes a single `LEGACY` round.
- Bookings **snapshot** recipient name, address, unit price, and cost at creation time; later profile edits must not rewrite them.

## Data layer

- Prisma client is **generated into `generated/prisma/`**, so import from `@/generated/prisma/client`, not `@prisma/client`. It runs on `PrismaMariaDb` (driver adapter) with a `globalThis` singleton in `lib/prisma.ts`.
- Schema uses `db push` only — there is no migrations directory. Renaming or dropping a column is destructive; check with the user first.
- Prisma `Decimal` fields (`price`, `cost`, `agentPrice`, `discountAmount`) must be `.toString()`-ed at the API boundary; Elysia cannot serialize them.
- `Config` is a singleton read as `prisma.config.findFirst({ orderBy: { id: "desc" } })` and carries essentially all site copy (hero, footer, announcements, terms, QR codes, LINE groups).
- Model names are inconsistent by design (better-auth owns `User`/`Session`/`Account`/`Verification`; the legacy import owns lowercase `products`/`bookings`/`banners`/`reviews`/`accounts`/`audit_logs`).

## Client data flow

`PublicDataProvider` (`lib/contexts/PublicDataContext.tsx`) wraps the whole app in `app/layout.tsx` and is the single fetch point for config, products, and reviews; it re-polls products every 15s while the tab is visible. Page components consume `useConfig` / `useProducts` / `useReviews` rather than calling `publicApi` directly. Site metadata comes from the DB via `getSiteMetadata()` in `generateMetadata`, with `export const revalidate = 60`.

## Uploads

Images are written to disk, not the database. `lib/server/upload-storage.ts` resolves `UPLOAD_PUBLIC_ROOT` (default `public/`) and guards against traversal; `app/uploads/[...path]/route.ts` serves them back with immutable caching. Client code uses `uploadImage()` from `lib/upload.ts` → `POST /api/v1/upload/image`.

## Conventions

- Comments and user-facing strings are in Thai; keep new ones consistent with the surrounding file.
- `.env` files (root and `admin/`) are gitignored and hold `DATABASE_URL`, `BETTER_AUTH_SECRET`/`BETTER_AUTH_URL`, SMTP settings, `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_ADMIN_URL`, `UPLOAD_PUBLIC_ROOT`, and optional `CLOUDFLARE_TURNSTILE_SECRET_KEY` (Turnstile captcha activates only when that key is present).
- Verify changes with `npm run lint` and `npm run build` in the app you touched.
