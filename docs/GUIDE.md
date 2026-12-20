# On The Sol Sports Academy — Complete Working Guide

A step-by-step walkthrough of the project: what it is, how to run it, how a customer books a court, how the admin runs the facility, how payments work, and how to deploy it. Every screenshot was captured from this project running locally (test data, a Razorpay **test stand-in**, no real money). The repository and package keep their original technical name, `smashpoint`.

---

## Contents

1. [What the project is](#1-what-the-project-is)
2. [Tech stack and project layout](#2-tech-stack-and-project-layout)
3. [Run it locally (step by step)](#3-run-it-locally-step-by-step)
4. [The public website tour](#4-the-public-website-tour)
5. [Booking a court — the full customer flow](#5-booking-a-court--the-full-customer-flow)
6. [Admin dashboard walkthrough](#6-admin-dashboard-walkthrough)
7. [How it works inside](#7-how-it-works-inside)
8. [Razorpay payments setup](#8-razorpay-payments-setup)
9. [Testing](#9-testing)
10. [Deploying to production](#10-deploying-to-production)
11. [Daily operations and troubleshooting](#11-daily-operations-and-troubleshooting)

---

## 1. What the project is

A court-booking website for a multi-sport academy: Badminton, Pickleball, Basketball and Table Tennis (sports come from the database, so more can be added).

- **Customers** pick a sport, court and date, then click any run of consecutive one-hour slots between **6:00 AM and 12:00 AM (midnight)** — or take a 1, 3, 6 or 12-month plan — pay online with Razorpay, and get a confirmation page. No account needed.
- **Staff** (Administrators and Supervisors, no public sign-up) manage bookings, block courts, edit prices and booking hours, run offers, view payments, manage staff and read the activity log.
- **Money** is stored as integer paise; dates are `YYYY-MM-DD` in Asia/Kolkata.

---

## 2. Tech stack and project layout

| Layer | Technology |
| --- | --- |
| Framework | Next.js 16 (App Router), React 19, TypeScript |
| Styling | Tailwind CSS v4 (forest green, sun orange and warm cream) |
| Database | PostgreSQL 14+ (needs `btree_gist`) via Drizzle ORM + `pg` |
| Payments | Razorpay (orders, Checkout, webhooks, refunds) |
| Email | Optional, via Resend |
| Tests | Vitest (unit + integration), Playwright (E2E) |

```
src/
  app/(site)/        public pages: home, book/[sport], booking/[code], privacy, terms
  app/admin/         login + panel (overview, bookings, courts, offers, payments, staff, activity, account)
  app/api/           availability, bookings, payments, cron, health
  components/        home sections, BookingWizard, forms
  lib/               pure shared logic: booking rules/engine, pricing, formatting
  server/            server-only: db, auth, services, payments, queries, actions
  content/           site.ts (facility copy) and sports.ts (sport copy)
drizzle/             SQL migrations (incl. hand-written constraints/triggers)
scripts/             deploy, migrate, seed, admin CLI, catalogue (courts + prices)
tests/               integration + Playwright E2E + fake Razorpay
docs/                DEPLOYMENT.md, this guide, screenshots
```

---

## 3. Run it locally (step by step)

**Prerequisites:** Node.js ≥ 20.9, npm, and PostgreSQL (Docker is easiest).

### Step 1 — Install dependencies

```bash
npm ci
```

### Step 2 — Start PostgreSQL

With Docker:

```bash
docker compose up -d
```

This creates the `smashpoint` database (user/password `smashpoint`) on port 5432. Without Docker, install Postgres yourself, create a database and make sure the `btree_gist` extension is available.

### Step 3 — Create your `.env`

```bash
cp .env.example .env
```

Edit the key values:

| Variable | What to put |
| --- | --- |
| `DATABASE_URL` | `postgres://smashpoint:smashpoint@localhost:5432/smashpoint` (default) |
| `AUTH_SECRET` | A random string of 32+ characters (`openssl rand -base64 32`) |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Your first admin (password ≥ 12 characters) |
| `SEED_DEMO_DATA` | `true` to load the demo facility (catalogue courts and a demo admin; optional) |
| `RAZORPAY_KEY_ID` / `_KEY_SECRET` / `_WEBHOOK_SECRET` | Test keys (`rzp_test_…`). Leave blank and the site runs but online booking is switched off |
| `CRON_SECRET` | `openssl rand -hex 24` (protects the scheduled-jobs endpoint) |

### Step 4 — Create the schema and starter data

```bash
npm run db:deploy
```

Expected output:

```
⏳ Applying migrations…
✅ Database schema is up to date
🌱 Loading the demo facility (catalogue courts, demo admin; no bookings)…
✅ Demo ready. Admin: admin@example.com / onthesol@123
```

On a real (non-demo) database this applies migrations, creates the courts and table with the rate card (Pickleball Court 2 as *coming soon*), and creates the admin from `ADMIN_EMAIL`/`ADMIN_PASSWORD`.

### Step 5 — Start the dev server

```bash
npm run dev
```

Open <http://localhost:3000>. The admin is at <http://localhost:3000/admin/login>.

![Home page](user-guide-images/u01-home.png)

> **Checks before pushing code:** `npm run typecheck && npm test && npm run build`.

---

## 4. The public website tour

The home page (`/`) is one long page; the white top navigation jumps between sections. Availability is read live from the database on every request. Each sport also has its own booking page, `/book/<sport>`.

### 4.1 Hero
"Sol To Success!" with **Book a Court** (top right and in the hero) and **View Courts**, plus a feature strip (online booking, live availability 6 AM – midnight, multiple sports, hourly or monthly).

### 4.2 Sports
One card per sport, each linking to that sport's booking page.

![Sports](user-guide-images/u02-sports.png)

### 4.3 Courts
A card per court with surface, live availability and prices. A *coming soon* court (Pickleball Court 2) is shown with a badge but can't be booked.

![Courts](user-guide-images/u03-courts.png)

### 4.4 Court rental pricing
The rate card read from the database: 1 hour, 2 hours (a package price), "3+ hours ₹X/hour" (each hour after the second adds half the 2-hour price, unless an admin sets its own packages) and monthly plans of 1/3/6/12 months (Monday–Saturday). No peak-hour surcharge.

![Rate card](user-guide-images/u04-rate-card.png)

### 4.5 About, coaching and contact
About the academy, the coaching strip (its **Enquire on WhatsApp** button opens a pre-filled WhatsApp chat) and contact details, all from `src/content/site.ts`.

![Coaching](user-guide-images/u05-coaching-contact.png)

### 4.6 Policies
**Privacy policy** and **Terms & conditions** are linked from the footer. There is deliberately no cancellation & refund policy page.

### 4.7 On a phone
The layout is fully responsive; the booking total and **Continue** stay in a bottom bar.

<p>
<img src="user-guide-images/u19-mobile-home.png" width="260" alt="Mobile home">
<img src="user-guide-images/u20-mobile-booking.png" width="260" alt="Mobile booking">
</p>

---

## 5. Booking a court — the full customer flow

The step-by-step version with every screenshot is [`USER_GUIDE.md`](USER_GUIDE.md). In short:

### Step 1 — Court and date
On `/book/<sport>` (or the home page's `#book`), pick a court and a date within the advance-booking window.

![Court](user-guide-images/u06-court.png)

### Step 2 — How to book
**Book by the hour**, or a **1 / 3 / 6 / 12-month** plan (the same one-hour slot every Monday–Saturday; booking for a month opens 3 days before it begins).

![Monthly plans](user-guide-images/u17-monthly.png)

### Step 3 — Time slots
One box per hour from 6 AM to midnight. Click a free hour, then a later one to select every hour in between; clicking the first or last selected hour removes it. The total updates at once, using `priceForSlots` — the same function the server charges with. If an offer covers the date (bookings of 2+ hours), the original price, discount and final amount are shown.

![Slots selected](user-guide-images/u09-slots-selected.png)

### Step 4 — Details and review
Name, email and mobile number, then a review of everything. **Pay ₹… securely** makes the server validate the request, **hold the slots for 10 minutes** (a PENDING booking under a court row lock), compute the amount and create the Razorpay order. Prices sent by the browser are ignored.

![Review](user-guide-images/u12-review.png)

### Step 5 — Payment
Razorpay Checkout opens. If it closes without a success callback (cancelled, failed, timed out or callback lost), the app asks Razorpay what happened: a captured payment is confirmed; otherwise the customer sees **Payment not completed** with **Try payment again** and **Choose another slot**. A hold is released only when Razorpay reports no successful or in-progress payment.

![Payment not completed](user-guide-images/u13-not-completed.png)

### Step 6 — Confirmation
After payment the server checks the signature **and** fetches the payment from Razorpay before confirming. The customer lands on a private link `/booking/SP-XXXXXX?t=<signature>` with the reference, **Add to calendar** and a print view.

![Confirmation](user-guide-images/u15-confirmed.png)

---

## 6. Admin dashboard walkthrough

The full staff guide with every screenshot is [`ADMIN_GUIDE.md`](ADMIN_GUIDE.md). Highlights:

- **Sign in** at `/admin/login` (demo after seeding: `admin@example.com` / `onthesol@123`). Rate-limited: 6 attempts per account / 20 per IP per 15 minutes.
- **Roles**: Administrators can do everything; Supervisors handle bookings (cancel without refund), read-only payments and their own password; courts, offers, media, staff and the activity log are administrator-only. Enforced on the server (`src/lib/permissions.ts`).
- **Overview**: live numbers, today's schedule, monthly rentals and latest bookings.

![Overview](admin-guide-images/a02-overview.png)

- **Bookings**: search, filter, open, cancel (with or without a Razorpay refund).
- **Courts**: status (Active, Coming soon, Maintenance, Inactive), prices, monthly plans, blocks, and the online booking hours shared by every court (6 AM – midnight).

![Court settings](admin-guide-images/a09-court-settings.png)

- **Offers & Discounts**: percentage off hourly bookings of 2+ hours within a date range, for all sports, one sport or one court; never stacked.

![Offers](admin-guide-images/a12-offers.png)

- **Payments**, **Staff Management**, **Activity Log** and **Account** (password).

### Admin CLI

```bash
npm run admin -- create <email> "<name>"   # create an administrator
npm run admin -- password <email>          # set a new password (signs out their sessions)
npm run admin -- deactivate <email>        # block sign-in
npm run admin -- list
```

---

## 7. How it works inside

### Booking status flow

```
PENDING → PAYMENT_INITIATED → PAID → CONFIRMED
                  └──────→ CANCELLED / REFUNDED / EXPIRED
```

### Request sequence

1. `GET /api/availability` (hourly, with each court's best offer for the date) or `GET /api/availability/monthly` (plans).
2. `POST /api/bookings` — validates, holds the slot (`createBookingHold`), creates the Razorpay order, returns Checkout parameters.
3. Razorpay Checkout collects payment in the browser.
4. `POST /api/payments/verify` — signature check + server-side fetch from Razorpay.
5. `recordCapture` (`src/server/payments/service.ts`) — **the only place a booking becomes PAID → CONFIRMED**. It is idempotent.
6. Backups if the browser never calls back: the Razorpay **webhook** (`/api/payments/webhook/razorpay`) and the **reconciliation job** confirm the payment. Duplicate callbacks and webhooks are ignored (idempotent).

### Double-booking is impossible, on two levels
- A court **row lock** inside `createBookingHold`.
- A PostgreSQL `EXCLUDE` constraint `bookings_no_overlap` (`drizzle/0001_booking_constraints.sql`).

Booking rules (any whole number of consecutive one-hour slots on the hour, within the booking hours — 6 AM to midnight by default; monthly plans in `src/lib/booking/monthly.ts`) live in `src/lib/booking/rules.ts` **and** in the `enforce_booking_rules` database trigger — change both together. The current overlap constraint covers monthly rentals too (`drizzle/0007_monthly_bookings.sql`).

### Pricing
`priceForSlots` / `priceForDuration` in `src/lib/booking/engine.ts` are the only price calculation: the court's 1-hour and 2-hour prices, optional packages for 3+ hours (`longer_prices`), otherwise each extra hour adds half the 2-hour price. Offer discounts (`src/lib/offers.ts`) are applied on top by the server. Prices live on the `courts` table, edited in `/admin/courts`.

### Scheduled jobs
`/api/cron/reminders` (needs `Authorization: Bearer $CRON_SECRET`) expires holds, reconciles payments, sends reminders and cleans up. It's called daily by Vercel Cron and every 30 minutes by the GitHub Actions workflow `scheduler.yml`. Slot correctness doesn't depend on it.

### Security
- Admin session: signed cookie `sp_session` + a database `sessions` row (revocable); `src/proxy.ts` only does an optimistic check, `getSession()` is authoritative.
- Public POST routes check same-origin and are rate-limited.
- Customer links are HMAC-signed with `AUTH_SECRET`.
- In production the server refuses to boot with a short/placeholder `AUTH_SECRET` or malformed Razorpay keys.

---

## 8. Razorpay payments setup

1. Create a Razorpay account and switch the dashboard to **Test mode**.
2. **Account & Settings → API Keys** → generate keys. Put `RAZORPAY_KEY_ID` (`rzp_test_…`) and `RAZORPAY_KEY_SECRET` in `.env`.
3. **Webhooks** → add `https://<your-site>/api/payments/webhook/razorpay` with a secret (→ `RAZORPAY_WEBHOOK_SECRET`) and these events: `payment.authorized`, `payment.captured`, `payment.failed`, `order.paid`, `refund.processed`, `refund.failed`.
4. For local webhook testing, expose your dev server with a tunnel (e.g. ngrok) and use that URL.
5. Use Razorpay's test cards/UPI to make a payment; check it under **Admin → Payments**.
6. Going live: replace with `rzp_live_…` keys and the live webhook. Never expose the key secret to the browser.

---

## 9. Testing

```bash
npm run typecheck          # TypeScript (runs next typegen first)
npm test                   # unit tests (pure logic, Vitest)

# Integration tests (drop + re-migrate their database; name must contain "test")
TEST_DATABASE_URL=postgres://smashpoint:smashpoint@localhost:5432/smashpoint_test npm run test:integration

# End-to-end browser tests (starts next dev on :3100 with a fake Razorpay)
E2E_DATABASE_URL=postgres://smashpoint:smashpoint@localhost:5432/smashpoint_e2e_test npx playwright test
```

Single test file: `npx vitest run src/lib/booking/engine.test.ts`. CI (`.github/workflows/ci.yml`) runs all of these.

---

## 10. Deploying to production

Full detail is in [`DEPLOYMENT.md`](DEPLOYMENT.md). Summary:

### Option A — Vercel + Neon (recommended)
1. Create a Neon Postgres database; copy the **pooled** connection string.
2. Import the repo into Vercel.
3. Set environment variables: `DATABASE_URL`, `AUTH_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `NEXT_PUBLIC_SITE_URL`, Razorpay keys, `CRON_SECRET` (and optionally `RESEND_API_KEY`, `EMAIL_FROM`).
4. Deploy. The build runs `vercel-build` = `db:deploy && next build`: migrations and first-run setup happen automatically.
5. Add the Razorpay webhook pointing at your production URL.
6. In GitHub repo secrets set `APP_URL` and `CRON_SECRET` so `.github/workflows/scheduler.yml` calls the jobs endpoint every 30 minutes.

### Option B — Docker (Railway, Render, Fly.io, Cloud Run, VPS)
```bash
docker build -t smashpoint .
docker run -p 3000:3000 --env-file .env smashpoint
```
The image runs a bundled `deploy.cjs` (migrations + setup) before starting `server.js`.

### After the first deploy
1. Open `/admin/login` and sign in with `ADMIN_EMAIL` / `ADMIN_PASSWORD`.
2. Check **Courts** — prices and booking hours.
3. Set the registered business name (`legalName`) in `src/content/site.ts` once the academy provides it.
4. Make a test booking with Razorpay test keys, then refund it from the admin.
5. Hit `/api/health` — it should return `{"ok":true,"db":"up"}`.

---

## 11. Daily operations and troubleshooting

| Task | How |
| --- | --- |
| Change a price | Admin → Courts → court → edit rate card |
| Run a discount | Admin → Offers & Discounts → Create New Offer |
| Add a staff member | Admin → Staff Management (or the CLI below) |
| Close a court for maintenance | Admin → Courts → court → add block |
| Cancel a booking | Admin → Bookings → booking → Cancel (or Cancel and refund) |
| Add another admin | `npm run admin -- create <email> "<name>"` |
| Forgot admin password | Another administrator resets it in Staff Management, or `npm run admin -- password <email>` |
| Locked out by sign-in rate limit | Clear the `rate_limits` table |
| Reset a dev database | `npm run db:reset` (refuses when `NODE_ENV=production`) |

| Symptom | Likely cause |
| --- | --- |
| Whole deployment returns 500 | `AUTH_SECRET` too short/placeholder or malformed Razorpay keys (`src/lib/env-check.ts`) — check the logs at startup |
| "Online booking is switched off" | Razorpay keys missing |
| Build fails: `DATABASE_URL` missing | Set any `postgres://` URL — build never connects |
| Slot stays "held" | Hold expires after 10 min by itself; the cron job also releases it |
| Paid but booking not confirmed | Check webhook configuration; the reconciliation job confirms it within 30 minutes |
| `btree_gist` error on migrate | Use a Postgres host that allows the extension (Neon, Supabase, RDS, Render do) |
