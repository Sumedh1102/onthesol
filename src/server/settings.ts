import "server-only";
import { eq } from "drizzle-orm";
import { cache } from "react";
import { db } from "@/server/db";
import { settings } from "@/server/db/schema";
import {
  DEFAULT_BOOKING_SETTINGS,
  DEFAULT_NOTIFICATION_SETTINGS,
  type BookingSettings,
  type NotificationSettings,
} from "@/lib/settings-types";
import { normalizeBookingHours } from "@/lib/booking/rules";
import { clamp } from "@/lib/utils";

type SettingsMap = {
  booking: BookingSettings;
  notifications: NotificationSettings;
};

const DEFAULTS: SettingsMap = {
  booking: DEFAULT_BOOKING_SETTINGS,
  notifications: DEFAULT_NOTIFICATION_SETTINGS,
};

/** Reads a settings document merged over its defaults (memoised per request). */
export const getSetting = cache(async <K extends keyof SettingsMap>(key: K): Promise<SettingsMap[K]> => {
  const [row] = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, key)).limit(1);
  return { ...DEFAULTS[key], ...((row?.value as Partial<SettingsMap[K]>) ?? {}) };
});

/**
 * Booking settings with values kept inside safe bounds (the row is plain JSON). Booking hours
 * go through normalizeBookingHours, the same check the database trigger applies.
 */
export const getBookingSettings = cache(async (): Promise<BookingSettings> => {
  const s = await getSetting("booking");
  return {
    timezone: DEFAULT_BOOKING_SETTINGS.timezone,
    holdMinutes: clamp(Math.round(Number(s.holdMinutes) || DEFAULT_BOOKING_SETTINGS.holdMinutes), 5, 30),
    ...normalizeBookingHours(s),
  };
});

/** The booking hours from booking settings. */
export function hoursOf(settings: Pick<BookingSettings, "openMinute" | "closeMinute">) {
  return { openMinute: settings.openMinute, closeMinute: settings.closeMinute };
}
