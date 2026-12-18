const ALIASED_SSL_MODES = new Set(["prefer", "require", "verify-ca"]);

/**
 * Rewrites pg's deprecated SSL mode aliases (`prefer`, `require`, `verify-ca`) to `verify-full`
 * so `pg-connection-string` does not emit a runtime security warning while keeping its current
 * verification behavior. Leaves strings with `uselibpqcompat=true` untouched.
 */
export function normalizeDatabaseUrl(connectionString: string): string;
export function normalizeDatabaseUrl(connectionString: string | undefined): string | undefined;
export function normalizeDatabaseUrl(connectionString: string | undefined): string | undefined {
  if (!connectionString) return connectionString;
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    return connectionString;
  }
  if (url.searchParams.get("uselibpqcompat") === "true") return connectionString;
  const sslmode = url.searchParams.get("sslmode");
  if (!sslmode || !ALIASED_SSL_MODES.has(sslmode)) return connectionString;
  url.searchParams.set("sslmode", "verify-full");
  return url.toString();
}
