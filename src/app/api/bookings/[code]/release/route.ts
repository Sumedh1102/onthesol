import type { NextRequest } from "next/server";
import { DomainError } from "@/server/errors";
import { assertSameOrigin, errorResponse, json } from "@/server/http";
import { bookingReceiptPath, releaseUnpaidHold } from "@/server/payments/service";
import { verifyBookingAccess } from "@/server/security";

/**
 * The customer abandoned checkout to pick another slot. The hold is released only after
 * Razorpay confirms there is no successful or in-progress payment for it (closing the payment
 * window doesn't prove the payment failed); `released: false` says why it was kept.
 */
export async function POST(req: NextRequest, ctx: RouteContext<"/api/bookings/[code]/release">) {
  try {
    assertSameOrigin(req);
    const { code } = await ctx.params;
    if (!verifyBookingAccess(code, req.nextUrl.searchParams.get("t"))) throw new DomainError("Booking not found.", "NOT_FOUND", 404);
    const result = await releaseUnpaidHold(code);
    return json({ ok: true, ...result, receiptUrl: bookingReceiptPath(code) });
  } catch (err) {
    return errorResponse(err);
  }
}
