/**
 * Court statuses (the `court_status` enum) and what each means for customers. Pure and shared.
 *
 * - ACTIVE: shown and bookable.
 * - MAINTENANCE: shown, temporarily closed (not bookable).
 * - COMING_SOON: shown with a "Coming soon" badge, not bookable and left out of availability
 *   (e.g. Pickleball Court 2 until it opens). Its rows and past bookings are kept.
 * - INACTIVE: hidden from the website.
 */
export const COURT_STATUSES = ["ACTIVE", "MAINTENANCE", "COMING_SOON", "INACTIVE"] as const;
export type CourtStatusValue = (typeof COURT_STATUSES)[number];

export const COURT_STATUS_LABEL: Record<CourtStatusValue, string> = {
  ACTIVE: "Active",
  MAINTENANCE: "Maintenance",
  COMING_SOON: "Coming soon",
  INACTIVE: "Inactive",
};

/** Shown on the website (everything except INACTIVE). */
export function isListedCourt(status: CourtStatusValue): boolean {
  return status !== "INACTIVE";
}

/** Can take online bookings. */
export function isBookableCourt(status: CourtStatusValue): boolean {
  return status === "ACTIVE";
}

export function isComingSoon(status: CourtStatusValue): boolean {
  return status === "COMING_SOON";
}
