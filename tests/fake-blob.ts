/**
 * A local stand-in for the Vercel Blob API, for development and automated tests only. The app
 * and the @vercel/blob SDK use it through VERCEL_BLOB_API_URL (server) and
 * NEXT_PUBLIC_VERCEL_BLOB_API_URL (browser); next.config.ts only allows it in the CSP outside
 * production. Nothing here ever leaves the machine; files are kept in memory.
 *
 * Supported: client uploads (PUT /?pathname=…) with the same client-token checks as the real
 * service (HMAC signature, pathname, allowed content types, maximum size, expiry, random
 * suffix), head (GET /?url=…), delete (POST /delete) and serving files (GET /files/…, with byte
 * ranges for video). Multipart uploads (files over 25 MB) are not supported.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

type StoredBlob = { pathname: string; contentType: string; body: Buffer; uploadedAt: Date };

export async function startFakeBlob(opts: { port: number; token: string; host?: string }) {
  const host = opts.host ?? "127.0.0.1";
  const base = `http://${host}:${opts.port}`;
  const blobs = new Map<string, StoredBlob>();
  let requests = 0;

  const cors = (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader("Access-Control-Allow-Origin", req.headers.origin ?? "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, PUT, POST, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", req.headers["access-control-request-headers"] ?? "*");
    res.setHeader("Access-Control-Expose-Headers", "*");
    res.setHeader("Vary", "Origin");
  };
  const send = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const fail = (res: ServerResponse, status: number, code: string, message: string) => send(res, status, { error: { code, message } });
  const readBody = async (req: IncomingMessage) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks);
  };
  const urlOf = (pathname: string) => `${base}/files/${pathname}`;
  const meta = (b: StoredBlob) => ({
    url: urlOf(b.pathname),
    downloadUrl: `${urlOf(b.pathname)}?download=1`,
    pathname: b.pathname,
    size: b.body.length,
    contentType: b.contentType,
    contentDisposition: `inline; filename="${b.pathname.split("/").pop()}"`,
    cacheControl: "public, max-age=31536000",
    uploadedAt: b.uploadedAt.toISOString(),
    etag: `"${b.body.length}-${b.uploadedAt.getTime()}"`,
  });
  const lookup = (urlOrPathname: string) => {
    const pathname = urlOrPathname.startsWith(`${base}/files/`) ? urlOrPathname.slice(`${base}/files/`.length) : urlOrPathname;
    return blobs.get(decodeURIComponent(pathname.split("?")[0]!));
  };

  /** Checks a bearer token: the read-write token itself, or a client token signed with it. */
  const authorize = (header: string | undefined): { ok: true; payload: Record<string, unknown> | null } | { ok: false } => {
    const token = header?.replace(/^Bearer /, "") ?? "";
    if (token === opts.token) return { ok: true, payload: null };
    if (!token.startsWith("vercel_blob_client_")) return { ok: false };
    const encoded = token.split("_")[4] ?? "";
    const [signature, payload] = Buffer.from(encoded, "base64").toString().split(".");
    if (!signature || !payload) return { ok: false };
    const expected = createHmac("sha256", opts.token).update(payload).digest("hex");
    if (expected.length !== signature.length || !timingSafeEqual(Buffer.from(expected), Buffer.from(signature))) return { ok: false };
    return { ok: true, payload: JSON.parse(Buffer.from(payload, "base64").toString()) as Record<string, unknown> };
  };

  const server = createServer(async (req, res) => {
    cors(req, res);
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      return res.end();
    }
    const url = new URL(req.url ?? "/", base);
    try {
      if (url.pathname === "/__test/state") return send(res, 200, { requests, blobs: [...blobs.values()].map(meta) });
      if (url.pathname === "/__test/reset") {
        blobs.clear();
        requests = 0;
        return send(res, 200, { ok: true });
      }

      // Public file URLs.
      if (req.method === "GET" && url.pathname.startsWith("/files/")) {
        const b = blobs.get(decodeURIComponent(url.pathname.slice("/files/".length)));
        if (!b) return fail(res, 404, "not_found", "The requested blob does not exist");
        const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
        if (range) {
          const start = range[1] ? Number(range[1]) : 0;
          const end = range[2] ? Math.min(Number(range[2]), b.body.length - 1) : b.body.length - 1;
          res.writeHead(206, { "Content-Type": b.contentType, "Content-Length": end - start + 1, "Content-Range": `bytes ${start}-${end}/${b.body.length}`, "Accept-Ranges": "bytes" });
          return res.end(b.body.subarray(start, end + 1));
        }
        res.writeHead(200, { "Content-Type": b.contentType, "Content-Length": b.body.length, "Accept-Ranges": "bytes", "Cache-Control": "public, max-age=31536000" });
        return res.end(b.body);
      }

      requests++;
      const auth = authorize(req.headers.authorization);
      if (!auth.ok) return fail(res, 403, "forbidden", "Access denied, please provide a valid token for this resource.");

      // put()
      if (req.method === "PUT" && url.pathname === "/" && url.searchParams.has("pathname")) {
        let pathname = url.searchParams.get("pathname")!;
        const contentType = String(req.headers["x-content-type"] ?? "application/octet-stream");
        const body = await readBody(req);
        const p = auth.payload;
        if (p) {
          if (typeof p.validUntil === "number" && p.validUntil < Date.now()) return fail(res, 400, "bad_request", "Token expired");
          if (p.pathname && p.pathname !== pathname) return fail(res, 400, "bad_request", `The "pathname" does not match the token payload`);
          const allowed = p.allowedContentTypes as string[] | undefined;
          if (allowed && !allowed.includes(contentType.split(";")[0]!)) return fail(res, 400, "bad_request", `contentType ${contentType} is not allowed`);
          if (typeof p.maximumSizeInBytes === "number" && body.length > p.maximumSizeInBytes) return fail(res, 400, "bad_request", `the file length cannot be greater than ${p.maximumSizeInBytes} bytes`);
          if (p.addRandomSuffix) pathname = pathname.replace(/(\.[^./]+)?$/, (ext) => `-${randomBytes(8).toString("hex")}${ext}`);
          if (p.allowOverwrite === false && blobs.has(pathname)) return fail(res, 400, "bad_request", "This blob already exists");
        }
        const b = { pathname, contentType, body, uploadedAt: new Date() };
        blobs.set(pathname, b);
        const { size: _size, uploadedAt: _at, cacheControl: _cc, ...result } = meta(b);
        return send(res, 200, result);
      }

      // head()
      if (req.method === "GET" && url.searchParams.has("url")) {
        const b = lookup(url.searchParams.get("url")!);
        if (!b) return fail(res, 404, "not_found", "The requested blob does not exist");
        return send(res, 200, meta(b));
      }

      // del()
      if (req.method === "POST" && url.pathname === "/delete") {
        const { urls } = JSON.parse((await readBody(req)).toString() || "{}") as { urls?: string[] };
        for (const u of urls ?? []) {
          const b = lookup(u);
          if (b) blobs.delete(b.pathname);
        }
        return send(res, 200, {});
      }

      return fail(res, 404, "not_found", `Fake Blob: no route for ${req.method} ${url.pathname}`);
    } catch (err) {
      return fail(res, 500, "internal_server_error", (err as Error).message);
    }
  });

  await new Promise<void>((resolve) => server.listen(opts.port, host, resolve));
  return {
    url: base,
    state: () => [...blobs.values()].map(meta),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** Runs the fake on its own for local development: `npx tsx tests/fake-blob.ts` (port 4030, or FAKE_BLOB_PORT). */
if (process.argv[1] && /fake-blob\.ts$/.test(process.argv[1])) {
  const port = Number(process.env.FAKE_BLOB_PORT ?? 4030);
  const token = process.env.BLOB_READ_WRITE_TOKEN ?? "vercel_blob_rw_fakestore_localdevsecret";
  startFakeBlob({ port, token }).then((f) => console.log(`Fake Vercel Blob listening on ${f.url}`));
}
