# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## Two apps, one repository

This directory holds **two independent Next.js 16 apps** that share one MariaDB database:

- Repo root — the **customer site** (port 3000): landing page, `/queue` (booking), `/profile`, legal pages.
- `admin/` — the **admin dashboard** (port 3001), a fully separate Next app with its own `package.json`, lockfile, `node_modules`, `.env`, `prisma/schema.prisma`, committed `generated/prisma/`, and near-duplicate copies of `lib/` and `app/api/`. Root `tsconfig.json` and `eslint.config.mjs` both exclude `admin/`, so root `lint`/`build` never check admin code.

Consequences worth internalizing:

- Run `npm` from inside the app you are changing, after `npm install` in that app. A fresh checkout has no `node_modules`, and the Next docs AGENTS.md points to live in `node_modules/next/dist/docs/`. Use npm; the root `bun.lock` is a stray file.
- Shared code exists **twice**. Some copies are still byte-identical (`lib/booking.ts`, `lib/server/time.ts`, `lib/server/stock.ts`, `lib/eden.ts`, `lib/prisma.ts`, and both schemas apart from comments). Others have drifted (`lib/server/audit.ts`, `lib/server/middleware.ts`, `lib/auth.ts`, `lib/contexts/PublicDataContext.tsx`). When a change touches shared behavior (booking rules, stock math, audit actions, schema), decide explicitly whether the sibling copy needs the same edit, and say so.
- **Every API route file exists in both apps, but only one copy is live.** The root app serves customer endpoints (`v0/*`, `v1/profile/*`, `v1/upload/image`), and `admin/` serves the admin endpoints (the rest of `v1/*`). The dead copies are hundreds of lines behind: `v0/bookings` has 639 lines in root but 447 in admin, while `v1/bookings` and `v1/users/[id]` are newer in admin. Edit the live copy, and never "sync" from a dead one. Exception: admin's own `PublicDataProvider` still reads admin's `v0/config`, `v0/products`, and `v0/reviews`.
- The root app has no dashboard. In production, `proxy.ts` redirects `/dashboard` on a public host to `dashboard.<domain>`, which serves `admin/`. `app/demo/` holds unlinked test pages.

## Commands

```bash
npm run dev        # customer site :3000   (cd admin && npm run dev → :3001)
npm run build      # production build; also the only full typecheck
npm run lint       # ESLint
npm run dbgenerate # regenerate Prisma client into generated/prisma/ (committed)
npm run dbpush     # push schema to DB (no migration files in this project)
```

No test framework is configured, so there is no single-test command. Verify with `lint` and `build` in each app you touched.

Database scripts live in `scripts/`, run with `tsx`, and are shared by both apps (admin's npm scripts point at `../scripts`):

```bash
npm run db:backup          # dump every model to ./backups/*.json (gitignored; contains personal data)
npm run db:restore         # upsert from the newest (or a given) backup JSON. Writes immediately
npm run db:sync            # SOURCE_DATABASE_URL → TARGET_DATABASE_URL (default DATABASE_URL), upsert by id. Writes immediately
npm run db:migrate-legacy  # import a Laravel-era SQL/ZIP dump; dry-run unless MIGRATE_CONFIRM=yes, which wipes and re-imports tables
```

`db:restore` and `db:sync` need `dbpush` run on the target first. Some one-off scripts have no npm entry and run as `npx tsx scripts/<name>.ts`:

- `synccost.ts`: dry-run unless `SYNC_CONFIRM=yes`.
- `setquota.ts [productId limit]`: reads or sets `maxPerUserPerDay`.
- `backfill-memberno.ts`: fills in missing member numbers.

Root `count-users.ts` is a DB connectivity check. The `*.sql (1).zip` at the root is a legacy Laravel dump used as migration input.

## API architecture: Elysia inside Next route handlers

Nearly every API route is an **Elysia app mounted on a Next route handler**:

```ts
const app = new Elysia({ prefix: "/api/v1/products" })  // prefix = full URL path
  .use(loggerPlugin).use(errorPlugin).use(authMacros)
  .get("/", async () => ({ ok: true as const, data }), { requireRole: "admin" });

export type ProductsApp = typeof app;            // consumed by lib/eden.ts
export const GET = app.handle;                   // root app
export const GET = withElysiaAudit(app.handle);  // admin app: always wrapped
```

Adding an endpoint takes four steps:

1. Set the `prefix` to the full route path.
2. Add one `export const <METHOD>` per HTTP method. In `admin/`, wrap each in `withElysiaAudit` from `lib/server/audit-route.ts`.
3. Export the `typeof app` type.
4. Register a `treaty<…>` client in that app's `lib/eden.ts`. Without it, the client is untyped.

- **Admin audits every request.** `withElysiaAudit` writes an `audit_logs` row for every admin API call, GETs included (`API_RESPONSE`), with sanitized request and response bodies. It derives the action and entity type from the URL path (`getEntityType` / `getSuccessAction`), so a new URL shape may need a case there. When a handler calls `logAudit({ request, … })` itself, the request is flagged and the wrapper skips its generic success row. Plain (non-Elysia) admin handlers use `withApiAudit`.
- Exceptions to Elysia: `v1/upload/image`, `v1/upload/settings-image`, and root's `v1/profile/delivery-address` are plain Next handlers. They call `auth.api.getSession` and check roles themselves. The client calls `delivery-address` with raw `fetch`, not Eden.
- `app/api/[[...slugs]]/route.ts` is leftover hello-world scaffolding (registered as `api` in Eden), not a real endpoint.

Guards are macros from `lib/server/middleware.ts`: `requireAuth: true` allows any signed-in user, and `requireRole: "admin"` takes a role name (`"admin"` or `"agent"`) or an array of them. The version prefix only roughly tracks audience:

- `v0/*` is customer-facing. Routes are public, use `authPlugin` to read the role for pricing, or use `requireAuth` (bookings, reviews).
- `v1/*` is admin-only via `requireRole: "admin"`, except `v1/profile/*` and `v1/upload/image`, which are customer endpoints.

Always check the macro on the route, not the folder.

Responses follow `{ ok: true, data }` / `{ ok: false, message }`, with Thai user-facing messages. `errorPlugin` maps errors as follows:

- `VALIDATION` → 422, with `issues`
- `PARSE` → 400
- `NOT_FOUND` → 404
- anything else → 500, with the raw `error.message`, so thrown errors reach the client and should carry user-safe Thai text.

## Auth

`better-auth` with the Prisma adapter, configured in each app's `lib/auth.ts`. Non-obvious points:

- **The two apps deliberately have separate logins**, using host-only cookies with prefix `ormor-user` (customer) vs `ormor-admin` (admin). Sessions last 15 minutes with `cookieCache` disabled, so every request hits the DB. `trustedOrigins` is a hard-coded list, and new hostnames must be added in *both* apps.
- Two places still describe an older shared-cookie setup: `admin/README.md` (`COOKIE_DOMAIN`, `BETTER_AUTH_TRUSTED_ORIGINS`, shared sessions) and the header comment in root `proxy.ts`. Nothing reads those variables, so trust the code.
- Roles are a free-form `user.role` string (`member` | `vip` | `agent` | `admin`). New users are stored as `"Member"`, so always compare lowercased, defaulting to `member`. There is no enum.
- New password hashes are **bcrypt** (cost 10). Verification accepts bcrypt, normalizing `$2y$` to `$2a$` for migrated Laravel accounts, and falls back to better-auth's scrypt for hashes created before bcrypt was configured.
- Only the customer app has Turnstile captcha and the address fields (`firstName` … `postalCode`) in `user.additionalFields`. Captcha covers sign-in and sign-up when `CLOUDFLARE_TURNSTILE_SECRET_KEY` is set. The widget also needs `NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY`.
- `databaseHooks.user.create.before` assigns the running, unique `memberNo` (displayed as `OMTC-xxxxx`).
- `app/api/auth/[...all]/route.ts` (in both apps, drifted) wraps better-auth's handler to write audit rows for sign-in/out/up, update-user, and change/delete password. Editing that file means preserving the request/response cloning around the wrapped handler.
- `proxy.ts` is Next 16's renamed `middleware.ts`. It does cookie-presence checks only, never DB lookups. Root reads `x-forwarded-host` first (Cloudflare Tunnel) and gates `/profile`. Admin gates `/dashboard`, and the real role checks happen in the API macros.

## Booking domain rules

The booking flow (root `app/api/v0/bookings/route.ts`, ~640 lines) is the heart of the product. Rules that must not be weakened:

- **Time is server truth, Asia/Bangkok.** Use `lib/server/time.ts`, and never trust a client-supplied date, time, or timezone. `bookingDate` is stored as UTC midnight of the Thai day.
- **Prices are recomputed server-side** from the product row. Agent/admin get `agentPrice`, VIP gets `agentPrice - discountAmount`, and everyone else gets `price`. Client-sent prices are ignored.
- **Concurrency**: everything happens in one `prisma.$transaction` that starts with `lockProductForBooking` (row lock). The per-user daily quota (`maxPerUserPerDay`, where 0 means unlimited), per-round capacity, and stock decrement (`updateMany … where stock >= qty`) all run under that lock. Booking codes are `MB|VIP|AG|ADM-DDMMYYYY-XXXX`, with a uniqueness retry loop.
- **Statuses are Thai string literals**: `รอตรวจสอบ`, `กำลังดำเนินการ`, `สำเร็จ`, `ยกเลิก` (`BOOKING_STATUSES` in `lib/booking.ts`). They are compared by value throughout API and UI, and only `ยกเลิก` returns stock.
- Products carry `saleSchedules` JSON (`[{date, bookingStart, bookingEnd, rounds:[…]}]`). Older rows only have `saleDates` + `timeSlots`, so both read paths parse schedules with a legacy fallback that synthesizes a single `LEGACY` round.
- Bookings **snapshot** recipient name, address, unit price, and cost at creation time, and later profile edits must not rewrite them. The one deliberate exception is `scripts/synccost.ts`, which rewrites booking `cost` from current product cost for finance reports.

## Data layer

- Prisma client is **generated into `generated/prisma/`**, so import from `@/generated/prisma/client`, not `@prisma/client`. It runs on `PrismaMariaDb` (driver adapter) with a `globalThis` singleton in `lib/prisma.ts`.
- A schema change means editing both `prisma/schema.prisma` files, running `npm run dbgenerate` in both apps, committing both `generated/prisma/` trees, and running `dbpush` once (both apps share the DB).
- The schema uses `db push` only; there is no migrations directory. Renaming or dropping a column is destructive, so check with the user first.
- Prisma `Decimal` fields (`price`, `cost`, `agentPrice`, `discountAmount`) must be `.toString()`-ed at the API boundary, because Elysia cannot serialize them.
- `Config` is a singleton read as `prisma.config.findFirst({ orderBy: { id: "desc" } })`. It carries essentially all site copy (hero, footer, announcements, terms, QR codes, LINE groups).
- Model names are inconsistent by design. better-auth owns `User`/`Session`/`Account`/`Verification`, and the legacy import owns lowercase `products`/`bookings`/`banners`/`reviews`/`accounts`/`audit_logs`.

## Client data flow

`PublicDataProvider` (`lib/contexts/PublicDataContext.tsx`, one per app) wraps the app in `app/layout.tsx` and is the single fetch point for config, products, and reviews. It re-polls products every 15s while the tab is visible. Page components consume `useConfig` / `useProducts` / `useReviews` rather than calling `publicApi` directly. Site metadata comes from the DB via `getSiteMetadata()` in `generateMetadata`, with `export const revalidate = 60`.

## Uploads

Images are written to disk, not the database. `lib/server/upload-storage.ts` resolves `UPLOAD_PUBLIC_ROOT` and guards against path traversal. The default root differs by app: root uses `public/`, while admin uses `../public`, the **customer site's** `public/`. Both apps therefore write into one gitignored `public/uploads/{images,settings}/`. In production, admin needs `UPLOAD_PUBLIC_ROOT` set to the customer app's absolute `public` path, and `UPLOAD_PUBLIC_BASE_URL` set to the customer domain so returned URLs resolve. `app/uploads/[...path]/route.ts` serves files back with immutable caching. Client code uses `uploadImage()` from `lib/upload.ts` → `POST /api/v1/upload/image`.

## Conventions

- Comments and user-facing strings are in Thai; keep new ones consistent with the surrounding file.
- `.env` files (root and `admin/`) are gitignored. They hold:
  - `DATABASE_URL`
  - `BETTER_AUTH_SECRET` / `BETTER_AUTH_URL`
  - SMTP settings (`SMTP_*`, with `GMAIL_*` aliases accepted)
  - `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_ADMIN_URL`, `NEXT_PUBLIC_APP_URL`
  - `UPLOAD_PUBLIC_ROOT` / `UPLOAD_PUBLIC_BASE_URL`
  - the optional Turnstile keys above
