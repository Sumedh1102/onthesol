import type { NextRequest } from "next/server";
import { DomainError } from "@/server/errors";
import { assertSameOrigin, clientIp, errorResponse, json } from "@/server/http";
import { bookingReceiptPath, checkBookingPayment } from "@/server/payments/service";
import { rateLimit, verifyBookingAccess } from "@/server/security";

/**
 * Checks a booking's payment with Razorpay (after the checkout window closed, a payment failed
 * or the browser lost its connection). A payment that went through is confirmed here through the
 * same idempotent path as the webhook; nothing the browser says is trusted.
 */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/bookings/[code]/payment-status">) {
  try {
    assertSameOrigin(req);
    if (!(await rateLimit(`paystatus:${clientIp(req)}`, 60, 10 * 60_000)).ok) throw new DomainError("Too many requests. Please wait a moment.", "RATE_LIMITED", 429);
    const { code } = await ctx.params;
    if (!verifyBookingAccess(code, req.nextUrl.searchParams.get("t"))) throw new DomainError("Booking not found.", "NOT_FOUND", 404);
    const result = await checkBookingPayment(code);
    return json({ ...result, receiptUrl: bookingReceiptPath(code) });
  } catch (err) {
    return errorResponse(err);
  }
}
