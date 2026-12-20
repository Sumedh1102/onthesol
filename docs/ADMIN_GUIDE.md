# Admin Guide — Running the Academy Dashboard

**For the academy's staff.** The admin dashboard is where you see and manage bookings, block courts, change prices and booking hours, run offers, check payments and manage staff accounts.

> **How to read the pictures:** the **red outline and arrow** in each screenshot mark the next thing to click.

**Two roles**

| | Administrator | Supervisor |
| --- | :---: | :---: |
| Overview, bookings, payments (view) | ✅ | ✅ |
| Cancel a booking without a refund | ✅ | ✅ |
| Change own password | ✅ | ✅ |
| Refund a payment | ✅ | — |
| Courts: schedules, blocks, prices, status, booking hours | ✅ | — |
| Offers & Discounts | ✅ | — |
| Media Gallery | ✅ | — |
| Staff Management, Activity Log | ✅ | — |

These rules are checked by the server, not just hidden in the menu.

---

## Step 1 — Sign in

Go to **`your-website/admin/login`**, enter your **email** and **password**, and click **Sign in**.

- There is no public sign-up. Accounts are created by an administrator (Step 14).
- After too many wrong attempts (6 per account or 20 per network in 15 minutes) sign-in pauses for a while.

![Admin login](admin-guide-images/a01-login.png)

---

## Step 2 — Overview

The **Overview** page is built from live data:

1. **Number cards**: today's bookings, upcoming hourly bookings, monthly rentals, confirmed bookings in the last 30 days, **pending payments** (slots held by customers who are paying right now), cancellations and the amount collected (refunds excluded).
2. **Needs attention**: things such as unavailable or coming-soon courts.
3. **Monthly rentals**, **Today on court** (every court hour by hour) and **Latest bookings**.
4. **Left menu**: Overview, Bookings, Courts, Offers & Discounts, Media Gallery, Payments, Staff Management, Activity Log, Account (supervisors see Overview, Bookings, Payments and Account).

A blue **Razorpay test mode** note appears while test keys are in use; no real money is collected then.

![Overview](admin-guide-images/a02-overview.png)

---

## Step 3 — Find a booking

Open **Bookings**. Search by reference, name, email or phone, narrow by type, status, sport or dates, and click **Filter** (**Clear** resets). Click a booking's reference to open it.

![Bookings list](admin-guide-images/a03-bookings.png)

---

## Step 4 — Open a booking

A booking page shows its **Details** (type, court, date, start and end, slots, amount, any offer), the **Customer**, its **Payments** with the Razorpay order and payment IDs, and its **History**. **Cancel booking** is on the right.

![Booking detail](admin-guide-images/a04-booking-detail.png)

### What the statuses mean

| Status | Meaning |
| --- | --- |
| **Held · unpaid** | The customer is at checkout; the slots are held for 10 minutes |
| **Awaiting payment** | A Razorpay order was created |
| **Paid** | Payment verified with Razorpay |
| **Confirmed** | The slots are booked — the only status that counts as a real booking |
| **Cancelled** | Cancelled by staff |
| **Refunded** | The payment was returned through Razorpay |
| **Expired** | Not paid in time; the slots were released automatically |

A booking only becomes **Confirmed** after the payment is verified with Razorpay. Closing the payment window never confirms a booking.

---

## Step 5 — Cancel a booking

In **Cancel booking**:

1. Type a **Reason**. The customer sees it on their booking page and in the email.
2. Choose **Cancel and refund in full** (administrators only; the booking is cancelled only if Razorpay accepts the refund) or **Cancel without a refund** (the payment stays; it can be refunded later from the same page).
3. Tick **I understand this frees the slot and can't be undone**.
4. Click the red button.

![Cancel and refund](admin-guide-images/a05-cancel-refund.png)

> ⚠️ Cancelling can't be undone — the slots become free for other customers immediately.

---

## Step 6 — Check the result

A green message confirms the cancellation, the status changes, and **History** records who cancelled it and the Razorpay refund reference. A refund shows **pending** until Razorpay reports it processed.

![After refund](admin-guide-images/a06-after-refund.png)

---

## Step 7 — Courts

**Courts** shows every court with its status and prices, the **Online booking hours**, and a day schedule for all courts. Click a court to edit or block it.

![Courts](admin-guide-images/a07-courts.png)

---

## Step 8 — Online booking hours (administrators)

The hours apply to **every court and sport**. They are currently **6:00 AM to 12:00 AM (midnight)**. Change **First slot starts** or **Last slot ends** and click **Save booking hours**. The last slot always ends at the closing time; hours that would cut through an existing booking are refused.

![Booking hours](admin-guide-images/a08-booking-hours.png)

---

## Step 9 — Prices and court settings (administrators)

On a court's page, **Court settings & rate card**:

1. **Status**: *Active* (bookable), *Coming soon* (shown but not bookable), *Maintenance* or *Inactive* (hidden).
2. **1 hour (₹)** and **2 hours (₹)**. Each hour after the second adds half the 2-hour price (₹900 for 2 hours → ₹1,350 for 3). You can also set your own package prices for 3 or more hours. **What customers pay** previews the totals.
3. **Monthly rental plans**: 1, 3, 6 and 12 months. Leave one blank if it isn't offered.
4. Optional **Playing surface** and **Description**, shown to customers.
5. Click **Save court**.

![Court settings](admin-guide-images/a09-court-settings.png)

> New prices apply to bookings made from now on and appear on the website at once. Existing bookings keep the price that was paid.

---

## Step 10 — Block a court

Use **Block slots** on the court's page to stop customers booking it:

1. **Type**: *Blocked* (event, private use) or *Maintenance*.
2. **Reason**: shown to customers on the slot.
3. **From date / To date**, then **Whole day** or a **From / Until** time range.
4. Click **Block court**.

![Block form](admin-guide-images/a10-block-form.png)

A block can't cover an existing booking — cancel that booking first. For a recurring closure (for example coaching every evening), choose the date range and the hours.

---

## Step 11 — Check or remove a block

The block appears under **Current & upcoming blocks** and on the schedule. Click **Remove** to free the court again.

![Block active](admin-guide-images/a11-block-done.png)

---

## Step 12 — Offers & Discounts (administrators)

An offer gives a **percentage** or a **fixed amount (₹)** off **hourly bookings of 2 or more hours** whose booking date falls within its dates. The discount comes off the **2nd hour onwards only** — the first hour is always full price, and a 1-hour booking never gets an offer. A fixed amount comes off once per booking. It applies automatically; the customer sees the original price, the discount and the final amount before paying, and Razorpay charges the discounted amount. Offers never stack — if several apply, the customer gets the one that saves them the most. Monthly plans are never discounted. Live offers also scroll in the offers bar above the website's menu.

Example, Badminton Court 1 (₹500 first hour, ₹400 second, ₹450 each after):

| Hours | Normal | 50% off | ₹100 off |
| ---: | ---: | ---: | ---: |
| 1 | ₹500 | ₹500 (no offer) | ₹500 (no offer) |
| 2 | ₹900 | ₹700 | ₹800 |
| 3 | ₹1,350 | ₹925 | ₹1,250 |
| 4 | ₹1,800 | ₹1,150 | ₹1,700 |

Click **Create New Offer**, then enter:

- **Offer name** (shown to customers)
- **Discount type**: *Percentage* (above 0 and up to 90%) or *Fixed amount* (₹1 to ₹50,000); the form shows what Badminton Court 1 would cost for 1–4 hours
- **Valid from / Valid until** (booking dates, India time)
- **Offer applicability**: all sports, one sport or one court
- **Status**: Active or Inactive

Click **Create Offer**.

![New offer](admin-guide-images/a13-offer-form.png)

The list shows each offer as **Scheduled**, **Active**, **Expired** or **Inactive**, with how many bookings used it. Use **Edit**, **Deactivate**, **Archive** or **Delete** (offers already used by bookings can be archived but not deleted).

![Offers](admin-guide-images/a12-offers.png)

### Media Gallery (administrators)

**Media Gallery** puts photos and videos on the website's Gallery (home page and `/gallery`).

1. Drop photos (JPG, PNG, WebP, AVIF, up to 15 MB) or videos (MP4, WebM, up to 200 MB) on the upload area — up to 20 at a time.
2. Add a **caption** (optional) and **alt text** (what the photo shows, read out by screen readers) to each, then click **Upload**. Leave *Publish on the website straight away* ticked to show them at once.
3. In the **Library**: **Publish / Unpublish**, **Edit** the caption and alt text, move items **up / down** to change the order on the website, or **Delete** (removes the file for good).

The Gallery link appears in the website menu once at least one item is published.

---

## Step 13 — Payments

**Payments** lists every Razorpay payment and refund with its status, so you can reconcile with the Razorpay dashboard. Search and filter by status.

![Payments](admin-guide-images/a14-payments.png)

---

## Step 14 — Staff Management (administrators)

Create accounts for the people who run the academy under **Add a staff account**: **Full name**, **Email**, an **Initial password** (at least 12 characters; share it securely) and a **Role**. Click **Create account**. From the list you can change a role, reset a password or deactivate an account; role changes and deactivation sign the person out everywhere. The last active administrator can't be removed.

![Staff management](admin-guide-images/a15-staff.png)

---

## Step 15 — Activity Log (administrators)

Every important action — sign-ins, bookings, payments, refunds, cancellations, price and hours changes, blocks, offers and staff changes — is recorded with who did it and when. Filter by person, action, area or dates.

![Activity log](admin-guide-images/a16-activity.png)

---

## Step 16 — Change your password

**Account** → enter your **current password** and a **new password** of at least 12 characters, confirm it, and click **Change password**. Your other signed-in sessions are signed out.

![Account](admin-guide-images/a17-account.png)

---

## Step 17 — Sign out

Click **Sign out** at the bottom of the left menu when you finish, especially on a shared computer.

![Sign out](admin-guide-images/a18-signout.png)

---

## Daily checklist

1. Sign in and check **Overview** — today's bookings and any pending payments.
2. Look at **Today on court** for anything unexpected.
3. Handle cancellation requests (Step 5).
4. Block courts for planned maintenance **before** the date (Step 10).
5. Now and then compare **Payments** with the Razorpay dashboard.
6. **Sign out**.

---

## Troubleshooting

| Problem | What to do |
| --- | --- |
| Can't sign in / "too many attempts" | Wait 15 minutes, or ask an administrator |
| Forgot my password | Ask an administrator to reset it in **Staff Management** |
| A slot shows "On hold" | A customer is paying; it frees itself after 10 minutes |
| Customer says they paid but has no confirmation | Find the booking and check **Payments** and **History**. Payments are also confirmed automatically (Razorpay webhook and a check every 30 minutes) |
| Can't block a court | An existing booking overlaps — cancel it first |
| Refund shows **pending** | Razorpay is still processing it; the page updates when it's done |
| A price change didn't affect an old booking | By design — bookings keep the price that was paid |
| Online booking is switched off on the website | Razorpay keys are missing or wrong in the server settings |
