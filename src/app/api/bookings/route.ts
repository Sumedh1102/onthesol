import { bookingRequestSchema, monthlyBookingRequestSchema } from "@/lib/validation";
import { DomainError } from "@/server/errors";
import { assertSameOrigin, clientIp, errorResponse, json, readJson } from "@/server/http";
import { bookingReceiptPath, paymentsEnabled, startCheckout } from "@/server/payments/service";
import { bookingAccessToken, rateLimit } from "@/server/security";
import { createBookingHold, createMonthlyHold, releaseHold } from "@/server/services/bookings";

/**
 * Last step of the booking flow: validates the slot on the server, holds it for the payment
 * window and creates the Razorpay order. Returns what the browser needs to open Checkout.
 * `type: "monthly"` requests a monthly or long-term (1/3/6/12-month) rental, never priced as
 * an hourly booking; anything else is an hourly booking (the
 * original request shape, unchanged).
 */
export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    if (!(await rateLimit(`booking:${clientIp(req)}`, 12, 10 * 60_000)).ok) {
      throw new DomainError("Too many booking attempts from your network. Please wait a few minutes.", "RATE_LIMITED", 429);
    }
    if (!paymentsEnabled()) throw new DomainError("Online booking is temporarily unavailable because payments aren't set up yet.", "PAYMENTS_UNAVAILABLE", 503);

    const body = await readJson(req);
    const monthly = typeof body === "object" && body !== null && (body as { type?: unknown }).type === "monthly";
    let booking: Awaited<ReturnType<typeof createBookingHold>>;
    if (monthly) {
      const input = monthlyBookingRequestSchema.parse(body);
      booking = await createMonthlyHold({
        courtId: input.courtId,
        sportSlug: input.sport,
        startDate: input.startDate,
        months: input.months,
        startMinute: input.startMinute,
        customer: { name: input.name, phone: input.phone, email: input.email },
        notes: input.notes,
      });
    } else {
      const input = bookingRequestSchema.parse(body);
      booking = await createBookingHold({
        courtId: input.courtId,
        sportSlug: input.sport,
        date: input.date,
        startMinute: input.startMinute,
        duration: input.duration,
        customer: { name: input.name, phone: input.phone, email: input.email },
        notes: input.notes,
      });
    }

    try {
      const checkout = await startCheckout(booking);
      return json(
        {
          code: booking.code,
          token: bookingAccessToken(booking.code),
          receiptUrl: bookingReceiptPath(booking.code),
          // The server's breakdown: base amount, offer discount and the amount Razorpay charges.
          subtotal: booking.subtotal,
          discount: booking.discount,
          amount: booking.total,
          offer:
            booking.offerName && booking.discount > 0
              ? { name: booking.offerName, discountType: booking.offerDiscountType ?? "PERCENT", discountBps: booking.offerDiscountBps, amountOff: booking.offerAmountOff }
              : null,
          holdExpiresAt: booking.holdExpiresAt?.toISOString() ?? null,
          checkout,
        },
        { status: 201 },
      );
    } catch (err) {
      // No order means no way to pay: give the slot back straight away.
      await releaseHold(booking.code).catch((e) => console.error("[bookings] release after failed checkout", e));
      throw err;
    }
  } catch (err) {
    return errorResponse(err);
  }
}
