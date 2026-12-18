import type { NextRequest } from "next/server";
import { receiptForBooking } from "@/server/notifications/booking";
import { findCustomerBooking } from "@/server/queries/public";

/**
 * The official PDF payment receipt of a confirmed booking — the same document that is attached
 * to the confirmation emails. Needs the booking's signed access token (`?t=`, the link the
 * customer got), so one customer can't fetch another's receipt.
 */
export async function GET(req: NextRequest, ctx: RouteContext<"/api/bookings/[code]/receipt">) {
  const { code } = await ctx.params;
  const found = await findCustomerBooking(code, req.nextUrl.searchParams.get("t"));
  if (!found) return new Response("Not found", { status: 404 });
  const doc = await receiptForBooking(found.booking.id);
  if (!doc) return new Response("Not found", { status: 404 });
  return new Response(Buffer.from(doc.pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${doc.fileName}"`,
      "Content-Length": String(doc.pdf.byteLength),
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
