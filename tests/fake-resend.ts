/**
 * A local stand-in for Resend's `POST /emails`, for automated tests only (the app uses it via
 * RESEND_API_BASE_URL, honoured only outside production builds). It records every accepted
 * email so tests can check recipients, subjects and attachments, honours Idempotency-Key the
 * way Resend does (same key → same email id, nothing new sent) and can be told to fail.
 * Nothing here ever leaves the machine.
 */
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

export type FakeEmail = {
  id: string;
  idempotencyKey: string | null;
  from: string;
  to: string[];
  subject: string;
  text: string;
  html?: string;
  reply_to?: string;
  attachments?: { filename: string; content: string; content_type?: string }[];
};

export async function startFakeResend(opts: { port: number; apiKey: string }) {
  let emails: FakeEmail[] = [];
  const byKey = new Map<string, string>();
  let failures: { count: number; status: number } = { count: 0, status: 500 };
  let requests = 0;

  const send = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const read = async (req: IncomingMessage) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    return raw ? JSON.parse(raw) : {};
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    try {
      if (url.pathname === "/__test/emails") return send(res, 200, { emails, requests });
      if (url.pathname === "/__test/reset") {
        emails = [];
        byKey.clear();
        failures = { count: 0, status: 500 };
        requests = 0;
        return send(res, 200, { ok: true });
      }
      if (url.pathname === "/__test/fail") {
        const body = await read(req);
        failures = { count: body.count ?? 1, status: body.status ?? 500 };
        return send(res, 200, { ok: true });
      }
      if (req.method === "POST" && url.pathname === "/emails") {
        requests++;
        if (req.headers.authorization !== `Bearer ${opts.apiKey}`) return send(res, 401, { name: "missing_api_key", message: "Invalid API key" });
        if (failures.count > 0) {
          failures.count--;
          return send(res, failures.status, { name: "application_error", message: "Simulated Resend outage" });
        }
        const key = (req.headers["idempotency-key"] as string | undefined) ?? null;
        if (key && byKey.has(key)) return send(res, 200, { id: byKey.get(key) });
        const body = await read(req);
        if (!body.from || !Array.isArray(body.to) || !body.to.length || !body.subject) return send(res, 422, { name: "validation_error", message: "Missing fields" });
        const email: FakeEmail = { id: `email_${randomBytes(6).toString("hex")}`, idempotencyKey: key, ...body };
        emails.push(email);
        if (key) byKey.set(key, email.id);
        return send(res, 200, { id: email.id });
      }
      return send(res, 404, {});
    } catch (err) {
      return send(res, 500, { message: String(err) });
    }
  });
  await new Promise<void>((resolve) => server.listen(opts.port, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${opts.port}`, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

/** Test helpers (the fake runs in the test runner's global setup, so tests reach it over HTTP). */
export const fakeResend = {
  async emails(baseUrl: string): Promise<{ emails: FakeEmail[]; requests: number }> {
    return (await fetch(`${baseUrl}/__test/emails`)).json() as Promise<{ emails: FakeEmail[]; requests: number }>;
  },
  async reset(baseUrl: string) {
    await fetch(`${baseUrl}/__test/reset`, { method: "POST" });
  },
  async fail(baseUrl: string, count: number, status = 500) {
    await fetch(`${baseUrl}/__test/fail`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ count, status }) });
  },
};
