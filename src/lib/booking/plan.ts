/**
 * What a customer books in the booking flow: a number of consecutive one-hour slots on a date, or a monthly /
 * long-term rental of 1, 3, 6 or 12 months (Monday–Saturday). Pure and shared.
 */
import { isMonthlyPlan, type MonthlyPlanMonths } from "./monthly";
import { isDuration, type Duration } from "./rules";

export type Plan = { kind: "hourly"; duration: Duration } | { kind: "monthly"; months: MonthlyPlanMonths };

export const HOURLY_PLAN: Plan = { kind: "hourly", duration: 60 };

/**
 * "?plan=" values: 60, 120, 180, … (minutes, hourly) or 1 / 3 / 6 / 12 (months);
 * "?type=monthly" → 1 month. (Minutes and months never collide: hourly values are ≥ 60.)
 */
export function parsePlan(plan: unknown, type?: unknown): Plan | null {
  const n = typeof plan === "string" && /^\d+$/.test(plan) ? Number(plan) : NaN;
  if (isDuration(n)) return { kind: "hourly", duration: n };
  if (isMonthlyPlan(n)) return { kind: "monthly", months: n };
  if (type === "monthly") return { kind: "monthly", months: 1 };
  return null;
}

export function samePlan(a: Plan, b: Plan): boolean {
  if (a.kind === "hourly" && b.kind === "hourly") return a.duration === b.duration;
  if (a.kind === "monthly" && b.kind === "monthly") return a.months === b.months;
  return false;
}

/** The "?plan=" value of a plan (the default, one hour, has none). */
export function planParam(plan: Plan): string | null {
  if (plan.kind === "hourly") return plan.duration === 60 ? null : String(plan.duration);
  return String(plan.months);
}
