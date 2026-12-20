import { createHmac } from "node:crypto";
import { test as base, expect, type Page } from "@playwright/test";
import { Pool } from "pg";
import { fakePay } from "../fake-razorpay";
import { E2E } from "../../playwright.config";

/**
 * Stand-in for https://checkout.razorpay.com/v1/checkout.js: renders a minimal "checkout"
 * with Pay / Fail / Close buttons. Pay asks the fake Razorpay API for a payment signed with
 * the test key secret and hands it to the app's success handler, exactly like Checkout does.
 */
const FAKE_CHECKOUT_JS = `
window.Razorpay = function (options) { this.options = options; this.handlers = {}; };
window.Razorpay.prototype.on = function (event, cb) { this.handlers[event] = cb; };
window.Razorpay.prototype.open = function () {
  var self = this, o = this.options;
  var el = document.createElement("div");
  el.id = "fake-razorpay";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "Razorpay Checkout (test double)");
  el.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:#fff;display:flex;flex-direction:column;gap:12px;align-items:center;justify-content:center;font:16px sans-serif";
  el.innerHTML = '<p>Test checkout · <span data-amount>' + o.amount + '</span> ' + o.currency + ' · <span data-order>' + o.order_id + '</span> · key <span data-key>' + o.key + '</span></p>' +
    '<button id="rzp-pay">Pay</button><button id="rzp-fail">Fail attempt</button><button id="rzp-pay-lost">Pay, callback lost</button><button id="rzp-close">Close</button>';
  document.body.appendChild(el);
  el.querySelector("#rzp-pay").onclick = async function () {
    var r = await window.__fakePay(o.order_id, "captured");
    el.remove();
    o.handler({ razorpay_payment_id: r.paymentId, razorpay_order_id: o.order_id, razorpay_signature: r.signature });
  };
  el.querySelector("#rzp-fail").onclick = async function () {
    await window.__fakePay(o.order_id, "failed");
    if (self.handlers["payment.failed"]) self.handlers["payment.failed"]({ error: { code: "BAD_REQUEST_ERROR", reason: "card_declined", source: "issuer", step: "payment_authorization", description: "Your card was declined." } });
  };
  // The payment goes through at Razorpay, but the browser never gets the success callback
  // (tab lost connection, phone switched apps): only the window closes.
  el.querySelector("#rzp-pay-lost").onclick = async function () {
    await window.__fakePay(o.order_id, "captured");
    el.remove();
    o.modal && o.modal.ondismiss && o.modal.ondismiss();
  };
  el.querySelector("#rzp-close").onclick = function () { el.remove(); o.modal && o.modal.ondismiss && o.modal.ondismiss(); };
};`;

export const test = base.extend<{ consoleErrors: string[] }>({
  consoleErrors: async ({ page }, use) => {
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    page.on("pageerror", (e) => errors.push(e.message));
    await use(errors);
  },
  page: async ({ page }, use) => {
    await page.route("https://checkout.razorpay.com/v1/checkout.js", (route) => route.fulfill({ contentType: "text/javascript", body: FAKE_CHECKOUT_JS }));
    await page.exposeFunction("__fakePay", (orderId: string, status: "captured" | "failed") => fakePay(E2E.fakeRazorpay, orderId, status));
    // The first-visit launch poster (tested on its own in site.spec.ts) would cover the page.
    await page.addLocatorHandler(page.getByTestId("promo-poster"), async (dialog) => {
      await dialog.getByRole("button", { name: "Close offer poster" }).click();
    });
    await use(page);
  },
});
export { expect };

/** ISO date n days from today in Asia/Kolkata. */
export function dayFromToday(n: number) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function webhookSignature(body: string) {
  return createHmac("sha256", E2E.webhookSecret).update(body).digest("hex");
}

/** "6:00 PM" → minutes from midnight. */
function toMinutes(time: string) {
  const m = /^(\d{1,2}):(\d{2}) (AM|PM)$/.exec(time);
  if (!m) throw new Error(`Bad time: ${time}`);
  return ((Number(m[1]) % 12) + (m[3] === "PM" ? 12 : 0)) * 60 + Number(m[2]);
}

/**
 * Clicks slot boxes to select `slots` hours from `start`: the first hour, then the last one
 * (the hours in between are added). Nothing may be selected yet.
 */
export async function pickSlots(page: Page, start: string, slots: number) {
  const grid = page.locator("#book").getByRole("list", { name: "Time slots" });
  const box = (minute: number) => grid.locator(`[data-start="${minute}"]`);
  const first = toMinutes(start);
  await expect(box(first)).toBeEnabled();
  await box(first).click();
  if (slots > 1) await box(first + (slots - 1) * 60).click();
  for (let i = 0; i < slots; i++) await expect(box(first + i * 60)).toHaveAttribute("aria-pressed", "true");
}

/**
 * Sport → Court → Date → Time slots (clicked). On a sport's own page (/book/<sport>) the sport
 * is fixed and its step is skipped.
 */
export async function chooseSlot(page: Page, opts: { sport: string; court: string; date: string; slots: number; start: string }) {
  const book = page.locator("#book");
  const sports = book.getByRole("group", { name: "Sport" });
  if (await sports.count()) await sports.getByRole("button", { name: new RegExp(opts.sport, "i") }).click();
  await book.getByRole("group", { name: "Court" }).getByRole("button", { name: new RegExp(opts.court) }).click();
  await book.locator(`[data-date="${opts.date}"]`).click();
  await pickSlots(page, opts.start, opts.slots);
}

export async function fillDetails(page: Page, who = { name: "Asha Verma", email: "asha@example.com", phone: "98765 43210" }) {
  const dialog = page.getByRole("dialog", { name: "Your details" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Full name").fill(who.name);
  await dialog.getByLabel("Email address").fill(who.email);
  await dialog.getByLabel("Mobile number").fill(who.phone);
  await page.getByRole("button", { name: "Review booking" }).click();
  await expect(page.getByRole("dialog", { name: "Review booking" })).toBeVisible();
}

/**
 * Every test books from the same IP, and POST /api/bookings allows 12 per IP per 10 minutes:
 * start a test that books with a fresh booking rate-limit window.
 */
export async function freshBookingWindow() {
  const pool = new Pool({ connectionString: process.env.E2E_DATABASE_URL, max: 1 });
  await pool.query("DELETE FROM rate_limits WHERE key LIKE 'booking:%'");
  await pool.end();
}
