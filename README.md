# On The Sol Sports Academy — court booking

A multi-sport academy website with the academy's published rate card, live court availability,
Razorpay checkout and an admin dashboard. Badminton, pickleball, basketball and table tennis
(sports come from the database, so more can be added) are booked online by the hour — any number
of consecutive one-hour slots from 6 AM to midnight — or on 1, 3, 6 or 12-month plans
(Monday–Saturday). Admins can run percentage offers on hourly bookings.

Built with **Next.js 16 (App Router) · TypeScript · Tailwind CSS v4 · PostgreSQL · Drizzle ORM ·
Razorpay**. (The repository and package keep their original technical name, `smashpoint`.)

| Home | Booking | Admin |
| --- | --- | --- |
| ![Home](docs/screenshots/home.jpg) | ![Booking](docs/screenshots/booking.jpg) | ![Admin overview](docs/screenshots/admin.jpg) |

| Booking on a phone | Confirmation |
| --- | --- |
| ![Mobile booking](docs/screenshots/booking-mobile.jpg) | ![Confirmation](docs/screenshots/confirmation.jpg) |

<sub>Screenshots from a local test run: Razorpay test mode with the test stand-in for Checkout
(`tests/fake-razorpay.ts`) and a test customer. No live payment was made.</sub>

## What it does

**Public site** (`/`) — forest green, sun orange and warm cream: a "Sol to Success" hero with
the main actions and a feature strip, a card per sport (sports come from the database, so the
site never assumes a fixed number), live court availability, the full
**court rental rates** section (hourly and monthly, from the database — a table on desktop, cards
on phones), about the academy with its coaching credentials, the booking flow, contact details,
and policy pages. No account is needed to book. Above the navigation a sliding **offers bar**
lists the offers that are live today (hidden when there are none); a **launch poster** greets
first-time visitors once (dismissal remembered per poster image); the About section carries the
academy's story, vision and founder; the **Gallery** (`#gallery` on the home page and `/gallery`)
shows the photos and videos staff publish; Contact has a Google map of the academy with a
**Get Directions** button.

**Booking flow** — sport (each sport also has its own page, `/book/<sport>`) → court (with
surface, live availability and prices; "coming soon" courts are shown but can't be chosen) →
date → by the hour (click any run of free one-hour slot boxes) or a 1, 3, 6 or 12-month plan →
6:00 AM – 12:00 AM; monthly plans run over the upcoming calendar month(s) with a daily 1-hour slot (Monday–Saturday, free on every playing day) →
name, email, mobile → summary → pay with Razorpay → confirmation page with reference, calendar
file and print view. Monthly booking for a month opens 3 days before it begins (Asia/Kolkata); a
multi-hour booking reserves every hour, so the next booking can start when it ends. Hourly and
monthly bookings can never overlap (checked by the service and by a PostgreSQL EXCLUDE
constraint). Any "Book now" on the page pre-selects its sport or
court (`/?sport=pickleball#book`, `/?court=badminton-court-1#book`). Booked, held, blocked and
past slots are shown with their reason.

**Pricing** — every court has an exact one-hour and two-hour price (the two-hour price is a
package price, not twice the hourly price) and optional monthly plan prices. The same price
applies at every time of day — there is no peak surcharge. Prices are integer paise, edited in
`/admin/courts`, and the server always computes the amount charged.

| Rate card (₹) | 1 hour | 2 hours | 1 month | 3 months | 6 months | 12 months |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Badminton Court 1 – Green Mat (5 mm) | 500 | 900 | 7,000 | 19,500 | 37,500 | 72,000 |
| Badminton Court 2 – Wooden Finish (2.5 mm) | 400 | 700 | 6,000 | 16,500 | 31,500 | 60,000 |
| Pickleball (paddle included; ball purchased separately) | 400 | 700 | 5,500 | 15,000 | 27,500 | 50,000 |
| Basketball | 700 | 1,300 | 7,000 | 19,500 | 37,500 | 72,000 |

**Payments** — the server validates the slot, holds it for 10 minutes and creates a Razorpay
order; Checkout collects the payment; the server verifies the signature *and* fetches the
payment from Razorpay (order, amount, currency, status) before confirming. Webhooks and a
scheduled reconciliation job confirm payments whose browser callback never arrived. Everything
is idempotent; late or duplicate payments are refunded automatically.

**Offers** — percentage or fixed-amount (₹) discounts, set by an administrator under
*Offers & Discounts*. They apply only to hourly bookings of 2+ hours and only to the 2nd hour
onwards: the first hour is always full price (Badminton Court 1 at 50% → 2 h ₹700, 3 h ₹925,
4 h ₹1,150; ₹100 off → ₹800, ₹1,250, ₹1,700). A fixed amount comes off once per booking, never
more than the 2nd-hour-onwards amount, and at least ₹1 is always payable. Offers never stack: the
one that saves the customer the most wins. The server computes the price and stores the base
amount, discount type and value, discount and final amount on the booking.

**Admin** (`/admin`, one login, no public sign-up) — overview from real data (today's and
upcoming bookings, confirmed, pending payments, cancellations, amount collected), a day schedule
for all courts, booking search and detail with explicit *cancel* or *cancel and refund*,
per-court blocking for maintenance/events (never over an existing booking), each court's status,
surface and rate card (1 h, 2 h, monthly plans), the online booking hours, payments, password
change, offers, the **Media Gallery** (upload, caption, alt text, reorder, publish/unpublish,
delete), staff and the activity log. Supervisors see the overview, bookings (cancel without
refund), payments and their own password; courts, offers, media, staff and the activity log are
administrator-only (enforced by the proxy, every page and every server action).

## Booking rules

| Rule | Where it's enforced |
| --- | --- |
| 2 badminton, 2 pickleball, 1 basketball court (stable slugs) | catalogue (`scripts/lib/catalogue.ts`) |
| Bookings within the online booking hours (setting; default 6:00 AM – 12:00 AM (midnight)) | `src/lib/booking/rules.ts` + DB trigger (both read the `booking` settings row) |
| 1- or 2-hour bookings, starting on the hour | rules + DB trigger |
| Price = the court's 1-hour or 2-hour rate-card price, at any time of day | booking engine (`priceForDuration`), computed on the server |
| No overlapping active bookings on the same court | court row lock + `bookings_no_overlap` EXCLUDE constraint |
| Unpaid holds expire (10 min) and stop blocking the slot | booking service + scheduled job |
| Only verified payments confirm a booking | payment service |
| Price, end time and status are computed on the server | booking service (browser input is ignored) |
| No past dates; up to 30 days ahead | booking service |

The pure rules module is shared by the UI and the server; PostgreSQL enforces the same rules as
a backstop (`drizzle/0005_rental_pricing.sql`), so no code path can store a rule-breaking
booking. There is no sport-specific closure: a confirmed recurring closure (for example academy
sessions) is created as court blocks in `/admin/courts`.

## Quick start

Requirements: Node.js ≥ 20.9 and PostgreSQL 14+ (16 recommended).

```bash
docker compose up -d                      # or point DATABASE_URL at any Postgres
npm install
cp .env.example .env                      # set AUTH_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD
npm run db:deploy                         # migrations + the courts and rate card + your admin account
npm run dev                               # http://localhost:3000  ·  admin: /admin/login
```

Without Razorpay keys the site works but online booking shows as unavailable. Add **test** keys
(`rzp_test_…`) to `.env` to try payments; see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#razorpay).

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | yes | PostgreSQL connection string |
| `AUTH_SECRET` | yes | signs admin sessions and customers' booking links (≥ 32 random characters) |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | for payments | Razorpay API keys (server-side; only the key id reaches the browser) |
| `RAZORPAY_WEBHOOK_SECRET` | recommended | verifies Razorpay webhooks |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | first deploy | creates the first administrator |
| `CRON_SECRET` | recommended | protects `/api/cron/reminders` (hold expiry, reconciliation, reminders) |
| `NEXT_PUBLIC_SITE_URL` | production | public URL for metadata and email links |
| `RESEND_API_KEY`, `EMAIL_FROM` | recommended | PDF receipt to the customer and booking notification to the owner after each verified payment; reminders and refund notices. `EMAIL_FROM` must be on a domain verified in Resend |
| `BOOKING_NOTIFICATION_EMAIL` | optional | where owner booking notifications go (default `onthesol74@gmail.com`) |
| `BLOB_READ_WRITE_TOKEN` | for the gallery | Vercel Blob store token: uploads go straight from the admin's browser to Blob (never through the app or its filesystem). Without it the Media Gallery shows "storage not configured" and the public gallery stays hidden. On Vercel it is set automatically when you connect a Blob store to the project |
| `VERCEL_BLOB_API_URL`, `NEXT_PUBLIC_VERCEL_BLOB_API_URL` | tests only | point the Blob SDK at the local stand-in `tests/fake-blob.ts`; never set them in production |
| `SEED_DEMO_DATA` | demo only | load the demo facility into an empty database |

## Commands

| Command | |
| --- | --- |
| `npm run dev` · `build` · `start` | Next.js |
| `npm run typecheck` · `npm test` | types · unit tests (pure logic) |
| `TEST_DATABASE_URL=… npm run test:integration` | services against a real, disposable Postgres + fake Razorpay and Resend APIs |
| `E2E_DATABASE_URL=… npx playwright test` | browser tests, desktop and mobile |
| `npm run db:deploy` | release step: migrations, then first-run setup |
| `npm run db:migrate` · `db:generate` · `db:studio` | Drizzle |
| `npm run admin -- create <email> "Name"` · `password <email>` · `deactivate <email>` · `list` | administrator accounts |
| `npm run db:seed` / `db:reset` | demo data (refuses to wipe a non-demo database) |

## Project structure

```
src/app/(site)/          public pages: home, booking confirmation, policies
src/app/admin/           /admin/login and the admin dashboard
src/app/api/             availability, bookings, payment verify/webhook, cron, health
src/components/          home, booking wizard, admin, ui primitives, motion helpers
src/content/site.ts      academy name, motto and contact details (placeholders to replace)
src/content/sports.ts    how each sport is presented (copy, imagery, pickleball notice)
src/lib/pricing.ts       rate-card rows built from the courts' prices (shared by UI and JSON-LD)
src/lib/booking/         pure rules + availability engine (shared by UI and server)
src/server/services/     bookings (holds under a court lock), admin, scheduled jobs
src/server/payments/     Razorpay client + payment lifecycle
src/server/auth/         admin sessions (scrypt passwords, revocable sessions)
src/assets/images/       3D-rendered sports imagery (illustrative)
src/assets/brand/        the academy's original logo (on-the-sol-logo.webp, used unmodified)
drizzle/                 migrations (0001 EXCLUDE constraint, 0004 archive, 0005 rate card + rules trigger)
scripts/                 release step, setup, demo seed, admin CLI
tests/                   integration + Playwright E2E, fake Razorpay API
```

## Testing

- **Unit** (`npm test`): the rate card (exact 1 h / 2 h / monthly prices per court, badminton
  surface mapping, shared pickleball tariff), no peak surcharge at any hour, booking hours and
  their normalisation (same check as the trigger), durations, availability engine, Razorpay
  signature checks and webhook parsing, production config checks.
- **Integration** (`npm run test:integration`): real PostgreSQL — catalogue and rate card, the
  one-time catalogue upgrade (keeps admin edits), server-side prices for every court and
  duration, every booking rule, configurable hours in the database trigger, 12 simultaneous requests for one slot (exactly one wins), overlapping
  1-/2-hour races, hold expiry and release, payment verification, forged signatures, amount
  tampering, authorized-then-captured payments, failed payments, late payments (refunded or
  re-activated), idempotency, reconciliation, refunds (immediate and pending), admin blocks.
- **End-to-end** (`npx playwright test`): the real UI on desktop and a phone viewport — the
  multi-sport home page and rate card, sport pre-selection, book and pay at the published
  price, abandoned checkout, webhook confirmation, tampered prices,
  access-token checks, admin sign-in/cancel-and-refund/sign-out, old routes, and that no secret
  reaches the browser.

Integration and E2E tests use `tests/fake-razorpay.ts`, a local stand-in for the parts of
Razorpay's API the app calls; it signs payments exactly as Razorpay documents, so the app's real
verification code runs. The override (`RAZORPAY_API_BASE_URL`) is ignored in production builds.
These tests don't replace a test-mode payment with real Razorpay keys before going live.

## Things to confirm with the academy before launch

- `src/content/site.ts`: phone, email, address, map search text, legal name and opening hours
  are `[placeholders]` (shown as such on the site and never linked) because the rate card
  doesn't include them. Monthly-plan and coaching "Enquire" buttons use the email (or phone)
  once it is set, and the contact section until then.
- **Online booking hours** (default 6 AM – 12 AM midnight) — set the confirmed hours in `/admin/courts`.
- **Badminton academy sessions** — the earlier demo closed badminton 5–7 PM; it's no longer
  enforced. If the academy confirms a closure, add it as blocks in `/admin/courts`.
- **Number of pickleball courts** — the booking system has two; the site doesn't advertise a
  count until it is confirmed.
- The bracketed sections of the policy pages (facility rules, data retention). There is no
  public cancellation & refund policy (removed on purpose; don't add one without the academy).
- Rate card values in `/admin/courts` (set from the academy's rate card; verify before launch).

The court images are illustrative 3D renders made for this project, not photos of the
facility (Court 2's render was recoloured to show its wooden finish); replace them with real
photography when available (`src/assets/images`). The logo in `src/assets/brand` is the academy's
original artwork, shown unmodified by `src/components/brand/wordmark.tsx` (on a white tile over
green backgrounds). The Table Tennis image is an illustrative render too.

## Upgrading from the academy-management version

Migration `0004` keeps all bookings and payments, moves the removed features' tables
(students, coaches, attendance, memberships, events, …) into the `legacy_archive` schema instead
of deleting them, and deactivates non-admin accounts. See
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#upgrading-a-database-from-the-earlier-academy-app).
