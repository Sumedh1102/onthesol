import { describe, expect, it } from "vitest";
import { normalizeDatabaseUrl } from "./url";

describe("normalizeDatabaseUrl", () => {
  it("upgrades sslmode=require to verify-full while preserving other params", () => {
    const input = "postgresql://user:pass@ep-test.aws.neon.tech/neondb?sslmode=require&channel_binding=require";
    expect(normalizeDatabaseUrl(input)).toBe(
      "postgresql://user:pass@ep-test.aws.neon.tech/neondb?sslmode=verify-full&channel_binding=require",
    );
  });

  it("upgrades prefer and verify-ca to verify-full", () => {
    expect(normalizeDatabaseUrl("postgres://host/db?sslmode=prefer")).toBe("postgres://host/db?sslmode=verify-full");
    expect(normalizeDatabaseUrl("postgres://host/db?sslmode=verify-ca")).toBe("postgres://host/db?sslmode=verify-full");
  });

  it("leaves uselibpqcompat=true, verify-full, disable, and local URLs unchanged", () => {
    const compat = "postgres://host/db?uselibpqcompat=true&sslmode=require";
    const full = "postgres://host/db?sslmode=verify-full";
    const local = "postgres://smashpoint:smashpoint@localhost:5432/smashpoint";
    expect(normalizeDatabaseUrl(compat)).toBe(compat);
    expect(normalizeDatabaseUrl(full)).toBe(full);
    expect(normalizeDatabaseUrl(local)).toBe(local);
    expect(normalizeDatabaseUrl(undefined)).toBeUndefined();
  });
});
