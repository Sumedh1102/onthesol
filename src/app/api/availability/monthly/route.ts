import type { NextRequest } from "next/server";
import { monthlyAvailabilityQuerySchema, uuid } from "@/lib/validation";
import { errorResponse, json } from "@/server/http";
import { getMonthlyAvailability } from "@/server/services/bookings";

/**
 * Monthly rental availability for the upcoming month: the period, when booking opens, each
 * court's plan price and the 1-hour daily slots free on every Monday–Saturday of the period.
 */
export async function GET(req: NextRequest) {
  try {
    const q = monthlyAvailabilityQuerySchema.parse(Object.fromEntries(req.nextUrl.searchParams));
    const byId = q.court && uuid.safeParse(q.court).success;
    return json(
      await getMonthlyAvailability({
        months: q.months,
        sportSlug: q.sport,
        courtId: byId ? q.court : undefined,
        courtSlug: q.court && !byId ? q.court : undefined,
      }),
    );
  } catch (err) {
    return errorResponse(err);
  }
}
