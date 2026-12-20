import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

/**
 * Integration tests: real PostgreSQL (TEST_DATABASE_URL, a disposable database whose name
 * contains "test" — it is reset) + the booking and payment services + a local fake of the
 * Razorpay API (tests/fake-razorpay.ts).
 *   TEST_DATABASE_URL=postgres://…/smashpoint_test npm run test:integration
 */
const FAKE_PORT = 4011;

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": fileURLToPath(new URL("./src/test/server-only-stub.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["tests/integration/**/*.int.test.ts"],
    globalSetup: ["tests/integration/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "",
      AUTH_SECRET: "integration-test-secret-0123456789abcdef",
      RAZORPAY_KEY_ID: "rzp_test_IntegrationKey",
      RAZORPAY_KEY_SECRET: "integration_key_secret",
      RAZORPAY_WEBHOOK_SECRET: "integration_webhook_secret",
      RAZORPAY_API_BASE_URL: `http://127.0.0.1:${FAKE_PORT}/v1`,
      FAKE_RAZORPAY_URL: `http://127.0.0.1:${FAKE_PORT}`,
      // Emails go to a local fake of Resend (tests/fake-resend.ts), never to real inboxes.
      RESEND_API_KEY: "re_test_integration",
      RESEND_API_BASE_URL: "http://127.0.0.1:4021",
      FAKE_RESEND_URL: "http://127.0.0.1:4021",
      EMAIL_FROM: "On The Sol Sports Academy <bookings@onthesol.test>",
      BOOKING_NOTIFICATION_EMAIL: "",
      // Gallery uploads go to a local fake of Vercel Blob (tests/fake-blob.ts).
      BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_intstore_integrationblobsecret",
      VERCEL_BLOB_API_URL: "http://127.0.0.1:4031",
      FAKE_BLOB_URL: "http://127.0.0.1:4031",
    },
  },
});
