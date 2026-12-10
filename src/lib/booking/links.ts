/** URLs of the booking pages. Pure and shared by server and client components. */

/** A sport's own booking page, e.g. /book/badminton?court=badminton-court-2&plan=120. */
export function sportBookingPath(sportSlug: string, opts: { court?: string | null; plan?: string | number | null } = {}): string {
  const q = new URLSearchParams();
  if (opts.court) q.set("court", opts.court);
  if (opts.plan !== undefined && opts.plan !== null) q.set("plan", String(opts.plan));
  const query = q.toString();
  return `/book/${encodeURIComponent(sportSlug)}${query ? `?${query}` : ""}`;
}
