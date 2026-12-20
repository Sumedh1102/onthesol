import { chooseSlot, pickSlots, dayFromToday, expect, fillDetails, freshBookingWindow, test, webhookSignature } from "./fixtures";
import { Pool } from "pg";
import { fakePay } from "../fake-razorpay";
import { E2E } from "../../playwright.config";
import { fakeResend } from "../fake-resend";

const D2 = dayFromToday(2);
const D3 = dayFromToday(3);

test.describe.configure({ mode: "serial" });

test("home page: hero, sports, live courts, rate card, no errors or overflow", async ({ page, consoleErrors }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Sol to\s*Success/i);
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: "Book a Court", exact: true })).toBeVisible();
  for (const label of ["Home", "Sports", "Our Courts", "Pricing", "About", "Contact"]) await expect(nav.getByRole("link", { name: label, exact: true })).toBeVisible();
  await expect(page.locator("#top").getByRole("link", { name: "View Courts" })).toBeVisible();
  // White navigation bar with dark text.
  const header = page.locator("header").first();
  expect(await header.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(255, 255, 255)");
  expect(await nav.getByRole("link", { name: "Sports", exact: true }).evaluate((el) => getComputedStyle(el).color)).not.toBe("rgb(255, 255, 255)");

  // Sports come from the database: one card each, no fixed count in the copy.
  await expect(page.locator("#sports")).toContainText("Multiple Sports. One Destination.");
  await expect(page.locator("main")).not.toContainText(/Three sports/i);
  await expect(page.locator("#sports > div > ul > li")).toHaveCount(4);
  await expect(page.locator("#sport-pickleball")).toContainText("Paddle included. Ball needs to be purchased separately.");
  // Table Tennis is open: its own card with a picture, from-price and booking link.
  const tableTennis = page.locator("#sport-table-tennis");
  await expect(tableTennis).toContainText("Table Tennis");
  await expect(tableTennis).not.toContainText(/coming soon/i);
  await expect(tableTennis).toContainText("₹400");
  await expect(tableTennis.locator("img")).toHaveCount(1);
  await expect(tableTennis.getByRole("link", { name: /^Book Table Tennis/ })).toBeVisible();

  // The original logo, in the header and the footer.
  await expect(page.locator("header").getByRole("img", { name: "On The Sol Sports Academy" })).toBeVisible();
  await expect(page.locator("footer").getByRole("img", { name: "On The Sol Sports Academy" })).toBeVisible();

  const cards = page.locator("#courts article");
  await expect(cards).toHaveCount(6);
  for (const name of ["Badminton Court 1", "Badminton Court 2", "Pickleball Court 1", "Pickleball Court 2", "Basketball Court 1", "Table Tennis Table 1"]) {
    await expect(page.locator("#courts").getByRole("heading", { name })).toBeVisible();
  }
  // Pickleball Court 2 is listed with a Coming Soon badge and can't be booked; Court 1 can.
  const soon = cards.filter({ has: page.getByRole("heading", { name: "Pickleball Court 2" }) });
  await expect(soon).toContainText(/coming soon/i);
  await expect(soon.getByRole("button", { name: /Pickleball Court 2 — coming soon/ })).toBeDisabled();
  await expect(soon.getByRole("link", { name: /^Book/ })).toHaveCount(0);
  await expect(cards.filter({ has: page.getByRole("heading", { name: "Pickleball Court 1" }) }).getByRole("link", { name: "Book Pickleball Court 1" })).toBeVisible();
  await expect(page.locator("#courts article img")).toHaveCount(6);
  for (const img of await page.locator("#courts article img").all()) expect(await img.evaluate((el: HTMLImageElement) => el.naturalWidth > 0 || !el.complete)).toBe(true);

  // The rate card: exact published prices, hourly and monthly.
  const table = page.locator("#pricing table");
  await expect(table.locator("tbody tr")).toHaveCount(5);
  const rows: [RegExp, string[]][] = [
    [/Green Mat/, ["₹500", "₹1,000", "₹7,000", "₹19,500", "₹37,500", "₹72,000"]],
    [/Wooden Finish/, ["₹400", "₹800", "₹6,000", "₹16,500", "₹31,500", "₹60,000"]],
    [/Pickleball/, ["₹400", "₹800", "₹5,500", "₹15,000", "₹27,500", "₹50,000"]],
    [/Basketball/, ["₹700", "₹1,400", "₹7,000", "₹19,500", "₹37,500", "₹72,000"]],
    [/Table Tennis/, ["₹400", "₹800", "₹4,500", "₹12,500", "₹24,000", "₹45,000"]],
  ];
  for (const [label, prices] of rows) {
    const cells = await table.locator("tbody tr", { has: page.getByRole("rowheader", { name: label }) }).locator("td").allInnerTexts();
    expect(cells.slice(0, 6).map((c) => c.split("\n")[0]!.trim())).toEqual(prices);
  }
  for (const note of ["Monthly rentals are valid from Monday to Saturday.", "Timings and availability are subject to change.", "Advance booking is recommended.", "Terms and conditions apply."]) {
    await expect(page.locator("#pricing")).toContainText(note);
  }
  await expect(page.locator("#coaching")).toContainText("state certified");
  const coaching = page.locator("#coaching").getByRole("link", { name: "Enquire on WhatsApp" });
  await expect(coaching).toHaveAttribute("href", /^https:\/\/wa\.me\/918007655554\?text=.*coaching/);
  await expect(coaching).toHaveAttribute("target", "_blank");

  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await expect(page.getByRole("link", { name: "Privacy policy" })).toBeVisible();
  // There is no cancellation & refund policy: no link anywhere and no page.
  await expect(page.getByRole("link", { name: /cancellation/i })).toHaveCount(0);
  expect((await page.request.get("/cancellation-policy")).status()).toBe(404);
  expect(await (await page.request.get("/sitemap.xml")).text()).not.toContain("cancellation");

  // Email and social links in the contact section and the footer.
  for (const area of [page.locator("#contact"), page.locator("footer")]) {
    await expect(area.locator('a[href="mailto:onthesol74@gmail.com"]').first()).toBeVisible();
    for (const [name, href] of [
      ["Instagram", "https://www.instagram.com/onthesol_sportsacademy?hvrq=MW13cmkyeW54eWpkOQ=="],
      ["Facebook", "https://www.facebook.com/share/1FgzMoKBxt/"],
    ]) {
      const link = area.getByRole("link", { name: new RegExp(`On The Sol on ${name}`) });
      await expect(link).toHaveAttribute("href", href);
      await expect(link).toHaveAttribute("target", "_blank");
      await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
  }
  expect(consoleErrors).toEqual([]);
});

test("sports open their own booking page; book buttons pre-select the court; hours 6 AM – midnight", async ({ page, request }) => {
  await page.goto("/");
  const book = page.locator("#book");
  await page.locator("#sport-basketball").getByRole("link", { name: /^Book Basketball/ }).click();
  await expect(page).toHaveURL(/\/book\/basketball(\?court=basketball-court-1)?$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Book Basketball/);
  await expect(page).toHaveTitle(/Basketball/);
  await expect(book.getByRole("group", { name: "Sport" })).toHaveCount(0); // the sport is fixed on its page
  await expect(book.getByRole("group", { name: "Court" }).getByRole("button", { name: /Basketball Court 1/ })).toHaveAttribute("aria-pressed", "true");
  // No time slots before a sport and court are chosen on the home page.
  await page.goto("/#book");
  await expect(page.locator("#book").getByRole("list", { name: "Time slots" })).toHaveCount(0);

  // A rate-card row books its court, on its sport's page.
  await page.goto("/#pricing");
  await page.locator("#pricing table").getByRole("link", { name: "Book Badminton Court 2" }).click();
  await expect(page).toHaveURL(/\/book\/badminton\?court=badminton-court-2/);
  await expect(book.getByRole("group", { name: "Court" }).getByRole("button", { name: /Badminton Court 2/ })).toHaveAttribute("aria-pressed", "true");
  await expect(book.getByRole("group", { name: "Court" }).getByRole("button", { name: /Badminton Court 2/ })).toContainText("Wooden Finish (2.5 mm)");

  // No counter: the customer clicks the slot boxes; every hour costs the court's hourly rate.
  await book.locator(`[data-date="${D2}"]`).click();
  await expect(book.getByRole("group", { name: "Number of slots" })).toHaveCount(0);
  const grid = book.getByRole("list", { name: "Time slots" });
  const boxes = grid.getByRole("button");
  await expect(boxes).toHaveCount(18); // 6 AM – midnight, one box per hour
  await expect(boxes.first()).toHaveAccessibleName("6:00 AM to 7:00 AM, available");
  await expect(boxes.last()).toHaveAccessibleName("11:00 PM to 12:00 AM, available");
  await expect(book).not.toContainText(/Morning|Afternoon|Evening/);
  await expect(book).toContainText("No slots selected yet");

  const picked = book.getByTestId("slot-selection");
  const box = (t: string) => grid.getByRole("button", { name: new RegExp(`^${t} to`) });
  await box("1:00 PM").click();
  await expect(box("1:00 PM")).toHaveAttribute("aria-pressed", "true");
  await expect(picked.getByTestId("slot-time")).toHaveText("1:00 PM – 2:00 PM");
  await expect(picked.getByTestId("slot-duration")).toHaveText("1 slot · 1 hour");
  await expect(picked.getByTestId("slot-total")).toHaveText("₹400");
  // Adding 2 PM: ₹400 + ₹400.
  await box("2:00 PM").click();
  await expect(picked.getByTestId("slot-time")).toHaveText("1:00 PM – 3:00 PM");
  await expect(picked.getByTestId("slot-duration")).toHaveText("2 slots · 2 hours");
  await expect(picked.getByTestId("slot-total")).toHaveText("₹800");
  const summary = page.getByRole("complementary", { name: "Booking summary" });
  await expect(summary).toContainText("1:00 PM – 3:00 PM");
  await expect(summary).toContainText("₹800");
  // A third hour adds another ₹400.
  await box("3:00 PM").click();
  await expect(picked.getByTestId("slot-time")).toHaveText("1:00 PM – 4:00 PM");
  await expect(picked.getByTestId("slot-total")).toHaveText("₹1,200");
  await expect(picked.getByTestId("slot-rate")).toHaveText("₹400/hour × 3 hours");
  await expect(summary).toContainText("3 slots");
  await expect(summary).toContainText("₹1,200");
  // Clicking the first selected hour removes it; a later hour fills the hours in between.
  await box("1:00 PM").click();
  await expect(picked.getByTestId("slot-time")).toHaveText("2:00 PM – 4:00 PM");
  await box("6:00 PM").click();
  await expect(picked.getByTestId("slot-time")).toHaveText("2:00 PM – 7:00 PM");
  for (const t of ["2:00 PM", "3:00 PM", "4:00 PM", "5:00 PM", "6:00 PM"]) await expect(box(t)).toHaveAttribute("aria-pressed", "true");
  // The last slot of the day can be booked on its own.
  await box("6:00 PM").click();
  await box("11:00 PM").click();
  await expect(picked.getByTestId("slot-time")).toHaveText("2:00 PM – 12:00 AM");

  // The API agrees: badminton court 1 costs ₹500 for every hour (₹500, ₹1,000, ₹1,500, ₹2,000, ₹2,500).
  for (const [duration, price] of [[60, 50_000], [120, 100_000], [180, 150_000], [240, 200_000], [300, 250_000]] as const) {
    const availability = await (await request.get(`/api/availability?date=${D2}&duration=${duration}&court=badminton-court-1`)).json();
    expect(new Set(availability.courts[0].slots.map((s: { price: number }) => s.price))).toEqual(new Set([price]));
    expect(availability.courts[0].slots[0].startMinute).toBe(360);
    expect(availability.courts[0].slots.at(-1).endMinute).toBe(1440);
  }
});

test("coming soon: Pickleball Court 2 can't be booked, on the page or through the API", async ({ page, request }) => {
  await page.goto("/book/pickleball");
  const book = page.locator("#book");
  const court2 = book.getByRole("group", { name: "Court" }).getByRole("button", { name: /Pickleball Court 2, coming soon/ });
  await expect(court2).toBeDisabled();
  await expect(book.getByRole("group", { name: "Court" }).getByRole("button", { name: /Pickleball Court 1/ })).toHaveAttribute("aria-pressed", "true");

  const availability = await (await request.get(`/api/availability?date=${D3}&duration=60&sport=pickleball`)).json();
  expect(availability.courts.map((c: { courtSlug: string }) => c.courtSlug)).toEqual(["pickleball-court-1"]);

  const monthly = await (await request.get("/api/availability/monthly?months=1&sport=pickleball")).json();
  expect(monthly.courts.map((c: { courtSlug: string }) => c.courtSlug)).not.toContain("pickleball-court-2");

  expect((await request.get("/book/squash")).status()).toBe(404);
});

test("books a one-hour table tennis slot end to end", async ({ page, request, consoleErrors }) => {
  await page.goto("/");
  await page.locator("#sport-table-tennis").getByRole("link", { name: /^Book Table Tennis/ }).click();
  await expect(page).toHaveURL(/\/book\/table-tennis(\?court=table-tennis-table-1)?$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Book Table Tennis/);
  const book = page.locator("#book");
  await expect(book.getByRole("group", { name: "Court" }).getByRole("button", { name: /Table Tennis Table 1/ })).toHaveAttribute("aria-pressed", "true");

  // Clicking slots: the table's hourly rate for every hour.
  await book.locator(`[data-date="${D2}"]`).click();
  const picked = book.getByTestId("slot-selection");
  await pickSlots(page, "6:00 PM", 2);
  await expect(picked.getByTestId("slot-total")).toHaveText("₹800");
  await book.getByRole("button", { name: /^7:00 PM to 8:00 PM, selected/ }).click(); // back to one hour
  await expect(picked.getByTestId("slot-total")).toHaveText("₹400");

  const monthly = await (await request.get("/api/availability/monthly?months=1&sport=table-tennis")).json();
  expect(monthly.courts.map((c: { courtSlug: string; price: number }) => [c.courtSlug, c.price])).toEqual([["table-tennis-table-1", 450_000]]);

  const summary = page.getByRole("complementary", { name: "Booking summary" });
  await expect(summary).toContainText("Table Tennis Table 1");
  await expect(summary).toContainText("6:00 PM – 7:00 PM");
  await expect(summary).toContainText("₹400");
  await summary.getByRole("button", { name: "Continue" }).click();

  // The email address is mandatory and must be valid before the booking can go on.
  const details = page.getByRole("dialog", { name: "Your details" });
  await details.getByLabel("Full name").fill("Asha Verma");
  await details.getByLabel("Mobile number").fill("98765 43210");
  await page.getByRole("button", { name: "Review booking" }).click();
  await expect(details).toContainText("Enter a valid email address.");
  await details.getByLabel("Email address").fill("asha@example");
  await page.getByRole("button", { name: "Review booking" }).click();
  await expect(details).toContainText("Enter a valid email address.");
  await expect(page.getByRole("dialog", { name: "Review booking" })).toHaveCount(0);
  // …and the API refuses a booking without one, whatever the browser sends.
  const noEmail = await request.post("/api/bookings", { data: { courtId: "00000000-0000-4000-8000-000000000000", date: D2, startMinute: 18 * 60, duration: 60, name: "Asha Verma", phone: "9876543210" } });
  expect(noEmail.status()).toBe(422);
  expect((await noEmail.json()).fieldErrors.email).toBeTruthy();

  await fakeResend.reset(E2E.fakeResend);
  await fillDetails(page, { name: "Asha Verma", email: "  Asha@Example.com ", phone: "98765 43210" });
  const review = page.getByRole("dialog", { name: "Review booking" });
  for (const text of ["Table Tennis", "Table Tennis Table 1", "6:00 PM", "7:00 PM", "1 hour", "₹400"]) await expect(review).toContainText(text);
  await page.getByRole("button", { name: /Pay ₹400 securely/ }).click();
  const checkout = page.getByRole("dialog", { name: /Razorpay Checkout/ });
  await expect(checkout.locator("[data-amount]")).toHaveText("40000");
  await checkout.getByRole("button", { name: "Pay", exact: true }).click();

  await expect(page).toHaveURL(/\/booking\/SP-[A-Z0-9]{6}\?t=/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Booking confirmed");
  await expect(page.locator("main")).toContainText("Table Tennis Table 1");

  // Payment details, receipt number and the PDF download on the booking page.
  const main = page.locator("main");
  for (const text of ["Payment successful", "Receipt number", "Payment ID", "asha@example.com"]) await expect(main).toContainText(text);
  const receiptNumber = (await main.locator("dt", { hasText: "Receipt number" }).locator("xpath=following-sibling::dd").textContent())!.trim();
  expect(receiptNumber).toMatch(/^RCP-[A-Z0-9]{8}$/);
  const download = main.getByRole("link", { name: "Download payment receipt (PDF)" });
  await expect(download).toBeVisible();
  const pdf = await request.get((await download.getAttribute("href"))!);
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  const pdfBytes = await pdf.body();
  expect(pdfBytes.subarray(0, 5).toString()).toBe("%PDF-");
  // The receipt is protected by the booking link's token.
  expect((await request.get((await download.getAttribute("href"))!.replace(/t=[^&]+/, "t=wrong"))).status()).toBe(404);

  // Two emails, to the right people, with the same PDF the page serves.
  const { emails } = await fakeResend.emails(E2E.fakeResend);
  expect(emails.map((e) => e.to[0]).sort()).toEqual(["asha@example.com", "owner@onthesol.test"]);
  const toCustomer = emails.find((e) => e.to[0] === "asha@example.com")!;
  const toOwner = emails.find((e) => e.to[0] === "owner@onthesol.test")!;
  expect(toCustomer.subject).toMatch(/^Booking Confirmed – On The Sol \| SP-[A-Z0-9]{6}$/);
  expect(toOwner.subject).toBe("NEW BOOKING CONFIRMED – Asha Verma – On The Sol");
  expect(toOwner.text).toContain(receiptNumber);
  for (const e of [toCustomer, toOwner]) expect(Buffer.from(e.attachments![0]!.content, "base64").equals(pdfBytes)).toBe(true);

  const after = await (await request.get(`/api/availability?date=${D2}&duration=60&sport=table-tennis`)).json();
  expect(after.courts[0].slots.find((s: { startMinute: number }) => s.startMinute === 18 * 60).state).not.toBe("AVAILABLE");
  expect(consoleErrors).toEqual([]);
});

test("books a two-hour pickleball slot end to end and locks it", async ({ page, consoleErrors }) => {
  await page.goto("/");
  // The court card hands its court to the booking flow.
  await page.locator("#courts article", { has: page.getByRole("heading", { name: "Pickleball Court 1" }) }).getByRole("link", { name: "Book Pickleball Court 1" }).click();
  await expect(page).toHaveURL(/\/book\/pickleball\?court=pickleball-court-1/);
  const book = page.locator("#book");
  await expect(book.getByRole("group", { name: "Court" }).getByRole("button", { name: /Pickleball Court 1/ })).toHaveAttribute("aria-pressed", "true");
  await chooseSlot(page, { sport: "Pickleball", court: "Pickleball Court 1", date: D2, slots: 2, start: "7:00 PM" });

  const summary = page.getByRole("complementary", { name: "Booking summary" });
  await expect(summary).toContainText("Pickleball Court 1");
  await expect(summary).toContainText("7:00 PM – 9:00 PM");
  await expect(summary).toContainText("₹800");
  await summary.getByRole("button", { name: "Continue" }).click();

  await fillDetails(page);
  const review = page.getByRole("dialog", { name: "Review booking" });
  for (const text of ["Pickleball", "Pickleball Court 1", "7:00 PM", "9:00 PM", "2 hours", "₹800", "Paddle included. Ball needs to be purchased separately."]) await expect(review).toContainText(text);
  await page.getByRole("button", { name: /Pay ₹800 securely/ }).click();

  const checkout = page.getByRole("dialog", { name: /Razorpay Checkout/ });
  await expect(checkout).toBeVisible();
  await expect(checkout.locator("[data-amount]")).toHaveText("80000"); // paise, from the server
  await expect(checkout.locator("[data-key]")).toHaveText(E2E.keyId); // only the public key id reaches the browser
  await checkout.getByRole("button", { name: "Pay", exact: true }).click();

  await expect(page).toHaveURL(/\/booking\/SP-[A-Z0-9]{6}\?t=/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Booking confirmed");
  await expect(page.locator("main")).toContainText("Pickleball Court 1");
  await expect(page.getByRole("link", { name: "Add to calendar" })).toBeVisible();

  // The slot is gone for everyone else, on this court only.
  await page.goto("/book/pickleball");
  await book.getByRole("group", { name: "Court" }).getByRole("button", { name: /Pickleball Court 1/ }).click();
  await book.locator(`[data-date="${D2}"]`).click();
  for (const t of ["7:00 PM", "8:00 PM"]) {
    const slot = book.getByRole("button", { name: new RegExp(`^${t} to`) });
    await expect(slot).toBeDisabled();
    await expect(slot).toContainText("Booked");
  }
  // A selection can't span the booked hours: 6 PM then 9 PM starts again from 9 PM.
  await pickSlots(page, "6:00 PM", 1);
  await book.getByRole("button", { name: /^9:00 PM to/ }).click();
  await expect(book.getByTestId("slot-time")).toHaveText("9:00 PM – 10:00 PM");
  await expect(book.getByRole("button", { name: /^9:00 PM to/ })).toBeEnabled();
  expect(consoleErrors).toEqual([]);
});

test("closing checkout doesn't confirm; choosing another slot releases the hold", async ({ page }) => {
  await page.goto("/#book");
  await chooseSlot(page, { sport: "Basketball", court: "Basketball Court 1", date: D3, slots: 1, start: "10:00 AM" });
  await page.getByRole("complementary", { name: "Booking summary" }).getByRole("button", { name: "Continue" }).click();
  await fillDetails(page);
  await page.getByRole("button", { name: /Pay ₹700 securely/ }).click();
  const checkout = page.getByRole("dialog", { name: /Razorpay Checkout/ });
  await checkout.getByRole("button", { name: "Fail attempt" }).click();
  await checkout.getByRole("button", { name: "Close" }).click();

  const notPaid = page.getByRole("dialog", { name: "Payment not completed" });
  await expect(notPaid).toBeVisible();
  await expect(notPaid).toContainText("Payment failed");
  await expect(notPaid).toContainText("Your payment could not be completed. Please try again or use another payment method.");
  await expect(notPaid).toContainText("Your bank declined the payment.");
  await expect(notPaid.getByRole("link", { name: "View booking status" })).toBeVisible();

  // While held, the slot is unavailable to others.
  const held = await (await page.request.get(`/api/availability?date=${D3}&duration=60&sport=basketball`)).json();
  expect(held.courts[0].slots.find((s: { startMinute: number }) => s.startMinute === 600).state).toBe("HELD");

  await notPaid.getByRole("button", { name: "Choose another slot" }).click();
  await expect(page.locator("#book").getByRole("button", { name: /^10:00 AM to/ })).toBeEnabled();
});

test("cancelled checkout: says so, then 'Try payment again' pays and confirms (₹500/hour pricing shown)", async ({ page, consoleErrors }) => {
  await freshBookingWindow();
  await page.goto("/#book");
  await chooseSlot(page, { sport: "Badminton", court: "Badminton Court 1", date: D3, slots: 3, start: "2:00 PM" });
  const picked = page.locator("#book").getByTestId("slot-selection");
  await expect(picked.getByTestId("slot-total")).toHaveText("₹1,500");
  await expect(picked.getByTestId("slot-rate")).toHaveText("₹500/hour × 3 hours");
  // Removing the last hour updates the price at once: 2 hours = ₹1,000.
  await page.locator("#book").getByRole("list", { name: "Time slots" }).locator(`[data-start="${16 * 60}"]`).click();
  await expect(picked.getByTestId("slot-total")).toHaveText("₹1,000");
  await expect(picked.getByTestId("slot-rate")).toHaveText("₹500/hour × 2 hours");
  await page.getByRole("complementary", { name: "Booking summary" }).getByRole("button", { name: "Continue" }).click();
  await fillDetails(page);
  const review = page.getByRole("dialog", { name: "Review booking" });
  await expect(review).toContainText("₹500/hour × 2 hours");
  await expect(review.getByRole("link", { name: /cancellation/i })).toHaveCount(0);
  await page.getByRole("button", { name: /Pay ₹1,000 securely/ }).click();
  const checkout = page.getByRole("dialog", { name: /Razorpay Checkout/ });
  await expect(checkout.locator("[data-amount]")).toHaveText("100000");
  await checkout.getByRole("button", { name: "Close" }).click();

  const notPaid = page.getByRole("dialog", { name: "Payment not completed" });
  await expect(notPaid).toContainText("Payment cancelled");
  await expect(notPaid).toContainText("You cancelled the payment. Your booking has not been confirmed. You can try making the payment again.");
  await notPaid.getByRole("button", { name: "Try payment again" }).click();
  await page.getByRole("dialog", { name: /Razorpay Checkout/ }).getByRole("button", { name: "Pay", exact: true }).click();
  await expect(page).toHaveURL(/\/booking\/SP-[A-Z0-9]{6}\?t=/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Booking confirmed");
  await expect(page.locator("main")).toContainText("₹500/hour × 2 hours");
  await expect(page.locator("main")).toContainText("₹1,000");
  await expect(page.getByRole("link", { name: /cancellation/i })).toHaveCount(0);
  expect(consoleErrors).toEqual([]);
});

test("payment succeeded but the browser callback was lost: closing checkout confirms instead of releasing", async ({ page }) => {
  await page.goto("/#book");
  await chooseSlot(page, { sport: "Badminton", court: "Badminton Court 2", date: D3, slots: 1, start: "3:00 PM" });
  await page.getByRole("complementary", { name: "Booking summary" }).getByRole("button", { name: "Continue" }).click();
  await fillDetails(page);
  await page.getByRole("button", { name: /Pay ₹400 securely/ }).click();
  await page.getByRole("dialog", { name: /Razorpay Checkout/ }).getByRole("button", { name: "Pay, callback lost" }).click();
  // The server asks Razorpay, finds the captured payment and confirms the booking.
  await expect(page).toHaveURL(/\/booking\/SP-[A-Z0-9]{6}\?t=/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Booking confirmed");
});

test("Razorpay webhook confirms a payment, ignores duplicates and rejects bad signatures", async ({ request }) => {
  const availability = await (await request.get(`/api/availability?date=${D3}&duration=60&sport=pickleball`)).json();
  const courtId = availability.courts[0].courtId as string;
  const created = await request.post("/api/bookings", {
    headers: { Origin: E2E.baseURL },
    data: { courtId, date: D3, startMinute: 8 * 60, duration: 60, name: "Webhook Payer", email: "wh@example.com", phone: "+91 91234 56789" },
  });
  expect(created.status()).toBe(201);
  const { code, token, checkout } = await created.json();
  const paid = await fakePay(E2E.fakeRazorpay, checkout.orderId);

  const body = JSON.stringify({
    event: "payment.captured",
    payload: { payment: { entity: { id: paid.paymentId, order_id: checkout.orderId, amount: checkout.amount, currency: "INR", status: "captured" } } },
  });
  const send = (sig: string, eventId = "evt_e2e_1") => request.post("/api/payments/webhook/razorpay", { data: body, headers: { "Content-Type": "application/json", "X-Razorpay-Signature": sig, "X-Razorpay-Event-Id": eventId } });

  expect((await send("0".repeat(64))).status()).toBe(401);
  const first = await send(webhookSignature(body));
  expect(first.status()).toBe(200);
  const status = await (await request.get(`/api/bookings/${code}?t=${token}`)).json();
  expect(status.status).toBe("CONFIRMED");
  expect(await (await send(webhookSignature(body))).text()).toContain("duplicate");
  expect((await send(webhookSignature(body), "evt_e2e_2")).status()).toBe(200); // same payment, new event id: still idempotent
  const again = await (await request.get(`/api/bookings/${code}?t=${token}`)).json();
  expect(again.payment.status).toBe("PAID");
});

test("guards: tampered prices are ignored and booking pages need their access token", async ({ request }) => {
  const availability = await (await request.get(`/api/availability?date=${D3}&duration=60&sport=badminton`)).json();
  const courtId = availability.courts[0].courtId as string;
  const res = await request.post("/api/bookings", {
    headers: { Origin: E2E.baseURL },
    data: { courtId, date: D3, startMinute: 9 * 60, duration: 60, name: "Price Hacker", email: "ph@example.com", phone: "9876543210", total: 100, price: 1, amount: 1 },
  });
  expect(res.status()).toBe(201);
  const { code, checkout } = await res.json();
  expect(checkout.amount).toBe(50_000); // ₹500, computed by the server
  expect((await request.get(`/api/bookings/${code}?t=wrong-token-value`)).status()).toBe(404);
  expect((await request.get(`/booking/${code}`)).status()).toBe(404);
  // A coming-soon court and a court of another sport are refused, whatever the request says.
  const pool = new Pool({ connectionString: process.env.E2E_DATABASE_URL, max: 1 });
  const { rows } = await pool.query<{ id: string }>("SELECT id FROM courts WHERE slug = 'pickleball-court-2'");
  await pool.end();
  const base = { date: D3, startMinute: 11 * 60, duration: 60, name: "Early Bird", email: "eb@example.com", phone: "9876543210" };
  const soon = await request.post("/api/bookings", { headers: { Origin: E2E.baseURL }, data: { ...base, courtId: rows[0]!.id } });
  expect(soon.status()).toBe(409);
  expect((await soon.json()).error).toMatch(/coming soon/);
  const monthlySoon = await request.post("/api/bookings", { headers: { Origin: E2E.baseURL }, data: { ...base, type: "monthly", courtId: rows[0]!.id, startDate: D3, months: 1 } });
  expect(monthlySoon.status()).toBeGreaterThanOrEqual(400);
  const wrongSport = await request.post("/api/bookings", { headers: { Origin: E2E.baseURL }, data: { ...base, courtId, sport: "basketball" } });
  expect(wrongSport.status()).toBe(422);
  // Cross-site requests are refused.
  const cross = await request.post("/api/bookings", { headers: { Origin: "https://evil.example" }, data: {} });
  expect(cross.status()).toBe(403);
});

test("admin: login required, dashboard shows real bookings, cancel with a manual cash refund", async ({ page }) => {
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/admin\/login$/);
  await page.goto("/dashboard/attendance");
  await expect(page).toHaveURL(/\/admin\/login$/);
  await page.goto("/coaches");
  await expect(page).toHaveURL(/\/$/);

  await page.goto("/admin/login");
  await page.getByLabel("Email").fill(E2E.admin.email);
  await page.getByLabel("Password").fill("wrong-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "don't match" })).toBeVisible();

  await page.getByLabel("Password").fill(E2E.admin.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Upcoming/ })).toContainText(/[1-9]/);

  await page.getByRole("link", { name: "Bookings", exact: true }).click();
  await page.getByPlaceholder("SP-…, name, email, phone").fill("Asha");
  await page.getByRole("button", { name: "Filter" }).click();
  const row = page.getByRole("row", { name: /Asha Verma/ }).filter({ hasText: "Pickleball Court 1" });
  await expect(row).toContainText("Pickleball Court 1");
  await expect(row).toContainText("Confirmed");
  await expect(row).toContainText("Paid");
  await row.getByRole("link").first().click();

  // Cancelling a paid booking: a confirmation window with the booking's details and the cash refund.
  await expect(page.getByRole("heading", { name: "Cancel booking" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel booking" }).click();
  const dialog = page.getByRole("dialog", { name: /Cancel booking SP-/ });
  for (const text of ["Asha Verma", "+919876543210", "Pickleball", "Pickleball Court 1", "7:00 – 9:00 PM", "2 hours", "₹800", "pay_", "SP-"]) await expect(dialog).toContainText(text);
  await expect(dialog.getByLabel("Refund amount (₹)")).toHaveValue("800");
  await dialog.getByLabel("Cancellation reason").fill("Court resurfacing");
  await dialog.getByLabel(/^Pending/).check();
  await dialog.getByLabel("Additional notes").fill("Customer collects on Friday");
  const confirmButton = dialog.getByRole("button", { name: "Confirm cancellation" });
  await expect(confirmButton).toBeDisabled();
  await dialog.getByLabel(/I confirm this cancellation/).check();
  await confirmButton.click();
  await expect(page.getByText(/Booking cancelled and the slot is free again\. The cash refund is recorded as pending/)).toBeVisible();
  const main = page.locator("main");
  await expect(main).toContainText("Cancelled");
  await expect(main).toContainText("Court resurfacing");
  await expect(main).toContainText(/Original payment: Razorpay/);
  await expect(main).not.toContainText(/rfnd_/); // nothing was refunded online
  await expect(page.getByRole("heading", { name: "Cash refund", exact: true })).toBeVisible();

  // Once the cash is handed over: mark it as refunded (only after ticking the confirmation).
  const complete = page.getByRole("button", { name: "Mark as cash refunded" });
  await expect(complete).toBeDisabled();
  await page.getByLabel(/I have handed ₹800 in cash/).check();
  await complete.click();
  await expect(page.getByText("Cash refund recorded as handed over to the customer.")).toBeVisible();
  await expect(main).toContainText("Cash refunded");
  await expect(main).toContainText(/Handed over \(recorded\)[\s\S]*· by /);
  await expect(page.getByRole("heading", { name: "Cancel booking" })).toHaveCount(0);

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/admin\/login$/);
  await page.goto("/admin/bookings");
  await expect(page).toHaveURL(/\/admin\/login$/);
});

test("no Razorpay secret reaches the browser", async ({ page }) => {
  await page.goto("/");
  const html = await page.content();
  const scripts = await page.evaluate(() => Array.from(document.scripts).map((s) => s.src).filter(Boolean));
  let bundle = "";
  for (const src of scripts) bundle += await (await page.request.get(src)).text();
  for (const secret of [E2E.keySecret, E2E.webhookSecret, "e2e-auth-secret"]) {
    expect(html).not.toContain(secret);
    expect(bundle).not.toContain(secret);
  }
});

test("monthly booking: plan prices, the 3-day opening rule on the page and in the API", async ({ page, request }) => {
  // Which month is bookable depends on today's date (Asia/Kolkata): the rule is checked either way.
  const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const [y, m] = today.split("-").map(Number) as [number, number];
  const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
  const opensOn = new Date(Date.UTC(y, m, 1) - 3 * 86_400_000).toISOString().slice(0, 10);
  const open = today >= opensOn;

  await page.goto("/book/badminton?court=badminton-court-1&plan=1");
  const book = page.locator("#book");
  const plans = book.getByRole("group", { name: "Monthly plan" });
  await expect(plans.getByRole("button", { name: /1 Month/ })).toHaveAttribute("aria-pressed", "true");
  await expect(plans.getByRole("button", { name: /1 Month/ })).toContainText("₹7,000");
  await expect(plans.getByRole("button", { name: /3 Months/ })).toContainText("₹19,500");
  await expect(plans.getByRole("button", { name: /3 Months/ })).toContainText("Save ₹1,500");
  await expect(plans.getByRole("button", { name: /6 Months/ })).toContainText("₹37,500");
  await expect(plans.getByRole("button", { name: /12 Months/ })).toContainText("₹72,000");
  await plans.getByRole("button", { name: /12 Months/ }).click();
  await expect(page).toHaveURL(/plan=12/);
  await expect(page.getByRole("complementary", { name: "Booking summary" })).toContainText("12 months");
  await plans.getByRole("button", { name: /1 Month/ }).click();
  if (open) await expect(book.getByRole("button", { name: /^7:00 AM to 8:00 AM, available/ })).toBeEnabled();
  else await expect(book).toContainText("isn't open for booking yet");

  // The API applies the same rule, and never takes a price from the browser.
  const courts = await (await request.get("/api/availability/monthly?months=1&court=badminton-court-1")).json();
  const res = await request.post("/api/bookings", {
    data: { type: "monthly", courtId: courts.courts[0].courtId, startDate: next, months: 1, startMinute: 420, name: "Month Player", email: "m@example.com", phone: "9876543210", total: 100 },
  });
  const year = await request.post("/api/bookings", {
    data: { type: "monthly", courtId: courts.courts[0].courtId, startDate: next, months: 12, startMinute: 480, name: "Year Player", email: "y@example.com", phone: "9876543210", total: 100 },
  });
  if (open) {
    expect(res.status()).toBe(201);
    expect((await res.json()).amount).toBe(700_000);
    expect(year.status()).toBe(201);
    expect((await year.json()).amount).toBe(7_200_000); // the 12-month rate-card price, from the server
  } else {
    expect(res.status()).toBe(422);
    expect((await res.json()).error).toMatch(/opens on/);
    expect(year.status()).toBe(422);
  }
  // Plan lengths other than 1, 3, 6 or 12 months are refused.
  const odd = await request.post("/api/bookings", {
    data: { type: "monthly", courtId: courts.courts[0].courtId, startDate: next, months: 2, startMinute: 540, name: "Odd Player", email: "o@example.com", phone: "9876543210" },
  });
  expect(odd.status()).toBe(422);
  expect(JSON.stringify(await odd.json())).toMatch(/1, 3, 6 or 12/);
});

test("admin offer: created in the dashboard, shown before payment and charged by Razorpay", async ({ page, request, consoleErrors }) => {
  // The offer starts 3 days from now (always inside the hourly booking window); the day before it gets no discount.
  const D5 = dayFromToday(3);
  const BEFORE = dayFromToday(2);
  // Every test books from the same IP: start this one with a fresh booking rate-limit window.
  const pool = new Pool({ connectionString: process.env.E2E_DATABASE_URL, max: 1 });
  await pool.query("DELETE FROM rate_limits WHERE key LIKE 'booking:%'");
  await pool.end();
  await page.goto("/admin/login");
  await page.getByLabel("Email").fill(E2E.admin.email);
  await page.getByLabel("Password").fill(E2E.admin.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/admin$/);

  // Offers & Discounts: create "Summer Special", 20%, all sports, valid D5 – today + 7.
  await page.getByRole("link", { name: "Offers & Discounts" }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Offers & Discounts" })).toBeVisible();
  await page.getByRole("link", { name: "Create New Offer" }).first().click();
  await page.getByLabel("Offer name").fill("Summer Special");
  await page.getByRole("button", { name: "20%" }).click();
  await page.getByLabel("Valid from").fill(D5);
  await page.getByLabel("Valid until").fill(BEFORE); // before the start: refused
  await expect(page.getByText("The end date can't be earlier than the start date.")).toBeVisible();
  await page.getByLabel("Valid until").fill(dayFromToday(7));
  await page.getByRole("button", { name: "Create Offer" }).click();
  await expect(page).toHaveURL(/\/admin\/offers\?notice=created/);
  const row = page.getByRole("row", { name: /Summer Special/ });
  await expect(row).toContainText("20%");
  await expect(row).toContainText("Scheduled"); // starts in 3 days
  await expect(row).toContainText("All sports");

  // A booking date before the offer gets no discount; on its dates the stepper shows it.
  await page.goto("/book/badminton?court=badminton-court-1");
  const book = page.locator("#book");
  await book.locator(`[data-date="${BEFORE}"]`).click();
  await pickSlots(page, "9:00 AM", 3);
  const picked = book.getByTestId("slot-selection");
  await expect(picked.getByTestId("slot-total")).toHaveText("₹1,500");
  await expect(picked).not.toContainText("Summer Special");
  await chooseSlot(page, { sport: "Badminton", court: "Badminton Court 1", date: D5, slots: 3, start: "6:00 AM" });
  await expect(picked.getByTestId("slot-total")).toContainText("₹1,300"); // 20% off the 2nd and 3rd hours (₹1,000) only
  await expect(picked.getByTestId("slot-total")).toContainText("₹1,500");
  await expect(picked).toContainText("Summer Special (20% OFF from the 2nd hour) applied: you save ₹200");
  const summary = page.getByRole("complementary", { name: "Booking summary" });
  for (const text of ["Badminton", "Badminton Court 1", "6:00 AM", "3 slots", "3 hours", "Base amount", "₹1,500", "Summer Special (20% OFF)", "−₹200", "Final amount", "₹1,300"]) {
    await expect(summary).toContainText(text);
  }
  await summary.getByRole("button", { name: "Continue" }).click();
  await fillDetails(page);
  const review = page.getByRole("dialog", { name: "Review booking" });
  for (const text of ["Number of slots", "3 slots", "Total duration", "3 hours", "₹1,500", "Summer Special (20% OFF)", "−₹200", "Final payable amount", "₹1,300"]) {
    await expect(review).toContainText(text);
  }
  await page.getByRole("button", { name: /Pay ₹1,300 securely/ }).click();
  const checkout = page.getByRole("dialog", { name: /Razorpay Checkout/ });
  await expect(checkout.locator("[data-amount]")).toHaveText("130000"); // Razorpay gets the discounted amount
  await checkout.getByRole("button", { name: "Pay", exact: true }).click();

  await expect(page).toHaveURL(/\/booking\/SP-[A-Z0-9]{6}\?t=/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Booking confirmed");
  const main = page.locator("main");
  for (const text of ["3 slots (3 hours)", "Base amount", "₹1,500", "Summer Special (20% OFF)", "−₹200", "Final amount paid", "₹1,300"]) await expect(main).toContainText(text);

  // All three hours are taken now.
  const after = await (await request.get(`/api/availability?date=${D5}&duration=60&court=badminton-court-1`)).json();
  const taken = after.courts[0].slots.filter((s: { state: string }) => s.state === "BOOKED").map((s: { startMinute: number }) => s.startMinute);
  expect(taken.filter((m: number) => m < 9 * 60)).toEqual([360, 420, 480]); // (2–4 PM is an earlier test's booking)
  // A tampered request can't change the discount: the server decides it.
  const api = await request.post("/api/bookings", {
    headers: { Origin: new URL(page.url()).origin },
    data: { courtId: after.courts[0].courtId, date: D5, startMinute: 18 * 60, duration: 120, discount: 90_000, total: 100, name: "Discount Hacker", email: "dh@example.com", phone: "9876543210" },
  });
  expect(api.status()).toBe(201);
  expect(await api.json()).toMatchObject({ subtotal: 100_000, discount: 10_000, amount: 90_000, offer: { name: "Summer Special", discountType: "PERCENT", discountBps: 2000, amountOff: null } });

  // The admin sees the breakdown, and the offer is in use (archive only, no delete).
  await page.goto("/admin/offers");
  await expect(page.getByRole("row", { name: /Summer Special/ })).toContainText("2"); // two bookings used it
  await expect(page.getByRole("row", { name: /Summer Special/ }).getByRole("button", { name: "Delete" })).toHaveCount(0);
  expect(consoleErrors).toEqual([]);
});
