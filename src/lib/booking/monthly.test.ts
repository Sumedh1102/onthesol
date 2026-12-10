import { describe, expect, it } from "vitest";
import { isMonthlyPlan, MONTHLY_PLANS, monthlyOpeningDate, monthlyPlanPrice, monthlyStartError, rangeHasRentalDay, rentalDays, planLabel, rentalPeriod, upcomingMonthlyWindow } from "./monthly";

describe("monthly opening rule (3 calendar days before the month)", () => {
  it("matches the published examples", () => {
    expect(monthlyOpeningDate("2027-01-01")).toBe("2026-12-29");
    expect(monthlyOpeningDate("2027-02-01")).toBe("2027-01-29");
    expect(monthlyOpeningDate("2027-03-01")).toBe("2027-02-26"); // 2027 is not a leap year
    expect(monthlyOpeningDate("2027-04-01")).toBe("2027-03-29");
    expect(monthlyOpeningDate("2028-03-01")).toBe("2028-02-27"); // 2028 is
  });

  it("is closed before the opening date and open from it until the month starts", () => {
    expect(upcomingMonthlyWindow("2026-12-02")).toEqual({ startDate: "2027-01-01", opensOn: "2026-12-29", isOpen: false });
    expect(upcomingMonthlyWindow("2026-12-28").isOpen).toBe(false);
    expect(upcomingMonthlyWindow("2026-12-29").isOpen).toBe(true);
    expect(upcomingMonthlyWindow("2026-12-31").isOpen).toBe(true);
    // On the 1st the upcoming month is the next one, which isn't open yet.
    expect(upcomingMonthlyWindow("2027-01-01")).toEqual({ startDate: "2027-02-01", opensOn: "2027-01-29", isOpen: false });
  });

  it("rejects every start month except the open upcoming one", () => {
    expect(monthlyStartError("2027-01-01", "2026-12-29")).toBeNull();
    expect(monthlyStartError("2027-01-01", "2026-12-28")).toMatch(/opens on Tuesday, 29 December 2026/);
    expect(monthlyStartError("2027-02-01", "2026-12-30")).toMatch(/upcoming month/);
    expect(monthlyStartError("2026-12-01", "2026-12-30")).toMatch(/already started/);
    expect(monthlyStartError("2027-01-15", "2026-12-30")).toMatch(/1st/);
  });
});

describe("rental periods", () => {
  it("covers whole calendar months", () => {
    expect(rentalPeriod("2027-01-01", 1)).toEqual({ startDate: "2027-01-01", endDate: "2027-01-31" });
    expect(rentalPeriod("2027-01-01", 3)).toEqual({ startDate: "2027-01-01", endDate: "2027-03-31" });
    expect(rentalPeriod("2026-12-01", 3)).toEqual({ startDate: "2026-12-01", endDate: "2027-02-28" });
  });

  it("plays Monday to Saturday only", () => {
    const days = rentalDays("2027-01-01", "2027-01-31");
    expect(days).toHaveLength(26); // January 2027 has 5 Sundays
    expect(days).not.toContain("2027-01-03");
    expect(rangeHasRentalDay("2027-01-03", "2027-01-03")).toBe(false);
    expect(rangeHasRentalDay("2027-01-03", "2027-01-04")).toBe(true);
  });

  it("prices plans from the court's rate card, and only plans that are offered", () => {
    const court = { monthlyPrice1m: 700_000, monthlyPrice3m: 1_950_000 };
    expect(monthlyPlanPrice(court, 1)).toBe(700_000);
    expect(monthlyPlanPrice(court, 3)).toBe(1_950_000);
    expect(monthlyPlanPrice({ monthlyPrice1m: null, monthlyPrice3m: 1 }, 1)).toBeNull();
    expect(monthlyPlanPrice(court, 6)).toBeNull();
    expect(monthlyPlanPrice(court, 2)).toBeNull();
  });

  it("prices 6- and 12-month long-term plans from their own rate-card columns", () => {
    const court = { monthlyPrice1m: 700_000, monthlyPrice3m: 1_950_000, monthlyPrice6m: 3_750_000, monthlyPrice12m: 7_200_000 };
    expect(monthlyPlanPrice(court, 6)).toBe(3_750_000);
    expect(monthlyPlanPrice(court, 12)).toBe(7_200_000);
    expect(MONTHLY_PLANS.map((p) => p.months)).toEqual([1, 3, 6, 12]);
    expect(isMonthlyPlan(6) && isMonthlyPlan(12) && !isMonthlyPlan(2)).toBe(true);
    expect(planLabel(12)).toBe("12 months");
    expect(planLabel(1)).toBe("1 month");
  });

  it("a 12-month plan covers twelve whole calendar months", () => {
    expect(rentalPeriod("2027-01-01", 12)).toMatchObject({ startDate: "2027-01-01", endDate: "2027-12-31" });
    expect(rentalPeriod("2027-02-01", 6)).toMatchObject({ startDate: "2027-02-01", endDate: "2027-07-31" });
  });
});
