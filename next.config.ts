import type { NextConfig } from "next";

const isProd = process.env.NODE_ENV === "production";

/**
 * Vercel Blob (media gallery): the browser uploads to the Blob API and plays videos / shows photos
 * from the store's public host. In development and tests the API can point at the local fake
 * (tests/fake-blob.ts) through NEXT_PUBLIC_VERCEL_BLOB_API_URL; production never allows it.
 */
const BLOB_API = "https://vercel.com https://*.blob.vercel-storage.com";
const BLOB_FILES = "https://*.public.blob.vercel-storage.com";
const fakeBlob = (() => {
  const url = process.env.NEXT_PUBLIC_VERCEL_BLOB_API_URL;
  if (isProd || !url) return "";
  try {
    return ` ${new URL(url).origin}`;
  } catch {
    return "";
  }
})();

/**
 * Content Security Policy. Scripts are limited to our origin plus Razorpay Checkout
 * (Next.js' own inline bootstrap scripts need 'unsafe-inline' without per-request nonces);
 * frames and API calls to Razorpay. Dev additionally needs eval and websockets for Fast Refresh.
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' https://checkout.razorpay.com${isProd ? "" : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: https:${fakeBlob}`,
  "font-src 'self' data:",
  `connect-src 'self' https://*.razorpay.com ${BLOB_API}${fakeBlob}${isProd ? "" : " ws: wss:"}`,
  // Google Maps embed of the academy's location (contact section).
  "frame-src 'self' https://*.razorpay.com https://www.google.com",
  `media-src 'self' blob: ${BLOB_FILES}${fakeBlob}`,
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  ...(isProd ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }] : []),
];

const nextConfig: NextConfig = {
  // Self-contained server bundle for the Docker image (see Dockerfile); Vercel doesn't need it.
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  poweredByHeader: false,
  images: {
    formats: ["image/avif", "image/webp"],
    qualities: [70, 75, 80],
    // Gallery photos uploaded in /admin/media (Vercel Blob public URLs).
    remotePatterns: [{ protocol: "https", hostname: "*.public.blob.vercel-storage.com" }],
  },
  serverExternalPackages: ["pg"],
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  // Pages of the earlier academy app (coach/student dashboards, attendance, sign-up, …) were
  // removed; send old links somewhere useful instead of a 404.
  async redirects() {
    const home = ["/about", "/coaches", "/coaches/:path*", "/coaching", "/events", "/events/:path*", "/membership", "/facilities", "/contact", "/register"];
    return [
      { source: "/login", destination: "/admin/login", permanent: true },
      { source: "/forgot-password", destination: "/admin/login", permanent: true },
      { source: "/reset-password", destination: "/admin/login", permanent: true },
      { source: "/dashboard", destination: "/admin", permanent: true },
      { source: "/dashboard/:path*", destination: "/admin", permanent: true },
      { source: "/book", destination: "/#book", permanent: true },
      ...home.map((source) => ({ source, destination: "/", permanent: true })),
    ];
  },
};

export default nextConfig;
