import path from "node:path";
import { test as base } from "@playwright/test";
import { Pool } from "pg";
import { dayFromToday, expect, freshBookingWindow, test } from "./fixtures";
import { E2E } from "../../playwright.config";

/**
 * The website additions: launch poster, offers bar, About, map, the Media Gallery (uploads go to
 * the local fake of Vercel Blob) and the supervisor's restricted access.
 */
test.describe.configure({ mode: "serial" });

const IMAGES = path.join(__dirname, "../../src/assets/images");

async function signIn(page: import("@playwright/test").Page, who: { email: string; password: string }) {
  await page.goto("/admin/login");
  await page.getByLabel("Email").fill(who.email);
  await page.getByLabel("Password").fill(who.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/admin$/);
}

// Without the shared fixture, so the poster isn't closed automatically.
base("launch poster: shown on the first visit only, the whole image, remembered once closed", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  const poster = page.getByTestId("promo-poster");
  await expect(poster).toBeVisible();
  const img = poster.getByRole("img", { name: /website launch offer: 50% off from the 2nd hour/ });
  await expect(img).toBeVisible();
  // The supplied poster, uncropped: its full 1672 × 941 image at its own aspect ratio.
  const shape = await img.evaluate((el: HTMLImageElement) => ({ w: el.naturalWidth, h: el.naturalHeight, ratio: el.clientWidth / el.clientHeight, fit: getComputedStyle(el).objectFit }));
  expect(shape.w).toBeGreaterThan(0);
  expect(Math.abs(shape.ratio - 1672 / 941)).toBeLessThan(0.02);
  expect(shape.fit).not.toBe("cover");
  await poster.getByRole("button", { name: "Close offer poster" }).click();
  await expect(poster).toBeHidden();

  // Not again: internal navigation, a reload, another page.
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Pricing", exact: true }).click();
  await page.reload();
  await page.goto("/book/badminton");
  await page.waitForTimeout(1200);
  await expect(page.getByTestId("promo-poster")).toHaveCount(0);

  // A new visitor sees it; "Continue to website" also dismisses it.
  const fresh = await browser.newContext();
  const other = await fresh.newPage();
  await other.goto("/");
  await other.getByTestId("promo-poster").getByRole("button", { name: "Continue to website" }).click();
  await expect(other.getByTestId("promo-poster")).toBeHidden();
  await other.reload();
  await other.waitForTimeout(1200);
  await expect(other.getByTestId("promo-poster")).toHaveCount(0);
  await fresh.close();
  await context.close();
  expect(errors).toEqual([]);
});

test("offers bar: only active, current, non-archived offers; the best one is charged", async ({ page, request, consoleErrors }) => {
  const pool = new Pool({ connectionString: process.env.E2E_DATABASE_URL, max: 1 });
  const today = dayFromToday(0);
  const tomorrow = dayFromToday(1);
  const sport = (await pool.query("SELECT id FROM sports WHERE slug = 'badminton'")).rows[0].id as string;
  const ids: string[] = [];
  const add = async (name: string, values: { type: "PERCENT" | "FIXED"; bps?: number; amount?: number; from: string; until: string; active?: boolean; archived?: boolean; sportId?: string }) => {
    const r = await pool.query(
      `INSERT INTO offers (name, discount_type, discount_bps, amount_off, valid_from, valid_until, scope, sport_id, is_active, archived_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [name, values.type, values.bps ?? null, values.amount ?? null, values.from, values.until, values.sportId ? "SPORT" : "ALL", values.sportId ?? null, values.active ?? true, values.archived ? new Date() : null],
    );
    ids.push(r.rows[0].id);
  };
  try {
    await page.goto("/");
    await expect(page.getByTestId("offer-ticker")).toHaveCount(0); // none yet: no bar

    await add("Launch Fifty", { type: "PERCENT", bps: 5000, from: today, until: tomorrow });
    await add("Badminton Hundred", { type: "FIXED", amount: 10_000, from: today, until: tomorrow, sportId: sport });
    await add("Old Offer", { type: "PERCENT", bps: 3000, from: dayFromToday(-10), until: dayFromToday(-1) });
    await add("Paused Offer", { type: "PERCENT", bps: 3000, from: today, until: tomorrow, active: false });
    await add("Archived Offer", { type: "FIXED", amount: 20_000, from: today, until: tomorrow, archived: true });
    await add("Later Offer", { type: "PERCENT", bps: 1000, from: dayFromToday(3), until: dayFromToday(5) });

    await page.reload();
    const ticker = page.getByTestId("offer-ticker");
    await expect(ticker).toBeVisible();
    await expect(ticker).toContainText("Launch Fifty");
    await expect(ticker).toContainText("50% OFF");
    await expect(ticker).toContainText("from the 2nd hour on 2+ hour bookings");
    await expect(ticker).toContainText("Badminton Hundred");
    await expect(ticker).toContainText("₹100 OFF");
    for (const hidden of ["Old Offer", "Paused Offer", "Archived Offer", "Later Offer"]) await expect(ticker).not.toContainText(hidden);
    // Above the navigation, which still works; the marquee can be paused.
    const [bar, nav] = await Promise.all([ticker.boundingBox(), page.getByRole("navigation", { name: "Main" }).boundingBox()]);
    expect(bar!.y + bar!.height).toBeLessThanOrEqual(nav!.y + 1);
    const pause = ticker.getByRole("button", { name: /pause/i });
    await pause.click();
    await expect(ticker.getByRole("button", { name: /play|resume/i })).toHaveAttribute("aria-pressed", "true");

    // Badminton Court 1, 3 hours tomorrow: 50% off the 2nd hour onwards (₹500 + ₹250 + ₹250 = ₹1,000) beats ₹100.
    await freshBookingWindow();
    const avail = await (await request.get(`/api/availability?date=${tomorrow}&duration=60&court=badminton-court-1`)).json();
    const res = await request.post("/api/bookings", {
      headers: { Origin: new URL(page.url()).origin },
      data: { courtId: avail.courts[0].courtId, date: tomorrow, startMinute: 7 * 60, duration: 180, name: "Offer Check", email: "offer@example.com", phone: "9876543210" },
    });
    expect(res.status()).toBe(201);
    expect(await res.json()).toMatchObject({ subtotal: 150_000, discount: 50_000, amount: 100_000, offer: { name: "Launch Fifty", discountType: "PERCENT" } });
    // One hour: never discounted.
    const one = await request.post("/api/bookings", {
      headers: { Origin: new URL(page.url()).origin },
      data: { courtId: avail.courts[0].courtId, date: tomorrow, startMinute: 12 * 60, duration: 60, name: "Offer Check", email: "offer@example.com", phone: "9876543210" },
    });
    expect(await one.json()).toMatchObject({ subtotal: 50_000, discount: 0, amount: 50_000 });

    // Deactivated: the bar disappears.
    await pool.query("UPDATE offers SET is_active = false WHERE id = ANY($1)", [ids]);
    await page.reload();
    await expect(page.getByTestId("offer-ticker")).toHaveCount(0);
  } finally {
    await pool.query("UPDATE offers SET is_active = false WHERE id = ANY($1)", [ids]);
    await pool.end();
  }
  expect(consoleErrors).toEqual([]);
});

test("about, founder, map and directions", async ({ page, consoleErrors }) => {
  await page.goto("/");
  const about = page.locator("#about");
  for (const text of ["ABOUT ON THE SOL", "More Than Just a Place to Play.", "THE VISION", "MEET THE FOUNDER", "Darshan Baphna", "Founder, On The Sol"]) {
    await expect(about).toContainText(text);
  }
  await expect(page.locator("#coaching")).toContainText("state certified");
  // The founder's own photograph, loaded and optimised by next/image.
  const photo = about.getByRole("img", { name: "Darshan Baphna, Founder, On The Sol" });
  await photo.scrollIntoViewIfNeeded();
  await expect(photo).toBeVisible();
  await expect.poll(() => photo.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
  expect(await photo.getAttribute("src")).toMatch(/\/_next\/image\?url=.*founder-darshan-baphna/);

  const map = page.getByTestId("location-map");
  await expect(map.locator("iframe")).toHaveAttribute("src", /^https:\/\/www\.google\.com\/maps\/embed\?pb=/);
  await expect(map.locator("iframe")).toHaveAttribute("loading", "lazy");
  const directions = page.getByTestId("get-directions");
  await expect(directions).toBeVisible();
  await expect(directions).toHaveAttribute("href", "https://www.google.com/maps/dir/?api=1&destination=19.9887745%2C72.7505549&travelmode=driving");
  await expect(directions).toHaveAttribute("target", "_blank");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  expect(consoleErrors.filter((e) => !/google|gstatic/i.test(e))).toEqual([]);
});

test("supervisor: no courts, offers or media — menu, direct URLs and upload API", async ({ page }) => {
  await signIn(page, E2E.supervisor);
  const menu = page.getByRole("navigation").filter({ hasText: "Overview" }).first();
  await expect(menu.getByRole("link", { name: "Bookings" })).toBeVisible();
  for (const hidden of ["Courts", "Offers & Discounts", "Media Gallery", "Staff Management"]) await expect(page.getByRole("link", { name: hidden, exact: true })).toHaveCount(0);
  for (const url of ["/admin/courts", "/admin/courts/badminton-court-1", "/admin/offers", "/admin/media"]) {
    await page.goto(url);
    await expect(page).toHaveURL(/\/admin$/);
  }
  // No upload token for a supervisor.
  const res = await page.request.post("/admin/media/upload", {
    headers: { Origin: new URL(page.url()).origin },
    data: { type: "blob.generate-client-token", payload: { pathname: "gallery/photos/x.webp", clientPayload: JSON.stringify({ contentType: "image/webp" }), multipart: false } },
    maxRedirects: 0,
  });
  expect(res.status()).not.toBe(200);
  expect(await res.text()).not.toContain("clientToken");
});

test("media gallery: upload, publish, reorder, unpublish and delete; the public gallery follows", async ({ page, request, consoleErrors }) => {
  await signIn(page, E2E.admin);
  await page.getByRole("link", { name: "Media Gallery" }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Media Gallery" })).toBeVisible();

  // Unsafe files are refused before anything is sent.
  const input = page.getByTestId("media-file-input");
  await input.setInputFiles({ name: "notes.svg", mimeType: "image/svg+xml", buffer: Buffer.from("<svg/>") });
  await expect(page.getByText("notes.svg: only JPG, PNG, WebP or AVIF photos and MP4 or WebM videos can be uploaded.")).toBeVisible();

  await input.setInputFiles([path.join(IMAGES, "facility-hall.webp"), path.join(IMAGES, "hero-court.webp")]);
  await page.getByLabel("Caption for facility-hall.webp").fill("The hall at night");
  await page.getByLabel("Alternative text for facility-hall.webp").fill("Floodlit badminton court");
  await page.getByLabel("Caption for hero-court.webp").fill("Centre court");
  await page.getByTestId("media-upload-button").click();
  await expect(page.getByText("2 files uploaded and published.")).toBeVisible();
  const library = page.getByTestId("media-item");
  await expect(library).toHaveCount(2);
  await expect(library.first()).toContainText("The hall at night");
  await expect(library.first()).toContainText("Alt: Floodlit badminton court");

  // Public: home gallery, nav link and the /gallery page.
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Gallery", exact: true })).toBeVisible();
  const photos = page.locator("#gallery").getByTestId("gallery-photo");
  await expect(photos).toHaveCount(2);
  await expect(page.locator("#gallery").getByRole("img", { name: "Floodlit badminton court" })).toBeVisible();
  await photos.first().click();
  await expect(page.getByRole("dialog")).toContainText("The hall at night");
  await page.keyboard.press("Escape");

  // Reorder, unpublish one: the website follows.
  await page.goto("/admin/media");
  await library.nth(1).getByRole("button", { name: "Move earlier" }).click();
  await expect(library.first()).toContainText("Centre court");
  await library.first().getByRole("button", { name: "Unpublish" }).click();
  await expect(library.first().getByRole("button", { name: "Publish" })).toBeVisible();
  await page.goto("/gallery");
  await expect(page.getByTestId("gallery-photo")).toHaveCount(1);
  await expect(page.locator("main")).not.toContainText("Centre court");

  // Delete both: the files are gone from storage and the gallery disappears.
  await page.goto("/admin/media");
  for (let i = 0; i < 2; i++) {
    await library.first().getByRole("button", { name: "Delete" }).click();
    await page.getByRole("button", { name: "Delete permanently" }).click();
    await expect(library).toHaveCount(1 - i);
  }
  const state = await (await request.get(`${E2E.fakeBlob}/__test/state`)).json();
  expect(state.blobs).toEqual([]);
  await page.goto("/");
  await expect(page.locator("#gallery")).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Gallery", exact: true })).toHaveCount(0);
  expect(consoleErrors).toEqual([]);
});
