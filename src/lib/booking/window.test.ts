import { describe, expect, it } from "vitest";
import { todayInTz } from "@/lib/time";
import { upcomingMonthlyWindow } from "./monthly";
import { hourlyBookingWindow, hourlyDateError, hourlyOpeningDate } from "./window";

describe("hourlyOpeningDate — 3 days before the month", () => {
  it("January opens on 29 December, February on 29 January", () => {
    expect(hourlyOpeningDate("2027-01-01")).toBe("2026-12-29");
    expect(hourlyOpeningDate("2027-02-01")).toBe("2027-01-29");
  });

  it("March opens on 26 February in a normal year and 27 February in a leap year", () => {
    expect(hourlyOpeningDate("2027-03-01")).toBe("2027-02-26");
    expect(hourlyOpeningDate("2028-03-01")).toBe("2028-02-27");
  });

  it("works for every month of a year, including 30-day months", () => {
    expect(hourlyOpeningDate("2027-05-01")).toBe("2027-04-28");
    expect(hourlyOpeningDate("2027-07-01")).toBe("2027-06-28");
    expect(hourlyOpeningDate("2027-12-15")).toBe("2027-11-28");
  });
});

describe("hourlyBookingWindow", () => {
  it("before the opening date only the rest of this month can be booked", () => {
    expect(hourlyBookingWindow("2026-12-28")).toEqual({
      today: "2026-12-28",
      lastDate: "2026-12-31",
      nextMonth: { startDate: "2027-01-01", opensOn: "2026-12-29", isOpen: false },
    });
    expect(hourlyBookingWindow("2026-12-01").lastDate).toBe("2026-12-31");
  });

  it("from the opening date the whole of next month is open", () => {
    expect(hourlyBookingWindow("2026-12-29")).toMatchObject({ lastDate: "2027-01-31", nextMonth: { isOpen: true } });
    expect(hourlyBookingWindow("2026-12-31").lastDate).toBe("2027-01-31");
    expect(hourlyBookingWindow("2027-01-29").lastDate).toBe("2027-02-28");
  });

  it("February → March in normal and leap years", () => {
    expect(hourlyBookingWindow("2027-02-25").lastDate).toBe("2027-02-28");
    expect(hourlyBookingWindow("2027-02-26").lastDate).toBe("2027-03-31");
    expect(hourlyBookingWindow("2028-02-26").lastDate).toBe("2028-02-29");
    expect(hourlyBookingWindow("2028-02-27").lastDate).toBe("2028-03-31");
  });

  it("on the 1st the new month is open and the following one isn't yet", () => {
    expect(hourlyBookingWindow("2027-01-01")).toMatchObject({ lastDate: "2027-01-31", nextMonth: { startDate: "2027-02-01", isOpen: false } });
  });

  it("tomorrow is always bookable", () => {
    for (let d = new Date(Date.UTC(2027, 0, 1)); d.getUTCFullYear() < 2029; d.setUTCDate(d.getUTCDate() + 1)) {
      const today = d.toISOString().slice(0, 10);
      const tomorrow = new Date(d.getTime() + 86_400_000).toISOString().slice(0, 10);
      expect(hourlyDateError(tomorrow, today)).toBeNull();
    }
  });
});

describe("hourlyDateError", () => {
  it("names the opening date when next month isn't open yet", () => {
    expect(hourlyDateError("2027-01-05", "2026-12-28")).toBe("Bookings for January 2027 open on Tuesday, 29 December 2026.");
    expect(hourlyDateError("2027-01-05", "2026-12-29")).toBeNull();
    expect(hourlyDateError("2027-01-31", "2026-12-29")).toBeNull();
  });

  it("refuses past dates and dates two months ahead", () => {
    expect(hourlyDateError("2026-12-27", "2026-12-28")).toMatch(/already passed/);
    expect(hourlyDateError("2027-02-01", "2026-12-29")).toMatch(/up to Sunday, 31 January 2027/);
    expect(hourlyDateError("2026-12-28", "2026-12-28")).toBeNull();
  });
});

describe("IST (Asia/Kolkata) decides the day", () => {
  it("opens at midnight IST, not UTC", () => {
    // 28 Dec 18:29 UTC = 28 Dec 23:59 IST: January is still closed.
    expect(hourlyBookingWindow(todayInTz("Asia/Kolkata", new Date("2026-12-28T18:29:00Z"))).nextMonth.isOpen).toBe(false);
    // 28 Dec 18:30 UTC = 29 Dec 00:00 IST: January is open (while it is still the 28th in UTC).
    expect(hourlyBookingWindow(todayInTz("Asia/Kolkata", new Date("2026-12-28T18:30:00Z"))).nextMonth.isOpen).toBe(true);
  });
});

describe("monthly plans keep their own rule", () => {
  it("the upcoming-month plan window is unchanged (open from 3 days before until the month starts)", () => {
    expect(upcomingMonthlyWindow("2026-12-28")).toEqual({ startDate: "2027-01-01", opensOn: "2026-12-29", isOpen: false });
    expect(upcomingMonthlyWindow("2026-12-29").isOpen).toBe(true);
  });
});
