import { z } from "zod";
import type { NotificationKind } from "@/lib/receipt";

/**
 * The owner's address for booking notifications when BOOKING_NOTIFICATION_EMAIL is unset.
 * The only place this address is configured in code.
 */
export const DEFAULT_BOOKING_NOTIFICATION_EMAIL = "onthesol74@gmail.com";

/** Where owner booking notifications go: BOOKING_NOTIFICATION_EMAIL, or the default owner address. */
export function bookingNotificationEmail(env: Record<string, string | undefined> = process.env): string {
  const configured = env.BOOKING_NOTIFICATION_EMAIL?.trim().toLowerCase();
  if (configured && z.email().safeParse(configured).success) return configured;
  if (configured) console.error("[notifications] BOOKING_NOTIFICATION_EMAIL is not a valid address; using the default owner address");
  return DEFAULT_BOOKING_NOTIFICATION_EMAIL;
}

/** One tracked delivery per payment and kind (also Resend's Idempotency-Key). */
export const dedupeKey = (kind: NotificationKind, paymentId: string) => `${kind}:${paymentId}`;
